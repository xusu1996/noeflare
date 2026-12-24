import type {Context} from 'cordis'
import {fail} from '../core/errors.ts'
import {truncate} from '../core/util.ts'
import type {ToolContext} from '../agent/tools.ts'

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
  inject: ['rpc', 'spaces', 'catalog', 'works', 'proposals', 'cite', 'settings', 'tools'],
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

    // ---- works ----
    m('work.list', p => ctx.catalog.list(str(p.spaceId, 'spaceId'), {
      folder: p.folder, kind: p.kind, status: p.status, query: p.query,
      limit: p.limit, offset: p.offset, sort: p.sort,
    }), '列出与全文检索文稿')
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
      return ctx.works.move(spaceId, workId, {folder, fileName}, {expectVersion})
    }, '移动或重命名文稿')
    m('work.versions', p => ctx.works.versions(str(p.spaceId, 'spaceId'), str(p.workId, 'workId')), '列出文稿磁盘历史快照')
    m('work.readVersion', p => ctx.works.readVersion(str(p.spaceId, 'spaceId'), str(p.workId, 'workId'), str(p.snapshotId || p.versionId, 'snapshotId')), '读取指定历史快照正文')
    m('work.restore', async p => {
      const spaceId = str(p.spaceId, 'spaceId')
      const workId = str(p.workId, 'workId')
      const snapshotId = str(p.snapshotId || p.versionId, 'snapshotId')
      const expectVersion = p.expectVersion || (await ctx.works.read(spaceId, workId)).version
      return ctx.works.restore(spaceId, workId, snapshotId, {expectVersion})
    }, '恢复到指定历史快照（保留恢复前快照）')
    m('work.delete', p => ctx.works.delete(str(p.spaceId, 'spaceId'), str(p.workId, 'workId')), '删除文稿文件并同步目录索引')

    // ---- proposals ----
    m('proposal.list', p => ctx.proposals.list(str(p.spaceId, 'spaceId'), {workId: p.workId, status: p.status, sessionId: p.sessionId}), '列出修改建议')
    m('proposal.get', p => ctx.proposals.get(str(p.spaceId, 'spaceId'), str(p.proposalId, 'proposalId')), '读取单条修改建议')
    m('proposal.accept', p => ctx.proposals.accept(str(p.spaceId, 'spaceId'), str(p.proposalId, 'proposalId')), '采纳修改建议')
    m('proposal.reject', p => ctx.proposals.reject(str(p.spaceId, 'spaceId'), str(p.proposalId, 'proposalId')), '放弃修改建议')
    m('proposal.undo', p => ctx.proposals.undo(str(p.spaceId, 'spaceId'), str(p.proposalId, 'proposalId')), '撤销已采纳的建议')

    // ---- agent tools ----
    ctx.tools.register({
      name: 'work.tree',
      plugin: 'plugin-workspace-works',
      risk: 'read',
      description: '返回当前空间的完整目录树、所有文件夹与全部稿件（含 parent 父子关系、kind 类型、status 状态、字数、最后修改时间）。',
      parameters: {
        type: 'object',
        properties: {
          includeArchived: {type: 'boolean', description: '是否包含已归档稿件，默认 false'},
        },
      },
      async run(args, t) {
        const perms = (await ctx.settings.get()).permissions
        if (perms && perms.allowWorkspaceRead === false) fail('E_DENIED', '已在「能力与权限」中关闭空间稿件读取权限。')
        const [folders, list] = await Promise.all([
          ctx.spaces.folders(t.spaceId),
          ctx.catalog.list(t.spaceId, {limit: 500}),
        ])
        const items = list.items
          .map(r => ({
            workId: r.id, title: r.title, rel: r.rel, folder: r.folder || '',
            kind: r.kind, status: r.status, topic: r.topic || '', parent: r.parent || null,
            size: r.size || 0, updatedAt: r.mtimeMs, updatedAtText: fmtTime(r.mtimeMs),
          }))
        return {folders, total: items.length, items}
      },
      summarize: (_a, r) => r ? `读取空间结构树（${r.folders.length} 个目录 · ${r.total} 篇稿件）` : '读取空间结构树',
    })

    ctx.tools.register({
      name: 'work.read',
      plugin: 'plugin-workspace-works',
      risk: 'read',
      description: '读取当前稿件（或本空间另一篇稿件）的段落列表。返回段落编号（如 b3）、类型、原文、最后修改时间与当前选区。支持 offset / limit 分段精读超长稿件；修改前必须先读取。',
      parameters: {
        type: 'object',
        properties: {
          workId: {type: 'string', description: '可选，默认当前稿件'},
          blockIds: {type: 'array', items: {type: 'string'}, maxItems: 60, description: '可选，只返回指定段落编号'},
          offset: {type: 'integer', minimum: 0, description: '起始段落索引，默认 0'},
          limit: {type: 'integer', minimum: 1, maximum: 500, description: '最多返回段落数，默认全部（超长稿件自动分段）'},
        },
      },
      async run(args, t) {
        const targetId = needWork(t, args.workId)
        if (targetId !== t.workId) {
          const perms = (await ctx.settings.get()).permissions
          if (perms && perms.allowWorkspaceRead === false) fail('E_DENIED', '已在「能力与权限」中关闭跨稿读取权限。')
        }
        const doc = await ctx.works.read(t.spaceId, targetId)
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
        return {
          workId: doc.id, title: doc.title, kind: doc.kind, status: doc.status, rel: doc.rel,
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
          query: {type: 'string', maxLength: 100},
          folder: {type: 'string'},
          kind: {type: 'string', enum: ['article', 'script', 'note']},
          limit: {type: 'integer', minimum: 1, maximum: 30},
        },
      },
      async run(args, t) {
        const perms = (await ctx.settings.get()).permissions
        if (perms && perms.allowWorkspaceRead === false) fail('E_DENIED', '已在「能力与权限」中关闭空间稿件检索权限。')
        const {total, items} = await ctx.catalog.list(t.spaceId, {
          query: args.query, folder: args.folder, kind: args.kind, limit: args.limit || 12,
        })
        return {
          total,
          items: items.map(r => ({
            workId: r.id, title: r.title, rel: r.rel, kind: r.kind, status: r.status,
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
      description: '对稿件提交对照修改建议（不会直接改正文，作者采纳后才写入）。每处操作支持 op: "replace"（替换段落，默认）、"insert_after"（在段落后插入）、"insert_before"（在段落前插入）、"delete"（删除段落）；也可用 newTitle 修改标题。带引号的原话必须逐字保留并保留 [@q-…] 标注。',
      parameters: {
        type: 'object',
        properties: {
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
        const p = await ctx.proposals.createWorkEdit({
          spaceId: t.spaceId,
          workId: needWork(t, args.workId),
          edits: args.edits || [],
          newTitle: args.newTitle,
          rationale: args.rationale,
          origin: 'thread',
          sessionId: t.sessionId,
          runId: t.runId,
        })
        return {
          proposalId: p.id,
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
      description: '在当前空间新建一篇文稿（例如由长文衍生的口播稿或研究初稿）。会在磁盘上创建真实的 .md 文件。',
      parameters: {
        type: 'object',
        required: ['title', 'body'],
        properties: {
          title: {type: 'string', maxLength: 80},
          body: {type: 'string', maxLength: 60000},
          kind: {type: 'string', enum: ['article', 'script', 'note']},
          folder: {type: 'string', maxLength: 200},
          parent: {type: 'string', description: '衍生自哪篇稿件（workId），默认当前稿件'},
        },
      },
      async run(args, t) {
        const check = await ctx.cite.check(args.body)
        const bad = check.items.filter(i => i.status === 'mismatch' || i.status === 'missing')
        if (bad.length) fail('E_INVALID', '新稿中的引用核对未通过：' + bad.map(b => `「${b.quote ?? ''}」[@${b.qid}] ${b.hint}`).join('；'))
        let folder = args.folder
        if (folder === undefined && t.workId) folder = (await ctx.works.read(t.spaceId, t.workId).catch(() => null))?.folder
        const doc = await ctx.works.create(t.spaceId, {
          title: args.title, body: args.body, kind: args.kind || 'article',
          folder: folder || '', parent: args.parent || t.workId || undefined,
        })
        await ctx.spaces.deskUpdate(t.spaceId, d => { d.items.unshift({workId: doc.id, addedAt: Date.now()}) })
        return {workId: doc.id, rel: doc.rel, title: doc.title, version: doc.version}
      },
      summarize: (a, r) => r ? `新建文稿 ${r.rel}` : `新建文稿《${a.title}》`,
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
  },
}
