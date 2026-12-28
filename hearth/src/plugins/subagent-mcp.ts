import {Context, Service} from 'cordis'
import {spawn, type ChildProcessWithoutNullStreams} from 'node:child_process'
import {existsSync} from 'node:fs'
import {dirname, join} from 'node:path'
import {createInterface} from 'node:readline'
import {fileURLToPath} from 'node:url'
import {fail} from '../core/errors.ts'
import {readJSON, writeJSON, KeyedMutex, truncate} from '../core/util.ts'
import {SUBAGENT_ROLE_LIST} from '../agent/loop.ts'

declare module 'cordis' {
  interface Context {
    mcp: McpHub
  }
}

export type McpPresetId = 'feishu' | 'qq-mail'

export interface McpServerConfig {
  id: string
  name: string
  preset?: McpPresetId
  transport?: 'stdio' | 'http' | 'sse'
  command?: string
  args?: string[]
  env?: Record<string, string>
  url?: string
  headers?: Record<string, string>
  secretKeys?: string[]
  enabled: boolean
}

export interface McpResourceInfo {
  serverId: string
  serverName: string
  uri: string
  name: string
  description?: string
  mimeType?: string
}

export interface McpPromptInfo {
  serverId: string
  serverName: string
  name: string
  description?: string
  arguments?: any[]
}

export interface McpToolDetail {
  name: string
  rawName: string
  description: string
  readOnly: boolean
}

export interface McpPresetMeta {
  id: McpPresetId
  name: string
  description: string
  defaultDomain?: string
  fields: {key: string, label: string, placeholder: string, secret?: boolean, defaultValue?: string}[]
}

export const MCP_PRESETS: McpPresetMeta[] = [
  {
    id: 'feishu',
    name: '飞书',
    description: '读写飞书云文档、知识库、多维表格与群聊消息（内置零依赖连接器）。',
    defaultDomain: 'https://open.feishu.cn',
    fields: [
      {key: 'APP_ID', label: 'App ID', placeholder: 'cli_xxxxxxxx'},
      {key: 'APP_SECRET', label: 'App Secret', placeholder: '应用密钥（加密存入系统钥匙串）', secret: true},
      {key: 'LARK_DOMAIN', label: '服务区域', placeholder: 'https://open.feishu.cn', defaultValue: 'https://open.feishu.cn'},
    ],
  },
  {
    id: 'qq-mail',
    name: 'QQ 邮箱',
    description: '检索、只读查看与确认后发送 QQ 邮箱邮件（内置 IMAP/SMTP TLS 连接器）。',
    fields: [
      {key: 'EMAIL_USER', label: 'QQ 邮箱地址', placeholder: '123456@qq.com'},
      {key: 'EMAIL_PASS', label: 'IMAP/SMTP 授权码', placeholder: '16 位授权码（加密存入系统钥匙串）', secret: true},
      {key: 'IMAP_HOST', label: 'IMAP 服务器', placeholder: 'imap.qq.com', defaultValue: 'imap.qq.com'},
      {key: 'IMAP_PORT', label: 'IMAP 端口', placeholder: '993', defaultValue: '993'},
      {key: 'SMTP_HOST', label: 'SMTP 服务器', placeholder: 'smtp.qq.com', defaultValue: 'smtp.qq.com'},
      {key: 'SMTP_PORT', label: 'SMTP 端口', placeholder: '465', defaultValue: '465'},
    ],
  },
]

const KEEP_SECRET = '__KEEP_SECRET__'
const SECRET_KEY_RE = /(SECRET|PASS|PASSWORD|TOKEN|KEY|AUTH|COOKIE|CREDENTIAL)/i
const isSecretKey = (k: string) => SECRET_KEY_RE.test(String(k || ''))

const here = dirname(fileURLToPath(import.meta.url))

function resolveBuiltinMcpScript(preset: McpPresetId): string {
  const mjsName = preset === 'feishu' ? 'feishu-mcp.mjs' : 'qq-mail-mcp.mjs'
  const tsName = preset === 'feishu' ? 'feishu-mcp.ts' : 'qq-mail-mcp.ts'
  const candidates = [
    join(here, 'mcp', mjsName),
    join(here, '../../dist/mcp', mjsName),
    join(here, '../mcp-servers', tsName),
  ]
  const found = candidates.find(p => existsSync(p))
  if (!found) fail('E_NOT_FOUND', `未找到内置 ${preset} MCP 服务端脚本`)
  return found!
}

interface LiveMcpConnection {
  config: McpServerConfig
  transport: 'stdio' | 'http' | 'sse'
  child?: ChildProcessWithoutNullStreams
  sessionId?: string
  stderrTail: string
  rpcCall: (method: string, params?: any, timeoutMs?: number) => Promise<any>
  notify: (method: string, params?: any) => Promise<void>
  close: () => void
  tools: string[]
  toolsDetailed: McpToolDetail[]
  resources: McpResourceInfo[]
  prompts: McpPromptInfo[]
  fiber: {dispose: () => Promise<void>} | null
  status: 'connected' | 'error'
  error?: string
}

function parseSseOrJson(text: string): any {
  const trimmed = text.trim()
  if (!trimmed) return null
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    return JSON.parse(trimmed)
  }
  const lines = trimmed.split(/\r?\n/)
  let lastJson: any = null
  for (const line of lines) {
    if (!line.startsWith('data:')) continue
    const payload = line.slice(5).trim()
    if (!payload || payload === '[DONE]') continue
    try { lastJson = JSON.parse(payload) } catch {}
  }
  return lastJson
}

