import { useLayoutEffect, useMemo, useState } from 'react'
import {
  ArrowRight,
  BookOpen,
  Brain,
  Check,
  CheckCircle2,
  Eye,
  EyeOff,
  FileText,
  Loader2,
  Lock,
  Mail,
  MessageSquare,
  RotateCw,
  ShieldCheck,
  Sparkles,
  User,
} from 'lucide-react'
import { apiUrl, clearLegacyToken } from '../lib/auth'

async function postAuthRequest(endpoint, body, fallback) {
  const response = await fetch(apiUrl(endpoint), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Requested-With': 'BrainSpace',
    },
    credentials: 'include',
    body: JSON.stringify(body),
  })

  const raw = await response.text()
  let data = {}
  if (raw) {
    try {
      data = JSON.parse(raw)
    } catch {
      data = {}
    }
  }

  if (!response.ok) {
    throw new Error(
      data.detail ||
        raw ||
        `${fallback} (HTTP ${response.status}). Check that FastAPI is running on port 8000.`
    )
  }
  return data
}

const PREVIEW_TABS = [
  { id: 'chat', label: 'RAG Chat', icon: MessageSquare },
  { id: 'docs', label: 'Doc Indexing', icon: FileText },
  { id: 'study', label: 'Study Mode', icon: BookOpen },
]

function getPasswordStrength(password) {
  const checks = {
    length: password.length >= 8,
    mixed: /[a-z]/.test(password) && /[A-Z]/.test(password),
    number: /\d/.test(password),
    symbol: /[^A-Za-z0-9]/.test(password),
  }
  const score = Object.values(checks).filter(Boolean).length

  let label = 'Weak'
  let barClass = 'bg-rose-500'
  let textClass = 'text-rose-400'

  if (score === 2) {
    label = 'Fair'
    barClass = 'bg-amber-400'
    textClass = 'text-amber-300'
  } else if (score === 3) {
    label = 'Good'
    barClass = 'bg-indigo-400'
    textClass = 'text-indigo-300'
  } else if (score === 4) {
    label = 'Strong'
    barClass = 'bg-emerald-400'
    textClass = 'text-emerald-300'
  }

  return { checks, score, label, barClass, textClass }
}

