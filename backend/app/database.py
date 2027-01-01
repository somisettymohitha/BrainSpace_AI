from contextlib import closing
import json
import os
from pathlib import Path
import sqlite3
from typing import Optional

from dotenv import load_dotenv

BASE_DIR = Path(__file__).resolve().parent.parent
ENV_PATH = BASE_DIR / ".env"
load_dotenv(ENV_PATH)
_env_db = os.getenv("DB_PATH", "").strip()
DB_PATH = Path(_env_db) if _env_db else BASE_DIR / "brainspace.db"

SEED_NOTES = [
    {
        "title": "Project Architecture Roadmap",
        "category": "Architecture",
        "tags": ["React", "Vite", "Backend"],
        "updated": "Today",
        "saved": True,
        "summary": (
            "Frontend runs on Vite 8 + React + Tailwind v4. "
            "Connected to FastAPI backend with SQLite persistence."
        ),
    },
    {
        "title": "RAG & Vector Search Notes",
        "category": "AI Concepts",
        "tags": ["Embeddings", "Search", "LLM"],
        "updated": "Yesterday",
        "saved": True,
        "summary": (
            "Chunk uploaded documents into overlapping passages, generate embeddings, "
            "and retrieve top-k context before sending prompts to the LLM."
        ),
    },
    {
        "title": "FastAPI Endpoint Checklist",
        "category": "Backend",
        "tags": ["Python", "API", "CORS"],
        "updated": "2 days ago",
        "saved": False,
        "summary": (
            "Endpoints live at /api/health, /api/notes, /api/notes/{id}/bookmark, "
            "and /api/chat with CORS enabled for http://localhost:5173."
        ),
    },
    {
        "title": "Weekly Focus & Study Goals",
        "category": "Productivity",
        "tags": ["Goals", "Sprint"],
        "updated": "3 days ago",
        "saved": False,
        "summary": (
            "Finish dashboard shell, wire backend health check, implement note "
            "persistence, and test end-to-end document upload flow."
        ),
    },
]


def get_connection() -> sqlite3.Connection:
    DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    return conn


def ensure_column(
    conn: sqlite3.Connection,
    table: str,
    column: str,
    definition: str,
) -> None:
    if table not in {
        "notes",
        "documents",
        "document_chunks",
        "chat_sessions",
        "users",
    }:
        raise ValueError(f"Unsupported migration table: {table}")
    existing = {
        row["name"]
        for row in conn.execute(f"PRAGMA table_info({table})").fetchall()
    }
    if column not in existing:
        conn.execute(f"ALTER TABLE {table} ADD COLUMN {column} {definition}")


def serialize_embedding(vec: Optional[list[float]]) -> Optional[str]:
    if not vec:
        return None
    return json.dumps([round(float(x), 6) for x in vec])


def parse_embedding(raw: Optional[str]) -> Optional[list[float]]:
    if not raw:
        return None
    try:
        data = json.loads(raw)
        if isinstance(data, list) and data:
            return [float(x) for x in data]
    except (ValueError, TypeError):
        return None
    return None


def row_to_note(row: sqlite3.Row) -> dict:
    return {
        "id": row["id"],
        "title": row["title"],
        "category": row["category"],
        "tags": json.loads(row["tags"]),
        "updated": row["updated"],
        "saved": bool(row["saved"]),
        "summary": row["summary"],
        "has_embedding": bool(row["embedding"]),
    }


def row_to_document(row: sqlite3.Row) -> dict:
    return {
        "id": row["id"],
        "filename": row["filename"],
        "file_type": row["file_type"],
        "char_count": row["char_count"],
        "chunk_count": row["chunk_count"],
        "uploaded": row["uploaded"],
    }


def row_to_session(row: sqlite3.Row) -> dict:
    return {
        "id": row["id"],
        "title": row["title"],
        "created_at": row["created_at"],
        "updated_at": row["updated_at"],
        "message_count": row["message_count"] if "message_count" in row.keys() else 0,
    }


