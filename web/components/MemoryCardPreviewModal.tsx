import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import * as Dialog from '@radix-ui/react-dialog'
import {
  ArrowDown,
  ArrowUp,
  Check,
  ChevronLeft,
  ChevronRight,
  Film,
  GripVertical,
  Hash,
  Layers,
  Music,
  PenLine,
  Pencil,
  Plus,
  Unlink,
  X,
} from 'lucide-react'
import { noe } from '../hearth.js'
import { toast } from '../ui.js'
import { buildLocalPreviewUrl } from '../ArtifactPane.jsx'
import { openImageLightbox } from '../ImageLightbox.jsx'
import { fmtShortcut } from '../platform.js'

export type MemoryBlockKind = 'note' | 'media' | 'doc' | 'composite'

export interface MemoryMediaItem {
  relPath?: string
  absPath?: string
  externalUrl?: string
  mime?: string
  fileName?: string
  mediaType?: 'image' | 'video' | 'audio' | 'other'
  size?: number
  width?: number
  height?: number
  durationSec?: number
}

export interface MemoryBlock {
  id: string
  blockKind: MemoryBlockKind
  title: string
  body: string
  bodyPreview: string
  relPath: string
  absPath: string
  media: MemoryMediaItem[]
  childrenIds: string[]
  children?: MemoryBlock[]
  parentId: string | null
  tags: string[]
  sourceMeta: Record<string, any>
  activeWorkId: string | null
  createdAt: number
  updatedAt: number
  archived: boolean
}

export interface MemoryTagCount {
  tag: string
  count: number
}

export interface MemoryMergeUndoPayload {
  mode: 'created_composite' | 'appended_to_composite'
  compositeId: string
  addedChildIds: string[]
}

const IMAGE_EXT_RE = /\.(png|jpe?g|webp|gif|svg|avif|bmp|heic)(\?|$)/i
const VIDEO_EXT_RE = /\.(mp4|mov|webm|m4v|mkv)(\?|$)/i
const AUDIO_EXT_RE = /\.(mp3|wav|m4a|ogg|flac|aac|opus)(\?|$)/i
const STANDALONE_MEDIA_RE = /^!\[([^\]]*)\]\(([^)\s]+)\)$/

function unescapeMarkdownText(text: string): string {
  return String(text || '').replace(/\\([\\`*_~[\]()#+\-.!])/g, '$1')
}

function resolveMarkdownMediaSrc(rawSrc: string): string {
  const clean = String(rawSrc || '').trim().replace(/^<|>$/g, '')
  if (!clean) return ''
  if (/^(nf-local|https?|file|data|blob):/i.test(clean)) return clean
  return buildLocalPreviewUrl(clean)
}

function renderInlineNodes(text: string, keyPrefix: string): React.ReactNode[] {
  const nodes: React.ReactNode[] = []
  const tokenRe = /(`[^`\n]+`|!\[([^\]]*)\]\(([^)\s]+)\)|\*\*[^*\n]+\*\*|~~[^~\n]+~~|\*[^*\n]+\*|\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)|(https?:\/\/[^\s<>()]+))/g
  let lastIdx = 0
  let partIdx = 0

  for (const m of text.matchAll(tokenRe)) {
    const start = m.index ?? 0
    if (start > lastIdx) {
      nodes.push(unescapeMarkdownText(text.slice(lastIdx, start)))
    }
    const raw = m[0]
    const k = `${keyPrefix}-${partIdx++}`
    if (raw.startsWith('`') && raw.endsWith('`')) {
      nodes.push(<code key={k}>{raw.slice(1, -1)}</code>)
    } else if (raw.startsWith('![') && m[3]) {
      const alt = unescapeMarkdownText(m[2] || '')
      const rawUrl = m[3]
      const src = resolveMarkdownMediaSrc(rawUrl)
      if (src) {
        if (VIDEO_EXT_RE.test(rawUrl)) {
          nodes.push(
            <video
              key={k}
              className="nf-mem-modal-prose-video"
              src={src}
              controls
              playsInline
              preload="metadata"
            />
          )
        } else {
          nodes.push(
            <img
              key={k}
              className="nf-mem-modal-prose-img"
              src={src}
              alt={alt}
              loading="lazy"
              onClick={() => openImageLightbox([{ url: src, name: alt, kind: 'image' }], 0)}
            />
          )
        }
      }
    } else if (raw.startsWith('**') && raw.endsWith('**')) {
      nodes.push(<strong key={k}>{unescapeMarkdownText(raw.slice(2, -2))}</strong>)
    } else if (raw.startsWith('~~') && raw.endsWith('~~')) {
      nodes.push(<del key={k}>{unescapeMarkdownText(raw.slice(2, -2))}</del>)
    } else if (raw.startsWith('*') && raw.endsWith('*')) {
      nodes.push(<em key={k}>{unescapeMarkdownText(raw.slice(1, -1))}</em>)
    } else if (m[4] && m[5]) {
      nodes.push(
        <a key={k} href={m[5]} target="_blank" rel="noreferrer">
          {unescapeMarkdownText(m[4])}
        </a>
      )
    } else if (m[6]) {
      nodes.push(
        <a key={k} href={m[6]} target="_blank" rel="noreferrer">
          {m[6]}
        </a>
      )
    } else {
      nodes.push(unescapeMarkdownText(raw))
    }
    lastIdx = start + raw.length
  }

  if (lastIdx < text.length) {
    nodes.push(unescapeMarkdownText(text.slice(lastIdx)))
  }
  return nodes
}

