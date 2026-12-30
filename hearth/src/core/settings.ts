import {Context, Service} from 'cordis'
import {join} from 'node:path'
import {fail} from './errors.ts'
import {readJSON, writeJSON, KeyedMutex} from './util.ts'
import type {PolicyPreset} from '../agent/tools.ts'

declare module 'cordis' {
  interface Context {
    settings: Settings
  }
}

export type ReasoningEffort = 'off' | 'low' | 'medium' | 'high'
export type StepDisplay = 'compact' | 'standard' | 'detailed'
export type StepCollapse = 'after_done' | 'always_collapse' | 'always_expand'
export type WorkMode = 'chat' | 'subagent' | 'swarm'

const WORK_MODES = new Set<WorkMode>(['chat', 'subagent', 'swarm'])

export function normalizeWorkMode(raw: unknown, fallback: WorkMode = 'subagent'): WorkMode {
  const v = typeof raw === 'string' ? raw.trim().toLowerCase() : ''
  return WORK_MODES.has(v as WorkMode) ? (v as WorkMode) : fallback
}

export interface KernelPermissions {
  sendNotes: boolean
  allowWorkspaceRead: boolean
  allowCorpusSearch: boolean
  /** Deprecated alias kept in sync with allowCorpusSearch for backward compatibility. */
  allowFuelSearch?: boolean
  allowWebPageContext: boolean
  allowWebSearch: boolean
  allowShellExec: boolean
  allowLocalFiles: boolean
  allowMediaCollection?: boolean
}

export interface CustomProviderConfig {
  enabled: boolean
  label: string
  baseURL: string
  models: string[]
  contextWindow: number
  requiresKey: boolean
}

export interface CustomProviderItem extends CustomProviderConfig {
  id: string
}

export interface RouteOverride {
  provider?: string
  model?: string
}

export interface InboxSettings {
  openBehavior: 'origin' | 'compact'
  aiGrouping: boolean
  muteNotifications: boolean
  notifyOnDecision: boolean
  notifyOnErrorOrPlugin: boolean
  autoFoldNormalRoutine: boolean
  autoArchiveOnComplete: boolean
  autoDismissReadFyi: boolean
  autoTidyStale: boolean
  autoTidyDays: number
}

export const DEFAULT_INBOX_SETTINGS: InboxSettings = {
  openBehavior: 'origin',
  aiGrouping: false,
  muteNotifications: false,
  notifyOnDecision: true,
  notifyOnErrorOrPlugin: true,
  autoFoldNormalRoutine: true,
  autoArchiveOnComplete: true,
  autoDismissReadFyi: true,
  autoTidyStale: true,
  autoTidyDays: 3,
}

export function normalizeInboxSettings(raw: unknown, base: InboxSettings = DEFAULT_INBOX_SETTINGS): InboxSettings {
  const s = (raw && typeof raw === 'object' && !Array.isArray(raw)) ? (raw as any) : {}
  const days = Number(s.autoTidyDays)
  return {
    openBehavior: s.openBehavior === 'compact' ? 'compact' : (s.openBehavior === 'origin' ? 'origin' : base.openBehavior),
    aiGrouping: typeof s.aiGrouping === 'boolean' ? s.aiGrouping : base.aiGrouping,
    muteNotifications: typeof s.muteNotifications === 'boolean' ? s.muteNotifications : base.muteNotifications,
    notifyOnDecision: typeof s.notifyOnDecision === 'boolean' ? s.notifyOnDecision : base.notifyOnDecision,
    notifyOnErrorOrPlugin: typeof s.notifyOnErrorOrPlugin === 'boolean' ? s.notifyOnErrorOrPlugin : base.notifyOnErrorOrPlugin,
    autoFoldNormalRoutine: typeof s.autoFoldNormalRoutine === 'boolean' ? s.autoFoldNormalRoutine : base.autoFoldNormalRoutine,
    autoArchiveOnComplete: typeof s.autoArchiveOnComplete === 'boolean' ? s.autoArchiveOnComplete : base.autoArchiveOnComplete,
    autoDismissReadFyi: typeof s.autoDismissReadFyi === 'boolean' ? s.autoDismissReadFyi : base.autoDismissReadFyi,
    autoTidyStale: typeof s.autoTidyStale === 'boolean' ? s.autoTidyStale : base.autoTidyStale,
    autoTidyDays: Number.isFinite(days) && days >= 1 && days <= 90 ? Math.round(days) : base.autoTidyDays,
  }
}

