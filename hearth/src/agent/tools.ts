import {Context, Service} from 'cordis'
import {HearthError, toHearthError} from '../core/errors.ts'
import {truncate} from '../core/util.ts'
import type {ToolCall} from '../session/store.ts'
import type {ToolSpec} from './llm.ts'

declare module 'cordis' {
  interface Context {
    tools: Tools
  }
}

/** read: no side effects · propose: creates a reviewable proposal · write: changes files directly */
export type Risk = 'read' | 'propose' | 'write'
export type PolicyPreset = 'suggest' | 'draft' | 'managed'

export interface ToolContext {
  spaceId: string
  workId: string | null
  sessionId: string | null
  runId: string | null
  policy: PolicyPreset
  selection?: {workId: string, blockIds: string[], version: string}
  signal: AbortSignal
  notify(method: string, params: any): void
}

export interface ToolDef<A = any> {
  name: string
  description: string
  parameters: JsonSchema
  risk: Risk
  timeoutMs?: number
  available?(t: ToolContext): boolean
  run(args: A, t: ToolContext): Promise<any>
  summarize?(args: A, result: any): string
}

export type JsonSchema = {
  type: 'object' | 'string' | 'number' | 'integer' | 'boolean' | 'array'
  description?: string
  properties?: Record<string, JsonSchema>
  required?: string[]
  items?: JsonSchema
  enum?: any[]
  maxLength?: number
  minItems?: number
  maxItems?: number
  minimum?: number
  maximum?: number
}

export interface ToolOutcome {
  ok: boolean
  result?: any
  error?: string
  denied?: boolean
  summary: string
}

/** Minimal JSON-Schema subset validator; strips unknown properties. */
export function validate(schema: JsonSchema, value: any, path = '参数'): {value: any, error?: string} {
  const t = schema.type
  if (value === undefined || value === null) return {value, error: `${path} 缺失`}
  if (t === 'object') {
    if (typeof value !== 'object' || Array.isArray(value)) return {value, error: `${path} 应为对象`}
    const out: any = {}
    for (const key of schema.required || []) if (value[key] === undefined || value[key] === null) return {value, error: `${path}.${key} 缺失`}
    for (const [key, sub] of Object.entries(schema.properties || {})) {
      if (value[key] === undefined || value[key] === null) continue
      const r = validate(sub, value[key], `${path}.${key}`)
      if (r.error) return r
      out[key] = r.value
    }
    return {value: out}
  }
  if (t === 'array') {
    if (!Array.isArray(value)) return {value, error: `${path} 应为数组`}
    if (schema.minItems !== undefined && value.length < schema.minItems) return {value, error: `${path} 至少 ${schema.minItems} 项`}
    if (schema.maxItems !== undefined && value.length > schema.maxItems) return {value, error: `${path} 至多 ${schema.maxItems} 项`}
    const out = []
    for (let i = 0; i < value.length; i++) {
      const r = schema.items ? validate(schema.items, value[i], `${path}[${i}]`) : {value: value[i]}
      if (r.error) return r
      out.push(r.value)
    }
    return {value: out}
  }
  if (t === 'string') {
    if (typeof value !== 'string') return {value, error: `${path} 应为字符串`}
    if (schema.maxLength && value.length > schema.maxLength) return {value, error: `${path} 过长（上限 ${schema.maxLength}）`}
  } else if (t === 'number' || t === 'integer') {
    const n = typeof value === 'string' && value.trim() !== '' ? Number(value) : value
    if (typeof n !== 'number' || Number.isNaN(n) || (t === 'integer' && !Number.isInteger(n))) return {value, error: `${path} 应为${t === 'integer' ? '整数' : '数字'}`}
    if (schema.minimum !== undefined && n < schema.minimum) return {value, error: `${path} 不能小于 ${schema.minimum}`}
    if (schema.maximum !== undefined && n > schema.maximum) return {value, error: `${path} 不能大于 ${schema.maximum}`}
    value = n
  } else if (t === 'boolean') {
    if (typeof value !== 'boolean') return {value, error: `${path} 应为布尔值`}
  }
  if (schema.enum && !schema.enum.includes(value)) return {value, error: `${path} 只能是 ${schema.enum.join(' / ')}`}
  return {value}
}

/**
 * Tool registry. Every UI command that Noe can perform is a tool here, so the
 * same validation, policy and audit path applies to people and to the agent.
 */
export class Tools extends Service {
  static inject = ['policy']
  private defs = new Map<string, ToolDef>()

  constructor(ctx: Context) { super(ctx, 'tools') }

  register(def: ToolDef) {
    return this.ctx.effect(() => {
      if (this.defs.has(def.name)) throw new Error('duplicate tool ' + def.name)
      this.defs.set(def.name, def)
      return () => { this.defs.delete(def.name) }
    }, 'tool:' + def.name)
  }

  get(name: string) { return this.defs.get(name) }

  list() { return [...this.defs.values()].map(d => ({name: d.name, description: d.description, risk: d.risk})) }

  /** Tools visible to the model: available in context and not hard-denied by policy. */
  specs(t: ToolContext, allow?: string[]): ToolSpec[] {
    return [...this.defs.values()]
      .filter(d => (!allow || allow.includes(d.name)) && (d.available?.(t) ?? true) && this.ctx.policy.decide(d, t) !== 'deny')
      .map(d => ({name: d.name.replace(/\./g, '_'), description: d.description, parameters: d.parameters}))
  }

  /** Model-facing names use `_` instead of `.` for provider compatibility. */
  resolveName(name: string) {
    if (this.defs.has(name)) return name
    for (const k of this.defs.keys()) if (k.replace(/\./g, '_') === name) return k
    return name
  }

  async execute(call: ToolCall, t: ToolContext): Promise<ToolOutcome> {
    const name = this.resolveName(call.name)
    const def = this.defs.get(name)
    if (!def) return {ok: false, error: `没有名为 ${call.name} 的工具`, summary: `未知工具 ${call.name}`}
    if (def.available && !def.available(t)) return {ok: false, error: '该工具在当前上下文不可用', summary: `${name} 不可用`}
    if (call.args?.__invalid_json !== undefined) return {ok: false, error: '参数不是合法 JSON，请重新生成', summary: `${name} 参数无效`}
    const v = validate(def.parameters, call.args ?? {})
    if (v.error) return {ok: false, error: v.error, summary: `${name} 参数无效`}
    const authorized = await this.ctx.policy.authorize(def, v.value, t, call.id)
    if (!authorized) return {ok: false, denied: true, error: '用户或策略拒绝了这次操作。不要重试同样的操作，换一种方式或询问用户。', summary: `${name} 被拒绝`}
    const timeout = AbortSignal.timeout(def.timeoutMs || 60000)
    const signal = AbortSignal.any([t.signal, timeout])
    try {
      const result = await Promise.race([
        def.run(v.value, {...t, signal}),
        new Promise((_, reject) => signal.addEventListener('abort', () => reject(new HearthError(t.signal.aborted ? 'E_CANCELLED' : 'E_LIMIT', t.signal.aborted ? '已取消' : '工具执行超时')), {once: true})),
      ])
      return {ok: true, result, summary: def.summarize?.(v.value, result) || name}
    } catch (e) {
      const err = toHearthError(e)
      if (err.code === 'E_CANCELLED') throw err
      return {ok: false, error: truncate(err.message, 2000), summary: `${name} 失败：${truncate(err.message, 60)}`}
    }
  }
}
