import type {Context} from 'cordis'
import {rm} from 'node:fs/promises'
import {join} from 'node:path'
import {fail} from '../core/errors.ts'
import {truncate, now, shortId, KeyedMutex} from '../core/util.ts'
import {isPartnerSpaceId, isWorkbenchSpaceId, WORKBENCH_SPACE_ID, type TaskStage, type CompletedReceipt} from '../domain/spaces.ts'
import type {ToolContext} from '../agent/tools.ts'

async function resolveTargetSpaceId(ctx: Context, currentSpaceId: string, argSpaceId?: string): Promise<string> {
  if (typeof argSpaceId === 'string' && argSpaceId.trim() && !isPartnerSpaceId(argSpaceId.trim())) {
    return argSpaceId.trim()
  }
  if (!isPartnerSpaceId(currentSpaceId)) return currentSpaceId
  const spaces = await ctx.spaces.list()
  const first = spaces.find(s => s.available)
  if (!first) fail('E_INVALID', '尚未挂载任何创作空间文件夹，请先在左侧添加创作空间。')
  return first!.id
}

/**
 * Resolve which space owns a specific `workId` (especially when a partner in `partner:*`
 * reads, proposes edits to, or derives from a draft in `workbench:default` or a mounted space).
 */
async function resolveSpaceForWork(
  ctx: Context,
  currentSpaceId: string,
  argSpaceId: string | undefined,
  workId: string,
): Promise<string> {
  const explicit = typeof argSpaceId === 'string' ? argSpaceId.trim() : ''
  if (explicit && !isPartnerSpaceId(explicit)) {
    const hit = await ctx.works.read(explicit, workId).catch(() => null)
    if (hit) return explicit
  }
  if (!isPartnerSpaceId(currentSpaceId)) {
    const hit = await ctx.works.read(currentSpaceId, workId).catch(() => null)
    if (hit) return currentSpaceId
  }
  // Check managed Creation Studio (`workbench:default`) first for partner cross-space operations
  const wbHit = await ctx.works.read(WORKBENCH_SPACE_ID, workId).catch(() => null)
  if (wbHit) return WORKBENCH_SPACE_ID
  // Fallback: scan available mounted spaces
  const spaces = await ctx.spaces.list().catch(() => [])
  for (const s of spaces) {
    if (!s.available || s.id === currentSpaceId || s.id === explicit) continue
    const hit = await ctx.works.read(s.id, workId).catch(() => null)
    if (hit) return s.id
  }
  return explicit && !isPartnerSpaceId(explicit)
    ? explicit
    : (isPartnerSpaceId(currentSpaceId) ? WORKBENCH_SPACE_ID : currentSpaceId)
}

const str = (v: any, name: string) => {
  if (typeof v !== 'string' || !v) fail('E_INVALID', `缺少参数 ${name}`)
  return v as string
}

const needWork = (t: ToolContext, workId?: string) => {
  const id = workId || t.workId
  if (!id) fail('E_INVALID', '当前对话没有绑定稿件，请提供 workId')
  return id!
}

const fmtTime = (ms?: number) => {
  if (!ms) return ''
  return new Date(ms).toLocaleString('zh-CN', {year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false})
}

/**
 * Cordis Vertical Plugin: Workspace, Desk, Manuscripts (`Works`), Catalog & Reviewable Proposals.
 * Self-contains RPC methods + Agent Tools with 128K/1M-aware block pagination.
 */
