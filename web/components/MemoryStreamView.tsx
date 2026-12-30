import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Film,
  Hash,
  Image as ImageIcon,
  Layers,
  MoreHorizontal,
  Music,
  PanelLeft,
  Paperclip,
  Play,
  RotateCcw,
  Search,
  Send,
  Sparkles,
  X,
} from 'lucide-react'
import { noe } from '../hearth.js'
import { dialog, openMenu, toast } from '../ui.js'
import { AnimatedColumn } from '../motion.js'
import { fmtShortcut } from '../platform.js'
import { useWorkbenchSelector } from '../workbench/store.js'
import { SecondarySidebarShell } from './SecondarySidebarShell.tsx'
import { MasonryWall } from './MasonryWall.tsx'
import {
  MemoryCardPreviewModal,
  countChars,
  extractInlineTags,
  formatRelativeTime,
  inferMediaType,
  mediaDisplayName,
  resolveMemoryMediaUrl,
  stripMarkdownPreview,
  type MemoryBlock,
  type MemoryBlockKind,
  type MemoryMediaItem,
  type MemoryMergeUndoPayload,
  type MemoryTagCount,
} from './MemoryCardPreviewModal.tsx'

export type {
  MemoryBlock,
  MemoryBlockKind,
  MemoryMediaItem,
  MemoryTagCount,
  MemoryMergeUndoPayload,
}

export interface MemoryStreamViewProps {
  sidebarOpen?: boolean
  sidebarWidth?: number
  onToggleSidebar?: () => void
  onOpenOnDesk?: (blockId: string) => void | Promise<void>
}

interface PendingUpload {
  id: string
  dataUrl: string
  fileName: string
  mime: string
  kind: 'image' | 'video' | 'audio' | 'other'
}

interface DragVisualState {
  sourceBlock: MemoryBlock
  x: number
  y: number
  width: number
  hoveredTargetId: string | null
  armedTargetId: string | null
}

interface UndoBannerState {
  id: number
  message: string
  payload: MemoryMergeUndoPayload
}

const DRAG_THRESHOLD_PX = 6
const MERGE_DWELL_MS = 320

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result || ''))
    reader.onerror = () => reject(new Error(`无法读取文件：${file.name}`))
    reader.readAsDataURL(file)
  })
}

function classifyFileKind(file: File): 'image' | 'video' | 'audio' | 'other' {
  const mime = String(file.type || '').toLowerCase()
  if (mime.startsWith('image/')) return 'image'
  if (mime.startsWith('video/')) return 'video'
  if (mime.startsWith('audio/')) return 'audio'
  return inferMediaType({ fileName: file.name, mime })
}

function pickCardDisplayMode(block: MemoryBlock): 'composite' | 'media' | 'doc' | 'short' {
  if (block.blockKind === 'composite') return 'composite'
  if (block.media && block.media.length > 0) return 'media'
  const cleanText = stripMarkdownPreview(block.bodyPreview || block.body || '')
  if (block.blockKind === 'doc' || (block.title && cleanText.length > 100) || cleanText.length > 220) {
    return 'doc'
  }
  return 'short'
}

interface MemoryCardVisualProps {
  block: MemoryBlock
  isDraggingSource: boolean
  isMergeHover: boolean
  isMergeArmed: boolean
  onPointerDown: (e: React.PointerEvent, block: MemoryBlock) => void
  onClick: (block: MemoryBlock) => void
  onContextMenu: (e: React.MouseEvent, block: MemoryBlock) => void
  onMoreClick: (e: React.MouseEvent, block: MemoryBlock) => void
  onTagClick: (tag: string) => void
}

