import type {Context} from 'cordis'
import {fail} from '../core/errors.ts'
import {truncate} from '../core/util.ts'
import {plainText} from '../domain/markdown.ts'
import {PERSONA, type RunContext} from './prompt.ts'
import {PRESETS} from './policy.ts'
import type {ToolContext, ToolDef} from './tools.ts'

const needWork = (t: ToolContext, workId?: string) => {
  const id = workId || t.workId
  if (!id) fail('E_INVALID', '当前对话没有绑定稿件，请提供 workId')
  return id!
}

/** Count characters the way a speaker reads them: no whitespace, markup or citation keys. */
export function speakingStats(text: string, rate: number) {
  const paras = plainText(text).split(/\n+/).map(s => s.trim()).filter(Boolean)
  const count = (s: string) => s.replace(/[\s\p{P}\p{S}]/gu, '').length
  const items = paras.map(p => ({chars: count(p), seconds: Math.round(count(p) / rate * 60), preview: p.slice(0, 24)}))
  const chars = items.reduce((n, p) => n + p.chars, 0)
  return {chars, seconds: Math.round(chars / rate * 60), rate, paragraphs: items}
}

export function builtinTools(ctx: Context) {
  const tools: ToolDef[] = [
    {
      name: 'work.read', risk: 'read',
      description: '读取当前稿件（或本空间另一篇稿件）的段落列表。返回段落编号（如 b3）、类型与原文。修改前必须先读取。',
      parameters: {type: 'object', properties: {
        workId: {type: 'string', description: '可选，默认当前稿件'},
        blockIds: {type: 'array', items: {type: 'string'}, maxItems: 40, description: '可选，只返回这些段落'},
      }},
      async run(args, t) {
        const targetId = needWork(t, args.workId)
        if (targetId !== t.workId) {
          const perms = (await ctx.settings.get()).permissions
          if (perms && perms.allowWorkspaceRead === false) fail('E_DENIED', '已在「隐私与权限」中关闭跨稿读取权限。')
        }
        const doc = await ctx.works.read(t.spaceId, targetId)
        let blocks = doc.blocks.map(b => ({id: b.id, kind: b.kind, text: b.text}))
        if (args.blockIds?.length) blocks = blocks.filter(b => args.blockIds.includes(b.id))
        let budget = 24000
        blocks = blocks.map(b => { const text = budget > 0 ? truncate(b.text, Math.max(200, budget)) : '（省略）'; budget -= b.text.length; return {...b, text} })
        return {workId: doc.id, title: doc.title, kind: doc.kind, status: doc.status, rel: doc.rel, version: doc.version, blocks}
      },
      summarize: (_a, r) => r ? `读取《${r.title}》${r.blocks.length} 段` : '读取稿件',
    },
    {
      name: 'workspace.list', risk: 'read',
      description: '在当前空间里查找稿件（按标题和正文全文检索），用于参考同空间的其他文章或口播。',
      parameters: {type: 'object', properties: {
        query: {type: 'string', maxLength: 100}, folder: {type: 'string'},
        kind: {type: 'string', enum: ['article', 'script', 'note']}, limit: {type: 'integer', minimum: 1, maximum: 30},
      }},
      async run(args, t) {
        const perms = (await ctx.settings.get()).permissions
        if (perms && perms.allowWorkspaceRead === false) fail('E_DENIED', '已在「隐私与权限」中关闭空间稿件检索权限。')
        const {total, items} = await ctx.catalog.list(t.spaceId, {query: args.query, folder: args.folder, kind: args.kind, limit: args.limit || 12})
        return {total, items: items.map(r => ({workId: r.id, title: r.title, rel: r.rel, kind: r.kind, status: r.status, excerpt: r.excerpt.slice(0, 120)}))}
      },
      summarize: (a, r) => r ? `在空间中找到 ${r.total} 篇${a.query ? `「${a.query}」相关` : ''}稿件` : '查找空间稿件',
    },
    {
      name: 'session.search', risk: 'read',
      description: '检索当前空间的历史对话与构思记录，用于跨会话引用此前的讨论结论或灵感。',
      parameters: {type: 'object', required: ['query'], properties: {
        query: {type: 'string', maxLength: 100},
        limit: {type: 'integer', minimum: 1, maximum: 20},
      }},
      async run(args, t) {
        const items = await ctx.sessions.search(t.spaceId, args.query, args.limit || 8)
        return {items}
      },
      summarize: (a, r) => r ? `跨会话检索「${a.query}」找到 ${r.items.length} 条记录` : `跨会话检索「${a.query}」`,
    },
    {
      name: 'work.propose', risk: 'propose',
      description: '对稿件段落提交修改建议（不会直接改正文，作者采纳后才写入）。每处修改给出段落编号和完整的改写后文本；带引号的原话必须逐字保留并保留 [@q-…] 标注。',
      parameters: {type: 'object', required: ['edits'], properties: {
        workId: {type: 'string'},
        edits: {type: 'array', minItems: 1, maxItems: 12, items: {type: 'object', required: ['blockId', 'after'], properties: {
          blockId: {type: 'string'}, after: {type: 'string', maxLength: 8000},
        }}},
        rationale: {type: 'string', maxLength: 600, description: '一两句话说明为什么这样改'},
      }},
      async run(args, t) {
        const p = await ctx.proposals.createWorkEdit({spaceId: t.spaceId, workId: needWork(t, args.workId), edits: args.edits, rationale: args.rationale, origin: 'thread', sessionId: t.sessionId, runId: t.runId})
        return {proposalId: p.id, workId: (p.target as any).workId, status: p.status, edits: p.edits.length, warnings: p.warnings, note: '建议已呈现给作者，等待其决定。不要声称正文已修改。'}
      },
      summarize: (a, r) => r ? `提交 ${r.edits} 处修改建议` : `准备提交 ${a.edits?.length || 0} 处修改建议`,
    },
    {
      name: 'work.create', risk: 'write',
      description: '在当前空间新建一篇文稿（例如由长文衍生的口播稿）。会在磁盘上创建真实的 .md 文件。',
      parameters: {type: 'object', required: ['title', 'body'], properties: {
        title: {type: 'string', maxLength: 80}, body: {type: 'string', maxLength: 40000},
        kind: {type: 'string', enum: ['article', 'script', 'note']}, folder: {type: 'string', maxLength: 200},
        parent: {type: 'string', description: '衍生自哪篇稿件（workId），默认当前稿件'},
      }},
      async run(args, t) {
        const check = await ctx.cite.check(args.body)
        const bad = check.items.filter(i => i.status === 'mismatch' || i.status === 'missing')
        if (bad.length) fail('E_INVALID', '新稿中的引用核对未通过：' + bad.map(b => `「${b.quote ?? ''}」[@${b.qid}] ${b.hint}`).join('；'))
        let folder = args.folder
        if (folder === undefined && t.workId) folder = (await ctx.works.read(t.spaceId, t.workId).catch(() => null))?.folder
        const doc = await ctx.works.create(t.spaceId, {title: args.title, body: args.body, kind: args.kind || 'article', folder: folder || '', parent: args.parent || t.workId || undefined})
        await ctx.spaces.deskUpdate(t.spaceId, d => { d.items.unshift({workId: doc.id, addedAt: Date.now()}) })
        return {workId: doc.id, rel: doc.rel, title: doc.title, version: doc.version}
      },
      summarize: (a, r) => r ? `新建文稿 ${r.rel}` : `新建文稿《${a.title}》`,
    },
    {
      name: 'fuel.search', risk: 'read',
      description: '在作者的全局语料库中检索素材。返回语料编号（q-…）、原文、备注与来源。引用原话前先检索。',
      parameters: {type: 'object', required: ['query'], properties: {query: {type: 'string', maxLength: 100}, limit: {type: 'integer', minimum: 1, maximum: 10}}},
      async run(args) {
        const perms = (await ctx.settings.get()).permissions
        if (perms && perms.allowFuelSearch === false) fail('E_DENIED', '已在「隐私与权限」中关闭语料库自动检索权限。')
        const hits = await ctx.fuel.search(args.query, args.limit || 6)
        const allowNote = perms?.sendNotes !== false
        return {items: hits.map(h => ({qid: h.fuel.qid, text: truncate(h.fuel.text, 600), ...(allowNote ? {note: h.fuel.note} : {}), source: h.fuel.source + (h.fuel.originTitle ? ' · ' + h.fuel.originTitle : '')}))}
      },
      summarize: (a, r) => r ? `检索语料「${a.query}」得到 ${r.items.length} 条` : `检索语料「${a.query}」`,
    },
    {
      name: 'fuel.read', risk: 'read',
      description: '读取一条语料的完整内容，包括所在原文上下文与出处。',
      parameters: {type: 'object', required: ['qid'], properties: {qid: {type: 'string'}}},
      async run(args) {
        const perms = (await ctx.settings.get()).permissions
        if (perms && perms.allowFuelSearch === false) fail('E_DENIED', '已在「隐私与权限」中关闭语料库自动检索权限。')
        const f = await ctx.fuel.get(args.qid)
        const allowNote = perms?.sendNotes !== false
        return {qid: f.qid, text: f.text, ...(allowNote ? {note: f.note} : {}), context: truncate(f.context, 2000), source: f.source, originTitle: f.originTitle, originUrl: f.originUrl}
      },
      summarize: a => `读取语料 ${a.qid}`,
    },
    {
      name: 'cite.check', risk: 'read',
      description: '逐字核对稿件（或一段文字）中带 [@q-…] 标注的原话是否与语料一致。',
      parameters: {type: 'object', properties: {workId: {type: 'string'}, text: {type: 'string', maxLength: 40000}}},
      async run(args, t) {
        const text = args.text ?? (await ctx.works.read(t.spaceId, needWork(t, args.workId))).body
        const r = await ctx.cite.check(text)
        return {ok: r.ok, items: r.items.map(i => ({qid: i.qid, quote: i.quote, status: i.status, hint: i.hint}))}
      },
      summarize: (_a, r) => r ? (r.ok ? `核对 ${r.items.length} 处引用，全部一致` : `核对引用：有 ${r.items.filter((i: any) => !['ok', 'ok-context', 'reference'].includes(i.status)).length} 处问题`) : '核对引用',
    },
    {
      name: 'script.time', risk: 'read',
      description: '按口播语速估算一段文字的朗读时长（默认使用作者设置的每分钟字数）。',
      parameters: {type: 'object', required: ['text'], properties: {text: {type: 'string', maxLength: 40000}, rate: {type: 'integer', minimum: 80, maximum: 600}}},
      async run(args) {
        const rate = args.rate || (await ctx.settings.get()).speakingRate
        return speakingStats(args.text, rate)
      },
      summarize: (_a, r) => r ? `估算口播 ${r.chars} 字 ≈ ${r.seconds} 秒` : '估算口播时长',
    },
    {
      name: 'skill.load', risk: 'read',
      description: '读取一个写作技能的完整做法说明（技能列表见系统说明）。',
      parameters: {type: 'object', required: ['name'], properties: {name: {type: 'string'}}},
      async run(args, t) { return ctx.skills.load(args.name, t.spaceId) },
      summarize: a => `读取技能「${a.name}」`,
    },
    {
      name: 'memory.read', risk: 'read',
      description: '读取作者的全局写作档案（profile）或当前空间的创作约定 NOEFLARE.md（space）。',
      parameters: {type: 'object', required: ['scope'], properties: {scope: {type: 'string', enum: ['profile', 'space']}}},
      async run(args, t) { return {scope: args.scope, text: truncate(await ctx.memory.read(args.scope, t.spaceId), 8000)} },
      summarize: a => a.scope === 'profile' ? '读取写作档案' : '读取空间约定',
    },
    {
      name: 'memory.propose', risk: 'propose',
      description: '当发现作者稳定的写作偏好时，提议追加到写作档案或空间约定。作者确认后才会写入。',
      parameters: {type: 'object', required: ['scope', 'text'], properties: {
        scope: {type: 'string', enum: ['profile', 'space']}, text: {type: 'string', maxLength: 1200}, reason: {type: 'string', maxLength: 300},
      }},
      async run(args, t) {
        const p = await ctx.proposals.createMemoryAppend({spaceId: t.spaceId, scope: args.scope, text: args.text, rationale: args.reason, origin: 'thread', sessionId: t.sessionId, runId: t.runId})
        return {proposalId: p.id, status: p.status, note: '记忆建议已呈现给作者，等待确认。'}
      },
      summarize: a => a.scope === 'profile' ? '提议更新写作档案' : '提议更新空间约定',
    },
    {
      name: 'ask_user', risk: 'read',
      description: '向作者提一个简短的问题（可给出选项），等待回答。只在确实无法判断时使用。',
      parameters: {type: 'object', required: ['question'], properties: {question: {type: 'string', maxLength: 300}, options: {type: 'array', items: {type: 'string', maxLength: 60}, maxItems: 6}}},
      timeoutMs: 15 * 60 * 1000,
      async run(args, t) {
        const answer = await ctx.host.ask('question', {sessionId: t.sessionId, runId: t.runId, spaceId: t.spaceId, question: args.question, options: args.options || []}, t.signal)
        const text = typeof answer === 'string' ? answer : answer?.text
        return text ? {answer: text} : {answer: null, note: '作者没有回答，请按最稳妥的方式继续或结束。'}
      },
      summarize: a => `询问作者：${a.question}`,
    },
    {
      name: 'todo.update', risk: 'read',
      description: '为多步任务维护一个简短的进度清单，作者可以在界面上看到。',
      parameters: {type: 'object', required: ['items'], properties: {items: {type: 'array', maxItems: 12, items: {type: 'object', required: ['text', 'done'], properties: {text: {type: 'string', maxLength: 120}, done: {type: 'boolean'}}}}}},
      async run(args, t) {
        if (t.sessionId) await ctx.sessions.append(t.spaceId, t.sessionId, [{type: 'todo', items: args.items}])
        t.notify('run/todo', {items: args.items})
        return {ok: true}
      },
      summarize: (a) => `更新进度 ${a.items.filter((i: any) => i.done).length}/${a.items.length}`,
    },
  ]
  for (const def of tools) ctx.tools.register(def)
}

