import type {Context} from 'cordis'
import {fail} from '../core/errors.ts'
import {truncate} from '../core/util.ts'
import type {ToolDef} from '../agent/tools.ts'

const str = (v: any, name: string) => {
  if (typeof v !== 'string' || !v.trim()) fail('E_INVALID', `缺少参数 ${name}`)
  return v.trim()
}

/**
 * Cordis Vertical Plugin: Unified Memory Stream RPCs, Real-Time Broadcasts,
 * and Cross-Engine Partner Agent Tools (`memory.search`, `memory.read`, `memory.capture`).
 */
export const memoryStreamPlugin = {
  name: 'plugin-memory-stream',
  inject: ['rpc', 'memoryStream', 'tools', 'settings'],
  apply(ctx: Context) {
    const m = (name: string, handler: (p: any) => any, description?: string) =>
      ctx.rpc.method(name, handler, {description, plugin: 'plugin-memory-stream'})

    // Forward MemoryStore domain events to RPC clients (`memory/changed`)
    ctx.effect(() => {
      const off = ctx.on('memory/changed', ev => {
        ctx.rpc.notify('memory/changed', ev)
      })
      return () => off()
    }, 'memoryStream:rpc-notify')

    // ---- 10 Canonical Memory Stream RPCs ----
    m('memory.stream.list', p => ctx.memoryStream.list({
      tag: typeof p?.tag === 'string' ? p.tag : undefined,
      query: typeof p?.query === 'string' ? p.query : undefined,
      limit: p?.limit !== undefined ? Number(p.limit) : undefined,
      offset: p?.offset !== undefined ? Number(p.offset) : undefined,
    }), '分页列出顶层记忆流卡片与标签聚合计数（组合卡附带有序子块摘要）')

    m('memory.stream.get', p => ctx.memoryStream.get(str(p?.id, 'id')), '读取记忆块完整磁盘正文与全部有序子块')

    m('memory.stream.search', p => ctx.memoryStream.search({
      query: typeof p?.query === 'string' ? p.query : '',
      tag: typeof p?.tag === 'string' ? p.tag : undefined,
      limit: p?.limit !== undefined ? Number(p.limit) : undefined,
    }), '在统一记忆流中按关键词与二元分词检索（空查询返回最新条目）')

    m('memory.block.create', p => ctx.memoryStream.create({
      body: typeof p?.body === 'string' ? p.body : undefined,
      title: typeof p?.title === 'string' ? p.title : undefined,
      tags: Array.isArray(p?.tags) ? p.tags : undefined,
      media: Array.isArray(p?.media) ? p.media : undefined,
      mediaUploads: Array.isArray(p?.mediaUploads) ? p.mediaUploads : undefined,
      sourceMeta: p?.sourceMeta && typeof p.sourceMeta === 'object' ? p.sourceMeta : undefined,
      dedupeByBody: p?.dedupeByBody === true,
    }), '新建记忆块（自动识别 #标签、保存媒体附件并落盘 .md + SQLite）')

    m('memory.block.update', p => ctx.memoryStream.update({
      id: str(p?.id, 'id'),
      ...(p?.body !== undefined ? {body: String(p.body)} : {}),
      ...(p?.title !== undefined ? {title: String(p.title)} : {}),
      ...(p?.tags !== undefined ? {tags: Array.isArray(p.tags) ? p.tags : []} : {}),
    }), '更新记忆块标题、正文或标签并同步磁盘 .md 与索引')

    m('memory.block.delete', p => ctx.memoryStream.delete(str(p?.id, 'id')), '归档/删除记忆块索引项（绝不破坏组合子块或历史原文件）')

    m('memory.block.merge', p => ctx.memoryStream.merge({
      sourceId: str(p?.sourceId, 'sourceId'),
      targetId: str(p?.targetId, 'targetId'),
    }), '100% 纯物理将两张记忆卡合拢为组合卡片（零 AI 改写）')

    m('memory.block.reorderChildren', p => {
      if (!Array.isArray(p?.childrenIds)) fail('E_INVALID', '缺少参数 childrenIds（必须是数组）')
      return ctx.memoryStream.reorderChildren({
        compositeId: str(p?.compositeId, 'compositeId'),
        childrenIds: p.childrenIds,
      })
    }, '调整组合卡片内部子块顺序')

    m('memory.block.extractChild', p => ctx.memoryStream.extractChild({
      compositeId: str(p?.compositeId, 'compositeId'),
      childId: str(p?.childId, 'childId'),
    }), '从组合卡片拆出指定子块为独立顶层卡（仅剩 1 块时自动解包空壳）')

    m('memory.block.openOnDesk', p => ctx.memoryStream.openOnDesk({
      blockId: str(p?.blockId || p?.id, 'blockId'),
    }), '将单卡或组合卡原样挂载到创作台并开启双向回写同步')

    // ---- Cross-Engine Partner Agent Tools (`memory.search`, `memory.read`, `memory.capture`) ----
    ctx.tools.register({
      name: 'memory.search',
      plugin: 'plugin-memory-stream',
      risk: 'read',
      description: '在作者的统一记忆流（Memory Stream）中检索速记、摘录、多媒体素材、历史文稿与组合卡片。支持按关键词与 #标签 筛选；query 为空时返回最新记忆块。',
      parameters: {
        type: 'object',
        properties: {
          query: {type: 'string', maxLength: 160, description: '检索关键词（可留空以获取最新记忆）'},
          tag: {type: 'string', maxLength: 48, description: '可选，按单个标签筛选'},
          limit: {type: 'integer', minimum: 1, maximum: 30, description: '返回条数上限（默认 10）'},
        },
      },
      async run(args) {
        const perms = (await ctx.settings.get()).permissions
        if (perms && perms.allowCorpusSearch === false) {
          fail('E_DENIED', '已在「能力与权限」中关闭记忆/语料检索权限。')
        }
        const res = await ctx.memoryStream.search({
          query: typeof args.query === 'string' ? args.query : '',
          tag: typeof args.tag === 'string' ? args.tag : undefined,
          limit: args.limit || 10,
        })
        return {
          total: res.items.length,
          items: res.items.map(b => ({
            id: b.id,
            blockKind: b.blockKind,
            title: b.title,
            bodyPreview: truncate(b.bodyPreview || b.body, 320),
            tags: b.tags,
            mediaCount: b.media.length,
            childrenCount: b.childrenIds.length,
            score: b.score,
            updatedAt: b.updatedAt,
          })),
        }
      },
      summarize: (a, r) => r
        ? `检索记忆流${a?.query ? `「${a.query}」` : ''}得到 ${r.items.length} 条`
        : '检索记忆流',
    })

    // Upgrade existing `memory.read` (from memory-skills) reversibly so it supports BOTH
    // `{ id }` (MemoryBlock full read) AND `{ scope: 'profile' | 'space' }` (PROFILE.md / AGENTS.md).
    const readBlockForAgent = async (blockId: string) => {
      const perms = (await ctx.settings.get()).permissions
      if (perms && perms.allowCorpusSearch === false) {
        fail('E_DENIED', '已在「能力与权限」中关闭记忆/语料读取权限。')
      }
      const b = await ctx.memoryStream.get(blockId)
      return {
        id: b.id,
        blockKind: b.blockKind,
        title: b.title,
        body: truncate(b.body, 16000),
        tags: b.tags,
        media: b.media,
        childrenIds: b.childrenIds,
        ...(b.children
          ? {
            children: b.children.map(ch => ({
              id: ch.id,
              blockKind: ch.blockKind,
              title: ch.title,
              body: truncate(ch.body, 6000),
              tags: ch.tags,
              media: ch.media,
            })),
          }
          : {}),
        sourceMeta: b.sourceMeta,
        activeWorkId: b.activeWorkId,
        createdAt: b.createdAt,
        updatedAt: b.updatedAt,
      }
    }

    const existingMemoryRead = ctx.tools.get('memory.read') as ToolDef | undefined
    if (existingMemoryRead) {
      const prevDesc = existingMemoryRead.description
      const prevParams = existingMemoryRead.parameters
      const prevRun = existingMemoryRead.run
      const prevSummarize = existingMemoryRead.summarize
      ctx.effect(() => {
        existingMemoryRead.description = '读取记忆流中的单卡/组合卡完整正文与子块（传 id），或读取作者全局写作档案（scope="profile"）/ 空间约定 AGENTS.md（scope="space"）。'
        existingMemoryRead.parameters = {
          type: 'object',
          properties: {
            id: {type: 'string', description: '记忆块 ID（如 mem_…），读取记忆流卡片全文与子块'},
            scope: {type: 'string', enum: ['profile', 'space'], description: '可选，读取写作档案（profile）或空间约定（space）'},
          },
        }
        existingMemoryRead.run = async (args, t) => {
          if (typeof args?.id === 'string' && args.id.trim()) {
            return readBlockForAgent(args.id.trim())
          }
          if (args?.scope === 'profile' || args?.scope === 'space') {
            return prevRun(args, t)
          }
          fail('E_INVALID', '请提供记忆块 id 或 scope（profile / space）')
        }
        existingMemoryRead.summarize = (a, r) => {
          if (a?.id) return `读取记忆块 ${a.id}`
          return prevSummarize ? prevSummarize(a, r) : '读取记忆'
        }
        return () => {
          existingMemoryRead.description = prevDesc
          existingMemoryRead.parameters = prevParams
          existingMemoryRead.run = prevRun
          existingMemoryRead.summarize = prevSummarize
        }
      }, 'tool:memory.read:enhance')
    } else {
      ctx.tools.register({
        name: 'memory.read',
        plugin: 'plugin-memory-stream',
        risk: 'read',
        description: '按记忆块 ID 读取完整正文、标签、媒体附件与组合子块内容。',
        parameters: {
          type: 'object',
          required: ['id'],
          properties: {
            id: {type: 'string', description: '记忆块 ID'},
          },
        },
        async run(args) {
          return readBlockForAgent(str(args?.id, 'id'))
        },
        summarize: a => `读取记忆块 ${a?.id || ''}`,
      })
    }

    ctx.tools.register({
      name: 'memory.capture',
      plugin: 'plugin-memory-stream',
      risk: 'write',
      description: '将作者要求记录的灵感、调研摘录或备忘以独立 Markdown 记忆块沉淀到统一记忆流（支持自动解析正文中的 #标签）。',
      parameters: {
        type: 'object',
        required: ['body'],
        properties: {
          body: {type: 'string', maxLength: 20000, description: '要沉淀的记忆正文（支持 #标签）'},
          title: {type: 'string', maxLength: 120, description: '可选标题'},
          tags: {type: 'array', items: {type: 'string'}, description: '可选标签列表'},
          source: {type: 'string', maxLength: 80, description: '可选来源说明'},
        },
      },
      async run(args, t) {
        const block = await ctx.memoryStream.create({
          body: args.body,
          title: args.title,
          tags: args.tags,
          sourceMeta: {
            origin: 'agent',
            source: args.source || '伙伴沉淀',
            spaceId: t.spaceId,
            sessionId: t.sessionId || '',
          },
        })
        return {
          ok: true,
          id: block.id,
          blockKind: block.blockKind,
          title: block.title,
          tags: block.tags,
          relPath: block.relPath,
          bodyPreview: block.bodyPreview,
        }
      },
      summarize: (_a, r) => r ? `沉淀记忆块「${r.title}」` : '沉淀新记忆块',
    })

    ctx.tools.register({
      name: 'memory.delete',
      plugin: 'plugin-memory-stream',
      risk: 'write',
      description: '删除作者明确要求移除的一条记忆流卡片索引。此工具强制触发前端一键确认卡片，仅在作者点击「允许」后执行；请尽量同时传入 title 便于确认卡展示。',
      parameters: {
        type: 'object',
        required: ['id'],
        properties: {
          id: {type: 'string', description: '要删除的记忆卡片 ID'},
          title: {type: 'string', maxLength: 160, description: '记忆标题或摘要（用于向作者展示确认卡片）'},
        },
      },
      async run(args) {
        const id = str(args.id, 'id')
        const existing = await ctx.memoryStream.get(id).catch(() => null)
        await ctx.memoryStream.delete(id)
        return {ok: true, id, title: existing?.title || args.title || ''}
      },
      summarize: (a, r) => {
        const title = r?.title || a?.title
        return title ? `删除记忆卡片「${title}」` : `删除记忆卡片 (${a?.id || ''})`
      },
    })
  },
}
