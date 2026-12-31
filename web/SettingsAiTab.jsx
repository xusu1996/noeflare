import React, { useEffect, useMemo, useState } from 'react'
import * as Dialog from '@radix-ui/react-dialog'
import {
  Check, ChevronDown, ChevronRight, Plus, Pencil, Trash2,
  Search, RefreshCw, X, Shield, Cpu, Globe, Plug, Zap,
} from 'lucide-react'
import { desk as d } from './services/desk.js'
import { noe } from './hearth.js'
import { keychainLabel } from './platform.js'
import { dialog, toast } from './ui.js'
import { SegmentedControl, UnderlineTabs } from './Primitives.jsx'
import { MotionCollapse } from './motion.js'
import { Toggle, formatCtxLabel } from './SettingsExtensions.jsx'

const PROVIDER_PRESETS = [
  {
    key: 'ollama',
    label: 'Ollama',
    slug: 'ollama',
    baseURL: 'http://127.0.0.1:11434/v1',
    modelsText: 'qwen3:32b, deepseek-r1:32b',
    contextWindow: 131072,
    requiresKey: false,
  },
  {
    key: 'vllm',
    label: 'vLLM 本地服务',
    slug: 'vllm',
    baseURL: 'http://127.0.0.1:8000/v1',
    modelsText: 'Qwen/Qwen3-32B',
    contextWindow: 65536,
    requiresKey: false,
  },
  {
    key: 'openrouter',
    label: 'OpenRouter',
    slug: 'openrouter',
    baseURL: 'https://openrouter.ai/api/v1',
    modelsText: 'anthropic/claude-sonnet-4, google/gemini-2.5-pro',
    contextWindow: 262144,
    requiresKey: true,
  },
  {
    key: 'siliconflow',
    label: 'SiliconFlow 硅基流动',
    slug: 'siliconflow',
    baseURL: 'https://api.siliconflow.cn/v1',
    modelsText: 'deepseek-ai/DeepSeek-V3, Qwen/Qwen3-32B',
    contextWindow: 131072,
    requiresKey: true,
  },
  {
    key: 'lmstudio',
    label: 'LM Studio',
    slug: 'lmstudio',
    baseURL: 'http://127.0.0.1:1234/v1',
    modelsText: 'qwen3-32b',
    contextWindow: 32768,
    requiresKey: false,
  },
]

const CTX_OPTIONS = [
  [32768, '32K (32,768)'],
  [65536, '64K (65,536)'],
  [131072, '128K (131,072)'],
  [262144, '256K (262,144)'],
  [524288, '512K (524,288)'],
  [1048576, '1M (1,048,576)'],
]

const SPECIALIST_ROLES = [
  { id: 'researcher', name: '调研与采集', desc: '只读检索 · 临时目录隔离 · 禁改文稿' },
  { id: 'logic-critic', name: '逻辑与引文核查', desc: '严格只读核查与批注 · 禁代写正文' },
  { id: 'creator', name: '多形态衍生与视觉', desc: '衍生子页与视觉素材 · 禁篡改母本' },
  { id: 'publisher', name: '多平台界面分发', desc: '跨选题串行排队 · 禁自动点击发布' },
]

function encodeSubagentRoute(route) {
  if (!route || (!route.provider && !route.model)) return ''
  return `${route.provider || ''}::${route.model || ''}`
}

function decodeSubagentRoute(val) {
  const raw = String(val || '').trim()
  if (!raw) return null
  const sep = raw.indexOf('::')
  if (sep < 0) return { model: raw }
  const p = raw.slice(0, sep).trim()
  const m = raw.slice(sep + 2).trim()
  if (!p && !m) return null
  return { ...(p ? { provider: p } : {}), ...(m ? { model: m } : {}) }
}

