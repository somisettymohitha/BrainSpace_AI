from contextlib import closing
import hashlib
import json
import sqlite3
from unittest.mock import patch
from urllib.parse import parse_qs, urlsplit

from fastapi.testclient import TestClient
import jwt
import pytest

import app.auth as app_auth
import app.ai_service as app_ai
import app.database as app_db
import app.email_service as app_email
import app.main as app_main


@pytest.fixture()
def unauthenticated_client(tmp_path, monkeypatch):
    db_file = tmp_path / "test_brainspace.db"
    app_auth.reset_rate_limits()
    monkeypatch.setenv("AUTH_RATE_LIMIT_ENABLED", "false")

    def fake_get_connection():
        conn = sqlite3.connect(str(db_file), check_same_thread=False)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA foreign_keys = ON")
        return conn

    if hasattr(app_db, "DB_PATH"):
        monkeypatch.setattr(app_db, "DB_PATH", db_file)

    monkeypatch.setattr(app_db, "get_connection", fake_get_connection)
    monkeypatch.setattr(app_auth, "get_connection", fake_get_connection)
    monkeypatch.setattr(app_main, "get_connection", fake_get_connection)
    monkeypatch.setattr(app_db, "SEED_NOTES", [])
    monkeypatch.setattr(app_main, "is_gemini_configured", lambda: False)
    monkeypatch.setattr(app_ai, "is_gemini_configured", lambda: False)

    app_db.init_db()

    with TestClient(app_main.app) as test_client:
        yield test_client


@pytest.fixture()
def client(unauthenticated_client):
    response = unauthenticated_client.post(
        "/api/auth/register",
        json={
            "name": "Test Owner",
            "email": "owner@example.com",
            "password": "test-password-123",
        },
    )
    assert response.status_code == 201, response.text
    unauthenticated_client.headers.update(
        {"Authorization": f"Bearer {response.json()['access_token']}"}
    )
    return unauthenticated_client


def register_user(client, name, email, password="test-password-123"):
    response = client.post(
        "/api/auth/register",
        json={"name": name, "email": email, "password": password},
    )
    assert response.status_code == 201, response.text
    data = response.json()
    return data["user"], {"Authorization": f"Bearer {data['access_token']}"}


def create_sample_note(client, headers=None, **overrides):
    payload = {
        "title": "Vector Search Basics",
        "category": "AI Concepts",
        "tags": ["Python", "python", " SQLite "],
        "summary": "Embeddings represent notes as vectors stored inside SQLite.",
        "saved": False,
    }
    payload.update(overrides)
    response = client.post("/api/notes", json=payload, headers=headers)
    assert response.status_code == 201, response.text
    return response.json()


def test_health_check_fallback_mode(client):
    response = client.get("/api/health")
    assert response.status_code == 200
    data = response.json()
    assert data["status"] == "ok"
    assert data["ai_enabled"] is False
    assert data["ai_model"] == "keyword-fallback"
    assert "notes_count" not in data
    assert "documents_count" not in data

    stats = client.get("/api/stats")
    assert stats.status_code == 200
    assert stats.json()["notes_count"] == 0
    assert stats.json()["documents_count"] == 0


