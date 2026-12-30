import io
import json
import math
import os
from pathlib import Path
import re
from typing import Iterator, Optional

from dotenv import load_dotenv
from fastapi import HTTPException
from google import genai
from google.genai import types
from pypdf import PdfReader

from .database import ENV_PATH, parse_embedding

load_dotenv(ENV_PATH)

PLACEHOLDER_KEY = "your_gemini_api_key_here"
ALLOWED_EXTENSIONS = {".pdf", ".txt", ".md"}
MAX_UPLOAD_BYTES = 10 * 1024 * 1024  # 10 MB

STOP_WORDS = {
    "the", "is", "are", "was", "were", "and", "or", "for", "of", "in", "on",
    "to", "a", "an", "my", "me", "it", "this", "that", "what", "about",
    "tell", "show", "find", "with", "from", "how", "can", "you", "do", "does",
    "all", "note", "notes", "doc", "docs", "document", "documents", "file",
    "files", "pdf", "summarize", "summary", "explain", "create", "give",
}


def get_api_key() -> str:
    return os.getenv("GEMINI_API_KEY", "").strip()


def get_gemini_model() -> str:
    return (
        os.getenv("GEMINI_MODEL", "gemini-3.5-flash-lite").strip()
        or "gemini-3.5-flash-lite"
    )


def get_embed_model() -> str:
    return (
        os.getenv("GEMINI_EMBED_MODEL", "gemini-embedding-001").strip()
        or "gemini-embedding-001"
    )


def is_gemini_configured() -> bool:
    key = get_api_key()
    return bool(key) and key != PLACEHOLDER_KEY


def get_client() -> genai.Client:
    return genai.Client(api_key=get_api_key())


def format_note_for_embedding(
    title: str,
    category: str,
    tags: list[str],
    summary: str,
) -> str:
    return (
        f"Title: {title}\n"
        f"Category: {category}\n"
        f"Tags: {', '.join(tags)}\n"
        f"Content: {summary}"
    )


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


def embed_texts(
    texts: list[str],
    task_type: str = "RETRIEVAL_DOCUMENT",
    batch_size: int = 20,
) -> tuple[list[Optional[list[float]]], Optional[str]]:
    if not texts:
        return [], None
    if not is_gemini_configured():
        return [None] * len(texts), "GEMINI_API_KEY is not configured."

    try:
        client = get_client()
    except Exception as exc:
        return [None] * len(texts), f"Gemini client initialization error: {exc}"

    results: list[Optional[list[float]]] = []
    last_error: Optional[str] = None
    model = get_embed_model()

    for idx in range(0, len(texts), batch_size):
        batch = texts[idx : idx + batch_size]
        try:
            response = client.models.embed_content(
                model=model,
                contents=batch,
                config=types.EmbedContentConfig(task_type=task_type),
            )
            embeddings = response.embeddings or []
            if len(embeddings) != len(batch):
                raise ValueError("Embedding count did not match input batch size.")
            for emb in embeddings:
                values = getattr(emb, "values", None)
                results.append([float(v) for v in values] if values else None)
        except Exception as exc:
            last_error = f"Embedding error ({model}): {exc}"
            results.extend([None] * len(batch))

    return results, last_error


def cosine_similarity(
    vec_a: Optional[list[float]],
    vec_b: Optional[list[float]],
) -> float:
    if not vec_a or not vec_b or len(vec_a) != len(vec_b):
        return 0.0
    dot = sum(a * b for a, b in zip(vec_a, vec_b))
    norm_a = math.sqrt(sum(a * a for a in vec_a))
    norm_b = math.sqrt(sum(b * b for b in vec_b))
    if norm_a == 0.0 or norm_b == 0.0:
        return 0.0
    return dot / (norm_a * norm_b)


def keyword_score(tokens: set[str], title: str, body: str, extra: str = "") -> int:
    if not tokens:
        return 0
    title_l = title.lower()
    body_l = body.lower()
    extra_l = extra.lower()
    score = 0
    for tok in tokens:
        if len(tok) <= 2:
            pattern = rf"\b{re.escape(tok)}\b"
            if re.search(pattern, title_l):
                score += 2
            if re.search(pattern, extra_l):
                score += 2
            if re.search(pattern, body_l):
                score += 1
        else:
            if tok in title_l:
                score += 2
            if tok in extra_l:
                score += 2
            if tok in body_l:
                score += 1
    return score


