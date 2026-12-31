import React, { useState, useRef, useEffect, useLayoutEffect, useMemo } from 'react'
import * as Popover from '@radix-ui/react-popover'
import MarkdownIt from 'markdown-it'
import { diffChars } from 'diff'
import {
  ChevronDown, ChevronRight, GitFork, X, Copy,
  FilePlus2, Shield, Brain, FolderOpen, Layers,
  Check, Undo2, TriangleAlert, Plug, Search, LayoutGrid, Sparkles
} from 'lucide-react'
import { IconNoeSpark, IconCorpus } from './AppIcon.jsx'
import { BrandMark, PartnerAvatar } from './BrandMark.jsx'
import { ModelBrandIcon } from './components/ModelBrandIcons.tsx'
import { desk as d } from './services/desk.js'
import { noe } from './hearth.js'
import { toast, report, dialog, openMenu } from './ui.js'
import {
  store, update, signal, rpc, settings, routeFor, modelProfileFor,
  fork, decide, reply, describeError, assertSpace
} from './noe-store.js'
import { getTraceRenderer } from './workbench/registry.js'
import { M, animateEnter, animateExit } from './motion.js'
import { WORKBENCH_SPACE_ID } from './hearth-tasks.js'
import { isStudioWorkCard } from './workbench/action-cards.js'
import {
  WorkTrace, DeliverableBar, extractDeliverables,
  SubagentRoleBadge, resolveSubagentRole, SUBAGENT_ROLE_META
} from './TraceWidgets.jsx'
export {
  WorkTrace, DeliverableBar, extractDeliverables,
  SubagentRoleBadge, resolveSubagentRole, SUBAGENT_ROLE_META
} from './TraceWidgets.jsx'

export const EFFORT_LABELS = { off: '不思考', low: '轻度', medium: '标准', high: '深度' }
export const POLICY_LABELS = { suggest: '仅建议', draft: '工作区自主', managed: '完全权限' }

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

const keyStatusCache = { ts: 0, statuses: {} }
const KEY_CACHE_TTL_MS = 5000

if (typeof window !== 'undefined' && !window.__nfModelKeyCacheBound) {
  window.__nfModelKeyCacheBound = true
  const clearCache = () => { keyStatusCache.ts = 0; keyStatusCache.statuses = {} }
  window.addEventListener('ai-key-changed', clearCache)
  window.addEventListener('noe-settings', clearCache)
}

async function resolveProviderKeyStatuses(providerIds) {
  const uniqueIds = [...new Set((providerIds || []).filter(Boolean))]
  if (!uniqueIds.length) return {}
  const now = Date.now()
  const fresh = now - keyStatusCache.ts < KEY_CACHE_TTL_MS
  if (fresh && uniqueIds.every(id => id in keyStatusCache.statuses)) {
    return keyStatusCache.statuses
  }
  const merged = { ...keyStatusCache.statuses }
  try {
    const res = await d.call('aiStatus', { provider: uniqueIds[0], providers: uniqueIds })
    if (res?.statuses && typeof res.statuses === 'object') {
      Object.assign(merged, res.statuses)
    }
    if (uniqueIds[0] && !(uniqueIds[0] in merged)) {
      merged[uniqueIds[0]] = !!res?.configured
    }
  } catch {}
  for (const id of uniqueIds) {
    if (id in merged) continue
    try {
      const single = await d.call('aiStatus', { provider: id })
      merged[id] = !!single?.configured
    } catch {
      merged[id] = false
    }
  }
  keyStatusCache.ts = now
  keyStatusCache.statuses = merged
  return merged
}

/**
 * Data-Driven Unified Model + Reasoning Effort Selector (Cindy Screenshot 2 grammar):
 * - Uses official MIT-licensed brand SVGs (`ModelBrandIcon`, sourced from @lobehub/icons-static-svg).
 * - Reads per-model `reasoningLevels` dynamically from Hearth backend `modelProfileFor` (zero hardcoded stops).
 * - Clean Cindy-style model rows (official brand icon + model name + provider subtitle + reasoning level badge, no redundant `1M` pills).
 */
