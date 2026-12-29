import type {Context} from 'cordis'
import {fail} from '../core/errors.ts'
import {truncate} from '../core/util.ts'
import type {RunContext} from '../agent/prompt.ts'

const str = (v: any, name: string) => {
  if (typeof v !== 'string' || !v) fail('E_INVALID', `缺少参数 ${name}`)
  return v as string
}

const fmtTime = (ms?: number) => {
  if (!ms) return ''
  return new Date(ms).toLocaleString('zh-CN', {year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false})
}

/**
 * Cordis Vertical Plugin: Session Threads, Cross-Session Memory (`PROFILE.md` / `AGENTS.md`) & 4-Layer `SKILL.md` Registry.
 */
export const memorySkillsPlugin = {
  name: 'plugin-memory-skills',
  inject: ['rpc', 'sessions', 'spaces', 'works', 'agent', 'memory', 'skills', 'proposals', 'prompt', 'tools'],
  apply(ctx: Context) {
    const m = (name: string, handler: (p: any) => any, description?: string) =>
      ctx.rpc.method(name, handler, {description, plugin: 'plugin-memory-skills'})

    // ---- sessions ----
    m('session.list', p => ctx.sessions.list(str(p.spaceId, 'spaceId'), {workId: p.workId, kind: p.kind, all: p.all === true}), '列出空间会话')
    m('session.create', async p => {
      const spaceId = str(p.spaceId, 'spaceId')
      let workId: string | null = p.workId || null
      if (workId) workId = (await ctx.works.ensureId(spaceId, workId)).id
      return ctx.sessions.create({spaceId, workId, title: p.title, kind: p.kind})
    }, '新建会话线程')
    m('session.read', async p => {
      const s = await ctx.sessions.read(str(p.spaceId, 'spaceId'), str(p.sessionId, 'sessionId'))
      return {summary: ctx.sessions.summary(s), events: s.events}
    }, '读取会话完整事件流')
    m('session.fork', p => ctx.sessions.fork(
      str(p.spaceId, 'spaceId'),
      str(p.sessionId, 'sessionId'),
      p.uptoSeq !== undefined ? Number(p.uptoSeq) : undefined,
      p.title,
    ), '从指定轮次分叉新会话')
    m('session.rename', async p => {
      await ctx.sessions.append(str(p.spaceId, 'spaceId'), str(p.sessionId, 'sessionId'), [{type: 'title', title: str(p.title, 'title').slice(0, 80)}])
      return true
    }, '重命名会话')
    m('session.pin', p => ctx.sessions.setPinned(str(p.spaceId, 'spaceId'), str(p.sessionId, 'sessionId'), p.pinned !== false), '置顶或取消置顶会话')
    m('session.archive', p => ctx.sessions.archive(str(p.spaceId, 'spaceId'), str(p.sessionId, 'sessionId')), '归档会话')
    m('session.listArchived', p => ctx.sessions.listArchived(str(p.spaceId, 'spaceId')), '列出已归档会话')
    m('session.restore', p => ctx.sessions.restore(str(p.spaceId, 'spaceId'), str(p.sessionId, 'sessionId')), '恢复已归档会话')
    m('session.delete', p => ctx.sessions.delete(str(p.spaceId, 'spaceId'), str(p.sessionId, 'sessionId')), '彻底删除会话并清理其临时目录')
    m('session.deleteArchived', p => ctx.sessions.deleteArchived(str(p.spaceId, 'spaceId'), str(p.sessionId, 'sessionId')), '彻底删除已归档会话')
    m('sandbox.stats', () => ctx.spaces.sandboxStats(), '统计各会话临时目录占用空间')
    m('sandbox.prune', p => ctx.spaces.pruneSandboxes({keepSessionIds: Array.isArray(p?.keepSessionIds) ? p.keepSessionIds : undefined}), '一键清理未挂载会话临时目录')
    m('sandbox.listFiles', async p => {
      const spaceId = str(p.spaceId, 'spaceId')
      const sessionId = str(p.sessionId, 'sessionId')
      let workspaceMode: 'sandbox' | 'mounted' = 'sandbox'
      let mountedPath: string | undefined
      try {
        const s = await ctx.sessions.read(spaceId, sessionId)
        const meta = ctx.sessions.resolveMeta(s)
        workspaceMode = meta.workspaceMode
        mountedPath = meta.mountedPath
      } catch { /* fallback to sandbox */ }
      return ctx.spaces.listSessionFiles(sessionId, workspaceMode, mountedPath)
    }, '列出当前会话工作目录中的文件')
    m('session.stats', p => ctx.sessions.stats(str(p.spaceId, 'spaceId'), str(p.sessionId, 'sessionId')), '获取会话 Token 估算与压缩状态')
    m('session.compact', p => ctx.agent.compactSession(str(p.spaceId, 'spaceId'), str(p.sessionId, 'sessionId'), p.route, Number(p.keepTail || 3)), '手动触发结构化上下文压缩')
    m('session.search', p => ctx.sessions.search(str(p.spaceId, 'spaceId'), str(p.query, 'query'), Number(p.limit || 12)), '跨会话全文检索')

    // ---- skills & memory ----
    m('skill.list', p => ctx.skills.list(p?.spaceId), '列出四层技能（内置 / 本机共享 / 全局 / 工作区）')
    m('skill.read', p => ctx.skills.load(str(p.name, 'name'), p.spaceId, {allowDisabled: true}), '读取技能全文与元数据')
    m('skill.save', p => ctx.skills.save({
      scope: p.scope === 'space' ? 'space' : 'global',
      spaceId: p.spaceId,
      name: str(p.name, 'name'),
      description: str(p.description, 'description'),
      whenToUse: p.whenToUse,
      body: String(p.body ?? ''),
      disableModelInvocation: p.disableModelInvocation === true,
      userInvocable: p.userInvocable !== false,
    }), '新建或覆盖保存 SKILL.md')
    m('skill.delete', p => ctx.skills.remove(str(p.name, 'name'), p.scope === 'space' ? 'space' : 'global', p.spaceId), '删除自定义技能')
    m('skill.import', p => ctx.skills.importFromPath(str(p.path, 'path'), p.scope === 'space' ? 'space' : 'global', p.spaceId), '从本地导入技能')

    m('memory.read', p => ctx.memory.read(p.scope === 'space' ? 'space' : 'profile', p.spaceId), '读取全局写作档案或空间 AGENTS.md')
    m('memory.writeProfile', p => ctx.memory.setProfile(p.text), '写入全局写作档案')
    m('memory.writeConvention', p => ctx.memory.setConvention(str(p.spaceId, 'spaceId'), String(p.text ?? '')), '写入空间 AGENTS.md 约定')

    // ---- agent tools ----
    ctx.tools.register({
      name: 'session.search',
      plugin: 'plugin-memory-skills',
      risk: 'read',
      description: '检索当前空间的历史对话与构思记录（带时间戳），用于跨会话引用此前的讨论结论或灵感。',
      parameters: {
        type: 'object',
        required: ['query'],
        properties: {
          query: {type: 'string', maxLength: 100},
          limit: {type: 'integer', minimum: 1, maximum: 20},
        },
      },
      async run(args, t) {
        const items = (await ctx.sessions.search(t.spaceId, args.query, args.limit || 8)).map(it => ({...it, tsText: fmtTime(it.ts)}))
        return {items}
      },
      summarize: (a, r) => r ? `跨会话检索「${a.query}」找到 ${r.items.length} 条记录` : `跨会话检索「${a.query}」`,
    })

    ctx.tools.register({
      name: 'skill.load',
      plugin: 'plugin-memory-skills',
      risk: 'read',
      description: '读取一个已启用写作技能的完整做法说明（技能列表见系统说明）。',
      parameters: {
        type: 'object',
        required: ['name'],
        properties: {name: {type: 'string'}},
      },
      async run(args, t) { return ctx.skills.load(args.name, t.spaceId) },
      summarize: a => `读取技能「${a.name}」`,
    })

    ctx.tools.register({
      name: 'memory.read',
      plugin: 'plugin-memory-skills',
      risk: 'read',
      description: '读取作者的全局写作档案（profile）或当前工作区的 AGENTS.md 约定（space）。',
      parameters: {
        type: 'object',
        required: ['scope'],
        properties: {scope: {type: 'string', enum: ['profile', 'space']}},
      },
      async run(args, t) { return {scope: args.scope, text: truncate(await ctx.memory.read(args.scope, t.spaceId), 12000)} },
      summarize: a => a.scope === 'profile' ? '读取写作档案' : '读取 AGENTS.md 约定',
    })

    ctx.tools.register({
      name: 'memory.propose',
      plugin: 'plugin-memory-skills',
      risk: 'propose',
      description: '提议更新作者的全局写作档案或当前工作区的 AGENTS.md 约定。mode="append" 追加新条目（默认），mode="replace" 提交完整修订版。作者确认后才会写入。',
      parameters: {
        type: 'object',
        required: ['scope', 'text'],
        properties: {
          scope: {type: 'string', enum: ['profile', 'space']},
          mode: {type: 'string', enum: ['append', 'replace']},
          text: {type: 'string', maxLength: 8000},
          reason: {type: 'string', maxLength: 300},
        },
      },
      async run(args, t) {
        const p = await ctx.proposals.createMemoryAppend({
          spaceId: t.spaceId, scope: args.scope, mode: args.mode, text: args.text,
          rationale: args.reason, origin: 'thread', sessionId: t.sessionId, runId: t.runId,
        })
        return {proposalId: p.id, status: p.status, mode: args.mode || 'append', note: '记忆建议已呈现给作者，等待确认。'}
      },
      summarize: a => a.scope === 'profile' ? '提议更新写作档案' : '提议更新空间约定',
    })

    // ---- prompt sections ----
    ctx.prompt.section({
      id: 'skills',
      order: 20,
      plugin: 'plugin-memory-skills',
      render: async (rc: RunContext) => {
        const list = (await ctx.skills.list(rc.spaceId)).filter(s => s.enabled && s.modelInvocable)
        if (!list.length) return
        return '可用技能（需要时用 skill_load 读取完整做法；若作者输入 /技能名，务必先加载对应技能）：\n' +
          list.map(s => `- ${s.name}${s.whenToUse ? `（${s.whenToUse}）` : ''}：${s.description}`).join('\n')
      },
    })

    ctx.prompt.section({
      id: 'memory',
      order: 30,
      plugin: 'plugin-memory-skills',
      render: async (rc: RunContext) => {
        const [profile, convention] = await Promise.all([ctx.memory.profile(), ctx.memory.convention(rc.spaceId).catch(() => '')])
        const parts = []
        if (convention.trim()) parts.push(`<space_convention 空间="${rc.spaceName}">\n${truncate(convention, 8000)}\n</space_convention>`)
        if (profile.trim()) parts.push(`<writing_profile>\n${truncate(profile, 6000)}\n</writing_profile>`)
        return parts.length ? '作者的长期偏好（务必遵守）：\n' + parts.join('\n') : undefined
      },
    })
  },
}
