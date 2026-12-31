/**
 * Pure presentation & smart-search utilities for the MyMind-inspired Memory Stream
 * (web/components/memory-cards/card-utils.ts)
 */
import {
  inferMediaType,
  stripMarkdownPreview,
  type MemoryBlock,
} from '../MemoryCardPreviewModal.tsx'

export type SpecimenVariant = 'composite' | 'media-bleed' | 'media-note' | 'quote' | 'paper'

export interface DisplayTextParts {
  displayTitle: string
  displayBody: string
  isQuoteNote: boolean
}

function normalizeLineCompare(s: string): string {
  return String(s || '')
    .replace(/^#{1,6}\s+/, '')
    .replace(/^>\s*/, '')
    .replace(/[*_`~]/g, '')
    .replace(/[…\.]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase()
}

/**
 * Cleanly separates a card's title from its body excerpt so a title is NEVER printed twice
 * (e.g. when a single-line note or `# Heading` document has its first line duplicated in `title` and `bodyPreview`).
 */
export function splitDisplayTitleAndExcerpt(block: MemoryBlock): DisplayTextParts {
  const rawTitle = String(block.title || '').replace(/&#32;|&nbsp;/gi, ' ').trim()
  const rawText = stripMarkdownPreview(block.bodyPreview || block.body || '')
    .replace(/&#32;|&nbsp;/gi, ' ')
    .trim()

  const lines = rawText
    .split(/\r?\n/)
    .map(l => l.trim())
    .filter(Boolean)

  if (!rawText) {
    return {
      displayTitle: '',
      displayBody: rawTitle,
      isQuoteNote: rawTitle.length > 0 && rawTitle.length <= 88,
    }
  }

  // Strip leading line if it duplicates the title (exact match or truncated prefix)
  let bodyLines = lines
  if (rawTitle && lines.length > 0) {
    const normTitle = normalizeLineCompare(rawTitle)
    const normFirst = normalizeLineCompare(lines[0])
    if (
      normTitle
      && (normFirst === normTitle
        || normFirst.startsWith(normTitle)
        || (normTitle.length >= 4 && normTitle.startsWith(normFirst)))
    ) {
      bodyLines = lines.slice(1)
    }
  }

  const remainingBody = bodyLines.join('\n').trim()

  // Single-line thought (nothing left after stripping the title line) -> render as clean quote/note without bold h3
  if (!remainingBody) {
    return {
      displayTitle: '',
      displayBody: rawText,
      isQuoteNote: rawText.length <= 88,
    }
  }

  // Short casual note without a distinct long-form structure -> avoid repeating an auto-derived title
  const rawBodyStr = String(block.body || block.bodyPreview || '').trim()
  const hasExplicitHeading = /^#\s+\S/.test(rawBodyStr)
  if (block.blockKind === 'note' && !hasExplicitHeading && rawText.length <= 140) {
    return {
      displayTitle: '',
      displayBody: rawText,
      isQuoteNote: rawText.length <= 88,
    }
  }

  return {
    displayTitle: rawTitle,
    displayBody: remainingBody,
    isQuoteNote: false,
  }
}

function isPlaceholderMediaTitle(title: string): boolean {
  const t = String(title || '').trim()
  if (!t) return true
  if (/^\[(图片|视频|音频|附件)\]$/.test(t)) return true
  if (/^(?:paste|img|image|screenshot|snip|capture)[-_0-9a-z]*$/i.test(t)) return true
  return false
}

export function detectSpecimenVariant(block: MemoryBlock): SpecimenVariant {
  if (block.blockKind === 'composite') return 'composite'
  const media = block.media || []
  const hasVisualMedia = media.some(m => {
    const kind = inferMediaType(m)
    return kind === 'image' || kind === 'video'
  })
  if (hasVisualMedia) {
    const { displayTitle, displayBody } = splitDisplayTitleAndExcerpt(block)
    const cleanTitle = isPlaceholderMediaTitle(displayTitle) ? '' : displayTitle
    const cleanBody = isPlaceholderMediaTitle(displayBody) ? '' : displayBody
    return (cleanTitle || cleanBody) ? 'media-note' : 'media-bleed'
  }
  if (media.length > 0) return 'media-note'

  const { displayTitle, displayBody, isQuoteNote } = splitDisplayTitleAndExcerpt(block)
  if (!displayTitle && (isQuoteNote || displayBody.length <= 160)) return 'quote'
  return 'paper'
}

/**
 * Matches MyMind-style semantic keyword shortcuts in the frameless `努力回想……` hero search
 * (e.g. typing `图片`, `视频`, `音频`, `组合`, or `#tag` alongside normal full-text search).
 */
export function matchesSmartMediaKeyword(block: MemoryBlock, query: string): boolean {
  const q = query.trim().toLowerCase()
  if (!q) return true
  if (q === '图片' || q === '图' || q === 'image' || q === 'images' || q === 'photo') {
    return (block.media || []).some(m => inferMediaType(m) === 'image')
  }
  if (q === '视频' || q === 'video' || q === 'videos') {
    return (block.media || []).some(m => inferMediaType(m) === 'video')
  }
  if (q === '音频' || q === '录音' || q === 'audio') {
    return (block.media || []).some(m => inferMediaType(m) === 'audio')
  }
  if (q === '组合' || q === '组合卡' || q === 'composite') {
    return block.blockKind === 'composite'
  }
  return false
}

export function isPureMediaKeyword(query: string): boolean {
  const q = query.trim().toLowerCase()
  return ['图片', '图', 'image', 'images', 'photo', '视频', 'video', 'videos', '音频', '录音', 'audio', '组合', '组合卡', 'composite'].includes(q)
}

/** Deterministic Fisher-Yates shuffle for MyMind-inspired `意外发现` (Serendipity) view. */
export function deterministicShuffle<T>(items: T[], seed: number): T[] {
  const arr = [...items]
  let s = (seed || 1) >>> 0
  const nextRand = () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 0x100000000
  }
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(nextRand() * (i + 1))
    const tmp = arr[i]
    arr[i] = arr[j]
    arr[j] = tmp
  }
  return arr
}
