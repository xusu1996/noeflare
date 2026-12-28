import {Context, Service} from 'cordis'
import {join} from 'node:path'
import {HearthError, fail} from '../core/errors.ts'
import {readJSON, writeJSON, KeyedMutex} from '../core/util.ts'
import {resolveModelProfile} from './deepseek.ts'
import type {ChatMessage, ToolCall, Usage} from '../session/store.ts'

declare module 'cordis' {
  interface Context {
    llm: Llm
  }
}

export interface ToolSpec {
  name: string
  description: string
  parameters: any
}

export interface LlmRequest {
  model?: string
  messages: ChatMessage[]
  tools?: ToolSpec[]
  toolChoice?: 'auto' | 'none'
  temperature?: number
  maxTokens?: number
  reasoningEffort?: 'off' | 'low' | 'medium' | 'high'
  json?: boolean
  signal?: AbortSignal
  onDelta?: (text: string) => void
  onReasoningDelta?: (text: string) => void
}

export interface LlmResponse {
  text: string
  reasoning?: string
  toolCalls: ToolCall[]
  usage: Usage
  model: string
  finishReason?: string
}

export interface Provider {
  id: string
  label: string
  models: string[]
  defaultModel: string
  supportsTools: boolean
  /** Whether this provider sends content off the machine. Shown in the send-scope preview. */
  remote: boolean
  chat(req: LlmRequest): Promise<LlmResponse>
}

export interface Route { provider?: string, model?: string }

const zeroUsage = (): Usage => ({promptTokens: 0, completionTokens: 0, totalTokens: 0, cachedTokens: 0, reasoningTokens: 0})

/**
 * Lightweight abort-aware async semaphore for capping global concurrent LLM calls.
 * Supports dynamic limit updates and cancels queued waiters cleanly on AbortSignal.
 */
export class AsyncSemaphore {
  private limit: number
  private active = 0
  private queue: Array<{
    resolve: (release: () => void) => void
    reject: (err: unknown) => void
    cleanup?: () => void
  }> = []

  constructor(limit = 6) {
    this.limit = Math.max(1, Math.min(16, Math.round(limit) || 6))
  }

  get max() { return this.limit }
  get inFlight() { return this.active }
  get queued() { return this.queue.length }

  setLimit(next: number) {
    const clamped = Math.max(1, Math.min(16, Math.round(next) || 6))
    this.limit = clamped
    this.drain()
  }

  private drain() {
    while (this.active < this.limit && this.queue.length > 0) {
      const waiter = this.queue.shift()!
      waiter.cleanup?.()
      this.active++
      waiter.resolve(this.makeReleaser())
    }
  }

  private makeReleaser() {
    let released = false
    return () => {
      if (released) return
      released = true
      this.active = Math.max(0, this.active - 1)
      this.drain()
    }
  }

  acquire(signal?: AbortSignal): Promise<() => void> {
    if (signal?.aborted) {
      return Promise.reject(new HearthError('E_CANCELLED', '已取消'))
    }
    if (this.active < this.limit) {
      this.active++
      return Promise.resolve(this.makeReleaser())
    }
    return new Promise<() => void>((resolve, reject) => {
      const entry: {
        resolve: (release: () => void) => void
        reject: (err: unknown) => void
        cleanup?: () => void
      } = {resolve, reject}
      if (signal) {
        const onAbort = () => {
          const idx = this.queue.indexOf(entry)
          if (idx >= 0) {
            this.queue.splice(idx, 1)
            reject(new HearthError('E_CANCELLED', '已取消'))
          }
        }
        signal.addEventListener('abort', onAbort, {once: true})
        entry.cleanup = () => signal.removeEventListener('abort', onAbort)
      }
      this.queue.push(entry)
    })
  }
}

/**
 * Provider registry and router. Providers are Cordis-scoped registrations, so a
 * plugin can add or remove a model backend at runtime without touching the loop.
 */