async function readMcpHttpResponse(resp: Response, expectedId: number, maxBytes = 4 * 1024 * 1024): Promise<any> {
  const ctype = String(resp.headers.get('content-type') || '').toLowerCase()
  if (ctype.includes('text/event-stream') && resp.body) {
    const reader = resp.body.getReader()
    const decoder = new TextDecoder()
    let buf = ''
    let totalBytes = 0
    let lastJson: any = null
    try {
      for (;;) {
        const {value, done} = await reader.read()
        if (done) break
        totalBytes += value?.byteLength || 0
        if (totalBytes > maxBytes) {
          await reader.cancel().catch(() => {})
          throw new Error(`MCP SSE 响应超过上限（${maxBytes} bytes）`)
        }
        buf += decoder.decode(value, {stream: true})
        let nl: number
        while ((nl = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, nl).trim()
          buf = buf.slice(nl + 1)
          if (!line.startsWith('data:')) continue
          const payload = line.slice(5).trim()
          if (!payload || payload === '[DONE]') continue
          let msg: any
          try { msg = JSON.parse(payload) } catch { continue }
          lastJson = msg
          if (msg && msg.id === expectedId) {
            await reader.cancel().catch(() => {})
            return msg
          }
        }
      }
      if (buf.trim().startsWith('data:')) {
        const payload = buf.trim().slice(5).trim()
        if (payload && payload !== '[DONE]') {
          try { lastJson = JSON.parse(payload) } catch {}
        }
      }
    } finally {
      try { reader.releaseLock() } catch {}
    }
    return lastJson
  }
  if (!resp.body) return parseSseOrJson(await resp.text())
  const reader = resp.body.getReader()
  const chunks: Uint8Array[] = []
  let totalBytes = 0
  try {
    for (;;) {
      const {value, done} = await reader.read()
      if (done) break
      totalBytes += value.byteLength
      if (totalBytes > maxBytes) {
        await reader.cancel().catch(() => {})
        throw new Error(`MCP HTTP 响应超过上限（${maxBytes} bytes）`)
      }
      chunks.push(value)
    }
  } finally {
    try { reader.releaseLock() } catch {}
  }
  return parseSseOrJson(Buffer.concat(chunks).toString('utf8'))
}

function credKey(serverId: string, scope: 'env' | 'headers', key: string) {
  return `mcp:${serverId}:${scope}:${key}`
}

function appendStderr(conn: LiveMcpConnection, chunk: string) {
  const next = (conn.stderrTail + chunk)
  conn.stderrTail = next.length > 4096 ? next.slice(-4096) : next
}

function formatErrorWithStderr(base: string, stderrTail: string): string {
  const tail = stderrTail.trim()
  if (!tail || base.includes('[stderr]')) return base
  const brief = tail.split(/\r?\n/).slice(-6).join('\n')
  return `${base}\n[stderr]\n${truncate(brief, 600)}`
}

function extractTransport(cfg: McpServerConfig): 'stdio' | 'http' | 'sse' {
  if (cfg.transport === 'sse') return 'sse'
  if (cfg.transport === 'http') return 'http'
  if (cfg.preset) return 'stdio'
  if (!cfg.command && cfg.url) return 'http'
  return 'stdio'
}

/**
 * Cordis Service: Multi-Transport Model Context Protocol (MCP) Client Hub.
 * Supports:
 * - Built-in zero-dep presets (`feishu`, `qq-mail`) run on bundled Node 24
 * - `stdio` local MCP processes (scrubbed env + continuous stderr capture)
 * - `http` Streamable HTTP (JSON + incremental SSE + session re-handshake + 405 SSE fallback)
 * - `sse` legacy HTTP+SSE transport
 * - Keychain-backed secret storage (`ctx.host.setCredential` / `ctx.host.credential`)
 * - Multimodal image pass-through (`__toolImages`)
 * - Per-server hot-reload & live `mcp/changed` notifications
 */
export class McpHub extends Service {
  static inject = ['tools', 'rpc', 'sandbox', 'host']
  private configFile: string
  private version: string
  private lock = new KeyedMutex()
  private connections = new Map<string, LiveMcpConnection>()

  constructor(ctx: Context, opts: {dataDir: string, version?: string}) {
    super(ctx, 'mcp')
    this.configFile = join(opts.dataDir, 'mcp.json')
    this.version = opts.version || '0.6.0'
    ctx.effect(() => {
      void this.reload().catch(() => {})
      return () => { this.closeAll() }
    }, 'mcp:lifecycle')
  }

  private async emitChanged() {
    try {
      const list = await this.list()
      this.ctx.rpc.notify('mcp/changed', list)
      return list
    } catch {
      return []
    }
  }

  private closeOne(id: string) {
    const conn = this.connections.get(id)
    if (!conn) return
    this.connections.delete(id)
    if (conn.fiber) {
      void conn.fiber.dispose().catch(() => {})
      conn.fiber = null
    }
    try { conn.close() } catch {}
  }

  private closeAll() {
    for (const id of [...this.connections.keys()]) this.closeOne(id)
  }

  async readConfig(): Promise<McpServerConfig[]> {
    const data = await readJSON<{schema: number, servers: McpServerConfig[]}>(this.configFile, {schema: 1, servers: []})
    return Array.isArray(data.servers) ? data.servers : []
  }

