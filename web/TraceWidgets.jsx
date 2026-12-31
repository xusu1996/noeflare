import React, { useEffect, useId, useState } from 'react'
import {
  ChevronRight, FolderOpen, Copy, Plug, CheckCircle2, Circle,
  Sparkles, Terminal, FileText, FileCode2, FolderSearch, Globe,
  Zap, Wrench, HelpCircle, MessageSquare, ArrowRight,
  Film, Image as ImageIcon, Music, GitBranch, FileEdit
} from 'lucide-react'
import { IconSubagent, IconCorpus } from './AppIcon.jsx'
import { noe } from './hearth.js'
import { desk as d } from './services/desk.js'
import { toast } from './ui.js'
import { store } from './noe-store.js'
import { getTraceRenderer } from './workbench/registry.js'
import {
  extractActionCards,
  dispatchResourceIntent,
  isStudioWorkCard,
  isMediaCard,
} from './workbench/action-cards.js'
import { MotionCollapse } from './motion.js'

export const SUBAGENT_ROLE_META = {
  researcher: { id: 'researcher', label: '调研与采集', tone: 'researcher' },
  'logic-critic': { id: 'logic-critic', label: '逻辑与引文核查', tone: 'logic-critic' },
  creator: { id: 'creator', label: '多形态衍生与视觉', tone: 'creator' },
  publisher: { id: 'publisher', label: '多平台界面分发', tone: 'publisher' },
}

export function resolveSubagentRole(role = '', roleName = '', toolName = '') {
  const raw = String(role || '').trim().toLowerCase().replace(/_/g, '-')
  if (raw && SUBAGENT_ROLE_META[raw]) return SUBAGENT_ROLE_META[raw]
  if (raw === 'critic' || raw === 'fact-checker' || raw === 'verifier') return SUBAGENT_ROLE_META['logic-critic']
  if (raw === 'visual' || raw === 'designer' || raw === 'writer') return SUBAGENT_ROLE_META.creator
  if (raw === 'publish' || raw === 'distributor') return SUBAGENT_ROLE_META.publisher
  if (raw === 'research') return SUBAGENT_ROLE_META.researcher
  const rn = String(roleName || '').trim()
  if (rn) return { id: raw || 'custom', label: rn, tone: raw || 'researcher' }
  const tn = String(toolName || '').replace(/_/g, '.').toLowerCase()
  if (tn.includes('critic') || tn.includes('logic')) return SUBAGENT_ROLE_META['logic-critic']
  if (tn.includes('creator') || tn.includes('visual')) return SUBAGENT_ROLE_META.creator
  if (tn.includes('publish')) return SUBAGENT_ROLE_META.publisher
  return SUBAGENT_ROLE_META.researcher
}

export function SubagentRoleBadge({ role = '', roleName = '', toolName = '' }) {
  const meta = resolveSubagentRole(role, roleName, toolName)
  return <span className={`nf-subagent-badge is-${meta.tone}`}>{meta.label}</span>
}

function workKindLabel(kind) {
  if (kind === 'image_text') return '图文'
  if (kind === 'video' || kind === 'script') return '视频脚本'
  if (kind === 'short_post') return '短文'
  if (kind === 'note') return '笔记'
  return '长文'
}

const FLAME_PATH =
  'M 63.2,14.5 C 65.8,13.6 68.4,15.8 68.9,19.8 C 71.4,37.8 95.5,50.8 95.5,73.8 C 95.5,93.2 80.2,106.5 60,106.5 C 39.8,106.5 24.5,93.2 24.5,73.8 C 24.5,57.2 32.0,45.8 38.4,41.6 C 41.0,39.9 44.0,41.2 44.5,44.1 C 45.0,47.0 47.4,48.2 49.8,46.1 C 54.4,41.9 55.5,26.4 60.4,17.4 C 61.3,15.6 62.2,14.9 63.2,14.5 Z'

export function formatDuration(ms) {
  const s = Math.max(1, Math.round((ms || 0) / 1000))
  if (s < 60) return `${s} 秒`
  const m = Math.floor(s / 60)
  const r = s % 60
  return r ? `${m} 分 ${r} 秒` : `${m} 分`
}