export class Llm extends Service {
  static inject = ['host', 'settings']
  private providers = new Map<string, Provider>()
  private usageFile: string
  private usageLock = new KeyedMutex()
  private semaphore: AsyncSemaphore
  defaultRoute: Required<Route>

  constructor(ctx: Context, config: {dataDir: string, provider: string, model?: string, maxConcurrentLlm?: number}) {
    super(ctx, 'llm')
    this.usageFile = join(config.dataDir, 'usage.json')
    this.defaultRoute = {provider: config.provider, model: config.model || ''}
    this.semaphore = new AsyncSemaphore(config.maxConcurrentLlm ?? 6)
    ctx.effect(() => {
      void ctx.settings.get().then(s => {
        if (typeof s?.maxConcurrentLlm === 'number') this.semaphore.setLimit(s.maxConcurrentLlm)
      }).catch(() => {})
      const dispose = ctx.on('settings/updated' as any, (s: any) => {
        if (typeof s?.maxConcurrentLlm === 'number') this.semaphore.setLimit(s.maxConcurrentLlm)
      })
      return () => { dispose() }
    }, 'llm:concurrency-sync')
  }

  get concurrency() {
    return {
      limit: this.semaphore.max,
      inFlight: this.semaphore.inFlight,
      queued: this.semaphore.queued,
    }
  }

  setMaxConcurrent(limit: number) {
    this.semaphore.setLimit(limit)
  }

  register(provider: Provider) {
    return this.ctx.effect(() => {
      this.providers.set(provider.id, provider)
      return () => { this.providers.delete(provider.id) }
    }, 'llm:' + provider.id)
  }

  list() {
    return [...this.providers.values()].map(p => ({
      id: p.id,
      label: p.label,
      models: p.models,
      modelProfiles: p.models.map(m => resolveModelProfile(m, p.id)),
      defaultModel: p.defaultModel,
      supportsTools: p.supportsTools,
      remote: p.remote,
    }))
  }

  resolve(route: Route = {}) {
    const id = route.provider || this.defaultRoute.provider
    const provider = this.providers.get(id)
    if (!provider) fail('E_UNAVAILABLE', '未配置模型服务：' + id)
    const model = route.model || (id === this.defaultRoute.provider && this.defaultRoute.model) || provider!.defaultModel
    return {provider: provider!, model}
  }

  async chat(route: Route, req: LlmRequest): Promise<LlmResponse & {provider: string}> {
    const {provider, model} = this.resolve(route)
    const release = await this.semaphore.acquire(req.signal)
    try {
      const res = await provider.chat({...req, model, tools: provider.supportsTools ? req.tools : undefined})
      void this.record(res.usage)
      return {...res, provider: provider.id}
    } finally {
      release()
    }
  }

  private record(u: Usage) {
    if (!u.totalTokens) return Promise.resolve()
    return this.usageLock.run('usage', async () => {
      const month = new Date().toISOString().slice(0, 7)
      const data = await readJSON<{schema: number, months: Record<string, Usage & {calls: number}>}>(this.usageFile, {schema: 1, months: {}})
      const m = data.months[month] || {...zeroUsage(), calls: 0}
      m.promptTokens += u.promptTokens
      m.completionTokens += u.completionTokens
      m.totalTokens += u.totalTokens
      m.cachedTokens = (m.cachedTokens || 0) + (u.cachedTokens || 0)
      m.reasoningTokens = (m.reasoningTokens || 0) + (u.reasoningTokens || 0)
      m.calls++
      data.months[month] = m
      await writeJSON(this.usageFile, data)
    })
  }

  async usage() {
    return readJSON(this.usageFile, {schema: 1, months: {}})
  }
}

// ---------------------------------------------------------------------------
// OpenAI-compatible provider (DeepSeek, Ollama /v1, LM Studio, OpenAI, ...)
// ---------------------------------------------------------------------------

