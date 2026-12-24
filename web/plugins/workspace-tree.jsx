import React, { useState, useEffect, useCallback, useMemo } from 'react'
import {
  Plus, Search, Folder, FolderOpen, FolderPlus, FileText,
  ChevronDown, ChevronRight, Ellipsis, GitFork,
  Pin, Archive, RotateCcw, Trash2
} from 'lucide-react'
import { IconFilter } from '../AppIcon.jsx'
import { desk as d } from '../main.js'
import { noe } from '../hearth.js'
import { $, openMenu, run, dialog, toast } from '../ui.js'
import { fileManagerName, fmtShortcut } from '../platform.js'
import { registerUIPlugin } from '../workbench/registry.js'

const VIEW_STORAGE_KEY = 'noeflare.sidebarView.v1'
const ORDER_STORAGE_KEY = 'noeflare.manualOrder.v1'

function loadSidebarView() {
  try {
    const raw = JSON.parse(localStorage.getItem(VIEW_STORAGE_KEY) || '{}')
    return {
      groupBy: ['workspace', 'tree', 'flat'].includes(raw.groupBy) ? raw.groupBy : 'workspace',
      sortBy: ['recent', 'manual'].includes(raw.sortBy) ? raw.sortBy : 'recent',
      archiveFilter: ['hide', 'all', 'only'].includes(raw.archiveFilter) ? raw.archiveFilter : 'hide',
    }
  } catch {
    return { groupBy: 'workspace', sortBy: 'recent', archiveFilter: 'hide' }
  }
}

function saveSidebarView(view) {
  try { localStorage.setItem(VIEW_STORAGE_KEY, JSON.stringify(view)) } catch {}
}

function loadManualOrder() {
  try {
    const raw = JSON.parse(localStorage.getItem(ORDER_STORAGE_KEY) || '{}')
    return {
      spaces: Array.isArray(raw.spaces) ? raw.spaces : [],
      sessions: raw.sessions && typeof raw.sessions === 'object' ? raw.sessions : {},
    }
  } catch {
    return { spaces: [], sessions: {} }
  }
}

function saveManualOrder(order) {
  try { localStorage.setItem(ORDER_STORAGE_KEY, JSON.stringify(order)) } catch {}
}

function shortRelTime(ms) {
  if (!ms) return ''
  const sec = Math.max(0, Math.floor((Date.now() - ms) / 1000))
  if (sec < 60) return '刚刚'
  const min = Math.floor(sec / 60)
  if (min < 60) return `${min}分`
  const hr = Math.floor(min / 60)
  if (hr < 24) return `${hr}小时`
  const day = Math.floor(hr / 24)
  if (day < 30) return `${day}天`
  return `${Math.floor(day / 30)}月`
}

function sortByManualIds(items, ids, getKey) {
  const rank = new Map(ids.map((id, i) => [id, i]))
  return [...items].sort((a, b) => {
    const ra = rank.has(getKey(a)) ? rank.get(getKey(a)) : Number.MAX_SAFE_INTEGER
    const rb = rank.has(getKey(b)) ? rank.get(getKey(b)) : Number.MAX_SAFE_INTEGER
    if (ra !== rb) return ra - rb
    return (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0)
  })
}

function reorderIds(currentIds, dragId, targetId, position) {
  const list = currentIds.filter(id => id !== dragId)
  const idx = list.indexOf(targetId)
  if (idx < 0) return [...list, dragId]
  list.splice(position === 'after' ? idx + 1 : idx, 0, dragId)
  return list
}

