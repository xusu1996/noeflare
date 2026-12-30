import type {Context} from 'cordis'
import {fail} from '../core/errors.ts'
import {truncate} from '../core/util.ts'
import {normalizeCorpusTag, normalizeCorpusTags} from '../domain/corpus.ts'
import {plainText} from '../domain/markdown.ts'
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

/** Count characters the way a speaker reads them: no whitespace, markup or citation keys. */
export function speakingStats(text: string, rate: number) {
  const paras = plainText(text).split(/\n+/).map(s => s.trim()).filter(Boolean)
  const count = (s: string) => s.replace(/[\s\p{P}\p{S}]/gu, '').length
  const items = paras.map(p => ({chars: count(p), seconds: Math.round(count(p) / rate * 60), preview: p.slice(0, 24)}))
  const chars = items.reduce((n, p) => n + p.chars, 0)
  return {chars, seconds: Math.round(chars / rate * 60), rate, paragraphs: items}
}

/**
 * Cordis Vertical Plugin: Unified Raw Materials Library ("原料库") & Verbatim Citation Guard (`Cite`).
 * Replaces legacy split `fuel.*` / `clips.json` architecture with a single canonical `corpus.*` surface.
 */
export const corpusCitePlugin = {
  name: 'plugin-corpus-cite',
  inject: ['rpc', 'corpus', 'cite', 'catalog', 'works', 'settings', 'tools'],
  apply(ctx: Context) {
    const m = (name: string, handler: (p: any) => any, description?: string, audience: 'ui' | 'host' = 'ui') =>
      ctx.rpc.method(name, handler, {description, audience, plugin: 'plugin-corpus-cite'})

    // ---- canonical corpus.* RPCs (real-time synced with MemoryStore) ----
    const memStream = () => ctx.get('memoryStream' as any, true) as any
    const handleList = (p: any) => ctx.corpus.list(p || {})
    const handleGet = (p: any) => ctx.corpus.get(str(p.ref || p.qid || p.id, 'ref'))
    const handleSearch = async (p: any) => (await ctx.corpus.search(str(p.query, 'query'), p.limit || 20)).map(h => ({...h.item, score: h.score}))
    const handleAdd = async (p: any) => {
      const added = await ctx.corpus.add(p || {})
      await memStream()?.syncFromCorpusItem?.(added).catch(() => {})
      return added
    }
    const handleSaveMedia = async (p: any) => {
      const saved = await ctx.corpus.saveMedia(p || {})
      if (p?.syncMemory === true && memStream()?.create) {
        await memStream().create({
          title: saved.fileName,
          body: typeof p?.text === 'string' ? p.text : '',
          tags: Array.isArray(p?.tags) ? p.tags : undefined,
          media: [saved],
          sourceMeta: {origin: 'corpus_media', source: p?.source || '媒体入库'},
        }).catch(() => {})
      }
      return saved
    }
    const handleUpdate = async (p: any) => {
      const updated = await ctx.corpus.update(str(p.ref || p.qid || p.id, 'ref'), p || {})
      await memStream()?.syncFromCorpusItem?.(updated).catch(() => {})
      return updated
    }
    const handleRemove = async (p: any) => {
      const ref = str(p.ref || p.qid || p.id, 'ref')
      const existing = await ctx.corpus.tryGet(ref)
      const removed = await ctx.corpus.remove(ref)
      if (removed && existing?.id) {
        await memStream()?.syncCorpusRemoved?.(existing.id).catch(() => {})
      }
      return removed
    }
    const handleBatchRemove = async (p: any) => {
      if (!Array.isArray(p?.ids)) fail('E_INVALID', '缺少参数 ids（必须是数组）')
      const res = await ctx.corpus.batchRemove(p.ids)
      for (const id of res.removedIds || []) {
        await memStream()?.syncCorpusRemoved?.(id).catch(() => {})
      }
      return res
    }
    const handleBatchTag = async (p: any) => {
      if (!Array.isArray(p?.ids)) fail('E_INVALID', '缺少参数 ids（必须是数组）')
      const res = await ctx.corpus.batchTag({ids: p.ids, addTags: p.addTags, removeTags: p.removeTags})
      for (const item of res.items || []) {
        await memStream()?.syncFromCorpusItem?.(item).catch(() => {})
      }
      return res
    }
    const handleBacklinks = (p: any) => ctx.corpus.backlinks(str(p.spaceId, 'spaceId'), str(p.qid || p.ref, 'qid'))
    const handleStorageInfo = () => ctx.corpus.storageInfo()
    const handleSetFolder = (p: any) => ctx.corpus.setFolder(p?.folderPath ?? null)

    m('corpus.list', handleList, '分页列出与筛选原料库')
    m('corpus.get', handleGet, '按 ID 或 [@q-…] 读取单条原料')
    m('corpus.search', handleSearch, '在原料库中按关键词与二元分词检索')
    m('corpus.add', handleAdd, '向统一原料库新增一条原料')
    m('corpus.saveMedia', handleSaveMedia, '保存图料、视频、音频或其他文件到原料库目录')
    m('corpus.update', handleUpdate, '更新原料原文、主题标签或备注')
    m('corpus.remove', handleRemove, '从原料库删除一条原料')
    m('corpus.batchRemove', handleBatchRemove, '批量删除多条原料')
    m('corpus.batchTag', handleBatchTag, '批量增删多条原料的标签')
    m('corpus.backlinks', handleBacklinks, '反查某条原料被当前空间哪些文稿引用')
    m('corpus.storageInfo', handleStorageInfo, '获取原料库当前本地存储目录与默认状态')
    m('corpus.setFolder', handleSetFolder, '设置或恢复默认原料库本地存储目录')

    // ---- cite.check RPC ----
    m('cite.check', async p => {
      if (typeof p?.text === 'string') return ctx.cite.check(p.text)
      return ctx.cite.check((await ctx.works.read(str(p.spaceId, 'spaceId'), str(p.workId, 'workId'))).body)
    }, '逐字核对文稿中的原话引用是否与语料库一致')

    // ---- agent tools ----
    ctx.tools.register({
      name: 'corpus.list',
      plugin: 'plugin-corpus-cite',
      risk: 'read',
      description: '分页列出作者全局原料库里的原料（带 qid、原文摘要、备注、来源、标签 tags/topic、媒体类型 mediaType、捕捉时间与当前空间被引用次数 usedCount）。可按 topic、tag、tags、sourceType、mediaType（text / image / video / audio / other）或仅看有备注/未引用筛选。',
      parameters: {
        type: 'object',
        properties: {
          topic: {type: 'string', description: '按主题标签筛选（模糊匹配任意标签）'},
          tag: {type: 'string', description: '按单个标签精确筛选'},
          tags: {type: 'array', items: {type: 'string'}, description: '按多个标签任一匹配筛选'},
          sourceType: {type: 'string', description: 'screen / image / video / audio / web / ai / manual / file'},
          mediaType: {type: 'string', enum: ['text', 'image', 'video', 'audio', 'other'], description: '按原料类型筛选：text（语料）/ image（图料）/ video（视频）/ audio（音频）/ other（其他）'},
          hasNote: {type: 'boolean', description: '仅看有备注的原料'},
          onlyUnused: {type: 'boolean', description: '仅看尚未被当前空间稿件引用的原料'},
          limit: {type: 'integer', minimum: 1, maximum: 100},
          offset: {type: 'integer', minimum: 0},
        },
      },
      async run(args, t) {
        const perms = (await ctx.settings.get()).permissions
        if (perms && perms.allowCorpusSearch === false) fail('E_DENIED', '已在「能力与权限」中关闭语料库检索权限。')
        const allowNote = perms?.sendNotes !== false
        const [allItems, works] = await Promise.all([
          ctx.corpus.all(),
          ctx.catalog.list(t.spaceId, {limit: 500}),
        ])
        const usageCount = new Map<string, number>()
        for (const w of works.items) {
          try {
            const doc = await ctx.works.read(t.spaceId, w.id)
            for (const match of doc.body.matchAll(/\[@(q-[a-z0-9]{4,32})\]/gi)) {
              const k = match[1].toLowerCase()
              usageCount.set(k, (usageCount.get(k) || 0) + 1)
            }
          } catch {}
        }
        let filtered = allItems
        if (args.topic) {
          const want = normalizeCorpusTag(args.topic).toLowerCase()
          if (want) {
            filtered = filtered.filter(f =>
              (f.tags || []).some(tag => tag.toLowerCase().includes(want)) ||
              (f.topic || '').toLowerCase().includes(want)
            )
          }
        }
        if (args.tag) {
          const want = normalizeCorpusTag(args.tag).toLowerCase()
          if (want) filtered = filtered.filter(f => (f.tags || []).some(tag => tag.toLowerCase() === want))
        }
        if (Array.isArray(args.tags) && args.tags.length) {
          const wants = new Set(normalizeCorpusTags(args.tags).map(tag => tag.toLowerCase()))
          if (wants.size) filtered = filtered.filter(f => (f.tags || []).some(tag => wants.has(tag.toLowerCase())))
        }
        if (args.sourceType) filtered = filtered.filter(f => f.sourceType === args.sourceType)
        if (args.mediaType) {
          if (args.mediaType === 'text') filtered = filtered.filter(f => !f.mediaType || f.mediaType === 'text')
          else filtered = filtered.filter(f => f.mediaType === args.mediaType)
        }
        if (args.hasNote) filtered = filtered.filter(f => !!f.note.trim())
        if (args.onlyUnused) filtered = filtered.filter(f => !usageCount.get(f.qid.toLowerCase()))
        const topics = [...new Set(allItems.flatMap(f => (f.tags && f.tags.length ? f.tags : (f.topic ? [f.topic] : []))))]
        const offset = args.offset || 0
        const limit = Math.min(args.limit || 40, 100)
        return {
          total: filtered.length,
          corpusTotal: allItems.length,
          topics,
          items: filtered.slice(offset, offset + limit).map(f => ({
            qid: f.qid,
            text: truncate(f.text, 260),
            ...(allowNote && f.note ? {note: f.note} : {}),
            source: f.source,
            sourceType: f.sourceType,
            originTitle: f.originTitle,
            originUrl: f.originUrl,
            tags: f.tags || [],
            topic: f.topic || '',
            form: f.form || '',
            mediaType: f.mediaType || 'text',
            ...(f.media ? {media: f.media} : {}),
            usedCount: usageCount.get(f.qid.toLowerCase()) || 0,
            createdAt: f.createdAt,
            createdAtText: fmtTime(f.createdAt),
          })),
        }
      },
      summarize: (_a, r) => r ? `浏览语料库（共 ${r.total}/${r.corpusTotal} 条）` : '浏览语料库',
    })

    ctx.tools.register({
      name: 'corpus.search',
      plugin: 'plugin-corpus-cite',
      risk: 'read',
      description: '在作者的全局语料库中按关键词检索素材。返回 qid、原文、备注、来源、主题与时间。引用原话前必须先检索。',
      parameters: {
        type: 'object',
        required: ['query'],
        properties: {
          query: {type: 'string', maxLength: 100},
          limit: {type: 'integer', minimum: 1, maximum: 20},
        },
      },
      async run(args) {
        const perms = (await ctx.settings.get()).permissions
        if (perms && perms.allowCorpusSearch === false) fail('E_DENIED', '已在「能力与权限」中关闭语料库检索权限。')
        const hits = await ctx.corpus.search(args.query, args.limit || 8)
        const allowNote = perms?.sendNotes !== false
        return {
          items: hits.map(h => ({
            qid: h.item.qid,
            text: truncate(h.item.text, 800),
            ...(allowNote ? {note: h.item.note} : {}),
            tags: h.item.tags || [],
            topic: h.item.topic || '',
            sourceType: h.item.sourceType,
            source: h.item.source + (h.item.originTitle ? ' · ' + h.item.originTitle : ''),
            originUrl: h.item.originUrl || '',
            createdAt: h.item.createdAt,
            createdAtText: fmtTime(h.item.createdAt),
          })),
        }
      },
      summarize: (a, r) => r ? `检索语料「${a.query}」得到 ${r.items.length} 条` : `检索语料「${a.query}」`,
    })

    ctx.tools.register({
      name: 'corpus.read',
      plugin: 'plugin-corpus-cite',
      risk: 'read',
      description: '读取一条语料的完整内容，包括上下文、出处、主题标签、时间与被引用稿件列表。',
      parameters: {
        type: 'object',
        required: ['qid'],
        properties: {qid: {type: 'string'}},
      },
      async run(args, t) {
        const perms = (await ctx.settings.get()).permissions
        if (perms && perms.allowCorpusSearch === false) fail('E_DENIED', '已在「能力与权限」中关闭语料库检索权限。')
        const f = await ctx.corpus.get(args.qid)
        const allowNote = perms?.sendNotes !== false
        const bl = await ctx.corpus.backlinks(t.spaceId, f.qid)
        return {
          qid: f.qid, text: f.text, ...(allowNote ? {note: f.note} : {}),
          context: truncate(f.context, 3000), source: f.source, sourceType: f.sourceType,
          originTitle: f.originTitle, originUrl: f.originUrl, tags: f.tags || [], topic: f.topic || '', form: f.form || '',
          createdAt: f.createdAt, createdAtText: fmtTime(f.createdAt), backlinks: bl.backlinks,
        }
      },
      summarize: a => `读取语料 ${a.qid}`,
    })

    ctx.tools.register({
      name: 'corpus.backlinks',
      plugin: 'plugin-corpus-cite',
      risk: 'read',
      description: '反查某条语料（qid）在当前空间里被哪些稿件引用过，返回引用次数与所在上下文片段。',
      parameters: {
        type: 'object',
        required: ['qid'],
        properties: {qid: {type: 'string'}},
      },
      async run(args, t) {
        return ctx.corpus.backlinks(t.spaceId, args.qid)
      },
      summarize: (a, r) => r ? `反查语料 ${a.qid}：被 ${r.totalWorks} 篇稿件引用` : `反查语料 ${a.qid}`,
    })

    ctx.tools.register({
      name: 'corpus.add',
      plugin: 'plugin-corpus-cite',
      risk: 'write',
      requiresApproval: () => true,
      sessionGrantKey: () => null,
      description: '仅在作者明确要求将指定内容录入语料库时调用，调用后会弹窗由作者确认正文与标签；严禁在调研或网页抓取过程中擅自向语料库写入素材——AI 搜集的参考资料应保留在对话回复、会话沙箱或挂载的本地文件夹中。',
      parameters: {
        type: 'object',
        required: ['text'],
        properties: {
          text: {type: 'string', maxLength: 4000, description: '要收录的准确原文'},
          note: {type: 'string', maxLength: 1000, description: '可选备注或用途说明'},
          tags: {type: 'array', items: {type: 'string'}, description: '可选多个标签（自动去除前导 # 与重复项）'},
          topic: {type: 'string', maxLength: 48, description: '可选单个选题标签（兼容旧参数）'},
          source: {type: 'string', maxLength: 80, description: '来源名称（如网站或资料名）'},
          originTitle: {type: 'string', maxLength: 160, description: '来源文章或页面标题'},
          originUrl: {type: 'string', maxLength: 1000, description: '来源网址'},
          context: {type: 'string', maxLength: 4000, description: '所在段落完整语境'},
        },
      },
      async run(args) {
        const added = await ctx.corpus.add({
          text: args.text,
          note: args.note,
          ...(args.tags !== undefined ? {tags: args.tags} : {}),
          topic: args.topic,
          source: args.source || (args.originUrl ? '网页摘录' : '对话确认入库'),
          sourceType: args.originUrl ? 'web' : 'ai',
          originTitle: args.originTitle,
          originUrl: args.originUrl,
          context: args.context,
        })
        await memStream()?.syncFromCorpusItem?.(added).catch(() => {})
        return {ok: true, qid: added.qid, id: added.id, text: truncate(added.text, 160), tags: added.tags || [], topic: added.topic || ''}
      },
      summarize: (_a, r) => r ? `收入语料库 [${r.qid}]` : '收入新语料',
    })

    ctx.tools.register({
      name: 'corpus.update',
      plugin: 'plugin-corpus-cite',
      risk: 'write',
      description: '为一条语料更新标签（tags 或兼容的 topic）或备注（note），不会篡改原始摘录正文。',
      parameters: {
        type: 'object',
        required: ['qid'],
        properties: {
          qid: {type: 'string'},
          tags: {type: 'array', items: {type: 'string'}, description: '可选完整标签列表（传 [] 清空标签）'},
          topic: {type: 'string', maxLength: 48, description: '可选单个主题标签（兼容旧参数）'},
          note: {type: 'string', maxLength: 1000},
        },
      },
      async run(args) {
        const updated = await ctx.corpus.update(args.qid, {
          ...(args.tags !== undefined ? {tags: args.tags} : {}),
          topic: args.topic,
          note: args.note,
        })
        await memStream()?.syncFromCorpusItem?.(updated).catch(() => {})
        return {ok: true, qid: updated.qid, tags: updated.tags || [], topic: updated.topic || '', note: updated.note}
      },
      summarize: a => `更新语料 ${a.qid} 的标签与备注`,
    })

    ctx.tools.register({
      name: 'cite.check',
      plugin: 'plugin-corpus-cite',
      risk: 'read',
      description: '逐字核对稿件（或一段文字）中带 [@q-…] 标注的原话是否与语料库完全一致。',
      parameters: {
        type: 'object',
        properties: {
          workId: {type: 'string'},
          text: {type: 'string', maxLength: 60000},
        },
      },
      async run(args, t) {
        const text = args.text ?? (await ctx.works.read(t.spaceId, needWork(t, args.workId))).body
        const r = await ctx.cite.check(text)
        const issueCount = r.items.filter(i => !['ok', 'ok-context', 'reference'].includes(i.status)).length
        return {allMatched: r.ok, issueCount, items: r.items.map(i => ({qid: i.qid, quote: i.quote, status: i.status, hint: i.hint}))}
      },
      summarize: (_a, r) => r
        ? (r.allMatched ? `核对 ${r.items.length} 处引用，全部一致` : `核对引用：有 ${r.issueCount ?? r.items.filter((i: any) => !['ok', 'ok-context', 'reference'].includes(i.status)).length} 处问题`)
        : '核对引用',
    })

    ctx.tools.register({
      name: 'script.time',
      plugin: 'plugin-corpus-cite',
      risk: 'read',
      description: '按口播语速估算一段文字的朗读时长（默认使用作者设置的每分钟字数）。',
      parameters: {
        type: 'object',
        required: ['text'],
        properties: {
          text: {type: 'string', maxLength: 60000},
          rate: {type: 'integer', minimum: 80, maximum: 600},
        },
      },
      async run(args) {
        const rate = args.rate || (await ctx.settings.get()).speakingRate
        return speakingStats(args.text, rate)
      },
      summarize: (_a, r) => r ? `估算口播 ${r.chars} 字 ≈ ${r.seconds} 秒` : '估算口播时长',
    })
  },
}