def retrieve_context(
    note_rows: list[dict],
    chunk_rows: list[dict],
    prompt: str,
    scope: str = "all",
    document_id: Optional[int] = None,
    top_k: int = 6,
) -> tuple[list[dict], str, bool]:
    """Return (context_items, retrieval_mode, had_direct_match)."""
    use_notes = scope in {"all", "notes"}
    use_docs = scope in {"all", "documents", "document"}

    notes = note_rows if use_notes else []
    if use_docs:
        chunks = (
            [c for c in chunk_rows if c["document_id"] == document_id]
            if scope == "document" and document_id is not None
            else chunk_rows
        )
    else:
        chunks = []

    tokens = extract_tokens(prompt)
    candidates: list[dict] = []

    for note in notes:
        tags = note.get("tags") or []
        candidates.append(
            {
                "source_key": f"note-{note['id']}",
                "id": note["id"],
                "title": note["title"],
                "type": "note",
                "context": (
                    f"[Note] Title: {note['title']}\n"
                    f"Category: {note['category']}\n"
                    f"Tags: {', '.join(tags)}\n"
                    f"Content: {note['summary']}"
                ),
                "snippet": note["summary"],
                "kw_score": keyword_score(
                    tokens,
                    note["title"],
                    note["summary"],
                    f"{note['category']} {' '.join(tags)}",
                ),
                "embedding": parse_embedding(note.get("embedding")),
            }
        )

    for chunk in chunks:
        content = chunk["content"]
        candidates.append(
            {
                "source_key": f"doc-{chunk['document_id']}",
                "id": f"doc-{chunk['document_id']}",
                "title": chunk["filename"],
                "type": "document",
                "context": (
                    f"[Document] Title: {chunk['filename']} "
                    f"(Passage {chunk['chunk_index'] + 1})\n"
                    f"Content: {content}"
                ),
                "snippet": content[:280] + ("..." if len(content) > 280 else ""),
                "kw_score": keyword_score(tokens, chunk["filename"], content),
                "embedding": parse_embedding(chunk.get("embedding")),
            }
        )

    any_embedded = any(item["embedding"] is not None for item in candidates)
    query_vec: Optional[list[float]] = None
    if any_embedded and is_gemini_configured():
        vecs, _ = embed_texts([prompt], task_type="RETRIEVAL_QUERY", batch_size=1)
        query_vec = vecs[0] if vecs else None

    ranked: list[tuple[float, dict]] = []
    used_semantic = False

    if query_vec is not None:
        for item in candidates:
            sim = cosine_similarity(query_vec, item["embedding"])
            kw_boost = min(0.25, item["kw_score"] * 0.05)
            has_emb = item["embedding"] is not None
            if (has_emb and sim >= 0.25) or item["kw_score"] > 0:
                if has_emb and sim >= 0.25:
                    used_semantic = True
                combined = round(sim + kw_boost, 4) if has_emb else round(kw_boost, 4)
                item["score"] = combined
                ranked.append((combined, item))
        ranked.sort(key=lambda pair: pair[0], reverse=True)
        retrieval_mode = "hybrid" if used_semantic else "keyword-fallback"
    else:
        for item in candidates:
            if item["kw_score"] > 0:
                item["score"] = float(item["kw_score"])
                ranked.append((item["score"], item))
        ranked.sort(key=lambda pair: pair[0], reverse=True)
        retrieval_mode = "keyword-fallback"

    if ranked:
        return [pair[1] for pair in ranked[:top_k]], retrieval_mode, True

    # Broad fallback (e.g., "summarize my notes" or "quiz me on this PDF")
    if scope == "document" and chunks:
        return [c for c in candidates if c["type"] == "document"][:8], retrieval_mode, False

    fallback_notes = [c for c in candidates if c["type"] == "note"][:6]
    fallback_docs: list[dict] = []
    seen_docs: dict[str, int] = {}
    for item in candidates:
        if item["type"] != "document":
            continue
        key = item["source_key"]
        if seen_docs.get(key, 0) < 2 and len(fallback_notes) + len(fallback_docs) < 10:
            seen_docs[key] = seen_docs.get(key, 0) + 1
            fallback_docs.append(item)

    return fallback_notes + fallback_docs, retrieval_mode, False


def deduplicate_sources(items: list[dict]) -> list[dict]:
    seen: set[str] = set()
    output: list[dict] = []
    for item in items:
        key = item["source_key"]
        if key not in seen:
            seen.add(key)
            entry = {
                "id": item["id"],
                "title": item["title"],
                "type": item["type"],
            }
            if "score" in item:
                entry["score"] = round(float(item["score"]), 3)
            output.append(entry)
    return output


