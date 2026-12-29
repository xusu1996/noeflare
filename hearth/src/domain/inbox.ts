import {Context, Service} from 'cordis'
import {join} from 'node:path'
import {fail} from '../core/errors.ts'
import {KeyedMutex, now, readJSON, shortId, truncate, writeJSON} from '../core/util.ts'
import {isPartnerSpaceId, isWorkbenchSpaceId, WORKBENCH_SPACE_ID, type TaskStage} from './spaces.ts'

declare module 'cordis' {
  interface Context {
    inbox: InboxStore
  }
}

export type InboxChannel = 'item' | 'message'
export type InboxItemStatus = 'todo' | 'active' | 'later' | 'archived'
export type InboxMessageStatus = 'reply_needed' | 'fyi' | 'later' | 'archived'
export type InboxStatus = InboxItemStatus | InboxMessageStatus
export type InboxKind =
  | 'creation_work'
  | 'proposal_review'
  | 'task_delivery'
  | 'decision_needed'
  | 'automation_digest'

export interface InboxWorkRef {
  spaceId: string
  workId: string
  kind?: string
  isRevision?: boolean
  childCount?: number
  hasPendingProposal?: boolean
}

export interface InboxEntry {
  id: string
  dedupeKey?: string
  channel: InboxChannel
  status: InboxStatus
  kind: InboxKind
  title: string
  summary: string
  partnerId: string
  spaceId?: string
  sessionId?: string
  workRef?: InboxWorkRef
  proposalId?: string
  interactionId?: string
  interactionKind?: 'approval' | 'question' | 'manual'
  interactionOptions?: string[]
  artifactPath?: string
  routineNormal?: boolean
  folded?: boolean
  unread: boolean
  order: number
  createdAt: number
  updatedAt: number
}

export interface InboxCounts {
  itemAll: number
  itemTodo: number
  itemActive: number
  itemLater: number
  itemArchived: number
  msgAll: number
  msgReply: number
  msgFyi: number
  msgLater: number
  msgArchived: number
  totalActionable: number
}

const VALID_ITEM_STATUS = new Set<string>(['todo', 'active', 'later', 'archived'])
const VALID_MSG_STATUS = new Set<string>(['reply_needed', 'fyi', 'later', 'archived'])

function normalizeStatusForChannel(channel: InboxChannel, raw?: string): InboxStatus {
  const s = String(raw || '').trim()
  if (channel === 'item') {
    if (VALID_ITEM_STATUS.has(s)) return s as InboxItemStatus
    if (s === 'done') return 'archived'
    return 'todo'
  }
  if (VALID_MSG_STATUS.has(s)) return s as InboxMessageStatus
  if (s === 'todo') return 'reply_needed'
  return 'fyi'
}

function partnerFromSpaceId(spaceId?: string, fallback = 'noe'): string {
  if (spaceId && isPartnerSpaceId(spaceId)) return spaceId.slice(8)
  return fallback
}

/**
 * Cordis Service: Unified Async Signal Tray (`待处理 | 动态` dual-channel).
 * Single source of truth for asynchronous human-in-the-loop AI signals:
 * reviewable proposals (`proposal_review`), coordinator-dispatched task deliveries,
 * blocking approval/question decisions, and automation routine digests.
 * Plain human creation drafts live exclusively on the Creation Studio Desk (`创作台`).
 */
export class InboxStore extends Service {
  static inject = ['rpc', 'spaces', 'catalog', 'proposals', 'settings']
  private file: string
  private lock = new KeyedMutex()
  private cache: InboxEntry[] | null = null
  private tidyTimer: NodeJS.Timeout | null = null

  constructor(ctx: Context, opts: {dataDir: string}) {
    super(ctx, 'inbox')
    this.file = join(opts.dataDir, 'inbox.json')
    ctx.effect(() => {
      this.tidyTimer = setInterval(() => {
        void this.tidyStale().catch(() => {})
      }, 30 * 60_000)
      this.tidyTimer.unref?.()
      return () => {
        if (this.tidyTimer) { clearInterval(this.tidyTimer); this.tidyTimer = null }
      }
    }, 'inbox:tidy-timer')
  }

  private async load(): Promise<InboxEntry[]> {
    if (!this.cache) {
      const data = await readJSON<{schema: number, entries: InboxEntry[]}>(this.file, {schema: 1, entries: []})
      this.cache = Array.isArray(data.entries) ? data.entries : []
    }
    return this.cache
  }

