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
}

export interface CustomProviderConfig {
  enabled: boolean
  label: string
  baseURL: string
  models: string[]
  contextWindow: number
  requiresKey: boolean
}

export interface KernelSettings {
  schema: 3
  policy: PolicyPreset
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
  permissions: KernelPermissions
  customProvider: CustomProviderConfig
}

const DEFAULT_CUSTOM_PROVIDER: CustomProviderConfig = {
  enabled: false,
  label: '自定义兼容通道 (Ollama / vLLM / OpenRouter)',
  baseURL: 'http://127.0.0.1:11434/v1',
  models: ['qwen3:32b'],
  contextWindow: 131_072,
  requiresKey: false,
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
}

const DEFAULTS: KernelSettings = {
  schema: 3,
  policy: 'suggest',
  provider: 'magpie',
  model: 'deepseek/deepseek-flash',
  reasoningEffort: 'medium',
  stepDisplay: 'compact',
  stepCollapse: 'after_done',
  speakingRate: 240,
  autoCompactTokens: 0,
  disabledSkills: [],
  includeSharedSkills: false,
  permissions: DEFAULT_PERMISSIONS,
  customProvider: DEFAULT_CUSTOM_PROVIDER,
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
      this.cache = {
        ...this.defaults,
        ...saved,
        schema: 3,
        autoCompactTokens,
        includeSharedSkills,
        customProvider: {
          ...DEFAULT_CUSTOM_PROVIDER,
          ...(this.defaults.customProvider || {}),
          ...(saved.customProvider || {}),
        },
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
      if (patch.permissions !== undefined && typeof patch.permissions === 'object') {
        const merged = {...next.permissions}
        const p = patch.permissions as any
        for (const k of ['sendNotes', 'allowWorkspaceRead', 'allowWebPageContext', 'allowWebSearch', 'allowShellExec', 'allowLocalFiles'] as const) {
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
      if (patch.customProvider !== undefined && typeof patch.customProvider === 'object') {
        const cp = patch.customProvider as any
        const models = Array.isArray(cp.models)
          ? cp.models.map((x: any) => String(x || '').trim()).filter(Boolean)
          : (typeof cp.models === 'string' ? cp.models.split(/[,\n]/).map((x: string) => x.trim()).filter(Boolean) : next.customProvider.models)
        const ctxWin = Number(cp.contextWindow)
        next.customProvider = {
          enabled: cp.enabled === undefined ? next.customProvider.enabled : Boolean(cp.enabled),
          label: String(cp.label ?? next.customProvider.label).trim().slice(0, 64) || DEFAULT_CUSTOM_PROVIDER.label,
          baseURL: String(cp.baseURL ?? next.customProvider.baseURL).trim().replace(/\/+$/, ''),
          models: models.length ? models.slice(0, 20) : ['custom-model'],
          contextWindow: Number.isFinite(ctxWin) && ctxWin >= 8192 ? Math.min(Math.round(ctxWin), 2_000_000) : next.customProvider.contextWindow,
          requiresKey: cp.requiresKey === undefined ? next.customProvider.requiresKey : Boolean(cp.requiresKey),
        }
      }
      await writeJSON(this.file, next)
      this.cache = next
      this.ctx.emit('settings/updated' as any, next)
      return next
    })
  }
}
