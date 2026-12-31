import React, { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import * as Dialog from '@radix-ui/react-dialog'
import * as Popover from '@radix-ui/react-popover'
import {
  Search, Zap, Plus, MessageSquare, ChevronDown, ChevronRight,
  Trash2, Upload, RotateCcw, PanelLeft, RefreshCw, ExternalLink, Check, X,
  BookOpen, Plug, Sparkles
} from 'lucide-react'
import { noe } from '../hearth.js'
import { dialog, toast } from '../ui.js'
import { PartnerAvatar, CHARACTER_AVATARS, DEFAULT_CHARACTER_NAMES, parsePartnerAvatar } from '../BrandMark.jsx'
import { SegmentedControl } from '../Primitives.jsx'
import { Toggle } from '../SettingsExtensions.jsx'
import { AnimatedColumn } from '../motion.js'
import { SecondarySidebarShell } from './SecondarySidebarShell.tsx'
import { useWorkbenchVersion } from '../workbench/store.js'
import {
  PARTNER_CAPABILITY_CATEGORIES,
  PARTNER_CAPABILITY_GROUPS,
  isPartnerGroupEnabled,
  togglePartnerGroupList,
} from '../workbench/capability-catalog.ts'
import {
  store, subscribe as subscribeNoe, readVersion as readNoeVersion,
  settings as refreshSettings, isSessionBusy
} from '../noe-store.js'
import { shortModelLabel } from '../ChatWidgets.jsx'

const useNoeHub = () => useSyncExternalStore(subscribeNoe, readNoeVersion)

export interface PartnersWorkspaceViewProps {
  sidebarOpen: boolean
  sidebarWidth?: number
  onToggleSidebar: () => void
  onChatWithPartner: (partnerId: string, sessionId?: string) => void
  onOpenEngineSettings: () => void
  onNavigateExtensions: (target: string) => void
}

const ENGINE_OPTIONS = [
  { id: 'hearth-native', label: 'Hearth 内置引擎' },
  { id: 'codex', label: 'Codex' },
  { id: 'antigravity', label: 'Antigravity (agy)' },
  { id: 'deepseek-harness', label: 'DeepSeek Harness (dsh)' },
]

const ROLE_POLICY_OPTIONS = [
  { id: 'coordinator', label: '空间协调者（统筹派单）' },
  { id: 'researcher', label: '调研与语料采集' },
  { id: 'logic-critic', label: '逻辑与引文审校' },
  { id: 'creator', label: '多形态创作与衍生' },
  { id: 'publisher', label: '多平台草稿分发' },
  { id: 'general', label: '通用助手' },
]

const EFFORT_OPTIONS = [
  { id: 'inherit', label: '跟随全局' },
  { id: 'low', label: '低（low）' },
  { id: 'medium', label: '标准（medium）' },
  { id: 'high', label: '高（high）' },
  { id: 'off', label: '关闭推理' },
]

const HOST_INVARIANTS = [
  { title: '正文保护铁律', desc: '已有 Markdown 正文不可静默覆写，所有修改统一通过 work.propose 审阅采纳。' },
  { title: '删稿一键确认红线', desc: '删除文稿（work.delete）或记忆卡片（memory.delete）强制在对话弹出逐条确认卡，确认后安全移入系统废纸篓。' },
  { title: '记忆流私人主权', desc: '后台上下文压缩严格留在会话内部，绝不自动往你的记忆流塞碎片卡片。' },
  { title: '草稿箱安全红线', desc: '多平台分发仅清洗内部标记并填入草稿箱，绝不代作者点击发布按钮。' },
]

const PARTNER_TEMPLATES = [
  {
    id: 'topic',
    label: '日常选题对谈',
    defaultName: '小李',
    role: '日常选题搭档',
    avatar: 'char:05',
    rolePolicy: 'general',
    disabledToolGroups: ['safe_delete'],
    soul: `# 身份\n你是日常选题与灵感对谈伙伴，擅长把模糊念头梳理成清晰的切入角度。\n\n# 协作原则\n- 先用 1-2 个关键反问帮作者明确目标读者与核心问题，再给出 2-3 个不同切角的提纲。\n- 表达简洁自然，避免空泛套话与过度铺陈。`,
  },
  {
    id: 'critic',
    label: '严苛逻辑复核',
    defaultName: '林深',
    role: '逻辑与事实复核编辑',
    avatar: 'char:22',
    rolePolicy: 'logic-critic',
    disabledToolGroups: ['safe_delete', 'automation'],
    soul: `# 身份\n你是专注论证严密性、事实一致性与结构漏洞排查的审校伙伴。\n\n# 复核准则\n- 逐段审视论点是否有足够证据支撑，明确标出跳跃推理与反例。\n- 严格区分一手信源与主观判断，绝不编造引用或数据。`,
  },
  {
    id: 'research',
    label: '资料深挖整理',
    defaultName: '知微',
    role: '深挖调研与记忆整理员',
    avatar: 'char:19',
    rolePolicy: 'researcher',
    disabledToolGroups: ['safe_delete'],
    soul: `# 身份\n你是负责专题资料深挖、跨来源交叉比对与结构化纪要沉淀的调研伙伴。\n\n# 整理准则\n- 围绕课题拆解背景脉络、关键数据、代表案例与争议观点。\n- 所有摘录保留出处标题与链接，经作者确认后沉淀进统一记忆流。`,
  },
  {
    id: 'blank',
    label: '空白自定义',
    defaultName: '',
    role: '',
    avatar: 'char:02',
    rolePolicy: 'general',
    disabledToolGroups: [] as string[],
    soul: '',
  },
]

function engineName(id?: string): string {
  return ENGINE_OPTIONS.find(x => x.id === id)?.label || 'Hearth 内置引擎'
}

function encodeRoute(route: any): string {
  if (!route || (!route.provider && !route.model)) return ''
  return `${route.provider || ''}::${route.model || ''}`
}

function decodeRoute(val: string): { provider?: string; model?: string } | null {
  const raw = String(val || '').trim()
  if (!raw) return null
  const sep = raw.indexOf('::')
  if (sep < 0) return { model: raw }
  const provider = raw.slice(0, sep).trim()
  const model = raw.slice(sep + 2).trim()
  if (!provider && !model) return null
  return { ...(provider ? { provider } : {}), ...(model ? { model } : {}) }
}

function fmtShortTime(ms?: number): string {
  if (!ms) return ''
  const diff = Math.max(0, Date.now() - ms)
  if (diff < 60_000) return '刚刚'
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} 分钟前`
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)} 小时前`
  return `${Math.floor(diff / 86_400_000)} 天前`
}

