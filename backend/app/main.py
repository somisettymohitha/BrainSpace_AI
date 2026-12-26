from contextlib import asynccontextmanager, closing
from datetime import datetime
import io
import json
import os
from pathlib import Path
import re
import sqlite3
from typing import Optional

from dotenv import load_dotenv
from fastapi import FastAPI, File, HTTPException, Query, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from google import genai
from google.genai import types
from pydantic import BaseModel, Field
from pypdf import PdfReader

BASE_DIR = Path(__file__).resolve().parent.parent
DB_PATH = BASE_DIR / "brainspace.db"
ENV_PATH = BASE_DIR / ".env"

load_dotenv(ENV_PATH)

PLACEHOLDER_KEY = "your_gemini_api_key_here"
ALLOWED_EXTENSIONS = {".pdf", ".txt", ".md"}
MAX_UPLOAD_BYTES = 10 * 1024 * 1024  # 10 MB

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

STOP_WORDS = {
    "the", "is", "are", "was", "were", "and", "or", "for", "of", "in", "on",
    "to", "a", "an", "my", "me", "it", "this", "that", "what", "about",
    "tell", "show", "find", "with", "from", "how", "can", "you", "do", "does",
    "all", "note", "notes", "doc", "docs", "document", "documents", "file",
    "files", "pdf", "summarize", "summary",
}


def get_api_key() -> str:
    return os.getenv("GEMINI_API_KEY", "").strip()


def get_gemini_model() -> str:
    return (
        os.getenv("GEMINI_MODEL", "gemini-3.5-flash-lite").strip()
        or "gemini-3.5-flash-lite"
    )


def is_gemini_configured() -> bool:
    key = get_api_key()
    return bool(key) and key != PLACEHOLDER_KEY


def get_connection() -> sqlite3.Connection:
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    return conn


