import {Context, Service} from 'cordis'
import Schema from 'schemastery'
import {mkdirSync, readdirSync, statSync, unlinkSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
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
  /** Active model context window size in tokens (e.g. 131072 or 1048576). */
  contextWindow?: number
  /** True inside isolated subagents: confines all fs mutations and shell cwd/writes strictly to OS temp dirs. */
  subagentTmpOnly?: boolean
  /** Dedicated /tmp scratch directory for the active run or subagent. */
  scratchDir?: string
  signal: AbortSignal
  notify(method: string, params: any): void
}

export interface ToolDef<A = any> {
  name: string
  description: string
  parameters: JsonSchema
  /** Optional Schemastery contract for Cordis-native runtime coercion & introspection. */
  schema?: Schema<A>
  /** Logical plugin / capability owner (for System Atlas & runtime introspection). */
  plugin?: string
  risk: Risk
  /** Optional dynamic approval check (e.g. shell.exec auto-allows safe read-only diagnostics; fs.read asks outside spaces). */
  requiresApproval?(args: A, t: ToolContext): boolean
  /** Optional session-scoped grant key. Return null to forbid session-wide persistent approval for this call. */
  sessionGrantKey?(args: A, t: ToolContext): string | null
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
  images?: {dataUrl: string, name?: string}[]
  error?: string
  denied?: boolean
  summary: string
}

const SPILL_DIR = join(tmpdir(), 'noeflare-tool-spill')
const SPILL_MAX_AGE_MS = 24 * 60 * 60 * 1000
let lastSpillCleanupAt = 0

function cleanupOldSpillFiles() {
  const now = Date.now()
  if (now - lastSpillCleanupAt < 10 * 60 * 1000) return
  lastSpillCleanupAt = now
  try {
    for (const name of readdirSync(SPILL_DIR)) {
      const full = join(SPILL_DIR, name)
      const st = statSync(full)
      if (now - st.mtimeMs > SPILL_MAX_AGE_MS) unlinkSync(full)
    }
  } catch {}
}

/**
 * Unified Spill-to-File boundary (DeepSeek Harness pattern):
 * Whenever a tool output exceeds `cap`, persist the complete original text
 * to a temp file and return head + omitted marker + tail + absolute path
 * so the model can inspect any section via `fs_read(path, offset, limit)`
 * without losing content or bloating the context window.
 */
export function spillTextIfNeeded(
  kind: string,
  text: string,
  cap: number,
): {text: string, truncated: boolean, spillPath?: string} {
  const raw = String(text ?? '')
  if (!cap || raw.length <= cap) return {text: raw, truncated: false}
  let spillPath: string | undefined
  try {
    mkdirSync(SPILL_DIR, {recursive: true})
    cleanupOldSpillFiles()
    const safeKind = String(kind || 'tool').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 32)
    spillPath = join(SPILL_DIR, `${Date.now()}-${process.pid}-${Math.random().toString(36).slice(2, 7)}-${safeKind}.txt`)
    writeFileSync(spillPath, raw, 'utf8')
  } catch {}
  const headLen = Math.max(200, Math.floor(cap * 0.65))
  const tailLen = Math.max(100, Math.floor(cap * 0.30))
  const omitted = Math.max(0, raw.length - headLen - tailLen)
  const hint = spillPath
    ? `\n\n...[中间省略 ${omitted} 字符；完整原文已保存至: ${spillPath}，可用 fs_read(path, offset, limit) 分段精读]...\n\n`
    : `\n\n...[中间省略 ${omitted} 字符]...\n\n`
  return {
    text: raw.slice(0, headLen) + hint + raw.slice(raw.length - tailLen),
    truncated: true,
    spillPath,
  }
}

const LEGACY_TOOL_ALIASES: Record<string, string> = {
  'fuel.list': 'corpus.list',
  'fuel_list': 'corpus.list',
  'fuel.search': 'corpus.search',
  'fuel_search': 'corpus.search',
  'fuel.read': 'corpus.read',
  'fuel_read': 'corpus.read',
  'fuel.backlinks': 'corpus.backlinks',
  'fuel_backlinks': 'corpus.backlinks',
  'fuel.update': 'corpus.update',
  'fuel_update': 'corpus.update',
  'fuel.add': 'corpus.add',
  'fuel_add': 'corpus.add',
}

