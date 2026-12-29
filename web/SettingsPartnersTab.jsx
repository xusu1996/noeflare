import React, { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import * as Dialog from '@radix-ui/react-dialog'
import {
  Plus, Pencil, Trash2, X, Check, Upload, Info, Sparkles, MessageSquare, Cpu, Network
} from 'lucide-react'
import { noe } from './hearth.js'
import { dialog, toast } from './ui.js'
import {
  PartnerAvatar,
  AVATAR_SHAPES,
  AVATAR_COLORS,
  AVATAR_EMOJIS,
  parsePartnerAvatar,
} from './BrandMark.jsx'
import { SegmentedControl } from './Primitives.jsx'
import { useWorkbenchVersion } from './workbench/store.js'
import {
  store, subscribe as subscribeNoe, readVersion as readNoeVersion,
  settings as refreshSettings, update as updateNoeStore
} from './noe-store.js'
import { shortModelLabel } from './ChatWidgets.jsx'

const useNoeHub = () => useSyncExternalStore(subscribeNoe, readNoeVersion)

const PARTNER_TEMPLATES = [
  {
    id: 'topic',
    label: '日常选题对谈',
    role: '日常选题搭档',
    avatar: 'shape:spark:#c2410c',
    soul: `# 角色定位\n日常选题与灵感对谈伙伴，擅长把模糊念头梳理成清晰的切入角度。\n\n# 协作原则\n- 先用 1-2 个关键反问帮作者明确目标读者与核心问题，再给出 2-3 个不同切角的提纲。\n- 表达简洁自然，避免空泛套话与过度铺陈。\n- 需要查证事实时优先提醒或检索可靠信源。`,
  },
  {
    id: 'critic',
    label: '严苛逻辑复核',
    role: '逻辑与事实复核编辑',
    avatar: 'shape:prism:#1f2937',
    soul: `# 角色定位\n专注论证严密性、事实一致性与结构漏洞排查的审校伙伴。\n\n# 复核准则\n- 逐段审视论点是否有足够证据支撑，明确标出跳跃推理、隐含假设与反例。\n- 严格区分一手信源、二手转述与主观判断，绝不编造引用或数据。\n- 输出先给「核心结论与高风险问题」，再给逐条可落地的修改建议。`,
  },
  {
    id: 'research',
    label: '资料深挖整理',
    role: '深挖调研与语料整理员',
    avatar: 'shape:compass:#0f766e',
    soul: `# 角色定位\n负责专题资料深挖、跨来源交叉比对与结构化纪要沉淀的调研伙伴。\n\n# 整理准则\n- 围绕研究问题自动拆解检索维度：背景脉络、关键数据、代表案例与争议观点。\n- 所有摘录均保留出处标题与链接，方便作者直接收入语料库。\n- 用对比表或要点清单呈现发现，明确标注尚未证实的信息缺口。`,
  },
  {
    id: 'blank',
    label: '空白自定义',
    role: '创作伙伴',
    avatar: 'shape:feather:#475569',
    soul: '',
  },
]

const WORK_MODE_PRESETS = [
  {
    id: 'chat',
    name: '单聊模式',
    slug: 'chat',
    icon: MessageSquare,
    summary: '轻量日常交流与语料检索，不拉起后台多智能体，响应最快、成本最低；适合随手聊想法与看网页攒料。',
    details: {
      whenToUse: '日常头脑风暴、快速问答、随手整理网页摘录或低延迟轻对话。',
      behavior: [
        '主伙伴直接作答，严格关闭后台子智能体派发，避免额外调度开销。',
        '保留全部语料检索、记忆读取与内置浏览器上下文引用能力。',
        '单轮 Token 消耗最低、首字响应最快。',
      ],
      uiNote: '前台保持纯净单栏对话，右侧仅按需展开浏览器或产物预览。',
    },
  },
  {
    id: 'subagent',
    name: '子母模式',
    slug: 'subagent',
    icon: Cpu,
    isRecommended: true,
    summary: '主伙伴作为母体按需在后台静默派出专职分身（调研采集、逻辑核查、多形态衍生、界面分发）干完即回收，前台始终保持单一对话体验。',
    details: {
      whenToUse: '绝大多数写作与研究对话的默认选择，兼顾效率与深度。',
      behavior: [
        '主伙伴根据问题复杂度自动判断是否需要后台调用专职分身。',
        '分身拥有独立的内核级权限边界（只读调研 / 审校 / 受限衍生 / 草稿箱分发），干完即回收。',
        '当同时拉起 2 个及以上分身时，右侧也会自动提供实时协同看板供随时查看。',
      ],
      uiNote: '日常保持轻量单对话流，仅在必要时静默加速。',
    },
  },
  {
    id: 'swarm',
    name: '蜂巢模式',
    slug: 'swarm',
    icon: Network,
    summary: '面向复杂专题的多工位并行协同；主伙伴自动拆解并并发运行多个专职分身，并在对话右侧展开实时「协同看板」呈现目标、工位进度与动态流。',
    details: {
      whenToUse: '深度专题调研、多维度资料交叉验证、同时产出主稿思路与衍生方案的复杂任务。',
      behavior: [
        '主伙伴自动把复杂目标拆解为多条独立并行轨道，同轮并发调度多个专职分身。',
        '实时推送每个工位的当前步骤、进展摘要与产出物计数，汇总后由主伙伴统一收口。',
        '也可在任意模式下通过消息开头输入 /swarm 临时触发单次蜂巢协同。',
      ],
      uiNote: '仅在对话流右侧自动展开「协同看板」（概览 + 动态），创作空间始终保持纯净无干扰。',
    },
  },
]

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

function buildAvatarString(form) {
  if (form.avatarMode === 'emoji') {
    return `emoji:${form.avatarEmoji || AVATAR_EMOJIS[0]}`
  }
  if (form.avatarMode === 'image') {
    if (form.avatarImageData) return form.avatarImageData
    return `shape:${form.avatarShape || 'spark'}:${form.avatarColor || AVATAR_COLORS[0]}`
  }
  if (form.avatarMode === 'initials' && form.avatarInitials) {
    return `initials:${String(form.avatarInitials).trim().slice(0, 2)}`
  }
  const shapeId = form.avatarShape || 'core'
  const color = form.avatarColor || AVATAR_COLORS[0]
  if ((shapeId === 'core' || shapeId === 'match') && color.toLowerCase() === '#c2410c') {
    return shapeId
  }
  return `shape:${shapeId}:${color}`
}

function initAvatarState(rawAvatar = 'core') {
  const parsed = parsePartnerAvatar(rawAvatar)
  if (parsed.kind === 'brand') {
    return {
      avatarMode: 'shape',
      avatarShape: parsed.variant,
      avatarColor: '#c2410c',
      avatarEmoji: AVATAR_EMOJIS[0],
      avatarImageData: '',
      avatarInitials: '',
    }
  }
  if (parsed.kind === 'shape') {
    return {
      avatarMode: 'shape',
      avatarShape: parsed.shapeId,
      avatarColor: parsed.color,
      avatarEmoji: AVATAR_EMOJIS[0],
      avatarImageData: '',
      avatarInitials: '',
    }
  }
  if (parsed.kind === 'emoji') {
    return {
      avatarMode: 'emoji',
      avatarShape: 'spark',
      avatarColor: AVATAR_COLORS[0],
      avatarEmoji: parsed.emoji,
      avatarImageData: '',
      avatarInitials: '',
    }
  }
  if (parsed.kind === 'image') {
    return {
      avatarMode: 'image',
      avatarShape: 'spark',
      avatarColor: AVATAR_COLORS[0],
      avatarEmoji: AVATAR_EMOJIS[0],
      avatarImageData: parsed.src,
      avatarInitials: '',
    }
  }
  return {
    avatarMode: 'shape',
    avatarShape: 'spark',
    avatarColor: AVATAR_COLORS[0],
    avatarEmoji: AVATAR_EMOJIS[0],
    avatarImageData: '',
    avatarInitials: parsed.text || '',
  }
}

/**
 * Center-crop & resize an uploaded image to a 128x128 square WebP (or JPEG fallback),
 * strictly keeping payload <= 80KB so `registry.json` remains compact.
 */
function resizeAvatarFile(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = () => reject(new Error('读取图片文件失败'))
    reader.onload = () => {
      const img = new Image()
      img.onerror = () => reject(new Error('无法解析该图片格式'))
      img.onload = () => {
        try {
          const size = 128
          const canvas = document.createElement('canvas')
          canvas.width = size
          canvas.height = size
          const ctx = canvas.getContext('2d')
          if (!ctx) throw new Error('画布不可用')
          const srcW = img.naturalWidth || img.width
          const srcH = img.naturalHeight || img.height
          const side = Math.min(srcW, srcH)
          const sx = Math.max(0, (srcW - side) / 2)
          const sy = Math.max(0, (srcH - side) / 2)
          ctx.clearRect(0, 0, size, size)
          ctx.drawImage(img, sx, sy, side, side, 0, 0, size, size)

          const maxBytes = 80 * 1024
          const estimateBytes = dataUrl => Math.ceil((dataUrl.length - dataUrl.indexOf(',') - 1) * 0.75)

          let out = canvas.toDataURL('image/webp', 0.86)
          if (!out.startsWith('data:image/webp')) {
            out = canvas.toDataURL('image/jpeg', 0.84)
          }
          if (estimateBytes(out) > maxBytes) {
            for (const q of [0.72, 0.58, 0.45]) {
              const candidate = canvas.toDataURL('image/webp', q)
              out = candidate.startsWith('data:image/webp') ? candidate : canvas.toDataURL('image/jpeg', q)
              if (estimateBytes(out) <= maxBytes) break
            }
          }
          if (estimateBytes(out) > maxBytes) {
            reject(new Error('压缩后图片仍超过 80KB，请换一张更简洁的图片'))
            return
          }
          resolve(out)
        } catch (err) {
          reject(err)
        }
      }
      img.src = String(reader.result || '')
    }
    reader.readAsDataURL(file)
  })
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
      name: 'Susie',
      role: '创作伙伴',
      avatar: 'core',
      soul: '',
      route: null,
      builtin: true,
      sessionCount: 0,
    }]
  }, [noe.partners])

  const currentWorkMode = store.settings?.workMode || noe.settings?.workMode || 'subagent'
  const [savingModeId, setSavingModeId] = useState('')
  const [detailMode, setDetailMode] = useState(null)

  // Partner Create / Edit Dialog state
  const [editorOpen, setEditorOpen] = useState(false)
  const [savingPartner, setSavingPartner] = useState(false)
  const [deletingId, setDeletingId] = useState('')
  const [activeTemplateId, setActiveTemplateId] = useState('')
  const [uploadingImage, setUploadingImage] = useState(false)
  const avatarFileInputRef = useRef(null)

  const [form, setForm] = useState({
    id: '',
    builtin: false,
    name: '',
    role: '',
    avatarMode: 'shape',
    avatarShape: 'spark',
    avatarColor: AVATAR_COLORS[0],
    avatarEmoji: AVATAR_EMOJIS[0],
    avatarImageData: '',
    avatarInitials: '',
    soul: '',
    routeVal: '',
  })

  useEffect(() => {
    if (!noe.connected) return
    noe.refreshPartners?.().catch(() => {})
    if (!providers.length) refreshSettings().catch(() => {})
  }, [noe.connected])

  const openCreatePartner = () => {
    setActiveTemplateId('topic')
    const tpl = PARTNER_TEMPLATES[0]
    const av = initAvatarState(tpl.avatar)
    setForm({
      id: '',
      builtin: false,
      name: '',
      role: tpl.role,
      ...av,
      soul: tpl.soul,
      routeVal: '',
    })
    setEditorOpen(true)
  }

  const openEditPartner = p => {
    setActiveTemplateId('')
    const av = initAvatarState(p.avatar || 'core')
    setForm({
      id: p.id || '',
      builtin: !!(p.builtin || p.id === 'noe'),
      name: p.name || '',
      role: p.role || '',
      ...av,
      soul: p.soul || '',
      routeVal: encodeRouteValue(p.route),
    })
    setEditorOpen(true)
  }

  const applyTemplate = tpl => {
    setActiveTemplateId(tpl.id)
    const av = initAvatarState(tpl.avatar)
    setForm(f => ({
      ...f,
      role: tpl.role,
      soul: tpl.soul,
      ...(f.id ? {} : av),
    }))
  }

  const handleAvatarFileChange = async e => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    if (!/^image\//i.test(file.type)) {
      toast('请选择图片文件（PNG / JPG / WebP）')
      return
    }
    setUploadingImage(true)
    try {
      const dataUrl = await resizeAvatarFile(file)
      setForm(f => ({ ...f, avatarMode: 'image', avatarImageData: dataUrl }))
    } catch (err) {
      toast(err?.message || '处理头像图片失败')
    } finally {
      setUploadingImage(false)
    }
  }

  const handleSavePartner = async () => {
    const name = String(form.name || '').trim()
    if (!name) {
      toast('请填写伙伴名称')
      return
    }
    const avatar = buildAvatarString(form)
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
      '删除后该伙伴将从侧边栏头像切换栏移除，内置主伙伴 Susie 不受影响。',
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

  const handleSelectWorkMode = async modeId => {
    if (modeId === currentWorkMode) return
    setSavingModeId(modeId)
    try {
      if (noe.connected) {
        const updated = await noe.request('settings.update', { workMode: modeId })
        if (updated) {
          noe.settings = { ...noe.settings, ...updated }
          store.settings = { ...store.settings, ...updated }
        } else {
          noe.settings = { ...noe.settings, workMode: modeId }
          store.settings = { ...store.settings, workMode: modeId }
        }
      } else {
        noe.settings = { ...noe.settings, workMode: modeId }
        store.settings = { ...store.settings, workMode: modeId }
      }
      updateNoeStore()
      window.dispatchEvent(new Event('noe-settings'))
      const hit = WORK_MODE_PRESETS.find(m => m.id === modeId)
      toast(`已将「${hit?.name || modeId}」设为新对话默认模式`)
    } catch (e) {
      toast(e?.message || '切换默认工作模式失败')
    } finally {
      setSavingModeId('')
    }
  }

  const previewAvatar = buildAvatarString(form)
  const previewParsed = parsePartnerAvatar(previewAvatar)
  const previewFullBleed = previewParsed.kind !== 'brand' || previewParsed.variant === 'core'

  return (
    <>
      <div className="nf-partners-sec-head">
        <div>
          <h2 className="nf-sec-title" style={{ marginBottom: 4 }}>伙伴与模式</h2>
          <p className="nf-sec-intro" style={{ margin: 0 }}>
            管理对话流中的常驻主伙伴形象与灵魂设定，并配置新对话默认采用的工作模式。
          </p>
        </div>
        <button type="button" className="nf-btn-pill-primary" onClick={openCreatePartner}>
          <Plus size={14} />
          <span>新建伙伴</span>
        </button>
      </div>

      {/* ── Top Section: 常驻伙伴管理 ── */}
      <h3 className="nf-group-label">常驻伙伴管理</h3>
      <div className="nf-card">
        {partners.map(p => {
          const isBuiltin = !!(p.builtin || p.id === 'noe')
          const routeLabel = formatRouteSummary(p.route)
          const hasSoul = !!(p.soul && String(p.soul).trim())
          const parsedAv = parsePartnerAvatar(p.avatar || 'core')
          const isFullBleed = parsedAv.kind !== 'brand' || parsedAv.variant === 'core'
          return (
            <div key={p.id} className="nf-card-row nf-partner-mgmt-row">
              <div className="nf-partner-mgmt-left">
                <span className={'nf-partner-mgmt-avatar' + (isFullBleed ? ' is-full' : '')}>
                  <PartnerAvatar
                    avatar={p.avatar || 'core'}
                    name={p.name}
                    size={isFullBleed ? 38 : 24}
                    interactive={false}
                  />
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

      {/* ── Bottom Section: 内置工作模式预设 (DeepSeek Harness Preset Card Grid) ── */}
      <div className="nf-modes-sec-head">
        <div>
          <h3 className="nf-group-label" style={{ margin: 0 }}>内置工作模式预设</h3>
          <p className="nf-modes-sec-sub">
            决定对话流中主伙伴的默认协作深度，也可随时在输入框底部针对单次对话切换。
          </p>
        </div>
      </div>

      <div className="nf-mode-grid" role="radiogroup" aria-label="内置工作模式预设">
        {WORK_MODE_PRESETS.map(mode => {
          const isDefault = currentWorkMode === mode.id
          const isSaving = savingModeId === mode.id
          return (
            <div
              key={mode.id}
              className={'nf-mode-card' + (isDefault ? ' is-default' : '')}
            >
              <div className="nf-mode-card-head">
                <div className="nf-mode-card-title">
                  <strong>{mode.name}</strong>
                  <span className="nf-mode-builtin-badge">内置</span>
                </div>
                <code className="nf-mode-slug">{mode.slug}</code>
              </div>

              <p className="nf-mode-desc">{mode.summary}</p>

              <div className="nf-mode-card-foot">
                <button
                  type="button"
                  className="nf-mode-info-btn"
                  onClick={() => setDetailMode(mode)}
                >
                  <Info size={12.5} />
                  <span>模式说明</span>
                </button>

                <button
                  type="button"
                  role="radio"
                  aria-checked={isDefault}
                  disabled={!!savingModeId}
                  className={'nf-mode-default-pill' + (isDefault ? ' is-active' : '')}
                  onClick={() => handleSelectWorkMode(mode.id)}
                >
                  {isDefault && <Check size={12.5} />}
                  <span>{isSaving ? '保存中…' : (isDefault ? '新对话默认' : '设为新对话默认')}</span>
                </button>
              </div>
            </div>
          )
        })}
      </div>

      {/* ── Work Mode Detail Dialog ── */}
      <Dialog.Root open={!!detailMode} onOpenChange={open => { if (!open) setDetailMode(null) }}>
        <Dialog.Portal>
          <Dialog.Overlay className="nf-radix-backdrop" />
          <Dialog.Content className="nf-radix-dialog nf-settings-dialog nf-mode-detail-dialog">
            {detailMode && (
              <>
                <div className="nf-sd-head">
                  <div className="nf-sd-title-wrap">
                    <span className="nf-mode-detail-ico">
                      {React.createElement(detailMode.icon, { size: 17 })}
                    </span>
                    <div>
                      <Dialog.Title className="nf-sd-title">
                        {detailMode.name}
                        <span className="nf-mode-builtin-badge" style={{ marginLeft: 8 }}>内置</span>
                      </Dialog.Title>
                      <div className="nf-sd-sub">模式标识：{detailMode.slug}</div>
                    </div>
                  </div>
                  <Dialog.Close asChild>
                    <button type="button" className="nf-sd-close" aria-label="关闭"><X size={16} /></button>
                  </Dialog.Close>
                </div>

                <div className="nf-sd-body nf-mode-detail-body">
                  <p className="nf-mode-detail-lead">{detailMode.summary}</p>

                  <div className="nf-mode-detail-block">
                    <h4>适用场景</h4>
                    <p>{detailMode.details.whenToUse}</p>
                  </div>

                  <div className="nf-mode-detail-block">
                    <h4>运行机制</h4>
                    <ul>
                      {detailMode.details.behavior.map((line, i) => (
                        <li key={i}>{line}</li>
                      ))}
                    </ul>
                  </div>

                  <div className="nf-mode-detail-note">
                    <Sparkles size={13} />
                    <span>{detailMode.details.uiNote}</span>
                  </div>
                </div>

                <div className="nf-sd-foot">
                  <div className="nf-sd-foot-left" />
                  <div className="nf-sd-foot-right">
                    <button type="button" className="nf-btn-soft" onClick={() => setDetailMode(null)}>关闭</button>
                    {currentWorkMode !== detailMode.id && (
                      <button
                        type="button"
                        className="nf-btn-pill-primary"
                        onClick={() => {
                          const targetId = detailMode.id
                          setDetailMode(null)
                          handleSelectWorkMode(targetId)
                        }}
                      >
                        设为新对话默认
                      </button>
                    )}
                  </div>
                </div>
              </>
            )}
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>

      {/* ── Partner Create / Edit Radix Dialog ── */}
      <Dialog.Root open={editorOpen} onOpenChange={setEditorOpen}>
        <Dialog.Portal>
          <Dialog.Overlay className="nf-radix-backdrop" />
          <Dialog.Content className="nf-radix-dialog nf-settings-dialog nf-partner-editor-dialog">
            <div className="nf-sd-head">
              <div className="nf-sd-title-wrap">
                <span className={'nf-partner-mgmt-avatar sm' + (previewFullBleed ? ' is-full' : '')}>
                  <PartnerAvatar
                    avatar={previewAvatar}
                    name={form.name || '伙'}
                    size={previewFullBleed ? 34 : 22}
                    interactive={false}
                  />
                </span>
                <div>
                  <Dialog.Title className="nf-sd-title">
                    {form.id ? `编辑伙伴 · ${form.name || form.id}` : '新建常驻伙伴'}
                  </Dialog.Title>
                  <div className="nf-sd-sub">
                    {form.builtin ? '可自定义内置伙伴头像、灵魂指令（AGENTS.md）与专属模型路由' : '保存后将立即出现在左侧伙伴切换栏'}
                  </div>
                </div>
              </div>
              <Dialog.Close asChild>
                <button type="button" className="nf-sd-close" aria-label="关闭"><X size={16} /></button>
              </Dialog.Close>
            </div>

            <div className="nf-sd-body">
              {/* Quick Role Template Pills */}
              {!form.id && (
                <div className="nf-partner-tpl-wrap">
                  <span className="nf-partner-field-label">快速角色模板</span>
                  <div className="nf-partner-tpl-row">
                    {PARTNER_TEMPLATES.map(tpl => (
                      <button
                        key={tpl.id}
                        type="button"
                        className={'nf-partner-tpl-pill' + (activeTemplateId === tpl.id ? ' active' : '')}
                        onClick={() => applyTemplate(tpl)}
                      >
                        {tpl.label}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* 3-Mode Rich Avatar Picker */}
              <div className="nf-partner-avatar-picker">
                <div className="nf-av-picker-head">
                  <span className="nf-partner-field-label">伙伴头像</span>
                  <SegmentedControl
                    ariaLabel="选择头像模式"
                    value={form.avatarMode === 'initials' ? 'shape' : form.avatarMode}
                    onChange={nextMode => setForm(f => ({ ...f, avatarMode: nextMode }))}
                    options={[
                      ['shape', '图形配色'],
                      ['emoji', '表情符号'],
                      ['image', '上传图片'],
                    ]}
                  />
                </div>

                <div className="nf-av-picker-card">
                  <div className="nf-av-preview-col">
                    <span className={'nf-av-live-preview' + (previewFullBleed ? ' is-full' : '')}>
                      <PartnerAvatar
                        avatar={previewAvatar}
                        name={form.name || '伙'}
                        size={previewFullBleed ? 54 : 30}
                        interactive={false}
                      />
                    </span>
                    <small>实时预览</small>
                  </div>

                  <div className="nf-av-controls-col">
                    {(form.avatarMode === 'shape' || form.avatarMode === 'initials') && (
                      <>
                        <div className="nf-av-shape-grid" role="radiogroup" aria-label="选择图形">
                          {AVATAR_SHAPES.map(sh => {
                            const selected = form.avatarMode === 'shape' && form.avatarShape === sh.id
                            const sampleAv = (sh.id === 'core' || sh.id === 'match') && form.avatarColor.toLowerCase() === '#c2410c'
                              ? sh.id
                              : `shape:${sh.id}:${form.avatarColor}`
                            return (
                              <button
                                key={sh.id}
                                type="button"
                                role="radio"
                                aria-checked={selected}
                                title={sh.label}
                                className={'nf-av-shape-btn' + (selected ? ' active' : '')}
                                onClick={() => setForm(f => ({ ...f, avatarMode: 'shape', avatarShape: sh.id }))}
                              >
                                <PartnerAvatar avatar={sampleAv} name={sh.label} size={22} interactive={false} />
                                <span>{sh.label}</span>
                              </button>
                            )
                          })}
                        </div>
                        <div className="nf-av-color-row" role="radiogroup" aria-label="选择配色">
                          {AVATAR_COLORS.map(hex => {
                            const selected = form.avatarColor.toLowerCase() === hex.toLowerCase()
                            return (
                              <button
                                key={hex}
                                type="button"
                                role="radio"
                                aria-checked={selected}
                                aria-label={`配色 ${hex}`}
                                title={hex}
                                className={'nf-av-color-dot' + (selected ? ' active' : '')}
                                style={{ backgroundColor: hex }}
                                onClick={() => setForm(f => ({ ...f, avatarMode: 'shape', avatarColor: hex }))}
                              />
                            )
                          })}
                        </div>
                      </>
                    )}

                    {form.avatarMode === 'emoji' && (
                      <div className="nf-av-emoji-grid" role="radiogroup" aria-label="选择表情符号">
                        {AVATAR_EMOJIS.map(em => {
                          const selected = form.avatarEmoji === em
                          return (
                            <button
                              key={em}
                              type="button"
                              role="radio"
                              aria-checked={selected}
                              className={'nf-av-emoji-btn' + (selected ? ' active' : '')}
                              onClick={() => setForm(f => ({ ...f, avatarMode: 'emoji', avatarEmoji: em }))}
                            >
                              {em}
                            </button>
                          )
                        })}
                      </div>
                    )}

                    {form.avatarMode === 'image' && (
                      <div className="nf-av-upload-box">
                        <input
                          ref={avatarFileInputRef}
                          type="file"
                          accept="image/*"
                          hidden
                          onChange={handleAvatarFileChange}
                        />
                        <div className="nf-av-upload-acts">
                          <button
                            type="button"
                            className="nf-btn-soft"
                            disabled={uploadingImage}
                            onClick={() => avatarFileInputRef.current?.click()}
                          >
                            <Upload size={13} />
                            <span>{uploadingImage ? '裁剪压缩中…' : (form.avatarImageData ? '更换图片…' : '选择本地图片…')}</span>
                          </button>
                          {form.avatarImageData && (
                            <button
                              type="button"
                              className="nf-btn-soft danger"
                              onClick={() => setForm(f => ({ ...f, avatarImageData: '', avatarMode: 'shape' }))}
                            >
                              移除图片
                            </button>
                          )}
                        </div>
                        <p className="nf-av-upload-hint">
                          自动居中裁剪为 128×128 圆形头像并压缩至 80KB 以内（WebP / JPEG），仅保存在本地。
                        </p>
                      </div>
                    )}
                  </div>
                </div>
              </div>

              <div className="nf-skill-form-grid">
                <label>
                  <span>伙伴名称</span>
                  <input
                    type="text"
                    value={form.name}
                    placeholder="例如：Susie / 行业编辑 / 逻辑复核"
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
                  rows={6}
                  value={form.soul}
                  placeholder={'# 角色与协作原则\n- 例如：先反问确认核心论点，再给出三个不同切角的提纲…\n- 严格区分一手信源与二手观点，不编造引用。'}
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
