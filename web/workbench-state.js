import { desk as d } from './main.js'
import { noe } from './hearth.js'
import { $, openMenu, run, dialog, toast } from './ui.js'
import { fork as forkSession } from './noe-store.js'
import { plainText, exportMarkdown } from './markdown.js'
import { fileManagerName, fmtShortcut } from './platform.js'
import { used } from './editor.js'

export function loadPinned() {
  try {
    const raw = JSON.parse(localStorage.getItem('noeflare.pinned.sessions.v1') || '[]')
    return Array.isArray(raw) ? raw : []
  } catch {
    return []
  }
}

export function savePinned(list) {
  try { localStorage.setItem('noeflare.pinned.sessions.v1', JSON.stringify(list)) } catch {}
}

/**
 * Unified per-workspace workbench persistence (v3).
 * Replaces the fragmented dual-axis `sessionSurface.v2` + `spaceEditor.v1` split
 * while seamlessly migrating any previously opened tabs on first read.
 */
export function readWorkspaceWorkbench(spaceId) {
  const empty = {
    tabs: [],
    activeKey: '',
    rightOpen: false,
    chatOpen: true,
    corpusOpen: false,
    floatMode: 'floating',
    lastWorkId: ''
  }
  if (!spaceId) return empty
  try {
    const v3Raw = localStorage.getItem('noeflare.workbench.v3.' + spaceId)
    if (v3Raw) {
      const p = JSON.parse(v3Raw)
      if (p && Array.isArray(p.tabs)) {
        return {
          tabs: p.tabs,
          activeKey: p.activeKey || p.tabs[0]?.key || '',
          rightOpen: !!p.rightOpen && p.tabs.length > 0,
          chatOpen: p.chatOpen !== undefined ? !!p.chatOpen : true,
          corpusOpen: !!p.corpusOpen,
          floatMode: p.floatMode === 'bubble' ? 'bubble' : 'floating',
          lastWorkId: p.lastWorkId || ''
        }
      }
    }

    // One-time lossless migration from legacy v1/v2 keys
    const merged = []
    const seen = new Set()
    const pushTabs = arr => {
      for (const t of (Array.isArray(arr) ? arr : [])) {
        if (!t?.key || seen.has(t.key)) continue
        seen.add(t.key)
        merged.push(t)
      }
    }
    let activeKey = ''
    let corpusOpen = false
    let floatMode = 'floating'
    let lastWorkId = ''
    let rightOpen = false

    const spRaw = localStorage.getItem('noeflare.spaceEditor.v1.' + spaceId)
    if (spRaw) {
      const sp = JSON.parse(spRaw)
      pushTabs(sp?.tabs)
      activeKey = sp?.activeKey || ''
      corpusOpen = !!sp?.corpusOpen
      floatMode = sp?.floatMode === 'bubble' ? 'bubble' : 'floating'
      if (merged.length) rightOpen = true
    }

    // Also pull tabs from any saved session surface in this workspace
    const prefix = 'noeflare.sessionSurface.v2.' + spaceId + ':'
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i)
      if (!k || !k.startsWith(prefix)) continue
      try {
        const ss = JSON.parse(localStorage.getItem(k) || 'null')
        if (ss?.tabs?.length) {
          pushTabs(ss.tabs)
          if (!activeKey && ss.activeKey) activeKey = ss.activeKey
          if (!lastWorkId && ss.lastWorkId) lastWorkId = ss.lastWorkId
          if (ss.paneOpen) rightOpen = true
        }
      } catch {}
    }

    const firstWork = merged.find(t => t.type === 'work')
    return {
      tabs: merged,
      activeKey: activeKey && seen.has(activeKey) ? activeKey : (merged[0]?.key || ''),
      rightOpen: rightOpen && merged.length > 0,
      chatOpen: true,
      corpusOpen,
      floatMode,
      lastWorkId: lastWorkId || firstWork?.workId || ''
    }
  } catch {}
  return empty
}

