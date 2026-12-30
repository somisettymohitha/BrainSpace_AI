import { useState } from 'react'
import {
  AlertTriangle,
  Check,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Trash2,
  X,
} from 'lucide-react'
import { authFetch, clearLegacyToken } from '../lib/auth'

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

export default function AccountModal({ user, onClose, onAccountDeleted }) {
  const [currentPassword, setCurrentPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [showPasswords, setShowPasswords] = useState(false)
  const [pwLoading, setPwLoading] = useState(false)
  const [pwStatus, setPwStatus] = useState(null)

  const [deletePassword, setDeletePassword] = useState('')
  const [confirmText, setConfirmText] = useState('')
  const [delLoading, setDelLoading] = useState(false)
  const [delError, setDelError] = useState('')

  const handlePasswordChange = async (e) => {
    e.preventDefault()
    setPwLoading(true)
    setPwStatus(null)
    try {
      const res = await authFetch('/api/auth/change-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          current_password: currentPassword,
          new_password: newPassword,
        }),
      })
      const data = await readResponseData(res)
      if (!res.ok) throw new Error(data.detail || 'Could not update password.')
      setCurrentPassword('')
      setNewPassword('')
      setPwStatus({
        type: 'success',
        text: 'Password updated. Other active sessions have been signed out.',
      })
    } catch (err) {
      setPwStatus({
        type: 'error',
        text: err.message || 'Could not update password.',
      })
    } finally {
      setPwLoading(false)
    }
  }

  const handleDeleteAccount = async (e) => {
    e.preventDefault()
    if (confirmText !== 'DELETE') {
      setDelError('Type DELETE in all caps to confirm permanent deletion.')
      return
    }
    setDelLoading(true)
    setDelError('')
    try {
      const res = await authFetch('/api/auth/account', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: deletePassword }),
      })
      const data = await readResponseData(res)
      if (!res.ok) throw new Error(data.detail || 'Could not delete account.')
      clearLegacyToken()
      onAccountDeleted()
    } catch (err) {
      setDelError(err.message || 'Could not delete account.')
    } finally {
      setDelLoading(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="account-settings-title"
        className="w-full max-w-lg rounded-2xl border border-slate-800 bg-slate-950 text-slate-100 shadow-2xl overflow-hidden"
      >
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-800">
          <div>
            <h2
              id="account-settings-title"
              className="text-base font-semibold text-white"
            >
              Account Settings
            </h2>
            <p className="text-xs text-slate-400">
              {user?.name} · {user?.email}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close account settings"
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 space-y-6 max-h-[80vh] overflow-y-auto">
          <form onSubmit={handlePasswordChange} className="space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-sm font-medium text-white">
                <KeyRound className="w-4 h-4 text-indigo-400" />
                <span>Change Password</span>
              </div>
              <button
                type="button"
                onClick={() => setShowPasswords((prev) => !prev)}
                className="inline-flex items-center gap-1 text-xs text-slate-400 hover:text-white cursor-pointer"
              >
                {showPasswords ? (
                  <EyeOff className="w-3.5 h-3.5" />
                ) : (
                  <Eye className="w-3.5 h-3.5" />
                )}
                <span>{showPasswords ? 'Hide' : 'Show'}</span>
              </button>
            </div>

            <input
              type={showPasswords ? 'text' : 'password'}
              required
              autoComplete="current-password"
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              placeholder="Current password"
              className="w-full rounded-xl border border-slate-800 bg-slate-900 px-3.5 py-2 text-sm text-white focus:border-indigo-500/60 focus:outline-none"
            />
            <input
              type={showPasswords ? 'text' : 'password'}
              required
              minLength={8}
              autoComplete="new-password"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              placeholder="New password (at least 8 characters)"
              className="w-full rounded-xl border border-slate-800 bg-slate-900 px-3.5 py-2 text-sm text-white focus:border-indigo-500/60 focus:outline-none"
            />

            {pwStatus && (
              <p
                className={`flex items-center gap-1.5 text-xs ${
                  pwStatus.type === 'error'
                    ? 'text-rose-300'
                    : 'text-emerald-300'
                }`}
              >
                {pwStatus.type === 'success' && (
                  <Check className="w-3.5 h-3.5" />
                )}
                <span>{pwStatus.text}</span>
              </p>
            )}

            <button
              type="submit"
              disabled={pwLoading}
              className="rounded-xl bg-indigo-600 hover:bg-indigo-500 px-4 py-2 text-xs font-medium text-white inline-flex items-center gap-2 disabled:opacity-60 cursor-pointer"
            >
              {pwLoading && (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              )}
              <span>Update Password</span>
            </button>
          </form>

          <form
            onSubmit={handleDeleteAccount}
            className="space-y-3 rounded-xl border border-rose-500/30 bg-rose-500/5 p-4"
          >
            <div className="flex items-center gap-2 text-sm font-medium text-rose-300">
              <AlertTriangle className="w-4 h-4" />
              <span>Delete Account</span>
            </div>
            <p className="text-xs text-slate-300 leading-relaxed">
              Permanently deletes your account along with all saved notes,
              uploaded documents, vector embeddings, and chat threads. This
              cannot be undone.
            </p>
            <input
              type={showPasswords ? 'text' : 'password'}
              required
              autoComplete="current-password"
              value={deletePassword}
              onChange={(e) => setDeletePassword(e.target.value)}
              placeholder="Confirm your password"
              className="w-full rounded-xl border border-rose-500/30 bg-slate-950 px-3.5 py-2 text-sm text-white focus:border-rose-400 focus:outline-none"
            />
            <input
              type="text"
              required
              value={confirmText}
              onChange={(e) => setConfirmText(e.target.value)}
              placeholder="Type DELETE to confirm"
              className="w-full rounded-xl border border-rose-500/30 bg-slate-950 px-3.5 py-2 text-sm text-white focus:border-rose-400 focus:outline-none"
            />
            {delError && <p className="text-xs text-rose-300">{delError}</p>}
            <button
              type="submit"
              disabled={delLoading}
              className="rounded-xl bg-rose-600 hover:bg-rose-500 px-4 py-2 text-xs font-medium text-white inline-flex items-center gap-2 disabled:opacity-60 cursor-pointer"
            >
              {delLoading ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Trash2 className="w-3.5 h-3.5" />
              )}
              <span>Delete Account Permanently</span>
            </button>
          </form>
        </div>
      </div>
    </div>
  )
}
