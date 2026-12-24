import React, { useState, useEffect, useLayoutEffect, useCallback, useMemo, useRef } from 'react'
import { createPortal } from 'react-dom'
import { desk as d } from './main.js'
import { noe } from './hearth.js'
import { $, run, dialog, toast } from './ui.js'
import './plugins/index.js'
import { ErrorBoundary } from './Primitives.jsx'
import { Sidebar } from './Sidebar.jsx'
import { CanvasHeader } from './CanvasHeader.jsx'
import { NoeCenter } from './NoeCenter.jsx'
import { SpaceFloatComposer } from './SpaceFloatComposer.jsx'
import { SettingsView } from './SettingsModal.jsx'
import { BrowserPane } from './BrowserPane.jsx'
import { NewTabPanel } from './NewTabPanel.jsx'
import { OnboardingGate, getActiveAccount } from './OnboardingGate.jsx'
import { getFullView } from './workbench/registry.js'
import {
  DEFAULT_SIDEBAR,
  DEFAULT_CHAT,
  DEFAULT_CORPUS,
  computeLayoutWidths,
  applyLayoutCssVars,
  createSplitLayoutController
} from './workbench/layout-engine.js'
import { fork as forkSession, group, create as createSession, record, send as sendChat, update as updateHub } from './noe-store.js'
import {
  loadPinned,
  savePinned,
  readWorkspaceWorkbench,
  saveWorkspaceWorkbench,
  buildArticleTabMenu,
  buildSessionHeaderMenu
} from './workbench-state.js'

const useForceTick = () => {
  const [, setTick] = useState(0)
  useEffect(() => {
    const bump = () => setTick(t => t + 1)
    window.addEventListener('workspace', bump)
    return () => window.removeEventListener('workspace', bump)
  }, [])
}

