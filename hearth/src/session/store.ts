import {Context, Service} from 'cordis'
import {appendFile, mkdir, readFile, readdir, rename, rm, unlink} from 'node:fs/promises'
import {join, dirname} from 'node:path'
import {fail} from '../core/errors.ts'
import {shortId, now, KeyedMutex, exists, truncate} from '../core/util.ts'

declare module 'cordis' {
  interface Context {
    sessions: Sessions
  }
}

export const SESSION_SCHEMA = 1

export type EngineId = 'hearth-native' | 'codex' | 'antigravity' | 'deepseek-harness'

export const VALID_ENGINE_IDS = new Set<EngineId>(['hearth-native', 'codex', 'antigravity', 'deepseek-harness'])

export function normalizeEngineId(raw?: unknown, fallback: EngineId = 'hearth-native'): EngineId {
  const v = typeof raw === 'string' ? raw.trim().toLowerCase() : ''
  return VALID_ENGINE_IDS.has(v as EngineId) ? (v as EngineId) : fallback
}

export type SessionKind = 'thread' | 'exploration' | 'task_run'

export interface SessionTaskMeta {
  dispatchedBy: string
  parentSpaceId: string
  parentSessionId: string
  assigneePartnerId: string
}

export interface SessionMetaState {
  engineId?: EngineId
  engineSessionRef?: string
  workspaceMode: 'sandbox' | 'mounted'
  mountedPath?: string
  extraDirs: string[]
}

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
  engineId?: EngineId
  engineSessionRef?: string
  workspaceMode?: 'sandbox' | 'mounted'
  mountedPath?: string
  extraDirs?: string[]
  taskMeta?: SessionTaskMeta
}

export interface ToolCall { id: string, name: string, args: any }

export type SessionEventBody =
  | {type: 'user', text: string, selection?: {workId: string, blockIds: string[], version: string}, attachments?: string[], imageCount?: number, imageNames?: string[], imageFiles?: string[]}
  | {type: 'assistant', text: string, reasoning?: string, reasoningMs?: number, toolCalls?: ToolCall[], model?: string}
  | {type: 'tool', callId: string, name: string, ok: boolean, result?: any, error?: string, summary?: string, imageFiles?: string[]}
  | {type: 'proposal', proposalId: string, workId: string | null, summary: string}
  | {type: 'proposal.resolved', proposalId: string, decision: 'accepted' | 'rejected' | 'stale' | 'undone'}
  | {type: 'approval', approvalId: string, tool: string, decision: 'allow' | 'deny' | 'timeout'}
  | {type: 'run', runId: string, phase: 'start' | 'end', reason?: string, usage?: Usage, model?: string, provider?: string}
  | {type: 'todo', items: {text: string, done: boolean, status?: 'pending' | 'in_progress' | 'done'}[]}
  | {type: 'title', title: string}
  | {type: 'compaction', summary: string, uptoSeq: number}
  | {type: 'topic.break', uptoSeq: number, label?: string}
  | {type: 'session.meta', engineId?: EngineId, engineSessionRef?: string, workspaceMode?: 'sandbox' | 'mounted', mountedPath?: string | null, extraDirs?: string[]}
  | {type: 'session.pin', pinned: boolean}
  | {type: 'task.receipt', taskId: string, runId: string, taskSessionId: string, taskSpaceId: string, partnerId: string, partnerName: string, engineId: EngineId, title: string, status: 'done' | 'error' | 'cancelled', summary: string}

export type SessionEvent = SessionEventBody & {seq: number, ts: number}

export interface Usage {
  promptTokens: number
  completionTokens: number
  totalTokens: number
  cachedTokens?: number
  reasoningTokens?: number
}

export function estimateTokens(text: string | ChatContentPart[]): number {
  if (!text) return 0
  if (Array.isArray(text)) {
    return text.reduce((sum, p) => sum + (p.type === 'text' ? estimateTokens(p.text) : 256), 0)
  }
  let cjk = 0, ascii = 0
  for (let i = 0; i < text.length; i++) {
    if (text.charCodeAt(i) > 127) cjk++
    else ascii++
  }
  return Math.ceil(cjk / 1.5 + ascii / 4)
}

