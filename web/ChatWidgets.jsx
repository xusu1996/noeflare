import React, { useState, useRef, useEffect, useLayoutEffect, useMemo } from 'react'
import { createPortal } from 'react-dom'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'
import MarkdownIt from 'markdown-it'
import { diffChars } from 'diff'
import {
  ChevronDown, ChevronRight, GitFork, X, ArrowUpRight, Copy,
  FilePlus2, Shield, Brain, FolderOpen, Layers,
  Check, Undo2, TriangleAlert, Plug
} from 'lucide-react'
import { IconNoeSpark, IconCorpus } from './AppIcon.jsx'
import { desk as d } from './main.js'
import { noe } from './hearth.js'
import { toast, report, dialog, openMenu } from './ui.js'
import {
  store, update, signal, rpc, routeFor, modelProfileFor,
  checkRouteReady, prepare, ensureSelection, fork, decide, reply,
  saveProposal, describeError, assertSpace
} from './noe-store.js'
import { getTraceRenderer } from './workbench/registry.js'

export const EFFORT_LABELS = { off: '不思考', low: '轻度', medium: '标准', high: '深度' }
export const POLICY_LABELS = { suggest: '建议模式', draft: '协作模式', managed: '自主模式' }

const md = new MarkdownIt({ html: false, breaks: true, linkify: true }).disable(['image'])
const mdText = text => md.render(text || '')

export function fmtContextBadge(tokens) {
  if (!tokens) return ''
  return tokens >= 1_000_000 ? `${Math.round(tokens / 1_000_000)}M` : `${Math.round(tokens / 1024)}K`
}

export function shortModelLabel(provider, model, compact = false) {
  const meta = modelProfileFor(provider, model)
  if (compact && meta?.shortLabel) return meta.shortLabel
  if (meta?.label && meta.label !== model) return meta.label
  if (model) return model.split('/').pop()
  if (provider === 'gemini') return 'Gemini'
  return 'DeepSeek'
}

function formatDuration(ms) {
  if (!ms || ms < 1000) return '1 秒'
  const sec = Math.max(1, Math.round(ms / 1000))
  if (sec < 60) return `${sec} 秒`
  const m = Math.floor(sec / 60)
  const s = sec % 60
  return s ? `${m} 分钟 ${s} 秒` : `${m} 分钟`
}

export function Btn({ icon: I, label, text, cls = '', on, disabled, children, ...props }) {
  return (
    <button
      type="button"
      title={label || text}
      aria-label={label || text}
      disabled={disabled}
      className={'noe-btn ' + cls}
      onClick={e => {
        if (!on) return
        const anchor = e.currentTarget
        const fakeEvent = {
          currentTarget: anchor,
          target: e.target,
          nativeEvent: e.nativeEvent,
          stopPropagation: () => e.stopPropagation(),
          preventDefault: () => e.preventDefault()
        }
        try {
          const out = on(fakeEvent)
          if (out && typeof out.then === 'function') out.catch(report)
        } catch (err) {
          report(err)
        }
      }}
      {...props}
    >
      {I && <I />}{text && <span>{text}</span>}{children}
    </button>
  )
}

export function WorkspacePicker({ disabled }) {
  function choose(e) {
    if (!noe.connected) return
    openMenu(e.currentTarget, [
      '选择会话工作区',
      ...noe.spaces.map(s => [
        (s.id === noe.space?.id ? '✓ ' : '') + s.name,
        async () => {
          await noe.selectSpace(s.id)
        },
        s.available ? `${s.stats?.total || 0} 篇` : '离线'
      ]),
      null,
      ['添加工作区文件夹…', () => noe.mountSpace()]
    ], false)
  }
  return (
    <button type="button" className="nf-ws-chip" disabled={disabled} onClick={choose} title="选择本次会话的工作区">
      <FolderOpen size={13} />
      <span>{noe.space?.name || '选择工作区'}</span>
      <ChevronDown size={11} />
    </button>
  )
}

