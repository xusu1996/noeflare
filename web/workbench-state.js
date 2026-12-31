const PINNED_KEY = 'susie.pinned.sessions.v1'
const LEGACY_PINNED_KEY = 'noeflare.pinned.sessions.v1'

export function loadPinned() {
  try {
    const raw = JSON.parse(localStorage.getItem(PINNED_KEY) || localStorage.getItem(LEGACY_PINNED_KEY) || '[]')
    return Array.isArray(raw) ? raw : []
  } catch {
    return []
  }
}

export function savePinned(list) {
  try {
    const json = JSON.stringify(list)
    localStorage.setItem(PINNED_KEY, json)
    localStorage.setItem(LEGACY_PINNED_KEY, json)
  } catch {}
}
