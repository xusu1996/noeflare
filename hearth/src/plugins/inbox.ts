import type {Context} from 'cordis'
import {readFileSync} from 'node:fs'
import {dirname, join} from 'node:path'
import {fail} from '../core/errors.ts'
import type {InboxChannel, InboxKind, InboxStatus} from '../domain/inbox.ts'
import {isPartnerSpaceId} from '../domain/spaces.ts'
import {findPartnerProfile} from './partners.ts'

const str = (v: any, name: string) => {
  if (typeof v !== 'string' || !v) fail('E_INVALID', `缺少参数 ${name}`)
  return v as string
}

/**
 * Cordis Vertical Plugin: Unified Inbox RPCs, Event Hooks & Stale Auto-Tidy.
 */
export const inboxPlugin = {
  name: 'plugin-inbox',
  inject: ['rpc', 'inbox', 'tools', 'corpus', 'spaces'],
  apply(ctx: Context) {
    let partnersDirCache = ''
    void ctx.spaces.root('partner:noe').then(r => { if (r) partnersDirCache = dirname(r) }).catch(() => {})

    const isCoordinatorSpaceSync = (spaceId: string): boolean => {
      if (!isPartnerSpaceId(spaceId)) return false
      const pid = spaceId.slice(8)
      if (pid === 'noe') return true
      if (!partnersDirCache) return true
      try {
        const raw = JSON.parse(readFileSync(join(partnersDirCache, 'registry.json'), 'utf8'))
        const hit = (Array.isArray(raw?.partners) ? raw.partners : []).find((x: any) => String(x?.id || '').trim().toLowerCase() === pid)
        return Boolean(hit?.isCoordinator)
      } catch {
        return false
      }
    }

    const assertCoordinatorSpace = async (spaceId: string) => {
      if (!isPartnerSpaceId(spaceId)) {
        fail('E_DENIED', '仅主协调者 Susie 可调用收件箱批处理工具')
      }
      const pid = spaceId.slice(8)
      if (pid === 'noe') return pid
      const pRoot = await ctx.spaces.root(spaceId).catch(() => '')
      if (pRoot) partnersDirCache = dirname(pRoot)
      const profile = pRoot ? await findPartnerProfile(dirname(pRoot), pid).catch(() => null) : null
      if (!profile?.isCoordinator) {
        fail('E_DENIED', '仅主协调者（isCoordinator）可调用收件箱批处理工具')
      }
      return pid
    }

    const runTriageList = async (p?: {channel?: string, status?: string, limit?: number, includeArchived?: boolean, unreadOnly?: boolean}) => {
      const channel = p?.channel === 'item' || p?.channel === 'message' ? p.channel : undefined
      const status = typeof p?.status === 'string' && p.status.trim() ? p.status.trim() : undefined
      const includeArchived = p?.includeArchived === true || status === 'archived'
      const res = await ctx.inbox.list({channel, status, includeArchived})
      const filtered = p?.unreadOnly === true ? res.entries.filter(e => e.unread) : res.entries
      const limit = Math.min(100, Math.max(1, Number(p?.limit) || 30))
      const items = filtered.slice(0, limit).map(e => ({
        id: e.id,
        channel: e.channel,
        status: e.status,
        kind: e.kind,
        title: e.title,
        summary: e.summary,
        partnerId: e.partnerId,
        spaceId: e.spaceId,
        sessionId: e.sessionId,
        unread: e.unread,
        updatedAt: e.updatedAt,
        ...(e.workRef ? {workRef: e.workRef} : {}),
        ...(e.artifactPath ? {artifactPath: e.artifactPath} : {}),
      }))
      return {total: filtered.length, shown: items.length, counts: res.counts, items}
    }

    const runTriageAct = async (p?: {actions?: Array<{id: string, action: 'archive' | 'defer' | 'save_to_memory', note?: string, tags?: string[]}>}) => {
      const rawActions = Array.isArray(p?.actions) ? p!.actions : []
      if (!rawActions.length) fail('E_INVALID', '请至少提供一条收件箱批处理操作（actions）')
      const actions = rawActions.slice(0, 50)
      const snapshot = await ctx.inbox.list({includeArchived: true})
      const byId = new Map(snapshot.entries.map(e => [e.id, e]))

      const results: Array<{
        id: string
        action: string
        ok: boolean
        status?: string
        memoryId?: string
        corpusId?: string
        qid?: string
        error?: string
      }> = []

      for (const item of actions) {
        const id = String(item?.id || '').trim()
        const action = String(item?.action || '').trim()
        if (!id) {
          results.push({id: '', action, ok: false, error: '缺少条目 id'})
          continue
        }
        const entry = byId.get(id)
        if (!entry) {
          results.push({id, action, ok: false, error: `找不到收件箱条目：${id}`})
          continue
        }
        try {
          if (action === 'archive') {
            await ctx.inbox.updateStatus(id, 'archived')
            results.push({id, action, ok: true, status: 'archived'})
          } else if (action === 'defer') {
            await ctx.inbox.updateStatus(id, 'later')
            results.push({id, action, ok: true, status: 'later'})
          } else if (action === 'save_to_memory') {
            const contentText = [entry.title, entry.summary].filter(Boolean).join('\n').trim() || entry.title
            const cleanNote = typeof item.note === 'string' && item.note.trim()
              ? item.note.trim()
              : `收件箱沉淀（${entry.kind} · ${entry.partnerId}）`
            const cleanTags = Array.isArray(item.tags)
              ? item.tags.map(x => String(x || '').trim()).filter(Boolean)
              : []
            const resolvedTags = cleanTags.length ? cleanTags : ['收件箱']
            const memStream = ctx.get('memoryStream' as any, true) as any
            let memoryId: string | undefined
            if (memStream && typeof memStream.create === 'function') {
              const blockBody = entry.summary
                ? `${entry.summary}\n\n> ${cleanNote}`
                : `${entry.title}\n\n> ${cleanNote}`
              const createdBlock = await memStream.create({
                title: entry.title,
                body: blockBody,
                tags: resolvedTags,
                sourceMeta: {
                  origin: 'inbox',
                  source: '收件箱沉淀',
                  inboxId: entry.id,
                  kind: entry.kind,
                  partnerId: entry.partnerId,
                  note: cleanNote,
                },
              })
              memoryId = createdBlock?.id
            }
            const added = await ctx.corpus.add({
              text: contentText,
              note: cleanNote,
              source: '收件箱沉淀',
              sourceType: 'ai',
              tags: resolvedTags,
            })
            if (memoryId && memStream && typeof memStream.linkCorpusId === 'function') {
              memStream.linkCorpusId(memoryId, added.id, added.qid)
            }
            ctx.rpc.notify('corpus/changed', {action: 'add', id: added.id})
            await ctx.inbox.updateStatus(id, 'archived')
            results.push({id, action, ok: true, status: 'archived', ...(memoryId ? {memoryId} : {}), corpusId: added.id, qid: added.qid})
          } else {
            results.push({id, action, ok: false, error: `不支持的处理动作：${action}`})
          }
        } catch (e: any) {
          results.push({id, action, ok: false, error: e?.message || String(e)})
        }
      }

      const latest = await ctx.inbox.list({})
      ctx.rpc.notify('inbox/changed', {counts: latest.counts})
      return {
        processed: results.filter(r => r.ok).length,
        results,
        counts: latest.counts,
      }
    }

    const m = (name: string, handler: (p: any) => any, description?: string) =>
      ctx.rpc.method(name, handler, {description, plugin: 'plugin-inbox'})

    m('inbox.list', p => ctx.inbox.list({
      channel: p?.channel === 'item' || p?.channel === 'message' ? p.channel : undefined,
      status: typeof p?.status === 'string' ? p.status : undefined,
      includeArchived: p?.includeArchived === true,
      query: typeof p?.query === 'string' ? p.query : undefined,
    }), '列出收件箱事项或消息及其状态分桶计数')

    m('inbox.updateStatus', p => ctx.inbox.updateStatus(
      str(p?.id, 'id'),
      str(p?.status, 'status'),
    ), '更新收件箱条目状态（待处理/进行中/已延后/已归档等）')

    m('inbox.markRead', p => ctx.inbox.markRead(str(p?.id, 'id')), '标记单条收件箱条目已读')

    m('inbox.markOriginRead', p => ctx.inbox.markOriginRead(
      str(p?.spaceId, 'spaceId'),
      str(p?.sessionId, 'sessionId'),
    ), '原对话已读后自动收起关联知会通知')

    m('inbox.post', p => ctx.inbox.post({
      dedupeKey: typeof p?.dedupeKey === 'string' ? p.dedupeKey : undefined,
      channel: (p?.channel === 'message' ? 'message' : 'item') as InboxChannel,
      status: typeof p?.status === 'string' ? (p.status as InboxStatus) : undefined,
      kind: (typeof p?.kind === 'string' ? p.kind : 'task_delivery') as InboxKind,
      title: str(p?.title, 'title'),
      summary: typeof p?.summary === 'string' ? p.summary : '',
      partnerId: typeof p?.partnerId === 'string' ? p.partnerId : undefined,
      spaceId: typeof p?.spaceId === 'string' ? p.spaceId : undefined,
      sessionId: typeof p?.sessionId === 'string' ? p.sessionId : undefined,
      artifactPath: typeof p?.artifactPath === 'string' ? p.artifactPath : undefined,
    }), '向收件箱投递事项或异步消息')

    m('inbox.archiveAllDone', p => ctx.inbox.archiveAllDone(
      p?.channel === 'item' || p?.channel === 'message' ? p.channel : undefined,
    ), '一键归档所有纯知会消息')

    m('inbox.remove', p => ctx.inbox.remove(str(p?.id, 'id')), '删除单条收件箱条目')

    m('inbox.sync', async () => {
      await ctx.inbox.syncWorkbench()
      await ctx.inbox.tidyStale()
      return ctx.inbox.list({})
    }, '同步工作台稿件并执行收件箱整理')

    m('inbox.triageList', p => runTriageList(p || {}), '列出可处理的收件箱条目摘要（支持 channel / status / limit 筛选）')
    m('inbox.triageAct', p => runTriageAct(p || {}), '批量整理收件箱条目（支持归档 archive、延后 defer、沉淀入库 save_to_memory）')

    ctx.tools.register({
      name: 'inbox.triage_list',
      plugin: 'plugin-inbox',
      risk: 'read',
      available: t => isCoordinatorSpaceSync(t.spaceId),
      description: '仅限主协调者 Susie 调用：列出当前可处理或未读的收件箱条目摘要（支持按 channel、status、limit 筛选），便于批量分拣整理。',
      parameters: {
        type: 'object',
        properties: {
          channel: {type: 'string', enum: ['item', 'message'], description: '可选，按通道筛选（item 事项 / message 动态）'},
          status: {type: 'string', description: '可选，按状态筛选（todo / active / later / reply_needed / fyi / archived）'},
          unreadOnly: {type: 'boolean', description: '可选，是否仅返回未读条目'},
          limit: {type: 'integer', minimum: 1, maximum: 100, description: '最多返回条数（默认 30）'},
        },
      },
      async run(args, t) {
        await assertCoordinatorSpace(t.spaceId)
        return runTriageList({
          channel: args.channel,
          status: args.status,
          unreadOnly: args.unreadOnly === true,
          limit: args.limit,
        })
      },
      summarize: (_a, r) => r ? `检视收件箱待分拣条目（${r.shown}/${r.total}）` : '检视收件箱条目',
    })

    ctx.tools.register({
      name: 'inbox.triage_act',
      plugin: 'plugin-inbox',
      risk: 'propose',
      available: t => isCoordinatorSpaceSync(t.spaceId),
      description: '仅限主协调者 Susie 调用：批量整理收件箱条目。支持 archive（归档）、defer（稍后处理/置 later）、save_to_memory（沉淀为原料/记忆并归档）。',
      parameters: {
        type: 'object',
        required: ['actions'],
        properties: {
          actions: {
            type: 'array',
            maxItems: 50,
            items: {
              type: 'object',
              required: ['id', 'action'],
              properties: {
                id: {type: 'string', description: '收件箱条目 ID'},
                action: {type: 'string', enum: ['archive', 'defer', 'save_to_memory'], description: '处理动作'},
                note: {type: 'string', description: '可选，save_to_memory 时附带的备注说明'},
                tags: {type: 'array', items: {type: 'string'}, description: '可选，save_to_memory 时附带的标签列表'},
              },
            },
          },
        },
      },
      async run(args, t) {
        await assertCoordinatorSpace(t.spaceId)
        return runTriageAct({actions: args.actions})
      },
      summarize: (a, r) => r ? `批量处理收件箱 ${r.processed}/${Array.isArray(a?.actions) ? a.actions.length : r.processed} 条` : '批量整理收件箱',
    })

    // Wire Cordis lifecycle events cleanly into InboxStore
    ctx.on('host/interaction-requested' as any, (ev: any) => {
      void ctx.inbox.onInteractionRequested(ev).catch(() => {})
    })
    ctx.on('host/interaction-resolved' as any, (ev: any) => {
      void ctx.inbox.onInteractionResolved(ev).catch(() => {})
    })
    ctx.on('automation/ran' as any, (ev: any) => {
      void ctx.inbox.onAutomationRan(ev).catch(() => {})
    })
    ctx.on('work/completed' as any, (ev: any) => {
      void ctx.inbox.onWorkCompleted(ev).catch(() => {})
    })
    ctx.on('work/deleted' as any, (ev: any) => {
      void ctx.inbox.onWorkDeleted(ev.spaceId, ev.workId).catch(() => {})
    })
    ctx.on('work/workbench-changed' as any, () => {
      void ctx.inbox.syncWorkbench().catch(() => {})
    })
    ctx.on('proposal/created' as any, (ev: any) => {
      void ctx.inbox.onProposalCreated(ev).catch(() => {})
    })
    ctx.on('proposal/resolved' as any, (ev: any) => {
      void ctx.inbox.onProposalResolved(ev?.proposalId || ev?.id).catch(() => {})
    })

    // Initial boot sync & stale tidy (non-blocking)
    void ctx.inbox.syncWorkbench().then(() => ctx.inbox.tidyStale()).catch(() => {})
  },
}