function isRedundantTitle(title: string | undefined, bodyText: string): boolean {
  const norm = (s: string) => String(s || '')
    .replace(/^#{1,6}\s+/, '')
    .replace(/[`*_~>]/g, '')
    .replace(/&#32;|&nbsp;/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase()
  const t = norm(title || '')
  if (!t) return true
  const body = String(bodyText || '').replace(/\r\n/g, '\n').trim()
  if (!body) return false
  const firstNonEmpty = body.split('\n').find(l => l.trim() && !/^[ \t]*<br\s*\/?>[ \t]*$/i.test(l)) || ''
  return t === norm(body) || t === norm(firstNonEmpty)
}

function MemoryMarkdownProse({ source, className }: { source: string; className: string }) {
  const elements = useMemo(() => {
    const raw = String(source || '')
      .replace(/\r\n/g, '\n')
      .replace(/&#32;|&nbsp;/gi, ' ')
      .replace(/^[ \t]*<br\s*\/?>[ \t]*$/gim, '')
      .trim()
    if (!raw) return []
    const lines = raw.split('\n')
    const out: React.ReactNode[] = []
    let i = 0
    let blockKey = 0

    while (i < lines.length) {
      const line = lines[i]
      if (!line.trim()) {
        i++
        continue
      }

      // Fenced code block
      const fenceMatch = line.match(/^```/)
      if (fenceMatch) {
        const codeLines: string[] = []
        i++
        while (i < lines.length && !/^```/.test(lines[i])) {
          codeLines.push(lines[i])
          i++
        }
        if (i < lines.length) i++
        out.push(
          <pre key={`b-${blockKey++}`}>
            <code>{codeLines.join('\n')}</code>
          </pre>
        )
        continue
      }

      // Horizontal rule
      if (/^(\s*[-*_]\s*){3,}$/.test(line)) {
        out.push(<hr key={`b-${blockKey++}`} />)
        i++
        continue
      }

      // Heading
      const headingMatch = line.match(/^(#{1,3})\s+(.+)$/)
      if (headingMatch) {
        const level = headingMatch[1].length
        const content = renderInlineNodes(headingMatch[2].trim(), `h-${blockKey}`)
        if (level === 1) out.push(<h1 key={`b-${blockKey++}`}>{content}</h1>)
        else if (level === 2) out.push(<h2 key={`b-${blockKey++}`}>{content}</h2>)
        else out.push(<h3 key={`b-${blockKey++}`}>{content}</h3>)
        i++
        continue
      }

      // Blockquote
      if (/^>\s?/.test(line)) {
        const quoteLines: string[] = []
        while (i < lines.length && /^>\s?/.test(lines[i])) {
          quoteLines.push(lines[i].replace(/^>\s?/, ''))
          i++
        }
        const bk = blockKey++
        out.push(
          <blockquote key={`b-${bk}`}>
            {quoteLines.map((ql, qIdx) => (
              <p key={`q-${bk}-${qIdx}`}>{renderInlineNodes(ql, `q-${bk}-${qIdx}`)}</p>
            ))}
          </blockquote>
        )
        continue
      }

      // Unordered list
      if (/^\s*[-*+]\s+/.test(line)) {
        const items: string[] = []
        while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i])) {
          items.push(lines[i].replace(/^\s*[-*+]\s+/, ''))
          i++
        }
        const bk = blockKey++
        out.push(
          <ul key={`b-${bk}`}>
            {items.map((it, li) => (
              <li key={`ul-${bk}-${li}`}>{renderInlineNodes(it, `ul-${bk}-${li}`)}</li>
            ))}
          </ul>
        )
        continue
      }

      // Ordered list
      if (/^\s*\d+\.\s+/.test(line)) {
        const items: string[] = []
        while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
          items.push(lines[i].replace(/^\s*\d+\.\s+/, ''))
          i++
        }
        const bk = blockKey++
        out.push(
          <ol key={`b-${bk}`}>
            {items.map((it, li) => (
              <li key={`ol-${bk}-${li}`}>{renderInlineNodes(it, `ol-${bk}-${li}`)}</li>
            ))}
          </ol>
        )
        continue
      }

      // Standalone embedded image / video markdown line
      const standaloneMediaMatch = line.trim().match(STANDALONE_MEDIA_RE)
      if (standaloneMediaMatch) {
        const alt = unescapeMarkdownText(standaloneMediaMatch[1] || '')
        const rawUrl = standaloneMediaMatch[2] || ''
        const src = resolveMarkdownMediaSrc(rawUrl)
        const bk = blockKey++
        if (src) {
          if (VIDEO_EXT_RE.test(rawUrl)) {
            out.push(
              <figure key={`b-${bk}`} className="nf-mem-modal-prose-figure is-video">
                <video
                  className="nf-mem-modal-prose-video"
                  src={src}
                  controls
                  playsInline
                  preload="metadata"
                />
                {alt && <figcaption>{alt}</figcaption>}
              </figure>
            )
          } else {
            out.push(
              <figure key={`b-${bk}`} className="nf-mem-modal-prose-figure">
                <img
                  className="nf-mem-modal-prose-img"
                  src={src}
                  alt={alt}
                  loading="lazy"
                  onClick={() => openImageLightbox([{ url: src, name: alt, kind: 'image' }], 0)}
                />
                {alt && <figcaption>{alt}</figcaption>}
              </figure>
            )
          }
        }
        i++
        continue
      }

      // Paragraph (merge consecutive non-special lines with <br />)
      const paraLines: string[] = []
      while (
        i < lines.length &&
        lines[i].trim() &&
        !STANDALONE_MEDIA_RE.test(lines[i].trim()) &&
        !/^(```|#{1,3}\s+|>\s?|\s*[-*+]\s+|\s*\d+\.\s+|(\s*[-*_]\s*){3,}$)/.test(lines[i])
      ) {
        paraLines.push(lines[i])
        i++
      }
      const bk = blockKey++
      out.push(
        <p key={`b-${bk}`}>
          {paraLines.map((pl, pIdx) => (
            <React.Fragment key={`p-${bk}-${pIdx}`}>
              {pIdx > 0 && <br />}
              {renderInlineNodes(pl, `p-${bk}-${pIdx}`)}
            </React.Fragment>
          ))}
        </p>
      )
    }
    return out
  }, [source])

  if (elements.length === 0) return null
  return <div className={className}>{elements}</div>
}

