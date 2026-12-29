import sqlite3

from fastapi.testclient import TestClient
import pytest

import app.ai_service as app_ai
import app.database as app_db
import app.main as app_main


@pytest.fixture()
def client(tmp_path, monkeypatch):
    db_file = tmp_path / "test_brainspace.db"

    def fake_get_connection():
        conn = sqlite3.connect(str(db_file), check_same_thread=False)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA foreign_keys = ON")
        return conn

    if hasattr(app_db, "DB_PATH"):
        monkeypatch.setattr(app_db, "DB_PATH", db_file)

    monkeypatch.setattr(app_db, "get_connection", fake_get_connection)
    monkeypatch.setattr(app_main, "get_connection", fake_get_connection)
    monkeypatch.setattr(app_db, "SEED_NOTES", [])
    monkeypatch.setattr(app_main, "is_gemini_configured", lambda: False)
    monkeypatch.setattr(app_ai, "is_gemini_configured", lambda: False)

    app_db.init_db()

    with TestClient(app_main.app) as test_client:
        yield test_client


def create_sample_note(client, **overrides):
    payload = {
        "title": "Vector Search Basics",
        "category": "AI Concepts",
        "tags": ["Python", "python", " SQLite "],
        "summary": "Embeddings represent notes as vectors stored inside SQLite.",
        "saved": False,
    }
    payload.update(overrides)
    response = client.post("/api/notes", json=payload)
    assert response.status_code == 201, response.text
    return response.json()


def test_health_check_fallback_mode(client):
    response = client.get("/api/health")
    assert response.status_code == 200
    data = response.json()
    assert data["status"] == "ok"
    assert data["ai_enabled"] is False
    assert data["ai_model"] == "keyword-fallback"
    assert data["notes_count"] == 0
    assert data["documents_count"] == 0


def test_notes_crud_and_tag_deduplication(client):
    note = create_sample_note(client)
    note_id = note["id"]
    assert note["tags"] == ["Python", "SQLite"]
    assert note["saved"] is False

    response = client.get("/api/notes", params={"q": "sqlite"})
    assert response.status_code == 200
    assert len(response.json()) == 1

    response = client.patch(f"/api/notes/{note_id}/bookmark")
    assert response.status_code == 200
    assert response.json()["saved"] is True
    assert len(client.get("/api/notes", params={"saved_only": True}).json()) == 1

    response = client.put(
        f"/api/notes/{note_id}",
        json={
            "title": "Vector Search Updated",
            "category": "Backend",
            "tags": ["RAG", "rag", "SQLite"],
            "summary": "Updated summary for hybrid retrieval.",
        },
    )
    assert response.status_code == 200
    updated = response.json()
    assert updated["title"] == "Vector Search Updated"
    assert updated["tags"] == ["RAG", "SQLite"]

    missing = client.put(
        "/api/notes/9999",
        json={
            "title": "Missing",
            "category": "Backend",
            "tags": ["None"],
            "summary": "Should return 404.",
        },
    )
    assert missing.status_code == 404

    response = client.delete(f"/api/notes/{note_id}")
    assert response.status_code == 200
    assert response.json() == {"deleted": True, "id": note_id}
    assert client.get("/api/notes").json() == []


def test_related_notes_keyword_fallback(client):
    first = create_sample_note(
        client,
        title="SQLite Vector Storage",
        category="Backend",
        tags=["SQLite", "RAG"],
        summary="Stores embeddings directly inside SQLite tables.",
    )
    second = create_sample_note(
        client,
        title="Hybrid Search with SQLite",
        category="AI Concepts",
        tags=["SQLite", "Search"],
        summary="Combines cosine similarity with SQLite keyword scoring.",
    )
    create_sample_note(
        client,
        title="CSS Grid Layouts",
        category="Frontend",
        tags=["CSS"],
        summary="Two-dimensional layout system for responsive screens.",
    )

    response = client.get(f"/api/notes/{first['id']}/related")
    assert response.status_code == 200
    data = response.json()
    assert data["mode"] == "keyword-fallback"
    assert data["related"][0]["id"] == second["id"]


