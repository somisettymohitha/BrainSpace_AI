from contextlib import asynccontextmanager, closing
from datetime import datetime
import hashlib
import hmac
import json
import logging
import math
import os
from pathlib import Path
import re
import secrets
import sqlite3
import time
from typing import Literal, Optional
from urllib.parse import urlencode, urlsplit

from fastapi import (
    BackgroundTasks,
    Depends,
    FastAPI,
    File,
    HTTPException,
    Query,
    Request,
    Response,
    UploadFile,
)
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse
from dotenv import load_dotenv
from pydantic import BaseModel, Field

from .ai_service import (
    MAX_UPLOAD_BYTES,
    chunk_text,
    deduplicate_sources,
    embed_texts,
    extract_text_from_bytes,
    fallback_note_suggestions,
    find_related_notes,
    format_note_for_embedding,
    generate_chat_reply,
    generate_study_materials,
    get_embed_model,
    get_gemini_model,
    is_gemini_configured,
    retrieve_context,
    stream_chat_reply,
    suggest_note_metadata,
)
from .database import (
    ENV_PATH,
    get_connection,
    init_db,
    row_to_document,
    row_to_message,
    row_to_note,
    row_to_session,
    serialize_embedding,
)
from .email_service import (
    send_password_changed_email,
    send_password_reset_email,
)
from .auth import (
    EMAIL_RE,
    check_auth_rate_limit,
    clear_auth_cookie,
    create_access_token,
    get_current_user,
    hash_password,
    normalize_email,
    row_to_user,
    set_auth_cookie,
    verify_password,
)


load_dotenv(ENV_PATH)

logger = logging.getLogger(__name__)
PASSWORD_RESET_EXPIRE_MINUTES = 30
PASSWORD_RESET_MESSAGE = (
    "If an account exists for that email, a password reset link has been sent."
)


def now_str() -> str:
    return datetime.now().strftime("%Y-%m-%d %H:%M")


def prepare_note_fields(
    title: str,
    category: str,
    tags: list[str],
    summary: str,
) -> tuple[str, str, list[str], str]:
    clean_title = title.strip()
    clean_category = category.strip()
    clean_summary = summary.strip()

    if not clean_title or not clean_category or not clean_summary:
        raise HTTPException(
            status_code=400,
            detail="Title, category, and summary cannot be blank.",
        )

    cleaned_tags: list[str] = []
    seen_tags: set[str] = set()
    for tag in tags:
        cleaned_tag = tag.strip()
        normalized_tag = cleaned_tag.casefold()
        if cleaned_tag and normalized_tag not in seen_tags:
            cleaned_tags.append(cleaned_tag)
            seen_tags.add(normalized_tag)
    cleaned_tags = cleaned_tags or ["Note"]
    return clean_title, clean_category, cleaned_tags, clean_summary


@asynccontextmanager
async def lifespan(_app: FastAPI):
    init_db()
    yield


app = FastAPI(title="BrainSpace AI Backend", lifespan=lifespan)

DEFAULT_CORS_ORIGINS = [
    "http://localhost:5173",
    "http://127.0.0.1:5173",
]


def get_cors_origins() -> list[str]:
    raw = os.getenv("CORS_ORIGINS", "").strip()
    if not raw:
        return DEFAULT_CORS_ORIGINS
    origins = [item.strip().rstrip("/") for item in raw.split(",") if item.strip()]
    return origins or DEFAULT_CORS_ORIGINS