def _build_chat_contents(
    prompt: str,
    context_items: list[dict],
    history: list[dict],
    scope_label: str,
) -> tuple[str, list[types.Content]]:
    context_block = (
        "\n\n---\n\n".join(item["context"] for item in context_items)
        if context_items
        else "No notes or documents matched the selected workspace scope."
    )

    system_instruction = (
        "You are BrainSpace AI, a concise and insightful personal knowledge assistant. "
        "Prioritize the user's saved notes and uploaded document passages provided in the context. "
        "Use clean Markdown (short headings, bullet points, bold terms, and code blocks when helpful). "
        "When citing information from a note or document, mention its exact Title (or filename). "
        "For quizzes or flashcards, format them clearly and keep answers separated or labeled. "
        "If the question goes beyond the workspace context, clearly separate what comes from their "
        "saved workspace versus general knowledge."
    )

    recent: list[tuple[str, str]] = []
    for msg in history[-6:]:
        text = str(msg.get("text") if "text" in msg else msg.get("content") or "").strip()
        if not text:
            continue
        role = "model" if msg.get("role") == "assistant" else "user"
        recent.append((role, text))

    while recent and recent[0][0] != "user":
        recent.pop(0)

    contents: list[types.Content] = [
        types.Content(role=role, parts=[types.Part.from_text(text=text)])
        for role, text in recent
    ]

    user_content = (
        f"Scope: {scope_label}\n\n"
        f"Retrieved workspace context:\n\n{context_block}\n\n"
        f"User question: {prompt}"
    )
    contents.append(
        types.Content(
            role="user",
            parts=[types.Part.from_text(text=user_content)],
        )
    )
    return system_instruction, contents


def generate_chat_reply(
    prompt: str,
    context_items: list[dict],
    history: list[dict],
    scope_label: str,
) -> str:
    system_instruction, contents = _build_chat_contents(
        prompt, context_items, history, scope_label
    )
    try:
        client = get_client()
        response = client.models.generate_content(
            model=get_gemini_model(),
            contents=contents,
            config=types.GenerateContentConfig(
                system_instruction=system_instruction,
                temperature=0.4,
            ),
        )
        reply_text = (response.text or "").strip()
        if not reply_text:
            raise ValueError("Model returned an empty response.")
        return reply_text
    except Exception as exc:
        raise HTTPException(
            status_code=502,
            detail=f"Gemini API error: {exc}",
        ) from exc


def stream_chat_reply(
    prompt: str,
    context_items: list[dict],
    history: list[dict],
    scope_label: str,
) -> Iterator[str]:
    """Yield incremental Markdown text deltas from Gemini."""
    system_instruction, contents = _build_chat_contents(
        prompt, context_items, history, scope_label
    )
    client = get_client()
    stream = client.models.generate_content_stream(
        model=get_gemini_model(),
        contents=contents,
        config=types.GenerateContentConfig(
            system_instruction=system_instruction,
            temperature=0.4,
        ),
    )
    for chunk in stream:
        text = getattr(chunk, "text", None)
        if text:
            yield text


def find_related_notes(
    target_note: dict,
    all_notes: list[dict],
    top_k: int = 3,
) -> tuple[list[dict], str]:
    """Return (related_notes, retrieval_mode) excluding target_note."""
    target_tags_list = target_note.get("tags") or []
    target_vec = parse_embedding(target_note.get("embedding"))
    target_tokens = extract_tokens(
        f"{target_note['title']} {target_note['category']} "
        f"{' '.join(target_tags_list)} {target_note['summary']}"
    )
    target_tags = {t.lower() for t in target_tags_list}

    scored: list[tuple[float, dict]] = []
    used_semantic = False

    for note in all_notes:
        if note["id"] == target_note["id"]:
            continue

        note_tags_list = note.get("tags") or []
        note_vec = parse_embedding(note.get("embedding"))
        sim = cosine_similarity(target_vec, note_vec) if (target_vec and note_vec) else 0.0
        shared_tags = len(target_tags & {t.lower() for t in note_tags_list})
        cat_match = 1 if note["category"].lower() == target_note["category"].lower() else 0
        other_tokens = extract_tokens(
            f"{note['title']} {note['category']} {' '.join(note_tags_list)} {note['summary']}"
        )
        shared_words = len(target_tokens & other_tokens)

        if target_vec and note_vec:
            kw_boost = min(0.2, shared_tags * 0.08 + cat_match * 0.04 + shared_words * 0.02)
            score = round(sim + kw_boost, 4)
            if sim >= 0.25 or shared_tags > 0 or shared_words >= 2:
                if sim >= 0.25:
                    used_semantic = True
                scored.append(
                    (
                        score,
                        {
                            "id": note["id"],
                            "title": note["title"],
                            "category": note["category"],
                            "tags": note_tags_list,
                            "summary": note["summary"],
                            "similarity": round(min(0.99, max(0.0, sim)), 3),
                            "score": score,
                        },
                    )
                )
        else:
            raw_kw = shared_tags * 3 + cat_match * 2 + shared_words
            if raw_kw > 0:
                scored.append(
                    (
                        float(raw_kw),
                        {
                            "id": note["id"],
                            "title": note["title"],
                            "category": note["category"],
                            "tags": note_tags_list,
                            "summary": note["summary"],
                            "similarity": None,
                            "score": float(raw_kw),
                        },
                    )
                )

    scored.sort(key=lambda pair: pair[0], reverse=True)
    mode = "semantic" if used_semantic else "keyword-fallback"
    return [pair[1] for pair in scored[:top_k]], mode