def test_authentication_and_per_user_data_isolation(unauthenticated_client):
    unauthenticated = unauthenticated_client.get("/api/notes")
    assert unauthenticated.status_code == 401
    assert unauthenticated_client.get("/api/auth/me").status_code == 401
    missing_exp_token = jwt.encode(
        {"sub": "1"},
        app_auth.get_jwt_secret(),
        algorithm=app_auth.ALGORITHM,
    )
    assert unauthenticated_client.get(
        "/api/stats",
        headers={"Authorization": f"Bearer {missing_exp_token}"},
    ).status_code == 401

    first_registration = unauthenticated_client.post(
        "/api/auth/register",
        json={
            "name": "  First User  ",
            "email": "First@example.com",
            "password": "first-password-123",
        },
    )
    assert first_registration.status_code == 201
    first_user = first_registration.json()["user"]
    first_token = first_registration.json()["access_token"]
    assert first_user["name"] == "First User"
    assert first_user["email"] == "first@example.com"
    assert "password_hash" not in first_user

    first_headers = {"Authorization": f"Bearer {first_token}"}
    assert (
        unauthenticated_client.get("/api/auth/me", headers=first_headers).json()
        == first_user
    )
    assert (
        unauthenticated_client.post(
            "/api/auth/login",
            json={"email": "FIRST@example.com", "password": "wrong-password"},
        ).status_code
        == 401
    )
    assert (
        unauthenticated_client.post(
            "/api/auth/register",
            json={
                "name": "Duplicate",
                "email": "FIRST@example.com",
                "password": "another-password-123",
            },
        ).status_code
        == 409
    )

    first_note = unauthenticated_client.post(
        "/api/notes",
        headers=first_headers,
        json={
            "title": "Private first note",
            "category": "Backend",
            "tags": [],
            "summary": "Only the first account should see this.",
        },
    )
    assert first_note.status_code == 201
    first_note_id = first_note.json()["id"]

    first_document = unauthenticated_client.post(
        "/api/upload",
        headers=first_headers,
        files={"file": ("private.txt", b"Private document content.", "text/plain")},
    )
    assert first_document.status_code == 201
    first_document_id = first_document.json()["id"]

    first_session = unauthenticated_client.post(
        "/api/chat/sessions",
        headers=first_headers,
        json={"title": "Private session"},
    )
    assert first_session.status_code == 201
    first_session_id = first_session.json()["id"]

    second_registration = unauthenticated_client.post(
        "/api/auth/register",
        json={
            "name": "Second User",
            "email": "second@example.com",
            "password": "second-password-123",
        },
    )
    assert second_registration.status_code == 201
    second_headers = {
        "Authorization": f"Bearer {second_registration.json()['access_token']}"
    }

    assert unauthenticated_client.get(
        "/api/notes", headers=second_headers
    ).json() == []
    assert unauthenticated_client.get(
        "/api/documents", headers=second_headers
    ).json() == []
    assert unauthenticated_client.get(
        "/api/chat/sessions", headers=second_headers
    ).json() == []

    second_stats = unauthenticated_client.get("/api/stats", headers=second_headers)
    assert second_stats.status_code == 200
    assert second_stats.json()["notes_count"] == 0
    assert second_stats.json()["documents_count"] == 0
    assert second_stats.json()["sessions_count"] == 0

    assert (
        unauthenticated_client.delete(
            f"/api/notes/{first_note_id}", headers=second_headers
        ).status_code
        == 404
    )
    assert (
        unauthenticated_client.get(
            f"/api/documents/{first_document_id}/chunks", headers=second_headers
        ).status_code
        == 404
    )
    assert (
        unauthenticated_client.get(
            f"/api/chat/sessions/{first_session_id}/messages",
            headers=second_headers,
        ).status_code
        == 404
    )
    second_backup = unauthenticated_client.get(
        "/api/export", headers=second_headers
    ).json()
    assert second_backup["notes"] == []
    assert second_backup["documents"] == []


def test_first_registration_claims_existing_rows(unauthenticated_client):
    with closing(app_db.get_connection()) as conn:
        conn.execute(
            """
            INSERT INTO notes (title, category, tags, updated, saved, summary)
            VALUES (?, ?, ?, ?, ?, ?)
            """,
            (
                "Legacy note",
                "Backend",
                '["legacy"]',
                "Yesterday",
                0,
                "Keep this note during account setup.",
            ),
        )
        conn.execute(
            """
            INSERT INTO documents (filename, file_type, char_count, chunk_count, uploaded)
            VALUES (?, ?, ?, ?, ?)
            """,
            ("legacy.txt", "txt", 12, 1, "Yesterday"),
        )
        conn.execute(
            """
            INSERT INTO chat_sessions (title, created_at, updated_at)
            VALUES (?, ?, ?)
            """,
            ("Legacy session", "Yesterday", "Yesterday"),
        )
        conn.commit()

    response = unauthenticated_client.post(
        "/api/auth/register",
        json={
            "name": "First Owner",
            "email": "first-owner@example.com",
            "password": "first-owner-password",
        },
    )
    assert response.status_code == 201
    headers = {"Authorization": f"Bearer {response.json()['access_token']}"}

    assert [n["title"] for n in unauthenticated_client.get(
        "/api/notes", headers=headers
    ).json()] == ["Legacy note"]
    assert [d["filename"] for d in unauthenticated_client.get(
        "/api/documents", headers=headers
    ).json()] == ["legacy.txt"]
    assert [s["title"] for s in unauthenticated_client.get(
        "/api/chat/sessions", headers=headers
    ).json()] == ["Legacy session"]