app.add_middleware(
    CORSMiddleware,
    allow_origins=get_cors_origins(),
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


class NoteCreate(BaseModel):
    title: str = Field(..., min_length=1, max_length=200)
    category: str = Field(default="AI Concepts", min_length=1, max_length=80)
    tags: list[str] = Field(default_factory=list)
    summary: str = Field(..., min_length=1)
    saved: bool = False


class NoteUpdate(BaseModel):
    title: str = Field(..., min_length=1, max_length=200)
    category: str = Field(default="AI Concepts", min_length=1, max_length=80)
    tags: list[str] = Field(default_factory=list)
    summary: str = Field(..., min_length=1)
    saved: Optional[bool] = None


class NoteSuggestRequest(BaseModel):
    title: str = Field(default="", max_length=200)
    category: str = Field(default="AI Concepts", max_length=80)
    summary: str = Field(..., min_length=1, max_length=12000)


class SessionCreate(BaseModel):
    title: str = Field(default="New Chat", max_length=120)


class ChatRequest(BaseModel):
    message: str = Field(..., min_length=1)
    session_id: Optional[int] = None
    scope: Literal["all", "notes", "documents", "document"] = "all"
    document_id: Optional[int] = None


class StudyRequest(BaseModel):
    mode: Literal["flashcards", "quiz"] = "flashcards"
    count: int = Field(default=5, ge=2, le=10)
    scope: Literal["all", "notes", "documents", "document", "category"] = "all"
    document_id: Optional[int] = None
    category: Optional[str] = None


class ImportNoteItem(BaseModel):
    title: str = Field(default="", max_length=200)
    category: str = Field(default="AI Concepts", max_length=80)
    tags: Optional[list[str]] = None
    summary: str = Field(default="")
    saved: bool = False
    updated: Optional[str] = None


class ImportRequest(BaseModel):
    notes: list[ImportNoteItem] = Field(default_factory=list)
    documents: list[dict] = Field(default_factory=list)
    overwrite_existing: bool = False


class RegisterRequest(BaseModel):
    name: str = Field(..., min_length=1, max_length=80)
    email: str = Field(..., min_length=5, max_length=254)
    password: str = Field(..., min_length=8, max_length=128)


class LoginRequest(BaseModel):
    email: str = Field(..., min_length=5, max_length=254)
    password: str = Field(..., min_length=1, max_length=128)


class ForgotPasswordRequest(BaseModel):
    email: str = Field(..., min_length=5, max_length=254)


class ResetPasswordRequest(BaseModel):
    token: str = Field(..., min_length=1, max_length=256)
    new_password: str = Field(..., min_length=8, max_length=128)


class ChangePasswordRequest(BaseModel):
    current_password: str = Field(..., min_length=1, max_length=128)
    new_password: str = Field(..., min_length=8, max_length=128)


class DeleteAccountRequest(BaseModel):
    password: str = Field(..., min_length=1, max_length=128)


def get_password_reset_base_url() -> Optional[str]:
    configured = os.getenv("APP_BASE_URL", "").strip()
    if not configured:
        logger.error(
            "APP_BASE_URL is not configured; password reset emails cannot be sent."
        )
        return None

    parsed = urlsplit(configured)
    if (
        parsed.scheme not in {"http", "https"}
        or not parsed.netloc
        or parsed.username
        or parsed.password
        or parsed.query
        or parsed.fragment
    ):
        logger.error(
            "APP_BASE_URL must be an absolute HTTP(S) URL without credentials, "
            "query, or fragment."
        )
        return None
    return configured.rstrip("/")


@app.get("/")
def root():
    return {
        "message": "BrainSpace AI Backend is running",
        "health": "/api/health",
        "docs": "/docs",
    }


@app.get("/api/health")
def health_check():
    ai_enabled = is_gemini_configured()
    return {
        "status": "ok",
        "service": "BrainSpace AI Backend",
        "ai_enabled": ai_enabled,
        "ai_model": get_gemini_model() if ai_enabled else "keyword-fallback",
        "embed_model": get_embed_model() if ai_enabled else "disabled",
    }


@app.post("/api/auth/register", status_code=201)
def register_user(payload: RegisterRequest, request: Request, response: Response):
    check_auth_rate_limit(request, "register", payload.email)
    name = payload.name.strip()
    if not name:
        raise HTTPException(status_code=400, detail="Name cannot be blank.")
    email = normalize_email(payload.email)
    password_hash_value = hash_password(payload.password)
    stamp = now_str()

    with closing(get_connection()) as conn:
        conn.execute("BEGIN IMMEDIATE")
        try:
            is_first_user = (
                conn.execute("SELECT COUNT(*) FROM users").fetchone()[0] == 0
            )
            cursor = conn.execute(
                """
                INSERT INTO users (name, email, password_hash, created_at)
                VALUES (?, ?, ?, ?)
                """,
                (name, email, password_hash_value, stamp),
            )
            user_id = cursor.lastrowid
            if is_first_user:
                for table in ("notes", "documents", "chat_sessions"):
                    conn.execute(
                        f"UPDATE {table} SET user_id = ? WHERE user_id IS NULL",
                        (user_id,),
                    )
            conn.commit()
        except sqlite3.IntegrityError as exc:
            conn.rollback()
            raise HTTPException(
                status_code=409,
                detail="An account with this email already exists.",
            ) from exc

        row = conn.execute(
            """
            SELECT id, name, email, created_at, token_version
            FROM users WHERE id = ?
            """,
            (user_id,),
        ).fetchone()

    user = row_to_user(row)
    token = create_access_token(user["id"], user["email"], row["token_version"])
    set_auth_cookie(response, token)
    return {
        "access_token": token,
        "token_type": "bearer",
        "user": user,
    }


@app.post("/api/auth/login")
def login_user(payload: LoginRequest, request: Request, response: Response):
    check_auth_rate_limit(request, "login", payload.email)
    email = normalize_email(payload.email)
    with closing(get_connection()) as conn:
        row = conn.execute(
            """
            SELECT id, name, email, password_hash, created_at, token_version
            FROM users WHERE email = ?
            """,
            (email,),
        ).fetchone()

    if row is None or not verify_password(payload.password, row["password_hash"]):
        raise HTTPException(
            status_code=401,
            detail="Invalid email or password.",
        )

    user = row_to_user(row)
    token = create_access_token(user["id"], user["email"], row["token_version"])
    set_auth_cookie(response, token)
    return {
        "access_token": token,
        "token_type": "bearer",
        "user": user,
    }


@app.post("/api/auth/forgot-password")
def forgot_password(
    payload: ForgotPasswordRequest,
    request: Request,
    background_tasks: BackgroundTasks,
):
    check_auth_rate_limit(request, "forgot-password", payload.email)
    email = payload.email.strip().lower()
    base_url = get_password_reset_base_url()
    if not base_url or not EMAIL_RE.fullmatch(email):
        return {"message": PASSWORD_RESET_MESSAGE}

    now = int(time.time())
    with closing(get_connection()) as conn:
        conn.execute("BEGIN IMMEDIATE")
        user = conn.execute(
            "SELECT id, email FROM users WHERE email = ?",
            (email,),
        ).fetchone()
        if user is not None:
            conn.execute(
                """
                UPDATE password_reset_tokens
                SET used_at = ?
                WHERE user_id = ? AND used_at IS NULL
                """,
                (now, user["id"]),
            )
            token = secrets.token_urlsafe(32)
            token_hash = hashlib.sha256(token.encode("utf-8")).hexdigest()
            expires_at = now + PASSWORD_RESET_EXPIRE_MINUTES * 60
            conn.execute(
                """
                INSERT INTO password_reset_tokens
                    (user_id, token_hash, expires_at, created_at)
                VALUES (?, ?, ?, ?)
                """,
                (user["id"], token_hash, expires_at, now),
            )
        conn.commit()

    if user is not None:
        reset_url = f"{base_url}/?{urlencode({'reset_token': token})}"
        background_tasks.add_task(
            send_password_reset_email,
            user["email"],
            reset_url,
            PASSWORD_RESET_EXPIRE_MINUTES,
        )
    return {"message": PASSWORD_RESET_MESSAGE}


@app.post("/api/auth/reset-password")
def reset_password(
    payload: ResetPasswordRequest,
    request: Request,
    response: Response,
    background_tasks: BackgroundTasks,
):
    check_auth_rate_limit(request, "reset-password")
    token_hash = hashlib.sha256(payload.token.encode("utf-8")).hexdigest()
    now = int(time.time())

    with closing(get_connection()) as conn:
        conn.execute("BEGIN IMMEDIATE")
        reset_token = conn.execute(
            """
            SELECT id, user_id, token_hash
            FROM password_reset_tokens
            WHERE token_hash = ?
            """,
            (token_hash,),
        ).fetchone()
        if reset_token is None or not hmac.compare_digest(
            reset_token["token_hash"], token_hash
        ):
            conn.rollback()
            raise HTTPException(
                status_code=400,
                detail="Invalid or expired password reset token.",
            )

        consumed = conn.execute(
            """
            UPDATE password_reset_tokens
            SET used_at = ?
            WHERE id = ? AND used_at IS NULL AND expires_at > ?
            """,
            (now, reset_token["id"], now),
        )
        if consumed.rowcount != 1:
            conn.rollback()
            raise HTTPException(
                status_code=400,
                detail="Invalid or expired password reset token.",
            )

        user = conn.execute(
            """
            SELECT email, COALESCE(token_version, 0) AS token_version
            FROM users WHERE id = ?
            """,
            (reset_token["user_id"],),
        ).fetchone()
        if user is None:
            conn.rollback()
            raise HTTPException(
                status_code=400,
                detail="Invalid or expired password reset token.",
            )

        conn.execute(
            """
            UPDATE password_reset_tokens
            SET used_at = ?
            WHERE user_id = ? AND used_at IS NULL
            """,
            (now, reset_token["user_id"]),
        )
        new_password_hash = hash_password(payload.new_password)
        new_version = int(user["token_version"]) + 1
        updated_user = conn.execute(
            """
            UPDATE users
            SET password_hash = ?, token_version = ?
            WHERE id = ?
            """,
            (new_password_hash, new_version, reset_token["user_id"]),
        )
        if updated_user.rowcount != 1:
            conn.rollback()
            raise HTTPException(
                status_code=400,
                detail="Invalid or expired password reset token.",
            )
        conn.commit()

    clear_auth_cookie(response)
    background_tasks.add_task(send_password_changed_email, user["email"])
    return {
        "message": "Your password has been reset. Please sign in with your new password."
    }


@app.get("/api/auth/me")
def get_me(current_user: dict = Depends(get_current_user)):
    return current_user


@app.post("/api/auth/logout")
def logout_user(response: Response):
    clear_auth_cookie(response)
    return {"logged_out": True}


@app.post("/api/auth/change-password")
def change_password(
    payload: ChangePasswordRequest,
    request: Request,
    response: Response,
    current_user: dict = Depends(get_current_user),
):
    check_auth_rate_limit(request, "change-password", current_user["email"])
    if payload.current_password == payload.new_password:
        raise HTTPException(
            status_code=400,
            detail="New password must be different from your current password.",
        )

    with closing(get_connection()) as conn:
        row = conn.execute(
            """
            SELECT id, email, password_hash,
                   COALESCE(token_version, 0) AS token_version
            FROM users WHERE id = ?
            """,
            (current_user["id"],),
        ).fetchone()
        if row is None or not verify_password(
            payload.current_password, row["password_hash"]
        ):
            raise HTTPException(status_code=401, detail="Current password is incorrect.")

        new_version = int(row["token_version"]) + 1
        conn.execute(
            """
            UPDATE users
            SET password_hash = ?, token_version = ?
            WHERE id = ?
            """,
            (
                hash_password(payload.new_password),
                new_version,
                current_user["id"],
            ),
        )
        conn.commit()

    fresh_token = create_access_token(
        current_user["id"], current_user["email"], new_version
    )
    set_auth_cookie(response, fresh_token)
    return {
        "updated": True,
        "access_token": fresh_token,
        "token_type": "bearer",
    }


@app.delete("/api/auth/account")
def delete_account(
    payload: DeleteAccountRequest,
    request: Request,
    response: Response,
    current_user: dict = Depends(get_current_user),
):
    check_auth_rate_limit(request, "delete-account", current_user["email"])
    with closing(get_connection()) as conn:
        row = conn.execute(
            "SELECT password_hash FROM users WHERE id = ?",
            (current_user["id"],),
        ).fetchone()
        if row is None or not verify_password(payload.password, row["password_hash"]):
            raise HTTPException(status_code=401, detail="Password is incorrect.")
        conn.execute(
            """
            DELETE FROM document_chunks
            WHERE document_id IN (
                SELECT id FROM documents WHERE user_id = ?
            )
            """,
            (current_user["id"],),
        )
        conn.execute(
            """
            DELETE FROM chat_messages
            WHERE session_id IN (
                SELECT id FROM chat_sessions WHERE user_id = ?
            )
            """,
            (current_user["id"],),
        )
        conn.execute("DELETE FROM documents WHERE user_id = ?", (current_user["id"],))
        conn.execute(
            "DELETE FROM chat_sessions WHERE user_id = ?", (current_user["id"],)
        )
        conn.execute("DELETE FROM notes WHERE user_id = ?", (current_user["id"],))
        conn.execute("DELETE FROM users WHERE id = ?", (current_user["id"],))
        conn.commit()

    clear_auth_cookie(response)
    return {"deleted": True}


@app.get("/api/stats")
def get_workspace_stats(current_user: dict = Depends(get_current_user)):
    user_id = current_user["id"]
    with closing(get_connection()) as conn:
        notes_count = conn.execute(
            "SELECT COUNT(*) FROM notes WHERE user_id = ?", (user_id,)
        ).fetchone()[0]
        embedded_notes = conn.execute(
            "SELECT COUNT(*) FROM notes WHERE user_id = ? AND embedding IS NOT NULL",
            (user_id,),
        ).fetchone()[0]
        documents_count = conn.execute(
            "SELECT COUNT(*) FROM documents WHERE user_id = ?", (user_id,)
        ).fetchone()[0]
        chunks_count = conn.execute(
            """
            SELECT COUNT(*) FROM document_chunks c
            JOIN documents d ON d.id = c.document_id
            WHERE d.user_id = ?
            """,
            (user_id,),
        ).fetchone()[0]
        embedded_chunks = conn.execute(
            """
            SELECT COUNT(*) FROM document_chunks c
            JOIN documents d ON d.id = c.document_id
            WHERE d.user_id = ? AND c.embedding IS NOT NULL
            """,
            (user_id,),
        ).fetchone()[0]
        sessions_count = conn.execute(
            "SELECT COUNT(*) FROM chat_sessions WHERE user_id = ?", (user_id,)
        ).fetchone()[0]

    return {
        "notes_count": notes_count,
        "embedded_notes_count": embedded_notes,
        "documents_count": documents_count,
        "chunks_count": chunks_count,
        "embedded_chunks_count": embedded_chunks,
        "sessions_count": sessions_count,
    }


# ---------- Notes CRUD & Related Links ----------

@app.get("/api/notes")
def list_notes(
    q: Optional[str] = Query(default=None, description="Search keyword"),
    saved_only: bool = Query(default=False),
    current_user: dict = Depends(get_current_user),
):
    with closing(get_connection()) as conn:
        rows = conn.execute(
            "SELECT * FROM notes WHERE user_id = ? ORDER BY id DESC",
            (current_user["id"],),
        ).fetchall()

    notes = [row_to_note(row) for row in rows]
    if saved_only:
        notes = [n for n in notes if n["saved"]]

    if q and q.strip():
        needle = q.strip().lower()
        notes = [
            n
            for n in notes
            if needle in n["title"].lower()
            or needle in n["category"].lower()
            or needle in n["summary"].lower()
            or any(needle in tag.lower() for tag in n["tags"])
        ]
    return notes


@app.post("/api/notes", status_code=201)
def create_note(
    payload: NoteCreate,
    current_user: dict = Depends(get_current_user),
):
    title, category, cleaned_tags, summary = prepare_note_fields(
        payload.title, payload.category, payload.tags, payload.summary
    )
    updated = now_str()

    vectors, _ = embed_texts(
        [format_note_for_embedding(title, category, cleaned_tags, summary)],
        task_type="RETRIEVAL_DOCUMENT",
    )
    emb_json = serialize_embedding(vectors[0] if vectors else None)

    with closing(get_connection()) as conn:
        cursor = conn.execute(
            """
            INSERT INTO notes (title, category, tags, updated, saved, summary, embedding, user_id)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                title,
                category,
                json.dumps(cleaned_tags),
                updated,
                int(payload.saved),
                summary,
                emb_json,
                current_user["id"],
            ),
        )
        conn.commit()
        row = conn.execute(
            "SELECT * FROM notes WHERE id = ? AND user_id = ?",
            (cursor.lastrowid, current_user["id"]),
        ).fetchone()

    return row_to_note(row)


@app.put("/api/notes/{note_id}")
def update_note(
    note_id: int,
    payload: NoteUpdate,
    current_user: dict = Depends(get_current_user),
):
    title, category, cleaned_tags, summary = prepare_note_fields(
        payload.title, payload.category, payload.tags, payload.summary
    )
    updated = now_str()

    with closing(get_connection()) as conn:
        row = conn.execute(
            "SELECT * FROM notes WHERE id = ? AND user_id = ?",
            (note_id, current_user["id"]),
        ).fetchone()
        if row is None:
            raise HTTPException(status_code=404, detail="Note not found")

    existing_tags = json.loads(row["tags"])
    content_changed = (
        title != row["title"]
        or category != row["category"]
        or cleaned_tags != existing_tags
        or summary != row["summary"]
    )
    if content_changed or not row["embedding"]:
        vectors, _ = embed_texts(
            [format_note_for_embedding(title, category, cleaned_tags, summary)],
            task_type="RETRIEVAL_DOCUMENT",
        )
        emb_json = serialize_embedding(vectors[0] if vectors else None)
    else:
        emb_json = row["embedding"]

    new_saved = int(payload.saved) if payload.saved is not None else row["saved"]
    with closing(get_connection()) as conn:
        conn.execute(
            """
            UPDATE notes
            SET title = ?, category = ?, tags = ?, updated = ?, saved = ?, summary = ?, embedding = ?
            WHERE id = ? AND user_id = ?
            """,
            (
                title,
                category,
                json.dumps(cleaned_tags),
                updated,
                new_saved,
                summary,
                emb_json,
                note_id,
                current_user["id"],
            ),
        )
        conn.commit()
        updated_row = conn.execute(
            "SELECT * FROM notes WHERE id = ? AND user_id = ?",
            (note_id, current_user["id"]),
        ).fetchone()

    return row_to_note(updated_row)


@app.patch("/api/notes/{note_id}/bookmark")
def toggle_bookmark(note_id: int, current_user: dict = Depends(get_current_user)):
    with closing(get_connection()) as conn:
        row = conn.execute(
            "SELECT * FROM notes WHERE id = ? AND user_id = ?",
            (note_id, current_user["id"]),
        ).fetchone()
        if row is None:
            raise HTTPException(status_code=404, detail="Note not found")

        new_saved = 0 if row["saved"] else 1
        conn.execute(
            "UPDATE notes SET saved = ? WHERE id = ? AND user_id = ?",
            (new_saved, note_id, current_user["id"]),
        )
        conn.commit()
        updated_row = conn.execute(
            "SELECT * FROM notes WHERE id = ? AND user_id = ?",
            (note_id, current_user["id"]),
        ).fetchone()

    return row_to_note(updated_row)


@app.delete("/api/notes/{note_id}")
def delete_note(note_id: int, current_user: dict = Depends(get_current_user)):
    with closing(get_connection()) as conn:
        cursor = conn.execute(
            "DELETE FROM notes WHERE id = ? AND user_id = ?",
            (note_id, current_user["id"]),
        )
        conn.commit()

    if cursor.rowcount == 0:
        raise HTTPException(status_code=404, detail="Note not found")

    return {"deleted": True, "id": note_id}


_GRAPH_STOP_WORDS = {
    "the",
    "and",
    "for",
    "that",
    "with",
    "this",
    "from",
    "are",
    "was",
    "were",
    "have",
    "has",
    "had",
    "not",
    "but",
    "your",
    "you",
    "can",
    "into",
    "about",
    "using",
    "use",
    "used",
    "will",
    "more",
    "than",
    "when",
    "what",
    "how",
}


def _parse_graph_embedding(raw: Optional[str]) -> Optional[list[float]]:
    if not raw:
        return None
    try:
        vec = json.loads(raw)
        if isinstance(vec, list) and vec:
            return [float(value) for value in vec]
    except (ValueError, TypeError):
        return None
    return None


def _cosine_similarity(a: list[float], b: list[float]) -> float:
    if len(a) != len(b):
        return 0.0
    dot = sum(x * y for x, y in zip(a, b))
    norm_a = math.sqrt(sum(x * x for x in a))
    norm_b = math.sqrt(sum(y * y for y in b))
    if norm_a == 0.0 or norm_b == 0.0:
        return 0.0
    return max(0.0, min(1.0, dot / (norm_a * norm_b)))


def _keywords(text: str) -> set[str]:
    return {
        token
        for token in re.findall(r"[a-z0-9][a-z0-9+#.-]{2,}", text.lower())
        if token not in _GRAPH_STOP_WORDS and not token.isdigit()
    }


def _safe_load_tags(raw: Optional[str]) -> list[str]:
    try:
        tags = json.loads(raw or "[]")
    except (ValueError, TypeError):
        return []
    if not isinstance(tags, list):
        return []
    return [tag for tag in tags if isinstance(tag, str)]


@app.get("/api/notes/graph")
def get_knowledge_graph(
    max_edges_per_node: int = Query(default=3, ge=1, le=6),
    current_user: dict = Depends(get_current_user),
):
    with closing(get_connection()) as conn:
        rows = conn.execute(
            """
            SELECT id, title, category, tags, summary, updated, saved, embedding
            FROM notes WHERE user_id = ? ORDER BY id DESC
            """,
            (current_user["id"],),
        ).fetchall()

    items = []
    for row in rows:
        tags = _safe_load_tags(row["tags"])
        items.append(
            {
                "id": row["id"],
                "title": row["title"],
                "category": row["category"],
                "tags": tags,
                "summary": row["summary"],
                "updated": row["updated"],
                "saved": bool(row["saved"]),
                "vec": _parse_graph_embedding(row["embedding"]),
                "tag_set": {tag.lower() for tag in tags},
                "kw_set": _keywords(
                    f"{row['title']} {row['category']} {' '.join(tags)} "
                    f"{row['summary']}"
                ),
            }
        )

    best_by_pair: dict[tuple[int, int], dict] = {}
    uses_embeddings = False

    for index, item in enumerate(items):
        candidates = []
        for other_index, other in enumerate(items):
            if index == other_index:
                continue
            shared_tags = sorted(item["tag_set"] & other["tag_set"])
            keyword_union = item["kw_set"] | other["kw_set"]
            keyword_score = (
                len(item["kw_set"] & other["kw_set"]) / len(keyword_union)
                if keyword_union
                else 0.0
            )
            tag_union = item["tag_set"] | other["tag_set"]
            tag_score = len(shared_tags) / len(tag_union) if tag_union else 0.0
            overlap = min(1.0, 0.55 * tag_score + 0.45 * keyword_score)

            if (
                item["vec"]
                and other["vec"]
                and len(item["vec"]) == len(other["vec"])
            ):
                cosine = _cosine_similarity(item["vec"], other["vec"])
                weight = 0.78 * cosine + 0.22 * overlap
                mode = "embedding"
                min_threshold = 0.42
            else:
                weight = overlap
                mode = "keyword"
                min_threshold = 0.14

            if weight >= min_threshold or shared_tags:
                final_weight = round(
                    max(weight, 0.18 if shared_tags else weight), 3
                )
                candidates.append(
                    (final_weight, other["id"], shared_tags, mode)
                )

        candidates.sort(key=lambda entry: entry[0], reverse=True)
        for weight, target_id, shared_tags, mode in candidates[:max_edges_per_node]:
            if mode == "embedding":
                uses_embeddings = True
            pair = (min(item["id"], target_id), max(item["id"], target_id))
            previous = best_by_pair.get(pair)
            if previous is None or weight > previous["weight"]:
                best_by_pair[pair] = {
                    "source": pair[0],
                    "target": pair[1],
                    "weight": weight,
                    "shared_tags": shared_tags,
                    "mode": mode,
                }

    nodes = [
        {
            "id": item["id"],
            "title": item["title"],
            "category": item["category"],
            "tags": item["tags"],
            "summary": item["summary"][:180]
            + ("..." if len(item["summary"]) > 180 else ""),
            "updated": item["updated"],
            "saved": item["saved"],
            "has_embedding": item["vec"] is not None,
        }
        for item in items
    ]
    return {
        "mode": "hybrid-embedding" if uses_embeddings else "keyword-fallback",
        "nodes": nodes,
        "edges": list(best_by_pair.values()),
    }


@app.get("/api/notes/{note_id}/related")
def get_related_notes(
    note_id: int,
    limit: int = Query(default=3, ge=1, le=6),
    current_user: dict = Depends(get_current_user),
):
    with closing(get_connection()) as conn:
        rows = conn.execute(
            "SELECT * FROM notes WHERE user_id = ? ORDER BY id DESC",
            (current_user["id"],),
        ).fetchall()

    all_notes = [
        {
            "id": r["id"],
            "title": r["title"],
            "category": r["category"],
            "tags": json.loads(r["tags"]),
            "summary": r["summary"],
            "embedding": r["embedding"],
        }
        for r in rows
    ]
    target = next((n for n in all_notes if n["id"] == note_id), None)
    if target is None:
        raise HTTPException(status_code=404, detail="Note not found")

    related, mode = find_related_notes(target, all_notes, top_k=limit)
    return {"note_id": note_id, "mode": mode, "related": related}


@app.post("/api/notes/suggest")
def suggest_note_tags_and_polish(
    payload: NoteSuggestRequest,
    _current_user: dict = Depends(get_current_user),
):
    raw_summary = payload.summary.strip()
    if not raw_summary:
        raise HTTPException(
            status_code=400,
            detail="Write some note content before running Auto-Tag & Polish.",
        )
    if not is_gemini_configured():
        return fallback_note_suggestions(
            payload.title, payload.category, raw_summary
        )
    return suggest_note_metadata(payload.title, payload.category, raw_summary)


# ---------- Documents, Chunks, Summaries & Export ----------

@app.get("/api/documents")
def list_documents(current_user: dict = Depends(get_current_user)):
    with closing(get_connection()) as conn:
        rows = conn.execute(
            "SELECT * FROM documents WHERE user_id = ? ORDER BY id DESC",
            (current_user["id"],),
        ).fetchall()
    return [row_to_document(row) for row in rows]


@app.post("/api/upload", status_code=201)
async def upload_document(
    file: UploadFile = File(...),
    current_user: dict = Depends(get_current_user),
):
    safe_name = Path(file.filename or "document.txt").name
    data = await file.read(MAX_UPLOAD_BYTES + 1)
    if len(data) > MAX_UPLOAD_BYTES:
        raise HTTPException(
            status_code=413,
            detail="File exceeds the 10 MB upload limit.",
        )

    text, file_type = extract_text_from_bytes(safe_name, data)
    chunks = chunk_text(text)

    if not chunks:
        raise HTTPException(
            status_code=400, detail="Could not split document into text chunks."
        )

    vectors, _ = embed_texts(chunks, task_type="RETRIEVAL_DOCUMENT")
    uploaded = now_str()

    with closing(get_connection()) as conn:
        cursor = conn.execute(
            """
            INSERT INTO documents (filename, file_type, char_count, chunk_count, uploaded, user_id)
            VALUES (?, ?, ?, ?, ?, ?)
            """,
            (
                safe_name,
                file_type,
                len(text),
                len(chunks),
                uploaded,
                current_user["id"],
            ),
        )
        doc_id = cursor.lastrowid
        conn.executemany(
            """
            INSERT INTO document_chunks (document_id, chunk_index, content, embedding)
            VALUES (?, ?, ?, ?)
            """,
            [
                (doc_id, idx, piece, serialize_embedding(vec))
                for idx, (piece, vec) in enumerate(zip(chunks, vectors))
            ],
        )
        conn.commit()
        row = conn.execute(
            "SELECT * FROM documents WHERE id = ? AND user_id = ?",
            (doc_id, current_user["id"]),
        ).fetchone()

    result = row_to_document(row)
    result["chunks_embedded"] = sum(1 for v in vectors if v is not None)
    return result


@app.delete("/api/documents/{doc_id}")
def delete_document(doc_id: int, current_user: dict = Depends(get_current_user)):
    with closing(get_connection()) as conn:
        cursor = conn.execute(
            "DELETE FROM documents WHERE id = ? AND user_id = ?",
            (doc_id, current_user["id"]),
        )
        conn.commit()

    if cursor.rowcount == 0:
        raise HTTPException(status_code=404, detail="Document not found")

    return {"deleted": True, "id": doc_id}


@app.get("/api/documents/{doc_id}/chunks")
def get_document_chunks(
    doc_id: int,
    current_user: dict = Depends(get_current_user),
):
    with closing(get_connection()) as conn:
        doc_row = conn.execute(
            "SELECT * FROM documents WHERE id = ? AND user_id = ?",
            (doc_id, current_user["id"]),
        ).fetchone()
        if doc_row is None:
            raise HTTPException(status_code=404, detail="Document not found")
        chunk_rows = conn.execute(
            """
            SELECT c.id, c.chunk_index, c.content, c.embedding
            FROM document_chunks c
            JOIN documents d ON d.id = c.document_id
            WHERE c.document_id = ? AND d.user_id = ?
            ORDER BY c.chunk_index ASC
            """,
            (doc_id, current_user["id"]),
        ).fetchall()

    return {
        "document": row_to_document(doc_row),
        "chunks": [
            {
                "id": r["id"],
                "chunk_index": r["chunk_index"],
                "content": r["content"],
                "has_embedding": bool(r["embedding"]),
            }
            for r in chunk_rows
        ],
    }


@app.post("/api/documents/{doc_id}/summarize")
def summarize_document(
    doc_id: int,
    current_user: dict = Depends(get_current_user),
):
    with closing(get_connection()) as conn:
        doc_row = conn.execute(
            "SELECT * FROM documents WHERE id = ? AND user_id = ?",
            (doc_id, current_user["id"]),
        ).fetchone()
        if doc_row is None:
            raise HTTPException(status_code=404, detail="Document not found")
        chunk_rows = conn.execute(
            """
            SELECT c.chunk_index, c.content
            FROM document_chunks c
            JOIN documents d ON d.id = c.document_id
            WHERE c.document_id = ? AND d.user_id = ?
            ORDER BY c.chunk_index ASC
            LIMIT 10
            """,
            (doc_id, current_user["id"]),
        ).fetchall()

    if not chunk_rows:
        raise HTTPException(status_code=400, detail="Document has no text chunks.")

    doc = row_to_document(doc_row)
    truncated = doc["chunk_count"] > 10

    if not is_gemini_configured():
        preview = "\n\n".join(
            f"Passage {r['chunk_index'] + 1}: {r['content'][:300]}..."
            for r in chunk_rows[:3]
        )
        return {
            "title": f"Summary: {doc['filename']}",
            "summary": f"(Keyword fallback mode — no Gemini key)\n\n{preview}",
            "mode": "keyword-fallback",
            "truncated": truncated,
        }

    context_items = [
        {
            "context": (
                f"[Document] {doc['filename']} (Passage {r['chunk_index'] + 1})\n"
                f"{r['content']}"
            )
        }
        for r in chunk_rows
    ]
    summary_text = generate_chat_reply(
        prompt=(
            f'Create a concise, structured summary of "{doc["filename"]}" '
            "with key takeaways as bullet points."
        ),
        context_items=context_items,
        history=[],
        scope_label=f'Document "{doc["filename"]}"',
    )
    return {
        "title": f"Summary: {doc['filename']}",
        "summary": summary_text,
        "mode": "gemini",
        "truncated": truncated,
    }


@app.get("/api/export")
def export_workspace(current_user: dict = Depends(get_current_user)):
    with closing(get_connection()) as conn:
        note_rows = conn.execute(
            "SELECT * FROM notes WHERE user_id = ? ORDER BY id DESC",
            (current_user["id"],),
        ).fetchall()
        doc_rows = conn.execute(
            "SELECT * FROM documents WHERE user_id = ? ORDER BY id DESC",
            (current_user["id"],),
        ).fetchall()

    payload = {
        "exported_at": now_str(),
        "app": "BrainSpace AI",
        "notes": [row_to_note(r) for r in note_rows],
        "documents": [row_to_document(r) for r in doc_rows],
    }
    filename = f"brainspace-backup-{datetime.now().strftime('%Y-%m-%d')}.json"
    return Response(
        content=json.dumps(payload, indent=2),
        media_type="application/json",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


@app.post("/api/import")
def import_workspace(
    payload: ImportRequest,
    current_user: dict = Depends(get_current_user),
):
    if not payload.notes:
        raise HTTPException(
            status_code=400,
            detail="Backup file contains no notes to import.",
        )
    if len(payload.notes) > 500:
        raise HTTPException(
            status_code=400,
            detail="Backup import is limited to 500 notes per request.",
        )

    with closing(get_connection()) as conn:
        existing_rows = conn.execute(
            "SELECT id, title FROM notes WHERE user_id = ? ORDER BY id ASC",
            (current_user["id"],),
        ).fetchall()
    existing_by_title = {
        row["title"].strip().lower(): row["id"] for row in existing_rows
    }

    to_insert: list[tuple[str, str, list[str], str, int, str]] = []
    to_update: list[tuple[int, str, str, list[str], str, int, str]] = []
    seen_in_batch: set[str] = set()
    skipped = 0
    default_stamp = now_str()

    for item in payload.notes:
        try:
            title, category, cleaned_tags, summary = prepare_note_fields(
                item.title,
                item.category or "AI Concepts",
                item.tags or [],
                item.summary,
            )
        except HTTPException:
            skipped += 1
            continue

        key = title.lower()
        if key in seen_in_batch:
            skipped += 1
            continue
        seen_in_batch.add(key)

        stamp = (item.updated or "").strip()[:32] or default_stamp
        saved_int = int(bool(item.saved))

        if key in existing_by_title:
            if not payload.overwrite_existing:
                skipped += 1
                continue
            to_update.append(
                (
                    existing_by_title[key],
                    title,
                    category,
                    cleaned_tags,
                    summary,
                    saved_int,
                    stamp,
                )
            )
        else:
            to_insert.append((title, category, cleaned_tags, summary, saved_int, stamp))

    texts_to_embed = [
        format_note_for_embedding(title, category, tags, summary)
        for title, category, tags, summary, _, _ in to_insert
    ] + [
        format_note_for_embedding(title, category, tags, summary)
        for _, title, category, tags, summary, _, _ in to_update
    ]

    if texts_to_embed and is_gemini_configured():
        vectors, warning = embed_texts(
            texts_to_embed, task_type="RETRIEVAL_DOCUMENT"
        )
    else:
        vectors = [None] * len(texts_to_embed)
        warning = None

    insert_vecs = vectors[: len(to_insert)]
    update_vecs = vectors[len(to_insert) :]
    embedded_count = sum(1 for vector in vectors if vector is not None)

    with closing(get_connection()) as conn:
        for (title, category, tags, summary, saved_int, stamp), vector in zip(
            to_insert, insert_vecs
        ):
            conn.execute(
                """
                INSERT INTO notes (title, category, tags, updated, saved, summary, embedding, user_id)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    title,
                    category,
                    json.dumps(tags),
                    stamp,
                    saved_int,
                    summary,
                    serialize_embedding(vector),
                    current_user["id"],
                ),
            )

        for (
            note_id,
            title,
            category,
            tags,
            summary,
            saved_int,
            stamp,
        ), vector in zip(to_update, update_vecs):
            conn.execute(
                """
                UPDATE notes
                SET title = ?, category = ?, tags = ?, updated = ?, saved = ?, summary = ?,
                    embedding = COALESCE(?, embedding)
                WHERE id = ? AND user_id = ?
                """,
                (
                    title,
                    category,
                    json.dumps(tags),
                    stamp,
                    saved_int,
                    summary,
                    serialize_embedding(vector),
                    note_id,
                    current_user["id"],
                ),
            )
        conn.commit()

    docs_note = (
        "Backup document entries are metadata-only; re-upload the original PDF/TXT/MD files in Documents if needed."
        if payload.documents
        else None
    )

    return {
        "imported": len(to_insert),
        "updated": len(to_update),
        "skipped": skipped,
        "embedded": embedded_count,
        "warning": warning,
        "documents_note": docs_note,
    }