export function openaiCompatible(ctx: Context, opts: {
  id: string, label: string, baseURL: string | (() => Promise<string> | string),
  models: string[], defaultModel: string | (() => Promise<string> | string),
  credential?: string, supportsTools?: boolean, remote?: boolean, timeoutMs?: number,
}): Provider {
  const retryable = new Set([408, 409, 429, 500, 502, 503, 504])
  return {
    id: opts.id, label: opts.label, models: opts.models,
    defaultModel: typeof opts.defaultModel === 'string' ? opts.defaultModel : 'custom',
    supportsTools: opts.supportsTools ?? true, remote: opts.remote ?? true,
    async chat(req) {
      let key: string | null = null
      if (opts.credential) {
        key = await ctx.host.credential(opts.credential)
        if (!key) fail('E_UNAVAILABLE', `尚未配置 ${opts.label} 的密钥`)
      }
      const resolvedBase = (typeof opts.baseURL === 'function' ? await opts.baseURL() : opts.baseURL || '').trim().replace(/\/+$/, '')
      if (!resolvedBase) fail('E_UNAVAILABLE', `尚未在设置中配置 ${opts.label} 的接口地址 (Base URL)`)
      const resolvedDefault = typeof opts.defaultModel === 'function' ? (await opts.defaultModel()) : opts.defaultModel
      const modelName = (req.model && req.model !== 'custom') ? req.model : resolvedDefault
      if (!modelName) fail('E_UNAVAILABLE', `尚未配置 ${opts.label} 的模型名称`)
      const isDeepSeek = opts.id === 'deepseek'
      const isMagpie = opts.id === 'magpie'
      const isGemini = opts.id === 'gemini' || (isMagpie && modelName.startsWith('google/'))
      const effort = req.reasoningEffort || 'medium'
      const stream = !!req.onDelta
      const buildBody = (includeReasoning: boolean, includeToolChoice: boolean) => {
        const lastUserIdx = req.messages.map(m => m.role).lastIndexOf('user')
        const cleanMessages = req.messages.map((m, idx) => {
          if (includeReasoning && idx > lastUserIdx && (isDeepSeek || (isMagpie && modelName.startsWith('deepseek/'))) && m.reasoning_content) {
            return m
          }
          const {reasoning_content: _rc, ...rest} = m
          return rest
        })
        const b: any = {
          model: modelName,
          messages: cleanMessages,
          stream,
          ...(stream ? {stream_options: {include_usage: true}} : {}),
          ...(req.temperature !== undefined && !isGemini ? {temperature: req.temperature} : {}),
          ...(req.maxTokens ? {max_tokens: req.maxTokens} : {}),
          ...(req.json ? {response_format: {type: 'json_object'}} : {}),
        }
        if (includeReasoning && !req.json) {
          if (effort === 'off') {
            if (isDeepSeek || (isMagpie && modelName.startsWith('deepseek/'))) {
              b.thinking = {type: 'disabled'}
            }
          } else {
            // Enable native reasoning / thinking for both DeepSeek V4 and Gemini 4 / 3.x
            b.reasoning_effort = effort
          }
        }
        if (req.tools?.length) {
          b.tools = req.tools.map(t => ({type: 'function', function: {name: t.name, description: t.description, parameters: t.parameters}}))
          if (includeToolChoice) b.tool_choice = req.toolChoice || 'auto'
        }
        return b
      }
      const signal = AbortSignal.any([req.signal || new AbortController().signal, AbortSignal.timeout(opts.timeoutMs || 180000)])
      let res: Response | null = null
      let includeReasoning = true
      let includeToolChoice = true
      for (let attempt = 0; ; attempt++) {
        try {
          res = await fetch(resolvedBase + '/chat/completions', {
            method: 'POST', signal, redirect: 'error',
            headers: {'content-type': 'application/json', ...(key ? {authorization: 'Bearer ' + key} : {})},
            body: JSON.stringify(buildBody(includeReasoning, includeToolChoice)),
          })
        } catch (e: any) {
          if (req.signal?.aborted) throw new HearthError('E_CANCELLED', '已取消')
          if (isMagpie && ['ECONNREFUSED', 'ENETUNREACH'].includes(e?.cause?.code)) {
            throw new HearthError('E_PROVIDER', '本机 Magpie 网关未启动或无法访问，请检查端口 3425 或切换到官方直连。')
          }
          if (attempt >= 2) throw new HearthError('E_PROVIDER', `无法连接 ${opts.label}：${e?.message || e}`)
          await sleep(800 * 2 ** attempt, req.signal)
          continue
        }
        if (res.ok) break
        const detail = (await res.text().catch(() => '')).slice(0, 400)
        // Gracefully fall back if a specific model/gateway rejects reasoning_effort or thinking fields.
        if (res.status === 400 && includeReasoning && /reasoning|thinking|unsupported|unknown/i.test(detail)) {
          includeReasoning = false
          continue
        }
        // Gracefully fall back if a legacy OpenAI-compatible gateway rejects tool_choice.
        if (res.status === 400 && includeToolChoice && /tool_choice/i.test(detail)) {
          includeToolChoice = false
          continue
        }
        if (res.status === 402 && (isDeepSeek || isMagpie)) throw new HearthError('E_PROVIDER', opts.label + ' 的可用余额不足。')
        if (isMagpie && (res.status === 401 || res.status === 403)) throw new HearthError('E_UNAVAILABLE', 'Magpie 网关或其上游服务拒绝了请求，请检查 Magpie 授权。')
        if (res.status === 401 || res.status === 403) throw new HearthError('E_UNAVAILABLE', `${opts.label} 拒绝了密钥（${res.status}）`)
        if (!retryable.has(res.status) || attempt >= 2) throw new HearthError('E_PROVIDER', `${opts.label} 返回 ${res.status}：${detail}`)
        await sleep(800 * 2 ** attempt, req.signal)
      }
      key = null
      return stream ? readStream(res!, req) : readJson(res!)
    },
  }
}

