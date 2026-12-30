import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertCircle,
  BookOpen,
  Bookmark,
  Bot,
  Brain,
  ChevronRight,
  Database,
  FileText,
  GraduationCap,
  LayoutDashboard,
  Lightbulb,
  Link2,
  Loader2,
  LogOut,
  MessageSquare,
  MessageSquarePlus,
  NotebookPen,
  Network,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Send,
  Settings2,
  Sparkles,
  Target,
  Trash2,
  Upload,
  X,
  Zap,
} from 'lucide-react'
import DocumentUploader from './components/DocumentUploader'
import AccountModal from './components/AccountModal'
import AuthScreen from './components/AuthScreen'
import KnowledgeGraph from './components/KnowledgeGraph'
import MarkdownText from './components/MarkdownText'
import PassageCitationModal from './components/PassageCitationModal'
import StudyTab from './components/StudyTab'
import { authFetch, clearLegacyToken, logoutRequest } from './lib/auth'
import { streamChat } from './lib/chatStream'

const NAV_ITEMS = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'knowledge', label: 'Knowledge Base', icon: BookOpen },
  { id: 'graph', label: 'Graph', icon: Network },
  { id: 'documents', label: 'Documents', icon: Upload },
  { id: 'assistant', label: 'AI Assistant', icon: Bot },
  { id: 'study', label: 'Study Mode', icon: GraduationCap },
  { id: 'saved', label: 'Saved Insights', icon: Bookmark },
  { id: 'settings', label: 'Settings', icon: Settings2 },
]

const DEFAULT_CATEGORIES = [
  'AI Concepts',
  'Architecture',
  'Backend',
  'Frontend',
  'Productivity',
]

const STARTER_PROMPTS = [
  'Summarize my saved notes and uploaded documents',
  'Create 5 multiple-choice quiz questions from my workspace',
  'Generate concise flashcards for the key concepts I saved',
  'What connections exist across my notes?',
]

async function parseError(response, fallback) {
  try {
    const data = await response.json()
    return data?.detail || fallback
  } catch {
    return fallback
  }
}