/**
 * Approved Flame A (极简线描活焰):
 * Hollow cinnabar stroke matching the new core-less monolith silhouette,
 * animated rising inner heat-wave curve, soft radial aura, and 2 rising ember sparks.
 */
export function FlameBurningA({ size = 16 }) {
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, '')
  const auraId = `nf-fl-aura-${uid}`
  return (
    <svg viewBox="12 0 96 114" width={size} height={size} className="nf-fl-a" aria-hidden="true">
      <defs>
        <radialGradient id={auraId} cx="50%" cy="56%" r="50%">
          <stop offset="0%" stopColor="var(--point)" stopOpacity="0.32" />
          <stop offset="100%" stopColor="var(--point)" stopOpacity="0" />
        </radialGradient>
      </defs>
      <circle className="p-aura" cx="60" cy="68" r="40" fill={`url(#${auraId})`} />
      <path className="p-stroke" d={FLAME_PATH} fill="none" stroke="var(--point)" strokeWidth="8" strokeLinejoin="round" strokeLinecap="round" />
      <path className="p-wave" d="M 54,89 C 46,74 70,62 60,44" fill="none" stroke="var(--point)" strokeWidth="5.5" strokeLinecap="round" />
      <circle className="p-sp1" cx="44" cy="24" r="4.5" fill="var(--point)" />
      <circle className="p-sp2" cx="79" cy="22" r="4.0" fill="var(--point)" />
    </svg>
  )
}

export function ProgressRing({ done = 0, total = 0, size = 13 }) {
  const r = 5.2
  const c = 2 * Math.PI * r
  const off = c * (1 - (total > 0 ? Math.min(done / total, 1) : 0))
  return (
    <svg className="nf-ring-svg" width={size} height={size} viewBox="0 0 14 14" aria-hidden="true">
      <circle className="nf-ring-track" cx="7" cy="7" r={r} fill="none" strokeWidth="1.6" />
      <circle
        className={'nf-ring-fill' + (total > 0 && done >= total ? ' done' : '')}
        cx="7" cy="7" r={r} fill="none" strokeWidth="1.6" strokeLinecap="round"
        strokeDasharray={c.toFixed(2)} strokeDashoffset={off.toFixed(2)}
      />
    </svg>
  )
}

function toolMetaFor(name) {
  const n = String(name || '').replace(/_/g, '.')
  if (n === 'shell.exec') return { Icon: Terminal, label: '运行命令' }
  if (n === 'work.create') return { Icon: FileText, label: '新建文稿' }
  if (n === 'work.read') return { Icon: FileText, label: '读取文稿' }
  if (n === 'work.propose') return { Icon: FileText, label: '修改建议' }
  if (n === 'work.tree' || n === 'workspace.list') return { Icon: FolderSearch, label: '查阅空间' }
  if (n === 'work.move') return { Icon: FileText, label: '整理文稿' }
  if (n === 'fs.read') return { Icon: FileCode2, label: '读取文件' }
  if (n === 'fs.write' || n === 'fs.edit' || n === 'fs.patch') return { Icon: FileCode2, label: '写入文件' }
  if (n === 'fs.list' || n === 'fs.search') return { Icon: FolderSearch, label: '搜索文件' }
  if (n === 'web.search') return { Icon: Globe, label: '联网搜索' }
  if (n === 'web.fetch') return { Icon: Globe, label: '抓取网页' }
  if (n.startsWith('browser.')) return { Icon: Globe, label: '内置浏览器' }
  if (n.startsWith('subagent.')) return { Icon: IconSubagent, label: '子智能体' }
  if (n.startsWith('skill.')) return { Icon: Zap, label: '写作技能' }
  if (n.startsWith('corpus.')) return { Icon: IconCorpus, label: '语料库' }
  if (n === 'session.search') return { Icon: MessageSquare, label: '检索会话' }
  if (n.startsWith('mcp.')) return { Icon: Plug, label: '扩展工具' }
  return { Icon: Wrench, label: '工具调用' }
}