def generate_study_materials(
    context_items: list[dict],
    mode: str,
    count: int,
    scope_label: str,
) -> dict:
    if mode not in {"flashcards", "quiz"}:
        raise HTTPException(
            status_code=400,
            detail="Study mode must be either 'flashcards' or 'quiz'.",
        )

    if not context_items:
        raise HTTPException(
            status_code=400,
            detail=f"No saved content found in scope: {scope_label}.",
        )

    context_block = "\n\n---\n\n".join(item["context"] for item in context_items)

    if mode == "flashcards":
        schema_prompt = (
            f"Create exactly {count} high-yield study flashcards based ONLY on the provided context. "
            "Return valid JSON strictly matching this shape:\n"
            '{"items": [{"front": "Short question or concept", "back": "Clear concise answer", "source": "Exact note title or filename"}]}'
        )
    else:
        schema_prompt = (
            f"Create exactly {count} multiple-choice quiz questions based ONLY on the provided context. "
            "Each question must have exactly 4 distinct options and a 0-based answer_index (0, 1, 2, or 3). "
            "Return valid JSON strictly matching this shape:\n"
            '{"items": [{"question": "Question text", "options": ["A", "B", "C", "D"], "answer_index": 0, "explanation": "Brief explanation referencing the context", "source": "Exact note title or filename"}]}'
        )

    user_content = (
        f"Scope: {scope_label}\n\n"
        f"Workspace content:\n\n{context_block}\n\n"
        f"Task: {schema_prompt}"
    )

    try:
        client = get_client()
        response = client.models.generate_content(
            model=get_gemini_model(),
            contents=user_content,
            config=types.GenerateContentConfig(
                system_instruction=(
                    "You are BrainSpace AI Study Coach. Generate accurate study materials "
                    "grounded strictly in the user's saved notes and documents. Output JSON only."
                ),
                temperature=0.4,
                response_mime_type="application/json",
            ),
        )
        raw = (response.text or "").strip()
        if not raw:
            raise ValueError("Model returned an empty response.")

        fence_match = re.search(r"```(?:json)?\s*([\s\S]*?)```", raw)
        cleaned = fence_match.group(1).strip() if fence_match else raw
        parsed = json.loads(cleaned)
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(
            status_code=502,
            detail=f"Failed to generate study set from Gemini: {exc}",
        ) from exc

    if isinstance(parsed, dict):
        raw_items = parsed.get("items", [])
    elif isinstance(parsed, list):
        raw_items = parsed
    else:
        raw_items = []

    if not isinstance(raw_items, list):
        raw_items = []

    validated: list[dict] = []

    if mode == "flashcards":
        for item in raw_items:
            if not isinstance(item, dict):
                continue
            front = str(item.get("front", "")).strip()
            back = str(item.get("back", "")).strip()
            source = str(item.get("source", "")).strip()
            if front and back:
                validated.append({"front": front, "back": back, "source": source})
    else:
        for item in raw_items:
            if not isinstance(item, dict):
                continue
            question = str(item.get("question", "")).strip()
            raw_options = item.get("options")
            options = (
                [str(o).strip() for o in raw_options if str(o).strip()]
                if isinstance(raw_options, list)
                else []
            )
            raw_answer = item.get("answer_index", -1)
            if isinstance(raw_answer, bool):
                answer_index = -1
            else:
                try:
                    answer_index = int(raw_answer)
                except (TypeError, ValueError):
                    answer_index = -1
            explanation = str(item.get("explanation", "")).strip()
            source = str(item.get("source", "")).strip()
            if question and len(options) == 4 and 0 <= answer_index < 4:
                validated.append(
                    {
                        "question": question,
                        "options": options,
                        "answer_index": answer_index,
                        "explanation": explanation,
                        "source": source,
                    }
                )

    if not validated:
        raise HTTPException(
            status_code=502,
            detail="Gemini returned an unexpected study format. Please try again.",
        )

    return {"mode": mode, "scope_label": scope_label, "items": validated[:count]}


