/**
 * Shared Raw Materials ("原料库") & Works Library Filtering, Formatting & Highlighting Utilities (web/corpus-utils.js)
 *
 * Used by both `CorpusDrawer.jsx` (right-side drawer) and `GalleryView.jsx`
 * (full-screen raw materials & works library) to eliminate duplicate formatting and filter logic.
 */

const AUDIO_EXT_RE = /\.(mp3|wav|m4a|flac|aac|ogg|opus)$/i
const IMAGE_EXT_RE = /\.(png|jpg|jpeg|webp|gif|svg|avif|bmp)$/i
const VIDEO_EXT_RE = /\.(mp4|mov|webm|m4v|mkv)$/i

export const WORK_CATEGORIES = [
  ['all', '全部'],
  ['article', '文章'],
  ['image_text', '图文'],
  ['video', '视频'],
  ['short_post', '短文'],
  ['series', '系列'],
]

export function workCategoryOf(kind) {
  if (kind === 'script' || kind === 'video') return 'video'
  if (kind === 'image_text') return 'image_text'
  if (kind === 'short_post') return 'short_post'
  return 'article'
}

export function workCategoryLabel(kind) {
  const cat = workCategoryOf(kind)
  return ({
    article: '文章',
    image_text: '图文',
    video: '视频',
    short_post: '短文',
  })[cat] || '文章'
}

export const CORPUS_MEDIA_TYPES = [
  ['all', '全部'],
  ['text', '语料'],
  ['image', '图料'],
  ['video', '视频'],
  ['audio', '音频'],
  ['other', '其他'],
]