/** JSON-Schema subset validator; strips unknown properties unless additionalProperties is permitted. */
export function validate(schema: JsonSchema, value: any, path = '参数'): {value: any, error?: string} {
  const t = schema.type
  if (value === undefined || value === null) return {value, error: `${path} 缺失`}
  if (t === 'object') {
    if (typeof value !== 'object' || Array.isArray(value)) return {value, error: `${path} 应为对象`}
    const out: any = {}
    for (const key of schema.required || []) if (value[key] === undefined || value[key] === null) return {value, error: `${path}.${key} 缺失`}
    const props = schema.properties || {}
    if (Object.keys(props).length === 0) return {value: {...value}}
    for (const [key, sub] of Object.entries(props)) {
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
    if (schema.maxLength && value.length > schema.maxLength) {
      if (path === '参数.command') {
        return {value, error: `${path} 过长（上限 ${schema.maxLength}）；如需创建或修改代码/SVG/HTML/文本文件，请改用 fs_write、fs_edit 或 fs_patch 工具，不要通过 shell_exec 写入长内容。`}
      }
      return {value, error: `${path} 过长（上限 ${schema.maxLength}）`}
    }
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
 * Cordis-scoped Tool Registry. Any plugin (built-in vertical domain plugins, MCP servers,
 * or dynamic extensions) registers tools via `ctx.tools.register(def)` with automatic
 * cleanup on plugin unload.
 */
export class Tools extends Service {
  static inject = ['policy']
  private defs = new Map<string, ToolDef>()

  constructor(ctx: Context) { super(ctx, 'tools') }

  register(def: ToolDef) {
    return this.ctx.effect(() => {
      if (this.defs.has(def.name)) {
        throw new Error('duplicate tool ' + def.name)
      }
      this.defs.set(def.name, def)
      return () => { this.defs.delete(def.name) }
    }, 'tool:' + def.name)
  }

  get(name: string) { return this.defs.get(this.resolveName(name)) }

  list() {
    return [...this.defs.values()].map(d => ({
      name: d.name,
      description: d.description,
      risk: d.risk,
      plugin: d.plugin || 'core',
    }))
  }

  /** Tools visible to the model: available in context and not hard-denied by policy. */
  specs(t: ToolContext, allow?: string[]): ToolSpec[] {
    return [...this.defs.values()]
      .filter(d => (!allow || allow.includes(d.name)) && (d.available?.(t) ?? true) && this.ctx.policy.decide(d, t) !== 'deny')
      .map(d => ({name: d.name.replace(/\./g, '_'), description: d.description, parameters: d.parameters}))
  }

  /** Check if a tool call can safely execute in parallel without blocking on user prompts or file writes. */
  canParallelize(call: ToolCall, t: ToolContext): boolean {
    const def = this.get(call.name)
    if (!def) return false
    if (def.name === 'ask_user' || def.name === 'todo.update') return false
    if (def.risk !== 'read') return false
    return this.ctx.policy.decide(def, t, call.args) === 'allow'
  }

  /** Model-facing names use `_` instead of `.` for provider compatibility; legacy `fuel_*` maps to `corpus.*`. */
  resolveName(name: string) {
    if (LEGACY_TOOL_ALIASES[name]) return LEGACY_TOOL_ALIASES[name]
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
    let cleanArgs = v.value
    if (def.schema) {
      try { cleanArgs = def.schema(cleanArgs) } catch (e: any) {
        return {ok: false, error: `参数校验未通过：${e?.message || e}`, summary: `${name} 参数无效`}
      }
    }
    const authorized = await this.ctx.policy.authorize(def, cleanArgs, t, call.id)
    if (!authorized) {
      const msg = t.subagentTmpOnly
        ? '子智能体不支持交互审批：仅允许只读访问已挂载工作区及在 /tmp 临时目录读写和运行常规脚本（正式文稿请交回主智能体创建）。'
        : '用户或策略拒绝了这次操作。不要重试同样的操作，换一种方式或询问用户。'
      return {ok: false, denied: true, error: msg, summary: `${name} 被拒绝`}
    }
    const timeout = AbortSignal.timeout(def.timeoutMs || 60000)
    const signal = AbortSignal.any([t.signal, timeout])
    try {
      const rawResult = await Promise.race([
        def.run(cleanArgs, {...t, signal}),
        new Promise((_, reject) => signal.addEventListener('abort', () => reject(new HearthError(t.signal.aborted ? 'E_CANCELLED' : 'E_LIMIT', t.signal.aborted ? '已取消' : '工具执行超时')), {once: true})),
      ])
      // Strip multimodal image payloads onto ToolOutcome.images so base64 never pollutes JSONL logs
      let result = rawResult
      let images: {dataUrl: string, name?: string}[] | undefined
      if (rawResult && typeof rawResult === 'object' && Array.isArray((rawResult as any).__toolImages)) {
        const {__toolImages, ...rest} = rawResult as any
        const valid = __toolImages.filter((im: any) => typeof im?.dataUrl === 'string' && /^data:image\//i.test(im.dataUrl))
        if (valid.length) images = valid
        result = rest
      }
      // Detect explicit tool-level failure payloads (e.g. shell.exec non-zero exitCode, MCP isError)
      const innerFailed = !!(result && typeof result === 'object' && !Array.isArray(result) && (result as any).ok === false)
      if (innerFailed) {
        const rAny = result as any
        const rawErr =
          (typeof rAny.error === 'string' && rAny.error.trim()) ||
          (typeof rAny.output === 'string' && rAny.output.trim()) ||
          (typeof rAny.content === 'string' && rAny.content.trim()) ||
          `${name} 执行失败`
        return {
          ok: false,
          result,
          error: truncate(rawErr, 2000),
          ...(images ? {images} : {}),
          summary: def.summarize?.(cleanArgs, result) || `${name} 失败`,
        }
      }
      return {ok: true, result, ...(images ? {images} : {}), summary: def.summarize?.(cleanArgs, result) || name}
    } catch (e) {
      const err = toHearthError(e)
      if (err.code === 'E_CANCELLED') throw err
      return {ok: false, error: truncate(err.message, 2000), summary: `${name} 失败：${truncate(err.message, 60)}`}
    }
  }
}

export {Schema}