def test_legacy_schema_migration_preserves_existing_rows(tmp_path, monkeypatch):
    db_file = tmp_path / "legacy_brainspace.db"
    conn = sqlite3.connect(str(db_file))
    conn.row_factory = sqlite3.Row
    conn.execute(
        """
        CREATE TABLE notes (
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
        CREATE TABLE documents (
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
        CREATE TABLE chat_sessions (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            title TEXT NOT NULL,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        )
        """
    )
    conn.execute(
        """
        CREATE TABLE users (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT NOT NULL,
            email TEXT NOT NULL UNIQUE,
            password_hash TEXT NOT NULL,
            created_at TEXT NOT NULL
        )
        """
    )
    conn.execute(
        """
        INSERT INTO users (name, email, password_hash, created_at)
        VALUES ('Existing user', 'existing@example.com', 'legacy-hash', 'Yesterday')
        """
    )
    conn.execute(
        """
        INSERT INTO notes (title, category, tags, updated, saved, summary)
        VALUES ('Existing note', 'Backend', '["SQLite"]', 'Yesterday', 0, 'Keep me')
        """
    )
    conn.execute(
        """
        INSERT INTO documents (filename, file_type, char_count, chunk_count, uploaded)
        VALUES ('existing.txt', 'txt', 10, 1, 'Yesterday')
        """
    )
    conn.execute(
        """
        INSERT INTO chat_sessions (title, created_at, updated_at)
        VALUES ('Existing session', 'Yesterday', 'Yesterday')
        """
    )
    conn.commit()
    conn.close()

    def legacy_connection():
        legacy_conn = sqlite3.connect(str(db_file), check_same_thread=False)
        legacy_conn.row_factory = sqlite3.Row
        legacy_conn.execute("PRAGMA foreign_keys = ON")
        return legacy_conn

    monkeypatch.setattr(app_db, "get_connection", legacy_connection)
    app_db.init_db()

    with closing(legacy_connection()) as migrated:
        note = migrated.execute(
            "SELECT title, user_id FROM notes"
        ).fetchone()
        document = migrated.execute(
            "SELECT filename, user_id FROM documents"
        ).fetchone()
        session = migrated.execute(
            "SELECT title, user_id FROM chat_sessions"
        ).fetchone()
        user_table = migrated.execute(
            "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'users'"
        ).fetchone()
        user = migrated.execute(
            "SELECT name, token_version FROM users WHERE email = ?",
            ("existing@example.com",),
        ).fetchone()
        reset_token_columns = {
            row["name"]: row["type"]
            for row in migrated.execute(
                "PRAGMA table_info(password_reset_tokens)"
            ).fetchall()
        }
        reset_token_foreign_key = migrated.execute(
            "PRAGMA foreign_key_list(password_reset_tokens)"
        ).fetchone()
        reset_token_index = migrated.execute(
            """
            SELECT name FROM sqlite_master
            WHERE type = 'index' AND name = 'idx_password_reset_user'
            """
        ).fetchone()

    assert tuple(note) == ("Existing note", None)
    assert tuple(document) == ("existing.txt", None)
    assert tuple(session) == ("Existing session", None)
    assert user_table is not None
    assert tuple(user) == ("Existing user", 0)
    assert reset_token_columns == {
        "id": "INTEGER",
        "user_id": "INTEGER",
        "token_hash": "TEXT",
        "expires_at": "INTEGER",
        "used_at": "INTEGER",
        "created_at": "INTEGER",
    }
    assert reset_token_foreign_key["table"] == "users"
    assert reset_token_foreign_key["from"] == "user_id"
    assert reset_token_foreign_key["to"] == "id"
    assert reset_token_foreign_key["on_delete"] == "CASCADE"
    assert reset_token_index is not None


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