export function getCorpusMediaType(q) {
  const t = q?.mediaType
  if (t === 'image' || t === 'video' || t === 'audio' || t === 'other' || t === 'text') return t
  const mime = String(q?.media?.mime || '').toLowerCase()
  if (mime.startsWith('video/')) return 'video'
  if (mime.startsWith('image/')) return 'image'
  if (mime.startsWith('audio/')) return 'audio'
  const cand = String(q?.media?.relPath || q?.media?.fileName || q?.media?.externalUrl || '').split(/[?#]/)[0]
  if (cand) {
    if (AUDIO_EXT_RE.test(cand)) return 'audio'
    if (IMAGE_EXT_RE.test(cand)) return 'image'
    if (VIDEO_EXT_RE.test(cand)) return 'video'
    if (/\.[a-z0-9][a-z0-9._-]{0,15}$/i.test(cand) && (q?.media?.relPath || q?.media?.fileName)) return 'other'
  }
  if (q?.media?.relPath) return 'other'
  return 'text'
}

export function corpusMediaLabel(type) {
  if (type === 'image') return '图料'
  if (type === 'video') return '视频'
  if (type === 'audio') return '音频'
  if (type === 'other') return '其他'
  return '语料'
}

export function corpusFileExtBadge(q) {
  const cand = String(q?.media?.fileName || q?.media?.relPath || q?.media?.externalUrl || '').split(/[?#]/)[0]
  const m = cand.match(/\.([a-z0-9]{1,8})$/i)
  if (m) return m[1].toUpperCase()
  const mime = String(q?.media?.mime || '').toLowerCase()
  if (mime.includes('pdf')) return 'PDF'
  if (mime.includes('html')) return 'HTML'
  if (mime.includes('json')) return 'JSON'
  if (mime.includes('markdown')) return 'MD'
  if (mime.includes('audio')) return 'AUDIO'
  return 'FILE'
}

export const CORPUS_FILTERS = {
  '全部': () => true,
  '语料': q => getCorpusMediaType(q) === 'text',
  '图料': q => getCorpusMediaType(q) === 'image',
  '视频': q => getCorpusMediaType(q) === 'video',
  '音频': q => getCorpusMediaType(q) === 'audio',
  '其他': q => getCorpusMediaType(q) === 'other',
  '有备注': q => !!q.note?.trim(),
}

export const CORPUS_FIELDS = [
  'text', 'context', 'source', 'sourceType',
  'originApp', 'originBundleID', 'originTitle', 'originUrl',
  'createdAt', 'form', 'topic', 'tags',
  'mediaType', 'media',
]

export function formatDuration(sec) {
  const n = Number(sec)
  if (!Number.isFinite(n) || n <= 0) return ''
  const total = Math.round(n)
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  const pad = v => String(v).padStart(2, '0')
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`
}

/**
 * Normalize corpus tags: accepts string[] or comma/whitespace-separated string.
 * Trims each tag, strips leading `#`, and deduplicates preserving order.
 */
export function normalizeCorpusTags(input) {
  const isArr = Array.isArray(input)
  const raw = isArr
    ? input
    : typeof input === 'string'
      ? input.split(/[,，、\s]+/)
      : []
  const seen = new Set()
  const out = []
  for (const entry of raw) {
    if (typeof entry !== 'string') continue
    const parts = isArr ? entry.split(/[,，]+/) : [entry]
    for (const part of parts) {
      const clean = part.trim().replace(/^#+/, '').trim()
      if (!clean || seen.has(clean)) continue
      seen.add(clean)
      out.push(clean)
    }
  }
  return out
}

/**
 * Extract normalized tags list for a corpus item.
 * Prefers `q.tags` when it is an array, falling back to `[q.topic]`.
 */
export function getCorpusTags(q) {
  if (!q) return []
  if (Array.isArray(q.tags)) return normalizeCorpusTags(q.tags)
  return q.topic ? normalizeCorpusTags([q.topic]) : []
}

const zeroPad = n => String(n).padStart(2, '0')
const asDate = q => new Date(Number(q?.createdAt) || 0)

export function formatCorpusTime(q) {
  const dt = asDate(q)
  return `${zeroPad(dt.getHours())}:${zeroPad(dt.getMinutes())}`
}

export function formatCorpusDateGroup(ts) {
  const date = new Date(Number(ts) || 0)
  const today = new Date()
  const yesterday = new Date(today)
  yesterday.setDate(yesterday.getDate() - 1)
  const same = d => d.toDateString() === date.toDateString()
  const prefix = same(today)
    ? '今天 · '
    : same(yesterday)
      ? '昨天 · '
      : date.getFullYear() !== today.getFullYear()
        ? `${date.getFullYear()}年`
        : ''
  return `${prefix}${date.getMonth() + 1}月${date.getDate()}日`
}

export function formatCorpusOriginLabel(q) {
  if (!q) return '本地'
  if (q.source === '屏幕摘录' || q.source === '燃料捕捉' || q.source === '语料捕捉' || q.source === '原料捕捉') return '屏幕捕捉'
  return q.source || q.originApp || ({
    web: '网页',
    ai: 'AI 对话',
    image: '图料录入',
    video: '视频原料',
    audio: '音频原料',
    file: '本地文件',
    screen: '屏幕捕捉',
    manual: '手动录入',
  }[q.sourceType]) || '本地'
}

export function formatCorpusOriginFull(q) {
  const kindFallback = {
    screen: '屏幕捕捉',
    image: '图料录入',
    video: '视频原料',
    audio: '音频原料',
    file: '本地文件',
    web: '网页',
    ai: 'AI 对话',
    manual: '手动录入',
  }[q?.sourceType] || '本地原料'
  const rawSrc = q?.source === '屏幕摘录' || q?.source === '燃料捕捉' || q?.source === '语料捕捉' || q?.source === '原料捕捉'
    ? kindFallback
    : (q?.source?.trim() || q?.originApp?.trim() || kindFallback)
  const title = q?.originTitle?.trim() || ''
  if (!title || title.toLowerCase().startsWith(rawSrc.toLowerCase())) return title || rawSrc
  return `${rawSrc} · ${title}`
}

export function canJumpCorpusOrigin(q, isNative) {
  if (!q) return false
  const app = q.originBundleID || q.originApp || (
    !['image', 'video', 'audio', 'file'].includes(q.sourceType) &&
    !['燃料捕捉', '屏幕摘录', '语料捕捉', '原料捕捉', '手动录入', 'AI 对话', '网页阅读', '本地摘录', '文件夹自动收录'].includes(q.source) &&
    q.source
  )
  return !!(q.originUrl || (isNative && app))
}

/**
 * Split text into plain and highlighted segments for safe React rendering.
 */
export function splitHighlightSegments(value, term, isContext = false) {
  const content = String(value || '')
  if (!term) return [{ text: content, match: false }]
  const fragments = (isContext ? term.split(/\s*\[…\]\s*/) : [term]).filter(Boolean)
  const segments = []
  let left = content
  for (const s of fragments) {
    const pos = isContext
      ? left.indexOf(s)
      : left.toLowerCase().indexOf(s.toLowerCase())
    if (pos < 0) continue
    if (pos > 0) segments.push({ text: left.slice(0, pos), match: false })
    segments.push({ text: left.slice(pos, pos + s.length), match: true })
    left = left.slice(pos + s.length)
  }
  if (left) segments.push({ text: left, match: false })
  return segments.length ? segments : [{ text: content, match: false }]
}