export type ChatContentPart =
  | {type: 'text', text: string}
  | {type: 'image_url', image_url: {url: string}}

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant' | 'tool'
  content: string | ChatContentPart[]
  reasoning_content?: string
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

  /** Persist a multimodal image attachment under `.noeflare/sessions/_images/` so follow-up turns retain vision context. */
  async saveImageAttachment(spaceId: string, sessionId: string, dataUrl: string, idx: number): Promise<string | null> {
    if (typeof dataUrl !== 'string' || !/^data:image\/[a-z0-9+.-]+;base64,/i.test(dataUrl)) return null
    const imgDir = join(await this.dir(spaceId), '_images')
    await mkdir(imgDir, {recursive: true})
    const file = `${sessionId}-${now()}-${idx}.txt`
    const {atomicWrite} = await import('../core/util.ts')
    await atomicWrite(join(imgDir, file), dataUrl)
    return file
  }

  async readImageAttachments(spaceId: string, files?: string[]): Promise<string[]> {
    if (!files?.length) return []
    const imgDir = join(await this.dir(spaceId), '_images')
    const out: string[] = []
    for (const f of files.slice(0, 6)) {
      if (!/^ss_[a-z0-9_-]+-\d+-\d+\.txt$/i.test(f)) continue
      const raw = await readFile(join(imgDir, f), 'utf8').catch(() => '')
      if (/^data:image\//i.test(raw)) out.push(raw)
    }
    return out
  }

  async create(input: {
    spaceId: string
    workId?: string | null
    title?: string
    kind?: SessionKind
    forkOf?: SessionHeader['forkOf']
    engineId?: EngineId
    engineSessionRef?: string
    workspaceMode?: 'sandbox' | 'mounted'
    mountedPath?: string
    extraDirs?: string[]
    taskMeta?: SessionTaskMeta
  }) {
    const header: SessionHeader = {
      type: 'header', schema: SESSION_SCHEMA, id: shortId('ss'), kind: input.kind || (input.workId ? 'thread' : 'exploration'),
      spaceId: input.spaceId, workId: input.workId || null, title: (input.title || '新会话').slice(0, 80), createdAt: now(),
      ...(input.forkOf ? {forkOf: input.forkOf} : {}),
      ...(input.engineId ? {engineId: normalizeEngineId(input.engineId)} : {}),
      ...(input.engineSessionRef ? {engineSessionRef: String(input.engineSessionRef)} : {}),
      ...(input.workspaceMode ? {workspaceMode: input.workspaceMode} : {}),
      ...(input.mountedPath ? {mountedPath: String(input.mountedPath)} : {}),
      ...(Array.isArray(input.extraDirs) && input.extraDirs.length ? {extraDirs: [...new Set(input.extraDirs.map(String).filter(Boolean))]} : {}),
      ...(input.taskMeta ? {taskMeta: input.taskMeta} : {}),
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

  /** Branch a new session that inherits events up to and including `uptoSeq` (defaults to latest). */
  async fork(spaceId: string, sessionId: string, uptoSeq?: number, title?: string) {
    const src = await this.read(spaceId, sessionId)
    const lastSeq = src.events.length ? src.events[src.events.length - 1].seq : 0
    const cutoff = Number.isFinite(uptoSeq) && Number(uptoSeq) > 0 ? Number(uptoSeq) : lastSeq
    const keep = src.events.filter(e => e.seq <= cutoff && e.type !== 'run' && e.type !== 'approval')
    const header = await this.create({
      spaceId, workId: src.header.workId, kind: src.header.kind,
      title: title || this.summary(src).title + ' · 分叉', forkOf: {sessionId, seq: cutoff},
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

  private async readFromFile(path: string, fallbackId: string): Promise<Loaded> {
    const lines = (await readFile(path, 'utf8')).split('\n').filter(Boolean)
    const parsed: any[] = []
    for (const line of lines) { try { parsed.push(JSON.parse(line)) } catch { /* tolerate torn line */ } }
    if (!parsed.length || parsed[0].type !== 'header') fail('E_INTERNAL', '会话文件损坏：' + fallbackId)
    const {header, events} = migrate(parsed[0], parsed.slice(1))
    return {header, events, path}
  }

  async listArchived(spaceId: string) {
    const trash = join(await this.dir(spaceId), '.trash')
    const out = []
    for (const f of await readdir(trash).catch(() => [] as string[])) {
      if (!f.endsWith('.jsonl')) continue
      try {
        const s = await this.readFromFile(join(trash, f), f)
        out.push(this.summary(s))
      } catch { /* skip unreadable */ }
    }
    return out.sort((a, b) => b.updatedAt - a.updatedAt)
  }

  async restore(spaceId: string, sessionId: string) {
    if (!/^ss_[a-z0-9]{6,32}$/.test(sessionId)) fail('E_INVALID', '会话编号无效')
    const src = join(await this.dir(spaceId), '.trash', sessionId + '.jsonl')
    if (!(await exists(src))) fail('E_NOT_FOUND', '找不到已归档会话：' + sessionId)
    const loaded = await this.readFromFile(src, sessionId)
    const destDir = join(await this.dir(spaceId), this.bucket(loaded.header.workId))
    await mkdir(destDir, {recursive: true})
    const dest = join(destDir, sessionId + '.jsonl')
    await rename(src, dest)
    this.cache.delete(sessionId)
    this.paths.set(sessionId, dest)
    return this.summary({...loaded, path: dest})
  }

  async deleteArchived(spaceId: string, sessionId: string) {
    if (!/^ss_[a-z0-9]{6,32}$/.test(sessionId)) fail('E_INVALID', '会话编号无效')
    const src = join(await this.dir(spaceId), '.trash', sessionId + '.jsonl')
    if (!(await exists(src))) return false
    await unlink(src)
    this.cache.delete(sessionId)
    this.paths.delete(sessionId)
    await this.ctx.spaces.removeSessionSandbox(sessionId).catch(() => {})
    return true
  }

  /** Permanently delete an active or archived session AND clean up its isolated temp directory. */
  async delete(spaceId: string, sessionId: string) {
    if (!/^ss_[a-z0-9]{6,32}$/.test(sessionId)) fail('E_INVALID', '会话编号无效')
    let deleted = false
    try {
      const activePath = await this.locate(spaceId, sessionId)
      await unlink(activePath)
      deleted = true
    } catch { /* may already be archived */ }
    const archivedPath = join(await this.dir(spaceId), '.trash', sessionId + '.jsonl')
    if (await exists(archivedPath)) {
      await unlink(archivedPath).catch(() => {})
      deleted = true
    }
    this.cache.delete(sessionId)
    this.paths.delete(sessionId)
    const root = await this.dir(spaceId)
    const imgDir = join(root, '_images')
    const imgFiles = await readdir(imgDir).catch(() => [] as string[])
    for (const f of imgFiles) {
      if (f.startsWith(`${sessionId}-`)) {
        await unlink(join(imgDir, f)).catch(() => {})
      }
    }
    await this.ctx.spaces.removeSessionSandbox(sessionId).catch(() => {})
    return deleted
  }

  async setPinned(spaceId: string, sessionId: string, pinned: boolean) {
    await this.append(spaceId, sessionId, [{type: 'session.pin', pinned: !!pinned}])
    const loaded = await this.read(spaceId, sessionId)
    return this.summary(loaded)
  }

  /**
   * Permanently purge all sessions (active + archived + image attachments) bound to a specific work.
   * Never touches `_space` or partner sessions.
   */
  async purgeWork(spaceId: string, workId: string): Promise<{removedSessions: number, sessionIds: string[]}> {
    if (!workId || typeof workId !== 'string') return {removedSessions: 0, sessionIds: []}
    const bucket = this.bucket(workId)
    if (!bucket || bucket === '_space') return {removedSessions: 0, sessionIds: []}
    const root = await this.dir(spaceId)
    const bucketDir = join(root, bucket)
    const removedIds: string[] = []

    // 1. Active session files inside the work's bucket
    for (const f of await readdir(bucketDir).catch(() => [] as string[])) {
      if (!f.endsWith('.jsonl')) continue
      removedIds.push(f.replace(/\.jsonl$/, ''))
    }
    if (await exists(bucketDir)) {
      await rm(bucketDir, {recursive: true, force: true}).catch(() => {})
    }

    // 2. Archived session files in `.trash/` whose header.workId matches
    const trashDir = join(root, '.trash')
    for (const f of await readdir(trashDir).catch(() => [] as string[])) {
      if (!f.endsWith('.jsonl')) continue
      const full = join(trashDir, f)
      try {
        const raw = await readFile(full, 'utf8')
        const firstLine = raw.split('\n', 1)[0]
        const header = firstLine ? JSON.parse(firstLine) : null
        if (header?.workId === workId) {
          await unlink(full).catch(() => {})
          removedIds.push(f.replace(/\.jsonl$/, ''))
        }
      } catch { /* skip unreadable */ }
    }

    const uniqIds = [...new Set(removedIds)]
    for (const id of uniqIds) {
      this.cache.delete(id)
      this.paths.delete(id)
      await this.ctx.spaces.removeSessionSandbox(id).catch(() => {})
    }

    // 3. Remove cached multimodal image attachments belonging to those sessions
    if (uniqIds.length) {
      const imgDir = join(root, '_images')
      const files = await readdir(imgDir).catch(() => [] as string[])
      const prefixes = uniqIds.map(id => `${id}-`)
      for (const f of files) {
        if (prefixes.some(p => f.startsWith(p))) {
          await unlink(join(imgDir, f)).catch(() => {})
        }
      }
    }

    return {removedSessions: uniqIds.length, sessionIds: uniqIds}
  }

  resolveMeta(s: Loaded): SessionMetaState {
    let engineId: EngineId | undefined = s.header.engineId ? normalizeEngineId(s.header.engineId) : undefined
    let engineSessionRef: string | undefined = s.header.engineSessionRef
    let workspaceMode: 'sandbox' | 'mounted' = s.header.workspaceMode === 'mounted' ? 'mounted' : 'sandbox'
    let mountedPath: string | undefined = s.header.mountedPath
    let extraDirs: string[] = Array.isArray(s.header.extraDirs) ? [...s.header.extraDirs] : []
    for (const e of s.events) {
      if (e.type !== 'session.meta') continue
      if (e.engineId !== undefined) engineId = normalizeEngineId(e.engineId)
      if (e.engineSessionRef !== undefined) engineSessionRef = e.engineSessionRef || undefined
      if (e.workspaceMode !== undefined) workspaceMode = e.workspaceMode === 'mounted' ? 'mounted' : 'sandbox'
      if (e.mountedPath !== undefined) mountedPath = e.mountedPath ? String(e.mountedPath) : undefined
      if (Array.isArray(e.extraDirs)) extraDirs = [...new Set(e.extraDirs.map(String).filter(Boolean))]
    }
    return {engineId, engineSessionRef, workspaceMode, mountedPath, extraDirs}
  }

  async updateMeta(
    spaceId: string,
    sessionId: string,
    patch: {engineId?: EngineId, engineSessionRef?: string, workspaceMode?: 'sandbox' | 'mounted', mountedPath?: string | null, extraDirs?: string[]},
  ): Promise<SessionMetaState> {
    const body: Extract<SessionEventBody, {type: 'session.meta'}> = {type: 'session.meta'}
    if (patch.engineId !== undefined) body.engineId = normalizeEngineId(patch.engineId)
    if (patch.engineSessionRef !== undefined) body.engineSessionRef = String(patch.engineSessionRef || '')
    if (patch.workspaceMode !== undefined) body.workspaceMode = patch.workspaceMode === 'mounted' ? 'mounted' : 'sandbox'
    if (patch.mountedPath !== undefined) body.mountedPath = patch.mountedPath ? String(patch.mountedPath) : null
    if (patch.extraDirs !== undefined) body.extraDirs = [...new Set(patch.extraDirs.map(String).filter(Boolean))]
    await this.append(spaceId, sessionId, [body])
    const loaded = await this.read(spaceId, sessionId)
    return this.resolveMeta(loaded)
  }

  summary(s: Loaded) {
    let title = s.header.title, turns = 0, todo: {text: string, done: boolean}[] = [], lastUser = ''
    let lastModel = '', lastProvider = '', pinned = false
    let usage: Usage = {promptTokens: 0, completionTokens: 0, totalTokens: 0, cachedTokens: 0, reasoningTokens: 0}
    for (const e of s.events) {
      if (e.type === 'title') title = e.title
      if (e.type === 'session.pin') pinned = !!e.pinned
      if (e.type === 'user') { turns++; lastUser = e.text }
      if (e.type === 'todo') todo = e.items
      if (e.type === 'run') {
        if (e.model) lastModel = e.model
        if (e.provider) lastProvider = e.provider
        if (e.usage) {
          usage = {
            promptTokens: usage.promptTokens + e.usage.promptTokens,
            completionTokens: usage.completionTokens + e.usage.completionTokens,
            totalTokens: usage.totalTokens + e.usage.totalTokens,
            cachedTokens: (usage.cachedTokens || 0) + (e.usage.cachedTokens || 0),
            reasoningTokens: (usage.reasoningTokens || 0) + (e.usage.reasoningTokens || 0),
          }
        }
      }
      if (e.type === 'assistant' && e.model) lastModel = e.model
    }
    const meta = this.resolveMeta(s)
    const updatedAt = s.events.length ? s.events[s.events.length - 1].ts : s.header.createdAt
    return {
      ...s.header,
      ...meta,
      title,
      pinned,
      turns,
      updatedAt,
      todo,
      usage,
      lastModel,
      lastProvider,
      preview: lastUser.slice(0, 80),
    }
  }

  async list(spaceId: string, filter: {workId?: string | null, kind?: SessionKind, all?: boolean, includeTaskRuns?: boolean} = {}) {
    const root = await this.dir(spaceId)
    const scanAll = filter.all === true || (filter.workId === undefined && !filter.kind)
    const buckets = scanAll
      ? (await readdir(root).catch(() => [] as string[])).filter(b => !b.startsWith('.'))
      : (filter.workId !== undefined ? [this.bucket(filter.workId)] : (await readdir(root).catch(() => [] as string[])).filter(b => !b.startsWith('.')))
    const includeTaskRuns = filter.includeTaskRuns === true || filter.kind === 'task_run'
    const out = []
    for (const b of buckets) {
      for (const f of await readdir(join(root, b)).catch(() => [] as string[])) {
        if (!f.endsWith('.jsonl')) continue
        try {
          const s = await this.read(spaceId, f.replace(/\.jsonl$/, ''))
          if (!includeTaskRuns && s.header.kind === 'task_run') continue
          if (!scanAll && filter.kind && s.header.kind !== filter.kind) continue
          out.push(this.summary(s))
        } catch { /* skip unreadable */ }
      }
    }
    return out.sort((a, b) => {
      if (!!a.pinned !== !!b.pinned) return a.pinned ? -1 : 1
      return b.updatedAt - a.updatedAt
    })
  }

  /**
   * Project events into provider messages.
   * - Interrupted turns (tool calls with no result) are closed with synthetic results.
   * - Stage-1 Context Pruning (`pruneOlderTools`): condenses bulky tool payloads from older
   *   turns while keeping recent turns at full fidelity (`maxChars`).
   * - Reasoning Continuity: preserves `reasoning_content` on assistant tool-call steps inside
   *   the active user turn so DeepSeek / reasoning models maintain uninterrupted CoT.
   */
  toMessages(events: SessionEvent[], opts: {maxChars?: number, pruneOlderTools?: boolean, recentKeepTurns?: number, toolImagesBySeq?: Map<number, string[]>} = {}): ChatMessage[] {
    const out: ChatMessage[] = []
    let open: Map<string, string> | null = null
    let pendingBatchImages: string[] = []
    const flushBatchImages = () => {
      if (!pendingBatchImages.length) return
      out.push({
        role: 'user',
        content: [
          {type: 'text', text: '（以上工具返回的画面如下，请结合视觉内容继续操作）'},
          ...pendingBatchImages.map(url => ({type: 'image_url' as const, image_url: {url}})),
        ],
      })
      pendingBatchImages = []
    }
    const closeOpen = () => {
      if (!open) { flushBatchImages(); return }
      for (const [id] of open) out.push({
        role: 'tool',
        tool_call_id: id,
        content: JSON.stringify({
          ok: false,
          interrupted: true,
          error: '该步骤在执行期间被中断，结果未知（副作用可能已部分或全部生效）。继续前请先检查目标文件或当前状态，确认未生效后再决定是否重试，切勿盲目重复写入。',
        }),
      })
      open = null
      flushBatchImages()
    }
    const startAt = (() => {
      const boundary = [...events].reverse().find(e => e.type === 'compaction' || e.type === 'topic.break') as any
      if (boundary?.type === 'compaction') {
        out.push({role: 'user', content: `（以下为早前对话的结构化摘要）\n${boundary.summary}`}, {role: 'assistant', content: '好的，我已掌握此前的写作上下文、检索结论与引用编号。'})
        return boundary.uptoSeq
      }
      if (boundary?.type === 'topic.break') {
        return boundary.uptoSeq
      }
      return 0
    })()

    const visibleEvents = events.filter(e => e.seq > startAt)
    const userSeqs = visibleEvents.filter(e => e.type === 'user').map(e => e.seq)
    const lastUserSeq = userSeqs.length ? userSeqs[userSeqs.length - 1] : 0
    const keepTurns = opts.recentKeepTurns ?? 2
    const recentCutoffSeq = userSeqs.length > keepTurns ? userSeqs[userSeqs.length - keepTurns] : 0
    const fullCap = opts.maxChars || 18000

    for (const e of visibleEvents) {
      if (e.type === 'user') {
        closeOpen()
        out.push({role: 'user', content: e.text})
      } else if (e.type === 'assistant') {
        closeOpen()
        const msg: ChatMessage = {role: 'assistant', content: e.text || ''}
        if (e.toolCalls?.length) {
          msg.tool_calls = e.toolCalls.map(c => ({id: c.id, type: 'function', function: {name: c.name, arguments: JSON.stringify(c.args ?? {})}}))
          // Keep reasoning_content within the currently active multi-step tool turn
          if (e.reasoning && e.seq > lastUserSeq) {
            msg.reasoning_content = e.reasoning
          }
          open = new Map(e.toolCalls.map(c => [c.id, c.name]))
        }
        out.push(msg)
      } else if (e.type === 'tool') {
        if (open?.has(e.callId)) {
          open.delete(e.callId)
          const hasImages = !!e.imageFiles?.length
          const hydrated = hasImages ? opts.toolImagesBySeq?.get(e.seq) : undefined
          if (hydrated?.length) pendingBatchImages.push(...hydrated)
          const imageNote = hasImages && !hydrated?.length ? '历史截图已卸载以节省视觉上下文' : undefined
          const isOlderTurn = opts.pruneOlderTools && recentCutoffSeq > 0 && e.seq < recentCutoffSeq
          let content: string
          if (isOlderTurn && e.ok) {
            const rawStr = JSON.stringify({ok: true, summary: e.summary, result: e.result, ...(imageNote ? {imageNote} : {})})
            content = rawStr.length > 1200
              ? JSON.stringify({ok: true, pruned: true, summary: e.summary || e.name, preview: truncate(JSON.stringify(e.result), 900), ...(imageNote ? {imageNote} : {})})
              : rawStr
          } else {
            const payload = e.ok
              ? {ok: true, result: e.result, ...(imageNote ? {imageNote} : {})}
              : {ok: false, error: e.error, ...(e.result !== undefined ? {result: e.result} : {}), ...(imageNote ? {imageNote} : {})}
            content = truncate(JSON.stringify(payload), fullCap)
          }
          out.push({role: 'tool', tool_call_id: e.callId, content})
          if (!open.size) { open = null; flushBatchImages() }
        }
      } else if (e.type === 'task.receipt') {
        if (!open) {
          out.push({role: 'user', content: `[后台工单回执 · ${e.partnerName} (${e.status})] 《${e.title}》：${e.summary}`})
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
    const clean = summary.trim().slice(0, 16000)
    if (!clean) fail('E_INVALID', '摘要不能为空')
    await this.append(spaceId, sessionId, [{type: 'compaction', summary: clean, uptoSeq}])
    // Trim bulky raw `reasoning` text from older compacted assistant events (keep latest 15 assistant turns' reasoning
    // and preserve 100% of user/assistant dialogue text + `reasoningMs` verbatim) so long-lived sessions stay light.
    await this.mutex.run(sessionId, async () => {
      const s = await this.read(spaceId, sessionId)
      const assistantSeqs = s.events.filter(e => e.type === 'assistant').map(e => e.seq)
      const keepReasoningFromSeq = assistantSeqs.length > 15 ? assistantSeqs[assistantSeqs.length - 15] : 0
      let trimmed = false
      for (const e of s.events) {
        if (e.type === 'assistant' && e.reasoning && e.seq <= uptoSeq && e.seq < keepReasoningFromSeq) {
          delete e.reasoning
          trimmed = true
        }
      }
      if (trimmed) {
        const {atomicWrite} = await import('../core/util.ts')
        const lines = [JSON.stringify(s.header), ...s.events.map(ev => JSON.stringify(ev))]
        await atomicWrite(s.path, lines.join('\n') + '\n')
      }
    })
    return this.stats(spaceId, sessionId)
  }

  /**
   * Insert a non-destructive `topic.break` ("新起话头") divider into a continuous chat stream:
   * all earlier messages remain 100% scrollable in the UI, while the LLM starts fresh after `uptoSeq`
   * (and any external CLI `engineSessionRef` is cleared so external engines also begin a clean context).
   */
  async insertTopicBreak(spaceId: string, sessionId: string, label?: string) {
    const s = await this.read(spaceId, sessionId)
    const lastEv = s.events.length ? s.events[s.events.length - 1] : null
    if (!lastEv || lastEv.type === 'topic.break') {
      return {added: false, uptoSeq: lastEv?.seq || 0, stats: await this.stats(spaceId, sessionId)}
    }
    const cleanLabel = typeof label === 'string' && label.trim() ? label.trim().slice(0, 80) : undefined
    const bodies: SessionEventBody[] = [{type: 'topic.break', uptoSeq: lastEv.seq, ...(cleanLabel ? {label: cleanLabel} : {})}]
    if (this.resolveMeta(s).engineSessionRef) {
      bodies.push({type: 'session.meta', engineSessionRef: ''})
    }
    await this.append(spaceId, sessionId, bodies)
    return {added: true, uptoSeq: lastEv.seq, stats: await this.stats(spaceId, sessionId)}
  }

  async saveSubagentMessages(spaceId: string, subagentId: string, messages: ChatMessage[], role: string) {
    if (!/^sub_[a-z0-9_-]{4,48}$/i.test(subagentId)) return
    const subDir = join(await this.dir(spaceId), '_subagents')
    await mkdir(subDir, {recursive: true})
    const {atomicWrite} = await import('../core/util.ts')
    const lines = [
      JSON.stringify({type: 'subagent_header', subagentId, role, updatedAt: now()}),
      ...messages.map(m => JSON.stringify({type: 'msg', msg: m})),
    ]
    await atomicWrite(join(subDir, subagentId + '.jsonl'), lines.join('\n') + '\n')
  }

  async readSubagentMessages(spaceId: string, subagentId: string): Promise<{role: string, messages: ChatMessage[]} | null> {
    if (!/^sub_[a-z0-9_-]{4,48}$/i.test(subagentId)) return null
    const p = join(await this.dir(spaceId), '_subagents', subagentId + '.jsonl')
    if (!(await exists(p))) return null
    const lines = (await readFile(p, 'utf8')).split('\n').filter(Boolean)
    let role = 'researcher'
    const messages: ChatMessage[] = []
    for (const line of lines) {
      try {
        const obj = JSON.parse(line)
        if (obj.type === 'subagent_header' && obj.role) role = String(obj.role)
        else if (obj.type === 'msg' && obj.msg) messages.push(obj.msg)
      } catch {}
    }
    return messages.length ? {role, messages} : null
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