export function WorkspaceTreePanel({
  mode,
  sidebarOpen,
  onToggleSidebar,
  onGoHome,
  onOpenSession,
  onNewChatInSpace,
  pinnedKeys,
  onTogglePin,
}) {
  const [searching, setSearching] = useState(false)
  const [query, setQuery] = useState('')
  const [view, setView] = useState(loadSidebarView)
  const [manualOrder, setManualOrder] = useState(loadManualOrder)
  const [collapsedSpaces, setCollapsedSpaces] = useState({})
  const [collapsedWorks, setCollapsedWorks] = useState({})
  const [expandedCount, setExpandedCount] = useState({})
  const [archivedBySpace, setArchivedBySpace] = useState({})
  const [dragState, setDragState] = useState(null) // { kind: 'session', scope, id }
  const [dropTarget, setDropTarget] = useState(null) // { scope, id, pos: 'before' | 'after' }

  const { groupBy, sortBy, archiveFilter } = view

  const patchView = useCallback(patch => {
    setView(prev => {
      const next = { ...prev, ...patch }
      saveSidebarView(next)
      return next
    })
  }, [])

  const rawSpaces = noe.connected ? noe.spaces : []
  const spaces = useMemo(() => {
    if (sortBy === 'manual' && manualOrder.spaces.length) {
      return sortByManualIds(rawSpaces, manualOrder.spaces, s => s.id)
    }
    return rawSpaces
  }, [rawSpaces, sortBy, manualOrder.spaces])

  const loadArchivedForSpace = useCallback(async sid => {
    if (!noe.connected || !sid || sid === '__local__') return
    try {
      const rows = await noe.request('session.listArchived', { spaceId: sid })
      setArchivedBySpace(prev => ({ ...prev, [sid]: Array.isArray(rows) ? rows : [] }))
    } catch {
      setArchivedBySpace(prev => ({ ...prev, [sid]: [] }))
    }
  }, [])

  useEffect(() => {
    if (archiveFilter !== 'hide') {
      for (const s of rawSpaces) loadArchivedForSpace(s.id)
    }
  }, [archiveFilter, rawSpaces.length, noe.ideas.length, loadArchivedForSpace])

  useEffect(() => {
    const onKey = e => {
      if (e.isComposing || document.querySelector('dialog[open]')) return
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k' && !e.target.closest?.('.ProseMirror')) {
        e.preventDefault()
        if (!sidebarOpen) onToggleSidebar()
        setSearching(true)
        requestAnimationFrame(() => $('#nf-side-search')?.focus())
      }
    }
    const onExpand = e => {
      const sid = e.detail?.spaceId
      if (sid) setCollapsedSpaces(p => (p[sid] ? { ...p, [sid]: false } : p))
    }
    window.addEventListener('keydown', onKey)
    window.addEventListener('expand-workspace', onExpand)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('expand-workspace', onExpand)
    }
  }, [sidebarOpen, onToggleSidebar])

  const openViewMenu = e => {
    openMenu(e.currentTarget, [
      '分组方式',
      { label: '按工作区', icon: 'folder', checked: groupBy === 'workspace', onClick: () => patchView({ groupBy: 'workspace' }) },
      { label: '按工作区树', icon: 'folder-tree', checked: groupBy === 'tree', onClick: () => patchView({ groupBy: 'tree' }) },
      { label: '单列表', icon: 'list', checked: groupBy === 'flat', onClick: () => patchView({ groupBy: 'flat' }) },
      null,
      '排序方式',
      { label: '手动排序', icon: 'arrows-up-down', checked: sortBy === 'manual', onClick: () => { patchView({ sortBy: 'manual' }); toast('已切换为手动排序，可拖动会话调整顺序') } },
      { label: '最近更新', icon: 'clock', checked: sortBy === 'recent', onClick: () => patchView({ sortBy: 'recent' }) },
      null,
      '筛选会话',
      { label: '隐藏已归档', icon: 'eye-off', checked: archiveFilter === 'hide', onClick: () => patchView({ archiveFilter: 'hide' }) },
      { label: '全部对话（显示已归档）', icon: 'message-circle', checked: archiveFilter === 'all', onClick: () => patchView({ archiveFilter: 'all' }) },
      { label: '仅显示已归档', icon: 'archive', checked: archiveFilter === 'only', onClick: () => patchView({ archiveFilter: 'only' }) },
    ], true)
  }

  const openWorkspaceMenu = (e, sp) => {
    e.stopPropagation()
    const anchor = e.currentTarget
    const liveRows = (noe.sessionsBySpace?.[sp.id] || (sp.id === noe.space?.id ? noe.ideas : [])) || []
    const canUnmount = rawSpaces.length >= 1
    openMenu(anchor, [
      { label: '编辑工作区…', icon: 'pencil', onClick: async () => {
        const next = await dialog('编辑工作区名称', null, '保存', sp.name)
        if (next?.trim()) {
          await noe.request('space.rename', { spaceId: sp.id, name: next.trim() })
          await noe.refresh()
          toast('已重命名工作区')
        }
      } },
      { label: `在 ${fileManagerName} 中显示`, icon: 'folder-open', onClick: sp.path ? () => d.call('revealPath', { path: sp.path }) : null },
      { label: '归档所有会话', icon: 'archive', onClick: liveRows.length ? async () => {
        if (!await dialog('归档所有会话？', `将归档「${sp.name}」下的全部 ${liveRows.length} 个会话，随时可恢复。`, '全部归档')) return
        for (const s of liveRows) {
          await noe.request('session.archive', { spaceId: sp.id, sessionId: s.id }).catch(() => {})
        }
        onGoHome()
        await noe.refresh()
        if (archiveFilter !== 'hide') await loadArchivedForSpace(sp.id)
        toast('已归档全部会话')
      } : null },
      { label: '清空已归档会话', icon: 'trash', cls: 'danger', onClick: async () => {
        const archList = await noe.request('session.listArchived', { spaceId: sp.id }).catch(() => [])
        if (!Array.isArray(archList) || !archList.length) {
          toast('当前工作区没有已归档会话')
          return
        }
        if (!await dialog('清空已归档会话？', `将永久删除「${sp.name}」下的 ${archList.length} 个已归档会话，无法恢复。`, '彻底清空')) return
        for (const s of archList) {
          await noe.request('session.deleteArchived', { spaceId: sp.id, sessionId: s.id }).catch(() => {})
        }
        await loadArchivedForSpace(sp.id)
        toast(`已清空 ${archList.length} 个已归档会话`)
      } },
      null,
      { label: '移除工作区', icon: 'trash', cls: 'danger', detail: canUnmount ? '' : '仅剩一个', onClick: canUnmount ? async () => {
        if (!await dialog('移除工作区？', `将把「${sp.name}」从列表中移除，本地文件夹与文章不会删除。`, '移除')) return
        await noe.request('space.unmount', { spaceId: sp.id })
        const remainingSpaces = await noe.request('space.list')
        noe.spaces = remainingSpaces
        if (remainingSpaces[0]) await noe.openSpace(remainingSpaces[0].id)
        else {
          noe.space = null
          noe.home = null
          noe.rows = []
          noe.folders = []
          noe.ideas = []
          noe.desk = { items: [], pinned: [] }
          d.db.lastSpace = ''
          d.dirty()
          window.dispatchEvent(new Event('workspace'))
        }
        await noe.refresh()
        toast('已移除工作区')
      } : null },
    ], true)
  }

  const archiveOneSession = async (sid, s) => {
    if (!await dialog('归档此会话？', `「${s.title}」将移入已归档，随时可恢复。`, '归档')) return
    await noe.request('session.archive', { spaceId: sid, sessionId: s.id })
    if (noe.idea === s.id) onGoHome()
    await noe.refresh()
    if (archiveFilter !== 'hide') await loadArchivedForSpace(sid)
    toast('已归档会话')
  }

  const openSessionRowMenu = (e, sid, sp, s, isPinned) => {
    e.stopPropagation()
    const anchor = e.currentTarget
    openMenu(anchor, [
      { label: isPinned ? '取消置顶' : '置顶', icon: isPinned ? 'pin-off' : 'pin', onClick: () => onTogglePin(sid, s.id) },
      { label: '重命名', icon: 'pencil', detail: fmtShortcut('⌥⌘G'), onClick: async () => {
        const next = await dialog('重命名会话', null, '确定', s.title)
        if (next?.trim()) {
          await noe.request('session.rename', { spaceId: sid, sessionId: s.id, title: next.trim() })
          await noe.refresh()
        }
      } },
      { label: '分叉会话', icon: 'git-fork', detail: fmtShortcut('⌥⌘F'), onClick: async () => {
        const name = (s.title || '新会话').slice(0, 60) + ' · 分叉'
        const forked = await noe.request('session.fork', { spaceId: sid, sessionId: s.id, title: name })
        await noe.refresh()
        if (forked?.id) onOpenSession(sid, forked.id)
      } },
      null,
      { label: '复制 Session ID', icon: 'copy', onClick: () => { d.copy(s.id); toast('已复制 Session ID') } },
      { label: `在 ${fileManagerName} 中显示`, icon: 'folder-open', onClick: sp.path ? () => d.call('revealPath', { path: sp.path }) : null },
      null,
      { label: '归档会话', icon: 'archive', detail: fmtShortcut('⇧⌘A'), cls: 'danger', onClick: () => archiveOneSession(sid, s) },
    ], true)
  }

  const openArchivedMenu = (e, sid, s) => {
    e.stopPropagation()
    const anchor = e.currentTarget
    openMenu(anchor, [
      { label: '恢复会话', icon: 'restore', onClick: async () => {
        await noe.request('session.restore', { spaceId: sid, sessionId: s.id })
        await noe.refresh()
        await loadArchivedForSpace(sid)
        toast('已恢复会话')
      } },
      { label: '彻底删除', icon: 'trash', cls: 'danger', onClick: async () => {
        if (!await dialog('彻底删除？', `将永久删除「${s.title}」，无法恢复。`, '删除')) return
        await noe.request('session.deleteArchived', { spaceId: sid, sessionId: s.id })
        await loadArchivedForSpace(sid)
        toast('已彻底删除')
      } },
    ], true)
  }

  const openAddSpacePicker = () => {
    if (!noe.connected) return
    run(() => noe.mountSpace())
  }

  const qLower = query.trim().toLowerCase()
  const isDefaultView = groupBy === 'workspace' && sortBy === 'recent' && archiveFilter === 'hide'

  const getRowsForSpace = sp => {
    const isCurrent = sp.id === noe.space?.id
    const liveRows = (noe.sessionsBySpace?.[sp.id] || (isCurrent ? noe.ideas : [])) || []
    const archRows = archivedBySpace[sp.id] || []

    let rows = []
    if (archiveFilter === 'hide') rows = liveRows.map(s => ({ ...s, _arch: false, _space: sp }))
    else if (archiveFilter === 'only') rows = archRows.map(s => ({ ...s, _arch: true, _space: sp }))
    else rows = [...liveRows.map(s => ({ ...s, _arch: false, _space: sp })), ...archRows.map(s => ({ ...s, _arch: true, _space: sp }))]

    if (sortBy === 'manual') {
      const orderIds = manualOrder.sessions[sp.id] || []
      const pinned = rows.filter(r => !r._arch && pinnedKeys.includes(`${sp.id}:${r.id}`))
      const rest = rows.filter(r => r._arch || !pinnedKeys.includes(`${sp.id}:${r.id}`))
      rows = [
        ...sortByManualIds(pinned, orderIds, r => r.id),
        ...sortByManualIds(rest, orderIds, r => r.id),
      ]
    } else {
      rows.sort((a, b) => {
        const pa = !a._arch && pinnedKeys.includes(`${sp.id}:${a.id}`) ? 1 : 0
        const pb = !b._arch && pinnedKeys.includes(`${sp.id}:${b.id}`) ? 1 : 0
        if (pa !== pb) return pb - pa
        return (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0)
      })
    }
    if (qLower) {
      rows = rows.filter(s => (s.title || '').toLowerCase().includes(qLower) || (sp.name || '').toLowerCase().includes(qLower))
    }
    return rows
  }

  const handleSessionDrop = (scopeKey, orderedIds, targetId, pos) => {
    if (!dragState || dragState.kind !== 'session' || dragState.scope !== scopeKey || dragState.id === targetId) return
    const nextOrderIds = reorderIds(orderedIds, dragState.id, targetId, pos)
    setManualOrder(prev => {
      const next = { ...prev, sessions: { ...prev.sessions, [scopeKey]: nextOrderIds } }
      saveManualOrder(next)
      return next
    })
    setDragState(null)
    setDropTarget(null)
  }

  const renderSessionRow = (s, sp, { scopeKey, orderedIds, showSpaceTag = false }) => {
    const isCurrent = sp.id === noe.space?.id
    const active = mode === 'chat' && isCurrent && !s._arch && noe.idea === s.id
    const isPinned = !s._arch && pinnedKeys.includes(`${sp.id}:${s.id}`)
    const ts = shortRelTime(s.updatedAt || s.createdAt)
    const tooltip = `${s.title || '新会话'}${sp.name ? '\n工作区：' + sp.name : ''}${sp.path ? '\n' + sp.path : ''}${ts ? '\n' + ts : ''}`
    const canDrag = sortBy === 'manual' && !s._arch
    const isDragging = dragState?.kind === 'session' && dragState.scope === scopeKey && dragState.id === s.id
    const isDropBefore = dropTarget?.scope === scopeKey && dropTarget.id === s.id && dropTarget.pos === 'before'
    const isDropAfter = dropTarget?.scope === scopeKey && dropTarget.id === s.id && dropTarget.pos === 'after'

    return (
      <div
        key={(s._arch ? 'a:' : 's:') + sp.id + ':' + s.id}
        draggable={canDrag}
        onDragStart={canDrag ? e => {
          setDragState({ kind: 'session', scope: scopeKey, id: s.id })
          try { e.dataTransfer.setData('text/plain', s.id); e.dataTransfer.effectAllowed = 'move' } catch {}
        } : undefined}
        onDragOver={canDrag ? e => {
          if (!dragState || dragState.scope !== scopeKey || dragState.id === s.id) return
          e.preventDefault()
          const rect = e.currentTarget.getBoundingClientRect()
          const pos = (e.clientY - rect.top) < rect.height / 2 ? 'before' : 'after'
          if (!dropTarget || dropTarget.id !== s.id || dropTarget.pos !== pos) {
            setDropTarget({ scope: scopeKey, id: s.id, pos })
          }
        } : undefined}
        onDrop={canDrag ? e => {
          e.preventDefault()
          const rect = e.currentTarget.getBoundingClientRect()
          const pos = (e.clientY - rect.top) < rect.height / 2 ? 'before' : 'after'
          handleSessionDrop(scopeKey, orderedIds, s.id, pos)
        } : undefined}
        onDragEnd={() => { setDragState(null); setDropTarget(null) }}
        className={
          'nf-side-row' +
          (active ? ' active' : '') +
          (s._arch ? ' nf-archived-row' : '') +
          (isPinned ? ' is-pinned' : '') +
          (isDragging ? ' is-dragging' : '') +
          (isDropBefore ? ' nf-drop-before' : '') +
          (isDropAfter ? ' nf-drop-after' : '')
        }
      >
        <button
          type="button"
          title={tooltip}
          onClick={() => {
            if (s._arch) {
              run(async () => {
                await noe.request('session.restore', { spaceId: sp.id, sessionId: s.id })
                await noe.refresh()
                await loadArchivedForSpace(sp.id)
                onOpenSession(sp.id, s.id)
                toast('已恢复会话')
              })
            } else {
              onOpenSession(sp.id, s.id)
            }
          }}
        >
          {s.forkOf ? <GitFork /> : null}
          <span className="nf-row-meta">
            <span className="nf-row-title">{s.title || '新会话'}</span>
          </span>
        </button>

        <span className="nf-row-tail">
          {showSpaceTag && <span className="nf-flat-space-tag">{sp.name}</span>}
          {ts && <time className="nf-row-time">{ts}</time>}
          {isPinned && <Pin size={11} className="nf-row-pin" />}
        </span>

        {!s._arch ? (
          <div className="nf-row-quick">
            <button type="button" title="更多操作" aria-label="更多操作" onClick={e => openSessionRowMenu(e, sp.id, sp, s, isPinned)}>
              <Ellipsis size={13} />
            </button>
            <button type="button" title={`归档会话 (${fmtShortcut('⇧⌘A')})`} aria-label="归档" onClick={e => { e.stopPropagation(); run(() => archiveOneSession(sp.id, s)) }}>
              <Archive size={12} />
            </button>
            <button type="button" className={isPinned ? 'on' : ''} title={isPinned ? '取消置顶' : '置顶'} aria-label="置顶" onClick={e => { e.stopPropagation(); onTogglePin(sp.id, s.id) }}>
              <Pin size={12} />
            </button>
          </div>
        ) : (
          <div className="nf-row-quick">
            <button type="button" title="更多操作" aria-label="更多操作" onClick={e => openArchivedMenu(e, sp.id, s)}>
              <Ellipsis size={13} />
            </button>
            <button type="button" title="恢复会话" aria-label="恢复" onClick={e => {
              e.stopPropagation()
              run(async () => {
                await noe.request('session.restore', { spaceId: sp.id, sessionId: s.id })
                await noe.refresh()
                await loadArchivedForSpace(sp.id)
                toast('已恢复会话')
              })
            }}>
              <RotateCcw size={12} />
            </button>
            <button type="button" className="danger" title="彻底删除" aria-label="彻底删除" onClick={e => {
              e.stopPropagation()
              run(async () => {
                if (!await dialog('彻底删除？', `将永久删除「${s.title}」，无法恢复。`, '删除')) return
                await noe.request('session.deleteArchived', { spaceId: sp.id, sessionId: s.id })
                await loadArchivedForSpace(sp.id)
                toast('已彻底删除')
              })
            }}>
              <Trash2 size={12} />
            </button>
          </div>
        )}
      </div>
    )
  }

  const renderFlatView = () => {
    const scopeKey = '__flat__'
    const allRows = rawSpaces.flatMap(sp => getRowsForSpace(sp))
    const ordered = sortBy === 'manual'
      ? [
          ...sortByManualIds(allRows.filter(r => !r._arch && pinnedKeys.includes(`${r._space.id}:${r.id}`)), manualOrder.sessions[scopeKey] || [], r => r.id),
          ...sortByManualIds(allRows.filter(r => r._arch || !pinnedKeys.includes(`${r._space.id}:${r.id}`)), manualOrder.sessions[scopeKey] || [], r => r.id),
        ]
      : [...allRows].sort((a, b) => {
          const pa = !a._arch && pinnedKeys.includes(`${a._space.id}:${a.id}`) ? 1 : 0
          const pb = !b._arch && pinnedKeys.includes(`${b._space.id}:${b.id}`) ? 1 : 0
          if (pa !== pb) return pb - pa
          return (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0)
        })
    const orderedIds = ordered.map(r => r.id)
    const limit = expandedCount[scopeKey] || 18
    const shown = qLower ? ordered : ordered.slice(0, limit)
    const remaining = ordered.length - shown.length

    return (
      <div className="nf-ws-sessions" style={{ paddingLeft: 0 }}>
        {shown.map(s => renderSessionRow(s, s._space, { scopeKey, orderedIds, showSpaceTag: rawSpaces.length > 1 }))}
        {!shown.length && <div className="nf-ws-empty">{archiveFilter === 'only' ? '暂无已归档' : (qLower ? '无匹配对话' : '暂无对话')}</div>}
        {remaining > 0 && (
          <button type="button" className="nf-ws-more" onClick={() => setExpandedCount(p => ({ ...p, [scopeKey]: limit + 12 }))}>
            展开其余 {remaining} 个会话
          </button>
        )}
      </div>
    )
  }

  const renderSpaceGroup = sp => {
    const isCollapsed = !!collapsedSpaces[sp.id]
    const isCurrent = sp.id === noe.space?.id
    const rows = getRowsForSpace(sp)
    const orderedIds = rows.map(r => r.id)

    // In `tree` mode, group sessions attached to a manuscript (`s.workId`) beneath their manuscript node
    const treeBuckets = (() => {
      if (groupBy !== 'tree') return null
      const workIndex = new Map()
      const knownWorks = isCurrent ? (noe.connected ? noe.rows : d.db.works) : []
      for (const w of knownWorks || []) {
        const wid = w.hlink?.id || w.id
        if (wid) workIndex.set(wid, w.title || '未命名文章')
      }
      const byWork = new Map()
      const standalone = []
      for (const s of rows) {
        if (s.workId) {
          if (!byWork.has(s.workId)) byWork.set(s.workId, [])
          byWork.get(s.workId).push(s)
        } else {
          standalone.push(s)
        }
      }
      return {
        groups: [...byWork.entries()].map(([wid, items]) => ({
          workId: wid,
          title: workIndex.get(wid) || items[0]?.workTitle || '关联文稿',
          items,
        })),
        standalone,
      }
    })()

    const limit = expandedCount[sp.id] || 6
    const shownRows = qLower ? rows : rows.slice(0, limit)
    const remaining = rows.length - shownRows.length

    return (
      <div key={sp.id} className="nf-ws-group">
        <div className={'nf-ws-row' + (isCurrent ? ' is-current' : '')}>
          <button
            type="button"
            className="nf-ws-toggle"
            onClick={() => setCollapsedSpaces(p => ({ ...p, [sp.id]: !p[sp.id] }))}
            title={sp.path || sp.name}
          >
            {isCollapsed ? <ChevronRight size={13} className="nf-ws-chev" /> : <ChevronDown size={13} className="nf-ws-chev" />}
            {isCollapsed ? <Folder size={14} /> : <FolderOpen size={14} />}
            <span className="nf-ws-name">{sp.name}</span>
            {sp.available === false && <small className="nf-ws-off">离线</small>}
          </button>
          <div className="nf-ws-actions">
            <button type="button" className="nf-ws-act" title="工作区选项" onClick={e => openWorkspaceMenu(e, sp)}>
              <Ellipsis size={13} />
            </button>
            <button
              type="button"
              className="nf-ws-act"
              title={`在「${sp.name}」新建会话`}
              onClick={() => {
                setCollapsedSpaces(p => (p[sp.id] ? { ...p, [sp.id]: false } : p))
                onNewChatInSpace(sp.id)
              }}
            >
              <Plus size={13} />
            </button>
          </div>
        </div>

        {!isCollapsed && groupBy === 'tree' && treeBuckets ? (
          <div className="nf-ws-sessions">
            {treeBuckets.groups.map(grp => {
              const wk = `${sp.id}:${grp.workId}`
              const wCollapsed = !!collapsedWorks[wk]
              return (
                <div key={wk} className="nf-ws-tree-group">
                  <button
                    type="button"
                    className="nf-ws-work-row"
                    title={`点击展开/收起《${grp.title}》下的会话`}
                    onClick={() => setCollapsedWorks(p => ({ ...p, [wk]: !p[wk] }))}
                    onDoubleClick={() => {
                      if (noe.connected) noe.openWork(grp.workId, sp.id).catch(() => {})
                    }}
                  >
                    {wCollapsed ? <ChevronRight size={12} /> : <ChevronDown size={12} />}
                    <FileText size={12} />
                    <span className="nf-ws-work-title">{grp.title}</span>
                    <small>{grp.items.length}</small>
                  </button>
                  {!wCollapsed && (
                    <div className="nf-ws-tree-children">
                      {grp.items.map(s => renderSessionRow(s, sp, { scopeKey: sp.id, orderedIds }))}
                    </div>
                  )}
                </div>
              )
            })}
            {treeBuckets.standalone.map(s => renderSessionRow(s, sp, { scopeKey: sp.id, orderedIds }))}
            {!rows.length && <div className="nf-ws-empty">{archiveFilter === 'only' ? '暂无已归档' : (qLower ? '无匹配对话' : '暂无对话')}</div>}
          </div>
        ) : !isCollapsed && (
          <div className="nf-ws-sessions">
            {shownRows.map(s => renderSessionRow(s, sp, { scopeKey: sp.id, orderedIds }))}
            {!shownRows.length && <div className="nf-ws-empty">{archiveFilter === 'only' ? '暂无已归档' : (qLower ? '无匹配对话' : '暂无对话')}</div>}
            {remaining > 0 && (
              <button type="button" className="nf-ws-more" onClick={() => setExpandedCount(p => ({ ...p, [sp.id]: limit + 8 }))}>
                展开其余 {remaining} 个会话
              </button>
            )}
          </div>
        )}
      </div>
    )
  }

  return (
    <>
      <div className="nf-side-ws-head">
        <span>工作区</span>
        <span className="nf-spacer" />
        <button type="button" className={'nf-mini-ico' + (searching ? ' on' : '')} title={`搜索会话 (${fmtShortcut('⌘K')})`} onClick={() => {
          setSearching(v => !v)
          if (!searching) requestAnimationFrame(() => $('#nf-side-search')?.focus())
          else setQuery('')
        }}>
          <Search size={13} />
        </button>
        <button
          type="button"
          className={'nf-mini-ico' + (!isDefaultView ? ' on' : '')}
          title="分组、排序与筛选会话"
          onClick={openViewMenu}
        >
          <IconFilter size={13} />
        </button>
        <button type="button" className="nf-mini-ico" title="选择或新建工作区文件夹" onClick={openAddSpacePicker}>
          <FolderPlus size={13} />
        </button>
      </div>

      {searching && (
        <div className="nf-side-search-wrap">
          <Search size={13} />
          <input
            id="nf-side-search"
            type="search"
            placeholder="搜索会话标题…"
            value={query}
            onChange={e => setQuery(e.target.value)}
            onKeyDown={e => { if (e.key === 'Escape') { setSearching(false); setQuery('') } }}
          />
        </div>
      )}

      <div className="nf-side-scroll">
        {!spaces.length ? (
          <div className="nf-ws-empty-state">
            <p>还没有连接工作区文件夹</p>
            <div className="nf-ws-empty-actions">
              <button type="button" onClick={() => run(() => noe.mountSpace())}>选择或新建文件夹…</button>
            </div>
          </div>
        ) : (
          groupBy === 'flat' ? renderFlatView() : spaces.map(renderSpaceGroup)
        )}
      </div>
    </>
  )
}

registerUIPlugin({
  id: 'ui-plugin-workspace-tree',
  name: '工作区与会话树',
  description: '提供按工作区 / 按工作区树 / 单列表分组、手动拖拽 / 最近更新排序与归档筛选的完整视图引擎。',
  slots: ['sidebar.body'],
  kernelPlugins: ['plugin-workspace-works', 'plugin-memory-skills'],
  sidebarWidgets: [
    { id: 'workspace-tree', order: 10, component: WorkspaceTreePanel },
  ],
  commands: [
    { id: 'workspace.searchSessions', label: '搜索会话', shortcut: fmtShortcut('⌘K') },
  ],
})
