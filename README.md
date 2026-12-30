# BrainSpace AI

A full-stack personal knowledge management workspace built with **React (Vite)**, **FastAPI**, **SQLite**, and **Google Gemini**, combining structured note-taking, document indexing, hybrid semantic RAG search, persistent multi-thread chat, and interactive study tools.

## Features

- **Account Authentication:** Register and sign in with Argon2-hashed passwords and 24-hour JWTs; every workspace record is isolated by user.
- **Legacy Data Migration:** The first registered account claims existing unowned notes, documents, and chat sessions without deleting them.
- **Knowledge Base (CRUD):** Create, edit, delete, bookmark, search, filter by category or tag, and sort notes by recency or title with automatic tag deduplication.
- **Note Editor:** Preview safe Markdown and generate polished summaries and tags with Gemini or keyword fallback.
- **Document Indexing & Summarization:** Drag-and-drop upload for `.pdf`, `.txt`, and `.md` files (up to 10 MB) with automatic text extraction, overlapping chunking, embedded passage preview, and one-click AI summaries that can be saved as notes.
- **Hybrid RAG AI Assistant:** Combines Gemini vector embeddings (cosine similarity) with keyword boosting and a graceful keyword-only fallback when no API key is configured.
- **Scoped & Persistent Chat Threads:** Filter retrieval to all knowledge, notes only, all documents, or a specific uploaded file, with full thread history persisted in SQLite and replies streamed over Server-Sent Events.
- **Related Notes Discovery:** Surfaces the top connected notes using local cosine similarity over stored embeddings, with tag and keyword fallback.
- **Interactive Study Mode:** Generates flippable flashcards and scored multiple-choice quizzes with explanations scoped to all knowledge, notes, a category, or a single document.
- **Round-Trip Backup:** Export workspace notes and document metadata to JSON and restore notes with optional overwrite for matching titles.

## Tech Stack

- **Frontend:** React, Vite, Tailwind CSS, Lucide React
- **Backend:** FastAPI, Uvicorn, Pydantic, PyJWT, pwdlib with Argon2, PyPDF, Python-Dotenv
- **Database:** SQLite (local persistence with foreign-key cascading)
- **AI & Embeddings:** Google GenAI SDK for Gemini chat and embeddings
- **Testing:** Pytest and FastAPI `TestClient` with a temporary SQLite database and no live API calls

## Project Structure

```text
BrainSpace_AI/
├── .github/
│   └── workflows/
│       └── ci.yml
├── backend/
│   ├── app/
│   │   ├── __init__.py
│   │   ├── ai_service.py
│   │   ├── auth.py
│   │   ├── database.py
│   │   └── main.py
│   ├── tests/
│   │   └── test_api.py
│   ├── .env.example
│   └── requirements.txt
├── frontend/
│   ├── .env.example
│   ├── package.json
│   └── src/
│       ├── components/
│       │   ├── AuthScreen.jsx
│       │   ├── DocumentUploader.jsx
│       │   ├── MarkdownText.jsx
│       │   └── StudyTab.jsx
│       ├── lib/
│       │   ├── auth.js
│       │   └── chatStream.js
│       └── App.jsx
└── README.md
```

## Key API Endpoints

| Method | Endpoint | Purpose |
| --- | --- | --- |
| `GET` | `/api/health` | Public service status and active Gemini and embedding models |
| `POST` | `/api/auth/register` | Register and claim unowned legacy workspace records for the first account |
| `POST` | `/api/auth/login` | Sign in and receive a bearer token |
| `GET` | `/api/auth/me` | Get the authenticated user |
| `GET` | `/api/stats` | Get authenticated, per-user workspace counts |
| `GET`, `POST` | `/api/notes` | List and create notes |
| `PUT`, `DELETE` | `/api/notes/{id}` | Update and delete notes |
| `PATCH` | `/api/notes/{id}/bookmark` | Toggle a note bookmark |
| `GET` | `/api/notes/{id}/related` | Find semantically or keyword-related notes |
| `POST` | `/api/notes/suggest` | Suggest note title, tags, and polished Markdown |
| `POST` | `/api/upload` | Upload and index a document |
| `GET` | `/api/documents` | List uploaded documents |
| `DELETE` | `/api/documents/{id}` | Delete a document |
| `GET` | `/api/documents/{id}/chunks` | View document passages |
| `POST` | `/api/documents/{id}/summarize` | Summarize a document |
| `POST` | `/api/embeddings/reindex` | Generate missing or rebuild vector embeddings |
| `GET` | `/api/export` | Export a JSON workspace backup |
| `POST` | `/api/import` | Restore notes from a JSON backup |
| `GET`, `POST`, `DELETE` | `/api/chat/sessions` | List, create, and delete chat sessions |
| `GET` | `/api/chat/sessions/{id}/messages` | Read messages in a chat session |
| `POST` | `/api/chat` | Send a message with scoped hybrid RAG |
| `POST` | `/api/chat/stream` | Stream a chat reply and persistence metadata over SSE |
| `POST` | `/api/study/generate` | Generate flashcards or multiple-choice quizzes |

## Authentication

Authentication is implemented in `backend/app/auth.py`, `frontend/src/components/AuthScreen.jsx`, and `frontend/src/lib/auth.js`. The API provides `/api/auth/register`, `/api/auth/login`, and `/api/auth/me`; `/api/stats` returns authenticated workspace counts. Workspace endpoints require a bearer token. Set `JWT_SECRET` in the ignored `backend/.env` file; `backend/.env.example` contains only a placeholder.

## Streaming Chat & Note Editor

The frontend uses `frontend/src/lib/chatStream.js` to consume `/api/chat/stream` Server-Sent Events. Assistant replies and note summaries render through the safe JSX-only `frontend/src/components/MarkdownText.jsx` renderer. The notes view supports `#tag` filter chips and sorting by newest, recently updated, or title; the note editor provides Markdown preview and Auto-Tag & Polish suggestions.

## Run API Tests

From `backend/`, install the test dependencies and run the isolated suite:

```powershell
python -m pip install pytest httpx
python -m pytest -v
```

The suite includes 13 API tests covering authentication, note suggestions, chat persistence, and SSE fallback behavior.