export default function App() {
  const [activeTab, setActiveTab] = useState('dashboard')
  const [currentUser, setCurrentUser] = useState(null)
  const [authChecking, setAuthChecking] = useState(true)
  const [notes, setNotes] = useState([])
  const [documents, setDocuments] = useState([])
  const [searchQuery, setSearchQuery] = useState('')
  const [selectedCategory, setSelectedCategory] = useState('All')
  const [selectedTag, setSelectedTag] = useState('All')
  const [sortBy, setSortBy] = useState('newest')

  const [loadingNotes, setLoadingNotes] = useState(true)
  const [backendStatus, setBackendStatus] = useState('checking')
  const [backendInfo, setBackendInfo] = useState(null)
  const [apiError, setApiError] = useState('')

  const [showModal, setShowModal] = useState(false)
  const [showAccountModal, setShowAccountModal] = useState(false)
  const [editingNote, setEditingNote] = useState(null)
  const [newTitle, setNewTitle] = useState('')
  const [newCategory, setNewCategory] = useState('AI Concepts')
  const [newTags, setNewTags] = useState('')
  const [newSummary, setNewSummary] = useState('')
  const [noteViewMode, setNoteViewMode] = useState('write')
  const [savingNote, setSavingNote] = useState(false)
  const [suggestingNote, setSuggestingNote] = useState(false)
  const [suggestStatus, setSuggestStatus] = useState(null)
  const [modalError, setModalError] = useState('')
  const [deletingId, setDeletingId] = useState(null)

  const [sessions, setSessions] = useState([])
  const [activeSessionId, setActiveSessionId] = useState(null)
  const [messages, setMessages] = useState([])
  const [chatScope, setChatScope] = useState('all')
  const [chatInput, setChatInput] = useState('')
  const [chatLoading, setChatLoading] = useState(false)
  const [loadingSession, setLoadingSession] = useState(false)

  const [reindexing, setReindexing] = useState(false)
  const [reindexStatus, setReindexStatus] = useState(null)
  const [relatedModal, setRelatedModal] = useState(null)
  const [passageCitation, setPassageCitation] = useState(null)

  const chatEndRef = useRef(null)

  const resetWorkspaceData = useCallback(() => {
    setNotes([])
    setDocuments([])
    setSessions([])
    setActiveSessionId(null)
    setMessages([])
    setBackendInfo(null)
    setBackendStatus('checking')
    setApiError('')
    setSelectedCategory('All')
    setRelatedModal(null)
    setReindexStatus(null)
    setImportStatus(null)
  }, [])

  const loadWorkspace = useCallback(async () => {
    setLoadingNotes(true)
    setBackendStatus('checking')
    setApiError('')

    try {
      const [healthRes, notesRes, docsRes, sessionsRes, statsRes] =
        await Promise.all([
        authFetch('/api/health'),
        authFetch('/api/notes'),
        authFetch('/api/documents'),
        authFetch('/api/chat/sessions'),
        authFetch('/api/stats'),
      ])

      if (!healthRes.ok) {
        throw new Error(await parseError(healthRes, 'Backend health check failed.'))
      }
      if (!notesRes.ok) {
        throw new Error(await parseError(notesRes, 'Failed to load notes.'))
      }
      if (!statsRes.ok) {
        throw new Error(await parseError(statsRes, 'Failed to load workspace stats.'))
      }

      const [healthData, notesData, statsData] = await Promise.all([
        healthRes.json(),
        notesRes.json(),
        statsRes.json(),
      ])

      setBackendInfo({ ...healthData, ...statsData })
      setNotes(Array.isArray(notesData) ? notesData : [])
      if (docsRes.ok) {
        const docsData = await docsRes.json()
        setDocuments(Array.isArray(docsData) ? docsData : [])
      }
      if (sessionsRes.ok) {
        const sessData = await sessionsRes.json()
        setSessions(Array.isArray(sessData) ? sessData : [])
      }
      setBackendStatus('online')
    } catch (error) {
      setBackendStatus('offline')
      setBackendInfo(null)
      setApiError(
        error?.message ||
          'Cannot reach FastAPI backend. Check that uvicorn is running on port 8000.'
      )
    } finally {
      setLoadingNotes(false)
    }
  }, [])

  const refreshAssistantMeta = useCallback(async () => {
    try {
      const [docsRes, sessionsRes] = await Promise.all([
        authFetch('/api/documents'),
        authFetch('/api/chat/sessions'),
      ])
      if (docsRes.ok) {
        const docsData = await docsRes.json()
        setDocuments(Array.isArray(docsData) ? docsData : [])
      }
      if (sessionsRes.ok) {
        const sessData = await sessionsRes.json()
        setSessions(Array.isArray(sessData) ? sessData : [])
      }
    } catch {
      // Main workspace banner handles offline status
    }
  }, [])

  const handleSignOut = useCallback(async () => {
    await logoutRequest()
    setCurrentUser(null)
    resetWorkspaceData()
  }, [resetWorkspaceData])

  const handleAccountDeleted = useCallback(() => {
    setShowAccountModal(false)
    setCurrentUser(null)
    resetWorkspaceData()
  }, [resetWorkspaceData])

  useEffect(() => {
    const handleUnauthorized = () => {
      handleSignOut()
      setAuthChecking(false)
    }

    window.addEventListener('brainspace:unauthorized', handleUnauthorized)

    const restoreSession = async () => {
      clearLegacyToken()
      try {
        const response = await authFetch('/api/auth/me')
        if (!response.ok) {
          throw new Error(await parseError(response, 'Could not restore sign-in.'))
        }
        setCurrentUser(await response.json())
        await loadWorkspace()
      } catch {
        clearLegacyToken()
        resetWorkspaceData()
      } finally {
        setAuthChecking(false)
      }
    }

    restoreSession()
    return () => {
      window.removeEventListener('brainspace:unauthorized', handleUnauthorized)
    }
  }, [handleSignOut, loadWorkspace, resetWorkspaceData])

  useEffect(() => {
    if (activeTab === 'assistant') {
      refreshAssistantMeta()
    }
  }, [activeTab, refreshAssistantMeta])

  useEffect(() => {
    if (activeTab === 'assistant') {
      chatEndRef.current?.scrollIntoView({ behavior: 'smooth' })
    }
  }, [messages, chatLoading, activeTab])

  const availableCategories = useMemo(
    () => ['All', ...new Set(notes.map((n) => n.category))],
    [notes]
  )

  const activeCategory = availableCategories.includes(selectedCategory)
    ? selectedCategory
    : 'All'

  const modalCategories = useMemo(() => {
    if (editingNote && !DEFAULT_CATEGORIES.includes(editingNote.category)) {
      return [editingNote.category, ...DEFAULT_CATEGORIES]
    }
    return DEFAULT_CATEGORIES
  }, [editingNote])

  const filteredNotes = useMemo(() => {
    const query = searchQuery.trim().toLowerCase()
    const applyCategoryFilter =
      (activeTab === 'knowledge' || activeTab === 'saved') &&
      activeCategory !== 'All'

    return notes.filter((note) => {
      if (activeTab === 'saved' && !note.saved) return false
      if (applyCategoryFilter && note.category !== activeCategory) return false
      if (!query) return true
      return (
        note.title.toLowerCase().includes(query) ||
        note.category.toLowerCase().includes(query) ||
        note.summary.toLowerCase().includes(query) ||
        note.tags.some((tag) => tag.toLowerCase().includes(query))
      )
    })
  }, [notes, searchQuery, activeTab, activeCategory])

  const availableTags = useMemo(() => {
    const tags = new Set()
    notes.forEach((note) => (note.tags || []).forEach((tag) => tags.add(tag)))
    return ['All', ...Array.from(tags).sort((a, b) => a.localeCompare(b))]
  }, [notes])

  const activeTag = availableTags.includes(selectedTag) ? selectedTag : 'All'

  const visibleNotes = useMemo(() => {
    const base =
      activeTag === 'All'
        ? filteredNotes
        : filteredNotes.filter((note) =>
            (note.tags || []).some(
              (tag) => tag.toLowerCase() === activeTag.toLowerCase()
            )
          )
    const sorted = [...base]
    if (sortBy === 'az') {
      sorted.sort((a, b) => a.title.localeCompare(b.title))
    } else if (sortBy === 'updated') {
      sorted.sort((a, b) => (b.updated || '').localeCompare(a.updated || ''))
    } else {
      sorted.sort((a, b) => b.id - a.id)
    }
    return sorted
  }, [filteredNotes, activeTag, sortBy])

  const savedCount = notes.filter((n) => n.saved).length
  const categoriesCount = new Set(notes.map((n) => n.category)).size

  function openCreateModal() {
    setEditingNote(null)
    setNewTitle('')
    setNewCategory('AI Concepts')
    setNewTags('')
    setNewSummary('')
    setModalError('')
    setNoteViewMode('write')
    setSuggestStatus(null)
    setShowModal(true)
  }

  function openEditModal(note) {
    setEditingNote(note)
    setNewTitle(note.title)
    setNewCategory(note.category)
    setNewTags(note.tags.join(', '))
    setNewSummary(note.summary)
    setModalError('')
    setNoteViewMode('write')
    setSuggestStatus(null)
    setShowModal(true)
  }

  function openSaveFromChat(msg, index) {
    const prevMsg = messages[index - 1]
    const rawTitle =
      prevMsg?.role === 'user' ? prevMsg.text.trim() : 'AI Insight'
    const title =
      rawTitle.length > 60 ? `${rawTitle.slice(0, 57)}...` : rawTitle

    setEditingNote(null)
    setNewTitle(title)
    setNewCategory('AI Concepts')
    setNewTags('AI, Gemini')
    setNewSummary(msg.text)
    setModalError('')
    setNoteViewMode('write')
    setSuggestStatus(null)
    setShowModal(true)
  }

  function closeModal() {
    setShowModal(false)
    setEditingNote(null)
    setModalError('')
    setSuggestStatus(null)
  }

  async function handleOpenRelated(note) {
    setRelatedModal({ note, loading: true, items: [], mode: '', error: '' })
    try {
      const res = await authFetch(`/api/notes/${note.id}/related`)
      const data = await res.json()
      if (!res.ok) throw new Error(data.detail || 'Could not find related notes.')
      setRelatedModal({
        note,
        loading: false,
        items: Array.isArray(data.related) ? data.related : [],
        mode: data.mode || 'keyword-fallback',
        error: '',
      })
    } catch (error) {
      setRelatedModal({
        note,
        loading: false,
        items: [],
        mode: '',
        error: error?.message || 'Could not find related notes.',
      })
    }
  }

  const [importingBackup, setImportingBackup] = useState(false)
  const [overwriteImport, setOverwriteImport] = useState(false)
  const [importStatus, setImportStatus] = useState(null)

  async function handleImportBackup(event) {
    const file = event.target.files?.[0]
    if (!file) return

    setImportingBackup(true)
    setImportStatus(null)
    try {
      const rawText = await file.text()
      const parsed = JSON.parse(rawText)
      const incomingNotes = Array.isArray(parsed) ? parsed : parsed?.notes

      if (!Array.isArray(incomingNotes) || incomingNotes.length === 0) {
        throw new Error('No notes found in that JSON backup file.')
      }

      const res = await authFetch('/api/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          notes: incomingNotes,
          documents: Array.isArray(parsed?.documents) ? parsed.documents : [],
          overwrite_existing: overwriteImport,
        }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.detail || 'Backup import failed.')

      const parts = [
        `Imported ${data.imported} new note(s)`,
        data.updated ? `updated ${data.updated}` : null,
        data.skipped ? `skipped ${data.skipped}` : null,
        data.embedded ? `embedded ${data.embedded}` : null,
      ].filter(Boolean)

      const docsHint = data.documents_note ? ` ${data.documents_note}` : ''
      const warningHint = data.warning ? ` Warning: ${data.warning}` : ''

      setImportStatus({
        type: data.warning ? 'warning' : 'success',
        text: `${parts.join(', ')}.${docsHint}${warningHint}`,
      })
      await loadWorkspace()
    } catch (error) {
      setImportStatus({
        type: 'error',
        text: error?.message || 'Could not import backup JSON.',
      })
    } finally {
      setImportingBackup(false)
      event.target.value = ''
    }
  }

  async function handleToggleSave(id) {
    setApiError('')
    try {
      const res = await authFetch(`/api/notes/${id}/bookmark`, { method: 'PATCH' })
      if (!res.ok) {
        throw new Error(await parseError(res, 'Could not update bookmark.'))
      }
      const updatedNote = await res.json()
      setNotes((prev) =>
        prev.map((note) => (note.id === id ? updatedNote : note))
      )
    } catch (error) {
      setApiError(error?.message || 'Could not update bookmark.')
    }
  }

  async function handleDeleteNote(id) {
    setApiError('')
    setDeletingId(id)
    try {
      const res = await authFetch(`/api/notes/${id}`, { method: 'DELETE' })
      if (!res.ok) {
        throw new Error(await parseError(res, 'Could not delete note.'))
      }
      setNotes((prev) => prev.filter((note) => note.id !== id))
    } catch (error) {
      setApiError(error?.message || 'Could not delete note.')
    } finally {
      setDeletingId(null)
    }
  }

  async function handleAutoSuggestNote() {
    if (!newSummary.trim()) {
      setSuggestStatus({
        type: 'error',
        text: 'Add note text first before running Auto-Tag & Polish.',
      })
      return
    }
    if (newSummary.length > 12000) {
      setSuggestStatus({
        type: 'error',
        text: 'Note content must be 12,000 characters or fewer to polish.',
      })
      return
    }

    setSuggestingNote(true)
    setSuggestStatus(null)
    try {
      const res = await authFetch('/api/notes/suggest', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: newTitle,
          category: newCategory,
          summary: newSummary,
        }),
      })
      const data = await res.json()
      if (!res.ok) {
        throw new Error(data.detail || 'Could not generate suggestions.')
      }

      setNewTitle((prev) =>
        prev.trim() ? prev : data.suggested_title || prev
      )
      setNewTags(Array.isArray(data.tags) ? data.tags.join(', ') : newTags)
      setNewSummary(data.summary || newSummary)
      setSuggestStatus({
        type: 'success',
        text:
          data.mode === 'gemini'
            ? 'Tags generated and note polished with Gemini.'
            : 'Suggested tags via keyword fallback (no Gemini key active).',
      })
    } catch (error) {
      setSuggestStatus({
        type: 'error',
        text: error?.message || 'Could not generate suggestions.',
      })
    } finally {
      setSuggestingNote(false)
    }
  }

  async function handleSaveNote(event) {
    event.preventDefault()
    if (savingNote || suggestingNote || !newTitle.trim() || !newSummary.trim()) {
      return
    }

    setSavingNote(true)
    setModalError('')

    const parsedTags = newTags
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean)

    const isEditing = Boolean(editingNote)
    const url = isEditing ? `/api/notes/${editingNote.id}` : '/api/notes'
    const method = isEditing ? 'PUT' : 'POST'

    try {
      const res = await authFetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: newTitle.trim(),
          category: newCategory,
          tags: parsedTags,
          summary: newSummary.trim(),
          saved: isEditing ? editingNote.saved : false,
        }),
      })

      if (!res.ok) {
        throw new Error(
          await parseError(
            res,
            isEditing ? 'Could not update note.' : 'Could not save note.'
          )
        )
      }

      const savedNote = await res.json()
      if (isEditing) {
        setNotes((prev) =>
          prev.map((note) => (note.id === editingNote.id ? savedNote : note))
        )
      } else {
        setNotes((prev) => [savedNote, ...prev])
      }

      setBackendStatus('online')
      closeModal()
    } catch (error) {
      setModalError(
        error?.message ||
          (isEditing ? 'Could not update note.' : 'Could not save note.')
      )
    } finally {
      setSavingNote(false)
    }
  }

  async function handleSelectSession(sessionId) {
    setActiveSessionId(sessionId)
    setLoadingSession(true)
    try {
      const res = await authFetch(`/api/chat/sessions/${sessionId}/messages`)
      if (!res.ok) {
        throw new Error(await parseError(res, 'Could not load chat thread.'))
      }
      const data = await res.json()
      setMessages(Array.isArray(data) ? data : [])
    } catch (error) {
      setApiError(error?.message || 'Could not load chat thread.')
    } finally {
      setLoadingSession(false)
    }
  }

  function handleNewChat() {
    setActiveSessionId(null)
    setMessages([])
    setChatInput('')
  }

  async function handleDeleteSession(event, sessionId) {
    event.stopPropagation()
    try {
      const res = await authFetch(`/api/chat/sessions/${sessionId}`, {
        method: 'DELETE',
      })
      if (!res.ok) {
        throw new Error(await parseError(res, 'Could not delete chat session.'))
      }
      setSessions((prev) => prev.filter((s) => s.id !== sessionId))
      if (activeSessionId === sessionId) {
        setActiveSessionId(null)
        setMessages([])
      }
    } catch (error) {
      setApiError(error?.message || 'Could not delete chat session.')
    }
  }

  async function sendPrompt(rawPrompt) {
    const prompt = rawPrompt.trim()
    if (!prompt || chatLoading) return

    const optimisticUser = {
      id: `tmp-${Date.now()}`,
      role: 'user',
      text: prompt,
      sources: [],
    }
    const optimisticAssistant = {
      id: `tmp-assistant-${Date.now()}`,
      role: 'assistant',
      text: '',
      sources: [],
    }
    setMessages((prev) => [...prev, optimisticUser, optimisticAssistant])
    setChatInput('')
    setChatLoading(true)

    let scope = chatScope
    let documentId = null
    if (chatScope.startsWith('doc:')) {
      scope = 'document'
      documentId = Number(chatScope.replace('doc:', ''))
    }

    try {
      await streamChat({
        payload: {
          message: prompt,
          session_id: activeSessionId,
          scope,
          document_id: documentId,
        },
        onMeta: (meta) => {
          setMessages((prev) =>
            prev.map((message) =>
              message.id === optimisticAssistant.id
                ? {
                    ...message,
                    mode: meta.mode,
                    retrieval_mode: meta.retrieval_mode,
                  }
                : message
            )
          )
        },
        onToken: (token) => {
          setMessages((prev) =>
            prev.map((message) =>
              message.id === optimisticAssistant.id
                ? { ...message, text: message.text + token }
                : message
            )
          )
        },
        onDone: (data) => {
          setActiveSessionId(data.session_id)
          setMessages((prev) => [
            ...prev.filter(
              (message) =>
                message.id !== optimisticUser.id &&
                message.id !== optimisticAssistant.id
            ),
            data.user_message,
            data.assistant_message,
          ])
          refreshAssistantMeta()
        },
      })
    } catch (error) {
      setMessages((prev) => [
        ...prev.filter((message) => message.id !== optimisticAssistant.id),
        {
          id: `err-${Date.now()}`,
          role: 'assistant',
          text:
            error?.message ||
            'Could not reach the chat stream. Verify the FastAPI server is running.',
          sources: [],
          isError: true,
        },
      ])
    } finally {
      setChatLoading(false)
    }
  }

  function handleSendMessage(event) {
    event.preventDefault()
    sendPrompt(chatInput)
  }

  async function handleReindex(force = false) {
    setReindexing(true)
    setReindexStatus(null)
    try {
      const res = await authFetch(`/api/embeddings/reindex?force=${force}`, {
        method: 'POST',
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.detail || 'Re-indexing failed.')
      setReindexStatus({
        type: data.warning ? 'warning' : 'success',
        text: data.warning
          ? `Indexed ${data.notes_indexed} note(s) and ${data.chunks_indexed} chunk(s). Warning: ${data.warning}`
          : `Indexed ${data.notes_indexed} note(s) and ${data.chunks_indexed} chunk(s) using ${data.embed_model}.`,
      })
      loadWorkspace()
    } catch (error) {
      setReindexStatus({ type: 'error', text: error.message })
    } finally {
      setReindexing(false)
    }
  }

  async function handleExportBackup() {
    try {
      const response = await authFetch('/api/export')
      if (!response.ok) {
        throw new Error(
          await parseError(response, 'Could not export workspace backup.')
        )
      }

      const blob = await response.blob()
      const url = URL.createObjectURL(blob)
      const anchor = document.createElement('a')
      anchor.href = url
      anchor.download = `brainspace-backup-${new Date().toISOString().slice(0, 10)}.json`
      anchor.click()
      window.setTimeout(() => URL.revokeObjectURL(url), 1000)
    } catch (error) {
      setApiError(error?.message || 'Could not export workspace backup.')
    }
  }

  function renderNoteCard(note) {
    return (
      <article
        key={note.id}
        className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4 flex flex-col justify-between hover:border-slate-700 transition-colors"
      >
        <div>
          <div className="flex items-start justify-between gap-2 mb-2">
            <div className="flex items-center gap-1.5">
              <span className="text-xs font-medium px-2.5 py-0.5 rounded-full bg-indigo-500/15 text-indigo-300 border border-indigo-500/20">
                {note.category}
              </span>
              {note.has_embedding && (
                <span
                  title="Indexed for semantic vector search"
                  className="inline-flex items-center text-emerald-400/90"
                >
                  <Sparkles className="w-3 h-3" />
                </span>
              )}
            </div>
            <div className="flex items-center gap-1">
              <button
                type="button"
                title="Find related notes"
                aria-label={`Find related notes for ${note.title}`}
                onClick={() => handleOpenRelated(note)}
                className="p-1 rounded-lg text-slate-500 hover:text-emerald-300 hover:bg-emerald-500/10 transition-colors cursor-pointer"
              >
                <Link2 className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                aria-label={`Edit ${note.title}`}
                onClick={() => openEditModal(note)}
                className="p-1 rounded-lg text-slate-500 hover:text-indigo-300 hover:bg-indigo-500/10 transition-colors cursor-pointer"
              >
                <Pencil className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                aria-label={`Toggle bookmark for ${note.title}`}
                onClick={() => handleToggleSave(note.id)}
                className={`p-1 rounded-lg transition-colors cursor-pointer ${
                  note.saved
                    ? 'text-amber-400 bg-amber-400/10'
                    : 'text-slate-500 hover:text-slate-200'
                }`}
              >
                <Bookmark className="w-4 h-4" />
              </button>
              <button
                type="button"
                aria-label={`Delete ${note.title}`}
                disabled={deletingId === note.id}
                onClick={() => handleDeleteNote(note.id)}
                className="p-1 rounded-lg text-slate-500 hover:text-rose-400 hover:bg-rose-500/10 transition-colors disabled:opacity-50 cursor-pointer"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            </div>
          </div>
          <h4 className="font-semibold text-slate-100 text-sm mb-1.5">
            {note.title}
          </h4>
          <div className="line-clamp-4 overflow-hidden">
            <MarkdownText text={note.summary} compact />
          </div>
        </div>

        <div className="flex items-center justify-between gap-2 mt-4 pt-3 border-t border-slate-800/80">
          <div className="flex flex-wrap gap-1.5">
            {note.tags.map((tag) => (
              <span
                key={tag}
                className="text-[11px] text-slate-400 bg-slate-800/80 px-2 py-0.5 rounded-md"
              >
                #{tag}
              </span>
            ))}
          </div>
          <span className="text-[11px] text-slate-500 shrink-0">
            {note.updated}
          </span>
        </div>
      </article>
    )
  }

  const statusColor =
    backendStatus === 'online'
      ? 'text-emerald-400'
      : backendStatus === 'offline'
        ? 'text-rose-400'
        : 'text-slate-400'

  const statusLabel =
    backendStatus === 'online'
      ? 'Connected'
      : backendStatus === 'offline'
        ? 'Offline'
        : 'Checking...'

  const aiSubtitle = backendInfo?.ai_enabled
    ? `Hybrid Semantic RAG · ${backendInfo.ai_model}`
    : 'Keyword fallback mode via POST /api/chat'

  const embeddedNotes = backendInfo?.embedded_notes_count ?? 0
  const embeddedChunks = backendInfo?.embedded_chunks_count ?? 0
  const totalChunks = backendInfo?.chunks_count ?? 0

  if (authChecking) {
    return (
      <div className="min-h-screen bg-slate-950 text-slate-300 flex items-center justify-center gap-2">
        <Loader2 className="w-4 h-4 animate-spin text-indigo-400" />
        <span className="text-sm">Restoring your workspace...</span>
      </div>
    )
  }

  if (!currentUser) {
    return (
      <AuthScreen
        onAuthenticated={(user) => {
          setCurrentUser(user)
          setAuthChecking(false)
          loadWorkspace()
        }}
      />
    )
  }

  return (
    <div className="min-h-screen bg-[#090d16] text-slate-100 flex flex-col md:flex-row">
      {/* Sidebar */}
      <aside className="w-full md:w-64 shrink-0 border-b md:border-b-0 md:border-r border-slate-800/80 bg-slate-950/70 p-4 flex flex-col justify-between">
        <div>
          <div className="flex items-center gap-2.5 px-2 py-2 mb-6">
            <div className="w-9 h-9 rounded-xl bg-indigo-500/20 border border-indigo-400/30 flex items-center justify-center text-indigo-300">
              <Brain className="w-5 h-5" />
            </div>
            <div>
              <h1 className="text-base font-semibold tracking-tight text-white">
                BrainSpace AI
              </h1>
              <p className="text-xs text-slate-400">Personal Workspace</p>
            </div>
          </div>

          <nav className="flex md:flex-col gap-1 overflow-x-auto pb-1 md:pb-0">
            {NAV_ITEMS.map(({ id, label, icon: Icon }) => {
              const isActive = activeTab === id
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => setActiveTab(id)}
                  className={`flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-sm font-medium whitespace-nowrap transition-colors cursor-pointer ${
                    isActive
                      ? 'bg-indigo-500/15 text-indigo-300 border border-indigo-500/30'
                      : 'text-slate-400 border border-transparent hover:text-slate-100 hover:bg-slate-800/60'
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  <span>{label}</span>
                </button>
              )
            })}
          </nav>
        </div>

        <div className="mt-8 rounded-xl border border-slate-800 bg-slate-900/60 p-3.5">
          <div className={`flex items-center gap-2 text-xs font-medium mb-1 ${statusColor}`}>
            <Zap className="w-3.5 h-3.5" />
            <span>API {statusLabel}</span>
          </div>
          <p className="text-xs text-slate-400 leading-relaxed">
            {backendStatus === 'online'
              ? backendInfo?.ai_enabled
                ? `${embeddedNotes}/${notes.length} notes · ${embeddedChunks}/${totalChunks} chunks indexed`
                : 'Synced with FastAPI + SQLite (brainspace.db).'
              : backendStatus === 'offline'
                ? 'Start uvicorn in backend/ to load live notes.'
                : 'Connecting to http://127.0.0.1:8000...'}
          </p>
          <div className="mt-3 flex items-center justify-between gap-2 border-t border-slate-800 pt-3">
            <div className="min-w-0">
              <p className="truncate text-xs font-medium text-slate-200">
                {currentUser.name}
              </p>
              <p className="truncate text-[11px] text-slate-500">
                {currentUser.email}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowAccountModal(true)}
              aria-label="Account settings"
              title="Account settings"
              className="inline-flex shrink-0 items-center justify-center rounded-lg border border-slate-700 p-1.5 text-slate-300 hover:bg-slate-800 hover:text-white cursor-pointer"
            >
              <Settings2 className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={handleSignOut}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-slate-700 px-2.5 py-1.5 text-xs text-slate-300 hover:bg-slate-800 hover:text-white cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>Sign Out</span>
            </button>
          </div>
        </div>
      </aside>

      {/* Main Content */}
      <main className="flex-1 min-w-0 p-5 md:p-8">
        <header className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-6">
          <div>
            <h2 className="text-2xl font-semibold tracking-tight text-white">
              {NAV_ITEMS.find((item) => item.id === activeTab)?.label}
            </h2>
            <p className="text-sm text-slate-400 mt-1">
              Organize notes, index documents with embeddings, and chat with memory.
            </p>
          </div>

          <div className="flex items-center gap-2.5">
            <div className="relative flex-1 sm:w-64">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search notes or tags..."
                className="w-full rounded-xl border border-slate-800 bg-slate-900/80 pl-9 pr-3 py-2 text-sm text-slate-100 placeholder:text-slate-500 focus:border-indigo-500/60 focus:outline-hidden"
              />
            </div>

            <button
              type="button"
              aria-label="Refresh workspace"
              onClick={loadWorkspace}
              className="rounded-xl border border-slate-800 bg-slate-900/80 hover:bg-slate-800 p-2 text-slate-300 transition-colors cursor-pointer"
            >
              <RefreshCw className={`w-4 h-4 ${loadingNotes ? 'animate-spin' : ''}`} />
            </button>

            <button
              type="button"
              onClick={openCreateModal}
              className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 px-3.5 py-2 text-sm font-medium text-white transition-colors shrink-0 cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>New Note</span>
            </button>
          </div>
        </header>

        {apiError && (
          <div className="mb-6 flex items-start justify-between gap-3 rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-200">
            <div className="flex items-start gap-2.5">
              <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
              <span>{apiError}</span>
            </div>
            <button
              type="button"
              onClick={loadWorkspace}
              className="text-xs font-medium text-rose-200 underline hover:text-white shrink-0 cursor-pointer"
            >
              Retry
            </button>
          </div>
        )}

        {/* Dashboard Overview */}
        {activeTab === 'dashboard' && (
          <div className="space-y-6">
            <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4">
                <div className="flex items-center justify-between text-slate-400 text-xs font-medium mb-3">
                  <span>Total Notes</span>
                  <FileText className="w-4 h-4 text-indigo-400" />
                </div>
                <p className="text-2xl font-semibold text-white">{notes.length}</p>
                <p className="text-xs text-slate-500 mt-1">
                  {backendInfo?.documents_count ?? 0} doc(s) · {totalChunks} chunk(s)
                </p>
              </div>

              <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4">
                <div className="flex items-center justify-between text-slate-400 text-xs font-medium mb-3">
                  <span>Saved Insights</span>
                  <Lightbulb className="w-4 h-4 text-amber-400" />
                </div>
                <p className="text-2xl font-semibold text-white">{savedCount}</p>
                <p className="text-xs text-slate-500 mt-1">Bookmarked for recall</p>
              </div>

              <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4">
                <div className="flex items-center justify-between text-slate-400 text-xs font-medium mb-3">
                  <span>Vector Index</span>
                  <Sparkles className="w-4 h-4 text-emerald-400" />
                </div>
                <p className="text-2xl font-semibold text-white">
                  {embeddedNotes + embeddedChunks}
                </p>
                <p className="text-xs text-slate-500 mt-1">
                  of {notes.length + totalChunks} items embedded
                </p>
              </div>

              <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4">
                <div className="flex items-center justify-between text-slate-400 text-xs font-medium mb-3">
                  <span>Chat Threads</span>
                  <Database className={`w-4 h-4 ${statusColor}`} />
                </div>
                <p className="text-2xl font-semibold text-white">
                  {sessions.length}
                </p>
                <p className="text-xs text-slate-500 mt-1">
                  {categoriesCount} topic categories
                </p>
              </div>
            </section>

            <section className="grid grid-cols-1 xl:grid-cols-3 gap-6">
              <div className="xl:col-span-2 space-y-4">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-semibold text-slate-200 flex items-center gap-2">
                    <NotebookPen className="w-4 h-4 text-indigo-400" />
                    Recent Knowledge
                  </h3>
                  <button
                    type="button"
                    onClick={() => setActiveTab('knowledge')}
                    className="inline-flex items-center gap-1 text-xs text-indigo-400 hover:text-indigo-300 cursor-pointer"
                  >
                    View all
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </div>

                {loadingNotes ? (
                  <div className="rounded-2xl border border-slate-800 bg-slate-900/40 p-10 flex items-center justify-center gap-2 text-sm text-slate-400">
                    <Loader2 className="w-4 h-4 animate-spin text-indigo-400" />
                    <span>Loading notes from FastAPI...</span>
                  </div>
                ) : visibleNotes.length === 0 ? (
                  <div className="rounded-2xl border border-slate-800 bg-slate-900/40 p-10 text-center text-sm text-slate-400">
                    No notes match your search yet.
                  </div>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {visibleNotes.slice(0, 4).map(renderNoteCard)}
                  </div>
                )}
              </div>

              <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-5 flex flex-col justify-between">
                <div>
                  <div className="flex items-center gap-2 text-sm font-semibold text-white mb-2">
                    <Target className="w-4 h-4 text-indigo-400" />
                    <span>Workspace Stack</span>
                  </div>
                  <p className="text-xs text-slate-400 mb-4 leading-relaxed">
                    Modular FastAPI + SQLite + Gemini hybrid RAG is active:
                  </p>
                  <ul className="space-y-3 text-xs text-slate-300">
                    <li className="flex items-start gap-2.5">
                      <span className="mt-1 w-2 h-2 rounded-full bg-emerald-400 shrink-0" />
                      <span>Full CRUD notes + category filters + bookmarks</span>
                    </li>
                    <li className="flex items-start gap-2.5">
                      <span className="mt-1 w-2 h-2 rounded-full bg-emerald-400 shrink-0" />
                      <span>Modular backend (`database.py`, `ai_service.py`, `main.py`)</span>
                    </li>
                    <li className="flex items-start gap-2.5">
                      <span
                        className={`mt-1 w-2 h-2 rounded-full shrink-0 ${
                          embeddedNotes + embeddedChunks > 0
                            ? 'bg-emerald-400'
                            : 'bg-amber-400'
                        }`}
                      />
                      <span>Semantic embeddings stored in SQLite (click Settings to index older items)</span>
                    </li>
                    <li className="flex items-start gap-2.5">
                      <span className="mt-1 w-2 h-2 rounded-full bg-emerald-400 shrink-0" />
                      <span>Persistent chat threads, scoped context &amp; Markdown replies</span>
                    </li>
                  </ul>
                </div>

                <button
                  type="button"
                  onClick={() => setActiveTab('assistant')}
                  className="mt-6 w-full inline-flex items-center justify-center gap-2 rounded-xl border border-indigo-500/30 bg-indigo-500/15 hover:bg-indigo-500/25 px-4 py-2.5 text-sm font-medium text-indigo-200 transition-colors cursor-pointer"
                >
                  <Bot className="w-4 h-4" />
                  <span>Open AI Assistant</span>
                </button>
              </div>
            </section>
          </div>
        )}

        {/* Knowledge Base / Saved Insights */}
        {(activeTab === 'knowledge' || activeTab === 'saved') && (
          <div className="space-y-4">
            {availableCategories.length > 1 && (
              <div className="flex flex-wrap gap-2">
                {availableCategories.map((cat) => {
                  const isSelected = activeCategory === cat
                  return (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => setSelectedCategory(cat)}
                      className={`rounded-full px-3 py-1 text-xs font-medium border transition-colors cursor-pointer ${
                        isSelected
                          ? 'bg-indigo-500/20 text-indigo-200 border-indigo-500/40'
                          : 'bg-slate-900/60 text-slate-400 border-slate-800 hover:border-slate-700 hover:text-slate-200'
                      }`}
                    >
                      {cat}
                    </button>
                  )
                })}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap gap-1.5">
                {availableTags.slice(0, 12).map((tag) => {
                  const active = activeTag === tag
                  return (
                    <button
                      key={tag}
                      type="button"
                      onClick={() => setSelectedTag(tag)}
                      className={`rounded-full border px-2.5 py-1 text-xs cursor-pointer transition ${
                        active
                          ? 'border-indigo-500/60 bg-indigo-500/20 text-indigo-100'
                          : 'border-slate-800 bg-slate-900/70 text-slate-400 hover:text-white'
                      }`}
                    >
                      {tag === 'All' ? 'All Tags' : `#${tag}`}
                    </button>
                  )
                })}
              </div>

              <select
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value)}
                aria-label="Sort notes"
                className="rounded-xl border border-slate-800 bg-slate-900 px-3 py-1.5 text-xs text-slate-200 focus:border-indigo-500/60 focus:outline-none"
              >
                <option value="newest">Newest</option>
                <option value="updated">Recently Updated</option>
                <option value="az">Title A–Z</option>
              </select>
            </div>

            <section className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
              {loadingNotes ? (
                <div className="col-span-full rounded-2xl border border-slate-800 bg-slate-900/40 p-10 flex items-center justify-center gap-2 text-sm text-slate-400">
                  <Loader2 className="w-4 h-4 animate-spin text-indigo-400" />
                  <span>Loading notes...</span>
                </div>
              ) : visibleNotes.length === 0 ? (
                <div className="col-span-full rounded-2xl border border-slate-800 bg-slate-900/40 p-10 text-center">
                  <p className="text-sm text-slate-400">
                    No matching notes found. Try clearing your search/filter or adding a new note.
                  </p>
                </div>
              ) : (
                visibleNotes.map(renderNoteCard)
              )}
            </section>
          </div>
        )}

        {/* Documents Upload */}
        {activeTab === 'documents' && (
          <section className="max-w-3xl rounded-2xl border border-slate-800 bg-slate-900/60 p-6 space-y-4">
            <p className="text-sm text-slate-400">
              Upload PDF, TXT, or Markdown files to chunk, generate embeddings, and query them inside AI Assistant.
            </p>
            <DocumentUploader
              onNoteCreated={loadWorkspace}
              onAskDocument={(docId) => {
                setChatScope(`doc:${docId}`)
                setActiveTab('assistant')
              }}
            />
          </section>
        )}

        {activeTab === 'study' && (
          <StudyTab
            notes={notes}
            documents={documents}
            aiEnabled={Boolean(backendInfo?.ai_enabled)}
          />
        )}

        {/* AI Assistant with Persistent Chat History & Scoped RAG */}
        {activeTab === 'assistant' && (
          <div className="grid grid-cols-1 lg:grid-cols-4 gap-4 h-[72vh]">
            {/* Sessions Panel */}
            <aside className="rounded-2xl border border-slate-800 bg-slate-900/60 p-3 flex flex-col max-h-48 lg:max-h-full overflow-hidden">
              <button
                type="button"
                onClick={handleNewChat}
                className="w-full inline-flex items-center justify-center gap-1.5 rounded-xl bg-indigo-600/90 hover:bg-indigo-500 px-3 py-2 text-xs font-medium text-white transition-colors mb-3 cursor-pointer"
              >
                <MessageSquarePlus className="w-4 h-4" />
                <span>New Chat</span>
              </button>

              <div className="flex-1 overflow-y-auto space-y-1 pr-0.5">
                {sessions.length === 0 ? (
                  <p className="text-xs text-slate-500 px-2 py-3 text-center">
                    No saved chats yet.
                  </p>
                ) : (
                  sessions.map((sess) => {
                    const isActive = activeSessionId === sess.id
                    return (
                      <div
                        key={sess.id}
                        role="button"
                        tabIndex={0}
                        onClick={() => handleSelectSession(sess.id)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            handleSelectSession(sess.id)
                          }
                        }}
                        className={`group flex items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-xs transition-colors cursor-pointer ${
                          isActive
                            ? 'bg-indigo-500/20 text-indigo-200 border border-indigo-500/30'
                            : 'text-slate-300 border border-transparent hover:bg-slate-800/70'
                        }`}
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <MessageSquare className="w-3.5 h-3.5 shrink-0 text-slate-400" />
                          <span className="truncate">{sess.title}</span>
                        </div>
                        <button
                          type="button"
                          aria-label={`Delete chat ${sess.title}`}
                          onClick={(e) => handleDeleteSession(e, sess.id)}
                          className="opacity-70 lg:opacity-0 group-hover:opacity-100 p-0.5 text-slate-400 hover:text-rose-400 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    )
                  })
                )}
              </div>
            </aside>

            {/* Chat Column */}
            <section className="lg:col-span-3 rounded-2xl border border-slate-800 bg-slate-900/60 flex flex-col min-h-0">
              <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 border-b border-slate-800">
                <div className="flex items-center gap-2.5">
                  <div className="w-8 h-8 rounded-lg bg-indigo-500/20 text-indigo-300 flex items-center justify-center">
                    <Bot className="w-4 h-4" />
                  </div>
                  <div>
                    <h3 className="text-sm font-semibold text-white">
                      BrainSpace Assistant
                    </h3>
                    <p className="text-xs text-slate-400">{aiSubtitle}</p>
                  </div>
                </div>

                <select
                  aria-label="Search scope"
                  value={chatScope}
                  onChange={(e) => setChatScope(e.target.value)}
                  className="rounded-xl border border-slate-700 bg-slate-950/80 px-2.5 py-1.5 text-xs text-slate-200 focus:border-indigo-500/60 focus:outline-hidden max-w-[220px]"
                >
                  <option value="all">Scope: All Knowledge</option>
                  <option value="notes">Scope: Notes Only</option>
                  <option value="documents">Scope: All Documents</option>
                  {documents.map((doc) => (
                    <option key={doc.id} value={`doc:${doc.id}`}>
                      Doc: {doc.filename}
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex-1 overflow-y-auto p-5 space-y-4">
                {loadingSession ? (
                  <div className="h-full flex items-center justify-center gap-2 text-sm text-slate-400">
                    <Loader2 className="w-4 h-4 animate-spin text-indigo-400" />
                    <span>Loading conversation...</span>
                  </div>
                ) : messages.length === 0 ? (
                  <div className="h-full flex flex-col items-center justify-center text-center px-4">
                    <div className="w-11 h-11 rounded-2xl bg-indigo-500/15 border border-indigo-500/30 flex items-center justify-center text-indigo-300 mb-3">
                      <Sparkles className="w-5 h-5" />
                    </div>
                    <h4 className="text-sm font-semibold text-white mb-1">
                      Ask your notes or documents anything
                    </h4>
                    <p className="text-xs text-slate-400 max-w-md mb-5">
                      Conversations persist in SQLite with multi-turn follow-up memory.
                    </p>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 w-full max-w-xl">
                      {STARTER_PROMPTS.map((chip) => (
                        <button
                          key={chip}
                          type="button"
                          onClick={() => sendPrompt(chip)}
                          className="rounded-xl border border-slate-800 bg-slate-950/70 hover:border-indigo-500/40 hover:bg-indigo-500/10 px-3 py-2.5 text-left text-xs text-slate-300 transition-colors cursor-pointer"
                        >
                          {chip}
                        </button>
                      ))}
                    </div>
                  </div>
                ) : (
                  messages.map((msg, index) => (
                    <div
                      key={msg.id}
                      className={`flex ${
                        msg.role === 'user' ? 'justify-end' : 'justify-start'
                      }`}
                    >
                      <div
                        className={`max-w-[88%] rounded-2xl px-4 py-3 ${
                          msg.role === 'user'
                            ? 'bg-indigo-600 text-white text-sm leading-relaxed whitespace-pre-line'
                            : msg.isError
                              ? 'bg-rose-500/15 text-rose-200 border border-rose-500/30 text-sm'
                              : 'bg-slate-800/90 text-slate-200 border border-slate-700/70'
                        }`}
                      >
                        {msg.role === 'assistant' && !msg.isError ? (
                          <MarkdownText text={msg.text} />
                        ) : (
                          <p>{msg.text}</p>
                        )}

                        {msg.role === 'assistant' && !msg.isError && (
                          <div className="mt-2.5 pt-2 border-t border-slate-700/80 flex flex-wrap items-center justify-between gap-2">
                            <div className="flex flex-wrap gap-1.5">
                              {msg.retrieval_mode && (
                                <span
                                  className={`text-[10px] uppercase tracking-wide px-1.5 py-0.5 rounded border ${
                                    msg.retrieval_mode === 'hybrid'
                                      ? 'bg-emerald-500/10 text-emerald-300 border-emerald-500/25'
                                      : 'bg-slate-900/70 text-slate-400 border-slate-700'
                                  }`}
                                >
                                  {msg.retrieval_mode === 'hybrid'
                                    ? 'Hybrid RAG'
                                    : 'Keyword'}
                                </span>
                              )}
                              {msg.sources?.map((src) => {
                                const key = `${src.type || 'src'}-${src.id}`
                                const label = `${src.type === 'document' ? 'Doc' : 'Note'}: ${src.title}`
                                const passageLabel =
                                  src.type === 'document' &&
                                  src.chunk_index !== undefined &&
                                  src.chunk_index !== null
                                    ? ` · Passage ${Number(src.chunk_index) + 1}`
                                    : ''

                                if (
                                  src.type === 'document' &&
                                  src.document_id !== undefined &&
                                  src.document_id !== null
                                ) {
                                  return (
                                    <button
                                      key={key}
                                      type="button"
                                      onClick={() => setPassageCitation(src)}
                                      className="text-[11px] px-2 py-0.5 rounded-md bg-slate-900/90 text-indigo-300 border border-indigo-500/20 hover:border-indigo-400/50 hover:text-indigo-200 cursor-pointer"
                                    >
                                      {label}
                                      {passageLabel}
                                    </button>
                                  )
                                }

                                return (
                                  <span
                                    key={key}
                                    className="text-[11px] px-2 py-0.5 rounded-md bg-slate-900/90 text-indigo-300 border border-indigo-500/20"
                                  >
                                    {label}
                                  </span>
                                )
                              })}
                            </div>

                            <button
                              type="button"
                              onClick={() => openSaveFromChat(msg, index)}
                              className="inline-flex items-center gap-1 text-[11px] font-medium text-indigo-300 hover:text-indigo-200 px-2 py-0.5 rounded-md hover:bg-indigo-500/15 transition-colors cursor-pointer ml-auto"
                            >
                              <NotebookPen className="w-3 h-3" />
                              <span>Save as Note</span>
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  ))
                )}

                {chatLoading && (
                  <div className="flex justify-start">
                    <div className="rounded-2xl px-4 py-2.5 text-sm bg-slate-800/90 text-slate-300 border border-slate-700/70 flex items-center gap-2">
                      <Loader2 className="w-4 h-4 animate-spin text-indigo-400" />
                      <span>Retrieving context &amp; thinking...</span>
                    </div>
                  </div>
                )}
                <div ref={chatEndRef} />
              </div>

              <form
                onSubmit={handleSendMessage}
                className="p-4 border-t border-slate-800 flex items-center gap-2.5"
              >
                <input
                  type="text"
                  disabled={chatLoading}
                  value={chatInput}
                  onChange={(e) => setChatInput(e.target.value)}
                  placeholder="Ask a question or follow up on the last answer..."
                  className="flex-1 rounded-xl border border-slate-700 bg-slate-950/70 px-3.5 py-2.5 text-sm text-slate-100 placeholder:text-slate-500 focus:border-indigo-500/60 focus:outline-hidden disabled:opacity-60"
                />
                <button
                  type="submit"
                  disabled={chatLoading}
                  aria-label="Send message"
                  className="rounded-xl bg-indigo-600 hover:bg-indigo-500 p-2.5 text-white transition-colors disabled:opacity-60 cursor-pointer"
                >
                  <Send className="w-4 h-4" />
                </button>
              </form>
            </section>
          </div>
        )}

        {activeTab === 'graph' && (
          <KnowledgeGraph
            onSelectNote={(noteId) => {
              const target = notes.find((note) => note.id === noteId)
              if (target) {
                setActiveTab('knowledge')
                openEditModal(target)
              }
            }}
          />
        )}

        {/* Settings & Vector Index Controls */}
        {activeTab === 'settings' && (
          <section className="max-w-2xl space-y-4">
            <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-6 space-y-4">
              <div className="flex items-center justify-between gap-4">
                <h3 className="text-base font-semibold text-white">
                  Environment &amp; API Configuration
                </h3>
                <button
                  type="button"
                  onClick={loadWorkspace}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 hover:bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${loadingNotes ? 'animate-spin' : ''}`} />
                  <span>Test Connection</span>
                </button>
              </div>
              <div className="rounded-xl border border-slate-800 bg-slate-950 p-4 text-xs font-mono text-slate-300 space-y-1.5">
                <p>Frontend: http://localhost:5173</p>
                <p>Backend Proxy: /api → http://127.0.0.1:8000</p>
                <p>
                  Status: <span className={statusColor}>{statusLabel}</span>
                </p>
                {backendInfo && (
                  <>
                    <p>Service: {backendInfo.service}</p>
                    <p>Notes Embedded: {embeddedNotes} / {backendInfo.notes_count}</p>
                    <p>Doc Chunks Embedded: {embeddedChunks} / {totalChunks}</p>
                    <p>Chat Sessions: {backendInfo.sessions_count ?? 0}</p>
                    <p>Chat Model: {backendInfo.ai_model}</p>
                    <p>Embed Model: {backendInfo.embed_model}</p>
                  </>
                )}
              </div>
            </div>

            <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-6 space-y-3">
              <div className="flex items-center gap-2 text-sm font-semibold text-white">
                <Sparkles className="w-4 h-4 text-emerald-400" />
                <span>Semantic Search Index</span>
              </div>
              <p className="text-xs text-slate-400 leading-relaxed">
                New notes and uploaded documents are embedded automatically. Run this once to generate embeddings for older notes and passages created before this upgrade.
              </p>

              {reindexStatus && (
                <div
                  className={`rounded-xl border px-3 py-2 text-xs ${
                    reindexStatus.type === 'error'
                      ? 'border-rose-500/40 bg-rose-500/10 text-rose-200'
                      : reindexStatus.type === 'warning'
                        ? 'border-amber-500/40 bg-amber-500/10 text-amber-200'
                        : 'border-emerald-500/40 bg-emerald-500/10 text-emerald-200'
                  }`}
                >
                  {reindexStatus.text}
                </div>
              )}

              <div className="flex flex-wrap gap-2.5 pt-1">
                <button
                  type="button"
                  disabled={reindexing}
                  onClick={() => handleReindex(false)}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 px-3.5 py-2 text-xs font-medium text-white disabled:opacity-60 cursor-pointer"
                >
                  {reindexing && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>Generate Missing Embeddings</span>
                </button>
                <button
                  type="button"
                  disabled={reindexing}
                  onClick={() => handleReindex(true)}
                  className="rounded-xl border border-slate-700 hover:bg-slate-800 px-3.5 py-2 text-xs font-medium text-slate-200 disabled:opacity-60 cursor-pointer"
                >
                  Rebuild Full Index
                </button>
                <button
                  type="button"
                  onClick={handleExportBackup}
                  className="rounded-xl border border-slate-700 hover:bg-slate-800 px-3.5 py-2 text-xs font-medium text-slate-200 inline-flex items-center cursor-pointer"
                >
                  Export Backup (JSON)
                </button>
                <label
                  className={`rounded-xl border border-slate-700 hover:bg-slate-800 px-3.5 py-2 text-xs font-medium text-slate-200 inline-flex items-center cursor-pointer ${
                    importingBackup ? 'opacity-60 pointer-events-none' : ''
                  }`}
                >
                  {importingBackup ? 'Importing...' : 'Import Backup (JSON)'}
                  <input
                    type="file"
                    accept=".json,application/json"
                    className="hidden"
                    disabled={importingBackup}
                    onChange={handleImportBackup}
                  />
                </label>
                <label className="inline-flex items-center gap-2 text-xs text-slate-400 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={overwriteImport}
                    onChange={(e) => setOverwriteImport(e.target.checked)}
                    className="rounded border-slate-700 bg-slate-900 accent-indigo-500"
                  />
                  <span>Overwrite matching titles</span>
                </label>
              </div>
              {importStatus && (
                <div
                  className={`rounded-xl border px-3 py-2 text-xs ${
                    importStatus.type === 'error'
                      ? 'border-rose-500/30 bg-rose-500/10 text-rose-200'
                      : importStatus.type === 'warning'
                        ? 'border-amber-500/30 bg-amber-500/10 text-amber-200'
                        : 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200'
                  }`}
                >
                  {importStatus.text}
                </div>
              )}
            </div>
          </section>
        )}
      </main>

      {/* Create / Edit Note Modal */}
      {showModal && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-2xl border border-slate-800 bg-slate-950 p-6">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-base font-semibold text-white">
                {editingNote ? 'Edit Note' : 'Create New Note'}
              </h3>
              <button
                type="button"
                aria-label="Close modal"
                disabled={suggestingNote}
                onClick={closeModal}
                className="text-slate-400 hover:text-white p-1 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {modalError && (
              <div className="mb-4 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
                {modalError}
              </div>
            )}

            <form onSubmit={handleSaveNote} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">
                  Title
                </label>
                <input
                  type="text"
                  required
                  disabled={suggestingNote}
                  value={newTitle}
                  onChange={(e) => setNewTitle(e.target.value)}
                  placeholder="e.g., API Security Notes"
                  className="w-full rounded-xl border border-slate-800 bg-slate-900 px-3 py-2 text-sm text-slate-100 focus:border-indigo-500/60 focus:outline-hidden"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">
                  Category
                </label>
                <select
                  disabled={suggestingNote}
                  value={newCategory}
                  onChange={(e) => setNewCategory(e.target.value)}
                  className="w-full rounded-xl border border-slate-800 bg-slate-900 px-3 py-2 text-sm text-slate-100 focus:border-indigo-500/60 focus:outline-hidden"
                >
                  {modalCategories.map((cat) => (
                    <option key={cat}>{cat}</option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">
                  Tags (comma-separated)
                </label>
                <input
                  type="text"
                  disabled={suggestingNote}
                  value={newTags}
                  onChange={(e) => setNewTags(e.target.value)}
                  placeholder="e.g., Python, Auth, JWT"
                  className="w-full rounded-xl border border-slate-800 bg-slate-900 px-3 py-2 text-sm text-slate-100 focus:border-indigo-500/60 focus:outline-hidden"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">
                  Summary / Content
                </label>
                <div className="flex items-center justify-between gap-2">
                  <div className="inline-flex rounded-lg border border-slate-800 bg-slate-950 p-0.5 text-xs">
                    <button
                      type="button"
                      onClick={() => setNoteViewMode('write')}
                      className={`rounded-md px-2.5 py-1 cursor-pointer ${
                        noteViewMode === 'write'
                          ? 'bg-indigo-600 text-white'
                          : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      Write
                    </button>
                    <button
                      type="button"
                      onClick={() => setNoteViewMode('preview')}
                      className={`rounded-md px-2.5 py-1 cursor-pointer ${
                        noteViewMode === 'preview'
                          ? 'bg-indigo-600 text-white'
                          : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      Preview
                    </button>
                  </div>

                  <button
                    type="button"
                    disabled={suggestingNote || savingNote}
                    onClick={handleAutoSuggestNote}
                    className="rounded-lg border border-indigo-500/40 bg-indigo-500/15 hover:bg-indigo-500/25 px-2.5 py-1 text-xs font-medium text-indigo-200 disabled:opacity-60 cursor-pointer"
                  >
                    {suggestingNote ? 'Polishing...' : 'Auto-Tag & Polish'}
                  </button>
                </div>

                {suggestStatus && (
                  <p
                    className={`mt-2 text-xs ${
                      suggestStatus.type === 'error'
                        ? 'text-rose-300'
                        : 'text-emerald-300'
                    }`}
                  >
                    {suggestStatus.text}
                  </p>
                )}

                {noteViewMode === 'preview' ? (
                  <div className="mt-2 min-h-[140px] rounded-xl border border-slate-800 bg-slate-950/70 p-3">
                    {newSummary.trim() ? (
                      <MarkdownText text={newSummary} />
                    ) : (
                      <p className="text-xs text-slate-500">
                        Nothing to preview yet.
                      </p>
                    )}
                  </div>
                ) : (
                  <textarea
                    required
                    rows="4"
                    disabled={suggestingNote || savingNote}
                    value={newSummary}
                    onChange={(e) => setNewSummary(e.target.value)}
                    placeholder="Write the key points you want to remember..."
                    className="mt-2 w-full rounded-xl border border-slate-800 bg-slate-900 px-3 py-2 text-sm text-slate-100 focus:border-indigo-500/60 focus:outline-hidden"
                  />
                )}
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  disabled={suggestingNote}
                  onClick={closeModal}
                  className="rounded-xl border border-slate-700 px-3.5 py-2 text-sm text-slate-300 hover:bg-slate-800 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingNote || suggestingNote}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 px-4 py-2 text-sm font-medium text-white disabled:opacity-60 cursor-pointer"
                >
                  {savingNote && <Loader2 className="w-4 h-4 animate-spin" />}
                  <span>
                    {savingNote
                      ? 'Saving...'
                      : editingNote
                        ? 'Save Changes'
                        : 'Save Note'}
                  </span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {relatedModal && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-2xl border border-slate-800 bg-slate-950 p-6 space-y-4">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="text-base font-semibold text-white">Related Notes</h3>
                <p className="text-xs text-slate-400 mt-0.5 truncate max-w-[300px]">
                  Connections for &ldquo;{relatedModal.note.title}&rdquo;
                </p>
              </div>
              <button
                type="button"
                aria-label="Close related notes"
                onClick={() => setRelatedModal(null)}
                className="text-slate-400 hover:text-white p-1 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {relatedModal.loading ? (
              <div className="flex items-center gap-2 text-xs text-slate-400 py-4">
                <Loader2 className="w-4 h-4 animate-spin text-indigo-400" />
                <span>Computing note similarity...</span>
              </div>
            ) : relatedModal.error ? (
              <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
                {relatedModal.error}
              </div>
            ) : relatedModal.items.length === 0 ? (
              <p className="text-xs text-slate-400 py-3">
                No closely related notes yet. Try adding more notes or running{' '}
                <strong>Settings &rarr; Generate Missing Embeddings</strong>.
              </p>
            ) : (
              <div className="space-y-2.5">
                <span className="inline-block text-[10px] uppercase tracking-wide px-2 py-0.5 rounded border border-emerald-500/30 bg-emerald-500/10 text-emerald-300">
                  {relatedModal.mode === 'semantic'
                    ? 'Semantic Vector Match'
                    : 'Keyword / Tag Match'}
                </span>
                {relatedModal.items.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setRelatedModal(null)
                      const fullNote = notes.find((n) => n.id === item.id)
                      if (fullNote) openEditModal(fullNote)
                    }}
                    className="w-full text-left rounded-xl border border-slate-800 bg-slate-900/70 hover:border-indigo-500/40 p-3 space-y-1 transition cursor-pointer"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-medium text-slate-100 truncate">
                        {item.title}
                      </span>
                      {typeof item.similarity === 'number' && (
                        <span className="text-[11px] font-medium text-emerald-300 shrink-0">
                          {Math.round(item.similarity * 100)}%
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-slate-400 line-clamp-2">
                      {item.summary}
                    </p>
                  </button>
                ))}
              </div>
            )}

          </div>
        </div>
      )}

      {showAccountModal && (
        <AccountModal
          user={currentUser}
          onClose={() => setShowAccountModal(false)}
          onAccountDeleted={handleAccountDeleted}
        />
      )}
      {passageCitation && (
        <PassageCitationModal
          key={passageCitation.document_id}
          citation={passageCitation}
          onClose={() => setPassageCitation(null)}
        />
      )}
    </div>
  )
}