export function saveWorkspaceWorkbench(spaceId, state) {
  if (!spaceId) return
  try {
    localStorage.setItem('noeflare.workbench.v3.' + spaceId, JSON.stringify({
      tabs: state.tabs || [],
      activeKey: state.activeKey || '',
      rightOpen: !!state.rightOpen,
      chatOpen: state.chatOpen !== false,
      corpusOpen: !!state.corpusOpen,
      floatMode: state.floatMode === 'bubble' ? 'bubble' : 'floating',
      lastWorkId: state.lastWorkId || ''
    }))
  } catch {}
}

export function buildArticleTabMenu(anchor, tab, { createArticleTab, closeTab }) {
  const curWork = d.current
  const items = [
    ['重命名文章…', async () => {
      const next = await dialog('重命名文章', null, '保存', tab.title || curWork?.title || '')
      if (!next?.trim()) return
      if (curWork && (!tab.workId || curWork.hlink?.id === tab.workId || curWork.id === tab.workId)) {
        curWork.title = next.trim()
        const titleEl = $('#title')
        if (titleEl) titleEl.value = next.trim()
        d.dirty()
        window.dispatchEvent(new CustomEvent('article-title-changed', {
          detail: { workId: tab.workId, localId: curWork.id, title: next.trim() }
        }))
      }
    }],
    null,
    ['新建文稿', () => run(() => createArticleTab('article')), fmtShortcut('⇧⌘N')],
    ...(curWork ? [
      ['复制为新稿', () => d.create(curWork.kind, curWork)],
      null,
      ['复制 Markdown', () => {
        d.studio?.flushRaw()
        d.copy(exportMarkdown(curWork, [...used(curWork.doc)].map(id => curWork.sources?.[id] || d.corpus.find(q => q.id === id)).filter(Boolean)))
      }],
      ['复制纯净正文', () => {
        d.studio?.flushRaw()
        d.copy(plainText(curWork.doc))
      }],
      ['导出当前文章…', () => $('#output')?.click()],
      ['历史版本', () => d.historyMenu(curWork, anchor), String(curWork.versions?.length || 0)],
      null,
      ['删除文章', async () => {
        if (await d.deleteWork(curWork)) closeTab(tab.key)
      }, null, 'danger']
    ] : [])
  ]
  openMenu(anchor, items, false)
}

export function buildSessionHeaderMenu(anchor, sess, {
  activeThreadTitle,
  pinnedKeys,
  togglePin,
  goHome,
  setMode,
  createArticleTab,
  openNewTabLauncher
}) {
  if (!sess) {
    openMenu(anchor, [
      '新会话',
      ['打开文章库', () => setMode('works')],
      ['新建文稿标签页', () => run(() => createArticleTab('article')), fmtShortcut('⇧⌘N')],
      ['打开工具面板', () => openNewTabLauncher('')]
    ], false)
    return
  }
  const sid = sess.g?.spaceId || noe.space?.id
  const sp = noe.spaces?.find(x => x.id === sid) || noe.space
  const isPinned = pinnedKeys.includes(`${sid}:${sess.id}`)
  openMenu(anchor, [
    [isPinned ? '取消置顶' : '置顶', () => togglePin(sid, sess.id)],
    ['重命名', async () => {
      const next = await dialog('重命名会话', null, '确定', sess.summary?.title || activeThreadTitle)
      if (next?.trim()) {
        await noe.request('session.rename', { spaceId: sid, sessionId: sess.id, title: next.trim() })
        await noe.refresh()
      }
    }, fmtShortcut('⌥⌘G')],
    ['分叉此对话', () => forkSession(sess), fmtShortcut('⌥⌘F')],
    null,
    ['复制 Session ID', () => { d.copy(sess.id); toast('已复制 Session ID') }],
    [`在 ${fileManagerName} 中显示`, sp?.path ? () => d.call('revealPath', { path: sp.path }) : null],
    null,
    ['归档对话', async () => {
      if (!await dialog('归档此对话？', `「${activeThreadTitle}」将移入已归档，随时可恢复。`, '归档')) return
      await noe.request('session.archive', { spaceId: sid, sessionId: sess.id })
      goHome()
      await noe.refresh()
      toast('已移入归档')
    }, fmtShortcut('⇧⌘A'), 'danger']
  ], false)
}
