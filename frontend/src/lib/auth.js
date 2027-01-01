const LEGACY_TOKEN_KEY = 'brainspace_token'
const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL || '').replace(/\/+$/, '')

export function apiUrl(path) {
  if (!path) return API_BASE_URL
  if (/^https?:\/\//i.test(path)) return path
  const normalized = path.startsWith('/') ? path : `/${path}`
  return `${API_BASE_URL}${normalized}`
}

export function clearLegacyToken() {
  try {
    localStorage.removeItem(LEGACY_TOKEN_KEY)
  } catch (error) {
    console.warn('Could not clear the legacy authentication token.', error)
  }
}

export async function logoutRequest() {
  clearLegacyToken()
  try {
    const response = await fetch(apiUrl('/api/auth/logout'), {
      method: 'POST',
      credentials: 'include',
      headers: { 'X-Requested-With': 'BrainSpace' },
    })
    if (!response.ok) {
      console.warn('The server could not clear the authentication cookie.')
    }
  } catch (error) {
    console.warn('Could not reach the server to clear the authentication cookie.', error)
  }
}

export async function authFetch(url, options = {}) {
  const headers = new Headers(options.headers || {})
  headers.set('X-Requested-With', 'BrainSpace')

  const response = await fetch(apiUrl(url), {
    ...options,
    headers,
    credentials: 'include',
  })

  const isAuthRoute = String(url).startsWith('/api/auth/')
  if (response.status === 401 && !isAuthRoute) {
    clearLegacyToken()
    window.dispatchEvent(new Event('brainspace:unauthorized'))
  }
  return response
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

export async function changePasswordRequest({
  currentPassword,
  newPassword,
}) {
  const response = await authFetch('/api/auth/change-password', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      current_password: currentPassword,
      new_password: newPassword,
    }),
  })
  const data = await readResponseData(response)
  if (!response.ok) {
    throw new Error(data.detail || 'Could not update password.')
  }
  return data
}

export async function deleteAccountRequest(password) {
  const response = await authFetch('/api/auth/account', {
    method: 'DELETE',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password }),
  })
  const data = await readResponseData(response)
  if (!response.ok) {
    throw new Error(data.detail || 'Could not delete account.')
  }
  clearLegacyToken()
  return data
}