  private maskServer(s: McpServerConfig) {
    const secretSet = new Set(s.secretKeys || [])
    const maskedEnv: Record<string, string> = {}
    for (const [k, v] of Object.entries(s.env || {})) {
      maskedEnv[k] = secretSet.has(`env:${k}`) || isSecretKey(k) ? '' : String(v)
    }
    const maskedHeaders: Record<string, string> = {}
    for (const [k, v] of Object.entries(s.headers || {})) {
      maskedHeaders[k] = secretSet.has(`headers:${k}`) || isSecretKey(k) ? '' : String(v)
    }
    const live = this.connections.get(s.id)
    const transport = extractTransport(s)
    return {
      ...s,
      env: maskedEnv,
      headers: maskedHeaders,
      transport,
      secretKeys: [...secretSet],
      status: !s.enabled ? 'disabled' : (live?.status || 'disconnected'),
      tools: live?.tools || [],
      toolsDetailed: live?.toolsDetailed || [],
      resourcesCount: live?.resources?.length || 0,
      promptsCount: live?.prompts?.length || 0,
      stderrTail: live?.stderrTail || '',
      error: live?.error || '',
    }
  }

  async list() {
    const servers = await this.readConfig()
    return servers.map(s => this.maskServer(s))
  }

  presets() {
    return MCP_PRESETS
  }

  listResources(): McpResourceInfo[] {
    return [...this.connections.values()].flatMap(c => c.resources)
  }

  listPrompts(): McpPromptInfo[] {
    return [...this.connections.values()].flatMap(c => c.prompts)
  }

  async readResource(serverId: string, uri: string) {
    const conn = this.connections.get(serverId)
    if (!conn || conn.status !== 'connected') fail('E_NOT_FOUND', `MCP 服务未连接：${serverId}`)
    const out = await conn!.rpcCall('resources/read', {uri}, 20000)
    const contents = Array.isArray(out?.contents) ? out.contents : []
    return {
      serverId,
      uri,
      contents: contents.map((item: any) => ({
        uri: item?.uri || uri,
        mimeType: item?.mimeType || '',
        text: item?.text ? truncate(String(item.text), 24000) : '',
      })),
    }
  }

  async getPrompt(serverId: string, name: string, args: Record<string, string> = {}) {
    const conn = this.connections.get(serverId)
    if (!conn || conn.status !== 'connected') fail('E_NOT_FOUND', `MCP 服务未连接：${serverId}`)
    const out = await conn!.rpcCall('prompts/get', {name, arguments: args}, 20000)
    const messages = Array.isArray(out?.messages) ? out.messages : []
    const text = messages.map((m: any) => {
      const c = m?.content
      if (typeof c === 'string') return c
      if (c?.type === 'text') return String(c.text || '')
      return JSON.stringify(c)
    }).filter(Boolean).join('\n\n')
    return {serverId, name, description: String(out?.description || ''), text, messages}
  }

  private async resolveSecrets(cfg: McpServerConfig): Promise<{env: Record<string, string>, headers: Record<string, string>}> {
    const env: Record<string, string> = {...(cfg.env || {})}
    const headers: Record<string, string> = {...(cfg.headers || {})}
    for (const sk of cfg.secretKeys || []) {
      const idx = sk.indexOf(':')
      if (idx <= 0) continue
      const scope = sk.slice(0, idx) as 'env' | 'headers'
      const key = sk.slice(idx + 1)
      const val = await this.ctx.host.credential(credKey(cfg.id, scope, key))
      if (val) {
        if (scope === 'env') env[key] = val
        else if (scope === 'headers') headers[key] = val
      }
    }
    return {env, headers}
  }

  private async clearSecrets(cfg: McpServerConfig) {
    for (const sk of cfg.secretKeys || []) {
      const idx = sk.indexOf(':')
      if (idx <= 0) continue
      const scope = sk.slice(0, idx) as 'env' | 'headers'
      const key = sk.slice(idx + 1)
      await this.ctx.host.setCredential(credKey(cfg.id, scope, key), null).catch(() => {})
    }
  }

  async saveServer(input: Partial<McpServerConfig> & {name?: string}) {
    const preset: McpPresetId | undefined = input.preset === 'feishu' || input.preset === 'qq-mail' ? input.preset : undefined
    const presetMeta = preset ? MCP_PRESETS.find(p => p.id === preset) : undefined
    const name = String(input.name || presetMeta?.name || '').trim()
    const rawTransport = input.transport === 'sse' ? 'sse' : input.transport === 'http' ? 'http' : (input.transport === 'stdio' ? 'stdio' : undefined)
    const transport: 'stdio' | 'http' | 'sse' = preset
      ? 'stdio'
      : (rawTransport || (!input.command && input.url ? 'http' : 'stdio'))
    const command = preset ? 'node' : String(input.command || '').trim()
    const url = String(input.url || '').trim()
    if (!name) fail('E_INVALID', '请填写 MCP 服务名称')
    if (!preset && transport === 'stdio' && !command) fail('E_INVALID', '请填写本地 MCP 启动命令')
    if (transport === 'http' || transport === 'sse') {
      if (!url) fail('E_INVALID', '请填写远程 MCP 服务 URL')
      let parsed: URL
      try { parsed = new URL(url) } catch { fail('E_INVALID', '无效的 MCP 服务 URL') }
      if (!/^https?:$/.test(parsed!.protocol)) fail('E_INVALID', 'MCP URL 只支持 http / https')
    }
    const id = String(
      input.id ||
      preset ||
      name.toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-|-$/g, '') ||
      'mcp-' + Date.now(),
    ).slice(0, 40)