export default function AuthScreen({ onAuthenticated }) {
  const [resetToken, setResetToken] = useState(
    () => new URLSearchParams(window.location.search).get('reset_token') || ''
  )
  const [mode, setMode] = useState(() =>
    new URLSearchParams(window.location.search).get('reset_token')
      ? 'reset'
      : 'register'
  )
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [successMessage, setSuccessMessage] = useState('')
  const [activePreview, setActivePreview] = useState('chat')
  const [cardFlipped, setCardFlipped] = useState(false)

  const isRegister = mode === 'register'
  const isLogin = mode === 'login'
  const strength = useMemo(() => getPasswordStrength(password), [password])

  useLayoutEffect(() => {
    if (!resetToken) return
    const url = new URL(window.location.href)
    url.searchParams.delete('reset_token')
    window.history.replaceState(
      window.history.state,
      '',
      `${url.pathname}${url.search}${url.hash}`
    )
  }, [resetToken])

  const switchMode = (nextMode) => {
    setMode(nextMode)
    setError('')
    setSuccessMessage('')
  }

  const handleSubmit = async (e) => {
    e.preventDefault()
    setLoading(true)
    setError('')

    try {
      const endpoint = isRegister ? '/api/auth/register' : '/api/auth/login'
      const body = isRegister
        ? { name: name.trim(), email: email.trim(), password }
        : { email: email.trim(), password }

      const data = await postAuthRequest(
        endpoint,
        body,
        isRegister ? 'Registration failed' : 'Sign in failed'
      )

      if (!data.user) {
        throw new Error('Server returned an unexpected response.')
      }

      clearLegacyToken()
      onAuthenticated(data.user)
    } catch (err) {
      setError(err.message || 'Authentication failed.')
    } finally {
      setLoading(false)
    }
  }

  const handleForgotPassword = async (event) => {
    event.preventDefault()
    setLoading(true)
    setError('')
    setSuccessMessage('')
    try {
      const data = await postAuthRequest(
        '/api/auth/forgot-password',
        { email: email.trim() },
        'Could not request a password reset'
      )
      setSuccessMessage(data.message)
    } catch (err) {
      setError(err.message || 'Could not request a password reset.')
    } finally {
      setLoading(false)
    }
  }

  const handleResetPassword = async (event) => {
    event.preventDefault()
    setError('')
    setSuccessMessage('')
    if (password.length < 8) {
      setError('New password must be at least 8 characters.')
      return
    }
    if (password !== confirmPassword) {
      setError('New passwords do not match.')
      return
    }
    if (!resetToken) {
      setError('This reset link is invalid or expired. Request a new one.')
      return
    }
    setLoading(true)
    try {
      const data = await postAuthRequest(
        '/api/auth/reset-password',
        { token: resetToken, new_password: password },
        'Could not reset password'
      )
      setResetToken('')
      setPassword('')
      setConfirmPassword('')
      setMode('login')
      setSuccessMessage(data.message)
    } catch (err) {
      setError(err.message || 'Could not reset password.')
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="relative min-h-screen bg-[#060913] text-slate-100 flex items-center justify-center p-4 sm:p-6 lg:p-10 overflow-hidden">
      {/* Subtle dot grid backdrop */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 opacity-35"
        style={{
          backgroundImage:
            'radial-gradient(rgba(148, 163, 184, 0.16) 1px, transparent 1px)',
          backgroundSize: '26px 26px',
        }}
      />

      {/* Ambient gradient glows */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -top-32 -left-24 w-96 h-96 rounded-full blur-3xl opacity-30"
        style={{
          background:
            'radial-gradient(circle, rgba(99,102,241,0.9) 0%, rgba(99,102,241,0) 70%)',
        }}
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -bottom-36 -right-24 w-[28rem] h-[28rem] rounded-full blur-3xl opacity-25"
        style={{
          background:
            'radial-gradient(circle, rgba(139,92,246,0.9) 0%, rgba(6,182,212,0) 70%)',
        }}
      />

      {/* Main split-screen container */}
      <div className="relative z-10 w-full max-w-5xl grid grid-cols-1 lg:grid-cols-12 rounded-3xl border border-white/10 bg-slate-950/75 backdrop-blur-xl shadow-2xl overflow-hidden">
        {/* Left showcase panel */}
        <section
          className="hidden lg:flex lg:col-span-7 flex-col justify-between p-10 border-r border-white/10 relative overflow-hidden"
          style={{
            background:
              'linear-gradient(155deg, rgba(30, 27, 75, 0.55) 0%, rgba(15, 23, 42, 0.72) 55%, rgba(9, 13, 28, 0.92) 100%)',
          }}
        >
          {/* Top hairline highlight */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute top-0 left-0 right-0 h-px"
            style={{
              background:
                'linear-gradient(90deg, transparent 0%, rgba(129,140,248,0.75) 45%, transparent 100%)',
            }}
          />

          <div className="space-y-6">
            {/* Brand mark */}
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div
                  className="w-11 h-11 rounded-2xl border border-indigo-400/30 flex items-center justify-center text-indigo-300 shadow-lg"
                  style={{
                    background:
                      'linear-gradient(135deg, rgba(99,102,241,0.32), rgba(139,92,246,0.18))',
                  }}
                >
                  <Brain className="w-6 h-6" />
                </div>
                <div>
                  <span className="text-lg font-semibold tracking-tight text-white">
                    BrainSpace AI
                  </span>
                  <p className="text-[11px] text-slate-400">
                    Personal Knowledge Workspace
                  </p>
                </div>
              </div>

              <span className="inline-flex items-center gap-1.5 rounded-full border border-indigo-400/25 bg-indigo-500/10 px-3 py-1 text-[11px] font-medium text-indigo-200">
                <Sparkles className="w-3 h-3" />
                Hybrid RAG
              </span>
            </div>

            {/* Hero copy */}
            <div className="space-y-3 pt-2">
              <h1 className="text-3xl xl:text-4xl font-semibold leading-tight tracking-tight text-white">
                Turn scattered notes &amp; PDFs into{' '}
                <span className="text-indigo-300">searchable recall.</span>
              </h1>
              <p className="text-sm leading-relaxed text-slate-300/90 max-w-lg">
                Save structured notes, index your study files into passages,
                chat with grounded citations, and generate flashcards or quizzes
                from your own private workspace.
              </p>
            </div>

            {/* Interactive preview tabs */}
            <div className="space-y-3 pt-1">
              <div className="inline-flex rounded-xl border border-white/10 bg-slate-950/60 p-1 gap-1">
                {PREVIEW_TABS.map(({ id, label, icon: Icon }) => {
                  const active = activePreview === id
                  return (
                    <button
                      key={id}
                      type="button"
                      onClick={() => setActivePreview(id)}
                      className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium cursor-pointer transition ${
                        active
                          ? 'bg-indigo-500/25 text-indigo-100 border border-indigo-400/30'
                          : 'text-slate-400 hover:text-slate-200 border border-transparent'
                      }`}
                    >
                      <Icon className="w-3.5 h-3.5" />
                      <span>{label}</span>
                    </button>
                  )
                })}
              </div>

              {/* Preview window */}
              <div className="rounded-2xl border border-white/10 bg-slate-950/75 p-4 shadow-xl min-h-[188px] flex flex-col justify-between">
                {activePreview === 'chat' && (
                  <div className="space-y-3">
                    <div className="flex justify-end">
                      <div className="rounded-2xl rounded-tr-sm bg-indigo-600/25 border border-indigo-400/25 px-3.5 py-2 text-xs text-indigo-100 max-w-[82%]">
                        How does hybrid retrieval rank my notes?
                      </div>
                    </div>
                    <div className="flex items-start gap-2.5">
                      <div className="w-7 h-7 rounded-lg bg-indigo-500/20 border border-indigo-400/25 flex items-center justify-center shrink-0 text-indigo-300 mt-0.5">
                        <Sparkles className="w-3.5 h-3.5" />
                      </div>
                      <div className="space-y-2.5 text-xs text-slate-300 leading-relaxed">
                        <p>
                          It combines <span className="text-white font-medium">Gemini vector similarity</span>{' '}
                          with exact keyword boosting, falling back seamlessly to
                          term matching if no API key is active.
                        </p>
                        <div className="flex flex-wrap gap-1.5">
                          <span className="inline-flex items-center gap-1 rounded-md border border-indigo-400/25 bg-indigo-500/10 px-2 py-0.5 text-[11px] text-indigo-200">
                            <BookOpen className="w-3 h-3" />
                            Vector Search Basics
                          </span>
                          <span className="inline-flex items-center gap-1 rounded-md border border-emerald-400/25 bg-emerald-500/10 px-2 py-0.5 text-[11px] text-emerald-200">
                            <FileText className="w-3 h-3" />
                            rag-notes.pdf
                          </span>
                        </div>
                      </div>
                    </div>
                  </div>
                )}

                {activePreview === 'docs' && (
                  <div className="space-y-3">
                    <div className="flex items-center justify-between border-b border-white/10 pb-2.5">
                      <div className="flex items-center gap-2">
                        <FileText className="w-4 h-4 text-indigo-300" />
                        <span className="text-xs font-medium text-white">
                          distributed-systems.pdf
                        </span>
                      </div>
                      <span className="rounded-full bg-emerald-500/15 border border-emerald-400/25 px-2 py-0.5 text-[10px] font-medium text-emerald-300">
                        Indexed
                      </span>
                    </div>

                    <div className="space-y-2">
                      {[
                        { label: 'Passage 1 · CAP Theorem Overview', match: '92%' },
                        { label: 'Passage 2 · Vector Chunk Overlap (150 ch)', match: '87%' },
                        { label: 'Passage 3 · Cosine Ranking Summary', match: '81%' },
                      ].map((row) => (
                        <div
                          key={row.label}
                          className="flex items-center justify-between rounded-xl border border-white/5 bg-slate-900/70 px-3 py-2"
                        >
                          <div className="flex items-center gap-2 text-xs text-slate-300">
                            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                            <span>{row.label}</span>
                          </div>
                          <span className="text-[11px] font-medium text-indigo-300">
                            {row.match}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {activePreview === 'study' && (
                  <button
                    type="button"
                    onClick={() => setCardFlipped((prev) => !prev)}
                    className="w-full text-left rounded-xl border border-indigo-400/25 bg-slate-900/70 hover:border-indigo-400/50 p-4 transition cursor-pointer flex flex-col justify-between min-h-[154px]"
                  >
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="uppercase tracking-wider font-medium text-indigo-300">
                        {cardFlipped ? 'Answer' : 'Flashcard · Click to flip'}
                      </span>
                      <RotateCw
                        className={`w-3.5 h-3.5 text-slate-400 transition-transform duration-300 ${
                          cardFlipped ? 'rotate-180 text-indigo-300' : ''
                        }`}
                      />
                    </div>
                    <p className="text-sm font-medium text-white leading-relaxed py-3">
                      {cardFlipped
                        ? 'Semantic vectors match meaning and paraphrases, while keyword boosts keep exact names, tags, and acronyms ranked at the top.'
                        : 'Why combine cosine similarity with keyword boosting in BrainSpace AI?'}
                    </p>
                    <span className="text-[11px] text-slate-400">
                      Source: Vector Search Basics
                    </span>
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* Bottom trust bar */}
          <div className="flex items-center gap-6 pt-8 text-xs text-slate-400">
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-emerald-400" />
              <span>Private per-user workspace</span>
            </div>
            <div className="flex items-center gap-2">
              <Lock className="w-4 h-4 text-indigo-400" />
              <span>Argon2 + JWT secured</span>
            </div>
          </div>
        </section>

        {/* Right authentication form panel */}
        <section className="lg:col-span-5 flex flex-col justify-center p-7 sm:p-10 bg-slate-950/50">
          {/* Mobile brand header */}
          <div className="flex lg:hidden items-center gap-3 mb-7">
            <div
              className="w-10 h-10 rounded-xl border border-indigo-400/30 flex items-center justify-center text-indigo-300"
              style={{
                background:
                  'linear-gradient(135deg, rgba(99,102,241,0.32), rgba(139,92,246,0.18))',
              }}
            >
              <Brain className="w-5 h-5" />
            </div>
            <div>
              <h1 className="text-base font-semibold text-white">BrainSpace AI</h1>
              <p className="text-xs text-slate-400">
                Your private knowledge workspace
              </p>
            </div>
          </div>

          <div className="space-y-6">
            {/* Heading */}
            <div className="space-y-1.5">
              <h2 className="text-2xl font-semibold tracking-tight text-white">
                {mode === 'forgot'
                  ? 'Reset your password'
                  : mode === 'reset'
                    ? 'Set a new password'
                    : isRegister
                      ? 'Create your account'
                      : 'Welcome back'}
              </h2>
              <p className="text-xs text-slate-400">
                {mode === 'forgot'
                  ? 'Enter your email and we will send a reset link if an account exists.'
                  : mode === 'reset'
                    ? 'Choose a new password for your BrainSpace AI account.'
                    : isRegister
                      ? 'Start organizing notes, indexing PDFs, and quizzing yourself.'
                      : 'Sign in to access your saved notes, documents, and chats.'}
              </p>
            </div>

            {/* Segmented mode switch */}
            {(isRegister || isLogin) && (
              <div className="grid grid-cols-2 rounded-xl border border-white/10 bg-slate-900/70 p-1">
                <button
                  type="button"
                  onClick={() => switchMode('login')}
                  className={`rounded-lg py-2 text-xs font-medium cursor-pointer transition ${
                    isLogin
                      ? 'bg-indigo-600 text-white shadow-sm'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  Sign In
                </button>
                <button
                  type="button"
                  onClick={() => switchMode('register')}
                  className={`rounded-lg py-2 text-xs font-medium cursor-pointer transition ${
                    isRegister
                      ? 'bg-indigo-600 text-white shadow-sm'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  Create Account
                </button>
              </div>
            )}

            {/* Form */}
            <form
              onSubmit={
                mode === 'forgot'
                  ? handleForgotPassword
                  : mode === 'reset'
                    ? handleResetPassword
                    : handleSubmit
              }
              className="space-y-4"
            >
              {isRegister && (
                <label className="block space-y-1.5">
                  <span className="text-xs font-medium text-slate-300">
                    Full Name
                  </span>
                  <div className="relative">
                    <User className="w-4 h-4 text-slate-500 absolute left-3.5 top-3" />
                    <input
                      type="text"
                      required
                      autoComplete="name"
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="Your name"
                      className="w-full rounded-xl border border-white/10 bg-slate-900/80 pl-10 pr-3.5 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-indigo-400/70 focus:ring-2 focus:ring-indigo-500/20 focus:outline-none transition"
                    />
                  </div>
                </label>
              )}

              {(isRegister || isLogin || mode === 'forgot') && (
                <label className="block space-y-1.5">
                  <span className="text-xs font-medium text-slate-300">
                    Email Address
                  </span>
                  <div className="relative">
                    <Mail className="w-4 h-4 text-slate-500 absolute left-3.5 top-3" />
                    <input
                      type="email"
                      required
                      autoComplete="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="you@example.com"
                      className="w-full rounded-xl border border-white/10 bg-slate-900/80 pl-10 pr-3.5 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-indigo-400/70 focus:ring-2 focus:ring-indigo-500/20 focus:outline-none transition"
                    />
                  </div>
                </label>
              )}

              {(isRegister || isLogin) && (
                <div className="space-y-2">
                <label className="block space-y-1.5">
                  <span className="text-xs font-medium text-slate-300">
                    Password
                  </span>
                  <div className="relative">
                    <Lock className="w-4 h-4 text-slate-500 absolute left-3.5 top-3" />
                    <input
                      type={showPassword ? 'text' : 'password'}
                      required
                      minLength={isRegister ? 8 : 1}
                      autoComplete={
                        isRegister ? 'new-password' : 'current-password'
                      }
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder={
                        isRegister ? 'At least 8 characters' : 'Your password'
                      }
                      className="w-full rounded-xl border border-white/10 bg-slate-900/80 pl-10 pr-11 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-indigo-400/70 focus:ring-2 focus:ring-indigo-500/20 focus:outline-none transition"
                    />
                    <button
                      type="button"
                      aria-label={
                        showPassword ? 'Hide password' : 'Show password'
                      }
                      onClick={() => setShowPassword((prev) => !prev)}
                      className="absolute right-3 top-2.5 text-slate-400 hover:text-white p-0.5 cursor-pointer transition"
                    >
                      {showPassword ? (
                        <EyeOff className="w-4 h-4" />
                      ) : (
                        <Eye className="w-4 h-4" />
                      )}
                    </button>
                  </div>
                </label>

                {/* Live password strength meter on Sign Up */}
                {isRegister && password.length > 0 && (
                  <div className="space-y-2 pt-0.5">
                    <div className="flex items-center gap-1.5">
                      {[1, 2, 3, 4].map((level) => (
                        <div
                          key={level}
                          className={`h-1 flex-1 rounded-full transition-colors ${
                            strength.score >= level
                              ? strength.barClass
                              : 'bg-slate-800'
                          }`}
                        />
                      ))}
                      <span
                        className={`text-[11px] font-medium pl-1 min-w-[44px] text-right ${strength.textClass}`}
                      >
                        {strength.label}
                      </span>
                    </div>

                    <div className="grid grid-cols-2 gap-1 text-[11px]">
                      {[
                        { ok: strength.checks.length, text: '8+ characters' },
                        { ok: strength.checks.mixed, text: 'Upper & lower case' },
                        { ok: strength.checks.number, text: 'One number' },
                        { ok: strength.checks.symbol, text: 'One symbol' },
                      ].map((item) => (
                        <span
                          key={item.text}
                          className={`inline-flex items-center gap-1 ${
                            item.ok ? 'text-emerald-300' : 'text-slate-500'
                          }`}
                        >
                          <Check className="w-3 h-3 shrink-0" />
                          <span>{item.text}</span>
                        </span>
                      ))}
                    </div>
                  </div>
                )}
                  {isLogin && (
                    <div className="text-right">
                      <button
                        type="button"
                        onClick={() => switchMode('forgot')}
                        className="text-xs font-medium text-indigo-300 transition hover:text-indigo-200 hover:underline"
                      >
                        Forgot password?
                      </button>
                    </div>
                  )}
                </div>
              )}

              {mode === 'reset' && (
                <>
                  <label className="block space-y-1.5">
                    <span className="text-xs font-medium text-slate-300">
                      New Password
                    </span>
                    <input
                      type="password"
                      required
                      minLength={8}
                      maxLength={128}
                      autoComplete="new-password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="At least 8 characters"
                      className="w-full rounded-xl border border-white/10 bg-slate-900/80 px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-indigo-400/70 focus:ring-2 focus:ring-indigo-500/20 focus:outline-none transition"
                    />
                  </label>
                  <label className="block space-y-1.5">
                    <span className="text-xs font-medium text-slate-300">
                      Confirm New Password
                    </span>
                    <input
                      type="password"
                      required
                      minLength={8}
                      maxLength={128}
                      autoComplete="new-password"
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      placeholder="Enter the new password again"
                      className="w-full rounded-xl border border-white/10 bg-slate-900/80 px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-indigo-400/70 focus:ring-2 focus:ring-indigo-500/20 focus:outline-none transition"
                    />
                  </label>
                </>
              )}

              {successMessage && (
                <div
                  role="status"
                  className="rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-3.5 py-2.5 text-xs text-emerald-200 leading-relaxed"
                >
                  {successMessage}
                </div>
              )}
              {error && (
                <div
                  role="alert"
                  className="rounded-xl border border-rose-500/35 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-200 leading-relaxed"
                >
                  {error}
                </div>
              )}

              <button
                type="submit"
                disabled={loading}
                className="group w-full rounded-xl py-2.5 px-4 text-sm font-medium text-white inline-flex items-center justify-center gap-2 disabled:opacity-60 cursor-pointer shadow-lg shadow-indigo-950/60 hover:brightness-110 transition"
                style={{
                  background:
                    'linear-gradient(135deg, #4f46e5 0%, #6366f1 55%, #7c3aed 100%)',
                }}
              >
                {loading ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <>
                    <span>
                      {mode === 'forgot'
                        ? 'Send Reset Link'
                        : mode === 'reset'
                          ? 'Set New Password'
                          : isRegister
                            ? 'Create Account'
                            : 'Sign In'}
                    </span>
                    <ArrowRight className="w-4 h-4 transition-transform group-hover:translate-x-0.5" />
                  </>
                )}
              </button>
            </form>

            {/* Footer switch link */}
            {mode === 'register' || mode === 'login' ? (
              <p className="text-center text-xs text-slate-400">
                {isRegister
                  ? 'Already have an account? '
                  : 'New to BrainSpace AI? '}
                <button
                  type="button"
                  onClick={() => switchMode(isRegister ? 'login' : 'register')}
                  className="font-medium text-indigo-300 hover:text-indigo-200 underline-offset-4 hover:underline cursor-pointer transition"
                >
                  {isRegister ? 'Sign in' : 'Create one'}
                </button>
              </p>
            ) : (
              <p className="text-center text-xs text-slate-400">
                Remember your password?{' '}
                <button
                  type="button"
                  onClick={() => {
                    setResetToken('')
                    switchMode('login')
                  }}
                  className="font-medium text-indigo-300 hover:text-indigo-200 underline-offset-4 hover:underline cursor-pointer transition"
                >
                  Back to Sign In
                </button>
              </p>
            )}
          </div>
        </section>
      </div>
    </div>
  )
}
