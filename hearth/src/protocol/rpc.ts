import {Context, Service} from 'cordis'
import type Schema from 'schemastery'
import {HearthError, fail, toHearthError} from '../core/errors.ts'

export const PROTOCOL_VERSION = 'noe/1'

declare module 'cordis' {
  interface Context {
    rpc: Rpc
  }
}

export type JsonRpcMessage = {
  jsonrpc: '2.0'
  id?: number | string | null
  method?: string
  params?: any
  result?: any
  error?: {code: number, message: string, data?: any}
}

/** A bidirectional message channel. The kernel never assumes stdio. */
export interface Transport {
  send(message: JsonRpcMessage): void
  onMessage(handler: (message: JsonRpcMessage) => void): void
  close?(): void
}

export type MethodHandler = (params: any, meta: {method: string}) => unknown | Promise<unknown>

export interface MethodOptions {
  /** Surface that may call this method. `host` methods are refused from the UI channel tag. */
  audience?: 'ui' | 'host'
  description?: string
  plugin?: string
  schema?: Schema<any>
}

/** NDJSON over a pair of streams: one JSON-RPC message per line. */
export class StreamTransport implements Transport {
  private handler: ((m: JsonRpcMessage) => void) | null = null
  private queue: JsonRpcMessage[] = []
  private buffer = ''
  private input: NodeJS.ReadableStream
  private output: NodeJS.WritableStream
  constructor(input: NodeJS.ReadableStream, output: NodeJS.WritableStream) {
    this.input = input
    this.output = output
    input.setEncoding?.('utf8')
    input.on('data', (chunk: string) => {
      this.buffer += chunk
      let nl: number
      while ((nl = this.buffer.indexOf('\n')) >= 0) {
        const line = this.buffer.slice(0, nl).trim()
        this.buffer = this.buffer.slice(nl + 1)
        if (!line) continue
        let msg: JsonRpcMessage
        try { msg = JSON.parse(line) } catch {
          this.send({jsonrpc: '2.0', id: null, error: {code: -32700, message: 'Parse error'}})
          continue
        }
        if (this.handler) this.handler(msg)
        else this.queue.push(msg)
      }
    })
  }
  send(message: JsonRpcMessage) { this.output.write(JSON.stringify(message) + '\n') }
  onMessage(handler: (m: JsonRpcMessage) => void) {
    this.handler = handler
    while (this.queue.length) handler(this.queue.shift()!)
  }
}

/** Paired in-memory transports for tests and in-process embedding. */
export function memoryPair(): [Transport, Transport] {
  let a: ((m: JsonRpcMessage) => void) | null = null
  let b: ((m: JsonRpcMessage) => void) | null = null
  const qa: JsonRpcMessage[] = [], qb: JsonRpcMessage[] = []
  const clone = (m: JsonRpcMessage) => JSON.parse(JSON.stringify(m))
  return [
    {
      send: m => queueMicrotask(() => { const c = clone(m); if (b) b(c); else qb.push(c) }),
      onMessage: h => { a = h; while (qa.length) h(qa.shift()!) },
    },
    {
      send: m => queueMicrotask(() => { const c = clone(m); if (a) a(c); else qa.push(c) }),
      onMessage: h => { b = h; while (qb.length) h(qb.shift()!) },
    },
  ]
}

interface Pending { resolve: (v: any) => void, reject: (e: any) => void, timer?: NodeJS.Timeout }

/**
 * JSON-RPC 2.0 endpoint. Services register methods through `ctx.rpc.method`,
 * which is a Cordis effect: unloading a plugin removes its methods.
 */
export class Rpc extends Service {
  private methods = new Map<string, {handler: MethodHandler, options: MethodOptions}>()
  private pending = new Map<number, Pending>()
  private seq = 0
  private transport: Transport | null = null
  private methodsNotifyQueued = false
  initialized = false
  clientInfo: any = null

