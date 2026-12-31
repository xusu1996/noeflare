/**
 * Lightweight `@` Memory Mention Popover for TipTap Editor (web/components/EditorMemoryMention.tsx)
 *
 * Triggered when typing `@` at line start or after whitespace in `web/editor.js`.
 * Queries `memory.stream.search` as the canonical primary source (empty query returns latest blocks)
 * and falls back smoothly to local `d.corpus` only when `memory.stream.search` is unavailable.
 *
 * Strict invariants:
 * - Zero horizontal overflow (`minWidth: 0`, `overflowX: 'hidden'`, `boxSizing: 'border-box'`).
 * - Zero mechanical type badges (`随手记` / `长文` / `work` / `composite`).
 * - Deduplicates repeated title prefixes and duplicate legacy entries cleanly.
 * - Inserts pure plain text / clean Markdown ONLY — never `[@q-xxxx]` tokens.
 */
import React, { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { Brain, CornerDownLeft, Film, Image as ImageIcon, Layers, Loader2 } from 'lucide-react'
import { noe } from '../hearth.js'
import { desk as d } from '../services/desk.js'
import {
  inferMediaType,
  mediaDisplayName,
  resolveMemoryMediaUrl,
} from './MemoryCardPreviewModal.tsx'

export interface MemoryMentionItem {
  id: string
  title?: string
  text: string
  preview: string
  mediaCount?: number
  childrenCount?: number
  tags?: string[]
  thumbUrl?: string
  mediaKind?: 'image' | 'video' | 'audio' | 'other'
}

export interface EditorMemoryMentionPayload {
  top: number
  left: number
  anchorTop?: number
  query: string
  onSelect: (item: MemoryMentionItem) => void
}

interface MentionStoreState {
  open: boolean
  top: number
  left: number
  anchorTop: number
  query: string
  items: MemoryMentionItem[]
  loading: boolean
  activeIndex: number
  onSelect: (item: MemoryMentionItem) => void
}

const EMPTY_SELECT = () => {}

let state: MentionStoreState = {
  open: false,
  top: 0,
  left: 0,
  anchorTop: 0,
  query: '',
  items: [],
  loading: false,
  activeIndex: 0,
  onSelect: EMPTY_SELECT,
}

const listeners = new Set<() => void>()
function emit(): void {
  for (const fn of listeners) {
    try { fn() } catch {}
  }
}

const subscribe = (fn: () => void): (() => void) => {
  listeners.add(fn)
  return () => { listeners.delete(fn) }
}
const getSnapshot = (): MentionStoreState => state

/** Strip any legacy `[@q-xxxx]` citation tokens so inserted memory text is always 100% pure. */
function stripLegacyCiteTokens(raw: string): string {
  return String(raw || '')
    .replace(/\s*\[@q-[0-9a-z]{4,32}\]/gi, '')
    .replace(/&#32;|&nbsp;/gi, ' ')
    .trim()
}

function formatMediaMarkdown(media: any[]): string {
  const lines: string[] = []
  for (const m of media) {
    if (!m || typeof m !== 'object') continue
    const url = resolveMemoryMediaUrl(m)
    const kind = inferMediaType(m)
    const alt = mediaDisplayName(m).replace(/[\[\]\r\n]/g, ' ').trim() || '媒体附件'
    if (url && (kind === 'image' || kind === 'video')) {
      lines.push(`![${alt}](${url})`)
    } else if (url) {
      lines.push(`[${alt}](${url})`)
    }
  }
  return lines.join('\n\n')
}

function isRedundantMediaCaption(body: string, title: string | undefined, media: any[]): boolean {
  const norm = (s: string) => s.replace(/\.[^.\s]{1,6}$/, '').replace(/[\s·\-—:：,，.。!！?？]+/g, '').toLowerCase()
  const nb = norm(body)
  if (!nb) return true
  if (title && nb === norm(title)) return true
  return media.some(m => {
    const name = mediaDisplayName(m)
    return Boolean(name && nb === norm(name))
  })
}

function stripDuplicateTitleFromPreview(title: string | undefined, preview: string): { displayTitle?: string; displayPreview: string } {
  const cleanTitle = (title || '').trim()
  const cleanPreview = preview.replace(/\s+/g, ' ').trim()
  if (!cleanTitle) {
    return { displayPreview: cleanPreview }
  }
  if (!cleanPreview || cleanPreview === cleanTitle) {
    return { displayPreview: cleanTitle }
  }
  if (cleanPreview.startsWith(cleanTitle)) {
    const rest = cleanPreview.slice(cleanTitle.length).replace(/^[\s:：—\-·.,，。]+/, '').trim()
    if (!rest) return { displayPreview: cleanTitle }
    return { displayTitle: cleanTitle, displayPreview: rest }
  }
  return { displayTitle: cleanTitle, displayPreview: cleanPreview }
}

function normalizeMemoryItem(raw: any, index: number): MemoryMentionItem | null {
  if (!raw || typeof raw !== 'object') return null
  const rawTitle = typeof raw.title === 'string' && raw.title.trim() ? raw.title.trim() : undefined
  const mediaList = Array.isArray(raw.media) ? raw.media.filter(Boolean) : []
  const childrenList = Array.isArray(raw.children) ? raw.children.filter(Boolean) : []
  const childrenIds = Array.isArray(raw.childrenIds) ? raw.childrenIds.filter(Boolean) : []
  const childrenCount = childrenIds.length || childrenList.length || 0

  const allMedia = [
    ...mediaList,
    ...childrenList.flatMap((child: any) => (Array.isArray(child?.media) ? child.media.filter(Boolean) : [])),
  ]

  let bodyText = stripLegacyCiteTokens(
    raw.body ?? raw.content ?? raw.text ?? raw.bodyPreview ?? raw.summary ?? raw.note ?? '',
  )
  if (!bodyText && childrenList.length > 0) {
    bodyText = childrenList
      .map((child: any) =>
        stripLegacyCiteTokens(child?.body ?? child?.bodyPreview ?? child?.title ?? ''),
      )
      .filter(Boolean)
      .join('\n\n')
  }

  const mediaMd = formatMediaMarkdown(allMedia)
  let primaryText = ''
  if (allMedia.length > 0 && mediaMd) {
    if (bodyText && !isRedundantMediaCaption(bodyText, rawTitle, allMedia)) {
      primaryText = `${bodyText}\n\n${mediaMd}`
    } else {
      primaryText = mediaMd
    }
  } else {
    primaryText = bodyText || (rawTitle ? stripLegacyCiteTokens(rawTitle) : '')
  }
  if (!primaryText) return null

  const firstVisual = allMedia.find(m => {
    const k = inferMediaType(m)
    return k === 'image' || k === 'video'
  })
  const mediaKind = firstVisual ? inferMediaType(firstVisual) : (allMedia[0] ? inferMediaType(allMedia[0]) : undefined)
  const thumbUrl = firstVisual && mediaKind === 'image' ? resolveMemoryMediaUrl(firstVisual) : undefined

  const fallbackMediaLabel = mediaKind === 'video' ? '插入本地视频' : mediaKind === 'image' ? '插入图片' : '插入媒体附件'
  const rawPreview = stripLegacyCiteTokens(raw.bodyPreview ?? '') || bodyText || rawTitle || fallbackMediaLabel
  const { displayTitle, displayPreview } = stripDuplicateTitleFromPreview(rawTitle, rawPreview.slice(0, 180))
  const tags = Array.isArray(raw.tags)
    ? raw.tags.map((t: any) => String(t || '').trim()).filter(Boolean).slice(0, 3)
    : undefined

  return {
    id: String(raw.id || raw.qid || `mem-${index}`),
    title: displayTitle,
    text: primaryText,
    preview: displayPreview.slice(0, 120),
    mediaCount: allMedia.length > 0 ? allMedia.length : undefined,
    childrenCount: childrenCount > 0 ? childrenCount : undefined,
    tags,
    thumbUrl,
    mediaKind,
  }
}

function dedupeMentionItems(items: MemoryMentionItem[]): MemoryMentionItem[] {
  const seen = new Set<string>()
  const out: MemoryMentionItem[] = []
  for (const item of items) {
    const fp = `${(item.title || '').trim().toLowerCase()}|${item.preview.replace(/\s+/g, '').toLowerCase().slice(0, 72)}|${item.childrenCount || 0}`
    if (seen.has(fp)) continue
    seen.add(fp)
    out.push(item)
  }
  return out
}

function extractResultArray(res: any): any[] {
  if (Array.isArray(res)) return res
  if (Array.isArray(res?.items)) return res.items
  if (Array.isArray(res?.results)) return res.results
  if (Array.isArray(res?.entries)) return res.entries
  return []
}

function searchLocalCorpus(query: string): MemoryMentionItem[] {
  const list = Array.isArray(d.corpus) ? d.corpus : []
  const q = query.trim().toLowerCase()
  const filtered = q
    ? list
        .filter((item: any) => {
          const hay = [
            item?.title,
            item?.body,
            item?.bodyPreview,
            item?.text,
            item?.note,
            ...(Array.isArray(item?.tags) ? item.tags : []),
          ]
            .filter(Boolean)
            .join(' ')
            .toLowerCase()
          return hay.includes(q)
        })
        .slice(0, 15)
    : list.slice(0, 15)
  return dedupeMentionItems(
    filtered
      .map((item: any, idx: number) => normalizeMemoryItem(item, idx))
      .filter((x: MemoryMentionItem | null): x is MemoryMentionItem => x !== null)
  )
}

let fetchSeq = 0
let fetchTimer: ReturnType<typeof setTimeout> | null = null

async function runMemoryFetch(query: string, seq: number): Promise<void> {
  const trimmed = query.trim()
  let items: MemoryMentionItem[] | null = null

  if (noe.connected) {
    try {
      const res = await noe.request('memory.stream.search', { query: trimmed, limit: 20 })
      if (seq !== fetchSeq || !state.open) return
      const rows = extractResultArray(res)
      items = dedupeMentionItems(
        rows
          .map((r, i) => normalizeMemoryItem(r, i))
          .filter((x): x is MemoryMentionItem => x !== null)
      )
    } catch {
      items = searchLocalCorpus(trimmed)
    }
  } else {
    items = searchLocalCorpus(trimmed)
  }

  if (seq !== fetchSeq || !state.open) return
  const resolved = items || []
  state = {
    ...state,
    items: resolved,
    loading: false,
    activeIndex: resolved.length ? Math.min(state.activeIndex, resolved.length - 1) : 0,
  }
  emit()
}

function scheduleFetch(query: string, immediate: boolean): void {
  if (fetchTimer) {
    clearTimeout(fetchTimer)
    fetchTimer = null
  }
  const seq = ++fetchSeq

  if (!noe.connected) {
    const localPreview = searchLocalCorpus(query)
    state = { ...state, items: localPreview, loading: false, activeIndex: 0 }
    emit()
    return
  }

  state = {
    ...state,
    loading: true,
    activeIndex: 0,
  }
  emit()

  if (immediate) {
    void runMemoryFetch(query, seq)
  } else {
    fetchTimer = setTimeout(() => {
      fetchTimer = null
      void runMemoryFetch(query, seq)
    }, 110)
  }
}

export function openEditorMemoryMention(payload: EditorMemoryMentionPayload): void {
  const wasOpen = state.open
  const queryChanged = !wasOpen || state.query !== payload.query
  state = {
    ...state,
    open: true,
    top: payload.top,
    left: payload.left,
    anchorTop: payload.anchorTop ?? payload.top - 24,
    query: payload.query,
    onSelect: payload.onSelect,
  }
  emit()
  if (queryChanged) {
    scheduleFetch(payload.query, !wasOpen || !payload.query.trim())
  }
}

export function closeEditorMemoryMention(): void {
  if (!state.open) return
  if (fetchTimer) {
    clearTimeout(fetchTimer)
    fetchTimer = null
  }
  fetchSeq++
  state = {
    ...state,
    open: false,
    loading: false,
    activeIndex: 0,
    onSelect: EMPTY_SELECT,
  }
  emit()
}

export function isEditorMemoryMentionOpen(): boolean {
  return state.open
}

function commitSelection(item: MemoryMentionItem | undefined): void {
  if (!item) return
  const cb = state.onSelect
  closeEditorMemoryMention()
  cb(item)
}

export function handleEditorMemoryMentionKey(e: KeyboardEvent): boolean {
  if (!state.open) return false
  if (e.key === 'Escape') {
    e.preventDefault()
    closeEditorMemoryMention()
    return true
  }
  if (e.key === 'ArrowDown') {
    e.preventDefault()
    if (state.items.length > 0) {
      state = { ...state, activeIndex: (state.activeIndex + 1) % state.items.length }
      emit()
    }
    return true
  }
  if (e.key === 'ArrowUp') {
    e.preventDefault()
    if (state.items.length > 0) {
      state = { ...state, activeIndex: (state.activeIndex - 1 + state.items.length) % state.items.length }
      emit()
    }
    return true
  }
  if (e.key === 'Enter') {
    if (state.items.length > 0) {
      e.preventDefault()
      commitSelection(state.items[state.activeIndex] || state.items[0])
      return true
    }
    closeEditorMemoryMention()
    return false
  }
  return false
}

export function EditorMemoryMention() {
  const s = useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
  const boxRef = useRef<HTMLDivElement | null>(null)
  const [coords, setCoords] = useState({ top: 0, left: 0 })

  useEffect(() => {
    if (!s.open) return
    const pad = 12
    const width = Math.min(360, window.innerWidth - pad * 2)
    const estHeight = 310
    const left = Math.max(pad, Math.min(window.innerWidth - width - pad, s.left))
    const fitsBelow = s.top + estHeight <= window.innerHeight - pad
    const top = fitsBelow
      ? Math.max(pad, s.top)
      : Math.max(pad, s.anchorTop - estHeight - 6)
    setCoords({ top, left })
  }, [s.open, s.top, s.left, s.anchorTop])

  useEffect(() => {
    if (!s.open) return
    const onPointerDown = (e: MouseEvent) => {
      if (boxRef.current && boxRef.current.contains(e.target as Node)) return
      closeEditorMemoryMention()
    }
    document.addEventListener('mousedown', onPointerDown, true)
    return () => document.removeEventListener('mousedown', onPointerDown, true)
  }, [s.open])

  useEffect(() => {
    if (!s.open || !boxRef.current) return
    const activeEl = boxRef.current.querySelector<HTMLElement>('[data-active="true"]')
    activeEl?.scrollIntoView({ block: 'nearest' })
  }, [s.open, s.activeIndex, s.items.length])

  if (!s.open) return null

  return (
    <div
      ref={boxRef}
      id="editorMemoryMention"
      role="listbox"
      aria-label="调取记忆"
      onMouseDown={e => e.preventDefault()}
      style={{
        position: 'fixed',
        top: `${coords.top}px`,
        left: `${coords.left}px`,
        width: 'min(360px, calc(100vw - 24px))',
        maxHeight: 312,
        zIndex: 520,
        boxSizing: 'border-box',
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden',
        borderRadius: 14,
        background: 'color-mix(in srgb, var(--bg-overlay) 96%, transparent)',
        backdropFilter: 'blur(18px)',
        WebkitBackdropFilter: 'blur(18px)',
        border: '1px solid var(--line)',
        boxShadow: 'var(--shadow-pop)',
        color: 'var(--ink)',
        fontFamily: 'var(--font-sans)',
      }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 6,
          padding: '8px 12px',
          borderBottom: '1px solid var(--line-soft)',
          fontSize: 11.5,
          color: 'var(--muted)',
          flexShrink: 0,
          boxSizing: 'border-box',
          minWidth: 0,
        }}
      >
        <Brain size={13} style={{ color: 'var(--point)', flexShrink: 0 }} />
        <span style={{ fontWeight: 500, color: 'var(--ink)', whiteSpace: 'nowrap' }}>调取记忆</span>
        {s.query ? (
          <span
            style={{
              padding: '1px 6px',
              borderRadius: 6,
              background: 'var(--point-soft)',
              color: 'var(--point)',
              fontFamily: 'var(--font-mono)',
              fontSize: 11,
              maxWidth: 140,
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
          >
            @{s.query}
          </span>
        ) : null}
        <span style={{ marginLeft: 'auto', display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 10.5, color: 'var(--faint)', flexShrink: 0 }}>
          {s.loading ? (
            <Loader2 size={12} style={{ animation: 'nf-storage-spin 0.9s linear infinite' }} />
          ) : (
            <>
              <span>↑↓</span>
              <CornerDownLeft size={11} />
            </>
          )}
        </span>
      </div>

      <div
        style={{
          flex: 1,
          minHeight: 0,
          minWidth: 0,
          overflowY: 'auto',
          overflowX: 'hidden',
          padding: 6,
          boxSizing: 'border-box',
          display: 'flex',
          flexDirection: 'column',
          gap: 2,
        }}
      >
        {s.items.length === 0 ? (
          <div style={{ padding: '18px 12px', textAlign: 'center', fontSize: 12, color: 'var(--faint)' }}>
            {s.loading ? '正在检索记忆…' : (s.query ? `未找到与「${s.query}」相关的记忆` : '暂无可调取的记忆')}
          </div>
        ) : (
          s.items.map((item, idx) => {
            const active = idx === s.activeIndex
            const hasMeta = !!(item.childrenCount || item.mediaCount || (item.tags && item.tags.length > 0))
            return (
              <button
                key={item.id}
                type="button"
                role="option"
                aria-selected={active}
                data-active={active ? 'true' : undefined}
                onMouseEnter={() => {
                  if (state.activeIndex !== idx) {
                    state = { ...state, activeIndex: idx }
                    emit()
                  }
                }}
                onMouseDown={e => e.preventDefault()}
                onClick={() => commitSelection(item)}
                style={{
                  boxSizing: 'border-box',
                  display: 'flex',
                  flexDirection: (item.thumbUrl || item.mediaKind === 'video') ? 'row' : 'column',
                  alignItems: (item.thumbUrl || item.mediaKind === 'video') ? 'center' : 'stretch',
                  flexShrink: 0,
                  gap: (item.thumbUrl || item.mediaKind === 'video') ? 10 : 3,
                  width: '100%',
                  minWidth: 0,
                  maxWidth: '100%',
                  overflow: 'hidden',
                  textAlign: 'left',
                  padding: '8px 10px',
                  borderRadius: 9,
                  background: active ? 'var(--point-soft)' : 'transparent',
                  color: 'var(--ink)',
                  cursor: 'pointer',
                  transition: 'background-color 100ms ease',
                }}
              >
                {item.thumbUrl ? (
                  <img
                    src={item.thumbUrl}
                    alt=""
                    style={{
                      width: 38,
                      height: 38,
                      borderRadius: 7,
                      objectFit: 'cover',
                      objectPosition: 'top center',
                      flexShrink: 0,
                      border: '1px solid var(--line-soft)',
                      background: 'var(--bg-subtle)',
                    }}
                  />
                ) : item.mediaKind === 'video' ? (
                  <span
                    aria-hidden="true"
                    style={{
                      width: 38,
                      height: 38,
                      borderRadius: 7,
                      flexShrink: 0,
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      background: 'var(--ink)',
                      color: 'var(--bg-canvas)',
                    }}
                  >
                    <Film size={15} />
                  </span>
                ) : null}
                <span
                  style={{
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 3,
                    flex: 1,
                    minWidth: 0,
                    maxWidth: '100%',
                    overflow: 'hidden',
                  }}
                >
                {item.title && (
                  <span
                    style={{
                      display: 'block',
                      fontSize: 12.5,
                      fontWeight: 600,
                      color: active ? 'var(--point)' : 'var(--ink)',
                      minWidth: 0,
                      maxWidth: '100%',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {item.title}
                  </span>
                )}
                <span
                  style={{
                    fontSize: 12.5,
                    lineHeight: 1.5,
                    color: active ? 'var(--ink)' : 'var(--muted)',
                    minWidth: 0,
                    maxWidth: '100%',
                    display: '-webkit-box',
                    WebkitLineClamp: 2,
                    WebkitBoxOrient: 'vertical',
                    overflow: 'hidden',
                    overflowWrap: 'anywhere',
                    wordBreak: 'break-word',
                  }}
                >
                  {item.preview}
                </span>
                {hasMeta && (
                  <span
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 6,
                      fontSize: 10.5,
                      color: 'var(--faint)',
                      minWidth: 0,
                      maxWidth: '100%',
                      overflow: 'hidden',
                    }}
                  >
                    {item.childrenCount ? (
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 2, whiteSpace: 'nowrap', flexShrink: 0 }}>
                        <Layers size={10} />
                        含 {item.childrenCount} 块
                      </span>
                    ) : null}
                    {item.mediaCount ? (
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 2, whiteSpace: 'nowrap', flexShrink: 0 }}>
                        {item.mediaKind === 'video' ? <Film size={10} /> : <ImageIcon size={10} />}
                        {item.mediaCount}
                      </span>
                    ) : null}
                    {item.tags && item.tags.length > 0 && (
                      <span style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {item.tags.map(t => (t.startsWith('#') ? t : `#${t}`)).join(' ')}
                      </span>
                    )}
                  </span>
                )}
                </span>
              </button>
            )
          })
        )}
      </div>
    </div>
  )
}
