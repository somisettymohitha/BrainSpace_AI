export const DEFAULT_USER_PREFS = {
  displayName: '',
  defaultNoteSort: 'updated',
  defaultEditorMode: 'write',
  defaultChatScope: 'all',
  defaultStudyMode: 'flashcards',
  confirmBeforeDelete: true,
}

const prefsStorageKey = (user) =>
  `brainspace_prefs_${user?.id ?? user?.email ?? 'default'}`

export function loadUserPrefs(user) {
  try {
    const raw = localStorage.getItem(prefsStorageKey(user))
    if (!raw) return { ...DEFAULT_USER_PREFS }
    return { ...DEFAULT_USER_PREFS, ...JSON.parse(raw) }
  } catch (error) {
    console.warn('Could not load workspace preferences.', error)
    return { ...DEFAULT_USER_PREFS }
  }
}

export function saveUserPrefs(user, prefs) {
  try {
    localStorage.setItem(prefsStorageKey(user), JSON.stringify(prefs))
  } catch (error) {
    console.warn('Could not save workspace preferences.', error)
  }
}