  constructor(ctx: Context) {
    super(ctx, 'rpc')
  }

  attach(transport: Transport) {
    this.transport = transport
    transport.onMessage(m => { void this.receive(m) })
  }

  /** Broadcast updated UI-callable RPC list so the Electron host allowlist updates live. */
  notifyMethodsChanged() {
    if (!this.initialized || !this.transport || this.methodsNotifyQueued) return
    this.methodsNotifyQueued = true
    queueMicrotask(() => {
      this.methodsNotifyQueued = false
      const methods = this.list().filter(x => x.audience !== 'host').map(x => x.name)
      this.notify('rpc/methodsChanged', {methods})
    })
  }

  method(name: string, handler: MethodHandler, options: MethodOptions = {}) {
    return this.ctx.effect(() => {
      if (this.methods.has(name)) {
        throw new Error('duplicate rpc method ' + name)
      }
      this.methods.set(name, {handler, options})
      this.notifyMethodsChanged()
      return () => {
        this.methods.delete(name)
        this.notifyMethodsChanged()
      }
    }, 'rpc:' + name)
  }

  list() {
    return [...this.methods.entries()].map(([name, m]) => ({
      name,
      audience: m.options.audience || 'ui',
      description: m.options.description,
      plugin: m.options.plugin || 'core',
    }))
  }

  /** Fire-and-forget notification to the client (UI/host). */
  notify(method: string, params: unknown) {
    this.transport?.send({jsonrpc: '2.0', method, params})
  }

  /** Kernel → client request, e.g. `host/credential`. */
  request<T = any>(method: string, params: unknown, timeoutMs = 15000): Promise<T> {
    if (!this.transport) return Promise.reject(new HearthError('E_UNAVAILABLE', '没有连接宿主'))
    const id = ++this.seq
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        reject(new HearthError('E_UNAVAILABLE', `宿主未在 ${timeoutMs}ms 内响应 ${method}`))
      }, timeoutMs)
      this.pending.set(id, {resolve, reject, timer})
      this.transport!.send({jsonrpc: '2.0', id, method, params})
    })
  }

  /** Invoke a registered method in-process (CLI, tests). */
  async call(method: string, params: any = {}) {
    const entry = this.methods.get(method)
    if (!entry) fail('E_NOT_FOUND', '未知方法 ' + method)
    let clean = params ?? {}
    if (entry!.options.schema) {
      try { clean = entry!.options.schema(clean) } catch (e: any) { fail('E_INVALID', `参数错误 (${method})：${e?.message || e}`) }
    }
    return await entry!.handler(clean, {method})
  }

  private async receive(msg: JsonRpcMessage) {
    if (msg.method === undefined) {
      // Response to a kernel-initiated request.
      const p = typeof msg.id === 'number' ? this.pending.get(msg.id) : undefined
      if (!p) return
      this.pending.delete(msg.id as number)
      clearTimeout(p.timer)
      if (msg.error) p.reject(new HearthError(msg.error.data?.code || 'E_UNAVAILABLE', msg.error.message))
      else p.resolve(msg.result)
      return
    }
    const isRequest = msg.id !== undefined && msg.id !== null
    const reply = (body: Partial<JsonRpcMessage>) => { if (isRequest) this.transport?.send({jsonrpc: '2.0', id: msg.id, ...body}) }
    try {
      if (msg.method !== 'initialize' && !this.initialized) fail('E_INVALID', '请先调用 initialize')
      const result = await this.call(msg.method, msg.params)
      reply({result: result === undefined ? null : result})
    } catch (e) {
      const err = toHearthError(e)
      if (err.code === 'E_INTERNAL') {
        this.ctx.logger?.('hearth')?.error?.(`${msg.method}: ${err.stack || err.message}`)
        this.ctx.emit('hearth/log' as any, 'error', `${msg.method}: ${err.stack || err.message}`)
      }
      reply({error: err.toJSON()})
    }
  }
}
