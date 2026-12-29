/**
 * NoefLare Workbench Split Layout Engine (web/workbench/layout-engine.ts)
 *
 * Clean floating-sheet shell layout (`Left Rail | Collapsible Sidebar | Main Canvas | Right Inspector | Right Rail`):
 * 1. Zero React re-renders during drag (`pointermove` mutates `--sidebar-w` directly on `#app`).
 * 2. Live snap-collapse preview (`#app[data-collapse-preview="side"]` + `.will-collapse`) before release.
 * 3. Bidirectional edge sash: collapsed sidebar keeps a thin edge sash so users can drag it back out smoothly.
 */

export const LEFT_RAIL_W = 68
export const RIGHT_RAIL_W = 46

export const MIN_SIDEBAR = 196
export const MAX_SIDEBAR = 300
export const DEFAULT_SIDEBAR = 240
export const SNAP_SIDEBAR = 115

export const DEFAULT_INSPECTOR = 396
export const MIN_INSPECTOR = 350
export const MAX_INSPECTOR = 580

export interface LayoutInput {
  vw: number
  sidebarOpen: boolean
  hasLeftRail?: boolean
  hasRightRail?: boolean
  sideW?: number
}

export interface LayoutWidths {
  effSide: number
}

export interface SplitLayoutState {
  sidebarOpen: boolean
  sideW: number
}

export interface SplitLayoutOptions {
  getAppEl: () => HTMLElement | null
  getResizers: () => {
    sideResizer: HTMLElement | null
  }
  getState: () => SplitLayoutState
  onCommitWidths: (
    patch: Partial<Pick<SplitLayoutState, 'sideW'>>,
    meta?: { source: 'drag' | 'reset' }
  ) => void
  onToggleSidebar?: (open: boolean) => void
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
  sidebarOpen,
  sideW,
}: LayoutInput): LayoutWidths {
  const effSide = sidebarOpen ? clamp(sideW || DEFAULT_SIDEBAR, MIN_SIDEBAR, MAX_SIDEBAR) : 0
  return { effSide }
}

export function applyLayoutCssVars(
  appEl: HTMLElement | null,
  { effSide }: LayoutWidths,
  fallback: Partial<Pick<SplitLayoutState, 'sideW'>> = {}
): void {
  if (!appEl) return
  appEl.style.setProperty('--sidebar-w', `${effSide || fallback.sideW || DEFAULT_SIDEBAR}px`)
}

export function createSplitLayoutController({
  getAppEl,
  getResizers,
  getState,
  onCommitWidths,
  onToggleSidebar,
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

  const { sideResizer } = getResizers()

  // Sidebar resizer (bidirectional: drag left to collapse, drag from left edge to expand)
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
        const relX = e.clientX - LEFT_RAIL_W
        const maxAllowed = Math.min(MAX_SIDEBAR, Math.max(MIN_SIDEBAR, Math.floor((vw - LEFT_RAIL_W - RIGHT_RAIL_W) * 0.36)))

        if (startedClosed) {
          if (relX >= 32) {
            if (!expandedLive) {
              expandedLive = true
              onToggleSidebar?.(true)
            }
            const nextSide = clamp(relX, MIN_SIDEBAR, maxAllowed)
            pendingSide = nextSide
            if (appEl) appEl.style.setProperty('--sidebar-w', `${nextSide}px`)
          }
          return
        }

        if (relX < SNAP_SIDEBAR) {
          intent = 'collapse'
          pendingSide = null
          setPreview(appEl, sideResizer, 'side')
          if (appEl) appEl.style.setProperty('--sidebar-w', `${MIN_SIDEBAR}px`)
          return
        }
        intent = null
        clearPreview(appEl, sideResizer)
        const nextSide = clamp(relX, MIN_SIDEBAR, maxAllowed)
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

  return () => {
    document.body.classList.remove('nf-resizing')
    const appEl = getAppEl()
    if (appEl) delete appEl.dataset.collapsePreview
    for (const fn of cleanups) fn()
  }
}
