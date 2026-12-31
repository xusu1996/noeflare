import React, { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import {
  CheckCircle2, AlertCircle, Clock, FileText, Sparkles, ArrowUpRight,
  Maximize2, Minimize2, X, ListTree, Square, Eye, ChevronUp, Send, RefreshCw, Ban, FolderOpen
} from 'lucide-react'
import { UnderlineTabs } from '../Primitives.jsx'
import { PartnerAvatar } from '../BrandMark.jsx'
import { resolveSubagentRole } from '../TraceWidgets.jsx'
import { toast, report } from '../ui.js'
import {
  subscribe as subscribeNoe,
  readVersion as readNoeVersion,
  getSessionSwarmState,
  getPartnerTasks,
  consumeFocusedPartnerTaskId,
  syncPartnerTasks,
  cancelPartnerTask,
  tellPartnerTask,
  type PartnerTaskItem,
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

const ENGINE_LABELS: Record<string, string> = {
  'hearth-native': 'Hearth',
  codex: 'Codex',
  antigravity: 'Antigravity',
  'deepseek-harness': 'DeepSeek Harness',
}

function engineLabel(engineId?: string): string {
  const id = String(engineId || 'hearth-native').trim()
  return ENGINE_LABELS[id] || id || 'Hearth'
}

function workspaceBaseName(wsPath?: string): string {
  const clean = String(wsPath || '').trim().replace(/[\\/]+$/, '')
  if (!clean) return ''
  return clean.split(/[\\/]/).filter(Boolean).pop() || ''
}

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
 * Right-side「后台任务」drawer (internal tab id `'timeline'` preserved for layout compatibility):
 * Displays cross-engine partner dispatch tasks (`getPartnerTasks()`) alongside
 * current-session `subagent_research` tasks, grouped into「正在运行」and「最近完成」.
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
  const [subTab, setSubTab] = useState<'tasks' | 'feed'>('tasks')
  const [expandedTaskIds, setExpandedTaskIds] = useState<Record<string, boolean>>(() => {
    const initialId = consumeFocusedPartnerTaskId()
    return initialId ? { [initialId]: true } : {}
  })
  const [tellDrafts, setTellDrafts] = useState<Record<string, string>>({})
  const [tellingIds, setTellingIds] = useState<Record<string, boolean>>({})
  const [stoppingIds, setStoppingIds] = useState<Record<string, boolean>>({})
  const [syncing, setSyncing] = useState(false)
  const [nowTick, setNowTick] = useState(() => Date.now())

  useEffect(() => {
    syncPartnerTasks().catch(() => {})
  }, [])

  useEffect(() => {
    const focusTask = (tid: string) => {
      const clean = String(tid || '').trim()
      if (!clean) return
      setSubTab('tasks')
      setExpandedTaskIds(prev => (prev[clean] ? prev : { ...prev, [clean]: true }))
      requestAnimationFrame(() => {
        const el = document.querySelector(`[data-partner-task-id="${CSS.escape(clean)}"]`)
        el?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
      })
    }
    const existing = consumeFocusedPartnerTaskId()
    if (existing) focusTask(existing)
    const onFocusEvent = (e: Event) => {
      const tid = (e as CustomEvent)?.detail?.taskId || consumeFocusedPartnerTaskId()
      if (tid) {
        consumeFocusedPartnerTaskId()
        focusTask(tid)
      }
    }
    window.addEventListener('nf-focus-partner-task', onFocusEvent)
    return () => window.removeEventListener('nf-focus-partner-task', onFocusEvent)
  }, [])

  const partnerTasks: PartnerTaskItem[] = useMemo(
    () => getPartnerTasks(),
    [hubVersion]
  )

  const swarm = useMemo(
    () => getSessionSwarmState(spaceId, sessionId),
    [spaceId, sessionId, hubVersion]
  )

  const subagentTasks: SwarmTaskItem[] = swarm?.tasks || []
  const feed: SwarmFeedEntry[] = swarm?.feed || []

  const runningPartnerTasks = partnerTasks.filter(t => t.status === 'running')
  const finishedPartnerTasks = partnerTasks.filter(t => t.status !== 'running')
  const runningSubagentTasks = subagentTasks.filter(t => t.status === 'running')
  const finishedSubagentTasks = subagentTasks.filter(t => t.status !== 'running')

  const totalRunningCount = runningPartnerTasks.length + runningSubagentTasks.length
  const totalFinishedCount = finishedPartnerTasks.length + finishedSubagentTasks.length
  const totalTaskCount = totalRunningCount + totalFinishedCount
  const isRunning = totalRunningCount > 0 || swarm?.status === 'running'
  const isError = !isRunning && totalTaskCount > 0 && (
    partnerTasks.some(t => t.status === 'error') || swarm?.status === 'error'
  )
  const isDone = !isRunning && !isError && totalTaskCount > 0

  useEffect(() => {
    if (!isRunning) return
    const timer = window.setInterval(() => setNowTick(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [isRunning])

  const handleRefresh = async () => {
    if (syncing) return
    setSyncing(true)
    try {
      await syncPartnerTasks()
    } catch (e) {
      report(e)
    } finally {
      setSyncing(false)
    }
  }

  const toggleScene = (taskId: string) => {
    setExpandedTaskIds(prev => ({ ...prev, [taskId]: !prev[taskId] }))
  }

  const handleCancelTask = async (task: PartnerTaskItem) => {
    if (stoppingIds[task.taskId]) return
    setStoppingIds(prev => ({ ...prev, [task.taskId]: true }))
    try {
      await cancelPartnerTask(task.taskId)
      toast(`已停止 ${task.partnerName} 的后台任务`)
    } catch (e) {
      report(e)
    } finally {
      setStoppingIds(prev => ({ ...prev, [task.taskId]: false }))
    }
  }

  const handleTellTask = async (task: PartnerTaskItem) => {
    const text = String(tellDrafts[task.taskId] || '').trim()
    if (!text || tellingIds[task.taskId]) return
    setTellingIds(prev => ({ ...prev, [task.taskId]: true }))
    try {
      await tellPartnerTask(task.taskId, text)
      setTellDrafts(prev => ({ ...prev, [task.taskId]: '' }))
      toast(`已向 ${task.partnerName} 发送追话指令`)
    } catch (e) {
      report(e)
    } finally {
      setTellingIds(prev => ({ ...prev, [task.taskId]: false }))
    }
  }

  const renderPartnerTaskCard = (task: PartnerTaskItem) => {
    const taskRunning = task.status === 'running'
    const taskError = task.status === 'error'
    const taskCancelled = task.status === 'cancelled'
    const isExpanded = !!expandedTaskIds[task.taskId]
    const tellText = tellDrafts[task.taskId] || ''
    const isTelling = !!tellingIds[task.taskId]
    const isStopping = !!stoppingIds[task.taskId]
    const wsLabel = workspaceBaseName(task.workspacePath)
    const elapsed = formatElapsed(task.startedAt, taskRunning ? nowTick : task.updatedAt)
    const briefLine = task.error || task.summary || (taskRunning ? '正在后台执行…' : taskCancelled ? '已手动停止' : '已完成')
    const detailOutput = task.report || task.error || task.summary || (taskRunning ? '正在等待伙伴输出阶段结果…' : '暂无更多详细输出')

    return (
      <div
        key={task.taskId}
        data-partner-task-id={task.taskId}
        className={
          'nf-swarm-task-card'
          + (taskRunning ? ' is-running' : taskError ? ' is-error' : ' is-done')
        }
      >
        <div className="nf-swarm-task-top">
          {taskRunning ? (
            <span className="nf-swarm-task-dot is-running" aria-label="运行中" />
          ) : taskError ? (
            <AlertCircle size={13} className="nf-swarm-task-ico is-error" />
          ) : taskCancelled ? (
            <Ban size={12.5} style={{ color: 'var(--muted)', flex: 'none' }} />
          ) : (
            <CheckCircle2 size={13} className="nf-swarm-task-ico is-done" />
          )}

          <PartnerAvatar
            avatar={task.partnerAvatar || 'core'}
            name={task.partnerName || task.partnerId || '伙伴'}
            size={20}
            interactive={false}
          />
          <span style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--ink)', flex: 'none' }}>
            {task.partnerName || task.partnerId || '专职伙伴'}
          </span>
          <span
            style={{
              fontSize: 10.5,
              fontWeight: 500,
              color: 'var(--muted)',
              background: 'var(--pale)',
              padding: '1px 6px',
              borderRadius: 999,
              lineHeight: 1.4,
              flex: 'none',
            }}
          >
            {engineLabel(task.engineId)}
          </span>
          <span className="nf-swarm-task-time" title={task.startedAt ? `开始于 ${formatClock(task.startedAt)}` : undefined}>
            <Clock size={10} style={{ display: 'inline', verticalAlign: '-1px', marginRight: 3 }} />
            {elapsed || formatClock(task.updatedAt)}
          </span>
        </div>

        <div className="nf-swarm-task-title">{task.title || '后台派单任务'}</div>

        <div
          className={taskRunning ? 'nf-swarm-task-step' : 'nf-swarm-task-summary'}
          style={{
            display: '-webkit-box',
            WebkitLineClamp: isExpanded ? 'unset' : 2,
            WebkitBoxOrient: 'vertical',
            overflow: 'hidden',
          }}
        >
          {briefLine}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 4, flexWrap: 'wrap' }}>
          {wsLabel && (
            <span
              title={task.workspacePath}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 3,
                fontSize: 10.5,
                color: 'var(--faint)',
                maxWidth: 140,
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
              }}
            >
              <FolderOpen size={10.5} style={{ flex: 'none' }} />
              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{wsLabel}</span>
            </span>
          )}

          <div style={{ marginLeft: 'auto', display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <button
              type="button"
              className="nf-btn-soft"
              style={{ height: 23, padding: '0 8px', fontSize: 11, display: 'inline-flex', alignItems: 'center', gap: 4 }}
              onClick={() => toggleScene(task.taskId)}
            >
              {isExpanded ? <ChevronUp size={11.5} /> : <Eye size={11.5} />}
              <span>{isExpanded ? '收起现场' : '查看现场'}</span>
            </button>

            {taskRunning && (
              <button
                type="button"
                className="nf-btn-soft danger"
                disabled={isStopping}
                style={{ height: 23, padding: '0 8px', fontSize: 11, display: 'inline-flex', alignItems: 'center', gap: 4 }}
                onClick={() => handleCancelTask(task)}
              >
                <Square size={10} />
                <span>{isStopping ? '停止中…' : '停止'}</span>
              </button>
            )}
          </div>
        </div>

        {isExpanded && (
          <div
            style={{
              marginTop: 6,
              paddingTop: 8,
              borderTop: '1px solid var(--line-soft)',
              display: 'flex',
              flexDirection: 'column',
              gap: 8,
            }}
          >
            {task.instruction && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
                <span style={{ fontSize: 10.5, fontWeight: 600, color: 'var(--faint)' }}>委派指令</span>
                <div
                  style={{
                    fontSize: 11.5,
                    lineHeight: 1.5,
                    color: 'var(--muted)',
                    background: 'var(--pale)',
                    padding: '6px 8px',
                    borderRadius: 8,
                    whiteSpace: 'pre-wrap',
                    wordBreak: 'break-word',
                  }}
                >
                  {task.instruction}
                </div>
              </div>
            )}

            <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
              <span style={{ fontSize: 10.5, fontWeight: 600, color: 'var(--faint)' }}>现场输出与摘要</span>
              <div
                style={{
                  fontSize: 11.5,
                  lineHeight: 1.55,
                  color: 'var(--ink)',
                  background: 'var(--paper)',
                  border: '1px solid var(--line-soft)',
                  padding: '7px 9px',
                  borderRadius: 8,
                  maxHeight: 180,
                  overflowY: 'auto',
                  whiteSpace: 'pre-wrap',
                  wordBreak: 'break-word',
                }}
              >
                {detailOutput}
              </div>
            </div>

            <form
              onSubmit={e => {
                e.preventDefault()
                handleTellTask(task)
              }}
              style={{ display: 'flex', alignItems: 'center', gap: 6 }}
            >
              <input
                type="text"
                value={tellText}
                disabled={isTelling}
                onChange={e => setTellDrafts(prev => ({ ...prev, [task.taskId]: e.target.value }))}
                placeholder={`给 ${task.partnerName || '伙伴'} 快捷追话或补充要求…`}
                style={{
                  flex: 1,
                  minWidth: 0,
                  height: 28,
                  padding: '0 9px',
                  borderRadius: 8,
                  border: '1px solid var(--line)',
                  background: 'var(--paper)',
                  color: 'var(--ink)',
                  fontSize: 12,
                  outline: 'none',
                }}
              />
              <button
                type="submit"
                className="nf-btn-soft"
                disabled={isTelling || !tellText.trim()}
                style={{
                  height: 28,
                  padding: '0 10px',
                  fontSize: 11.5,
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 4,
                  flex: 'none',
                }}
              >
                <Send size={11} />
                <span>{isTelling ? '发送中' : '追话'}</span>
              </button>
            </form>
          </div>
        )}
      </div>
    )
  }

  const renderSubagentTaskCard = (t: SwarmTaskItem) => {
    const roleMeta = resolveSubagentRole(t.role, t.roleName)
    const isTaskRunning = t.status === 'running'
    const isErr = t.status === 'error'
    const liveStepText = /^\d+$/.test(String(t.step || '').trim())
      ? (t.summary ? `第 ${t.step} 步 · ${t.summary}` : `第 ${t.step} 步`)
      : (t.step || t.summary)

    return (
      <div
        key={`sub-${t.subagentId}`}
        className={'nf-swarm-task-card' + (isTaskRunning ? ' is-running' : isErr ? ' is-error' : ' is-done')}
      >
        <div className="nf-swarm-task-top">
          {isTaskRunning ? (
            <span className="nf-swarm-task-dot is-running" aria-hidden="true" />
          ) : isErr ? (
            <AlertCircle size={13} className="nf-swarm-task-ico is-error" />
          ) : (
            <CheckCircle2 size={13} className="nf-swarm-task-ico is-done" />
          )}
          <PartnerAvatar avatar="core" name={roleMeta.label} size={18} interactive={false} />
          <span className={`nf-subagent-badge is-${roleMeta.tone}`}>{roleMeta.label}</span>
          <span
            style={{
              fontSize: 10.5,
              fontWeight: 500,
              color: 'var(--muted)',
              background: 'var(--pale)',
              padding: '1px 6px',
              borderRadius: 999,
              lineHeight: 1.4,
              flex: 'none',
            }}
          >
            Hearth
          </span>
          {t.artifactsCount > 0 && (
            <span className="nf-swarm-art-pill">
              <FileText size={10.5} />
              <span>{t.artifactsCount} 份产物</span>
            </span>
          )}
          <span className="nf-swarm-task-time">
            {formatElapsed(t.startedAt, isTaskRunning ? nowTick : t.updatedAt) || formatClock(t.updatedAt)}
          </span>
        </div>
        <div className="nf-swarm-task-title">{t.task}</div>
        {isTaskRunning
          ? (liveStepText && <div className="nf-swarm-task-step">{liveStepText}</div>)
          : (t.summary && t.summary !== t.task && <div className="nf-swarm-task-summary">{t.summary}</div>)
        }
      </div>
    )
  }

  return (
    <div className="nf-swarm-pane nf-timeline-pane">
      {/* Standalone sheet header */}
      {!embedded ? (
        <header className="nf-inbox-head">
          <div className="nf-files-head-title">
            <h3>后台任务</h3>
            <span className="nf-timeline-sub-label">跨引擎后台工单与实时进度</span>
          </div>
          <div className="nf-inbox-head-acts">
            <span
              className={
                'nf-swarm-status'
                + (isRunning ? ' is-running' : isDone ? ' is-done' : isError ? ' is-error' : ' is-idle')
              }
            >
              {isRunning && <i className="nf-swarm-live-dot" aria-hidden="true" />}
              {isDone && <CheckCircle2 size={11.5} />}
              {isError && <AlertCircle size={11.5} />}
              <span>{isRunning ? `运行中 · ${totalRunningCount}` : isDone ? '已完成' : isError ? '有异常' : '待命'}</span>
            </span>
            <button type="button" className="nf-icon-btn" title="刷新后台任务" onClick={handleRefresh}>
              <RefreshCw size={13.5} className={syncing ? 'nf-spin' : ''} />
            </button>
            {onToggleExpand && (
              <button type="button" className="nf-icon-btn" title={expanded ? '恢复默认宽度' : '加宽显示'} onClick={onToggleExpand}>
                {expanded ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
              </button>
            )}
            {onClose && (
              <button type="button" className="nf-icon-btn" title="收起后台任务" onClick={onClose}>
                <X size={15} />
              </button>
            )}
          </div>
        </header>
      ) : (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 8,
            padding: '10px 16px 8px',
            borderBottom: '1px solid var(--line-soft)',
          }}
        >
          <div style={{ minWidth: 0 }}>
            <div style={{ fontSize: 13.5, fontWeight: 600, color: 'var(--ink)', lineHeight: 1.3 }}>后台任务</div>
            <div style={{ fontSize: 11.5, color: 'var(--muted)', lineHeight: 1.35 }}>跨引擎后台工单与实时进度</div>
          </div>
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flex: 'none' }}>
            {totalTaskCount > 0 && (
              <span
                className={
                  'nf-swarm-status'
                  + (isRunning ? ' is-running' : isDone ? ' is-done' : isError ? ' is-error' : ' is-idle')
                }
              >
                {isRunning && <i className="nf-swarm-live-dot" aria-hidden="true" />}
                {isDone && <CheckCircle2 size={11.5} />}
                {isError && <AlertCircle size={11.5} />}
                <span>{isRunning ? `运行中 · ${totalRunningCount}` : isDone ? '全部完成' : isError ? '有异常' : '待命'}</span>
              </span>
            )}
            <button type="button" className="nf-icon-btn" title="刷新后台任务" onClick={handleRefresh}>
              <RefreshCw size={13.5} className={syncing ? 'nf-spin' : ''} />
            </button>
          </div>
        </div>
      )}

      {/* Optional sub-tabs when current session also has chronological subagent feed */}
      {feed.length > 0 && (
        <UnderlineTabs
          className="nf-swarm-utabs"
          ariaLabel="后台任务视图切换"
          value={subTab}
          onChange={(v: string) => setSubTab(v === 'feed' ? 'feed' : 'tasks')}
          tabs={[
            { value: 'tasks', label: '任务列表', count: totalTaskCount > 0 ? totalTaskCount : null },
            { value: 'feed', label: '子任务动态', count: feed.length },
          ]}
        />
      )}

      {/* Body */}
      <div className="nf-swarm-scroll">
        {subTab === 'feed' && feed.length > 0 ? (
          <div className="nf-swarm-board">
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
          </div>
        ) : totalTaskCount === 0 && !isRunning ? (
          <div className="nf-swarm-empty">
            <span className="nf-swarm-empty-ico">
              <ListTree size={18} />
            </span>
            <strong>暂无后台任务</strong>
            <p>
              当 {partnerName} 将任务异步派单给专职伙伴（Hearth / Codex / Antigravity / DeepSeek Harness）或启动子调研时，实时进度与现场输出都会汇集在这里。
            </p>
          </div>
        ) : (
          <div className="nf-swarm-overview">
            {/* Section 1: 正在运行 */}
            {(totalRunningCount > 0 || (isRunning && totalTaskCount === 0)) && (
              <section className="nf-swarm-section">
                <div className="nf-swarm-sec-head">
                  <span>正在运行</span>
                  <em>{totalRunningCount}</em>
                </div>
                {totalRunningCount > 0 ? (
                  <div className="nf-swarm-card-list">
                    {runningPartnerTasks.map(renderPartnerTaskCard)}
                    {runningSubagentTasks.map(renderSubagentTaskCard)}
                  </div>
                ) : (
                  <div className="nf-swarm-planning">
                    <Sparkles size={14} />
                    <span>{partnerName} 正在规划后台任务轨道，伙伴就绪后将自动出现在这里…</span>
                  </div>
                )}
              </section>
            )}

            {/* Section 2: 最近完成 */}
            {totalFinishedCount > 0 && (
              <section className="nf-swarm-section">
                <div className="nf-swarm-sec-head">
                  <span>最近完成</span>
                  <em>{totalFinishedCount}</em>
                </div>
                <div className="nf-swarm-card-list">
                  {finishedPartnerTasks.map(renderPartnerTaskCard)}
                  {finishedSubagentTasks.map(renderSubagentTaskCard)}
                </div>
              </section>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
