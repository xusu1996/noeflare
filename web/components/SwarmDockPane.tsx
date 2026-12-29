import React, { useMemo, useState, useSyncExternalStore } from 'react'
import {
  CheckCircle2, AlertCircle, Network, Clock, FileText, Sparkles, ArrowUpRight,
  Maximize2, Minimize2, X, ListTree
} from 'lucide-react'
import { UnderlineTabs } from '../Primitives.jsx'
import { resolveSubagentRole } from '../TraceWidgets.jsx'
import {
  subscribe as subscribeNoe,
  readVersion as readNoeVersion,
  getSessionSwarmState,
  type SwarmTaskItem,
  type SwarmFeedEntry,
} from '../noe-store.ts'

export interface SwarmDockPaneProps {
  spaceId: string
  sessionId: string
  partnerName?: string
  embedded?: boolean
  expanded?: boolean
  onToggleExpand?: () => void
  onClose?: () => void
}

const useNoeHub = () => useSyncExternalStore(subscribeNoe, readNoeVersion)

function formatClock(ms: number): string {
  if (!ms) return ''
  try {
    return new Date(ms).toLocaleTimeString('zh-CN', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    })
  } catch {
    return ''
  }
}

function formatElapsed(startMs: number, endMs: number): string {
  if (!startMs) return ''
  const sec = Math.max(1, Math.round(Math.max(0, (endMs || Date.now()) - startMs) / 1000))
  if (sec < 60) return `${sec}s`
  const m = Math.floor(sec / 60)
  const s = sec % 60
  return s ? `${m}m ${s}s` : `${m}m`
}

function feedKindLabel(kind: SwarmFeedEntry['kind']): string {
  if (kind === 'dispatch') return '派发'
  if (kind === 'done') return '完成'
  if (kind === 'error') return '异常'
  return '进展'
}

/**
 * Right-side「时间线」plugin panel (DeepSeek Harness Screenshot 4 visual grammar):
 * Clean task-tree progress bar + per-subagent live status cards + chronological feed.
 */