  private async save(entries: InboxEntry[]) {
    this.cache = entries
    await writeJSON(this.file, {schema: 1, entries})
  }

  computeCounts(entries: InboxEntry[]): InboxCounts {
    let itemTodo = 0, itemActive = 0, itemLater = 0, itemArchived = 0
    let msgReply = 0, msgFyi = 0, msgLater = 0, msgArchived = 0
    for (const e of entries) {
      if (e.channel === 'item') {
        if (e.status === 'todo') itemTodo++
        else if (e.status === 'active') itemActive++
        else if (e.status === 'later') itemLater++
        else itemArchived++
      } else {
        if (e.status === 'reply_needed') msgReply++
        else if (e.status === 'fyi') msgFyi++
        else if (e.status === 'later') msgLater++
        else msgArchived++
      }
    }
    return {
      itemAll: itemTodo + itemActive + itemLater,
      itemTodo,
      itemActive,
      itemLater,
      itemArchived,
      msgAll: msgReply + msgFyi + msgLater,
      msgReply,
      msgFyi,
      msgLater,
      msgArchived,
      totalActionable: itemTodo + msgReply,
    }
  }

  private emitChanged(entries: InboxEntry[], desktopNotify?: {title: string, body: string, id: string, kind: InboxKind}) {
    const counts = this.computeCounts(entries)
    this.ctx.rpc.notify('inbox/changed', {counts})
    if (desktopNotify) {
      this.ctx.rpc.notify('inbox/notify', desktopNotify)
    }
  }

  async list(filter: {
    channel?: InboxChannel
    status?: string
    includeArchived?: boolean
    query?: string
  } = {}) {
    await this.syncWorkbench().catch(() => {})
    const all = await this.load()
    const counts = this.computeCounts(all)
    const q = String(filter.query || '').trim().toLowerCase()
    const includeArchived = filter.includeArchived === true || filter.status === 'archived'
    const entries = all
      .filter(e => {
        if (filter.channel && e.channel !== filter.channel) return false
        if (!includeArchived && e.status === 'archived') return false
        if (filter.status && filter.status !== 'all' && e.status !== filter.status) return false
        if (q) {
          const hit = e.title.toLowerCase().includes(q)
            || e.summary.toLowerCase().includes(q)
            || e.partnerId.toLowerCase().includes(q)
          if (!hit) return false
        }
        return true
      })
      .sort((a, b) => {
        if (a.order !== b.order) return a.order - b.order
        return (b.updatedAt || b.createdAt) - (a.updatedAt || a.createdAt)
      })
    return {entries, counts}
  }

