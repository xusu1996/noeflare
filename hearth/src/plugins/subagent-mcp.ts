import {Context, Service} from 'cordis'
import {spawn, type ChildProcessWithoutNullStreams} from 'node:child_process'
import {createInterface} from 'node:readline'
import {delimiter, join} from 'node:path'
import {fail} from '../core/errors.ts'
import {readJSON, writeJSON, KeyedMutex, truncate} from '../core/util.ts'

declare module 'cordis' {
  interface Context {
    mcp: McpHub
  }
}

export interface McpServerConfig {
  id: string
  name: string
  command: string
  args?: string[]
  env?: Record<string, string>
  enabled: boolean
}

interface LiveMcpConnection {
  config: McpServerConfig
  child: ChildProcessWithoutNullStreams
  seq: number
  pending: Map<number, {resolve: (v: any) => void, reject: (e: any) => void, timer: NodeJS.Timeout}>
  tools: string[]
  fiber: {dispose: () => Promise<void>} | null
  status: 'connected' | 'error'
  error?: string
}

/**
 * Cordis Service: Model Context Protocol (MCP) Client Hub (DeepSeek Harness & Cindy pattern).
 * Dynamically connects to stdio MCP servers declared in `<dataDir>/mcp.json` and mounts
 * their tools into `ctx.tools` as reversible Cordis registrations.
 */
export class McpHub extends Service {
  static inject = ['tools', 'rpc']
  private configFile: string
  private lock = new KeyedMutex()
  private connections = new Map<string, LiveMcpConnection>()

  constructor(ctx: Context, opts: {dataDir: string}) {
    super(ctx, 'mcp')
    this.configFile = join(opts.dataDir, 'mcp.json')
    ctx.effect(() => {
      void this.reload().catch(() => {})
      return () => { this.closeAll() }
    }, 'mcp:lifecycle')
  }

  private closeOne(id: string) {
    const conn = this.connections.get(id)
    if (!conn) return
    this.connections.delete(id)
    if (conn.fiber) {
      void conn.fiber.dispose().catch(() => {})
      conn.fiber = null
    }
    for (const [, p] of conn.pending) {
      clearTimeout(p.timer)
      p.reject(new Error('MCP 服务已断开'))
    }
    conn.pending.clear()
    try {
      if (process.platform === 'win32' && conn.child.pid) {
        spawn('taskkill', ['/pid', String(conn.child.pid), '/T', '/F'], {windowsHide: true, stdio: 'ignore'})
      } else {
        conn.child.kill('SIGTERM')
      }
    } catch {
      try { conn.child.kill() } catch {}
    }
  }

  private closeAll() {
    for (const id of [...this.connections.keys()]) this.closeOne(id)
  }

  async readConfig(): Promise<McpServerConfig[]> {
    const data = await readJSON<{schema: number, servers: McpServerConfig[]}>(this.configFile, {schema: 1, servers: []})
    return Array.isArray(data.servers) ? data.servers : []
  }

  async list() {
    const servers = await this.readConfig()
    return servers.map(s => {
      const live = this.connections.get(s.id)
      return {
        ...s,
        status: !s.enabled ? 'disabled' : (live?.status || 'disconnected'),
        tools: live?.tools || [],
        error: live?.error || '',
      }
    })
  }

