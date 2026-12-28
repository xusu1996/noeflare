import React, { useMemo, useState, useSyncExternalStore } from 'react'
import {
  CheckCircle2, AlertCircle, Network, Clock, FileText, Sparkles, ArrowUpRight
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

function modeBadgeLabel(workMode: string): string {
  if (workMode === 'swarm') return '蜂巢模式'
  if (workMode === 'chat') return '单聊模式'
  return '子智能体协同'
}

function feedKindLabel(kind: SwarmFeedEntry['kind']): string {
  if (kind === 'dispatch') return '派发'
  if (kind === 'done') return '完成'
  if (kind === 'error') return '异常'
  return '进展'
}

export function SwarmDockPane({ spaceId, sessionId, partnerName = 'Noe' }: SwarmDockPaneProps) {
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
  const progressPct = totalCount > 0 ? Math.round((doneCount / totalCount) * 100) : 0
  const isRunning = swarm?.status === 'running' || runningTasks.length > 0
  const isDone = !isRunning && swarm?.status === 'done' && totalCount > 0
  const isError = !isRunning && swarm?.status === 'error'

  return (
    <div className="nf-swarm-pane">
      {/* Top Header: Active Goal + Live Status Pill */}
      <div className="nf-swarm-head">
        <div className="nf-swarm-head-main">
          <div className="nf-swarm-head-eyebrow">
            <Network size={12.5} />
            <span>{swarm ? modeBadgeLabel(swarm.workMode) : '协同看板'}</span>
          </div>
          <h3 className="nf-swarm-goal-title" title={swarm?.goal || `${partnerName} 的实时协同看板`}>
            {swarm?.goal || `${partnerName} 的实时协同看板`}
          </h3>
        </div>
        <span
          className={
            'nf-swarm-status'
            + (isRunning ? ' is-running' : isDone ? ' is-done' : isError ? ' is-error' : ' is-idle')
          }
        >
          {isRunning && <i className="nf-swarm-live-dot" aria-hidden="true" />}
          {isDone && <CheckCircle2 size={12} />}
          {isError && <AlertCircle size={12} />}
          <span>{isRunning ? '运行中' : isDone ? '已完成' : isError ? '已中断' : '待命'}</span>
        </span>
      </div>

      {/* Sub-tabs: 概览 / 动态 */}
      <UnderlineTabs
        className="nf-swarm-utabs"
        ariaLabel="协同看板视图切换"
        value={subTab}
        onChange={(v: string) => setSubTab(v === 'board' ? 'board' : 'overview')}
        tabs={[
          { value: 'overview', label: '概览' },
          { value: 'board', label: '动态', count: feed.length > 0 ? feed.length : null },
        ]}
      />

      {/* Body */}
      <div className="nf-swarm-scroll">
        {!swarm ? (
          <div className="nf-swarm-empty">
            <span className="nf-swarm-empty-ico">
              <Network size={18} />
            </span>
            <strong>当前对话尚未启动多工位协同</strong>
            <p>
              在输入框底部选择「蜂巢」模式，或发送 <code>/swarm 专题目标</code>，{partnerName} 会自动拆解并行工位并在此实时汇报进度与产出。
            </p>
          </div>
        ) : subTab === 'overview' ? (
          <div className="nf-swarm-overview">
            {/* Goal & Progress Card */}
            <div className="nf-swarm-summary-card">
              <div className="nf-swarm-summary-top">
                <span className="nf-swarm-summary-label">协同目标</span>
                {swarm.startedAt > 0 && (
                  <span className="nf-swarm-elapsed">
                    <Clock size={11} />
                    <span>{formatElapsed(swarm.startedAt, isRunning ? Date.now() : swarm.updatedAt)}</span>
                  </span>
                )}
              </div>
              <p className="nf-swarm-summary-goal">{swarm.goal}</p>

              <div className="nf-swarm-progress-row">
                <span className="nf-swarm-progress-text">
                  {totalCount > 0
                    ? `已完成 ${doneCount} / 总计 ${totalCount} 个子任务`
                    : (isRunning ? '主伙伴正在拆解目标并编排工位…' : '本轮未派发独立子任务')}
                </span>
                {totalCount > 0 && <em className="nf-swarm-progress-pct">{progressPct}%</em>}
              </div>
              <div className="nf-swarm-progress-track" aria-hidden="true">
                <span
                  className={'nf-swarm-progress-fill' + (isRunning && totalCount === 0 ? ' is-indeterminate' : '')}
                  style={totalCount > 0 ? { width: `${Math.max(4, progressPct)}%` } : undefined}
                />
              </div>
            </div>

            {/* Live Running Subagents */}
            {runningTasks.length > 0 && (
              <section className="nf-swarm-section">
                <div className="nf-swarm-sec-head">
                  <span>进行中工位</span>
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

            {/* Planning Placeholder when Swarm just started */}
            {isRunning && totalCount === 0 && (
              <div className="nf-swarm-planning">
                <Sparkles size={14} />
                <span>{partnerName} 正在规划并行任务轨道，专职分身就绪后将自动出现在这里…</span>
              </div>
            )}

            {/* Completed Receipts */}
            {finishedTasks.length > 0 && (
              <section className="nf-swarm-section">
                <div className="nf-swarm-sec-head">
                  <span>已完成回执</span>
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
                <p>暂无协同动态，工位派发与进度汇报会按时间顺序实时记录在这里。</p>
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
