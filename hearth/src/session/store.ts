import {Context, Service} from 'cordis'
import {appendFile, mkdir, readFile, readdir, rename} from 'node:fs/promises'
import {join, dirname} from 'node:path'
import {fail} from '../core/errors.ts'
import {shortId, now, KeyedMutex, exists, truncate} from '../core/util.ts'

declare module 'cordis' {
  interface Context {
    sessions: Sessions
  }
}

export const SESSION_SCHEMA = 1

export type SessionKind = 'thread' | 'exploration'

export interface SessionHeader {
  type: 'header'
  schema: number
  id: string
  kind: SessionKind
  spaceId: string
  workId: string | null
  title: string
  createdAt: number
  forkOf?: {sessionId: string, seq: number}
}

export interface ToolCall { id: string, name: string, args: any }

export type SessionEventBody =
  | {type: 'user', text: string, selection?: {workId: string, blockIds: string[], version: string}, attachments?: string[]}
  | {type: 'assistant', text: string, toolCalls?: ToolCall[], model?: string}
  | {type: 'tool', callId: string, name: string, ok: boolean, result?: any, error?: string, summary?: string}
  | {type: 'proposal', proposalId: string, workId: string | null, summary: string}
  | {type: 'proposal.resolved', proposalId: string, decision: 'accepted' | 'rejected' | 'stale' | 'undone'}
  | {type: 'approval', approvalId: string, tool: string, decision: 'allow' | 'deny' | 'timeout'}
  | {type: 'run', runId: string, phase: 'start' | 'end', reason?: string, usage?: Usage, model?: string, provider?: string}
  | {type: 'todo', items: {text: string, done: boolean}[]}
  | {type: 'title', title: string}
  | {type: 'compaction', summary: string, uptoSeq: number}

export type SessionEvent = SessionEventBody & {seq: number, ts: number}

export interface Usage { promptTokens: number, completionTokens: number, totalTokens: number }

export function estimateTokens(text: string): number {
  if (!text) return 0
  let cjk = 0, ascii = 0
  for (let i = 0; i < text.length; i++) {
    if (text.charCodeAt(i) > 127) cjk++
    else ascii++
  }
  return Math.ceil(cjk / 1.5 + ascii / 4)
}

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant' | 'tool'
  content: string
  tool_calls?: {id: string, type: 'function', function: {name: string, arguments: string}}[]
  tool_call_id?: string
}

/** Forward-only migrations for stored sessions. Index n migrates schema n → n+1. */
const migrations: ((h: any, events: any[]) => {header: any, events: any[]})[] = []

function migrate(header: any, events: any[]) {
  let h = header, e = events
  for (let v = h.schema || 1; v < SESSION_SCHEMA; v++) ({header: h, events: e} = migrations[v - 1](h, e))
  return {header: {...h, schema: SESSION_SCHEMA} as SessionHeader, events: e as SessionEvent[]}
}

interface Loaded { header: SessionHeader, events: SessionEvent[], path: string }

/**
 * Append-only JSONL event logs under `<space>/.noeflare/sessions/<work>/<id>.jsonl`.
 * Line 1 is an immutable header; titles, todos etc. are projections of later events.
 */
export class Sessions extends Service {
  static inject = ['spaces']
  private mutex = new KeyedMutex()
  private cache = new Map<string, Loaded>()
  private paths = new Map<string, string>()

  constructor(ctx: Context) { super(ctx, 'sessions') }

  private async dir(spaceId: string) { return join(await this.ctx.spaces.privateDir(spaceId), 'sessions') }
  private bucket = (workId: string | null) => (workId || '_space').replace(/[^\w-]/g, '_')

  async create(input: {spaceId: string, workId?: string | null, title?: string, kind?: SessionKind, forkOf?: SessionHeader['forkOf']}) {
    const header: SessionHeader = {
      type: 'header', schema: SESSION_SCHEMA, id: shortId('ss'), kind: input.kind || (input.workId ? 'thread' : 'exploration'),
      spaceId: input.spaceId, workId: input.workId || null, title: (input.title || '新对话').slice(0, 80), createdAt: now(),
      ...(input.forkOf ? {forkOf: input.forkOf} : {}),
    }
    const path = join(await this.dir(input.spaceId), this.bucket(header.workId), header.id + '.jsonl')
    await mkdir(dirname(path), {recursive: true})
    await appendFile(path, JSON.stringify(header) + '\n', {flag: 'wx'})
    this.paths.set(header.id, path)
    this.cache.set(header.id, {header, events: [], path})
    return header
  }

  private async locate(spaceId: string, sessionId: string) {
    if (!/^ss_[a-z0-9]{6,32}$/.test(sessionId)) fail('E_INVALID', '会话编号无效')
    const known = this.paths.get(sessionId)
    if (known && await exists(known)) return known
    const root = await this.dir(spaceId)
    for (const b of await readdir(root).catch(() => [] as string[])) {
      if (b.startsWith('.')) continue
      const p = join(root, b, sessionId + '.jsonl')
      if (await exists(p)) { this.paths.set(sessionId, p); return p }
    }
    return fail('E_NOT_FOUND', '找不到会话：' + sessionId)
  }

