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

export interface KernelPermissions {
  sendNotes: boolean
  allowWorkspaceRead: boolean
  allowFuelSearch: boolean
  allowWebPageContext: boolean
}

export interface KernelSettings {
  schema: 1
  policy: PolicyPreset
  provider: string
  model: string
  stepDisplay: 'compact' | 'standard' | 'detailed'
  speakingRate: number
  customBaseUrl: string
  customModel: string
  autoCompactTokens: number
  permissions: KernelPermissions
}

const DEFAULT_PERMISSIONS: KernelPermissions = {
  sendNotes: false,
  allowWorkspaceRead: true,
  allowFuelSearch: true,
  allowWebPageContext: true,
}

const DEFAULTS: KernelSettings = {
  schema: 1,
  policy: 'suggest',
  provider: 'deepseek',
  model: '',
  stepDisplay: 'standard',
  speakingRate: 240,
  customBaseUrl: '',
  customModel: '',
  autoCompactTokens: 24000,
  permissions: DEFAULT_PERMISSIONS,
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
      const saved = await readJSON<Partial<KernelSettings>>(this.file, {})
      this.cache = {
        ...this.defaults,
        ...saved,
        permissions: {...DEFAULT_PERMISSIONS, ...(this.defaults.permissions || {}), ...(saved.permissions || {})},
      }
    }
    return this.cache
  }

  async update(patch: Partial<KernelSettings>) {
    return this.lock.run('settings', async () => {
      const next = {...(await this.get())}
      if (patch.policy !== undefined) {
        if (!['suggest', 'draft', 'managed'].includes(patch.policy)) fail('E_INVALID', '未知的自主程度')
        next.policy = patch.policy
      }
      if (patch.provider !== undefined) next.provider = String(patch.provider)
      if (patch.model !== undefined) next.model = String(patch.model)
      if (patch.stepDisplay !== undefined) {
        if (!['compact', 'standard', 'detailed'].includes(patch.stepDisplay)) fail('E_INVALID', '未知的步骤展示方式')
        next.stepDisplay = patch.stepDisplay
      }
      if (patch.speakingRate !== undefined) {
        const r = Number(patch.speakingRate)
        if (!Number.isFinite(r) || r < 80 || r > 600) fail('E_INVALID', '语速应在 80～600 字/分钟之间')
        next.speakingRate = Math.round(r)
      }
      if (patch.customBaseUrl !== undefined) {
        const url = String(patch.customBaseUrl || '').trim()
        if (url && !/^https?:\/\/\S+$/i.test(url)) fail('E_INVALID', '自定义 API 地址须以 http:// 或 https:// 开头')
        next.customBaseUrl = url.replace(/\/+$/, '')
      }
      if (patch.customModel !== undefined) {
        next.customModel = String(patch.customModel || '').trim().slice(0, 120)
      }
      if (patch.autoCompactTokens !== undefined) {
        const t = Number(patch.autoCompactTokens)
        if (!Number.isFinite(t) || t < 6000 || t > 120000) fail('E_INVALID', '自动压缩阈值应在 6000～120000 tokens 之间')
        next.autoCompactTokens = Math.round(t)
      }
      if (patch.permissions !== undefined && typeof patch.permissions === 'object') {
        next.permissions = {
          ...next.permissions,
          ...(typeof patch.permissions.sendNotes === 'boolean' ? {sendNotes: patch.permissions.sendNotes} : {}),
          ...(typeof patch.permissions.allowWorkspaceRead === 'boolean' ? {allowWorkspaceRead: patch.permissions.allowWorkspaceRead} : {}),
          ...(typeof patch.permissions.allowFuelSearch === 'boolean' ? {allowFuelSearch: patch.permissions.allowFuelSearch} : {}),
          ...(typeof patch.permissions.allowWebPageContext === 'boolean' ? {allowWebPageContext: patch.permissions.allowWebPageContext} : {}),
        }
      }
      await writeJSON(this.file, next)
      this.cache = next
      return next
    })
  }
}