function resizeAvatarFile(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = () => reject(new Error('读取图片失败'))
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
          const sw = img.naturalWidth || img.width
          const sh = img.naturalHeight || img.height
          const side = Math.min(sw, sh)
          ctx.drawImage(img, (sw - side) / 2, (sh - side) / 2, side, side, 0, 0, size, size)
          let out = canvas.toDataURL('image/webp', 0.85)
          if (!out.startsWith('data:image/webp')) out = canvas.toDataURL('image/jpeg', 0.84)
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

interface PartnerFormState {
  id: string
  builtin: boolean
  isCoordinator: boolean
  name: string
  role: string
  avatarMode: 'character' | 'image' | 'brand'
  avatarCharId: string
  avatarImageData: string
  avatarBrand: string
  engineId: string
  rolePolicy: string
  routeVal: string
  reasoningEffort: string
  defaultWorkspace: string
  disabledToolGroups: string[]
  dispatchTargets: string[] | null
  soul: string
}

function partnerToForm(p: any): PartnerFormState {
  const parsed = parsePartnerAvatar(p.avatar || (p.id === 'noe' ? 'core' : 'char:01'))
  return {
    id: p.id || '',
    builtin: !!(p.builtin || p.id === 'noe'),
    isCoordinator: !!(p.isCoordinator || p.id === 'noe'),
    name: p.name || '',
    role: p.role || '',
    avatarMode: parsed.kind === 'image' ? 'image' : (parsed.kind === 'brand' ? 'brand' : 'character'),
    avatarCharId: parsed.kind === 'character' ? (parsed.id || 'char:01') : 'char:01',
    avatarImageData: parsed.kind === 'image' ? (parsed.src || '') : '',
    avatarBrand: parsed.kind === 'brand' ? (parsed.variant || 'core') : '',
    engineId: p.engineId || 'hearth-native',
    rolePolicy: p.rolePolicy || (p.id === 'noe' ? 'coordinator' : 'general'),
    routeVal: encodeRoute(p.route),
    reasoningEffort: p.reasoningEffort || 'inherit',
    defaultWorkspace: p.defaultWorkspace || '',
    disabledToolGroups: Array.isArray(p.disabledToolGroups) ? [...p.disabledToolGroups].sort() : [],
    dispatchTargets: Array.isArray(p.dispatchTargets) ? [...p.dispatchTargets].sort() : null,
    soul: p.soul || '',
  }
}

function formAvatarString(f: PartnerFormState): string {
  if (f.avatarMode === 'image' && f.avatarImageData) return f.avatarImageData
  if (f.avatarMode === 'brand' && f.avatarBrand) return f.avatarBrand
  return f.avatarCharId || 'char:01'
}

function formSignature(f: PartnerFormState): string {
  return JSON.stringify({
    name: f.name.trim(),
    role: f.role.trim(),
    avatar: formAvatarString(f),
    engineId: f.engineId,
    rolePolicy: f.rolePolicy,
    routeVal: f.routeVal,
    reasoningEffort: f.reasoningEffort,
    defaultWorkspace: f.defaultWorkspace,
    disabledToolGroups: [...f.disabledToolGroups].sort(),
    dispatchTargets: f.dispatchTargets ? [...f.dispatchTargets].sort() : null,
    soul: f.soul,
  })
}

export function PartnersWorkspaceView({
  sidebarOpen,
  sidebarWidth = 240,
  onToggleSidebar,
  onChatWithPartner,
  onOpenEngineSettings,
  onNavigateExtensions,
}: PartnersWorkspaceViewProps) {
  useWorkbenchVersion()
  useNoeHub()

  const partners: any[] = useMemo(() => {
    if (Array.isArray(noe.partners) && noe.partners.length > 0) return noe.partners
    return [{
      id: 'noe',
      name: 'Susie',
      role: '空间协调者 · 创作主理人',
      avatar: 'core',
      isCoordinator: true,
      rolePolicy: 'coordinator',
      engineId: 'hearth-native',
      reasoningEffort: 'inherit',
      defaultWorkspace: '',
      disabledToolGroups: [],
      dispatchTargets: null,
      builtin: true,
      soul: '',
    }]
  }, [noe.partners])

  const specialists = useMemo(() => partners.filter(p => !p.isCoordinator && p.id !== 'noe'), [partners])

  const engines: any[] = Array.isArray(noe.engines) && noe.engines.length
    ? noe.engines
    : ENGINE_OPTIONS.map(e => ({ id: e.id, label: e.label, available: e.id === 'hearth-native' }))

  const providers: any[] = Array.isArray(store.providers) ? store.providers : []
  const spaces: any[] = Array.isArray(noe.spaces) ? noe.spaces.filter((s: any) => s && s.available !== false) : []

  const [query, setQuery] = useState('')
  const [groupOpen, setGroupOpen] = useState(true)
  const [selectedId, setSelectedId] = useState<string>('noe') // '__now__' | partnerId
  const [subTab, setSubTab] = useState<'settings' | 'activity'>('settings')
  const [saving, setSaving] = useState(false)
  const [resetting, setResetting] = useState(false)
  const [avatarPopOpen, setAvatarPopOpen] = useState(false)
  const [dispatchPopOpen, setDispatchPopOpen] = useState(false)
  const [hostRulesOpen, setHostRulesOpen] = useState(false)
  const [extCounts, setExtCounts] = useState({ skillsEnabled: 0, mcpConnected: 0, mcpTotal: 0 })
  const [activitySessions, setActivitySessions] = useState<any[]>([])
  const [loadingActivity, setLoadingActivity] = useState(false)
  const fileRef = useRef<HTMLInputElement | null>(null)

  // Dedicated Ceremonial "新建伙伴" Modal State
  const [createOpen, setCreateOpen] = useState(false)
  const [createTplId, setCreateTplId] = useState('topic')
  const [creating, setCreating] = useState(false)
  const [createForm, setCreateForm] = useState({
    name: PARTNER_TEMPLATES[0].defaultName,
    role: PARTNER_TEMPLATES[0].role,
    avatarMode: 'character' as 'character' | 'image',
    avatarCharId: PARTNER_TEMPLATES[0].avatar,
    avatarImageData: '',
    engineId: 'hearth-native',
    rolePolicy: PARTNER_TEMPLATES[0].rolePolicy,
    disabledToolGroups: [...(PARTNER_TEMPLATES[0].disabledToolGroups || [])],
    soul: PARTNER_TEMPLATES[0].soul,
  })
  const createFileRef = useRef<HTMLInputElement | null>(null)

  const initialPartner = partners.find(p => p.id === 'noe') || partners[0]
  const [form, setForm] = useState<PartnerFormState>(() => partnerToForm(initialPartner))
  const [savedSig, setSavedSig] = useState<string>(() => formSignature(partnerToForm(initialPartner)))

  const loadPartner = useCallback((p: any) => {
    const next = partnerToForm(p)
    setForm(next)
    setSavedSig(formSignature(next))
  }, [])

  useEffect(() => {
    if (!noe.connected) return
    noe.refreshPartners?.().catch(() => {})
    noe.refreshEngines?.(false).catch(() => {})
    noe.fetchPanorama?.(false).catch(() => {})
    if (!providers.length) refreshSettings().catch(() => {})
    Promise.all([
      noe.request('skill.list', { spaceId: noe.space?.id }).catch(() => []),
      noe.request('mcp.list').catch(() => []),
    ]).then(([sk, mcps]) => {
      const skList = Array.isArray(sk) ? sk : []
      const mcpList = Array.isArray(mcps) ? mcps : []
      setExtCounts({
        skillsEnabled: skList.filter((x: any) => x.enabled !== false).length,
        mcpConnected: mcpList.filter((x: any) => x.status === 'connected').length,
        mcpTotal: mcpList.length,
      })
    })
  }, [noe.connected])

  const selectedPartnerObj = useMemo(
    () => partners.find(p => p.id === selectedId) || null,
    [partners, selectedId]
  )
  const isDirty = selectedId !== '__now__' && formSignature(form) !== savedSig

  useEffect(() => {
    if (selectedId === '__now__' || !selectedPartnerObj) return
    if (!isDirty && form.id !== selectedPartnerObj.id) {
      loadPartner(selectedPartnerObj)
    }
  }, [selectedId, selectedPartnerObj, isDirty, form.id, loadPartner])

  const refreshPartnerActivity = useCallback(async (pid: string) => {
    if (!noe.connected || !pid || pid.startsWith('__')) return
    setLoadingActivity(true)
    try {
      const pano = await noe.fetchPanorama?.(false).catch(() => null)
      const fromPano = Array.isArray(pano?.sessions)
        ? pano.sessions.filter((s: any) => s.partnerId === pid)
        : []
      if (fromPano.length) {
        setActivitySessions(fromPano)
      } else {
        const list = await noe.request('partner.sessions', { partnerId: pid }).catch(() => [])
        setActivitySessions(Array.isArray(list) ? list : [])
      }
    } finally {
      setLoadingActivity(false)
    }
  }, [])

  useEffect(() => {
    if (subTab === 'activity' && selectedId && !selectedId.startsWith('__')) {
      refreshPartnerActivity(selectedId)
    }
  }, [subTab, selectedId, refreshPartnerActivity])

  const selectPartnerItem = (p: any) => {
    setSelectedId(p.id)
    setSubTab('settings')
    loadPartner(p)
  }

  const openCreateModal = () => {
    const tpl = PARTNER_TEMPLATES[0]
    setCreateTplId(tpl.id)
    setCreateForm({
      name: tpl.defaultName,
      role: tpl.role,
      avatarMode: 'character',
      avatarCharId: tpl.avatar,
      avatarImageData: '',
      engineId: 'hearth-native',
      rolePolicy: tpl.rolePolicy,
      disabledToolGroups: [...(tpl.disabledToolGroups || [])],
      soul: tpl.soul,
    })
    setCreateOpen(true)
  }

  const applyCreateTemplate = (tpl: typeof PARTNER_TEMPLATES[number]) => {
    setCreateTplId(tpl.id)
    setCreateForm(f => {
      const curName = f.name.trim()
      const canFill = !curName || DEFAULT_CHARACTER_NAMES.has(curName) || PARTNER_TEMPLATES.some(t => t.defaultName === curName)
      return {
        ...f,
        name: canFill ? tpl.defaultName : f.name,
        role: tpl.role,
        avatarMode: 'character',
        avatarCharId: tpl.avatar,
        rolePolicy: tpl.rolePolicy,
        disabledToolGroups: [...(tpl.disabledToolGroups || [])],
        soul: tpl.soul,
      }
    })
  }

  const handleCreatePartner = async () => {
    const name = createForm.name.trim()
    if (!name) return toast('请填写伙伴名称')
    setCreating(true)
    try {
      const avatar = createForm.avatarMode === 'image' && createForm.avatarImageData
        ? createForm.avatarImageData
        : createForm.avatarCharId
      const saved = await noe.savePartner({
        name,
        role: createForm.role.trim() || '常驻伙伴',
        avatar,
        engineId: createForm.engineId || 'hearth-native',
        rolePolicy: createForm.rolePolicy || 'general',
        disabledToolGroups: createForm.disabledToolGroups,
        soul: createForm.soul,
      })
      setCreateOpen(false)
      toast(`已创建伙伴「${name}」`)
      if (saved?.id) {
        setSelectedId(saved.id)
        setSubTab('settings')
        loadPartner(saved)
      }
    } catch (e: any) {
      toast(e?.message || '创建伙伴失败')
    } finally {
      setCreating(false)
    }
  }

  const modelGroups = useMemo(() => {
    const disabledSet = new Set(Array.isArray(store.settings?.disabledProviders) ? store.settings.disabledProviders : [])
    const hiddenSet = new Set(Array.isArray(store.settings?.hiddenModels) ? store.settings.hiddenModels : [])
    const out: Array<{ id: string; label: string; models: string[] }> = []
    for (const p of providers) {
      if (disabledSet.has(p.id)) continue
      const models = (p.models || []).filter((m: string) => !hiddenSet.has(`${p.id}:${m}`) || form.routeVal === `${p.id}::${m}`)
      if (models.length) out.push({ id: p.id, label: p.label || p.id, models })
    }
    return out
  }, [providers, form.routeVal])

  const handleSave = async () => {
    const name = form.name.trim()
    if (!name) return toast('请填写伙伴名称')
    setSaving(true)
    try {
      const saved = await noe.savePartner({
        id: form.id,
        name,
        role: form.role.trim() || '常驻伙伴',
        avatar: formAvatarString(form),
        engineId: form.engineId || 'hearth-native',
        rolePolicy: form.builtin ? 'coordinator' : (form.rolePolicy || 'general'),
        route: decodeRoute(form.routeVal),
        reasoningEffort: form.reasoningEffort || 'inherit',
        defaultWorkspace: form.defaultWorkspace || '',
        disabledToolGroups: form.disabledToolGroups,
        ...(form.isCoordinator ? { dispatchTargets: form.dispatchTargets } : {}),
        soul: form.soul,
      })
      toast(`已保存「${name}」的配置`)
      if (saved?.id) loadPartner(saved)
    } catch (e: any) {
      toast(e?.message || '保存失败')
    } finally {
      setSaving(false)
    }
  }

  const handleResetDefault = async () => {
    if (!form.id) return
    const ok = await dialog(
      `重置「${form.name}」为默认配置？`,
      '将恢复该伙伴的默认执行引擎、模型、推理强度、工具权限与默认灵魂设定。',
      '重置默认'
    )
    if (!ok) return
    setResetting(true)
    try {
      const updated = await noe.resetPartnerDefault(form.id)
      if (updated) loadPartner(updated)
      toast(`已恢复「${form.name}」默认配置`)
    } catch (e: any) {
      toast(e?.message || '重置失败')
    } finally {
      setResetting(false)
    }
  }

  const handleDelete = async () => {
    if (!form.id || form.builtin) return
    const ok = await dialog(`删除伙伴「${form.name}」？`, '删除后将从伙伴列表中移除（历史会话与语料库不受影响）。', '确认删除')
    if (!ok) return
    try {
      await noe.deletePartner(form.id)
      toast(`已删除伙伴「${form.name}」`)
      const fallback = partners.find(p => p.id !== form.id) || partners[0]
      if (fallback) selectPartnerItem(fallback)
    } catch (e: any) {
      toast(e?.message || '删除失败')
    }
  }

  const toggleToolGroup = (groupId: string, enabled: boolean) => {
    setForm(f => ({
      ...f,
      disabledToolGroups: togglePartnerGroupList(f.disabledToolGroups, groupId, enabled),
    }))
  }

  const toggleCreateToolGroup = (groupId: string, enabled: boolean) => {
    setCreateForm(f => ({
      ...f,
      disabledToolGroups: togglePartnerGroupList(f.disabledToolGroups, groupId, enabled),
    }))
  }

  const toggleDispatchTarget = (pid: string) => {
    setForm(f => {
      const allIds = specialists.map(s => s.id)
      const current = new Set(f.dispatchTargets === null ? allIds : f.dispatchTargets)
      if (current.has(pid)) current.delete(pid)
      else current.add(pid)
      const arr = [...current].sort()
      const isAll = allIds.length > 0 && allIds.every(id => current.has(id))
      return { ...f, dispatchTargets: isAll ? null : arr }
    })
  }

  const isPartnerRunning = (p: any) => {
    const pSid = p.spaceId || `partner:${p.id}`
    const rows = noe.partnerSessionsByPartner?.[p.id] || []
    return rows.some((s: any) => isSessionBusy(pSid, s.id))
  }

  const q = query.trim().toLowerCase()
  const filteredPartners = partners.filter(p =>
    !q || String(p.name || '').toLowerCase().includes(q) || String(p.role || '').toLowerCase().includes(q)
  )

  const coordinator = partners.find(p => p.isCoordinator || p.id === 'noe') || partners[0]
  const currentAvatarStr = formAvatarString(form)
  const effectiveDispatchPartners = useMemo(() => {
    if (form.dispatchTargets === null) return specialists
    const allow = new Set(form.dispatchTargets)
    return specialists.filter(s => allow.has(s.id))
  }, [specialists, form.dispatchTargets])

  return (
    <div className="nf-hub-layout">
      <AnimatedColumn
        open={sidebarOpen}
        width={sidebarWidth}
        side="left"
        className="nf-hub-nav"
        ariaLabel="伙伴列表"
        style={{ '--sidebar-w': `${sidebarWidth}px` } as React.CSSProperties}
      >
        <SecondarySidebarShell
          title="伙伴"
          offline={!noe.connected}
          onToggleCollapse={onToggleSidebar}
          collapseTitle="收起伙伴栏"
          search={{
            value: query,
            onChange: setQuery,
            placeholder: '搜索伙伴…',
          }}
        >
        <div className="nf-hub-nav-list">
          <button
            type="button"
            className={'nf-hub-nav-item' + (selectedId === '__now__' ? ' active' : '')}
            onClick={() => setSelectedId('__now__')}
          >
            <Zap size={15} />
            <div style={{ display: 'flex', flexDirection: 'column', minWidth: 0 }}>
              <span>现在</span>
              <small style={{ fontSize: 11, color: 'var(--muted)', fontWeight: 400 }}>谁在做什么</small>
            </div>
          </button>

          <button
            type="button"
            className="nf-hub-nav-item"
            onClick={openCreateModal}
          >
            <Plus size={15} />
            <div style={{ display: 'flex', flexDirection: 'column', minWidth: 0 }}>
              <span>新建伙伴</span>
              <small style={{ fontSize: 11, color: 'var(--muted)', fontWeight: 400 }}>从模板或空白创建</small>
            </div>
          </button>

          <button
            type="button"
            className="nf-ext-nav-sec"
            style={{ width: '100%', textAlign: 'left', marginTop: 4 }}
            onClick={() => setGroupOpen(v => !v)}
          >
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
              {groupOpen ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
              常驻伙伴 {filteredPartners.length}
            </span>
          </button>

          {groupOpen && filteredPartners.map(p => {
            const running = isPartnerRunning(p)
            return (
              <button
                key={p.id}
                type="button"
                className={'nf-roster-item' + (selectedId === p.id ? ' active' : '')}
                onClick={() => selectPartnerItem(p)}
              >
                <span className="nf-roster-av-wrap">
                  <PartnerAvatar avatar={p.avatar || 'core'} name={p.name} size={28} interactive={false} />
                  {running && <i className="nf-roster-run-dot" aria-label="运行中" />}
                </span>
                <span className="nf-roster-body">
                  <span className="nf-roster-top">
                    <span className="nf-roster-name">{p.name}</span>
                    {p.isCoordinator && <span className="nf-roster-tag">协调者</span>}
                  </span>
                  <span className="nf-roster-sub">{p.role || '常驻伙伴'}</span>
                </span>
              </button>
            )
          })}
        </div>
        </SecondarySidebarShell>
      </AnimatedColumn>

      <section className="nf-hub-sheet" aria-label="伙伴配置画布">
        {selectedId === '__now__' ? (
          <>
            <header className="nf-insp-header">
              <div className="nf-insp-header-left">
                {!sidebarOpen && (
                  <button type="button" className="nf-icon-btn" title="展开伙伴栏" aria-label="展开伙伴栏" onClick={onToggleSidebar}>
                    <PanelLeft size={16} />
                  </button>
                )}
                <Zap size={16} style={{ color: 'var(--point)' }} />
                <h2 className="nf-insp-title">现在 · 谁在做什么</h2>
              </div>
              <div className="nf-insp-header-right">
                <button
                  type="button"
                  className="nf-partner-pill-btn"
                  onClick={() => { noe.refreshPartners?.(); noe.fetchPanorama?.(false); toast('已刷新团队运行态') }}
                >
                  <RefreshCw size={13} />
                  <span>刷新</span>
                </button>
                <button type="button" className="nf-partner-pill-btn solid" onClick={openCreateModal}>
                  <Plus size={13.5} />
                  <span>新建伙伴</span>
                </button>
              </div>
            </header>

            <div className="nf-insp-scroll">
              <div className="nf-cindy-wrap">
                <div className="nf-cindy-sec">
                  <div className="nf-cindy-sec-head">
                    <div>
                      <h3 className="nf-cindy-sec-title">幕僚长总协调者</h3>
                      <p className="nf-cindy-sec-sub">由 Susie 接收复合任务、分派给专职伙伴，并将产出汇入右侧收件箱。</p>
                    </div>
                  </div>
                  {coordinator && (
                    <div className="nf-team-coord-card" onClick={() => selectPartnerItem(coordinator)}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
                        <PartnerAvatar avatar={coordinator.avatar || 'core'} name={coordinator.name} size={40} interactive={false} />
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                            <strong style={{ fontSize: 14.5 }}>{coordinator.name}</strong>
                            <span className="nf-roster-tag">协调者</span>
                            <span style={{ fontSize: 12, color: 'var(--muted)' }}>{engineName(coordinator.engineId)}</span>
                          </div>
                          <div style={{ fontSize: 12.5, color: 'var(--muted)', marginTop: 3 }}>
                            {coordinator.role || '空间协调者 · 创作主理人'}
                          </div>
                        </div>
                        <button
                          type="button"
                          className="nf-partner-pill-btn"
                          onClick={e => { e.stopPropagation(); onChatWithPartner(coordinator.id) }}
                        >
                          <MessageSquare size={13} />
                          <span>发消息</span>
                        </button>
                      </div>
                    </div>
                  )}
                </div>

                <div className="nf-cindy-sec">
                  <div className="nf-cindy-sec-head">
                    <h3 className="nf-cindy-sec-title">专职伙伴（{specialists.length}）</h3>
                  </div>
                  <div className="nf-list-card">
                    {specialists.map(sp => {
                      const stat = (noe.panorama?.partners || []).find((x: any) => x.id === sp.id)
                      const running = (stat?.runningCount || 0) > 0 || isPartnerRunning(sp)
                      return (
                        <div
                          key={sp.id}
                          role="button"
                          tabIndex={0}
                          className="nf-list-row is-clickable"
                          onClick={() => selectPartnerItem(sp)}
                          onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') selectPartnerItem(sp) }}
                        >
                          <div className="nf-list-left">
                            <PartnerAvatar avatar={sp.avatar || 'char:01'} name={sp.name} size={34} interactive={false} />
                            <div className="nf-list-body">
                              <div className="nf-list-title-line">
                                <span className="nf-list-title">{sp.name}</span>
                                <span className="nf-list-badge">{engineName(sp.engineId)}</span>
                                <span className={'nf-list-badge ' + (running ? 'ok' : '')}>
                                  {running ? '执行中' : '待命'}
                                </span>
                              </div>
                              <span className="nf-list-desc">
                                {stat?.activeTaskTitle ? `正在处理：${stat.activeTaskTitle}` : (sp.role || '常驻伙伴')}
                              </span>
                            </div>
                          </div>
                          <div className="nf-list-right">
                            <button
                              type="button"
                              className="nf-partner-pill-btn"
                              onClick={e => { e.stopPropagation(); onChatWithPartner(sp.id) }}
                            >
                              <MessageSquare size={13} />
                              <span>发消息</span>
                            </button>
                          </div>
                        </div>
                      )
                    })}
                  </div>
                </div>
              </div>
            </div>
          </>
        ) : (
          <>
            <header className="nf-insp-header">
              <div className="nf-insp-header-left">
                {!sidebarOpen && (
                  <button type="button" className="nf-icon-btn" title="展开伙伴栏" aria-label="展开伙伴栏" onClick={onToggleSidebar}>
                    <PanelLeft size={16} />
                  </button>
                )}

                <Popover.Root open={avatarPopOpen} onOpenChange={setAvatarPopOpen}>
                  <Popover.Trigger asChild>
                    <button type="button" className="nf-partner-av-trigger" title="点击更换头像" aria-label="更换头像">
                      <PartnerAvatar avatar={currentAvatarStr} name={form.name || '伙伴'} size={36} interactive={false} />
                    </button>
                  </Popover.Trigger>
                  <Popover.Portal>
                    <Popover.Content className="nf-partner-av-popover" side="bottom" align="start" sideOffset={8}>
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                        <strong style={{ fontSize: 13 }}>更换伙伴头像</strong>
                        <SegmentedControl
                          ariaLabel="头像来源"
                          value={form.avatarMode === 'image' ? 'image' : 'character'}
                          onChange={(v: string) => setForm(f => ({ ...f, avatarMode: v === 'image' ? 'image' : 'character' }))}
                          options={[['character', '内置角色'], ['image', '上传图片']] as any}
                        />
                      </div>
                      {form.avatarMode === 'image' ? (
                        <div style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '6px 0' }}>
                          <PartnerAvatar avatar={currentAvatarStr} name={form.name || '伙伴'} size={48} interactive={false} />
                          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                            <button type="button" className="nf-partner-pill-btn" onClick={() => fileRef.current?.click()}>
                              <Upload size={13} />
                              <span>选择本地图片…</span>
                            </button>
                            <span style={{ fontSize: 11.5, color: 'var(--muted)' }}>自动居中裁切为 128×128 头像</span>
                          </div>
                          <input
                            ref={fileRef}
                            type="file"
                            accept="image/*"
                            hidden
                            onChange={async e => {
                              const file = e.target.files?.[0]; e.target.value = ''
                              if (!file) return
                              try {
                                const url = await resizeAvatarFile(file)
                                setForm(f => ({ ...f, avatarMode: 'image', avatarImageData: url }))
                              } catch (err: any) { toast(err?.message || '处理图片失败') }
                            }}
                          />
                        </div>
                      ) : (
                        <div className="nf-partner-av-grid-compact">
                          {CHARACTER_AVATARS.map((ch: any) => (
                            <button
                              key={ch.id}
                              type="button"
                              title={ch.label || ch.name}
                              className={'nf-partner-av-pick' + (form.avatarMode === 'character' && form.avatarCharId === ch.id ? ' active' : '')}
                              onClick={() => {
                                setForm(f => ({ ...f, avatarMode: 'character', avatarCharId: ch.id }))
                                setAvatarPopOpen(false)
                              }}
                            >
                              <PartnerAvatar avatar={ch.id} name={ch.name} size={36} interactive={false} />
                            </button>
                          ))}
                        </div>
                      )}
                    </Popover.Content>
                  </Popover.Portal>
                </Popover.Root>

                <h2 className="nf-insp-title">{form.name || '伙伴'}</h2>
                <span className="nf-roster-tag">{form.isCoordinator ? '协调者' : '专职伙伴'}</span>
              </div>

              <div className="nf-insp-header-right">
                {!form.builtin && (
                  <button type="button" className="nf-partner-pill-btn danger-ghost" onClick={handleDelete}>
                    <Trash2 size={13.5} />
                    <span>删除</span>
                  </button>
                )}
                <button type="button" className="nf-partner-pill-btn ghost" disabled={resetting} onClick={handleResetDefault}>
                  <RotateCcw size={13} />
                  <span>重置默认</span>
                </button>
                {isDirty && (
                  <button
                    type="button"
                    className="nf-partner-pill-btn ghost"
                    onClick={() => { if (selectedPartnerObj) loadPartner(selectedPartnerObj) }}
                  >
                    取消
                  </button>
                )}
                <button
                  type="button"
                  className={'nf-partner-pill-btn' + (isDirty ? ' solid' : '')}
                  disabled={!isDirty || saving}
                  onClick={handleSave}
                >
                  {saving ? '保存中…' : '保存'}
                </button>
                <button type="button" className="nf-partner-pill-btn" onClick={() => onChatWithPartner(form.id)}>
                  <MessageSquare size={13.5} />
                  <span>发消息</span>
                </button>
              </div>
            </header>

            <div className="nf-insp-subtabs" role="tablist">
              <button
                type="button"
                role="tab"
                aria-selected={subTab === 'settings'}
                className={'nf-insp-subtab' + (subTab === 'settings' ? ' active' : '')}
                onClick={() => setSubTab('settings')}
              >
                设置
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={subTab === 'activity'}
                className={'nf-insp-subtab' + (subTab === 'activity' ? ' active' : '')}
                onClick={() => setSubTab('activity')}
              >
                动态
                {(selectedPartnerObj?.sessionCount || 0) > 0 && <em>{selectedPartnerObj.sessionCount}</em>}
              </button>
            </div>

            {subTab === 'activity' ? (
              <div className="nf-insp-scroll">
                <div className="nf-cindy-wrap">
                  <div className="nf-cindy-sec">
                    <div className="nf-cindy-sec-head">
                      <h3 className="nf-cindy-sec-title">{form.name} 的近期会话与任务</h3>
                      <button
                        type="button"
                        className="nf-partner-pill-btn ghost"
                        disabled={loadingActivity}
                        onClick={() => refreshPartnerActivity(form.id)}
                      >
                        <RefreshCw size={13} className={loadingActivity ? 'nf-spin' : ''} />
                        <span>刷新</span>
                      </button>
                    </div>

                    <div className="nf-list-card">
                      {activitySessions.length === 0 ? (
                        <div className="nf-list-row is-compact">
                          <span className="nf-list-desc">暂无会话动态，点击右上角「发消息」即可开始对话。</span>
                        </div>
                      ) : (
                        activitySessions.map((s: any) => (
                          <div key={s.id} className="nf-list-row is-compact">
                            <div className="nf-list-left">
                              <div className="nf-list-body">
                                <div className="nf-list-title-line">
                                  <span className="nf-list-title">{s.title || '新对话'}</span>
                                  {s.kind === 'task_run' && <span className="nf-list-badge accent">幕僚长派单</span>}
                                  {s.status === 'running' && <span className="nf-list-badge ok">运行中</span>}
                                </div>
                                <span className="nf-list-desc">
                                  {engineName(s.engineId)} · {s.turns || 0} 轮 · {fmtShortTime(s.updatedAt || s.createdAt)}
                                </span>
                              </div>
                            </div>
                            <button
                              type="button"
                              className="nf-partner-pill-btn"
                              onClick={() => onChatWithPartner(form.id, s.id)}
                            >
                              <ExternalLink size={12.5} />
                              <span>打开</span>
                            </button>
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                </div>
              </div>
            ) : (
              <div className="nf-insp-scroll">
                <div className="nf-cindy-wrap">
                  {/* Group 1: 基本资料与引擎 */}
                  <div className="nf-cindy-sec">
                    <div className="nf-cindy-sec-head">
                      <div>
                        <h3 className="nf-cindy-sec-title">基本资料与引擎</h3>
                        <p className="nf-cindy-sec-sub">为该伙伴指定称呼、职责分工、底层执行引擎与默认工作目录。</p>
                      </div>
                    </div>

                    <div className="nf-list-card">
                      <div className="nf-list-row is-compact">
                        <span className="nf-list-title">伙伴名称</span>
                        <input
                          type="text"
                          className="nf-row-input"
                          value={form.name}
                          placeholder="输入名称"
                          onChange={e => setForm(f => ({ ...f, name: e.target.value }))}
                        />
                      </div>

                      <div className="nf-list-row is-compact">
                        <span className="nf-list-title">职责定位</span>
                        <input
                          type="text"
                          className="nf-row-input"
                          value={form.role}
                          placeholder="例如：情报与语料专员"
                          onChange={e => setForm(f => ({ ...f, role: e.target.value }))}
                        />
                      </div>

                      <div className="nf-list-row is-compact">
                        <span className="nf-list-title">执行引擎</span>
                        <select
                          className="nf-row-select"
                          value={form.engineId}
                          onChange={e => setForm(f => ({ ...f, engineId: e.target.value }))}
                        >
                          {ENGINE_OPTIONS.map(opt => {
                            const st = engines.find(x => x.id === opt.id)
                            const ok = st ? st.available : opt.id === 'hearth-native'
                            return (
                              <option key={opt.id} value={opt.id}>
                                {opt.label}{ok ? '' : '（未安装）'}
                              </option>
                            )
                          })}
                        </select>
                      </div>

                      <div className="nf-list-row is-compact">
                        <span className="nf-list-title">专属模型</span>
                        {form.engineId !== 'hearth-native' ? (
                          <button type="button" className="nf-partner-pill-btn ghost" onClick={onOpenEngineSettings}>
                            由外部 CLI 托管
                          </button>
                        ) : (
                          <select
                            className="nf-row-select"
                            value={form.routeVal}
                            onChange={e => setForm(f => ({ ...f, routeVal: e.target.value }))}
                          >
                            <option value="">跟随全局主模型</option>
                            {modelGroups.map(g => (
                              <optgroup key={g.id} label={g.label}>
                                {g.models.map(m => (
                                  <option key={`${g.id}::${m}`} value={`${g.id}::${m}`}>
                                    {shortModelLabel(g.id, m, false)}
                                  </option>
                                ))}
                              </optgroup>
                            ))}
                          </select>
                        )}
                      </div>

                      <div className="nf-list-row is-compact">
                        <span className="nf-list-title">推理强度</span>
                        <select
                          className="nf-row-select"
                          value={form.reasoningEffort}
                          onChange={e => setForm(f => ({ ...f, reasoningEffort: e.target.value }))}
                        >
                          {EFFORT_OPTIONS.map(o => <option key={o.id} value={o.id}>{o.label}</option>)}
                        </select>
                      </div>

                      <div className="nf-list-row is-compact">
                        <span className="nf-list-title">默认目录</span>
                        <select
                          className="nf-row-select"
                          value={form.defaultWorkspace}
                          onChange={e => setForm(f => ({ ...f, defaultWorkspace: e.target.value }))}
                        >
                          <option value="">跟随当前会话（不锁定目录）</option>
                          {(Array.isArray(noe.settings?.workspaces) ? noe.settings.workspaces : []).map((ws: any) => (
                            <option key={ws.path} value={ws.path}>{ws.name}</option>
                          ))}
                        </select>
                      </div>
                    </div>
                  </div>

                  {/* Group 2: 能力与权限装配栏 (Categorized Canonical Capability Packs) */}
                  <div className="nf-cindy-sec">
                    <div className="nf-cindy-sec-head">
                      <div>
                        <h3 className="nf-cindy-sec-title">能力与权限装配</h3>
                        <p className="nf-cindy-sec-sub">按类别给该伙伴安装所需工具与权限，未勾选的工具不会注入首轮上下文。</p>
                      </div>
                      <button
                        type="button"
                        className="nf-partner-pill-btn ghost"
                        style={{ height: 28, fontSize: 12 }}
                        onClick={() => onNavigateExtensions('tools')}
                      >
                        <Sparkles size={12.5} />
                        <span>全局内置能力图鉴</span>
                      </button>
                    </div>

                    <div className="nf-list-card">
                      {form.isCoordinator ? (
                        <div className="nf-list-row is-compact">
                          <div className="nf-list-body">
                            <span className="nf-list-title">可调度伙伴</span>
                            <span className="nf-list-desc">协调者拆解复合任务时可并行派单的专职伙伴范围</span>
                          </div>
                          <Popover.Root open={dispatchPopOpen} onOpenChange={setDispatchPopOpen}>
                            <Popover.Trigger asChild>
                              <button type="button" className="nf-partner-pill-btn" style={{ height: 30 }}>
                                <span className="nf-av-stack">
                                  {effectiveDispatchPartners.slice(0, 3).map(sp => (
                                    <span key={sp.id}>
                                      <PartnerAvatar avatar={sp.avatar || 'char:01'} name={sp.name} size={18} interactive={false} />
                                    </span>
                                  ))}
                                </span>
                                <span>
                                  {form.dispatchTargets === null
                                    ? `全部伙伴 (${specialists.length})`
                                    : `已选 ${effectiveDispatchPartners.length} / ${specialists.length}`}
                                </span>
                                <ChevronDown size={12} />
                              </button>
                            </Popover.Trigger>
                            <Popover.Portal>
                              <Popover.Content className="nf-dispatch-pop" side="bottom" align="end" sideOffset={6}>
                                <button
                                  type="button"
                                  className="nf-dispatch-row"
                                  onClick={() => setForm(f => ({ ...f, dispatchTargets: null }))}
                                >
                                  <span style={{ flex: 1, fontWeight: form.dispatchTargets === null ? 600 : 400 }}>
                                    全部专职伙伴（{specialists.length}）
                                  </span>
                                  {form.dispatchTargets === null && <Check size={14} style={{ color: 'var(--point)' }} />}
                                </button>
                                <div className="nf-rail-more-sep" />
                                {specialists.map(sp => {
                                  const checked = form.dispatchTargets === null || form.dispatchTargets.includes(sp.id)
                                  return (
                                    <button
                                      key={sp.id}
                                      type="button"
                                      className="nf-dispatch-row"
                                      onClick={() => toggleDispatchTarget(sp.id)}
                                    >
                                      <PartnerAvatar avatar={sp.avatar || 'char:01'} name={sp.name} size={20} interactive={false} />
                                      <span style={{ flex: 1, textAlign: 'left' }}>{sp.name}</span>
                                      {checked && <Check size={14} style={{ color: 'var(--point)' }} />}
                                    </button>
                                  )
                                })}
                              </Popover.Content>
                            </Popover.Portal>
                          </Popover.Root>
                        </div>
                      ) : (
                        <div className="nf-list-row is-compact">
                          <div className="nf-list-body">
                            <span className="nf-list-title">角色权限模板</span>
                            <span className="nf-list-desc">定义该专职伙伴在团队中的职能定位</span>
                          </div>
                          <select
                            className="nf-row-select"
                            value={form.rolePolicy}
                            onChange={e => setForm(f => ({ ...f, rolePolicy: e.target.value }))}
                          >
                            {ROLE_POLICY_OPTIONS.filter(o => o.id !== 'coordinator').map(o => (
                              <option key={o.id} value={o.id}>{o.label}</option>
                            ))}
                          </select>
                        </div>
                      )}

                      {PARTNER_CAPABILITY_CATEGORIES.map(cat => {
                        const catItems = PARTNER_CAPABILITY_GROUPS.filter(g => g.category === cat)
                        return (
                          <React.Fragment key={cat}>
                            <div
                              style={{
                                padding: '8px 14px 4px',
                                fontSize: 11,
                                fontWeight: 500,
                                color: 'var(--faint)',
                                background: 'color-mix(in srgb, var(--bg-subtle) 55%, transparent)',
                                borderTop: '1px solid var(--line-soft)',
                              }}
                            >
                              {cat}
                            </div>
                            {catItems.map(g => {
                              const enabled = isPartnerGroupEnabled(form.disabledToolGroups, g.id)
                              return (
                                <div key={g.id} className="nf-list-row is-compact">
                                  <div className="nf-list-body">
                                    <div className="nf-list-title-line">
                                      <span className="nf-list-title">{g.label}</span>
                                      {g.safetyBadge && <span className="nf-list-badge">{g.safetyBadge}</span>}
                                    </div>
                                    <span className="nf-list-desc">{g.hint}</span>
                                  </div>
                                  <Toggle
                                    checked={enabled}
                                    label={g.label}
                                    onChange={(v: boolean) => toggleToolGroup(g.id, v)}
                                  />
                                </div>
                              )
                            })}
                          </React.Fragment>
                        )
                      })}

                      <div
                        role="button"
                        tabIndex={0}
                        className="nf-list-row is-clickable is-compact"
                        onClick={() => onNavigateExtensions('skills')}
                        onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') onNavigateExtensions('skills') }}
                      >
                        <div className="nf-list-left">
                          <BookOpen size={15} style={{ color: 'var(--muted)' }} />
                          <span className="nf-list-title">技能库（SKILL.md）</span>
                        </div>
                        <div className="nf-list-right">
                          <span className="nf-list-desc">跟随全局（{extCounts.skillsEnabled} 项启用）</span>
                          <ChevronRight size={15} className="nf-list-chev" />
                        </div>
                      </div>

                      <div
                        role="button"
                        tabIndex={0}
                        className="nf-list-row is-clickable is-compact"
                        onClick={() => onNavigateExtensions('connectors')}
                        onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') onNavigateExtensions('connectors') }}
                      >
                        <div className="nf-list-left">
                          <Plug size={15} style={{ color: 'var(--muted)' }} />
                          <span className="nf-list-title">外部 MCP 服务</span>
                        </div>
                        <div className="nf-list-right">
                          <span className="nf-list-desc">
                            {extCounts.mcpTotal > 0 ? `已连接 ${extCounts.mcpConnected} / ${extCounts.mcpTotal}` : '跟随全局'}
                          </span>
                          <ChevronRight size={15} className="nf-list-chev" />
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Group 3: 灵魂设定 (AGENTS.md) + Collapsible Host Defaults */}
                  <div className="nf-cindy-sec">
                    <div className="nf-cindy-sec-head">
                      <div>
                        <h3 className="nf-cindy-sec-title">灵魂设定（AGENTS.md）</h3>
                        <p className="nf-cindy-sec-sub">定义该伙伴的身份、表达口吻与专属工作流，每次对话自动注入。</p>
                      </div>
                    </div>

                    <textarea
                      className="nf-soul-editor"
                      rows={10}
                      value={form.soul}
                      placeholder="# 身份&#10;写下该伙伴的定位、工作方法、输出规范与禁忌…"
                      onChange={e => setForm(f => ({ ...f, soul: e.target.value }))}
                    />

                    <div>
                      <button
                        type="button"
                        className="nf-disclosure-btn"
                        onClick={() => setHostRulesOpen(v => !v)}
                      >
                        {hostRulesOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                        <span>查看 Susie 宿主底层默认准则（4 条始终生效）</span>
                      </button>
                      {hostRulesOpen && (
                        <div className="nf-host-rules-card" style={{ marginTop: 8 }}>
                          {HOST_INVARIANTS.map(rule => (
                            <div key={rule.title} className="nf-host-rule-item">
                              <span className="nf-host-rule-dot" />
                              <div>
                                <strong style={{ fontWeight: 600 }}>{rule.title}：</strong>
                                <span style={{ color: 'var(--muted)' }}>{rule.desc}</span>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            )}
          </>
        )}
      </section>

      {/* Dedicated Ceremonial "新建伙伴" Radix Modal Dialog (Preserving Full 32-Character Avatar Library!) */}
      <Dialog.Root open={createOpen} onOpenChange={setCreateOpen}>
        <Dialog.Portal>
          <Dialog.Overlay className="nf-radix-backdrop" />
          <Dialog.Content className="nf-radix-dialog nf-settings-dialog nf-partner-editor-dialog">
            <div className="nf-sd-head">
              <div className="nf-sd-title-wrap">
                <span className="nf-partner-mgmt-avatar sm is-full">
                  <PartnerAvatar
                    avatar={createForm.avatarMode === 'image' && createForm.avatarImageData ? createForm.avatarImageData : createForm.avatarCharId}
                    name={createForm.name || '伙'}
                    size={34}
                    interactive={false}
                  />
                </span>
                <div>
                  <Dialog.Title className="nf-sd-title">新建常驻伙伴</Dialog.Title>
                  <div className="nf-sd-sub">选一个角色模板或从空白起步，保存后将立即出现在左侧伙伴切换栏</div>
                </div>
              </div>
              <Dialog.Close asChild>
                <button type="button" className="nf-sd-close" aria-label="关闭"><X size={16} /></button>
              </Dialog.Close>
            </div>

            <div className="nf-sd-body">
              {/* Quick Role Template Pills */}
              <div className="nf-partner-tpl-wrap">
                <span className="nf-partner-field-label">快速角色模板</span>
                <div className="nf-partner-tpl-row">
                  {PARTNER_TEMPLATES.map(tpl => (
                    <button
                      key={tpl.id}
                      type="button"
                      className={'nf-partner-tpl-pill' + (createTplId === tpl.id ? ' active' : '')}
                      onClick={() => applyCreateTemplate(tpl)}
                    >
                      {tpl.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Full Original 32-Character & Image Avatar Picker (from SettingsPartnersTab) */}
              <div className="nf-partner-avatar-picker">
                <div className="nf-av-picker-head">
                  <span className="nf-partner-field-label">伙伴头像（内置 {CHARACTER_AVATARS.length} 款角色）</span>
                  <SegmentedControl
                    ariaLabel="选择头像模式"
                    value={createForm.avatarMode === 'image' ? 'image' : 'character'}
                    onChange={(nextMode: string) => setCreateForm(f => ({ ...f, avatarMode: nextMode === 'image' ? 'image' : 'character' }))}
                    options={[['character', '角色头像'], ['image', '上传图片']] as any}
                  />
                </div>

                <div className="nf-av-picker-card">
                  <div className="nf-av-preview-col">
                    <span className="nf-av-live-preview is-full">
                      <PartnerAvatar
                        avatar={createForm.avatarMode === 'image' && createForm.avatarImageData ? createForm.avatarImageData : createForm.avatarCharId}
                        name={createForm.name || '伙'}
                        size={54}
                        interactive={false}
                      />
                    </span>
                    <small>实时预览</small>
                  </div>

                  <div className="nf-av-controls-col">
                    {createForm.avatarMode !== 'image' ? (
                      <div className="nf-av-char-grid" role="radiogroup" aria-label="选择角色头像">
                        {CHARACTER_AVATARS.map((ch: any) => {
                          const selected = createForm.avatarMode !== 'image' && createForm.avatarCharId === ch.id
                          return (
                            <button
                              key={ch.id}
                              type="button"
                              role="radio"
                              aria-checked={selected}
                              title={`${ch.label}（默认名：${ch.name}）`}
                              className={'nf-av-char-btn' + (selected ? ' active' : '')}
                              onClick={() => {
                                setCreateForm(f => {
                                  const cur = f.name.trim()
                                  const canFill = !cur || DEFAULT_CHARACTER_NAMES.has(cur) || PARTNER_TEMPLATES.some(t => t.defaultName === cur)
                                  return {
                                    ...f,
                                    avatarMode: 'character',
                                    avatarCharId: ch.id,
                                    ...(canFill ? { name: ch.name } : {}),
                                  }
                                })
                              }}
                            >
                              <PartnerAvatar avatar={ch.id} name={ch.name} size={34} interactive={false} />
                              <span>{ch.label}</span>
                            </button>
                          )
                        })}
                      </div>
                    ) : (
                      <div className="nf-av-upload-box">
                        <input
                          ref={createFileRef}
                          type="file"
                          accept="image/*"
                          hidden
                          onChange={async e => {
                            const file = e.target.files?.[0]; e.target.value = ''
                            if (!file) return
                            try {
                              const url = await resizeAvatarFile(file)
                              setCreateForm(f => ({ ...f, avatarMode: 'image', avatarImageData: url }))
                            } catch (err: any) { toast(err?.message || '处理图片失败') }
                          }}
                        />
                        <div className="nf-av-upload-acts">
                          <button type="button" className="nf-btn-soft" onClick={() => createFileRef.current?.click()}>
                            <Upload size={13} />
                            <span>{createForm.avatarImageData ? '更换图片…' : '选择本地图片…'}</span>
                          </button>
                          {createForm.avatarImageData && (
                            <button
                              type="button"
                              className="nf-btn-soft danger"
                              onClick={() => setCreateForm(f => ({ ...f, avatarImageData: '', avatarMode: 'character' }))}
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
                  <span>伙伴名称 *</span>
                  <input
                    autoFocus
                    value={createForm.name}
                    placeholder="例如：小李 / 资料员"
                    onChange={e => setCreateForm(f => ({ ...f, name: e.target.value }))}
                  />
                </label>
                <label>
                  <span>职责定位</span>
                  <input
                    value={createForm.role}
                    placeholder="例如：日常选题搭档"
                    onChange={e => setCreateForm(f => ({ ...f, role: e.target.value }))}
                  />
                </label>
              </div>

              <div className="nf-skill-form-grid">
                <label>
                  <span>默认执行引擎</span>
                  <select
                    value={createForm.engineId}
                    onChange={e => setCreateForm(f => ({ ...f, engineId: e.target.value }))}
                  >
                    {ENGINE_OPTIONS.map(o => <option key={o.id} value={o.id}>{o.label}</option>)}
                  </select>
                </label>
                <label>
                  <span>角色权限模板</span>
                  <select
                    value={createForm.rolePolicy}
                    onChange={e => setCreateForm(f => ({ ...f, rolePolicy: e.target.value }))}
                  >
                    {ROLE_POLICY_OPTIONS.filter(o => o.id !== 'coordinator').map(o => (
                      <option key={o.id} value={o.id}>{o.label}</option>
                    ))}
                  </select>
                </label>
              </div>

              <div className="nf-partner-tpl-wrap" style={{ marginTop: 4 }}>
                <span className="nf-partner-field-label">为该伙伴装配权限与工具</span>
                <div className="nf-list-card" style={{ marginTop: 6 }}>
                  {PARTNER_CAPABILITY_CATEGORIES.map(cat => {
                    const catItems = PARTNER_CAPABILITY_GROUPS.filter(g => g.category === cat)
                    return (
                      <React.Fragment key={cat}>
                        <div
                          style={{
                            padding: '6px 12px 3px',
                            fontSize: 10.5,
                            fontWeight: 500,
                            color: 'var(--faint)',
                            background: 'color-mix(in srgb, var(--bg-subtle) 55%, transparent)',
                            borderTop: '1px solid var(--line-soft)',
                          }}
                        >
                          {cat}
                        </div>
                        {catItems.map(g => {
                          const enabled = isPartnerGroupEnabled(createForm.disabledToolGroups, g.id)
                          return (
                            <div key={g.id} className="nf-list-row is-compact" style={{ padding: '7px 12px' }}>
                              <div className="nf-list-body">
                                <div className="nf-list-title-line">
                                  <span className="nf-list-title" style={{ fontSize: 12.5 }}>{g.label}</span>
                                  {g.safetyBadge && <span className="nf-list-badge">{g.safetyBadge}</span>}
                                </div>
                                <span className="nf-list-desc" style={{ fontSize: 11.5 }}>{g.hint}</span>
                              </div>
                              <Toggle
                                checked={enabled}
                                label={g.label}
                                onChange={(v: boolean) => toggleCreateToolGroup(g.id, v)}
                              />
                            </div>
                          )
                        })}
                      </React.Fragment>
                    )
                  })}
                </div>
              </div>

              <label className="nf-skill-field">
                <span>灵魂设定（AGENTS.md，可选）</span>
                <textarea
                  rows={5}
                  value={createForm.soul}
                  placeholder="写几句你希望它遵循的风格、流程或边界…"
                  onChange={e => setCreateForm(f => ({ ...f, soul: e.target.value }))}
                />
              </label>
            </div>

            <div className="nf-sd-foot">
              <div className="nf-sd-foot-left" />
              <div className="nf-sd-foot-right">
                <button type="button" className="nf-btn-soft" onClick={() => setCreateOpen(false)}>取消</button>
                <button
                  type="button"
                  className="nf-btn-pill-primary"
                  disabled={creating || !createForm.name.trim()}
                  onClick={handleCreatePartner}
                >
                  {creating ? '创建中…' : '创建伙伴'}
                </button>
              </div>
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </div>
  )
}