function MemoryStreamCard({
  block,
  isDraggingSource,
  isMergeHover,
  isMergeArmed,
  onPointerDown,
  onClick,
  onContextMenu,
  onMoreClick,
  onTagClick,
}: MemoryCardVisualProps) {
  const mode = pickCardDisplayMode(block)
  const previewText = useMemo(
    () => stripMarkdownPreview(block.bodyPreview || block.body || ''),
    [block.bodyPreview, block.body]
  )
  const isQuoteSized = mode === 'short' && !block.title && previewText.length > 0 && previewText.length <= 84
  const media = block.media || []
  const images = useMemo(() => media.filter(m => inferMediaType(m) === 'image'), [media])
  const videos = useMemo(() => media.filter(m => inferMediaType(m) === 'video'), [media])
  const audios = useMemo(() => media.filter(m => inferMediaType(m) === 'audio'), [media])

  const childList = block.children || []
  const childCount = mode === 'composite'
    ? Math.max(childList.length, block.childrenIds?.length || 0)
    : 0
  const previewChildren = childList.slice(0, 2)
  const extraChildCount = Math.max(0, childCount - previewChildren.length)
  const textChars = useMemo(() => countChars(block.body || block.bodyPreview || ''), [block.body, block.bodyPreview])

  const cardClass = [
    'nf-mem-card',
    `is-${mode}`,
    isQuoteSized ? 'is-quote' : '',
    isDraggingSource ? 'is-drag-source' : '',
    isMergeHover ? 'is-merge-hover' : '',
    isMergeArmed ? 'is-merge-armed' : '',
  ].filter(Boolean).join(' ')

  return (
    <article
      data-memory-card-id={block.id}
      className={cardClass}
      tabIndex={0}
      role="button"
      aria-label={block.title || previewText.slice(0, 48) || '记忆卡片'}
      onPointerDown={e => onPointerDown(e, block)}
      onClick={() => onClick(block)}
      onContextMenu={e => onContextMenu(e, block)}
      onKeyDown={e => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault()
          onClick(block)
        }
      }}
    >
      {isMergeArmed && (
        <div className="nf-mem-merge-pill" aria-live="polite">
          <Layers size={12.5} aria-hidden />
          <span>松手合拢为组合卡片</span>
        </div>
      )}

      <button
        type="button"
        className="nf-mem-card-more"
        data-no-drag="true"
        aria-label="更多操作"
        title="更多操作"
        onPointerDown={e => e.stopPropagation()}
        onClick={e => {
          e.stopPropagation()
          onMoreClick(e, block)
        }}
      >
        <MoreHorizontal size={14} />
      </button>

      {mode === 'composite' && (
        <div className="nf-mem-comp-inner">
          <div className="nf-mem-comp-head">
            {block.title ? (
              <h3 className="nf-mem-card-title">{block.title}</h3>
            ) : (
              <span className="nf-mem-comp-label">组合记忆</span>
            )}
            <span className="nf-mem-comp-badge">
              <Layers size={11} aria-hidden />
              <span>含 {childCount} 块</span>
            </span>
          </div>

          <div className="nf-mem-comp-slices">
            {previewChildren.map(child => {
              const cThumb = (child.media || []).find(m => inferMediaType(m) === 'image')
              const cThumbUrl = cThumb ? resolveMemoryMediaUrl(cThumb) : ''
              const cHasVideo = (child.media || []).some(m => inferMediaType(m) === 'video')
              const cHasAudio = (child.media || []).some(m => inferMediaType(m) === 'audio')
              const cText = stripMarkdownPreview(child.title || child.bodyPreview || child.body || '')
              return (
                <div key={child.id} className="nf-mem-comp-slice">
                  {cThumbUrl && (
                    <img
                      src={cThumbUrl}
                      alt=""
                      className="nf-mem-comp-slice-thumb"
                      loading="lazy"
                      draggable={false}
                    />
                  )}
                  <div className="nf-mem-comp-slice-text">
                    {cText ? (
                      <p>{cText}</p>
                    ) : (
                      <p className="is-muted">
                        {cHasVideo ? '视频片段' : cHasAudio ? '音频片段' : cThumbUrl ? '图片片段' : '记忆片段'}
                      </p>
                    )}
                  </div>
                </div>
              )
            })}
            {previewChildren.length === 0 && previewText && (
              <p className="nf-mem-card-excerpt">{previewText}</p>
            )}
          </div>

          {extraChildCount > 0 && (
            <div className="nf-mem-comp-more-hint">另有 {extraChildCount} 块内容</div>
          )}
        </div>
      )}

      {mode === 'media' && (
        <div className="nf-mem-media-inner">
          {images.length === 1 && (
            <div className="nf-mem-media-hero">
              <img
                src={resolveMemoryMediaUrl(images[0])}
                alt={mediaDisplayName(images[0])}
                loading="lazy"
                draggable={false}
              />
            </div>
          )}

          {images.length > 1 && (
            <div className={'nf-mem-media-grid ' + (images.length === 2 ? 'is-two' : 'is-multi')}>
              {images.slice(0, 3).map((img, i) => (
                <div key={`${img.absPath || img.relPath || i}`} className="nf-mem-media-cell">
                  <img
                    src={resolveMemoryMediaUrl(img)}
                    alt={mediaDisplayName(img)}
                    loading="lazy"
                    draggable={false}
                  />
                  {i === 2 && images.length > 3 && (
                    <span className="nf-mem-media-more-count">+{images.length - 3}</span>
                  )}
                </div>
              ))}
            </div>
          )}

          {videos.length > 0 && (
            <div className="nf-mem-media-video-tile">
              <video
                src={resolveMemoryMediaUrl(videos[0])}
                preload="metadata"
                muted
                playsInline
              />
              <span className="nf-mem-video-play-chip" aria-hidden>
                <Play size={12} fill="currentColor" />
                <span>{videos.length > 1 ? `${videos.length} 段视频` : mediaDisplayName(videos[0])}</span>
              </span>
            </div>
          )}

          {audios.length > 0 && (
            <div className="nf-mem-media-audio-pill">
              <Music size={14} aria-hidden />
              <span>{mediaDisplayName(audios[0])}</span>
              {audios.length > 1 && <small>+{audios.length - 1}</small>}
            </div>
          )}

          {(block.title || previewText) && (
            <div className="nf-mem-media-caption">
              {block.title && <h3 className="nf-mem-card-title">{block.title}</h3>}
              {previewText && <p className="nf-mem-card-excerpt">{previewText}</p>}
            </div>
          )}
        </div>
      )}

      {mode === 'doc' && (
        <div className="nf-mem-doc-inner">
          {block.title && <h3 className="nf-mem-doc-title">{block.title}</h3>}
          {previewText && <p className="nf-mem-doc-excerpt">{previewText}</p>}
        </div>
      )}

      {mode === 'short' && (
        <div className="nf-mem-short-inner">
          {block.title && <h3 className="nf-mem-card-title">{block.title}</h3>}
          {previewText && <p className="nf-mem-short-text">{previewText}</p>}
        </div>
      )}

      <footer className="nf-mem-card-foot">
        <div className="nf-mem-card-tags">
          {(block.tags || []).slice(0, 4).map(tag => (
            <button
              key={tag}
              type="button"
              className="nf-mem-card-tag"
              data-no-drag="true"
              onPointerDown={e => e.stopPropagation()}
              onClick={e => {
                e.stopPropagation()
                onTagClick(tag)
              }}
            >
              #{tag}
            </button>
          ))}
        </div>
        <div className="nf-mem-card-meta">
          {mode === 'doc' && textChars > 0 && (
            <span>{textChars.toLocaleString('zh-CN')} 字</span>
          )}
          <span>{formatRelativeTime(block.updatedAt || block.createdAt)}</span>
        </div>
      </footer>
    </article>
  )
}