export function AppShell() {
  useForceTick()
  const [sidebarOpen, setSidebarOpen] = useState(d.layout?.sidebarOpen !== false)
  const [mode, setMode] = useState('chat') // 'chat' | 'works' | 'corpus' | 'atlas' | 'settings'
  const [settingsTab, setSettingsTab] = useState('general')
  const [pinnedKeys, setPinnedKeys] = useState(loadPinned)

  const [sideW, setSideW] = useState(d.layout?.sideW || DEFAULT_SIDEBAR)
  const [chatW, setChatW] = useState(d.layout?.chatW || DEFAULT_CHAT)
  const [corpusW, setCorpusW] = useState(d.layout?.corpusW || DEFAULT_CORPUS)
  const [vw, setVw] = useState(typeof window !== 'undefined' ? window.innerWidth : 1360)

  // Unified Per-Workspace Workbench Surface (4 independent columns: Sidebar | Chat | Right Canvas | Corpus)
  const [tabs, setTabs] = useState([])
  const [activeKey, setActiveKey] = useState('')
  const [rightPaneOpen, setRightPaneOpen] = useState(false)
  const [chatOpen, setChatOpen] = useState(true)
  const [corpusOpen, setCorpusOpen] = useState(false)
  const [floatMode, setFloatMode] = useState('floating')
  const [lastWorkId, setLastWorkId] = useState('')

  const [activeThreadTitle, setActiveThreadTitle] = useState('新会话')
  const [activeSessionObj, setActiveSessionObj] = useState(null)

  const currentSpaceId = noe.space?.id || 'local'
  const hydratedSpaceRef = useRef('')
  const isColdBootRef = useRef(true)
  const prevNonSettingsModeRef = useRef('chat')
  const modeRef = useRef(mode)
  modeRef.current = mode

  const wbStateRef = useRef({})
  wbStateRef.current = { tabs, activeKey, rightOpen: rightPaneOpen, chatOpen, corpusOpen, floatMode, lastWorkId }

  const openSettings = useCallback((tab = 'general') => {
    if (modeRef.current !== 'settings') prevNonSettingsModeRef.current = modeRef.current
    setSettingsTab(typeof tab === 'string' ? tab : 'general')
    setMode('settings')
  }, [])

  const closeSettings = useCallback(() => {
    setMode(prevNonSettingsModeRef.current || 'chat')
  }, [])

  const togglePin = useCallback((sid, sessionId) => {
    const k = `${sid}:${sessionId}`
    setPinnedKeys(prev => {
      const next = prev.includes(k) ? prev.filter(x => x !== k) : [k, ...prev]
      savePinned(next)
      return next
    })
  }, [])

  const isChatMode = mode === 'chat'
  const activeTab = tabs.find(t => t.key === activeKey) || null
  const isWorkActive = activeTab?.type === 'work'
  const rightOpen = isChatMode && rightPaneOpen && tabs.length > 0
  // At least one of Chat or Right Canvas stays visible in chat mode
  const effectiveChatOpen = chatOpen || !rightOpen
  const corpusVisible = rightOpen && corpusOpen && isWorkActive
  const rightView = activeTab?.type || 'none'
  const articleTabs = useMemo(() => tabs.filter(t => t.type === 'work'), [tabs])
  const browserTabs = useMemo(() => tabs.filter(t => t.type === 'web').map(t => ({ id: t.key, url: t.url, title: t.title })), [tabs])
  const activeBrowserId = activeTab?.type === 'web' ? activeTab.key : null
  const openWorkIds = useMemo(() => articleTabs.map(t => t.workId).filter(Boolean), [articleTabs])

  const targetArticleTab = useMemo(() => {
    if (isWorkActive) return activeTab
    if (lastWorkId) {
      const hit = articleTabs.find(t => t.workId === lastWorkId)
      if (hit) return hit
    }
    return articleTabs[0] || null
  }, [isWorkActive, activeTab, lastWorkId, articleTabs])

  useEffect(() => {
    const onResize = () => setVw(window.innerWidth || 1360)
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])

  const hasRealSpace = !!(noe.connected && noe.space?.id)

  // Hydrate unified workspace workbench once per REAL mounted space.
  // Guarding with hasRealSpace prevents Render 1 ('local' placeholder before Hearth connects)
  // from prematurely consuming isColdBootRef. On cold boot, always land on centered Home while preserving saved tabs.
  useEffect(() => {
    if (!hasRealSpace) return
    if (hydratedSpaceRef.current === currentSpaceId) return
    hydratedSpaceRef.current = currentSpaceId
    const saved = readWorkspaceWorkbench(currentSpaceId)
    setTabs(saved.tabs || [])
    setActiveKey(saved.activeKey || '')
    if (isColdBootRef.current) {
      isColdBootRef.current = false
      setRightPaneOpen(false)
      setChatOpen(true)
    } else {
      setRightPaneOpen(!!saved.rightOpen && (saved.tabs || []).length > 0)
      setChatOpen(saved.chatOpen !== false)
    }
    setCorpusOpen(!!saved.corpusOpen)
    setFloatMode(saved.floatMode === 'bubble' ? 'bubble' : 'floating')
    setLastWorkId(saved.lastWorkId || '')
  }, [hasRealSpace, currentSpaceId])

  useEffect(() => {
    if (!hasRealSpace || hydratedSpaceRef.current !== currentSpaceId) return
    saveWorkspaceWorkbench(currentSpaceId, {
      tabs, activeKey, rightOpen: rightPaneOpen, chatOpen, corpusOpen, floatMode, lastWorkId
    })
  }, [hasRealSpace, currentSpaceId, tabs, activeKey, rightPaneOpen, chatOpen, corpusOpen, floatMode, lastWorkId])

  useEffect(() => {
    noe.activeArticleId = targetArticleTab?.workId || null
  }, [targetArticleTab])

  const lastLoadedWorkRef = useRef('')
  useEffect(() => {
    if (!rightOpen || !isWorkActive || !activeTab?.workId) return
    const sig = `${activeTab.spaceId || currentSpaceId}:${activeTab.workId}`
    if (lastLoadedWorkRef.current === sig && d.current?.hlink?.id === activeTab.workId) return
    lastLoadedWorkRef.current = sig
    if (noe.connected && !String(activeTab.workId).startsWith('local:')) {
      if (d.current?.hlink?.id !== activeTab.workId) {
        noe.openWork(activeTab.workId, activeTab.spaceId || currentSpaceId).catch(() => {})
      }
    } else {
      const localWork = d.db?.works?.find(w => w.id === activeTab.workId || w.hlink?.id === activeTab.workId)
      if (localWork && d.current !== localWork) d.openBound(localWork)
    }
  }, [rightOpen, isWorkActive, activeTab?.workId, activeTab?.spaceId, currentSpaceId])

  useEffect(() => {
    if (isWorkActive && activeTab?.workId && activeTab.workId !== lastWorkId) {
      setLastWorkId(activeTab.workId)
    }
  }, [isWorkActive, activeTab?.workId, lastWorkId])

  useEffect(() => {
    d.remember({ sidebarOpen, sideW, chatW, corpusW })
  }, [sidebarOpen, sideW, chatW, corpusW])

  const layoutStateRef = useRef({})
  layoutStateRef.current = {
    sidebarOpen,
    isChatMode,
    chatOpen: effectiveChatOpen,
    rightOpen,
    isWorkActive,
    corpusVisible,
    sideW,
    chatW,
    corpusW,
  }

  useLayoutEffect(() => {
    const isGallery = mode === 'works' || mode === 'corpus' || mode === 'atlas'
    const isSettings = mode === 'settings'
    document.body.classList.toggle('sidebar-closed', !sidebarOpen)
    document.body.classList.toggle('sidebar-collapsed', !sidebarOpen && !isSettings)
    const platform = window.noeflareElectron?.platform || 'darwin'
    document.body.classList.toggle('platform-darwin', platform === 'darwin')
    document.body.classList.toggle('platform-win32', platform === 'win32')
    document.body.classList.toggle('mode-gallery', isGallery)
    document.body.classList.toggle('mode-settings', isSettings)
    document.body.classList.toggle('mode-chat', isChatMode)
    document.body.classList.toggle('chat-collapsed', isChatMode && rightOpen && !effectiveChatOpen)
    document.body.classList.toggle('right-collapsed', isChatMode && !rightOpen)
    document.body.classList.toggle('corpus-open', corpusVisible)
    document.body.dataset.right = rightView

    const widths = computeLayoutWidths({
      vw,
      sidebarOpen: sidebarOpen && !isSettings,
      isChatMode,
      chatOpen: effectiveChatOpen,
      rightOpen,
      isWorkActive,
      corpusVisible,
      sideW,
      chatW,
      corpusW,
    })
    applyLayoutCssVars($('#app'), widths, { sideW, chatW, corpusW })
    requestAnimationFrame(() => d.studio?.resize())
  }, [sidebarOpen, mode, isChatMode, effectiveChatOpen, rightOpen, corpusVisible, rightView, isWorkActive, sideW, chatW, corpusW, vw])

  useEffect(() => {
    return createSplitLayoutController({
      getAppEl: () => $('#app'),
      getStageEl: () => $('#stageBody'),
      getRightBodyEl: () => $('#rightBody'),
      getResizers: () => ({
        sideResizer: $('#sideResizer'),
        chatResizer: $('#chatResizer'),
        corpusResizer: $('#corpusResizer'),
      }),
      getState: () => layoutStateRef.current,
      onCommitWidths(patch) {
        if (patch.sideW != null) setSideW(patch.sideW)
        if (patch.chatW != null) setChatW(patch.chatW)
        if (patch.corpusW != null) setCorpusW(patch.corpusW)
      },
      onToggleSidebar: open => setSidebarOpen(!!open),
      onCollapseChat: () => setChatOpen(false),
      onExpandChat: () => setChatOpen(true),
      onCollapseRightPane: () => setRightPaneOpen(false),
      onExpandRightPane: () => {
        if (wbStateRef.current.tabs.length > 0) setRightPaneOpen(true)
        else {
          const key = 'newtab'
          setTabs([{ key, type: 'newtab', title: '新标签页', tool: '' }])
          setActiveKey(key)
          setRightPaneOpen(true)
        }
      },
      onCollapseCorpus: () => setCorpusOpen(false),
      onExpandCorpus: () => setCorpusOpen(true),
      onResizeEnd: () => requestAnimationFrame(() => d.studio?.resize()),
    })
  }, [])

  const openArticleTab = useCallback((workId, title = '未命名文章', spaceId = noe.space?.id, opts = {}) => {
    if (!workId) return
    const key = 'work:' + workId
    setTabs(prev => {
      const exists = prev.find(t => t.key === key)
      if (exists) return prev.map(t => t.key === key ? { ...t, title: title || t.title } : t)
      return [...prev.filter(t => t.type !== 'newtab'), { key, type: 'work', workId, spaceId, title: title || '未命名文章' }]
    })
    setActiveKey(key)
    setRightPaneOpen(true)
    setLastWorkId(workId)
    if (opts.openCorpus !== undefined) setCorpusOpen(opts.openCorpus)
    if (opts.chatOpen !== undefined) setChatOpen(opts.chatOpen)
    setMode('chat')
    lastLoadedWorkRef.current = `${spaceId}:${workId}`
    if (opts.skipOpenWork !== true && noe.connected && !String(workId).startsWith('local:')) {
      noe.openWork(workId, spaceId).catch(() => {})
    }
  }, [])

  const createArticleTab = useCallback(async (kind = 'article', opts = {}) => {
    if (noe.connected) {
      const w = await noe.createWork('', '', kind)
      if (w?.hlink?.id) {
        openArticleTab(w.hlink.id, w.title || (kind === 'script' ? '未命名脚本' : '未命名文章'), w.hlink.spaceId, { skipOpenWork: true, ...opts })
      }
      return w
    }
    d.create(kind)
    const localDoc = d.current
    if (localDoc?.id) {
      openArticleTab(localDoc.id, localDoc.title || '未命名文章', noe.space?.id || 'local', { skipOpenWork: true, ...opts })
    }
    return localDoc
  }, [openArticleTab])

  const openNewTabLauncher = useCallback((tool = '') => {
    const key = 'newtab'
    setTabs(prev => {
      const has = prev.some(t => t.key === key)
      if (has) return prev.map(t => t.key === key ? { ...t, tool } : t)
      return [...prev, { key, type: 'newtab', title: '新标签页', tool }]
    })
    setActiveKey(key)
    setRightPaneOpen(true)
    setMode('chat')
  }, [])

  const openNewBrowserTab = useCallback((url = 'https://www.bing.com', title = '') => {
    const id = 'web:' + Math.random().toString(36).slice(2, 8)
    let label = title
    if (!label) { try { label = new URL(url).hostname.replace(/^www\./, '') } catch { label = '网页' } }
    setTabs(prev => [
      ...prev.filter(t => t.type !== 'newtab'),
      { key: id, type: 'web', url, title: label }
    ])
    setActiveKey(id)
    setRightPaneOpen(true)
    setMode('chat')
  }, [])

  const closeTab = useCallback(key => {
    setTabs(prev => {
      const next = prev.filter(t => t.key !== key)
      if (wbStateRef.current.activeKey === key) {
        const last = next[next.length - 1]
        setActiveKey(last?.key || '')
        if (!last) {
          setRightPaneOpen(false)
          setCorpusOpen(false)
          setChatOpen(true)
        }
      }
      return next
    })
  }, [])

  const updateBrowserTab = useCallback((id, patch) => {
    setTabs(prev => prev.map(t => t.key === id ? { ...t, ...patch } : t))
  }, [])

  const goHome = useCallback(() => {
    setMode('chat')
    setChatOpen(true)
    setRightPaneOpen(false)
    noe.goHome()
    window.dispatchEvent(new CustomEvent('focus-composer', { detail: { pulse: true } }))
  }, [])

  const createNewSession = useCallback(async (targetSpaceId) => {
    const sid = targetSpaceId || noe.space?.id || noe.spaces?.[0]?.id
    if (!noe.connected || !sid) {
      goHome()
      return null
    }
    if (sid !== noe.space?.id) {
      await noe.selectSpace(sid)
    }
    window.dispatchEvent(new CustomEvent('expand-workspace', { detail: { spaceId: sid } }))
    const g = group(sid, null)
    const r = await createSession(g, '新会话')
    noe.idea = r.id
    await noe.refreshSessions(sid)
    setMode('chat')
    setChatOpen(true)
    setRightPaneOpen(false)
    window.dispatchEvent(new CustomEvent('focus-composer', { detail: { pulse: true } }))
    return r
  }, [goHome])

  const openSession = useCallback((sid, sessionId) => run(async () => {
    setMode('chat')
    setChatOpen(true)
    if (noe.connected && sid && sid !== noe.space?.id) {
      await noe.selectSpace(sid)
    }
    await noe.openIdea(sessionId)
  }), [])

  const newChatInSpace = useCallback(sid => run(() => createNewSession(sid)), [createNewSession])

  // Submitting from the floating bar inside a collapsed-chat canvas opens Chat in-place without cloning tabs!
  const handleFloatSubmit = useCallback(async payload => {
    if (!noe.connected || !noe.space?.id) throw Error('Hearth 内核未就绪')
    const sid = noe.space.id
    const g = group(sid, null)
    const isExisting = noe.idea && noe.idea !== '__home__'
    const r = isExisting ? record(g, noe.idea) : await createSession(g)

    r.draft.text = payload.text || ''
    r.draft.clips = payload.clips || []
    r.draft.images = payload.images || []
    r.draft.selection = payload.selection || null
    r.draft.provider = payload.provider || ''
    r.draft.model = payload.model || ''
    r.draft.reasoningEffort = payload.reasoningEffort || ''

    noe.idea = r.id
    setMode('chat')
    setChatOpen(true)
    updateHub()
    noe.refresh().catch(() => {})
    await sendChat(g, r)
  }, [])

  const openArticleTabMenu = useCallback((e, tab) => {
    e.stopPropagation()
    buildArticleTabMenu(e.currentTarget, tab, { createArticleTab, closeTab })
  }, [createArticleTab, closeTab])

  const openSessionHeaderMenu = useCallback((e, rObj) => {
    buildSessionHeaderMenu(e.currentTarget, rObj || activeSessionObj, {
      activeThreadTitle,
      pinnedKeys,
      togglePin,
      goHome,
      setMode,
      createArticleTab,
      openNewTabLauncher
    })
  }, [activeSessionObj, activeThreadTitle, pinnedKeys, togglePin, goHome, createArticleTab, openNewTabLauncher])

  useEffect(() => {
    const onOpenSettings = e => openSettings(typeof e.detail === 'string' ? e.detail : 'general')
    const onOpenBrowserTab = e => {
      const { url, title } = e.detail || {}
      if (url) openNewBrowserTab(url, title)
    }
    const onArticleOpened = e => {
      const { workId, title, spaceId } = e.detail || {}
      if (!workId) return
      const key = 'work:' + workId
      setTabs(prev => {
        if (prev.some(t => t.key === key)) return prev.map(t => t.key === key ? { ...t, title: title || t.title } : t)
        return [...prev.filter(t => t.type !== 'newtab'), { key, type: 'work', workId, spaceId, title: title || '未命名文章' }]
      })
      setActiveKey(key)
      setRightPaneOpen(true)
      setLastWorkId(workId)
    }
    const onTitleChanged = e => {
      const { workId, localId, title } = e.detail || {}
      const label = (title || '').trim() || '未命名文章'
      const match = t => t.type === 'work' && (t.workId === workId || (localId && t.workId === localId))
      setTabs(prev => prev.some(match) ? prev.map(t => match(t) ? { ...t, title: label } : t) : prev)
    }
    const onArticleDeleted = e => {
      const { workId, localId } = e.detail || {}
      setTabs(prev => {
        const next = prev.filter(t => !(t.type === 'work' && ((workId && t.workId === workId) || (localId && t.workId === localId))))
        if (next.length !== prev.length && !next.some(t => t.key === wbStateRef.current.activeKey)) {
          const last = next[next.length - 1]
          setActiveKey(last?.key || '')
          if (!last) {
            setRightPaneOpen(false)
            setCorpusOpen(false)
            setChatOpen(true)
          }
        }
        return next
      })
    }
    const onRevealCitation = () => {
      setMode('chat')
      setRightPaneOpen(true)
      setCorpusOpen(true)
    }
    const onFocusCorpus = () => {
      const wb = wbStateRef.current
      const hasWorkTab = wb.rightOpen && wb.tabs.some(t => t.key === wb.activeKey && t.type === 'work')
      if (hasWorkTab) {
        setCorpusOpen(true)
        setTimeout(() => window.noeflareApp?.focusLibrarySearch?.(), 80)
      } else {
        setMode('corpus')
      }
    }
    const onSwitchToEditor = e => {
      const curWid = d.current?.hlink?.id || d.current?.id
      if (e.detail?.openCorpus && isWorkActive) {
        setRightPaneOpen(true)
        setCorpusOpen(true)
      } else if (curWid) {
        openArticleTab(curWid, d.current.title || '未命名文章', d.current.hlink?.spaceId || currentSpaceId, { openCorpus: !!e.detail?.openCorpus })
      } else {
        setMode('works')
      }
    }
    const onEnsureChatOpen = () => {
      setMode('chat')
      setChatOpen(true)
    }
    const onKey = e => {
      if (e.isComposing) return
      if (e.key === 'Escape' && modeRef.current === 'settings') { closeSettings(); return }
      if (e.key === 'Escape' && !wbStateRef.current.chatOpen && wbStateRef.current.rightOpen) setChatOpen(true)
      if ((e.metaKey || e.ctrlKey) && e.key === '\\') { e.preventDefault(); setSidebarOpen(v => !v) }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'n' && !e.shiftKey) { e.preventDefault(); run(() => createNewSession()) }
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === 'n') {
        e.preventDefault()
        run(() => createArticleTab('article'))
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 't') { e.preventDefault(); openNewTabLauncher('') }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'p') { e.preventDefault(); openNewTabLauncher('files') }
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === 'b') {
        e.preventDefault()
        if (modeRef.current === 'chat') {
          if (wbStateRef.current.tabs.length > 0) setRightPaneOpen(v => !v)
          else openNewTabLauncher('')
        }
      }
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === 'f') {
        e.preventDefault()
        if (modeRef.current === 'chat' && wbStateRef.current.rightOpen) {
          setChatOpen(v => !v)
        }
      }
      if ((e.metaKey || e.ctrlKey) && e.key === ',') { e.preventDefault(); openSettings('general') }
      if ((e.metaKey || e.ctrlKey) && e.altKey && e.key.toLowerCase() === 'g' && activeSessionObj) {
        e.preventDefault()
        run(async () => {
          const next = await dialog('重命名会话', null, '确定', activeSessionObj.summary?.title || activeThreadTitle)
          if (next?.trim()) {
            await noe.request('session.rename', { spaceId: activeSessionObj.g.spaceId, sessionId: activeSessionObj.id, title: next.trim() })
            await noe.refresh()
          }
        })
      }
      if ((e.metaKey || e.ctrlKey) && e.altKey && e.key.toLowerCase() === 'f' && activeSessionObj) {
        e.preventDefault()
        run(() => forkSession(activeSessionObj))
      }
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === 'a' && activeSessionObj && !e.target.closest?.('.ProseMirror,input,textarea')) {
        e.preventDefault()
        run(async () => {
          if (!await dialog('归档此会话？', `「${activeThreadTitle}」将移入已归档，随时可恢复。`, '归档')) return
          await noe.request('session.archive', { spaceId: activeSessionObj.g.spaceId, sessionId: activeSessionObj.id })
          goHome()
          await noe.refresh()
          toast('已归档会话')
        })
      }
    }
    window.addEventListener('open-settings', onOpenSettings)
    window.addEventListener('open-browser-tab', onOpenBrowserTab)
    window.addEventListener('article-opened', onArticleOpened)
    window.addEventListener('article-title-changed', onTitleChanged)
    window.addEventListener('article-deleted', onArticleDeleted)
    window.addEventListener('workbench-reveal-citation', onRevealCitation)
    window.addEventListener('focus-corpus-search', onFocusCorpus)
    window.addEventListener('switch-to-editor', onSwitchToEditor)
    window.addEventListener('ensure-chat-open', onEnsureChatOpen)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('open-settings', onOpenSettings)
      window.removeEventListener('open-browser-tab', onOpenBrowserTab)
      window.removeEventListener('article-opened', onArticleOpened)
      window.removeEventListener('article-title-changed', onTitleChanged)
      window.removeEventListener('article-deleted', onArticleDeleted)
      window.removeEventListener('workbench-reveal-citation', onRevealCitation)
      window.removeEventListener('focus-corpus-search', onFocusCorpus)
      window.removeEventListener('switch-to-editor', onSwitchToEditor)
      window.removeEventListener('ensure-chat-open', onEnsureChatOpen)
      window.removeEventListener('keydown', onKey)
    }
  }, [goHome, createNewSession, isWorkActive, activeSessionObj, activeThreadTitle, openArticleTab, createArticleTab, openNewTabLauncher, openNewBrowserTab, openSettings, closeSettings, currentSpaceId])

  const handleToggleRightPane = useCallback(() => {
    if (wbStateRef.current.tabs.length > 0) setRightPaneOpen(v => !v)
    else openNewTabLauncher('')
  }, [openNewTabLauncher])

  const canvasHeadEl = typeof document !== 'undefined' ? document.getElementById('canvasHead') : null
  const showCanvasHead = rightOpen && !!canvasHeadEl
  const showFloatComposer = isChatMode && rightOpen && !effectiveChatOpen && isWorkActive

  return (
    <>
      {mode !== 'settings' && createPortal(
        <ErrorBoundary name="侧边栏">
          <Sidebar
            mode={mode}
            onSetMode={setMode}
            sidebarOpen={sidebarOpen}
            onToggleSidebar={() => setSidebarOpen(v => !v)}
            onOpenSettings={openSettings}
            onGoHome={goHome}
            onNewSession={() => run(() => createNewSession())}
            onOpenSession={openSession}
            onNewChatInSpace={newChatInSpace}
            pinnedKeys={pinnedKeys}
            onTogglePin={togglePin}
          />
        </ErrorBoundary>,
        $('#sidebarHost')
      )}

      {showCanvasHead && createPortal(
        <ErrorBoundary name="画布标签栏">
          <CanvasHeader
            sidebarOpen={sidebarOpen}
            onOpenSidebar={() => setSidebarOpen(true)}
            onBackToWorks={() => setMode('works')}
            chatOpen={effectiveChatOpen}
            onToggleChatOpen={setChatOpen}
            activeThreadTitle={activeThreadTitle}
            activeTabs={tabs}
            activeTabKey={activeKey}
            onSelectTab={setActiveKey}
            onCloseTab={closeTab}
            onOpenArticleTabMenu={openArticleTabMenu}
            onOpenNewTab={openNewTabLauncher}
            isWorkActive={isWorkActive}
            corpusVisible={corpusVisible}
            onToggleCorpus={() => setCorpusOpen(v => !v)}
            onCollapseRightPane={() => setRightPaneOpen(false)}
            currentSpaceId={currentSpaceId}
          />
        </ErrorBoundary>,
        canvasHeadEl
      )}

      {createPortal(
        <ErrorBoundary name="Noe 对话区">
          <NoeCenter
            sidebarOpen={sidebarOpen}
            onToggleSidebar={() => setSidebarOpen(v => !v)}
            rightOpen={rightOpen}
            onToggleRightPane={handleToggleRightPane}
            onOpenSessionMenu={openSessionHeaderMenu}
            activeArticleTab={targetArticleTab}
            openArticleTabs={articleTabs}
            onSelectTargetArticle={key => {
              const tab = articleTabs.find(t => t.key === key)
              if (tab) {
                setActiveKey(tab.key)
                setLastWorkId(tab.workId)
                if (noe.connected && tab.workId && !String(tab.workId).startsWith('local:')) {
                  noe.openWork(tab.workId, tab.spaceId || currentSpaceId).catch(() => {})
                }
              }
            }}
            onActiveTitleChange={setActiveThreadTitle}
            onActiveSessionChange={setActiveSessionObj}
            isChatMode={isChatMode && effectiveChatOpen}
          />
        </ErrorBoundary>,
        $('#centerHost')
      )}

      {showFloatComposer && (
        <ErrorBoundary name="浮动协作条">
          <SpaceFloatComposer
            floatMode={floatMode}
            onSetFloatMode={setFloatMode}
            activeTitle={activeTab?.title || '未命名文章'}
            onHandoffToChat={handleFloatSubmit}
          />
        </ErrorBoundary>
      )}

      {createPortal(
        <ErrorBoundary name="内置浏览器">
          <BrowserPane
            tabs={browserTabs}
            activeTabId={activeBrowserId}
            onUpdateTab={updateBrowserTab}
          />
        </ErrorBoundary>,
        $('#browserSlot')
      )}

      {rightOpen && activeTab?.type === 'newtab' && $('#newTabSlot') && createPortal(
        <ErrorBoundary name="新标签面板">
          <NewTabPanel
            initialTool={activeTab.tool || ''}
            openWorkIds={openWorkIds}
            onCreateArticle={kind => run(() => createArticleTab(kind))}
            onOpenArticle={row => {
              const wid = row.hlink?.id || row.id
              const title = row.title || '未命名文章'
              const sid = row.hlink?.spaceId || currentSpaceId
              openArticleTab(wid, title, sid)
            }}
            onOpenUrl={url => openNewBrowserTab(url, '')}
          />
        </ErrorBoundary>,
        $('#newTabSlot')
      )}

      {(() => {
        const fv = getFullView(mode)
        if (!fv) return null
        const ViewComp = fv.component
        if (mode === 'works' || mode === 'corpus') {
          return createPortal(
            <ErrorBoundary name="作品与语料总库">
              <ViewComp
                mode={mode}
                sidebarOpen={sidebarOpen}
                onToggleSidebar={() => setSidebarOpen(v => !v)}
                openSpaceCount={articleTabs.length}
                onResumeSpaceEditor={() => {
                  if (tabs.length) setRightPaneOpen(true)
                  setMode('chat')
                }}
                onCreateWork={kind => run(() => createArticleTab(kind))}
                onLeaveGallery={() => setMode('chat')}
                onOpenWork={x => {
                  if (x.remote) {
                    openArticleTab(x.hlink.id, x.title || '未命名文章', x.hlink.spaceId)
                  } else {
                    d.openWork(x)
                    openArticleTab(x.hlink?.id || x.id, x.title || '未命名文章', x.hlink?.spaceId || currentSpaceId, { skipOpenWork: true })
                  }
                }}
              />
            </ErrorBoundary>,
            $('#gallerySlot')
          )
        }
        return createPortal(
          <ErrorBoundary name={fv.pluginId || mode}>
            <ViewComp
              sidebarOpen={sidebarOpen}
              onToggleSidebar={() => setSidebarOpen(v => !v)}
            />
          </ErrorBoundary>,
          $('#gallerySlot')
        )
      })()}

      {mode === 'settings' && createPortal(
        <ErrorBoundary name="设置">
          <SettingsView initialTab={settingsTab} onClose={closeSettings} />
        </ErrorBoundary>,
        $('#modalRoot')
      )}

      {(() => {
        const activeAccount = getActiveAccount(d.prefs)
        const needAccount = !activeAccount
        const needWorkspace = !needAccount && noe.connected && noe.spaces.length === 0
        if (!needAccount && !needWorkspace) return null
        return createPortal(
          <ErrorBoundary name="新手引导与登录">
            <OnboardingGate
              step={needAccount ? 'account' : 'workspace'}
              account={activeAccount}
              onWorkspaceMounted={() => {
                setMode('chat')
                setChatOpen(true)
                setRightPaneOpen(false)
              }}
            />
          </ErrorBoundary>,
          $('#modalRoot')
        )
      })()}
    </>
  )
}