    let savedEntry!: McpServerConfig
    await this.lock.run('mcp', async () => {
      const servers = await this.readConfig()
      const prev = servers.find(x => x.id === id)
      const secretKeys = new Set<string>()
      const cleanEnv: Record<string, string> = {}
      const cleanHeaders: Record<string, string> = {}

      const processMap = async (
        scope: 'env' | 'headers',
        incoming: Record<string, string> | undefined,
        target: Record<string, string>,
      ) => {
        if (!incoming || typeof incoming !== 'object') {
          // Keep previous secret keys if caller omitted the map
          for (const sk of prev?.secretKeys || []) {
            if (sk.startsWith(`${scope}:`)) secretKeys.add(sk)
          }
          const prevMap = scope === 'env' ? prev?.env : prev?.headers
          if (prevMap) Object.assign(target, prevMap)
          return
        }
        const prevSecretSet = new Set((prev?.secretKeys || []).filter(k => k.startsWith(`${scope}:`)))
        for (const [rawKey, rawVal] of Object.entries(incoming)) {
          const k = String(rawKey || '').trim()
          if (!k) continue
          const v = String(rawVal ?? '')
          const sk = `${scope}:${k}`
          if (isSecretKey(k)) {
            if (v === KEEP_SECRET || (v === '' && prevSecretSet.has(sk))) {
              secretKeys.add(sk)
              prevSecretSet.delete(sk)
            } else if (v !== '') {
              await this.ctx.host.setCredential(credKey(id, scope, k), v)
              secretKeys.add(sk)
              prevSecretSet.delete(sk)
            } else {
              await this.ctx.host.setCredential(credKey(id, scope, k), null).catch(() => {})
              prevSecretSet.delete(sk)
            }
          } else {
            target[k] = v
          }
        }
        // Remove secrets that were dropped from the updated map
        for (const removedSk of prevSecretSet) {
          const rk = removedSk.slice(scope.length + 1)
          await this.ctx.host.setCredential(credKey(id, scope, rk), null).catch(() => {})
        }
      }

      if (transport === 'stdio') {
        await processMap('env', input.env, cleanEnv)
      } else {
        await processMap('headers', input.headers, cleanHeaders)
      }

      savedEntry = {
        id,
        name,
        ...(preset ? {preset} : {}),
        transport,
        ...(transport === 'stdio'
          ? {
              command,
              args: preset ? [] : (Array.isArray(input.args) ? input.args.map(String) : []),
              env: cleanEnv,
            }
          : {
              url,
              headers: cleanHeaders,
            }),
        ...(secretKeys.size ? {secretKeys: [...secretKeys].sort()} : {}),
        enabled: input.enabled !== false,
      }
      const idx = servers.findIndex(x => x.id === id)
      if (idx >= 0) servers[idx] = savedEntry
      else servers.push(savedEntry)
      await writeJSON(this.configFile, {schema: 1, servers})
    })

