/**
 * NoefLare Workbench Bidirectional Split-Column Layout Engine (0.9.6)
 *
 * Codex-grade free 4-column layout:
 * 1. Exact JS / CSS min-width parity (180 + 220 + 240 + 200 = 840px < 920px window minWidth).
 * 2. Zero React re-renders during drag (`pointermove` mutates CSS vars directly on `#app`).
 * 3. Live snap-collapse preview (`#app[data-collapse-preview]` + `.will-collapse`) before release.
 * 4. Bidirectional edge sashes: every collapsed pane keeps a thin edge sash so users can
 *    drag it right back out smoothly (Sidebar, Chat, Right Canvas, and Corpus Drawer).
 * 5. Complete pane independence: collapsing Chat never kills Sidebar, and Right Canvas can
 *    collapse even when the Corpus drawer is open.
 */

export const MIN_SIDEBAR = 180
export const MAX_SIDEBAR = 420
export const DEFAULT_SIDEBAR = 236
export const SNAP_SIDEBAR = 115

export const MIN_CHAT = 220
export const DEFAULT_CHAT = 360
export const SNAP_CHAT = 135

export const MIN_STUDIO = 240
export const SNAP_RIGHT = 150

export const MIN_CORPUS = 200
export const DEFAULT_CORPUS = 292
export const SNAP_CORPUS = 125

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, Math.round(v)))

export function computeLayoutWidths({
  vw,
  sidebarOpen,
  isChatMode,
  chatOpen = true,
  rightOpen,
  isWorkActive,
  corpusVisible,
  sideW,
  chatW,
  corpusW,
}) {
  const showSide = !!sidebarOpen
  const showChat = !!(isChatMode && (chatOpen || !rightOpen))
  let effSide = showSide ? clamp(sideW || DEFAULT_SIDEBAR, MIN_SIDEBAR, MAX_SIDEBAR) : 0
  let effChat = showChat ? Math.max(MIN_CHAT, Math.round(chatW || DEFAULT_CHAT)) : 0
  let effCorpus = corpusVisible ? Math.max(MIN_CORPUS, Math.round(corpusW || DEFAULT_CORPUS)) : 0

  if (showChat && rightOpen && isWorkActive) {
    const totalWanted = effSide + effChat + effCorpus + MIN_STUDIO
    if (totalWanted > vw) {
      let deficit = totalWanted - vw
      if (showSide && effSide > MIN_SIDEBAR) {
        const cut = Math.min(deficit, effSide - MIN_SIDEBAR)
        effSide -= cut
        deficit -= cut
      }
      if (deficit > 0 && effCorpus > MIN_CORPUS) {
        const cut = Math.min(deficit, effCorpus - MIN_CORPUS)
        effCorpus -= cut
        deficit -= cut
      }
      if (deficit > 0 && effChat > MIN_CHAT) {
        const cut = Math.min(deficit, effChat - MIN_CHAT)
        effChat -= cut
        deficit -= cut
      }
    }
  } else if (showChat && rightOpen) {
    const maxChat = Math.max(MIN_CHAT, vw - effSide - MIN_STUDIO)
    if (effChat > maxChat) effChat = maxChat
  }

  return { effSide, effChat, effCorpus }
}

export function applyLayoutCssVars(appEl, { effSide, effChat, effCorpus }, fallback = {}) {
  if (!appEl) return
  appEl.style.setProperty('--sidebar-w', `${effSide || fallback.sideW || DEFAULT_SIDEBAR}px`)
  appEl.style.setProperty('--chat-w', `${effChat || fallback.chatW || DEFAULT_CHAT}px`)
  appEl.style.setProperty('--corpus-w', `${effCorpus || fallback.corpusW || DEFAULT_CORPUS}px`)
}

