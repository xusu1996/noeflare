const PINNED_KEY = 'noeflare.pinned.sessions.v1'

export function loadPinned() {
  try {
    const raw = JSON.parse(localStorage.getItem(PINNED_KEY) || '[]')
    return Array.isArray(raw) ? raw : []
  } catch {
    return []
  }
}

export function savePinned(list) {
  try { localStorage.setItem(PINNED_KEY, JSON.stringify(list)) } catch {}
}