    // Per-server hot-reload without disturbing other connected MCP servers
    this.closeOne(savedEntry.id)
    if (savedEntry.enabled) {
      await this.connectServer(savedEntry).catch(() => {})
    }
    return this.emitChanged()
  }

  async reconnectServer(id: string) {
    const servers = await this.readConfig()
    const srv = servers.find(s => s.id === id)
    if (!srv) fail('E_NOT_FOUND', `找不到 MCP 服务：${id}`)
    this.closeOne(id)
    if (srv!.enabled) {
      await this.connectServer(srv!).catch(() => {})
    }
    return this.emitChanged()
  }

  async importJson(rawJson: string) {
    let parsed: any
    try {
      parsed = JSON.parse(String(rawJson || '').trim())
    } catch (e: any) {
      fail('E_INVALID', `JSON 格式无效：${e?.message || e}`)
    }
    const map = parsed?.mcpServers && typeof parsed.mcpServers === 'object' ? parsed.mcpServers : parsed
    if (!map || typeof map !== 'object' || Array.isArray(map)) {
      fail('E_INVALID', '请粘贴包含 mcpServers 对象的标准 JSON 配置')
    }
    const imported: string[] = []
    for (const [name, cfg] of Object.entries(map as Record<string, any>)) {
      if (!cfg || typeof cfg !== 'object') continue
      const id = name.toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || ('mcp-' + Date.now())
      const transport = cfg.type === 'sse' || cfg.transport === 'sse'
        ? 'sse'
        : (cfg.url ? 'http' : 'stdio')
      await this.saveServer({
        id,
        name,
        transport,
        ...(transport === 'stdio'
          ? {command: String(cfg.command || ''), args: Array.isArray(cfg.args) ? cfg.args.map(String) : [], env: cfg.env || {}}
          : {url: String(cfg.url || ''), headers: cfg.headers || {}}),
        enabled: cfg.disabled === true ? false : (cfg.enabled !== false),
      })
      imported.push(name)
    }
    if (!imported.length) fail('E_INVALID', '未在 JSON 中找到有效的 MCP 服务定义')
    return {imported, servers: await this.list()}
  }

  async removeServer(id: string) {
    this.closeOne(id)
    await this.lock.run('mcp', async () => {
      const servers = await this.readConfig()
      const hit = servers.find(s => s.id === id)
      if (hit) await this.clearSecrets(hit)
      await writeJSON(this.configFile, {schema: 1, servers: servers.filter(s => s.id !== id)})
    })
    return this.emitChanged()
  }

  async reload() {
    this.closeAll()
    const servers = await this.readConfig()
    for (const srv of servers) {
      if (!srv.enabled) continue
      await this.connectServer(srv).catch(() => {})
    }
    return this.emitChanged()
  }

  private createStdioConnection(cfg: McpServerConfig, resolvedEnv: Record<string, string>): LiveMcpConnection {
    let command = cfg.command!
    let args = cfg.args || []
    if (cfg.preset) {
      command = process.execPath
      args = [resolveBuiltinMcpScript(cfg.preset)]
    } else if (command === 'node') {
      command = process.execPath
    }
    const child = spawn(command, args, {
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
      env: this.ctx.sandbox.scrubEnv(resolvedEnv),
    })
    let seq = 0
    const pending = new Map<number, {resolve: (v: any) => void, reject: (e: any) => void, timer: NodeJS.Timeout}>()
    const conn: LiveMcpConnection = {
      config: cfg,
      transport: 'stdio',
      child,
      stderrTail: '',
      tools: [],
      toolsDetailed: [],
      resources: [],
      prompts: [],
      fiber: null,
      status: 'connected',
      rpcCall: (method, params = {}, timeoutMs = 15000) => new Promise<any>((resolve, reject) => {
        if (!child.stdin.writable) return reject(new Error(formatErrorWithStderr('MCP stdin 不可写', conn.stderrTail)))
        const id = ++seq
        const timer = setTimeout(() => {
          pending.delete(id)
          reject(new Error(formatErrorWithStderr(`MCP ${method} 超时`, conn.stderrTail)))
        }, timeoutMs)
        pending.set(id, {resolve, reject, timer})
        child.stdin.write(JSON.stringify({jsonrpc: '2.0', id, method, params}) + '\n')
      }),
      notify: async (method, params = {}) => {
        if (child.stdin.writable) {
          child.stdin.write(JSON.stringify({jsonrpc: '2.0', method, params}) + '\n')
        }
      },
      close: () => {
        for (const [, p] of pending) {
          clearTimeout(p.timer)
          p.reject(new Error('MCP 服务已断开'))
        }
        pending.clear()
        try { child.kill('SIGTERM') } catch {}
      },
    }

    // Drain stderr continuously so child processes never deadlock on full pipe buffers
    child.stdin.on('error', () => {})
    child.stderr.on('data', chunk => {
      appendStderr(conn, chunk.toString('utf8'))
    })

    const rl = createInterface({input: child.stdout})
    rl.on('line', line => {
      const trimmed = line.trim()
      if (!trimmed.startsWith('{')) return
      let msg: any
      try { msg = JSON.parse(trimmed) } catch { return }
      if (typeof msg.id === 'number' && pending.has(msg.id)) {
        const p = pending.get(msg.id)!
        pending.delete(msg.id)
        clearTimeout(p.timer)
        if (msg.error) p.reject(new Error(msg.error.message || 'MCP error'))
        else p.resolve(msg.result)
      }
    })
    child.on('error', err => {
      conn.status = 'error'
      conn.error = formatErrorWithStderr(err.message, conn.stderrTail)
    })
    child.on('exit', code => {
      const msg = formatErrorWithStderr(conn.error || `MCP 进程已退出（code=${code ?? 'unknown'}）`, conn.stderrTail)
      for (const [, p] of pending) {
        clearTimeout(p.timer)
        p.reject(new Error(msg))
      }
      pending.clear()
      if (this.connections.get(cfg.id) === conn) {
        conn.status = 'error'
        conn.error = msg
      }
    })
    return conn
  }

  private createHttpConnection(cfg: McpServerConfig, resolvedHeaders: Record<string, string>): LiveMcpConnection {
    let seq = 0
    const controller = new AbortController()
    const doPost = async (method: string, params: any, id: number | null, timeoutMs: number) => {
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(timeoutMs)])
      const resp = await fetch(cfg.url!, {
        method: 'POST',
        signal,
        headers: {
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
          ...(conn.sessionId ? {'mcp-session-id': conn.sessionId} : {}),
          ...resolvedHeaders,
        },
        body: JSON.stringify(id === null ? {jsonrpc: '2.0', method, params} : {jsonrpc: '2.0', id, method, params}),
      })
      const sid = resp.headers.get('mcp-session-id')
      if (sid) conn.sessionId = sid
      return resp
    }

    const conn: LiveMcpConnection = {
      config: cfg,
      transport: 'http',
      stderrTail: '',
      tools: [],
      toolsDetailed: [],
      resources: [],
      prompts: [],
      fiber: null,
      status: 'connected',
      rpcCall: async (method, params = {}, timeoutMs = 20000) => {
        const id = ++seq
        let resp = await doPost(method, params, id, timeoutMs)
        // Session expired on Streamable HTTP -> clear sessionId, re-initialize and retry once
        if (resp.status === 404 && conn.sessionId && method !== 'initialize') {
          conn.sessionId = undefined
          const reInit = await doPost('initialize', {
            protocolVersion: '2025-03-26',
            capabilities: {},
            clientInfo: {name: 'noeflare-hearth', version: this.version},
          }, ++seq, 10000)
          if (reInit.ok) {
            await doPost('notifications/initialized', {}, null, 6000).catch(() => {})
            resp = await doPost(method, params, id, timeoutMs)
          }
        }
        if (!resp.ok) {
          const detail = (await resp.text().catch(() => '')).slice(0, 200)
          const err: any = new Error(`HTTP ${resp.status}${detail ? ': ' + detail : ''}`)
          err.status = resp.status
          throw err
        }
        const msg = await readMcpHttpResponse(resp, id)
        if (!msg) return null
        if (msg.error) throw new Error(msg.error.message || 'MCP HTTP error')
        return msg.result
      },
      notify: async (method, params = {}) => {
        await doPost(method, params, null, 6000).catch(() => {})
      },
      close: () => { controller.abort() },
    }
    return conn
  }

  /** Legacy HTTP+SSE transport (`GET` SSE stream yielding `endpoint` event + `POST` requests). */
  private createSseConnection(cfg: McpServerConfig, resolvedHeaders: Record<string, string>): LiveMcpConnection {
    let seq = 0
    let postUrl = ''
    let endpointReadyResolve: (() => void) | null = null
    let endpointReadyReject: ((e: Error) => void) | null = null
    const endpointReady = new Promise<void>((res, rej) => {
      endpointReadyResolve = res
      endpointReadyReject = rej
    })
    const controller = new AbortController()
    const pending = new Map<number, {resolve: (v: any) => void, reject: (e: any) => void, timer: NodeJS.Timeout}>()

    const startStream = async () => {
      try {
        const resp = await fetch(cfg.url!, {
          method: 'GET',
          signal: controller.signal,
          headers: {accept: 'text/event-stream', ...resolvedHeaders},
        })
        if (!resp.ok || !resp.body) throw new Error(`SSE 连接失败：HTTP ${resp.status}`)
        const reader = resp.body.getReader()
        const decoder = new TextDecoder()
        let buf = ''
        let curEvent = 'message'
        for (;;) {
          const {value, done} = await reader.read()
          if (done) break
          buf += decoder.decode(value, {stream: true})
          let nl: number
          while ((nl = buf.indexOf('\n')) >= 0) {
            const line = buf.slice(0, nl).trimEnd()
            buf = buf.slice(nl + 1)
            if (!line) { curEvent = 'message'; continue }
            if (line.startsWith('event:')) { curEvent = line.slice(6).trim(); continue }
            if (!line.startsWith('data:')) continue
            const data = line.slice(5).trim()
            if (curEvent === 'endpoint' && !postUrl) {
              postUrl = new URL(data, cfg.url!).toString()
              endpointReadyResolve?.()
              endpointReadyResolve = null
              continue
            }
            let msg: any
            try { msg = JSON.parse(data) } catch { continue }
            if (typeof msg?.id === 'number' && pending.has(msg.id)) {
              const p = pending.get(msg.id)!
              pending.delete(msg.id)
              clearTimeout(p.timer)
              if (msg.error) p.reject(new Error(msg.error.message || 'MCP SSE error'))
              else p.resolve(msg.result)
            }
          }
        }
      } catch (e: any) {
        endpointReadyReject?.(e)
        endpointReadyReject = null
        if (this.connections.get(cfg.id) === conn && !controller.signal.aborted) {
          conn.status = 'error'
          conn.error = e?.message || String(e)
        }
      }
    }

    const conn: LiveMcpConnection = {
      config: cfg,
      transport: 'sse',
      stderrTail: '',
      tools: [],
      toolsDetailed: [],
      resources: [],
      prompts: [],
      fiber: null,
      status: 'connected',
      rpcCall: async (method, params = {}, timeoutMs = 20000) => {
        await Promise.race([
          endpointReady,
          new Promise((_, rej) => setTimeout(() => rej(new Error('等待 SSE endpoint 超时')), 10000)),
        ])
        const id = ++seq
        return new Promise<any>((resolve, reject) => {
          const timer = setTimeout(() => {
            pending.delete(id)
            reject(new Error(`MCP SSE ${method} 超时`))
          }, timeoutMs)
          pending.set(id, {resolve, reject, timer})
          void fetch(postUrl, {
            method: 'POST',
            signal: AbortSignal.any([controller.signal, AbortSignal.timeout(timeoutMs)]),
            headers: {'content-type': 'application/json', ...resolvedHeaders},
            body: JSON.stringify({jsonrpc: '2.0', id, method, params}),
          }).then(r => {
            if (!r.ok) {
              const p = pending.get(id)
              if (p) {
                pending.delete(id)
                clearTimeout(p.timer)
                p.reject(new Error(`SSE POST HTTP ${r.status}`))
              }
            }
          }).catch(err => {
            const p = pending.get(id)
            if (p) {
              pending.delete(id)
              clearTimeout(p.timer)
              p.reject(err)
            }
          })
        })
      },
      notify: async (method, params = {}) => {
        if (!postUrl) return
        await fetch(postUrl, {
          method: 'POST',
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(6000)]),
          headers: {'content-type': 'application/json', ...resolvedHeaders},
          body: JSON.stringify({jsonrpc: '2.0', method, params}),
        }).catch(() => {})
      },
      close: () => {
        for (const [, p] of pending) {
          clearTimeout(p.timer)
          p.reject(new Error('MCP SSE 已断开'))
        }
        pending.clear()
        controller.abort()
      },
    }
    void startStream()
    return conn
  }

  private async connectServer(cfg: McpServerConfig) {
    const resolved = await this.resolveSecrets(cfg)
    const transport = extractTransport(cfg)
    let conn = transport === 'sse'
      ? this.createSseConnection(cfg, resolved.headers)
      : transport === 'http'
        ? this.createHttpConnection(cfg, resolved.headers)
        : this.createStdioConnection(cfg, resolved.env)
    this.connections.set(cfg.id, conn)

    try {
      let initRes: any = null
      try {
        initRes = await conn.rpcCall('initialize', {
          protocolVersion: '2025-03-26',
          capabilities: {},
          clientInfo: {name: 'noeflare-hearth', version: this.version},
        }, 12000)
      } catch (initErr: any) {
        // Automatic fallback from Streamable HTTP -> legacy HTTP+SSE on 405 Method Not Allowed
        if (transport === 'http' && initErr?.status === 405) {
          conn.close()
          conn = this.createSseConnection(cfg, resolved.headers)
          this.connections.set(cfg.id, conn)
          initRes = await conn.rpcCall('initialize', {
            protocolVersion: '2025-03-26',
            capabilities: {},
            clientInfo: {name: 'noeflare-hearth', version: this.version},
          }, 12000)
        } else {
          throw initErr
        }
      }
      await conn.notify('notifications/initialized', {})

      const caps = initRes?.capabilities || {}
      const listRes = await conn.rpcCall('tools/list', {}, 12000).catch(() => ({tools: []}))
      const remoteTools = Array.isArray(listRes?.tools) ? listRes.tools : []

      if (caps.resources) {
        const resList = await conn.rpcCall('resources/list', {}, 8000).catch(() => null)
        if (Array.isArray(resList?.resources)) {
          conn.resources = resList.resources.filter((r: any) => r?.uri).map((r: any) => ({
            serverId: cfg.id,
            serverName: cfg.name,
            uri: String(r.uri),
            name: String(r.name || r.uri),
            description: r.description ? String(r.description) : undefined,
            mimeType: r.mimeType ? String(r.mimeType) : undefined,
          }))
        }
      }
      if (caps.prompts) {
        const promptList = await conn.rpcCall('prompts/list', {}, 8000).catch(() => null)
        if (Array.isArray(promptList?.prompts)) {
          conn.prompts = promptList.prompts.filter((p: any) => p?.name).map((p: any) => ({
            serverId: cfg.id,
            serverName: cfg.name,
            name: String(p.name),
            description: p.description ? String(p.description) : undefined,
            arguments: Array.isArray(p.arguments) ? p.arguments : undefined,
          }))
        }
      }

      const self = this
      if (remoteTools.length || conn.resources.length) {
        const safeSrvId = cfg.id.replace(/[^a-zA-Z0-9_]/g, '_')
        const fiber = await this.ctx.plugin({
          name: `mcp:${cfg.id}`,
          inject: ['tools'],
          apply(subCtx: Context) {
            for (const rt of remoteTools) {
              if (!rt?.name) continue
              const safeToolName = `mcp.${safeSrvId}.${String(rt.name).replace(/[^a-zA-Z0-9_]/g, '_')}`
              const isReadOnly = rt.annotations?.readOnlyHint === true
              subCtx.tools.register({
                name: safeToolName,
                plugin: `mcp:${cfg.id}`,
                risk: isReadOnly ? 'read' : 'write',
                description: `[MCP · ${cfg.name}] ${rt.description || rt.name}`,
                parameters: rt.inputSchema?.type === 'object' ? rt.inputSchema : {type: 'object', properties: {}},
                timeoutMs: 45000,
                async run(args) {
                  const out = await conn.rpcCall('tools/call', {name: rt.name, arguments: args || {}}, 40000)
                  const parts = Array.isArray(out?.content) ? out.content : []
                  const images: {dataUrl: string, name?: string}[] = []
                  const textParts: string[] = []
                  for (const p of parts) {
                    if (p?.type === 'image' && typeof p?.data === 'string' && p.data.length > 0) {
                      const mime = String(p.mimeType || 'image/png')
                      images.push({dataUrl: `data:${mime};base64,${p.data}`, name: `${rt.name}.png`})
                    } else if (p?.type === 'text' && typeof p?.text === 'string') {
                      textParts.push(p.text)
                    } else if (p?.type === 'resource' && p.resource?.text) {
                      textParts.push(String(p.resource.text))
                    } else if (p?.text) {
                      textParts.push(String(p.text))
                    } else {
                      textParts.push(JSON.stringify(p))
                    }
                  }
                  const text = textParts.join('\n')
                  const payload: any = {
                    ok: !out?.isError,
                    content: truncate(text || (images.length ? `已返回 ${images.length} 张图片` : JSON.stringify(out)), 24000),
                  }
                  if (images.length) payload.__toolImages = images
                  return payload
                },
                summarize: () => `调用 MCP (${cfg.name}) · ${rt.name}`,
              })
              conn.tools.push(safeToolName)
              conn.toolsDetailed.push({
                name: safeToolName,
                rawName: String(rt.name),
                description: String(rt.description || ''),
                readOnly: isReadOnly,
              })
            }
            if (conn.resources.length) {
              const resToolName = `mcp.${safeSrvId}.resource_read`
              subCtx.tools.register({
                name: resToolName,
                plugin: `mcp:${cfg.id}`,
                risk: 'read',
                description: `[MCP · ${cfg.name}] 读取该服务暴露的资源内容（Resources）。`,
                parameters: {
                  type: 'object',
                  required: ['uri'],
                  properties: {uri: {type: 'string', maxLength: 1000}},
                },
                timeoutMs: 25000,
                async run(args) {
                  return self.readResource(cfg.id, String(args.uri))
                },
                summarize: a => `读取 MCP 资源 (${cfg.name}) · ${truncate(String(a.uri || ''), 36)}`,
              })
              conn.tools.push(resToolName)
              conn.toolsDetailed.push({
                name: resToolName,
                rawName: 'resource_read',
                description: '读取 MCP Resources 内容',
                readOnly: true,
              })
            }
          },
        })
        conn.fiber = fiber
      }
    } catch (e: any) {
      conn.status = 'error'
      conn.error = formatErrorWithStderr(e?.message || String(e), conn.stderrTail)
    }
  }
}