  async post(input: {
    dedupeKey?: string
    channel: InboxChannel
    status?: InboxStatus
    kind: InboxKind
    title: string
    summary?: string
    partnerId?: string
    spaceId?: string
    sessionId?: string
    workRef?: InboxWorkRef
    proposalId?: string
    interactionId?: string
    interactionKind?: 'approval' | 'question' | 'manual'
    interactionOptions?: string[]
    artifactPath?: string
    routineNormal?: boolean
    folded?: boolean
    unread?: boolean
  }) {
    return this.lock.run('inbox', async () => {
      const entries = await this.load()
      const ts = now()
      const channel: InboxChannel = input.channel === 'message' ? 'message' : 'item'
      const status = normalizeStatusForChannel(channel, input.status)
      const title = truncate(String(input.title || '未命名事项').trim(), 100) || '未命名事项'
      const summary = truncate(String(input.summary || '').trim(), 280)
      const partnerId = String(input.partnerId || partnerFromSpaceId(input.spaceId)).trim() || 'noe'

      let existingIdx = -1
      if (input.dedupeKey) {
        existingIdx = entries.findIndex(e => e.dedupeKey === input.dedupeKey)
      }
      const existing = existingIdx >= 0 ? entries[existingIdx] : null
      const entry: InboxEntry = {
        id: existing?.id || shortId('inb'),
        ...(input.dedupeKey ? {dedupeKey: input.dedupeKey} : existing?.dedupeKey ? {dedupeKey: existing.dedupeKey} : {}),
        channel,
        status,
        kind: input.kind,
        title,
        summary,
        partnerId,
        ...(input.spaceId !== undefined ? {spaceId: input.spaceId} : existing?.spaceId ? {spaceId: existing.spaceId} : {}),
        ...(input.sessionId !== undefined ? {sessionId: input.sessionId} : existing?.sessionId ? {sessionId: existing.sessionId} : {}),
        ...(input.workRef !== undefined ? {workRef: input.workRef} : existing?.workRef ? {workRef: existing.workRef} : {}),
        ...(input.proposalId !== undefined ? {proposalId: input.proposalId} : existing?.proposalId ? {proposalId: existing.proposalId} : {}),
        ...(input.interactionId !== undefined ? {interactionId: input.interactionId} : existing?.interactionId ? {interactionId: existing.interactionId} : {}),
        ...(input.interactionKind !== undefined ? {interactionKind: input.interactionKind} : existing?.interactionKind ? {interactionKind: existing.interactionKind} : {}),
        ...(input.interactionOptions !== undefined ? {interactionOptions: input.interactionOptions} : existing?.interactionOptions ? {interactionOptions: existing.interactionOptions} : {}),
        ...(input.artifactPath !== undefined ? {artifactPath: input.artifactPath} : existing?.artifactPath ? {artifactPath: existing.artifactPath} : {}),
        ...(input.routineNormal !== undefined ? {routineNormal: input.routineNormal} : existing?.routineNormal !== undefined ? {routineNormal: existing.routineNormal} : {}),
        ...(input.folded !== undefined ? {folded: input.folded} : existing?.folded !== undefined ? {folded: existing.folded} : {}),
        unread: input.unread !== undefined ? input.unread : true,
        order: existing?.order ?? 0,
        createdAt: existing?.createdAt || ts,
        updatedAt: ts,
      }

      const next = existingIdx >= 0
        ? entries.map((e, i) => (i === existingIdx ? entry : e))
        : [entry, ...entries]
      // Cap archived entries to prevent unbounded growth
      const trimmed = next.slice(0, 400)
      await this.save(trimmed)

      const settings = await this.ctx.settings.get()
      const inboxCfg = settings.inbox
      let desktopNotify: {title: string, body: string, id: string, kind: InboxKind} | undefined
      if (!inboxCfg?.muteNotifications) {
        if (entry.kind === 'decision_needed' && inboxCfg?.notifyOnDecision) {
          desktopNotify = {title: `等你拍板 · ${entry.title}`, body: entry.summary || '伙伴需要你的确认才能继续', id: entry.id, kind: entry.kind}
        } else if (entry.kind === 'automation_digest' && !entry.routineNormal && inboxCfg?.notifyOnErrorOrPlugin) {
          desktopNotify = {title: `巡检异常 · ${entry.title}`, body: entry.summary || '自动化任务执行异常', id: entry.id, kind: entry.kind}
        }
      }
      this.emitChanged(trimmed, desktopNotify)
      return entry
    })
  }

  async updateStatus(id: string, rawStatus: string) {
    return this.lock.run('inbox', async () => {
      const entries = await this.load()
      const idx = entries.findIndex(e => e.id === id)
      if (idx < 0) fail('E_NOT_FOUND', '找不到收件箱条目：' + id)
      const cur = entries[idx]
      const status = normalizeStatusForChannel(cur.channel, rawStatus)
      const updated: InboxEntry = {
        ...cur,
        status,
        unread: status === 'archived' ? false : cur.unread,
        updatedAt: now(),
      }
      const next = entries.map((e, i) => (i === idx ? updated : e))
      await this.save(next)

      // Keep workbench desk stages synchronized as single source of truth
      if (cur.kind === 'creation_work' && cur.workRef && isWorkbenchSpaceId(cur.workRef.spaceId)) {
        if (status === 'todo' || status === 'active' || status === 'later') {
          await this.ctx.spaces.deskUpdate(WORKBENCH_SPACE_ID, d => {
            d.stages = d.stages && typeof d.stages === 'object' ? d.stages : {}
            if (status === 'active') delete d.stages[cur.workRef!.workId]
            else d.stages[cur.workRef!.workId] = status as TaskStage
          }).catch(() => {})
        }
      }

      this.emitChanged(next)
      return updated
    })
  }

  async markRead(id: string) {
    return this.lock.run('inbox', async () => {
      const entries = await this.load()
      const idx = entries.findIndex(e => e.id === id)
      if (idx < 0) return null
      if (!entries[idx].unread) return entries[idx]
      const updated = {...entries[idx], unread: false}
      const next = entries.map((e, i) => (i === idx ? updated : e))
      await this.save(next)
      this.emitChanged(next)
      return updated
    })
  }

