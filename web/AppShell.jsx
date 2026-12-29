import React, { useState, useEffect, useLayoutEffect, useCallback, useMemo, useRef, useSyncExternalStore, startTransition } from 'react'
import { desk as d } from './services/desk.js'
import { noe } from './hearth.js'
import { $, dialog, run, toast } from './ui.js'
import './plugins/index.js'
import { ErrorBoundary } from './Primitives.jsx'
import { EditorStudioPane } from './EditorStudioPane.jsx'
import { Sidebar } from './Sidebar.jsx'
import { NoeCenter } from './NoeCenter.jsx'
import { SpaceFloatComposer } from './SpaceFloatComposer.jsx'
import { SettingsView } from './SettingsModal.jsx'
import { OnboardingGate, getActiveAccount } from './OnboardingGate.jsx'
import { CommandPalette } from './CommandPalette.jsx'
import { ImageLightbox, openImageLightbox } from './ImageLightbox.jsx'
import { ArtifactPane, classifyArtifact, buildLocalPreviewUrl } from './ArtifactPane.jsx'
import * as Dialog from '@radix-ui/react-dialog'
import { OverlayHost } from './components/OverlayHost.tsx'
import { WorkSessionSheet } from './components/WorkSessionSheet.tsx'
import { PartnerRightDock } from './components/PartnerRightDock.tsx'
import { WorkPreviewPane } from './components/WorkPreviewPane.tsx'
import { LayoutGrid, PanelLeft, ChevronRight, X } from 'lucide-react'
import { NewCreationModal } from './components/NewCreationModal.tsx'
import { WorkSpaceOverview, DerivePageModal, CompleteGroupModal } from './components/WorkSpaceOverview.tsx'
import { WORKBENCH_SPACE_ID } from './hearth-tasks.js'
import {
  getFullView, getUIPlugins, getCanvasTabType, getCanvasDrawers
} from './workbench/registry.js'
import {
  useWorkbenchSelector, setActiveWorkId
} from './workbench/store.js'
import { animateColumnSpring } from './motion.js'
import {
  DEFAULT_SIDEBAR,
  DEFAULT_CHAT,
  computeLayoutWidths,
  applyLayoutCssVars,
  createSplitLayoutController
} from './workbench/layout-engine.js'
import {
  group, create as createSession, record, send as sendChat, update as updateHub, busy, purgeWorkSessions,
  subscribe as subscribeNoe, readVersion as readNoeVersion, getSessionSwarmState, prewarmPartnerSessions
} from './noe-store.js'
import { loadPinned, savePinned } from './workbench-state.js'
import { useWorkbenchShortcuts } from './useWorkbenchShortcuts.js'

const DEFAULT_PARTNER_TABS = []

