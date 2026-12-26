import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  AlertCircle,
  BookOpen,
  Bookmark,
  Bot,
  Brain,
  ChevronRight,
  Database,
  FileText,
  Layers,
  LayoutDashboard,
  Lightbulb,
  Loader2,
  NotebookPen,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Send,
  Settings2,
  Target,
  Trash2,
  Upload,
  X,
  Zap,
} from 'lucide-react'
import DocumentUploader from './components/DocumentUploader'

const NAV_ITEMS = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'knowledge', label: 'Knowledge Base', icon: BookOpen },
  { id: 'documents', label: 'Documents', icon: Upload },
  { id: 'assistant', label: 'AI Assistant', icon: Bot },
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

const INITIAL_MESSAGES = [
  {
    id: 1,
    role: 'assistant',
    text: 'BrainSpace AI Assistant is connected to your FastAPI backend. Ask about any saved note or uploaded document (like "RAG", "FastAPI", or "summarize my notes").',
    sources: [],
  },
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
  const [notes, setNotes] = useState([])
  const [searchQuery, setSearchQuery] = useState('')
  const [selectedCategory, setSelectedCategory] = useState('All')

  const [loadingNotes, setLoadingNotes] = useState(true)
  const [backendStatus, setBackendStatus] = useState('checking')
  const [backendInfo, setBackendInfo] = useState(null)
  const [apiError, setApiError] = useState('')

  const [showModal, setShowModal] = useState(false)
  const [editingNote, setEditingNote] = useState(null)
  const [newTitle, setNewTitle] = useState('')
  const [newCategory, setNewCategory] = useState('AI Concepts')
  const [newTags, setNewTags] = useState('')
  const [newSummary, setNewSummary] = useState('')
  const [savingNote, setSavingNote] = useState(false)
  const [modalError, setModalError] = useState('')
  const [deletingId, setDeletingId] = useState(null)

  const [messages, setMessages] = useState(INITIAL_MESSAGES)
  const [chatInput, setChatInput] = useState('')
  const [chatLoading, setChatLoading] = useState(false)

  const loadWorkspace = useCallback(async () => {
    setLoadingNotes(true)
    setBackendStatus('checking')
    setApiError('')

    try {
      const [healthRes, notesRes] = await Promise.all([
        fetch('/api/health'),
        fetch('/api/notes'),
      ])

      if (!healthRes.ok) {
        throw new Error(await parseError(healthRes, 'Backend health check failed.'))
      }
      if (!notesRes.ok) {
        throw new Error(await parseError(notesRes, 'Failed to load notes.'))
      }

      const [healthData, notesData] = await Promise.all([
        healthRes.json(),
        notesRes.json(),
      ])

      setBackendInfo(healthData)
      setNotes(Array.isArray(notesData) ? notesData : [])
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

  useEffect(() => {
    loadWorkspace()
  }, [loadWorkspace])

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

  const savedCount = notes.filter((n) => n.saved).length
  const categoriesCount = new Set(notes.map((n) => n.category)).size

  function openCreateModal() {
    setEditingNote(null)
    setNewTitle('')
    setNewCategory('AI Concepts')
    setNewTags('')
    setNewSummary('')
    setModalError('')
    setShowModal(true)
  }

  function openEditModal(note) {
    setEditingNote(note)
    setNewTitle(note.title)
    setNewCategory(note.category)
    setNewTags(note.tags.join(', '))
    setNewSummary(note.summary)
    setModalError('')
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
    setShowModal(true)
  }

  function closeModal() {
    setShowModal(false)
    setEditingNote(null)
    setModalError('')
  }

  async function handleToggleSave(id) {
    setApiError('')
    try {
      const res = await fetch(`/api/notes/${id}/bookmark`, { method: 'PATCH' })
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
      const res = await fetch(`/api/notes/${id}`, { method: 'DELETE' })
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

  async function handleSaveNote(event) {
    event.preventDefault()
    if (!newTitle.trim() || !newSummary.trim()) return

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
      const res = await fetch(url, {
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

  async function handleSendMessage(event) {
    event.preventDefault()
    const prompt = chatInput.trim()
    if (!prompt || chatLoading) return

    const userMessage = { id: Date.now(), role: 'user', text: prompt }
    setMessages((prev) => [...prev, userMessage])
    setChatInput('')
    setChatLoading(true)

    try {
      const res = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: prompt }),
      })

      if (!res.ok) {
        throw new Error(await parseError(res, 'Chat request failed.'))
      }

      const data = await res.json()
      setMessages((prev) => [
        ...prev,
        {
          id: Date.now() + 1,
          role: 'assistant',
          text: data.reply,
          sources: Array.isArray(data.sources) ? data.sources : [],
        },
      ])
    } catch (error) {
      setMessages((prev) => [
        ...prev,
        {
          id: Date.now() + 1,
          role: 'assistant',
          text:
            error?.message ||
            'Could not reach /api/chat. Verify the FastAPI server is running.',
          sources: [],
          isError: true,
        },
      ])
    } finally {
      setChatLoading(false)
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
            <span className="text-xs font-medium px-2.5 py-0.5 rounded-full bg-indigo-500/15 text-indigo-300 border border-indigo-500/20">
              {note.category}
            </span>
            <div className="flex items-center gap-1">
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
          <p className="text-xs text-slate-400 leading-relaxed whitespace-pre-line">
            {note.summary}
          </p>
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
    ? `Powered by ${backendInfo.ai_model} via POST /api/chat`
    : 'Keyword fallback mode via POST /api/chat'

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

        <div className="hidden md:block mt-8 rounded-xl border border-slate-800 bg-slate-900/60 p-3.5">
          <div className={`flex items-center gap-2 text-xs font-medium mb-1 ${statusColor}`}>
            <Zap className="w-3.5 h-3.5" />
            <span>API {statusLabel}</span>
          </div>
          <p className="text-xs text-slate-400 leading-relaxed">
            {backendStatus === 'online'
              ? backendInfo?.ai_enabled
                ? `Synced with SQLite · ${backendInfo.ai_model}`
                : 'Synced with FastAPI + SQLite (brainspace.db).'
              : backendStatus === 'offline'
                ? 'Start uvicorn in backend/ to load live notes.'
                : 'Connecting to http://127.0.0.1:8000...'}
          </p>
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
              Organize ideas, upload documents, and query your AI assistant.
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
              aria-label="Refresh notes"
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
                <p className="text-2xl font-semibold text-white">
                  {notes.length}
                </p>
                <p className="text-xs text-slate-500 mt-1">
                  {backendInfo?.documents_count ?? 0} document(s) indexed
                </p>
              </div>

              <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4">
                <div className="flex items-center justify-between text-slate-400 text-xs font-medium mb-3">
                  <span>Saved Insights</span>
                  <Lightbulb className="w-4 h-4 text-amber-400" />
                </div>
                <p className="text-2xl font-semibold text-white">
                  {savedCount}
                </p>
                <p className="text-xs text-slate-500 mt-1">Bookmarked for recall</p>
              </div>

              <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4">
                <div className="flex items-center justify-between text-slate-400 text-xs font-medium mb-3">
                  <span>Topics</span>
                  <Layers className="w-4 h-4 text-cyan-400" />
                </div>
                <p className="text-2xl font-semibold text-white">
                  {categoriesCount}
                </p>
                <p className="text-xs text-slate-500 mt-1">Active categories</p>
              </div>

              <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4">
                <div className="flex items-center justify-between text-slate-400 text-xs font-medium mb-3">
                  <span>Backend Status</span>
                  <Database className={`w-4 h-4 ${statusColor}`} />
                </div>
                <p className={`text-2xl font-semibold ${statusColor}`}>
                  {statusLabel}
                </p>
                <p className="text-xs text-slate-500 mt-1">FastAPI /api proxy</p>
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
                ) : filteredNotes.length === 0 ? (
                  <div className="rounded-2xl border border-slate-800 bg-slate-900/40 p-10 text-center text-sm text-slate-400">
                    No notes match your search yet.
                  </div>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {filteredNotes.slice(0, 4).map(renderNoteCard)}
                  </div>
                )}
              </div>

              <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-5 flex flex-col justify-between">
                <div>
                  <div className="flex items-center gap-