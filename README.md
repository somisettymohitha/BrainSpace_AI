# BrainSpace AI

![CI](https://github.com/somisettymohitha/BrainSpace_AI/actions/workflows/ci.yml/badge.svg)

A full-stack personal knowledge management workspace built with **React (Vite)**, **FastAPI**, **SQLite**, and **Google Gemini**, combining structured note-taking, document indexing, hybrid semantic RAG search, persistent multi-thread chat, and interactive study tools.

## Features

- **Account Authentication:** Register and sign in with Argon2-hashed passwords, HttpOnly cookies, 24-hour JWTs, password changes, and account deletion; workspace records are isolated by user.
- **Legacy Data Migration:** The first registered account claims existing unowned notes, documents, and chat sessions without deleting them.
- **Knowledge Base (CRUD):** Create, edit, delete, bookmark, search, filter by category or tag, and sort notes by recency or title with automatic tag deduplication.
- **Knowledge Graph:** Explore note connections with keyword, tag, and embedding-based links in an interactive graph.
- **Note Editor:** Preview safe Markdown and generate polished summaries and tags with Gemini or keyword fallback.
- **Document Indexing & Summarization:** Drag-and-drop upload for `.pdf`, `.txt`, and `.md` files (up to 10 MB) with automatic text extraction, overlapping chunking, embedded passage preview, and one-click AI summaries that can be saved as notes.
- **Hybrid RAG AI Assistant:** Combines Gemini vector embeddings (cosine similarity) with keyword boosting and a graceful keyword-only fallback when no API key is configured.
- **Scoped & Persistent Chat Threads:** Filter retrieval to all knowledge, notes only, all documents, or a specific uploaded file, with full thread history persisted in SQLite and replies streamed over Server-Sent Events.
- **Highlighted Document Citations:** Open the exact retrieved passage from a chat citation, with relevant terms highlighted in the passage viewer.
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
│       │   ├── AccountModal.jsx
│       │   ├── AuthScreen.jsx
│       │   ├── KnowledgeGraph.jsx
│       │   ├── PassageCitationModal.jsx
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
| `POST` | `/api/auth/logout` | Clear the authentication cookie |
| `POST` | `/api/auth/change-password` | Change password and revoke previously issued tokens |
| `DELETE` | `/api/auth/account` | Delete the account and its owned workspace data |
| `GET` | `/api/auth/me` | Get the authenticated user |
| `GET` | `/api/stats` | Get authenticated, per-user workspace counts |
| `GET`, `POST` | `/api/notes` | List and create notes |
| `PUT`, `DELETE` | `/api/notes/{id}` | Update and delete notes |
| `PATCH` | `/api/notes/{id}/bookmark` | Toggle a note bookmark |
| `GET` | `/api/notes/{id}/related` | Find semantically or keyword-related notes |
| `GET` | `/api/notes/graph` | Build a user-scoped graph of related notes |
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

Authentication is implemented in `backend/app/auth.py`, `frontend/src/components/AuthScreen.jsx`, and `frontend/src/lib/auth.js`. Register and login issue an HttpOnly `brainspace_session` cookie while retaining bearer-token responses for API clients. Cookie-authenticated unsafe requests are checked against `CORS_ORIGINS`, and login and registration use an in-memory sliding-window rate limiter. Change password requires the current password and increments `token_version`, invalidating previously issued tokens; account deletion requires password confirmation and removes owned data. Set `JWT_SECRET` in the ignored `backend/.env` file. For HTTPS deployments, set `COOKIE_SECURE=true`; use `COOKIE_SAMESITE=none` when the frontend and API are hosted on separate sites. `DB_PATH` can point to a persistent SQLite file and defaults to `backend/brainspace.db`.

## Streaming Chat & Note Editor

The frontend uses `frontend/src/lib/chatStream.js` to consume `/api/chat/stream` Server-Sent Events. Document citations identify their source passage and open it in `frontend/src/components/PassageCitationModal.jsx` with matching terms highlighted. `frontend/src/components/KnowledgeGraph.jsx` visualizes note connections. Assistant replies and note summaries render through the safe JSX-only `frontend/src/components/MarkdownText.jsx` renderer. The notes view supports `#tag` filter chips and sorting by newest, recently updated, or title; the note editor provides Markdown preview and Auto-Tag & Polish suggestions.

## Production Environment & Docker

Configure these values in the hosting provider's environment settings for split-hosted HTTPS deployments:

| Service | Variable | Split-hosting value |
| --- | --- | --- |
| Backend | `GEMINI_API_KEY` | A freshly rotated key from Google AI Studio or Cloud Console |
| Backend | `JWT_SECRET` | A fresh secret generated with `secrets.token_urlsafe(32)` |
| Backend | `DB_PATH` | Persistent disk path, such as `/data/brainspace.db` |
| Backend | `CORS_ORIGINS` | Exact deployed frontend origin, without a trailing slash |
| Backend | `COOKIE_SECURE` | `true` |
| Backend | `COOKIE_SAMESITE` | `none` for different-site frontend/API hosts; `lax` when same-site |
| Frontend | `VITE_API_BASE_URL` | Exact deployed backend URL; leave blank when using a Docker/Nginx proxy |

When running the backend in Docker, mount a persistent volume and point `DB_PATH` to a file on that volume (for example, `/data/brainspace.db`). Verify the cloud host's disk or volume configuration: container filesystems without persistent storage can reset the SQLite database on redeploy. Keep real API keys and secrets out of the repository; `backend/.env.example` contains placeholders only.

## Run API Tests

From `backend/`, install the test dependencies and run the isolated suite:

```powershell
python -m pip install pytest httpx
python -m pytest -v
```

The suite includes API tests covering authentication, account controls, note suggestions, chat persistence, and SSE fallback behavior.