function cleanToolSummary(summary, fallback) {
  const s = String(summary || fallback || '')
    .replace(/^[✓×•\s]+/, '')
    .replace(/^(?:执行命令|读取文件|读取文稿|写入文件|新建文件|新建文稿|抓取网页|联网搜索|读取内置浏览器|打开预览|截取内置浏览器画面|派发子智能体|续聊子智能体)[：:\s]*/g, '')
    .trim()
  return s || String(fallback || '')
}

export function extractDeliverables(traceSteps = []) {
  return extractActionCards(traceSteps)
}

function fmtBytes(n) {
  if (!n) return ''
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`
  return `${(n / 1024 / 1024).toFixed(1)} MB`
}

function mediaActionLabels(card) {
  if (card.kind === 'media_video') {
    return { primary: '灯箱观看', alt: card.altPresentation === 'dock' ? '右侧伴看' : '', Icon: Film, tone: 'is-video', tag: '视频产物' }
  }
  if (card.kind === 'media_image') {
    return { primary: '灯箱放大', alt: card.altPresentation === 'dock' ? '右侧伴看' : '', Icon: ImageIcon, tone: 'is-image', tag: '图片产物' }
  }
  if (card.kind === 'media_audio') {
    return { primary: '右侧收听', alt: card.altPresentation === 'lightbox' ? '灯箱播放' : '', Icon: Music, tone: 'is-audio', tag: '音频产物' }
  }
  return { primary: '右侧打开', alt: '', Icon: null, tone: '', tag: '' }
}

function studioCardPresentation(item, autoOpened) {
  if (item.kind === 'studio_derive') {
    const subParts = [
      workKindLabel(item.workKind),
      item.charCount ? `${item.charCount.toLocaleString()} 字` : '',
      autoOpened ? '已自动打开' : '已衍生至创作台',
    ].filter(Boolean)
    return {
      Icon: GitBranch,
      tone: 'is-derive',
      heading: `已衍生：《${item.title}》`,
      sub: item.subtitle || subParts.join(' · '),
    }
  }
  if (item.kind === 'studio_proposal') {
    return {
      Icon: FileEdit,
      tone: 'is-proposal',
      heading: `改稿建议：《${item.title}》`,
      sub: item.subtitle || '点击进入创作台查看对照修改',
    }
  }
  const subParts = [
    workKindLabel(item.workKind),
    item.charCount ? `${item.charCount.toLocaleString()} 字` : '',
    autoOpened ? '已自动打开' : '已放入创作台待编辑',
  ].filter(Boolean)
  return {
    Icon: FileText,
    tone: 'is-work',
    heading: `已立项：《${item.title}》`,
    sub: item.subtitle || subParts.join(' · '),
  }
}

export function DeliverableBar({ deliverables = [], autoOpenedIds = null, isPartnerChat = false }) {
  if (!deliverables.length) return null

  const openWith = (item, presentationOverride) => {
    dispatchResourceIntent(item, presentationOverride, { isPartnerChat })
  }

  const revealItem = item => {
    const abs = item.localPath || item.absPath || (noe.space?.path && item.rel ? `${noe.space.path}/${item.rel}` : '')
    if (!abs) return toast('未获取到本地磁盘路径')
    d.call('revealPath', { path: abs }).catch(() => toast('无法在文件管理器中定位'))
  }

  const copyItemTarget = item => {
    if (item.kind === 'web_page' && item.url) {
      d.copy(item.url)
      toast('已复制网页链接')
      return
    }
    d.copy(item.rel || item.localPath || item.absPath || item.title)
    toast('已复制路径')
  }

  return (
    <div className="nf-deliv-bar">
      {deliverables.map(item => {
        if (isStudioWorkCard(item)) {
          const autoOpened = !!(item.workId && autoOpenedIds?.has?.(item.workId))
          const { Icon, tone, heading, sub } = studioCardPresentation(item, autoOpened)
          return (
            <button
              key={item.key}
              type="button"
              className={`nf-work-jump-card ${tone}`}
              onClick={() => openWith(item, 'stage')}
            >
              <span className="nf-work-jump-ico" aria-hidden="true">
                <Icon size={16} />
              </span>
              <span className="nf-work-jump-info">
                <strong className="nf-work-jump-title">{heading}</strong>
                <span className="nf-work-jump-sub">{sub}</span>
              </span>
              <span className="nf-work-jump-cta">
                <span>进入创作台</span>
                <ArrowRight size={14} />
              </span>
            </button>
          )
        }

        if (isMediaCard(item)) {
          const { primary, alt, Icon, tone, tag } = mediaActionLabels(item)
          const subParts = [item.subtitle || item.rel, fmtBytes(item.bytes), tag].filter(Boolean)
          const hasLocal = !!(item.localPath || item.absPath)
          return (
            <div key={item.key} className="nf-deliv-card">
              <div className={`nf-deliv-icon ${tone}`} aria-hidden="true">
                {Icon ? <Icon size={16} /> : item.badge}
              </div>
              <div className="nf-deliv-info">
                <div className="nf-deliv-title">{item.title}</div>
                <div className="nf-deliv-sub">{subParts.join(' · ')}</div>
              </div>
              <div className="nf-deliv-actions">
                <button
                  type="button"
                  className="nf-deliv-btn primary"
                  onClick={() => openWith(item, item.defaultPresentation)}
                >
                  {primary}
                </button>
                {item.altPresentation && alt && (
                  <button
                    type="button"
                    className="nf-deliv-btn secondary"
                    onClick={() => openWith(item, item.altPresentation)}
                  >
                    {alt}
                  </button>
                )}
                {hasLocal && (
                  <button
                    type="button"
                    className="nf-deliv-btn"
                    title="在文件管理器中显示"
                    aria-label="在文件管理器中显示"
                    onClick={() => revealItem(item)}
                  >
                    <FolderOpen size={13} />
                  </button>
                )}
                <button
                  type="button"
                  className="nf-deliv-btn"
                  title="复制路径"
                  aria-label="复制路径"
                  onClick={() => copyItemTarget(item)}
                >
                  <Copy size={13} />
                </button>
              </div>
            </div>
          )
        }

        if (item.kind === 'web_page') {
          return (
            <div key={item.key} className="nf-deliv-card">
              <div className="nf-deliv-icon is-web" aria-hidden="true">
                <Globe size={16} />
              </div>
              <div className="nf-deliv-info">
                <div className="nf-deliv-title">{item.title}</div>
                <div className="nf-deliv-sub">{item.subtitle || item.url}</div>
              </div>
              <div className="nf-deliv-actions">
                <button type="button" className="nf-deliv-btn primary" onClick={() => openWith(item, 'dock')}>
                  右侧打开
                </button>
                <button
                  type="button"
                  className="nf-deliv-btn"
                  title="复制网页链接"
                  aria-label="复制网页链接"
                  onClick={() => copyItemTarget(item)}
                >
                  <Copy size={13} />
                </button>
              </div>
            </div>
          )
        }

        const hasLocal = !!(item.localPath || item.absPath)
        const subParts = [item.subtitle || item.rel, fmtBytes(item.bytes)].filter(Boolean)
        return (
          <div key={item.key} className="nf-deliv-card">
            <div className="nf-deliv-icon">{item.badge || 'FILE'}</div>
            <div className="nf-deliv-info">
              <div className="nf-deliv-title">{item.title}</div>
              <div className="nf-deliv-sub">{subParts.join(' · ')}</div>
            </div>
            <div className="nf-deliv-actions">
              <button
                type="button"
                className="nf-deliv-btn primary"
                onClick={() => openWith(item, item.defaultPresentation || 'dock')}
              >
                右侧打开
              </button>
              {item.altPresentation && (
                <button
                  type="button"
                  className="nf-deliv-btn secondary"
                  onClick={() => openWith(item, item.altPresentation)}
                >
                  {item.altPresentation === 'lightbox' ? '灯箱预览' : '右侧伴看'}
                </button>
              )}
              {hasLocal && (
                <button
                  type="button"
                  className="nf-deliv-btn"
                  title="在文件管理器中显示"
                  aria-label="在文件管理器中显示"
                  onClick={() => revealItem(item)}
                >
                  <FolderOpen size={13} />
                </button>
              )}
              <button
                type="button"
                className="nf-deliv-btn"
                title="复制路径"
                aria-label="复制路径"
                onClick={() => copyItemTarget(item)}
              >
                <Copy size={13} />
              </button>
            </div>
          </div>
        )
      })}
    </div>
  )
}

function ReasoningRow({ text, defaultOpen = false }) {
  const [open, setOpen] = useState(defaultOpen)
  const firstLine = String(text || '').trim().split(/\r?\n/)[0] || ''
  return (
    <div className="nf-trow-wrap">
      <button type="button" className="nf-trow" onClick={() => setOpen(v => !v)} aria-expanded={open}>
        <span className="nf-trow-ico"><Sparkles size={13} /></span>
        <span className="nf-trow-main">
          <span className="nf-trow-kind">思考</span>
          {firstLine && <><span className="nf-trow-sep">·</span><span className="nf-trow-desc">{firstLine}</span></>}
        </span>
      </button>
      <MotionCollapse open={open} className="nf-trow-expand">
        <div className="nf-trace-reason">{text}</div>
      </MotionCollapse>
    </div>
  )
}

function TodoSection({ items }) {
  const [open, setOpen] = useState(true)
  if (!Array.isArray(items) || !items.length) return null
  const doneCount = items.filter(it => it.status === 'done' || it.done).length
  return (
    <div className="nf-todo-sec">
      <button type="button" className="nf-todo-head" onClick={() => setOpen(v => !v)} aria-expanded={open}>
        <ChevronRight size={12} className={'nf-trace-caret' + (open ? ' open' : '')} />
        <span>任务进展</span>
        <span className="nf-ring-wrap">
          <ProgressRing done={doneCount} total={items.length} />
          <span>{doneCount}/{items.length} 步</span>
        </span>
      </button>
      <MotionCollapse open={open} className="nf-todo-list">
        {items.map((it, idx) => {
          const status = it.status || (it.done ? 'done' : 'pending')
          return (
            <div key={idx} className={'nf-todo-row is-' + status}>
              <span className="nf-todo-ico">
                {status === 'done'
                  ? <CheckCircle2 size={13} />
                  : status === 'in_progress'
                    ? <span className="nf-live-dot" />
                    : <Circle size={12} />}
              </span>
              <span>{it.text}</span>
            </div>
          )
        })}
      </MotionCollapse>
    </div>
  )
}

function ToolRow({ s, idx, r, displayMode }) {
  const pluginRenderer = getTraceRenderer(s)
  const pluginRendered = pluginRenderer?.(s, idx, r)
  if (pluginRendered) return pluginRendered

  const norm = String(s.name || '').replace(/_/g, '.')
  const { Icon, label } = toolMetaFor(s.name)
  const desc = cleanToolSummary(s.summary, s.args?.path || s.args?.command || s.name)
  const isRead = norm === 'fs.read' && s.args?.path
  const lineRef = isRead && (s.args.offset || s.args.limit)
    ? `#L${s.args.offset || 1}-${(s.args.offset || 1) + (s.args.limit || 200) - 1}`
    : ''
  const subArtifacts = norm.startsWith('subagent.') && Array.isArray(s.result?.artifacts)
    ? s.result.artifacts
    : null
  const isSubagent = norm.startsWith('subagent.')
  const subRole = s.args?.role || s.result?.role || s.role || ''
  const subRoleName = s.result?.roleName || s.args?.roleName || s.roleName || ''
  const hasDetail = displayMode === 'detailed' || !s.ok || (subArtifacts && subArtifacts.length > 0)
  const [open, setOpen] = useState(false)

  return (
    <div className={'nf-trow-wrap' + (s.ok ? '' : ' is-soft-err')}>
      <button
        type="button"
        className="nf-trow"
        disabled={!hasDetail}
        onClick={() => hasDetail && setOpen(v => !v)}
      >
        <span className="nf-trow-ico"><Icon size={13} /></span>
        <span className="nf-trow-main">
          {isSubagent ? (
            <SubagentRoleBadge role={subRole} roleName={subRoleName} toolName={norm} />
          ) : (
            <span className="nf-trow-kind">{label}</span>
          )}
          <span className="nf-trow-sep">·</span>
          <span className="nf-trow-desc">
            {desc}
            {lineRef && <span className="nf-line-ref"> {lineRef}</span>}
            {!s.ok && <span className="nf-soft-err-tag">（已重试）</span>}
          </span>
        </span>
      </button>
      {hasDetail && (
        <MotionCollapse open={open} className="nf-trow-expand">
          {subArtifacts && subArtifacts.length > 0 && (
            <div className="nf-sub-artifacts">
              {subArtifacts.slice(0, 8).map((a, i) => (
                <span key={i} className="nf-file-chip" title={a.path}>
                  <span>{a.name}</span>
                  <span className="nf-line-ref">{fmtBytes(a.bytes)}</span>
                </span>
              ))}
            </div>
          )}
          {(displayMode === 'detailed' || !s.ok) && (
            <pre>{s.ok ? JSON.stringify(s.result, null, 2) : s.error}</pre>
          )}
        </MotionCollapse>
      )}
    </div>
  )
}

