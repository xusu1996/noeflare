/**
 * Lightweight `@` Memory Mention Popover for TipTap Editor (web/components/EditorMemoryMention.tsx)
 *
 * Triggered when typing `@` at line start or after whitespace in `web/editor.js`.
 * Queries `memory.stream.search` as the canonical primary source (empty query returns latest blocks)
 * and falls back smoothly to local `d.corpus` only when `memory.stream.search` is unavailable.
 *
 * Strict invariant: selecting a memory inserts pure plain text / clean Markdown ONLY —
 * never `corpusMark` (`data-qid`) and never `[@q-xxxx]` verification tokens.
 */
import React, { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { Brain, CornerDownLeft, Image as ImageIcon, Layers, Loader2 } from 'lucide-react'
import { noe } from '../hearth.js'
import { desk as d } from '../services/desk.js'

export interface MemoryMentionItem {
  id: string
  title?: string
  text: string
  preview: string
  source?: string
  blockKind?: 'note' | 'media' | 'doc' | 'composite' | string
  mediaCount?: number
  childrenCount?: number
  tags?: string[]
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
    .trim()
}

const BLOCK_KIND_LABELS: Record<string, string> = {
  note: '随手记',
  media: '媒体',
  doc: '长文',
  composite: '组合卡',
}

function formatMediaFallback(media: any[]): string {
  const lines: string[] = []
  for (const m of media) {
    if (!m || typeof m !== 'object') continue
    const alt = String(m.fileName || m.relPath || '媒体附件').trim()
    const url = String(m.externalUrl || '').trim()
    if (url && (m.mediaType === 'image' || /^image\//i.test(String(m.mime || '')))) {
      lines.push(`![${alt}](${url})`)
    } else if (url) {
      lines.push(`[${alt}](${url})`)
    } else if (alt) {
      lines.push(alt)
    }
  }
  return lines.join('\n')
}

function normalizeMemoryItem(raw: any, index: number): MemoryMentionItem | null {
  if (!raw || typeof raw !== 'object') return null
  const title = typeof raw.title === 'string' && raw.title.trim() ? raw.title.trim() : undefined
  const mediaList = Array.isArray(raw.media) ? raw.media.filter(Boolean) : []
  const childrenList = Array.isArray(raw.children) ? raw.children.filter(Boolean) : []
  const childrenIds = Array.isArray(raw.childrenIds) ? raw.childrenIds.filter(Boolean) : []
  const childrenCount = childrenIds.length || childrenList.length || 0

  let primaryText = stripLegacyCiteTokens(
    raw.body ?? raw.content ?? raw.text ?? raw.bodyPreview ?? raw.summary ?? raw.note ?? '',
  )
  if (!primaryText && childrenList.length > 0) {
    primaryText = childrenList
      .map((child: any) =>
        stripLegacyCiteTokens(child?.body ?? child?.bodyPreview ?? child?.title ?? ''),
      )
      .filter(Boolean)
      .join('\n\n')
  }
  if (!primaryText && title) {
    primaryText = stripLegacyCiteTokens(title)
  }
  if (!primaryText && mediaList.length > 0) {
    primaryText = stripLegacyCiteTokens(formatMediaFallback(mediaList))
  }
  if (!primaryText) return null

  const rawPreview = stripLegacyCiteTokens(raw.bodyPreview ?? '') || primaryText
  const preview = rawPreview.replace(/\s+/g, ' ').slice(0, 140)
  const sourceMeta = raw.sourceMeta && typeof raw.sourceMeta === 'object' ? raw.sourceMeta : {}
  const sourceRaw =
    sourceMeta.source ||
    sourceMeta.origin ||
    sourceMeta.channel ||
    raw.source ||
    raw.origin ||
    raw.channel ||
    ''
  const source = sourceRaw === '屏幕摘录' ? '屏幕捕捉' : String(sourceRaw || '').trim() || undefined
  const tags = Array.isArray(raw.tags)
    ? raw.tags.map((t: any) => String(t || '').trim()).filter(Boolean).slice(0, 4)
    : undefined
  const blockKind =
    typeof raw.blockKind === 'string' && raw.blockKind
      ? raw.blockKind
      : (typeof raw.kind === 'string' ? raw.kind : (typeof raw.sourceType === 'string' ? raw.sourceType : undefined))

  return {
    id: String(raw.id || raw.qid || `mem-${index}`),
    title,
    text: primaryText,
    preview,
    source,
    blockKind,
    mediaCount: mediaList.length > 0 ? mediaList.length : undefined,
    childrenCount: childrenCount > 0 ? childrenCount : undefined,
    tags,
  }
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
            item?.source,
            ...(Array.isArray(item?.tags) ? item.tags : []),
          ]
            .filter(Boolean)
            .join(' ')
            .toLowerCase()
          return hay.includes(q)
        })
        .slice(0, 15)
    : list.slice(0, 15)
  return filtered
    .map((item: any, idx: number) => normalizeMemoryItem(item, idx))
    .filter((x: MemoryMentionItem | null): x is MemoryMentionItem => x !== null)
}