const AI_TAB_STYLES = `
.nf-ai-top-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 10px 14px;
  border-radius: 12px;
  background: var(--panel);
  border: 1px solid var(--line-soft);
}
.nf-ai-top-meta {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}
.nf-ai-top-meta strong { font-size: 13px; font-weight: 500; color: var(--ink); }
.nf-ai-top-meta span { font-size: 12px; color: var(--muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }

.nf-ai-shell {
  display: grid;
  grid-template-columns: 188px minmax(0, 1fr);
  gap: 14px;
  align-items: start;
}
@media (max-width: 780px) {
  .nf-ai-shell { grid-template-columns: 1fr; }
}

.nf-ai-sidebar {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 8px;
  border-radius: 14px;
  background: var(--panel);
  border: 1px solid var(--line-soft);
  box-shadow: 0 1px 2px rgba(20, 22, 32, 0.025);
}
.nf-ai-side-label {
  padding: 4px 8px 3px;
  font-size: 11px;
  font-weight: 500;
  color: var(--faint);
  letter-spacing: 0.02em;
}
.nf-ai-prov-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  width: 100%;
  padding: 8px 10px;
  border-radius: 9px;
  text-align: left;
  color: var(--muted);
  background: transparent;
  transition: background-color var(--dur-fast), color var(--dur-fast);
}
.nf-ai-prov-item:hover { background: var(--paper); color: var(--ink); }
.nf-ai-prov-item.is-active {
  background: color-mix(in srgb, var(--point-soft) 55%, var(--panel));
  color: var(--ink);
  font-weight: 500;
}
.nf-ai-prov-item-left {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  flex: 1;
}
.nf-ai-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  flex: none;
  background: var(--line);
}
.nf-ai-dot.is-ok { background: #1a7f4e; }
.nf-ai-dot.is-warn { background: #c2820a; }
.nf-ai-dot.is-off { background: var(--line); }
.nf-ai-prov-name {
  font-size: 12.5px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.nf-ai-prov-count {
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  padding: 1px 6px;
  border-radius: 99px;
  background: var(--pale);
  color: var(--muted);
  flex: none;
}
.nf-ai-prov-item.is-active .nf-ai-prov-count {
  background: var(--panel);
  color: var(--ink);
}
.nf-ai-add-btn {
  margin-top: 4px;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  height: 32px;
  padding: 0 10px;
  border-radius: 9px;
  border: 1px dashed var(--line);
  background: transparent;
  color: var(--muted);
  font-size: 12.5px;
  transition: border-color var(--dur-fast), color var(--dur-fast), background-color var(--dur-fast);
}
.nf-ai-add-btn:hover {
  border-color: var(--point);
  color: var(--point);
  background: color-mix(in srgb, var(--point-soft) 35%, transparent);
}

.nf-ai-detail {
  display: flex;
  flex-direction: column;
  gap: 12px;
  min-width: 0;
}
.nf-ai-head-card {
  display: flex;
  flex-direction: column;
  gap: 0;
}
.nf-ai-head-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 14px 18px;
}
.nf-ai-head-left {
  display: flex;
  align-items: center;
  gap: 11px;
  min-width: 0;
  flex: 1;
}
.nf-ai-head-icon {
  width: 34px;
  height: 34px;
  border-radius: 10px;
  display: grid;
  place-items: center;
  background: var(--pale);
  color: var(--ink);
  flex: none;
}
.nf-ai-head-title-wrap { min-width: 0; flex: 1; }
.nf-ai-head-title {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.nf-ai-head-title strong {
  font-size: 14.5px;
  font-weight: 600;
  color: var(--ink);
}
.nf-ai-head-sub {
  font-size: 12px;
  color: var(--muted);
  margin-top: 2px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.nf-ai-head-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex: none;
}

.nf-ai-cred-row {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 12px 18px;
  border-top: 1px solid var(--line-soft);
  flex-wrap: wrap;
}
.nf-ai-cred-info {
  display: flex;
  flex-direction: column;
  gap: 2px;
  flex: 1;
  min-width: 180px;
}
.nf-ai-url {
  font-family: var(--font-mono);
  font-size: 12px;
  color: var(--ink);
  word-break: break-all;
}
.nf-ai-inline-grid {
  display: grid;
  grid-template-columns: minmax(0, 1.5fr) minmax(0, 0.7fr);
  gap: 10px;
  width: 100%;
}
@media (max-width: 640px) {
  .nf-ai-inline-grid { grid-template-columns: 1fr; }
}
.nf-ai-field {
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 11.5px;
  color: var(--muted);
  width: 100%;
}
.nf-ai-field input,
.nf-ai-field select,
.nf-ai-field textarea {
  border: 1px solid var(--line);
  border-radius: 8px;
  padding: 6px 9px;
  background: var(--paper);
  font-size: 12.5px;
  color: var(--ink);
  font-family: inherit;
  outline: 0;
}
.nf-ai-field input:focus,
.nf-ai-field select:focus {
  border-color: var(--point);
}

.nf-ai-models-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 11px 16px;
  border-bottom: 1px solid var(--line-soft);
}
.nf-ai-models-title {
  display: flex;
  align-items: center;
  gap: 7px;
  font-size: 13px;
  font-weight: 500;
  color: var(--ink);
}
.nf-ai-models-title small {
  font-size: 11.5px;
  font-weight: 400;
  color: var(--muted);
}
.nf-ai-search {
  display: flex;
  align-items: center;
  gap: 6px;
  height: 28px;
  width: 180px;
  padding: 0 9px;
  border-radius: 8px;
  background: var(--paper);
  border: 1px solid var(--line-soft);
  color: var(--faint);
}
.nf-ai-search input {
  flex: 1;
  min-width: 0;
  border: 0 !important;
  padding: 0 !important;
  background: transparent !important;
  font-size: 12px;
  color: var(--ink);
  outline: 0;
}

.nf-ai-model-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 11px 16px;
  transition: background-color var(--dur-fast);
}
.nf-ai-model-row + .nf-ai-model-row {
  border-top: 1px solid var(--line-soft);
}
.nf-ai-model-row:hover { background: var(--paper); }
.nf-ai-model-row.is-default {
  background: color-mix(in srgb, var(--point-soft) 36%, var(--panel));
}
.nf-ai-model-row.is-hidden { opacity: 0.62; }
.nf-ai-model-meta {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
  flex: 1;
}
.nf-ai-model-name-line {
  display: flex;
  align-items: center;
  gap: 7px;
  flex-wrap: wrap;
}
.nf-ai-model-name {
  font-size: 13px;
  font-weight: 500;
  color: var(--ink);
}
.nf-ai-model-id {
  font-size: 11.5px;
  color: var(--muted);
  font-family: var(--font-mono);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.nf-ai-model-right {
  display: flex;
  align-items: center;
  gap: 10px;
  flex: none;
}
.nf-ai-default-tag {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 24px;
  padding: 0 8px;
  border-radius: 6px;
  font-size: 11.5px;
  font-weight: 500;
  background: var(--point-soft);
  color: var(--point);
}
.nf-ai-set-default {
  height: 24px;
  padding: 0 8px;
  border-radius: 6px;
  font-size: 11.5px;
  color: var(--muted);
  background: var(--pale);
  transition: background-color var(--dur-fast), color var(--dur-fast);
}
.nf-ai-set-default:hover {
  background: var(--line);
  color: var(--ink);
}
.nf-ai-empty-models {
  padding: 26px 18px;
  text-align: center;
  font-size: 12.5px;
  color: var(--muted);
}

.nf-ai-presets {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-bottom: 4px;
}
.nf-ai-preset-chip {
  height: 26px;
  padding: 0 10px;
  border-radius: 99px;
  border: 1px solid var(--line);
  background: var(--paper);
  color: var(--muted);
  font-size: 12px;
  transition: all var(--dur-fast);
}
.nf-ai-preset-chip:hover {
  border-color: var(--point);
  color: var(--point);
  background: var(--point-soft);
}
.nf-ai-id-preview {
  font-family: var(--font-mono);
  font-size: 11.5px;
  color: var(--muted);
  padding: 2px 6px;
  border-radius: 5px;
  background: var(--pale);
}
`

function slugifyProvider(raw) {
  const clean = String(raw || '')
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32)
  return clean || 'openai'
}

function generateCustomProviderId(baseSlug, existingIds) {
  const slug = slugifyProvider(baseSlug)
  let candidate = slug === 'custom' ? 'custom' : `custom:${slug}`
  if (!existingIds.has(candidate)) return candidate
  let idx = 2
  while (existingIds.has(`custom:${slug}-${idx}`)) idx++
  return `custom:${slug}-${idx}`
}

function parseModelsText(text) {
  return [...new Set(String(text || '').split(/[,\n]/).map(s => s.trim()).filter(Boolean))]
}

function providerIcon(id) {
  if (id === 'magpie') return Zap
  if (id === 'deepseek') return Cpu
  if (id === 'gemini') return Globe
  return Plug
}

function builtinShortName(id, fallback) {
  if (id === 'magpie') return 'Magpie 本地网关'
  if (id === 'deepseek') return 'DeepSeek 官方'
  if (id === 'gemini') return 'Google Gemini 官方'
  return fallback || id
}

function builtinSubtitle(id) {
  if (id === 'magpie') return '本机统一网关 · 自动同步 DeepSeek 与 Gemini 全系模型'
  if (id === 'deepseek') return 'api.deepseek.com · 官方 API 直连备用通道'
  if (id === 'gemini') return 'generativelanguage.googleapis.com · 官方 OpenAI 兼容接口'
  return '自定义 OpenAI 兼容接口'
}

