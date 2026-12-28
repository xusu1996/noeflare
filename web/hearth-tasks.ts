/**
 * Closed-loop creation task lifecycle actions bridged to Hearth (`web/hearth-tasks.ts`).
 * Manages the isolated `workbench:default` sandbox, delivery into Works Library,
 * checkout-for-revision, and receipt cleanup.
 */
export const WORKBENCH_SPACE_ID = 'workbench:default'

export interface HearthTaskDeps {
  getSpaceId: () => string | undefined
  getDefaultSpaceId: () => string | undefined
  call: (method: string, params?: Record<string, any>, spaceId?: string) => Promise<any>
  find: (spaceId: string, workId: string) => any
  link: (local: any, remoteWork: any) => void
  emit: (name: string, detail?: any) => void
  refresh: () => Promise<any>
}

export function createHearthTaskActions(deps: HearthTaskDeps) {
  const { getSpaceId, getDefaultSpaceId, call, find, link, emit, refresh } = deps

  async function completeWork(
    spaceId: string | undefined,
    workId: string,
    targetSpaceId?: string,
    opts?: { forceOverwrite?: boolean; saveAsNew?: boolean }
  ) {
    const sid = spaceId || getSpaceId()
    if (!sid || !workId) throw Error('缺少空间或文稿编号')
    const dest = sid === WORKBENCH_SPACE_ID ? (targetSpaceId || getDefaultSpaceId() || undefined) : undefined
    const res = await call('work.complete', {
      spaceId: sid,
      workId,
      ...(dest ? { targetSpaceId: dest } : {}),
      ...(opts?.forceOverwrite ? { forceOverwrite: true } : {}),
      ...(opts?.saveAsNew ? { saveAsNew: true } : {}),
    }, sid)
    if (sid !== WORKBENCH_SPACE_ID) {
      const local = find(sid, workId)
      if (local && res?.work) {
        delete local.hpending
        delete local.herror
        local.status = 'final'
        local.updatedAt = res.work.mtimeMs || Date.now()
        link(local, res.work)
      }
    }
    emit('work-completed', {
      spaceId: sid,
      workId,
      deliveredWorkId: res?.work?.id || workId,
      deliveredSpaceId: res?.receipt?.targetSpaceId || sid,
      removedSessions: res?.removedSessions || 0,
      removedProposals: res?.removedProposals || 0,
    })
    await refresh()
    return res
  }

  async function checkoutWork(spaceId: string | undefined, workId: string) {
    const sid = spaceId || getSpaceId()
    if (!sid || !workId) throw Error('缺少空间或作品编号')
    const res = await call('work.checkout', { spaceId: sid, workId }, sid)
    emit('work-checked-out', { spaceId: sid, workId, draftId: res?.draft?.id || '' })
    await refresh()
    return res
  }

  async function clearCompletedReceipts() {
    const res = await call('workbench.clearCompleted', {}, WORKBENCH_SPACE_ID)
    await refresh()
    return res
  }

  async function reopenWork(spaceId: string | undefined, workId: string) {
    const sid = spaceId || getSpaceId()
    if (!sid || !workId) throw Error('缺少空间或文稿编号')
    const res = await call('work.reopen', { spaceId: sid, workId }, sid)
    const local = find(sid, workId)
    if (local && res?.work) {
      delete local.hpending
      delete local.herror
      local.status = 'draft'
      local.updatedAt = res.work.mtimeMs || Date.now()
      link(local, res.work)
    }
    emit('work-reopened', { spaceId: sid, workId: res?.work?.id || workId })
    await refresh()
    return res
  }

  async function setTaskStage(spaceId: string | undefined, workId: string, stage: 'todo' | 'active' | 'later') {
    const sid = spaceId || WORKBENCH_SPACE_ID
    if (!sid || !workId) throw Error('缺少空间或文稿编号')
    const res = await call('desk.stage', { spaceId: sid, workId, stage }, sid)
    await refresh()
    return res
  }

  return { completeWork, checkoutWork, clearCompletedReceipts, reopenWork, setTaskStage }
}
