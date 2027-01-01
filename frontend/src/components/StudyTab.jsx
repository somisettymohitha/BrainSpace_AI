import { useMemo, useState } from 'react'
import {
  AlertCircle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  GraduationCap,
  Layers,
  Loader2,
  RotateCcw,
  Shuffle,
  Sparkles,
  XCircle,
} from 'lucide-react'
import { authFetch } from '../lib/auth'

const OPTION_LABELS = ['A', 'B', 'C', 'D']

export default function StudyTab({
  notes = [],
  documents = [],
  aiEnabled = false,
  defaultMode = 'flashcards',
}) {
  const [mode, setMode] = useState(defaultMode)
  const [scopeValue, setScopeValue] = useState('all')
  const [count, setCount] = useState(5)

  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [deck, setDeck] = useState(null)

  const [cardIndex, setCardIndex] = useState(0)
  const [isFlipped, setIsFlipped] = useState(false)

  const [quizIndex, setQuizIndex] = useState(0)
  const [selectedAnswers, setSelectedAnswers] = useState({})

  const categories = useMemo(
    () => [...new Set(notes.map((n) => n.category))],
    [notes]
  )

  const handleGenerate = async () => {
    setLoading(true)
    setError('')

    let scope = scopeValue
    let document_id = null
    let category = null

    if (scopeValue.startsWith('doc:')) {
      scope = 'document'
      document_id = Number(scopeValue.replace('doc:', ''))
    } else if (scopeValue.startsWith('cat:')) {
      scope = 'category'
      category = scopeValue.replace('cat:', '')
    }

    try {
      const res = await authFetch('/api/study/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode,
          count: Number(count),
          scope,
          document_id,
          category,
        }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.detail || 'Could not generate study set.')

      setDeck(data)
      setCardIndex(0)
      setIsFlipped(false)
      setQuizIndex(0)
      setSelectedAnswers({})
    } catch (err) {
      setError(err.message || 'Could not generate study set.')
    } finally {
      setLoading(false)
    }
  }

  const handleShuffleDeck = () => {
    if (!deck?.items?.length) return
    const copy = [...deck.items]
    for (let i = copy.length - 1; i > 0; i -= 1) {
      const j = Math.floor(Math.random() * (i + 1))
      ;[copy[i], copy[j]] = [copy[j], copy[i]]
    }
    setDeck({ ...deck, items: copy })
    setCardIndex(0)
    setIsFlipped(false)
  }

  const answeredCount = Object.keys(selectedAnswers).length
  const totalQuestions = deck?.mode === 'quiz' ? deck.items.length : 0
  const score =
    deck?.mode === 'quiz'
      ? deck.items.reduce(
          (acc, item, idx) =>
            selectedAnswers[idx] === item.answer_index ? acc + 1 : acc,
          0
        )
      : 0

  const currentCard = deck?.mode === 'flashcards' ? deck.items[cardIndex] : null
  const currentQuestion = deck?.mode === 'quiz' ? deck.items[quizIndex] : null

  return (
    <section className="max-w-3xl space-y-5">
      {/* Generator Controls */}
      <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-indigo-500/15 border border-indigo-500/30 flex items-center justify-center text-indigo-300">
              <GraduationCap className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-sm font-semibold text-white">
                AI Study Deck Generator
              </h3>
              <p className="text-xs text-slate-400">
                {aiEnabled
                  ? 'Generate flashcards or MCQ quizzes grounded in your workspace.'
                  : 'Keyword fallback active (add GEMINI_API_KEY for quizzes).'}
              </p>
            </div>
          </div>

          <div className="inline-flex rounded-xl border border-slate-800 bg-slate-950 p-1">
            <button
              type="button"
              onClick={() => setMode('flashcards')}
              className={`rounded-lg px-3 py-1.5 text-xs font-medium transition cursor-pointer ${
                mode === 'flashcards'
                  ? 'bg-indigo-600 text-white'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Flashcards
            </button>
            <button
              type="button"
              onClick={() => setMode('quiz')}
              className={`rounded-lg px-3 py-1.5 text-xs font-medium transition cursor-pointer ${
                mode === 'quiz'
                  ? 'bg-indigo-600 text-white'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              MCQ Quiz
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <select
            aria-label="Study scope"
            value={scopeValue}
            onChange={(e) => setScopeValue(e.target.value)}
            className="rounded-xl border border-slate-800 bg-slate-950 px-3 py-2 text-xs text-slate-200 focus:border-indigo-500/60 focus:outline-hidden"
          >
            <option value="all">Scope: All Knowledge</option>
            <option value="notes">Scope: Notes Only</option>
            <option value="documents">Scope: All Documents</option>
            {categories.map((cat) => (
              <option key={`cat-${cat}`} value={`cat:${cat}`}>
                Category: {cat}
              </option>
            ))}
            {documents.map((doc) => (
              <option key={`doc-${doc.id}`} value={`doc:${doc.id}`}>
                Doc: {doc.filename}
              </option>
            ))}
          </select>

          <select
            aria-label="Item count"
            value={count}
            onChange={(e) => setCount(Number(e.target.value))}
            className="rounded-xl border border-slate-800 bg-slate-950 px-3 py-2 text-xs text-slate-200 focus:border-indigo-500/60 focus:outline-hidden"
          >
            <option value={3}>3 items</option>
            <option value={5}>5 items</option>
            <option value={8}>8 items</option>
          </select>

          <button
            type="button"
            disabled={loading}
            onClick={handleGenerate}
            className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 px-4 py-2 text-xs font-medium text-white disabled:opacity-60 transition cursor-pointer"
          >
            {loading ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Sparkles className="w-4 h-4" />
            )}
            <span>
              {loading
                ? 'Generating...'
                : mode === 'flashcards'
                  ? 'Generate Flashcards'
                  : 'Generate Quiz'}
            </span>
          </button>
        </div>

        {error && (
          <div className="flex items-start gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
            <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}
      </div>

      {/* Empty State */}
      {!deck && !loading && (
        <div className="rounded-2xl border border-dashed border-slate-800 bg-slate-900/30 p-10 text-center space-y-2">
          <Layers className="w-7 h-7 text-slate-500 mx-auto" />
          <p className="text-sm font-medium text-slate-300">
            Pick a scope and click Generate to build a study session
          </p>
          <p className="text-xs text-slate-500">
            Works with saved notes, categories, or any uploaded PDF/TXT/MD file.
          </p>
        </div>
      )}

      {/* Flashcards Viewer */}
      {deck?.mode === 'flashcards' && currentCard && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
            <span>
              Card <strong className="text-white">{cardIndex + 1}</strong> of{' '}
              {deck.items.length} &middot; {deck.scope_label}
            </span>
            <button
              type="button"
              onClick={handleShuffleDeck}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-800 hover:bg-slate-800 px-2.5 py-1 text-slate-300 cursor-pointer"
            >
              <Shuffle className="w-3.5 h-3.5" />
              <span>Shuffle</span>
            </button>
          </div>

          <button
            type="button"
            onClick={() => setIsFlipped((prev) => !prev)}
            className={`w-full min-h-[220px] rounded-2xl border p-8 text-left flex flex-col justify-between transition cursor-pointer ${
              isFlipped
                ? 'border-indigo-500/40 bg-indigo-950/40'
                : 'border-slate-800 bg-slate-900/80 hover:border-slate-700'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <span
                className={`text-[11px] font-medium uppercase tracking-wide px-2 py-0.5 rounded-full border ${
                  isFlipped
                    ? 'border-indigo-400/30 bg-indigo-500/15 text-indigo-300'
                    : 'border-slate-700 bg-slate-800 text-slate-400'
                }`}
              >
                {isFlipped ? 'Answer' : 'Question'}
              </span>
              {currentCard.source && (
                <span className="text-[11px] text-slate-400 truncate max-w-[260px]">
                  Source: {currentCard.source}
                </span>
              )}
            </div>

            <p
              className={`my-6 text-base leading-relaxed whitespace-pre-line ${
                isFlipped ? 'text-indigo-50' : 'text-white font-medium'
              }`}
            >
              {isFlipped ? currentCard.back : currentCard.front}
            </p>

            <span className="text-xs text-slate-500">
              Click card to flip back to {isFlipped ? 'question' : 'answer'}
            </span>
          </button>

          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              disabled={cardIndex === 0}
              onClick={() => {
                setCardIndex((prev) => prev - 1)
                setIsFlipped(false)
              }}
              className="inline-flex items-center gap-1 rounded-xl border border-slate-800 bg-slate-900 hover:bg-slate-800 px-3.5 py-2 text-xs text-slate-200 disabled:opacity-40 cursor-pointer"
            >
              <ChevronLeft className="w-4 h-4" />
              <span>Previous</span>
            </button>

            <div className="flex flex-wrap justify-center gap-1.5">
              {deck.items.map((_, idx) => (
                <button
                  key={idx}
                  type="button"
                  onClick={() => {
                    setCardIndex(idx)
                    setIsFlipped(false)
                  }}
                  className={`w-7 h-7 rounded-lg text-xs font-medium border cursor-pointer ${
                    idx === cardIndex
                      ? 'bg-indigo-600 border-indigo-500 text-white'
                      : 'bg-slate-900 border-slate-800 text-slate-400 hover:text-white'
                  }`}
                >
                  {idx + 1}
                </button>
              ))}
            </div>

            <button
              type="button"
              disabled={cardIndex === deck.items.length - 1}
              onClick={() => {
                setCardIndex((prev) => prev + 1)
                setIsFlipped(false)
              }}
              className="inline-flex items-center gap-1 rounded-xl border border-slate-800 bg-slate-900 hover:bg-slate-800 px-3.5 py-2 text-xs text-slate-200 disabled:opacity-40 cursor-pointer"
            >
              <span>Next</span>
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* MCQ Quiz Viewer */}
      {deck?.mode === 'quiz' && currentQuestion && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
            <span>
              Question <strong className="text-white">{quizIndex + 1}</strong> of{' '}
              {totalQuestions} &middot; {deck.scope_label}
            </span>
            <span className="font-medium text-emerald-300">
              Score: {score} / {answeredCount || totalQuestions}
            </span>
          </div>

          <div className="rounded-2xl border border-slate-800 bg-slate-900/80 p-6 space-y-5">
            <div className="space-y-2">
              {currentQuestion.source && (
                <span className="inline-block text-[11px] px-2 py-0.5 rounded-md bg-slate-950 text-indigo-300 border border-indigo-500/20">
                  Source: {currentQuestion.source}
                </span>
              )}
              <h4 className="text-base font-medium text-white leading-relaxed">
                {currentQuestion.question}
              </h4>
            </div>

            <div className="space-y-2.5">
              {currentQuestion.options.map((opt, optIdx) => {
                const userPick = selectedAnswers[quizIndex]
                const isAnswered = userPick !== undefined
                const isCorrect = optIdx === currentQuestion.answer_index
                const isChosen = optIdx === userPick

                let style =
                  'border-slate-800 bg-slate-950/70 text-slate-200 hover:border-indigo-500/40 hover:bg-indigo-500/10'
                if (isAnswered) {
                  if (isCorrect) {
                    style = 'border-emerald-500/50 bg-emerald-500/15 text-emerald-100'
                  } else if (isChosen && !isCorrect) {
                    style = 'border-rose-500/50 bg-rose-500/15 text-rose-100'
                  } else {
                    style = 'border-slate-800 bg-slate-950/40 text-slate-500'
                  }
                }

                return (
                  <button
                    key={optIdx}
                    type="button"
                    disabled={isAnswered}
                    onClick={() =>
                      setSelectedAnswers((prev) => ({ ...prev, [quizIndex]: optIdx }))
                    }
                    className={`w-full rounded-xl border px-4 py-3 text-left text-sm flex items-center justify-between gap-3 transition ${
                      isAnswered ? 'cursor-default' : 'cursor-pointer'
                    } ${style}`}
                  >
                    <div className="flex items-start gap-2.5">
                      <span className="font-mono text-xs font-semibold mt-0.5 opacity-80">
                        {OPTION_LABELS[optIdx]}.
                      </span>
                      <span>{opt}</span>
                    </div>
                    {isAnswered && isCorrect && (
                      <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                    )}
                    {isAnswered && isChosen && !isCorrect && (
                      <XCircle className="w-4 h-4 text-rose-400 shrink-0" />
                    )}
                  </button>
                )
              })}
            </div>

            {selectedAnswers[quizIndex] !== undefined && currentQuestion.explanation && (
              <div className="rounded-xl border border-slate-800 bg-slate-950/80 p-3.5 text-xs text-slate-300 leading-relaxed">
                <strong className="text-indigo-300">Explanation: </strong>
                {currentQuestion.explanation}
              </div>
            )}
          </div>

          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              disabled={quizIndex === 0}
              onClick={() => setQuizIndex((prev) => prev - 1)}
              className="inline-flex items-center gap-1 rounded-xl border border-slate-800 bg-slate-900 hover:bg-slate-800 px-3.5 py-2 text-xs text-slate-200 disabled:opacity-40 cursor-pointer"
            >
              <ChevronLeft className="w-4 h-4" />
              <span>Previous</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setSelectedAnswers({})
                setQuizIndex(0)
              }}
              className="inline-flex items-center gap-1 rounded-xl border border-slate-800 hover:bg-slate-800 px-3 py-2 text-xs text-slate-300 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Retake</span>
            </button>

            <button
              type="button"
              disabled={quizIndex === totalQuestions - 1}
              onClick={() => setQuizIndex((prev) => prev + 1)}
              className="inline-flex items-center gap-1 rounded-xl border border-slate-800 bg-slate-900 hover:bg-slate-800 px-3.5 py-2 text-xs text-slate-200 disabled:opacity-40 cursor-pointer"
            >
              <span>Next</span>
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>

          {answeredCount === totalQuestions && (
            <div className="rounded-2xl border border-emerald-500/30 bg-emerald-500/10 p-4 flex flex-wrap items-center justify-between gap-3">
              <p className="text-sm font-medium text-emerald-100">
                Quiz complete! Final score: <strong>{score} / {totalQuestions}</strong> (
                {Math.round((score / totalQuestions) * 100)}%)
              </p>
              <button
                type="button"
                onClick={handleGenerate}
                className="rounded-xl bg-indigo-600 hover:bg-indigo-500 px-3.5 py-1.5 text-xs font-medium text-white cursor-pointer"
              >
                New Quiz Set
              </button>
            </div>
          )}
        </div>
      )}
    </section>
  )
}