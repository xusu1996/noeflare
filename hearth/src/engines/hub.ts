import {Context, Service} from 'cordis'
import {randomBytes} from 'node:crypto'
import {existsSync} from 'node:fs'
import {stat} from 'node:fs/promises'
import {createServer, type Server} from 'node:http'
import {homedir} from 'node:os'
import {dirname, isAbsolute, join, parse, resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {fail, toHearthError, HearthError} from '../core/errors.ts'
import {now, truncate} from '../core/util.ts'
import {isPartnerSpaceId, WORKBENCH_SPACE_ID} from '../domain/spaces.ts'
import {normalizeEngineId, type EngineId, type Usage} from '../session/store.ts'
import {findPartnerProfile} from '../plugins/partners.ts'
import {detectEngines, runExternalEngineTurn, type EngineInfo, type HostMcpBridgeConfig} from './drivers.ts'
import type {RunInput, RunResult} from '../agent/loop.ts'

declare module 'cordis' {
  interface Context {
    engines: EnginesHub
  }
}

const here = dirname(fileURLToPath(import.meta.url))

function resolveHostMcpScript(): string | null {
  const candidates = [
    join(here, 'mcp', 'susie-host-mcp.mjs'),
    join(here, '../../dist/mcp/susie-host-mcp.mjs'),
    join(here, '../mcp-servers/susie-host-mcp.ts'),
  ]
  return candidates.find(p => existsSync(p)) || null
}

/**
 * Cordis Service: Pluggable Execution Engine Hub & Loopback Host MCP Bridge.
 * Unifies Hearth Native, Codex, Antigravity (`agy`), and DeepSeek Harness (`dsh`)
 * under one clean execution contract with per-session isolated sandbox directories.
 */
export class EnginesHub extends Service {
  static inject = ['rpc', 'spaces', 'sessions', 'settings', 'tools', 'corpus', 'works', 'proposals', 'cite', 'catalog']
  private cache: {at: number, list: EngineInfo[]} | null = null
  private server: Server | null = null
  private hostUrl = ''
  private hostToken = ''

  constructor(ctx: Context) {
    super(ctx, 'engines')
    ctx.effect(() => () => {
      if (this.server) {
        try { this.server.close() } catch {}
        this.server = null
        this.hostUrl = ''
      }
    }, 'engines:host-bridge')
  }

  async detectAll(force = false): Promise<EngineInfo[]> {
    if (!force && this.cache && Date.now() - this.cache.at < 10_000) {
      return this.cache.list
    }
    const list = await detectEngines()
    this.cache = {at: Date.now(), list}
    return list
  }

  async getEngine(id: EngineId): Promise<EngineInfo | undefined> {
    const list = await this.detectAll()
    return list.find(e => e.id === id)
  }

  private async ensureBridge(): Promise<{url: string, token: string}> {
    if (this.server && this.hostUrl && this.hostToken) {
      return {url: this.hostUrl, token: this.hostToken}
    }
    this.hostToken = randomBytes(32).toString('hex')
    const srv = createServer(async (req, res) => {
      const sendJson = (status: number, body: any) => {
        res.writeHead(status, {'content-type': 'application/json; charset=utf-8'})
        res.end(JSON.stringify(body))
      }
      if (req.method !== 'POST' || req.url !== '/tool') {
        return sendJson(404, {ok: false, error: 'Not Found'})
      }
      if (req.headers.authorization !== `Bearer ${this.hostToken}`) {
        return sendJson(401, {ok: false, error: 'Unauthorized'})
      }
      let raw = ''
      for await (const chunk of req) {
        raw += chunk.toString('utf8')
        if (raw.length > 2 * 1024 * 1024) return sendJson(413, {ok: false, error: 'Payload too large'})
      }
      let body: any
      try { body = JSON.parse(raw || '{}') } catch { return sendJson(400, {ok: false, error: 'Invalid JSON'}) }
      try {
        const result = await this.dispatchHostMcpTool(String(body.tool || ''), body.args || {}, body.context || {})
        return sendJson(200, {ok: true, result})
      } catch (e: any) {
        return sendJson(200, {ok: false, error: e?.message || String(e)})
      }
    })
    await new Promise<void>((resolveReady, rejectReady) => {
      srv.once('error', rejectReady)
      srv.listen(0, '127.0.0.1', () => resolveReady())
    })
    const addr = srv.address()
    const port = typeof addr === 'object' && addr ? addr.port : 0
    this.server = srv
    this.hostUrl = `http://127.0.0.1:${port}`
    return {url: this.hostUrl, token: this.hostToken}
  }

  private async dispatchHostMcpTool(tool: string, args: Record<string, any>, context: {spaceId?: string, sessionId?: string, partnerId?: string}) {
    const spaceId = String(args.spaceId || WORKBENCH_SPACE_ID)
    const memStream = this.ctx.get('memoryStream' as any, true) as any
    if (tool === 'memory_search') {
      if (!memStream?.search) fail('E_UNAVAILABLE', '记忆流服务尚未就绪')
      return memStream.search({
        query: typeof args.query === 'string' ? args.query : '',
        tag: typeof args.tag === 'string' ? args.tag : undefined,
        limit: Number(args.limit) || 12,
      })
    }
    if (tool === 'memory_read') {
      if (!memStream?.get) fail('E_UNAVAILABLE', '记忆流服务尚未就绪')
      return memStream.get(String(args.id || args.blockId || ''))
    }
    if (tool === 'memory_capture') {
      if (!memStream?.create) fail('E_UNAVAILABLE', '记忆流服务尚未就绪')
      return memStream.create({
        title: typeof args.title === 'string' ? args.title : undefined,
        body: String(args.body || args.text || ''),
        tags: Array.isArray(args.tags) ? args.tags : (args.topic ? [String(args.topic)] : undefined),
        sourceMeta: {
          origin: 'external_engine',
          source: args.source ? String(args.source) : '外部引擎沉淀',
          partnerId: context.partnerId || 'noe',
          spaceId: context.spaceId || '',
          sessionId: context.sessionId || '',
        },
      })
    }
    if (tool === 'corpus_search') {
      return this.ctx.corpus.list({query: args.query, limit: Number(args.limit) || 12})
    }
    if (tool === 'corpus_read') {
      return this.ctx.corpus.get(String(args.id || ''))
    }
    if (tool === 'corpus_add') {
      const item = await this.ctx.corpus.add({
        text: String(args.text || ''),
        note: args.note ? String(args.note) : '',
        source: args.source ? String(args.source) : '外部引擎摘录',
        sourceType: 'ai',
        originUrl: args.originUrl ? String(args.originUrl) : '',
        topic: args.topic ? String(args.topic) : '',
      })
      await memStream?.syncFromCorpusItem?.(item).catch(() => {})
      this.ctx.rpc.notify('corpus/changed', {action: 'add', id: item.id})
      return item
    }
    if (tool === 'work_list') {
      const sid = args.spaceId ? String(args.spaceId) : WORKBENCH_SPACE_ID
      return this.ctx.catalog.list(sid, {query: args.query, limit: 100})
    }
    if (tool === 'work_read') {
      return this.ctx.works.read(spaceId, String(args.workId || ''))
    }
    if (tool === 'work_create') {
      const doc = await this.ctx.works.create(WORKBENCH_SPACE_ID, {
        title: String(args.title || '未命名文稿'),
        kind: args.kind || 'article',
        body: typeof args.body === 'string' ? args.body : '',
      })
      await this.ctx.spaces.deskUpdate(WORKBENCH_SPACE_ID, d => {
        d.items.unshift({workId: doc.id, addedAt: now()})
      })
      const inboxSvc = this.ctx.get('inbox' as any, true) as any
      await inboxSvc?.syncWorkbench?.().catch(() => {})
      return {spaceId: WORKBENCH_SPACE_ID, workId: doc.id, title: doc.title, kind: doc.kind}
    }
    if (tool === 'work_derive') {
      const res = await this.ctx.rpc.call('work.derive', {
        parentWorkId: String(args.parentWorkId || ''),
        kind: args.kind,
        title: args.title,
        copyBody: args.copyBody,
      })
      const inboxSvc = this.ctx.get('inbox' as any, true) as any
      await inboxSvc?.syncWorkbench?.().catch(() => {})
      return res
    }
    if (tool === 'work_propose') {
      const wid = String(args.workId || '')
      const doc = await this.ctx.works.read(spaceId, wid)
      const edits = Array.isArray(args.edits) ? args.edits : []
      const prop = await this.ctx.proposals.createWork(spaceId, doc, edits, String(args.rationale || '外部引擎建议修改'), context.sessionId || null)
      this.ctx.rpc.notify('proposal/created', prop)
      const inboxSvc = this.ctx.get('inbox' as any, true) as any
      await inboxSvc?.onProposalCreated?.(prop).catch(() => {})
      return prop
    }
    if (tool === 'cite_check') {
      return this.ctx.cite.check(spaceId, String(args.workId || ''))
    }
    if (tool === 'inbox_deliver') {
      const inboxSvc = this.ctx.get('inbox' as any, true) as any
      if (!inboxSvc?.post) fail('E_UNAVAILABLE', '收件箱服务尚未就绪')
      return inboxSvc.post({
        channel: args.channel === 'message' ? 'message' : 'item',
        status: args.channel === 'message' ? (args.needsReply ? 'reply_needed' : 'fyi') : 'todo',
        kind: args.channel === 'message' ? (args.needsReply ? 'decision_needed' : 'automation_digest') : 'task_delivery',
        title: String(args.title || '任务交付'),
        summary: String(args.summary || ''),
        partnerId: context.partnerId || 'noe',
        spaceId: context.spaceId,
        sessionId: context.sessionId,
        artifactPath: args.artifactPath ? String(args.artifactPath) : undefined,
      })
    }
    fail('E_NOT_FOUND', `未知宿主工具：${tool}`)
  }

  /** Execute one turn on an external CLI engine, normalizing all events into Hearth SessionEvents & RPC run/* notifications. */
  async runExternalTurn(
    run: {id: string, spaceId: string, sessionId: string, controller: AbortController},
    input: RunInput,
    engineId: Exclude<EngineId, 'hearth-native'>,
  ): Promise<RunResult> {
    const {spaceId, sessionId} = input
    const notify = (method: string, params: any) => this.ctx.rpc.notify(method, {runId: run.id, sessionId, spaceId, ...params})
    const engine = await this.getEngine(engineId)
    if (!engine?.available || !engine.binaryPath) {
      fail('E_UNAVAILABLE', `未检测到本机 ${engine?.label || engineId}：${engine?.installHint || '请先安装并登录对应 CLI'}`)
    }

    const session = await this.ctx.sessions.read(spaceId, sessionId)
    const meta = this.ctx.sessions.resolveMeta(session)
    const settings = await this.ctx.settings.get()
    const partnerId = isPartnerSpaceId(spaceId) ? spaceId.slice(8) : 'noe'
    const cwd = (meta.workspaceMode === 'mounted' && meta.mountedPath && existsSync(meta.mountedPath))
      ? meta.mountedPath
      : await this.ctx.spaces.sessionSandboxDir(sessionId)

    let sourceBlocks = ''
    const attachments: string[] = []
    const refs = Array.isArray(input.attachments) ? input.attachments.slice(0, 12) : []
    if (refs.length) {
      for (const ref of refs) {
        try {
          const f = await this.ctx.corpus.tryGet(ref)
          if (!f) continue
          attachments.push(f.qid)
          sourceBlocks += `\n<source id="${f.qid}" from="${(f.source + (f.originTitle ? ' · ' + f.originTitle : '')).replace(/"/g, "'")}">\n${f.text}${f.note ? `\n（作者备注：${f.note}）` : ''}\n</source>`
        } catch {}
      }
    }
    const baseText = (input.text || '').trim() || '请处理我发送的指令。'
    const userText = baseText + (sourceBlocks ? `\n\n以下是作者附带的语料：\n${sourceBlocks}` : '')
    const firstTurn = !session.events.some(e => e.type === 'user')
    const modelLabel = input.route?.model || engine.shortLabel

    await this.ctx.sessions.append(spaceId, sessionId, [
      {type: 'run', runId: run.id, phase: 'start', provider: engineId, model: modelLabel},
      {type: 'user', text: userText, ...(attachments.length ? {attachments} : {})},
      ...(firstTurn && /^新会话|^新对话|^与 .* 的新话题/.test(session.header.title)
        ? [{type: 'title' as const, title: baseText.replace(/\s+/g, ' ').slice(0, 24)}]
        : []),
    ])
    notify('run/started', {
      route: {provider: engineId, model: modelLabel},
      engineId,
      cwd,
      workspaceMode: meta.workspaceMode,
      policy: input.policy || settings.policy,
    })

    let promptToSend = userText
    if (!meta.engineSessionRef) {
      let soulHint = ''
      if (isPartnerSpaceId(spaceId)) {
        const pRoot = await this.ctx.spaces.root(spaceId).catch(() => '')
        if (pRoot) {
          const profile = await findPartnerProfile(dirname(pRoot), partnerId).catch(() => null)
          if (profile) {
            soulHint = `你是 Susie 宿主应用中的常驻伙伴「${profile.name}」（定位：${profile.role}）。\n`
          }
        }
      }
      const hostHint = [
        soulHint,
        `当前宿主应用：Susie；执行引擎：${engine.label}；当前工作目录：${cwd}。`,
        '如配置了 susie_host MCP 工具，可通过 work_create / work_propose 在专注创作台建稿改稿，通过 memory_search / memory_read / memory_capture 与 corpus_* 检索沉淀记忆，通过 inbox_deliver 向右侧收件箱投递产物。',
        '请使用简体中文直接清晰回应。\n\n用户请求：\n',
      ].filter(Boolean).join('\n')
      promptToSend = hostHint + userText
    }

    let hostMcp: HostMcpBridgeConfig | null = null
    const scriptPath = resolveHostMcpScript()
    if (scriptPath) {
      try {
        const bridge = await this.ensureBridge()
        hostMcp = {
          nodeBin: process.execPath,
          scriptPath,
          hostUrl: bridge.url,
          hostToken: bridge.token,
          spaceId,
          sessionId,
          partnerId,
        }
      } catch { /* best-effort host MCP bridge */ }
    }

    let finalUsage: Usage = {promptTokens: 0, completionTokens: 0, totalTokens: 0}
    try {
      const res = await runExternalEngineTurn({
        engineId,
        binaryPath: engine.binaryPath,
        cwd,
        extraDirs: meta.extraDirs,
        prompt: promptToSend,
        engineSessionRef: meta.engineSessionRef,
        model: input.route?.model,
        reasoningEffort: input.reasoningEffort || settings.reasoningEffort,
        hostMcp,
        signal: run.controller.signal,
        onSessionRef: ref => {
          void this.ctx.sessions.updateMeta(spaceId, sessionId, {engineId, engineSessionRef: ref}).catch(() => {})
        },
        onReasoningDelta: text => notify('run/reasoning', {text}),
        onDelta: text => notify('run/delta', {text}),
        onTool: ev => notify('run/tool', ev),
        onUsage: u => { finalUsage = u },
      })
      finalUsage = res.usage
      const eventsToAppend: any[] = []
      for (const t of res.tools) {
        eventsToAppend.push({
          type: 'tool',
          callId: t.callId,
          name: t.name,
          ok: t.ok,
          summary: t.summary,
          ...(t.result !== undefined ? {result: t.result} : {}),
          ...(t.error ? {error: t.error} : {}),
        })
      }
      if (res.text || res.reasoning) {
        eventsToAppend.push({
          type: 'assistant',
          text: res.text,
          ...(res.reasoning ? {reasoning: truncate(res.reasoning, 24000)} : {}),
          model: `${engine.shortLabel}${input.route?.model ? ' · ' + input.route.model : ''}`,
        })
      }
      const reason: RunResult['reason'] = res.cancelled ? 'cancelled' : 'done'
      eventsToAppend.push({type: 'run', runId: run.id, phase: 'end', reason, usage: finalUsage})
      await this.ctx.sessions.append(spaceId, sessionId, eventsToAppend)
      notify('run/message', {
        text: res.text,
        ...(res.reasoning ? {reasoning: truncate(res.reasoning, 24000)} : {}),
        toolCalls: [],
      })
      const out: RunResult = {runId: run.id, sessionId, reason, text: res.text, usage: finalUsage}
      notify('run/finished', out)
      return out
    } catch (e: any) {
      const he = e instanceof HearthError ? e : toHearthError(e)
      const reason: RunResult['reason'] = run.controller.signal.aborted ? 'cancelled' : 'error'
      await this.ctx.sessions.append(spaceId, sessionId, [{type: 'run', runId: run.id, phase: 'end', reason, usage: finalUsage}]).catch(() => {})
      const out: RunResult = {
        runId: run.id,
        sessionId,
        reason,
        text: '',
        usage: finalUsage,
        error: {code: he.code, message: he.message},
      }
      notify('run/finished', out)
      return out
    }
  }
}

export const enginesPlugin = {
  name: 'plugin-engines',
  inject: ['rpc', 'engines', 'sessions', 'spaces'],
  apply(ctx: Context) {
    const m = (name: string, handler: (p: any) => any, description?: string) =>
      ctx.rpc.method(name, handler, {description, plugin: 'plugin-engines'})

    m('engine.list', () => ctx.engines.detectAll(false), '列出全部执行引擎（Hearth / Codex / Antigravity / DeepSeek Harness）及本机就绪状态')
    m('engine.refresh', () => ctx.engines.detectAll(true), '重新探测本机可执行外部引擎')

    m('session.setEngine', async p => {
      const spaceId = String(p?.spaceId || '')
      const sessionId = String(p?.sessionId || '')
      if (!spaceId || !sessionId) fail('E_INVALID', '缺少 spaceId 或 sessionId')
      const engineId = normalizeEngineId(p?.engineId)
      const meta = await ctx.sessions.updateMeta(spaceId, sessionId, {
        engineId,
        // Clear external ref if switching engines so resume won't pass another engine's thread id
        engineSessionRef: '',
      })
      return {ok: true, spaceId, sessionId, meta}
    }, '切换指定会话的执行引擎')

    m('session.setWorkspace', async p => {
      const spaceId = String(p?.spaceId || '')
      const sessionId = String(p?.sessionId || '')
      if (!spaceId || !sessionId) fail('E_INVALID', '缺少 spaceId 或 sessionId')
      const workspaceMode = p?.workspaceMode === 'mounted' ? 'mounted' : 'sandbox'
      let mountedPath: string | null = null
      if (workspaceMode === 'mounted') {
        const rawPath = String(p?.mountedPath || '').trim()
        if (!rawPath || !isAbsolute(rawPath)) fail('E_INVALID', '请提供有效的本地目录绝对路径')
        const resolved = resolve(rawPath)
        if (parse(resolved).root === resolved || resolved === homedir()) {
          fail('E_INVALID', '请绑定具体项目文件夹，而非根目录或用户主目录')
        }
        const st = await stat(resolved).catch(() => null)
        if (!st?.isDirectory()) fail('E_NOT_FOUND', '目录不存在：' + resolved)
        mountedPath = resolved
      }
      const extraDirs = Array.isArray(p?.extraDirs)
        ? p.extraDirs.map((x: any) => String(x || '').trim()).filter((x: string) => x && isAbsolute(x))
        : undefined
      const meta = await ctx.sessions.updateMeta(spaceId, sessionId, {
        workspaceMode,
        mountedPath,
        ...(extraDirs !== undefined ? {extraDirs} : {}),
      })
      const sandboxDir = await ctx.spaces.sessionSandboxDir(sessionId)
      return {ok: true, spaceId, sessionId, meta, activeDir: mountedPath || sandboxDir, sandboxDir}
    }, '切换会话工作目录模式（独立会话沙箱 / 挂载本地项目文件夹）')
  },
}
