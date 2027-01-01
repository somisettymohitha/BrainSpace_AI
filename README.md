# BrainSpace AI

![CI](https://github.com/somisettymohitha/BrainSpace_AI/actions/workflows/ci.yml/badge.svg)

A full-stack personal knowledge management workspace built with React (Vite), FastAPI, SQLite, Docker, and Google Gemini, combining structured note-taking, document indexing, hybrid semantic RAG search, persistent multi-thread chat, interactive study tools, and user-facing workspace settings.

## Features

- **Account Authentication:** Register and sign in with Argon2-hashed passwords, `HttpOnly` cookies, 24-hour JWTs, password changes, and account deletion; workspace records are isolated by user.
- **Forgot & Reset Password:** Request a reset link with a generic non-leaking response, single-use expiring reset tokens built from `APP_BASE_URL`, automatic JWT revocation and cookie clearing on reset, and SMTP email delivery (`STARTTLS` or SSL on port `465`) with a dev-log fallback when SMTP is unconfigured.
- **User Settings & Workspace Preferences:** Dedicated settings page (`SettingsPanel.jsx`) with account profile controls, per-user browser preferences (default note sort, editor mode, chat scope, study mode, and delete confirmation), search index progress bars, JSON backup tools, and inline password change / account deletion.
- **Legacy Data Migration:** The first registered account claims existing unowned notes, documents, and chat sessions without deleting them.
- **Knowledge Base (CRUD):** Create, edit, delete, bookmark, search, filter by category or tag, and sort notes by recency or title with automatic tag deduplication.
- **Knowledge Graph:** Explore note connections with keyword, tag, and embedding-based links in an interactive graph.
- **Note Editor:** Preview safe Markdown and generate polished summaries and tags with Gemini or keyword fallback.
- **Document Indexing & Summarization:** Drag-and-drop upload for `.pdf`, `.txt`, and `.md` files (up to 10 MB) with automatic text extraction, overlapping chunking, embedded passage preview, and one-click AI summaries that can be saved as notes.
- **Hybrid RAG AI Assistant:** Combines Gemini vector embeddings (cosine similarity) with keyword boosting and a graceful keyword-only fallback when no API key is configured.
- **Scoped & Persistent Chat Threads:** Filter retrieval to all knowledge, notes only, all documents, or a specific uploaded file, with full thread history persisted in SQLite and replies streamed over Server-Sent Events (SSE).
- **Highlighted Document Citations:** Open the exact retrieved passage from a chat citation, with relevant terms highlighted in the passage viewer.
- **Related Notes Discovery:** Surfaces the top connected notes using local cosine similarity over stored embeddings, with tag and keyword fallback.
- **Interactive Study Mode:** Generates flippable flashcards and scored multiple-choice quizzes with explanations scoped to all knowledge, notes, a category, or a single document.
- **Round-Trip Backup:** Export workspace notes and document metadata to JSON and restore notes with optional overwrite for matching titles.

## Tech Stack

- **Frontend:** React, Vite, Tailwind CSS, Lucide React
- **Backend:** FastAPI, Uvicorn, Pydantic, PyJWT, `pwdlib` with Argon2, PyPDF, `python-dotenv`, Python `smtplib`
- **Database:** SQLite (persistent volume in Docker, foreign-key cascading)
- **AI & Embeddings:** Google GenAI SDK (`gemini-3.5-flash-lite` and `gemini-embedding-001`)
- **Infrastructure & CI:** Docker, Docker Compose, Nginx (reverse proxy with SSE support), GitHub Actions, Vercel SPA config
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
│   │   ├── email_service.py
│   │   └── main.py
│   ├── tests/
│   │   └── test_api.py
│   ├── .dockerignore
│   ├── .env.example
│   ├── Dockerfile
│   └── requirements.txt
├── frontend/
│   ├── src/
│   │   ├── components/
│   │   │   ├── AccountModal.jsx
│   │   │   ├── AuthScreen.jsx
│   │   │   ├── DocumentUploader.jsx
│   │   │   ├── KnowledgeGraph.jsx
│   │   │   ├── MarkdownText.jsx
│   │   │   ├── PassageCitationModal.jsx
│   │   │   ├── SettingsPanel.jsx
│   │   │   └── StudyTab.jsx
│   │   ├── lib/
│   │   │   ├── auth.js
│   │   │   ├── chatStream.js
│   │   │   └── userPrefs.js
│   │   └── App.jsx
│   ├── .dockerignore
│   ├── .env.example
│   ├── Dockerfile
│   ├── index.html
│   ├── nginx.conf
│   ├── package.json
│   └── vercel.json
├── docker-compose.yml
└── README.md
```

## Run Locally with Docker Compose

1. Create `backend/.env` from `backend/.env.example` and configure your `JWT_SECRET` (plus `GEMINI_API_KEY` if using Gemini; keyword fallback works without it, and optional `SMTP_*` values enable real reset emails).
2. Build and start both containers:

```bash
docker compose up -d --build
```

3. Verify both containers and the API health check:

```bash
docker compose ps
curl http://localhost:8080/api/health
```

- **App URL:** `http://localhost:8080` (served through Nginx, which forwards `/api/` to FastAPI with `proxy_buffering off` for SSE streaming and a `12m` upload limit).
- **Direct Backend API:** `http://localhost:8000/api/health`
- **Local Password Reset Links:** Without SMTP credentials configured, local dev logging writes reset links to the backend container logs (`docker compose logs backend`).
- **Persistence:** SQLite data is stored in the named `brainspace_data` Docker volume at `/data/brainspace.db`, so notes survive `docker compose restart` and container rebuilds. Stop the stack with `docker compose down` (omit `-v` to preserve saved data).

## Key API Endpoints

| Method | Endpoint | Purpose |
| :--- | :--- | :--- |
| `GET` | `/api/health` | Public service status and active Gemini and embedding models |
| `POST` | `/api/auth/register` | Register, set `HttpOnly` session cookie, and claim unowned legacy workspace records for the first account |
| `POST` | `/api/auth/login` | Sign in, set `HttpOnly` session cookie, and return a bearer token |
| `POST` | `/api/auth/logout` | Clear the authentication cookie |
| `POST` | `/api/auth/forgot-password` | Request a password reset link with a generic non-leaking response |
| `POST` | `/api/auth/reset-password` | Reset password using a single-use expiring token, revoke existing JWTs, and clear the session cookie |
| `POST` | `/api/auth/change-password` | Change password and revoke previously issued tokens |
| `DELETE` | `/api/auth/account` | Delete the account and its owned workspace data |
| `GET` | `/api/auth/me` | Get the authenticated user |
| `GET` | `/api/stats` | Get authenticated, per-user workspace counts |
| `GET, POST` | `/api/notes` | List and create notes |
| `PUT, DELETE` | `/api/notes/{id}` | Update and delete notes |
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
| `GET, POST, DELETE` | `/api/chat/sessions` | List, create, and delete chat sessions |
| `GET` | `/api/chat/sessions/{id}/messages` | Read messages in a chat session |
| `POST` | `/api/chat` | Send a message with scoped hybrid RAG |
| `POST` | `/api/chat/stream` | Stream a chat reply and persistence metadata over SSE |
| `POST` | `/api/study/generate` | Generate flashcards or multiple-choice quizzes |

## Authentication & Password Reset

Authentication is implemented in `backend/app/auth.py`, `backend/app/email_service.py`, `frontend/src/components/AuthScreen.jsx`, and `frontend/src/lib/auth.js`. Register and login issue an `HttpOnly` `brainspace_session` cookie while retaining bearer-token responses for API clients. Cookie-authenticated unsafe requests are checked against `CORS_ORIGINS`, and login and registration use an in-memory sliding-window rate limiter. Change password requires the current password and increments `token_version`, invalidating previously issued tokens; account deletion requires password confirmation and removes owned data.

Forgot-password requests return a generic response whether or not the email exists and generate reset links using the configured `APP_BASE_URL`. Reset tokens are single-use and expiring; reused or expired tokens are rejected, and a valid reset revokes existing JWTs and clears the `brainspace_session` cookie. `backend/app/email_service.py` sends email via SMTP using `STARTTLS` (with optional custom sender) or SSL on port `465`, and falls back to server-side dev logging when SMTP is unconfigured and `PASSWORD_RESET_DEV_LOG=true`.

Set `JWT_SECRET` in the ignored `backend/.env` file. For HTTPS deployments, set `COOKIE_SECURE=true`; use `COOKIE_SAMESITE=none` when the frontend and API are hosted on separate sites (`lax` when served from the same origin or via Nginx proxy). `DB_PATH` defaults to `backend/brainspace.db` locally and is set to `/data/brainspace.db` in `docker-compose.yml`.

## Settings, Streaming Chat & Note Editor

`frontend/src/components/SettingsPanel.jsx` and `frontend/src/lib/userPrefs.js` provide profile controls, per-user workspace defaults saved in browser storage (default note sort, editor mode, chat scope, study mode, and delete confirmations), search index progress bars with JSON backup/restore actions, and inline security controls.

The frontend uses `frontend/src/lib/chatStream.js` to consume `/api/chat/stream` Server-Sent Events. Document citations identify their source passage and open it in `frontend/src/components/PassageCitationModal.jsx` with matching terms highlighted. `frontend/src/components/KnowledgeGraph.jsx` visualizes note connections. Assistant replies and note summaries render through the safe JSX-only `frontend/src/components/MarkdownText.jsx` renderer. The notes view supports `#tag` filter chips and sorting by newest, recently updated, or title; the note editor provides Markdown preview and **Auto-Tag & Polish** suggestions.

## Production Environment & Docker

Configure these values in your hosting provider's environment settings for split-hosted HTTPS deployments (`frontend/vercel.json` handles SPA route rewrites on Vercel, and `backend/Dockerfile` serves FastAPI on `PORT`, defaulting to `8000`):

| Service | Variable | Split-hosting value |
| :--- | :--- | :--- |
| Backend | `GEMINI_API_KEY` | A freshly rotated key from Google AI Studio or Cloud Console |
| Backend | `GEMINI_MODEL` | `gemini-3.5-flash-lite` |
| Backend | `GEMINI_EMBED_MODEL` | `gemini-embedding-001` |
| Backend | `JWT_SECRET` | A fresh secret generated with `secrets.token_urlsafe(32)` |
| Backend | `DB_PATH` | Persistent disk path, such as `/data/brainspace.db` |
| Backend | `CORS_ORIGINS` | Exact deployed frontend origin, without a trailing slash |
| Backend | `APP_BASE_URL` | Exact deployed frontend origin used to build password-reset links |
| Backend | `COOKIE_SECURE` | `true` |
| Backend | `COOKIE_SAMESITE` | `none` for different-site frontend/API hosts; `lax` when same-site |
| Backend | `AUTH_RATE_LIMIT_ENABLED` | `true` |
| Backend | `PASSWORD_RESET_DEV_LOG` | `false` in production (`true` locally to log reset links without SMTP) |
| Backend | `SMTP_HOST` / `SMTP_PORT` / `SMTP_USER` / `SMTP_PASSWORD` / `SMTP_FROM` | Optional SMTP credentials for live password-reset emails (port `587` for `STARTTLS` or `465` for SSL; see `backend/.env.example`) |
| Frontend | `VITE_API_BASE_URL` | Exact deployed backend URL; leave blank when using the Docker/Nginx proxy |

When running the backend in Docker, mount a persistent volume and point `DB_PATH` to a file on that volume (for example, `/data/brainspace.db`). Verify the cloud host's disk or volume configuration: container filesystems without persistent storage can reset the SQLite database on redeploy. Keep real API keys, secrets, and SMTP passwords out of the repository; `backend/.env.example` contains placeholders only.

## Run API Tests

From `backend/`, run the isolated 28-test suite (GitHub Actions runs this suite and the frontend build automatically via `.github/workflows/ci.yml`):

```powershell
# Windows (using backend virtualenv)
.\.venv\Scripts\python.exe -m pytest -v
```

```bash
# Generic Python environment with test dependencies installed
python -m pip install pytest httpx
python -m pytest -v
```

The suite covers authentication, per-user isolation, legacy schema migration, account controls, password change revocation, forgot/reset password validation (generic response, JWT revocation, cookie clearing, reused/expired token rejection), email delivery modes (`STARTTLS`, SSL on port `465`, and unconfigured logging), knowledge graph links, note suggestions, chat persistence, and SSE fallback behavior.
