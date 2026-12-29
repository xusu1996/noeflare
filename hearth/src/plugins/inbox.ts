import type {Context} from 'cordis'
import {fail} from '../core/errors.ts'
import type {InboxChannel, InboxKind, InboxStatus} from '../domain/inbox.ts'

const str = (v: any, name: string) => {
  if (typeof v !== 'string' || !v) fail('E_INVALID', `缺少参数 ${name}`)
  return v as string
}

/**
 * Cordis Vertical Plugin: Unified Inbox RPCs, Event Hooks & Stale Auto-Tidy.
 */
export const inboxPlugin = {
  name: 'plugin-inbox',
  inject: ['rpc', 'inbox'],
  apply(ctx: Context) {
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
