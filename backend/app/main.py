from contextlib import asynccontextmanager, closing
from datetime import datetime
import json
from pathlib import Path
from typing import Literal, Optional

from fastapi import FastAPI, File, HTTPException, Query, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

from .ai_service import (
    chunk_text,
    deduplicate_sources,
    embed_texts,
    extract_text_from_bytes,
    format_note_for_embedding,
    generate_chat_reply,
    get_embed_model,
    get_gemini_model,
    is_gemini_configured,
    retrieve_context,
)
from .database import (
    get_connection,
    init_db,
    row_to_document,
    row_to_message,
    row_to_note,
    row_to_session,
    serialize_embedding,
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

    cleaned_tags = [t.strip() for t in tags if t.strip()] or ["Note"]
    return clean_title, clean_category, cleaned_tags, clean_summary


@asynccontextmanager
async def lifespan(_app: FastAPI):
    init_db()
    yield


app = FastAPI(title="BrainSpace AI Backend", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:5173",
        "http://127.0.0.1:5173",
    ],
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


class SessionCreate(BaseModel):
    title: str = Field(default="New Chat", max_length=120)


class ChatRequest(BaseModel):
    message: str = Field(..., min_length=1)
    session_id: Optional[int] = None
    scope: Literal["all", "notes", "documents", "document"] = "all"
    document_id: Optional[int] = None


@app.get("/")
def root():
    return {
        "message": "BrainSpace AI Backend is running",
        "health": "/api/health",
        "docs": "/docs",
    }


@app.get("/api/health")
def health_check():
    with closing(get_connection()) as conn:
        notes_count = conn.execute("SELECT COUNT(*) FROM notes").fetchone()[0]
        embedded_notes = conn.execute(
            "SELECT COUNT(*) FROM notes WHERE embedding IS NOT NULL"
        ).fetchone()[0]
        documents_count = conn.execute("SELECT COUNT(*) FROM documents").fetchone()[0]
        chunks_count = conn.execute("SELECT COUNT(*) FROM document_chunks").fetchone()[0]
        embedded_chunks = conn.execute(
            "SELECT COUNT(*) FROM document_chunks WHERE embedding IS NOT NULL"
        ).fetchone()[0]
        sessions_count = conn.execute("SELECT COUNT(*) FROM chat_sessions").fetchone()[0]

    ai_enabled = is_gemini_configured()
    return {
        "status": "ok",
        "service": "BrainSpace AI Backend",
        "notes_count": notes_count,
        "embedded_notes_count": embedded_notes,
        "documents_count": documents_count,
        "chunks_count": chunks_count,
        "embedded_chunks_count": embedded_chunks,
        "sessions_count": sessions_count,
        "ai_enabled": ai_enabled,
        "ai_model": get_gemini_model() if ai_enabled else "keyword-fallback",
        "embed_model": get_embed_model() if ai_enabled else "disabled",
    }


# ---------- Notes CRUD ----------

@app.get("/api/notes")
def list_notes(
    q: Optional[str] = Query(default=None, description="Search keyword"),
    saved_only: bool = Query(default=False),
):
    with closing(get_connection()) as conn:
        rows = conn.execute("SELECT * FROM notes ORDER BY id DESC").fetchall()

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
def create_note(payload: NoteCreate):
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
            INSERT INTO notes (title, category, tags, updated, saved, summary, embedding)
            VALUES (?, ?, ?, ?, ?, ?, ?)
            """,
            (
                title,
                category,
                json.dumps(cleaned_tags),
                updated,
                int(payload.saved),
                summary,
                emb_json,
            ),
        )
        conn.commit()
        row = conn.execute(
            "SELECT * FROM notes WHERE id = ?", (cursor.lastrowid,)
        ).fetchone()

    return row_to_note(row)


@app.put("/api/notes/{note_id}")
def update_note(note_id: int, payload: NoteUpdate):
    title, category, cleaned_tags, summary = prepare_note_fields(
        payload.title, payload.category, payload.tags, payload.summary
    )
    updated = now_str()

    vectors, _ = embed_texts(
        [format_note_for_embedding(title, category, cleaned_tags, summary)],
        task_type="RETRIEVAL_DOCUMENT",
    )
    # Set NULL if re-embedding fails so stale vectors aren't kept
    emb_json = serialize_embedding(vectors[0] if vectors else None)

    with closing(get_connection()) as conn:
        row = conn.execute(
            "SELECT * FROM notes WHERE id = ?", (note_id,)
        ).fetchone()
        if row is None:
            raise HTTPException(status_code=404, detail="Note not found")

        new_saved = int(payload.saved) if payload.saved is not None else row["saved"]
        conn.execute(
            """
            UPDATE notes
            SET title = ?, category = ?, tags = ?, updated = ?, saved = ?, summary = ?, embedding = ?
            WHERE id = ?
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
            ),
        )
        conn.commit()
        updated_row = conn.execute(
            "SELECT * FROM notes WHERE id = ?", (note_id,)
        ).fetchone()

    return row_to_note(updated_row)