def test_saving_note_preserves_existing_embedding(client, monkeypatch):
    note = create_sample_note(client)
    with closing(app_db.get_connection()) as conn:
        conn.execute(
            "UPDATE notes SET embedding = ? WHERE id = ?",
            ('[0.1, 0.2, 0.3]', note["id"]),
        )
        conn.commit()

    def unexpected_embedding_request(*args, **kwargs):
        raise AssertionError("Saving an unchanged note should not re-embed it.")

    monkeypatch.setattr(app_main, "embed_texts", unexpected_embedding_request)
    response = client.put(
        f"/api/notes/{note['id']}",
        json={
            "title": note["title"],
            "category": note["category"],
            "tags": note["tags"],
            "summary": note["summary"],
            "saved": True,
        },
    )

    assert response.status_code == 200
    with closing(app_db.get_connection()) as conn:
        embedding = conn.execute(
            "SELECT embedding FROM notes WHERE id = ?",
            (note["id"],),
        ).fetchone()["embedding"]
    assert embedding == "[0.1, 0.2, 0.3]"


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


def test_notes_suggest_fallback_and_auth(client):
    client.cookies.clear()
    unauthorized = client.post(
        "/api/notes/suggest",
        json={"summary": "FastAPI testing"},
        headers={"Authorization": ""},
    )
    assert unauthorized.status_code == 401

    response = client.post(
        "/api/notes/suggest",
        json={
            "title": "",
            "category": "Backend",
            "summary": (
                "FastAPI routing and FastAPI validation with Pydantic schemas."
                "\n\n\nClean APIs."
            ),
        },
    )

    assert response.status_code == 200
    data = response.json()
    assert data["mode"] == "keyword-fallback"
    assert any(tag.lower() == "fastapi" for tag in data["tags"])
    assert "\n\n\n" not in data["summary"]
    assert data["suggested_title"]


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


def test_chat_stream_sse_fallback_and_persistence(client, monkeypatch):
    create_sample_note(
        client,
        title="SQLite Streaming Note",
        category="Backend",
        tags=["SQLite", "SSE"],
        summary="BrainSpace AI streams replies over Server-Sent Events.",
    )

    bad = client.post(
        "/api/chat/stream",
        json={"message": "Missing doc", "scope": "document", "document_id": 9999},
    )
    assert bad.status_code == 404
    assert client.get("/api/chat/sessions").json() == []

    response = client.post(
        "/api/chat/stream",
        json={"message": "How does streaming work?", "scope": "all"},
    )

    assert response.status_code == 200
    assert response.headers["content-type"].startswith("text/event-stream")
    assert "event: meta" in response.text
    assert "event: token" in response.text
    assert "event: done" in response.text
    sessions = client.get("/api/chat/sessions").json()
    assert len(sessions) == 1
    messages = client.get(
        f"/api/chat/sessions/{sessions[0]['id']}/messages"
    ).json()
    assert len(messages) == 2

    monkeypatch.setattr(app_main, "is_gemini_configured", lambda: True)
    monkeypatch.setattr(
        app_main,
        "stream_chat_reply",
        lambda **_kwargs: iter(("Hello ", "from Gemini.")),
    )
    gemini_response = client.post(
        "/api/chat/stream",
        json={"message": "Say hello", "scope": "all"},
    )

    assert gemini_response.status_code == 200
    assert 'data: {"text": "Hello "}' in gemini_response.text
    assert 'data: {"text": "from Gemini."}' in gemini_response.text
    done_event = next(
        block
        for block in gemini_response.text.split("\n\n")
        if block.startswith("event: done")
    )
    saved = json.loads(done_event.split("data: ", 1)[1])
    assert saved["mode"] == "gemini"
    assert saved["reply"] == "Hello from Gemini."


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


