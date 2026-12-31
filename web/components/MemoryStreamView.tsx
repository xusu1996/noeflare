/**
 * MyMind-Inspired Unified Memory Stream View (web/components/MemoryStreamView.tsx)
 *
 * Full-canvas sanctuary (zero secondary sidebar, zero bordered top header, zero bulky top composer):
 * - Top-right minimalist mode switches: `全部` · `标签` (popover when tags exist) · `意外发现` (Serendipity).
 * - Frameless giant serif-italic hero search: `努力回想……`.
 * - Masonry Grid Slot #0: `<QuickNoteCard />` (`新的快速笔记`) with FLIP spring expansion & blurred veil.
 * - Unified pure elevated `<MemorySpecimenCard />` items with iOS physical drag-to-merge and
 *   single-click `<MemoryCardPreviewModal />` lightbox (`[在创作台打开]` explicit button).
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import * as Popover from '@radix-ui/react-popover'
import {
  Hash,
  Layers,
  RotateCcw,
  Shuffle,
  Sparkles,
  X,
} from 'lucide-react'
import { noe } from '../hearth.js'
import { dialog, openMenu, toast } from '../ui.js'
import { useWorkbenchSelector } from '../workbench/store.js'
import { MasonryWall } from './MasonryWall.tsx'
import {
  MemoryCardPreviewModal,
  inferMediaType,
  resolveMemoryMediaUrl,
  stripMarkdownPreview,
  type MemoryBlock,
  type MemoryBlockKind,
  type MemoryMediaItem,
  type MemoryMergeUndoPayload,
  type MemoryTagCount,
} from './MemoryCardPreviewModal.tsx'
import { QuickNoteCard } from './memory-cards/QuickNoteCard.tsx'
import { MemorySpecimenCard } from './memory-cards/MemorySpecimenCard.tsx'
import {
  deterministicShuffle,
  isPureMediaKeyword,
  matchesSmartMediaKeyword,
} from './memory-cards/card-utils.ts'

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

type StreamViewTab = 'all' | 'serendipity'

const DRAG_THRESHOLD_PX = 6
const MERGE_DWELL_MS = 320

export function MemoryStreamView({
  onOpenOnDesk,
}: MemoryStreamViewProps) {
  const isConnected = useWorkbenchSelector(() => Boolean(noe.connected))

  // Stream data & filters
  const [items, setItems] = useState<MemoryBlock[]>([])
  const [tags, setTags] = useState<MemoryTagCount[]>([])
  const [viewTab, setViewTab] = useState<StreamViewTab>('all')
  const [serendipitySeed, setSerendipitySeed] = useState(() => Date.now() & 0xfffffff)
  const [tagsMenuOpen, setTagsMenuOpen] = useState(false)
  const [activeTag, setActiveTag] = useState<string>('')
  const [searchQuery, setSearchQuery] = useState('')
  const [debouncedQuery, setDebouncedQuery] = useState('')
  const [heroScrolledOut, setHeroScrolledOut] = useState(false)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')

  const stageSectionRef = useRef<HTMLElement | null>(null)
  const stageScrollRef = useRef<HTMLDivElement | null>(null)
  const heroSearchRef = useRef<HTMLInputElement | null>(null)
  const floatingSearchRef = useRef<HTMLInputElement | null>(null)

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
    }, 160)
    return () => clearTimeout(timer)
  }, [searchQuery])

  // Global search shortcut (⌥⇧L / Tray) focuses active Memory Stream search input
  useEffect(() => {
    const onFocusSearch = () => {
      const target = (heroScrolledOut ? floatingSearchRef.current : heroSearchRef.current)
        || heroSearchRef.current
        || floatingSearchRef.current
      if (target) {
        target.focus()
        target.select?.()
      }
    }
    window.addEventListener('nf-focus-memory-search', onFocusSearch)
    return () => window.removeEventListener('nf-focus-memory-search', onFocusSearch)
  }, [heroScrolledOut])

  const loadStream = useCallback(async (opts?: { silent?: boolean }) => {
    const silent = Boolean(opts?.silent)
    if (!silent) {
      setLoading(true)
      setLoadError('')
    }
    try {
      const q = debouncedQuery
      const smartMediaOnly = Boolean(q && isPureMediaKeyword(q))
      if (q && !smartMediaOnly) {
        const res = await noe.request('memory.stream.search', {
          query: q,
          tag: activeTag || undefined,
          limit: 140,
        }) as { items?: MemoryBlock[] }
        const found = Array.isArray(res?.items) ? res.items : []
        setItems(found)
      } else {
        const res = await noe.request('memory.stream.list', {
          tag: activeTag || undefined,
          limit: 200,
          offset: 0,
        }) as { items?: MemoryBlock[]; total?: number; tags?: MemoryTagCount[] }
        const rawItems = Array.isArray(res?.items) ? res.items : []
        const nextItems = smartMediaOnly
          ? rawItems.filter(b => matchesSmartMediaKeyword(b, q))
          : rawItems
        setItems(nextItems)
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

  const refreshTagList = useCallback(async () => {
    if (!isConnected) return
    try {
      const res = await noe.request('memory.stream.list', { limit: 1, offset: 0 }) as {
        tags?: MemoryTagCount[]
      }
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

  const visibleItems = useMemo(() => {
    if (viewTab === 'serendipity' && !debouncedQuery) {
      return deterministicShuffle(items, serendipitySeed)
    }
    return items
  }, [items, viewTab, debouncedQuery, serendipitySeed])

  const handleQuickNoteCreated = useCallback((created: MemoryBlock) => {
    if (created?.id && !debouncedQuery) {
      setItems(prev => [created, ...prev.filter(x => x.id !== created.id)])
    }
    void loadStream({ silent: true })
    if (activeTag || debouncedQuery) void refreshTagList()
  }, [activeTag, debouncedQuery, loadStream, refreshTagList])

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
    setTagsMenuOpen(false)
    setActiveTag(prev => (prev === tag ? '' : tag))
    setViewTab('all')
  }, [])

  const showQuickNoteSlot = !debouncedQuery && viewTab === 'all'

  const ghostPreviewText = dragVisual
    ? stripMarkdownPreview(dragVisual.sourceBlock.title || dragVisual.sourceBlock.bodyPreview || dragVisual.sourceBlock.body || '')
    : ''
  const ghostThumbItem = dragVisual?.sourceBlock.media?.find(m => inferMediaType(m) === 'image')
  const ghostThumbUrl = ghostThumbItem ? resolveMemoryMediaUrl(ghostThumbItem) : ''

  return (
    <div className="nf-hub-layout nf-mem-hub is-full-canvas">
      <section ref={stageSectionRef} className="nf-hub-sheet nf-mem-stage" aria-label="记忆流主舞台">
        {/* Scroll-triggered MyMind-style floating Liquid Glass search capsule */}
        <div
          className={'nf-mem-floating-pill' + (heroScrolledOut ? ' is-visible' : '')}
          aria-hidden={!heroScrolledOut}
        >
          <input
            ref={floatingSearchRef}
            type="text"
            className="nf-mem-floating-input"
            placeholder="努力回想……"
            value={searchQuery}
            tabIndex={heroScrolledOut ? 0 : -1}
            onChange={e => setSearchQuery(e.target.value)}
            aria-label="悬浮搜索记忆流"
          />
          {activeTag && (
            <button
              type="button"
              className="nf-mem-filter-clear"
              tabIndex={heroScrolledOut ? 0 : -1}
              onClick={() => setActiveTag('')}
              title="清除标签筛选"
            >
              <span>#{activeTag}</span>
              <X size={11} />
            </button>
          )}
          {searchQuery && (
            <button
              type="button"
              className="nf-mem-floating-clear"
              tabIndex={heroScrolledOut ? 0 : -1}
              aria-label="清空搜索"
              onClick={() => {
                setSearchQuery('')
                floatingSearchRef.current?.focus()
              }}
            >
              <X size={14} />
            </button>
          )}
        </div>

        <div
          ref={stageScrollRef}
          className="nf-mem-scroll"
          onScroll={e => {
            const scrolled = e.currentTarget.scrollTop > 84
            setHeroScrolledOut(prev => (prev === scrolled ? prev : scrolled))
          }}
        >
          <div className="nf-mem-canvas-inner">
            {/* MyMind-style airy frameless header: giant italic search + minimalist right tabs */}
            <header className="nf-mem-hero">
              <div className="nf-mem-hero-nav">
                <div className="nf-mem-hero-tabs" role="tablist" aria-label="记忆流视图">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={viewTab === 'all' && !activeTag}
                    className={'nf-mem-hero-tab' + (viewTab === 'all' && !activeTag ? ' is-active' : '')}
                    onClick={() => {
                      setViewTab('all')
                      setActiveTag('')
                    }}
                  >
                    全部
                  </button>

                  {tags.length > 0 && (
                    <Popover.Root open={tagsMenuOpen} onOpenChange={setTagsMenuOpen}>
                      <Popover.Trigger asChild>
                        <button
                          type="button"
                          className={'nf-mem-hero-tab' + (activeTag || tagsMenuOpen ? ' is-active' : '')}
                        >
                          {activeTag ? `#${activeTag}` : '标签'}
                        </button>
                      </Popover.Trigger>
                      <Popover.Portal>
                        <Popover.Content side="bottom" align="end" sideOffset={8} className="nf-mem-tag-pop">
                          <div className="nf-mem-tag-pop-head">
                            <span>按标签筛选</span>
                            {activeTag && (
                              <button
                                type="button"
                                className="nf-mem-tag-pop-clear"
                                onClick={() => {
                                  setActiveTag('')
                                  setTagsMenuOpen(false)
                                }}
                              >
                                显示全部
                              </button>
                            )}
                          </div>
                          <div className="nf-mem-tag-pop-list">
                            {tags.map(t => (
                              <button
                                key={t.tag}
                                type="button"
                                className={'nf-mem-tag-pop-item' + (activeTag === t.tag ? ' is-active' : '')}
                                onClick={() => handleSelectTag(t.tag)}
                              >
                                <Hash size={12} />
                                <span className="nf-mem-tag-pop-name">{t.tag}</span>
                                <span className="nf-mem-tag-pop-cnt">{t.count}</span>
                              </button>
                            ))}
                          </div>
                        </Popover.Content>
                      </Popover.Portal>
                    </Popover.Root>
                  )}

                  <button
                    type="button"
                    role="tab"
                    aria-selected={viewTab === 'serendipity'}
                    className={'nf-mem-hero-tab' + (viewTab === 'serendipity' ? ' is-active' : '')}
                    onClick={() => {
                      if (viewTab === 'serendipity') {
                        setSerendipitySeed(s => (s + 7919) & 0xfffffff)
                      } else {
                        setViewTab('serendipity')
                        setSerendipitySeed(Date.now() & 0xfffffff)
                      }
                    }}
                    title="随机重温历史记忆卡片（再次点击换一批）"
                  >
                    <span>意外发现</span>
                    {viewTab === 'serendipity' && <Shuffle size={12} aria-hidden />}
                  </button>
                </div>
              </div>

              <div className="nf-mem-hero-search-row">
                <input
                  ref={heroSearchRef}
                  type="text"
                  className="nf-mem-hero-search"
                  placeholder="努力回想……"
                  value={searchQuery}
                  onChange={e => setSearchQuery(e.target.value)}
                  aria-label="在记忆流中搜索"
                />
                {(searchQuery || activeTag) && (
                  <div className="nf-mem-hero-active-pills">
                    {activeTag && (
                      <button
                        type="button"
                        className="nf-mem-filter-clear"
                        onClick={() => setActiveTag('')}
                        title="清除标签筛选"
                      >
                        <span>#{activeTag}</span>
                        <X size={11.5} />
                      </button>
                    )}
                    {searchQuery && (
                      <button
                        type="button"
                        className="nf-mem-hero-clear-btn"
                        aria-label="清空搜索"
                        onClick={() => {
                          setSearchQuery('')
                          heroSearchRef.current?.focus()
                        }}
                      >
                        <X size={15} />
                      </button>
                    )}
                  </div>
                )}
              </div>
            </header>

            {loadError && (
              <div className="nf-mem-error-banner" role="alert">
                <span>{loadError}</span>
                <button type="button" onClick={() => { void loadStream() }}>重试</button>
              </div>
            )}

            {loading && visibleItems.length === 0 && !showQuickNoteSlot ? (
              <div className="nf-mem-empty-state" role="status">
                <span>正在翻开记忆流…</span>
              </div>
            ) : !showQuickNoteSlot && visibleItems.length === 0 ? (
              <div className="nf-mem-empty-state">
                <Sparkles size={22} aria-hidden className="nf-mem-empty-ico" />
                <p className="nf-mem-empty-title">
                  {debouncedQuery
                    ? `没有找到与「${debouncedQuery}」相关的记忆`
                    : '暂无符合条件的记忆'}
                </p>
                <p className="nf-mem-empty-sub">
                  试试搜索关键词、#标签，或输入「图片」「视频」「组合」来快速回忆。
                </p>
              </div>
            ) : (
              <MasonryWall className="nf-mem-wall" gap={18} minColWidth={276}>
                {showQuickNoteSlot && (
                  <QuickNoteCard
                    key="__quick_note_slot__"
                    stageRef={stageSectionRef}
                    activeTag={activeTag}
                    onCreated={handleQuickNoteCreated}
                  />
                )}
                {visibleItems.map(block => (
                  <MemorySpecimenCard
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