@app.patch("/api/notes/{note_id}/bookmark")
def toggle_bookmark(note_id: int):
    with closing(get_connection()) as conn:
        row = conn.execute("SELECT * FROM notes WHERE id = ?", (note_id,)).fetchone()
        if row is None:
            raise HTTPException(status_code=404, detail="Note not found")

        new_saved = 0 if row["saved"] else 1
        conn.execute("UPDATE notes SET saved = ? WHERE id = ?", (new_saved, note_id))
        conn.commit()
        updated_row = conn.execute(
            "SELECT * FROM notes WHERE id = ?", (note_id,)
        ).fetchone()

    return row_to_note(updated_row)


@app.delete("/api/notes/{note_id}")
def delete_note(note_id: int):
    with closing(get_connection()) as conn:
        cursor = conn.execute("DELETE FROM notes WHERE id = ?", (note_id,))
        conn.commit()

    if cursor.rowcount == 0:
        raise HTTPException(status_code=404, detail="Note not found")

    return {"deleted": True, "id": note_id}


# ---------- Documents & Semantic Indexing ----------

@app.get("/api/documents")
def list_documents():
    with closing(get_connection()) as conn:
        rows = conn.execute("SELECT * FROM documents ORDER BY id DESC").fetchall()
    return [row_to_document(row) for row in rows]


