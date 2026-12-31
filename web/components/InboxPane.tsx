import React, { useMemo, useState } from 'react'
import {
  Inbox, Ellipsis, Search, Maximize2, Minimize2, X,
  Archive, Check, Clock, ChevronDown, ChevronRight,
  MessageSquare, ArrowLeft, ExternalLink
} from 'lucide-react'
import { noe } from '../hearth.js'
import { PartnerAvatar } from '../BrandMark.jsx'
import { openMenu, run, toast } from '../ui.js'
import { useWorkbenchVersion } from '../workbench/store.js'

export interface InboxPaneProps {
  expanded?: boolean
  onToggleExpand?: () => void
  onClose?: () => void
  onOpenWork: (spaceId: string, workId: string, title?: string) => void
  onOpenPartnerSession: (partnerId: string, sessionId?: string) => void
  onNewCreation?: () => void
  onOpenInboxSettings: () => void
}

function fmtShortTime(ms?: number): string {
  if (!ms) return ''
  const d = new Date(ms)
  const diff = Date.now() - ms
  if (diff < 24 * 60 * 60 * 1000 && d.getDate() === new Date().getDate()) {
    return d.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false })
  }
  const days = Math.max(1, Math.floor(diff / (24 * 60 * 60 * 1000)))
  return `${days}天`
}

function statusLabelOf(entry: any): string {
  if (entry.status === 'archived') return '已处理'
  if (entry.kind === 'proposal_review') {
    return entry.status === 'later' ? '已延后 · 改稿建议待审阅' : '改稿建议待审阅'
  }
  if (entry.kind === 'decision_needed') {
    return entry.status === 'later' ? '已延后 · 等你拍板' : '等你拍板'
  }
  if (entry.kind === 'task_delivery') {
    return entry.status === 'later' ? '已延后 · 任务交付' : '任务交付待验收'
  }
  if (entry.kind === 'automation_digest') return entry.routineNormal ? '定时巡检已完成' : '巡检异常'
  if (entry.kind === 'creation_work') {
    if (entry.workRef?.hasPendingProposal) return '改稿建议待审阅'
    return entry.status === 'later' ? '已延后' : '待验收'
  }
  return entry.status === 'later' ? '已延后' : entry.status === 'reply_needed' ? '待回复' : '知会'
}