def row_to_message(row: sqlite3.Row) -> dict:
    try:
        sources = json.loads(row["sources"]) if row["sources"] else []
    except ValueError:
        sources = []
    return {
        "id": row["id"],
        "session_id": row["session_id"],
        "role": row["role"],
        "text": row["content"],
        "sources": sources,
        "mode": row["mode"],
        "retrieval_mode": row["retrieval_mode"],
        "created_at": row["created_at"],
    }


def init_db() -> None:
    with closing(get_connection()) as conn:
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS notes (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                title TEXT NOT NULL,
                category TEXT NOT NULL,
                tags TEXT NOT NULL,
                updated TEXT NOT NULL,
                saved INTEGER NOT NULL DEFAULT 0,
                summary TEXT NOT NULL,
                embedding TEXT
            )
            """
        )
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS documents (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                filename TEXT NOT NULL,
                file_type TEXT NOT NULL,
                char_count INTEGER NOT NULL,
                chunk_count INTEGER NOT NULL,
                uploaded TEXT NOT NULL
            )
            """
        )
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS document_chunks (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                document_id INTEGER NOT NULL,
                chunk_index INTEGER NOT NULL,
                content TEXT NOT NULL,
                embedding TEXT,
                FOREIGN KEY (document_id) REFERENCES documents(id) ON DELETE CASCADE
            )
            """
        )
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS chat_sessions (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                title TEXT NOT NULL,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            )
            """
        )
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS chat_messages (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                session_id INTEGER NOT NULL,
                role TEXT NOT NULL,
                content TEXT NOT NULL,
                sources TEXT NOT NULL DEFAULT '[]',
                mode TEXT NOT NULL DEFAULT 'gemini',
                retrieval_mode TEXT NOT NULL DEFAULT 'keyword-fallback',
                created_at TEXT NOT NULL,
                FOREIGN KEY (session_id) REFERENCES chat_sessions(id) ON DELETE CASCADE
            )
            """
        )
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS users (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT NOT NULL,
                email TEXT NOT NULL UNIQUE,
                password_hash TEXT NOT NULL,
                created_at TEXT NOT NULL,
                token_version INTEGER NOT NULL DEFAULT 0
            )
            """
        )
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS password_reset_tokens (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                user_id INTEGER NOT NULL,
                token_hash TEXT NOT NULL UNIQUE,
                expires_at INTEGER NOT NULL,
                used_at INTEGER,
                created_at INTEGER NOT NULL,
                FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
            )
            """
        )

        # Safe in-place migration for existing brainspace.db files
        ensure_column(conn, "notes", "embedding", "TEXT")
        ensure_column(conn, "document_chunks", "embedding", "TEXT")
        ensure_column(
            conn,
            "notes",
            "user_id",
            "INTEGER REFERENCES users(id) ON DELETE CASCADE",
        )
        ensure_column(
            conn,
            "documents",
            "user_id",
            "INTEGER REFERENCES users(id) ON DELETE CASCADE",
        )
        ensure_column(
            conn,
            "chat_sessions",
            "user_id",
            "INTEGER REFERENCES users(id) ON DELETE CASCADE",
        )
        ensure_column(conn, "users", "token_version", "INTEGER NOT NULL DEFAULT 0")
        conn.execute(
            "CREATE INDEX IF NOT EXISTS idx_notes_user_id ON notes(user_id)"
        )
        conn.execute(
            "CREATE INDEX IF NOT EXISTS idx_documents_user_id ON documents(user_id)"
        )
        conn.execute(
            "CREATE INDEX IF NOT EXISTS idx_chat_sessions_user_id "
            "ON chat_sessions(user_id)"
        )
        conn.execute(
            "CREATE INDEX IF NOT EXISTS idx_password_reset_user "
            "ON password_reset_tokens (user_id)"
        )

        count = conn.execute("SELECT COUNT(*) FROM notes").fetchone()[0]
        if count == 0:
            conn.executemany(
                """
                INSERT INTO notes (title, category, tags, updated, saved, summary)
                VALUES (?, ?, ?, ?, ?, ?)
                """,
                [
                    (
                        item["title"],
                        item["category"],
                        json.dumps(item["tags"]),
                        item["updated"],
                        int(item["saved"]),
                        item["summary"],
                    )
                    for item in SEED_NOTES
                ],
            )
        conn.commit()