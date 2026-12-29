# BrainSpace AI

A full-stack personal knowledge management workspace built with **React (Vite)**, **FastAPI**, **SQLite**, and **Google Gemini**, combining structured note-taking, document indexing, hybrid semantic RAG search, persistent multi-thread chat, and interactive study tools.

## Features

- **Knowledge Base (CRUD):** Create, edit, delete, bookmark, search, and filter notes by category with automatic tag deduplication.
- **Document Indexing & Summarization:** Drag-and-drop upload for `.pdf`, `.txt`, and `.md` files (up to 10 MB) with automatic text extraction, overlapping chunking, embedded passage preview, and one-click AI summaries that can be saved as notes.
- **Hybrid RAG AI Assistant:** Combines Gemini vector embeddings (cosine similarity) with keyword boosting and a graceful keyword-only fallback when no API key is configured.
- **Scoped & Persistent Chat Threads:** Filter retrieval to all knowledge, notes only, all documents, or a specific uploaded file, with full thread history persisted in SQLite.
- **Related Notes Discovery:** Surfaces the top connected notes using local cosine similarity over stored embeddings, with tag and keyword fallback.
- **Interactive Study Mode:** Generates flippable flashcards and scored multiple-choice quizzes with explanations scoped to all knowledge, notes, a category, or a single document.
- **Round-Trip Backup:** Export workspace notes and document metadata to JSON and restore notes with optional overwrite for matching titles.

## Tech Stack

- **Frontend:** React, Vite, Tailwind CSS, Lucide React
- **Backend:** FastAPI, Uvicorn, Pydantic, PyPDF, Python-Dotenv
- **Database:** SQLite (local persistence with foreign-key cascading)
- **AI & Embeddings:** Google GenAI SDK for Gemini chat and embeddings
- **Testing:** Pytest and FastAPI `TestClient` with a temporary SQLite database and no live API calls

## Project Structure

```text
BrainSpace_AI/
├── backend/
│   ├── app/
│   │   ├── __init__.py
│   │   ├── ai_service.py
│   │   ├── database.py
│   │   └── main.py
│   ├── tests/
│   │   └── test_api.py
│   ├── .env.example
│   └── requirements.txt
├── frontend/
│   └── src/
│       ├── components/
│       │   ├── DocumentUploader.jsx
│       │   └── StudyTab.jsx
│       └── App.jsx
└── README.md
```

## Key API Endpoints

| Method | Endpoint | Purpose |
| --- | --- | --- |
| `GET` | `/api/health` | Service status, database counts, and active Gemini and embedding models |
| `GET`, `POST` | `/api/notes` | List and create notes |
| `PUT`, `DELETE` | `/api/notes/{id}` | Update and delete notes |
| `PATCH` | `/api/notes/{id}/bookmark` | Toggle a note bookmark |
| `GET` | `/api/notes/{id}/related` | Find semantically or keyword-related notes |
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
| `POST` | `/api/study/generate` | Generate flashcards or multiple-choice quizzes |

## Run API Tests

From `backend/`, install the test dependencies and run the isolated suite:

```powershell
python -m pip install pytest httpx
python -m pytest -v
```