export const workspaceWorksPlugin = {
  name: 'plugin-workspace-works',
  inject: ['rpc', 'spaces', 'catalog', 'works', 'proposals', 'cite', 'settings', 'tools', 'host', 'sessions', 'agent'],
  apply(ctx: Context) {
    const m = (name: string, handler: (p: any) => any, description?: string) =>
      ctx.rpc.method(name, handler, {description, plugin: 'plugin-workspace-works'})

    // ---- spaces ----
    m('space.list', async () => {
      const list = await ctx.spaces.list()
      return Promise.all(list.map(async s => {
        if (!s.available) return {...s, stats: null, desk: 0}
        const [stats, desk] = await Promise.all([ctx.catalog.stats(s.id).catch(() => null), ctx.spaces.desk(s.id).catch(() => null)])
        return {...s, stats, desk: desk?.items.length || 0}
      }))
    }, '列出全部已挂载工作区')
    m('space.mount', p => ctx.spaces.mount(str(p.path, 'path'), {name: p.name, create: !!p.create}), '挂载或新建本地文件夹为空间')
    m('space.unmount', p => ctx.spaces.unmount(str(p.spaceId, 'spaceId')), '移除空间（不删除磁盘文件）')
    m('space.rename', p => ctx.spaces.rename(str(p.spaceId, 'spaceId'), str(p.name, 'name')), '重命名工作区')
    m('space.open', async p => { await ctx.spaces.touch(str(p.spaceId, 'spaceId')); return true }, '切换激活工作区')
    m('space.stats', p => ctx.catalog.stats(str(p.spaceId, 'spaceId')), '获取空间文稿统计')
    m('space.folders', p => ctx.spaces.folders(str(p.spaceId, 'spaceId')), '列出空间文件夹')
    m('space.mkdir', p => ctx.spaces.mkdir(str(p.spaceId, 'spaceId'), str(p.folder, 'folder')), '在空间内新建子目录')
    m('space.refresh', async p => {
      const spaceId = str(p.spaceId, 'spaceId')
      await ctx.catalog.sync(spaceId, true)
      return ctx.catalog.stats(spaceId)
    }, '强制同步空间索引')

    // ---- desk (在案) ----
    const deskView = async (spaceId: string) => {
      const d = await ctx.spaces.desk(spaceId)
      const ids = [...new Set([...d.pinned, ...d.items.map(i => i.workId)])]
      const {items} = ids.length ? await ctx.catalog.list(spaceId, {ids, limit: ids.length}) : {items: []}
      const byId = new Map(items.map(i => [i.id, i]))
      const view = (id: string) => byId.get(id)
      return {
        pinned: d.pinned.map(view).filter(Boolean),
        items: d.items.filter(i => !d.pinned.includes(i.workId)).map(i => view(i.workId) && {...view(i.workId)!, addedAt: i.addedAt}).filter(Boolean),
        missing: ids.filter(id => !byId.has(id)),
      }
    }
    m('desk.get', p => deskView(str(p.spaceId, 'spaceId')), '获取在案草稿台面')
    m('desk.add', async p => {
      const spaceId = str(p.spaceId, 'spaceId'), workId = str(p.workId, 'workId')
      await ctx.works.read(spaceId, workId)
      await ctx.spaces.deskUpdate(spaceId, d => { d.items = [{workId, addedAt: Date.now()}, ...d.items.filter(i => i.workId !== workId)] })
      return deskView(spaceId)
    }, '加入在案台面')
    m('desk.remove', async p => {
      const spaceId = str(p.spaceId, 'spaceId'), workId = str(p.workId, 'workId')
      await ctx.spaces.deskUpdate(spaceId, d => {
        d.items = d.items.filter(i => i.workId !== workId)
        d.pinned = d.pinned.filter(x => x !== workId)
      })
      return deskView(spaceId)
    }, '移出在案台面')
    m('desk.pin', async p => {
      const spaceId = str(p.spaceId, 'spaceId'), workId = str(p.workId, 'workId')
      await ctx.spaces.deskUpdate(spaceId, d => {
        d.pinned = p.pinned === false ? d.pinned.filter(x => x !== workId) : [...d.pinned, workId]
      })
      return deskView(spaceId)
    }, '置顶在案文稿')
    m('desk.stage', async p => {
      const spaceId = str(p.spaceId, 'spaceId'), workId = str(p.workId, 'workId')
      const rawStage = String(p.stage || 'active')
      if (!['todo', 'active', 'later'].includes(rawStage)) fail('E_INVALID', '无效的任务状态：' + rawStage)
      const stage = rawStage as TaskStage
      await ctx.spaces.deskUpdate(spaceId, d => {
        d.stages = d.stages && typeof d.stages === 'object' ? d.stages : {}
        if (stage === 'active') delete d.stages[workId]
        else d.stages[workId] = stage
      })
      if (isWorkbenchSpaceId(spaceId)) ctx.emit('work/workbench-changed' as any, {workId, stage})
      return {ok: true, spaceId, workId, stage}
    }, '更新创作任务分桶状态（待处理/进行中/稍后处理）')

    // ---- works ----
    m('work.list', p => ctx.catalog.list(str(p.spaceId, 'spaceId'), {
      folder: p.folder, kind: p.kind, status: p.status, query: p.query,
      limit: p.limit, offset: p.offset, sort: p.sort,
    }), '列出与全文检索文稿')
    m('work.listAll', async p => {
      const spaces = (await ctx.spaces.list()).filter(s => s.available)
      const perSpace = await Promise.all(spaces.map(async s => {
        const [folders, list, desk, pendingProposals] = await Promise.all([
          ctx.spaces.folders(s.id).catch(() => [] as string[]),
          ctx.catalog.list(s.id, { query: p?.query, limit: Number(p?.limit) || 500 }).catch(() => ({ total: 0, items: [] as any[] })),
          ctx.spaces.desk(s.id).catch(() => ({ schema: 1 as const, pinned: [], items: [], stages: {} })),
          ctx.proposals.list(s.id, { status: 'pending' }).catch(() => [] as any[]),
        ])
        const pendingWorkIds = new Set<string>()
        for (const prop of pendingProposals) {
          if (prop?.target?.kind === 'work' && prop.target.workId) pendingWorkIds.add(prop.target.workId)
        }
        const stages = desk.stages || {}
        const works = (list.items || [])
          .filter(r => r.rel !== 'AGENTS.md' && r.rel !== 'NOEFLARE.md')
          .map(r => {
            const hasPendingProposal = pendingWorkIds.has(r.id)
            const isDone = r.status === 'final' || r.status === 'archived'
            const manualStage = stages[r.id]
            const taskStage = isDone
              ? 'done'
              : (hasPendingProposal || manualStage === 'todo')
                ? 'todo'
                : manualStage === 'later'
                  ? 'later'
                  : 'active'
            return {
              ...r,
              spaceId: s.id,
              spaceName: s.name,
              spacePath: s.path,
              hasPendingProposal,
              taskStage,
            }
          })
        return {
          space: { id: s.id, name: s.name, path: s.path, folders },
          works,
        }
      }))
      const items = perSpace.flatMap(x => x.works).sort((a, b) => (b.mtimeMs || 0) - (a.mtimeMs || 0))
      return { spaces: perSpace.map(x => x.space), items, total: items.length }
    }, '跨全部工作区聚合列出文稿与目录')
    m('work.tree', async p => {
      const spaceId = str(p.spaceId, 'spaceId')
      const [folders, list] = await Promise.all([ctx.spaces.folders(spaceId), ctx.catalog.list(spaceId, {limit: 500})])
      return {folders, total: list.total, items: list.items}
    }, '获取空间完整目录树')
    m('work.read', p => ctx.works.read(str(p.spaceId, 'spaceId'), str(p.workId, 'workId')), '读取文稿内容与段落指纹')
    m('work.create', async p => {
      const spaceId = str(p.spaceId, 'spaceId')
      const doc = await ctx.works.create(spaceId, {
        title: str(p.title, 'title'), kind: p.kind, folder: p.folder,
        body: p.body, parent: p.parent, topic: p.topic,
      })
      if (p.addToDesk !== false) await ctx.spaces.deskUpdate(spaceId, d => { d.items.unshift({workId: doc.id, addedAt: Date.now()}) })
      if (isWorkbenchSpaceId(spaceId)) ctx.emit('work/workbench-changed' as any, {workId: doc.id})
      return doc
    }, '新建文稿')
    m('work.write', p => ctx.works.write(str(p.spaceId, 'spaceId'), str(p.workId, 'workId'), {body: p.body, meta: p.meta}, {
      expectVersion: str(p.expectVersion, 'expectVersion'), reason: 'user',
    }), '保存文稿正文（带乐观锁与快照）')
    m('work.bind', p => ctx.works.ensureId(str(p.spaceId, 'spaceId'), str(p.workId, 'workId')), '为文稿绑定稳定 FrontMatter ID')
    m('work.move', async p => {
      const spaceId = str(p.spaceId, 'spaceId')
      let workId = str(p.workId, 'workId')
      let folder = p.folder
      let fileName = p.fileName
      // Support convenient `toRel` path (e.g. "专栏/新标题.md") alongside `{folder, fileName}`
      if (typeof p.toRel === 'string' && p.toRel.trim()) {
        const cleanRel = p.toRel.trim().replace(/^\/+|\/+$/g, '')
        const slash = cleanRel.lastIndexOf('/')
        folder = slash >= 0 ? cleanRel.slice(0, slash) : ''
        fileName = slash >= 0 ? cleanRel.slice(slash + 1) : cleanRel
      }
      const ensured = await ctx.works.ensureId(spaceId, workId)
      workId = ensured.id
      const expectVersion = p.expectVersion || ensured.version
      return ctx.works.move(spaceId, workId, {folder, fileName}, {expectVersion, dedupe: !!p.dedupe})
    }, '移动或重命名文稿')
    m('work.snapshot', p => ctx.works.saveManualSnapshot(str(p.spaceId, 'spaceId'), str(p.workId, 'workId')), '手动留存文稿磁盘历史快照')
    m('work.versions', p => ctx.works.versions(str(p.spaceId, 'spaceId'), str(p.workId, 'workId')), '列出文稿磁盘历史快照')
    m('work.readVersion', p => ctx.works.readVersion(str(p.spaceId, 'spaceId'), str(p.workId, 'workId'), str(p.snapshotId || p.versionId, 'snapshotId')), '读取指定历史快照正文')
    m('work.restore', async p => {
      const spaceId = str(p.spaceId, 'spaceId')
      const workId = str(p.workId, 'workId')
      const snapshotId = str(p.snapshotId || p.versionId, 'snapshotId')
      const expectVersion = p.expectVersion || (await ctx.works.read(spaceId, workId)).version
      return ctx.works.restore(spaceId, workId, snapshotId, {expectVersion})
    }, '恢复到指定历史快照（保留恢复前快照）')
    m('workbench.list', async () => {
      const [list, desk, pendingProposals] = await Promise.all([
        ctx.catalog.list(WORKBENCH_SPACE_ID, {limit: 200}).catch(() => ({total: 0, items: [] as any[]})),
        ctx.spaces.desk(WORKBENCH_SPACE_ID).catch(() => ({schema: 1 as const, pinned: [], items: [], stages: {}, checkouts: {}, completed: []})),
        ctx.proposals.list(WORKBENCH_SPACE_ID, {status: 'pending'}).catch(() => [] as any[]),
      ])
      const pendingWorkIds = new Set<string>()
      for (const prop of pendingProposals) {
        if (prop?.target?.kind === 'work' && prop.target.workId) pendingWorkIds.add(prop.target.workId)
      }
      const stages = desk.stages || {}
      const checkouts = desk.checkouts || {}
      const order = Array.isArray(desk.order) ? desk.order : []
      const orderMap = new Map(order.map((id, i) => [id, i]))
      const memSvc = ctx.get('memoryStream' as any, true) as any
      const tasks = (list.items || [])
        .filter(r => r.rel !== 'AGENTS.md' && r.rel !== 'NOEFLARE.md')
        .map(r => {
          const hasPendingProposal = pendingWorkIds.has(r.id)
          const manualStage = stages[r.id]
          const taskStage = (hasPendingProposal || manualStage === 'todo')
            ? 'todo'
            : manualStage === 'later'
              ? 'later'
              : 'active'
          const linkedMemoryBlockId = memSvc?.getLinkedBlockIdByWorkId?.(r.id) || null
          return {
            ...r,
            spaceId: WORKBENCH_SPACE_ID,
            spaceName: '创作区',
            hasPendingProposal,
            taskStage,
            checkoutRef: checkouts[r.id] || null,
            linkedMemoryBlockId,
          }
        })
        .sort((a, b) => {
          const aIsChild = Boolean(a.parent)
          const bIsChild = Boolean(b.parent)
          if (aIsChild !== bIsChild) return aIsChild ? 1 : -1
          const ia = orderMap.has(a.id) ? orderMap.get(a.id)! : null
          const ib = orderMap.has(b.id) ? orderMap.get(b.id)! : null
          if (ia !== null && ib !== null) return ia - ib
          if (ia !== null) return bIsChild ? -1 : 1
          if (ib !== null) return aIsChild ? 1 : -1
          return (b.mtimeMs || 0) - (a.mtimeMs || 0)
        })
      return {
        spaceId: WORKBENCH_SPACE_ID,
        tasks,
        completed: Array.isArray(desk.completed) ? desk.completed : [],
      }
    }, '列出托管创作区沙箱中的活跃任务与已完成回执')
    m('workbench.reorder', async p => {
      if (!Array.isArray(p?.orderedIds)) fail('E_INVALID', '缺少参数 orderedIds（必须是数组）')
      const incoming: string[] = []
      const incomingSet = new Set<string>()
      for (const raw of p.orderedIds) {
        const id = String(raw || '').trim()
        if (!id || incomingSet.has(id)) continue
        incomingSet.add(id)
        incoming.push(id)
      }
      const workId = typeof p?.workId === 'string' && p.workId.trim() ? p.workId.trim() : ''
      const hasStage = p?.stage !== undefined && p?.stage !== null && String(p.stage).trim() !== ''
      let stage: TaskStage | null = null
      if (workId && hasStage) {
        const rawStage = String(p.stage).trim()
        if (!['todo', 'active', 'later'].includes(rawStage)) fail('E_INVALID', '无效的任务状态：' + rawStage)
        stage = rawStage as TaskStage
      }
      let nextOrder: string[] = []
      await ctx.spaces.deskUpdate(WORKBENCH_SPACE_ID, d => {
        if (workId && stage) {
          d.stages = d.stages && typeof d.stages === 'object' ? d.stages : {}
          if (stage === 'active') delete d.stages[workId]
          else d.stages[workId] = stage
        }
        const prev = Array.isArray(d.order) ? d.order.filter(id => !incomingSet.has(id)) : []
        nextOrder = [...prev, ...incoming]
        d.order = nextOrder
      })
      return {ok: true, order: nextOrder}
    }, '保存托管工作区的手工排序（可选同步更新任务分桶状态）')
    m('workbench.clearCompleted', async () => {
      await ctx.spaces.deskUpdate(WORKBENCH_SPACE_ID, d => {
        d.completed = []
      })
      return {ok: true}
    }, '清空创作区已完成回执（不影响作品库成品）')
    const workLifecycleLock = new KeyedMutex()
    const VALID_DERIVE_KINDS = new Set(['article', 'image_text', 'video', 'short_post', 'script', 'note'])
    const replaceLeadingHeading = (body: string, nextTitle: string) => {
      const clean = String(body || '').trim()
      if (/^#\s+[^\n]+/.test(clean)) return clean.replace(/^#\s+[^\n]+/, `# ${nextTitle}`)
      return `# ${nextTitle}\n\n${clean}`.trimEnd()
    }
    m('work.derive', async p => {
      const parentWorkId = str(p.parentWorkId, 'parentWorkId')
      const rawKind = String(p.kind || 'article').trim()
      const kind = (VALID_DERIVE_KINDS.has(rawKind) ? rawKind : 'article') as any
      const copyBody = p.copyBody === true
      return workLifecycleLock.run(`derive:${parentWorkId}`, async () => {
        const src = await ctx.works.read(WORKBENCH_SPACE_ID, parentWorkId)
        const rootId = src.parent || src.id
        const rootDoc = rootId === src.id ? src : await ctx.works.read(WORKBENCH_SPACE_ID, rootId)
        const suffixMap: Record<string, string> = {
          script: '口播脚本',
          image_text: '图文',
          video: '视频脚本',
          short_post: '短文',
          article: '新视角',
          note: '笔记',
        }
        const defaultTitle = `${rootDoc.title || '未命名'} · ${suffixMap[kind] || '衍生页'}`
        const title = String(p.title || '').trim().slice(0, 120) || defaultTitle
        let body = ''
        if (copyBody) {
          body = replaceLeadingHeading(rootDoc.body, title)
        } else if (kind === 'script' || kind === 'video') {
          body = `# ${title}\n\n`
        } else if (kind === 'image_text') {
          body = `# ${title}\n\n`
        } else if (kind === 'short_post') {
          body = `# ${title}\n\n`
        } else {
          body = `# ${title}\n\n`
        }
        const child = await ctx.works.create(WORKBENCH_SPACE_ID, {
          title,
          kind,
          parent: rootId,
          body,
          topic: rootDoc.topic,
          status: 'draft',
        })
        await ctx.spaces.deskUpdate(WORKBENCH_SPACE_ID, d => {
          d.items = [{workId: child.id, addedAt: Date.now()}, ...d.items.filter(x => x.workId !== child.id)]
        }).catch(() => {})
        return {work: child, rootId}
      })
    }, '在托管工作区内从主稿衍生新形态或新视角子页面')
    m('work.promoteChild', async p => {
      const childWorkId = str(p.childWorkId, 'childWorkId')
      return workLifecycleLock.run(`promote:${childWorkId}`, async () => {
        const child = await ctx.works.read(WORKBENCH_SPACE_ID, childWorkId)
        if (!child.parent) fail('E_INVALID', '当前页面已经是主稿，无需重复设为父级主稿')
        const root = await ctx.works.read(WORKBENCH_SPACE_ID, child.parent!)
        const backupTitle = `${root.title || '未命名'} · 原主稿备份`
        const nextRootBody = child.body
        const nextChildBody = replaceLeadingHeading(root.body, backupTitle)
        await ctx.works.write(
          WORKBENCH_SPACE_ID,
          root.id,
          {body: nextRootBody, meta: {kind: child.kind}},
          {expectVersion: root.version, reason: 'promote-child'},
        )
        await ctx.works.write(
          WORKBENCH_SPACE_ID,
          child.id,
          {body: nextChildBody, meta: {kind: root.kind}},
          {expectVersion: child.version, reason: 'demote-root-backup'},
        )
        return {rootId: root.id, childId: child.id}
      })
    }, '将衍生视角页面设为主稿（原主稿内容自动留存到该子页面作为备份）')
    m('work.checkout', async p => {
      const spaceId = str(p.spaceId, 'spaceId'), workId = str(p.workId, 'workId')
      if (isWorkbenchSpaceId(spaceId) || isPartnerSpaceId(spaceId)) fail('E_INVALID', '只能从作品库签出作品进行修订')
      return workLifecycleLock.run(`checkout:${spaceId}:${workId}`, async () => {
        const wbDesk = await ctx.spaces.desk(WORKBENCH_SPACE_ID)
        const checkouts = wbDesk.checkouts || {}
        for (const [draftId, ref] of Object.entries(checkouts)) {
          if (ref?.spaceId === spaceId && ref?.workId === workId) {
            const existingDraft = await ctx.works.read(WORKBENCH_SPACE_ID, draftId).catch(() => null)
            if (existingDraft) {
              return {draft: existingDraft, source: {spaceId, workId}, existing: true}
            }
          }
        }
        const ensured = await ctx.works.ensureId(spaceId, workId)
        const draft = await ctx.works.create(WORKBENCH_SPACE_ID, {
          title: ensured.title,
          body: ensured.body,
          kind: ensured.kind,
          topic: ensured.topic,
          status: 'draft',
        })
        await ctx.spaces.deskUpdate(WORKBENCH_SPACE_ID, d => {
          d.items = [{workId: draft.id, addedAt: Date.now()}, ...d.items.filter(x => x.workId !== draft.id)]
          if (d.stages) delete d.stages[draft.id]
          d.checkouts = d.checkouts || {}
          d.checkouts[draft.id] = {
            spaceId,
            workId: ensured.id,
            rel: ensured.rel,
            baseVersion: ensured.version,
          }
          d.completed = (d.completed || []).filter(r => !(r.targetSpaceId === spaceId && r.targetWorkId === ensured.id))
        })
        return {draft, source: {spaceId, workId: ensured.id}, existing: false}
      })
    }, '从作品库签出一份成品到托管创作区开启修订任务')
    m('work.complete', async p => {
      const spaceId = str(p.spaceId, 'spaceId'), workId = str(p.workId, 'workId')
      return workLifecycleLock.run(`complete:${spaceId}:${workId}`, async () => {
        if (isWorkbenchSpaceId(spaceId)) {
          const forceOverwrite = p?.forceOverwrite === true
          const saveAsNew = p?.saveAsNew === true
          const targetDoc = await ctx.works.read(WORKBENCH_SPACE_ID, workId)
          const rootId = targetDoc.parent || targetDoc.id
          const draft = rootId === targetDoc.id ? targetDoc : await ctx.works.read(WORKBENCH_SPACE_ID, rootId)
          const allWb = await ctx.catalog.list(WORKBENCH_SPACE_ID, {limit: 500}).catch(() => ({items: [] as any[]}))
          const childRows = (allWb.items || []).filter((r: any) => r.parent === rootId && r.id !== rootId)
          const groupIds = [rootId, ...childRows.map((c: any) => c.id)]

          // 1. Cancel any active agent runs targeting sessions bound to any work in this group
          const activeRuns = ctx.agent.active()
          for (const gid of groupIds) {
            const boundSessions = await ctx.sessions.list(spaceId, {workId: gid}).catch(() => [] as any[])
            const boundIds = new Set(boundSessions.map((s: any) => s.id))
            for (const r of activeRuns) {
              if (r.spaceId === spaceId && boundIds.has(r.sessionId)) {
                ctx.agent.cancel(r.runId)
              }
            }
          }

          const wbDesk = await ctx.spaces.desk(WORKBENCH_SPACE_ID)
          const checkoutRef = wbDesk.checkouts?.[rootId] || wbDesk.checkouts?.[draft.id] || null
          const memSvc = ctx.get('memoryStream' as any, true) as any
          const linkedMemId: string | null = (!saveAsNew && !checkoutRef && memSvc?.getLinkedBlockIdByWorkId)
            ? (memSvc.getLinkedBlockIdByWorkId(rootId) || null)
            : null
          const hasKeepIds = Array.isArray(p?.keepIds) && p.keepIds.length > 0

          // In-place Memory Stream sync: when this workbench draft was opened from an existing Memory Card
          // via `[在创作台打开]`, sync changes back to that card without creating a duplicate file under 作品/.
          if (linkedMemId && !hasKeepIds && childRows.length === 0) {
            await memSvc.completeDeskWork(rootId, draft)
            const bodyNoHeading = String(draft.body || '').replace(/^\s*#\s+[^\n]+(?:\n+|$)/, '').replace(/\s+/g, ' ').trim()
            const receipt: CompletedReceipt = {
              id: shortId('rc'),
              title: draft.title || '未命名',
              excerpt: bodyNoHeading.slice(0, 120),
              completedAt: now(),
              targetSpaceId: 'memory',
              targetSpaceName: '记忆流',
              targetWorkId: linkedMemId,
              targetRel: '',
            }
            let removedSessions = 0
            let removedProposals = 0
            if (draft.rel) {
              const pAbs = await ctx.spaces.resolve(WORKBENCH_SPACE_ID, draft.rel).catch(() => '')
              if (pAbs) await rm(pAbs, {force: true}).catch(() => {})
            }
            await ctx.catalog.sync(WORKBENCH_SPACE_ID, true).catch(() => {})
            const [sRes, pRes] = await Promise.all([
              ctx.sessions.purgeWork(WORKBENCH_SPACE_ID, rootId),
              ctx.proposals.purgeWork(WORKBENCH_SPACE_ID, rootId),
              ctx.works.purgeVersions(WORKBENCH_SPACE_ID, rootId),
            ])
            removedSessions += sRes?.removedSessions || 0
            removedProposals += pRes?.removedProposals || 0
            await ctx.spaces.deskUpdate(WORKBENCH_SPACE_ID, d => {
              d.items = d.items.filter(x => x.workId !== rootId)
              d.pinned = d.pinned.filter(x => x !== rootId)
              if (Array.isArray(d.order)) d.order = d.order.filter(id => id !== rootId)
              if (d.stages) delete d.stages[rootId]
              if (d.checkouts) delete d.checkouts[rootId]
              d.completed = [
                receipt,
                ...(d.completed || []).filter(r => r.targetWorkId !== linkedMemId),
              ].slice(0, 30)
            }).catch(() => {})
            ctx.emit('work/completed' as any, {
              spaceId: WORKBENCH_SPACE_ID,
              workId: rootId,
              title: draft.title,
              deliveredWorkId: linkedMemId,
              destSpaceId: 'memory',
              syncedMemoryBlockId: linkedMemId,
            })
            return {work: draft, syncedMemoryBlockId: linkedMemId, deliveredCount: 1, receipt, removedSessions, removedProposals}
          }

          const spaces = (await ctx.spaces.list()).filter(s => s.available)
          const keepSet = hasKeepIds ? new Set(p.keepIds.map((x: any) => String(x))) : new Set([rootId])

          let delivered: any = null
          let deliveredCount = 0
          let destSpaceId = ''
          const resolveDestSpace = () => {
            const requestedDest = typeof p.targetSpaceId === 'string' && p.targetSpaceId.trim() ? p.targetSpaceId.trim() : ''
            let destSpace: (typeof spaces)[number] | null = null
            if (requestedDest) {
              destSpace = spaces.find(s => s.id === requestedDest) || null
              if (!destSpace) {
                fail(
                  'E_NOT_FOUND',
                  '指定的目标作品库文件夹已不可用或已移除，已中止交付以避免误写入其他作品库。',
                  {reason: 'target_space_unavailable', targetSpaceId: requestedDest},
                )
              }
            } else {
              destSpace = spaces[0] || null
            }
            if (!destSpace) fail('E_INVALID', '请先在作品库中绑定一个本地文件夹')
            return destSpace!.id
          }

          if (keepSet.has(rootId)) {
            if (checkoutRef && !saveAsNew) {
              const target = await ctx.works.read(checkoutRef.spaceId, checkoutRef.workId).catch(() => null)
              if (!target) {
                fail(
                  'E_NOT_FOUND',
                  '找不到签出时对应的原成品（可能已被移动、删除或所属作品库已移除），已中止交付以避免误写入其他作品库。',
                  {reason: 'checkout_target_missing', sourceSpaceId: checkoutRef.spaceId, sourceWorkId: checkoutRef.workId},
                )
              }
              if (checkoutRef.baseVersion && target.version !== checkoutRef.baseVersion && !forceOverwrite) {
                fail(
                  'E_CONFLICT',
                  '作品库中的原稿在签出后已被外部修改，已中止覆盖以保护外部新增内容。',
                  {
                    reason: 'checkout_conflict',
                    sourceSpaceId: checkoutRef.spaceId,
                    sourceWorkId: checkoutRef.workId,
                    baseVersion: checkoutRef.baseVersion,
                    currentVersion: target.version,
                  },
                )
              }
              delivered = await ctx.works.write(
                checkoutRef.spaceId,
                target.id,
                {body: draft.body, meta: {status: 'final', kind: draft.kind, topic: draft.topic || null}},
                {expectVersion: forceOverwrite ? target.version : (checkoutRef.baseVersion || target.version), reason: 'complete-revision'},
              )
              destSpaceId = checkoutRef.spaceId
              deliveredCount++
            }
            if (!delivered) {
              destSpaceId = resolveDestSpace()
              delivered = await ctx.works.create(destSpaceId, {
                title: draft.title,
                body: draft.body,
                kind: draft.kind,
                topic: draft.topic,
                status: 'final',
              })
              deliveredCount++
            }
          }

          for (const cRow of childRows) {
            if (!keepSet.has(cRow.id)) continue
            const childDoc = await ctx.works.read(WORKBENCH_SPACE_ID, cRow.id).catch(() => null)
            if (!childDoc) continue
            if (!destSpaceId) destSpaceId = checkoutRef?.spaceId || resolveDestSpace()
            const savedChild = await ctx.works.create(destSpaceId, {
              title: childDoc.title,
              body: childDoc.body,
              kind: childDoc.kind,
              topic: childDoc.topic || draft.topic,
              ...(delivered?.id ? {parent: delivered.id} : {}),
              status: 'final',
            })
            if (!delivered) delivered = savedChild
            deliveredCount++
          }

          if (!delivered) fail('E_INVALID', '请至少勾选 1 个要归档进作品库的页面')

          const destSpaceName = spaces.find(s => s.id === destSpaceId)?.name || '作品库'
          const bodyNoHeading = String(delivered.body || '').replace(/^\s*#\s+[^\n]+(?:\n+|$)/, '').replace(/\s+/g, ' ').trim()
          const excerpt = deliveredCount > 1
            ? `已入库 ${deliveredCount} 页 · ${bodyNoHeading.slice(0, 100)}`
            : bodyNoHeading.slice(0, 120)
          const receipt: CompletedReceipt = {
            id: shortId('rc'),
            title: delivered.title || draft.title || '未命名',
            excerpt,
            completedAt: now(),
            targetSpaceId: destSpaceId,
            targetSpaceName: destSpaceName,
            targetWorkId: delivered.id,
            targetRel: delivered.rel || '',
          }

          // Permanently remove all sandbox draft files and transient residues in this group
          let removedSessions = 0
          let removedProposals = 0
          const docsToRemove = [draft.rel, ...childRows.map((c: any) => c.rel)].filter(Boolean)
          for (const rel of docsToRemove) {
            const pAbs = await ctx.spaces.resolve(WORKBENCH_SPACE_ID, rel).catch(() => '')
            if (pAbs) await rm(pAbs, {force: true}).catch(() => {})
          }
          await ctx.catalog.sync(WORKBENCH_SPACE_ID, true).catch(() => {})
          for (const gid of groupIds) {
            const [sRes, pRes] = await Promise.all([
              ctx.sessions.purgeWork(WORKBENCH_SPACE_ID, gid),
              ctx.proposals.purgeWork(WORKBENCH_SPACE_ID, gid),
              ctx.works.purgeVersions(WORKBENCH_SPACE_ID, gid),
            ])
            removedSessions += sRes?.removedSessions || 0
            removedProposals += pRes?.removedProposals || 0
          }
          const groupSet = new Set(groupIds)
          await ctx.spaces.deskUpdate(WORKBENCH_SPACE_ID, d => {
            d.items = d.items.filter(x => !groupSet.has(x.workId))
            d.pinned = d.pinned.filter(x => !groupSet.has(x))
            if (Array.isArray(d.order)) d.order = d.order.filter(id => !groupSet.has(id))
            if (d.stages) for (const gid of groupIds) delete d.stages[gid]
            if (d.checkouts) for (const gid of groupIds) delete d.checkouts[gid]
            d.completed = [
              receipt,
              ...(d.completed || []).filter(r => !(r.targetSpaceId === destSpaceId && r.targetWorkId === delivered.id)),
            ].slice(0, 30)
          }).catch(() => {})
          if (memSvc?.ingestCompletedWork && destSpaceId && delivered?.id) {
            await memSvc.ingestCompletedWork(destSpaceId, delivered.id).catch(() => {})
          }
          ctx.emit('work/completed' as any, {
            spaceId: WORKBENCH_SPACE_ID,
            workId: rootId,
            title: delivered.title,
            deliveredWorkId: delivered.id,
            destSpaceId,
          })
          return {work: delivered, deliveredCount, receipt, removedSessions, removedProposals}
        }

        // 1. Cancel any active agent runs targeting sessions bound to this work
        const boundSessions = await ctx.sessions.list(spaceId, {workId}).catch(() => [] as any[])
        const boundIds = new Set(boundSessions.map((s: any) => s.id))
        for (const r of ctx.agent.active()) {
          if (r.spaceId === spaceId && boundIds.has(r.sessionId)) {
            ctx.agent.cancel(r.runId)
          }
        }

        // Legacy in-place completion for works already inside a user space
        const ensured = await ctx.works.ensureId(spaceId, workId)
        const finalDoc = await ctx.works.write(spaceId, ensured.id, {meta: {status: 'final'}}, {expectVersion: ensured.version, reason: 'complete'})
        await ctx.spaces.deskUpdate(spaceId, d => {
          d.items = d.items.filter(x => x.workId !== ensured.id)
          d.pinned = d.pinned.filter(x => x !== ensured.id)
          if (d.stages) delete d.stages[ensured.id]
        }).catch(() => {})
        const [{removedSessions}, {removedProposals}] = await Promise.all([
          ctx.sessions.purgeWork(spaceId, ensured.id),
          ctx.proposals.purgeWork(spaceId, ensured.id),
          ctx.works.purgeVersions(spaceId, ensured.id),
        ])
        return {work: finalDoc, deliveredCount: 1, removedSessions, removedProposals}
      })
    }, '完成创作任务：成品定稿归入作品库，并销毁过程对话、改稿建议与版本快照')
    m('work.reopen', async p => {
      const spaceId = str(p.spaceId, 'spaceId'), workId = str(p.workId, 'workId')
      const ensured = await ctx.works.ensureId(spaceId, workId)
      const draftDoc = await ctx.works.write(spaceId, ensured.id, {meta: {status: 'draft'}}, {expectVersion: ensured.version, reason: 'reopen'})
      await ctx.spaces.deskUpdate(spaceId, d => {
        d.items = [{workId: ensured.id, addedAt: Date.now()}, ...d.items.filter(x => x.workId !== ensured.id)]
        if (d.stages) delete d.stages[ensured.id]
      }).catch(() => {})
      return {work: draftDoc}
    }, '将已定稿作品重新开启为创作修订任务')
    const deleteOneWork = async (spaceId: string, workId: string, expectAlreadyTrashed: boolean) => {
      if (isWorkbenchSpaceId(spaceId)) {
        const allWb = await ctx.catalog.list(WORKBENCH_SPACE_ID, {limit: 500}).catch(() => ({items: [] as any[]}))
        const children = (allWb.items || []).filter((r: any) => r.parent === workId && r.id !== workId)
        for (const ch of children) {
          await ctx.works.delete(WORKBENCH_SPACE_ID, ch.id, {expectAlreadyTrashed}).catch(() => {})
          await Promise.all([
            ctx.sessions.purgeWork(WORKBENCH_SPACE_ID, ch.id).catch(() => {}),
            ctx.proposals.purgeWork(WORKBENCH_SPACE_ID, ch.id).catch(() => {}),
            ctx.works.purgeVersions(WORKBENCH_SPACE_ID, ch.id).catch(() => {}),
          ])
        }
        await ctx.spaces.deskUpdate(WORKBENCH_SPACE_ID, d => {
          const drop = new Set([workId, ...children.map((c: any) => c.id)])
          d.items = d.items.filter(x => !drop.has(x.workId))
          d.pinned = d.pinned.filter(x => !drop.has(x))
          if (Array.isArray(d.order)) d.order = d.order.filter(id => !drop.has(id))
          if (d.stages) for (const id of drop) delete d.stages[id]
          if (d.checkouts) for (const id of drop) delete d.checkouts[id]
        }).catch(() => {})
      }
      const res = await ctx.works.delete(spaceId, workId, {expectAlreadyTrashed})
      await Promise.all([
        ctx.sessions.purgeWork(spaceId, workId).catch(() => {}),
        ctx.proposals.purgeWork(spaceId, workId).catch(() => {}),
        ctx.works.purgeVersions(spaceId, workId).catch(() => {}),
      ])
      ctx.emit('work/deleted' as any, {spaceId, workId})
      return res
    }
    m('work.delete', async p => {
      const spaceId = str(p.spaceId, 'spaceId'), workId = str(p.workId, 'workId')
      return deleteOneWork(spaceId, workId, p.expectAlreadyTrashed === true)
    }, '安全删除文稿文件并同步目录索引')
    m('work.batchMove', async p => {
      const spaceId = str(p.spaceId, 'spaceId')
      if (!Array.isArray(p.workIds)) fail('E_INVALID', '缺少参数 workIds（必须是数组）')
      const folder = String(p.folder ?? '').trim()
      let moved = 0
      const failed: {workId: string, error: string}[] = []
      for (const rawId of p.workIds) {
        const workId = String(rawId || '').trim()
        if (!workId) continue
        try {
          const ensured = await ctx.works.ensureId(spaceId, workId)
          await ctx.works.move(spaceId, ensured.id, {folder}, {expectVersion: ensured.version, dedupe: true})
          moved++
        } catch (e: any) {
          failed.push({workId, error: e?.message || String(e)})
        }
      }
      return {moved, failed}
    }, '批量移动多篇文稿到指定目录（逐项错误聚合）')
    m('work.batchDelete', async p => {
      const spaceId = str(p.spaceId, 'spaceId')
      if (!Array.isArray(p.workIds)) fail('E_INVALID', '缺少参数 workIds（必须是数组）')
      const expectAlreadyTrashed = p.expectAlreadyTrashed === true
      let deleted = 0
      const failed: {workId: string, error: string}[] = []
      for (const rawId of p.workIds) {
        const workId = String(rawId || '').trim()
        if (!workId) continue
        try {
          await deleteOneWork(spaceId, workId, expectAlreadyTrashed)
          deleted++
        } catch (e: any) {
          failed.push({workId, error: e?.message || String(e)})
        }
      }
      return {deleted, failed}
    }, '批量安全删除多篇文稿（逐项错误聚合）')

    // ---- proposals ----
    m('proposal.list', p => ctx.proposals.list(str(p.spaceId, 'spaceId'), {workId: p.workId, status: p.status, sessionId: p.sessionId}), '列出修改建议')
    m('proposal.get', p => ctx.proposals.get(str(p.spaceId, 'spaceId'), str(p.proposalId, 'proposalId')), '读取单条修改建议')
    m('proposal.accept', async p => {
      const pid = str(p.proposalId, 'proposalId')
      const res = await ctx.proposals.accept(str(p.spaceId, 'spaceId'), pid)
      ctx.emit('proposal/resolved' as any, {proposalId: pid, decision: 'accepted'})
      return res
    }, '采纳修改建议')
    m('proposal.reject', async p => {
      const pid = str(p.proposalId, 'proposalId')
      const res = await ctx.proposals.reject(str(p.spaceId, 'spaceId'), pid)
      ctx.emit('proposal/resolved' as any, {proposalId: pid, decision: 'rejected'})
      return res
    }, '放弃修改建议')
    m('proposal.undo', p => ctx.proposals.undo(str(p.spaceId, 'spaceId'), str(p.proposalId, 'proposalId')), '撤销已采纳的建议')

    // ---- agent tools ----
    ctx.tools.register({
      name: 'work.tree',
      plugin: 'plugin-workspace-works',
      risk: 'read',
      description: '返回当前空间的完整目录树、所有文件夹与全部稿件（含 parent 父子关系、kind 类型、status 状态、字数、最后修改时间）。伙伴模式下不传 spaceId 时聚合全部可用创作空间。',
      parameters: {
        type: 'object',
        properties: {
          spaceId: {type: 'string', description: '可选，目标创作空间 ID（伙伴模式下跨空间操作时使用）'},
          includeArchived: {type: 'boolean', description: '是否包含已归档稿件，默认 false'},
        },
      },
      async run(args, t) {
        const perms = (await ctx.settings.get()).permissions
        if (perms && perms.allowWorkspaceRead === false) fail('E_DENIED', '已在「能力与权限」中关闭空间稿件读取权限。')
        if (isPartnerSpaceId(t.spaceId) && !args.spaceId) {
          const allSpaces = (await ctx.spaces.list()).filter(s => s.available)
          const aggregated = await Promise.all(allSpaces.map(async s => {
            const list = await ctx.catalog.list(s.id, {limit: 200}).catch(() => ({total: 0, items: [] as any[]}))
            return {
              spaceId: s.id,
              spaceName: s.name,
              total: list.total,
              items: list.items
                .filter(r => r.rel !== 'AGENTS.md' && r.rel !== 'NOEFLARE.md')
                .map(r => ({
                  workId: r.id, spaceId: s.id, spaceName: s.name, title: r.title, rel: r.rel,
                  folder: r.folder || '', kind: r.kind, status: r.status, topic: r.topic || '',
                  size: r.size || 0, updatedAt: r.mtimeMs, updatedAtText: fmtTime(r.mtimeMs),
                })),
            }
          }))
          const total = aggregated.reduce((n, s) => n + s.items.length, 0)
          return {spaces: aggregated, total, items: aggregated.flatMap(s => s.items)}
        }
        const spaceId = await resolveTargetSpaceId(ctx, t.spaceId, args.spaceId)
        const [workspaceRoot, folders, list] = await Promise.all([
          ctx.spaces.root(spaceId),
          ctx.spaces.folders(spaceId),
          ctx.catalog.list(spaceId, {limit: 500}),
        ])
        const items = list.items
          .map(r => ({
            workId: r.id, spaceId, title: r.title, rel: r.rel, folder: r.folder || '',
            kind: r.kind, status: r.status, topic: r.topic || '', parent: r.parent || null,
            size: r.size || 0, updatedAt: r.mtimeMs, updatedAtText: fmtTime(r.mtimeMs),
          }))
        return {spaceId, workspaceRoot, folders, total: items.length, items}
      },
      summarize: (_a, r) => r ? (r.spaces ? `读取全部 ${r.spaces.length} 个创作空间（${r.total} 篇稿件）` : `读取空间结构树（${r.folders.length} 个目录 · ${r.total} 篇稿件）`) : '读取空间结构树',
    })

    ctx.tools.register({
      name: 'work.read',
      plugin: 'plugin-workspace-works',
      risk: 'read',
      description: '读取当前稿件（或本空间另一篇稿件）的段落列表。返回段落编号（如 b3）、类型、原文、最后修改时间与当前选区。支持 offset / limit 分段精读超长稿件；修改前必须先读取。',
      parameters: {
        type: 'object',
        properties: {
          spaceId: {type: 'string', description: '可选，目标创作空间 ID（伙伴模式下跨空间操作时使用）'},
          workId: {type: 'string', description: '可选，默认当前稿件'},
          blockIds: {type: 'array', items: {type: 'string'}, maxItems: 60, description: '可选，只返回指定段落编号'},
          offset: {type: 'integer', minimum: 0, description: '起始段落索引，默认 0'},
          limit: {type: 'integer', minimum: 1, maximum: 500, description: '最多返回段落数，默认全部（超长稿件自动分段）'},
        },
      },
      async run(args, t) {
        const targetId = needWork(t, args.workId)
        const spaceId = await resolveSpaceForWork(ctx, t.spaceId, args.spaceId, targetId)
        if (targetId !== t.workId) {
          const perms = (await ctx.settings.get()).permissions
          if (perms && perms.allowWorkspaceRead === false) fail('E_DENIED', '已在「能力与权限」中关闭跨稿读取权限。')
        }
        const doc = await ctx.works.read(spaceId, targetId)
        const totalBlocks = doc.blocks.length
        let selected = doc.blocks.map(b => ({id: b.id, kind: b.kind, text: b.text}))
        if (args.blockIds?.length) {
          selected = selected.filter(b => args.blockIds.includes(b.id))
        } else if (args.offset !== undefined || args.limit !== undefined) {
          const start = args.offset || 0
          const count = args.limit || 200
          selected = selected.slice(start, start + count)
        }
        // Scale character budget dynamically with active model context window (96K chars on 1M models, 36K on 128K)
        const maxBudget = (t.contextWindow || 131_072) >= 500_000 ? 96_000 : 36_000
        let budget = maxBudget
        const outBlocks: {id: string, kind: string, text: string}[] = []
        let truncatedAtBlock: string | null = null
        for (const b of selected) {
          if (budget <= 0) {
            truncatedAtBlock = b.id
            break
          }
          const text = truncate(b.text, Math.max(400, budget))
          budget -= b.text.length
          outBlocks.push({...b, text})
        }
        const workspaceRoot = await ctx.spaces.root(spaceId)
        return {
          spaceId, workId: doc.id, title: doc.title, kind: doc.kind, status: doc.status, rel: doc.rel,
          absPath: join(workspaceRoot, doc.rel), workspaceRoot,
          version: doc.version, updatedAt: doc.mtimeMs, updatedAtText: fmtTime(doc.mtimeMs),
          totalBlocks,
          returnedBlocks: outBlocks.length,
          ...(truncatedAtBlock ? {hasMore: true, nextBlockHint: `后续内容从 ${truncatedAtBlock} 开始，可传 offset 继续读取`} : {}),
          selectedBlockIds: t.selection?.workId === doc.id ? t.selection.blockIds : [],
          blocks: outBlocks,
        }
      },
      summarize: (_a, r) => r ? `读取《${r.title}》${r.returnedBlocks}/${r.totalBlocks} 段` : '读取稿件',
    })

    ctx.tools.register({
      name: 'workspace.list',
      plugin: 'plugin-workspace-works',
      risk: 'read',
      description: '在当前空间里按关键词检索稿件（全文 FTS5 索引），返回修改时间与摘要，用于参考同空间的其他文章或口播。',
      parameters: {
        type: 'object',
        properties: {
          spaceId: {type: 'string', description: '可选，目标创作空间 ID（伙伴模式下跨空间操作时使用）'},
          query: {type: 'string', maxLength: 100},
          folder: {type: 'string'},
          kind: {type: 'string', enum: ['article', 'script', 'note']},
          limit: {type: 'integer', minimum: 1, maximum: 30},
        },
      },
      async run(args, t) {
        const perms = (await ctx.settings.get()).permissions
        if (perms && perms.allowWorkspaceRead === false) fail('E_DENIED', '已在「能力与权限」中关闭空间稿件检索权限。')
        const spaceId = await resolveTargetSpaceId(ctx, t.spaceId, args.spaceId)
        const {total, items} = await ctx.catalog.list(spaceId, {
          query: args.query, folder: args.folder, kind: args.kind, limit: args.limit || 12,
        })
        return {
          spaceId,
          total,
          items: items.map(r => ({
            workId: r.id, spaceId, title: r.title, rel: r.rel, kind: r.kind, status: r.status,
            parent: r.parent || null, updatedAt: r.mtimeMs, updatedAtText: fmtTime(r.mtimeMs),
            excerpt: r.excerpt.slice(0, 180),
          })),
        }
      },
      summarize: (a, r) => r ? `在空间中找到 ${r.total} 篇${a.query ? `「${a.query}」相关` : ''}稿件` : '查找空间稿件',
    })

    ctx.tools.register({
      name: 'work.propose',
      plugin: 'plugin-workspace-works',
      risk: 'propose',
      description: '对稿件提交对照修改建议（不会直接改正文，作者采纳后才写入）。每处操作支持 op: "replace"（替换段落，默认）、"insert_after"（在段落后插入）、"insert_before"（在段落前插入）、"delete"（删除段落）；也可用 newTitle 修改标题。',
      parameters: {
        type: 'object',
        properties: {
          spaceId: {type: 'string', description: '可选，目标创作空间 ID（默认自动定位创作台 workbench:default 或已挂载空间中的该稿件）'},
          workId: {type: 'string'},
          newTitle: {type: 'string', maxLength: 100, description: '可选，建议修改的新标题'},
          edits: {
            type: 'array',
            maxItems: 16,
            items: {
              type: 'object',
              required: ['blockId'],
              properties: {
                op: {type: 'string', enum: ['replace', 'insert_after', 'insert_before', 'delete'], description: '默认 replace'},
                blockId: {type: 'string'},
                after: {type: 'string', maxLength: 8000, description: 'replace/insert 时的新文本；delete 时可省略'},
              },
            },
          },
          rationale: {type: 'string', maxLength: 600, description: '一两句话说明为什么这样改'},
        },
      },
      async run(args, t) {
        const targetWorkId = needWork(t, args.workId)
        const targetSpaceId = await resolveSpaceForWork(ctx, t.spaceId, args.spaceId, targetWorkId)
        const p = await ctx.proposals.createWorkEdit({
          spaceId: targetSpaceId,
          workId: targetWorkId,
          edits: args.edits || [],
          newTitle: args.newTitle,
          rationale: args.rationale,
          origin: 'thread',
          sessionId: t.sessionId,
          runId: t.runId,
        })
        return {
          proposalId: p.id,
          spaceId: targetSpaceId,
          workId: (p.target as any).workId,
          status: p.status,
          edits: p.edits.length,
          newTitle: p.newTitle || null,
          warnings: p.warnings,
          note: '建议已呈现给作者，等待其决定。不要声称正文已修改。',
        }
      },
      summarize: (_a, r) => r ? `提交 ${r.edits} 处修改建议${r.newTitle ? '（含新标题）' : ''}` : '准备提交修改建议',
    })

    ctx.tools.register({
      name: 'work.create',
      plugin: 'plugin-workspace-works',
      risk: 'write',
      description: '新建一篇文稿。在「对话流」（伙伴模式）下默认自动立项到「创作流」托管工作区（workbench:default）并向界面返回跳转卡片，适合正式起草文章或脚本时使用（不要把几千字全文直接倾倒在聊天框里）。会在磁盘上创建真实的 .md 文件。',
      parameters: {
        type: 'object',
        required: ['title', 'body'],
        properties: {
          spaceId: {type: 'string', description: '可选，目标创作空间 ID（伙伴模式下留空则默认立项到创作流 workbench:default）'},
          title: {type: 'string', maxLength: 80, description: '文稿主标题（决定文件名与首行 # 一级标题）'},
          body: {type: 'string', maxLength: 60000, description: '文稿 Markdown 正文。编辑器会将首行 # 一级标题识别为文稿主标题，因此正文内的各级章节请统一从 ## 二级标题开始编排，不要把正文第一节写成 # 一级标题'},
          kind: {type: 'string', enum: ['article', 'image_text', 'video', 'short_post', 'script', 'note']},
          folder: {type: 'string', maxLength: 200},
          parent: {type: 'string', description: '衍生自哪篇稿件（workId），默认当前稿件'},
        },
      },
      async run(args, t) {
        const fromPartner = isPartnerSpaceId(t.spaceId)
        const spaceId = fromPartner
          ? ((typeof args.spaceId === 'string' && args.spaceId.trim() && !isPartnerSpaceId(args.spaceId.trim())) ? args.spaceId.trim() : WORKBENCH_SPACE_ID)
          : await resolveTargetSpaceId(ctx, t.spaceId, args.spaceId)
        const check = await ctx.cite.check(args.body).catch(() => ({ok: true, items: [] as any[]}))
        const citeWarnings = check.items
          .filter(i => i.status === 'mismatch' || i.status === 'missing')
          .map(b => `「${b.quote ?? ''}」[@${b.qid}] ${b.hint}`)
        let folder = args.folder
        if (folder === undefined && t.workId && !fromPartner) folder = (await ctx.works.read(spaceId, t.workId).catch(() => null))?.folder
        const workspaceRoot = await ctx.spaces.root(spaceId)
        const doc = await ctx.works.create(spaceId, {
          title: args.title, body: args.body, kind: args.kind || 'article',
          folder: folder || '', parent: args.parent || (!fromPartner ? (t.workId || undefined) : undefined),
        })
        await ctx.spaces.deskUpdate(spaceId, d => { d.items.unshift({workId: doc.id, addedAt: Date.now()}) })
        const allWorks = await ctx.catalog.list(spaceId, {limit: 500})
        const duplicateTitleWorks = allWorks.items
          .filter(r => r.id !== doc.id && r.title === doc.title)
          .slice(0, 5)
          .map(r => ({workId: r.id, rel: r.rel}))
        const charCount = String(args.body || '').replace(/\s+/g, '').length
        let openedInEditor = false
        if (t.sessionId && !fromPartner) {
          const openRes = await ctx.host.hostRequest('host/browserOpen', {workId: doc.id, spaceId, title: doc.title}, 2500).catch(() => null)
          openedInEditor = !!openRes
        }
        return {
          id: doc.id,
          spaceId, workId: doc.id, rel: doc.rel, absPath: join(workspaceRoot, doc.rel), workspaceRoot,
          title: doc.title, kind: doc.kind, charCount, version: doc.version, openedInEditor,
          ...(fromPartner ? {openWorkCard: true} : {}),
          ...(duplicateTitleWorks.length ? {duplicateTitleWorks} : {}),
          ...(citeWarnings.length ? {warnings: citeWarnings} : {}),
        }
      },
      summarize: (a, r) => r ? `新建文稿 ${r.rel}` : `新建文稿《${a.title}》`,
    })

    ctx.tools.register({
      name: 'work.derive',
      plugin: 'plugin-workspace-works',
      risk: 'write',
      description: '基于母本主稿衍生一篇新形态或新视角子页面（如口播脚本、图文、短视频脚本、短文等），保留 parent 父子关联，绝不修改原母本正文。',
      parameters: {
        type: 'object',
        properties: {
          parentWorkId: {type: 'string', description: '母本稿件 workId（默认当前打开稿件）'},
          kind: {type: 'string', enum: ['article', 'image_text', 'video', 'short_post', 'script', 'note'], description: '衍生形态类型'},
          title: {type: 'string', maxLength: 120, description: '可选，衍生子页标题'},
          body: {type: 'string', maxLength: 60000, description: '可选，衍生子页完整 Markdown 正文'},
          copyBody: {type: 'boolean', description: '当未传 body 时，是否复制母本正文作为初稿'},
        },
      },
      async run(args, t) {
        const spaceId = isPartnerSpaceId(t.spaceId) ? WORKBENCH_SPACE_ID : t.spaceId
        const parentWorkId = needWork(t, args.parentWorkId)
        const rawKind = String(args.kind || 'article').trim()
        const kind = (VALID_DERIVE_KINDS.has(rawKind) ? rawKind : 'article') as any
        let citeWarnings: string[] = []
        if (typeof args.body === 'string' && args.body.trim()) {
          const check = await ctx.cite.check(args.body).catch(() => ({ok: true, items: [] as any[]}))
          citeWarnings = check.items
            .filter(i => i.status === 'mismatch' || i.status === 'missing')
            .map(b => `「${b.quote ?? ''}」[@${b.qid}] ${b.hint}`)
        }
        return workLifecycleLock.run(`derive:${spaceId}:${parentWorkId}`, async () => {
          const src = await ctx.works.read(spaceId, parentWorkId)
          const rootId = src.parent || src.id
          const rootDoc = rootId === src.id ? src : await ctx.works.read(spaceId, rootId)
          const suffixMap: Record<string, string> = {
            script: '口播脚本',
            image_text: '图文',
            video: '视频脚本',
            short_post: '短文',
            article: '新视角',
            note: '笔记',
          }
          const defaultTitle = `${rootDoc.title || '未命名'} · ${suffixMap[kind] || '衍生页'}`
          const title = String(args.title || '').trim().slice(0, 120) || defaultTitle
          const body = typeof args.body === 'string' && args.body.trim()
            ? args.body
            : (args.copyBody === true ? replaceLeadingHeading(rootDoc.body, title) : `# ${title}\n\n`)
          const child = await ctx.works.create(spaceId, {
            title,
            kind,
            parent: rootId,
            body,
            topic: rootDoc.topic,
            status: 'draft',
          })
          await ctx.spaces.deskUpdate(spaceId, d => {
            d.items = [{workId: child.id, addedAt: Date.now()}, ...d.items.filter(x => x.workId !== child.id)]
          }).catch(() => {})
          return {
            id: child.id,
            workId: child.id,
            rootId,
            parent: rootId,
            spaceId,
            title: child.title,
            kind: child.kind,
            rel: child.rel,
            version: child.version,
            ...(citeWarnings.length ? {warnings: citeWarnings} : {}),
          }
        })
      },
      summarize: (a, r) => r ? `衍生子页《${r.title}》（${r.kind}）` : `衍生子页（${a?.kind || 'article'}）`,
    })

    ctx.tools.register({
      name: 'work.move',
      plugin: 'plugin-workspace-works',
      risk: 'write',
      description: '将一篇文稿移动到空间内的指定文件夹或重命名文件名（自动保留文稿唯一 ID 与会话关联）。',
      parameters: {
        type: 'object',
        required: ['workId'],
        properties: {
          workId: {type: 'string'},
          folder: {type: 'string', maxLength: 200, description: '目标子目录相对路径，传空字符串移到根目录'},
          fileName: {type: 'string', maxLength: 100, description: '新文件名（如 新标题.md）'},
        },
      },
      async run(args, t) {
        const ensured = await ctx.works.ensureId(t.spaceId, args.workId)
        const moved = await ctx.works.move(t.spaceId, ensured.id, {folder: args.folder, fileName: args.fileName}, {expectVersion: ensured.version})
        return {workId: moved.id, rel: moved.rel, folder: moved.folder, title: moved.title, version: moved.version}
      },
      summarize: (a, r) => r ? `移动/重命名文稿至 ${r.rel}` : `整理文稿 ${a.workId}`,
    })

    ctx.tools.register({
      name: 'work.delete',
      plugin: 'plugin-workspace-works',
      risk: 'write',
      description: '将作者明确要求删除的一篇文稿移入系统废纸篓并从工作区索引移除。此工具强制触发前端一键确认卡片，仅在作者亲自点击「允许」后执行；请尽量同时传入 title 便于确认卡展示。',
      parameters: {
        type: 'object',
        required: ['workId'],
        properties: {
          workId: {type: 'string', description: '要删除的文稿 ID（如 w-xxxx）'},
          title: {type: 'string', maxLength: 160, description: '文稿标题（用于向作者展示确认卡片）'},
          spaceId: {type: 'string', description: '可选空间 ID；不填时自动在创作台与已挂载空间定位'},
        },
      },
      async run(args, t) {
        const workId = str(args.workId, 'workId')
        const spaceId = await resolveSpaceForWork(ctx, t.spaceId, args.spaceId, workId)
        const doc = await ctx.works.read(spaceId, workId)
        await deleteOneWork(spaceId, doc.id, false)
        return {ok: true, spaceId, workId: doc.id, title: doc.title, rel: doc.rel, trashed: true}
      },
      summarize: (a, r) => {
        const title = r?.title || a?.title
        const id = r?.workId || a?.workId || ''
        return title ? `将文稿《${title}》(${id}) 移入系统废纸篓` : `将文稿 ${id} 移入系统废纸篓`
      },
    })
  },
}
