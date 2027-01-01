import { useState } from 'react'
import {
  AlertCircle,
  CheckCircle2,
  Download,
  KeyRound,
  LogOut,
  RefreshCw,
  Shield,
  SlidersHorizontal,
  Sparkles,
  Upload,
  User,
} from 'lucide-react'
import { DEFAULT_USER_PREFS } from '../lib/userPrefs'

function percentage(done, total) {
  if (!total || total <= 0) return 0
  return Math.min(100, Math.round((done / total) * 100))
}

function StatusMessage({ status }) {
  if (!status) return null
  const isError = status.type === 'error'
  const isWarning = status.type === 'warning'
  const color = isError
    ? 'text-rose-300'
    : isWarning
      ? 'text-amber-300'
      : 'text-emerald-300'
  const Icon = isError ? AlertCircle : CheckCircle2

  return (
    <p className={`flex items-center gap-1.5 text-xs ${color}`} role="status">
      <Icon className="h-3.5 w-3.5 shrink-0" />
      {status.text}
    </p>
  )
}

export default function SettingsPanel({
  user,
  prefs = DEFAULT_USER_PREFS,
  onPrefsChange,
  notesIndexed = 0,
  notesTotal = 0,
  chunksIndexed = 0,
  chunksTotal = 0,
  chatSessions = 0,
  indexBusy = false,
  onReindexMissing,
  onRebuildIndex,
  onExportBackup,
  onImportBackup,
  importingBackup = false,
  importStatus,
  reindexStatus,
  overwriteImport = false,
  onToggleOverwrite,
  backendStatus,
  backendInfo,
  onTestConnection,
  onChangePassword,
  onDeleteAccount,
  onLogout,
}) {
  const [displayName, setDisplayName] = useState(prefs.displayName || '')
  const [currentPassword, setCurrentPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [passwordBusy, setPasswordBusy] = useState(false)
  const [passwordStatus, setPasswordStatus] = useState(null)
  const [deletePassword, setDeletePassword] = useState('')
  const [deleteConfirmation, setDeleteConfirmation] = useState('')
  const [deleteBusy, setDeleteBusy] = useState(false)
  const [deleteError, setDeleteError] = useState('')
  const updatePref = (key, value) => {
    onPrefsChange?.({ ...prefs, [key]: value })
  }

  const handleSaveProfile = (event) => {
    event.preventDefault()
    onPrefsChange?.({ ...prefs, displayName: displayName.trim() })
  }

  const handlePasswordSubmit = async (event) => {
    event.preventDefault()
    setPasswordStatus(null)
    if (newPassword.length < 8) {
      setPasswordStatus({
        type: 'error',
        text: 'New password must be at least 8 characters.',
      })
      return
    }
    if (newPassword !== confirmPassword) {
      setPasswordStatus({
        type: 'error',
        text: 'New passwords do not match.',
      })
      return
    }
    if (!onChangePassword) {
      throw new Error('Password update is unavailable.')
    }

    setPasswordBusy(true)
    try {
      await onChangePassword({ currentPassword, newPassword })
      setCurrentPassword('')
      setNewPassword('')
      setConfirmPassword('')
      setPasswordStatus({
        type: 'success',
        text: 'Password updated. Other active sessions have been signed out.',
      })
    } catch (error) {
      setPasswordStatus({
        type: 'error',
        text: error?.message || 'Could not update password.',
      })
    } finally {
      setPasswordBusy(false)
    }
  }

  const handleDeleteSubmit = async (event) => {
    event.preventDefault()
    setDeleteError('')
    if (deleteConfirmation !== 'DELETE') {
      setDeleteError('Type DELETE in all caps to confirm permanent deletion.')
      return
    }
    if (!deletePassword) {
      setDeleteError('Enter your password to confirm deletion.')
      return
    }
    if (!onDeleteAccount) {
      throw new Error('Account deletion is unavailable.')
    }

    setDeleteBusy(true)
    try {
      await onDeleteAccount(deletePassword)
    } catch (error) {
      setDeleteError(error?.message || 'Could not delete account.')
      setDeleteBusy(false)
    }
  }

  const notesPercentage = percentage(notesIndexed, notesTotal)
  const chunksPercentage = percentage(chunksIndexed, chunksTotal)
  const initial = (prefs.displayName || user?.email || 'U')
    .trim()
    .charAt(0)
    .toUpperCase()

  return (
    <div className="max-w-4xl space-y-6">
      <section className="rounded-2xl border border-slate-800 bg-slate-900/60 p-6">
        <div className="mb-5 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="flex h-11 w-11 items-center justify-center rounded-xl border border-indigo-500/30 bg-indigo-500/20 text-lg font-semibold text-indigo-300">
              {initial}
            </div>
            <div>
              <h3 className="flex items-center gap-2 text-base font-semibold text-white">
                <User className="h-4 w-4 text-indigo-400" />
                Profile &amp; Account
              </h3>
              <p className="text-xs text-slate-400">{user?.email}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onLogout}
            className="inline-flex items-center gap-2 rounded-lg border border-slate-700 bg-slate-800/80 px-3.5 py-2 text-sm text-slate-200 transition hover:bg-slate-700"
          >
            <LogOut className="h-4 w-4" />
            Sign Out
          </button>
        </div>

        <form onSubmit={handleSaveProfile} className="grid gap-4 sm:grid-cols-2">
          <label className="block text-xs font-medium text-slate-400">
            Display Name
            <input
              type="text"
              maxLength={80}
              value={displayName}
              onChange={(event) => setDisplayName(event.target.value)}
              placeholder="How your name appears in the sidebar"
              className="mt-1.5 w-full rounded-lg border border-slate-700 bg-slate-950/70 px-3 py-2 text-sm text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
            />
          </label>
          <label className="block text-xs font-medium text-slate-400">
            Email Address
            <input
              type="email"
              value={user?.email || ''}
              disabled
              className="mt-1.5 w-full cursor-not-allowed rounded-lg border border-slate-800 bg-slate-950/40 px-3 py-2 text-sm text-slate-400"
            />
          </label>
          <div className="sm:col-span-2">
            <button
              type="submit"
              className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white transition hover:bg-indigo-500"
            >
              Save Profile
            </button>
          </div>
        </form>

        <div className="mt-5 border-t border-slate-800 pt-4">
          <div className="mb-3 flex items-center justify-between gap-3">
            <div>
              <p className="text-sm font-medium text-white">Backend Connection</p>
              <p className="text-xs text-slate-400">
                {backendStatus === 'online'
                  ? `${backendInfo?.service || 'Backend'} is connected.`
                  : backendStatus === 'offline'
                    ? 'The backend is currently unavailable.'
                    : 'Checking backend connection.'}
              </p>
            </div>
            <button
              type="button"
              onClick={onTestConnection}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 px-3 py-2 text-xs text-slate-200 transition hover:bg-slate-800"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Test Connection
            </button>
          </div>
          {backendInfo && (
            <p className="text-xs text-slate-400">
              {backendInfo.ai_enabled
                ? `AI: ${backendInfo.ai_model} · Embeddings: ${backendInfo.embed_model}`
                : 'Keyword fallback is active.'}
            </p>
          )}
        </div>
      </section>

      <section className="rounded-2xl border border-slate-800 bg-slate-900/60 p-6">
        <div className="mb-5 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="flex items-center gap-2 text-base font-semibold text-white">
              <SlidersHorizontal className="h-4 w-4 text-indigo-400" />
              Workspace Preferences
            </h3>
            <p className="mt-0.5 text-xs text-slate-400">
              Defaults are saved in this browser for your account.
            </p>
          </div>
          <button
            type="button"
            onClick={() =>
              onPrefsChange?.({
                ...DEFAULT_USER_PREFS,
                displayName: prefs.displayName || '',
              })
            }
            className="text-xs text-slate-400 transition hover:text-white"
          >
            Reset Defaults
          </button>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <label className="block text-xs font-medium text-slate-400">
            Default Notes Sort
            <select
              value={prefs.defaultNoteSort}
              onChange={(event) =>
                updatePref('defaultNoteSort', event.target.value)
              }
              className="mt-1.5 w-full rounded-lg border border-slate-700 bg-slate-950/70 px-3 py-2 text-sm text-white focus:border-indigo-500 focus:outline-none"
            >
              <option value="updated">Recently Updated</option>
              <option value="created">Newest First</option>
              <option value="title">Title (A–Z)</option>
            </select>
          </label>
          <label className="block text-xs font-medium text-slate-400">
            Default Note Editor Mode
            <select
              value={prefs.defaultEditorMode}
              onChange={(event) =>
                updatePref('defaultEditorMode', event.target.value)
              }
              className="mt-1.5 w-full rounded-lg border border-slate-700 bg-slate-950/70 px-3 py-2 text-sm text-white focus:border-indigo-500 focus:outline-none"
            >
              <option value="write">Write (Markdown)</option>
              <option value="preview">Preview</option>
            </select>
          </label>
          <label className="block text-xs font-medium text-slate-400">
            Default AI Assistant Scope
            <select
              value={prefs.defaultChatScope}
              onChange={(event) =>
                updatePref('defaultChatScope', event.target.value)
              }
              className="mt-1.5 w-full rounded-lg border border-slate-700 bg-slate-950/70 px-3 py-2 text-sm text-white focus:border-indigo-500 focus:outline-none"
            >
              <option value="all">All Knowledge</option>
              <option value="notes">Notes Only</option>
              <option value="documents">Documents Only</option>
            </select>
          </label>
          <label className="block text-xs font-medium text-slate-400">
            Default Study Mode
            <select
              value={prefs.defaultStudyMode}
              onChange={(event) =>
                updatePref('defaultStudyMode', event.target.value)
              }
              className="mt-1.5 w-full rounded-lg border border-slate-700 bg-slate-950/70 px-3 py-2 text-sm text-white focus:border-indigo-500 focus:outline-none"
            >
              <option value="flashcards">Flashcards</option>
              <option value="quiz">Multiple-Choice Quiz</option>
            </select>
          </label>
          <label className="flex cursor-pointer items-center gap-2.5 pt-1 text-sm text-slate-300 sm:col-span-2">
            <input
              type="checkbox"
              checked={Boolean(prefs.confirmBeforeDelete)}
              onChange={(event) =>
                updatePref('confirmBeforeDelete', event.target.checked)
              }
              className="h-4 w-4 rounded border-slate-700 bg-slate-950 text-indigo-600 focus:ring-indigo-500"
            />
            Ask for confirmation before deleting notes or documents
          </label>
        </div>
      </section>

      <section className="rounded-2xl border border-slate-800 bg-slate-900/60 p-6">
        <div className="mb-4">
          <h3 className="flex items-center gap-2 text-base font-semibold text-white">
            <Sparkles className="h-4 w-4 text-emerald-400" />
            Search Index &amp; Backup
          </h3>
          <p className="mt-1 text-xs text-slate-400">
            Notes and uploaded documents are indexed automatically. Export a JSON
            copy to back up your workspace.
          </p>
        </div>

        <div className="mb-5 grid gap-4 sm:grid-cols-2">
          {[
            ['Notes Indexed', notesIndexed, notesTotal, notesPercentage],
            [
              'Document Passages Indexed',
              chunksIndexed,
              chunksTotal,
              chunksPercentage,
            ],
          ].map(([label, done, total, percent]) => (
            <div
              key={label}
              className="rounded-xl border border-slate-800 bg-slate-950/50 p-3.5"
            >
              <div className="mb-2 flex justify-between text-xs">
                <span className="text-slate-400">{label}</span>
                <span className="font-medium text-slate-200">
                  {done} / {total} ({percent}%)
                </span>
              </div>
              <div className="h-1.5 overflow-hidden rounded-full bg-slate-800">
                <div
                  className="h-full rounded-full bg-indigo-500 transition-all"
                  style={{ width: `${percent}%` }}
                />
              </div>
            </div>
          ))}
        </div>

        <p className="mb-4 text-xs text-slate-500">
          Active chat threads: <span className="text-slate-300">{chatSessions}</span>
        </p>
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            disabled={indexBusy}
            onClick={onReindexMissing}
            className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white transition hover:bg-indigo-500 disabled:opacity-50"
          >
            <RefreshCw className={`h-4 w-4 ${indexBusy ? 'animate-spin' : ''}`} />
            Update Search Index
          </button>
          <button
            type="button"
            disabled={indexBusy}
            onClick={onRebuildIndex}
            className="rounded-lg border border-slate-700 bg-slate-800/80 px-4 py-2 text-sm text-slate-200 transition hover:bg-slate-700 disabled:opacity-50"
          >
            Rebuild Full Index
          </button>
          <button
            type="button"
            onClick={onExportBackup}
            className="inline-flex items-center gap-2 rounded-lg border border-slate-700 bg-slate-800/80 px-4 py-2 text-sm text-slate-200 transition hover:bg-slate-700"
          >
            <Download className="h-4 w-4" />
            Export Backup (JSON)
          </button>
          <label
            className={`inline-flex cursor-pointer items-center gap-2 rounded-lg border border-slate-700 bg-slate-800/80 px-4 py-2 text-sm text-slate-200 transition hover:bg-slate-700 ${
              importingBackup ? 'pointer-events-none opacity-50' : ''
            }`}
          >
            <Upload className="h-4 w-4" />
            {importingBackup ? 'Importing...' : 'Import Backup (JSON)'}
            <input
              type="file"
              accept=".json,application/json"
              className="hidden"
              disabled={importingBackup}
              onChange={onImportBackup}
            />
          </label>
          <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-slate-400">
            <input
              type="checkbox"
              checked={overwriteImport}
              onChange={(event) => onToggleOverwrite?.(event.target.checked)}
              className="h-3.5 w-3.5 rounded border-slate-700 bg-slate-950 text-indigo-600"
            />
            Overwrite matching titles
          </label>
        </div>
        <div className="mt-3 space-y-2">
          <StatusMessage status={reindexStatus} />
          <StatusMessage status={importStatus} />
        </div>
      </section>

      <section className="space-y-6 rounded-2xl border border-slate-800 bg-slate-900/60 p-6">
        <div>
          <h3 className="flex items-center gap-2 text-base font-semibold text-white">
            <Shield className="h-4 w-4 text-indigo-400" />
            Security
          </h3>
          <p className="mt-0.5 text-xs text-slate-400">
            Changing your password invalidates previously issued sessions.
          </p>
        </div>

        <form onSubmit={handlePasswordSubmit} className="grid gap-4 sm:grid-cols-3">
          <label className="block text-xs font-medium text-slate-400">
            Current Password
            <input
              type="password"
              required
              autoComplete="current-password"
              value={currentPassword}
              onChange={(event) => setCurrentPassword(event.target.value)}
              className="mt-1.5 w-full rounded-lg border border-slate-700 bg-slate-950/70 px-3 py-2 text-sm text-white focus:border-indigo-500 focus:outline-none"
            />
          </label>
          <label className="block text-xs font-medium text-slate-400">
            New Password
            <input
              type="password"
              required
              minLength={8}
              autoComplete="new-password"
              value={newPassword}
              onChange={(event) => setNewPassword(event.target.value)}
              className="mt-1.5 w-full rounded-lg border border-slate-700 bg-slate-950/70 px-3 py-2 text-sm text-white focus:border-indigo-500 focus:outline-none"
            />
          </label>
          <label className="block text-xs font-medium text-slate-400">
            Confirm New Password
            <input
              type="password"
              required
              minLength={8}
              autoComplete="new-password"
              value={confirmPassword}
              onChange={(event) => setConfirmPassword(event.target.value)}
              className="mt-1.5 w-full rounded-lg border border-slate-700 bg-slate-950/70 px-3 py-2 text-sm text-white focus:border-indigo-500 focus:outline-none"
            />
          </label>
          <div className="flex flex-wrap items-center gap-3 sm:col-span-3">
            <button
              type="submit"
              disabled={passwordBusy}
              className="inline-flex items-center gap-2 rounded-lg border border-slate-700 bg-slate-800 px-4 py-2 text-sm font-medium text-white transition hover:bg-slate-700 disabled:opacity-50"
            >
              <KeyRound className="h-4 w-4" />
              {passwordBusy ? 'Updating...' : 'Change Password'}
            </button>
            <StatusMessage status={passwordStatus} />
          </div>
        </form>

        <div className="border-t border-slate-800 pt-5">
          <h4 className="text-sm font-semibold text-rose-400">Delete Account</h4>
          <p className="mt-0.5 text-xs text-slate-400">
            Permanently deletes your account, notes, documents, and chat history.
          </p>
          <form
            onSubmit={handleDeleteSubmit}
            className="mt-4 flex flex-wrap items-end gap-3 rounded-xl border border-rose-500/30 bg-rose-950/20 p-4"
          >
            <label className="min-w-[220px] flex-1 text-xs font-medium text-rose-300">
              Confirm with your password
              <input
                type="password"
                required
                autoComplete="current-password"
                value={deletePassword}
                onChange={(event) => setDeletePassword(event.target.value)}
                className="mt-1.5 w-full rounded-lg border border-rose-500/40 bg-slate-950/80 px-3 py-2 text-sm text-white focus:border-rose-400 focus:outline-none"
              />
            </label>
            <label className="min-w-[160px] flex-1 text-xs font-medium text-rose-300">
              Type DELETE to confirm
              <input
                type="text"
                required
                value={deleteConfirmation}
                onChange={(event) => setDeleteConfirmation(event.target.value)}
                className="mt-1.5 w-full rounded-lg border border-rose-500/40 bg-slate-950/80 px-3 py-2 text-sm text-white focus:border-rose-400 focus:outline-none"
              />
            </label>
            <button
              type="submit"
              disabled={deleteBusy}
              className="rounded-lg bg-rose-600 px-4 py-2 text-sm font-medium text-white transition hover:bg-rose-500 disabled:opacity-50"
            >
              {deleteBusy ? 'Deleting...' : 'Delete Account'}
            </button>
            {deleteError && (
              <p className="flex w-full items-center gap-1.5 text-xs text-rose-400">
                <AlertCircle className="h-3.5 w-3.5" />
                {deleteError}
              </p>
            )}
          </form>
        </div>
      </section>
    </div>
  )
}