  async read(spaceId: string, sessionId: string): Promise<Loaded> {
    const hit = this.cache.get(sessionId)
    if (hit && hit.header.spaceId === spaceId) return hit
    const path = await this.locate(spaceId, sessionId)
    const lines = (await readFile(path, 'utf8')).split('\n').filter(Boolean)
    const parsed: any[] = []
    for (const line of lines) { try { parsed.push(JSON.parse(line)) } catch { /* tolerate a torn last line */ } }
    if (!parsed.length || parsed[0].type !== 'header') fail('E_INTERNAL', '会话文件损坏：' + sessionId)
    const {header, events} = migrate(parsed[0], parsed.slice(1))
    const loaded = {header, events, path}
    this.cache.set(sessionId, loaded)
    if (this.cache.size > 64) this.cache.delete(this.cache.keys().next().value!)
    return loaded
  }

  async append(spaceId: string, sessionId: string, bodies: SessionEventBody[]) {
    return this.mutex.run(sessionId, async () => {
      const s = await this.read(spaceId, sessionId)
      let seq = s.events.length ? s.events[s.events.length - 1].seq : 0
      const events = bodies.map(b => ({...b, seq: ++seq, ts: now()}) as SessionEvent)
      await appendFile(s.path, events.map(e => JSON.stringify(e)).join('\n') + '\n')
      s.events.push(...events)
      return events
    })
  }

  /** Branch a new session that inherits events up to and including `uptoSeq`. */
  async fork(spaceId: string, sessionId: string, uptoSeq: number, title?: string) {
    const src = await this.read(spaceId, sessionId)
    const keep = src.events.filter(e => e.seq <= uptoSeq && e.type !== 'run' && e.type !== 'approval')
    const header = await this.create({
      spaceId, workId: src.header.workId, kind: src.header.kind,
      title: title || this.summary(src).title + ' · 分叉', forkOf: {sessionId, seq: uptoSeq},
    })
    if (keep.length) await this.append(spaceId, header.id, keep.map(({seq, ts, ...body}) => body as SessionEventBody))
    return header
  }

  async archive(spaceId: string, sessionId: string) {
    const path = await this.locate(spaceId, sessionId)
    const trash = join(await this.dir(spaceId), '.trash')
    await mkdir(trash, {recursive: true})
    await rename(path, join(trash, sessionId + '.jsonl'))
    this.cache.delete(sessionId)
    this.paths.delete(sessionId)
    return true
  }

  summary(s: Loaded) {
    let title = s.header.title, turns = 0, todo: {text: string, done: boolean}[] = [], lastUser = ''
    let usage: Usage = {promptTokens: 0, completionTokens: 0, totalTokens: 0}
    for (const e of s.events) {
      if (e.type === 'title') title = e.title
      if (e.type === 'user') { turns++; lastUser = e.text }
      if (e.type === 'todo') todo = e.items
      if (e.type === 'run' && e.usage) {
        usage = {promptTokens: usage.promptTokens + e.usage.promptTokens, completionTokens: usage.completionTokens + e.usage.completionTokens, totalTokens: usage.totalTokens + e.usage.totalTokens}
      }
    }
    const updatedAt = s.events.length ? s.events[s.events.length - 1].ts : s.header.createdAt
    return {...s.header, title, turns, updatedAt, todo, usage, preview: lastUser.slice(0, 80)}
  }

  async list(spaceId: string, filter: {workId?: string | null, kind?: SessionKind} = {}) {
    const root = await this.dir(spaceId)
    const buckets = filter.workId !== undefined ? [this.bucket(filter.workId)] : (await readdir(root).catch(() => [] as string[])).filter(b => !b.startsWith('.'))
    const out = []
    for (const b of buckets) {
      for (const f of await readdir(join(root, b)).catch(() => [] as string[])) {
        if (!f.endsWith('.jsonl')) continue
        try {
          const s = await this.read(spaceId, f.replace(/\.jsonl$/, ''))
          if (filter.kind && s.header.kind !== filter.kind) continue
          out.push(this.summary(s))
        } catch { /* skip unreadable */ }
      }
    }
    return out.sort((a, b) => b.updatedAt - a.updatedAt)
  }

