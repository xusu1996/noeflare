/**
 * Platform detection & human-readable shortcut/OS label helpers for the renderer.
 */
export const platform = (typeof window !== 'undefined' && window.noeflareElectron?.platform) || 'darwin'
export const isMac = platform === 'darwin'
export const isWin = platform === 'win32'

export const fileManagerName = isMac ? 'Finder' : isWin ? '资源管理器' : '文件管理器'
export const fileManagerShort = isMac ? '访达' : isWin ? '资源管理器' : '文件夹'
export const keychainLabel = isMac ? '系统钥匙串加密' : isWin ? '系统 DPAPI 凭据加密' : '系统安全存储加密'

/**
 * Format a macOS-glyph shortcut string (e.g. "⇧⌘A", "⌥⇧S", "⌘\\") for the current OS.
 * On macOS it returns the glyph string unchanged; on Windows/Linux it expands to Ctrl+Alt+Shift+Key.
 */
export function fmtShortcut(macGlyph) {
  if (isMac || !macGlyph) return macGlyph || ''
  const s = String(macGlyph)
  const parts = []
  let rest = ''
  for (const ch of s) {
    if (ch === '⌃') parts.push('Ctrl')
    else if (ch === '⌥') parts.push('Alt')
    else if (ch === '⇧') parts.push('Shift')
    else if (ch === '⌘') parts.push('Ctrl')
    else rest += ch
  }
  if (rest) parts.push(rest)
  // Deduplicate in case both ⌃ and ⌘ appeared
  return [...new Set(parts)].join('+')
}