@app.post("/api/embeddings/reindex")
def reindex_embeddings(
    force: bool = Query(default=False),
    current_user: dict = Depends(get_current_user),
):
    if not is_gemini_configured():
        raise HTTPException(
            status_code=400,
            detail="Configure GEMINI_API_KEY in backend/.env before generating embeddings.",
        )

    with closing(get_connection()) as conn:
        note_query = (
            "SELECT * FROM notes WHERE user_id = ?"
            if force
            else "SELECT * FROM notes WHERE user_id = ? AND embedding IS NULL"
        )
        chunk_query = """
            SELECT c.id, c.content
            FROM document_chunks c
            JOIN documents d ON d.id = c.document_id
            WHERE d.user_id = ?
        """
        if not force:
            chunk_query += " AND c.embedding IS NULL"
        note_rows = conn.execute(note_query, (current_user["id"],)).fetchall()
        chunk_rows = conn.execute(chunk_query, (current_user["id"],)).fetchall()

    notes_indexed = 0
    chunks_indexed = 0
    warning: Optional[str] = None

    if note_rows:
        note_texts = [
            format_note_for_embedding(
                r["title"], r["category"], json.loads(r["tags"]), r["summary"]
            )
            for r in note_rows
        ]
        note_vecs, note_err = embed_texts(note_texts, task_type="RETRIEVAL_DOCUMENT")
        warning = warning or note_err
        with closing(get_connection()) as conn:
            for row, vec in zip(note_rows, note_vecs):
                if vec is not None:
                    conn.execute(
                        "UPDATE notes SET embedding = ? WHERE id = ? AND user_id = ?",
                        (serialize_embedding(vec), row["id"], current_user["id"]),
                    )
                    notes_indexed += 1
            conn.commit()

    if chunk_rows:
        chunk_texts = [r["content"] for r in chunk_rows]
        chunk_vecs, chunk_err = embed_texts(chunk_texts, task_type="RETRIEVAL_DOCUMENT")
        warning = warning or chunk_err
        with closing(get_connection()) as conn:
            for row, vec in zip(chunk_rows, chunk_vecs):
                if vec is not None:
                    conn.execute(
                        """
                        UPDATE document_chunks SET embedding = ?
                        WHERE id = ? AND document_id IN (
                            SELECT id FROM documents WHERE user_id = ?
                        )
                        """,
                        (
                            serialize_embedding(vec),
                            row["id"],
                            current_user["id"],
                        ),
                    )
                    chunks_indexed += 1
            conn.commit()

    with closing(get_connection()) as conn:
        notes_count = conn.execute(
            "SELECT COUNT(*) FROM notes WHERE user_id = ?",
            (current_user["id"],),
        ).fetchone()[0]
        embedded_notes = conn.execute(
            "SELECT COUNT(*) FROM notes WHERE user_id = ? AND embedding IS NOT NULL",
            (current_user["id"],),
        ).fetchone()[0]
        chunks_count = conn.execute(
            """
            SELECT COUNT(*) FROM document_chunks c
            JOIN documents d ON d.id = c.document_id
            WHERE d.user_id = ?
            """,
            (current_user["id"],),
        ).fetchone()[0]
        embedded_chunks = conn.execute(
            """
            SELECT COUNT(*) FROM document_chunks c
            JOIN documents d ON d.id = c.document_id
            WHERE d.user_id = ? AND c.embedding IS NOT NULL
            """,
            (current_user["id"],),
        ).fetchone()[0]

    return {
        "notes_indexed": notes_indexed,
        "chunks_indexed": chunks_indexed,
        "notes_count": notes_count,
        "embedded_notes_count": embedded_notes,
        "chunks_count": chunks_count,
        "embedded_chunks_count": embedded_chunks,
        "embed_model": get_embed_model(),
        "warning": warning,
    }