  async saveServer(input: Partial<McpServerConfig> & {name: string, command: string}) {
    const name = String(input.name || '').trim()
    const command = String(input.command || '').trim()
    if (!name || !command) fail('E_INVALID', '请填写 MCP 服务名称与启动命令')
    const id = String(input.id || name.toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-|-$/g, '') || 'mcp-' + Date.now()).slice(0, 40)
    await this.lock.run('mcp', async () => {
      const servers = await this.readConfig()
      const entry: McpServerConfig = {
        id,
        name,
        command,
        args: Array.isArray(input.args) ? input.args.map(String) : [],
        env: input.env && typeof input.env === 'object' ? input.env : {},
        enabled: input.enabled !== false,
      }
      const idx = servers.findIndex(x => x.id === id)
      if (idx >= 0) servers[idx] = entry
      else servers.push(entry)
      await writeJSON(this.configFile, {schema: 1, servers})
    })
    await this.reload()
    return this.list()
  }

  async removeServer(id: string) {
    this.closeOne(id)
    await this.lock.run('mcp', async () => {
      const servers = (await this.readConfig()).filter(s => s.id !== id)
      await writeJSON(this.configFile, {schema: 1, servers})
    })
    return this.list()
  }

  async reload() {
    this.closeAll()
    const servers = await this.readConfig()
    for (const srv of servers) {
      if (!srv.enabled) continue
      await this.connectServer(srv).catch(() => {})
    }
    return this.list()
  }

  private async connectServer(cfg: McpServerConfig) {
    const isWin = process.platform === 'win32'
    const baseEnv: Record<string, string | undefined> = {...process.env}
    if (!isWin) {
      const extra = ['/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin', '/usr/sbin', '/sbin']
      baseEnv.PATH = [...extra, process.env.PATH || ''].filter(Boolean).join(delimiter)
    }
    const child = spawn(cfg.command, cfg.args || [], {
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
      shell: isWin,
      env: {
        ...baseEnv,
        ...(cfg.env || {}),
      },
    })
    const conn: LiveMcpConnection = {
      config: cfg,
      child,
      seq: 0,
      pending: new Map(),
      tools: [],
      fiber: null,
      status: 'connected',
    }
    this.connections.set(cfg.id, conn)

    const rl = createInterface({input: child.stdout})
    rl.on('line', line => {
      const trimmed = line.trim()
      if (!trimmed.startsWith('{')) return
      let msg: any
      try { msg = JSON.parse(trimmed) } catch { return }
      if (typeof msg.id === 'number' && conn.pending.has(msg.id)) {
        const p = conn.pending.get(msg.id)!
        conn.pending.delete(msg.id)
        clearTimeout(p.timer)
        if (msg.error) p.reject(new Error(msg.error.message || 'MCP error'))
        else p.resolve(msg.result)
      }
    })
    child.on('error', err => {
      conn.status = 'error'
      conn.error = err.message
    })
    child.on('exit', () => {
      if (this.connections.get(cfg.id) === conn) {
        conn.status = 'error'
        conn.error ||= 'MCP 进程已退出'
      }
    })

    const rpcCall = (method: string, params: any = {}, timeoutMs = 10000) => new Promise<any>((resolve, reject) => {
      if (!child.stdin.writable) return reject(new Error('MCP stdin 不可写'))
      const id = ++conn.seq
      const timer = setTimeout(() => {
        conn.pending.delete(id)
        reject(new Error(`MCP ${method} 超时`))
      }, timeoutMs)
      conn.pending.set(id, {resolve, reject, timer})
      child.stdin.write(JSON.stringify({jsonrpc: '2.0', id, method, params}) + '\n')
    })

    try {
      await rpcCall('initialize', {
        protocolVersion: '2024-11-05',
        capabilities: {},
        clientInfo: {name: 'noeflare-hearth', version: '0.4.0'},
      }, 8000)
      child.stdin.write(JSON.stringify({jsonrpc: '2.0', method: 'notifications/initialized', params: {}}) + '\n')
      const listRes = await rpcCall('tools/list', {}, 8000)
      const remoteTools = Array.isArray(listRes?.tools) ? listRes.tools : []
      if (remoteTools.length) {
        const fiber = await this.ctx.plugin({
          name: `mcp:${cfg.id}`,
          inject: ['tools'],
          apply(subCtx: Context) {
            for (const rt of remoteTools) {
              if (!rt?.name) continue
              const safeToolName = `mcp.${cfg.id.replace(/[^a-zA-Z0-9_]/g, '_')}.${String(rt.name).replace(/[^a-zA-Z0-9_]/g, '_')}`
              const isReadOnly = rt.annotations?.readOnlyHint === true
              subCtx.tools.register({
                name: safeToolName,
                plugin: `mcp:${cfg.id}`,
                risk: isReadOnly ? 'read' : 'write',
                description: `[MCP · ${cfg.name}] ${rt.description || rt.name}`,
                parameters: rt.inputSchema?.type === 'object' ? rt.inputSchema : {type: 'object', properties: {}},
                timeoutMs: 45000,
                async run(args) {
                  const out = await rpcCall('tools/call', {name: rt.name, arguments: args || {}}, 40000)
                  const parts = Array.isArray(out?.content) ? out.content : []
                  const text = parts.map((p: any) => p?.text || JSON.stringify(p)).join('\n')
                  return {ok: !out?.isError, content: truncate(text || JSON.stringify(out), 24000)}
                },
                summarize: () => `调用 MCP (${cfg.name}) · ${rt.name}`,
              })
              conn.tools.push(safeToolName)
            }
          },
        })
        conn.fiber = fiber
      }
    } catch (e: any) {
      conn.status = 'error'
      conn.error = e?.message || String(e)
    }
  }
}