export function ModelPicker({ draft, disabled, onSelect, compact = false }) {
  const { provider, model } = routeFor(draft)
  const profile = modelProfileFor(provider, model)
  const ctxBadge = fmtContextBadge(profile?.contextWindow)
  const apply = (p, m) => {
    if (onSelect) onSelect(p, m)
    else { draft.provider = p; draft.model = m; update() }
  }
  function choose(e) {
    const rows = []
    const detailFor = (provId, mId) => {
      const win = fmtContextBadge(modelProfileFor(provId, mId)?.contextWindow)
      const active = provider === provId && model === mId
      return [win, active ? '✓' : ''].filter(Boolean).join(' · ')
    }
    const groupWindowBadge = (provId, ids) => {
      const badges = [...new Set(ids.map(mId => fmtContextBadge(modelProfileFor(provId, mId)?.contextWindow)).filter(Boolean))]
      return badges.join(' / ')
    }
    for (const p of store.providers) {
      if (p.id === 'magpie') {
        const dsIds = (p.models || []).filter(id => id.startsWith('deepseek/'))
        const gIds = (p.models || []).filter(id => id.startsWith('google/'))
        if (dsIds.length) {
          const dsWin = groupWindowBadge('magpie', dsIds)
          rows.push(`DeepSeek（本机网关${dsWin ? ` · ${dsWin}` : ''}）`)
          for (const m of dsIds) {
            rows.push([shortModelLabel('magpie', m), () => apply('magpie', m), detailFor('magpie', m)])
          }
        }
        if (gIds.length) {
          const gWin = groupWindowBadge('magpie', gIds)
          rows.push(`Google Gemini（本机网关${gWin ? ` · ${gWin}` : ''}）`)
          for (const m of gIds) {
            rows.push([shortModelLabel('magpie', m), () => apply('magpie', m), detailFor('magpie', m)])
          }
        }
      } else {
        rows.push(p.label)
        for (const m of (p.models || [])) {
          rows.push([shortModelLabel(p.id, m), () => apply(p.id, m), detailFor(p.id, m)])
        }
      }
    }
    rows.push(null, ['模型与上下文设置…', () => signal('open-settings', 'ai')])
    openMenu(e.currentTarget, rows, true)
  }
  return (
    <button
      type="button"
      className="nf-model-pill"
      disabled={disabled}
      onClick={choose}
      title={`切换模型 · 当前：${shortModelLabel(provider, model, false)}${ctxBadge ? ` (${ctxBadge} 上下文)` : ''}`}
    >
      <IconNoeSpark size={13} />
      <span className="nf-model-full">{shortModelLabel(provider, model, compact)}</span>
      <span className="nf-model-short">{shortModelLabel(provider, model, true)}</span>
      {ctxBadge && <em className="nf-ctx-badge">{ctxBadge}</em>}
      <ChevronDown size={11} className="nf-pill-chev" />
    </button>
  )
}

export function EffortPicker({ draft, disabled }) {
  const current = draft.reasoningEffort || store.settings.reasoningEffort || 'medium'
  function choose(e) {
    openMenu(e.currentTarget, [
      '思考深度',
      ...['off', 'low', 'medium', 'high'].map(k => [
        EFFORT_LABELS[k],
        () => { draft.reasoningEffort = k; update() },
        current === k ? '✓' : ''
      ])
    ], true)
  }
  return (
    <button type="button" className="nf-effort-pill" disabled={disabled} onClick={choose} title={`思考深度：${EFFORT_LABELS[current]}`}>
      <Brain size={13} />
      <span>{EFFORT_LABELS[current]}</span>
    </button>
  )
}

export function PolicyPicker({ disabled }) {
  const current = store.settings.policy || 'suggest'
  function choose(e) {
    openMenu(e.currentTarget, [
      '协作权限',
      ['建议模式', () => rpc('settings.update', { policy: 'suggest' }).then(s => { store.settings = s; noe.settings = s; update() }), current === 'suggest' ? '✓' : '写入需确认'],
      ['协作模式', () => rpc('settings.update', { policy: 'draft' }).then(s => { store.settings = s; noe.settings = s; update() }), current === 'draft' ? '✓' : '可新建草稿与语料'],
      ['自主模式', () => rpc('settings.update', { policy: 'managed' }).then(s => { store.settings = s; noe.settings = s; update() }), current === 'managed' ? '✓' : '自动执行工作区操作'],
      null,
      ['能力与权限设置…', () => signal('open-settings', 'privacy')]
    ], false)
  }
  return (
    <button type="button" className="nf-policy-pill" disabled={disabled} onClick={choose} title={`协作权限：${POLICY_LABELS[current] || '建议模式'}`}>
      <Shield size={13} />
      <span>{POLICY_LABELS[current] || '建议模式'}</span>
      <ChevronDown size={11} className="nf-pill-chev" />
    </button>
  )
}

