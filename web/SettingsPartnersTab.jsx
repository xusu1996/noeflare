import React, { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import * as Dialog from '@radix-ui/react-dialog'
import {
  Plus, Pencil, Trash2, Lock, X, Search, ShieldCheck, Palette, Send, Sparkles
} from 'lucide-react'
import { noe } from './hearth.js'
import { dialog, toast } from './ui.js'
import { BrandMark, PartnerAvatar } from './BrandMark.jsx'
import { useWorkbenchVersion } from './workbench/store.js'
import {
  store, subscribe as subscribeNoe, readVersion as readNoeVersion, settings as refreshSettings
} from './noe-store.js'
import { shortModelLabel } from './ChatWidgets.jsx'

const useNoeHub = () => useSyncExternalStore(subscribeNoe, readNoeVersion)

const FALLBACK_SUBAGENT_ROLES = [
  {
    id: 'researcher',
    name: '调研与采集',
    description: '独立执行联网检索、网页抓取与资料溯源，将高价值一手素材沉淀至语料库或调研简报。',
    permissionBadge: '只读检索 · 禁止改稿',
    allowedToolsSummary: 'web.search / web.fetch / corpus.search / fs.read',
    route: null,
  },
  {
    id: 'logic-critic',
    name: '逻辑与引文核查',
    description: '逐段审校论证链条、事实准确性与 [@q-…] 语料引文一致性，输出批判性修订建议。',
    permissionBadge: '只读核查 · 禁止写入',
    allowedToolsSummary: 'work.read / cite.check / corpus.get',
    route: null,
  },
  {
    id: 'creator',
    name: '多形态衍生与视觉',
    description: '围绕主稿衍生图文、口播脚本、信息图与 SVG/HTML 可视化产物，辅助多媒介表达。',
    permissionBadge: '受限工作区 · 仅限衍生',
    allowedToolsSummary: 'work.read / fs.write(衍生目录) / artifact.preview',
    route: null,
  },
  {
    id: 'publisher',
    name: '多平台界面分发',
    description: '将成品适配至公众号、知乎、小红书、X 等平台草稿箱，严格停留在人工确认前。',
    permissionBadge: '草稿锁 · 禁止直发',
    allowedToolsSummary: 'publish.draft / browser.fill（禁用最终发布按钮）',
    route: null,
  },
]

function roleIconFor(id) {
  if (id === 'researcher') return Search
  if (id === 'logic-critic') return ShieldCheck
  if (id === 'creator') return Palette
  if (id === 'publisher') return Send
  return Sparkles
}

function encodeRouteValue(route) {
  if (!route || (!route.provider && !route.model)) return ''
  return `${route.provider || ''}::${route.model || ''}`
}

function decodeRouteValue(val) {
  const raw = String(val || '').trim()
  if (!raw) return null
  const sep = raw.indexOf('::')
  if (sep < 0) return { model: raw }
  const provider = raw.slice(0, sep)
  const model = raw.slice(sep + 2)
  if (!provider && !model) return null
  return { ...(provider ? { provider } : {}), ...(model ? { model } : {}) }
}

function formatRouteSummary(route) {
  if (!route || (!route.provider && !route.model)) return '跟随主模型'
  return shortModelLabel(route.provider || '', route.model || '', false)
}

function parseAvatarForm(rawAvatar = 'core', name = '') {
  const raw = String(rawAvatar || 'core').trim()
  if (raw === 'core' || raw === 'match') return { preset: raw, initials: (name || 'N').slice(0, 1) }
  const cleaned = raw.startsWith('initials:') ? raw.slice('initials:'.length).trim() : raw
  return { preset: 'initials', initials: (cleaned || name || 'N').slice(0, 2) }
}

function ModelRouteSelect({ value, onChange, providers, disabled, ariaLabel }) {
  const groups = useMemo(() => {
    const disabledSet = new Set(Array.isArray(store.settings?.disabledProviders) ? store.settings.disabledProviders : [])
    const hiddenSet = new Set(Array.isArray(store.settings?.hiddenModels) ? store.settings.hiddenModels : [])
    const list = []
    for (const p of (providers || [])) {
      if (disabledSet.has(p.id)) continue
      const models = (p.models || []).filter(m => !hiddenSet.has(`${p.id}:${m}`) || value === `${p.id}::${m}`)
      if (!models.length) continue
      list.push({ id: p.id, label: p.label || p.id, models })
    }
    return list
  }, [providers, value])

  const hasCurrentOption = useMemo(() => {
    if (!value) return true
    return groups.some(g => g.models.some(m => `${g.id}::${m}` === value))
  }, [groups, value])

  const fallbackDecoded = !hasCurrentOption && value ? decodeRouteValue(value) : null

  return (
    <select
      className="nf-partner-route-select"
      value={value}
      disabled={disabled}
      aria-label={ariaLabel}
      onChange={e => onChange(e.target.value)}
    >
      <option value="">跟随主模型（默认）</option>
      {fallbackDecoded && (
        <option value={value}>
          {formatRouteSummary(fallbackDecoded)}（当前配置）
        </option>
      )}
      {groups.map(g => (
        <optgroup key={g.id} label={g.label}>
          {g.models.map(m => (
            <option key={`${g.id}::${m}`} value={`${g.id}::${m}`}>
              {shortModelLabel(g.id, m, false)}
            </option>
          ))}
        </optgroup>
      ))}
    </select>
  )
}

export function SettingsPartnersTab({ providerCatalog = [] }) {
  useWorkbenchVersion()
  useNoeHub()

  const providers = providerCatalog.length ? providerCatalog : (store.providers || [])
  const partners = useMemo(() => {
    if (Array.isArray(noe.partners) && noe.partners.length > 0) return noe.partners
    return [{
      id: 'noe',
      spaceId: 'partner:noe',
      name: 'Noe',
      role: '创作伙伴',
      avatar: 'core',
      soul: '',
      route: null,
      builtin: true,
      sessionCount: 0,
    }]
  }, [noe.partners])

  const [roles, setRoles] = useState(FALLBACK_SUBAGENT_ROLES)
  const [rolesLoadedFromKernel, setRolesLoadedFromKernel] = useState(false)
  const [subagentRoutes, setSubagentRoutes] = useState(() => ({ ...(store.settings?.subagentRoutes || noe.settings?.subagentRoutes || {}) }))
  const [savingRoleId, setSavingRoleId] = useState('')

  // Partner Create / Edit Dialog state
  const [editorOpen, setEditorOpen] = useState(false)
  const [savingPartner, setSavingPartner] = useState(false)
  const [deletingId, setDeletingId] = useState('')
  const [form, setForm] = useState({
    id: '',
    builtin: false,
    name: '',
    role: '',
    avatarPreset: 'core',
    avatarInitials: '',
    soul: '',
    routeVal: '',
  })

  useEffect(() => {
    if (!noe.connected) return
    noe.refreshPartners?.().catch(() => {})
    if (!providers.length) refreshSettings().catch(() => {})
    let cancelled = false
    noe.subagentRoles?.().then(list => {
      if (cancelled) return
      if (Array.isArray(list) && list.length > 0) {
        setRoles(list)
        setRolesLoadedFromKernel(true)
        const merged = { ...(store.settings?.subagentRoutes || noe.settings?.subagentRoutes || {}) }
        for (const r of list) {
          if (r?.id && r.route !== undefined && !(r.id in merged)) {
            merged[r.id] = r.route
          }
        }
        setSubagentRoutes(merged)
      }
    }).catch(() => {})
    return () => { cancelled = true }
  }, [noe.connected])

  useEffect(() => {
    const next = store.settings?.subagentRoutes || noe.settings?.subagentRoutes
    if (next && typeof next === 'object') {
      setSubagentRoutes(prev => ({ ...prev, ...next }))
    }
  }, [store.settings?.subagentRoutes, noe.settings?.subagentRoutes])

  const openCreatePartner = () => {
    setForm({
      id: '',
      builtin: false,
      name: '',
      role: '专职创作伙伴',
      avatarPreset: 'initials',
      avatarInitials: '伙',
      soul: '',
      routeVal: '',
    })
    setEditorOpen(true)
  }

  const openEditPartner = p => {
    const av = parseAvatarForm(p.avatar, p.name)
    setForm({
      id: p.id || '',
      builtin: !!(p.builtin || p.id === 'noe'),
      name: p.name || '',
      role: p.role || '',
      avatarPreset: av.preset,
      avatarInitials: av.initials,
      soul: p.soul || '',
      routeVal: encodeRouteValue(p.route),
    })
    setEditorOpen(true)
  }

  const handleSavePartner = async () => {
    const name = String(form.name || '').trim()
    if (!name) {
      toast('请填写伙伴名称')
      return
    }
    const avatar = form.avatarPreset === 'initials'
      ? `initials:${(String(form.avatarInitials || '').trim() || name).slice(0, 2)}`
      : form.avatarPreset
    const payload = {
      ...(form.id ? { id: form.id } : {}),
      name,
      role: String(form.role || '').trim() || '创作伙伴',
      avatar,
      soul: String(form.soul || ''),
      route: decodeRouteValue(form.routeVal),
    }
    setSavingPartner(true)
    try {
      await noe.savePartner(payload)
      setEditorOpen(false)
      toast(form.id ? `已更新伙伴「${name}」` : `已创建伙伴「${name}」`)
    } catch (e) {
      toast(e?.message || '保存伙伴失败')
    } finally {
      setSavingPartner(false)
    }
  }

  const handleDeletePartner = async p => {
    if (!p?.id || p.builtin || p.id === 'noe') return
    const ok = await dialog(
      `删除伙伴「${p.name}」？`,
      '删除后该伙伴将从侧边栏头像切换栏移除，内置主伙伴 Noe 不受影响。',
      '确认删除'
    )
    if (!ok) return
    setDeletingId(p.id)
    try {
      await noe.deletePartner(p.id)
      toast(`已删除伙伴「${p.name}」`)
    } catch (e) {
      toast(e?.message || '删除伙伴失败')
    } finally {
      setDeletingId('')
    }
  }

  const handleRoleRouteChange = async (roleId, encodedVal) => {
    const nextRoute = decodeRouteValue(encodedVal)
    const nextMap = { ...subagentRoutes, [roleId]: nextRoute }
    setSubagentRoutes(nextMap)
    setRoles(prev => prev.map(r => (r.id === roleId ? { ...r, route: nextRoute } : r)))
    if (!noe.connected) return
    setSavingRoleId(roleId)
    try {
      const updated = await noe.request('settings.update', { subagentRoutes: nextMap })
      if (updated) {
        noe.settings = updated
        store.settings = { ...store.settings, ...updated }
      }
      window.dispatchEvent(new Event('noe-settings'))
      const targetRole = roles.find(r => r.id === roleId)
      toast(`已更新「${targetRole?.name || roleId}」模型路由`)
    } catch (e) {
      toast(e?.message || '保存子智能体模型路由失败')
    } finally {
      setSavingRoleId('')
    }
  }

  const previewAvatar = form.avatarPreset === 'initials'
    ? `initials:${(String(form.avatarInitials || '').trim() || form.name || 'N').slice(0, 2)}`
    : form.avatarPreset

  return (
    <>
      <div className="nf-partners-sec-head">
        <div>
          <h2 className="nf-sec-title" style={{ marginBottom: 4 }}>伙伴与智能体</h2>
          <p className="nf-sec-intro" style={{ margin: 0 }}>
            管理对话流中的常驻主伙伴人格与模型，以及后台专职子智能体的权限锁与独立模型路由。
          </p>
        </div>
        <button type="button" className="nf-btn-pill-primary" onClick={openCreatePartner}>
          <Plus size={14} />
          <span>新建伙伴</span>
        </button>
      </div>

      {/* ── Top Section: 常驻主伙伴管理 ── */}
      <h3 className="nf-group-label">常驻主伙伴管理</h3>
      <div className="nf-card">
        {partners.map(p => {
          const isBuiltin = !!(p.builtin || p.id === 'noe')
          const routeLabel = formatRouteSummary(p.route)
          const hasSoul = !!(p.soul && String(p.soul).trim())
          return (
            <div key={p.id} className="nf-card-row nf-partner-mgmt-row">
              <div className="nf-partner-mgmt-left">
                <span className="nf-partner-mgmt-avatar">
                  <PartnerAvatar avatar={p.avatar || 'core'} name={p.name} size={24} interactive={false} />
                </span>
                <div className="nf-card-meta">
                  <div className="nf-partner-mgmt-title">
                    <span className="nf-label">{p.name}</span>
                    {isBuiltin && <span className="nf-plugin-badge">内置</span>}
                    <span className="nf-partner-route-pill">{routeLabel}</span>
                    {hasSoul && <span className="nf-partner-soul-pill">已配灵魂</span>}
                  </div>
                  <span className="nf-desc">
                    {p.role || '创作伙伴'}
                    {p.sessionCount > 0 ? ` · ${p.sessionCount} 条对话` : ''}
                  </span>
                </div>
              </div>
              <div className="nf-partner-mgmt-acts">
                <button type="button" className="nf-btn-soft" onClick={() => openEditPartner(p)}>
                  <Pencil size={13} />
                  <span>编辑</span>
                </button>
                {!isBuiltin && (
                  <button
                    type="button"
                    className="nf-btn-soft danger"
                    disabled={deletingId === p.id}
                    onClick={() => handleDeletePartner(p)}
                  >
                    <Trash2 size={13} />
                    <span>{deletingId === p.id ? '删除中…' : '删除'}</span>
                  </button>
                )}
              </div>
            </div>
          )
        })}
      </div>

      {/* ── Bottom Section: 后台专职子智能体 ── */}
      <div className="nf-subagent-sec-head">
        <h3 className="nf-group-label" style={{ margin: 0 }}>后台专职子智能体</h3>
        {!rolesLoadedFromKernel && (
          <span className="nf-subagent-sec-note">内核连接后自动同步实时策略</span>
        )}
      </div>
      <div className="nf-subagent-list">
        {roles.map(role => {
          const Icon = roleIconFor(role.id)
          const currentRoute = role.id in subagentRoutes ? subagentRoutes[role.id] : role.route
          const encoded = encodeRouteValue(currentRoute)
          return (
            <div key={role.id} className="nf-subagent-card">
              <div className="nf-subagent-card-main">
                <span className={`nf-subagent-ico is-${role.id}`}>
                  <Icon size={16} />
                </span>
                <div className="nf-subagent-info">
                  <div className="nf-subagent-title-row">
                    <strong>{role.name}</strong>
                    <span className="nf-perm-lock-badge" title="代码级硬约束，模型无法越权绕过">
                      <Lock size={10.5} />
                      <span>{role.permissionBadge || '代码级权限锁'}</span>
                    </span>
                  </div>
                  <p className="nf-subagent-desc">{role.description}</p>
                  {role.allowedToolsSummary && (
                    <code className="nf-subagent-tools">{role.allowedToolsSummary}</code>
                  )}
                </div>
              </div>

              <div className="nf-subagent-card-route">
                <span className="nf-subagent-route-label">执行模型</span>
                <ModelRouteSelect
                  value={encoded}
                  providers={providers}
                  disabled={savingRoleId === role.id}
                  ariaLabel={`${role.name} 独立模型路由`}
                  onChange={val => handleRoleRouteChange(role.id, val)}
                />
              </div>
            </div>
          )
        })}
      </div>

      {/* ── Partner Create / Edit Radix Dialog ── */}
      <Dialog.Root open={editorOpen} onOpenChange={setEditorOpen}>
        <Dialog.Portal>
          <Dialog.Overlay className="nf-radix-backdrop" />
          <Dialog.Content className="nf-radix-dialog nf-settings-dialog">
            <div className="nf-sd-head">
              <div className="nf-sd-title-wrap">
                <span className="nf-partner-mgmt-avatar sm">
                  <PartnerAvatar avatar={previewAvatar} name={form.name || '伙'} size={22} interactive={false} />
                </span>
                <div>
                  <Dialog.Title className="nf-sd-title">
                    {form.id ? `编辑伙伴 · ${form.name || form.id}` : '新建常驻主伙伴'}
                  </Dialog.Title>
                  <div className="nf-sd-sub">
                    {form.builtin ? '可自定义内置伙伴的灵魂指令（AGENTS.md）与专属模型路由' : '保存后将立即出现在左侧伙伴头像切换栏'}
                  </div>
                </div>
              </div>
              <Dialog.Close asChild>
                <button type="button" className="nf-sd-close" aria-label="关闭"><X size={16} /></button>
              </Dialog.Close>
            </div>

            <div className="nf-sd-body">
              <div className="nf-skill-form-grid">
                <label>
                  <span>伙伴名称</span>
                  <input
                    type="text"
                    value={form.name}
                    placeholder="例如：Noe / 行业编辑 / 视觉总监"
                    onChange={e => setForm(f => ({ ...f, name: e.target.value }))}
                  />
                </label>
                <label>
                  <span>角色副标题</span>
                  <input
                    type="text"
                    value={form.role}
                    placeholder="例如：深度写作搭档 / 选题分析师"
                    onChange={e => setForm(f => ({ ...f, role: e.target.value }))}
                  />
                </label>
              </div>

              <div className="nf-partner-avatar-picker">
                <span className="nf-partner-field-label">头像样式</span>
                <div className="nf-partner-avatar-opts">
                  <button
                    type="button"
                    className={'nf-partner-av-opt' + (form.avatarPreset === 'core' ? ' active' : '')}
                    onClick={() => setForm(f => ({ ...f, avatarPreset: 'core' }))}
                  >
                    <BrandMark size={18} variant="core" interactive={false} />
                    <span>焰心</span>
                  </button>
                  <button
                    type="button"
                    className={'nf-partner-av-opt' + (form.avatarPreset === 'match' ? ' active' : '')}
                    onClick={() => setForm(f => ({ ...f, avatarPreset: 'match' }))}
                  >
                    <BrandMark size={18} variant="match" interactive={false} />
                    <span>火柴</span>
                  </button>
                  <button
                    type="button"
                    className={'nf-partner-av-opt' + (form.avatarPreset === 'initials' ? ' active' : '')}
                    onClick={() => setForm(f => ({ ...f, avatarPreset: 'initials' }))}
                  >
                    <span className="nf-partner-av-init-dot">{(form.avatarInitials || form.name || '伙').slice(0, 1)}</span>
                    <span>自定义文字</span>
                  </button>
                  {form.avatarPreset === 'initials' && (
                    <input
                      type="text"
                      className="nf-partner-init-input"
                      maxLength={2}
                      value={form.avatarInitials}
                      placeholder="1-2字"
                      aria-label="自定义头像文字"
                      onChange={e => setForm(f => ({ ...f, avatarInitials: e.target.value }))}
                    />
                  )}
                </div>
              </div>

              <label className="nf-skill-field">
                <span>专属模型路由（可选）</span>
                <ModelRouteSelect
                  value={form.routeVal}
                  providers={providers}
                  ariaLabel="伙伴专属模型路由"
                  onChange={val => setForm(f => ({ ...f, routeVal: val }))}
                />
              </label>

              <label className="nf-skill-field">
                <span>灵魂设定（AGENTS.md / Soul）</span>
                <textarea
                  rows={7}
                  value={form.soul}
                  placeholder={'# 角色与写作原则\n- 例如：先反问确认核心论点，再给出三个不同切角的提纲…\n- 严格区分一手信源与二手观点，不编造引用。'}
                  onChange={e => setForm(f => ({ ...f, soul: e.target.value }))}
                />
              </label>
            </div>

            <div className="nf-sd-foot">
              <div className="nf-sd-foot-left">
                {form.id && !form.builtin && (
                  <button
                    type="button"
                    className="nf-btn-soft danger"
                    onClick={() => {
                      const target = partners.find(x => x.id === form.id)
                      setEditorOpen(false)
                      if (target) handleDeletePartner(target)
                    }}
                  >
                    删除伙伴
                  </button>
                )}
              </div>
              <div className="nf-sd-foot-right">
                <button type="button" className="nf-btn-soft" onClick={() => setEditorOpen(false)}>取消</button>
                <button
                  type="button"
                  className="nf-btn-pill-primary"
                  disabled={savingPartner}
                  onClick={handleSavePartner}
                >
                  {savingPartner ? '保存中…' : '保存伙伴'}
                </button>
              </div>
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </>
  )
}