def test_document_upload_chunks_summary_and_limits(client):
    bad_extension = client.post(
        "/api/upload",
        files={"file": ("malware.exe", b"nope", "application/octet-stream")},
    )
    assert bad_extension.status_code == 400

    oversized = b"a" * (app_ai.MAX_UPLOAD_BYTES + 1)
    too_big = client.post(
        "/api/upload",
        files={"file": ("big.txt", oversized, "text/plain")},
    )
    assert too_big.status_code == 413

    content = b"FastAPI and SQLite power BrainSpace AI document retrieval and chunking."
    response = client.post(
        "/api/upload",
        files={"file": ("guide.txt", content, "text/plain")},
    )
    assert response.status_code == 201
    document = response.json()
    document_id = document["id"]
    assert document["filename"] == "guide.txt"
    assert document["chunk_count"] >= 1

    chunks_response = client.get(f"/api/documents/{document_id}/chunks")
    assert chunks_response.status_code == 200
    assert len(chunks_response.json()["chunks"]) == document["chunk_count"]

    summary_response = client.post(
        f"/api/documents/{document_id}/summarize"
    )
    assert summary_response.status_code == 200
    assert summary_response.json()["mode"] == "keyword-fallback"
    assert summary_response.json()["title"] == "Summary: guide.txt"

    delete_response = client.delete(f"/api/documents/{document_id}")
    assert delete_response.status_code == 200
    assert client.get("/api/documents").json() == []


def test_export_and_import_round_trip(client):
    create_sample_note(client)

    export_response = client.get("/api/export")
    assert export_response.status_code == 200
    assert export_response.headers["content-disposition"].startswith("attachment;")
    backup = export_response.json()
    assert backup["app"] == "BrainSpace AI"
    assert len(backup["notes"]) == 1

    skip_response = client.post(
        "/api/import",
        json={"notes": backup["notes"], "overwrite_existing": False},
    )
    assert skip_response.status_code == 200
    assert skip_response.json()["imported"] == 0
    assert skip_response.json()["skipped"] == 1

    edited = dict(backup["notes"][0], summary="Restored summary text.")
    overwrite_response = client.post(
        "/api/import",
        json={"notes": [edited], "overwrite_existing": True},
    )
    assert overwrite_response.status_code == 200
    assert overwrite_response.json()["updated"] == 1

    new_note_response = client.post(
        "/api/import",
        json={
            "notes": [
                {
                    "title": "FastAPI Tips",
                    "category": "Backend",
                    "tags": ["FastAPI"],
                    "summary": "Validate payloads with Pydantic models.",
                }
            ]
        },
    )
    assert new_note_response.status_code == 200
    assert new_note_response.json()["imported"] == 1
    assert len(client.get("/api/notes").json()) == 2


def test_chat_session_persistence_and_no_orphan_on_error(client):
    create_sample_note(
        client,
        title="SQLite Persistence",
        category="Backend",
        tags=["SQLite"],
        summary="BrainSpace AI stores notes and chat history in SQLite.",
    )

    bad_chat = client.post(
        "/api/chat",
        json={
            "message": "Summarize this doc",
            "scope": "document",
            "document_id": 9999,
        },
    )
    assert bad_chat.status_code == 404
    assert client.get("/api/chat/sessions").json() == []

    chat_response = client.post(
        "/api/chat",
        json={"message": "How does SQLite persist data?", "scope": "all"},
    )
    assert chat_response.status_code == 200
    data = chat_response.json()
    session_id = data["session_id"]
    assert data["mode"] == "keyword-fallback"
    assert len(data["sources"]) >= 1

    messages = client.get(f"/api/chat/sessions/{session_id}/messages")
    assert messages.status_code == 200
    assert len(messages.json()) == 2

    delete_response = client.delete(f"/api/chat/sessions/{session_id}")
    assert delete_response.status_code == 200
    assert client.get("/api/chat/sessions").json() == []


def test_study_mode_fallback_behavior(client):
    create_sample_note(client)
    create_sample_note(
        client,
        title="FastAPI Routing",
        category="Backend",
        tags=["FastAPI"],
        summary="FastAPI maps HTTP routes to Python functions with validation.",
    )

    cards_response = client.post(
        "/api/study/generate",
        json={"mode": "flashcards", "count": 2, "scope": "notes"},
    )
    assert cards_response.status_code == 200
    cards = cards_response.json()
    assert cards["mode"] == "flashcards"
    assert len(cards["items"]) == 2

    quiz_response = client.post(
        "/api/study/generate",
        json={"mode": "quiz", "count": 2, "scope": "notes"},
    )
    assert quiz_response.status_code == 400