def fallback_note_suggestions(
    title: str,
    category: str,
    raw_content: str,
) -> dict:
    cleaned_summary = re.sub(r"[ \t]+", " ", raw_content).strip()
    cleaned_summary = re.sub(r"\n{3,}", "\n\n", cleaned_summary)
    tokens = re.findall(r"[a-zA-Z0-9][a-zA-Z0-9+#.-]*", f"{title} {raw_content}")

    counts: dict[str, tuple[str, int]] = {}
    for token in tokens:
        key = token.lower().strip(".-")
        if len(key) < 3 or key in STOP_WORDS or key.isdigit():
            continue
        display = token.strip(".-")
        if key in counts:
            counts[key] = (counts[key][0], counts[key][1] + 1)
        else:
            counts[key] = (display, 1)

    ranked = sorted(counts.values(), key=lambda pair: (-pair[1], pair[0].lower()))
    tags = [word.title() if word.islower() else word for word, _ in ranked[:5]]
    if not tags:
        tags = [category.strip() or "Note"]

    suggested_title = title.strip()
    if not suggested_title:
        lines = cleaned_summary.splitlines()
        first_line = lines[0].strip(" #*-") if lines else ""
        suggested_title = first_line[:60].strip()

    return {
        "suggested_title": suggested_title,
        "tags": tags,
        "summary": cleaned_summary,
        "mode": "keyword-fallback",
    }


def suggest_note_metadata(
    title: str,
    category: str,
    raw_content: str,
) -> dict:
    user_content = (
        f"Existing title: {title.strip() or '(empty)'}\n"
        f"Category: {category.strip() or 'AI Concepts'}\n\n"
        f"Raw note text:\n{raw_content.strip()}\n\n"
        "Return valid JSON strictly matching this shape:\n"
        '{"suggested_title": "Concise title (keep existing if already good)", '
        '"tags": ["Up to 5 short tags"], '
        '"summary": "Cleaned, concise, well-structured Markdown note preserving all factual details"}'
    )

    try:
        client = get_client()
        response = client.models.generate_content(
            model=get_gemini_model(),
            contents=user_content,
            config=types.GenerateContentConfig(
                system_instruction=(
                    "You are BrainSpace AI Note Editor. Tighten rough study notes into clean Markdown "
                    "(short bullets, bold key terms, code formatting where helpful) and pick concise tags. "
                    "Do not invent facts not present in the note. Output JSON only."
                ),
                temperature=0.3,
                response_mime_type="application/json",
            ),
        )
        raw = (response.text or "").strip()
        if not raw:
            raise ValueError("Model returned an empty response.")

        fence_match = re.search(r"```(?:json)?\s*([\s\S]*?)```", raw)
        cleaned = fence_match.group(1).strip() if fence_match else raw
        parsed = json.loads(cleaned)
        if not isinstance(parsed, dict):
            raise ValueError("Unexpected JSON shape.")
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(
            status_code=502,
            detail=f"Failed to generate note suggestions from Gemini: {exc}",
        ) from exc

    raw_tags = parsed.get("tags") if isinstance(parsed.get("tags"), list) else []
    seen: set[str] = set()
    tags: list[str] = []
    for tag in raw_tags:
        value = str(tag).strip().lstrip("#")
        if value and value.lower() not in seen:
            seen.add(value.lower())
            tags.append(value[:32])
        if len(tags) >= 5:
            break

    suggested_title = str(parsed.get("suggested_title") or title).strip()[:200]
    polished_summary = str(parsed.get("summary") or raw_content).strip()

    return {
        "suggested_title": suggested_title or title.strip(),
        "tags": tags or [category.strip() or "Note"],
        "summary": polished_summary or raw_content.strip(),
        "mode": "gemini",
    }