export function createSplitLayoutController({
  getAppEl,
  getStageEl,
  getRightBodyEl,
  getResizers,
  getState,
  onCommitWidths,
  onToggleSidebar,
  onCollapseChat,
  onExpandChat,
  onCollapseRightPane,
  onExpandRightPane,
  onCollapseCorpus,
  onExpandCorpus,
  onResizeEnd,
}) {
  const cleanups = []

  function setPreview(appEl, el, target) {
    if (appEl) {
      if (target) appEl.dataset.collapsePreview = target
      else delete appEl.dataset.collapsePreview
    }
    if (el) el.classList.toggle('will-collapse', !!target)
  }

  function clearPreview(appEl, el) {
    setPreview(appEl, el, '')
  }

  function bind(el, handlers) {
    if (!el) return
    let active = false
    const onDown = e => {
      if (e.button !== 0) return
      e.preventDefault()
      active = true
      document.body.classList.add('nf-resizing')
      el.classList.add('sliding')
      try { el.setPointerCapture(e.pointerId) } catch {}
      handlers.onStart?.(e)
    }
    const onMove = e => {
      if (!active) return
      handlers.onMove?.(e)
    }
    const finish = e => {
      if (!active) return
      active = false
      el.classList.remove('sliding')
      document.body.classList.remove('nf-resizing')
      clearPreview(getAppEl(), el)
      handlers.onEnd?.(e)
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

  const { sideResizer, chatResizer, corpusResizer } = getResizers()

  // 1. Sidebar resizer (bidirectional: drag left to collapse, drag from left edge to expand)
  {
    let pendingSide = null
    let intent = null // 'collapse' | 'expand' | null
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
            if (appEl) {
              appEl.style.setProperty('--sidebar-w', `${nextSide}px`)
            }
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
          onCommitWidths({ sideW: pendingSide })
        }
        pendingSide = null
        intent = null
        startedClosed = false
        expandedLive = false
      },
      onReset() {
        const st = getState()
        if (!st.sidebarOpen) onToggleSidebar?.(true)
        onCommitWidths({ sideW: DEFAULT_SIDEBAR })
      },
    })
  }

  // 2. Chat <-> Right Canvas resizer (bidirectional, independent of Sidebar, works with Corpus open!)
  {
    let pendingChat = null
    let pendingCorpus = null
    let collapseIntent = null // 'chat' | 'right' | null
    let mode = 'split' // 'split' | 'expand-chat' | 'expand-right'
    let expandedLive = false
    bind(chatResizer, {
      onStart() {
        const st = getState()
        pendingChat = null
        pendingCorpus = null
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
        const st = getState()
        const x = e.clientX - stage.left

        if (mode === 'expand-chat') {
          if (x >= 36) {
            if (!expandedLive) {
              expandedLive = true
              onExpandChat?.()
            }
            const minRight = st.corpusVisible ? (MIN_STUDIO + MIN_CORPUS) : MIN_STUDIO
            const maxChat = Math.max(MIN_CHAT, Math.round(stage.width - minRight))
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

        const minRight = st.corpusVisible ? (MIN_STUDIO + MIN_CORPUS) : MIN_STUDIO
        const maxChat = Math.max(MIN_CHAT, Math.round(stage.width - minRight))

        // Live snap-collapse preview on both edges (even when Corpus drawer is open!)
        if (x < SNAP_CHAT) {
          collapseIntent = 'chat'
          pendingChat = null
          pendingCorpus = null
          setPreview(appEl, chatResizer, 'chat')
          appEl.style.setProperty('--chat-w', `${MIN_CHAT}px`)
          return
        }
        if (stage.width - x < SNAP_RIGHT) {
          collapseIntent = 'right'
          pendingChat = null
          pendingCorpus = null
          setPreview(appEl, chatResizer, 'right')
          appEl.style.setProperty('--chat-w', `${maxChat}px`)
          return
        }

        collapseIntent = null
        clearPreview(appEl, chatResizer)

        let nextCorpus = st.corpusW
        let nextChat = Math.round(x)

        // When Corpus drawer is open and dragging right into tight space, gently flex Corpus down first
        if (st.corpusVisible) {
          const neededRight = stage.width - Math.max(MIN_CHAT, nextChat)
          if (neededRight < MIN_STUDIO + st.corpusW) {
            nextCorpus = Math.max(MIN_CORPUS, Math.round(neededRight - MIN_STUDIO))
          }
        }

        nextChat = clamp(nextChat, MIN_CHAT, maxChat)
        pendingChat = nextChat
        pendingCorpus = st.corpusVisible ? nextCorpus : null

        appEl.style.setProperty('--chat-w', `${nextChat}px`)
        if (st.corpusVisible) appEl.style.setProperty('--corpus-w', `${nextCorpus}px`)
      },
      onEnd() {
        if (collapseIntent === 'chat') {
          onCollapseChat?.()
        } else if (collapseIntent === 'right') {
          onCollapseRightPane?.()
        } else {
          const patch = {}
          if (pendingChat != null) patch.chatW = pendingChat
          if (pendingCorpus != null) patch.corpusW = pendingCorpus
          if (Object.keys(patch).length) onCommitWidths(patch)
        }
        pendingChat = null
        pendingCorpus = null
        collapseIntent = null
        mode = 'split'
        expandedLive = false
      },
      onReset() {
        const st = getState()
        if (!st.chatOpen) onExpandChat?.()
        if (!st.rightOpen) onExpandRightPane?.()
        onCommitWidths({ chatW: DEFAULT_CHAT })
      },
    })
  }

  // 3. Editor <-> Corpus drawer resizer (bidirectional!)
  {
    let pendingCorpus = null
    let collapseCorpus = false
    let startedClosed = false
    let expandedLive = false
    bind(corpusResizer, {
      onStart() {
        const st = getState()
        pendingCorpus = null
        collapseCorpus = false
        startedClosed = !st.corpusVisible
        expandedLive = false
      },
      onMove(e) {
        const ra = getRightBodyEl()?.getBoundingClientRect()
        const appEl = getAppEl()
        if (!ra || !appEl) return
        const w = ra.right - e.clientX
        const maxCorpus = Math.max(MIN_CORPUS, Math.round(ra.width - MIN_STUDIO))

        if (startedClosed) {
          if (w >= 36) {
            if (!expandedLive) {
              expandedLive = true
              onExpandCorpus?.()
            }
            const nextCorpus = clamp(w, MIN_CORPUS, maxCorpus)
            pendingCorpus = nextCorpus
            appEl.style.setProperty('--corpus-w', `${nextCorpus}px`)
          }
          return
        }

        if (w < SNAP_CORPUS) {
          collapseCorpus = true
          pendingCorpus = null
          setPreview(appEl, corpusResizer, 'corpus')
          appEl.style.setProperty('--corpus-w', `${MIN_CORPUS}px`)
          return
        }
        collapseCorpus = false
        clearPreview(appEl, corpusResizer)
        const nextCorpus = clamp(w, MIN_CORPUS, maxCorpus)
        pendingCorpus = nextCorpus
        appEl.style.setProperty('--corpus-w', `${nextCorpus}px`)
      },
      onEnd() {
        if (collapseCorpus) onCollapseCorpus?.()
        else if (pendingCorpus != null) onCommitWidths({ corpusW: pendingCorpus })
        pendingCorpus = null
        collapseCorpus = false
        startedClosed = false
        expandedLive = false
      },
      onReset() {
        onExpandCorpus?.()
        onCommitWidths({ corpusW: DEFAULT_CORPUS })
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