/**
 * Cordis Vertical Plugin: Delegated Research Sub-agent (`subagent.research`) & MCP RPC Surface.
 */
export const subagentMcpPlugin = {
  name: 'plugin-subagent-mcp',
  inject: ['rpc', 'tools', 'agent', 'mcp'],
  apply(ctx: Context) {
    const m = (name: string, handler: (p: any) => any, description?: string) =>
      ctx.rpc.method(name, handler, {description, plugin: 'plugin-subagent-mcp'})

    m('mcp.list', () => ctx.mcp.list(), '列出已配置的 MCP 扩展插件服务')
    m('mcp.save', p => ctx.mcp.saveServer(p || {}), '添加或更新 MCP 扩展服务')
    m('mcp.remove', p => {
      if (!p?.id) fail('E_INVALID', '缺少 MCP 服务 id')
      return ctx.mcp.removeServer(String(p.id))
    }, '移除 MCP 扩展服务')
    m('mcp.reload', () => ctx.mcp.reload(), '热重载全部 MCP 扩展工具')

    ctx.tools.register({
      name: 'subagent.research',
      plugin: 'plugin-subagent-mcp',
      risk: 'read',
      description: '启动一个拥有独立上下文窗口的只读「研究子智能体」，并发执行多步语料检索、跨稿核对或联网搜索抓取，只把提炼后的高密度结论与 [@q-…] 引用编号带回主对话（避免海量网页/资料原文撑爆或干扰主写作会话）。',
      parameters: {
        type: 'object',
        required: ['task'],
        properties: {
          task: {type: 'string', maxLength: 800, description: '要委派给研究子智能体的明确调研任务'},
          focus: {type: 'string', maxLength: 400, description: '可选：希望重点核实的细节、角度或输出格式'},
          maxSteps: {type: 'integer', minimum: 2, maximum: 10, description: '子智能体最大检索轮数，默认 5'},
        },
      },
      timeoutMs: 180000,
      async run(args, t) {
        const res = await ctx.agent.runSubagent({
          spaceId: t.spaceId,
          workId: t.workId,
          task: args.task,
          focus: args.focus,
          maxSteps: args.maxSteps || 5,
          signal: t.signal,
        })
        return {
          report: res.report,
          steps: res.steps,
          toolsUsed: res.toolsUsed,
        }
      },
      summarize: (a, r) => r
        ? `子智能体完成调研（${r.steps} 轮 · 调用 ${r.toolsUsed.length} 类工具）：${truncate(a.task, 28)}`
        : `派发研究子智能体：${truncate(a.task, 28)}`,
    })
  },
}