# ---------- Interactive Study Mode ----------

@app.post("/api/study/generate")
def generate_study_set(
    payload: StudyRequest,
    current_user: dict = Depends(get_current_user),
):
    if payload.scope == "document" and payload.document_id is None:
        raise HTTPException(
            status_code=400, detail="Select a document for document-scoped study sets."
        )
    if payload.scope == "category" and not (payload.category and payload.category.strip()):
        raise HTTPException(
            status_code=400, detail="Select a category for category-scoped study sets."
        )

    context_items: list[dict] = []
    scope_label = "All saved notes and uploaded documents"

    with closing(get_connection()) as conn:
        if payload.scope in {"all", "notes", "category"}:
            rows = conn.execute(
                "SELECT * FROM notes WHERE user_id = ? ORDER BY id DESC",
                (current_user["id"],),
            ).fetchall()
            if payload.scope == "category":
                target_cat = payload.category.strip().lower()
                rows = [r for r in rows if r["category"].lower() == target_cat]
                scope_label = f'Category "{payload.category.strip()}"'
            elif payload.scope == "notes":
                scope_label = "Saved notes only"

            for r in rows[:10]:
                tags = json.loads(r["tags"])
                context_items.append(
                    {
                        "title": r["title"],
                        "snippet": r["summary"],
                        "context": (
                            f"[Note] Title: {r['title']}\n"
                            f"Category: {r['category']}\n"
                            f"Tags: {', '.join(tags)}\n"
                            f"Content: {r['summary']}"
                        ),
                    }
                )

        if payload.scope in {"all", "documents", "document"}:
            if payload.scope == "document":
                doc_row = conn.execute(
                    "SELECT filename FROM documents WHERE id = ? AND user_id = ?",
                    (payload.document_id, current_user["id"]),
                ).fetchone()
                if doc_row is None:
                    raise HTTPException(status_code=404, detail="Selected document not found")
                scope_label = f'Document "{doc_row["filename"]}"'
                chunk_rows = conn.execute(
                    """
                    SELECT c.chunk_index, c.content, d.filename
                    FROM document_chunks c
                    JOIN documents d ON d.id = c.document_id
                    WHERE c.document_id = ? AND d.user_id = ?
                    ORDER BY c.chunk_index ASC
                    LIMIT 12
                    """,
                    (payload.document_id, current_user["id"]),
                ).fetchall()
            else:
                if payload.scope == "documents":
                    scope_label = "Uploaded documents only"
                chunk_rows = conn.execute(
                    """
                    SELECT c.chunk_index, c.content, d.filename
                    FROM document_chunks c
                    JOIN documents d ON d.id = c.document_id
                    WHERE d.user_id = ?
                    ORDER BY c.document_id DESC, c.chunk_index ASC
                    LIMIT 8
                    """,
                    (current_user["id"],),
                ).fetchall()

            for c in chunk_rows:
                context_items.append(
                    {
                        "title": c["filename"],
                        "snippet": c["content"][:320],
                        "context": (
                            f"[Document] Title: {c['filename']} "
                            f"(Passage {c['chunk_index'] + 1})\n"
                            f"Content: {c['content']}"
                        ),
                    }
                )

    if not context_items:
        raise HTTPException(
            status_code=400,
            detail=f"No saved content found for {scope_label}. Add notes or upload a document first.",
        )

    if not is_gemini_configured():
        if payload.mode == "quiz":
            raise HTTPException(
                status_code=400,
                detail="Configure GEMINI_API_KEY in backend/.env to generate MCQ quizzes.",
            )
        return {
            "mode": "flashcards",
            "scope_label": scope_label,
            "items": [
                {
                    "front": f"What are the key points of {item['title']}?",
                    "back": item["snippet"],
                    "source": item["title"],
                }
                for item in context_items[: payload.count]
            ],
        }

    return generate_study_materials(
        context_items=context_items,
        mode=payload.mode,
        count=payload.count,
        scope_label=scope_label,
    )