  async markOriginRead(spaceId: string, sessionId: string) {
    if (!spaceId || !sessionId) return {dismissed: 0}
    return this.lock.run('inbox', async () => {
      const settings = await this.ctx.settings.get()
      const autoDismiss = settings.inbox?.autoDismissReadFyi !== false
      const entries = await this.load()
      let changed = false
      let dismissed = 0
      const next = entries.map(e => {
        if (e.spaceId !== spaceId || e.sessionId !== sessionId) return e
        if (e.channel === 'message' && e.status === 'fyi') {
          changed = true
          dismissed++
          return {
            ...e,
            unread: false,
            status: autoDismiss ? ('archived' as const) : e.status,
            updatedAt: now(),
          }
        }
        if (e.unread && e.status !== 'reply_needed') {
          changed = true
          return {...e, unread: false}
        }
        return e
      })
      if (changed) {
        await this.save(next)
        this.emitChanged(next)
      }
      return {dismissed}
    })
  }

  async remove(id: string) {
    return this.lock.run('inbox', async () => {
      const entries = await this.load()
      const next = entries.filter(e => e.id !== id)
      if (next.length !== entries.length) {
        await this.save(next)
        this.emitChanged(next)
      }
      return {ok: true}
    })
  }

  async archiveAllDone(channel?: InboxChannel) {
    return this.lock.run('inbox', async () => {
      const entries = await this.load()
      let changed = false
      const next = entries.map(e => {
        if (channel && e.channel !== channel) return e
        if (e.channel === 'message' && e.status === 'fyi') {
          changed = true
          return {...e, status: 'archived' as const, unread: false, updatedAt: now()}
        }
        return e
      })
      if (changed) {
        await this.save(next)
        this.emitChanged(next)
      }
      return {ok: true}
    })
  }

  /**
   * Project ONLY workbench root manuscripts that currently have a pending AI proposal
   * (`hasPending`) into Inbox as `kind: 'proposal_review'`. Plain human drafts stay
   * exclusively on the Creation Studio Desk (`创作台`). Also self-heals legacy
   * unarchived `creation_work` mirrors and stale workbench `proposal_review` entries.
   */
  async syncWorkbench() {
    return this.lock.run('inbox', async () => {
      const [listRes, desk, pendingProposals] = await Promise.all([
        this.ctx.catalog.list(WORKBENCH_SPACE_ID, {limit: 500}).catch(() => ({items: [] as any[]})),
        this.ctx.spaces.desk(WORKBENCH_SPACE_ID).catch(() => ({schema: 1 as const, pinned: [], items: [], stages: {}, checkouts: {}, completed: []})),
        this.ctx.proposals.list(WORKBENCH_SPACE_ID, {status: 'pending'}).catch(() => [] as any[]),
      ])
      const allWorks = (listRes.items || []).filter((r: any) => r.rel !== 'AGENTS.md' && r.rel !== 'NOEFLARE.md')
      const idSet = new Set(allWorks.map((w: any) => w.id))
      const childrenByParent = new Map<string, any[]>()
      const roots: any[] = []
      for (const w of allWorks) {
        if (w.parent && idSet.has(w.parent) && w.parent !== w.id) {
          if (!childrenByParent.has(w.parent)) childrenByParent.set(w.parent, [])
          childrenByParent.get(w.parent)!.push(w)
        } else {
          roots.push(w)
        }
      }
      const pendingWorkIds = new Set<string>()
      for (const p of pendingProposals) {
        if (p?.target?.kind === 'work' && p.target.workId) pendingWorkIds.add(p.target.workId)
      }
      const checkouts = desk.checkouts || {}
      const orderArr = Array.isArray(desk.order) ? desk.order : []
      const orderMap = new Map(orderArr.map((id, i) => [id, i]))

      const entries = await this.load()
      const pendingKeys = new Set<string>()
      let changed = false
      const next = [...entries]

      for (const w of roots) {
        const kids = childrenByParent.get(w.id) || []
        const hasPending = pendingWorkIds.has(w.id) || kids.some(k => pendingWorkIds.has(k.id))
        if (!hasPending) continue

        const key = `work:${WORKBENCH_SPACE_ID}:${w.id}`
        pendingKeys.add(key)
        const isRevision = Boolean(checkouts[w.id])
        const title = String(w.title || '未命名文稿')
        const summary = '伙伴提交了待审改稿建议，请前往创作台查阅'
        const order = orderMap.has(w.id) ? orderMap.get(w.id)! : 50
        const workRef: InboxWorkRef = {
          spaceId: WORKBENCH_SPACE_ID,
          workId: w.id,
          kind: w.kind || 'article',
          isRevision,
          childCount: kids.length,
          hasPendingProposal: true,
        }
        const idx = next.findIndex(e => e.dedupeKey === key)
        if (idx >= 0) {
          const prev = next[idx]
          const status: InboxItemStatus = prev.status === 'later'
            ? 'later'
            : prev.status === 'archived'
              ? 'archived'
              : 'todo'
          const same = prev.kind === 'proposal_review'
            && prev.title === title
            && prev.summary === summary
            && prev.status === status
            && prev.order === order
            && prev.workRef?.childCount === workRef.childCount
            && prev.workRef?.hasPendingProposal === true
            && prev.workRef?.isRevision === workRef.isRevision
          if (!same) {
            next[idx] = {
              ...prev,
              kind: 'proposal_review',
              title,
              summary,
              status,
              order,
              workRef,
              updatedAt: Math.max(prev.updatedAt || 0, w.mtimeMs || now()),
            }
            changed = true
          }
        } else {
          next.unshift({
            id: shortId('inb'),
            dedupeKey: key,
            channel: 'item',
            status: 'todo',
            kind: 'proposal_review',
            title,
            summary,
            partnerId: 'noe',
            spaceId: WORKBENCH_SPACE_ID,
            workRef,
            unread: true,
            order,
            createdAt: w.mtimeMs || now(),
            updatedAt: w.mtimeMs || now(),
          })
          changed = true
        }
      }

      // Self-heal existing inbox.json: drop unarchived legacy creation_work draft mirrors
      // and workbench proposal_review entries whose draft no longer has a pending proposal
      const cleaned = next.filter(e => {
        if (e.status === 'archived') return true
        if (e.kind === 'creation_work') {
          changed = true
          return false
        }
        if (e.kind === 'proposal_review' && e.workRef && isWorkbenchSpaceId(e.workRef.spaceId)) {
          const key = `work:${WORKBENCH_SPACE_ID}:${e.workRef.workId}`
          if (!pendingKeys.has(key)) {
            changed = true
            return false
          }
        }
        return true
      })

      if (changed) {
        await this.save(cleaned)
        this.emitChanged(cleaned)
      }
      return cleaned
    })
  }

