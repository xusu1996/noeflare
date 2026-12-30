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
import { ImageLightbox, openImageLightbox, openMediaLightbox } from './ImageLightbox.jsx'
import { ArtifactPane, classifyArtifact, buildLocalPreviewUrl } from './ArtifactPane.jsx'
import * as Dialog from '@radix-ui/react-dialog'
import { OverlayHost } from './components/OverlayHost.tsx'
import { WorkSessionSheet } from './components/WorkSessionSheet.tsx'
import { PartnerRightDock } from './components/PartnerRightDock.tsx'
import { WorkPreviewPane } from './components/WorkPreviewPane.tsx'
import { LeftPrimaryRail } from './components/LeftPrimaryRail.tsx'
import { RightUtilityRail } from './components/RightUtilityRail.tsx'
import { StudioSidebar } from './components/StudioSidebar.tsx'
import { StudioEmptyDesk } from './components/StudioEmptyDesk.tsx'
import { ReleaseNotesModal } from './components/ReleaseNotesModal.tsx'
import { UpdateInstallingOverlay } from './components/UpdateInstallingOverlay.tsx'
import { normalizeVersionTag } from './workbench/changelog.js'
import { InboxPane } from './components/InboxPane.tsx'
import { PartnersWorkspaceView } from './components/PartnersWorkspaceView.tsx'
import { ExtensionsWorkspaceView } from './components/ExtensionsWorkspaceView.tsx'
import { LayoutGrid, PanelLeft, ChevronRight, ChevronLeft, X, Maximize2, Minimize2 } from 'lucide-react'
import { NewCreationModal } from './components/NewCreationModal.tsx'
import { WorkSpaceOverview, DerivePageModal, CompleteGroupModal } from './components/WorkSpaceOverview.tsx'
import { WORKBENCH_SPACE_ID } from './hearth-tasks.js'
import {
  getFullView, getUIPlugins, getCanvasTabType, getCanvasDrawers
} from './workbench/registry.js'
import {
  useWorkbenchSelector, setActiveWorkId
} from './workbench/store.js'
import { AnimatedColumn } from './motion.js'
import {
  DEFAULT_SIDEBAR,
  DEFAULT_INSPECTOR,
  MIN_INSPECTOR,
  MAX_INSPECTOR,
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
  const noeConnected = useWorkbenchSelector(() => !!noe.connected)
  const hasRealSpace = useWorkbenchSelector(() => !!(noe.connected && noe.space?.id))
  const currentSpaceId = useWorkbenchSelector(() => noe.space?.id || 'local')
  const spaceCount = useWorkbenchSelector(() => noe.spaces?.length || 0)
  const activeAccount = useWorkbenchSelector(() => getActiveAccount(d.prefs))
  const activeAccountId = activeAccount?.id || ''

  const [sidebarOpen, setSidebarOpen] = useState(d.layout?.sidebarOpen !== false)
  // Cold boot lands directly on Coordinator Partner `Susie` full-screen view
  const [mode, setMode] = useState('partner') // 'partner' | 'work' | 'works' | 'corpus' | 'data' | 'roster' | 'extensions' | 'automation'
  const [activePartnerId, setActivePartnerId] = useState('noe')
  const [activePartnerSessionMap, setActivePartnerSessionMap] = useState({})
  const [workArtifactModal, setWorkArtifactModal] = useState(null)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [settingsTab, setSettingsTab] = useState('engines')
  const [releaseNotesOpen, setReleaseNotesOpen] = useState(false)
  const [extensionsTarget, setExtensionsTarget] = useState('connectors')
  const [cmdOpen, setCmdOpen] = useState(false)
  const [pinnedKeys, setPinnedKeys] = useState(loadPinned)

  // Independent Right Floating Inspector Sheet (`inbox` | `browser`)
  const [rightInspectorTab, setRightInspectorTab] = useState('inbox')
  const [rightInspectorOpen, setRightInspectorOpen] = useState(false)
  const [rightInspectorExpanded, setRightInspectorExpanded] = useState(false)

  const [sideW, setSideW] = useState(() => {
    const schema = Number(d.layout?.sideWSchema || 0)
    if (schema >= 2 && Number(d.layout?.sideW) >= 196) return Number(d.layout.sideW)
    return DEFAULT_SIDEBAR
  })
  const [inspectorW, setInspectorW] = useState(() => {
    const saved = Number(d.layout?.inspectorW) || DEFAULT_INSPECTOR
    return Math.max(MIN_INSPECTOR, Math.min(MAX_INSPECTOR, saved))
  })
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

  // Multi-page Creation Space overview (`⊞` outer-frame button), Zen Focus mode & modals
  const [zenMode, setZenMode] = useState(false)
  const zenModeRef = useRef(zenMode)
  zenModeRef.current = zenMode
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

  // Partner 3-column right multi-tab dock (browser + artifact tabs)
  const [partnerTabs, setPartnerTabs] = useState(DEFAULT_PARTNER_TABS)
  const [activePartnerTabKey, setActivePartnerTabKey] = useState('')

  const modeRef = useRef(mode)
  modeRef.current = mode
  const settingsOpenRef = useRef(settingsOpen)
  settingsOpenRef.current = settingsOpen
  const activeWorkRef = useRef(activeWork)
  activeWorkRef.current = activeWork
  const completingWorksRef = useRef(new Set())
  const prevLayoutRef = useRef(null)
  const dragCommitRef = useRef(false)

  const openSettings = useCallback((rawTab = 'general') => {
    const t = typeof rawTab === 'string' && rawTab ? rawTab : 'general'
    // Route migrated domain modules directly to their first-class workspaces (zero orphan modal tabs!)
    if (t === 'partners') {
      setSettingsOpen(false)
      setMode('roster')
      return
    }
    const EXT_ROUTE_MAP = {
      publish: 'publish',
      auto: 'publish',
      im: 'im',
      imbots: 'im',
      plugins: 'connectors',
      connectors: 'connectors',
      skills: 'skills',
      tools: 'tools',
      privacy: 'tools',
      agents: 'tools',
      subagents: 'tools',
    }
    if (EXT_ROUTE_MAP[t]) {
      setSettingsOpen(false)
      setExtensionsTarget(EXT_ROUTE_MAP[t])
      setMode('extensions')
      return
    }
    setSettingsTab(t)
    setSettingsOpen(true)
  }, [])

  const closeSettings = useCallback(() => {
    setSettingsOpen(false)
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

  useEffect(() => { d.remember({ sidebarOpen, sideW, sideWSchema: 2, inspectorW }) }, [sidebarOpen, sideW, inspectorW])

  const layoutStateRef = useRef({})
  layoutStateRef.current = {
    sidebarOpen: sidebarOpen && (mode === 'partner' || mode === 'work'),
    sideW,
  }

  useEffect(() => {
    if (mode !== 'work' && zenMode) setZenMode(false)
  }, [mode, zenMode])

  useLayoutEffect(() => {
    const isPartner = mode === 'partner'
    const isGallery = mode === 'works' || mode === 'corpus' || mode === 'automation' || mode === 'data'
    const isGalleryHub = mode === 'works' || mode === 'corpus' || mode === 'data'
    const isWork = mode === 'work'
    const isHub = mode === 'roster' || mode === 'extensions'
    const isZen = isWork && zenMode && !!activeWork.workId
    const showSidebar = sidebarOpen && (isPartner || isWork) && !isZen
    const isStudioEmpty = isWork && !activeWork.workId

    document.body.classList.toggle('sidebar-closed', !showSidebar)
    document.body.classList.toggle('sidebar-collapsed', !showSidebar)
    const platform = window.noeflareElectron?.platform || 'darwin'
    document.body.classList.toggle('platform-darwin', platform === 'darwin')
    document.body.classList.toggle('platform-win32', platform === 'win32')
    document.body.classList.toggle('mode-gallery', isGallery)
    document.body.classList.toggle('mode-gallery-hub', isGalleryHub)
    document.body.classList.toggle('mode-hub', isHub)
    document.body.classList.toggle('mode-zen', isZen)
    document.body.classList.toggle('mode-settings', false)
    document.body.classList.toggle('mode-chat', isPartner)
    document.body.classList.toggle('mode-partner', isPartner)
    document.body.classList.toggle('mode-work', isWork)
    document.body.classList.toggle('studio-empty', isStudioEmpty)
    document.body.classList.toggle('chat-collapsed', !isPartner)
    document.body.classList.toggle('right-collapsed', !isWork)
    document.body.classList.toggle('inspector-closed', !rightInspectorOpen)
    document.body.dataset.right = isWork ? 'work' : 'none'

    const widths = computeLayoutWidths({
      vw,
      sidebarOpen: showSidebar,
      hasLeftRail: true,
      hasRightRail: true,
      sideW,
    })

    const appEl = $('#app')
    if (appEl) {
      appEl.style.setProperty('--inspector-w', `${Math.max(MIN_INSPECTOR, Math.min(MAX_INSPECTOR, inspectorW))}px`)
    }
    const dragging = document.body.classList.contains('nf-resizing')
    dragCommitRef.current = false
    const notifyResize = () => requestAnimationFrame(() => d.studio?.resize())

    if (dragging) {
      prevLayoutRef.current = { vw, showSidebar, widths }
      return
    }

    applyLayoutCssVars(appEl, widths, { sideW })
    notifyResize()
    prevLayoutRef.current = { vw, showSidebar, widths }
  }, [sidebarOpen, mode, zenMode, activeWork.workId, sideW, inspectorW, vw, rightInspectorOpen, rightInspectorExpanded])

  const onInspectorResizerDown = useCallback(e => {
    if (e.button !== 0) return
    e.preventDefault()
    const el = e.currentTarget
    const appEl = $('#app')
    let latestW = inspectorW
    document.body.classList.add('nf-resizing')
    el.classList.add('sliding')
    try { el.setPointerCapture(e.pointerId) } catch {}

    const onMove = ev => {
      const winW = window.innerWidth || 1360
      // Right rail is 46px + 2px gap
      const raw = Math.round(winW - 48 - ev.clientX)
      const maxAllowed = Math.min(MAX_INSPECTOR, Math.max(MIN_INSPECTOR, Math.floor(winW * 0.48)))
      latestW = Math.max(MIN_INSPECTOR, Math.min(maxAllowed, raw))
      if (appEl) appEl.style.setProperty('--inspector-w', `${latestW}px`)
    }
    const finish = () => {
      el.removeEventListener('pointermove', onMove)
      el.removeEventListener('pointerup', finish)
      el.removeEventListener('pointercancel', finish)
      el.removeEventListener('lostpointercapture', finish)
      el.classList.remove('sliding')
      document.body.classList.remove('nf-resizing')
      setRightInspectorExpanded(false)
      setInspectorW(latestW)
      requestAnimationFrame(() => d.studio?.resize())
    }
    el.addEventListener('pointermove', onMove)
    el.addEventListener('pointerup', finish)
    el.addEventListener('pointercancel', finish)
    el.addEventListener('lostpointercapture', finish)
  }, [inspectorW])

  const hasSideResizer = mode === 'partner' || mode === 'work'

  useEffect(() => {
    if (!hasSideResizer) return
    return createSplitLayoutController({
      getAppEl: () => $('#app'),
      getResizers: () => ({ sideResizer: $('#sideResizer') }),
      getState: () => layoutStateRef.current,
      onCommitWidths(patch, meta) {
        if (meta?.source === 'drag') dragCommitRef.current = true
        if (patch.sideW != null) setSideW(patch.sideW)
      },
      onToggleSidebar: open => setSidebarOpen(!!open),
      onResizeEnd: () => requestAnimationFrame(() => d.studio?.resize()),
    })
  }, [hasSideResizer])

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
    setMode('partner')
  }, [])

  const toggleRightInbox = useCallback(() => {
    setRightInspectorTab('inbox')
    setRightInspectorOpen(v => !(v && rightInspectorTab === 'inbox'))
    setRightInspectorExpanded(false)
  }, [rightInspectorTab])

  const openDockToolTab = useCallback((tool, opts = {}) => {
    if (tool === 'inbox') {
      if (opts.toggle && rightInspectorOpen && rightInspectorTab === 'inbox') {
        setRightInspectorOpen(false)
        setRightInspectorExpanded(false)
        return
      }
      setRightInspectorTab('inbox')
      setRightInspectorOpen(true)
      setRightInspectorExpanded(false)
      return
    }

    const activeDockTab = partnerTabs.find(t => t.key === activePartnerTabKey) || partnerTabs[0] || null
    const matchesCurrent =
      rightInspectorOpen &&
      rightInspectorTab === 'browser' &&
      ((tool === 'browser' && (activeDockTab?.type === 'web' || activeDockTab?.type === 'artifact')) ||
        (tool === 'timeline' && activeDockTab?.type === 'timeline') ||
        (tool === 'files' && activeDockTab?.type === 'files'))

    if (opts.toggle && matchesCurrent) {
      setRightInspectorOpen(false)
      setRightInspectorExpanded(false)
      return
    }

    if (tool === 'timeline') {
      const key = 'tool:timeline'
      setPartnerTabs(prev => (prev.some(t => t.key === key)
        ? prev
        : [...prev, { key, type: 'timeline', title: '时间线' }]))
      setActivePartnerTabKey(key)
    } else if (tool === 'files') {
      const key = 'tool:files'
      setPartnerTabs(prev => (prev.some(t => t.key === key)
        ? prev
        : [...prev, { key, type: 'files', title: '文件' }]))
      setActivePartnerTabKey(key)
    } else {
      const existingWeb = partnerTabs.find(t => t.type === 'web')
      if (existingWeb) {
        setActivePartnerTabKey(existingWeb.key)
      } else {
        const key = 'web:new-' + Math.random().toString(36).slice(2, 6)
        setPartnerTabs(prev => [...prev, { key, type: 'web', title: '新标签页', url: '' }])
        setActivePartnerTabKey(key)
      }
    }
    setRightInspectorTab('browser')
    setRightInspectorOpen(true)
    setRightInspectorExpanded(false)
  }, [rightInspectorOpen, rightInspectorTab, partnerTabs, activePartnerTabKey])

  const selectRightRailTab = useCallback(tab => {
    openDockToolTab(tab, { toggle: true })
  }, [openDockToolTab])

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
    if (modeRef.current === 'work') return
    openDockToolTab('timeline', { toggle: false })
  }, [openDockToolTab])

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
    const onOpenRightTool = e => {
      const tool = e?.detail?.tool
      if (!tool) return
      openDockToolTab(tool, { toggle: false })
    }
    const onOpenExtensions = e => {
      const target = e?.detail?.target || 'connectors'
      setExtensionsTarget(target)
      setMode('extensions')
    }
    window.addEventListener('swarm-dock-auto-open', onAutoOpenSwarm)
    window.addEventListener('open-swarm-dock', onOpenSwarm)
    window.addEventListener('open-right-tool', onOpenRightTool)
    window.addEventListener('open-extensions', onOpenExtensions)
    return () => {
      window.removeEventListener('swarm-dock-auto-open', onAutoOpenSwarm)
      window.removeEventListener('open-swarm-dock', onOpenSwarm)
      window.removeEventListener('open-right-tool', onOpenRightTool)
      window.removeEventListener('open-extensions', onOpenExtensions)
    }
  }, [openSwarmTab, openDockToolTab])

  const openNewBrowserTab = useCallback((url = '', title = '') => {
    const rawUrl = String(url || '').trim()
    const normUrl = u => { try { return new URL(u).href } catch { return String(u || '').trim() } }
    const target = rawUrl ? normUrl(rawUrl) : ''
    setPartnerTabs(prev => {
      if (target) {
        const existing = prev.find(t => t.type === 'web' && t.url && normUrl(t.url) === target)
        if (existing) { setActivePartnerTabKey(existing.key); return prev }
      }
      const id = 'web:' + Math.random().toString(36).slice(2, 8)
      let label = title
      if (!label) {
        if (!target) label = '新标签页'
        else { try { label = new URL(target).hostname.replace(/^www\./, '') } catch { label = '网页' } }
      }
      setActivePartnerTabKey(id)
      return [...prev, { key: id, type: 'web', url: target, title: label }]
    })
    setRightInspectorTab('browser')
    setRightInspectorOpen(true)
  }, [])

  const closePartnerTab = useCallback(key => {
    setPartnerTabs(prev => {
      const next = prev.filter(t => t.key !== key)
      setActivePartnerTabKey(cur => (cur === key ? (next[next.length - 1]?.key || '') : cur))
      if (!next.length) {
        setRightInspectorOpen(false)
        setRightInspectorExpanded(false)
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
      if (kind === 'image' || kind === 'video' || kind === 'audio') {
        openMediaLightbox([{ url: previewUrl, name: label, kind, source: '创作产物预览', localPath }], 0)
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
    setRightInspectorTab('browser')
    setRightInspectorOpen(true)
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
    settingsOpenRef,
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
    onToggleSidebarFlow: toggleRightInbox,
    onToggleOverview: toggleOverview,
    onCycleOverview: cycleOverviewFocus,
    onConfirmOverview: confirmOverviewFocus,
    onCloseOverview: () => closeOverviewWithFlip(null),
    overviewOpenRef,
    zenModeRef,
    onToggleZen: () => setZenMode(v => !v),
    onExitZen: () => setZenMode(false),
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

  const handleDiscardDraft = useCallback(localWorkId => {
    if (!localWorkId) return
    d.discardDraft?.(localWorkId)
    setOverviewOpen(false)
    setZenMode(false)
    setActiveWork({ spaceId: WORKBENCH_SPACE_ID, workId: '', title: '未命名文稿' })
    setActiveBoundSessionId(null)
    setSessionSheetOpen(false)
    setCorpusOpen(false)
    toast('已删除空白草稿')
  }, [])

  // Auto-show Release Notes modal once after a real version upgrade
  const releaseCheckedRef = useRef(false)
  const liveUpdateVer = useWorkbenchSelector(() => d.updateState?.currentVersion || d.appInfo?.version || '')
  useEffect(() => {
    if (releaseCheckedRef.current || !liveUpdateVer) return
    releaseCheckedRef.current = true
    const curVer = normalizeVersionTag(liveUpdateVer)
    if (!curVer) return
    const lastSeen = normalizeVersionTag(d.prefs?.lastSeenReleaseVersion)
    if (!lastSeen) {
      Object.assign(d.prefs, { lastSeenReleaseVersion: curVer })
      d.call('preferences', { ...d.prefs }).catch(() => {})
      return
    }
    if (lastSeen !== curVer && d.prefs?.showReleaseNotesOnUpgrade !== false) {
      setReleaseNotesOpen(true)
    }
  }, [liveUpdateVer])

  const handleStartFromCorpus = useCallback(async corpusItem => {
    const w = await createWorkPage('article')
    if (!w) return
    setCorpusOpen(true)
    if (corpusItem?.text) {
      requestAnimationFrame(() => {
        try {
          if (typeof d.studio?.insertQuote === 'function') {
            d.studio.insertQuote(corpusItem)
          }
        } catch {}
      })
      toast('已从该语料点火新建草稿，右侧已展开语料匣')
    }
  }, [createWorkPage])

  const needAccount = !activeAccountId
  const [defaultSpaceError, setDefaultSpaceError] = useState('')
  const defaultSpaceInitRef = useRef(false)
  const appMountedRef = useRef(true)

  useEffect(() => {
    appMountedRef.current = true
    return () => { appMountedRef.current = false }
  }, [])

  useEffect(() => {
    const isSmoke = typeof location !== 'undefined' && location.search.includes('smoke=1')
    if (isSmoke || needAccount || !noeConnected) return
    if (hasRealSpace || spaceCount > 0) {
      defaultSpaceInitRef.current = false
      setDefaultSpaceError('')
      return
    }
    if (defaultSpaceInitRef.current) return
    defaultSpaceInitRef.current = true
    ;(async () => {
      try {
        const def = await noe.ensureDefaultSpace?.()
        if (!appMountedRef.current) return
        if (def?.id) {
          await noe.selectSpace?.(def.id)
          if (appMountedRef.current) setDefaultSpaceError('')
        } else {
          setDefaultSpaceError('无法自动初始化默认作品库目录（文稿/Susie），请检查磁盘访问权限或手动选择文件夹。')
        }
      } catch (e) {
        if (appMountedRef.current) {
          setDefaultSpaceError(e?.message || '无法自动初始化默认作品库目录（文稿/Susie），请检查磁盘访问权限或手动选择文件夹。')
        }
      }
    })()
  }, [needAccount, noeConnected, hasRealSpace, spaceCount])

  const needWorkspaceFallback = !needAccount && noeConnected && hasRealSpace === false && spaceCount === 0 && !!defaultSpaceError
  const showFloatComposer = mode === 'work' && !!activeWork.workId && !overviewOpen && !zenMode && !sessionSheetOpen && !floatBarHidden

  const galleryContent = (() => {
    const fv = getFullView(mode)
    if (!fv) return null
    const ViewComp = fv.component
    if (mode === 'works' || mode === 'corpus') {
      return (
        <ErrorBoundary name="作品库与原料库">
          <ViewComp
            mode={mode}
            sidebarOpen={sidebarOpen}
            sidebarWidth={sideW}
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
        <ViewComp
          sidebarOpen={sidebarOpen}
          sidebarWidth={sideW}
          onToggleSidebar={() => setSidebarOpen(v => !v)}
        />
      </ErrorBoundary>
    )
  })()

  const inboxActionableCount = useWorkbenchSelector(() => noe.inbox?.counts?.totalActionable || 0)

  useEffect(() => {
    const onOpenNewCreationEvt = () => setNewCreationOpen(true)
    const onOpenWorkPreviewEvt = e => {
      const det = e?.detail || {}
      const wid = det.workId || det.id
      if (!wid) return
      openPreviewWork(det.spaceId || '', wid, det.title || det.workTitle || '未命名作品', det.spaceName || '')
    }
    const onFilterSeriesEvt = () => {
      setWorksSpaceFilter('')
      if (modeRef.current !== 'works') {
        setMode('works')
      }
    }
    window.addEventListener('open-new-creation', onOpenNewCreationEvt)
    window.addEventListener('susie-open-work-preview', onOpenWorkPreviewEvt)
    window.addEventListener('susie-filter-series', onFilterSeriesEvt)
    return () => {
      window.removeEventListener('open-new-creation', onOpenNewCreationEvt)
      window.removeEventListener('susie-open-work-preview', onOpenWorkPreviewEvt)
      window.removeEventListener('susie-filter-series', onFilterSeriesEvt)
    }
  }, [openPreviewWork])

  return (
    <>
      <div id="app">
        <LeftPrimaryRail
          mode={mode}
          sidebarOpen={sidebarOpen}
          onSelectMode={nextMode => setMode(nextMode)}
          onToggleSidebar={() => setSidebarOpen(v => !v)}
          onOpenSettings={openSettings}
          onOpenReleaseNotes={() => setReleaseNotesOpen(true)}
        />

        {mode === 'roster' && (
          <ErrorBoundary name="伙伴管理">
            <PartnersWorkspaceView
              sidebarOpen={sidebarOpen}
              sidebarWidth={sideW}
              onToggleSidebar={() => setSidebarOpen(v => !v)}
              onChatWithPartner={(pid, sessId) => openPartner(pid, sessId)}
              onOpenEngineSettings={() => openSettings('engines')}
              onNavigateExtensions={target => {
                setExtensionsTarget(target || 'publish')
                setMode('extensions')
              }}
            />
          </ErrorBoundary>
        )}
        {mode === 'extensions' && (
          <ErrorBoundary name="插件与技能">
            <ExtensionsWorkspaceView
              sidebarOpen={sidebarOpen}
              sidebarWidth={sideW}
              onToggleSidebar={() => setSidebarOpen(v => !v)}
              initialTarget={extensionsTarget}
            />
          </ErrorBoundary>
        )}

        {/* Always keep main shell & EditorStudioPane mounted so TipTap DOM bindings never break across hub switches.
            Keep `open={sidebarOpen}` independent of `mode` (CSS hides `#sidebarHost` in hub/gallery/zen modes)
            so switching between modules while `sidebarOpen === true` never replays an unwanted open-from-0 animation. */}
        <AnimatedColumn
          id="sidebarHost"
          open={sidebarOpen}
          width={sideW}
          side="left"
          ariaLabel={mode === 'work' ? '创作台案头列表' : '对话与伙伴导航'}
          onFinish={() => d.studio?.resize()}
        >
          {mode === 'partner' && (
            <ErrorBoundary name="对话侧边栏">
              <Sidebar
                mode={mode}
                onToggleSidebar={() => setSidebarOpen(v => !v)}
                onOpenSettings={openSettings}
                onOpenRoster={() => setMode('roster')}
                activePartnerId={activePartnerId}
                activePartnerSessionId={activePartnerSessionMap[activePartnerId] || ''}
                onSelectPartner={selectPartner}
                onOpenPartner={openPartner}
                onSelectPartnerSession={selectPartnerSession}
              />
            </ErrorBoundary>
          )}
          {mode === 'work' && (
            <ErrorBoundary name="创作台案头栏">
              <StudioSidebar
                mode={mode}
                sidebarOpen={sidebarOpen}
                onToggleSidebar={() => setSidebarOpen(v => !v)}
                activeWorkId={activeWork.workId}
                activeDraft={{
                  spaceId: activeWork.spaceId,
                  workId: activeWork.workId,
                  title: activeWork.title,
                  kind: currentDraftKind,
                }}
                onOpenWork={(sid, wid, title) => openWorkPage(sid, wid, title)}
                onPreviewWork={(sid, wid, title, spaceName) => openPreviewWork(sid, wid, title, spaceName)}
                onOpenWorksGallery={openWorksGallery}
                onOpenNewCreation={openNewCreation}
                onDiscardDraft={handleDiscardDraft}
                onCompleteWork={(sid, wid, title) => run(() => handleCompleteWork(sid, wid, title))}
                onCheckoutRevision={(sid, wid, title) => run(() => handleCheckoutRevision(sid, wid, title))}
                onOpenDerive={(pid, title) => openDeriveModal(pid, title)}
                onDeleteChildPage={page => run(() => handleDeleteChildPage(page))}
                onPromoteChildPage={(cid, rid, title) => run(() => handlePromoteChildPage(cid, rid, title))}
              />
            </ErrorBoundary>
          )}
        </AnimatedColumn>
        <div id="sideResizer" className="col-resizer" role="separator" aria-orientation="vertical" aria-label="调整侧边栏宽度" tabIndex={0} />

        <div id="mainArea">
              <div id="stageBody">
                <section id="gallerySlot" aria-label="作品库、原料库、数据与自动化">
                  {galleryContent}
                </section>

                {/* Partner Conversation View */}
                <section id="centerHost" aria-label="伙伴对话舞台">
                  <ErrorBoundary name="伙伴对话区">
                    <NoeCenter
                      sidebarOpen={sidebarOpen}
                      onToggleSidebar={() => setSidebarOpen(v => !v)}
                      partnerId={activePartnerId}
                      sessionId={activePartnerSessionMap[activePartnerId] || ''}
                      onSelectPartnerSession={selectPartnerSession}
                      isActiveView={mode === 'partner'}
                      partnerPanelOpen={rightInspectorOpen}
                      partnerTabCount={partnerTabs.length}
                      onOpenSwarmPanel={openSwarmTab}
                      onTogglePartnerPanel={() => selectRightRailTab('browser')}
                    />
                  </ErrorBoundary>
                </section>

                {/* Focused Creation Studio */}
                <section id="rightArea" aria-label="专注创作台">
                  {mode === 'work' && !!activeWork.workId && (
                    <div className="nf-work-topbar">
                      <div className="nf-work-topbar-left">
                        {!sidebarOpen && !zenMode && (
                          <button
                            type="button"
                            className="nf-icon-btn"
                            title="展开案头栏"
                            aria-label="展开案头栏"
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
                          <LayoutGrid size={16} />
                          {activeGroupInfo.pages.length > 1 && (
                            <em className="nf-work-grid-cnt">{activeGroupInfo.pages.length}</em>
                          )}
                        </button>
                        <button
                          type="button"
                          className={'nf-work-focus-btn' + (zenMode ? ' on' : '')}
                          title={zenMode ? '退出专注模式 (Esc / ⇧⌘F)' : '进入专注模式 (⇧⌘F)'}
                          aria-label={zenMode ? '退出专注模式' : '专注模式'}
                          aria-pressed={zenMode}
                          onClick={() => setZenMode(v => !v)}
                        >
                          {zenMode ? <Minimize2 size={15.5} /> : <Maximize2 size={15.5} />}
                        </button>
                      </div>
                    </div>
                  )}
                  <div id="rightBody">
                    {mode === 'work' && !activeWork.workId && (
                      <ErrorBoundary name="创作台首页">
                        <StudioEmptyDesk
                          sidebarOpen={sidebarOpen}
                          onOpenSidebar={() => setSidebarOpen(true)}
                          onCreateKind={kind => run(() => createWorkPage(kind))}
                          onOpenWork={(sid, wid, title) => openWorkPage(sid, wid, title)}
                          onStartFromCorpus={q => run(() => handleStartFromCorpus(q))}
                        />
                      </ErrorBoundary>
                    )}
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
                    <section id="artifactSlot" aria-label="文件与产物预览" />
                  </div>
                </section>
              </div>
            </div>

        {rightInspectorOpen && (
          <div
            id="rightInspectorResizer"
            role="separator"
            aria-orientation="vertical"
            aria-label="调整右侧抽屉宽度"
            onPointerDown={onInspectorResizerDown}
            onDoubleClick={() => { setRightInspectorExpanded(false); setInspectorW(DEFAULT_INSPECTOR) }}
          />
        )}
        {(() => {
          const activePartnerObj = (noe.partners || []).find(p => p.id === activePartnerId) || { id: activePartnerId, name: 'Susie', spaceId: `partner:${activePartnerId}` }
          const activePartnerSpace = activePartnerObj.spaceId || `partner:${activePartnerId}`
          const partnerSessList = noe.partnerSessionsByPartner?.[activePartnerId] || []
          const activePartnerSess = activePartnerSessionMap[activePartnerId] || activePartnerObj.activeSessionId || partnerSessList[0]?.id || ''
          const activeSwarm = getSessionSwarmState(activePartnerSpace, activePartnerSess)
          const timelineTasks = activeSwarm?.tasks || []
          const timelineRunning = activeSwarm?.status === 'running' || timelineTasks.some(t => t.status === 'running')
          const activeDockTab = partnerTabs.find(t => t.key === activePartnerTabKey) || partnerTabs[0] || null
          const railActiveTool = rightInspectorTab === 'inbox'
            ? 'inbox'
            : activeDockTab?.type === 'timeline'
              ? 'timeline'
              : activeDockTab?.type === 'files'
                ? 'files'
                : 'browser'
          const webTabCount = partnerTabs.filter(t => t.type === 'web' || t.type === 'artifact').length
          const inspectorTitle = rightInspectorTab === 'inbox' ? '收件箱' : '右侧工具工作台'
          return (
            <>
              <AnimatedColumn
                id="rightInspectorSheet"
                open={rightInspectorOpen}
                width={rightInspectorExpanded ? Math.min(560, Math.round(vw * 0.48)) : inspectorW}
                side="right"
                unmountOnClose
                className={rightInspectorExpanded ? 'is-expanded' : ''}
                ariaLabel={inspectorTitle}
                onFinish={() => d.studio?.resize()}
              >
                <ErrorBoundary name={inspectorTitle}>
                  {rightInspectorTab === 'inbox' ? (
                    <InboxPane
                      expanded={rightInspectorExpanded}
                      onToggleExpand={() => setRightInspectorExpanded(v => !v)}
                      onClose={() => { setRightInspectorOpen(false); setRightInspectorExpanded(false) }}
                      onOpenWork={(sid, wid, title) => openWorkPage(sid, wid, title)}
                      onOpenPartnerSession={(pid, sessId) => selectPartnerSession(pid, sessId || '')}
                      onNewCreation={() => openNewCreation()}
                      onOpenInboxSettings={() => openSettings('inbox')}
                    />
                  ) : (
                    <PartnerRightDock
                      tabs={partnerTabs}
                      activeTabKey={activePartnerTabKey}
                      spaceId={activePartnerSpace}
                      sessionId={activePartnerSess}
                      partnerName={activePartnerObj.name || 'Susie'}
                      expanded={rightInspectorExpanded}
                      onSelectTab={setActivePartnerTabKey}
                      onCloseTab={closePartnerTab}
                      onAddBrowserTab={openNewBrowserTab}
                      onOpenToolTab={tool => openDockToolTab(tool, { toggle: false })}
                      onUpdateTab={updatePartnerTab}
                      onToggleExpand={() => setRightInspectorExpanded(v => !v)}
                      onClosePanel={() => { setRightInspectorOpen(false); setRightInspectorExpanded(false) }}
                    />
                  )}
                </ErrorBoundary>
              </AnimatedColumn>

              <RightUtilityRail
                open={rightInspectorOpen}
                activeTab={railActiveTool}
                inboxActionableCount={inboxActionableCount}
                browserTabCount={webTabCount}
                timelineTaskCount={timelineTasks.length}
                timelineRunning={timelineRunning}
                onSelectTab={selectRightRailTab}
              />
            </>
          )
        })()}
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
        {settingsOpen && (
          <ErrorBoundary name="设置">
            <SettingsView
              initialTab={settingsTab}
              onClose={closeSettings}
              onOpenReleaseNotes={() => setReleaseNotesOpen(true)}
            />
          </ErrorBoundary>
        )}

        <ErrorBoundary name="更新公告">
          <ReleaseNotesModal
            open={releaseNotesOpen}
            onOpenChange={setReleaseNotesOpen}
          />
        </ErrorBoundary>

        <UpdateInstallingOverlay />

        <ErrorBoundary name="命令面板">
          <CommandPalette open={cmdOpen} onClose={() => setCmdOpen(false)} onExecute={handleExecuteCommand} />
        </ErrorBoundary>

        {(needAccount || needWorkspaceFallback) && (
          <ErrorBoundary name="新手引导与登录">
            <OnboardingGate
              step={needAccount ? 'account' : 'workspace-error'}
              account={activeAccount}
              workspaceError={defaultSpaceError}
              onWorkspaceMounted={() => {
                setDefaultSpaceError('')
                defaultSpaceInitRef.current = false
                openPartner('noe')
              }}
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