def test_cookie_auth_csrf_and_logout(unauthenticated_client):
    registration = unauthenticated_client.post(
        "/api/auth/register",
        json={
            "name": "Cookie User",
            "email": "cookie@example.com",
            "password": "cookie-password-123",
        },
    )
    assert registration.status_code == 201
    assert "httponly" in registration.headers["set-cookie"].lower()
    assert unauthenticated_client.get("/api/auth/me").json() == registration.json()["user"]

    blocked = unauthenticated_client.post(
        "/api/notes",
        headers={"Origin": "https://attacker.example"},
        json={
            "title": "Blocked",
            "category": "Security",
            "summary": "This cookie-authenticated request must be rejected.",
        },
    )
    assert blocked.status_code == 403

    bearer_note = unauthenticated_client.post(
        "/api/notes",
        headers={
            "Authorization": f"Bearer {registration.json()['access_token']}",
            "Origin": "https://attacker.example",
        },
        json={
            "title": "Bearer client",
            "category": "Security",
            "summary": "Bearer API clients remain supported.",
        },
    )
    assert bearer_note.status_code == 201

    logout = unauthenticated_client.post("/api/auth/logout")
    assert logout.status_code == 200
    assert unauthenticated_client.get("/api/auth/me").status_code == 401


def test_password_change_revokes_existing_tokens(client):
    old_token = client.headers["Authorization"].split(" ", 1)[1]
    changed = client.post(
        "/api/auth/change-password",
        json={
            "current_password": "test-password-123",
            "new_password": "updated-password-456",
        },
    )
    assert changed.status_code == 200
    assert changed.json()["updated"] is True
    assert "httponly" in changed.headers["set-cookie"].lower()
    fresh_token = changed.json()["access_token"]
    assert client.get(
        "/api/auth/me", headers={"Authorization": f"Bearer {old_token}"}
    ).status_code == 401
    client.headers.pop("Authorization")
    assert client.get("/api/auth/me").status_code == 200
    assert client.get(
        "/api/auth/me", headers={"Authorization": f"Bearer {fresh_token}"}
    ).status_code == 200

    login = client.post(
        "/api/auth/login",
        json={"email": "owner@example.com", "password": "updated-password-456"},
    )
    assert login.status_code == 200
    client.headers["Authorization"] = f"Bearer {login.json()['access_token']}"
    assert client.get("/api/auth/me").status_code == 200


def test_account_deletion_removes_owned_data(client):
    create_sample_note(client)
    session = client.post("/api/chat/sessions", json={"title": "Delete with account"})
    assert session.status_code == 201

    deleted = client.request(
        "DELETE",
        "/api/auth/account",
        json={"password": "test-password-123"},
    )
    assert deleted.status_code == 200
    assert deleted.json()["deleted"] is True
    assert client.get("/api/auth/me").status_code == 401

    with closing(app_db.get_connection()) as conn:
        assert conn.execute("SELECT COUNT(*) FROM users").fetchone()[0] == 0
        assert conn.execute("SELECT COUNT(*) FROM notes").fetchone()[0] == 0
        assert conn.execute("SELECT COUNT(*) FROM chat_sessions").fetchone()[0] == 0


def test_auth_rate_limit(monkeypatch, client):
    monkeypatch.setenv("AUTH_RATE_LIMIT_ENABLED", "true")
    monkeypatch.setenv("AUTH_RATE_LIMIT_MAX", "1")
    app_auth.reset_rate_limits()
    credentials = {"email": "unknown@example.com", "password": "wrong-password"}
    assert client.post("/api/auth/login", json=credentials).status_code == 401
    limited = client.post("/api/auth/login", json=credentials)
    assert limited.status_code == 429
    assert "Retry-After" in limited.headers


def test_get_connection_creates_database_parent(tmp_path, monkeypatch):
    db_path = tmp_path / "persistent" / "nested" / "app.sqlite3"
    monkeypatch.setattr(app_db, "DB_PATH", db_path)
    with closing(app_db.get_connection()):
        assert db_path.is_file()