# ---------- Persistent Chat Sessions & Scoped Hybrid RAG ----------

@app.get("/api/chat/sessions")
def list_chat_sessions(current_user: dict = Depends(get_current_user)):
    with closing(get_connection()) as conn:
        rows = conn.execute(
            """
            SELECT s.id, s.title, s.created_at, s.updated_at,
                   COUNT(m.id) AS message_count
            FROM chat_sessions s
            LEFT JOIN chat_messages m ON m.session_id = s.id
            WHERE s.user_id = ?
            GROUP BY s.id
            ORDER BY s.updated_at DESC, s.id DESC
            """,
            (current_user["id"],),
        ).fetchall()
    return [row_to_session(row) for row in rows]


@app.post("/api/chat/sessions", status_code=201)
def create_chat_session(
    payload: SessionCreate,
    current_user: dict = Depends(get_current_user),
):
    title = payload.title.strip() or "New Chat"
    stamp = now_str()
    with closing(get_connection()) as conn:
        cursor = conn.execute(
            """
            INSERT INTO chat_sessions (title, created_at, updated_at, user_id)
            VALUES (?, ?, ?, ?)
            """,
            (title, stamp, stamp, current_user["id"]),
        )
        conn.commit()
        row = conn.execute(
            """
            SELECT s.id, s.title, s.created_at, s.updated_at, 0 AS message_count
            FROM chat_sessions s
            WHERE s.id = ? AND s.user_id = ?
            """,
            (cursor.lastrowid, current_user["id"]),
        ).fetchone()
    return row_to_session(row)


