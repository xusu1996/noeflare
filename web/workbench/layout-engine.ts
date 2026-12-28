/**
 * NoefLare Workbench Bidirectional 3-Column Split Layout Engine (web/workbench/layout-engine.ts)
 *
 * Clean Creation Agent Harness layout (`Sidebar | Chat | Right Stage`):
 * 1. Exact JS / CSS min-width parity (180 + 220 + 240 = 640px < 920px window minWidth).
 * 2. Zero React re-renders during drag (`pointermove` mutates CSS vars directly on `#app`).
 * 3. Live snap-collapse preview (`#app[data-collapse-preview]` + `.will-collapse`) before release.
 * 4. Bidirectional edge sashes: collapsed Sidebar / Chat / Right Stage keep thin edge sashes so
 *    users can drag them right back out smoothly.
 * 5. Corpus (`语料匣`) now lives as a floating sheet inside `#studio`, freeing the full stage width.
 */

import { stopAllColumnSprings } from '../motion.js'

export const MIN_SIDEBAR = 180
export const MAX_SIDEBAR = 300
export const DEFAULT_SIDEBAR = 236
export const SNAP_SIDEBAR = 115

export const MIN_CHAT = 220
export const DEFAULT_CHAT = 360
export const SNAP_CHAT = 135

export const MIN_STUDIO = 240
export const SNAP_RIGHT = 150

export interface LayoutInput {
  vw: number
  sidebarOpen: boolean
  isChatMode: boolean
  chatOpen?: boolean
  rightOpen: boolean
  sideW?: number
  chatW?: number
}

export interface LayoutWidths {
  effSide: number
  effChat: number
}

export interface SplitLayoutState {
  sidebarOpen: boolean
  chatOpen: boolean
  rightOpen: boolean
  isChatMode: boolean
  sideW: number
  chatW: number
}

export interface SplitLayoutOptions {
  getAppEl: () => HTMLElement | null
  getStageEl: () => HTMLElement | null
  getResizers: () => {
    sideResizer: HTMLElement | null
    chatResizer: HTMLElement | null
  }
  getState: () => SplitLayoutState
  onCommitWidths: (
    patch: Partial<Pick<SplitLayoutState, 'sideW' | 'chatW'>>,
    meta?: { source: 'drag' | 'reset' }
  ) => void
  onToggleSidebar?: (open: boolean) => void
  onCollapseChat?: () => void
  onExpandChat?: () => void
  onCollapseRightPane?: () => void
  onExpandRightPane?: () => void
  onResizeEnd?: () => void
}

interface DragHandlers {
  onStart?: (e: PointerEvent) => void
  onMove?: (e: PointerEvent) => void
  onEnd?: (e: PointerEvent) => void
  onReset?: () => void
}

const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, Math.round(v)))

export function computeLayoutWidths({
  vw,
  sidebarOpen,
  isChatMode,
  chatOpen = true,
  rightOpen,
  sideW,
  chatW,
}: LayoutInput): LayoutWidths {
  const showSide = !!sidebarOpen
  const showChat = !!(isChatMode && (chatOpen || !rightOpen))
  const effSide = showSide ? clamp(sideW || DEFAULT_SIDEBAR, MIN_SIDEBAR, MAX_SIDEBAR) : 0
  let effChat = showChat ? Math.max(MIN_CHAT, Math.round(chatW || DEFAULT_CHAT)) : 0

  if (showChat && rightOpen) {
    const maxChat = Math.max(MIN_CHAT, vw - effSide - MIN_STUDIO)
    if (effChat > maxChat) effChat = maxChat
  }

  return { effSide, effChat }
}

export function applyLayoutCssVars(
  appEl: HTMLElement | null,
  { effSide, effChat }: LayoutWidths,
  fallback: Partial<Pick<SplitLayoutState, 'sideW' | 'chatW'>> = {}
): void {
  if (!appEl) return
  appEl.style.setProperty('--sidebar-w', `${effSide || fallback.sideW || DEFAULT_SIDEBAR}px`)
  appEl.style.setProperty('--chat-w', `${effChat || fallback.chatW || DEFAULT_CHAT}px`)
}