@app.post("/api/upload", status_code=201)
async def upload_document(file: UploadFile = File(...)):
    safe_name = Path(file.filename or "document.txt").name
    data = await file.read()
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
            INSERT INTO documents (filename, file_type, char_count, chunk_count, uploaded)
            VALUES (?, ?, ?, ?, ?)
            """,
            (safe_name, file_type, len(text), len(chunks), uploaded),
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
            "SELECT * FROM documents WHERE id = ?", (doc_id,)
        ).fetchone()

    result = row_to_document(row)
    result["chunks_embedded"] = sum(1 for v in vectors if v is not None)
    return result


@app.delete("/api/documents/{doc_id}")
def delete_document(doc_id: int):
    with closing(get_connection()) as conn:
        cursor = conn.execute("DELETE FROM documents WHERE id = ?", (doc_id,))
        conn.commit()

    if cursor.rowcount == 0:
        raise HTTPException(status_code=404, detail="Document not found")

    return {"deleted": True, "id": doc_id}


@app.post("/api/embeddings/reindex")
def reindex_embeddings(force: bool = Query(default=False)):
    if not is_gemini_configured():
        raise HTTPException(
            status_code=400,
            detail="Configure GEMINI_API_KEY in backend/.env before generating embeddings.",
        )

    with closing(get_connection()) as conn:
        note_query = (
            "SELECT * FROM notes"
            if force
            else "SELECT * FROM notes WHERE embedding IS NULL"
        )
        chunk_query = (
            "SELECT id, content FROM document_chunks"
            if force
            else "SELECT id, content FROM document_chunks WHERE embedding IS NULL"
        )
        note_rows = conn.execute(note_query).fetchall()
        chunk_rows = conn.execute(chunk_query).fetchall()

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
                        "UPDATE notes SET embedding = ? WHERE id = ?",
                        (serialize_embedding(vec), row["id"]),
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
                        "UPDATE document_chunks SET embedding = ? WHERE id = ?",
                        (serialize_embedding(vec), row["id"]),
                    )
                    chunks_indexed += 1
            conn.commit()

    with closing(get_connection()) as conn:
        notes_count = conn.execute("SELECT COUNT(*) FROM notes").fetchone()[0]
        embedded_notes = conn.execute(
            "SELECT COUNT(*) FROM notes WHERE embedding IS NOT NULL"
        ).fetchone()[0]
        chunks_count = conn.execute("SELECT COUNT(*) FROM document_chunks").fetchone()[0]
        embedded_chunks = conn.execute(
            "SELECT COUNT(*) FROM document_chunks WHERE embedding IS NOT NULL"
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


# ---------- Persistent Chat Sessions & Scoped Hybrid RAG ----------

@app.get("/api/chat/sessions")
def list_chat_sessions():
    with closing(get_connection()) as conn:
        rows = conn.execute(
            """
            SELECT s.id, s.title, s.created_at, s.updated_at,
                   COUNT(m.id) AS message_count
            FROM chat_sessions s
            LEFT JOIN chat_messages m ON m.session_id = s.id
            GROUP BY s.id
            ORDER BY s.updated_at DESC, s.id DESC
            """
        ).fetchall()
    return [row_to_session(row) for row in rows]


@app.post("/api/chat/sessions", status_code=201)
def create_chat_session(payload: SessionCreate):
    title = payload.title.strip() or "New Chat"
    stamp = now_str()
    with closing(get_connection()) as conn:
        cursor = conn.execute(
            """
            INSERT INTO chat_sessions (title, created_at, updated_at)
            VALUES (?, ?, ?)
            """,
            (title, stamp, stamp),
        )
        conn.commit()
        row = conn.execute(
            """
            SELECT s.id, s.title, s.created_at, s.updated_at, 0 AS message_count
            FROM chat_sessions s
            WHERE s.id = ?
            """,
            (cursor.lastrowid,),
        ).fetchone()
    return row_to_session(row)


@app.get("/api/chat/sessions/{session_id}/messages")
def get_session_messages(session_id: int):
    with closing(get_connection()) as conn:
        exists = conn.execute(
            "SELECT id FROM chat_sessions WHERE id = ?", (session_id,)
        ).fetchone()
        if exists is None:
            raise HTTPException(status_code=404, detail="Chat session not found")
        rows = conn.execute(
            "SELECT * FROM chat_messages WHERE session_id = ? ORDER BY id ASC",
            (session_id,),
        ).fetchall()
    return [row_to_message(row) for row in rows]


@app.delete("/api/chat/sessions/{session_id}")
def delete_chat_session(session_id: int):
    with closing(get_connection()) as conn:
        cursor = conn.execute(
            "DELETE FROM chat_sessions WHERE id = ?", (session_id,)
        )
        conn.commit()
    if cursor.rowcount == 0:
        raise HTTPException(status_code=404, detail="Chat session not found")
    return {"deleted": True, "id": session_id}


@app.post("/api/chat")
def chat_with_notes(payload: ChatRequest):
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
        # Resolve or create chat session
        if payload.session_id is not None:
            session_row = conn.execute(
                "SELECT * FROM chat_sessions WHERE id = ?", (payload.session_id,)
            ).fetchone()
            if session_row is None:
                raise HTTPException(status_code=404, detail="Chat session not found")
            session_id = session_row["id"]
            session_title = session_row["title"]
            history_rows = conn.execute(
                "SELECT * FROM chat_messages WHERE session_id = ? ORDER BY id ASC",
                (session_id,),
            ).fetchall()
            history = [row_to_message(r) for r in history_rows]
        else:
            cursor = conn.execute(
                """
                INSERT INTO chat_sessions (title, created_at, updated_at)
                VALUES (?, ?, ?)
                """,
                (auto_title, stamp, stamp),
            )
            conn.commit()
            session_id = cursor.lastrowid
            session_title = auto_title
            history = []

        # Load scoped knowledge items
        raw_notes = conn.execute("SELECT * FROM notes ORDER BY id DESC").fetchall()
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
            ORDER BY c.document_id DESC, c.chunk_index ASC
            """
        ).fetchall()
        chunk_rows = [dict(r) for r in raw_chunks]

        scope_label = {
            "all": "All saved notes and uploaded documents",
            "notes": "Saved notes only",
            "documents": "Uploaded documents only",
        }.get(payload.scope, "All saved notes and uploaded documents")

        if payload.scope == "document" and payload.document_id is not None:
            doc_row = conn.execute(
                "SELECT filename FROM documents WHERE id = ?", (payload.document_id,)
            ).fetchone()
            if doc_row is None:
                raise HTTPException(status_code=404, detail="Selected document not found")
            scope_label = f'Document "{doc_row["filename"]}"'

    context_items, retrieval_mode, had_direct_match = retrieve_context(
        note_rows=note_rows,
        chunk_rows=chunk_rows,
        prompt=prompt,
        scope=payload.scope,
        document_id=payload.document_id,
    )

    if not is_gemini_configured():
        mode = "keyword-fallback"
        top_items = context_items[:3] if had_direct_match else []
        if not top_items:
            reply_text = (
                f'No matching notes or documents found for "{prompt}" in scope: {scope_label}.'
            )
            sources = []
        else:
            snippets = [f'**{item["title"]}**\n{item["snippet"]}' for item in top_items]
            reply_text = (
                f"Found {len(top_items)} match(es) *(keyword fallback mode)*:\n\n"
                + "\n\n".join(snippets)
            )
            sources = deduplicate_sources(top_items)
    else:
        mode = "gemini"
        reply_text = generate_chat_reply(
            prompt=prompt,
            context_items=context_items,
            history=history,
            scope_label=scope_label,
        )
        if had_direct_match:
            sources = deduplicate_sources(context_items)
        else:
            reply_lower = reply_text.lower()
            cited = [
                item for item in context_items if item["title"].lower() in reply_lower
            ]
            sources = deduplicate_sources(cited)

    # Persist both turns and refresh session title/timestamp
    with closing(get_connection()) as conn:
        if session_title == "New Chat":
            session_title = auto_title
            conn.execute(
                "UPDATE chat_sessions SET title = ?, updated_at = ? WHERE id = ?",
                (session_title, stamp, session_id),
            )
        else:
            conn.execute(
                "UPDATE chat_sessions SET updated_at = ? WHERE id = ?",
                (stamp, session_id),
            )

        user_cur = conn.execute(
            """
            INSERT INTO chat_messages (session_id, role, content, sources, mode, retrieval_mode, created_at)
            VALUES (?, 'user', ?, '[]', ?, ?, ?)
            """,
            (session_id, prompt, mode, retrieval_mode, stamp),
        )
        asst_cur = conn.execute(
            """
            INSERT INTO chat_messages (session_id, role, content, sources, mode, retrieval_mode, created_at)
            VALUES (?, 'assistant', ?, ?, ?, ?, ?)
            """,
            (session_id, reply_text, json.dumps(sources), mode, retrieval_mode, stamp),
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
        "retrieval_mode": retrieval_mode,
        "user_message": row_to_message(user_row),
        "assistant_message": row_to_message(asst_row),
    }


if __name__ == "__main__":
    import uvicorn

    uvicorn.run(app, host="127.0.0.1", port=8000)