@app.get("/api/chat/sessions/{session_id}/messages")
def get_session_messages(
    session_id: int,
    current_user: dict = Depends(get_current_user),
):
    with closing(get_connection()) as conn:
        exists = conn.execute(
            "SELECT id FROM chat_sessions WHERE id = ? AND user_id = ?",
            (session_id, current_user["id"]),
        ).fetchone()
        if exists is None:
            raise HTTPException(status_code=404, detail="Chat session not found")
        rows = conn.execute(
            "SELECT * FROM chat_messages WHERE session_id = ? ORDER BY id ASC",
            (session_id,),
        ).fetchall()
    return [row_to_message(row) for row in rows]


@app.delete("/api/chat/sessions/{session_id}")
def delete_chat_session(
    session_id: int,
    current_user: dict = Depends(get_current_user),
):
    with closing(get_connection()) as conn:
        cursor = conn.execute(
            "DELETE FROM chat_sessions WHERE id = ? AND user_id = ?",
            (session_id, current_user["id"]),
        )
        conn.commit()
    if cursor.rowcount == 0:
        raise HTTPException(status_code=404, detail="Chat session not found")
    return {"deleted": True, "id": session_id}


def _sse_event(event: str, data: dict) -> str:
    return f"event: {event}\ndata: {json.dumps(data, ensure_ascii=False)}\n\n"


