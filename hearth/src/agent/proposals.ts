import {Context, Service} from 'cordis'
import {readdir, unlink} from 'node:fs/promises'
import {join} from 'node:path'
import {fail} from '../core/errors.ts'
import {readJSON, writeJSON, shortId, now, KeyedMutex} from '../core/util.ts'
import {replaceBlocks} from '../domain/markdown.ts'

declare module 'cordis' {
  interface Context {
    proposals: Proposals
  }
  interface Events {
    'proposal/changed'(p: Proposal): void
  }
}

export type ProposalStatus = 'pending' | 'accepted' | 'rejected' | 'stale' | 'undone'
export type ProposalOrigin = 'micro' | 'thread' | 'exploration' | 'user'

export interface ProposalEdit {
  blockId: string
  blockHash: string
  hint: number
  before: string
  after: string
}

export interface Proposal {
  id: string
  spaceId: string
  target: {kind: 'work', workId: string, title: string} | {kind: 'memory', scope: 'profile' | 'space'}
  origin: ProposalOrigin
  sessionId: string | null
  runId: string | null
  baseVersion: string | null
  edits: ProposalEdit[]
  append?: string
  rationale: string
  warnings: string[]
  status: ProposalStatus
  createdAt: number
  resolvedAt?: number
  preVersion?: string
  resultVersion?: string
  rebased?: boolean
}

const MAX_AFTER = 8000
const MICRO_TTL = 6 * 3600 * 1000

/**
 * The only path by which model output reaches a document. A proposal is anchored
 * to block fingerprints, validated for citation integrity at creation, and
 * re-anchored at acceptance: if the target block changed meanwhile it goes stale
 * instead of overwriting the author's newer text.
 */
export class Proposals extends Service {
  static inject = ['spaces', 'works', 'cite', 'memory', 'sessions']
  private mutex = new KeyedMutex()

  constructor(ctx: Context) { super(ctx, 'proposals') }

  private async dir(spaceId: string) { return join(await this.ctx.spaces.privateDir(spaceId), 'proposals') }
  private async file(spaceId: string, id: string) {
    if (!/^pr_[a-z0-9]{6,32}$/.test(id)) fail('E_INVALID', '建议编号无效')
    return join(await this.dir(spaceId), id + '.json')
  }

  private async save(p: Proposal) {
    await writeJSON(await this.file(p.spaceId, p.id), p)
    this.ctx.emit('proposal/changed', p)
    return p
  }

  async get(spaceId: string, id: string): Promise<Proposal> {
    const p = await readJSON<Proposal | null>(await this.file(spaceId, id), null)
    if (!p) fail('E_NOT_FOUND', '找不到这条建议')
    return p!
  }

  async list(spaceId: string, filter: {workId?: string, status?: ProposalStatus, sessionId?: string} = {}) {
    const dir = await this.dir(spaceId)
    const out: Proposal[] = []
    for (const f of await readdir(dir).catch(() => [] as string[])) {
      if (!f.endsWith('.json')) continue
      const p = await readJSON<Proposal | null>(join(dir, f), null)
      if (!p) continue
      if (p.status === 'pending' && p.origin === 'micro' && now() - p.createdAt > MICRO_TTL) {
        await unlink(join(dir, f)).catch(() => {})
        continue
      }
      if (filter.workId && !(p.target.kind === 'work' && p.target.workId === filter.workId)) continue
      if (filter.status && p.status !== filter.status) continue
      if (filter.sessionId && p.sessionId !== filter.sessionId) continue
      out.push(p)
    }
    return out.sort((a, b) => b.createdAt - a.createdAt)
  }

  async createWorkEdit(input: {spaceId: string, workId: string, edits: {blockId: string, after: string}[], rationale?: string, origin: ProposalOrigin, sessionId?: string | null, runId?: string | null}) {
    if (!Array.isArray(input.edits) || !input.edits.length) fail('E_INVALID', '至少需要一处修改')
    if (input.edits.length > 12) fail('E_LIMIT', '一次建议最多修改 12 个段落')
    const doc = await this.ctx.works.read(input.spaceId, input.workId)
    const seen = new Set<string>()
    const edits: ProposalEdit[] = []
    const warnings: string[] = []
    const problems: string[] = []
    for (const e of input.edits) {
      if (seen.has(e.blockId)) fail('E_INVALID', `段落 ${e.blockId} 重复出现`)
      seen.add(e.blockId)
      const index = doc.blocks.findIndex(b => b.id === e.blockId)
      if (index < 0) fail('E_INVALID', `段落 ${e.blockId} 不存在。请先用 work_read 读取最新段落编号。`)
      const block = doc.blocks[index]
      const after = String(e.after ?? '')
      if (after.length > MAX_AFTER) fail('E_LIMIT', `段落 ${e.blockId} 的改写过长`)
      if (after.trim() === block.text.trim()) continue
      const check = await this.ctx.cite.validateEdit(block.text, after)
      for (const p of check.problems) problems.push(`${e.blockId}：「${p.quote ?? ''}」[@${p.qid}] ${p.hint}`)
      for (const d of check.dropped) warnings.push(`${e.blockId} 删去了原话「${d.quote}」[@${d.qid}]`)
      edits.push({blockId: block.id, blockHash: block.hash, hint: index, before: block.text, after})
    }
    if (problems.length) fail('E_INVALID', '引用核对未通过，原话必须与语料逐字一致，且只能引用已存在的语料：\n' + problems.join('\n'), {problems})
    if (!edits.length) fail('E_INVALID', '改写与原文相同，没有可提交的修改')
    const p: Proposal = {
      id: shortId('pr'), spaceId: input.spaceId, target: {kind: 'work', workId: doc.id, title: doc.title},
      origin: input.origin, sessionId: input.sessionId || null, runId: input.runId || null, baseVersion: doc.version,
      edits, rationale: (input.rationale || '').slice(0, 1000), warnings, status: 'pending', createdAt: now(),
    }
    return this.save(p)
  }