export function AppShell() {
  const hasRealSpace = useWorkbenchSelector(() => !!(noe.connected && noe.space?.id))
  const currentSpaceId = useWorkbenchSelector(() => noe.space?.id || 'local')
  const spaceCount = useWorkbenchSelector(() => noe.spaces?.length || 0)
  const activeAccount = useWorkbenchSelector(() => getActiveAccount(d.prefs))
  const activeAccountId = activeAccount?.id || ''

  const [sidebarOpen, setSidebarOpen] = useState(d.layout?.sidebarOpen !== false)
  // Cold boot lands directly on Partner `Noe` full-screen view
  const [mode, setMode] = useState('partner') // 'partner' | 'work' | 'works' | 'corpus' | 'automation' | 'browser' | 'artifact' | 'settings'
  const [sidebarFlow, setSidebarFlow] = useState('dialogue') // 'creation' | 'dialogue'
  const [activePartnerId, setActivePartnerId] = useState('noe')
  const [activePartnerSessionMap, setActivePartnerSessionMap] = useState({})
  const [workArtifactModal, setWorkArtifactModal] = useState(null)
  const [settingsTab, setSettingsTab] = useState('general')
  const [cmdOpen, setCmdOpen] = useState(false)
  const [pinnedKeys, setPinnedKeys] = useState(loadPinned)

  const [sideW, setSideW] = useState(d.layout?.sideW || DEFAULT_SIDEBAR)
  const [chatW, setChatW] = useState(d.layout?.chatW || DEFAULT_CHAT)
  const [vw, setVw] = useState(typeof window !== 'undefined' ? window.innerWidth : 1360)

  // Single active Creation Page state (inside managed `workbench:default` sandbox)
  const [activeWork, setActiveWork] = useState({ spaceId: WORKBENCH_SPACE_ID, workId: '', title: '未命名文稿' })
  const [activeBoundSessionId, setActiveBoundSessionId] = useState(null)
  const [sessionSheetOpen, setSessionSheetOpen] = useState(false)
  const [floatBarHidden, setFloatBarHidden] = useState(false)
  const [corpusOpen, setCorpusOpen] = useState(false)
  const [worksSpaceFilter, setWorksSpaceFilter] = useState('')
  const focusNewTitle = useRef(null)
  const [newCreationOpen, setNewCreationOpen] = useState(false)

  // Multi-page Creation Space overview (`⊞` outer-frame button) & modals
  const [overviewOpen, setOverviewOpen] = useState(false)
  const [overviewFocusedId, setOverviewFocusedId] = useState('')
  const [overviewEnterRect, setOverviewEnterRect] = useState(null)
  const [deriveModalState, setDeriveModalState] = useState({ open: false, parentWorkId: '', rootTitle: '' })
  const [completeGroupState, setCompleteGroupState] = useState({ open: false, rootId: '', rootTitle: '', isRevision: false, pages: [] })
  const overviewOpenRef = useRef(overviewOpen)
  overviewOpenRef.current = overviewOpen
  const overviewFocusedIdRef = useRef(overviewFocusedId)
  overviewFocusedIdRef.current = overviewFocusedId
  const pendingExpandFromRectRef = useRef(null)

  // Read-only Works Library preview target
  const [previewTarget, setPreviewTarget] = useState(null) // { spaceId, workId, title, spaceName } | null

  // Partner 3-column right multi-tab dock (pure browser + artifact)
  const [partnerPanelOpen, setPartnerPanelOpen] = useState(false)
  const [partnerPanelExpanded, setPartnerPanelExpanded] = useState(false)
  const [partnerTabs, setPartnerTabs] = useState(DEFAULT_PARTNER_TABS)
  const [activePartnerTabKey, setActivePartnerTabKey] = useState('')

  const prevNonSettingsModeRef = useRef('partner')
  const modeRef = useRef(mode)
  modeRef.current = mode
  const sidebarFlowRef = useRef(sidebarFlow)
  sidebarFlowRef.current = sidebarFlow
  const activeWorkRef = useRef(activeWork)
  activeWorkRef.current = activeWork
  const completingWorksRef = useRef(new Set())
  const prevLayoutRef = useRef(null)
  const dragCommitRef = useRef(false)

  const openSettings = useCallback((tab = 'general') => {
    if (modeRef.current !== 'settings') prevNonSettingsModeRef.current = modeRef.current
    setSettingsTab(typeof tab === 'string' ? tab : 'general')
    setMode('settings')
  }, [])

  const closeSettings = useCallback(() => {
    setMode(prevNonSettingsModeRef.current || 'partner')
  }, [])

  const togglePin = useCallback((sid, sessionId) => {
    const k = `${sid}:${sessionId}`
    setPinnedKeys(prev => {
      const next = prev.includes(k) ? prev.filter(x => x !== k) : [k, ...prev]
      savePinned(next)
      return next
    })
  }, [])

  const corpusDrawerSpec = getCanvasDrawers().find(dr => dr.id === 'corpus') || null
  const CorpusDrawerComp = corpusDrawerSpec?.component

  // Live bound session count & running state for the active Creation Page
  const boundSessionCount = useWorkbenchSelector(() => {
    const sid = activeWork.spaceId || currentSpaceId
    const wid = activeWork.workId
    if (!sid || !wid || String(wid).startsWith('local:')) return 0
    return (noe.sessionsBySpace?.[sid] || []).filter(s => s?.workId === wid).length
  })

  const boundSessionRunning = useWorkbenchSelector(() => {
    const sid = activeWork.spaceId || currentSpaceId
    const wid = activeWork.workId
    if (!sid || !wid || String(wid).startsWith('local:') || !noe.connected) return false
    const grp = group(sid, wid)
    return grp.items.some(it => busy(it))
  })

  const isRevisionTask = useWorkbenchSelector(() => {
    const wid = activeWork.workId
    if (!wid || String(wid).startsWith('local:')) return false
    const tasks = noe.workbenchTasks || []
    const cur = tasks.find(w => w.id === wid)
    if (!cur) return false
    const rootId = cur.parent || cur.id
    const root = tasks.find(w => w.id === rootId) || cur
    return !!root?.checkoutRef
  })

  const workbenchTasks = useWorkbenchSelector(() => noe.workbenchTasks)
  const currentDraftKind = useWorkbenchSelector(() => d.current?.kind || 'article')
  const noeHubVersion = useSyncExternalStore(subscribeNoe, readNoeVersion)

  const foundPartner = useWorkbenchSelector(() => {
    const listP = Array.isArray(noe.partners) ? noe.partners : []
    return listP.find(p => p.id === activePartnerId) || null
  })
  const activePartnerObj = useMemo(() => foundPartner || {
    id: activePartnerId || 'noe',
    spaceId: `partner:${activePartnerId || 'noe'}`,
    name: activePartnerId === 'noe' ? 'Susie' : (activePartnerId || 'Susie'),
    activeSessionId: '',
  }, [foundPartner, activePartnerId])
  const activePartnerSpaceId = activePartnerObj?.spaceId || `partner:${activePartnerId || 'noe'}`
  const activePartnerEffectiveSessionId = useWorkbenchSelector(() => {
    const cached = noe.partnerSessionsByPartner?.[activePartnerObj?.id || activePartnerId] || []
    const mapped = activePartnerSessionMap[activePartnerId] || ''
    if (mapped && (!cached.length || cached.some(s => s.id === mapped && !s.archived))) return mapped
    return activePartnerObj?.activeSessionId || cached.find(s => s && !s.archived)?.id || ''
  })
  const activePartnerSwarmState = useMemo(
    () => getSessionSwarmState(activePartnerSpaceId, activePartnerEffectiveSessionId),
    [activePartnerSpaceId, activePartnerEffectiveSessionId, noeHubVersion]
  )
  const activePartnerSpaceIdRef = useRef(activePartnerSpaceId)
  activePartnerSpaceIdRef.current = activePartnerSpaceId

  // Group pages belonging to the currently active Creation Space (`root + derived children`)
  const activeGroupInfo = useMemo(() => {
    const wid = activeWork.workId
    const tasks = Array.isArray(workbenchTasks) ? workbenchTasks : []
    if (!wid || String(wid).startsWith('local:')) {
      return {
        rootId: wid,
        rootTitle: activeWork.title || '未命名文稿',
        isDerivedPerspective: false,
        pages: [{ id: wid || 'local-blank', title: activeWork.title || '未命名文稿', kind: currentDraftKind, excerpt: '', isPrimary: true }],
      }
    }
    const cur = tasks.find(w => w.id === wid)
    if (!cur) {
      return {
        rootId: wid,
        rootTitle: activeWork.title || '未命名文稿',
        isDerivedPerspective: false,
        pages: [{ id: wid, title: activeWork.title || '未命名文稿', kind: currentDraftKind, excerpt: '', isPrimary: true }],
      }
    }
    const rootId = cur.parent && tasks.some(w => w.id === cur.parent) ? cur.parent : cur.id
    const root = tasks.find(w => w.id === rootId) || cur
    const kids = tasks.filter(w => w.parent === rootId && w.id !== rootId)
    const pages = [
      { ...root, isPrimary: true },
      ...kids.map(k => ({ ...k, isPrimary: false })),
    ]
    return {
      rootId,
      rootTitle: root.title || '未命名文稿',
      isDerivedPerspective: !!(cur.parent && cur.parent !== cur.id && cur.kind === 'article'),
      pages,
    }
  }, [activeWork.workId, activeWork.title, workbenchTasks, currentDraftKind])

  useEffect(() => {
    const onResize = () => setVw(window.innerWidth || 1360)
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])

  useEffect(() => {
    setActiveWorkId(mode === 'work' && activeWork.workId && !String(activeWork.workId).startsWith('local:') ? activeWork.workId : null)
  }, [mode, activeWork.workId])

  useEffect(() => { d.remember({ sidebarOpen, sideW, chatW }) }, [sidebarOpen, sideW, chatW])

  const layoutStateRef = useRef({})
  layoutStateRef.current = {
    sidebarOpen,
    isChatMode: mode === 'partner',
    chatOpen: mode === 'partner' && !(partnerPanelOpen && partnerPanelExpanded),
    rightOpen: mode === 'work' || (mode === 'partner' && partnerPanelOpen),
    sideW,
    chatW,
  }

  useLayoutEffect(() => {
    const isPartner = mode === 'partner'
    const isGallery = mode === 'works' || mode === 'corpus' || mode === 'automation'
    const isSettings = mode === 'settings'
    const isWork = mode === 'work'
    const showSidebar = sidebarOpen && !isSettings
    const showPartnerRight = isPartner && partnerPanelOpen
    const showChatPane = isPartner && !(partnerPanelOpen && partnerPanelExpanded)
    const showRightPane = isWork || showPartnerRight

    document.body.classList.toggle('sidebar-closed', !sidebarOpen)
    document.body.classList.toggle('sidebar-collapsed', !sidebarOpen && !isSettings)
    const platform = window.noeflareElectron?.platform || 'darwin'
    document.body.classList.toggle('platform-darwin', platform === 'darwin')
    document.body.classList.toggle('platform-win32', platform === 'win32')
    document.body.classList.toggle('mode-gallery', isGallery)
    document.body.classList.toggle('mode-settings', isSettings)
    document.body.classList.toggle('mode-chat', isPartner)
    document.body.classList.toggle('mode-partner', isPartner)
    document.body.classList.toggle('chat-collapsed', !showChatPane)
    document.body.classList.toggle('right-collapsed', !showRightPane)
    document.body.dataset.right = isWork ? 'work' : showPartnerRight ? 'partner-dock' : 'none'

    const widths = computeLayoutWidths({
      vw, sidebarOpen: showSidebar, isChatMode: isPartner, chatOpen: showChatPane, rightOpen: showRightPane, sideW, chatW,
    })

    const appEl = $('#app')
    const prev = prevLayoutRef.current
    const dragging = document.body.classList.contains('nf-resizing')
    const fromDragCommit = dragCommitRef.current
    dragCommitRef.current = false
    const notifyResize = () => requestAnimationFrame(() => d.studio?.resize())

    if (dragging) {
      prevLayoutRef.current = { vw, isSettings, showSidebar, widths }
      return
    }

    const canSpring = !!(prev && appEl && !fromDragCommit && prev.vw === vw && prev.isSettings === isSettings && !isSettings)
    if (!canSpring) {
      applyLayoutCssVars(appEl, widths, { sideW, chatW })
      notifyResize()
    } else {
      const paneEl = $('#sidebarHost')
      const liveDomW = paneEl ? Math.round(paneEl.getBoundingClientRect().width) : 0
      const togglingClose = !showSidebar && prev.showSidebar && liveDomW > 2
      const togglingOpen = showSidebar && !prev.showSidebar
      const resizingOpen = showSidebar && prev.showSidebar && liveDomW > 0 && Math.abs(widths.effSide - liveDomW) >= 3
      if (togglingClose || togglingOpen || resizingOpen) {
        animateColumnSpring({
          key: 'side',
          appEl,
          paneEl,
          cssVar: '--sidebar-w',
          fromPx: togglingOpen ? 0 : liveDomW,
          toPx: togglingClose ? 0 : widths.effSide,
          targetContentPx: togglingClose ? liveDomW : widths.effSide,
          collapsing: togglingClose,
          expanding: togglingOpen,
          onFinish: () => {
            if (!showSidebar) appEl.style.setProperty('--sidebar-w', `${widths.effSide || sideW}px`)
            notifyResize()
          },
        })
      } else {
        applyLayoutCssVars(appEl, widths, { sideW, chatW })
        notifyResize()
      }
    }

    prevLayoutRef.current = { vw, isSettings, showSidebar, widths }
  }, [sidebarOpen, mode, sideW, chatW, vw, partnerPanelOpen, partnerPanelExpanded])

  useEffect(() => {
    return createSplitLayoutController({
      getAppEl: () => $('#app'),
      getStageEl: () => $('#stageBody'),
      getResizers: () => ({ sideResizer: $('#sideResizer'), chatResizer: $('#chatResizer') }),
      getState: () => layoutStateRef.current,
      onCommitWidths(patch, meta) {
        if (meta?.source === 'drag') dragCommitRef.current = true
        if (patch.sideW != null) setSideW(patch.sideW)
        if (patch.chatW != null) setChatW(patch.chatW)
      },
      onToggleSidebar: open => setSidebarOpen(!!open),
      onCollapseChat: () => setPartnerPanelExpanded(true),
      onExpandChat: () => setPartnerPanelExpanded(false),
      onCollapseRightPane: () => { setPartnerPanelOpen(false); setPartnerPanelExpanded(false) },
      onExpandRightPane: () => setPartnerPanelOpen(true),
      onResizeEnd: () => requestAnimationFrame(() => d.studio?.resize()),
    })
  }, [])

  useEffect(() => {
    const onPartnerChanged = () => {
      const listP = noe.partners || []
      if (listP.length && !listP.some(p => p.id === activePartnerId)) {
        setActivePartnerId('noe')
      }
    }
    const onArtifactDeleted = e => {
      const p = e?.detail?.localPath
      if (!p) return
      setWorkArtifactModal(prev => (prev && prev.localPath === p ? null : prev))
    }
    window.addEventListener('partner-changed', onPartnerChanged)
    window.addEventListener('artifact-deleted', onArtifactDeleted)
    return () => {
      window.removeEventListener('partner-changed', onPartnerChanged)
      window.removeEventListener('artifact-deleted', onArtifactDeleted)
    }
  }, [activePartnerId])

  const openPartner = useCallback((pid = 'noe', sessionId = undefined) => {
    const nextPid = pid || 'noe'
    setActivePartnerId(nextPid)
    if (sessionId !== undefined) {
      setActivePartnerSessionMap(prev => ({ ...prev, [nextPid]: sessionId }))
    }
    setSidebarFlow('dialogue')
    setMode('partner')
  }, [])

  const selectPartner = useCallback((pid = 'noe') => {
    const nextPid = pid || 'noe'
    startTransition(() => {
      setActivePartnerId(nextPid)
    })
    const targetP = (noe.partners || []).find(p => p.id === nextPid)
    if (targetP) prewarmPartnerSessions([targetP]).catch(() => {})
    else noe.listPartnerSessions?.(nextPid).catch(() => {})
  }, [])

  const selectPartnerSession = useCallback((pid = 'noe', sessionId = '') => {
    const nextPid = pid || 'noe'
    setActivePartnerId(nextPid)
    setActivePartnerSessionMap(prev => ({ ...prev, [nextPid]: sessionId || '' }))
    setSidebarFlow('dialogue')
    setMode('partner')
  }, [])

  const setFlowMode = useCallback(nextFlow => {
    const target = nextFlow === 'creation' ? 'creation' : 'dialogue'
    setSidebarFlow(target)
    if (target === 'dialogue' && modeRef.current === 'work') {
      setMode('partner')
    } else if (target === 'creation' && modeRef.current === 'partner' && activeWorkRef.current.workId) {
      setMode('work')
    }
  }, [])

  const toggleSidebarFlow = useCallback(() => {
    setFlowMode(sidebarFlowRef.current === 'creation' ? 'dialogue' : 'creation')
  }, [setFlowMode])

  const openWorkPage = useCallback((spaceId, workId, title = '未命名文稿', opts = {}) => {
    if (!workId) return
    const targetSid = spaceId || noe.space?.id || currentSpaceId
    setActiveWork({ spaceId: targetSid, workId, title: title || '未命名文稿' })
    setSessionSheetOpen(!!opts.openSessionSheet)
    setFloatBarHidden(!!opts.hideFloatBar)
    if (opts.openCorpus !== undefined) setCorpusOpen(!!opts.openCorpus)
    else setCorpusOpen(false)
    if (opts.sessionId !== undefined) setActiveBoundSessionId(opts.sessionId)
    else setActiveBoundSessionId(null)
    setSidebarFlow('creation')
    setMode('work')
    setOverviewOpen(false)
    if (opts.skipOpenWork !== true && noe.connected && !String(workId).startsWith('local:')) {
      noe.openWork(workId, targetSid).catch(() => {})
      if (targetSid === WORKBENCH_SPACE_ID && !(noe.workbenchTasks || []).some(t => t.id === workId)) {
        noe.refresh().catch(() => {})
      }
    } else if (String(workId).startsWith('local:')) {
      const localWork = d.findDraft?.(workId)
      if (localWork && d.current !== localWork) d.openBound(localWork)
    }
  }, [currentSpaceId])

  const openWorkSession = useCallback(async (spaceId, workId, sessionId) => {
    const targetSid = spaceId || noe.space?.id || currentSpaceId
    const workMeta = (noe.allWorks || []).find(w => w.id === workId && w.spaceId === targetSid)
    const title = workMeta?.title || '未命名文稿'
    if (sessionId === '__new__') {
      if (noe.connected && !String(workId).startsWith('local:')) {
        if (targetSid !== noe.space?.id) await noe.selectSpace(targetSid).catch(() => {})
        const grp = group(targetSid, workId)
        const created = await createSession(grp, '新临时会话')
        await noe.refreshSessions?.(targetSid)
        openWorkPage(targetSid, workId, title, { openSessionSheet: true, sessionId: created.id })
        return
      }
      openWorkPage(targetSid, workId, title, { openSessionSheet: true, sessionId: null })
      return
    }
    openWorkPage(targetSid, workId, title, { openSessionSheet: true, sessionId })
  }, [currentSpaceId, openWorkPage])

  const openPreviewWork = useCallback((spaceId, workId, title = '未命名作品', spaceName = '') => {
    if (!workId) return
    const sid = spaceId || noe.getDefaultSpace?.()?.id || noe.space?.id || ''
    setPreviewTarget({ spaceId: sid, workId, title, spaceName })
  }, [])

  const createWorkPage = useCallback(async (kind = 'article', _opts = {}) => {
    const targetSpaceId = noe.connected ? WORKBENCH_SPACE_ID : 'local'
    const defaultTitle = kind === 'image_text'
      ? '未命名图文'
      : (kind === 'video' || kind === 'script')
        ? '未命名视频'
        : kind === 'short_post'
          ? '未命名短文'
          : '未命名文稿'
    if (noe.connected) {
      const w = d.openBlankDraft(kind, WORKBENCH_SPACE_ID, '')
      if (w?.id) {
        if (kind === 'article') focusNewTitle.current = w.id
        openWorkPage(WORKBENCH_SPACE_ID, 'local:' + w.id, defaultTitle, {
          skipOpenWork: true,
          openSessionSheet: false,
          hideFloatBar: false,
          openCorpus: false,
        })
      }
      return w
    }
    d.create(kind)
    const localDoc = d.current
    if (localDoc?.id) {
      if (kind === 'article') focusNewTitle.current = localDoc.id
      openWorkPage(targetSpaceId, 'local:' + localDoc.id, localDoc.title || defaultTitle, {
        skipOpenWork: true,
        openSessionSheet: false,
        hideFloatBar: false,
      })
    }
    return localDoc
  }, [openWorkPage])

  useLayoutEffect(() => {
    const id = focusNewTitle.current
    if (!id || mode !== 'work' || activeWork.workId !== 'local:' + id) return
    focusNewTitle.current = null
    if (d.current?.id === id) d.studio?.focusTitle()
  }, [mode, activeWork.workId])

  const openSwarmTab = useCallback(() => {
    // Hard Guardrail: Creation Space (`mode === 'work'`) remains 100% pure without browser/swarm split pane!
    if (modeRef.current === 'work') return
    const key = 'swarm:live'
    setPartnerTabs(prev => (prev.some(t => t.key === key)
      ? prev
      : [...prev, { key, type: 'swarm', title: '协同看板' }]))
    setActivePartnerTabKey(key)
    setPartnerPanelOpen(true)
    setSidebarFlow('dialogue')
    setMode('partner')
  }, [])

  useEffect(() => {
    const onAutoOpenSwarm = e => {
      if (modeRef.current !== 'partner') return
      const targetSpace = e?.detail?.spaceId
      if (targetSpace && targetSpace !== activePartnerSpaceIdRef.current) return
      openSwarmTab()
    }
    const onOpenSwarm = () => {
      if (modeRef.current === 'work') return
      openSwarmTab()
    }
    window.addEventListener('swarm-dock-auto-open', onAutoOpenSwarm)
    window.addEventListener('open-swarm-dock', onOpenSwarm)
    return () => {
      window.removeEventListener('swarm-dock-auto-open', onAutoOpenSwarm)
      window.removeEventListener('open-swarm-dock', onOpenSwarm)
    }
  }, [openSwarmTab])

  const openNewBrowserTab = useCallback((url = 'https://www.bing.com', title = '') => {
    const normUrl = u => { try { return new URL(u).href } catch { return String(u || '').trim() } }
    const target = normUrl(url)
    setPartnerTabs(prev => {
      const existing = prev.find(t => t.type === 'web' && normUrl(t.url) === target)
      if (existing) { setActivePartnerTabKey(existing.key); return prev }
      const id = 'web:' + Math.random().toString(36).slice(2, 8)
      let label = title
      if (!label) { try { label = new URL(url).hostname.replace(/^www\./, '') } catch { label = '网页' } }
      setActivePartnerTabKey(id)
      return [...prev, { key: id, type: 'web', url, title: label }]
    })
    setPartnerPanelOpen(true)
    setSidebarFlow('dialogue')
    setMode('partner')
  }, [])

  const closePartnerTab = useCallback(key => {
    setPartnerTabs(prev => {
      const next = prev.filter(t => t.key !== key)
      setActivePartnerTabKey(cur => (cur === key ? (next[next.length - 1]?.key || '') : cur))
      if (!next.length) {
        setPartnerPanelOpen(false)
        setPartnerPanelExpanded(false)
      }
      return next
    })
  }, [])

  const updatePartnerTab = useCallback((key, patch) => {
    setPartnerTabs(prev => prev.map(t => (t.key === key ? { ...t, ...patch } : t)))
  }, [])

  const openArtifactTab = useCallback((localPath, url = '', title = '') => {
    if (!localPath) return
    const label = title || String(localPath).split(/[\\/]/).pop() || '文件预览'
    const kind = classifyArtifact(localPath)
    const previewUrl = url || buildLocalPreviewUrl(localPath)
    // Hard Guardrail: in Creation Space (`mode === 'work'`), NEVER kick the user out to `mode === 'partner'`!
    if (modeRef.current === 'work') {
      if (kind === 'image') {
        openImageLightbox([{ url: previewUrl, name: label, source: '创作产物预览' }], 0)
        return
      }
      setWorkArtifactModal({
        key: 'art:' + localPath,
        localPath,
        url: previewUrl,
        title: label,
        rev: Date.now(),
      })
      return
    }
    const key = 'art:' + localPath
    const rev = Date.now()
    setPartnerTabs(prev => (prev.some(t => t.key === key)
      ? prev.map(t => (t.key === key ? { ...t, url: url || t.url, title: label, rev } : t))
      : [...prev, { key, type: 'artifact', localPath, url, title: label, rev }]))
    setActivePartnerTabKey(key)
    setPartnerPanelOpen(true)
    setSidebarFlow('dialogue')
    setMode('partner')
  }, [])

  const openWorksGallery = useCallback((spaceFilterId = '') => {
    setWorksSpaceFilter(spaceFilterId || '')
    setMode('works')
  }, [])

  const openNewCreation = useCallback(() => {
    setNewCreationOpen(true)
  }, [])

  const handleCheckoutRevision = useCallback(async (spaceId, workId, title = '未命名作品') => {
    if (!noe.connected) {
      toast('内核尚未连接，暂时无法签出修订')
      return
    }
    const res = await noe.checkoutWork(spaceId, workId)
    if (res?.draft?.id) {
      setPreviewTarget(null)
      openWorkPage(WORKBENCH_SPACE_ID, res.draft.id, res.draft.title || title, {
        openSessionSheet: false,
        hideFloatBar: false,
        openCorpus: false,
      })
      toast(res.existing ? `已回到《${title}》的进行中修订任务` : `已将《${title}》移入创作区 · 进行中`)
    }
  }, [openWorkPage])

  const openOverview = useCallback(() => {
    if (modeRef.current !== 'work') return
    const bodyEl = document.getElementById('rightBody')
    const rect = bodyEl ? bodyEl.getBoundingClientRect() : null
    setOverviewEnterRect(rect)
    setOverviewFocusedId(activeWorkRef.current.workId || activeGroupInfo.rootId || '')
    setSessionSheetOpen(false)
    setCorpusOpen(false)
    setOverviewOpen(true)
  }, [activeGroupInfo.rootId])

  const closeOverviewWithFlip = useCallback((cardRect = null) => {
    if (cardRect) pendingExpandFromRectRef.current = cardRect
    setOverviewOpen(false)
    setOverviewEnterRect(null)
  }, [])

  const selectOverviewPage = useCallback((page, cardRect = null) => {
    if (cardRect) pendingExpandFromRectRef.current = cardRect
    setOverviewOpen(false)
    setOverviewEnterRect(null)
    if (!page?.id || page.id === 'local-blank') return
    if (page.id !== activeWorkRef.current.workId) {
      openWorkPage(WORKBENCH_SPACE_ID, page.id, page.title || '未命名文稿')
    }
  }, [openWorkPage])

  const toggleOverview = useCallback(() => {
    if (overviewOpenRef.current) {
      const fid = overviewFocusedIdRef.current || activeWorkRef.current.workId
      const el = document.querySelector(`[data-space-card="${CSS.escape(fid)}"]`)
      closeOverviewWithFlip(el ? el.getBoundingClientRect() : null)
    } else {
      openOverview()
    }
  }, [openOverview, closeOverviewWithFlip])

  const cycleOverviewFocus = useCallback(() => {
    const pages = activeGroupInfo.pages || []
    if (!pages.length) return
    const idx = pages.findIndex(p => p.id === overviewFocusedIdRef.current)
    const next = pages[(idx + 1) % pages.length]
    if (next) setOverviewFocusedId(next.id)
  }, [activeGroupInfo.pages])

  const confirmOverviewFocus = useCallback(() => {
    const pages = activeGroupInfo.pages || []
    const target = pages.find(p => p.id === overviewFocusedIdRef.current) || pages[0]
    if (!target) { closeOverviewWithFlip(null); return }
    const el = document.querySelector(`[data-space-card="${CSS.escape(target.id)}"]`)
    selectOverviewPage(target, el ? el.getBoundingClientRect() : null)
  }, [activeGroupInfo.pages, selectOverviewPage, closeOverviewWithFlip])

  // FLIP expand animation when leaving Overview back into #studio
  useLayoutEffect(() => {
    if (overviewOpen) return
    const fromRect = pendingExpandFromRectRef.current
    if (!fromRect) return
    pendingExpandFromRectRef.current = null
    if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return
    const studioEl = document.getElementById('studio')
    if (!studioEl || typeof studioEl.animate !== 'function') return
    const toRect = studioEl.getBoundingClientRect()
    if (toRect.width <= 0 || toRect.height <= 0) return
    const dx = fromRect.left - toRect.left
    const dy = fromRect.top - toRect.top
    const sx = fromRect.width / toRect.width
    const sy = fromRect.height / toRect.height
    studioEl.style.transformOrigin = 'top left'
    studioEl.style.willChange = 'transform, border-radius'
    const anim = studioEl.animate(
      [
        { transform: `translate(${dx}px, ${dy}px) scale(${sx}, ${sy})`, borderRadius: '14px', opacity: 0.94 },
        { transform: 'translate(0px, 0px) scale(1, 1)', borderRadius: '0px', opacity: 1 },
      ],
      { duration: 280, easing: 'cubic-bezier(0.22, 1, 0.36, 1)', fill: 'none' }
    )
    const cleanup = () => { studioEl.style.transformOrigin = ''; studioEl.style.willChange = '' }
    anim.onfinish = cleanup
    anim.oncancel = cleanup
  }, [overviewOpen])

  const openDeriveModal = useCallback((parentWorkIdArg, rootTitleArg) => {
    const pid = parentWorkIdArg || activeGroupInfo.rootId || activeWorkRef.current.workId
    const title = rootTitleArg || activeGroupInfo.rootTitle || activeWorkRef.current.title || '未命名文稿'
    setDeriveModalState({ open: true, parentWorkId: pid, rootTitle: title })
  }, [activeGroupInfo.rootId, activeGroupInfo.rootTitle])

  const handleSubmitDerive = useCallback(async ({ kind, title, copyBody, prompt }) => {
    setDeriveModalState({ open: false, parentWorkId: '', rootTitle: '' })
    if (!noe.connected) {
      toast('内核尚未连接，暂时无法衍生新页面')
      return
    }
    let parentId = deriveModalState.parentWorkId || activeWorkRef.current.workId
    if (!parentId || String(parentId).startsWith('local:')) {
      if (!d.current) return
      const mat = await noe.materializeWork(d.current)
      if (!mat?.id) {
        toast('请先在主稿写下标题或内容再衍生新页面')
        return
      }
      parentId = mat.id
      setActiveWork(prev => ({ ...prev, spaceId: WORKBENCH_SPACE_ID, workId: mat.id }))
    }
    const res = await noe.deriveWork(parentId, { kind, title, copyBody })
    const created = res?.work
    if (!created?.id) return
    setOverviewOpen(false)
    setOverviewEnterRect(null)
    openWorkPage(WORKBENCH_SPACE_ID, created.id, created.title || title, {
      openSessionSheet: !!prompt,
      hideFloatBar: false,
      openCorpus: false,
    })
    toast(`已衍生「${created.title || title}」`)
    if (prompt) {
      const grp = group(WORKBENCH_SPACE_ID, created.id)
      const firstTitle = prompt.replace(/\s+/g, ' ').trim().slice(0, 22)
      const rec = await createSession(grp, firstTitle, true)
      rec.draft.text = prompt
      setActiveBoundSessionId(rec.id)
      setSessionSheetOpen(true)
      updateHub()
      sendChat(grp, rec).catch(() => {})
      noe.refreshSessions?.(WORKBENCH_SPACE_ID).catch(() => {})
    }
  }, [deriveModalState.parentWorkId, openWorkPage])

  const handleDeleteChildPage = useCallback(async page => {
    if (!page?.id) return
    const ok = await dialog(
      '删除此衍生页面？',
      `将删除衍生页面《${page.title || '未命名'}》及其过程对话，主稿与其它页面不受影响。`,
      '确认删除'
    )
    if (!ok) return
    await noe.call('work.delete', { workId: page.id }, WORKBENCH_SPACE_ID)
    purgeWorkSessions(WORKBENCH_SPACE_ID, page.id)
    await noe.refresh()
    if (activeWorkRef.current.workId === page.id) {
      const fallbackRoot = page.parent || activeGroupInfo.rootId
      if (fallbackRoot && fallbackRoot !== page.id) {
        const rootTask = (noe.workbenchTasks || []).find(w => w.id === fallbackRoot)
        openWorkPage(WORKBENCH_SPACE_ID, fallbackRoot, rootTask?.title || '未命名文稿')
      }
    }
    toast(`已删除衍生页面「${page.title || '未命名'}」`)
  }, [activeGroupInfo.rootId, openWorkPage])

  const handlePromoteChildPage = useCallback(async (childIdArg, rootIdArg, titleArg) => {
    const childId = childIdArg || activeWorkRef.current.workId
    if (!childId || !noe.connected) return
    const res = await noe.promoteChildWork(childId)
    const rootId = res?.rootId || rootIdArg || activeGroupInfo.rootId
    if (rootId) {
      openWorkPage(WORKBENCH_SPACE_ID, rootId, titleArg || '未命名文稿')
    }
    toast('已设为主稿，原主稿内容已自动保留为备份')
  }, [activeGroupInfo.rootId, openWorkPage])

  const executeCompleteWork = useCallback(async (sid, wid, title, keepIds = null) => {
    const lockKey = `${sid}:${wid}`
    if (completingWorksRef.current.has(lockKey)) return
    const findLocalWork = (wId) => {
      if (d.current && (d.current.hlink?.id === wId || `local:${d.current.id}` === wId)) return d.current
      return (d.db?.works || []).find(x => x.hlink?.id === wId && (x.hspace || x.hlink?.spaceId) === sid) || null
    }
    const destId = noe.getDefaultSpace?.()?.id
    const destName = noe.getDefaultSpace?.()?.name || noe.space?.name || '作品库'
    completingWorksRef.current.add(lockKey)
    try {
      let targetWid = wid
      if (String(targetWid).startsWith('local:')) {
        if (!d.current) return
        if (d.current.herror) {
          toast('当前文稿存在同步冲突，已中止交付以保护未保存内容；请先处理冲突')
          return
        }
        const mat = await noe.materializeWork(d.current)
        if (!mat?.id) {
          toast('请先写下内容再完成创作')
          return
        }
        if (d.current.herror || d.current.hpending) {
          toast(d.current.herror ? `保存冲突（${d.current.herror}），已中止交付以保护最新修改` : '最新修改尚未同步完成，已中止交付，请稍后重试')
          return
        }
        targetWid = mat.id
      } else {
        const local = findLocalWork(targetWid)
        if (local && d.current === local) {
          const flushed = await d.flush()
          if (!flushed || local.herror || local.hpending) {
            toast(local.herror ? `保存冲突（${local.herror}），已中止交付以保护最新修改，请先处理冲突` : '最新修改尚未同步完成，已中止交付以防丢失内容，请稍后重试')
            return
          }
        } else if (local && (local.hpending || local.herror)) {
          if (!local.herror) await noe.sync()
          if (local.herror || local.hpending) {
            toast(local.herror ? `文稿存在未解决的同步冲突（${local.herror}），已中止交付以保护内容` : '文稿仍在同步中，请稍候完成后再交付')
            return
          }
        }
      }
      const opts = Array.isArray(keepIds) && keepIds.length ? { keepIds } : undefined
      let res
      try {
        res = await noe.completeWork(sid, targetWid, destId, opts)
      } catch (e) {
        const reason = e?.data?.detail?.reason || e?.data?.reason
        if (e?.code === 'E_CONFLICT' && reason === 'checkout_conflict') {
          const forceOk = await dialog(
            '原成品已被外部修改',
            `作品库中的《${title}》在签出后发生过外部修改。\n\n选择「强制覆盖原成品」将用当前修订稿替换（原成品会自动保留历史快照）；选择「取消」则保留当前草稿不动。`,
            '强制覆盖原成品'
          )
          if (!forceOk) return
          res = await noe.completeWork(sid, targetWid, destId, { ...(opts || {}), forceOverwrite: true })
        } else if (e?.code === 'E_NOT_FOUND' && reason === 'checkout_target_missing') {
          const saveNewOk = await dialog(
            '找不到原成品文件',
            `作品库中的《${title}》可能已被移动、删除或所属作品库已移除，无法原位覆盖。\n\n是否改为作为新成品交付到当前作品库「${destName}」？取消则保留草稿不动。`,
            '作为新成品交付'
          )
          if (!saveNewOk) return
          res = await noe.completeWork(sid, targetWid, destId, { ...(opts || {}), saveAsNew: true })
        } else {
          report(e)
          return
        }
      }
      purgeWorkSessions(sid, targetWid)
      setOverviewOpen(false)
      setActiveWork({ spaceId: WORKBENCH_SPACE_ID, workId: '', title: '未命名文稿' })
      setSessionSheetOpen(false)
      setActiveBoundSessionId(null)
      setCorpusOpen(false)
      openWorksGallery('')
      const cnt = res?.deliveredCount || 1
      const nSess = res?.removedSessions || 0
      toast(cnt > 1
        ? `已交付《${title}》等 ${cnt} 页至作品库，并销毁 ${nSess} 条过程对话`
        : (nSess > 0 ? `已交付《${title}》至作品库，并销毁 ${nSess} 条过程对话` : `已交付《${title}》至作品库`))
    } finally {
      completingWorksRef.current.delete(lockKey)
    }
  }, [openWorksGallery])

  const handleCompleteWork = useCallback(async (spaceIdArg, workIdArg, titleArg) => {
    const sid = spaceIdArg || activeWorkRef.current.spaceId || WORKBENCH_SPACE_ID
    const wid = workIdArg || activeWorkRef.current.workId
    const title = titleArg || activeWorkRef.current.title || '未命名文稿'
    if (!noe.connected) {
      toast('内核尚未连接，暂时无法交付')
      return
    }
    if (!wid) {
      toast('当前没有可交付的创作任务')
      return
    }
    const tasks = noe.workbenchTasks || []
    const cur = tasks.find(w => w.id === wid)
    const rootId = (cur?.parent && tasks.some(w => w.id === cur.parent)) ? cur.parent : wid
    const root = tasks.find(w => w.id === rootId) || cur
    const kids = sid === WORKBENCH_SPACE_ID ? tasks.filter(w => w.parent === rootId && w.id !== rootId) : []
    const isRev = !!root?.checkoutRef
    if (kids.length > 0 && root) {
      const pages = [{ ...root, isPrimary: true }, ...kids.map(k => ({ ...k, isPrimary: false }))]
      setCompleteGroupState({
        open: true,
        rootId,
        rootTitle: root.title || title,
        isRevision: isRev,
        pages,
      })
      return
    }
    const destName = noe.getDefaultSpace?.()?.name || noe.space?.name || '作品库'
    const ok = await dialog(
      isRev ? '完成这次修订？' : '完成这次创作？',
      isRev
        ? `《${title}》的新版本将覆盖更新作品库中的原成品。\n\n本次修订产生的过程对话、改稿建议与中间快照将被永久销毁（已收入语料库的素材不受影响）。`
        : `《${title}》将作为成品交付至「${destName}」（作品库）。\n\n本次创作产生的所有过程对话、改稿建议与草稿将被永久销毁（已收入语料库的素材不受影响）。`,
      isRev ? '更新成品并清理' : '交付入库'
    )
    if (!ok) return
    await executeCompleteWork(sid, wid, title, null)
  }, [executeCompleteWork])

  const handleReopenWork = useCallback(async (spaceIdArg, workIdArg, titleArg) => {
    const sid = spaceIdArg || activeWorkRef.current.spaceId || noe.space?.id
    const wid = workIdArg || activeWorkRef.current.workId
    const title = titleArg || activeWorkRef.current.title || '未命名文稿'
    if (!sid || !wid || String(wid).startsWith('local:')) return
    await noe.reopenWork(sid, wid)
    toast(`已将《${title}》重新开启为修订任务`)
  }, [])

  // Submit from bottom floating bar -> materialize if needed, bind to `workId`, open left `对话匣` to stream!
  const handleFloatSubmit = useCallback(async payload => {
    if (!noe.connected) throw Error('Hearth 内核未就绪')
    let targetSpaceId = activeWorkRef.current.spaceId || noe.space?.id
    let targetWorkId = activeWorkRef.current.workId
    if (!targetWorkId || String(targetWorkId).startsWith('local:')) {
      if (!d.current) throw Error('请先打开一篇创作页')
      const mat = await noe.materializeWork(d.current)
      if (!mat?.id) throw Error('文稿尚未保存成功')
      targetWorkId = mat.id
      targetSpaceId = mat.spaceId || targetSpaceId
      setActiveWork(prev => ({ ...prev, spaceId: targetSpaceId, workId: targetWorkId }))
    }
    const g = group(targetSpaceId, targetWorkId)
    const firstTitle = String(payload.text || '新会话').replace(/\s+/g, ' ').trim().slice(0, 22)
    const existingRec = activeBoundSessionId ? record(g, activeBoundSessionId) : null
    const r = existingRec || await createSession(g, firstTitle, true)
    Object.assign(r.draft, {
      text: payload.text || '',
      clips: payload.clips || [],
      images: payload.images || [],
      selection: payload.selection || null,
      provider: payload.provider || '',
      model: payload.model || '',
      reasoningEffort: payload.reasoningEffort || '',
    })
    setActiveBoundSessionId(r.id)
    setSessionSheetOpen(true)
    setFloatBarHidden(false)
    updateHub()
    await sendChat(g, r)
    noe.refreshSessions?.(targetSpaceId).catch(() => {})
  }, [activeBoundSessionId])

  useWorkbenchShortcuts({
    modeRef,
    activeWorkRef,
    currentSpaceId,
    setMode,
    setActiveWork,
    setActiveBoundSessionId,
    setSessionSheetOpen,
    setFloatBarHidden,
    setCorpusOpen,
    setSidebarOpen,
    setCmdOpen,
    openSettings,
    closeSettings,
    openWorkPage,
    createWorkPage,
    openNewBrowserTab,
    openArtifactTab,
    openWorksGallery,
    openPartner,
    openNewCreation,
    onToggleSidebarFlow: toggleSidebarFlow,
    onToggleOverview: toggleOverview,
    onCycleOverview: cycleOverviewFocus,
    onConfirmOverview: confirmOverviewFocus,
    onCloseOverview: () => closeOverviewWithFlip(null),
    overviewOpenRef,
  })

  const handleExecuteCommand = useCallback(item => {
    if (!item) return
    if (typeof item.onRun === 'function') {
      item.onRun({
        createNewSession: () => openPartner('noe'),
        createArticleTab: createWorkPage,
        openNewCreation,
        openNewBrowserTab,
        focusCorpusSearch: () => {
          if (modeRef.current === 'work') {
            setCorpusOpen(true)
            requestAnimationFrame(() => window.dispatchEvent(new Event('focus-corpus-search')))
          } else setMode('corpus')
        },
        searchSessions: () => {
          setSidebarOpen(true)
          window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', metaKey: true, bubbles: true }))
        },
        setMode,
        openSettings,
      })
      return
    }
    if (item.action === 'new-work') { openNewCreation(); return }
    if (item.mode) { setMode(item.mode); return }
    if (item.id === 'drawer:corpus') { setMode('work'); setCorpusOpen(v => !v); return }
    if (item.id === 'layout.toggleSidebar') { setSidebarOpen(v => !v); return }
    if (item.id === 'theme.toggle') { const next = (d.db.theme === 'night' ? 'ink' : 'night'); d.db.theme = next; d.theme(next); d.dirty(); return }
    if (item.id === 'settings.open') { openSettings('general'); return }
    if (getUIPlugins().length >= 0) toast(`已触发命令：${item.label}`)
  }, [openPartner, createWorkPage, openNewCreation, openNewBrowserTab, openSettings])

  const needAccount = !activeAccountId
  const needWorkspace = !needAccount && hasRealSpace === false && noe.connected && spaceCount === 0
  const showFloatComposer = mode === 'work' && !sessionSheetOpen && !floatBarHidden

  const galleryContent = (() => {
    const fv = getFullView(mode)
    if (!fv) return null
    const ViewComp = fv.component
    if (mode === 'works' || mode === 'corpus') {
      return (
        <ErrorBoundary name="创作空间与语料库">
          <ViewComp
            mode={mode}
            sidebarOpen={sidebarOpen}
            onToggleSidebar={() => setSidebarOpen(v => !v)}
            externalSpaceFilter={mode === 'works' ? worksSpaceFilter : ''}
            openSpaceCount={activeWork.workId ? 1 : 0}
            onResumeSpaceEditor={() => { if (activeWork.workId) setMode('work') }}
            onCreateWork={(kind, opts) => run(() => createWorkPage(kind, opts || {}))}
            onLeaveGallery={() => { if (activeWork.workId) setMode('work'); else setMode('partner') }}
            onOpenWork={x => {
              const targetSid = x.hlink?.spaceId || x.spaceId || currentSpaceId
              const wid = x.hlink?.id || x.id
              openPreviewWork(targetSid, wid, x.title || '未命名作品', x.spaceName || '')
            }}
            onPreviewWork={x => {
              const targetSid = x.hlink?.spaceId || x.spaceId || currentSpaceId
              const wid = x.hlink?.id || x.id
              openPreviewWork(targetSid, wid, x.title || '未命名作品', x.spaceName || '')
            }}
          />
        </ErrorBoundary>
      )
    }
    return (
      <ErrorBoundary name={fv.pluginId || mode}>
        <ViewComp sidebarOpen={sidebarOpen} onToggleSidebar={() => setSidebarOpen(v => !v)} />
      </ErrorBoundary>
    )
  })()

  return (
    <>
      <div id="app">
        <aside id="sidebarHost" aria-label="导航与创作空间">
          {mode !== 'settings' && (
            <ErrorBoundary name="侧边栏">
              <Sidebar
                mode={mode}
                onSetMode={nextMode => setMode(nextMode)}
                sidebarFlow={sidebarFlow}
                onSetSidebarFlow={setFlowMode}
                sidebarOpen={sidebarOpen}
                onToggleSidebar={() => setSidebarOpen(v => !v)}
                onOpenSettings={openSettings}
                onNewWork={() => openNewCreation()}
                onOpenNewCreation={openNewCreation}
                onCompleteWork={(sid, wid, title) => run(() => handleCompleteWork(sid, wid, title))}
                onPreviewWork={openPreviewWork}
                onCheckoutRevision={(sid, wid, title) => run(() => handleCheckoutRevision(sid, wid, title))}
                onOpenDerive={openDeriveModal}
                onDeleteChildPage={page => run(() => handleDeleteChildPage(page))}
                onPromoteChildPage={(cid, rid, title) => run(() => handlePromoteChildPage(cid, rid, title))}
                activePartnerId={activePartnerId}
                activePartnerSessionId={activePartnerSessionMap[activePartnerId] || ''}
                onSelectPartner={selectPartner}
                onOpenPartner={openPartner}
                onSelectPartnerSession={selectPartnerSession}
                activeWorkId={activeWork.workId}
                activeBoundSessionId={activeBoundSessionId}
                sessionSheetOpen={sessionSheetOpen}
                onOpenWork={openWorkPage}
                onOpenWorkSession={(sid, wid, sessId) => run(() => openWorkSession(sid, wid, sessId))}
                onOpenWorksGallery={openWorksGallery}
                onNewWorkInSpace={sid => run(() => createWorkPage('article', { spaceId: sid }))}
                pinnedKeys={pinnedKeys}
                onTogglePin={togglePin}
              />
            </ErrorBoundary>
          )}
        </aside>
        <div id="sideResizer" className="col-resizer" role="separator" aria-orientation="vertical" aria-label="调整侧边栏宽度" tabIndex={0} />

        <div id="mainArea">
          <div id="stageBody">
            <section id="gallerySlot" aria-label="创作空间、语料库与自动化">
              {galleryContent}
            </section>

            {/* Partner Conversation View (2-col full-screen OR 3-col with right multi-tab dock) */}
            <section id="centerHost" aria-label="伙伴独立交流界面">
              <ErrorBoundary name="伙伴对话区">
                <NoeCenter
                  sidebarOpen={sidebarOpen}
                  onToggleSidebar={() => setSidebarOpen(v => !v)}
                  partnerId={activePartnerId}
                  sessionId={activePartnerSessionMap[activePartnerId] || ''}
                  onSelectPartnerSession={selectPartnerSession}
                  isActiveView={mode === 'partner'}
                  partnerPanelOpen={partnerPanelOpen}
                  partnerTabCount={partnerTabs.length}
                  onOpenSwarmPanel={openSwarmTab}
                  onTogglePartnerPanel={() => {
                    if (partnerPanelOpen) {
                      setPartnerPanelOpen(false)
                      setPartnerPanelExpanded(false)
                    } else if (!partnerTabs.length) {
                      if (activePartnerSwarmState && (activePartnerSwarmState.tasks.length > 0 || activePartnerSwarmState.workMode === 'swarm')) {
                        openSwarmTab()
                      } else {
                        openNewBrowserTab('https://www.bing.com', '浏览器')
                      }
                    } else {
                      setPartnerPanelOpen(true)
                    }
                  }}
                />
              </ErrorBoundary>
            </section>
            <div id="chatResizer" className="col-resizer" role="separator" aria-orientation="vertical" aria-label="调整对话区宽度" tabIndex={0} />

            {/* Creation Page / Browser / Artifact Stage */}
            <section id="rightArea" aria-label="创作与组件舞台">
              {mode === 'work' && (
                <div className="nf-work-topbar">
                  <div className="nf-work-topbar-left">
                    {!sidebarOpen && (
                      <button
                        type="button"
                        className="nf-icon-btn"
                        title="展开侧边栏 (⌘\\)"
                        aria-label="展开侧边栏"
                        onClick={() => setSidebarOpen(true)}
                      >
                        <PanelLeft size={15} />
                      </button>
                    )}
                  </div>
                  <div className="nf-work-topbar-center" title={activeGroupInfo.rootTitle}>
                    <span className="nf-work-crumb-root">{activeGroupInfo.rootTitle || '未命名文稿'}</span>
                    {activeGroupInfo.pages.length > 1 && activeWork.workId !== activeGroupInfo.rootId && (
                      <>
                        <ChevronRight size={12} className="nf-work-crumb-sep" />
                        <span className="nf-work-crumb-sub">{activeWork.title || '衍生页'}</span>
                      </>
                    )}
                  </div>
                  <div className="nf-work-topbar-right">
                    <button
                      type="button"
                      className={'nf-work-grid-btn' + (overviewOpen ? ' on' : '')}
                      title="展开/收起当前创作的多页面总览 (⌥ + S)"
                      aria-label="切换多页面总览"
                      aria-pressed={overviewOpen}
                      onClick={toggleOverview}
                    >
                      <LayoutGrid size={15} />
                      {activeGroupInfo.pages.length > 1 && (
                        <em className="nf-work-grid-cnt">{activeGroupInfo.pages.length}</em>
                      )}
                    </button>
                  </div>
                </div>
              )}
              <div id="rightBody">
                <EditorStudioPane
                  sidebarOpen={sidebarOpen}
                  hideSidebarToggle={mode === 'work'}
                  onOpenSidebar={() => setSidebarOpen(true)}
                  sessionOpen={mode === 'work' && sessionSheetOpen}
                  sessionCount={boundSessionCount}
                  sessionRunning={boundSessionRunning}
                  onToggleSession={() => {
                    if (sessionSheetOpen) {
                      setSessionSheetOpen(false)
                      setFloatBarHidden(false)
                    } else {
                      setSessionSheetOpen(true)
                      setFloatBarHidden(false)
                    }
                  }}
                  SessionSheetComp={
                    <WorkSessionSheet
                      spaceId={activeWork.spaceId || currentSpaceId}
                      workId={activeWork.workId}
                      workTitle={activeWork.title || '未命名文稿'}
                      activeSessionId={activeBoundSessionId}
                      onSelectSessionId={setActiveBoundSessionId}
                      onMaterialized={(newWid, sid) => setActiveWork(prev => ({ ...prev, workId: newWid, spaceId: sid }))}
                      onCollapseToFloat={() => { setSessionSheetOpen(false); setFloatBarHidden(false) }}
                      onCloseAll={() => { setSessionSheetOpen(false); setFloatBarHidden(true) }}
                    />
                  }
                  corpusOpen={corpusOpen && mode === 'work' && !!CorpusDrawerComp}
                  onToggleCorpus={() => setCorpusOpen(v => !v)}
                  onCloseCorpus={() => setCorpusOpen(false)}
                  CorpusDrawerComp={CorpusDrawerComp}
                  isRevisionTask={isRevisionTask}
                  isDerivedPerspective={activeGroupInfo.isDerivedPerspective}
                  onPromoteToMain={() => run(() => handlePromoteChildPage(activeWork.workId, activeGroupInfo.rootId, activeWork.title))}
                  onCompleteWork={() => run(() => handleCompleteWork())}
                />
                {mode === 'work' && overviewOpen && (
                  <ErrorBoundary name="多页面总览">
                    <WorkSpaceOverview
                      rootTitle={activeGroupInfo.rootTitle}
                      pages={activeGroupInfo.pages}
                      activeWorkId={activeWork.workId || activeGroupInfo.rootId}
                      focusedId={overviewFocusedId || activeWork.workId || activeGroupInfo.rootId}
                      enterFromRect={overviewEnterRect}
                      onFocusChange={setOverviewFocusedId}
                      onSelectPage={selectOverviewPage}
                      onDeleteChild={page => run(() => handleDeleteChildPage(page))}
                      onOpenDerive={() => openDeriveModal(activeGroupInfo.rootId, activeGroupInfo.rootTitle)}
                      onClose={closeOverviewWithFlip}
                    />
                  </ErrorBoundary>
                )}

                <section id="browserSlot" aria-label="伙伴右侧多标签面板">
                  <ErrorBoundary name="伙伴右侧面板">
                    <PartnerRightDock
                      tabs={partnerTabs}
                      activeTabKey={activePartnerTabKey}
                      expanded={partnerPanelExpanded}
                      activePartnerSpaceId={activePartnerSpaceId}
                      activePartnerSessionId={activePartnerEffectiveSessionId}
                      activePartnerName={activePartnerObj?.name || 'Susie'}
                      swarmRunning={activePartnerSwarmState?.status === 'running'}
                      onSelectTab={setActivePartnerTabKey}
                      onCloseTab={closePartnerTab}
                      onAddBrowserTab={openNewBrowserTab}
                      onOpenSwarmTab={openSwarmTab}
                      onUpdateTab={updatePartnerTab}
                      onToggleExpand={() => setPartnerPanelExpanded(v => !v)}
                      onClosePanel={() => { setPartnerPanelOpen(false); setPartnerPanelExpanded(false) }}
                    />
                  </ErrorBoundary>
                </section>

                <section id="artifactSlot" aria-label="文件与产物预览" />
              </div>
            </section>
          </div>
        </div>
      </div>

      {showFloatComposer && (
        <ErrorBoundary name="底部悬浮协作条">
          <SpaceFloatComposer
            activeTitle={activeWork.title || '未命名文稿'}
            boundSessionCount={boundSessionCount}
            onOpenSessionSheet={() => { setSessionSheetOpen(true); setFloatBarHidden(false) }}
            onHideFloatBar={() => setFloatBarHidden(true)}
            onHandoffToChat={handleFloatSubmit}
          />
        </ErrorBoundary>
      )}

      <div id="modalRoot">
        {mode === 'settings' && (
          <ErrorBoundary name="设置">
            <SettingsView initialTab={settingsTab} onClose={closeSettings} />
          </ErrorBoundary>
        )}

        <ErrorBoundary name="命令面板">
          <CommandPalette open={cmdOpen} onClose={() => setCmdOpen(false)} onExecute={handleExecuteCommand} />
        </ErrorBoundary>

        {(needAccount || needWorkspace) && (
          <ErrorBoundary name="新手引导与登录">
            <OnboardingGate
              step={needAccount ? 'account' : 'workspace'}
              account={activeAccount}
              onWorkspaceMounted={() => openPartner('noe')}
            />
          </ErrorBoundary>
        )}
      </div>

      <ImageLightbox />
      <Dialog.Root open={!!workArtifactModal} onOpenChange={open => { if (!open) setWorkArtifactModal(null) }}>
        <Dialog.Portal>
          <Dialog.Overlay className="nf-radix-backdrop nf-art-modal-backdrop" />
          <Dialog.Content className="nf-art-modal" aria-label={workArtifactModal?.title || '产物预览'}>
            <div className="nf-art-modal-head">
              <Dialog.Title className="nf-art-modal-title">{workArtifactModal?.title || '产物预览'}</Dialog.Title>
              <span className="nf-art-modal-badge">就地预览 · 保留当前创作页</span>
              <Dialog.Close asChild>
                <button type="button" className="nf-icon-btn" aria-label="关闭预览">
                  <X size={16} />
                </button>
              </Dialog.Close>
            </div>
            <div className="nf-art-modal-body">
              {workArtifactModal && (
                <ErrorBoundary name="产物就地预览">
                  <ArtifactPane
                    tabs={[workArtifactModal]}
                    activeTabId={workArtifactModal.key}
                    onBack={() => setWorkArtifactModal(null)}
                  />
                </ErrorBoundary>
              )}
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
      {previewTarget && (
        <ErrorBoundary name="作品悬浮预览">
          <WorkPreviewPane
            key={JSON.stringify([previewTarget.spaceId, previewTarget.workId])}
            spaceId={previewTarget.spaceId}
            workId={previewTarget.workId}
            title={previewTarget.title}
            spaceName={previewTarget.spaceName}
            onClose={() => setPreviewTarget(null)}
            onCheckoutRevision={handleCheckoutRevision}
          />
        </ErrorBoundary>
      )}
      <NewCreationModal
        open={newCreationOpen}
        onClose={() => setNewCreationOpen(false)}
        onSelectKind={kind => run(() => createWorkPage(kind))}
      />
      <DerivePageModal
        open={deriveModalState.open}
        rootTitle={deriveModalState.rootTitle}
        onClose={() => setDeriveModalState({ open: false, parentWorkId: '', rootTitle: '' })}
        onSubmit={payload => run(() => handleSubmitDerive(payload))}
      />
      <CompleteGroupModal
        open={completeGroupState.open}
        rootTitle={completeGroupState.rootTitle}
        isRevision={completeGroupState.isRevision}
        destName={noe.getDefaultSpace?.()?.name || noe.space?.name || '作品库'}
        pages={completeGroupState.pages}
        onClose={() => setCompleteGroupState({ open: false, rootId: '', rootTitle: '', isRevision: false, pages: [] })}
        onConfirm={keepIds => {
          const { rootId, rootTitle } = completeGroupState
          setCompleteGroupState({ open: false, rootId: '', rootTitle: '', isRevision: false, pages: [] })
          run(() => executeCompleteWork(WORKBENCH_SPACE_ID, rootId, rootTitle, keepIds))
        }}
      />
      <OverlayHost />
    </>
  )
}