def _prepare_chat_turn(payload: ChatRequest, uid: int) -> dict:
    prompt = payload.message.strip()
    if not prompt:
        raise HTTPException(status_code=400, detail="Message cannot be empty.")

    if payload.scope == "document" and payload.document_id is None:
        raise HTTPException(
            status_code=400,
            detail="Select a document when scope is set to 'document'.",
        )

    stamp = now_str()
    auto_title = prompt[:52] + ("..." if len(prompt) > 52 else "")
    with closing(get_connection()) as conn:
        if payload.session_id is not None:
            session_row = conn.execute(
                "SELECT * FROM chat_sessions WHERE id = ? AND user_id = ?",
                (payload.session_id, uid),
            ).fetchone()
            if session_row is None:
                raise HTTPException(status_code=404, detail="Chat session not found")
            session_id: Optional[int] = session_row["id"]
            session_title = session_row["title"]
            history_rows = conn.execute(
                "SELECT * FROM chat_messages WHERE session_id = ? ORDER BY id ASC",
                (session_id,),
            ).fetchall()
            history = [row_to_message(row) for row in history_rows]
        else:
            session_id = None
            session_title = auto_title
            history = []

        scope_label = {
            "all": "All saved notes and uploaded documents",
            "notes": "Saved notes only",
            "documents": "Uploaded documents only",
        }.get(payload.scope, "All saved notes and uploaded documents")

        if payload.scope == "document" and payload.document_id is not None:
            doc_row = conn.execute(
                "SELECT filename FROM documents WHERE id = ? AND user_id = ?",
                (payload.document_id, uid),
            ).fetchone()
            if doc_row is None:
                raise HTTPException(status_code=404, detail="Selected document not found")
            scope_label = f'Document "{doc_row["filename"]}"'

        raw_notes = conn.execute(
            "SELECT * FROM notes WHERE user_id = ? ORDER BY id DESC", (uid,)
        ).fetchall()
        note_rows = [
            {
                "id": r["id"],
                "title": r["title"],
                "category": r["category"],
                "tags": json.loads(r["tags"]),
                "summary": r["summary"],
                "embedding": r["embedding"],
            }
            for r in raw_notes
        ]

        raw_chunks = conn.execute(
            """
            SELECT c.id, c.document_id, c.chunk_index, c.content, c.embedding, d.filename
            FROM document_chunks c
            JOIN documents d ON d.id = c.document_id
            WHERE d.user_id = ?
            ORDER BY c.document_id DESC, c.chunk_index ASC
            """,
            (uid,),
        ).fetchall()
        chunk_rows = [dict(r) for r in raw_chunks]

    context_items, retrieval_mode, had_direct_match = retrieve_context(
        note_rows=note_rows,
        chunk_rows=chunk_rows,
        prompt=prompt,
        scope=payload.scope,
        document_id=payload.document_id,
    )

    return {
        "prompt": prompt,
        "stamp": stamp,
        "auto_title": auto_title,
        "session_id": session_id,
        "session_title": session_title,
        "history": history,
        "scope_label": scope_label,
        "context_items": context_items,
        "chunk_rows": chunk_rows,
        "retrieval_mode": retrieval_mode,
        "had_direct_match": had_direct_match,
    }