function renderTraceStepsList(steps, r, displayMode) {
  return steps.map((s, idx) => {
    if (s.type === 'approval') {
      return (
        <div key={idx} className="nf-trow">
          <span className="nf-trow-ico"><HelpCircle size={13} /></span>
          <span className="nf-trow-main">
            <span className="nf-trow-kind">审批</span>
            <span className="nf-trow-sep">·</span>
            <span className="nf-trow-desc">{s.tool}（{s.decision === 'allow' ? '已允许' : '已拒绝'}）</span>
          </span>
        </div>
      )
    }
    if (s.type === 'reasoning' && s.reasoning) {
      return <ReasoningRow key={idx} text={s.reasoning} defaultOpen={false} />
    }
    if (s.type === 'tool') {
      return <ToolRow key={idx} s={s} idx={idx} r={r} displayMode={displayMode} />
    }
    if (s.type === 'assistant' && s.text) {
      return (
        <div key={idx} className="nf-trow">
          <span className="nf-trow-ico"><MessageSquare size={13} /></span>
          <span className="nf-trow-main">
            <span className="nf-trow-desc">{String(s.text).trim().split(/\r?\n/)[0]}</span>
          </span>
        </div>
      )
    }
    return null
  })
}

/**
 * Unified Warm-Gray Box WorkTrace (DSH-aligned 16px monochrome icon rail + Flame A):
 * - Single box during live runs (receives current run's completed `steps`, live `reasoningLive`, `todo`, `activity`).
 * - Streaming `streamText` always renders ABOVE the burning footer so `思维燃烧中，用时 N 秒 …` stays pinned at bottom.
 */