export function builtinSections(ctx: Context) {
  ctx.prompt.section({id: 'persona', order: 0, render: () => PERSONA})
  ctx.prompt.section({
    id: 'policy', order: 10,
    render: (rc: RunContext) => `当前自主程度：${PRESETS[rc.policy].label}。${PRESETS[rc.policy].description}`,
  })
  ctx.prompt.section({
    id: 'skills', order: 20,
    render: async (rc: RunContext) => {
      const list = await ctx.skills.list(rc.spaceId)
      if (!list.length) return
      return '可用写作技能（需要时用 skill_load 读取完整做法）：\n' + list.map(s => `- ${s.name}：${s.description}`).join('\n')
    },
  })
  ctx.prompt.section({
    id: 'memory', order: 30,
    render: async (rc: RunContext) => {
      const [profile, convention] = await Promise.all([ctx.memory.profile(), ctx.memory.convention(rc.spaceId).catch(() => '')])
      const parts = []
      if (convention.trim()) parts.push(`<space_convention 空间="${rc.spaceName}">\n${truncate(convention, 6000)}\n</space_convention>`)
      if (profile.trim()) parts.push(`<writing_profile>\n${truncate(profile, 4000)}\n</writing_profile>`)
      return parts.length ? '作者的长期偏好（务必遵守）：\n' + parts.join('\n') : undefined
    },
  })
  ctx.prompt.section({
    id: 'context', order: 40,
    render: (rc: RunContext) => [
      `当前空间：${rc.spaceName}`,
      rc.workId ? `当前稿件：《${rc.workTitle || ''}》（workId=${rc.workId}，类型=${rc.workKind === 'script' ? '口播脚本' : rc.workKind === 'note' ? '笔记' : '文章'}）` : '当前没有打开具体稿件，这是空间级的构思对话。',
      rc.selection?.blockIds.length ? `作者选中段落：${rc.selection.blockIds.join(', ')}（优先围绕这些段落工作）` : '',
      `今天是 ${new Date().toLocaleDateString('zh-CN', {year: 'numeric', month: 'long', day: 'numeric'})}。`,
    ].filter(Boolean).join('\n'),
  })
}