export function InboxPane({
  expanded = false,
  onToggleExpand,
  onClose,
  onOpenWork,
  onOpenPartnerSession,
  onOpenInboxSettings,
}: InboxPaneProps) {
  useWorkbenchVersion()
  const [channel, setChannel] = useState<'item' | 'message'>('item')
  const [itemFilter, setItemFilter] = useState<string>('all')
  const [msgFilter, setMsgFilter] = useState<string>('all')
  const [showArchived, setShowArchived] = useState(false)
  const [searchOpen, setSearchOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [detailEntryId, setDetailEntryId] = useState<string>('')
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({ archived: false, folded: true })
  const [replyDrafts, setReplyDrafts] = useState<Record<string, string>>({})

  const inboxState = noe.inbox || { entries: [], counts: {} }
  const allEntries: any[] = Array.isArray(inboxState.entries) ? inboxState.entries : []
  const counts: any = inboxState.counts || {}
  const partners: any[] = Array.isArray(noe.partners) ? noe.partners : []
  const partnerMap = useMemo(() => new Map(partners.map(p => [p.id, p])), [partners])

  const inboxSettings: any = noe.settings?.inbox || {}
  const muteNotifications = Boolean(inboxSettings.muteNotifications)
  const openBehavior = inboxSettings.openBehavior === 'compact' ? 'compact' : 'origin'
  const activeFilter = channel === 'item' ? itemFilter : msgFilter
  const qLower = query.trim().toLowerCase()

  const detailEntry = useMemo(
    () => (detailEntryId ? allEntries.find(e => e.id === detailEntryId) || null : null),
    [allEntries, detailEntryId]
  )

  const groups = useMemo(() => {
    const matchQuery = (e: any) => !qLower
      || String(e.title || '').toLowerCase().includes(qLower)
      || String(e.summary || '').toLowerCase().includes(qLower)

    const chEntries = allEntries.filter(e => e.channel === channel && matchQuery(e))
    if (showArchived) {
      return [{ key: 'archived', label: '已归档', items: chEntries.filter(e => e.status === 'archived') }]
    }
    if (channel === 'item') {
      if (activeFilter === 'decision') {
        return [{
          key: 'decision',
          label: '',
          items: chEntries.filter(e => e.kind === 'decision_needed' && e.status !== 'later' && e.status !== 'archived'),
        }]
      }
      if (activeFilter === 'review') {
        return [{
          key: 'review',
          label: '',
          items: chEntries.filter(e => (e.kind === 'proposal_review' || e.kind === 'task_delivery' || e.kind === 'creation_work') && e.status !== 'later' && e.status !== 'archived'),
        }]
      }
      if (activeFilter === 'later') {
        return [{
          key: 'later',
          label: '',
          items: chEntries.filter(e => e.status === 'later'),
        }]
      }
      const decision = chEntries.filter(e => e.kind === 'decision_needed' && e.status !== 'later' && e.status !== 'archived')
      const review = chEntries.filter(e => e.kind !== 'decision_needed' && e.status !== 'later' && e.status !== 'archived')
      const later = chEntries.filter(e => e.status === 'later')
      const done = chEntries.filter(e => e.status === 'archived').slice(0, 12)
      return [
        { key: 'decision', label: '待拍板', items: decision },
        { key: 'review', label: '待验收', items: review },
        { key: 'later', label: '已延后', items: later },
        { key: 'archived', label: '近期已处理', items: done },
      ].filter(g => g.items.length > 0)
    }
    if (activeFilter !== 'all') {
      return [{ key: activeFilter, label: '', items: chEntries.filter(e => e.status === activeFilter) }]
    }
    const reply = chEntries.filter(e => e.status === 'reply_needed')
    const fyi = chEntries.filter(e => e.status === 'fyi' && !(e.folded && e.routineNormal))
    const folded = chEntries.filter(e => e.status === 'fyi' && e.folded && e.routineNormal)
    const later = chEntries.filter(e => e.status === 'later')
    return [
      { key: 'reply_needed', label: '待回复', items: reply },
      { key: 'fyi', label: '知会', items: fyi },
      { key: 'later', label: '已延后', items: later },
      { key: 'folded', label: '例行正常汇报', items: folded },
    ].filter(g => g.items.length > 0)
  }, [allEntries, channel, showArchived, activeFilter, qLower])

  const actionableItemCount = (counts.itemTodo || 0) + (counts.itemActive || 0)

  const openMoreMenu = (ev: React.MouseEvent<HTMLButtonElement>) => {
    openMenu(ev.currentTarget, [
      {
        label: showArchived ? '返回活跃列表' : '已归档',
        icon: 'archive',
        checked: showArchived,
        onClick: () => { setShowArchived(v => !v); setDetailEntryId('') },
      },
      {
        label: '收件箱设置',
        icon: 'sliders',
        onClick: () => onOpenInboxSettings(),
      },
      {
        label: muteNotifications ? '恢复通知提醒' : '隐藏通知',
        icon: 'bell',
        checked: muteNotifications,
        onClick: () => run(async () => {
          const next = await noe.request('settings.update', { inbox: { muteNotifications: !muteNotifications } })
          noe.settings = next
          toast(!muteNotifications ? '已隐藏通知，新事项静默入箱' : '已恢复通知提醒')
        }),
      },
    ], true)
  }

  const handleRowClick = (entry: any) => {
    if (entry.unread) noe.markInboxRead(entry.id).catch(() => {})
    if ((entry.kind === 'creation_work' || entry.kind === 'proposal_review') && entry.workRef?.workId) {
      onOpenWork(entry.workRef.spaceId, entry.workRef.workId, entry.title)
      return
    }
    if (openBehavior === 'origin' && entry.kind !== 'decision_needed' && entry.sessionId && entry.partnerId) {
      onOpenPartnerSession(entry.partnerId, entry.sessionId)
      return
    }
    setDetailEntryId(entry.id)
  }

  const respondInteraction = (entry: any, answer: any) => {
    if (!entry.interactionId) return
    run(async () => {
      await noe.request('interaction.respond', { id: entry.interactionId, answer })
      await noe.refreshInbox()
      setDetailEntryId('')
      toast('已回复伙伴')
    })
  }

  // In-sheet Detail View (Mira Screenshot 6 Right Pane Style)
  if (detailEntry) {
    const partner = partnerMap.get(detailEntry.partnerId) || { name: 'Susie', avatar: 'core' }
    const isDecision = detailEntry.kind === 'decision_needed' && detailEntry.interactionId && detailEntry.status !== 'archived'
    const draftVal = replyDrafts[detailEntry.id] || ''
    return (
      <div className="nf-inbox-pane">
        <header className="nf-inbox-head">
          <button type="button" className="nf-icon-btn" title="返回收件箱" onClick={() => setDetailEntryId('')}>
            <ArrowLeft size={16} />
          </button>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--ink)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {detailEntry.title}
            </div>
            <div style={{ fontSize: 11, color: 'var(--muted)' }}>{partner.name} · {statusLabelOf(detailEntry)}</div>
          </div>
          <div className="nf-inbox-head-acts">
            {detailEntry.status !== 'archived' && (
              <button
                type="button"
                className="nf-icon-btn"
                title="归档完成"
                onClick={() => run(async () => { await noe.updateInboxStatus(detailEntry.id, 'archived'); setDetailEntryId('') })}
              >
                <Archive size={14.5} />
              </button>
            )}
            {onToggleExpand && (
              <button
                type="button"
                className="nf-icon-btn"
                title={expanded ? '退出全画布视图 (Esc)' : '全画布沉浸查看'}
                onClick={onToggleExpand}
              >
                {expanded ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
              </button>
            )}
            {onClose && (
              <button type="button" className="nf-icon-btn" onClick={onClose}>
                <X size={15} />
              </button>
            )}
          </div>
        </header>

        <div className="nf-inbox-detail-body">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <PartnerAvatar avatar={partner.avatar || 'core'} name={partner.name} size={30} interactive={false} />
            <div>
              <div style={{ fontSize: 13, fontWeight: 600 }}>{partner.name}</div>
              <div style={{ fontSize: 11.5, color: 'var(--muted)' }}>{fmtShortTime(detailEntry.updatedAt || detailEntry.createdAt)}</div>
            </div>
          </div>

          <div style={{ fontSize: 13.5, lineHeight: 1.7, color: 'var(--ink)', whiteSpace: 'pre-wrap' }}>
            {detailEntry.summary || '暂无更多摘要内容。'}
          </div>

          {detailEntry.artifactPath && (
            <div className="nf-brw-ntp-card">
              产出文件路径：<code>{detailEntry.artifactPath}</code>
            </div>
          )}

          {isDecision && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {detailEntry.interactionKind === 'approval' ? (
                <div style={{ display: 'flex', gap: 8 }}>
                  <button type="button" className="primary" onClick={() => respondInteraction(detailEntry, 'allow')}>允许执行</button>
                  <button type="button" className="soft" onClick={() => respondInteraction(detailEntry, 'deny')}>拒绝</button>
                </div>
              ) : (
                <>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                    {(detailEntry.interactionOptions || []).map((opt: string) => (
                      <button key={opt} type="button" className="soft" onClick={() => respondInteraction(detailEntry, opt)}>{opt}</button>
                    ))}
                  </div>
                  <div style={{ display: 'flex', gap: 6 }}>
                    <input
                      type="text"
                      placeholder="输入回复并继续…"
                      value={draftVal}
                      onChange={e => setReplyDrafts(prev => ({ ...prev, [detailEntry.id]: e.target.value }))}
                      onKeyDown={e => { if (e.key === 'Enter' && draftVal.trim()) respondInteraction(detailEntry, draftVal.trim()) }}
                      style={{ flex: 1, height: 34, padding: '0 10px', borderRadius: 9, border: '1px solid var(--line)', fontSize: 13 }}
                    />
                    <button type="button" className="primary" disabled={!draftVal.trim()} onClick={() => respondInteraction(detailEntry, draftVal.trim())}>发送</button>
                  </div>
                </>
              )}
            </div>
          )}
        </div>

        <footer className="nf-inbox-detail-foot">
          {detailEntry.partnerId && (
            <button
              type="button"
              className="soft"
              style={{ flex: 1 }}
              onClick={() => onOpenPartnerSession(detailEntry.partnerId, detailEntry.sessionId || '')}
            >
              <ExternalLink size={13} />
              <span>打开与 {partner.name} 的原对话</span>
            </button>
          )}
        </footer>
      </div>
    )
  }

  return (
    <div className="nf-inbox-pane">
      <header className="nf-inbox-head">
        <h3>收件箱</h3>
        <div className="nf-inbox-seg" role="tablist" aria-label="收件箱分栏">
          <button
            type="button"
            role="tab"
            aria-selected={channel === 'item'}
            className={channel === 'item' ? 'active' : ''}
            onClick={() => { setChannel('item'); setShowArchived(false) }}
          >
            <span>待处理</span>
            {actionableItemCount > 0 && <em>{actionableItemCount}</em>}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={channel === 'message'}
            className={channel === 'message' ? 'active' : ''}
            onClick={() => { setChannel('message'); setShowArchived(false) }}
          >
            <span>动态</span>
            {(counts.msgReply || 0) > 0 && <em>{counts.msgReply}</em>}
          </button>
        </div>

        <div className="nf-inbox-head-acts">
          <button type="button" className="nf-icon-btn" title="更多操作与收件箱设置" aria-label="更多操作" onClick={openMoreMenu}>
            <Ellipsis size={16} />
          </button>
          {onToggleExpand && (
            <button type="button" className="nf-icon-btn" title={expanded ? '恢复默认宽度' : '加宽显示'} onClick={onToggleExpand}>
              {expanded ? <Minimize2 size={14.5} /> : <Maximize2 size={14.5} />}
            </button>
          )}
          {onClose && (
            <button type="button" className="nf-icon-btn" title="收起收件箱" onClick={onClose}>
              <X size={16} />
            </button>
          )}
        </div>
      </header>

      <div className="nf-inbox-filters">
        {showArchived ? (
          <>
            <span className="nf-inbox-pill active">
              <Archive size={12.5} />
              <span>已归档</span>
            </span>
            <button type="button" className="nf-inbox-pill" onClick={() => setShowArchived(false)}>
              返回活跃
            </button>
          </>
        ) : channel === 'item' ? (
          <>
            {[
              ['all', '全部'],
              ['decision', '待拍板'],
              ['review', '待验收'],
              ['later', '已延后'],
            ].map(([id, label]) => (
              <button
                key={id}
                type="button"
                className={'nf-inbox-pill' + (itemFilter === id ? ' active' : '')}
                onClick={() => setItemFilter(id)}
              >
                {label}
              </button>
            ))}
          </>
        ) : (
          <>
            {[
              ['all', '全部'],
              ['reply_needed', '待回复'],
              ['fyi', '知会'],
            ].map(([id, label]) => (
              <button
                key={id}
                type="button"
                className={'nf-inbox-pill' + (msgFilter === id ? ' active' : '')}
                onClick={() => setMsgFilter(id)}
              >
                {label}
              </button>
            ))}
          </>
        )}

        <button
          type="button"
          className="nf-icon-btn"
          style={{ marginLeft: 'auto' }}
          title="搜索收件箱"
          onClick={() => setSearchOpen(v => !v)}
        >
          <Search size={14} />
        </button>
      </div>

      {searchOpen && (
        <div className="nf-inbox-search-row">
          <Search size={13.5} style={{ color: 'var(--muted)' }} />
          <input
            type="text"
            placeholder="搜索信号或动态…"
            value={query}
            onChange={e => setQuery(e.target.value)}
            autoFocus
          />
          {query && (
            <button type="button" className="nf-icon-btn" onClick={() => setQuery('')}>
              <X size={12.5} />
            </button>
          )}
        </div>
      )}

      <div className="nf-inbox-scroll">
        {groups.length === 0 || groups.every(g => g.items.length === 0) ? (
          <div className="nf-inbox-empty">
            {channel === 'item' ? <Inbox size={28} strokeWidth={1.4} /> : <MessageSquare size={28} strokeWidth={1.4} />}
            <span>{showArchived ? '暂无已归档条目' : (channel === 'item' ? '暂无待处理信号' : '暂无动态')}</span>
            {!showArchived && (
              <p style={{ margin: '2px 0 0', fontSize: 12, lineHeight: 1.55, color: 'var(--muted)', maxWidth: 230, textAlign: 'center' }}>
                {channel === 'item'
                  ? '伙伴的审批确认、改稿建议与后台任务交付会汇总在这里'
                  : '伙伴的提问回复与例行巡检播报会汇总在这里'}
              </p>
            )}
          </div>
        ) : (
          groups.map(grp => {
            const isCollapsed = !!collapsedGroups[grp.key]
            return (
              <div key={grp.key} className="nf-inbox-group">
                {grp.label && (
                  <button
                    type="button"
                    className="nf-inbox-group-toggle"
                    onClick={() => setCollapsedGroups(prev => ({ ...prev, [grp.key]: !prev[grp.key] }))}
                  >
                    {isCollapsed ? <ChevronRight size={13} /> : <ChevronDown size={13} />}
                    <span>{grp.label}</span>
                    <span style={{ opacity: 0.7 }}>{grp.items.length}</span>
                  </button>
                )}

                {!isCollapsed && grp.items.map(entry => {
                  const partner = partnerMap.get(entry.partnerId) || { name: 'Susie', avatar: 'core' }
                  return (
                    <div
                      key={entry.id}
                      className={'nf-inbox-row' + (entry.unread ? ' is-unread' : '')}
                      onClick={() => handleRowClick(entry)}
                    >
                      <PartnerAvatar avatar={partner.avatar || 'core'} name={partner.name} size={28} interactive={false} />
                      <div className="nf-inbox-row-body">
                        <div className="nf-inbox-row-top">
                          <span className="nf-inbox-row-title" title={entry.title}>{entry.title}</span>
                          <time className="nf-inbox-row-time">{fmtShortTime(entry.updatedAt || entry.createdAt)}</time>
                          <div className="nf-inbox-row-hover-acts" onClick={e => e.stopPropagation()}>
                            {entry.status !== 'archived' ? (
                              <>
                                {entry.status !== 'later' && (
                                  <button
                                    type="button"
                                    className="nf-icon-btn"
                                    style={{ width: 24, height: 24 }}
                                    title="稍后处理"
                                    onClick={() => run(() => noe.updateInboxStatus(entry.id, 'later'))}
                                  >
                                    <Clock size={12.5} />
                                  </button>
                                )}
                                <button
                                  type="button"
                                  className="nf-icon-btn"
                                  style={{ width: 24, height: 24 }}
                                  title="归档完成"
                                  onClick={() => run(() => noe.updateInboxStatus(entry.id, 'archived'))}
                                >
                                  <Check size={13} />
                                </button>
                              </>
                            ) : (
                              <button
                                type="button"
                                className="nf-inbox-mini-btn"
                                onClick={() => run(() => noe.updateInboxStatus(entry.id, entry.channel === 'item' ? 'todo' : 'fyi'))}
                              >
                                恢复
                              </button>
                            )}
                          </div>
                        </div>
                        <div className="nf-inbox-row-sub">
                          {statusLabelOf(entry)}
                          {entry.summary && entry.status !== 'archived' ? ` · ${entry.summary}` : ''}
                        </div>
                      </div>
                    </div>
                  )
                })}
              </div>
            )
          })
        )}
      </div>
    </div>
  )
}