export function SettingsAiTab({
  magpieInfo,
  reasoningEffort, setReasoningEffort,
  activeProfile, setActiveProfile,
  autoCompactTokens, setAutoCompactTokens,
  providerCatalog, setProviderCatalog,
  provider, setProvider,
  model, setModel,
  keyStatuses, setKeyStatuses,
  setCustomProv,
  patchKernel,
  usage, monthKey, monthUsage,
}) {
  const [subTab, setSubTab] = useState('channels')
  const [compactOpen, setCompactOpen] = useState(false)
  const [advancedOpen, setAdvancedOpen] = useState(false)
  const [policy, setPolicy] = useState(() => noe.settings?.policy || 'draft')
  const [maxConcurrent, setMaxConcurrent] = useState(() => Number(noe.settings?.maxConcurrentLlm) || 6)
  const [subagentRoutes, setSubagentRoutes] = useState(() => noe.settings?.subagentRoutes || {})
  const [selectedId, setSelectedId] = useState(() => provider || 'magpie')
  const [modelQuery, setModelQuery] = useState('')
  const [localMagpie, setLocalMagpie] = useState(magpieInfo || { available: false, message: '检查中…', registered: [] })
  const [refreshingMagpie, setRefreshingMagpie] = useState(false)

  const [hiddenModels, setHiddenModels] = useState([])
  const [disabledProviders, setDisabledProviders] = useState([])
  const [customProviders, setCustomProviders] = useState([])
  const [localKeyStatuses, setLocalKeyStatuses] = useState(() => ({
    deepseek: !!keyStatuses?.deepseek,
    gemini: !!keyStatuses?.gemini,
    custom: !!keyStatuses?.custom,
  }))
  const [detailKeyInput, setDetailKeyInput] = useState('')
  const [testingKey, setTestingKey] = useState(false)
  const [savingCustom, setSavingCustom] = useState(false)
  const [customDraft, setCustomDraft] = useState(null)
  const [modal, setModal] = useState(null)

  useEffect(() => {
    if (magpieInfo) setLocalMagpie(magpieInfo)
  }, [magpieInfo])

  useEffect(() => {
    if (keyStatuses) {
      setLocalKeyStatuses(prev => ({ ...prev, ...keyStatuses }))
    }
  }, [keyStatuses])

  const fetchKeyStatuses = async customList => {
    const ids = [
      'deepseek',
      'gemini',
      'custom',
      ...(Array.isArray(customList) ? customList.map(cp => cp.id) : []),
    ]
    const unique = [...new Set(ids.filter(Boolean))]
    try {
      const res = await d.call('aiStatus', { provider: 'deepseek', providers: unique })
      const merged = {}
      if (res?.statuses && typeof res.statuses === 'object') {
        Object.assign(merged, res.statuses)
      }
      for (const id of unique) {
        if (id in merged) continue
        try {
          const single = await d.call('aiStatus', { provider: id })
          merged[id] = !!single?.configured
        } catch {
          merged[id] = false
        }
      }
      setLocalKeyStatuses(prev => ({ ...prev, ...merged }))
      if (setKeyStatuses) {
        setKeyStatuses(prev => ({
          ...prev,
          deepseek: !!merged.deepseek,
          gemini: !!merged.gemini,
          custom: !!merged.custom,
        }))
      }
    } catch {}
  }

  const syncFromKernel = async () => {
    if (!noe.connected) return null
    try {
      const res = await noe.request('llm.providers')
      if (!res) return null
      const s = res.settings || {}
      if (Array.isArray(res.providers)) setProviderCatalog?.(res.providers)
      if (res.activeProfile) setActiveProfile?.(res.activeProfile)
      setHiddenModels(Array.isArray(s.hiddenModels) ? s.hiddenModels : [])
      setDisabledProviders(Array.isArray(s.disabledProviders) ? s.disabledProviders : [])
      if (s.policy) setPolicy(s.policy)
      if (s.maxConcurrentLlm != null) setMaxConcurrent(Number(s.maxConcurrentLlm) || 6)
      if (s.subagentRoutes && typeof s.subagentRoutes === 'object') setSubagentRoutes(s.subagentRoutes)
      const cps = Array.isArray(s.customProviders) ? s.customProviders : []
      setCustomProviders(cps)
      const primary = cps.find(x => x.id === 'custom')
      if (primary && setCustomProv) {
        setCustomProv({
          enabled: !!primary.enabled,
          label: primary.label || '自定义兼容通道',
          baseURL: primary.baseURL || 'http://127.0.0.1:11434/v1',
          modelsText: Array.isArray(primary.models) ? primary.models.join(', ') : '',
          contextWindow: Number(primary.contextWindow) || 131072,
          requiresKey: !!primary.requiresKey,
        })
      }
      await fetchKeyStatuses(cps)
      return res
    } catch {
      return null
    }
  }

  useEffect(() => {
    syncFromKernel()
  }, [])

  const applyKernelPatch = async patch => {
    if (patchKernel) {
      await patchKernel(patch)
    } else if (noe.connected) {
      noe.settings = await noe.request('settings.update', patch)
      window.dispatchEvent(new Event('noe-settings'))
    }
    return syncFromKernel()
  }

  const refreshMagpie = async () => {
    if (!noe.connected || refreshingMagpie) return
    setRefreshingMagpie(true)
    try {
      const st = await noe.request('llm.magpieStatus')
      setLocalMagpie(st || { available: false, message: '未检测到本机 Magpie 网关', registered: [] })
      await syncFromKernel()
      toast(st?.available ? `已连接 Magpie · 共 ${st.registered?.length || 0} 个模型` : '未检测到本机 Magpie 网关')
    } catch (e) {
      toast(e?.message || '刷新 Magpie 状态失败')
    } finally {
      setRefreshingMagpie(false)
    }
  }

  const disabledSet = useMemo(() => new Set(disabledProviders), [disabledProviders])
  const hiddenSet = useMemo(() => new Set(hiddenModels), [hiddenModels])

  const providerList = useMemo(() => {
    const liveMap = new Map((providerCatalog || []).map(p => [p.id, p]))
    const rows = []

    const pushBuiltin = id => {
      const live = liveMap.get(id)
      const profiles = Array.isArray(live?.modelProfiles) && live.modelProfiles.length
        ? live.modelProfiles
        : (live?.models || []).map(mId => ({ id: mId, label: mId, contextWindow: 1_048_576, note: '' }))
      rows.push({
        id,
        kind: id === 'magpie' ? 'gateway' : 'direct',
        name: builtinShortName(id, live?.label),
        label: live?.label || builtinShortName(id),
        subtitle: builtinSubtitle(id),
        models: profiles,
        requiresKey: id === 'deepseek' || id === 'gemini',
        baseURL: id === 'magpie'
          ? 'http://127.0.0.1:3425/v1'
          : id === 'deepseek'
            ? 'https://api.deepseek.com'
            : 'https://generativelanguage.googleapis.com/v1beta/openai',
        enabled: !disabledSet.has(id),
      })
    }

    pushBuiltin('magpie')
    pushBuiltin('deepseek')
    pushBuiltin('gemini')

    for (const cp of customProviders) {
      const live = liveMap.get(cp.id)
      const cpModels = Array.isArray(cp.models) && cp.models.length
        ? cp.models
        : (live?.models || [])
      const liveProfMap = new Map((live?.modelProfiles || []).map(mp => [mp.id, mp]))
      const profiles = cpModels.map(mId => {
        const hit = liveProfMap.get(mId)
        return hit || {
          id: mId,
          label: mId,
          contextWindow: Number(cp.contextWindow) || 131072,
          note: cp.label,
        }
      })
      rows.push({
        id: cp.id,
        kind: 'custom',
        name: cp.label || cp.id,
        label: cp.label || cp.id,
        subtitle: cp.baseURL || '未配置 Base URL',
        models: profiles,
        requiresKey: !!cp.requiresKey,
        baseURL: cp.baseURL || '',
        contextWindow: Number(cp.contextWindow) || 131072,
        enabled: !!cp.enabled && !disabledSet.has(cp.id),
        rawCustom: cp,
      })
    }

    return rows
  }, [providerCatalog, customProviders, disabledSet])

  useEffect(() => {
    if (!providerList.some(p => p.id === selectedId)) {
      setSelectedId(providerList[0]?.id || 'magpie')
    }
  }, [providerList, selectedId])

  const selectedProvider = providerList.find(p => p.id === selectedId) || providerList[0] || null

  useEffect(() => {
    setDetailKeyInput('')
    setModelQuery('')
    if (selectedProvider?.kind === 'custom' && selectedProvider.rawCustom) {
      const cp = selectedProvider.rawCustom
      setCustomDraft({
        id: cp.id,
        label: cp.label || '',
        baseURL: cp.baseURL || '',
        modelsText: (cp.models || []).join(', '),
        contextWindow: Number(cp.contextWindow) || 131072,
        requiresKey: !!cp.requiresKey,
      })
    } else {
      setCustomDraft(null)
    }
  }, [selectedProvider?.id, selectedProvider?.rawCustom?.baseURL, selectedProvider?.rawCustom?.label, selectedProvider?.rawCustom?.contextWindow, selectedProvider?.rawCustom?.requiresKey, (selectedProvider?.rawCustom?.models || []).join(',')])

  const getProviderStatus = p => {
    if (!p) return { dot: 'is-off', text: '未启用', ok: false }
    if (!p.enabled) return { dot: 'is-off', text: '已停用', ok: false }
    if (p.kind === 'gateway') {
      return localMagpie.available
        ? { dot: 'is-ok', text: '已连接', ok: true }
        : { dot: 'is-warn', text: '未连接', ok: false }
    }
    if (p.kind === 'direct') {
      return localKeyStatuses[p.id]
        ? { dot: 'is-ok', text: '已配密钥', ok: true }
        : { dot: 'is-warn', text: '未配密钥', ok: false }
    }
    if (!p.baseURL) return { dot: 'is-warn', text: '缺地址', ok: false }
    if (p.requiresKey) {
      return localKeyStatuses[p.id]
        ? { dot: 'is-ok', text: '已启用 · 已配密钥', ok: true }
        : { dot: 'is-warn', text: '未配密钥', ok: false }
    }
    return { dot: 'is-ok', text: '已启用 · 免密', ok: true }
  }

  const countVisibleModels = p => {
    if (!p?.enabled) return 0
    return p.models.filter(m => !hiddenSet.has(`${p.id}:${m.id}`)).length
  }

  const toggleProviderEnabled = async (p, nextEnabled) => {
    const nextDisabled = new Set(disabledProviders)
    if (nextEnabled) nextDisabled.delete(p.id)
    else nextDisabled.add(p.id)

    if (p.kind === 'custom') {
      const nextCustom = customProviders.map(cp => (cp.id === p.id ? { ...cp, enabled: nextEnabled } : cp))
      setCustomProviders(nextCustom)
      setDisabledProviders([...nextDisabled])
      await applyKernelPatch({
        disabledProviders: [...nextDisabled],
        customProviders: nextCustom,
      })
    } else {
      setDisabledProviders([...nextDisabled])
      await applyKernelPatch({ disabledProviders: [...nextDisabled] })
    }
    toast(`${nextEnabled ? '已启用' : '已停用'} ${p.name}`)
  }

  const toggleModelVisible = async (provId, modelId, nextVisible) => {
    const key = `${provId}:${modelId}`
    const nextSet = new Set(hiddenModels)
    if (nextVisible) nextSet.delete(key)
    else nextSet.add(key)
    const nextList = [...nextSet]
    setHiddenModels(nextList)
    await applyKernelPatch({ hiddenModels: nextList })
  }

  const setDefaultModel = async (p, m) => {
    const nextHidden = hiddenModels.filter(k => k !== `${p.id}:${m.id}`)
    const nextDisabled = disabledProviders.filter(id => id !== p.id)
    const patch = { provider: p.id, model: m.id }
    if (nextHidden.length !== hiddenModels.length) {
      setHiddenModels(nextHidden)
      patch.hiddenModels = nextHidden
    }
    if (nextDisabled.length !== disabledProviders.length) {
      setDisabledProviders(nextDisabled)
      patch.disabledProviders = nextDisabled
    }
    if (p.kind === 'custom' && !p.rawCustom?.enabled) {
      const nextCustom = customProviders.map(cp => (cp.id === p.id ? { ...cp, enabled: true } : cp))
      setCustomProviders(nextCustom)
      patch.customProviders = nextCustom
    }
    setProvider?.(p.id)
    setModel?.(m.id)
    setActiveProfile?.({ contextWindow: m.contextWindow || 1_048_576 })
    await applyKernelPatch(patch)
    const missingKey = p.requiresKey && !localKeyStatuses[p.id]
    toast(`默认模型已切换为 ${m.label || m.id} (${formatCtxLabel(m.contextWindow)})${missingKey ? ' · 请配置 API 密钥' : ''}`)
  }

  const saveProviderKey = async provId => {
    const val = detailKeyInput.trim()
    if (!val) return
    try {
      await d.call('aiSaveKey', { provider: provId, key: val })
      setLocalKeyStatuses(s => ({ ...s, [provId]: true }))
      if (setKeyStatuses && (provId === 'deepseek' || provId === 'gemini' || provId === 'custom')) {
        setKeyStatuses(s => ({ ...s, [provId]: true }))
      }
      setDetailKeyInput('')
      window.dispatchEvent(new Event('ai-key-changed'))
      toast(`已加密保存 ${selectedProvider?.name || provId} API 密钥`)
    } catch (e) {
      toast(e?.message || '保存密钥失败')
    }
  }

  const testProviderConnection = async p => {
    if (testingKey || !p) return
    setTestingKey(true)
    try {
      await d.call('aiTest', {
        provider: p.id,
        ...(p.kind === 'custom' ? { baseURL: customDraft?.baseURL ?? p.baseURL, requiresKey: !!(customDraft?.requiresKey ?? p.requiresKey) } : {}),
      })
      toast(`${p.name} 接口连通正常`)
    } catch (e) {
      toast(e?.message || '连接测试失败')
    } finally {
      setTestingKey(false)
    }
  }

  const removeProviderKey = async p => {
    try {
      await d.call('aiRemove', { provider: p.id })
      setLocalKeyStatuses(s => ({ ...s, [p.id]: false }))
      if (setKeyStatuses && (p.id === 'deepseek' || p.id === 'gemini' || p.id === 'custom')) {
        setKeyStatuses(s => ({ ...s, [p.id]: false }))
      }
      window.dispatchEvent(new Event('ai-key-changed'))
      toast(`已断开并移除 ${p.name} 密钥`)
    } catch (e) {
      toast(e?.message || '移除密钥失败')
    }
  }

  const saveInlineCustom = async () => {
    if (!customDraft || savingCustom) return
    const baseURL = String(customDraft.baseURL || '').trim().replace(/\/+$/, '')
    if (!baseURL) { toast('请填写 Base URL（含 /v1）'); return }
    const models = parseModelsText(customDraft.modelsText)
    if (!models.length) { toast('请至少填写一个模型名称'); return }
    setSavingCustom(true)
    try {
      const nextList = customProviders.map(cp => cp.id === customDraft.id ? {
        ...cp,
        label: String(customDraft.label || '').trim() || cp.label,
        baseURL,
        models,
        contextWindow: Number(customDraft.contextWindow) || 131072,
        requiresKey: !!customDraft.requiresKey,
      } : cp)
      setCustomProviders(nextList)
      await applyKernelPatch({ customProviders: nextList })
      toast('已保存自定义供应商配置')
    } catch (e) {
      toast(e?.message || '保存失败')
    } finally {
      setSavingCustom(false)
    }
  }

  const deleteCustomProvider = async p => {
    const confirmed = await dialog(
      `删除「${p.name}」？`,
      '移除该自定义供应商后，相关模型将从对话切换菜单中消失。已保存的本地密钥可按需重新配置。',
      '删除供应商'
    )
    if (!confirmed) return
    const nextList = customProviders.filter(cp => cp.id !== p.id)
    const nextHidden = hiddenModels.filter(k => !k.startsWith(`${p.id}:`))
    const nextDisabled = disabledProviders.filter(id => id !== p.id)
    const patch = {
      customProviders: nextList,
      hiddenModels: nextHidden,
      disabledProviders: nextDisabled,
    }
    if (provider === p.id) {
      patch.provider = 'magpie'
      patch.model = 'deepseek/deepseek-flash'
      setProvider?.('magpie')
      setModel?.('deepseek/deepseek-flash')
    }
    setCustomProviders(nextList)
    setHiddenModels(nextHidden)
    setDisabledProviders(nextDisabled)
    await applyKernelPatch(patch)
    setSelectedId('magpie')
    toast(`已删除 ${p.name}`)
  }

  const openCreateModal = () => {
    setModal({
      mode: 'create',
      slug: '',
      slugTouched: false,
      label: '',
      baseURL: 'http://127.0.0.1:11434/v1',
      modelsText: 'qwen3:32b',
      contextWindow: 131072,
      requiresKey: false,
      enabled: true,
    })
  }

  const openEditModal = p => {
    const cp = p.rawCustom
    if (!cp) return
    setModal({
      mode: 'edit',
      id: cp.id,
      slug: cp.id.startsWith('custom:') ? cp.id.slice('custom:'.length) : cp.id,
      label: cp.label || '',
      baseURL: cp.baseURL || '',
      modelsText: (cp.models || []).join(', '),
      contextWindow: Number(cp.contextWindow) || 131072,
      requiresKey: !!cp.requiresKey,
      enabled: !!cp.enabled,
    })
  }

  const submitModal = async e => {
    e?.preventDefault?.()
    if (!modal) return
    const label = String(modal.label || '').trim()
    const baseURL = String(modal.baseURL || '').trim().replace(/\/+$/, '')
    const models = parseModelsText(modal.modelsText)
    if (!label) { toast('请填写供应商名称'); return }
    if (!baseURL) { toast('请填写 Base URL（含 /v1）'); return }
    if (!models.length) { toast('请至少填写一个模型名称'); return }

    if (modal.mode === 'create') {
      const existingIds = new Set(['magpie', 'deepseek', 'gemini', 'offline', ...customProviders.map(cp => cp.id)])
      const newId = generateCustomProviderId(modal.slug || label, existingIds)
      const item = {
        id: newId,
        enabled: modal.enabled !== false,
        label,
        baseURL,
        models,
        contextWindow: Number(modal.contextWindow) || 131072,
        requiresKey: !!modal.requiresKey,
      }
      const nextList = [...customProviders, item]
      setCustomProviders(nextList)
      await applyKernelPatch({ customProviders: nextList })
      setSelectedId(newId)
      setModal(null)
      toast(`已添加供应商 ${label}${item.requiresKey ? '，请在右侧配置 API 密钥' : ''}`)
    } else {
      const nextList = customProviders.map(cp => cp.id === modal.id ? {
        ...cp,
        label,
        baseURL,
        models,
        contextWindow: Number(modal.contextWindow) || 131072,
        requiresKey: !!modal.requiresKey,
        enabled: modal.enabled !== false,
      } : cp)
      setCustomProviders(nextList)
      await applyKernelPatch({ customProviders: nextList })
      setModal(null)
      toast(`已更新供应商 ${label}`)
    }
  }

  const filteredModels = useMemo(() => {
    if (!selectedProvider) return []
    const q = modelQuery.trim().toLowerCase()
    if (!q) return selectedProvider.models
    return selectedProvider.models.filter(m =>
      String(m.label || '').toLowerCase().includes(q)
      || String(m.id || '').toLowerCase().includes(q)
      || String(m.note || '').toLowerCase().includes(q)
    )
  }, [selectedProvider, modelQuery])

  const selectedStatus = getProviderStatus(selectedProvider)
  const SelectedIcon = selectedProvider ? providerIcon(selectedProvider.id) : Cpu
  const selectedVisibleCount = selectedProvider ? selectedProvider.models.filter(m => !hiddenSet.has(`${selectedProvider.id}:${m.id}`)).length : 0

  const compactLabel = autoCompactTokens === 64000
    ? '64K'
    : autoCompactTokens === 128000
      ? '128K'
      : autoCompactTokens === 512000
        ? '512K'
        : '自适应 (75%)'

  const historyMonths = Object.entries(usage?.months || {})
    .filter(([k]) => k !== monthKey)
    .sort((a, b) => b[0].localeCompare(a[0]))

  const allMonths = [
    [monthKey, monthUsage || { calls: 0, totalTokens: 0, cachedTokens: 0, reasoningTokens: 0 }],
    ...historyMonths,
  ]

  const modalPreviewId = useMemo(() => {
    if (!modal) return ''
    if (modal.mode === 'edit') return modal.id
    const existingIds = new Set(['magpie', 'deepseek', 'gemini', 'offline', ...customProviders.map(cp => cp.id)])
    const base = modal.slugTouched ? (modal.slug || modal.label || 'openai') : (modal.slug || modal.label || 'openai')
    return generateCustomProviderId(base, existingIds)
  }, [modal, customProviders])

  return (
    <>
      <style>{AI_TAB_STYLES}</style>
      <h2 className="nf-sec-title">模型</h2>

      <UnderlineTabs
        ariaLabel="模型供应商视图切换"
        value={subTab}
        onChange={setSubTab}
        tabs={[
          { value: 'channels', label: '模型通道' },
          { value: 'usage', label: '用量统计' },
        ]}
      />

      {subTab === 'channels' && (
        <>
          <div className="nf-ai-top-bar">
            <div className="nf-ai-top-meta">
              <strong>默认思考深度</strong>
              <span>控制推理投入，对话输入框内也可临时切换</span>
            </div>
            <SegmentedControl
              ariaLabel="默认思考深度"
              value={reasoningEffort}
              onChange={k => { setReasoningEffort(k); applyKernelPatch({ reasoningEffort: k }) }}
              options={[['off', '关闭'], ['low', '轻度'], ['medium', '标准'], ['high', '深度']]}
            />
          </div>

          <div className="nf-ai-shell">
            {/* Left Master List */}
            <aside className="nf-ai-sidebar" aria-label="模型供应商列表">
              <div className="nf-ai-side-label">供应商</div>
              {providerList.map(p => {
                const st = getProviderStatus(p)
                const active = selectedProvider?.id === p.id
                const visCount = countVisibleModels(p)
                return (
                  <button
                    key={p.id}
                    type="button"
                    className={'nf-ai-prov-item' + (active ? ' is-active' : '')}
                    aria-current={active ? 'true' : undefined}
                    onClick={() => setSelectedId(p.id)}
                  >
                    <span className="nf-ai-prov-item-left">
                      <span className={'nf-ai-dot ' + st.dot} title={st.text} />
                      <span className="nf-ai-prov-name">{p.name}</span>
                    </span>
                    <span className="nf-ai-prov-count" title="已开启模型数">{visCount}</span>
                  </button>
                )
              })}
              <button
                type="button"
                className="nf-ai-add-btn"
                onClick={openCreateModal}
              >
                <Plus size={14} />
                <span>添加供应商</span>
              </button>
            </aside>

            {/* Right Detail Pane */}
            {selectedProvider && (
              <section className="nf-ai-detail" aria-label={`${selectedProvider.name} 配置详情`}>
                <div className="nf-card nf-ai-head-card">
                  <div className="nf-ai-head-row">
                    <div className="nf-ai-head-left">
                      <div className="nf-ai-head-icon"><SelectedIcon size={17} /></div>
                      <div className="nf-ai-head-title-wrap">
                        <div className="nf-ai-head-title">
                          <strong>{selectedProvider.name}</strong>
                          <span className={'nf-status-dot' + (selectedStatus.ok ? ' ok' : '')}>
                            {selectedStatus.text}
                          </span>
                        </div>
                        <div className="nf-ai-head-sub">{selectedProvider.subtitle}</div>
                      </div>
                    </div>
                    <div className="nf-ai-head-actions">
                      {selectedProvider.kind === 'custom' && (
                        <>
                          <button type="button" className="nf-btn-soft" onClick={() => openEditModal(selectedProvider)}>
                            <Pencil size={12} />编辑
                          </button>
                          <button type="button" className="nf-btn-soft danger" onClick={() => deleteCustomProvider(selectedProvider)}>
                            <Trash2 size={12} />删除
                          </button>
                        </>
                      )}
                      {selectedProvider.kind === 'direct' && localKeyStatuses[selectedProvider.id] && (
                        <button type="button" className="nf-btn-soft danger" onClick={() => removeProviderKey(selectedProvider)}>
                          断开并移除密钥
                        </button>
                      )}
                      <Toggle
                        checked={selectedProvider.enabled}
                        label={`启用 ${selectedProvider.name}`}
                        onChange={v => toggleProviderEnabled(selectedProvider, v)}
                      />
                    </div>
                  </div>

                  {/* Connection / Credentials Area */}
                  {selectedProvider.kind === 'gateway' && (
                    <div className="nf-ai-cred-row">
                      <div className="nf-ai-cred-info">
                        <span className="nf-label">本地网关地址：<span className="nf-ai-url">{selectedProvider.baseURL}</span></span>
                        <span className="nf-desc">
                          {localMagpie.available
                            ? `已自动同步 ${localMagpie.registered?.length || selectedProvider.models.length} 个可用模型`
                            : (localMagpie.message || '未检测到本机 Magpie 网关（127.0.0.1:3425），可启动 Magpie 或切换到官方直连。')}
                        </span>
                      </div>
                      <button type="button" className="nf-btn-soft" disabled={refreshingMagpie} onClick={refreshMagpie}>
                        <RefreshCw size={12} />{refreshingMagpie ? '检测中…' : '刷新状态'}
                      </button>
                    </div>
                  )}

                  {selectedProvider.kind === 'direct' && (
                    <div className="nf-ai-cred-row">
                      <div className="nf-ai-cred-info" style={{ flexBasis: '100%', marginBottom: 2 }}>
                        <span className="nf-label">API 密钥（加密存入 {keychainLabel}）</span>
                        <span className="nf-desc">
                          {localKeyStatuses[selectedProvider.id]
                            ? '当前已配置密钥，可输入新密钥覆盖保存或点击测试连通性。'
                            : `粘贴 ${selectedProvider.name} 的 API Key 后即可在对话模型列表中启用。`}
                        </span>
                      </div>
                      <input
                        type="password"
                        className="nf-input-grow"
                        placeholder={localKeyStatuses[selectedProvider.id] ? '已安全保存，输入新密钥可覆盖…' : `粘贴 ${selectedProvider.name} API Key…`}
                        value={detailKeyInput}
                        onChange={e => setDetailKeyInput(e.target.value)}
                      />
                      <button
                        type="button"
                        className="nf-btn-soft accent"
                        disabled={!detailKeyInput.trim()}
                        onClick={() => saveProviderKey(selectedProvider.id)}
                      >
                        保存密钥
                      </button>
                      {localKeyStatuses[selectedProvider.id] && (
                        <button
                          type="button"
                          className="nf-btn-soft"
                          disabled={testingKey}
                          onClick={() => testProviderConnection(selectedProvider)}
                        >
                          {testingKey ? '测试中…' : '测试连接'}
                        </button>
                      )}
                    </div>
                  )}

                  {selectedProvider.kind === 'custom' && customDraft && (
                    <>
                      <div className="nf-ai-cred-row" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 10 }}>
                        <div className="nf-ai-inline-grid">
                          <label className="nf-ai-field">
                            <span>Base URL（含 /v1）</span>
                            <input
                              value={customDraft.baseURL}
                              onChange={e => setCustomDraft(d => ({ ...d, baseURL: e.target.value }))}
                              placeholder="http://127.0.0.1:11434/v1"
                            />
                          </label>
                          <label className="nf-ai-field">
                            <span>上下文窗口上限</span>
                            <select
                              value={Number(customDraft.contextWindow) || 131072}
                              onChange={e => setCustomDraft(d => ({ ...d, contextWindow: Number(e.target.value) }))}
                            >
                              {CTX_OPTIONS.map(([v, txt]) => <option key={v} value={v}>{txt}</option>)}
                            </select>
                          </label>
                        </div>
                        <label className="nf-ai-field">
                          <span>模型列表（逗号或换行分隔）</span>
                          <input
                            value={customDraft.modelsText}
                            onChange={e => setCustomDraft(d => ({ ...d, modelsText: e.target.value }))}
                            placeholder="qwen3:32b, deepseek-r1:32b"
                          />
                        </label>
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
                          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, color: 'var(--muted)' }}>
                            <input
                              type="checkbox"
                              checked={!!customDraft.requiresKey}
                              onChange={e => setCustomDraft(d => ({ ...d, requiresKey: e.target.checked }))}
                            />
                            <span>需要 API 密钥（<span className="nf-ai-id-preview">{selectedProvider.id}</span>）</span>
                          </label>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                            <button
                              type="button"
                              className="nf-btn-soft"
                              disabled={testingKey}
                              onClick={() => testProviderConnection(selectedProvider)}
                            >
                              {testingKey ? '测试中…' : '测试连接'}
                            </button>
                            <button
                              type="button"
                              className="nf-btn-soft accent"
                              disabled={savingCustom}
                              onClick={saveInlineCustom}
                            >
                              {savingCustom ? '保存中…' : '保存配置'}
                            </button>
                          </div>
                        </div>
                      </div>

                      {(customDraft.requiresKey || selectedProvider.requiresKey) && (
                        <div className="nf-ai-cred-row">
                          <div className="nf-ai-cred-info" style={{ flexBasis: '100%', marginBottom: 2 }}>
                            <span className="nf-label">API 密钥（加密存入 {keychainLabel}）</span>
                          </div>
                          <input
                            type="password"
                            className="nf-input-grow"
                            placeholder={localKeyStatuses[selectedProvider.id] ? '已安全保存，输入新密钥可覆盖…' : `粘贴 ${selectedProvider.name} API Key…`}
                            value={detailKeyInput}
                            onChange={e => setDetailKeyInput(e.target.value)}
                          />
                          <button
                            type="button"
                            className="nf-btn-soft accent"
                            disabled={!detailKeyInput.trim()}
                            onClick={() => saveProviderKey(selectedProvider.id)}
                          >
                            保存密钥
                          </button>
                          {localKeyStatuses[selectedProvider.id] && (
                            <button
                              type="button"
                              className="nf-btn-soft danger"
                              onClick={() => removeProviderKey(selectedProvider)}
                            >
                              移除密钥
                            </button>
                          )}
                        </div>
                      )}
                    </>
                  )}
                </div>

                {/* Models List Card */}
                <div className="nf-card">
                  <div className="nf-ai-models-head">
                    <div className="nf-ai-models-title">
                      <span>模型列表</span>
                      <small>已开启 {selectedVisibleCount} / {selectedProvider.models.length}</small>
                    </div>
                    <label className="nf-ai-search">
                      <Search size={13} />
                      <input
                        type="search"
                        placeholder="搜索模型…"
                        value={modelQuery}
                        onChange={e => setModelQuery(e.target.value)}
                      />
                    </label>
                  </div>

                  {filteredModels.map(m => {
                    const isDefault = provider === selectedProvider.id && model === m.id
                    const isVisible = !hiddenSet.has(`${selectedProvider.id}:${m.id}`)
                    const ctxBadge = formatCtxLabel(m.contextWindow)
                    return (
                      <div
                        key={`${selectedProvider.id}:${m.id}`}
                        className={'nf-ai-model-row' + (isDefault ? ' is-default' : '') + (!isVisible ? ' is-hidden' : '')}
                      >
                        <div className="nf-ai-model-meta">
                          <div className="nf-ai-model-name-line">
                            <span className="nf-ai-model-name">{m.label || m.id}</span>
                            <em className="nf-ctx-badge">{ctxBadge}</em>
                            {m.note && selectedProvider.kind !== 'custom' && (
                              <span className="nf-desc" style={{ fontSize: 11.5 }}>{m.note}</span>
                            )}
                          </div>
                          {m.label && m.label !== m.id && (
                            <span className="nf-ai-model-id">{m.id}</span>
                          )}
                        </div>
                        <div className="nf-ai-model-right">
                          {isDefault ? (
                            <span className="nf-ai-default-tag"><Check size={12} />当前默认</span>
                          ) : (
                            <button
                              type="button"
                              className="nf-ai-set-default"
                              onClick={() => setDefaultModel(selectedProvider, m)}
                            >
                              设为默认
                            </button>
                          )}
                          <Toggle
                            checked={isVisible}
                            label={`在对话模型菜单中显示 ${m.label || m.id}`}
                            onChange={v => toggleModelVisible(selectedProvider.id, m.id, v)}
                          />
                        </div>
                      </div>
                    )
                  })}

                  {!filteredModels.length && (
                    <div className="nf-ai-empty-models">
                      {selectedProvider.models.length
                        ? '没有匹配的模型，试试清空搜索关键词。'
                        : '该供应商暂未返回模型列表，请检查连接状态或手动配置模型。'}
                    </div>
                  )}
                </div>
              </section>
            )}
          </div>

          <div className="nf-card nf-collapse-card">
            <button
              type="button"
              className="nf-card-row clickable nf-collapse-trigger"
              aria-expanded={compactOpen}
              onClick={() => setCompactOpen(v => !v)}
            >
              <div className="nf-card-meta">
                <span className="nf-label">上下文自动压缩策略</span>
                <span className="nf-desc">
                  当前窗口：{formatCtxLabel(activeProfile?.contextWindow)} · 压缩阈值：{compactLabel}
                </span>
              </div>
              <span className="nf-collapse-meta">
                <span>{compactOpen ? '收起' : '调整'}</span>
                {compactOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
              </span>
            </button>
            <MotionCollapse open={compactOpen} className="nf-collapse-body">
              <div className="nf-card-row">
                <div className="nf-card-meta">
                  <span className="nf-label">压缩触发阈值</span>
                  <span className="nf-desc">
                    模型总容量 {(activeProfile?.contextWindow || 1_048_576).toLocaleString()} tokens · 先无损折叠旧工具大输出，接近水位再保留引用编号结构化压缩
                  </span>
                </div>
                <SegmentedControl
                  ariaLabel="上下文自动压缩阈值"
                  value={autoCompactTokens}
                  onChange={val => { setAutoCompactTokens(val); applyKernelPatch({ autoCompactTokens: val }) }}
                  options={[
                    [0, '自适应 (75%)'],
                    [64000, '64K'],
                    [128000, '128K'],
                    [512000, '512K'],
                  ]}
                />
              </div>
            </MotionCollapse>
          </div>

          <div className="nf-card nf-collapse-card">
            <button
              type="button"
              className="nf-card-row clickable nf-collapse-trigger"
              aria-expanded={advancedOpen}
              onClick={() => setAdvancedOpen(v => !v)}
            >
              <div className="nf-card-meta">
                <span className="nf-label">高级调度与子智能体路由</span>
                <span className="nf-desc">
                  并发上限 {maxConcurrent} 路 · 全局审批：{policy === 'suggest' ? '仅建议' : policy === 'managed' ? '完全权限' : '工作区自主'} · 专职子智能体模型分配
                </span>
              </div>
              <span className="nf-collapse-meta">
                <span>{advancedOpen ? '收起' : '展开'}</span>
                {advancedOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
              </span>
            </button>
            <MotionCollapse open={advancedOpen} className="nf-collapse-body">
              <div className="nf-card-row">
                <div className="nf-card-meta">
                  <span className="nf-label">全局审批策略</span>
                  <span className="nf-desc">控制工具越界与命令行执行的默认弹窗阈值（删稿/删记忆始终强制确认）</span>
                </div>
                <select
                  className="nf-pill-select"
                  aria-label="全局审批策略"
                  value={policy}
                  onChange={e => {
                    const next = e.target.value
                    setPolicy(next)
                    applyKernelPatch({ policy: next })
                    toast('已更新全局审批策略')
                  }}
                >
                  <option value="suggest">仅建议（只读不改）</option>
                  <option value="draft">工作区自主（当前目录放行，越界弹窗）</option>
                  <option value="managed">完全权限（自主执行脚本）</option>
                </select>
              </div>

              <div className="nf-card-row">
                <div className="nf-card-meta">
                  <span className="nf-label">模型并行调用上限（1–16）</span>
                  <span className="nf-desc">全局异步限流，避免多伙伴与子智能体并发触发 429 限速</span>
                </div>
                <input
                  type="number"
                  min={1}
                  max={16}
                  className="nf-input-sm"
                  style={{ width: 76, textAlign: 'center' }}
                  value={maxConcurrent}
                  onChange={e => setMaxConcurrent(Number(e.target.value) || 6)}
                  onBlur={() => {
                    const clamped = Math.max(1, Math.min(16, Math.round(Number(maxConcurrent) || 6)))
                    setMaxConcurrent(clamped)
                    applyKernelPatch({ maxConcurrentLlm: clamped })
                    toast(`并发上限已设为 ${clamped}`)
                  }}
                />
              </div>

              {SPECIALIST_ROLES.map(role => {
                const routeVal = encodeSubagentRoute(subagentRoutes?.[role.id])
                return (
                  <div key={role.id} className="nf-card-row">
                    <div className="nf-card-meta">
                      <span className="nf-label">{role.name}</span>
                      <span className="nf-desc">{role.desc}</span>
                    </div>
                    <select
                      className="nf-pill-select"
                      aria-label={`${role.name}模型路由`}
                      value={routeVal}
                      onChange={e => {
                        const parsed = decodeSubagentRoute(e.target.value)
                        const next = { ...(subagentRoutes || {}) }
                        if (parsed) next[role.id] = parsed
                        else delete next[role.id]
                        setSubagentRoutes(next)
                        applyKernelPatch({ subagentRoutes: next })
                        toast(`已更新「${role.name}」专属模型`)
                      }}
                    >
                      <option value="">与父会话相同</option>
                      {providerList.filter(p => p.enabled && p.models.length > 0).map(p => (
                        <optgroup key={p.id} label={p.name}>
                          {p.models.filter(m => !hiddenSet.has(`${p.id}:${m.id}`)).map(m => (
                            <option key={`${p.id}::${m.id}`} value={`${p.id}::${m.id}`}>
                              {m.label || m.id}
                            </option>
                          ))}
                        </optgroup>
                      ))}
                    </select>
                  </div>
                )
              })}
            </MotionCollapse>
          </div>
        </>
      )}

      {subTab === 'usage' && (
        <>
          <div className="nf-usage-summary">
            <div className="nf-usage-stat">
              <span className="nf-usage-label">本月调用次数</span>
              <strong>{(monthUsage?.calls || 0).toLocaleString()}</strong>
            </div>
            <div className="nf-usage-stat">
              <span className="nf-usage-label">本月总 Tokens</span>
              <strong>{(monthUsage?.totalTokens || 0).toLocaleString()}</strong>
            </div>
            <div className="nf-usage-stat">
              <span className="nf-usage-label">缓存命中 Tokens</span>
              <strong>{(monthUsage?.cachedTokens || 0).toLocaleString()}</strong>
            </div>
            <div className="nf-usage-stat">
              <span className="nf-usage-label">推理 Tokens</span>
              <strong>{(monthUsage?.reasoningTokens || 0).toLocaleString()}</strong>
            </div>
          </div>

          <h3 className="nf-group-label">月度明细（当月与历史记录）</h3>
          <div className="nf-card">
            <div className="nf-usage-table-head">
              <span>月份</span>
              <span>调用次数</span>
              <span>总 Tokens</span>
              <span>缓存命中</span>
              <span>推理 Tokens</span>
            </div>
            {allMonths.map(([key, row]) => (
              <div key={key} className="nf-usage-table-row">
                <span className="nf-usage-month">
                  {key}
                  {key === monthKey && <em className="nf-ctx-badge">本月</em>}
                </span>
                <span className="nf-mono">{(row?.calls || 0).toLocaleString()}</span>
                <span className="nf-mono">{(row?.totalTokens || 0).toLocaleString()}</span>
                <span className="nf-mono">{(row?.cachedTokens || 0).toLocaleString()}</span>
                <span className="nf-mono">{(row?.reasoningTokens || 0).toLocaleString()}</span>
              </div>
            ))}
          </div>
          {!historyMonths.length && (
            <p className="nf-sec-sub">暂无更早月份的历史用量记录。</p>
          )}
        </>
      )}

      {/* Add / Edit Custom OpenAI-Compatible Provider Dialog */}
      <Dialog.Root open={!!modal} onOpenChange={open => { if (!open) setModal(null) }}>
        <Dialog.Portal>
          <Dialog.Overlay className="nf-radix-backdrop" />
          <Dialog.Content className="nf-settings-dialog" aria-describedby={undefined}>
            {modal && (
              <form onSubmit={submitModal}>
                <div className="nf-sd-head">
                  <div className="nf-sd-title-wrap">
                    <div className="nf-ai-head-icon"><Shield size={16} /></div>
                    <div>
                      <Dialog.Title className="nf-sd-title">
                        {modal.mode === 'create' ? '添加自定义供应商' : '编辑自定义供应商'}
                      </Dialog.Title>
                      <div className="nf-sd-sub">兼容 OpenAI Chat Completions 接口（Ollama / vLLM / OpenRouter / SiliconFlow）</div>
                    </div>
                  </div>
                  <button type="button" className="nf-sd-close" aria-label="关闭" onClick={() => setModal(null)}>
                    <X size={16} />
                  </button>
                </div>

                <div className="nf-sd-body">
                  {modal.mode === 'create' && (
                    <div>
                      <div style={{ fontSize: 11.5, color: 'var(--muted)', marginBottom: 6 }}>快捷模板</div>
                      <div className="nf-ai-presets">
                        {PROVIDER_PRESETS.map(pre => (
                          <button
                            key={pre.key}
                            type="button"
                            className="nf-ai-preset-chip"
                            onClick={() => setModal(m => ({
                              ...m,
                              label: pre.label,
                              slug: pre.slug,
                              slugTouched: true,
                              baseURL: pre.baseURL,
                              modelsText: pre.modelsText,
                              contextWindow: pre.contextWindow,
                              requiresKey: pre.requiresKey,
                            }))}
                          >
                            {pre.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  <div className="nf-skill-form-grid">
                    <label>
                      <span>供应商名称</span>
                      <input
                        autoFocus
                        value={modal.label}
                        onChange={e => {
                          const label = e.target.value
                          setModal(m => ({
                            ...m,
                            label,
                            ...(m.mode === 'create' && !m.slugTouched ? { slug: slugifyProvider(label) } : {}),
                          }))
                        }}
                        placeholder="如 Ollama / OpenRouter"
                      />
                    </label>
                    <label>
                      <span>通道标识（自动生成）</span>
                      <input
                        value={modalPreviewId}
                        disabled={modal.mode === 'edit'}
                        onChange={e => setModal(m => ({ ...m, slugTouched: true, slug: e.target.value.replace(/^custom:/i, '') }))}
                        placeholder="custom:ollama"
                      />
                    </label>
                  </div>

                  <label className="nf-skill-field">
                    <span>Base URL（含 /v1）</span>
                    <input
                      value={modal.baseURL}
                      onChange={e => setModal(m => ({ ...m, baseURL: e.target.value }))}
                      placeholder="http://127.0.0.1:11434/v1"
                    />
                  </label>

                  <label className="nf-skill-field">
                    <span>模型列表（逗号或换行分隔）</span>
                    <textarea
                      rows={3}
                      value={modal.modelsText}
                      onChange={e => setModal(m => ({ ...m, modelsText: e.target.value }))}
                      placeholder="qwen3:32b, deepseek-r1:32b"
                    />
                  </label>

                  <div className="nf-skill-form-grid">
                    <label>
                      <span>上下文窗口上限</span>
                      <select
                        value={Number(modal.contextWindow) || 131072}
                        onChange={e => setModal(m => ({ ...m, contextWindow: Number(e.target.value) }))}
                      >
                        {CTX_OPTIONS.map(([v, txt]) => <option key={v} value={v}>{txt}</option>)}
                      </select>
                    </label>
                    <label style={{ justifyContent: 'flex-end', paddingBottom: 6 }}>
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7, fontSize: 12.5, color: 'var(--ink)' }}>
                        <input
                          type="checkbox"
                          checked={!!modal.requiresKey}
                          onChange={e => setModal(m => ({ ...m, requiresKey: e.target.checked }))}
                        />
                        需要 API 密钥
                      </span>
                    </label>
                  </div>
                </div>

                <div className="nf-sd-foot">
                  <div className="nf-sd-foot-left">
                    <span className="nf-ai-id-preview">{modalPreviewId}</span>
                  </div>
                  <div className="nf-sd-foot-right">
                    <button type="button" className="nf-btn-soft" onClick={() => setModal(null)}>取消</button>
                    <button type="submit" className="nf-btn-soft accent">
                      {modal.mode === 'create' ? '添加并启用' : '保存更改'}
                    </button>
                  </div>
                </div>
              </form>
            )}
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </>
  )
}