export function resolveMemoryMediaUrl(item?: MemoryMediaItem | null): string {
  if (!item) return ''
  const raw = String(item.absPath || item.externalUrl || item.relPath || '').trim()
  if (!raw) return ''
  if (/^(nf-local|https?|data|blob):/i.test(raw)) return raw
  return buildLocalPreviewUrl(raw)
}

export function inferMediaType(item?: MemoryMediaItem | null): 'image' | 'video' | 'audio' | 'other' {
  if (!item) return 'other'
  if (item.mediaType === 'image' || item.mediaType === 'video' || item.mediaType === 'audio') {
    return item.mediaType
  }
  const mime = String(item.mime || '').toLowerCase()
  if (mime.startsWith('image/')) return 'image'
  if (mime.startsWith('video/')) return 'video'
  if (mime.startsWith('audio/')) return 'audio'
  const probe = String(item.fileName || item.absPath || item.relPath || item.externalUrl || '')
  if (IMAGE_EXT_RE.test(probe)) return 'image'
  if (VIDEO_EXT_RE.test(probe)) return 'video'
  if (AUDIO_EXT_RE.test(probe)) return 'audio'
  return 'other'
}

export function mediaDisplayName(item?: MemoryMediaItem | null): string {
  if (!item) return '附件'
  if (item.fileName) return item.fileName
  const raw = String(item.absPath || item.relPath || item.externalUrl || '')
  return raw.split(/[\\/]/).filter(Boolean).pop() || '媒体文件'
}

export function extractInlineTags(text: string): string[] {
  const found: string[] = []
  const seen = new Set<string>()
  const re = /(?:^|[\s，。！？、；：（）()\[\]])#([\p{L}\p{N}_\-/]{1,32})/gu
  for (const m of String(text || '').matchAll(re)) {
    const t = m[1].trim()
    if (!t || /^\d+$/.test(t)) continue
    const key = t.toLowerCase()
    if (!seen.has(key)) {
      seen.add(key)
      found.push(t)
    }
  }
  return found
}

export function formatRelativeTime(ts?: number): string {
  if (!ts || !Number.isFinite(ts)) return ''
  const now = Date.now()
  const diff = Math.max(0, now - ts)
  const mins = Math.floor(diff / 60000)
  if (mins < 1) return '刚刚'
  if (mins < 60) return `${mins} 分钟前`
  const hours = Math.floor(mins / 60)
  if (hours < 24) return `${hours} 小时前`
  const days = Math.floor(hours / 24)
  if (days === 1) return '昨天'
  if (days < 7) return `${days} 天前`
  const d = new Date(ts)
  const y = d.getFullYear()
  const nowY = new Date(now).getFullYear()
  const m = d.getMonth() + 1
  const day = d.getDate()
  return y === nowY ? `${m} 月 ${day} 日` : `${y}/${m}/${day}`
}