/**
 * Cordis Module: Continuable Specialist Sub-agents (`subagent.research`),
 * Multi-Transport MCP Hub RPCs, and lightweight out-of-tree extension loader (`ext.*`).
 */
export const subagentMcpPlugin = {
  name: 'plugin-subagent-mcp',
  inject: ['rpc', 'tools', 'agent', 'mcp', 'extensions', 'settings'],
  apply(ctx: Context) {
    const m = (name: string, handler: (p: any) => any, description?: string) =>
      ctx.rpc.method(name, handler, {description, plugin: 'plugin-subagent-mcp'})

    m('subagent.roles', async () => {
      const settings = await ctx.settings.get()
      const routes = settings.subagentRoutes || {}
      return SUBAGENT_ROLE_LIST.map(r => ({
        id: r.id,
        name: r.name,
        description: r.description,
        permissionBadge: r.permissionBadge,
        allowedToolsSummary: r.allowedToolsSummary,
        route: routes[r.id] || null,
      }))
    }, '列出 4 个内置专职子智能体角色、权限锁与独立模型路由')

    m('mcp.list', () => ctx.mcp.list(), '列出已配置的 MCP 扩展插件服务（脱敏，支持 builtin / stdio / http / sse）')
    m('mcp.presets', () => ctx.mcp.presets(), '列出内置开箱即用 MCP 连接器预设（飞书、QQ 邮箱）')
    m('mcp.save', p => ctx.mcp.saveServer(p || {}), '添加或更新 MCP 扩展服务（敏感字段自动存入系统钥匙串）')
    m('mcp.reconnect', p => {
      if (!p?.id) fail('E_INVALID', '缺少 MCP 服务 id')
      return ctx.mcp.reconnectServer(String(p.id))
    }, '单独重连指定 MCP 扩展服务')
    m('mcp.importJson', p => ctx.mcp.importJson(String(p?.json || '')), '导入标准 mcpServers JSON 配置')
    m('mcp.remove', p => {
      if (!p?.id) fail('E_INVALID', '缺少 MCP 服务 id')
      return ctx.mcp.removeServer(String(p.id))
    }, '移除 MCP 扩展服务并清除其钥匙串密钥')
    m('mcp.reload', () => ctx.mcp.reload(), '热重载全部 MCP 扩展工具与资源')
    m('mcp.resources', () => ctx.mcp.listResources(), '列出已连接 MCP 服务暴露的资源清单')
    m('mcp.readResource', p => {
      if (!p?.serverId || !p?.uri) fail('E_INVALID', '缺少 serverId 或 uri')
      return ctx.mcp.readResource(String(p.serverId), String(p.uri))
    }, '读取指定 MCP 服务资源内容')
    m('mcp.prompts', () => ctx.mcp.listPrompts(), '列出已连接 MCP 服务暴露的提示词模板')
    m('mcp.getPrompt', p => {
      if (!p?.serverId || !p?.name) fail('E_INVALID', '缺少 serverId 或 name')
      return ctx.mcp.getPrompt(String(p.serverId), String(p.name), p.arguments || {})
    }, '读取并展开指定 MCP 提示词模板')

    m('ext.list', () => ctx.extensions.list(), '列出外部动态 Cordis 插件（plugins/*.mjs）')
    m('ext.toggle', p => ctx.extensions.toggle(String(p?.id || ''), p?.enabled !== false), '启用或停用外部动态插件')
    m('ext.reload', () => ctx.extensions.reload(), '热重载外部动态插件目录')

    ctx.tools.register({
      name: 'subagent.research',
      plugin: 'plugin-subagent-mcp',
      risk: 'read',
      description: '启动或继续一个拥有独立上下文窗口与硬编码权限锁的「专职子智能体」，支持单路或同一轮并行派发多个子智能体：\n- researcher（调研与采集）：跨网检索、语料挖掘、动态网页抓包与 /tmp 沙箱数据清洗，严禁改动文稿。\n- logic-critic（逻辑与引文核查）：严格只读核验 [@q-…] 原话、事实数据与逻辑漏洞，严禁代写正文。\n- creator（多形态衍生与视觉）：基于母本调用 work_derive 衍生口播/图文/短帖子页、产出 /tmp 视觉 SVG/HTML 素材及调用 MCP 工具，严禁篡改母本与发布。\n- publisher（多平台界面分发）：读取定稿、适配平台规范并通过跨选题串行队列填入各平台编辑器草稿，严禁自动点击发布。\n传入返回的 subagentId 可在原上下文中多轮追问。',
      parameters: {
        type: 'object',
        required: ['task'],
        properties: {
          task: {type: 'string', maxLength: 800, description: '要委派或继续追问的具体任务'},
          focus: {type: 'string', maxLength: 400, description: '可选：重点核实的细节、目标平台/衍生形态或输出格式'},
          role: {type: 'string', maxLength: 64, description: '专职角色：researcher（调研与采集，默认）、logic-critic（逻辑与引文核查）、creator（多形态衍生与视觉）、publisher（多平台界面分发）'},
          subagentId: {type: 'string', maxLength: 64, description: '可选：传入上次返回的 subagentId，在原上下文中继续追问'},
          maxSteps: {type: 'integer', minimum: 2, maximum: 24, description: '子智能体最大执行轮数，默认 12'},
        },
      },
      timeoutMs: 180000,
      async run(args, t) {
        const res = await ctx.agent.runSubagent({
          spaceId: t.spaceId,
          workId: t.workId,
          task: args.task,
          focus: args.focus,
          role: args.role,
          subagentId: args.subagentId,
          parentRunId: t.runId || undefined,
          parentSessionId: t.sessionId || undefined,
          parentPolicy: t.policy,
          maxSteps: args.maxSteps || 12,
          signal: t.signal,
        })
        return {
          subagentId: res.subagentId,
          role: res.role,
          roleName: res.roleName,
          report: res.report,
          steps: res.steps,
          toolsUsed: res.toolsUsed,
          scratchDir: res.scratchDir,
          artifacts: res.artifacts,
        }
      },
      summarize: (a, r) => r
        ? `${a.subagentId ? '续聊' : '派发'}[${r.roleName || r.role}]（${r.steps} 轮 · ${r.artifacts?.length ? `${r.artifacts.length} 项产物` : `${r.toolsUsed.length} 类工具`}）：${truncate(a.task, 24)}`
        : `派发专职子智能体：${truncate(a.task, 28)}`,
    })
  },
}
