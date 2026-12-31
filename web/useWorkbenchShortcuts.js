/**
 * Global Workbench Event & Keyboard Shortcut Binding Hook (web/useWorkbenchShortcuts.js)
 */
import { useEffect } from 'react'
import { desk as d } from './services/desk.js'
import { run, toast } from './ui.js'

export function useWorkbenchShortcuts({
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
  onToggleSidebarFlow,
  onToggleOverview,
  onCycleOverview,
  onConfirmOverview,
  onCloseOverview,
  overviewOpenRef,
  zenModeRef,
  onToggleZen,
  onExitZen,
}) {
  useEffect(() => {
    const onOpenSettings = e => openSettings(typeof e.detail === 'string' ? e.detail : 'general')
    const onOpenMode = e => {
      const m = e.detail
      if (typeof m === 'string' && m) setMode(m)
    }
    const onOpenBrowserTab = e => {
      const { url, title } = e.detail || {}
      if (url) openNewBrowserTab(url, title)
    }
    const onOpenArtifactTab = e => {
      const { localPath, url, title } = e.detail || {}
      if (localPath) openArtifactTab(localPath, url, title)
    }
    const onOpenArticleTab = e => {
      const { workId, title, spaceId } = e.detail || {}
      if (workId) openWorkPage(spaceId || currentSpaceId, workId, title || '未命名文稿')
    }
    const onWorkMaterialized = e => {
      const { localId, workId, spaceId, title } = e.detail || {}
      if (!localId || !workId) return
      const cur = activeWorkRef.current
      if (cur.workId === localId || cur.workId === 'local:' + localId) {
        setActiveWork({ spaceId: spaceId || cur.spaceId, workId, title: title || cur.title })
      }
    }
    const onArticleMovedSpace = e => {
      const { oldWorkId, newWorkId, newSpaceId, title } = e.detail || {}
      if (!oldWorkId || !newWorkId || !newSpaceId) return
      if (activeWorkRef.current.workId === oldWorkId) {
        setActiveWork({ spaceId: newSpaceId, workId: newWorkId, title: title || activeWorkRef.current.title })
      }
    }
    const onArticleOpened = e => {
      const { workId, title, spaceId } = e.detail || {}
      if (!workId) return
      setActiveWork({ spaceId: spaceId || currentSpaceId, workId, title: title || '未命名文稿' })
      setMode('work')
    }
    const onTitleChanged = e => {
      const { workId, localId, title } = e.detail || {}
      const label = (title || '').trim() || '未命名文稿'
      const cur = activeWorkRef.current
      if (cur.workId === workId || (localId && (cur.workId === localId || cur.workId === 'local:' + localId))) {
        setActiveWork(prev => ({ ...prev, title: label }))
      }
    }
    const onArticleDeleted = e => {
      const { workId, localId } = e.detail || {}
      const cur = activeWorkRef.current
      if ((workId && cur.workId === workId) || (localId && (cur.workId === localId || cur.workId === 'local:' + localId))) {
        setActiveWork({ spaceId: '', workId: '', title: '未命名文稿' })
        setActiveBoundSessionId(null)
        setSessionSheetOpen(false)
        setCorpusOpen(false)
      }
    }
    const onArtifactDeleted = () => {
      if (modeRef.current === 'artifact') openWorksGallery('')
    }
    const onRevealCitation = () => {
      setMode('work')
      setCorpusOpen(true)
    }
    const onFocusCorpus = () => {
      setMode('memory')
      requestAnimationFrame(() => window.dispatchEvent(new Event('nf-focus-memory-search')))
      setTimeout(() => window.dispatchEvent(new Event('nf-focus-memory-search')), 80)
    }
    const onSwitchToEditor = e => {
      const curWid = d.current?.hlink?.id || (d.current?.id ? 'local:' + d.current.id : '')
      if (curWid) {
        const targetSid = d.current.hlink?.spaceId || d.current.hspace || activeWorkRef.current.spaceId || currentSpaceId
        openWorkPage(targetSid, curWid, d.current.title || '未命名文稿', { openCorpus: !!e.detail?.openCorpus })
      } else if (activeWorkRef.current.workId) {
        setMode('work')
        if (e.detail?.openCorpus) setCorpusOpen(true)
      } else {
        openWorksGallery('')
      }
    }
    const onSpaceMounted = e => {
      const sid = e.detail?.spaceId
      if (!sid) return
      window.dispatchEvent(new CustomEvent('expand-workspace', { detail: { spaceId: sid } }))
      const name = e.detail?.name || '创作空间'
      toast(e.detail?.alreadyExisted ? `「${name}」已在列表中，已为你切换` : `已添加创作空间「${name}」`)
    }
    const onEnsureChatOpen = () => {
      if (activeWorkRef.current.workId && modeRef.current === 'work') {
        setSessionSheetOpen(true)
        setFloatBarHidden(false)
        window.dispatchEvent(new Event('focus-session-sheet'))
      } else if (activeWorkRef.current.workId && modeRef.current === 'browser') {
        setMode('work')
        setSessionSheetOpen(true)
        setFloatBarHidden(false)
      } else {
        openPartner('noe')
      }
    }
    const onAutoRan = e => {
      const ev = e.detail
      if (ev?.name) toast(ev.status === 'ok' ? `⏰ 巡检完成「${ev.name}」${ev.depositedId ? '，已沉淀入记忆流' : ''}` : `巡检失败「${ev.name}」：${ev.summary || ''}`)
    }
    const onOpenNewCreation = e => {
      openNewCreation?.(e.detail?.spaceId || '')
    }
    const onKey = e => {
      if (e.isComposing || e.defaultPrevented) return
      if ((e.metaKey || e.ctrlKey || e.altKey || e.key === 'Escape') && document.querySelector('[data-nf-dialog-open="true"], dialog[open]')) return
      if (e.key === 'Escape' && (settingsOpenRef?.current || modeRef.current === 'settings')) { closeSettings(); return }
      if (e.key === 'Escape' && modeRef.current === 'work' && overviewOpenRef?.current) {
        e.preventDefault()
        onCloseOverview?.()
        return
      }
      if (e.key === 'Escape' && modeRef.current === 'work' && zenModeRef?.current) {
        e.preventDefault()
        onExitZen?.()
        return
      }
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === 'f' && modeRef.current === 'work' && activeWorkRef.current?.workId) {
        e.preventDefault()
        onToggleZen?.()
        return
      }
      if (e.key === 'Enter' && modeRef.current === 'work' && overviewOpenRef?.current && !document.querySelector('[data-nf-dialog-open="true"], dialog[open]')) {
        e.preventDefault()
        onConfirmOverview?.()
        return
      }
      if (e.altKey && (e.key.toLowerCase() === 's' || e.code === 'KeyS') && !e.metaKey && !e.ctrlKey && modeRef.current === 'work') {
        e.preventDefault()
        if (overviewOpenRef?.current) onCycleOverview?.()
        else onToggleOverview?.()
        return
      }
      if ((e.metaKey || e.ctrlKey) && e.key === '\\') { e.preventDefault(); setSidebarOpen(v => !v) }
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === 'a') {
        e.preventDefault()
        onToggleSidebarFlow?.()
        return
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'n') {
        e.preventDefault()
        if (!e.repeat) openNewCreation?.()
        return
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'l' && !e.shiftKey && modeRef.current === 'work') {
        e.preventDefault()
        setSessionSheetOpen(v => !v)
        setFloatBarHidden(false)
      }
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === 'p') { e.preventDefault(); setCmdOpen(v => !v); return }
      if ((e.metaKey || e.ctrlKey) && e.key === ',') { e.preventDefault(); openSettings('general') }
    }

    const pairs = [
      ['open-settings', onOpenSettings],
      ['open-mode', onOpenMode],
      ['open-browser-tab', onOpenBrowserTab],
      ['open-artifact-tab', onOpenArtifactTab],
      ['artifact-open-file', onOpenArtifactTab],
      ['open-article-tab', onOpenArticleTab],
      ['article-opened', onArticleOpened],
      ['work-materialized', onWorkMaterialized],
      ['article-moved-space', onArticleMovedSpace],
      ['article-title-changed', onTitleChanged],
      ['article-deleted', onArticleDeleted],
      ['artifact-deleted', onArtifactDeleted],
      ['workbench-reveal-citation', onRevealCitation],
      ['focus-corpus-search', onFocusCorpus],
      ['switch-to-editor', onSwitchToEditor],
      ['space-mounted', onSpaceMounted],
      ['ensure-chat-open', onEnsureChatOpen],
      ['open-new-creation', onOpenNewCreation],
      ['nf-automation-ran', onAutoRan],
      ['keydown', onKey],
    ]
    for (const [ev, fn] of pairs) window.addEventListener(ev, fn)
    return () => {
      for (const [ev, fn] of pairs) window.removeEventListener(ev, fn)
    }
  }, [
    openPartner, createWorkPage, openNewCreation, openWorkPage, openNewBrowserTab, openArtifactTab,
    openWorksGallery, openSettings, closeSettings, currentSpaceId, onToggleSidebarFlow,
  ])
}