def test_knowledge_graph_endpoint_returns_nodes_and_edges(unauthenticated_client):
    _, headers = register_user(
        unauthenticated_client, "Dan", "dan@example.com"
    )
    first = create_sample_note(
        unauthenticated_client,
        headers,
        title="Graph Node Concepts",
        category="Research",
        tags=["Graph", "Shared"],
        summary="Knowledge graph nodes connect semantic concepts.",
    )
    second = create_sample_note(
        unauthenticated_client,
        headers,
        title="Graph Edge Concepts",
        category="Research",
        tags=["shared", "Search"],
        summary="Graph edges connect semantic concepts and related ideas.",
    )

    response = unauthenticated_client.get("/api/notes/graph", headers=headers)
    assert response.status_code == 200
    data = response.json()
    assert data["mode"] == "keyword-fallback"
    assert {node["id"] for node in data["nodes"]} == {first["id"], second["id"]}

    edge = next(
        edge
        for edge in data["edges"]
        if {edge["source"], edge["target"]} == {first["id"], second["id"]}
    )
    assert edge["mode"] == "keyword"
    assert set(edge["shared_tags"]) == {"shared"}
    assert edge["weight"] >= 0.18
    assert (
        unauthenticated_client.get(
            "/api/notes/graph",
            params={"max_edges_per_node": 0},
            headers=headers,
        ).status_code
        == 422
    )


def test_chat_citations_include_document_id_and_chunk_index(unauthenticated_client):
    _, headers = register_user(
        unauthenticated_client, "Eve", "eve@example.com"
    )
    content = (
        b"Raft consensus guarantees leader election and replicated log safety."
    )
    upload = unauthenticated_client.post(
        "/api/upload",
        files={"file": ("consensus.txt", content, "text/plain")},
        headers=headers,
    )
    assert upload.status_code == 201
    doc_id = upload.json()["id"]
    chat = unauthenticated_client.post(
        "/api/chat",
        json={
            "message": "How does Raft consensus work?",
            "scope": "documents",
        },
        headers=headers,
    )
    assert chat.status_code == 200
    sources = chat.json()["sources"]
    assert len(sources) >= 1
    doc_source = next(source for source in sources if source["title"] == "consensus.txt")
    assert doc_source["document_id"] == doc_id
    assert doc_source["chunk_index"] == 0


def test_cookie_auth_logout_password_change_and_account_deletion(
    unauthenticated_client,
):
    user, headers = register_user(
        unauthenticated_client,
        "Carol",
        "carol@example.com",
        "OldPass123!",
    )
    assert unauthenticated_client.get("/api/auth/me").status_code == 200
    assert "brainspace_session" in unauthenticated_client.cookies

    logout = unauthenticated_client.post("/api/auth/logout")
    assert logout.status_code == 200
    assert unauthenticated_client.get("/api/auth/me").status_code == 401
    assert unauthenticated_client.post(
        "/api/auth/login",
        json={"email": user["email"], "password": "OldPass123!"},
    ).status_code == 200

    create_sample_note(
        unauthenticated_client,
        headers,
        title="Carol Private Note",
    )

    bad_password = unauthenticated_client.post(
        "/api/auth/change-password",
        json={
            "current_password": "Wrong",
            "new_password": "NewPassword123!",
        },
    )
    assert bad_password.status_code == 401

    old_token = unauthenticated_client.cookies.get("brainspace_session")
    changed_password = unauthenticated_client.post(
        "/api/auth/change-password",
        json={
            "current_password": "OldPass123!",
            "new_password": "NewPassword123!",
        },
    )
    assert changed_password.status_code == 200
    stale_check = unauthenticated_client.get(
        "/api/auth/me",
        headers={"Authorization": f"Bearer {old_token}"},
    )
    assert stale_check.status_code == 401
    assert unauthenticated_client.get("/api/auth/me").status_code == 200

    csrf_block = unauthenticated_client.post(
        "/api/notes",
        json={
            "title": "Evil",
            "category": "General",
            "tags": ["x"],
            "summary": "CSRF test",
        },
        headers={"Origin": "https://evil.example"},
    )
    assert csrf_block.status_code == 403

    delete_bad = unauthenticated_client.request(
        "DELETE",
        "/api/auth/account",
        json={"password": "Wrong"},
    )
    assert delete_bad.status_code == 401

    delete_ok = unauthenticated_client.request(
        "DELETE",
        "/api/auth/account",
        json={"password": "NewPassword123!"},
    )
    assert delete_ok.status_code == 200
    assert delete_ok.json()["deleted"] is True
    assert unauthenticated_client.get("/api/auth/me").status_code == 401

    relogin = unauthenticated_client.post(
        "/api/auth/login",
        json={
            "email": user["email"],
            "password": "NewPassword123!",
        },
    )
    assert relogin.status_code == 401
    with closing(app_db.get_connection()) as conn:
        assert conn.execute(
            "SELECT COUNT(*) FROM users WHERE email = ?",
            (user["email"],),
        ).fetchone()[0] == 0
        assert conn.execute(
            "SELECT COUNT(*) FROM notes WHERE title = ?",
            ("Carol Private Note",),
        ).fetchone()[0] == 0