export function SwarmDockPane({
  spaceId,
  sessionId,
  partnerName = 'Susie',
  embedded = false,
  expanded = false,
  onToggleExpand,
  onClose,
}: SwarmDockPaneProps) {
  const hubVersion = useNoeHub()
  const [subTab, setSubTab] = useState<'overview' | 'board'>('overview')

  const swarm = useMemo(
    () => getSessionSwarmState(spaceId, sessionId),
    [spaceId, sessionId, hubVersion]
  )

  const tasks: SwarmTaskItem[] = swarm?.tasks || []
  const feed: SwarmFeedEntry[] = swarm?.feed || []
  const runningTasks = tasks.filter(t => t.status === 'running')
  const finishedTasks = tasks.filter(t => t.status !== 'running')
  const doneCount = tasks.filter(t => t.status === 'done').length
  const totalCount = tasks.length
  const progressPct = totalCount > 0 ? Math.round((doneCount / totalCount) * 10000) / 100 : 0
  const progressLabel = totalCount > 0 ? `${Number.isInteger(progressPct) ? progressPct : progressPct.toFixed(1)}%` : '0%'
  const isRunning = swarm?.status === 'running' || runningTasks.length > 0
  const isDone = !isRunning && swarm?.status === 'done' && totalCount > 0
  const isError = !isRunning && swarm?.status === 'error'

  return (
    <div className="nf-swarm-pane nf-timeline-pane">
      {/* Standalone sheet header (omitted when embedded inside unified PartnerRightDock tab strip) */}
      {!embedded && (
      <header className="nf-inbox-head">
        <div className="nf-files-head-title">
          <h3>时间线</h3>
          <span className="nf-timeline-sub-label">任务树与协同动态</span>
        </div>
        <div className="nf-inbox-head-acts">
          {swarm && (
            <span
              className={
                'nf-swarm-status'
                + (isRunning ? ' is-running' : isDone ? ' is-done' : isError ? ' is-error' : ' is-idle')
              }
            >
              {isRunning && <i className="nf-swarm-live-dot" aria-hidden="true" />}
              {isDone && <CheckCircle2 size={11.5} />}
              {isError && <AlertCircle size={11.5} />}
              <span>{isRunning ? '进行中' : isDone ? '已完成' : isError ? '已中断' : '待命'}</span>
            </span>
          )}
          {onToggleExpand && (
            <button type="button" className="nf-icon-btn" title={expanded ? '恢复默认宽度' : '加宽显示'} onClick={onToggleExpand}>
              {expanded ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
            </button>
          )}
          {onClose && (
            <button type="button" className="nf-icon-btn" title="收起时间线" onClick={onClose}>
              <X size={15} />
            </button>
          )}
        </div>
      </header>
      )}

      {/* Sub-tabs: 任务树 / 动态 */}
      <UnderlineTabs
        className="nf-swarm-utabs"
        ariaLabel="时间线视图切换"
        value={subTab}
        onChange={(v: string) => setSubTab(v === 'board' ? 'board' : 'overview')}
        tabs={[
          { value: 'overview', label: '任务树', count: totalCount > 0 ? totalCount : null },
          { value: 'board', label: '动态', count: feed.length > 0 ? feed.length : null },
        ]}
      />

      {/* Body */}
      <div className="nf-swarm-scroll">
        {!swarm ? (
          <div className="nf-swarm-empty">
            <span className="nf-swarm-empty-ico">
              <ListTree size={18} />
            </span>
            <strong>当前对话暂无多伙伴任务树</strong>
            <p>
              当 {partnerName} 拆解复合任务并并行分派多个专职伙伴（或使用 <code>/swarm</code>）时，每个子任务的实时进度、耗时与产出都会汇集在这里。
            </p>
          </div>
        ) : subTab === 'overview' ? (
          <div className="nf-swarm-overview">
            <div className="nf-timeline-goal-banner" title={swarm.goal}>
              {swarm.goal || `${partnerName} 的多伙伴协同`}
            </div>

            {/* DeepSeek Harness Screenshot 4 Progress Card */}
            <div className="nf-timeline-progress-card">
              <div className="nf-timeline-progress-top">
                <span className="nf-timeline-progress-eyebrow">进度</span>
                <span className="nf-timeline-progress-pct">{progressLabel}</span>
              </div>
              <div className="nf-swarm-progress-track" aria-hidden="true">
                <span
                  className={'nf-swarm-progress-fill' + (isRunning && totalCount === 0 ? ' is-indeterminate' : '')}
                  style={totalCount > 0 ? { width: `${Math.max(4, progressPct)}%` } : undefined}
                />
              </div>
              <div className="nf-timeline-progress-foot">
                <span>
                  {totalCount > 0
                    ? `${doneCount}/${totalCount} 项任务已完成`
                    : (isRunning ? '正在拆解任务并编排伙伴…' : '本轮未派发独立子任务')}
                </span>
                {swarm.startedAt > 0 && (
                  <span className="nf-swarm-elapsed">
                    <Clock size={11} />
                    <span>已用时间：{formatElapsed(swarm.startedAt, isRunning ? Date.now() : swarm.updatedAt)}</span>
                  </span>
                )}
              </div>
            </div>

            {/* Live Running Subagents */}
            {runningTasks.length > 0 && (
              <section className="nf-swarm-section">
                <div className="nf-swarm-sec-head">
                  <span>进行中</span>
                  <em>{runningTasks.length}</em>
                </div>
                <div className="nf-swarm-card-list">
                  {runningTasks.map(t => {
                    const roleMeta = resolveSubagentRole(t.role, t.roleName)
                    const liveStepText = /^\d+$/.test(String(t.step || '').trim())
                      ? (t.summary ? `第 ${t.step} 步 · ${t.summary}` : `第 ${t.step} 步`)
                      : (t.step || t.summary)
                    return (
                      <div key={t.subagentId} className="nf-swarm-task-card is-running">
                        <div className="nf-swarm-task-top">
                          <span className="nf-swarm-task-dot is-running" aria-hidden="true" />
                          <span className={`nf-subagent-badge is-${roleMeta.tone}`}>{roleMeta.label}</span>
                          <span className="nf-swarm-task-time">{formatClock(t.updatedAt)}</span>
                        </div>
                        <div className="nf-swarm-task-title">{t.task}</div>
                        {liveStepText && (
                          <div className="nf-swarm-task-step">{liveStepText}</div>
                        )}
                      </div>
                    )
                  })}
                </div>
              </section>
            )}

            {isRunning && totalCount === 0 && (
              <div className="nf-swarm-planning">
                <Sparkles size={14} />
                <span>{partnerName} 正在规划并行任务轨道，伙伴就绪后将自动出现在这里…</span>
              </div>
            )}

            {/* Completed / Finished Tasks */}
            {finishedTasks.length > 0 && (
              <section className="nf-swarm-section">
                <div className="nf-swarm-sec-head">
                  <span>已完成与回执</span>
                  <em>{finishedTasks.length}</em>
                </div>
                <div className="nf-swarm-card-list">
                  {finishedTasks.map(t => {
                    const roleMeta = resolveSubagentRole(t.role, t.roleName)
                    const isErr = t.status === 'error'
                    return (
                      <div key={t.subagentId} className={'nf-swarm-task-card' + (isErr ? ' is-error' : ' is-done')}>
                        <div className="nf-swarm-task-top">
                          {isErr
                            ? <AlertCircle size={13} className="nf-swarm-task-ico is-error" />
                            : <CheckCircle2 size={13} className="nf-swarm-task-ico is-done" />
                          }
                          <span className={`nf-subagent-badge is-${roleMeta.tone}`}>{roleMeta.label}</span>
                          {t.artifactsCount > 0 && (
                            <span className="nf-swarm-art-pill">
                              <FileText size={10.5} />
                              <span>{t.artifactsCount} 份产物</span>
                            </span>
                          )}
                          <span className="nf-swarm-task-time">
                            {formatElapsed(t.startedAt, t.updatedAt) || formatClock(t.updatedAt)}
                          </span>
                        </div>
                        <div className="nf-swarm-task-title">{t.task}</div>
                        {t.summary && t.summary !== t.task && (
                          <div className="nf-swarm-task-summary">{t.summary}</div>
                        )}
                      </div>
                    )
                  })}
                </div>
              </section>
            )}
          </div>
        ) : (
          <div className="nf-swarm-board">
            {feed.length === 0 ? (
              <div className="nf-swarm-empty compact">
                <p>暂无协同动态，派发与进度汇报会按时间顺序实时记录在这里。</p>
              </div>
            ) : (
              <ol className="nf-swarm-feed-list">
                {feed.map(entry => {
                  const roleMeta = resolveSubagentRole(entry.role, entry.roleName)
                  return (
                    <li key={entry.id} className={`nf-swarm-feed-item is-${entry.kind}`}>
                      <span className="nf-swarm-feed-rail" aria-hidden="true">
                        <i className={`nf-swarm-feed-dot is-${entry.kind}`} />
                      </span>
                      <div className="nf-swarm-feed-body">
                        <div className="nf-swarm-feed-meta">
                          <span className={`nf-subagent-badge is-${roleMeta.tone}`}>{roleMeta.label}</span>
                          <span className={`nf-swarm-feed-kind is-${entry.kind}`}>
                            {entry.kind === 'dispatch' && <ArrowUpRight size={10.5} />}
                            {feedKindLabel(entry.kind)}
                          </span>
                          {entry.artifactsCount && entry.artifactsCount > 0 ? (
                            <span className="nf-swarm-art-pill">
                              <FileText size={10} />
                              <span>{entry.artifactsCount}</span>
                            </span>
                          ) : null}
                          <time className="nf-swarm-feed-time">{formatClock(entry.ts)}</time>
                        </div>
                        <p className="nf-swarm-feed-text">{entry.text}</p>
                      </div>
                    </li>
                  )
                })}
              </ol>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