/** Codex-inspired fine-grained character diff for replace edits inside ProposalCard. */
function InlineWordDiff({ before = '', after = '' }) {
  const parts = useMemo(() => {
    if (!before || !after || before.length + after.length > 3600) return null
    return diffChars(before, after)
  }, [before, after])

  if (!parts) {
    return (
      <>
        <div><small>替换 · 原文</small>{before}</div>
        <div><small>替换 · 新内容</small>{after}</div>
      </>
    )
  }
  return (
    <div className="noe-inline-diff">
      <small>替换对照（红删绿增）</small>
      <div className="noe-inline-diff-body">
        {parts.map((part, idx) =>
          part.removed
            ? <del key={idx}>{part.value}</del>
            : part.added
              ? <ins key={idx}>{part.value}</ins>
              : <span key={idx}>{part.value}</span>
        )}
      </div>
    </div>
  )
}

export function ProposalCard({ data, done }) {
  const [waiting, wait] = useState(false)
  const [error, fail] = useState('')
  const p = store.proposals.get(data.id) || data
  const target = p.target, work = target.kind === 'work'

  async function choose(action) {
    if (waiting) return
    wait(true); fail('')
    try {
      const result = await decide(p, action)
      if (action === 'accept' && work) {
        store.recent = result
        update()
        signal('switch-to-editor', { openCorpus: false })
      }
      done?.(result)
      toast(action === 'undo' ? '已撤销采纳' : action === 'reject' ? '已放弃建议' : work ? `已采纳到《${target.title}》` : '已更新创作偏好')
    } catch (e) {
      fail(describeError(e)); report(e)
    } finally {
      wait(false)
    }
  }

  const status = { accepted: '已采纳', rejected: '已放弃', undone: '已撤销', stale: '原段落已变动，建议失效' }[p.status]
  const opBadge = op => ({ replace: '替换', insert_after: '后插', insert_before: '前插', delete: '删除' }[op || 'replace'] || '修改')

  return (
    <div className="noe-proposal" data-status={p.status}>
      <div className="noe-target">
        <b>{work ? `《${target.title}》` : target.scope === 'profile' ? '全局写作风格' : '空间创作偏好'}</b>
        <small>{work ? `${p.edits.length} 处修改${p.newTitle ? ' · 含改标题' : ''}` : (target.mode === 'replace' ? '修订偏好' : '追加偏好')}</small>
      </div>
      {p.newTitle && (
        <div className="noe-diff">
          <div><small>原标题</small>{target.title}</div>
          <div><small>新标题</small>{p.newTitle}</div>
        </div>
      )}
      {p.rationale && <div className="noe-reason">{p.rationale}</div>}
      {p.edits.map((a, i) => (
        <div className="noe-diff" key={i}>
          {(!a.op || a.op === 'replace') && a.before && a.after ? (
            <InlineWordDiff before={a.before} after={a.after} />
          ) : (
            <>
              {(a.op === 'replace' || a.op === 'delete' || !a.op) && (
                <div><small>{opBadge(a.op)} · 原文</small>{a.before}</div>
              )}
              {a.op !== 'delete' && (
                <div><small>{opBadge(a.op)} · 新内容</small>{a.after}</div>
              )}
            </>
          )}
        </div>
      ))}
      {p.append && <div className="noe-append">{p.append}</div>}
      {p.warnings?.map((w, i) => <div className="noe-warn" key={i}><TriangleAlert size={14} />{w}</div>)}
      {error && <div className="noe-warn" role="alert">{error}</div>}
      <div className="noe-row">
        {status && <small>{status}</small>}<i />
        {p.status === 'pending' && <>
          <Btn text="放弃" disabled={waiting} on={() => choose('reject')} />
          <Btn cls="noe-solid" icon={Check} text={work ? '采纳到正文' : '确认更新'} disabled={waiting} on={() => choose('accept')} />
        </>}
        {p.status === 'accepted' && work && <Btn icon={Undo2} text="撤销采纳" disabled={waiting} on={() => choose('undo')} />}
      </div>
    </div>
  )
}

