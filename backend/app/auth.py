from collections import defaultdict, deque
from contextlib import closing
from datetime import datetime, timedelta, timezone
import os
import re
import secrets
import sqlite3
from threading import Lock
import time
from typing import Optional

from dotenv import load_dotenv
from fastapi import Depends, HTTPException, Request, Response, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
import jwt
from pwdlib import PasswordHash
from pwdlib.exceptions import HashVerificationError, UnknownHashError

from .database import ENV_PATH, get_connection

load_dotenv(ENV_PATH)

ALGORITHM = "HS256"
ACCESS_TOKEN_EXPIRE_HOURS = 24
PLACEHOLDER_JWT_SECRET = "your_random_jwt_secret_here"
COOKIE_NAME = "brainspace_session"
EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
SAFE_METHODS = {"GET", "HEAD", "OPTIONS"}

password_hash = PasswordHash.recommended()
bearer_scheme = HTTPBearer(auto_error=False)
_runtime_secret = secrets.token_urlsafe(32)
_RATE_BUCKETS: dict[str, deque[float]] = defaultdict(deque)
_RATE_LOCK = Lock()


def get_jwt_secret() -> str:
    configured = os.getenv("JWT_SECRET", "").strip()
    if configured and configured != PLACEHOLDER_JWT_SECRET:
        return configured
    return _runtime_secret


def get_allowed_origins() -> set[str]:
    raw = os.getenv("CORS_ORIGINS", "").strip()
    if not raw:
        return {"http://localhost:5173", "http://127.0.0.1:5173"}
    origins = {item.strip().rstrip("/") for item in raw.split(",") if item.strip()}
    return origins or {"http://localhost:5173", "http://127.0.0.1:5173"}


def _cookie_options() -> tuple[bool, str]:
    secure = os.getenv("COOKIE_SECURE", "false").strip().lower() == "true"
    samesite = os.getenv("COOKIE_SAMESITE", "lax").strip().lower()
    if samesite not in {"lax", "strict", "none"}:
        samesite = "lax"
    if samesite == "none" and not secure:
        samesite = "lax"
    return secure, samesite


def set_auth_cookie(response: Response, token: str) -> None:
    secure, samesite = _cookie_options()
    response.set_cookie(
        key=COOKIE_NAME,
        value=token,
        max_age=ACCESS_TOKEN_EXPIRE_HOURS * 3600,
        httponly=True,
        path="/",
        secure=secure,
        samesite=samesite,
    )


def clear_auth_cookie(response: Response) -> None:
    secure, samesite = _cookie_options()
    response.delete_cookie(
        key=COOKIE_NAME,
        path="/",
        httponly=True,
        secure=secure,
        samesite=samesite,
    )


def check_auth_rate_limit(request: Request, action: str, identifier: str = "") -> None:
    if os.getenv("AUTH_RATE_LIMIT_ENABLED", "true").strip().lower() == "false":
        return

    max_hits = max(1, int(os.getenv("AUTH_RATE_LIMIT_MAX", "20")))
    window_sec = max(1, int(os.getenv("AUTH_RATE_LIMIT_WINDOW_SEC", "60")))
    now = time.monotonic()
    ip = (
        request.headers.get("x-forwarded-for", "").split(",")[0].strip()
        or (request.client.host if request.client else "unknown")
    )
    keys = [(f"{action}:{ip}", max_hits * 3)]
    if identifier.strip():
        keys.append((f"{action}:{ip}:{identifier.strip().lower()}", max_hits))

    with _RATE_LOCK:
        for key, limit in keys:
            bucket = _RATE_BUCKETS[key]
            while bucket and now - bucket[0] > window_sec:
                bucket.popleft()
            if len(bucket) >= limit:
                retry_after = max(1, int(window_sec - (now - bucket[0])))
                raise HTTPException(
                    status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                    detail=f"Too many attempts. Try again in {retry_after}s.",
                    headers={"Retry-After": str(retry_after)},
                )
        for key, _ in keys:
            _RATE_BUCKETS[key].append(now)


def reset_rate_limits() -> None:
    with _RATE_LOCK:
        _RATE_BUCKETS.clear()


def hash_password(plain_password: str) -> str:
    return password_hash.hash(plain_password)


def verify_password(plain_password: str, hashed_password: str) -> bool:
    try:
        return password_hash.verify(plain_password, hashed_password)
    except (HashVerificationError, UnknownHashError):
        return False


def normalize_email(email: str) -> str:
    cleaned = email.strip().lower()
    if not EMAIL_RE.match(cleaned):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Please enter a valid email address.",
        )
    return cleaned


def create_access_token(user_id: int, email: str, token_version: int = 0) -> str:
    expire = datetime.now(timezone.utc) + timedelta(hours=ACCESS_TOKEN_EXPIRE_HOURS)
    payload = {
        "sub": str(user_id),
        "email": email,
        "ver": token_version,
        "exp": expire,
    }
    return jwt.encode(payload, get_jwt_secret(), algorithm=ALGORITHM)


def row_to_user(row: sqlite3.Row) -> dict:
    return {
        "id": row["id"],
        "name": row["name"],
        "email": row["email"],
        "created_at": row["created_at"],
    }


def _verify_cookie_csrf(request: Request) -> None:
    if request.method.upper() in SAFE_METHODS:
        return
    origin = request.headers.get("origin", "").strip().rstrip("/")
    if origin and origin not in get_allowed_origins():
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Cross-origin request blocked.",
        )


def get_current_user(
    request: Request,
    credentials: Optional[HTTPAuthorizationCredentials] = Depends(bearer_scheme),
) -> dict:
    auth_error = HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="Authentication required. Please sign in.",
        headers={"WWW-Authenticate": "Bearer"},
    )

    token: Optional[str] = None
    used_cookie = False
    if credentials is not None and credentials.scheme.lower() == "bearer":
        token = credentials.credentials
    else:
        cookie_token = request.cookies.get(COOKIE_NAME)
        if cookie_token:
            token = cookie_token
            used_cookie = True

    if not token:
        raise auth_error
    if used_cookie:
        _verify_cookie_csrf(request)

    try:
        payload = jwt.decode(
            token,
            get_jwt_secret(),
            algorithms=[ALGORITHM],
            options={"require": ["exp", "sub"]},
        )
        user_id = int(payload.get("sub"))
        token_version = int(payload.get("ver", 0))
    except (jwt.InvalidTokenError, TypeError, ValueError):
        raise auth_error

    with closing(get_connection()) as conn:
        row = conn.execute(
            """
            SELECT id, name, email, created_at,
                   COALESCE(token_version, 0) AS token_version
            FROM users WHERE id = ?
            """,
            (user_id,),
        ).fetchone()

    if row is None or int(row["token_version"]) != token_version:
        raise auth_error

    return row_to_user(row)