let fetchSeq = 0
let fetchTimer: ReturnType<typeof setTimeout> | null = null

async function runMemoryFetch(query: string, seq: number): Promise<void> {
  const trimmed = query.trim()
  let items: MemoryMentionItem[] | null = null

  if (noe.connected) {
    // Primary path: Wave 2 memory.stream.search (empty query returns latest blocks)
    try {
      const res = await noe.request('memory.stream.search', { query: trimmed, limit: 15 })
      if (seq !== fetchSeq || !state.open) return
      const rows = extractResultArray(res)
      items = rows
        .map((r, i) => normalizeMemoryItem(r, i))
        .filter((x): x is MemoryMentionItem => x !== null)
    } catch {
      // Fallback to local d.corpus only when memory.stream.search is unavailable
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
    const pad = 10
    const width = Math.min(352, window.innerWidth - pad * 2)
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
        width: 'min(352px, calc(100vw - 20px))',
        maxHeight: 312,
        zIndex: 520,
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden',
        borderRadius: 12,
        background: 'color-mix(in srgb, var(--panel) 96%, transparent)',
        backdropFilter: 'blur(16px)',
        WebkitBackdropFilter: 'blur(16px)',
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
          padding: '7px 10px',
          borderBottom: '1px solid var(--line-soft)',
          fontSize: 11.5,
          color: 'var(--muted)',
          flexShrink: 0,
        }}
      >
        <Brain size={13} style={{ color: 'var(--point)', flexShrink: 0 }} />
        <span style={{ fontWeight: 500, color: 'var(--ink)' }}>调取记忆</span>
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
        <span style={{ marginLeft: 'auto', display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 10.5, color: 'var(--faint)' }}>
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
          overflowY: 'auto',
          padding: 5,
          display: 'flex',
          flexDirection: 'column',
          gap: 2,
        }}
      >
        {s.items.length === 0 ? (
          <div style={{ padding: '18px 12px', textAlign: 'center', fontSize: 12, color: 'var(--faint)' }}>
            {s.loading ? '正在检索记忆…' : (s.query ? `未找到与「${s.query}」相关的记忆` : '暂无可调取的记忆条目')}
          </div>
        ) : (
          s.items.map((item, idx) => {
            const active = idx === s.activeIndex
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
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'flex-start',
                  gap: 3,
                  width: '100%',
                  textAlign: 'left',
                  padding: '7px 9px',
                  borderRadius: 8,
                  background: active ? 'var(--point-soft)' : 'transparent',
                  color: 'var(--ink)',
                  cursor: 'pointer',
                  transition: 'background-color 100ms ease',
                }}
              >
                {item.title && (
                  <span
                    style={{
                      fontSize: 12,
                      fontWeight: 600,
                      color: active ? 'var(--point)' : 'var(--ink)',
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
                    lineHeight: 1.48,
                    color: active ? 'var(--ink)' : 'var(--muted)',
                    display: '-webkit-box',
                    WebkitLineClamp: 2,
                    WebkitBoxOrient: 'vertical',
                    overflow: 'hidden',
                    wordBreak: 'break-word',
                  }}
                >
                  {item.preview}
                </span>
                {(item.blockKind || item.mediaCount || item.childrenCount || item.source || (item.tags && item.tags.length > 0)) && (
                  <span
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 6,
                      fontSize: 10.5,
                      color: 'var(--faint)',
                      maxWidth: '100%',
                      overflow: 'hidden',
                    }}
                  >
                    {item.blockKind && BLOCK_KIND_LABELS[item.blockKind] && (
                      <span
                        style={{
                          whiteSpace: 'nowrap',
                          padding: '0 5px',
                          borderRadius: 4,
                          background: 'var(--line-soft)',
                          color: 'var(--muted)',
                        }}
                      >
                        {BLOCK_KIND_LABELS[item.blockKind]}
                      </span>
                    )}
                    {item.childrenCount ? (
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 2, whiteSpace: 'nowrap' }}>
                        <Layers size={10} />
                        {item.childrenCount} 块
                      </span>
                    ) : null}
                    {item.mediaCount ? (
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 2, whiteSpace: 'nowrap' }}>
                        <ImageIcon size={10} />
                        {item.mediaCount}
                      </span>
                    ) : null}
                    {item.source && <span style={{ whiteSpace: 'nowrap' }}>{item.source}</span>}
                    {item.tags && item.tags.length > 0 && (
                      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {item.tags.map(t => (t.startsWith('#') ? t : `#${t}`)).join(' ')}
                      </span>
                    )}
                  </span>
                )}
              </button>
            )
          })
        )}
      </div>
    </div>
  )
}