const sleep = (ms: number, signal?: AbortSignal) => new Promise<void>((resolve, reject) => {
  const t = setTimeout(resolve, ms)
  signal?.addEventListener('abort', () => { clearTimeout(t); reject(new HearthError('E_CANCELLED', '已取消')) }, {once: true})
})

export const usageOf = (u: any): Usage => {
  const promptTokens = u?.prompt_tokens || 0
  const completionTokens = u?.completion_tokens || 0
  const totalTokens = u?.total_tokens || (promptTokens + completionTokens)
  const cachedTokens = Number(u?.prompt_tokens_details?.cached_tokens ?? u?.prompt_cache_hit_tokens ?? u?.cached_tokens ?? 0) || 0
  const reasoningTokens = Number(u?.completion_tokens_details?.reasoning_tokens ?? 0) || 0
  return {promptTokens, completionTokens, totalTokens, cachedTokens, reasoningTokens}
}

function parseArgs(raw: string) {
  if (!raw?.trim()) return {}
  try { return JSON.parse(raw) } catch { return {__invalid_json: raw} }
}

async function readJson(res: Response): Promise<LlmResponse> {
  const data: any = await res.json()
  const msg = data.choices?.[0]?.message || {}
  const reasoning = typeof msg.reasoning_content === 'string' ? msg.reasoning_content : (typeof msg.reasoning === 'string' ? msg.reasoning : '')
  return {
    text: msg.content || '',
    ...(reasoning ? {reasoning} : {}),
    toolCalls: (msg.tool_calls || []).map((c: any) => ({id: c.id, name: c.function?.name, args: parseArgs(c.function?.arguments)})),
    usage: usageOf(data.usage), model: data.model, finishReason: data.choices?.[0]?.finish_reason,
  }
}