export interface WorkspaceEntry {
  path: string
  name: string
  addedAt: number
}

export interface KernelSettings {
  schema: 3
  policy: PolicyPreset
  workMode: WorkMode
  provider: string
  model: string
  reasoningEffort: ReasoningEffort
  stepDisplay: StepDisplay
  stepCollapse: StepCollapse
  speakingRate: number
  /**
   * `0` = Auto-scale dynamically to 75% of the active model's contextWindow
   * (e.g. ~98K on 128K DeepSeek, ~786K on 1M Gemini). Custom range: 16000..950000.
   */
  autoCompactTokens: number
  disabledSkills: string[]
  includeSharedSkills: boolean
  hiddenModels: string[]
  disabledProviders: string[]
  subagentRoutes?: Record<string, RouteOverride | null>
  maxConcurrentLlm?: number
  permissions: KernelPermissions
  inbox: InboxSettings
  workspaces: WorkspaceEntry[]
  customProvider: CustomProviderConfig
  customProviders: CustomProviderItem[]
}

const DEFAULT_CUSTOM_PROVIDER: CustomProviderConfig = {
  enabled: false,
  label: '自定义兼容通道 (Ollama / vLLM / OpenRouter)',
  baseURL: 'http://127.0.0.1:11434/v1',
  models: ['qwen3:32b'],
  contextWindow: 131_072,
  requiresKey: false,
}

const RESERVED_PROVIDER_IDS = new Set(['magpie', 'deepseek', 'gemini', 'offline'])

function normalizeStringList(val: unknown): string[] {
  if (!Array.isArray(val)) return []
  return [...new Set(val.map(x => String(x || '').trim()).filter(Boolean))]
}

function normalizeWorkspaces(val: unknown): WorkspaceEntry[] {
  if (!Array.isArray(val)) return []
  const seen = new Set<string>()
  const out: WorkspaceEntry[] = []
  for (const raw of val) {
    if (!raw || typeof raw !== 'object') continue
    const path = String((raw as any).path || '').trim().replace(/[\\/]+$/, '')
    if (!path) continue
    const key = path.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    const fallbackName = path.split(/[\\/]/).filter(Boolean).pop() || path
    const name = String((raw as any).name || fallbackName).trim().slice(0, 80) || fallbackName
    const addedAt = Number((raw as any).addedAt) || Date.now()
    out.push({path, name, addedAt})
  }
  return out
}

const SUBAGENT_ROUTE_ALIASES: Record<string, string> = {
  'fact-checker': 'logic-critic',
  'script-adapter': 'creator',
}

function normalizeRouteOverride(raw: unknown): RouteOverride | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const r = raw as any
  const provider = typeof r.provider === 'string' ? r.provider.trim() : ''
  const model = typeof r.model === 'string' ? r.model.trim() : ''
  if (!provider && !model) return null
  return {
    ...(provider ? {provider} : {}),
    ...(model ? {model} : {}),
  }
}

function normalizeSubagentRoutes(raw: unknown): Record<string, RouteOverride | null> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
  const out: Record<string, RouteOverride | null> = {}
  for (const [rawKey, rawVal] of Object.entries(raw as Record<string, unknown>)) {
    const clean = String(rawKey || '').trim().toLowerCase().slice(0, 40)
    if (!clean || !/^[a-z0-9_-]{1,40}$/.test(clean)) continue
    const key = SUBAGENT_ROUTE_ALIASES[clean] || clean
    out[key] = normalizeRouteOverride(rawVal)
  }
  return out
}

