import React, { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import {
  PanelLeft, Plus, ChevronLeft, ChevronRight, ChevronDown, Ellipsis,
  MessageSquare, Sparkles, Archive, RotateCcw, Trash2, Search, LayoutList, UserCircle2, List,
  Pin, Check, X
} from 'lucide-react'
import { desk as d } from './services/desk.js'
import { noe } from './hearth.js'
import { PartnerAvatar, parsePartnerAvatar } from './BrandMark.jsx'
import { SecondarySidebarShell } from './components/SecondarySidebarShell.tsx'
import { useWorkbenchVersion } from './workbench/store.js'
import { dialog, openMenu, run, toast } from './ui.js'
import { fmtShortcut } from './platform.js'
import {
  store as noeStore,
  subscribe as subscribeNoe,
  readVersion as readNoeVersion,
  isSessionBusy,
} from './noe-store.js'

const useNoeVersion = () => useSyncExternalStore(subscribeNoe, readNoeVersion)

const ENGINE_SHORT_NAMES = {
  'hearth-native': 'Hearth',
  codex: 'Codex',
  antigravity: 'Antigravity',
  'deepseek-harness': 'DeepSeek Harness',
}

function partnerEngineLabel(p) {
  const id = p?.engineId || 'hearth-native'
  return ENGINE_SHORT_NAMES[id] || id
}

function partnerWorkspaceName(p) {
  const raw = String(p?.defaultWorkspace || '').trim().replace(/[\\/]+$/, '')
  if (!raw) return ''
  return raw.split(/[\\/]/).filter(Boolean).pop() || ''
}

function formatPartnerSubtitle(p) {
  const engine = partnerEngineLabel(p)
  const wsName = partnerWorkspaceName(p)
  const secondary = wsName || p?.role || p?.lastPreview || '常驻伙伴'
  return `${engine} · ${secondary}`
}

function formatPartnerTitle(p) {
  const engine = partnerEngineLabel(p)
  const wsPath = String(p?.defaultWorkspace || '').trim()
  const parts = [engine]
  if (wsPath) parts.push(`工作区 ${wsPath}`)
  if (p?.role) parts.push(p.role)
  return parts.join(' · ')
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

export function Sidebar({
  mode,
  onToggleSidebar,
  onOpenSettings,
  onOpenRoster,
  activePartnerId = 'noe',
  activePartnerSessionId = '',
  onSelectPartner,
  onOpenPartner,
  onSelectPartnerSession,
}) {
  useWorkbenchVersion()
  useNoeVersion()

  const partners = useMemo(() => {
    if (Array.isArray(noe.partners) && noe.partners.length > 0) return noe.partners
    return [{
      id: 'noe',
      spaceId: 'partner:noe',
      name: 'Susie',
      role: '空间协调者 · 创作主理人',
      avatar: 'core',
      isCoordinator: true,
      builtin: true,
      activeSessionId: '',
      lastPreview: '统筹分派专职伙伴，跟进进度与收件箱交付',
      updatedAt: 0,
      turns: 0,
      sessionCount: 0,
    }]
  }, [noe.partners])

  const activePartnerIdx = Math.max(0, partners.findIndex(p => p.id === activePartnerId))
  const activePartner = partners[activePartnerIdx] || partners[0]
  const partnerSpaceId = activePartner.spaceId || `partner:${activePartner.id}`

  const [partnerViewMode, setPartnerViewMode] = useState(() => {
    const saved = d.layout?.partnerViewMode || d.prefs?.partnerViewMode
    return (saved === 'stage' || saved === 'list' || saved === 'compact') ? saved : 'stage'
  })
  const [query, setQuery] = useState('')
  const [renamingId, setRenamingId] = useState('')
  const [renameDraft, setRenameDraft] = useState('')
  const [archivedSessions, setArchivedSessions] = useState([])
  const [archivedOpen, setArchivedOpen] = useState(false)
  const [selectMode, setSelectMode] = useState(false)
  const [selectedIds, setSelectedIds] = useState([])
  const renameInputRef = useRef(null)

  useEffect(() => {
    setSelectMode(false)
    setSelectedIds([])
  }, [activePartnerId])

  const changePartnerViewMode = nextMode => {
    setPartnerViewMode(nextMode)
    try {
      d.remember?.({ partnerViewMode: nextMode })
    } catch {}
  }

  const refreshArchived = React.useCallback(async (sid = partnerSpaceId) => {
    if (!noe.connected || !sid) {
      setArchivedSessions([])
      return []
    }
    try {
      const list = await noe.request('session.listArchived', { spaceId: sid })
      const rows = Array.isArray(list) ? list : []
      setArchivedSessions(rows)
      return rows
    } catch {
      return []
    }
  }, [partnerSpaceId])

  useEffect(() => {
    setArchivedOpen(false)
    if (!noe.connected || !activePartner?.id) {
      setArchivedSessions([])
      return
    }
    if (!Array.isArray(noe.partnerSessionsByPartner?.[activePartner.id])) {
      noe.listPartnerSessions?.(activePartner.id).catch(() => {})
    }
    refreshArchived(partnerSpaceId)
  }, [noe.connected, activePartner?.id, partnerSpaceId, refreshArchived])

  useEffect(() => {
    if (renamingId) {
      requestAnimationFrame(() => {
        renameInputRef.current?.focus()
        renameInputRef.current?.select()
      })
    }
  }, [renamingId])

  const qLower = query.trim().toLowerCase()

  const filteredPartners = useMemo(() => {
    if (!qLower) return partners
    return partners.filter(p =>
      String(p.name || '').toLowerCase().includes(qLower)
      || String(p.role || '').toLowerCase().includes(qLower)
      || partnerEngineLabel(p).toLowerCase().includes(qLower)
      || String(p.defaultWorkspace || '').toLowerCase().includes(qLower)
    )
  }, [partners, qLower])

  const partnerSessions = useMemo(() => {
    const raw = noe.partnerSessionsByPartner?.[activePartner.id]
      || noe.sessionsBySpace?.[partnerSpaceId]
      || []
    return [...raw]
      .filter(s => s && !s.archived && s.kind !== 'task_run')
      .filter(s => !qLower || String(s.title || '').toLowerCase().includes(qLower))
      .sort((a, b) => (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0))
  }, [noe.partnerSessionsByPartner, noe.sessionsBySpace, activePartner.id, partnerSpaceId, qLower])

  const effectiveSessionId = activePartnerSessionId || activePartner.activeSessionId || partnerSessions[0]?.id || ''

  const cyclePartner = delta => {
    if (partners.length <= 1) return
    const nextIdx = (activePartnerIdx + delta + partners.length) % partners.length
    const next = partners[nextIdx]
    if (!next) return
    setRenamingId('')
    onSelectPartner?.(next.id)
  }

  const handleAvatarClick = (pid = activePartner.id) => {
    onOpenPartner?.(pid)
    requestAnimationFrame(() => {
      window.dispatchEvent(new CustomEvent('focus-composer', { detail: { pulse: true } }))
    })
  }

  const handleNewDialogueTopic = () => {
    run(async () => {
      if (!noe.connected) {
        toast('Hearth 内核尚未连接')
        return
      }
      const res = await noe.newPartnerTopic?.(activePartner.id)
      const nextSid = res?.session?.id || res?.activeSessionId || ''
      if (nextSid) onSelectPartnerSession?.(activePartner.id, nextSid)
      else onOpenPartner?.(activePartner.id)
      toast(`已与 ${activePartner.name} 开启新对话`)
      requestAnimationFrame(() => {
        window.dispatchEvent(new CustomEvent('focus-composer', { detail: { pulse: true } }))
      })
    })
  }

  const startRenameTopic = session => {
    setRenamingId(session.id)
    setRenameDraft(session.title || '')
  }

  const commitRenameTopic = session => {
    const clean = String(renameDraft || '').trim()
    setRenamingId('')
    if (!clean || clean === (session.title || '').trim()) return
    run(async () => {
      await noe.request('session.rename', {
        spaceId: partnerSpaceId,
        sessionId: session.id,
        title: clean,
      })
      await Promise.all([
        noe.listPartnerSessions?.(activePartner.id).catch(() => {}),
        noe.refreshPartners?.().catch(() => {}),
      ])
      toast('已重命名对话')
    })
  }

  const archiveTopic = session => {
    run(async () => {
      if (isSessionBusy(partnerSpaceId, session.id)) {
        toast('该对话仍在运行中，请先停止后再归档')
        return
      }
      const ok = await dialog(
        '归档此对话？',
        `「${session.title || '未命名对话'}」将移入底部「已归档」列表，随时可恢复或彻底删除。`,
        '归档'
      )
      if (!ok) return
      await noe.request('session.archive', {
        spaceId: partnerSpaceId,
        sessionId: session.id,
      })
      const remaining = await noe.listPartnerSessions?.(activePartner.id)
      await Promise.all([
        noe.refreshPartners?.().catch(() => {}),
        refreshArchived(partnerSpaceId),
      ])
      if (effectiveSessionId === session.id) {
        const nextRow = (remaining || []).find(item => item.id !== session.id)
        if (nextRow?.id) onSelectPartnerSession?.(activePartner.id, nextRow.id)
        else onSelectPartnerSession?.(activePartner.id, '')
      }
      toast('已归档对话')
    })
  }

  const restoreArchivedTopic = session => {
    run(async () => {
      await noe.request('session.restore', {
        spaceId: partnerSpaceId,
        sessionId: session.id,
      })
      await Promise.all([
        noe.listPartnerSessions?.(activePartner.id).catch(() => {}),
        noe.refreshPartners?.().catch(() => {}),
        refreshArchived(partnerSpaceId),
      ])
      onSelectPartnerSession?.(activePartner.id, session.id)
      toast(`已恢复对话「${session.title || '未命名对话'}」`)
    })
  }

  const deleteArchivedTopic = session => {
    run(async () => {
      const ok = await dialog(
        '彻底删除已归档对话？',
        `将永久删除「${session.title || '未命名对话'}」，无法恢复（已收入语料库的素材不受影响）。`,
        '彻底删除'
      )
      if (!ok) return
      await noe.request('session.deleteArchived', {
        spaceId: partnerSpaceId,
        sessionId: session.id,
      })
      await refreshArchived(partnerSpaceId)
      toast('已彻底删除对话')
    })
  }

  const deleteTopicDirectly = session => {
    run(async () => {
      if (isSessionBusy(partnerSpaceId, session.id)) {
        toast('该对话仍在运行中，请先停止后再删除')
        return
      }
      const ok = await dialog(
        '永久删除此对话？',
        `将永久删除「${session.title || '未命名对话'}」及其关联的临时空间文件，无法恢复（语料库、作品库与已挂载的本机文件夹不受影响）。`,
        '永久删除'
      )
      if (!ok) return
      await noe.request('session.delete', {
        spaceId: partnerSpaceId,
        sessionId: session.id,
      })
      const remaining = await noe.listPartnerSessions?.(activePartner.id)
      await Promise.all([
        noe.refreshPartners?.().catch(() => {}),
        refreshArchived(partnerSpaceId),
      ])
      if (effectiveSessionId === session.id) {
        const nextRow = (remaining || []).find(item => item.id !== session.id)
        if (nextRow?.id) onSelectPartnerSession?.(activePartner.id, nextRow.id)
        else onSelectPartnerSession?.(activePartner.id, '')
      }
      toast('已永久删除对话并清理临时目录')
    })
  }

  const togglePinTopic = session => {
    run(async () => {
      const nextPinned = !session.pinned
      await noe.request('session.pin', {
        spaceId: partnerSpaceId,
        sessionId: session.id,
        pinned: nextPinned,
      })
      await noe.listPartnerSessions?.(activePartner.id).catch(() => {})
      toast(nextPinned ? '已置顶对话' : '已取消置顶')
    })
  }

  const bindTopicDirectory = (session, targetPath) => {
    run(async () => {
      if (!targetPath) {
        await noe.setSessionWorkspace(partnerSpaceId, session.id, { workspaceMode: 'sandbox' })
        toast('已切换为「临时空间」')
      } else {
        await noe.setSessionWorkspace(partnerSpaceId, session.id, { workspaceMode: 'mounted', mountedPath: targetPath })
        const shortName = String(targetPath).split(/[\\/]/).filter(Boolean).pop() || targetPath
        toast(`已更换工作目录：${shortName}`)
      }
      await noe.listPartnerSessions?.(activePartner.id).catch(() => {})
    })
  }

  const pickDirectoryForTopic = session => {
    run(async () => {
      const picked = await d.call('hearthPick')
      if (!picked?.path) return
      const name = picked.name || String(picked.path).split(/[\\/]/).filter(Boolean).pop() || picked.path
      await noe.addWorkspace(picked.path, name)
      await noe.setSessionWorkspace(partnerSpaceId, session.id, { workspaceMode: 'mounted', mountedPath: picked.path })
      await noe.listPartnerSessions?.(activePartner.id).catch(() => {})
      toast(`已挂载工作区：${name}`)
    })
  }

  const copySessionId = session => {
    try {
      navigator.clipboard?.writeText(session.id)
      toast(`已复制 Session ID：${session.id}`)
    } catch {
      toast(session.id)
    }
  }

  const toggleSelectId = id => {
    setSelectedIds(prev => (prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]))
  }

  const runBatchArchive = () => {
    if (!selectedIds.length) return
    run(async () => {
      let count = 0
      for (const sid of selectedIds) {
        if (isSessionBusy(partnerSpaceId, sid)) continue
        await noe.request('session.archive', { spaceId: partnerSpaceId, sessionId: sid }).catch(() => {})
        count++
      }
      setSelectMode(false)
      setSelectedIds([])
      const remaining = await noe.listPartnerSessions?.(activePartner.id)
      await Promise.all([noe.refreshPartners?.().catch(() => {}), refreshArchived(partnerSpaceId)])
      if (selectedIds.includes(effectiveSessionId)) {
        const nextRow = (remaining || [])[0]
        onSelectPartnerSession?.(activePartner.id, nextRow?.id || '')
      }
      toast(`已批量归档 ${count} 条对话`)
    })
  }

  const runBatchDelete = () => {
    if (!selectedIds.length) return
    run(async () => {
      const ok = await dialog(
        `永久删除所选 ${selectedIds.length} 条对话？`,
        '将永久删除所选对话及其关联的临时空间文件，无法恢复（语料库、作品库与本机项目目录不受影响）。',
        '批量删除'
      )
      if (!ok) return
      let count = 0
      for (const sid of selectedIds) {
        if (isSessionBusy(partnerSpaceId, sid)) continue
        await noe.request('session.delete', { spaceId: partnerSpaceId, sessionId: sid }).catch(() => {})
        count++
      }
      setSelectMode(false)
      setSelectedIds([])
      const remaining = await noe.listPartnerSessions?.(activePartner.id)
      await Promise.all([noe.refreshPartners?.().catch(() => {}), refreshArchived(partnerSpaceId)])
      if (selectedIds.includes(effectiveSessionId)) {
        const nextRow = (remaining || [])[0]
        onSelectPartnerSession?.(activePartner.id, nextRow?.id || '')
      }
      toast(`已删除 ${count} 条对话并清理临时目录`)
    })
  }

  const openTopicMenu = (e, session) => {
    e.preventDefault()
    e.stopPropagation()
    const isMounted = session.workspaceMode === 'mounted' && !!session.mountedPath
    const workspaces = Array.isArray(noe.settings?.workspaces) ? noe.settings.workspaces : []
    openMenu(e.currentTarget, [
      {
        label: '重命名',
        icon: 'pencil',
        onClick: () => startRenameTopic(session),
      },
      {
        label: isMounted ? '更换工作区…' : '添加并绑定工作区…',
        icon: 'folder-open',
        onClick: () => pickDirectoryForTopic(session),
      },
      ...(isMounted ? [{
        label: '切回临时空间',
        icon: 'restore',
        onClick: () => bindTopicDirectory(session, ''),
      }] : workspaces.slice(0, 5).map(ws => ({
        label: `绑定至「${ws.name}」`,
        icon: 'folder',
        onClick: () => bindTopicDirectory(session, ws.path),
      }))),
      null,
      {
        label: session.pinned ? '取消置顶' : '置顶',
        icon: session.pinned ? 'pin-off' : 'pin',
        checked: !!session.pinned,
        onClick: () => togglePinTopic(session),
      },
      {
        label: '选择（批量管理）',
        icon: 'list-checks',
        onClick: () => {
          setSelectMode(true)
          setSelectedIds([session.id])
        },
      },
      null,
      {
        label: '复制 Session ID',
        icon: 'copy',
        onClick: () => copySessionId(session),
      },
      {
        label: '归档对话',
        icon: 'archive',
        onClick: () => archiveTopic(session),
      },
      {
        label: '删除对话',
        icon: 'trash',
        cls: 'danger',
        onClick: () => deleteTopicDirectly(session),
      },
    ], true)
  }

  const openViewModeMenu = e => {
    openMenu(e.currentTarget, [
      '伙伴显示形态',
      {
        label: '舞台卡片（Susie 特色）',
        checked: partnerViewMode === 'stage',
        onClick: () => changePartnerViewMode('stage'),
      },
      {
        label: '标准列表',
        checked: partnerViewMode === 'list',
        onClick: () => changePartnerViewMode('list'),
      },
      {
        label: '紧凑列表',
        checked: partnerViewMode === 'compact',
        onClick: () => changePartnerViewMode('compact'),
      },
      null,
      {
        label: '管理伙伴与人设…',
        icon: 'sliders',
        onClick: () => (onOpenRoster ? onOpenRoster() : onOpenSettings?.('partners')),
      },
    ], true)
  }

  const openAvatarMenu = e => {
    e.preventDefault()
    openMenu(e.currentTarget, [
      {
        label: `与 ${activePartner.name} 开启新对话`,
        icon: 'plus',
        onClick: handleNewDialogueTopic,
      },
      null,
      {
        label: '管理伙伴与人设…',
        icon: 'sliders',
        onClick: () => (onOpenRoster ? onOpenRoster() : onOpenSettings?.('partners')),
      },
    ], true)
  }

  const isPartnerRunning = p => {
    const pSid = p.spaceId || `partner:${p.id}`
    const rows = noe.partnerSessionsByPartner?.[p.id] || []
    if (rows.some(s => isSessionBusy(pSid, s.id))) return true
    if (p.activeSessionId && isSessionBusy(pSid, p.activeSessionId)) return true
    if (noeStore.partnerTasks) {
      for (const task of noeStore.partnerTasks.values()) {
        if (task.partnerId === p.id && task.status === 'running') return true
      }
    }
    return false
  }

  return (
    <SecondarySidebarShell
      title="对话"
      offline={!noe.connected}
      primaryAction={{
        icon: Plus,
        title: `与 ${activePartner.name} 开启新对话`,
        ariaLabel: `与 ${activePartner.name} 开启新对话`,
        onClick: handleNewDialogueTopic,
      }}
      onToggleCollapse={onToggleSidebar}
      collapseTitle={`收起对话栏 (${fmtShortcut('⌘\\')})`}
      search={{
        id: 'nf-side-search',
        value: query,
        onChange: setQuery,
        placeholder: '搜索伙伴或对话…',
      }}
    >
      <div className="nf-roster-bar">
        <span>伙伴（{partners.length}）</span>
        <div className="nf-roster-bar-acts">
          <button
            type="button"
            className="nf-icon-btn"
            title="切换伙伴显示形态（舞台卡片 / 列表 / 紧凑列表）"
            aria-label="切换伙伴显示形态"
            onClick={openViewModeMenu}
          >
            {partnerViewMode === 'stage' ? <UserCircle2 size={13.5} /> : partnerViewMode === 'compact' ? <List size={13.5} /> : <LayoutList size={13.5} />}
          </button>
        </div>
      </div>

      {partnerViewMode === 'stage' ? (
        <div className="nf-partner-stage" aria-label="当前伙伴" style={{ paddingTop: 4, paddingBottom: 8 }}>
          {(() => {
            const parsedAv = parsePartnerAvatar(activePartner.avatar || 'core')
            const isFullBleedAv = parsedAv.kind === 'character' || parsedAv.kind === 'image' || parsedAv.kind === 'shape' || parsedAv.kind === 'emoji' || (parsedAv.kind === 'brand' && parsedAv.variant === 'core')
            return (
              <div className="nf-partner-carousel">
                {partners.length > 1 && (
                  <button
                    type="button"
                    className="nf-partner-arrow prev"
                    aria-label="上一位伙伴"
                    title="切换上一位伙伴"
                    onClick={() => cyclePartner(-1)}
                  >
                    <ChevronLeft size={15} />
                  </button>
                )}

                <button
                  type="button"
                  className={
                    'nf-partner-hero-avatar'
                    + (mode === 'partner' ? ' is-active' : '')
                    + (isFullBleedAv ? ' is-full' : '')
                  }
                  title={`与 ${activePartner.name} 对话`}
                  onClick={() => handleAvatarClick(activePartner.id)}
                  onContextMenu={openAvatarMenu}
                >
                  <span className={'nf-partner-av-pop' + (isFullBleedAv ? ' is-full' : '')}>
                    <PartnerAvatar
                      avatar={activePartner.avatar || 'core'}
                      name={activePartner.name}
                      size={isFullBleedAv ? 49 : 28}
                      interactive={false}
                    />
                  </span>
                </button>

                {partners.length > 1 && (
                  <button
                    type="button"
                    className="nf-partner-arrow next"
                    aria-label="下一位伙伴"
                    title="切换下一位伙伴"
                    onClick={() => cyclePartner(1)}
                  >
                    <ChevronRight size={15} />
                  </button>
                )}
              </div>
            )
          })()}

          <button
            type="button"
            className="nf-partner-hero-meta nf-partner-meta-pop"
            onClick={() => handleAvatarClick(activePartner.id)}
            onContextMenu={openAvatarMenu}
            title={formatPartnerTitle(activePartner)}
          >
            <strong style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
              {isPartnerRunning(activePartner) && (
                <i className="nf-swarm-live-dot" aria-label="运行中" style={{ width: 6, height: 6 }} />
              )}
              <span>{activePartner.name}</span>
            </strong>
            <small>{formatPartnerSubtitle(activePartner)}</small>
          </button>

          {partners.length > 1 && (
            <div className="nf-partner-dots" role="tablist" aria-label="选择伙伴">
              {partners.map((p, idx) => (
                <button
                  key={p.id}
                  type="button"
                  role="tab"
                  aria-selected={idx === activePartnerIdx}
                  aria-label={p.name}
                  title={`${p.name} · ${p.role || ''}`}
                  className={'nf-partner-dot' + (idx === activePartnerIdx ? ' active' : '')}
                  onClick={() => {
                    setRenamingId('')
                    onSelectPartner?.(p.id)
                  }}
                />
              ))}
            </div>
          )}
        </div>
      ) : (
        <div className="nf-roster-list" role="listbox" aria-label="常驻伙伴列表">
          {filteredPartners.map(p => {
            const isSel = p.id === activePartner.id
            const running = isPartnerRunning(p)
            const compact = partnerViewMode === 'compact'
            return (
              <button
                key={p.id}
                type="button"
                role="option"
                aria-selected={isSel}
                title={formatPartnerTitle(p)}
                className={'nf-roster-item' + (isSel ? ' active' : '') + (compact ? ' is-compact' : '')}
                onClick={() => {
                  setRenamingId('')
                  onSelectPartner?.(p.id)
                  handleAvatarClick(p.id)
                }}
              >
                <span className="nf-roster-av-wrap">
                  <PartnerAvatar avatar={p.avatar || 'core'} name={p.name} size={compact ? 22 : 30} interactive={false} />
                  {running && <i className="nf-roster-run-dot" aria-label="运行中" />}
                </span>
                <span className="nf-roster-body">
                  <span className="nf-roster-top">
                    <span className="nf-roster-name">{p.name}</span>
                    {p.isCoordinator && <span className="nf-roster-tag">协调者</span>}
                  </span>
                  {!compact && (
                    <span className="nf-roster-sub">{formatPartnerSubtitle(p)}</span>
                  )}
                </span>
              </button>
            )
          })}
        </div>
      )}

      <div className="nf-roster-divider" />

      <div className="nf-threads-head">
        <span>{activePartner.name} 的对话</span>
        {selectMode && (
          <button
            type="button"
            className="nf-threads-cancel-sel"
            onClick={() => { setSelectMode(false); setSelectedIds([]) }}
          >
            <X size={11.5} />
            <span>完成</span>
          </button>
        )}
      </div>

      {selectMode && (
        <div className="nf-topic-batch-bar">
          <span>已选 {selectedIds.length} 项</span>
          <div className="nf-topic-batch-acts">
            <button type="button" className="nf-btn-soft" disabled={!selectedIds.length} onClick={runBatchArchive}>
              归档
            </button>
            <button type="button" className="nf-btn-soft danger" disabled={!selectedIds.length} onClick={runBatchDelete}>
              删除
            </button>
          </div>
        </div>
      )}

      <div className="nf-side-scroll nf-topic-scroll" role="list" aria-label={`${activePartner.name} 的对话列表`} style={{ flex: 1, minHeight: 0 }}>
        {partnerSessions.length === 0 ? (
          <div className="nf-topic-empty">
            <Sparkles size={15} />
            <span>点击上方「+」开始和 {activePartner.name} 聊聊</span>
          </div>
        ) : (
          partnerSessions.map(s => {
            const isActive = !selectMode && mode === 'partner' && s.id === effectiveSessionId
            const isChecked = selectMode && selectedIds.includes(s.id)
            const isBusy = isSessionBusy(partnerSpaceId, s.id)
            const isRenaming = renamingId === s.id
            const title = s.title || '新对话'
            const relTime = shortRelTime(s.updatedAt || s.createdAt)
            return (
              <div
                key={s.id}
                role="listitem"
                className={'nf-topic-row' + (isActive ? ' active' : '') + (isChecked ? ' is-selected' : '') + (isRenaming ? ' is-renaming' : '')}
                onContextMenu={e => openTopicMenu(e, s)}
              >
                {isRenaming ? (
                  <input
                    ref={renameInputRef}
                    type="text"
                    className="nf-topic-rename-input"
                    value={renameDraft}
                    onChange={e => setRenameDraft(e.target.value)}
                    onBlur={() => commitRenameTopic(s)}
                    onKeyDown={e => {
                      if (e.key === 'Enter') { e.preventDefault(); commitRenameTopic(s) }
                      else if (e.key === 'Escape') { e.preventDefault(); setRenamingId('') }
                    }}
                  />
                ) : (
                  <>
                    <button
                      type="button"
                      className="nf-topic-main"
                      onClick={() => (selectMode ? toggleSelectId(s.id) : onSelectPartnerSession?.(activePartner.id, s.id))}
                      onDoubleClick={() => { if (!selectMode) startRenameTopic(s) }}
                    >
                      {selectMode ? (
                        <span className={'nf-topic-checkbox' + (isChecked ? ' checked' : '')} aria-hidden="true">
                          {isChecked && <Check size={10} strokeWidth={2.8} />}
                        </span>
                      ) : isBusy ? (
                        <i className="nf-topic-run-dot" aria-label="运行中" />
                      ) : s.pinned ? (
                        <Pin size={12} className="nf-topic-pin-ico" aria-label="已置顶" />
                      ) : (
                        <MessageSquare size={13} className="nf-topic-ico" />
                      )}
                      <span className="nf-topic-title">{title}</span>
                      {relTime && <time className="nf-topic-time">{relTime}</time>}
                    </button>
                    {!selectMode && (
                      <button
                        type="button"
                        className="nf-topic-more"
                        aria-label="对话操作"
                        title="更多操作"
                        onClick={e => openTopicMenu(e, s)}
                      >
                        <Ellipsis size={13} />
                      </button>
                    )}
                  </>
                )}
              </div>
            )
          })
        )}

        {archivedSessions.length > 0 && (
          <div className="nf-archived-sec">
            <button
              type="button"
              className={'nf-archived-toggle' + (archivedOpen ? ' open' : '')}
              aria-expanded={archivedOpen}
              onClick={() => setArchivedOpen(v => !v)}
            >
              {archivedOpen ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
              <Archive size={12} />
              <span>已归档</span>
              <em>{archivedSessions.length}</em>
            </button>

            {archivedOpen && (
              <div className="nf-archived-list" role="list" aria-label="已归档对话">
                {archivedSessions.map(s => (
                  <div key={s.id} role="listitem" className="nf-archived-row">
                    <span className="nf-archived-title" title={s.title || '未命名对话'}>
                      {s.title || '未命名对话'}
                    </span>
                    <div className="nf-archived-acts">
                      <button
                        type="button"
                        className="nf-archived-act"
                        title="恢复对话"
                        aria-label="恢复对话"
                        onClick={() => restoreArchivedTopic(s)}
                      >
                        <RotateCcw size={12} />
                      </button>
                      <button
                        type="button"
                        className="nf-archived-act danger"
                        title="彻底删除"
                        aria-label="彻底删除"
                        onClick={() => deleteArchivedTopic(s)}
                      >
                        <Trash2 size={12} />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </SecondarySidebarShell>
  )
}
