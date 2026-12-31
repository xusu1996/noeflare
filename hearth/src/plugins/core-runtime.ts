import type {Context} from 'cordis'
import Schema from 'schemastery'
import {fail} from '../core/errors.ts'
import {PROTOCOL_VERSION} from '../protocol/rpc.ts'
import {PRESETS} from '../agent/policy.ts'
import {PERSONA, type RunContext} from '../agent/prompt.ts'
import {MODEL_CATALOG, magpieStatus, resolveModelProfile} from '../agent/deepseek.ts'
import {inspectKernelFibers} from '../core/kernel.ts'

const str = (v: any, name: string) => {
  if (typeof v !== 'string' || !v) fail('E_INVALID', `缺少参数 ${name}`)
  return v as string
}

const fmtTime = (ms?: number) => {
  if (!ms) return ''
  return new Date(ms).toLocaleString('zh-CN', {year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false})
}

const fmtWindow = (tokens?: number) => {
  if (!tokens) return ''
  return tokens >= 1_000_000 ? `${Math.round(tokens / 1_000_000)}M` : `${Math.round(tokens / 1024)}K`
}

/**
 * Cordis Vertical Plugin: Core Harness Lifecycle, Settings, LLM Routing, Interaction & Base Persona.
 */
export const coreRuntimePlugin = {
  name: 'plugin-core-runtime',
  inject: ['rpc', 'settings', 'agent', 'host', 'llm', 'tools', 'prompt', 'sessions', 'sandbox'],
  apply(ctx: Context, info: {version: string}) {
    const m = (name: string, handler: (p: any) => any, description?: string) =>
      ctx.rpc.method(name, handler, {description, plugin: 'plugin-core-runtime'})

    // ---- lifecycle ----
    m('initialize', p => {
      const want = p?.protocolVersion
      if (want && want !== PROTOCOL_VERSION) fail('E_INVALID', `协议版本不兼容：内核 ${PROTOCOL_VERSION}，客户端 ${want}`)
      ctx.rpc.initialized = true
      ctx.rpc.clientInfo = p?.client || null
      return {
        protocolVersion: PROTOCOL_VERSION,
        kernel: {name: 'hearth', version: info.version, node: process.version},
        capabilities: {
          streaming: true,
          multiWindow: true,
          fork: true,
          micro: true,
          subagent: true,
          continuableSubagent: true,
          mcp: true,
          mcpHttp: true,
          extensions: true,
          sandbox: true,
          automation: true,
          publish: true,
          imBots: true,
          resume: true,
          parallelTools: true,
          maxContextWindow: 1_048_576,
          policies: Object.keys(PRESETS),
        },
        methods: ctx.rpc.list().filter(x => x.audience !== 'host').map(x => x.name),
      }
    }, '握手，必须最先调用')

    m('kernel.info', async () => {
      const s = await ctx.settings.get()
      const profile = resolveModelProfile(s.model, s.provider)
      const fiberInfo = inspectKernelFibers(ctx)
      return {
        version: info.version,
        protocolVersion: PROTOCOL_VERSION,
        cordisVersion: fiberInfo.cordisVersion,
        fiberSummary: {
          totalFibers: fiberInfo.totalFibers,
          activeFibers: fiberInfo.activeFibers,
          activeEffects: fiberInfo.activeEffects,
        },
        activeRuns: ctx.agent.active(),
        sandbox: ctx.sandbox.status(),
        settings: s,
        activeModelProfile: profile,
      }
    }, '内核运行状态与当前模型上下文窗口画像')

    m('kernel.fibers', () => inspectKernelFibers(ctx), '实时查看 Cordis 4.2 插件协程（Fiber）与可逆副作用树（EffectMeta）')

    m('kernel.shutdown', () => {
      setTimeout(() => ctx.emit('hearth/shutdown' as any), 10)
      return true
    }, '安全关闭内核')

    // ---- settings ----
    m('settings.get', () => ctx.settings.get(), '读取设置')
    m('settings.update', p => ctx.settings.update(p || {}), '更新设置')

    // ---- agent harness ----
    m('agent.run', p => ctx.agent.start({
      spaceId: str(p.spaceId, 'spaceId'),
      sessionId: str(p.sessionId, 'sessionId'),
      text: typeof p.text === 'string' ? p.text : '',
      activeWorkId: p.activeWorkId !== undefined ? (p.activeWorkId || null) : undefined,
      selection: p.selection,
      attachments: p.attachments,
      images: p.images,
      engineId: p.engineId || undefined,
      route: p.route,
      reasoningEffort: p.reasoningEffort,
      policy: p.policy,
      maxSteps: p.maxSteps,
    }), '启动一次 Noe 任务，进度通过 run/* 通知推送')

    m('agent.cancel', p => ctx.agent.cancel(str(p.runId, 'runId')), '取消进行中的任务')
    m('agent.resume', p => ctx.agent.resume({
      spaceId: str(p.spaceId, 'spaceId'),
      sessionId: str(p.sessionId, 'sessionId'),
      route: p.route,
      policy: p.policy,
    }), '恢复并续跑中断的任务')
    m('agent.active', () => ctx.agent.active(), '列出进行中的任务')
    m('agent.micro', p => ctx.agent.micro({
      spaceId: str(p.spaceId, 'spaceId'),
      workId: str(p.workId, 'workId'),
      blockIds: p.blockIds,
      instruction: str(p.instruction, 'instruction'),
      route: p.route,
    }), '选区原位微改：返回一条待处理建议')
    m('agent.inline', p => ctx.agent.inline({
      spaceId: p.spaceId,
      title: p.title,
      before: p.before,
      after: p.after,
      instruction: str(p.instruction, 'instruction'),
      route: p.route,
    }), '正文光标处原地 AI 生成 Markdown')
    m('agent.selectionEdit', p => ctx.agent.selectionEdit({
      spaceId: typeof p?.spaceId === 'string' ? p.spaceId : undefined,
      workId: typeof p?.workId === 'string' ? p.workId : undefined,
      title: typeof p?.title === 'string' ? p.title : undefined,
      selectedText: str(p?.selectedText, 'selectedText'),
      beforeContext: typeof p?.beforeContext === 'string' ? p.beforeContext : undefined,
      afterContext: typeof p?.afterContext === 'string' ? p.afterContext : undefined,
      instruction: str(p?.instruction, 'instruction'),
      route: p?.route,
    }), '精确字符选区原位改写或扩写')
    m('agent.tools', () => ctx.tools.list(), '列出已挂载的全部工具插件')

    // ---- interactions ----
    m('interaction.respond', p => ctx.host.respond(str(p.id, 'id'), p.answer), '响应审批或提问')
    m('interaction.pending', () => ctx.host.pendingInteractions(), '获取待处理的审批或提问')

    // ---- models & usage ----
    m('llm.providers', async () => {
      const s = await ctx.settings.get()
      const customMap = new Map((s.customProviders || []).map(cp => [cp.id, cp]))
      const providers = ctx.llm.list().map(p => {
        const cp = customMap.get(p.id)
        return cp
          ? {...p, custom: true, requiresKey: !!cp.requiresKey, baseURL: cp.baseURL}
          : p
      })
      return {
        providers,
        catalog: MODEL_CATALOG,
        activeProfile: resolveModelProfile(s.model, s.provider),
        settings: s,
      }
    }, '获取模型通道、全系 1M 自适应上下文画像与当前设置')
    m('llm.magpieStatus', () => magpieStatus(), '检测本机 Magpie 网关状态')
    m('llm.usage', () => ctx.llm.usage(), '获取按月 Token 用量统计')

    // ---- interactive & progress tools ----
    ctx.tools.register({
      name: 'ask_user',
      plugin: 'plugin-core-runtime',
      risk: 'read',
      description: '向作者提一个简短的问题（可给出选项），等待回答。只在确实无法判断时使用。',
      parameters: {
        type: 'object',
        required: ['question'],
        properties: {
          question: {type: 'string', maxLength: 300},
          options: {type: 'array', items: {type: 'string', maxLength: 60}, maxItems: 6},
        },
      },
      schema: Schema.object({
        question: Schema.string().required(),
        options: Schema.array(Schema.string()),
      }),
      timeoutMs: 15 * 60 * 1000,
      async run(args, t) {
        const answer = await ctx.host.ask('question', {
          sessionId: t.sessionId, runId: t.runId, spaceId: t.spaceId,
          question: args.question, options: args.options || [],
        }, t.signal)
        const text = typeof answer === 'string' ? answer : answer?.text
        return text ? {answer: text} : {answer: null, note: '作者没有回答，请按最稳妥的方式继续或结束。'}
      },
      summarize: a => `询问作者：${a.question}`,
    })

    m('session.images', async p => ctx.sessions.readImageAttachments(str(p.spaceId, 'spaceId'), Array.isArray(p.files) ? p.files : []), '读取历史会话附带的图片预览')
    m('session.topicBreak', async p => ctx.sessions.insertTopicBreak(str(p.spaceId, 'spaceId'), str(p.sessionId, 'sessionId'), typeof p.label === 'string' ? p.label : undefined), '在连续对话流中插入新起话头分隔线并清空模型工作上下文')

    ctx.tools.register({
      name: 'todo.update',
      plugin: 'plugin-core-runtime',
      risk: 'read',
      description: '仅在明确需要 3 步以上多阶段协作的复杂任务中维护进度清单（3–12 步）；纯问答、1–2 步轻量操作或尚未定下步骤的探索阶段禁止调用，绝不硬凑清单。每完成一步及时更新状态（pending / in_progress / done）。',
      parameters: {
        type: 'object',
        required: ['items'],
        properties: {
          items: {
            type: 'array',
            maxItems: 12,
            items: {
              type: 'object',
              required: ['text'],
              properties: {
                text: {type: 'string', maxLength: 120},
                done: {type: 'boolean'},
                status: {type: 'string', enum: ['pending', 'in_progress', 'done']},
              },
            },
          },
        },
      },
      async run(args, t) {
        const items = (Array.isArray(args.items) ? args.items : []).map((it: any) => {
          const status = (it.status === 'pending' || it.status === 'in_progress' || it.status === 'done')
            ? it.status
            : (it.done ? 'done' : 'pending')
          return {text: String(it.text || ''), done: status === 'done', status}
        })
        if (t.sessionId) await ctx.sessions.append(t.spaceId, t.sessionId, [{type: 'todo', items}])
        t.notify('run/todo', {items})
        return {ok: true, items}
      },
      summarize: a => {
        const arr = Array.isArray(a?.items) ? a.items : []
        const doneCount = arr.filter((i: any) => i?.status === 'done' || i?.done).length
        return `更新进度 ${doneCount}/${arr.length}`
      },
    })

    // ---- base prompt sections ----
    ctx.prompt.section({id: 'persona', order: 0, plugin: 'plugin-core-runtime', render: () => PERSONA})
    ctx.prompt.section({
      id: 'policy',
      order: 10,
      plugin: 'plugin-core-runtime',
      render: (rc: RunContext) => `当前自主程度：${PRESETS[rc.policy].label}。${PRESETS[rc.policy].description}`,
    })
    ctx.prompt.section({
      id: 'context',
      order: 40,
      plugin: 'plugin-core-runtime',
      render: (rc: RunContext) => [
        rc.spaceId.startsWith('partner:')
          ? '当前处于「伙伴独立交流界面」（不绑定单篇稿件）。可陪作者自由交谈、检索语料库、安排定时自动化巡检（automation_create），或调用 work_tree / work_create 在指定创作空间立项建稿。'
          : `当前空间：${rc.spaceName}`,
        !rc.spaceId.startsWith('partner:')
          ? (rc.workId
            ? `当前打开稿件：《${rc.workTitle || ''}》（workId=${rc.workId}，类型=${rc.workKind === 'script' ? '口播脚本' : rc.workKind === 'note' ? '笔记' : '文章'}${rc.workUpdatedAt ? `，最后修改 ${fmtTime(rc.workUpdatedAt)}` : ''}）`
            : '当前处于对话态，未绑定具体稿件。需要查稿件或语料可随时调用 work_tree / corpus_list。')
          : '',
        rc.selection?.blockIds.length ? `作者选中段落：${rc.selection.blockIds.join(', ')}（优先围绕这些段落工作）` : '',
        rc.browserUrl ? `右侧内置浏览器当前打开：${rc.browserTitle || ''} (${rc.browserUrl})，可用 browser_read 读取。` : '',
        rc.contextWindow ? `当前模型上下文容量：${fmtWindow(rc.contextWindow)} tokens。` : '',
        `现在是 ${fmtTime(Date.now())}。`,
      ].filter(Boolean).join('\n'),
    })

    // ---- forward domain events to RPC client ----
    ctx.on('work/changed', (spaceId: string, workId: string, detail: any) => ctx.rpc.notify('work/changed', {spaceId, workId, ...detail}))
    ctx.on('space/changed', (spaceId: string, paths: string[]) => ctx.rpc.notify('space/changed', {spaceId, paths: paths.slice(0, 50)}))
    ctx.on('corpus/changed', (detail: any) => ctx.rpc.notify('corpus/changed', detail))
    ctx.on('proposal/changed', (p: any) => ctx.rpc.notify(p.status === 'pending' ? 'proposal/created' : 'proposal/updated', p))
    ctx.on('hearth/log' as any, (level: string, message: string) => ctx.rpc.notify('kernel/log', {level, message}))
  },
}