export function createSplitLayoutController({
  getAppEl,
  getStageEl,
  getResizers,
  getState,
  onCommitWidths,
  onToggleSidebar,
  onCollapseChat,
  onExpandChat,
  onCollapseRightPane,
  onExpandRightPane,
  onResizeEnd,
}: SplitLayoutOptions): () => void {
  const cleanups: Array<() => void> = []

  function setPreview(appEl: HTMLElement | null, el: HTMLElement | null, target: string): void {
    if (appEl) {
      if (target) appEl.dataset.collapsePreview = target
      else delete appEl.dataset.collapsePreview
    }
    if (el) el.classList.toggle('will-collapse', !!target)
  }

  function clearPreview(appEl: HTMLElement | null, el: HTMLElement | null): void {
    setPreview(appEl, el, '')
  }

  function bind(el: HTMLElement | null, handlers: DragHandlers): void {
    if (!el) return
    let active = false
    let rafId = 0
    let latestEvent: PointerEvent | null = null
    const flushMove = () => {
      rafId = 0
      if (!active || !latestEvent) return
      const ev = latestEvent
      latestEvent = null
      handlers.onMove?.(ev)
    }
    const onDown = (e: PointerEvent) => {
      if (e.button !== 0) return
      e.preventDefault()
      active = true
      stopAllColumnSprings()
      document.body.classList.add('nf-resizing')
      el.classList.add('sliding')
      try { el.setPointerCapture(e.pointerId) } catch {}
      handlers.onStart?.(e)
    }
    const onMove = (e: PointerEvent) => {
      if (!active) return
      latestEvent = e
      if (!rafId) rafId = requestAnimationFrame(flushMove)
    }
    const finish = (e: PointerEvent) => {
      if (!active) return
      if (rafId) { cancelAnimationFrame(rafId); rafId = 0 }
      if (latestEvent) { const ev = latestEvent; latestEvent = null; handlers.onMove?.(ev) }
      active = false
      el.classList.remove('sliding')
      clearPreview(getAppEl(), el)
      handlers.onEnd?.(e)
      document.body.classList.remove('nf-resizing')
      onResizeEnd?.()
    }
    const onDbl = () => {
      handlers.onReset?.()
      onResizeEnd?.()
    }
    el.addEventListener('pointerdown', onDown)
    el.addEventListener('pointermove', onMove)
    el.addEventListener('pointerup', finish)
    el.addEventListener('pointercancel', finish)
    el.addEventListener('lostpointercapture', finish)
    el.addEventListener('dblclick', onDbl)
    cleanups.push(() => {
      el.removeEventListener('pointerdown', onDown)
      el.removeEventListener('pointermove', onMove)
      el.removeEventListener('pointerup', finish)
      el.removeEventListener('pointercancel', finish)
      el.removeEventListener('lostpointercapture', finish)
      el.removeEventListener('dblclick', onDbl)
    })
  }

  const { sideResizer, chatResizer } = getResizers()

  // 1. Sidebar resizer (bidirectional: drag left to collapse, drag from left edge to expand)
  {
    let pendingSide: number | null = null
    let intent: 'collapse' | 'expand' | null = null
    let startedClosed = false
    let expandedLive = false
    bind(sideResizer, {
      onStart() {
        const st = getState()
        pendingSide = null
        intent = null
        startedClosed = !st.sidebarOpen
        expandedLive = false
      },
      onMove(e) {
        const appEl = getAppEl()
        const st = getState()
        const vw = window.innerWidth || 1360
        const maxAllowed = Math.min(MAX_SIDEBAR, Math.max(MIN_SIDEBAR, Math.floor(vw * 0.36)))

        if (startedClosed) {
          if (e.clientX >= 32) {
            if (!expandedLive) {
              expandedLive = true
              onToggleSidebar?.(true)
            }
            const nextSide = clamp(e.clientX, MIN_SIDEBAR, maxAllowed)
            pendingSide = nextSide
            if (appEl) appEl.style.setProperty('--sidebar-w', `${nextSide}px`)
          }
          return
        }

        if (e.clientX < SNAP_SIDEBAR) {
          intent = 'collapse'
          pendingSide = null
          setPreview(appEl, sideResizer, 'side')
          if (appEl) appEl.style.setProperty('--sidebar-w', `${MIN_SIDEBAR}px`)
          return
        }
        intent = null
        clearPreview(appEl, sideResizer)
        const nextSide = clamp(e.clientX, MIN_SIDEBAR, maxAllowed)
        pendingSide = nextSide
        if (appEl) {
          const w = computeLayoutWidths({ ...st, vw, sideW: nextSide })
          applyLayoutCssVars(appEl, w, { ...st, sideW: nextSide })
        }
      },
      onEnd() {
        if (intent === 'collapse') {
          onToggleSidebar?.(false)
        } else if (pendingSide != null) {
          onCommitWidths({ sideW: pendingSide }, { source: 'drag' })
        }
        pendingSide = null
        intent = null
        startedClosed = false
        expandedLive = false
      },
      onReset() {
        const st = getState()
        if (!st.sidebarOpen) onToggleSidebar?.(true)
        onCommitWidths({ sideW: DEFAULT_SIDEBAR }, { source: 'reset' })
      },
    })
  }

  // 2. Chat <-> Right Stage resizer (bidirectional, independent of Sidebar)
  {
    let pendingChat: number | null = null
    let collapseIntent: 'chat' | 'right' | null = null
    let mode: 'split' | 'expand-chat' | 'expand-right' = 'split'
    let expandedLive = false
    bind(chatResizer, {
      onStart() {
        const st = getState()
        pendingChat = null
        collapseIntent = null
        expandedLive = false
        if (!st.chatOpen && st.rightOpen) mode = 'expand-chat'
        else if (st.chatOpen && !st.rightOpen) mode = 'expand-right'
        else mode = 'split'
      },
      onMove(e) {
        const stage = getStageEl()?.getBoundingClientRect()
        const appEl = getAppEl()
        if (!stage || !appEl) return
        const x = e.clientX - stage.left

        if (mode === 'expand-chat') {
          if (x >= 36) {
            if (!expandedLive) {
              expandedLive = true
              onExpandChat?.()
            }
            const maxChat = Math.max(MIN_CHAT, Math.round(stage.width - MIN_STUDIO))
            const nextChat = clamp(x, MIN_CHAT, maxChat)
            pendingChat = nextChat
            appEl.style.setProperty('--chat-w', `${nextChat}px`)
          }
          return
        }

        if (mode === 'expand-right') {
          const fromRight = stage.width - x
          if (fromRight >= 36) {
            if (!expandedLive) {
              expandedLive = true
              onExpandRightPane?.()
            }
            const maxChat = Math.max(MIN_CHAT, Math.round(stage.width - MIN_STUDIO))
            const nextChat = clamp(x, MIN_CHAT, maxChat)
            pendingChat = nextChat
            appEl.style.setProperty('--chat-w', `${nextChat}px`)
          }
          return
        }

        const maxChat = Math.max(MIN_CHAT, Math.round(stage.width - MIN_STUDIO))

        if (x < SNAP_CHAT) {
          collapseIntent = 'chat'
          pendingChat = null
          setPreview(appEl, chatResizer, 'chat')
          appEl.style.setProperty('--chat-w', `${MIN_CHAT}px`)
          return
        }
        if (stage.width - x < SNAP_RIGHT) {
          collapseIntent = 'right'
          pendingChat = null
          setPreview(appEl, chatResizer, 'right')
          appEl.style.setProperty('--chat-w', `${maxChat}px`)
          return
        }

        collapseIntent = null
        clearPreview(appEl, chatResizer)

        const nextChat = clamp(Math.round(x), MIN_CHAT, maxChat)
        pendingChat = nextChat
        appEl.style.setProperty('--chat-w', `${nextChat}px`)
      },
      onEnd() {
        if (collapseIntent === 'chat') {
          onCollapseChat?.()
        } else if (collapseIntent === 'right') {
          onCollapseRightPane?.()
        } else if (pendingChat != null) {
          onCommitWidths({ chatW: pendingChat }, { source: 'drag' })
        }
        pendingChat = null
        collapseIntent = null
        mode = 'split'
        expandedLive = false
      },
      onReset() {
        const st = getState()
        if (!st.chatOpen) onExpandChat?.()
        if (!st.rightOpen) onExpandRightPane?.()
        onCommitWidths({ chatW: DEFAULT_CHAT }, { source: 'reset' })
      },
    })
  }

  return () => {
    document.body.classList.remove('nf-resizing')
    const appEl = getAppEl()
    if (appEl) delete appEl.dataset.collapsePreview
    for (const fn of cleanups) fn()
  }
}