export function MemoryStreamView({
  sidebarOpen = true,
  sidebarWidth = 240,
  onToggleSidebar,
  onOpenOnDesk,
}: MemoryStreamViewProps) {
  const isConnected = useWorkbenchSelector(() => Boolean(noe.connected))

  // Stream data & filters
  const [items, setItems] = useState<MemoryBlock[]>([])
  const [total, setTotal] = useState(0)
  const [allTotal, setAllTotal] = useState(0)
  const [tags, setTags] = useState<MemoryTagCount[]>([])
  const [activeTag, setActiveTag] = useState<string>('')
  const [searchQuery, setSearchQuery] = useState('')
  const [debouncedQuery, setDebouncedQuery] = useState('')
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')

  // Flomo-style quick capture composer
  const [draftBody, setDraftBody] = useState('')
  const [uploads, setUploads] = useState<PendingUpload[]>([])
  const [submitting, setSubmitting] = useState(false)
  const [composerDropActive, setComposerDropActive] = useState(false)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const stageScrollRef = useRef<HTMLDivElement>(null)

  // Preview lightbox state
  const [previewBlockId, setPreviewBlockId] = useState<string | null>(null)
  const previewInitialBlock = useMemo(
    () => (previewBlockId ? items.find(b => b.id === previewBlockId) || null : null),
    [previewBlockId, items]
  )

  // Drag-to-merge state
  const [dragVisual, setDragVisual] = useState<DragVisualState | null>(null)
  const suppressClickUntilRef = useRef(0)
  const dragCleanupRef = useRef<(() => void) | null>(null)

  // Floating Undo toast after physical merge
  const [undoBanner, setUndoBanner] = useState<UndoBannerState | null>(null)
  const [undoing, setUndoing] = useState(false)
  const undoTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const undoSeqRef = useRef(0)

  // Search debounce
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedQuery(searchQuery.trim())
    }, 180)
    return () => clearTimeout(timer)
  }, [searchQuery])

  const loadStream = useCallback(async (opts?: { silent?: boolean }) => {
    const silent = Boolean(opts?.silent)
    if (!silent) {
      setLoading(true)
      setLoadError('')
    }
    try {
      if (debouncedQuery) {
        const res = await noe.request('memory.stream.search', {
          query: debouncedQuery,
          tag: activeTag || undefined,
          limit: 120,
        }) as { items?: MemoryBlock[] }
        const found = Array.isArray(res?.items) ? res.items : []
        setItems(found)
        setTotal(found.length)
      } else {
        const res = await noe.request('memory.stream.list', {
          tag: activeTag || undefined,
          limit: 200,
          offset: 0,
        }) as { items?: MemoryBlock[]; total?: number; tags?: MemoryTagCount[] }
        const nextItems = Array.isArray(res?.items) ? res.items : []
        const nextTotal = typeof res?.total === 'number' ? res.total : nextItems.length
        setItems(nextItems)
        setTotal(nextTotal)
        if (!activeTag) {
          setAllTotal(nextTotal)
        }
        if (Array.isArray(res?.tags)) {
          setTags(res.tags)
        }
      }
      if (!silent) setLoadError('')
    } catch (e: any) {
      if (!silent) {
        setLoadError(e?.message || '无法加载记忆流')
      }
    } finally {
      if (!silent) setLoading(false)
    }
  }, [activeTag, debouncedQuery])

  useEffect(() => {
    if (!isConnected) return
    void loadStream()
  }, [isConnected, loadStream])

  // Also load full tag counts once if initial render happened with a query/tag
  const refreshTagList = useCallback(async () => {
    if (!isConnected) return
    try {
      const res = await noe.request('memory.stream.list', { limit: 1, offset: 0 }) as {
        total?: number
        tags?: MemoryTagCount[]
      }
      if (typeof res?.total === 'number') setAllTotal(res.total)
      if (Array.isArray(res?.tags)) setTags(res.tags)
    } catch {}
  }, [isConnected])

  // Live updates via memory/changed
  useEffect(() => {
    if (!isConnected) return
    let timer: ReturnType<typeof setTimeout> | null = null
    const off = noe.on('memory/changed', () => {
      if (timer) clearTimeout(timer)
      timer = setTimeout(() => {
        void loadStream({ silent: true })
        if (activeTag || debouncedQuery) {
          void refreshTagList()
        }
      }, 120)
    })
    return () => {
      if (timer) clearTimeout(timer)
      try { off?.() } catch {}
    }
  }, [isConnected, loadStream, activeTag, debouncedQuery, refreshTagList])

  // Cleanup drag listeners & undo timer on unmount
  useEffect(() => {
    return () => {
      dragCleanupRef.current?.()
      if (undoTimerRef.current) clearTimeout(undoTimerRef.current)
    }
  }, [])

  // Auto-grow composer textarea
  useEffect(() => {
    const el = textareaRef.current
    if (!el) return
    el.style.height = 'auto'
    const nextH = Math.min(240, Math.max(66, el.scrollHeight))
    el.style.height = `${nextH}px`
  }, [draftBody])

  const liveDraftTags = useMemo(() => extractInlineTags(draftBody), [draftBody])

  const addFilesToUploads = useCallback(async (files: FileList | File[]) => {
    const list = Array.from(files || [])
    if (!list.length) return
    const next: PendingUpload[] = []
    for (const file of list) {
      if (file.size > 60 * 1024 * 1024) {
        toast(`文件过大（超过 60MB）：${file.name}`)
        continue
      }
      try {
        const dataUrl = await readFileAsDataUrl(file)
        next.push({
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          dataUrl,
          fileName: file.name || `paste-${Date.now()}.png`,
          mime: file.type || 'application/octet-stream',
          kind: classifyFileKind(file),
        })
      } catch (err: any) {
        toast(err?.message || '读取附件失败')
      }
    }
    if (next.length) {
      setUploads(prev => [...prev, ...next])
    }
  }, [])

  const handleComposerPaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const files: File[] = []
    if (e.clipboardData?.items) {
      for (const item of Array.from(e.clipboardData.items)) {
        if (item.kind === 'file') {
          const f = item.getAsFile()
          if (f) files.push(f)
        }
      }
    }
    if (files.length > 0) {
      e.preventDefault()
      void addFilesToUploads(files)
    }
  }

  const handleComposerDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault()
    setComposerDropActive(false)
    if (e.dataTransfer?.files?.length) {
      void addFilesToUploads(e.dataTransfer.files)
    }
  }

  const handleSubmitCapture = async () => {
    const trimmed = draftBody.trim()
    if ((!trimmed && uploads.length === 0) || submitting) return
    setSubmitting(true)
    try {
      const autoTags = extractInlineTags(trimmed)
      const mergedTags = activeTag && !autoTags.some(t => t.toLowerCase() === activeTag.toLowerCase())
        ? [activeTag, ...autoTags]
        : autoTags

      const created = await noe.request('memory.block.create', {
        body: trimmed,
        tags: mergedTags.length ? mergedTags : undefined,
        mediaUploads: uploads.length
          ? uploads.map(u => ({ dataUrl: u.dataUrl, fileName: u.fileName, mime: u.mime }))
          : undefined,
      }) as MemoryBlock

      setDraftBody('')
      setUploads([])
      if (textareaRef.current) {
        textareaRef.current.style.height = '66px'
      }
      if (created && created.id && !debouncedQuery) {
        setItems(prev => [created, ...prev.filter(x => x.id !== created.id)])
        setTotal(t => t + 1)
        if (!activeTag) setAllTotal(t => t + 1)
      }
      void loadStream({ silent: true })
      if (activeTag || debouncedQuery) void refreshTagList()
    } catch (e: any) {
      toast(e?.message || '记录失败，请重试')
    } finally {
      setSubmitting(false)
    }
  }

  const handleDeleteBlock = useCallback(async (block: MemoryBlock) => {
    const ok = await dialog(
      '删除这条记忆？',
      block.blockKind === 'composite'
        ? '仅移除这条组合索引，不会破坏原磁盘文件。'
        : '这条记忆将从记忆流中移除。',
      '删除'
    )
    if (!ok) return
    try {
      await noe.request('memory.block.delete', { id: block.id })
      setItems(prev => prev.filter(x => x.id !== block.id))
      setTotal(t => Math.max(0, t - 1))
      if (!activeTag) setAllTotal(t => Math.max(0, t - 1))
      if (previewBlockId === block.id) setPreviewBlockId(null)
      toast('已删除记忆')
      void loadStream({ silent: true })
      if (activeTag || debouncedQuery) void refreshTagList()
    } catch (e: any) {
      toast(e?.message || '删除失败')
    }
  }, [activeTag, debouncedQuery, loadStream, previewBlockId, refreshTagList])

  const openCardActionsMenu = useCallback((anchor: any, block: MemoryBlock, right = false) => {
    openMenu(anchor, [
      ['预览', () => setPreviewBlockId(block.id)],
      onOpenOnDesk
        ? ['在创作台打开', () => onOpenOnDesk(block.id)]
        : null,
      null,
      ['删除', () => handleDeleteBlock(block), '', 'danger'],
    ], right)
  }, [handleDeleteBlock, onOpenOnDesk])

  const showMergeUndoBanner = useCallback((payload: MemoryMergeUndoPayload) => {
    if (undoTimerRef.current) clearTimeout(undoTimerRef.current)
    const id = ++undoSeqRef.current
    setUndoBanner({
      id,
      message: payload.mode === 'appended_to_composite'
        ? '已并入组合卡片'
        : '已合拢为组合卡片',
      payload,
    })
    undoTimerRef.current = setTimeout(() => {
      setUndoBanner(cur => (cur?.id === id ? null : cur))
    }, 8500)
  }, [])

  const handleUndoMerge = async () => {
    if (!undoBanner || undoing) return
    setUndoing(true)
    const { compositeId, addedChildIds } = undoBanner.payload
    try {
      for (const childId of addedChildIds) {
        await noe.request('memory.block.extractChild', { compositeId, childId })
      }
      if (undoTimerRef.current) clearTimeout(undoTimerRef.current)
      setUndoBanner(null)
      toast('已撤销合拢')
      void loadStream({ silent: true })
      if (activeTag || debouncedQuery) void refreshTagList()
    } catch (e: any) {
      toast(e?.message || '撤销合拢失败')
    } finally {
      setUndoing(false)
    }
  }

  const executePhysicalMerge = useCallback(async (sourceId: string, targetId: string) => {
    if (!sourceId || !targetId || sourceId === targetId) return
    try {
      const res = await noe.request('memory.block.merge', { sourceId, targetId }) as {
        composite: MemoryBlock
        undoPayload: MemoryMergeUndoPayload
      }
      if (res?.composite) {
        setItems(prev => {
          const filtered = prev.filter(b => b.id !== sourceId && b.id !== targetId)
          return [res.composite, ...filtered]
        })
      }
      if (res?.undoPayload) {
        showMergeUndoBanner(res.undoPayload)
      }
      void loadStream({ silent: true })
      if (activeTag || debouncedQuery) void refreshTagList()
    } catch (e: any) {
      toast(e?.message || '合拢失败，请重试')
    }
  }, [activeTag, debouncedQuery, loadStream, refreshTagList, showMergeUndoBanner])

  // System-level iOS-style native Pointer Events physical drag-to-merge
  const handleCardPointerDown = useCallback((e: React.PointerEvent, block: MemoryBlock) => {
    if (e.button !== 0) return
    const targetEl = e.target as HTMLElement | null
    if (targetEl?.closest('button, a, input, textarea, [data-no-drag="true"]')) return

    const cardEl = e.currentTarget as HTMLElement
    const rect = cardEl.getBoundingClientRect()
    const startX = e.clientX
    const startY = e.clientY
    const ghostW = Math.min(Math.max(rect.width, 220), 296)
    const ghostH = Math.min(Math.max(rect.height, 84), 148)
    const offsetX = Math.min(Math.max(startX - rect.left, 24), ghostW - 24)
    const offsetY = Math.min(Math.max(startY - rect.top, 20), ghostH - 20)

    let started = false
    let hoveredId: string | null = null
    let armedId: string | null = null
    let dwellTimer: ReturnType<typeof setTimeout> | null = null
    let autoScrollRaf: number | null = null
    let lastClientX = startX
    let lastClientY = startY

    const clearDwell = () => {
      if (dwellTimer) {
        clearTimeout(dwellTimer)
        dwellTimer = null
      }
    }

    const findHitTargetId = (clientX: number, clientY: number): string | null => {
      const ghostLeft = clientX - offsetX
      const ghostTop = clientY - offsetY
      const centerX = ghostLeft + ghostW / 2
      const centerY = ghostTop + ghostH / 2

      const nodes = document.querySelectorAll<HTMLElement>('[data-memory-card-id]')
      let pointerFallback: string | null = null
      for (const node of Array.from(nodes)) {
        const id = node.dataset.memoryCardId
        if (!id || id === block.id) continue
        const r = node.getBoundingClientRect()
        if (centerX >= r.left && centerX <= r.right && centerY >= r.top && centerY <= r.bottom) {
          return id
        }
        if (!pointerFallback && clientX >= r.left && clientX <= r.right && clientY >= r.top && clientY <= r.bottom) {
          pointerFallback = id
        }
      }
      return pointerFallback
    }

    const tickAutoScroll = () => {
      const scroller = stageScrollRef.current
      if (started && scroller) {
        const sr = scroller.getBoundingClientRect()
        const edge = 64
        if (lastClientY < sr.top + edge) {
          scroller.scrollTop -= Math.max(4, Math.round((sr.top + edge - lastClientY) / 5))
        } else if (lastClientY > sr.bottom - edge) {
          scroller.scrollTop += Math.max(4, Math.round((lastClientY - (sr.bottom - edge)) / 5))
        }
      }
      if (started) {
        autoScrollRaf = requestAnimationFrame(tickAutoScroll)
      }
    }

    const cleanup = () => {
      clearDwell()
      if (autoScrollRaf !== null) {
        cancelAnimationFrame(autoScrollRaf)
        autoScrollRaf = null
      }
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onCancel)
      window.removeEventListener('keydown', onKeyDown)
      document.body.classList.remove('nf-mem-dragging')
      dragCleanupRef.current = null
      setDragVisual(null)
    }

    const onMove = (ev: PointerEvent) => {
      lastClientX = ev.clientX
      lastClientY = ev.clientY
      const dist = Math.hypot(ev.clientX - startX, ev.clientY - startY)
      if (!started) {
        if (dist <= DRAG_THRESHOLD_PX) return
        started = true
        document.body.classList.add('nf-mem-dragging')
        autoScrollRaf = requestAnimationFrame(tickAutoScroll)
      }

      const nextHover = findHitTargetId(ev.clientX, ev.clientY)
      if (nextHover !== hoveredId) {
        clearDwell()
        hoveredId = nextHover
        armedId = null
        if (hoveredId) {
          const candidateId = hoveredId
          dwellTimer = setTimeout(() => {
            if (hoveredId === candidateId) {
              armedId = candidateId
              setDragVisual(prev => (prev ? { ...prev, armedTargetId: candidateId } : prev))
            }
          }, MERGE_DWELL_MS)
        }
      }

      setDragVisual({
        sourceBlock: block,
        x: ev.clientX - offsetX,
        y: ev.clientY - offsetY,
        width: ghostW,
        hoveredTargetId: hoveredId,
        armedTargetId: armedId,
      })
    }

    const onUp = () => {
      const wasStarted = started
      const mergeTarget = armedId
      cleanup()
      if (wasStarted) {
        suppressClickUntilRef.current = Date.now() + 300
        if (mergeTarget && mergeTarget !== block.id) {
          void executePhysicalMerge(block.id, mergeTarget)
        }
      }
    }

    const onCancel = () => {
      if (started) suppressClickUntilRef.current = Date.now() + 300
      cleanup()
    }

    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        if (started) suppressClickUntilRef.current = Date.now() + 300
        cleanup()
      }
    }

    dragCleanupRef.current = cleanup
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onCancel)
    window.addEventListener('keydown', onKeyDown)
  }, [executePhysicalMerge])

  const handleCardClick = useCallback((block: MemoryBlock) => {
    if (Date.now() < suppressClickUntilRef.current) return
    setPreviewBlockId(block.id)
  }, [])

  const handleCardContextMenu = useCallback((e: React.MouseEvent, block: MemoryBlock) => {
    e.preventDefault()
    openCardActionsMenu(
      { left: e.clientX, top: e.clientY, right: e.clientX, bottom: e.clientY, width: 0, height: 0 },
      block,
      false
    )
  }, [openCardActionsMenu])

  const handleCardMoreClick = useCallback((e: React.MouseEvent, block: MemoryBlock) => {
    openCardActionsMenu(e.currentTarget, block, true)
  }, [openCardActionsMenu])

  const handleSelectTag = useCallback((tag: string) => {
    setActiveTag(prev => (prev === tag ? '' : tag))
  }, [])

  const ghostPreviewText = dragVisual
    ? stripMarkdownPreview(dragVisual.sourceBlock.title || dragVisual.sourceBlock.bodyPreview || dragVisual.sourceBlock.body || '')
    : ''
  const ghostThumbItem = dragVisual?.sourceBlock.media?.find(m => inferMediaType(m) === 'image')
  const ghostThumbUrl = ghostThumbItem ? resolveMemoryMediaUrl(ghostThumbItem) : ''

  return (
    <div className="nf-hub-layout nf-mem-hub">
      <AnimatedColumn
        open={sidebarOpen}
        width={sidebarWidth}
        side="left"
        className="nf-hub-nav"
        ariaLabel="记忆流标签导航"
        style={{ '--sidebar-w': `${sidebarWidth}px` } as React.CSSProperties}
      >
        <SecondarySidebarShell
          title="记忆流"
          offline={!isConnected}
          onToggleCollapse={onToggleSidebar}
          collapseTitle="收起记忆栏"
        >
          <div className="nf-hub-nav-list nf-mem-nav-list">
            <button
              type="button"
              className={'nf-hub-nav-item nf-mem-nav-item' + (!activeTag ? ' active' : '')}
              onClick={() => setActiveTag('')}
            >
              <Layers size={15} />
              <span className="nf-mem-nav-label">全部记忆</span>
              <span className="nf-mem-nav-count">{allTotal}</span>
            </button>

            <div className="nf-mem-nav-sec-label">标签</div>

            {tags.length === 0 ? (
              <div className="nf-mem-nav-empty">
                在速记中输入 <code>#标签</code> 自动归类
              </div>
            ) : (
              tags.map(t => (
                <button
                  key={t.tag}
                  type="button"
                  className={'nf-hub-nav-item nf-mem-nav-item' + (activeTag === t.tag ? ' active' : '')}
                  onClick={() => handleSelectTag(t.tag)}
                >
                  <Hash size={13.5} />
                  <span className="nf-mem-nav-label">{t.tag}</span>
                  <span className="nf-mem-nav-count">{t.count}</span>
                </button>
              ))
            )}
          </div>
        </SecondarySidebarShell>
      </AnimatedColumn>

      <section className="nf-hub-sheet nf-mem-stage" aria-label="记忆流主舞台">
        <header className="nf-mem-topbar">
          <div className="nf-mem-topbar-left">
            {!sidebarOpen && onToggleSidebar && (
              <button
                type="button"
                className="nf-icon-btn"
                title="展开记忆栏"
                aria-label="展开记忆栏"
                onClick={onToggleSidebar}
              >
                <PanelLeft size={16} />
              </button>
            )}
            <h1 className="nf-mem-heading">
              {activeTag ? `#${activeTag}` : '记忆流'}
            </h1>
            {activeTag && (
              <button
                type="button"
                className="nf-mem-filter-clear"
                onClick={() => setActiveTag('')}
                title="清除标签筛选"
              >
                <X size={12} />
                <span>全部</span>
              </button>
            )}
            <span className="nf-mem-topbar-count">{total} 条</span>
          </div>

          <div className="nf-mem-search-box">
            <Search size={13.5} aria-hidden className="nf-mem-search-ico" />
            <input
              type="text"
              className="nf-mem-search-input"
              placeholder="搜索记忆、原话或 #标签…"
              value={searchQuery}
              onChange={e => setSearchQuery(e.target.value)}
              aria-label="搜索记忆流"
            />
            {searchQuery && (
              <button
                type="button"
                className="nf-mem-search-clear"
                aria-label="清空搜索"
                onClick={() => setSearchQuery('')}
              >
                <X size={12.5} />
              </button>
            )}
          </div>
        </header>

        <div ref={stageScrollRef} className="nf-mem-scroll">
          <div className="nf-mem-canvas-inner">
            {/* Warm flomo-style quick capture composer */}
            <div
              className={'nf-mem-composer' + (composerDropActive ? ' is-file-drop' : '')}
              onDragOver={e => {
                if (e.dataTransfer?.types?.includes('Files')) {
                  e.preventDefault()
                  setComposerDropActive(true)
                }
              }}
              onDragLeave={() => setComposerDropActive(false)}
              onDrop={handleComposerDrop}
            >
              <textarea
                ref={textareaRef}
                className="nf-mem-composer-input"
                placeholder="记下此刻的想法、摘录或片段… 支持 #标签 与粘贴图片"
                value={draftBody}
                rows={2}
                onChange={e => setDraftBody(e.target.value)}
                onPaste={handleComposerPaste}
                onKeyDown={e => {
                  if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                    e.preventDefault()
                    void handleSubmitCapture()
                  }
                }}
              />

              {uploads.length > 0 && (
                <div className="nf-mem-composer-uploads">
                  {uploads.map(u => (
                    <div key={u.id} className={'nf-mem-upload-chip is-' + u.kind}>
                      {u.kind === 'image' ? (
                        <img src={u.dataUrl} alt={u.fileName} className="nf-mem-upload-thumb" />
                      ) : u.kind === 'video' ? (
                        <Film size={13.5} aria-hidden />
                      ) : u.kind === 'audio' ? (
                        <Music size={13.5} aria-hidden />
                      ) : (
                        <Paperclip size={13.5} aria-hidden />
                      )}
                      {u.kind !== 'image' && (
                        <span className="nf-mem-upload-name">{u.fileName}</span>
                      )}
                      <button
                        type="button"
                        className="nf-mem-upload-rm"
                        aria-label={`移除 ${u.fileName}`}
                        onClick={() => setUploads(prev => prev.filter(x => x.id !== u.id))}
                      >
                        <X size={11} />
                      </button>
                    </div>
                  ))}
                </div>
              )}

              <div className="nf-mem-composer-foot">
                <div className="nf-mem-composer-tools">
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/*,video/*,audio/*"
                    multiple
                    hidden
                    onChange={e => {
                      if (e.target.files?.length) {
                        void addFilesToUploads(e.target.files)
                      }
                      e.target.value = ''
                    }}
                  />
                  <button
                    type="button"
                    className="nf-mem-tool-btn"
                    title="添加图片、视频或音频"
                    aria-label="添加媒体附件"
                    onClick={() => fileInputRef.current?.click()}
                  >
                    <ImageIcon size={15} />
                  </button>

                  <button
                    type="button"
                    className="nf-mem-tool-btn"
                    title="插入 #标签"
                    aria-label="插入标签"
                    onClick={() => {
                      const el = textareaRef.current
                      const prefix = draftBody && !/\s$/.test(draftBody) ? ' #' : '#'
                      setDraftBody(prev => prev + prefix)
                      requestAnimationFrame(() => el?.focus())
                    }}
                  >
                    <Hash size={15} />
                  </button>

                  {liveDraftTags.length > 0 && (
                    <div className="nf-mem-composer-live-tags">
                      {liveDraftTags.map(t => (
                        <span key={t} className="nf-mem-live-tag">#{t}</span>
                      ))}
                    </div>
                  )}
                </div>

                <div className="nf-mem-composer-submit-wrap">
                  <span className="nf-mem-composer-hint">{fmtShortcut('⌘↵')}</span>
                  <button
                    type="button"
                    className="nf-mem-send-btn"
                    disabled={submitting || (!draftBody.trim() && uploads.length === 0)}
                    onClick={() => { void handleSubmitCapture() }}
                  >
                    <Send size={13} aria-hidden />
                    <span>{submitting ? '记录中…' : '记录'}</span>
                  </button>
                </div>
              </div>
            </div>

            {loadError && (
              <div className="nf-mem-error-banner" role="alert">
                <span>{loadError}</span>
                <button type="button" onClick={() => { void loadStream() }}>重试</button>
              </div>
            )}

            {loading && items.length === 0 ? (
              <div className="nf-mem-empty-state" role="status">
                <span>正在翻开记忆流…</span>
              </div>
            ) : items.length === 0 ? (
              <div className="nf-mem-empty-state">
                <Sparkles size={22} aria-hidden className="nf-mem-empty-ico" />
                <p className="nf-mem-empty-title">
                  {debouncedQuery
                    ? `没有找到与「${debouncedQuery}」相关的记忆`
                    : activeTag
                      ? `#${activeTag} 下还没有记忆`
                      : '第一条记忆，从上方写下开始'}
                </p>
                <p className="nf-mem-empty-sub">
                  直接打字、粘贴截图或拖入音视频；将任意卡片拖到另一张上稍作停留，即可合拢为组合卡片。
                </p>
              </div>
            ) : (
              <MasonryWall className="nf-mem-wall" gap={14} minColWidth={268}>
                {items.map(block => (
                  <MemoryStreamCard
                    key={block.id}
                    block={block}
                    isDraggingSource={dragVisual?.sourceBlock.id === block.id}
                    isMergeHover={dragVisual?.hoveredTargetId === block.id && dragVisual?.armedTargetId !== block.id}
                    isMergeArmed={dragVisual?.armedTargetId === block.id}
                    onPointerDown={handleCardPointerDown}
                    onClick={handleCardClick}
                    onContextMenu={handleCardContextMenu}
                    onMoreClick={handleCardMoreClick}
                    onTagClick={handleSelectTag}
                  />
                ))}
              </MasonryWall>
            )}
          </div>
        </div>

        {/* Floating Undo Toast after physical card merge */}
        {undoBanner && (
          <div className="nf-mem-undo-bar" role="status" aria-live="polite">
            <Layers size={14} aria-hidden />
            <span className="nf-mem-undo-msg">{undoBanner.message}</span>
            <button
              type="button"
              className="nf-mem-undo-btn"
              disabled={undoing}
              onClick={() => { void handleUndoMerge() }}
            >
              <RotateCcw size={12.5} aria-hidden />
              <span>{undoing ? '撤销中…' : '撤销'}</span>
            </button>
            <button
              type="button"
              className="nf-mem-undo-close"
              aria-label="关闭提示"
              onClick={() => setUndoBanner(null)}
            >
              <X size={13} />
            </button>
          </div>
        )}
      </section>

      {/* Translucent floating drag ghost */}
      {dragVisual && (
        <div
          className={'nf-mem-drag-ghost' + (dragVisual.armedTargetId ? ' is-armed' : '')}
          style={{
            width: `${dragVisual.width}px`,
            transform: `translate3d(${Math.round(dragVisual.x)}px, ${Math.round(dragVisual.y)}px, 0) scale(0.96) rotate(-0.8deg)`,
          }}
          aria-hidden
        >
          {ghostThumbUrl && (
            <img src={ghostThumbUrl} alt="" className="nf-mem-drag-ghost-thumb" />
          )}
          <div className="nf-mem-drag-ghost-body">
            {dragVisual.sourceBlock.blockKind === 'composite' && (
              <span className="nf-mem-drag-ghost-pill">
                <Layers size={11} />
                <span>含 {Math.max(dragVisual.sourceBlock.children?.length || 0, dragVisual.sourceBlock.childrenIds?.length || 0)} 块</span>
              </span>
            )}
            <p>{ghostPreviewText || '记忆卡片'}</p>
          </div>
        </div>
      )}

      {/* Radix Dialog immersive preview lightbox */}
      <MemoryCardPreviewModal
        blockId={previewBlockId}
        initialBlock={previewInitialBlock}
        onClose={() => setPreviewBlockId(null)}
        onOpenOnDesk={onOpenOnDesk}
        onMutated={() => {
          void loadStream({ silent: true })
          if (activeTag || debouncedQuery) void refreshTagList()
        }}
      />
    </div>
  )
}