async function readStream(res: Response, req: LlmRequest): Promise<LlmResponse> {
  const reader = res.body!.getReader()
  const decoder = new TextDecoder()
  let buf = '', text = '', reasoning = '', model = '', finish: string | undefined
  let usage = zeroUsage()
  const calls: {id: string, name: string, args: string}[] = []
  for (;;) {
    const {value, done} = await reader.read()
    if (done) break
    buf += decoder.decode(value, {stream: true})
    let nl: number
    while ((nl = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, nl).trim()
      buf = buf.slice(nl + 1)
      if (!line.startsWith('data:')) continue
      const payload = line.slice(5).trim()
      if (payload === '[DONE]') continue
      let chunk: any
      try { chunk = JSON.parse(payload) } catch { continue }
      model = chunk.model || model
      if (chunk.usage) usage = usageOf(chunk.usage)
      const choice = chunk.choices?.[0]
      if (!choice) continue
      if (choice.finish_reason) finish = choice.finish_reason
      const d = choice.delta || {}
      const rChunk = typeof d.reasoning_content === 'string' ? d.reasoning_content : (typeof d.reasoning === 'string' ? d.reasoning : '')
      if (rChunk) { reasoning += rChunk; req.onReasoningDelta?.(rChunk) }
      if (d.content) { text += d.content; req.onDelta?.(d.content) }
      for (const tc of d.tool_calls || []) {
        const i = tc.index ?? calls.length
        calls[i] = calls[i] || {id: '', name: '', args: ''}
        if (tc.id) calls[i].id = tc.id
        if (tc.function?.name) calls[i].name += tc.function.name
        if (tc.function?.arguments) calls[i].args += tc.function.arguments
      }
    }
  }
  return {text, ...(reasoning ? {reasoning} : {}), toolCalls: calls.filter(Boolean).map((c, i) => ({id: c.id || 'call_' + i, name: c.name, args: parseArgs(c.args)})), usage, model, finishReason: finish}
}

// ---------------------------------------------------------------------------
// Human provider: the clipboard workflow, kept as a first-class, offline fallback.
// ---------------------------------------------------------------------------

export function manualProvider(ctx: Context): Provider {
  return {
    id: 'clipboard', label: '剪贴板（自己粘贴给任意 AI）', models: ['manual'], defaultModel: 'manual', supportsTools: false, remote: false,
    async chat(req) {
      const prompt = req.messages.map(m => m.role === 'system' ? `【说明】\n${m.content}` : m.role === 'user' ? `【我】\n${m.content}` : m.role === 'assistant' ? `【AI】\n${m.content}` : '').filter(Boolean).join('\n\n')
      const answer = await ctx.host.ask('manual', {title: '复制给 AI，再粘贴回复', prompt, json: !!req.json}, req.signal)
      if (!answer || typeof answer.text !== 'string') throw new HearthError('E_CANCELLED', '没有收到粘贴的回复')
      return {text: answer.text, toolCalls: [], usage: zeroUsage(), model: 'manual'}
    },
  }
}

// ---------------------------------------------------------------------------
// Deterministic offline provider for tests, CI and demos. Never claims to be a model.
// ---------------------------------------------------------------------------

export type ScriptStep = Partial<LlmResponse> | ((req: LlmRequest) => Partial<LlmResponse>)

export function scriptedProvider(opts: {id?: string, label?: string, script?: ScriptStep[], fallback?: (req: LlmRequest) => Partial<LlmResponse>} = {}): Provider & {script: ScriptStep[], calls: LlmRequest[]} {
  const script = [...(opts.script || [])]
  const calls: LlmRequest[] = []
  return {
    id: opts.id || 'offline', label: opts.label || '离线演示（不联网，固定规则）', models: ['rules-v1'], defaultModel: 'rules-v1', supportsTools: true, remote: false,
    script, calls,
    async chat(req) {
      calls.push(req)
      if (req.signal?.aborted) throw new HearthError('E_CANCELLED', '已取消')
      const step = script.length ? script.shift()! : opts.fallback || demoBrain
      const out = typeof step === 'function' ? step(req) : step
      const text = out.text || ''
      if (text && req.onDelta) for (const piece of text.match(/.{1,12}/gs) || []) req.onDelta(piece)
      return {text, toolCalls: out.toolCalls || [], usage: out.usage || {promptTokens: 10, completionTokens: 10, totalTokens: 20}, model: 'rules-v1'}
    },
  }
}