export function WorkTrace({
  steps = [],
  streamText = '',
  durationMs = 0,
  live = false,
  startedAt = 0,
  activity = '',
  reasoningLive = '',
  todo = [],
  turnFailed = false,
  r,
}) {
  const displayMode = store.settings.stepDisplay || 'compact'
  const collapseRule = store.settings.stepCollapse || 'after_done'
  const [open, setOpen] = useState(live || collapseRule === 'always_expand')
  const [nowTs, setNowTs] = useState(() => Date.now())

  useEffect(() => {
    if (live) { setOpen(true); return }
    if (collapseRule === 'after_done') setOpen(false)
    if (collapseRule === 'always_expand') setOpen(true)
    if (collapseRule === 'always_collapse') setOpen(false)
  }, [live, collapseRule])

  useEffect(() => {
    if (!live) return
    setNowTs(Date.now())
    const timer = setInterval(() => setNowTs(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [live, startedAt])

  const toolSteps = steps.filter(s => s.type === 'tool')
  const foregroundTools = toolSteps.filter(s => s.tool !== 'partner.dispatch' && s.tool !== 'todo.update')
  const hasApproval = steps.some(s => s.type === 'approval')
  const hasTodo = Array.isArray(todo) && todo.length > 0
  const liveSubagent = live && r?.subagentStatus ? r.subagentStatus : null
  const hasBoxContent = steps.length > 0 || !!reasoningLive || hasTodo || !!liveSubagent

  if (!live && !turnFailed && foregroundTools.length === 0 && !hasApproval && displayMode !== 'detailed') {
    return null
  }

  const liveSecs = Math.max(1, Math.round(((live && startedAt ? nowTs - startedAt : 0) || 1000) / 1000))
  const burnCopy = `思维燃烧中，用时 ${liveSecs} 秒 …`
  const todoDone = hasTodo ? todo.filter(x => x.status === 'done' || x.done).length : 0

  if (live) {
    const cleanActivity = String(activity || '').replace(/[…\.]+$/, '')
    const subagentSummary = String(liveSubagent?.summary || liveSubagent?.step || '').replace(/[…\.]+$/, '')
    const showActiveRow = cleanActivity && cleanActivity !== '思考中' && cleanActivity !== '正在思考' && (!liveSubagent || cleanActivity !== subagentSummary)
    const showFootInsideBox = !streamText && hasBoxContent
    const showSoloFoot = !hasBoxContent && !streamText
    const showOuterFoot = !!streamText

    return (
      <div className="nf-trace is-live">
        {hasBoxContent && (
          <div className="nf-trace-box">
            {hasTodo && <TodoSection items={todo} />}
            {renderTraceStepsList(steps, r, displayMode)}
            {reasoningLive && <ReasoningRow text={reasoningLive} defaultOpen={displayMode === 'detailed'} />}
            {liveSubagent && (
              <div className="nf-trow is-active">
                <span className="nf-trow-ico"><span className="nf-live-dot" /></span>
                <span className="nf-trow-main">
                  <SubagentRoleBadge role={liveSubagent.role} roleName={liveSubagent.roleName} />
                  <span className="nf-trow-sep">·</span>
                  <span className="nf-trow-desc">
                    {liveSubagent.summary || liveSubagent.step || '正在后台协作执行…'}
                  </span>
                </span>
              </div>
            )}
            {showActiveRow && (
              <div className="nf-trow is-active">
                <span className="nf-trow-ico"><span className="nf-live-dot" /></span>
                <span className="nf-trow-main">
                  <span className="nf-trow-desc">{cleanActivity}</span>
                </span>
              </div>
            )}
            {showFootInsideBox && (
              <div className="nf-trace-box-foot">
                <FlameBurningA size={16} />
                <span className="nf-burn-copy">{burnCopy}</span>
                {hasTodo && (
                  <span className="nf-ring-wrap nf-foot-right">
                    <ProgressRing done={todoDone} total={todo.length} />
                    <span>{todoDone}/{todo.length}</span>
                  </span>
                )}
              </div>
            )}
          </div>
        )}
        {streamText && <div className="nf-live-stream-text">{streamText}</div>}
        {(showSoloFoot || showOuterFoot) && (
          <div className={showOuterFoot ? 'nf-live-foot-outer' : 'nf-burn-solo'}>
            <FlameBurningA size={16} />
            <span className="nf-burn-copy">{burnCopy}</span>
          </div>
        )}
      </div>
    )
  }

  const allReadOnlyTools = foregroundTools.length > 0 && foregroundTools.every(s =>
    /^(search|web|read|list|fetch|memory\.(search|list|get)|work\.(list|read|search)|corpus|browser_|file\.read)/i.test(String(s.tool || ''))
  )
  const label = turnFailed
    ? '执行未完成'
    : foregroundTools.length > 0
      ? (allReadOnlyTools ? `查阅了 ${foregroundTools.length} 处资料` : `完成了 ${foregroundTools.length} 项操作`)
      : `执行细节 · ${formatDuration(durationMs)}`
  return (
    <div className={'nf-trace' + (turnFailed ? ' has-err' : '')}>
      <button type="button" className="nf-trace-head" onClick={() => setOpen(v => !v)} aria-expanded={open}>
        <span>{label}</span>
        <ChevronRight size={13} className={'nf-trace-caret' + (open ? ' open' : '')} />
      </button>
      <MotionCollapse open={open} className="nf-trace-box nf-trace-box-done">
        {renderTraceStepsList(steps, r, displayMode)}
      </MotionCollapse>
    </div>
  )
}