function normalizeMaxConcurrentLlm(raw: unknown, fallback = 6): number {
  const n = Number(raw)
  if (!Number.isFinite(n)) return fallback
  return Math.max(1, Math.min(16, Math.round(n)))
}

function normalizeCustomProviderId(raw: unknown, fallback = 'custom'): string {
  const s = String(raw || '').trim().toLowerCase()
  if (!s) return fallback
  if (s === 'custom') return 'custom'
  const slugSource = s.startsWith('custom:') ? s.slice('custom:'.length) : s
  const slug = slugSource.replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40)
  if (!slug || slug === 'custom') return 'custom'
  const candidate = `custom:${slug}`
  return RESERVED_PROVIDER_IDS.has(candidate) ? fallback : candidate
}

function normalizeCustomProviderItem(cp: any, fallback: CustomProviderItem = {id: 'custom', ...DEFAULT_CUSTOM_PROVIDER}): CustomProviderItem {
  const id = normalizeCustomProviderId(cp?.id ?? fallback.id, fallback.id)
  const rawModels = Array.isArray(cp?.models)
    ? cp.models.map((x: any) => String(x || '').trim()).filter(Boolean)
    : (typeof cp?.models === 'string'
      ? cp.models.split(/[,\n]/).map((x: string) => x.trim()).filter(Boolean)
      : fallback.models)
  const models = [...new Set<string>(rawModels)]
  const ctxWin = Number(cp?.contextWindow)
  return {
    id,
    enabled: cp?.enabled === undefined ? fallback.enabled : Boolean(cp.enabled),
    label: String(cp?.label ?? fallback.label).trim().slice(0, 64) || DEFAULT_CUSTOM_PROVIDER.label,
    baseURL: String(cp?.baseURL ?? fallback.baseURL).trim().replace(/\/+$/, ''),
    models: models.length ? models.slice(0, 40) : ['custom-model'],
    contextWindow: Number.isFinite(ctxWin) && ctxWin >= 8192 ? Math.min(Math.round(ctxWin), 2_000_000) : fallback.contextWindow,
    requiresKey: cp?.requiresKey === undefined ? fallback.requiresKey : Boolean(cp.requiresKey),
  }
}

function stripProviderId(item: CustomProviderItem): CustomProviderConfig {
  return {
    enabled: item.enabled,
    label: item.label,
    baseURL: item.baseURL,
    models: [...item.models],
    contextWindow: item.contextWindow,
    requiresKey: item.requiresKey,
  }
}

function isCustomProviderModified(cp: CustomProviderConfig): boolean {
  if (cp.enabled) return true
  if (cp.baseURL !== DEFAULT_CUSTOM_PROVIDER.baseURL) return true
  if (cp.label !== DEFAULT_CUSTOM_PROVIDER.label) return true
  if (cp.contextWindow !== DEFAULT_CUSTOM_PROVIDER.contextWindow) return true
  if (cp.requiresKey !== DEFAULT_CUSTOM_PROVIDER.requiresKey) return true
  if (cp.models.join(',') !== DEFAULT_CUSTOM_PROVIDER.models.join(',')) return true
  return false
}

const DEFAULT_PERMISSIONS: KernelPermissions = {
  sendNotes: true,
  allowWorkspaceRead: true,
  allowCorpusSearch: true,
  allowFuelSearch: true,
  allowWebPageContext: true,
  allowWebSearch: true,
  allowShellExec: true,
  allowLocalFiles: true,
  allowMediaCollection: true,
}