/** A tiny rule-based "agent" that exercises the real tool loop end to end. */
export function demoBrain(req: LlmRequest): Partial<LlmResponse> {
  const msgs = req.messages
  const lastUserIdx = msgs.map(m => m.role).lastIndexOf('user')
  const turn = msgs.slice(lastUserIdx + 1)
  const rawUserContent = msgs[lastUserIdx]?.content || ''
  const userText = typeof rawUserContent === 'string' ? rawUserContent : rawUserContent.map(p => p.type === 'text' ? p.text : '').join('\n')
  const rawSysContent = msgs.find(m => m.role === 'system')?.content || ''
  const system = typeof rawSysContent === 'string' ? rawSysContent : ''
  // Model-facing tool names use `_` (e.g. work_read); accept either spelling.
  const key = (n: string) => n.replace(/\./g, '_')
  const toolNames = new Set((req.tools || []).map(t => key(t.name)))
  const used = new Set(turn.filter(m => m.role === 'assistant').flatMap(m => (m.tool_calls || []).map(c => key(c.function.name))))
  const results = turn.filter(m => m.role === 'tool').map(m => { try { return JSON.parse(m.content) } catch { return {} } })
  const call = (name: string, args: any) => ({toolCalls: [{id: 'call_' + key(name) + '_' + turn.length, name: key(name), args}]})
  const has = (n: string) => toolNames.has(key(n))
  const did = (n: string) => used.has(key(n))

  if (req.json) {
    const blocks = [...userText.matchAll(/\[(b\d+)\]\s*([^\n]+)/g)].map(m => ({id: m[1], text: m[2]}))
    return {text: JSON.stringify({edits: blocks.map(b => ({blockId: b.id, after: rewrite(b.text)})), note: '离线规则改写：删去空泛铺垫，保留原话。'})}
  }
  if (has('work.read') && !did('work.read') && /当前(?:打开)?稿件/.test(system)) return call('work.read', {})
  const doc = results.find(r => r?.result?.blocks)?.result
  if (/口播|脚本/.test(userText) && has('script.time') && !did('script.time') && doc) {
    const text = doc.blocks.filter((b: any) => b.kind === 'paragraph').map((b: any) => b.text).join('\n')
    return call('script.time', {text})
  }
  const selected = (/选中段落：([b\d, ]+)/.exec(system)?.[1] || '').split(/[,\s]+/).filter(Boolean)
  if (doc && selected.length && has('work.propose') && !did('work.propose')) {
    const edits = selected.map(id => doc.blocks.find((b: any) => b.id === id)).filter(Boolean).map((b: any) => ({blockId: b.id, after: rewrite(b.text)}))
    return call('work.propose', {edits, rationale: '删去空泛的时代铺垫，从动作写起，原话逐字保留。'})
  }
  const timing = results.find(r => r?.result?.seconds !== undefined)?.result
  if (timing) return {text: `按每分钟 ${timing.rate} 字估算，正文约 ${timing.chars} 字、${timing.seconds} 秒。建议保留开头的提问钩子和两处原话，把中段说明压到两句以内。`}
  const proposal = results.find(r => r?.result?.proposalId)?.result
  if (proposal) return {text: '对照建议已放在正文旁：删掉了空泛的铺垫，原话没有改动。你可以采纳、修改后再采纳，或者直接忽略。'}
  return {text: '（离线演示）我读了当前稿件。选中一段并告诉我想怎么改，我会给出对照建议。'}
}

function rewrite(text: string) {
  const quote = /([「“"『][^」”"』]+[」”"』]\s*(\[@q-[0-9a-z]+\])?)/.exec(text)
  if (quote) return '推门进来的人，身上还带着夜里的凉气。' + quote[1]
  const first = text.split(/(?<=[。！？])/)[0]
  return first.replace(/^(在|当|随着)[^，,]{2,20}[，,]/, '').trim() || text
}