def test_email_helper_logs_when_smtp_is_unconfigured(monkeypatch, caplog):
    monkeypatch.delenv("SMTP_HOST", raising=False)
    monkeypatch.delenv("SMTP_USER", raising=False)
    monkeypatch.delenv("SMTP_PASSWORD", raising=False)
    monkeypatch.setenv("PASSWORD_RESET_DEV_LOG", "true")

    with patch.object(app_email.smtplib, "SMTP") as smtp:
        app_email.send_password_reset_email(
            "owner@example.com", "https://example.com/reset/token"
        )

    assert "[DEV EMAIL]" in caplog.text
    assert "owner@example.com" in caplog.text
    assert "valid for 30 minutes, single use" in caplog.text
    smtp.assert_not_called()


def test_email_helper_sends_with_starttls_and_custom_sender(monkeypatch):
    monkeypatch.setenv("SMTP_HOST", "smtp.example.com")
    monkeypatch.setenv("SMTP_USER", "smtp-user@example.com")
    monkeypatch.setenv("SMTP_PASSWORD", "smtp-password")
    monkeypatch.setenv("SMTP_PORT", "587")
    monkeypatch.setenv("SMTP_FROM", "BrainSpace <noreply@example.com>")

    with patch.object(app_email.smtplib, "SMTP") as smtp:
        server = smtp.return_value.__enter__.return_value
        app_email.send_password_changed_email("owner@example.com")

    smtp.assert_called_once_with("smtp.example.com", 587, timeout=15)
    server.starttls.assert_called_once_with()
    server.login.assert_called_once_with("smtp-user@example.com", "smtp-password")
    message = server.send_message.call_args.args[0]
    assert message["From"] == "BrainSpace <noreply@example.com>"
    assert message["To"] == "owner@example.com"
    assert message["Subject"] == "Your BrainSpace AI password was changed"
    assert "all previous sessions were signed out" in message.get_content()


def test_email_helper_uses_ssl_on_port_465(monkeypatch):
    monkeypatch.setenv("SMTP_HOST", "smtp.example.com")
    monkeypatch.setenv("SMTP_USER", "smtp-user@example.com")
    monkeypatch.setenv("SMTP_PASSWORD", "smtp-password")
    monkeypatch.setenv("SMTP_PORT", "465")

    with patch.object(app_email.smtplib, "SMTP_SSL") as smtp_ssl:
        server = smtp_ssl.return_value.__enter__.return_value
        app_email.send_password_reset_email(
            "owner@example.com", "https://example.com/reset/token", 45
        )

    smtp_ssl.assert_called_once_with("smtp.example.com", 465, timeout=15)
    server.login.assert_called_once_with("smtp-user@example.com", "smtp-password")
    message = server.send_message.call_args.args[0]
    assert "valid for 45 minutes, single use" in message.get_content()