  async onWorkCompleted(info: {spaceId: string, workId: string, title?: string, deliveredWorkId?: string, destSpaceId?: string}) {
    return this.lock.run('inbox', async () => {
      const settings = await this.ctx.settings.get()
      const autoArchive = settings.inbox?.autoArchiveOnComplete !== false
      const entries = await this.load()
      const key = `work:${info.spaceId}:${info.workId}`
      let changed = false
      const next = entries.map(e => {
        if (e.dedupeKey !== key && !(e.workRef?.spaceId === info.spaceId && e.workRef?.workId === info.workId)) return e
        changed = true
        return {
          ...e,
          status: autoArchive ? ('archived' as const) : e.status,
          unread: false,
          summary: `已定稿交付至作品库${info.title ? `「${info.title}」` : ''}`,
          ...(info.deliveredWorkId && info.destSpaceId ? {
            workRef: {...(e.workRef || {spaceId: info.destSpaceId, workId: info.deliveredWorkId}), spaceId: info.destSpaceId, workId: info.deliveredWorkId},
          } : {}),
          updatedAt: now(),
        }
      })
      if (changed) {
        await this.save(next)
        this.emitChanged(next)
      }
    })
  }

  async onWorkDeleted(spaceId: string, workId: string) {
    return this.lock.run('inbox', async () => {
      const entries = await this.load()
      const next = entries.filter(e => !(e.workRef?.spaceId === spaceId && e.workRef?.workId === workId))
      if (next.length !== entries.length) {
        await this.save(next)
        this.emitChanged(next)
      }
    })
  }