def _build_fallback_reply(prep: dict) -> tuple[str, list[dict]]:
    top_items = prep["context_items"][:3] if prep["had_direct_match"] else []
    if not top_items:
        return (
            f'No matching notes or documents found for "{prep["prompt"]}" '
            f'in scope: {prep["scope_label"]}.',
            [],
        )
    snippets = [f'**{item["title"]}**\n{item["snippet"]}' for item in top_items]
    reply_text = (
        f"Found {len(top_items)} match(es) *(keyword fallback mode)*:\n\n"
        + "\n\n".join(snippets)
    )
    return reply_text, deduplicate_sources(top_items)


def _resolve_gemini_sources(prep: dict, reply_text: str) -> list[dict]:
    if prep["had_direct_match"]:
        return deduplicate_sources(prep["context_items"])
    reply_lower = reply_text.lower()
    cited = [
        item for item in prep["context_items"] if item["title"].lower() in reply_lower
    ]
    return deduplicate_sources(cited)


def _save_chat_turn(
    uid: int,
    prep: dict,
    reply_text: str,
    sources: list[dict],
    mode: str,
) -> dict:
    session_id = prep["session_id"]
    session_title = prep["session_title"]
    stamp = prep["stamp"]

    with closing(get_connection()) as conn:
        if session_id is None:
            cursor = conn.execute(
                """
                INSERT INTO chat_sessions (title, created_at, updated_at, user_id)
                VALUES (?, ?, ?, ?)
                """,
                (prep["auto_title"], stamp, stamp, uid),
            )
            session_id = cursor.lastrowid
            session_title = prep["auto_title"]
        elif session_title == "New Chat":
            session_title = prep["auto_title"]
            conn.execute(
                "UPDATE chat_sessions SET title = ?, updated_at = ? WHERE id = ? AND user_id = ?",
                (session_title, stamp, session_id, uid),
            )
        else:
            conn.execute(
                "UPDATE chat_sessions SET updated_at = ? WHERE id = ? AND user_id = ?",
                (stamp, session_id, uid),
            )

        user_cur = conn.execute(
            """
            INSERT INTO chat_messages (session_id, role, content, sources, mode, retrieval_mode, created_at)
            VALUES (?, 'user', ?, '[]', ?, ?, ?)
            """,
            (session_id, prep["prompt"], mode, prep["retrieval_mode"], stamp),
        )
        asst_cur = conn.execute(
            """
            INSERT INTO chat_messages (session_id, role, content, sources, mode, retrieval_mode, created_at)
            VALUES (?, 'assistant', ?, ?, ?, ?, ?)
            """,
            (
                session_id,
                reply_text,
                json.dumps(sources),
                mode,
                prep["retrieval_mode"],
                stamp,
            ),
        )
        conn.commit()
        user_row = conn.execute(
            "SELECT * FROM chat_messages WHERE id = ?", (user_cur.lastrowid,)
        ).fetchone()
        asst_row = conn.execute(
            "SELECT * FROM chat_messages WHERE id = ?", (asst_cur.lastrowid,)
        ).fetchone()

    return {
        "session_id": session_id,
        "session_title": session_title,
        "reply": reply_text,
        "sources": sources,
        "mode": mode,
        "retrieval_mode": prep["retrieval_mode"],
        "user_message": row_to_message(user_row),
        "assistant_message": row_to_message(asst_row),
    }


def _enrich_document_sources(
    sources: list[dict],
    chunk_rows: list[dict],
    prompt: str,
) -> list[dict]:
    if not sources or not chunk_rows:
        return sources

    by_filename: dict[str, list[dict]] = {}
    by_document_id: dict[int, list[dict]] = {}
    for row in chunk_rows:
        by_filename.setdefault(str(row["filename"]).lower(), []).append(row)
        by_document_id.setdefault(int(row["document_id"]), []).append(row)

    prompt_terms = _keywords(prompt)
    enriched: list[dict] = []

    for source in sources:
        item = dict(source)
        title = str(item.get("title") or "").strip()
        source_type = str(item.get("type") or "").lower()
        document_id = item.get("document_id")
        source_id = str(item.get("id") or "")
        if document_id is None and source_id.startswith("doc-"):
            try:
                document_id = int(source_id[4:])
            except ValueError:
                document_id = None

        chunks = (
            by_document_id.get(int(document_id), [])
            if document_id is not None
            else by_filename.get(title.lower(), [])
        )
        if not chunks or not (
            source_type == "document"
            or item.get("document_id") is not None
            or source_id.startswith("doc-")
            or not source_type
        ):
            enriched.append(item)
            continue

        item["type"] = "document"
        item["document_id"] = int(chunks[0]["document_id"])
        ref_terms = _keywords(str(item.get("snippet") or "")) | prompt_terms
        best = max(
            chunks,
            key=lambda chunk: len(ref_terms & _keywords(chunk["content"])),
        )
        if item.get("chunk_index") is None:
            item["chunk_index"] = best["chunk_index"]
        else:
            cited_chunk = next(
                (
                    chunk
                    for chunk in chunks
                    if chunk["chunk_index"] == item["chunk_index"]
                ),
                None,
            )
            if cited_chunk is not None:
                best = cited_chunk
        if not item.get("snippet"):
            content = best["content"]
            item["snippet"] = content[:260] + ("..." if len(content) > 260 else "")
        enriched.append(item)

    return enriched


@app.post("/api/chat")
def chat_with_notes(
    payload: ChatRequest,
    current_user: dict = Depends(get_current_user),
):
    uid = current_user["id"]
    prep = _prepare_chat_turn(payload, uid)
    if not is_gemini_configured():
        mode = "keyword-fallback"
        reply_text, sources = _build_fallback_reply(prep)
    else:
        mode = "gemini"
        reply_text = generate_chat_reply(
            prompt=prep["prompt"],
            context_items=prep["context_items"],
            history=prep["history"],
            scope_label=prep["scope_label"],
        )
        sources = _resolve_gemini_sources(prep, reply_text)

    sources = _enrich_document_sources(
        sources, prep["chunk_rows"], prep["prompt"]
    )
    return _save_chat_turn(uid, prep, reply_text, sources, mode)


@app.post("/api/chat/stream")
def chat_with_notes_stream(
    payload: ChatRequest,
    current_user: dict = Depends(get_current_user),
):
    uid = current_user["id"]
    prep = _prepare_chat_turn(payload, uid)
    ai_ready = is_gemini_configured()
    mode = "gemini" if ai_ready else "keyword-fallback"

    def event_generator():
        yield _sse_event(
            "meta",
            {"mode": mode, "retrieval_mode": prep["retrieval_mode"]},
        )

        if not ai_ready:
            reply_text, sources = _build_fallback_reply(prep)
            yield _sse_event("token", {"text": reply_text})
            sources = _enrich_document_sources(
                sources, prep["chunk_rows"], prep["prompt"]
            )
            saved = _save_chat_turn(uid, prep, reply_text, sources, mode)
            yield _sse_event("done", saved)
            return

        parts: list[str] = []
        try:
            for delta in stream_chat_reply(
                prompt=prep["prompt"],
                context_items=prep["context_items"],
                history=prep["history"],
                scope_label=prep["scope_label"],
            ):
                parts.append(delta)
                yield _sse_event("token", {"text": delta})
        except Exception as exc:
            yield _sse_event("error", {"detail": f"Gemini API error: {exc}"})
            return

        reply_text = "".join(parts).strip()
        if not reply_text:
            yield _sse_event("error", {"detail": "Model returned an empty response."})
            return

        sources = _resolve_gemini_sources(prep, reply_text)
        sources = _enrich_document_sources(
            sources, prep["chunk_rows"], prep["prompt"]
        )
        saved = _save_chat_turn(uid, prep, reply_text, sources, mode)
        yield _sse_event("done", saved)

    return StreamingResponse(
        event_generator(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )


if __name__ == "__main__":
    import uvicorn

    uvicorn.run(app, host="127.0.0.1", port=8000)