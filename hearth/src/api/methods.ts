import {magpieStatus} from '../agent/deepseek.ts'
import type {Context} from 'cordis'
import {fail} from '../core/errors.ts'
import {PROTOCOL_VERSION} from '../protocol/rpc.ts'
import {PRESETS} from '../agent/policy.ts'

const str = (v: any, name: string) => { if (typeof v !== 'string' || !v) fail('E_INVALID', `缺少参数 ${name}`); return v as string }

/**
 * The noe/1 surface. Method names and shapes here are the contract with the
 * native host and the UI; services behind them may change freely.
 */
export function apiMethods(ctx: Context, info: {version: string}) {
  const m = (name: string, handler: (p: any) => any, description?: string) => ctx.rpc.method(name, handler, {description})

  // ---- lifecycle ----
  m('initialize', p => {
    const want = p?.protocolVersion
    if (want && want !== PROTOCOL_VERSION) fail('E_INVALID', `协议版本不兼容：内核 ${PROTOCOL_VERSION}，客户端 ${want}`)
    ctx.rpc.initialized = true
    ctx.rpc.clientInfo = p?.client || null
    return {
      protocolVersion: PROTOCOL_VERSION,
      kernel: {name: 'hearth', version: info.version, node: process.version},
      capabilities: {streaming: true, multiWindow: true, fork: true, micro: true, policies: Object.keys(PRESETS)},
      methods: ctx.rpc.list().map(x => x.name),
    }
  }, '握手，必须最先调用')
  m('kernel.info', async () => ({version: info.version, protocolVersion: PROTOCOL_VERSION, activeRuns: ctx.agent.active(), settings: await ctx.settings.get()}))
  m('kernel.shutdown', () => { setTimeout(() => ctx.emit('hearth/shutdown' as any), 10); return true })

  // ---- settings ----
  m('settings.get', () => ctx.settings.get())
  m('settings.update', p => ctx.settings.update(p || {}))

  // ---- spaces ----
  m('space.list', async () => {
    const list = await ctx.spaces.list()
    return Promise.all(list.map(async s => {
      if (!s.available) return {...s, stats: null, desk: 0}
      const [stats, desk] = await Promise.all([ctx.catalog.stats(s.id).catch(() => null), ctx.spaces.desk(s.id).catch(() => null)])
      return {...s, stats, desk: desk?.items.length || 0}
    }))
  }, '全部空间（全景页）')
  m('space.mount', p => ctx.spaces.mount(str(p.path, 'path'), {name: p.name, create: !!p.create}), '挂载或新建本地文件夹为空间')
  m('space.unmount', p => ctx.spaces.unmount(str(p.spaceId, 'spaceId')), '移除空间（不删除文件）')
  m('space.rename', p => ctx.spaces.rename(str(p.spaceId, 'spaceId'), str(p.name, 'name')))
  m('space.open', async p => { await ctx.spaces.touch(str(p.spaceId, 'spaceId')); return true })
  m('space.stats', p => ctx.catalog.stats(str(p.spaceId, 'spaceId')))
  m('space.folders', p => ctx.spaces.folders(str(p.spaceId, 'spaceId')))
  m('space.mkdir', p => ctx.spaces.mkdir(str(p.spaceId, 'spaceId'), str(p.folder, 'folder')))
  m('space.refresh', async p => { await ctx.catalog.sync(str(p.spaceId, 'spaceId'), true); return ctx.catalog.stats(p.spaceId) })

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
  m('desk.get', p => deskView(str(p.spaceId, 'spaceId')), '在案台面')
  m('desk.add', async p => {
    const spaceId = str(p.spaceId, 'spaceId'), workId = str(p.workId, 'workId')
    await ctx.works.read(spaceId, workId)
    await ctx.spaces.deskUpdate(spaceId, d => { d.items = [{workId, addedAt: Date.now()}, ...d.items.filter(i => i.workId !== workId)] })
    return deskView(spaceId)
  })
  m('desk.remove', async p => {
    const spaceId = str(p.spaceId, 'spaceId'), workId = str(p.workId, 'workId')
    await ctx.spaces.deskUpdate(spaceId, d => { d.items = d.items.filter(i => i.workId !== workId); d.pinned = d.pinned.filter(x => x !== workId) })
    return deskView(spaceId)
  })
  m('desk.pin', async p => {
    const spaceId = str(p.spaceId, 'spaceId'), workId = str(p.workId, 'workId')
    await ctx.spaces.deskUpdate(spaceId, d => { d.pinned = p.pinned === false ? d.pinned.filter(x => x !== workId) : [...d.pinned, workId] })
    return deskView(spaceId)
  })

  // ---- works ----
  m('work.list', p => ctx.catalog.list(str(p.spaceId, 'spaceId'), {folder: p.folder, kind: p.kind, status: p.status, query: p.query, limit: p.limit, offset: p.offset, sort: p.sort}), '作品陈列 / 目录')
  m('work.read', p => ctx.works.read(str(p.spaceId, 'spaceId'), str(p.workId, 'workId')))
  m('work.create', async p => {
    const spaceId = str(p.spaceId, 'spaceId')
    const doc = await ctx.works.create(spaceId, {title: str(p.title, 'title'), kind: p.kind, folder: p.folder, body: p.body, parent: p.parent, topic: p.topic})
    if (p.addToDesk !== false) await ctx.spaces.deskUpdate(spaceId, d => { d.items.unshift({workId: doc.id, addedAt: Date.now()}) })
    return doc
  })
  m('work.write', p => ctx.works.write(str(p.spaceId, 'spaceId'), str(p.workId, 'workId'), {body: p.body, meta: p.meta}, {expectVersion: str(p.expectVersion, 'expectVersion'), reason: 'user'}), '作者保存正文（需 expectVersion）')
  m('work.bind', p => ctx.works.ensureId(str(p.spaceId, 'spaceId'), str(p.workId, 'workId')), '为文稿写入稳定 id')
  m('work.move', p => ctx.works.move(str(p.spaceId, 'spaceId'), str(p.workId, 'workId'), {folder: p.folder, fileName: p.fileName}, {expectVersion: str(p.expectVersion, 'expectVersion')}))
  m('work.versions', p => ctx.works.versions(str(p.spaceId, 'spaceId'), str(p.workId, 'workId')))
  m('work.readVersion', p => ctx.works.readVersion(str(p.spaceId, 'spaceId'), str(p.workId, 'workId'), str(p.snapshotId, 'snapshotId')))
  m('work.restore', p => ctx.works.restore(str(p.spaceId, 'spaceId'), str(p.workId, 'workId'), str(p.snapshotId, 'snapshotId'), {expectVersion: str(p.expectVersion, 'expectVersion')}))

  // ---- fuel & citations ----
  m('fuel.list', p => ctx.fuel.list(p || {}))
  m('fuel.get', p => ctx.fuel.get(str(p.ref, 'ref')))
  m('fuel.search', async p => (await ctx.fuel.search(str(p.query, 'query'), p.limit || 20)).map(h => ({...h.fuel, score: h.score})))
  m('fuel.add', p => ctx.fuel.add(p || {}))
  m('cite.check', async p => {
    if (typeof p.text === 'string') return ctx.cite.check(p.text)
    return ctx.cite.check((await ctx.works.read(str(p.spaceId, 'spaceId'), str(p.workId, 'workId'))).body)
  })

  // ---- sessions (threads & exploration pages) ----
  m('session.list', p => ctx.sessions.list(str(p.spaceId, 'spaceId'), {workId: p.workId, kind: p.kind}))
  m('session.create', async p => {
    const spaceId = str(p.spaceId, 'spaceId')
    let workId: string | null = p.workId || null
    if (workId) workId = (await ctx.works.ensureId(spaceId, workId)).id
    return ctx.sessions.create({spaceId, workId, title: p.title, kind: p.kind})
  }, '新建对话线程（绑定稿件时会为其写入稳定 id）')
  m('session.read', async p => {
    const s = await ctx.sessions.read(str(p.spaceId, 'spaceId'), str(p.sessionId, 'sessionId'))
    return {summary: ctx.sessions.summary(s), events: s.events}
  })
  m('session.fork', p => ctx.sessions.fork(str(p.spaceId, 'spaceId'), str(p.sessionId, 'sessionId'), Number(p.uptoSeq), p.title), '从某一事件处分叉')
  m('session.rename', async p => {
    await ctx.sessions.append(str(p.spaceId, 'spaceId'), str(p.sessionId, 'sessionId'), [{type: 'title', title: str(p.title, 'title').slice(0, 80)}])
    return true
  })
  m('session.archive', p => ctx.sessions.archive(str(p.spaceId, 'spaceId'), str(p.sessionId, 'sessionId')))
  m('session.stats', p => ctx.sessions.stats(str(p.spaceId, 'spaceId'), str(p.sessionId, 'sessionId')), '会话 token 估算与中断状态')
  m('session.compact', p => ctx.agent.compactSession(str(p.spaceId, 'spaceId'), str(p.sessionId, 'sessionId'), p.route, Number(p.keepTail || 4)), '压缩早前对话历史')
  m('session.search', p => ctx.sessions.search(str(p.spaceId, 'spaceId'), str(p.query, 'query'), Number(p.limit || 12)), '跨会话检索')

  // ---- agent ----
  m('agent.run', p => ctx.agent.start({
    spaceId: str(p.spaceId, 'spaceId'), sessionId: str(p.sessionId, 'sessionId'), text: str(p.text, 'text'),
    selection: p.selection, attachments: p.attachments, route: p.route, policy: p.policy, maxSteps: p.maxSteps,
  }), '启动一次 Noe 任务，进度通过 run/* 通知推送')
  m('agent.cancel', p => ctx.agent.cancel(str(p.runId, 'runId')))
  m('agent.active', () => ctx.agent.active())
  m('agent.micro', p => ctx.agent.micro({
    spaceId: str(p.spaceId, 'spaceId'), workId: str(p.workId, 'workId'), blockIds: p.blockIds, instruction: str(p.instruction, 'instruction'), route: p.route,
  }), '选区原位微改：返回一条待处理建议')
  m('agent.tools', () => ctx.tools.list())

  // ---- proposals ----
  m('proposal.list', p => ctx.proposals.list(str(p.spaceId, 'spaceId'), {workId: p.workId, status: p.status, sessionId: p.sessionId}))
  m('proposal.get', p => ctx.proposals.get(str(p.spaceId, 'spaceId'), str(p.proposalId, 'proposalId')))
  m('proposal.accept', p => ctx.proposals.accept(str(p.spaceId, 'spaceId'), str(p.proposalId, 'proposalId')))
  m('proposal.reject', p => ctx.proposals.reject(str(p.spaceId, 'spaceId'), str(p.proposalId, 'proposalId')))
  m('proposal.undo', p => ctx.proposals.undo(str(p.spaceId, 'spaceId'), str(p.proposalId, 'proposalId')))

  // ---- interactions (approvals, questions, manual provider) ----
  m('interaction.respond', p => ctx.host.respond(str(p.id, 'id'), p.answer))
  m('interaction.pending', () => ctx.host.pendingInteractions())

  // ---- models, skills, memory ----
  m('llm.providers', async () => ({providers: ctx.llm.list(), settings: await ctx.settings.get()}))
  m('llm.magpieStatus', () => magpieStatus())
  m('llm.usage', () => ctx.llm.usage())
  m('skill.list', p => ctx.skills.list(p?.spaceId))
  m('skill.read', p => ctx.skills.load(str(p.name, 'name'), p.spaceId))
  m('memory.read', p => ctx.memory.read(p.scope === 'space' ? 'space' : 'profile', p.spaceId))
  m('memory.writeProfile', p => ctx.memory.setProfile(p.text))

  // ---- forward domain events to the client ----
  ctx.on('work/changed', (spaceId: string, workId: string, info: any) => ctx.rpc.notify('work/changed', {spaceId, workId, ...info}))
  ctx.on('space/changed', (spaceId: string, paths: string[]) => ctx.rpc.notify('space/changed', {spaceId, paths: paths.slice(0, 50)}))
  ctx.on('proposal/changed', (p: any) => ctx.rpc.notify(p.status === 'pending' ? 'proposal/created' : 'proposal/updated', p))
  ctx.on('hearth/log' as any, (level: string, message: string) => ctx.rpc.notify('kernel/log', {level, message}))
}
