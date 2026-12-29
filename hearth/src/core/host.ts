import {Context, Service} from 'cordis'
import {HearthError, fail} from './errors.ts'
import {shortId} from './util.ts'

declare module 'cordis' {
  interface Context {
    host: Host
  }
}

export interface HostConfig {
  /** `host`: ask the native app (Keychain) per use. `env`: read environment (CLI / dev). */
  credentials: 'host' | 'env'
  /** Interactions not answered within this window resolve as denied (fail-closed). */
  interactionTimeoutMs: number
}

export type InteractionKind = 'approval' | 'question' | 'manual'

interface Waiting {
  kind: InteractionKind
  payload: any
  resolve: (answer: any) => void
  timer: NodeJS.Timeout
}

const envKeys: Record<string, string[]> = {
  deepseek: ['HEARTH_DEEPSEEK_API_KEY', 'DEEPSEEK_API_KEY'],
  gemini: ['HEARTH_GEMINI_API_KEY', 'GEMINI_API_KEY', 'GOOGLE_API_KEY'],
  openai: ['HEARTH_OPENAI_API_KEY', 'OPENAI_API_KEY'],
}

/**
 * Boundary to the native host. The kernel never stores secrets on disk and the
 * UI never sees them: keys are fetched from the host on demand and kept only
 * for the duration of a single provider call.
 */
export class Host extends Service {
  static inject = ['rpc']
  private waiting = new Map<string, Waiting>()
  private memSecrets = new Map<string, string>()
  private autoAnswer: ((kind: InteractionKind, payload: any) => any) | null = null
  config: HostConfig

  constructor(ctx: Context, config: HostConfig) {
    super(ctx, 'host')
    this.config = config
  }

  async credential(provider: string): Promise<string | null> {
    if (this.config.credentials === 'env') {
      if (this.memSecrets.has(provider)) return this.memSecrets.get(provider)!
      for (const k of envKeys[provider] || [`HEARTH_${provider.toUpperCase()}_API_KEY`]) {
        if (process.env[k]) return process.env[k]!
      }
      return null
    }
    try {
      const res = await this.ctx.rpc.request<{apiKey?: string | null, secret?: string | null}>('host/credential', {provider}, 10000)
      return res?.apiKey || res?.secret || null
    } catch (e) {
      if (e instanceof HearthError && e.code === 'E_UNAVAILABLE') return null
      throw e
    }
  }

  async setCredential(provider: string, value: string | null): Promise<boolean> {
    if (!provider) return false
    const clean = value ? String(value) : ''
    if (this.config.credentials === 'env') {
      if (!clean) this.memSecrets.delete(provider)
      else this.memSecrets.set(provider, clean)
      return true
    }
    await this.ctx.rpc.request('host/setCredential', {provider, value: clean}, 10000)
    return true
  }

  /** Send a generic request to the host (e.g. built-in browser read/open, fuel update). */
  async hostRequest<T = any>(method: string, params: any = {}, timeoutMs = 10000): Promise<T> {
    if (this.config.credentials === 'env') {
      fail('E_UNAVAILABLE', `当前无头模式下宿主不支持 ${method}`)
    }
    return this.ctx.rpc.request<T>(method, params, timeoutMs)
  }

  /** Install an automatic answerer (CLI `--approve`, tests). */
  setAutoAnswer(fn: ((kind: InteractionKind, payload: any) => any) | null) { this.autoAnswer = fn }

  /**
   * Ask the user something and wait. Emits `interaction/requested`; the UI answers
   * with `interaction.respond`. Timeout or disconnect resolves to `null` (denied).
   */
  ask(kind: InteractionKind, payload: any, signal?: AbortSignal): Promise<any> {
    const id = shortId(kind === 'approval' ? 'apr' : kind === 'manual' ? 'man' : 'qst')
    if (this.autoAnswer) return Promise.resolve(this.autoAnswer(kind, {id, ...payload}))
    return new Promise(resolve => {
      const finish = (answer: any) => {
        const w = this.waiting.get(id)
        if (!w) return
        clearTimeout(w.timer)
        this.waiting.delete(id)
        this.ctx.rpc.notify('interaction/resolved', {id, kind, answer})
        this.ctx.emit('host/interaction-resolved' as any, {id, kind, payload: w.payload, answer})
        resolve(answer)
      }
      const timer = setTimeout(() => finish(null), this.config.interactionTimeoutMs)
      this.waiting.set(id, {kind, payload, resolve: finish, timer})
      signal?.addEventListener('abort', () => finish(null), {once: true})
      this.ctx.rpc.notify('interaction/requested', {id, kind, ...payload})
      this.ctx.emit('host/interaction-requested' as any, {id, kind, payload})
    })
  }

  respond(id: string, answer: any) {
    const w = this.waiting.get(id)
    if (!w) fail('E_NOT_FOUND', '该请求已结束或不存在')
    w!.resolve(answer)
    return true
  }

  pendingInteractions() {
    return [...this.waiting.entries()].map(([id, w]) => ({id, kind: w.kind, ...w.payload}))
  }
}