  async onProposalCreated(prop: any) {
    if (!prop?.id) return
    if (prop.target?.kind === 'work' && prop.target.workId) {
      if (isWorkbenchSpaceId(prop.spaceId)) {
        await this.syncWorkbench().catch(() => {})
        return
      }
      await this.post({
        dedupeKey: `prop:${prop.id}`,
        channel: 'item',
        status: 'todo',
        kind: 'proposal_review',
        title: `改稿建议 · ${prop.target.title || '文稿'}`,
        summary: prop.rationale || `共 ${Array.isArray(prop.edits) ? prop.edits.length : 1} 处对照修改待审阅`,
        partnerId: 'noe',
        spaceId: prop.spaceId,
        sessionId: prop.sessionId || undefined,
        proposalId: prop.id,
        workRef: {spaceId: prop.spaceId, workId: prop.target.workId, hasPendingProposal: true},
      })
    }
  }

  async onProposalResolved(proposalId: string) {
    if (!proposalId) return
    await this.lock.run('inbox', async () => {
      const entries = await this.load()
      let changed = false
      const next = entries.map(e => {
        if (e.proposalId === proposalId || e.dedupeKey === `prop:${proposalId}`) {
          changed = true
          return {...e, status: 'archived' as const, unread: false, updatedAt: now()}
        }
        return e
      })
      if (changed) {
        await this.save(next)
        this.emitChanged(next)
      }
    })
    await this.syncWorkbench().catch(() => {})
  }

  async onInteractionRequested(ev: {id: string, kind: 'approval' | 'question' | 'manual', payload: any}) {
    if (!ev?.id) return
    const p = ev.payload || {}
    const title = ev.kind === 'approval'
      ? `需要审批 · ${p.tool || p.summary || '敏感操作'}`
      : `伙伴提问 · ${truncate(String(p.question || '需要你拍板'), 48)}`
    const summary = ev.kind === 'approval'
      ? String(p.summary || p.reason || '助手请求执行操作，等待你的确认')
      : String(p.question || '请回复以继续当前任务')
    await this.post({
      dedupeKey: `int:${ev.id}`,
      channel: 'message',
      status: 'reply_needed',
      kind: 'decision_needed',
      title,
      summary,
      partnerId: partnerFromSpaceId(p.spaceId),
      spaceId: p.spaceId,
      sessionId: p.sessionId,
      interactionId: ev.id,
      interactionKind: ev.kind,
      interactionOptions: Array.isArray(p.options) ? p.options.map(String) : undefined,
      unread: true,
    })
  }

  async onInteractionResolved(ev: {id: string}) {
    if (!ev?.id) return
    await this.lock.run('inbox', async () => {
      const entries = await this.load()
      let changed = false
      const next = entries.map(e => {
        if (e.interactionId === ev.id || e.dedupeKey === `int:${ev.id}`) {
          changed = true
          return {...e, status: 'archived' as const, unread: false, updatedAt: now()}
        }
        return e
      })
      if (changed) {
        await this.save(next)
        this.emitChanged(next)
      }
    })
  }

  async onAutomationRan(ev: {id: string, name: string, status: 'ok' | 'error', summary: string, depositedId?: string | null}) {
    const settings = await this.ctx.settings.get()
    const isOk = ev.status === 'ok'
    const folded = isOk && settings.inbox?.autoFoldNormalRoutine !== false
    await this.post({
      dedupeKey: `auto:${ev.id}:${Math.floor(now() / 60_000)}`,
      channel: 'message',
      status: isOk ? 'fyi' : 'reply_needed',
      kind: 'automation_digest',
      title: `${ev.name || '定时巡检'}${isOk ? '' : '（执行异常）'}`,
      summary: ev.summary || (isOk ? '例行巡检已完成' : '请检查模型或工具配置'),
      partnerId: 'qinghe',
      routineNormal: isOk,
      folded,
      unread: !folded,
    })
  }

  async tidyStale() {
    const settings = await this.ctx.settings.get()
    if (settings.inbox?.autoTidyStale === false) return {archived: 0}
    const days = Math.max(1, Number(settings.inbox?.autoTidyDays) || 3)
    const cutoff = now() - days * 24 * 60 * 60 * 1000
    return this.lock.run('inbox', async () => {
      const entries = await this.load()
      let archived = 0
      const next = entries.map(e => {
        if (e.status === 'archived') return e
        if (e.kind === 'creation_work') return e // Never auto-archive active manuscripts
        if (e.channel === 'message' && e.status === 'fyi' && (e.updatedAt || e.createdAt) < cutoff) {
          archived++
          return {...e, status: 'archived' as const, unread: false, updatedAt: now()}
        }
        return e
      })
      if (archived > 0) {
        await this.save(next)
        this.emitChanged(next)
      }
      return {archived}
    })
  }
}
