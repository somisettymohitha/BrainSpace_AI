import { useEffect, useMemo, useRef, useState } from 'react'
import { FileText, Loader2, Sparkles, X } from 'lucide-react'
import { authFetch } from '../lib/auth'

function highlightMatches(text, queryText) {
  const terms = Array.from(
    new Set(
      String(queryText || '')
        .toLowerCase()
        .match(/[a-z0-9]{4,}/g) || []
    )
  ).slice(0, 8)
  if (!terms.length) return text

  const escaped = terms.map((term) =>
    term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  )
  const regex = new RegExp(`(${escaped.join('|')})`, 'gi')
  return String(text || '')
    .split(regex)
    .map((part, index) =>
      index % 2 === 1 ? (
        <mark
          key={index}
          className="rounded bg-indigo-500/35 px-0.5 text-indigo-100"
        >
          {part}
        </mark>
      ) : (
        part
      )
    )
}

async function readResponseData(response) {
  const text = await response.text()
  if (!text) return {}
  try {
    const data = JSON.parse(text)
    return data && typeof data === 'object' ? data : { detail: text }
  } catch {
    return { detail: text }
  }
}

export default function PassageCitationModal({ citation, onClose }) {
  const [data, setData] = useState(null)
  const hasDocument = citation?.document_id !== undefined &&
    citation?.document_id !== null
  const [loading, setLoading] = useState(hasDocument)
  const [error, setError] = useState(
    hasDocument ? '' : 'This citation does not identify a document.'
  )
  const targetRef = useRef(null)

  useEffect(() => {
    let cancelled = false
    const documentId = citation?.document_id
    if (documentId === undefined || documentId === null) {
      return () => {
        cancelled = true
      }
    }

    const loadPassages = async () => {
      try {
        const response = await authFetch(
          `/api/documents/${documentId}/chunks`
        )
        const body = await readResponseData(response)
        if (!response.ok) {
          throw new Error(
            body.detail || 'Could not load document passages.'
          )
        }
        if (!Array.isArray(body.chunks)) {
          throw new Error('The server returned invalid document passages.')
        }
        if (!cancelled) setData(body)
      } catch (err) {
        if (!cancelled) {
          setError(err.message || 'Could not load document passages.')
        }
      } finally {
        if (!cancelled) setLoading(false)
      }
    }

    void loadPassages()
    return () => {
      cancelled = true
    }
  }, [citation?.document_id])

  const highlightedIndex = useMemo(() => {
    if (!data?.chunks?.length) return null
    const requestedIndex = Number(citation?.chunk_index)
    if (
      citation?.chunk_index !== undefined &&
      citation?.chunk_index !== null &&
      data.chunks.some((chunk) => chunk.chunk_index === requestedIndex)
    ) {
      return requestedIndex
    }
    return data.chunks[0].chunk_index
  }, [data, citation?.chunk_index])

  useEffect(() => {
    if (!loading && targetRef.current) {
      targetRef.current.scrollIntoView({ behavior: 'smooth', block: 'center' })
    }
  }, [loading, data, highlightedIndex])

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="passage-viewer-title"
        className="w-full max-w-2xl rounded-2xl border border-slate-800 bg-slate-950 text-slate-100 shadow-2xl overflow-hidden flex flex-col max-h-[85vh]"
      >
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-800">
          <div className="flex items-center gap-2.5 min-w-0">
            <FileText className="w-4 h-4 text-emerald-400 shrink-0" />
            <div className="min-w-0">
              <h3
                id="passage-viewer-title"
                className="text-sm font-semibold text-white truncate"
              >
                {data?.document?.filename ||
                  citation?.title ||
                  'Document Passage'}
              </h3>
              <p className="text-[11px] text-slate-400">
                {highlightedIndex !== null
                  ? `Highlighted: Passage ${highlightedIndex + 1}`
                  : 'All indexed passages'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close passage viewer"
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-3">
          {loading && (
            <div className="flex items-center justify-center py-12 gap-2 text-xs text-slate-400">
              <Loader2 className="w-4 h-4 animate-spin" />
              <span>Loading passages...</span>
            </div>
          )}

          {error && (
            <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-200">
              {error}
            </div>
          )}

          {!loading && !error && data?.chunks.length === 0 && (
            <p className="py-8 text-center text-xs text-slate-400">
              This document has no indexed passages.
            </p>
          )}

          {!loading &&
            !error &&
            data?.chunks.map((chunk) => {
              const isMatch = chunk.chunk_index === highlightedIndex
              return (
                <div
                  key={chunk.id}
                  ref={isMatch ? targetRef : null}
                  className={`rounded-xl border p-4 space-y-2 transition ${
                    isMatch
                      ? 'border-indigo-500/70 bg-indigo-500/10 shadow-lg shadow-indigo-950/50'
                      : 'border-slate-800 bg-slate-900/50 opacity-80'
                  }`}
                >
                  <div className="flex items-center justify-between text-[11px]">
                    <span
                      className={`font-medium inline-flex items-center gap-1 ${
                        isMatch ? 'text-indigo-300' : 'text-slate-400'
                      }`}
                    >
                      {isMatch && <Sparkles className="w-3 h-3" />}
                      Passage {chunk.chunk_index + 1}
                      {isMatch ? ' · Cited Match' : ''}
                    </span>
                    <span className="text-slate-500">
                      {chunk.has_embedding ? 'Embedded' : 'Keyword only'}
                    </span>
                  </div>
                  <p className="text-xs leading-relaxed text-slate-200 whitespace-pre-wrap">
                    {isMatch
                      ? highlightMatches(chunk.content, citation?.snippet)
                      : chunk.content}
                  </p>
                </div>
              )
            })}
        </div>
      </div>
    </div>
  )
}