const DEFAULTS: KernelSettings = {
  schema: 3,
  policy: 'draft',
  workMode: 'subagent',
  provider: 'magpie',
  model: 'deepseek/deepseek-flash',
  reasoningEffort: 'medium',
  stepDisplay: 'compact',
  stepCollapse: 'after_done',
  speakingRate: 240,
  autoCompactTokens: 0,
  disabledSkills: [],
  includeSharedSkills: false,
  hiddenModels: [],
  disabledProviders: [],
  subagentRoutes: {},
  maxConcurrentLlm: 6,
  permissions: DEFAULT_PERMISSIONS,
  inbox: DEFAULT_INBOX_SETTINGS,
  workspaces: [],
  customProvider: DEFAULT_CUSTOM_PROVIDER,
  customProviders: [],
}

/** User-tunable kernel preferences, validated on write. Secrets never live here. */
export class Settings extends Service {
  private file: string
  private cache: KernelSettings | null = null
  private lock = new KeyedMutex()
  private defaults: KernelSettings

  constructor(ctx: Context, config: {dataDir: string, defaults?: Partial<KernelSettings>}) {
    super(ctx, 'settings')
    this.file = join(config.dataDir, 'settings.json')
    this.defaults = {...DEFAULTS, ...(config.defaults || {}), permissions: {...DEFAULT_PERMISSIONS, ...(config.defaults?.permissions || {})}}
  }

  async get(): Promise<KernelSettings> {
    if (!this.cache) {
      const saved = await readJSON<any>(this.file, {})
      const savedSchema = typeof saved.schema === 'number' ? saved.schema : 0
      // Smoothly migrate schema v1's hardcoded 32k compaction cap to v2 dynamic model-window scaling (0)
      let autoCompactTokens = typeof saved.autoCompactTokens === 'number' ? saved.autoCompactTokens : this.defaults.autoCompactTokens
      if (savedSchema < 2 && autoCompactTokens === 32000) {
        autoCompactTokens = 0
      }
      // Smoothly migrate schema < 3 to default includeSharedSkills off (users can re-enable afterwards)
      let includeSharedSkills = typeof saved.includeSharedSkills === 'boolean' ? saved.includeSharedSkills : this.defaults.includeSharedSkills
      if (savedSchema < 3) {
        includeSharedSkills = false
      }
      const savedPerms = saved.permissions || {}
      const corpusPerm = typeof savedPerms.allowCorpusSearch === 'boolean'
        ? savedPerms.allowCorpusSearch
        : (typeof savedPerms.allowFuelSearch === 'boolean' ? savedPerms.allowFuelSearch : true)
      const legacyCustom = stripProviderId(normalizeCustomProviderItem({
        id: 'custom',
        ...DEFAULT_CUSTOM_PROVIDER,
        ...(this.defaults.customProvider || {}),
        ...(saved.customProvider || {}),
      }))
      let customProviders: CustomProviderItem[]
      if (Array.isArray(saved.customProviders)) {
        const seen = new Set<string>()
        customProviders = []
        for (const raw of saved.customProviders) {
          if (!raw || typeof raw !== 'object') continue
          const item = normalizeCustomProviderItem(raw, {id: 'custom', ...DEFAULT_CUSTOM_PROVIDER})
          if (seen.has(item.id)) continue
          seen.add(item.id)
          customProviders.push(item)
        }
      } else if (isCustomProviderModified(legacyCustom)) {
        customProviders = [{id: 'custom', ...legacyCustom}]
      } else {
        customProviders = []
      }
      const primaryCustom = customProviders.find(x => x.id === 'custom')
      const customProvider = primaryCustom ? stripProviderId(primaryCustom) : legacyCustom
      this.cache = {
        ...this.defaults,
        ...saved,
        schema: 3,
        workMode: normalizeWorkMode(saved.workMode ?? this.defaults.workMode, 'subagent'),
        autoCompactTokens,
        includeSharedSkills,
        hiddenModels: normalizeStringList(saved.hiddenModels),
        disabledProviders: normalizeStringList(saved.disabledProviders),
        subagentRoutes: normalizeSubagentRoutes(saved.subagentRoutes ?? this.defaults.subagentRoutes),
        maxConcurrentLlm: normalizeMaxConcurrentLlm(saved.maxConcurrentLlm ?? this.defaults.maxConcurrentLlm, 6),
        customProvider,
        customProviders,
        inbox: normalizeInboxSettings(saved.inbox, this.defaults.inbox || DEFAULT_INBOX_SETTINGS),
        workspaces: normalizeWorkspaces(saved.workspaces),
        permissions: {
          ...DEFAULT_PERMISSIONS,
          ...(this.defaults.permissions || {}),
          ...savedPerms,
          allowCorpusSearch: corpusPerm,
          allowFuelSearch: corpusPerm,
        },
      }
      if (savedSchema < 3) {
        await writeJSON(this.file, this.cache).catch(() => {})
      }
    }
    return this.cache
  }

