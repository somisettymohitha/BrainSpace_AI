import { useEffect, useRef, useState } from 'react'
import {
  FileText,
  Loader2,
  MessageSquare,
  NotebookPen,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react'
import { authFetch } from '../lib/auth'

export default function DocumentUploader({
  onNoteCreated,
  onAskDocument,
  confirmBeforeDelete = true,
}) {
  const [documents, setDocuments] = useState([])
  const [isDragging, setIsDragging] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [status, setStatus] = useState(null)

  const [selectedDocId, setSelectedDocId] = useState(null)
  const [chunks, setChunks] = useState([])
  const [loadingChunks, setLoadingChunks] = useState(false)

  const [summaries, setSummaries] = useState({})
  const [summarizingId, setSummarizingId] = useState(null)
  const [savingSummaryId, setSavingSummaryId] = useState(null)

  const fileInputRef = useRef(null)

  useEffect(() => {
    let active = true
    authFetch('/api/documents')
      .then(async (res) => {
        if (!res.ok) throw new Error('Failed to load uploaded documents.')
        return res.json()
      })
      .then((data) => {
        if (active) setDocuments(Array.isArray(data) ? data : [])
      })
      .catch((err) => {
        if (active) setStatus({ type: 'error', text: err.message })
      })

    return () => {
      active = false
    }
  }, [])

  const handleUpload = async (file) => {
    if (!file) return
    const allowed = ['.pdf', '.txt', '.md']
    const lower = file.name.toLowerCase()
    if (!allowed.some((ext) => lower.endsWith(ext))) {
      setStatus({
        type: 'error',
        text: 'Only .pdf, .txt, and .md files are supported.',
      })
      return
    }

    setUploading(true)
    setStatus(null)
    const formData = new FormData()
    formData.append('file', file)

    try {
      const res = await authFetch('/api/upload', { method: 'POST', body: formData })
      const data = await res.json()
      if (!res.ok) throw new Error(data.detail || 'Upload failed.')
      setDocuments((prev) => [data, ...prev])
      const embedInfo =
        typeof data.chunks_embedded === 'number' && data.chunks_embedded > 0
          ? ` (${data.chunks_embedded} embedded for semantic search)`
          : ''
      setStatus({
        type: 'success',
        text: `Indexed "${data.filename}" into ${data.chunk_count} passage(s)${embedInfo}.`,
      })
    } catch (err) {
      setStatus({ type: 'error', text: err.message })
    } finally {
      setUploading(false)
      if (fileInputRef.current) fileInputRef.current.value = ''
    }
  }

  const handleDelete = async (id, filename) => {
    if (
      confirmBeforeDelete &&
      !window.confirm(`Delete "${filename}"? This cannot be undone.`)
    ) {
      return
    }

    try {
      const res = await authFetch(`/api/documents/${id}`, { method: 'DELETE' })
      if (!res.ok) throw new Error('Could not delete document.')
      setDocuments((prev) => prev.filter((doc) => doc.id !== id))
      if (selectedDocId === id) {
        setSelectedDocId(null)
        setChunks([])
      }
      setSummaries((prev) => {
        const next = { ...prev }
        delete next[id]
        return next
      })
      setStatus({ type: 'success', text: `Removed "${filename}".` })
    } catch (err) {
      setStatus({ type: 'error', text: err.message })
    }
  }

  const handleTogglePreview = async (docId) => {
    if (selectedDocId === docId) {
      setSelectedDocId(null)
      setChunks([])
      return
    }

    setSelectedDocId(docId)
    setLoadingChunks(true)
    setChunks([])
    setStatus(null)

    try {
      const res = await authFetch(`/api/documents/${docId}/chunks`)
      const data = await res.json()
      if (!res.ok) throw new Error(data.detail || 'Could not load passages.')
      setChunks(Array.isArray(data.chunks) ? data.chunks : [])
    } catch (err) {
      setStatus({ type: 'error', text: err.message })
      setSelectedDocId(null)
    } finally {
      setLoadingChunks(false)
    }
  }

  const handleSummarize = async (docId) => {
    setSummarizingId(docId)
    setStatus(null)
    try {
      const res = await authFetch(`/api/documents/${docId}/summarize`, {
        method: 'POST',
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.detail || 'Could not summarize document.')
      setSummaries((prev) => ({ ...prev, [docId]: data }))
    } catch (err) {
      setStatus({ type: 'error', text: err.message })
    } finally {
      setSummarizingId(null)
    }
  }

  const handleSaveSummary = async (doc) => {
    const item = summaries[doc.id]
    if (!item) return
    setSavingSummaryId(doc.id)
    setStatus(null)

    try {
      const res = await authFetch('/api/notes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: item.title,
          category: 'Documents',
          tags: ['Summary', doc.file_type.toUpperCase()],
          summary: item.summary,
          saved: true,
        }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.detail || 'Could not save summary note.')
      setStatus({
        type: 'success',
        text: `Saved "${data.title}" to Knowledge Base & Saved Insights.`,
      })
      onNoteCreated?.()
    } catch (err) {
      setStatus({ type: 'error', text: err.message })
    } finally {
      setSavingSummaryId(null)
    }
  }

  return (
    <div className="space-y-4">
      <div
        onDragOver={(e) => {
          e.preventDefault()
          setIsDragging(true)
        }}
        onDragLeave={() => setIsDragging(false)}
        onDrop={(e) => {
          e.preventDefault()
          setIsDragging(false)
          handleUpload(e.dataTransfer.files?.[0])
        }}
        onClick={() => fileInputRef.current?.click()}
        className={`cursor-pointer rounded-2xl border-2 border-dashed p-6 text-center transition ${
          isDragging
            ? 'border-indigo-400 bg-indigo-500/10'
            : 'border-slate-700 bg-slate-900/60 hover:border-slate-500'
        }`}
      >
        <input
          ref={fileInputRef}
          type="file"
          accept=".pdf,.txt,.md"
          className="hidden"
          onChange={(e) => handleUpload(e.target.files?.[0])}
        />
        <p className="text-sm font-medium text-slate-200">
          {uploading
            ? 'Extracting and indexing text...'
            : 'Drop a PDF, TXT, or MD file here'}
        </p>
        <p className="mt-1 text-xs text-slate-400">
          or click to browse (max 10 MB)
        </p>
      </div>

      {status && (
        <div
          className={`rounded-xl border px-3 py-2 text-xs ${
            status.type === 'error'
              ? 'border-red-500/40 bg-red-500/10 text-red-300'
              : 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
          }`}
        >
          {status.text}
        </div>
      )}

      <div className="space-y-3">
        {documents.length === 0 ? (
          <p className="text-xs text-slate-500">No documents uploaded yet.</p>
        ) : (
          documents.map((doc) => {
            const isPreviewOpen = selectedDocId === doc.id
            const summaryObj = summaries[doc.id]

            return (
              <div
                key={doc.id}
                className="rounded-xl border border-slate-800 bg-slate-900/70 p-3.5 space-y-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-slate-200">
                      {doc.filename}
                    </p>
                    <p className="text-xs text-slate-400">
                      {doc.file_type.toUpperCase()} &middot; {doc.chunk_count} chunk(s) &middot;{' '}
                      {doc.char_count} chars &middot; {doc.uploaded}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => handleTogglePreview(doc.id)}
                      className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs transition cursor-pointer ${
                        isPreviewOpen
                          ? 'border-indigo-500/40 bg-indigo-500/20 text-indigo-200'
                          : 'border-slate-700 text-slate-300 hover:bg-slate-800'
                      }`}
                    >
                      <FileText className="w-3.5 h-3.5" />
                      <span>{isPreviewOpen ? 'Hide' : 'Passages'}</span>
                    </button>

                    <button
                      type="button"
                      disabled={summarizingId === doc.id}
                      onClick={() => handleSummarize(doc.id)}
                      className="inline-flex items-center gap-1 rounded-lg border border-emerald-500/30 bg-emerald-500/10 hover:bg-emerald-500/20 px-2.5 py-1 text-xs text-emerald-300 disabled:opacity-60 transition cursor-pointer"
                    >
                      {summarizingId === doc.id ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Sparkles className="w-3.5 h-3.5" />
                      )}
                      <span>Summarize</span>
                    </button>

                    {onAskDocument && (
                      <button
                        type="button"
                        onClick={() => onAskDocument(doc.id)}
                        className="inline-flex items-center gap-1 rounded-lg border border-indigo-500/30 bg-indigo-500/10 hover:bg-indigo-500/20 px-2.5 py-1 text-xs text-indigo-300 transition cursor-pointer"
                      >
                        <MessageSquare className="w-3.5 h-3.5" />
                        <span>Ask AI</span>
                      </button>
                    )}

                    <button
                      type="button"
                      aria-label={`Delete ${doc.filename}`}
                      onClick={() => handleDelete(doc.id, doc.filename)}
                      className="rounded-lg p-1.5 text-slate-400 transition hover:bg-red-500/15 hover:text-red-300 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                {summaryObj && (
                  <div className="rounded-xl border border-emerald-500/25 bg-slate-950/70 p-3 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-xs font-semibold text-emerald-300">
                        {summaryObj.title}
                        {summaryObj.truncated && (
                          <span className="ml-1.5 font-normal text-slate-400">
                            (first 10 passages)
                          </span>
                        )}
                      </p>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={savingSummaryId === doc.id}
                          onClick={() => handleSaveSummary(doc)}
                          className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 hover:bg-indigo-500 px-2.5 py-1 text-[11px] font-medium text-white disabled:opacity-60 cursor-pointer"
                        >
                          {savingSummaryId === doc.id ? (
                            <Loader2 className="w-3 h-3 animate-spin" />
                          ) : (
                            <NotebookPen className="w-3 h-3" />
                          )}
                          <span>Save as Note</span>
                        </button>
                        <button
                          type="button"
                          aria-label="Dismiss summary"
                          onClick={() =>
                            setSummaries((prev) => {
                              const next = { ...prev }
                              delete next[doc.id]
                              return next
                            })
                          }
                          className="p-1 text-slate-400 hover:text-white cursor-pointer"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                    <p className="text-xs text-slate-300 leading-relaxed whitespace-pre-line">
                      {summaryObj.summary}
                    </p>
                  </div>
                )}

                {isPreviewOpen && (
                  <div className="max-h-72 overflow-y-auto space-y-2 rounded-xl border border-slate-800 bg-slate-950/70 p-3">
                    {loadingChunks ? (
                      <div className="flex items-center gap-2 text-xs text-slate-400">
                        <Loader2 className="w-3.5 h-3.5 animate-spin text-indigo-400" />
                        <span>Loading extracted passages...</span>
                      </div>
                    ) : chunks.length === 0 ? (
                      <p className="text-xs text-slate-500">No passages found.</p>
                    ) : (
                      chunks.map((chunk) => (
                        <div
                          key={chunk.id}
                          className="rounded-lg border border-slate-800/90 bg-slate-900/70 p-2.5 space-y-1"
                        >
                          <div className="flex items-center justify-between gap-2 text-[11px]">
                            <span className="font-medium text-indigo-300">
                              Passage {chunk.chunk_index + 1}
                            </span>
                            <span
                              className={`px-1.5 py-0.5 rounded border text-[10px] ${
                                chunk.has_embedding
                                  ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                                  : 'border-slate-700 bg-slate-800 text-slate-400'
                              }`}
                            >
                              {chunk.has_embedding ? 'Embedded' : 'Not embedded'}
                            </span>
                          </div>
                          <p className="text-xs text-slate-300 leading-relaxed">
                            {chunk.content}
                          </p>
                        </div>
                      ))
                    )}
                  </div>
                )}
              </div>
            )
          })
        )}
      </div>
    </div>
  )
}