  async createMemoryAppend(input: {spaceId: string, scope: 'profile' | 'space', text: string, rationale?: string, origin: ProposalOrigin, sessionId?: string | null, runId?: string | null}) {
    const text = String(input.text || '').trim()
    if (!text) fail('E_INVALID', '记忆内容不能为空')
    if (text.length > 1200) fail('E_LIMIT', '一次记忆建议不超过 1200 字')
    const p: Proposal = {
      id: shortId('pr'), spaceId: input.spaceId, target: {kind: 'memory', scope: input.scope}, origin: input.origin,
      sessionId: input.sessionId || null, runId: input.runId || null, baseVersion: null, edits: [], append: text,
      rationale: (input.rationale || '').slice(0, 1000), warnings: [], status: 'pending', createdAt: now(),
    }
    return this.save(p)
  }

  async accept(spaceId: string, id: string) {
    return this.mutex.run(id, async () => {
      const p = await this.get(spaceId, id)
      if (p.status !== 'pending') fail('E_CONFLICT', '这条建议已处理过：' + p.status)
      if (p.target.kind === 'memory') {
        await this.ctx.memory.append(p.target.scope, spaceId, p.append!)
      } else {
        const doc = await this.ctx.works.read(spaceId, p.target.workId)
        const body = replaceBlocks(doc.body, p.edits.map(e => ({hash: e.blockHash, hint: e.hint, after: e.after})))
        if (body === null) {
          p.status = 'stale'
          p.resolvedAt = now()
          await this.save(p)
          await this.audit(p, 'stale')
          fail('E_CONFLICT', '建议针对的段落已被修改，为避免覆盖你的新内容，这条建议已失效')
        }
        const written = await this.ctx.works.write(spaceId, doc.id, {body: body!}, {expectVersion: doc.version, reason: 'proposal:' + p.id})
        p.preVersion = doc.version
        p.resultVersion = written.version
        p.rebased = doc.version !== p.baseVersion
      }
      p.status = 'accepted'
      p.resolvedAt = now()
      await this.save(p)
      await this.audit(p, 'accepted')
      return p
    })
  }

  async reject(spaceId: string, id: string) {
    return this.mutex.run(id, async () => {
      const p = await this.get(spaceId, id)
      if (p.status !== 'pending') fail('E_CONFLICT', '这条建议已处理过：' + p.status)
      p.status = 'rejected'
      p.resolvedAt = now()
      await this.save(p)
      await this.audit(p, 'rejected')
      return p
    })
  }

  /** Undo an accepted work edit, only if nothing changed since. */
  async undo(spaceId: string, id: string) {
    return this.mutex.run(id, async () => {
      const p = await this.get(spaceId, id)
      if (p.status !== 'accepted' || p.target.kind !== 'work') fail('E_CONFLICT', '只能撤销已采纳的正文建议')
      const target = p.target as {workId: string}
      const doc = await this.ctx.works.read(spaceId, target.workId)
      if (doc.version !== p.resultVersion) fail('E_CONFLICT', '采纳之后正文又有修改，请到历史版本中恢复')
      const snap = (await this.ctx.works.versions(spaceId, doc.id)).find(v => v.version === p.preVersion)
      if (!snap) fail('E_NOT_FOUND', '找不到采纳前的版本快照')
      await this.ctx.works.restore(spaceId, doc.id, snap!.snapshotId, {expectVersion: doc.version})
      p.status = 'undone'
      p.resolvedAt = now()
      await this.save(p)
      await this.audit(p, 'undone')
      return p
    })
  }

  private async audit(p: Proposal, decision: 'accepted' | 'rejected' | 'stale' | 'undone') {
    if (!p.sessionId) return
    await this.ctx.sessions.append(p.spaceId, p.sessionId, [{type: 'proposal.resolved', proposalId: p.id, decision}]).catch(() => {})
  }
}