  async update(patch: Partial<KernelSettings>) {
    return this.lock.run('settings', async () => {
      const next = {...(await this.get()), schema: 3 as const}
      if (patch.policy !== undefined) {
        if (!['suggest', 'draft', 'managed'].includes(patch.policy)) fail('E_INVALID', '未知的自主程度')
        next.policy = patch.policy
      }
      if (patch.workMode !== undefined) {
        if (typeof patch.workMode !== 'string' || !WORK_MODES.has(patch.workMode as WorkMode)) {
          fail('E_INVALID', '未知的工作模式（仅支持 chat / subagent / swarm）')
        }
        next.workMode = patch.workMode as WorkMode
      }
      if (patch.provider !== undefined) next.provider = String(patch.provider)
      if (patch.model !== undefined) next.model = String(patch.model)
      if (patch.reasoningEffort !== undefined) {
        if (!['off', 'low', 'medium', 'high'].includes(patch.reasoningEffort)) fail('E_INVALID', '未知的思考深度')
        next.reasoningEffort = patch.reasoningEffort
      }
      if (patch.stepDisplay !== undefined) {
        if (!['compact', 'standard', 'detailed'].includes(patch.stepDisplay)) fail('E_INVALID', '未知的步骤展示方式')
        next.stepDisplay = patch.stepDisplay
      }
      if (patch.stepCollapse !== undefined) {
        if (!['after_done', 'always_collapse', 'always_expand'].includes(patch.stepCollapse)) fail('E_INVALID', '未知的收起时机')
        next.stepCollapse = patch.stepCollapse
      }
      if (patch.speakingRate !== undefined) {
        const r = Number(patch.speakingRate)
        if (!Number.isFinite(r) || r < 80 || r > 600) fail('E_INVALID', '语速应在 80～600 字/分钟之间')
        next.speakingRate = Math.round(r)
      }
      if (patch.autoCompactTokens !== undefined) {
        const t = Number(patch.autoCompactTokens)
        if (!Number.isFinite(t) || (t !== 0 && (t < 16000 || t > 950000))) {
          fail('E_INVALID', '自动压缩阈值应为 0（跟随模型窗口）或在 16000～950000 tokens 之间')
        }
        next.autoCompactTokens = Math.round(t)
      }
      if (patch.disabledSkills !== undefined) {
        if (!Array.isArray(patch.disabledSkills)) fail('E_INVALID', 'disabledSkills 必须是数组')
        next.disabledSkills = [...new Set(patch.disabledSkills.map(x => String(x || '').trim()).filter(Boolean))]
      }
      if (patch.includeSharedSkills !== undefined) {
        next.includeSharedSkills = Boolean(patch.includeSharedSkills)
      }
      if (patch.hiddenModels !== undefined) {
        if (!Array.isArray(patch.hiddenModels)) fail('E_INVALID', 'hiddenModels 必须是数组')
        next.hiddenModels = normalizeStringList(patch.hiddenModels)
      }
      if (patch.disabledProviders !== undefined) {
        if (!Array.isArray(patch.disabledProviders)) fail('E_INVALID', 'disabledProviders 必须是数组')
        next.disabledProviders = normalizeStringList(patch.disabledProviders)
      }
      if (patch.subagentRoutes !== undefined) {
        if (patch.subagentRoutes === null || typeof patch.subagentRoutes !== 'object' || Array.isArray(patch.subagentRoutes)) {
          fail('E_INVALID', 'subagentRoutes 必须是对象')
        }
        next.subagentRoutes = {
          ...(next.subagentRoutes || {}),
          ...normalizeSubagentRoutes(patch.subagentRoutes),
        }
      }
      if (patch.maxConcurrentLlm !== undefined) {
        const c = Number(patch.maxConcurrentLlm)
        if (!Number.isFinite(c) || c < 1 || c > 16) {
          fail('E_INVALID', '最大并发模型请求数应在 1～16 之间')
        }
        next.maxConcurrentLlm = Math.round(c)
      }
      if (patch.workspaces !== undefined) {
        if (!Array.isArray(patch.workspaces)) fail('E_INVALID', 'workspaces 必须是数组')
        next.workspaces = normalizeWorkspaces(patch.workspaces)
      }
      if (patch.permissions !== undefined && typeof patch.permissions === 'object') {
        const merged = {...next.permissions}
        const p = patch.permissions as any
        for (const k of ['sendNotes', 'allowWorkspaceRead', 'allowWebPageContext', 'allowWebSearch', 'allowShellExec', 'allowLocalFiles', 'allowMediaCollection'] as const) {
          if (typeof p[k] === 'boolean') merged[k] = p[k]
        }
        if (typeof p.allowCorpusSearch === 'boolean') {
          merged.allowCorpusSearch = p.allowCorpusSearch
          merged.allowFuelSearch = p.allowCorpusSearch
        } else if (typeof p.allowFuelSearch === 'boolean') {
          merged.allowCorpusSearch = p.allowFuelSearch
          merged.allowFuelSearch = p.allowFuelSearch
        }
        next.permissions = merged
      }
      if (patch.inbox !== undefined && typeof patch.inbox === 'object') {
        next.inbox = normalizeInboxSettings(patch.inbox, next.inbox || DEFAULT_INBOX_SETTINGS)
      }
      if (patch.customProviders !== undefined) {
        if (!Array.isArray(patch.customProviders)) fail('E_INVALID', 'customProviders 必须是数组')
        const prevMap = new Map((next.customProviders || []).map(x => [x.id, x]))
        const nextList: CustomProviderItem[] = []
        const seen = new Set<string>()
        for (const raw of patch.customProviders) {
          if (!raw || typeof raw !== 'object') continue
          const fallbackId = normalizeCustomProviderId((raw as any).id, 'custom')
          const fallback = prevMap.get(fallbackId) || {id: fallbackId, ...DEFAULT_CUSTOM_PROVIDER}
          const item = normalizeCustomProviderItem(raw, fallback)
          if (seen.has(item.id)) continue
          seen.add(item.id)
          nextList.push(item)
        }
        next.customProviders = nextList
        const primary = nextList.find(x => x.id === 'custom')
        next.customProvider = primary ? stripProviderId(primary) : {...DEFAULT_CUSTOM_PROVIDER, enabled: false}
      }
      if (patch.customProvider !== undefined && typeof patch.customProvider === 'object') {
        const updated = normalizeCustomProviderItem({...(patch.customProvider as any), id: 'custom'}, {id: 'custom', ...next.customProvider})
        next.customProvider = stripProviderId(updated)
        const list = [...(next.customProviders || [])]
        const idx = list.findIndex(x => x.id === 'custom')
        if (idx >= 0) list[idx] = updated
        else list.push(updated)
        next.customProviders = list
      }
      await writeJSON(this.file, next)
      this.cache = next
      this.ctx.emit('settings/updated' as any, next)
      return next
    })
  }
}
