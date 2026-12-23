// Environment-neutral noe/1 client (Node, WebView, tests). No Node APIs used.
export type Notify = (method: string, params: any) => void

export interface ClientTransport {
  send(message: any): void
  onMessage(handler: (message: any) => void): void
}

export class HearthClient {
  private seq = 0
  private pending = new Map<number | string, {resolve: (v: any) => void, reject: (e: any) => void}>()
  private listeners = new Map<string, Set<(params: any) => void>>()
  private requestHandlers = new Map<string, (params: any) => any>()
  private transport: ClientTransport

  constructor(transport: ClientTransport) {
    this.transport = transport
    transport.onMessage(msg => this.receive(msg))
  }

  /** Answer kernel → client requests such as `host/credential` (host side only). */
  handle(method: string, fn: (params: any) => any) { this.requestHandlers.set(method, fn) }

  on(method: string, fn: (params: any) => void) {
    const set = this.listeners.get(method) || new Set()
    set.add(fn)
    this.listeners.set(method, set)
    return () => set.delete(fn)
  }

  request<T = any>(method: string, params: any = {}): Promise<T> {
    const id = ++this.seq
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, {resolve, reject})
      this.transport.send({jsonrpc: '2.0', id, method, params})
    })
  }

  initialize(client: {name: string, version: string}) {
    return this.request('initialize', {protocolVersion: 'noe/1', client})
  }

  private async receive(msg: any) {
    if (msg.method && msg.id !== undefined && msg.id !== null) {
      const fn = this.requestHandlers.get(msg.method)
      try {
        if (!fn) throw new Error('unsupported ' + msg.method)
        this.transport.send({jsonrpc: '2.0', id: msg.id, result: await fn(msg.params)})
      } catch (e: any) {
        this.transport.send({jsonrpc: '2.0', id: msg.id, error: {code: -32601, message: e?.message || String(e)}})
      }
      return
    }
    if (msg.method) {
      for (const fn of this.listeners.get(msg.method) || []) fn(msg.params)
      for (const fn of this.listeners.get('*') || []) fn({method: msg.method, params: msg.params})
      return
    }
    const p = this.pending.get(msg.id)
    if (!p) return
    this.pending.delete(msg.id)
    if (msg.error) {
      const err: any = new Error(msg.error.message)
      err.code = msg.error.data?.code || msg.error.code
      err.data = msg.error.data
      p.reject(err)
    } else p.resolve(msg.result)
  }
}