def row_to_note(row: sqlite3.Row) -> dict:
    return {
        "id": row["id"],
        "title": row["title"],
        "category": row["category"],
        "tags": json.loads(row["tags"]),
        "updated": row["updated"],
        "saved": bool(row["saved"]),
        "summary": row["summary"],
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


def extract_tokens(prompt: str) -> set[str]:
    return {
        tok
        for tok in re.findall(r"[a-z0-9]+", prompt.lower())
        if len(tok) >= 2 and tok not in STOP_WORDS
    }


def chunk_text(text: str, chunk_size: int = 800, overlap: int = 150) -> list[str]:
    cleaned = re.sub(r"\s+", " ", text).strip()
    if not cleaned:
        return []

    chunks: list[str] = []
    start = 0
    length = len(cleaned)
    step = max(1, chunk_size - overlap)

    while start < length:
        end = min(start + chunk_size, length)
        piece = cleaned[start:end].strip()
        if piece:
            chunks.append(piece)
        if end == length:
            break
        start += step

    return chunks


def extract_text_from_bytes(filename: str, data: bytes) -> tuple[str, str]:
    suffix = Path(filename).suffix.lower()
    if suffix not in ALLOWED_EXTENSIONS:
        raise HTTPException(
            status_code=400,
            detail="Unsupported file type. Upload a .pdf, .txt, or .md file.",
        )

    if not data:
        raise HTTPException(status_code=400, detail="Uploaded file is empty.")

    if len(data) > MAX_UPLOAD_BYTES:
        raise HTTPException(
            status_code=413,
            detail="File exceeds the 10 MB upload limit.",
        )

    if suffix == ".pdf":
        try:
            reader = PdfReader(io.BytesIO(data))
            pages = [(page.extract_text() or "") for page in reader.pages]
            text = "\n\n".join(pages).strip()
        except Exception as exc:
            raise HTTPException(
                status_code=400,
                detail=f"Could not read PDF file: {exc}",
            ) from exc
    else:
        text = data.decode("utf-8", errors="replace").strip()

    if not text:
        raise HTTPException(
            status_code=400,
            detail=(
                "No readable text found in file. "
                "Scanned or image-only PDFs are not supported yet."
            ),
        )

    return text, suffix.lstrip(".")


def score_sources(
    notes: list[dict],
    chunks: list[dict],
    prompt: str,
) -> list[tuple[int, dict]]:
    tokens = extract_tokens(prompt)
    if not tokens:
        return []

    scored: list[tuple[int, dict]] = []

    for note in notes:
        title_l = note["title"].lower()
        category_l = note["category"].lower()
        tags_l = " ".join(note["tags"]).lower()
        summary_l = note["summary"].lower()

        score = 0
        for tok in tokens:
            if tok in title_l:
                score += 2
            if tok in tags_l:
                score += 2
            if tok in category_l:
                score += 1
            if tok in summary_l:
                score += 1

        if score > 0:
            scored.append(
                (
                    score,
                    {
                        "source_key": f"note-{note['id']}",
                        "id": note["id"],
                        "title": note["title"],
                        "type": "note",
                        "context": (
                            f"[Note] Title: {note['title']}\n"
                            f"Category: {note['category']}\n"
                            f"Tags: {', '.join(note['tags'])}\n"
                            f"Content: {note['summary']}"
                        ),
                        "snippet": note["summary"],
                    },
                )
            )

    for chunk in chunks:
        filename_l = chunk["filename"].lower()
        content_l = chunk["content"].lower()

        score = 0
        for tok in tokens:
            if tok in filename_l:
                score += 2
            if tok in content_l:
                score += 1

        if score > 0:
            scored.append(
                (
                    score,
                    {
                        "source_key": f"doc-{chunk['document_id']}",
                        "id": f"doc-{chunk['document_id']}",
                        "title": chunk["filename"],
                        "type": "document",
                        "context": (
                            f"[Document] Title: {chunk['filename']} "
                            f"(Passage {chunk['chunk_index'] + 1})\n"
                            f"Content: {chunk['content']}"
                        ),
                        "snippet": (
                            chunk["content"][:280]
                            + ("..." if len(chunk["content"]) > 280 else "")
                        ),
                    },
                )
            )

    scored.sort(key=lambda pair: pair[0], reverse=True)
    return scored


def deduplicate_sources(items: list[dict]) -> list[dict]:
    seen: set[str] = set()
    output: list[dict] = []
    for item in items:
        key = item["source_key"]
        if key not in seen:
            seen.add(key)
            output.append(
                {
                    "id": item["id"],
                    "title": item["title"],
                    "type": item["type"],
                }
            )
    return output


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
                summary TEXT NOT NULL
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
                FOREIGN KEY (document_id) REFERENCES documents(id) ON DELETE CASCADE
            )
            """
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


class ChatRequest(BaseModel):
    message: str = Field(..., min_length=1)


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
        documents_count = conn.execute("SELECT COUNT(*) FROM documents").fetchone()[0]

    ai_enabled = is_gemini_configured()
    return {
        "status": "ok",
        "service": "BrainSpace AI Backend",
        "notes_count": notes_count,
        "documents_count": documents_count,
        "ai_enabled": ai_enabled,
        "ai_model": get_gemini_model() if ai_enabled else "keyword-fallback",
    }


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
        payload.title,
        payload.category,
        payload.tags,
        payload.summary,
    )
    updated = datetime.now().strftime("%Y-%m-%d %H:%M")

    with closing(get_connection()) as conn:
        cursor = conn.execute(
            """
            INSERT INTO notes (title, category, tags, updated, saved, summary)
            VALUES (?, ?, ?, ?, ?, ?)
            """,
            (
                title,
                category,
                json.dumps(cleaned_tags),
                updated,
                int(payload.saved),
                summary,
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
        payload.title,
        payload.category,
        payload.tags,
        payload.summary,
    )
    updated = datetime.now().strftime("%Y-%m-%d %H:%M")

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
            SET title = ?, category = ?, tags = ?, updated = ?, saved = ?, summary = ?
            WHERE id = ?
            """,
            (
                title,
                category,
                json.dumps(cleaned_tags),
                updated,
                new_saved,
                summary,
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
        conn.execute(
            "UPDATE notes SET saved = ? WHERE id = ?", (new_saved, note_id)
        )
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
            status_code=400,
            detail="Could not split document into text chunks.",
        )

    uploaded = datetime.now().strftime("%Y-%m-%d %H:%M")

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
            INSERT INTO document_chunks (document_id, chunk_index, content)
            VALUES (?, ?, ?)
            """,
            [(doc_id, idx, piece) for idx, piece in enumerate(chunks)],
        )
        conn.commit()
        row = conn.execute(
            "SELECT * FROM documents WHERE id = ?", (doc_id,)
        ).fetchone()

    return row_to_document(row)


@app.delete("/api/documents/{doc_id}")
def delete_document(doc_id: int):
    with closing(get_connection()) as conn:
        cursor = conn.execute("DELETE FROM documents WHERE id = ?", (doc_id,))
        conn.commit()

    if cursor.rowcount == 0:
        raise HTTPException(status_code=404, detail="Document not found")

    return {"deleted": True, "id": doc_id}


@app.post("/api/chat")
def chat_with_notes(payload: ChatRequest):
    prompt = payload.message.strip()
    if not prompt:
        raise HTTPException(status_code=400, detail="Message cannot be empty.")

    with closing(get_connection()) as conn:
        note_rows = conn.execute("SELECT * FROM notes ORDER BY id DESC").fetchall()
        chunk_rows = conn.execute(
            """
            SELECT c.id, c.document_id, c.chunk_index, c.content, d.filename
            FROM document_chunks c
            JOIN documents d ON d.id = c.document_id
            ORDER BY c.document_id DESC, c.chunk_index ASC
            """
        ).fetchall()

    notes = [row_to_note(row) for row in note_rows]
    chunks = [dict(row) for row in chunk_rows]
    scored = score_sources(notes, chunks, prompt)

    # Keyword fallback mode when GEMINI_API_KEY isn't configured
    if not is_gemini_configured():
        top_items = [pair[1] for pair in scored[:3]]
        if not top_items:
            return {
                "reply": (
                    f'No matching notes or documents found for "{prompt}" across '
                    f"{len(notes)} note(s) and {len(chunks)} document passage(s)."
                ),
                "sources": [],
                "mode": "keyword-fallback",
            }

        snippets = [f'"{item["title"]}": {item["snippet"]}' for item in top_items]
        return {
            "reply": (
                f"Found {len(top_items)} relevant match(es) (keyword fallback mode):\n\n"
                + "\n\n".join(snippets)
            ),
            "sources": deduplicate_sources(top_items),
            "mode": "keyword-fallback",
        }

    # Broad query fallback: recent notes + opening passages from uploaded docs
    if scored:
        context_items = [pair[1] for pair in scored[:6]]
    else:
        context_items = [
            {
                "source_key": f"note-{n['id']}",
                "id": n["id"],
                "title": n["title"],
                "type": "note",
                "context": (
                    f"[Note] Title: {n['title']}\n"
                    f"Category: {n['category']}\n"
                    f"Tags: {', '.join(n['tags'])}\n"
                    f"Content: {n['summary']}"
                ),
            }
            for n in notes[:6]
        ]
        seen_docs: dict[int, int] = {}
        for chunk in chunks:
            doc_id = chunk["document_id"]
            if seen_docs.get(doc_id, 0) < 2 and len(context_items) < 10:
                seen_docs[doc_id] = seen_docs.get(doc_id, 0) + 1
                context_items.append(
                    {
                        "source_key": f"doc-{doc_id}",
                        "id": f"doc-{doc_id}",
                        "title": chunk["filename"],
                        "type": "document",
                        "context": (
                            f"[Document] Title: {chunk['filename']} "
                            f"(Passage {chunk['chunk_index'] + 1})\n"
                            f"Content: {chunk['content']}"
                        ),
                    }
                )

    context_block = (
        "\n\n---\n\n".join(item["context"] for item in context_items)
        if context_items
        else "No notes or documents are currently saved in the workspace."
    )

    system_instruction = (
        "You are BrainSpace AI, a concise and helpful personal knowledge assistant. "
        "Prioritize the user's saved notes and uploaded document passages provided in the context. "
        "When citing information from a note or document, mention its exact Title (or filename). "
        "If the user's question goes beyond the workspace context, answer briefly while clearly "
        "noting what comes from their workspace versus general knowledge."
    )

    user_content = (
        f"Saved workspace context:\n\n{context_block}\n\n"
        f"User question: {prompt}"
    )

    try:
        client = genai.Client(api_key=get_api_key())
        response = client.models.generate_content(
            model=get_gemini_model(),
            contents=user_content,
            config=types.GenerateContentConfig(
                system_instruction=system_instruction,
                temperature=0.4,
            ),
        )
        reply_text = (response.text or "").strip()
        if not reply_text:
            raise ValueError("Model returned an empty response.")
    except Exception as exc:
        raise HTTPException(
            status_code=502,
            detail=f"Gemini API error: {exc}",
        ) from exc

    if scored:
        source_items = context_items
    else:
        reply_lower = reply_text.lower()
        source_items = [
            item for item in context_items if item["title"].lower() in reply_lower
        ]

    return {
        "reply": reply_text,
        "sources": deduplicate_sources(source_items),
        "mode": "gemini",
    }


if __name__ == "__main__":
    import uvicorn

    uvicorn.run(app, host="127.0.0.1", port=8000)