export function ModelPicker({ draft, disabled, onSelect, compact = false, showEffort = false }) {
  const { provider, model } = routeFor(draft)
  const profile = modelProfileFor(provider, model)
  const activeLevels = Array.isArray(profile?.reasoningLevels) ? profile.reasoningLevels : []
  const rawEffort = draft?.reasoningEffort || store.settings?.reasoningEffort || 'medium'
  const effort = activeLevels.includes(rawEffort)
    ? rawEffort
    : (activeLevels.includes('medium') ? 'medium' : (activeLevels[0] || 'medium'))
  const activeBrand = profile?.brand || `${provider} ${model}`

  const [open, setOpen] = useState(false)
  const [effortPopOpen, setEffortPopOpen] = useState(false)
  const [expandedEffortKey, setExpandedEffortKey] = useState('')
  const [query, setQuery] = useState('')
  const [activeGroup, setActiveGroup] = useState('all')
  const [keyStatuses, setKeyStatuses] = useState({})

  const apply = (p, m, nextEffort, keepOpen = false) => {
    const nextProf = modelProfileFor(p, m)
    const nextLevels = Array.isArray(nextProf?.reasoningLevels) ? nextProf.reasoningLevels : []
    if (draft) {
      if (nextEffort && nextLevels.includes(nextEffort)) {
        draft.reasoningEffort = nextEffort
      } else if (nextLevels.length && !nextLevels.includes(draft.reasoningEffort || store.settings?.reasoningEffort || 'medium')) {
        draft.reasoningEffort = nextLevels.includes('medium') ? 'medium' : nextLevels[0]
      }
    }
    if (onSelect) onSelect(p, m)
    else { draft.provider = p; draft.model = m; update() }
    if (!keepOpen) {
      setOpen(false)
      setExpandedEffortKey('')
    }
  }

  const applyEffortOnly = k => {
    if (!draft) return
    draft.reasoningEffort = k
    update()
    setEffortPopOpen(false)
  }

  useEffect(() => {
    if (!open) { setQuery(''); setExpandedEffortKey(''); return }
    let cancelled = false
    ;(async () => {
      if (!store.providers.length && noe.connected) {
        await settings().catch(() => {})
      }
      const customMap = new Map(
        (Array.isArray(store.settings?.customProviders) ? store.settings.customProviders : []).map(cp => [cp.id, cp])
      )
      const providerNeedsKey = p => {
        if (p.id === 'deepseek' || p.id === 'gemini') return true
        if (p.id === 'custom' || p.id.startsWith('custom:')) {
          const cp = customMap.get(p.id)
          return cp ? !!cp.requiresKey : !!p.requiresKey
        }
        return false
      }
      const keyIds = (store.providers || []).filter(providerNeedsKey).map(p => p.id)
      const statuses = keyIds.length ? await resolveProviderKeyStatuses(keyIds) : {}
      if (!cancelled) setKeyStatuses(statuses)
    })()
    return () => { cancelled = true }
  }, [open])

  const groups = useMemo(() => {
    const disabledSet = new Set(Array.isArray(store.settings?.disabledProviders) ? store.settings.disabledProviders : [])
    const hiddenSet = new Set(Array.isArray(store.settings?.hiddenModels) ? store.settings.hiddenModels : [])
    const customMap = new Map(
      (Array.isArray(store.settings?.customProviders) ? store.settings.customProviders : []).map(cp => [cp.id, cp])
    )
    const providerNeedsKey = p => {
      if (p.id === 'deepseek' || p.id === 'gemini') return true
      if (p.id === 'custom' || p.id.startsWith('custom:')) {
        const cp = customMap.get(p.id)
        return cp ? !!cp.requiresKey : !!p.requiresKey
      }
      return false
    }
    const isCurrentRoute = (provId, mId) => provider === provId && model === mId
    const buildItem = (provId, mId, subLabel, fallbackBrand) => {
      const prof = modelProfileFor(provId, mId)
      return {
        provider: provId,
        model: mId,
        label: shortModelLabel(provId, mId),
        subLabel,
        brand: prof?.brand || fallbackBrand || `${provId} ${mId}`,
        reasoningLevels: Array.isArray(prof?.reasoningLevels) ? prof.reasoningLevels : [],
      }
    }
    const out = []

    for (const p of (store.providers || [])) {
      const provDisabled = disabledSet.has(p.id)
      const missingKey = providerNeedsKey(p) && !keyStatuses[p.id]
      const provBlocked = provDisabled || missingKey
      const visibleIds = (p.models || []).filter(mId => {
        if (isCurrentRoute(p.id, mId)) return true
        if (provBlocked) return false
        if (hiddenSet.has(`${p.id}:${mId}`)) return false
        return true
      })
      if (!visibleIds.length) continue

      if (p.id === 'magpie') {
        const dsIds = visibleIds.filter(id => id.startsWith('deepseek/'))
        const gIds = visibleIds.filter(id => id.startsWith('google/'))
        const otherIds = visibleIds.filter(id => !id.startsWith('deepseek/') && !id.startsWith('google/'))
        if (dsIds.length) {
          out.push({
            id: 'deepseek',
            label: 'DeepSeek',
            brand: 'deepseek',
            items: dsIds.map(m => buildItem('magpie', m, 'DeepSeek', 'deepseek')),
          })
        }
        if (gIds.length) {
          out.push({
            id: 'gemini',
            label: 'Google Gemini',
            brand: 'gemini',
            items: gIds.map(m => buildItem('magpie', m, 'Google Gemini', 'gemini')),
          })
        }
        if (otherIds.length) {
          out.push({
            id: 'magpie-other',
            label: '其他模型',
            brand: 'custom',
            items: otherIds.map(m => buildItem('magpie', m, 'Magpie', 'custom')),
          })
        }
      } else {
        const b = p.id === 'deepseek' ? 'deepseek' : p.id === 'gemini' ? 'gemini' : `${p.id} ${p.label || ''}`
        out.push({
          id: p.id,
          label: p.label || p.id,
          brand: b,
          items: visibleIds.map(m => buildItem(p.id, m, p.label || p.id, b)),
        })
      }
    }
    return out
  }, [store.providers, store.settings, keyStatuses, provider, model, open])

  const qLower = query.trim().toLowerCase()
  const filteredGroups = useMemo(() => {
    return groups
      .filter(g => activeGroup === 'all' || g.id === activeGroup)
      .map(g => ({
        ...g,
        items: g.items.filter(it => !qLower || `${it.label} ${it.model} ${g.label}`.toLowerCase().includes(qLower)),
      }))
      .filter(g => g.items.length > 0)
  }, [groups, activeGroup, qLower])

  const renderEffortSlider = (levels, currentVal, onPick) => {
    const idx = Math.max(0, levels.indexOf(currentVal))
    return (
      <div className="nf-cm-effort-inline">
        <div className="nf-cm-effort-head">
          <span>推理强度</span>
          <strong>{EFFORT_LABELS[currentVal] || EFFORT_LABELS[levels[0]]}</strong>
        </div>
        <div className="nf-cm-effort-track" role="radiogroup" aria-label="推理强度">
          <span
            className="nf-cm-effort-fill"
            style={{ width: `${levels.length > 1 ? (idx / (levels.length - 1)) * 100 : 100}%` }}
          />
          {levels.map((k, i) => (
            <button
              key={k}
              type="button"
              role="radio"
              aria-checked={currentVal === k}
              title={EFFORT_LABELS[k]}
              className={'nf-cm-effort-dot' + (i <= idx ? ' is-lit' : '') + (currentVal === k ? ' active' : '')}
              onClick={e => { e.stopPropagation(); onPick(k) }}
            />
          ))}
        </div>
        <div className="nf-cm-effort-scale">
          <span>{EFFORT_LABELS[levels[0]]}</span>
          <span>{EFFORT_LABELS[levels[levels.length - 1]]}</span>
        </div>
      </div>
    )
  }

  return (
    <div className="nf-model-pill-group">
      <Popover.Root open={open} onOpenChange={v => { if (!disabled) setOpen(v) }}>
        <Popover.Trigger asChild>
          <button
            type="button"
            className="nf-model-pill"
            disabled={disabled}
            title={`切换模型 · 当前：${shortModelLabel(provider, model, false)}`}
          >
            <ModelBrandIcon brand={activeBrand} size={14} />
            <span className="nf-model-full">{shortModelLabel(provider, model, compact)}</span>
            <span className="nf-model-short">{shortModelLabel(provider, model, true)}</span>
            <ChevronDown size={11} className="nf-pill-chev" />
          </button>
        </Popover.Trigger>
        <Popover.Portal>
          <Popover.Content side="top" align="end" sideOffset={8} className="nf-cindy-model-pop">
            <div className="nf-cm-shell">
              {groups.length > 1 && (
                <div className="nf-cm-rail" role="tablist" aria-label="模型供应商筛选">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={activeGroup === 'all'}
                    className={'nf-cm-rail-btn' + (activeGroup === 'all' ? ' active' : '')}
                    title="全部模型"
                    onClick={() => setActiveGroup('all')}
                  >
                    <LayoutGrid size={14} />
                  </button>
                  {groups.map(g => (
                    <button
                      key={g.id}
                      type="button"
                      role="tab"
                      aria-selected={activeGroup === g.id}
                      className={'nf-cm-rail-btn' + (activeGroup === g.id ? ' active' : '')}
                      title={g.label}
                      onClick={() => setActiveGroup(g.id)}
                    >
                      <ModelBrandIcon brand={g.brand} size={15} />
                    </button>
                  ))}
                </div>
              )}

              <div className="nf-cm-main">
                <div className="nf-cm-search">
                  <Search size={13} />
                  <input
                    type="text"
                    value={query}
                    onChange={e => setQuery(e.target.value)}
                    placeholder="搜索模型…"
                  />
                  {query && (
                    <button type="button" className="nf-icon-btn" style={{ width: 20, height: 20 }} onClick={() => setQuery('')}>
                      <X size={11} />
                    </button>
                  )}
                </div>

                <div className="nf-cm-list">
                  {filteredGroups.length === 0 ? (
                    <div className="nf-cm-empty">
                      {groups.length === 0 ? (
                        <button
                          type="button"
                          className="nf-btn-soft"
                          onClick={() => { setOpen(false); signal('open-settings', 'ai') }}
                        >
                          <Sparkles size={12.5} />
                          <span>前往配置模型</span>
                        </button>
                      ) : (
                        <span>没有匹配的模型</span>
                      )}
                    </div>
                  ) : (
                    filteredGroups.map(g => (
                      <div key={g.id} className="nf-cm-group">
                        <div className="nf-cm-group-label">{g.label}</div>
                        {g.items.map(it => {
                          const rowKey = `${it.provider}:${it.model}`
                          const isActive = provider === it.provider && model === it.model
                          const isExpanded = expandedEffortKey === rowKey
                          const rowEffVal = isActive && it.reasoningLevels.includes(effort)
                            ? effort
                            : (it.reasoningLevels.includes(rawEffort)
                                ? rawEffort
                                : (it.reasoningLevels.includes('medium') ? 'medium' : (it.reasoningLevels[0] || '')))
                          return (
                            <div key={rowKey} className={'nf-cm-row-wrap' + (isActive ? ' active' : '') + (isExpanded ? ' is-expanded' : '')}>
                              <div className="nf-cm-row">
                                <button
                                  type="button"
                                  className="nf-cm-row-hit"
                                  onClick={() => apply(it.provider, it.model, undefined, false)}
                                >
                                  <span className="nf-cm-row-ico">
                                    <ModelBrandIcon brand={it.brand} size={15} />
                                  </span>
                                  <div className="nf-cm-row-text">
                                    <span className="nf-cm-row-name">{it.label}</span>
                                    <span className="nf-cm-row-sub">{it.subLabel}</span>
                                  </div>
                                </button>
                                {showEffort && it.reasoningLevels.length > 1 && (
                                  <button
                                    type="button"
                                    className={'nf-cm-effort-pill' + (isActive || isExpanded ? ' is-active' : '')}
                                    title="直接调节该模型的推理强度"
                                    aria-expanded={isExpanded}
                                    onClick={e => {
                                      e.stopPropagation()
                                      setExpandedEffortKey(cur => (cur === rowKey ? '' : rowKey))
                                    }}
                                  >
                                    <Brain size={11} />
                                    <span>{EFFORT_LABELS[rowEffVal]}</span>
                                  </button>
                                )}
                              </div>
                              {showEffort && isExpanded && it.reasoningLevels.length > 1 && (
                                <div className="nf-cm-row-effort-drawer">
                                  {renderEffortSlider(it.reasoningLevels, rowEffVal, k => apply(it.provider, it.model, k, false))}
                                </div>
                              )}
                            </div>
                          )
                        })}
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>

      {showEffort && activeLevels.length > 1 && (
        <Popover.Root open={effortPopOpen} onOpenChange={v => { if (!disabled) setEffortPopOpen(v) }}>
          <Popover.Trigger asChild>
            <button
              type="button"
              className="nf-effort-inline-btn"
              disabled={disabled}
              title={`直接调节推理强度 · 当前：${EFFORT_LABELS[effort]}`}
            >
              <Brain size={12.5} />
              <span>{EFFORT_LABELS[effort]}</span>
            </button>
          </Popover.Trigger>
          <Popover.Portal>
            <Popover.Content side="top" align="end" sideOffset={8} className="nf-effort-mini-pop">
              {renderEffortSlider(activeLevels, effort, applyEffortOnly)}
            </Popover.Content>
          </Popover.Portal>
        </Popover.Root>
      )}
    </div>
  )
}

export function PolicyPicker({ disabled }) {
  const current = store.settings.policy || 'draft'
  function choose(e) {
    openMenu(e.currentTarget, [
      '权限模式',
      ['仅建议', () => rpc('settings.update', { policy: 'suggest' }).then(s => { store.settings = s; noe.settings = s; update() }), current === 'suggest' ? '✓' : '只读分析，写入需确认'],
      ['工作区自主', () => rpc('settings.update', { policy: 'draft' }).then(s => { store.settings = s; noe.settings = s; update() }), current === 'draft' ? '✓' : '当前目录放行，越界弹窗'],
      ['完全权限', () => rpc('settings.update', { policy: 'managed' }).then(s => { store.settings = s; noe.settings = s; update() }), current === 'managed' ? '✓' : '自主执行当前目录脚本'],
    ], false)
  }
  return (
    <button type="button" className="nf-policy-pill" disabled={disabled} onClick={choose} title={`权限模式：${POLICY_LABELS[current] || '工作区自主'}`}>
      <Shield size={13} />
      <span>{POLICY_LABELS[current] || '工作区自主'}</span>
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
  const title = question ? 'Susie 想确认一件事' : '确认执行此操作'

  useLayoutEffect(() => {
    const el = box.current
    if (!el) return
    el.showModal()
    animateEnter(el, { opacity: [0, 1], scale: [0.96, 1], y: [8, 0] }, {
      type: M?.spring || 'spring',
      bounce: 0.08,
      visualDuration: 0.18,
    })
    return () => { if (el.open) el.close() }
  }, [])
  useEffect(() => { wait(false); fail(''); change('') }, [x.id])
  async function answer(data) {
    if (pending) return
    wait(true)
    try {
      await animateExit(box.current, { opacity: 0, scale: 0.97, y: 4 }, { duration: 0.12 })
      await reply(x.id, data)
    } catch (e) { fail(describeError(e)); wait(false) }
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
        {approval && x.sessionId && x.allowSession !== false && (
          <Btn text="本会话始终允许" on={() => answer('allow_session')} disabled={pending} />
        )}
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
    const title = await dialog('送去创作台', `将以新草稿形式保存到工作区「${noe.space.name}」并打开编辑。`, '进入创作台', suggested)
    if (!title?.trim()) return
    assertSpace(g)
    const body = heading ? '# ' + title.trim() + '\n\n' + text.slice(heading[0].length) : text
    await noe.createWork(title.trim(), body, 'article', '')
  }
  return <Btn icon={FilePlus2} text="送去创作台" on={materialize} />
}

/**
 * Fallback trace renderer map (primary trace renderers are registered declaratively
 * by UI plugins in `web/plugins/*.jsx` via `registerUIPlugin({ traceRenderers })`).
 */
export const TOOL_TRACE_RENDERERS = new Map()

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

const OLD_MENTION_RE = /(?:旧版|原有|此前|原先|老版|同名|原来的|之前的)[\s的]*$/

function linkifyWorkMentions(rawHtml, deliverables) {
  const works = deliverables.filter(item => isStudioWorkCard(item) && item.title)
  if (!works.length || !rawHtml) return rawHtml
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
  const linked = new Set()
  const parts = rawHtml.split(/(<[^>]+>)/g)
  for (let i = 0; i < parts.length; i += 2) {
    let seg = parts[i]
    if (!seg) continue
    for (const w of works) {
      if (linked.has(w.workId)) continue
      const target = `《${w.title}》`
      const escTarget = esc(target)
      let from = 0
      while (true) {
        const idx = seg.indexOf(escTarget, from)
        if (idx < 0) break
        const before = seg.slice(Math.max(0, idx - 14), idx)
        if (OLD_MENTION_RE.test(before)) {
          from = idx + escTarget.length
          continue
        }
        const pill = `<button type="button" class="nf-inline-work-pill" data-open-work="${esc(w.workId)}">${escTarget}</button>`
        seg = seg.slice(0, idx) + pill + seg.slice(idx + escTarget.length)
        linked.add(w.workId)
        break
      }
    }
    parts[i] = seg
  }
  return parts.join('')
}

export function AnswerTurn({ r, e, traceSteps, durationMs }) {
  const deliverables = useMemo(() => extractDeliverables(traceSteps || []), [traceSteps])
  const html = useMemo(() => linkifyWorkMentions(mdText(e.text), deliverables), [e.text, deliverables])
  const spaceId = String(r?.g?.spaceId || '')
  const isPartnerChat = spaceId.startsWith('partner:')
  const partnerId = isPartnerChat ? spaceId.slice('partner:'.length) : 'noe'
  const partnerObj = (noe.partners || []).find(p => p.id === partnerId)
  const authorName = partnerObj?.name || (isPartnerChat ? partnerId : 'Susie')
  const authorAvatar = partnerObj?.avatar || 'core'
  const onMdClick = ev => {
    const btn = ev.target.closest?.('[data-open-work]')
    if (!btn) return
    const wid = btn.getAttribute('data-open-work')
    if (!wid) return
    const hit = deliverables.find(item => isStudioWorkCard(item) && item.workId === wid)
    signal('open-article-tab', {
      workId: wid,
      spaceId: hit?.spaceId || (isPartnerChat ? WORKBENCH_SPACE_ID : (noe.space?.id || WORKBENCH_SPACE_ID)),
      title: hit?.title || '',
    })
  }
  const saveToMemory = async () => {
    try {
      if (noe.connected) {
        await noe.request('memory.block.create', {
          body: e.text,
          sourceMeta: { origin: 'chat', source: `${authorName} 对话` },
        })
        toast('已存入记忆流')
        return
      }
    } catch {}
    const ok = await d.add(e.text, '', { source: `${authorName} 对话`, sourceType: 'ai' })
    toast(ok ? '已存入记忆流' : '记忆流中已有这条内容')
  }
  return (
    <div className="noe-answer">
      {traceSteps && traceSteps.length > 0 && (
        <WorkTrace steps={traceSteps} durationMs={durationMs} r={r} />
      )}
      {e.text && (
        <>
          <div className="noe-author">
            <PartnerAvatar avatar={authorAvatar} name={authorName} size={18} interactive={false} />
            <b>{authorName}</b>
          </div>
          <div className="noe-md" onClick={onMdClick} dangerouslySetInnerHTML={{ __html: html }} />
          <DeliverableBar deliverables={deliverables} autoOpenedIds={r?.autoOpenedWorkIds} isPartnerChat={isPartnerChat} />
          <div className="noe-actions">
            <Btn icon={Copy} label="复制" on={() => d.copy(e.text)} />
            <Btn icon={IconCorpus} text="存入记忆流" label="存入记忆流" on={saveToMemory} />
            <CreateFromAnswer g={r.g} r={r} text={e.text} />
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
    if (ev.type === 'topic.break') {
      flushTraceAsStandalone()
      blocks.push({ kind: 'topic_break', key: 'tb-' + ev.seq, ev })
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
        if (ev.reason === 'cancelled' || ev.reason === 'error' || ev.reason === 'limit' || ev.reason === 'truncated') {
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
        if (ev.text?.trim()) curTrace.push({ type: 'assistant', text: ev.text, ts: ev.ts, seq: ev.seq })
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