export function InteractionDialog({ item: x }) {
  const box = useRef(), [value, change] = useState(''), [pending, wait] = useState(false), [err, fail] = useState('')
  const question = x.kind === 'question', approval = x.kind === 'approval'
  const title = question ? 'Noe 想确认一件事' : '确认执行此操作'

  useLayoutEffect(() => { const el = box.current; el.showModal(); return () => el.close() }, [])
  useEffect(() => { wait(false); fail(''); change('') }, [x.id])
  async function answer(data) {
    if (pending) return
    wait(true)
    try { await reply(x.id, data) } catch (e) { fail(describeError(e)); wait(false) }
  }
  const dismiss = () => answer(approval ? 'deny' : null)

  return (
    <dialog className="noe-modal noe-ui" ref={box} aria-label={title} onKeyDown={e => e.stopPropagation()} onCancel={e => { e.preventDefault(); dismiss() }}>
      <div className="noe-row"><IconNoeSpark /><strong>{title}</strong><i /><Btn icon={X} label="取消" on={dismiss} /></div>
      {question ? <>
        <p>{x.question}</p>
        <div className="noe-presets">{x.options?.map((opt, i) => <Btn key={i} text={opt} disabled={pending} on={() => answer(opt)} />)}</div>
        <textarea rows={3} value={value} onChange={e => change(e.target.value)} placeholder="或直接写下你的回答…" />
      </> : <>
        <p>{x.summary || x.tool}</p>
        <small>{x.tool}</small>
        <pre>{JSON.stringify(x.args, null, 2)}</pre>
      </>}
      {err && <div role="alert" className="noe-warn">{err}</div>}
      <div className="noe-row">
        <small>待处理 {store.pending.length} 项</small><i />
        <Btn text={approval ? '拒绝' : '跳过'} on={dismiss} disabled={pending} />
        <Btn cls="noe-solid" disabled={pending || (!approval && !value.trim())} text={approval ? '允许执行' : '回答'} on={() => answer(approval ? 'allow' : value.trim())} />
      </div>
    </dialog>
  )
}