  /**
   * Project events into provider messages. Interrupted turns (tool calls with no
   * result, e.g. after a crash or cancel) are closed with synthetic results so the
   * transcript stays valid for every provider.
   */
  toMessages(events: SessionEvent[], opts: {maxChars?: number} = {}): ChatMessage[] {
    const out: ChatMessage[] = []
    let open: Map<string, string> | null = null
    const closeOpen = () => {
      if (!open) return
      for (const [id] of open) out.push({role: 'tool', tool_call_id: id, content: JSON.stringify({ok: false, error: '该步骤被中断，未执行'})})
      open = null
    }
    const startAt = (() => {
      const c = [...events].reverse().find(e => e.type === 'compaction') as any
      if (c) out.push({role: 'user', content: `（以下为早前对话的摘要）\n${c.summary}`}, {role: 'assistant', content: '好的，我已了解之前的讨论。'})
      return c ? c.uptoSeq : 0
    })()
    for (const e of events) {
      if (e.seq <= startAt) continue
      if (e.type === 'user') {
        closeOpen()
        out.push({role: 'user', content: e.text})
      } else if (e.type === 'assistant') {
        closeOpen()
        const msg: ChatMessage = {role: 'assistant', content: e.text || ''}
        if (e.toolCalls?.length) {
          msg.tool_calls = e.toolCalls.map(c => ({id: c.id, type: 'function', function: {name: c.name, arguments: JSON.stringify(c.args ?? {})}}))
          open = new Map(e.toolCalls.map(c => [c.id, c.name]))
        }
        out.push(msg)
      } else if (e.type === 'tool') {
        if (open?.has(e.callId)) {
          open.delete(e.callId)
          out.push({role: 'tool', tool_call_id: e.callId, content: truncate(JSON.stringify(e.ok ? {ok: true, result: e.result} : {ok: false, error: e.error}), opts.maxChars || 12000)})
          if (!open.size) open = null
        }
      }
    }
    closeOpen()
    return out
  }

  async stats(spaceId: string, sessionId: string) {
    const s = await this.read(spaceId, sessionId)
    const sum = this.summary(s)
    const msgs = this.toMessages(s.events)
    const estimatedTokens = msgs.reduce((n, m) => n + estimateTokens(m.content || '') + 8, 0)
    const lastCompaction = [...s.events].reverse().find(e => e.type === 'compaction') as any
    const openRuns = new Set<string>()
    for (const e of s.events) {
      if (e.type === 'run' && e.phase === 'start') openRuns.add(e.runId)
      if (e.type === 'run' && e.phase === 'end') openRuns.delete(e.runId)
    }
    return {
      sessionId,
      turns: sum.turns,
      eventCount: s.events.length,
      estimatedTokens,
      compactedAtSeq: lastCompaction?.uptoSeq || 0,
      hasInterruptedRun: openRuns.size > 0,
      totalUsage: sum.usage,
    }
  }

  async compact(spaceId: string, sessionId: string, summary: string, uptoSeq: number) {
    const clean = summary.trim().slice(0, 6000)
    if (!clean) fail('E_INVALID', '摘要不能为空')
    await this.append(spaceId, sessionId, [{type: 'compaction', summary: clean, uptoSeq}])
    return this.stats(spaceId, sessionId)
  }

  async search(spaceId: string, query: string, limit = 12) {
    const q = (query || '').trim().toLowerCase()
    if (!q) return []
    const root = await this.dir(spaceId)
    const buckets = (await readdir(root).catch(() => [] as string[])).filter(b => !b.startsWith('.'))
    const hits: {sessionId: string, workId: string | null, title: string, kind: SessionKind, seq: number, role: string, snippet: string, ts: number}[] = []
    for (const b of buckets) {
      for (const f of await readdir(join(root, b)).catch(() => [] as string[])) {
        if (!f.endsWith('.jsonl')) continue
        try {
          const s = await this.read(spaceId, f.replace(/\.jsonl$/, ''))
          const sum = this.summary(s)
          const titleHit = sum.title.toLowerCase().includes(q)
          let matched = 0
          for (const e of [...s.events].reverse()) {
            if (e.type !== 'user' && e.type !== 'assistant' && e.type !== 'compaction') continue
            const raw = e.type === 'compaction' ? e.summary : (e.text || '')
            const idx = raw.toLowerCase().indexOf(q)
            if (idx >= 0) {
              const start = Math.max(0, idx - 40)
              const end = Math.min(raw.length, idx + q.length + 80)
              hits.push({
                sessionId: s.header.id,
                workId: s.header.workId,
                title: sum.title,
                kind: s.header.kind,
                seq: e.seq,
                role: e.type,
                snippet: (start > 0 ? '…' : '') + raw.slice(start, end) + (end < raw.length ? '…' : ''),
                ts: e.ts,
              })
              matched++
              if (matched >= 2) break
            }
          }
          if (!matched && titleHit) {
            hits.push({
              sessionId: s.header.id,
              workId: s.header.workId,
              title: sum.title,
              kind: s.header.kind,
              seq: 0,
              role: 'title',
              snippet: sum.preview || sum.title,
              ts: sum.updatedAt,
            })
          }
        } catch { /* skip */ }
      }
    }
    return hits.sort((a, b) => b.ts - a.ts).slice(0, Math.min(30, Math.max(1, limit)))
  }
}