export function formatFullDateTime(ts?: number): string {
  if (!ts || !Number.isFinite(ts)) return ''
  const d = new Date(ts)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

export function stripMarkdownPreview(src: string): string {
  return String(src || '')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/!\[([^\]]*)\]\([^)]+\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/[`*_~>]/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

export function countChars(text: string): number {
  return String(text || '').replace(/\s+/g, '').length
}

interface MediaGalleryProps {
  media: MemoryMediaItem[]
  compact?: boolean
}

function ModalMediaGallery({ media, compact = false }: MediaGalleryProps) {
  const images = useMemo(() => media.filter(m => inferMediaType(m) === 'image'), [media])
  const videos = useMemo(() => media.filter(m => inferMediaType(m) === 'video'), [media])
  const audios = useMemo(() => media.filter(m => inferMediaType(m) === 'audio'), [media])
  const [imgIdx, setImgIdx] = useState(0)

  useEffect(() => {
    if (imgIdx >= images.length) setImgIdx(Math.max(0, images.length - 1))
  }, [images.length, imgIdx])

  if (images.length === 0 && videos.length === 0 && audios.length === 0) return null

  const safeImgIdx = Math.min(imgIdx, Math.max(0, images.length - 1))
  const activeImage = images[safeImgIdx]
  const activeImageUrl = resolveMemoryMediaUrl(activeImage)

  return (
    <div className={'nf-mem-modal-media' + (compact ? ' is-compact' : '')}>
      {images.length > 0 && activeImageUrl && (
        <div className="nf-mem-modal-img-stage">
          <div className="nf-mem-modal-img-frame">
            <img
              key={activeImageUrl}
              src={activeImageUrl}
              alt={mediaDisplayName(activeImage)}
              className="nf-mem-modal-img"
            />
            {images.length > 1 && (
              <>
                <button
                  type="button"
                  className="nf-mem-modal-img-nav is-prev"
                  aria-label="上一张图片"
                  onClick={() => setImgIdx(i => (i - 1 + images.length) % images.length)}
                >
                  <ChevronLeft size={16} />
                </button>
                <button
                  type="button"
                  className="nf-mem-modal-img-nav is-next"
                  aria-label="下一张图片"
                  onClick={() => setImgIdx(i => (i + 1) % images.length)}
                >
                  <ChevronRight size={16} />
                </button>
                <span className="nf-mem-modal-img-count">
                  {safeImgIdx + 1} / {images.length}
                </span>
              </>
            )}
          </div>
          {images.length > 1 && (
            <div className="nf-mem-modal-thumbs">
              {images.map((item, idx) => {
                const thumbUrl = resolveMemoryMediaUrl(item)
                return (
                  <button
                    key={`${thumbUrl}-${idx}`}
                    type="button"
                    className={'nf-mem-modal-thumb' + (idx === safeImgIdx ? ' is-active' : '')}
                    onClick={() => setImgIdx(idx)}
                    aria-label={`查看第 ${idx + 1} 张图片`}
                  >
                    <img src={thumbUrl} alt="" loading="lazy" />
                  </button>
                )
              })}
            </div>
          )}
        </div>
      )}

      {videos.map((v, idx) => {
        const url = resolveMemoryMediaUrl(v)
        if (!url) return null
        return (
          <div key={`${url}-${idx}`} className="nf-mem-modal-video-wrap">
            <video
              className="nf-mem-modal-video"
              src={url}
              controls
              playsInline
              preload="metadata"
            />
            <div className="nf-mem-modal-media-cap">
              <Film size={12} aria-hidden />
              <span>{mediaDisplayName(v)}</span>
            </div>
          </div>
        )
      })}

      {audios.map((a, idx) => {
        const url = resolveMemoryMediaUrl(a)
        if (!url) return null
        return (
          <div key={`${url}-${idx}`} className="nf-mem-modal-audio-card">
            <div className="nf-mem-modal-audio-head">
              <Music size={14} aria-hidden />
              <span>{mediaDisplayName(a)}</span>
            </div>
            <audio className="nf-mem-modal-audio" src={url} controls preload="metadata" />
          </div>
        )
      })}
    </div>
  )
}

interface TagEditorBarProps {
  tags: string[]
  disabled?: boolean
  onChangeTags: (nextTags: string[]) => Promise<void>
}

function TagEditorBar({ tags, disabled, onChangeTags }: TagEditorBarProps) {
  const [adding, setAdding] = useState(false)
  const [draft, setDraft] = useState('')
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (adding) {
      requestAnimationFrame(() => inputRef.current?.focus())
    }
  }, [adding])

  const commitAdd = async () => {
    const clean = draft.replace(/^#+/, '').trim()
    setDraft('')
    setAdding(false)
    if (!clean) return
    if (tags.some(t => t.toLowerCase() === clean.toLowerCase())) return
    await onChangeTags([...tags, clean])
  }

  const removeTag = async (target: string) => {
    await onChangeTags(tags.filter(t => t !== target))
  }

  return (
    <div className="nf-mem-modal-tags" aria-label="记忆标签">
      {tags.map(tag => (
        <span key={tag} className="nf-mem-modal-tag">
          <Hash size={11} aria-hidden />
          <span>{tag}</span>
          <button
            type="button"
            className="nf-mem-modal-tag-del"
            disabled={disabled}
            aria-label={`移除标签 ${tag}`}
            onClick={() => { void removeTag(tag) }}
          >
            <X size={10.5} />
          </button>
        </span>
      ))}

      {adding ? (
        <input
          ref={inputRef}
          type="text"
          className="nf-mem-modal-tag-input"
          value={draft}
          disabled={disabled}
          placeholder="输入标签回车…"
          onChange={e => setDraft(e.target.value)}
          onBlur={() => { void commitAdd() }}
          onKeyDown={e => {
            if (e.key === 'Enter') {
              e.preventDefault()
              void commitAdd()
            } else if (e.key === 'Escape') {
              e.stopPropagation()
              setDraft('')
              setAdding(false)
            }
          }}
        />
      ) : (
        <button
          type="button"
          className="nf-mem-modal-tag-add"
          disabled={disabled}
          onClick={() => setAdding(true)}
        >
          <Plus size={11.5} aria-hidden />
          <span>标签</span>
        </button>
      )}
    </div>
  )
}

export interface MemoryCardPreviewModalProps {
  blockId: string | null
  initialBlock?: MemoryBlock | null
  onClose: () => void
  onOpenOnDesk?: (blockId: string) => void | Promise<void>
  onMutated?: () => void
}

export function MemoryCardPreviewModal({
  blockId,
  initialBlock = null,
  onClose,
  onOpenOnDesk,
  onMutated,
}: MemoryCardPreviewModalProps) {
  const [block, setBlock] = useState<MemoryBlock | null>(initialBlock)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [openingDesk, setOpeningDesk] = useState(false)

  // Inline edit state for single card (or composite title)
  const [editing, setEditing] = useState(false)
  const [draftTitle, setDraftTitle] = useState('')
  const [draftBody, setDraftBody] = useState('')

  // Composite child vertical drag-to-reorder state
  const [dragChildId, setDragChildId] = useState<string | null>(null)
  const [dropSlotIdx, setDropSlotIdx] = useState<number | null>(null)
  const [dragYOffset, setDragYOffset] = useState(0)
  const childRowRefs = useRef<Map<string, HTMLElement>>(new Map())
  const scrollBodyRef = useRef<HTMLDivElement>(null)

  const fetchDetail = useCallback(async (id: string, silent = false) => {
    if (!silent) {
      setLoading(true)
      setError('')
    }
    try {
      const full = await noe.request('memory.stream.get', { id }) as MemoryBlock
      if (full && full.id) {
        setBlock(full)
      }
    } catch (e: any) {
      if (!silent) {
        setError(e?.message || '读取记忆详情失败')
      }
    } finally {
      if (!silent) setLoading(false)
    }
  }, [])

  useEffect(() => {
    if (!blockId) {
      setBlock(null)
      setEditing(false)
      setError('')
      setDragChildId(null)
      setDropSlotIdx(null)
      return
    }
    setBlock(prev => (prev?.id === blockId ? prev : (initialBlock?.id === blockId ? initialBlock : null)))
    setEditing(false)
    setError('')
    void fetchDetail(blockId)
  }, [blockId, initialBlock, fetchDetail])

  // Keep fresh if external updates arrive while preview is open
  useEffect(() => {
    if (!blockId || !noe.connected) return
    const off = noe.on('memory/changed', () => {
      if (!editing && !dragChildId) {
        void fetchDetail(blockId, true)
      }
    })
    return () => { try { off?.() } catch {} }
  }, [blockId, editing, dragChildId, fetchDetail])

  const startEditing = () => {
    if (!block) return
    setDraftTitle(block.title || '')
    setDraftBody(block.body || block.bodyPreview || '')
    setEditing(true)
  }

  const cancelEditing = () => {
    setEditing(false)
  }

  const saveEdits = async () => {
    if (!block || busy) return
    setBusy(true)
    setError('')
    try {
      const isComposite = block.blockKind === 'composite'
      const payload: Record<string, any> = {
        id: block.id,
        title: draftTitle.trim(),
      }
      if (!isComposite) {
        payload.body = draftBody
      }
      const updated = await noe.request('memory.block.update', payload) as MemoryBlock
      setBlock(prev => ({
        ...(prev || updated),
        ...updated,
        children: updated?.children ?? prev?.children,
      }))
      setEditing(false)
      onMutated?.()
      toast('已保存修改')
    } catch (e: any) {
      setError(e?.message || '保存失败，请重试')
    } finally {
      setBusy(false)
    }
  }

  const handleUpdateTags = async (nextTags: string[]) => {
    if (!block || busy) return
    setBusy(true)
    try {
      const updated = await noe.request('memory.block.update', {
        id: block.id,
        tags: nextTags,
      }) as MemoryBlock
      setBlock(prev => ({
        ...(prev || updated),
        ...updated,
        tags: updated?.tags ?? nextTags,
        children: updated?.children ?? prev?.children,
      }))
      onMutated?.()
    } catch (e: any) {
      toast(e?.message || '更新标签失败')
    } finally {
      setBusy(false)
    }
  }

  const handleOpenOnDesk = async () => {
    if (!block || openingDesk || !onOpenOnDesk) return
    setOpeningDesk(true)
    setError('')
    try {
      await onOpenOnDesk(block.id)
      onClose()
    } catch (e: any) {
      setError(e?.message || '打开创作台失败，请重试')
    } finally {
      setOpeningDesk(false)
    }
  }

  const commitReorder = useCallback(async (orderedIds: string[]) => {
    if (!block || block.blockKind !== 'composite') return
    const prevChildren = block.children || []
    const byId = new Map(prevChildren.map(c => [c.id, c]))
    const nextChildren = orderedIds.map(id => byId.get(id)).filter(Boolean) as MemoryBlock[]
    // Optimistic update
    setBlock(prev => (prev ? { ...prev, childrenIds: orderedIds, children: nextChildren } : prev))
    try {
      const updated = await noe.request('memory.block.reorderChildren', {
        compositeId: block.id,
        childrenIds: orderedIds,
      }) as MemoryBlock
      if (updated && updated.id) {
        setBlock(updated)
      }
      onMutated?.()
    } catch (e: any) {
      toast(e?.message || '调整顺序失败')
      void fetchDetail(block.id, true)
    }
  }, [block, fetchDetail, onMutated])

  const moveChildByStep = (index: number, delta: -1 | 1) => {
    if (!block?.children) return
    const nextIdx = index + delta
    if (nextIdx < 0 || nextIdx >= block.children.length) return
    const ids = block.children.map(c => c.id)
    const [moved] = ids.splice(index, 1)
    ids.splice(nextIdx, 0, moved)
    void commitReorder(ids)
  }

  const handleExtractChild = async (childId: string) => {
    if (!block || block.blockKind !== 'composite' || busy) return
    setBusy(true)
    setError('')
    try {
      const res = await noe.request('memory.block.extractChild', {
        compositeId: block.id,
        childId,
      }) as {
        extracted: MemoryBlock
        composite: MemoryBlock | null
        unwrappedLastChildId?: string
      }
      onMutated?.()
      if (!res?.composite) {
        toast('已拆出并还原为独立卡片')
        onClose()
      } else {
        await fetchDetail(block.id, true)
        toast('已拆出为独立卡片')
      }
    } catch (e: any) {
      setError(e?.message || '拆出子块失败')
    } finally {
      setBusy(false)
    }
  }

  // Native Pointer Events vertical drag-to-reorder for composite children
  const handleChildGripPointerDown = (e: React.PointerEvent, childId: string, startIndex: number) => {
    if (e.button !== 0 || !block?.children || block.children.length < 2) return
    e.preventDefault()
    e.stopPropagation()

    const startY = e.clientY
    const currentChildren = block.children
    let activeDropSlot = startIndex

    setDragChildId(childId)
    setDropSlotIdx(startIndex)
    setDragYOffset(0)
    document.body.classList.add('nf-mem-dragging')

    const onMove = (ev: PointerEvent) => {
      setDragYOffset(ev.clientY - startY)
      let targetSlot = currentChildren.length
      for (let i = 0; i < currentChildren.length; i++) {
        const node = childRowRefs.current.get(currentChildren[i].id)
        if (!node) continue
        const rect = node.getBoundingClientRect()
        const midY = rect.top + rect.height / 2
        if (ev.clientY < midY) {
          targetSlot = i
          break
        }
      }
      activeDropSlot = targetSlot
      setDropSlotIdx(targetSlot)
    }

    const cleanup = () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onCancel)
      document.body.classList.remove('nf-mem-dragging')
      setDragChildId(null)
      setDropSlotIdx(null)
      setDragYOffset(0)
    }

    const onUp = () => {
      cleanup()
      const ids = currentChildren.map(c => c.id)
      const fromIdx = ids.indexOf(childId)
      if (fromIdx < 0) return
      let insertIdx = activeDropSlot
      if (insertIdx > fromIdx) insertIdx -= 1
      insertIdx = Math.max(0, Math.min(ids.length - 1, insertIdx))
      if (insertIdx !== fromIdx) {
        const [moved] = ids.splice(fromIdx, 1)
        ids.splice(insertIdx, 0, moved)
        void commitReorder(ids)
      }
    }

    const onCancel = () => {
      cleanup()
    }

    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onCancel)
  }

  const isComposite = block?.blockKind === 'composite'
  const orderedChildren = block?.children || []
  const childCount = isComposite
    ? Math.max(orderedChildren.length, block?.childrenIds?.length || 0)
    : 0

  const singleBodyText = useMemo(() => {
    if (!block || isComposite) return ''
    return String(block.body || block.bodyPreview || '').trim()
  }, [block, isComposite])

  const charCount = useMemo(() => {
    if (!block) return 0
    if (isComposite) {
      return orderedChildren.reduce((sum, c) => sum + countChars(c.body || c.bodyPreview || ''), 0)
    }
    return countChars(block.body || block.bodyPreview || '')
  }, [block, isComposite, orderedChildren])

  const modalTitle = block?.title?.trim()
    || (isComposite ? `组合记忆 · 含 ${childCount} 块` : '记忆预览')

  return (
    <Dialog.Root
      open={Boolean(blockId)}
      onOpenChange={open => {
        if (!open && !busy && !openingDesk) onClose()
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="nf-mem-modal-shade" />
        <Dialog.Content
          className={'nf-mem-modal' + (isComposite ? ' is-composite' : '')}
          aria-describedby={undefined}
          data-nf-dialog-open="true"
          onEscapeKeyDown={e => {
            if (busy || openingDesk) {
              e.preventDefault()
              return
            }
            if (editing) {
              e.preventDefault()
              setEditing(false)
            }
          }}
          onPointerDownOutside={e => {
            if (busy || openingDesk) e.preventDefault()
          }}
        >
          <header className="nf-mem-modal-head">
            <div className="nf-mem-modal-meta">
              {isComposite && (
                <span className="nf-mem-modal-stack-pill">
                  <Layers size={12.5} aria-hidden />
                  <span>含 {childCount} 块</span>
                </span>
              )}
              {block?.updatedAt && (
                <span className="nf-mem-modal-time" title={formatFullDateTime(block.updatedAt)}>
                  {formatFullDateTime(block.updatedAt)}
                </span>
              )}
              {charCount > 0 && (
                <span className="nf-mem-modal-chars">{charCount.toLocaleString('zh-CN')} 字</span>
              )}
            </div>

            <div className="nf-mem-modal-acts">
              {!editing && block && (
                <button
                  type="button"
                  className="nf-mem-modal-ghost-btn"
                  disabled={busy || loading}
                  onClick={startEditing}
                  title={isComposite ? '编辑组合标题' : '编辑正文'}
                >
                  <Pencil size={13.5} aria-hidden />
                  <span>{isComposite ? '改标题' : '编辑'}</span>
                </button>
              )}

              {onOpenOnDesk && block && (
                <button
                  type="button"
                  className="nf-mem-modal-desk-btn"
                  disabled={openingDesk || busy}
                  onClick={() => { void handleOpenOnDesk() }}
                >
                  <PenLine size={14} aria-hidden />
                  <span>{openingDesk ? '正在打开…' : '在创作台打开'}</span>
                </button>
              )}

              <Dialog.Close
                className="nf-mem-modal-close"
                disabled={busy || openingDesk}
                aria-label="关闭预览"
                title="关闭 (Esc)"
              >
                <X size={17} />
              </Dialog.Close>
            </div>
          </header>

          {error && (
            <div className="nf-mem-modal-alert" role="alert">
              <span>{error}</span>
              {blockId && (
                <button type="button" onClick={() => { void fetchDetail(blockId) }}>
                  重试
                </button>
              )}
            </div>
          )}

          <div ref={scrollBodyRef} className="nf-mem-modal-scroll" tabIndex={0}>
            <div className="nf-mem-modal-inner">
              <Dialog.Title className="nf-mem-sr-only">{modalTitle}</Dialog.Title>

              {loading && !block && (
                <div className="nf-mem-modal-loading" role="status">
                  正在展开记忆…
                </div>
              )}

              {block && !isComposite && (
                <article className="nf-mem-modal-single">
                  {block.media?.length > 0 && (
                    <ModalMediaGallery media={block.media} />
                  )}

                  {editing ? (
                    <div className="nf-mem-modal-editor">
                      <input
                        type="text"
                        className="nf-mem-modal-title-input"
                        value={draftTitle}
                        onChange={e => setDraftTitle(e.target.value)}
                        placeholder="标题（可选）"
                      />
                      <textarea
                        className="nf-mem-modal-body-input"
                        value={draftBody}
                        onChange={e => setDraftBody(e.target.value)}
                        rows={10}
                        placeholder="记录正文…"
                        onKeyDown={e => {
                          if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                            e.preventDefault()
                            void saveEdits()
                          }
                        }}
                      />
                      <div className="nf-mem-modal-edit-bar">
                        <span className="nf-mem-modal-edit-hint">
                          {fmtShortcut('⌘↵')} 保存
                        </span>
                        <div className="nf-mem-modal-edit-btns">
                          <button
                            type="button"
                            className="nf-mem-modal-ghost-btn"
                            disabled={busy}
                            onClick={cancelEditing}
                          >
                            取消
                          </button>
                          <button
                            type="button"
                            className="nf-mem-modal-save-btn"
                            disabled={busy}
                            onClick={() => { void saveEdits() }}
                          >
                            <Check size={13.5} aria-hidden />
                            <span>{busy ? '保存中…' : '保存'}</span>
                          </button>
                        </div>
                      </div>
                    </div>
                  ) : (
                    <>
                      {block.title && !isRedundantTitle(block.title, singleBodyText) && (
                        <h1 className="nf-mem-modal-h1">{block.title}</h1>
                      )}
                      {singleBodyText ? (
                        <MemoryMarkdownProse
                          source={singleBodyText}
                          className="nf-mem-modal-prose"
                        />
                      ) : (
                        !block.media?.length && (
                          <p className="nf-mem-modal-empty-text">这条记忆还没有文字内容。</p>
                        )
                      )}
                    </>
                  )}

                  <div className="nf-mem-modal-foot-bar">
                    <TagEditorBar
                      tags={block.tags || []}
                      disabled={busy}
                      onChangeTags={handleUpdateTags}
                    />
                  </div>
                </article>
              )}

              {block && isComposite && (
                <div className="nf-mem-modal-composite">
                  {editing ? (
                    <div className="nf-mem-modal-comp-title-edit">
                      <input
                        type="text"
                        className="nf-mem-modal-title-input"
                        value={draftTitle}
                        onChange={e => setDraftTitle(e.target.value)}
                        placeholder="给这组记忆起个名字（可选）"
                        autoFocus
                        onKeyDown={e => {
                          if (e.key === 'Enter') {
                            e.preventDefault()
                            void saveEdits()
                          } else if (e.key === 'Escape') {
                            e.stopPropagation()
                            cancelEditing()
                          }
                        }}
                      />
                      <button
                        type="button"
                        className="nf-mem-modal-save-btn"
                        disabled={busy}
                        onClick={() => { void saveEdits() }}
                      >
                        <Check size={13.5} />
                        <span>保存</span>
                      </button>
                      <button
                        type="button"
                        className="nf-mem-modal-ghost-btn"
                        disabled={busy}
                        onClick={cancelEditing}
                      >
                        取消
                      </button>
                    </div>
                  ) : (
                    block.title && <h1 className="nf-mem-modal-h1">{block.title}</h1>
                  )}

                  <div className="nf-mem-modal-comp-bar">
                    <TagEditorBar
                      tags={block.tags || []}
                      disabled={busy}
                      onChangeTags={handleUpdateTags}
                    />
                    <span className="nf-mem-modal-comp-hint">
                      拖动左侧把手或使用上下按钮调整顺序
                    </span>
                  </div>

                  <div className="nf-mem-child-list" role="list">
                    {orderedChildren.map((child, idx) => {
                      const isDraggingThis = dragChildId === child.id
                      const showDropBefore = dragChildId !== null && dropSlotIdx === idx
                      const childText = String(child.body || child.bodyPreview || '').trim()

                      return (
                        <React.Fragment key={child.id}>
                          {showDropBefore && <div className="nf-mem-child-drop-line" aria-hidden />}
                          <section
                            role="listitem"
                            ref={el => {
                              if (el) childRowRefs.current.set(child.id, el)
                              else childRowRefs.current.delete(child.id)
                            }}
                            className={'nf-mem-child-card' + (isDraggingThis ? ' is-dragging' : '')}
                            style={isDraggingThis ? { transform: `translateY(${dragYOffset}px)` } : undefined}
                          >
                            <div className="nf-mem-child-head">
                              <button
                                type="button"
                                className="nf-mem-child-grip"
                                aria-label="拖动调整顺序"
                                title="按住上下拖动排序"
                                onPointerDown={e => handleChildGripPointerDown(e, child.id, idx)}
                              >
                                <GripVertical size={14} />
                              </button>
                              <span className="nf-mem-child-idx">
                                {String(idx + 1).padStart(2, '0')}
                              </span>
                              <span className="nf-mem-child-time">
                                {formatRelativeTime(child.updatedAt || child.createdAt)}
                              </span>

                              <div className="nf-mem-child-acts">
                                <button
                                  type="button"
                                  className="nf-mem-child-icon-btn"
                                  disabled={idx === 0 || busy}
                                  title="上移一块"
                                  aria-label="上移一块"
                                  onClick={() => moveChildByStep(idx, -1)}
                                >
                                  <ArrowUp size={13} />
                                </button>
                                <button
                                  type="button"
                                  className="nf-mem-child-icon-btn"
                                  disabled={idx === orderedChildren.length - 1 || busy}
                                  title="下移一块"
                                  aria-label="下移一块"
                                  onClick={() => moveChildByStep(idx, 1)}
                                >
                                  <ArrowDown size={13} />
                                </button>
                                <button
                                  type="button"
                                  className="nf-mem-child-extract-btn"
                                  disabled={busy}
                                  onClick={() => { void handleExtractChild(child.id) }}
                                >
                                  <Unlink size={12.5} aria-hidden />
                                  <span>拆出为独立卡</span>
                                </button>
                              </div>
                            </div>

                            <div className="nf-mem-child-body">
                              {child.media?.length > 0 && (
                                <ModalMediaGallery media={child.media} compact />
                              )}
                              {child.title && !isRedundantTitle(child.title, childText) && (
                                <h3 className="nf-mem-child-title">{child.title}</h3>
                              )}
                              {childText ? (
                                <MemoryMarkdownProse
                                  source={childText}
                                  className="nf-mem-modal-prose is-child"
                                />
                              ) : (
                                !child.media?.length && (
                                  <p className="nf-mem-modal-empty-text">（空内容块）</p>
                                )
                              )}
                              {child.tags?.length > 0 && (
                                <div className="nf-mem-child-tags">
                                  {child.tags.map(t => (
                                    <span key={t} className="nf-mem-child-tag">#{t}</span>
                                  ))}
                                </div>
                              )}
                            </div>
                          </section>
                        </React.Fragment>
                      )
                    })}
                    {dragChildId !== null && dropSlotIdx === orderedChildren.length && (
                      <div className="nf-mem-child-drop-line" aria-hidden />
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