function CreateFromAnswer({ g, r, text }) {
  async function materialize() {
    assertSpace(g)
    const heading = text.match(/^\s*#[ \t]+([^\n]+)(?:\n+|$)/)
    const suggested = heading?.[1]?.trim() || r.summary.title || '新文章'
    const title = await dialog('存为新文章', `将保存到工作区「${noe.space.name}」并作为标签打开。`, '创建并打开', suggested)
    if (!title?.trim()) return
    assertSpace(g)
    const body = heading ? '# ' + title.trim() + '\n\n' + text.slice(heading[0].length) : text
    await noe.createWork(title.trim(), body, 'article', '')
  }
  return <Btn icon={FilePlus2} text="存为文章" on={materialize} />
}

/**
 * Fallback trace renderer map (primary trace renderers are registered declaratively
 * by UI plugins in `web/plugins/*.jsx` via `registerUIPlugin({ traceRenderers })`).
 */
export const TOOL_TRACE_RENDERERS = new Map()

export function WorkTrace({ steps, durationMs, live = false, startedAt = 0, activity = '', reasoningLive = '', r }) {
  const displayMode = store.settings.stepDisplay || 'compact'
  const collapseRule = store.settings.stepCollapse || 'after_done'
  const [open, setOpen] = useState(collapseRule === 'always_expand')
  const [nowTs, setNowTs] = useState(() => Date.now())

  useEffect(() => {
    if (!live && collapseRule === 'after_done') setOpen(false)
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
  const reasonSteps = steps.filter(s => s.reasoning)
  const totalCount = toolSteps.length
  const failed = toolSteps.some(s => !s.ok)
  if (!live && !totalCount && !reasonSteps.length && !steps.some(s => s.type === 'approval')) return null

  const liveElapsedMs = live && startedAt ? Math.max(1000, nowTs - startedAt) : 0
  const cleanActivity = (activity || '思考中').replace(/[…\.]+$/, '')
  const label = live
    ? `${cleanActivity}${liveElapsedMs ? ` · ${formatDuration(liveElapsedMs)}` : '…'}`
    : `用时 ${formatDuration(durationMs)}${totalCount ? ` · ${totalCount} 步` : ''}${failed ? '（含异常）' : ''}`

  return (
    <div className={'nf-trace' + (live ? ' live' : '') + (failed ? ' has-err' : '')}>
      <button type="button" className="nf-trace-head" onClick={() => setOpen(v => !v)} aria-expanded={open}>
        <Layers size={13} className="nf-trace-ico" />
        <span>{label}</span>
        <ChevronRight size={13} className={'nf-trace-caret' + (open ? ' open' : '')} />
      </button>
      {open && (
        <div className="nf-trace-body">
          {steps.map((s, idx) => {
            if (s.type === 'approval') {
              return <div key={idx} className="nf-trace-item">{s.tool} · {s.decision === 'allow' ? '已允许' : '已拒绝'}</div>
            }
            if (s.reasoning) {
              return (
                <div key={idx} className="nf-trace-reason">
                  <small>思考过程</small>
                  <div>{s.reasoning}</div>
                </div>
              )
            }
            if (s.type === 'tool') {
              const pluginRenderer = getTraceRenderer(s)
              const pluginRendered = pluginRenderer?.(s, idx, r)
              if (pluginRendered) return pluginRendered
              const normName = String(s.name || '').replace(/_/g, '.')
              const customRenderer = TOOL_TRACE_RENDERERS.get(s.name) || TOOL_TRACE_RENDERERS.get(normName)
              const rendered = customRenderer?.(s, idx, r)
              if (rendered) return rendered
              if (String(s.name || '').startsWith('mcp.')) {
                return (
                  <div key={idx} className={'nf-trace-item nf-trace-skill' + (s.ok ? '' : ' err')}>
                    <Plug size={12} />
                    <span>{s.summary || s.name}</span>
                  </div>
                )
              }
              return (
                <div key={idx} className={'nf-trace-item' + (s.ok ? '' : ' err')}>
                  <span className="nf-trace-dot" />
                  <span className="nf-trace-sum">{s.summary || s.name}</span>
                  {(displayMode === 'detailed' || !s.ok) && (
                    <pre>{s.ok ? JSON.stringify(s.result, null, 2) : s.error}</pre>
                  )}
                </div>
              )
            }
            if (displayMode !== 'compact' && s.type === 'assistant' && s.text) {
              return <div key={idx} className="nf-trace-item">{s.text}</div>
            }
            return null
          })}
          {live && reasoningLive && (
            <div className="nf-trace-reason">
              <small>实时思考</small>
              <div>{reasoningLive}</div>
            </div>
          )}
        </div>
      )}
    </div>
  )
}

/**
 * Codex-style Conversation Turn Minimap / Outline Rail.
 * Shows sleek horizontal tick bars along the left edge when a conversation has >= 2 turns.
 * Hovering any tick reveals a floating preview card; clicking scrolls smoothly to that turn.
 */
export function TurnMinimap({ turns = [], activeKey = '', onJump }) {
  const [hoveredKey, setHoveredKey] = useState('')
  if (turns.length < 2) return null

  const hoveredTurn = turns.find(t => t.key === hoveredKey) || null

  return (
    <aside
      className="nf-minimap-rail"
      aria-label="对话轮次缩略导航"
      onMouseLeave={() => setHoveredKey('')}
    >
      <div className="nf-minimap-ticks">
        {turns.map(t => {
          const isActive = t.key === activeKey
          const isHover = t.key === hoveredKey
          return (
            <button
              key={t.key}
              type="button"
              className={'nf-minimap-tick' + (isActive ? ' active' : '') + (isHover ? ' hover' : '')}
              aria-label={`跳转到第 ${t.index + 1} 轮：${t.prompt.slice(0, 24)}`}
              onMouseEnter={() => setHoveredKey(t.key)}
              onFocus={() => setHoveredKey(t.key)}
              onClick={() => onJump?.(t.key)}
            >
              <span className="nf-minimap-bar" />
            </button>
          )
        })}
      </div>

      {hoveredTurn && (
        <div className="nf-minimap-card" role="tooltip">
          <div className="nf-minimap-head">
            <strong>{hoveredTurn.prompt || '（图片或附件）'}</strong>
            <span className="nf-minimap-idx">#{hoveredTurn.index + 1}</span>
          </div>
          {hoveredTurn.reply && (
            <p>{hoveredTurn.reply}</p>
          )}
        </div>
      )}
    </aside>
  )
}

export function AnswerTurn({ r, e, traceSteps, durationMs }) {
  const html = useMemo(() => mdText(e.text), [e.text])
  const modelLabel = shortModelLabel('', e.model)
  return (
    <div className="noe-answer">
      {traceSteps && traceSteps.length > 0 && (
        <WorkTrace steps={traceSteps} durationMs={durationMs} r={r} />
      )}
      {e.text && (
        <>
          <div className="noe-author">
            <IconNoeSpark /><b>Noe</b>
            <small>{modelLabel}</small>
          </div>
          <div className="noe-md" dangerouslySetInnerHTML={{ __html: html }} />
          <div className="noe-actions">
            <Btn icon={Copy} label="复制" on={() => d.copy(e.text)} />
            <Btn icon={IconCorpus} label="存为语料" on={async () => {
              const ok = await d.add(e.text, '', { source: 'Noe 对话', sourceType: 'ai' })
              toast(ok ? '已收入语料库' : '语料库中已有这条内容')
            }} />
            <CreateFromAnswer g={r.g} r={r} text={e.text} />
            <Btn icon={GitFork} text="分叉" label="从此轮新开分支" on={() => fork(r, e.seq)} />
          </div>
        </>
      )}
    </div>
  )
}

export function groupTurnEvents(events) {
  const blocks = []
  let curTrace = []
  let traceStartTs = 0
  let traceEndTs = 0

  const flushTraceAsStandalone = () => {
    if (!curTrace.length) return
    blocks.push({ kind: 'trace', key: 'tr-' + (curTrace[0].seq || blocks.length), steps: curTrace, durationMs: Math.max(1000, traceEndTs - traceStartTs) })
    curTrace = []
    traceStartTs = 0
    traceEndTs = 0
  }

  for (const ev of events) {
    if (ev.type === 'compaction') {
      flushTraceAsStandalone()
      blocks.push({ kind: 'compaction', key: 'c-' + ev.seq, ev })
      continue
    }
    if (ev.type === 'user') {
      flushTraceAsStandalone()
      blocks.push({ kind: 'user', key: 'u-' + ev.seq, ev })
      continue
    }
    if (ev.type === 'run') {
      if (ev.phase === 'start' && !traceStartTs) traceStartTs = ev.ts || 0
      if (ev.phase === 'end') {
        traceEndTs = ev.ts || traceEndTs
        if (ev.reason === 'cancelled' || ev.reason === 'error' || ev.reason === 'limit') {
          flushTraceAsStandalone()
          blocks.push({ kind: 'status', key: 'st-' + ev.seq, reason: ev.reason })
        }
      }
      continue
    }
    if (ev.type === 'tool' || ev.type === 'approval') {
      if (!traceStartTs) traceStartTs = ev.ts || 0
      traceEndTs = ev.ts || traceEndTs
      curTrace.push(ev)
      continue
    }
    if (ev.type === 'proposal') {
      blocks.push({ kind: 'proposal', key: 'p-' + ev.seq, ev })
      continue
    }
    if (ev.type === 'assistant') {
      if (!traceStartTs) traceStartTs = ev.ts || 0
      traceEndTs = ev.ts || traceEndTs
      if (ev.reasoning) {
        curTrace.push({ type: 'reasoning', reasoning: ev.reasoning, ts: ev.ts, seq: ev.seq })
      }
      if (ev.toolCalls?.length) {
        if (ev.text?.trim()) curTrace.push(ev)
        continue
      }
      if (ev.text?.trim()) {
        const attached = curTrace
        const dur = Math.max(ev.reasoningMs || 0, traceEndTs - traceStartTs)
        curTrace = []
        traceStartTs = 0
        traceEndTs = 0
        blocks.push({ kind: 'answer', key: 'a-' + ev.seq, ev, traceSteps: attached, durationMs: dur })
      }
    }
  }
  flushTraceAsStandalone()
  return blocks
}

export function InlineMicro({ a, drop, promote }) {
  const [instruction, setInstruction] = useState('改成干净的短句，保留原话')
  const [working, setWorking] = useState(false)
  const [failure, setFailure] = useState('')
  const [proposal, setProposal] = useState(null)
  const [host] = useState(() => {
    const node = document.createElement('div')
    node.className = 'noe-inline-host'
    node.contentEditable = 'false'
    return node
  })
  const alive = useRef(true), field = useRef(), pending = useRef(null)

  function clear() {
    const p = pending.current
    pending.current = null
    if (p && store.proposals.get(p.id)?.status === 'pending') {
      rpc('proposal.reject', { spaceId: p.spaceId, proposalId: p.id }).catch(() => {})
    }
  }
  function close() { clear(); drop() }

  useLayoutEffect(() => {
    const ed = a.editor, key = new PluginKey('noe-micro')
    if (ed.isDestroyed) { drop(); return }
    const end = a.end
    alive.current = true
    const plugin = new Plugin({
      key,
      props: {
        decorations(state) {
          if (!state.doc.eq(a.doc) || end > state.doc.content.size) return null
          return DecorationSet.create(state.doc, [Decoration.widget(end, () => host, { key: 'micro', side: 1, stopEvent: () => true, ignoreSelection: true })])
        }
      }
    })
    ed.registerPlugin(plugin)
    const onUpdate = () => { if (!ed.isDestroyed && !ed.state.doc.eq(a.doc)) close() }
    ed.on('update', onUpdate)
    const onEsc = e => { if (e.key === 'Escape' && !document.querySelector('dialog[open]')) { e.preventDefault(); e.stopPropagation(); close() } }
    window.addEventListener('keydown', onEsc, true)
    const raf = requestAnimationFrame(() => { field.current?.focus({ preventScroll: true }); field.current?.select() })
    return () => {
      alive.current = false; clear(); cancelAnimationFrame(raf)
      ed.off('update', onUpdate)
      if (!ed.isDestroyed) ed.unregisterPlugin(key)
      window.removeEventListener('keydown', onEsc, true)
    }
  }, [a])

  async function runMicro(text) {
    if (working || !text.trim()) return
    setWorking(true); setFailure(''); setInstruction(text)
    try {
      const route = routeFor(a)
      await checkRouteReady(route)
      const latest = await prepare()
      if (latest.g !== a.g) throw Error('原稿已切换，请重新选择。')
      ensureSelection(a.mark, latest.work)
      const p = await rpc('agent.micro', { spaceId: a.spaceId, workId: a.workId, blockIds: a.mark.blockIds, instruction: text, route })
      saveProposal(p); pending.current = p
      if (!alive.current) { clear(); return }
      setProposal(p)
    } catch (e) {
      if (e.code !== 'E_CANCELLED') setFailure(describeError(e))
    } finally {
      if (alive.current) setWorking(false)
    }
  }

  return createPortal(
    <section className="noe-ui noe-inline" aria-label="原位微改">
      <div className="noe-row">
        <IconNoeSpark /><strong>原位微改</strong><small>{a.mark.blockIds.length} 段</small><i />
        <Btn icon={X} label="关闭" on={close} />
      </div>
      {proposal ? <ProposalCard data={proposal} done={() => { pending.current = null; drop() }} /> : <>
        <div className="noe-presets">
          {['改成短句', '删去铺垫', '换个开头'].map(t => <Btn key={t} text={t} disabled={working} on={() => runMicro(t)} />)}
        </div>
        <div className="noe-inline-command">
          <input ref={field} value={instruction} readOnly={working} onChange={e => setInstruction(e.target.value)} onKeyDown={e => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); runMicro(instruction) } }} />
          <Btn text={working ? '生成中…' : '生成对照'} cls="noe-solid" on={() => runMicro(instruction)} disabled={!instruction.trim() || working || !store.providers.length} />
        </div>
      </>}
      {failure && <div className="noe-warn" role="alert">{failure}</div>}
      <div className="noe-row">
        {!proposal && <ModelPicker draft={a} disabled={working} />}<i />
        <Btn icon={ArrowUpRight} text="转到对话深聊" disabled={working} on={() => { close(); promote(a, instruction) }} />
      </div>
    </section>,
    host
  )
}