def request_password_reset(client, monkeypatch, email, host="attacker.example"):
    sent_emails = []
    monkeypatch.setenv("APP_BASE_URL", "https://brainspace.example")
    monkeypatch.setattr(
        app_main,
        "send_password_changed_email",
        lambda _email: None,
    )
    monkeypatch.setattr(
        app_main,
        "send_password_reset_email",
        lambda *args: sent_emails.append(args),
    )
    response = client.post(
        "/api/auth/forgot-password",
        json={"email": email},
        headers={"Host": host},
    )
    assert response.status_code == 200, response.text
    if not sent_emails:
        return response, None

    reset_email, reset_url, _expire_minutes = sent_emails[0]
    assert reset_email == email.lower()
    assert reset_url.startswith("https://brainspace.example/?reset_token=")
    token = parse_qs(urlsplit(reset_url).query)["reset_token"][0]
    return response, token


def test_forgot_password_is_generic_and_uses_configured_base_url(
    unauthenticated_client, monkeypatch
):
    register_user(
        unauthenticated_client,
        "Test Owner",
        "owner@example.com",
    )

    known_response, token = request_password_reset(
        unauthenticated_client,
        monkeypatch,
        "owner@example.com",
    )
    unknown_response, unknown_token = request_password_reset(
        unauthenticated_client,
        monkeypatch,
        "nobody@example.com",
    )

    assert known_response.json() == unknown_response.json()
    assert token
    assert unknown_token is None
    assert "reset_token" not in known_response.text
    assert "brainspace.example" not in known_response.text
    assert "attacker.example" not in known_response.text


def test_reset_password_revokes_existing_jwt_and_clears_cookie(
    unauthenticated_client, monkeypatch
):
    user, headers = register_user(
        unauthenticated_client,
        "Test Owner",
        "owner@example.com",
    )
    _, token = request_password_reset(
        unauthenticated_client,
        monkeypatch,
        user["email"],
    )
    token_hash = hashlib.sha256(token.encode("utf-8")).hexdigest()
    with closing(app_db.get_connection()) as conn:
        stored_hash = conn.execute(
            "SELECT token_hash FROM password_reset_tokens"
        ).fetchone()["token_hash"]
    assert stored_hash == token_hash
    assert stored_hash != token

    response = unauthenticated_client.post(
        "/api/auth/reset-password",
        json={"token": token, "new_password": "reset-password-456"},
    )

    assert response.status_code == 200, response.text
    assert "access_token" not in response.json()
    assert "token" not in response.json()
    assert "brainspace_session" not in unauthenticated_client.cookies
    assert unauthenticated_client.get(
        "/api/auth/me", headers=headers
    ).status_code == 401
    assert unauthenticated_client.get("/api/auth/me").status_code == 401
    assert unauthenticated_client.post(
        "/api/auth/login",
        json={"email": user["email"], "password": "reset-password-456"},
    ).status_code == 200


def test_reset_password_rejects_reused_token(unauthenticated_client, monkeypatch):
    _, headers = register_user(
        unauthenticated_client,
        "Test Owner",
        "owner@example.com",
    )
    _, token = request_password_reset(
        unauthenticated_client,
        monkeypatch,
        "owner@example.com",
    )
    payload = {"token": token, "new_password": "reset-password-456"}

    assert unauthenticated_client.post(
        "/api/auth/reset-password", json=payload
    ).status_code == 200
    reused = unauthenticated_client.post(
        "/api/auth/reset-password", json=payload
    )

    assert reused.status_code == 400
    assert "Invalid or expired" in reused.json()["detail"]
    assert unauthenticated_client.get(
        "/api/auth/me", headers=headers
    ).status_code == 401


def test_reset_password_rejects_expired_token(unauthenticated_client, monkeypatch):
    register_user(
        unauthenticated_client,
        "Test Owner",
        "owner@example.com",
    )
    _, token = request_password_reset(
        unauthenticated_client,
        monkeypatch,
        "owner@example.com",
    )
    token_hash = hashlib.sha256(token.encode("utf-8")).hexdigest()
    with closing(app_db.get_connection()) as conn:
        conn.execute(
            """
            UPDATE password_reset_tokens
            SET expires_at = 0
            WHERE token_hash = ?
            """,
            (token_hash,),
        )
        conn.commit()

    response = unauthenticated_client.post(
        "/api/auth/reset-password",
        json={"token": token, "new_password": "reset-password-456"},
    )

    assert response.status_code == 400
    assert "Invalid or expired" in response.json()["detail"]
