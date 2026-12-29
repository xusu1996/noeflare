import React, { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import {
  PanelLeft, Plus, ChevronLeft, ChevronRight, ChevronDown, Ellipsis, MessageSquare, Sparkles, Archive, RotateCcw, Trash2, Download
} from 'lucide-react'
import { IconSettings } from './AppIcon.jsx'
import { UpdateModal } from './components/UpdateModal.tsx'
import { desk as d } from './services/desk.js'
import { noe } from './hearth.js'
import { BrandMark, PartnerAvatar, parsePartnerAvatar } from './BrandMark.jsx'
import { ErrorBoundary, UnderlineTabs } from './Primitives.jsx'
import { MotionSwitch } from './motion.js'
import { getNavItems, getSidebarWidgets } from './workbench/registry.js'
import { useWorkbenchVersion } from './workbench/store.js'
import { getActiveAccount } from './OnboardingGate.jsx'
import { dialog, openMenu, run, toast } from './ui.js'
import { fmtShortcut } from './platform.js'
import {
  subscribe as subscribeNoe,
  readVersion as readNoeVersion,
  getRunningFlowCounts,
  isSessionBusy,
} from './noe-store.js'

const visibleWorks = () => d.gallery().filter(x => x.status !== 'trash')
const useNoeVersion = () => useSyncExternalStore(subscribeNoe, readNoeVersion)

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
  onSetMode,
  sidebarFlow = 'dialogue',
  onSetSidebarFlow,
  sidebarOpen,
  onToggleSidebar,
  onOpenSettings,
  onNewWork,
  activePartnerId = 'noe',
  activePartnerSessionId = '',
  onSelectPartner,
  onOpenPartner,
  onSelectPartnerSession,
  activeWorkId = '',
  activeBoundSessionId = null,
  sessionSheetOpen = false,
  onOpenWork,
  onOpenWorkSession,
  onOpenWorksGallery,
  onNewWorkInSpace,
  onOpenNewCreation,
  onCompleteWork,
  onPreviewWork,
  onCheckoutRevision,
  onOpenDerive,
  onDeleteChildPage,
  onPromoteChildPage,
  pinnedKeys,
  onTogglePin,
}) {
  useWorkbenchVersion()
  useNoeVersion()

  const navItems = getNavItems()
  const fixedNavItems = navItems.filter(item => item.id !== 'new-work')
  const widgets = getSidebarWidgets()

  const counts = {
    articles: visibleWorks().length,
    corpus: d.corpus.length,
    automations: (noe.automations || []).filter(a => a.enabled).length,
  }

  const partners = useMemo(() => {
    if (Array.isArray(noe.partners) && noe.partners.length > 0) return noe.partners
    return [{
      id: 'noe',
      spaceId: 'partner:noe',
      name: 'Susie',
      role: '创作伙伴',
      avatar: 'core',
      builtin: true,
      activeSessionId: '',
      lastPreview: '随时聊聊选题、语料或安排自动化巡检',
      updatedAt: 0,
      turns: 0,
      sessionCount: 0,
    }]
  }, [noe.partners])

  const activePartnerIdx = Math.max(0, partners.findIndex(p => p.id === activePartnerId))
  const activePartner = partners[activePartnerIdx] || partners[0]
  const partnerSpaceId = activePartner.spaceId || `partner:${activePartner.id}`

  const [renamingId, setRenamingId] = useState('')
  const [renameDraft, setRenameDraft] = useState('')
  const [partnerDir, setPartnerDir] = useState(1)
  const [archivedSessions, setArchivedSessions] = useState([])
  const [archivedOpen, setArchivedOpen] = useState(false)
  const [updateModalOpen, setUpdateModalOpen] = useState(false)
  const renameInputRef = useRef(null)
  const updateState = d.updateState
  const hasNewUpdate = updateState?.status === 'available' && !!updateState?.latestVersion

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

  const partnerSessions = useMemo(() => {
    const raw = noe.partnerSessionsByPartner?.[activePartner.id]
      || noe.sessionsBySpace?.[partnerSpaceId]
      || []
    return [...raw]
      .filter(s => s && !s.archived)
      .sort((a, b) => (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0))
  }, [noe.partnerSessionsByPartner, noe.sessionsBySpace, activePartner.id, partnerSpaceId])

  const effectiveSessionId = activePartnerSessionId || activePartner.activeSessionId || partnerSessions[0]?.id || ''
  const runningCounts = getRunningFlowCounts()

  const activeAccount = getActiveAccount(d.prefs)
  const appInfo = d.appInfo || { displayName: 'susietest', brandLabel: 'susietest', badge: '' }
  const userName = activeAccount?.displayName || d.prefs.displayName || '本地用户'
  const userSub = activeAccount?.handle || appInfo.displayName
  const avatarBg = activeAccount?.avatarColor || d.prefs.avatarColor || ''

  const cyclePartner = delta => {
    if (partners.length <= 1) return
    const nextIdx = (activePartnerIdx + delta + partners.length) % partners.length
    const next = partners[nextIdx]
    if (!next) return
    setPartnerDir(delta >= 0 ? 1 : -1)
    setRenamingId('')
    onSelectPartner?.(next.id)
  }

  const handleAvatarClick = () => {
    if (sidebarFlow === 'dialogue') {
      onOpenPartner?.(activePartner.id)
      requestAnimationFrame(() => {
        window.dispatchEvent(new CustomEvent('focus-composer', { detail: { pulse: true } }))
      })
    } else {
      onOpenPartner?.(activePartner.id)
      requestAnimationFrame(() => {
        window.dispatchEvent(new CustomEvent('focus-composer', { detail: { pulse: true } }))
      })
    }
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
      toast('已归档对话，可在列表底部「已归档」中恢复')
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

  const openTopicMenu = (e, session) => {
    e.preventDefault()
    e.stopPropagation()
    openMenu(e.currentTarget, [
      {
        label: '重命名',
        icon: 'pencil',
        onClick: () => startRenameTopic(session),
      },
      null,
      {
        label: '归档对话',
        icon: 'archive',
        cls: 'danger',
        onClick: () => archiveTopic(session),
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
        label: '管理伙伴与模式…',
        icon: 'sliders',
        onClick: () => onOpenSettings?.('partners'),
      },
    ], true)
  }

  return (
    <>
      {/* ── Zone 1: Top Fixed Navigation (Brand + Collapse + 3 Pinned Nav Items) ── */}
      <div className="nf-side-zone-top">
        <div className="nf-side-top">
          <button
            type="button"
            className="nf-side-brand"
            title={`回到伙伴 ${activePartner.name}`}
            onClick={() => onOpenPartner?.(activePartner.id)}
          >
            <BrandMark size={20} variant="core" className="nf-brand-tile" />
            <span>{appInfo.brandLabel}</span>
            {appInfo.badge && <em className="nf-test-badge">{appInfo.badge}</em>}
          </button>
          <button type="button" className="nf-icon-btn" title={`收起侧边栏 (${fmtShortcut('⌘\\')})`} onClick={onToggleSidebar}>
            <PanelLeft size={16} />
          </button>
        </div>

        <nav className="nf-side-nav" aria-label="主导航">
          {fixedNavItems.map(item => {
            const Icon = item.icon
            const active = item.matchModes ? item.matchModes.includes(mode) : false
            const count = item.countKey ? counts[item.countKey] : undefined
            return (
              <button
                key={item.id}
                type="button"
                className={'nf-nav-item' + (active ? ' active' : '')}
                onClick={() => {
                  if (item.action === 'new-work') onNewWork?.()
                  else if (item.mode) onSetMode(item.mode)
                }}
              >
                {Icon && <Icon size={16} />}
                <span>{item.label}</span>
                {item.shortcut && <span className="nf-nav-kbd">{item.shortcut}</span>}
                {count !== undefined && count > 0 && <span className="nf-nav-count">{count}</span>}
              </button>
            )
          })}
        </nav>
      </div>

      {/* ── Zone 2: Centered Partner Avatar + Sliding-Underline [创作流 | 对话流] + Mode List ── */}
      <div className="nf-side-zone-mid">
        <div className="nf-partner-stage" aria-label="当前伙伴">
          {(() => {
            const parsedAv = parsePartnerAvatar(activePartner.avatar || 'core')
            const isFullBleedAv = parsedAv.kind === 'image' || parsedAv.kind === 'shape' || parsedAv.kind === 'emoji' || (parsedAv.kind === 'brand' && parsedAv.variant === 'core')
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
                  title={sidebarFlow === 'dialogue' ? `聚焦与 ${activePartner.name} 的对话` : `切换到与 ${activePartner.name} 对话`}
                  onClick={handleAvatarClick}
                  onContextMenu={openAvatarMenu}
                >
                  <span key={activePartner.id} className={'nf-partner-av-pop' + (isFullBleedAv ? ' is-full' : '')}>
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
            key={activePartner.id}
            type="button"
            className="nf-partner-hero-meta nf-partner-meta-pop"
            onClick={handleAvatarClick}
            onContextMenu={openAvatarMenu}
            title={activePartner.role || '创作伙伴'}
          >
            <strong>{activePartner.name}</strong>
            {activePartner.role && <small>{activePartner.role}</small>}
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
                  title={p.name}
                  className={'nf-partner-dot' + (idx === activePartnerIdx ? ' active' : '')}
                  onClick={() => {
                    setPartnerDir(idx >= activePartnerIdx ? 1 : -1)
                    setRenamingId('')
                    onSelectPartner?.(p.id)
                  }}
                />
              ))}
            </div>
          )}

          {/* Layer 1: Flat Sliding-Underline Tab Bar [ 创作流 | 对话流 ] */}
          <UnderlineTabs
            className="nf-flow-utabs"
            ariaLabel="切换创作流与对话流"
            value={sidebarFlow}
            onChange={val => onSetSidebarFlow?.(val)}
            tabs={[
              {
                value: 'creation',
                label: '创作流',
                title: `切换到创作流 (${fmtShortcut('⇧⌘A')})`,
                badge: sidebarFlow !== 'creation' && runningCounts.creation > 0 ? (
                  <span className="nf-flow-run-badge" title={`创作流有 ${runningCounts.creation} 个后台任务运行中`}>
                    <i className="nf-flow-run-dot" aria-hidden="true" />
                    <em>{runningCounts.creation}</em>
                  </span>
                ) : null,
              },
              {
                value: 'dialogue',
                label: '对话流',
                title: `切换到对话流 (${fmtShortcut('⇧⌘A')})`,
                badge: sidebarFlow !== 'dialogue' && runningCounts.dialogue > 0 ? (
                  <span className="nf-flow-run-badge" title={`对话流有 ${runningCounts.dialogue} 个后台任务运行中`}>
                    <i className="nf-flow-run-dot" aria-hidden="true" />
                    <em>{runningCounts.dialogue}</em>
                  </span>
                ) : null,
              },
            ]}
          />
        </div>

        {/* Mode-Specific Action + Scrollable List (Motion 12 micro-slide) */}
        <MotionSwitch
          switchKey={sidebarFlow}
          direction={sidebarFlow === 'dialogue' ? 1 : -1}
          variant="micro-slide"
          className="nf-flow-panel-shell"
        >
        {sidebarFlow === 'creation' ? (
          <div className="nf-flow-panel is-creation">
            <div className="nf-flow-action-wrap">
              <button
                type="button"
                className="nf-flow-action-btn"
                onClick={() => onNewWork?.()}
              >
                <Plus size={15} />
                <span>新建创作</span>
                <span className="nf-nav-kbd">{fmtShortcut('⌘N')}</span>
              </button>
            </div>

            {widgets.map(w => {
              const Widget = w.component
              return (
                <ErrorBoundary key={w.id} name={w.id}>
                  <Widget
                    mode={mode}
                    sidebarOpen={sidebarOpen}
                    onToggleSidebar={onToggleSidebar}
                    spaceGalleryCount={counts.articles}
                    activeWorkId={activeWorkId}
                    activeBoundSessionId={activeBoundSessionId}
                    sessionSheetOpen={sessionSheetOpen}
                    onOpenWork={onOpenWork}
                    onOpenWorkSession={onOpenWorkSession}
                    onOpenWorksGallery={onOpenWorksGallery}
                    onNewWorkInSpace={onNewWorkInSpace}
                    onOpenNewCreation={onOpenNewCreation}
                    onCompleteWork={onCompleteWork}
                    onPreviewWork={onPreviewWork}
                    onCheckoutRevision={onCheckoutRevision}
                    onOpenDerive={onOpenDerive}
                    onDeleteChildPage={onDeleteChildPage}
                    onPromoteChildPage={onPromoteChildPage}
                    pinnedKeys={pinnedKeys}
                    onTogglePin={onTogglePin}
                  />
                </ErrorBoundary>
              )
            })}
          </div>
        ) : (
          <div className="nf-flow-panel is-dialogue">
            <div className="nf-flow-action-wrap">
              <button
                type="button"
                className="nf-flow-action-btn"
                onClick={handleNewDialogueTopic}
              >
                <Plus size={15} />
                <span>新对话</span>
              </button>
            </div>

            <div className="nf-side-scroll nf-topic-scroll" role="list" aria-label={`${activePartner.name} 的对话列表`}>
              {partnerSessions.length === 0 ? (
                <div className="nf-topic-empty">
                  <Sparkles size={15} />
                  <span>还没有历史对话，点击上方「+ 新对话」开始和 {activePartner.name} 聊聊</span>
                </div>
              ) : (
                partnerSessions.map(s => {
                  const isActive = mode === 'partner' && s.id === effectiveSessionId
                  const isBusy = isSessionBusy(partnerSpaceId, s.id)
                  const isRenaming = renamingId === s.id
                  const title = s.title || '新对话'
                  const relTime = shortRelTime(s.updatedAt || s.createdAt)
                  return (
                    <div
                      key={s.id}
                      role="listitem"
                      className={'nf-topic-row' + (isActive ? ' active' : '') + (isRenaming ? ' is-renaming' : '')}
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
                            onClick={() => onSelectPartnerSession?.(activePartner.id, s.id)}
                            onDoubleClick={() => startRenameTopic(s)}
                          >
                            {isBusy
                              ? <i className="nf-topic-run-dot" aria-label="运行中" />
                              : <MessageSquare size={13} className="nf-topic-ico" />
                            }
                            <span className="nf-topic-title">{title}</span>
                            {relTime && <time className="nf-topic-time">{relTime}</time>}
                          </button>
                          <button
                            type="button"
                            className="nf-topic-more"
                            aria-label="对话操作"
                            title="重命名或归档"
                            onClick={e => openTopicMenu(e, s)}
                          >
                            <Ellipsis size={13} />
                          </button>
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
          </div>
        )}
        </MotionSwitch>
      </div>

      {/* ── Zone 3: Bottom Fixed User Card (+ Lightweight Update Pill when available) ── */}
      <div className="nf-side-foot">
        {hasNewUpdate && (
          <div className="nf-update-pill-wrap">
            <button
              type="button"
              className={'nf-update-pill' + (updateState.downloading ? ' is-downloading' : '')}
              aria-label={`发现新版本 ${updateState.latestVersion}`}
              onClick={() => setUpdateModalOpen(true)}
            >
              <Download size={13} />
              <span>
                {updateState.downloading
                  ? `下载中 ${updateState.progress || 0}%`
                  : updateState.staging
                    ? '准备安装…'
                    : updateState.readyToInstall
                      ? '重启更新'
                      : updateState.downloadedPath
                        ? '安装新版本'
                        : '新版本'}
              </span>
              <span className="nf-update-tooltip" role="tooltip">
                新版本：{updateState.latestVersion}
              </span>
            </button>
          </div>
        )}
        <button type="button" className="nf-user-card" onClick={() => onOpenSettings('general')} title={`打开设置 (${fmtShortcut('⌘,')})`}>
          <span
            className="nf-avatar"
            style={avatarBg ? { background: avatarBg, color: '#ffffff', borderColor: 'transparent' } : undefined}
          >
            {userName.slice(0, 1)}
          </span>
          <span className="nf-user-info">
            <strong>{userName}</strong>
            <small>{userSub}</small>
          </span>
          <IconSettings size={15} className="nf-user-gear" />
        </button>
      </div>

      <UpdateModal
        open={updateModalOpen}
        onOpenChange={setUpdateModalOpen}
        state={updateState}
      />
    </>
  )
}
