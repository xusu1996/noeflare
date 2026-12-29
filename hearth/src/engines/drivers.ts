import {execFile, spawn} from 'node:child_process'
import {existsSync} from 'node:fs'
import {homedir} from 'node:os'
import {delimiter, join} from 'node:path'
import {createInterface} from 'node:readline'
import {promisify} from 'node:util'
import type {EngineId, Usage} from '../session/store.ts'
import type {ReasoningEffort} from '../core/settings.ts'

const execFileAsync = promisify(execFile)

export interface EngineInfo {
  id: EngineId
  label: string
  shortLabel: string
  description: string
  available: boolean
  builtin: boolean
  binaryPath?: string
  version?: string
  supportsResume: boolean
  supportsHostMcp: boolean
  installHint?: string
}

export interface HostMcpBridgeConfig {
  nodeBin: string
  scriptPath: string
  hostUrl: string
  hostToken: string
  spaceId: string
  sessionId: string
  partnerId: string
}

export interface ExternalTurnOptions {
  engineId: Exclude<EngineId, 'hearth-native'>
  binaryPath: string
  cwd: string
  extraDirs?: string[]
  prompt: string
  engineSessionRef?: string
  model?: string
  reasoningEffort?: ReasoningEffort
  hostMcp?: HostMcpBridgeConfig | null
  signal: AbortSignal
  onSessionRef?: (ref: string) => void
  onReasoningDelta?: (text: string) => void
  onDelta?: (text: string) => void
  onTool?: (ev: {callId: string, name: string, args?: any, status: 'started' | 'ok' | 'error', summary?: string, result?: any, error?: string}) => void
  onUsage?: (usage: Usage) => void
}

export interface ExternalTurnResult {
  text: string
  reasoning: string
  engineSessionRef?: string
  usage: Usage
  cancelled?: boolean
  tools: {callId: string, name: string, ok: boolean, summary?: string, result?: any, error?: string}[]
}

function findInPath(binName: string): string | undefined {
  const pathEnv = process.env.PATH || ''
  const exts = process.platform === 'win32' ? ['.exe', '.cmd', '.bat', ''] : ['']
  for (const dir of pathEnv.split(delimiter)) {
    if (!dir) continue
    for (const ext of exts) {
      const candidate = join(dir, binName + ext)
      if (existsSync(candidate)) return candidate
    }
  }
  return undefined
}

function resolveCandidate(candidates: (string | undefined)[]): string | undefined {
  for (const c of candidates) {
    if (c && existsSync(c)) return c
  }
  return undefined
}

async function probeVersion(binPath: string, args: string[] = ['--version']): Promise<string | undefined> {
  try {
    const {stdout, stderr} = await execFileAsync(binPath, args, {
      timeout: 2500,
      windowsHide: true,
      maxBuffer: 256 * 1024,
    })
    const raw = (stdout || stderr || '').trim()
    if (!raw) return undefined
    const first = raw.split(/\r?\n/).find(l => l.trim()) || ''
    return first.trim().slice(0, 64)
  } catch {
    return undefined
  }
}

export async function detectEngines(): Promise<EngineInfo[]> {
  const home = homedir()

  const codexPath = resolveCandidate([
    process.env.CODEX_BIN,
    join(home, '.local', 'bin', 'codex'),
    '/opt/homebrew/bin/codex',
    '/usr/local/bin/codex',
    findInPath('codex'),
  ])

  const agyPath = resolveCandidate([
    process.env.AGY_BIN,
    join(home, '.local', 'bin', 'agy'),
    '/opt/homebrew/bin/agy',
    '/usr/local/bin/agy',
    findInPath('agy'),
  ])

  const dshPath = resolveCandidate([
    process.env.DSH_BIN,
    findInPath('dsh'),
    '/Applications/DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh',
    join(home, 'Applications', 'DeepSeek Harness.app', 'Contents', 'Resources', 'runtime', 'cli', 'bin', 'dsh'),
    join(home, '.local', 'bin', 'dsh'),
  ])

  const [codexVer, agyVer, dshVer] = await Promise.all([
    codexPath ? probeVersion(codexPath, ['--version']) : Promise.resolve(undefined),
    agyPath ? probeVersion(agyPath, ['--version']).then(v => v || 'Antigravity CLI') : Promise.resolve(undefined),
    dshPath ? probeVersion(dshPath, ['--version']) : Promise.resolve(undefined),
  ])

  return [
    {
      id: 'hearth-native',
      label: 'Hearth 内置引擎',
      shortLabel: 'Hearth',
      description: 'Susie 零依赖内置多步引擎，直连 Magpie / DeepSeek / Gemini / 自定义模型通道，开箱即用。',
      available: true,
      builtin: true,
      version: 'Cordis 4.2',
      supportsResume: true,
      supportsHostMcp: true,
    },
    {
      id: 'codex',
      label: 'Codex 执行引擎',
      shortLabel: 'Codex',
      description: '复用本机 OpenAI Codex CLI 沙箱与订阅配额，并通过宿主 MCP 桥接 Susie 语料与创作工作台。',
      available: Boolean(codexPath),
      builtin: false,
      binaryPath: codexPath,
      version: codexVer,
      supportsResume: true,
      supportsHostMcp: true,
      installHint: '请先安装 OpenAI Codex CLI 并完成 `codex login` 登录',
    },
    {
      id: 'antigravity',
      label: 'Antigravity 执行引擎',
      shortLabel: 'Antigravity',
      description: '复用本机 Antigravity (`agy`) 通用代理引擎、流式会话续接与多目录挂载能力。',
      available: Boolean(agyPath),
      builtin: false,
      binaryPath: agyPath,
      version: agyVer,
      supportsResume: true,
      supportsHostMcp: true,
      installHint: '请安装 Antigravity CLI (`agy`) 并完成 `agy login` 登录',
    },
    {
      id: 'deepseek-harness',
      label: 'DeepSeek Harness 引擎',
      shortLabel: 'DeepSeek Harness',
      description: '复用本机 DeepSeek Harness (`dsh`) headless JSON 流式运行时与会话持久化能力。',
      available: Boolean(dshPath),
      builtin: false,
      binaryPath: dshPath,
      version: dshVer,
      supportsResume: true,
      supportsHostMcp: true,
      installHint: '请安装 DeepSeek Harness 应用或将 `dsh` 加入 PATH',
    },
  ]
}

function tomlString(v: string): string {
  return JSON.stringify(String(v ?? ''))
}

function buildCodexArgs(opts: ExternalTurnOptions): string[] {
  const args: string[] = ['exec']
  if (opts.engineSessionRef) {
    args.push('resume', opts.engineSessionRef, '--json', '--skip-git-repo-check')
    if (opts.model) args.push('-m', opts.model)
    if (opts.reasoningEffort && opts.reasoningEffort !== 'off') {
      args.push('--effort', opts.reasoningEffort)
    }
    args.push('-')
    return args
  }

  args.push('--json', '--skip-git-repo-check', '-s', 'workspace-write', '-C', opts.cwd)
  for (const dir of opts.extraDirs || []) {
    if (dir && dir !== opts.cwd) args.push('--add-dir', dir)
  }
  if (opts.model) args.push('-m', opts.model)
  if (opts.reasoningEffort && opts.reasoningEffort !== 'off') {
    args.push('--effort', opts.reasoningEffort)
  }
  if (opts.hostMcp && existsSync(opts.hostMcp.scriptPath)) {
    const hm = opts.hostMcp
    const envPairs = [
      `SUSIE_HOST_URL=${tomlString(hm.hostUrl)}`,
      `SUSIE_HOST_TOKEN=${tomlString(hm.hostToken)}`,
      `SUSIE_SPACE_ID=${tomlString(hm.spaceId)}`,
      `SUSIE_SESSION_ID=${tomlString(hm.sessionId)}`,
      `SUSIE_PARTNER_ID=${tomlString(hm.partnerId)}`,
    ].join(', ')
    args.push(
      '-c',
      `mcp_servers.susie_host={command=${tomlString(hm.nodeBin)}, args=[${tomlString(hm.scriptPath)}], env={${envPairs}}}`,
    )
  }
  args.push('-')
  return args
}

function buildAgyArgs(opts: ExternalTurnOptions): string[] {
  const args: string[] = ['--print', '--output-format', 'stream-json']
  if (opts.engineSessionRef) args.push('--resume', opts.engineSessionRef)
  if (opts.model) args.push('--model', opts.model)
  if (opts.reasoningEffort && opts.reasoningEffort !== 'off') {
    args.push('--effort', opts.reasoningEffort)
  }
  for (const dir of opts.extraDirs || []) {
    if (dir && dir !== opts.cwd) args.push('--add-dir', dir)
  }
  args.push(opts.prompt)
  return args
}

function buildDshArgs(opts: ExternalTurnOptions): string[] {
  const args: string[] = [
    '--profile',
    'headless',
    '--json',
    '--permission-mode',
    'workspace-write',
    '--approval-policy',
    'never',
  ]
  if (opts.engineSessionRef) args.push('--session-id', opts.engineSessionRef)
  for (const dir of opts.extraDirs || []) {
    if (dir && dir !== opts.cwd) args.push('--add-dir', dir)
  }
  args.push('-')
  return args
}

function extractTextField(obj: any): string {
  if (!obj) return ''
  if (typeof obj === 'string') return obj
  if (typeof obj.text === 'string') return obj.text
  if (typeof obj.delta === 'string') return obj.delta
  if (typeof obj.content === 'string') return obj.content
  if (Array.isArray(obj.content)) {
    return obj.content
      .map((part: any) => (typeof part === 'string' ? part : typeof part?.text === 'string' ? part.text : ''))
      .filter(Boolean)
      .join('')
  }
  return ''
}

export async function runExternalEngineTurn(opts: ExternalTurnOptions): Promise<ExternalTurnResult> {
  const args = opts.engineId === 'codex'
    ? buildCodexArgs(opts)
    : opts.engineId === 'antigravity'
      ? buildAgyArgs(opts)
      : buildDshArgs(opts)

  const env: NodeJS.ProcessEnv = {
    ...process.env,
    LANG: process.env.LANG || 'zh_CN.UTF-8',
    ...(opts.hostMcp ? {
      SUSIE_HOST_URL: opts.hostMcp.hostUrl,
      SUSIE_HOST_TOKEN: opts.hostMcp.hostToken,
      SUSIE_SPACE_ID: opts.hostMcp.spaceId,
      SUSIE_SESSION_ID: opts.hostMcp.sessionId,
      SUSIE_PARTNER_ID: opts.hostMcp.partnerId,
    } : {}),
  }

  const useStdinPrompt = opts.engineId === 'codex' || opts.engineId === 'deepseek-harness'
  const child = spawn(opts.binaryPath, args, {
    cwd: opts.cwd,
    env,
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: true,
  })

  if (useStdinPrompt) {
    child.stdin.write(opts.prompt)
  }
  child.stdin.end()

  let engineSessionRef = opts.engineSessionRef
  let streamedText = ''
  let lastFinalText = ''
  let reasoning = ''
  let stderrTail = ''
  let usage: Usage = {promptTokens: 0, completionTokens: 0, totalTokens: 0}
  const tools: ExternalTurnResult['tools'] = []
  let toolSeq = 0

  const recordSessionRef = (candidate: unknown) => {
    const clean = typeof candidate === 'string' ? candidate.trim() : ''
    if (!clean || clean === engineSessionRef) return
    engineSessionRef = clean
    opts.onSessionRef?.(clean)
  }

  const emitDelta = (chunk: string) => {
    if (!chunk) return
    streamedText += chunk
    opts.onDelta?.(chunk)
  }

  const emitReasoning = (chunk: string) => {
    if (!chunk) return
    reasoning += chunk
    opts.onReasoningDelta?.(chunk)
  }

  const recordUsage = (u: any) => {
    if (!u || typeof u !== 'object') return
    const pt = Number(u.input_tokens ?? u.prompt_tokens ?? u.promptTokens ?? 0) || 0
    const ct = Number(u.output_tokens ?? u.completion_tokens ?? u.completionTokens ?? 0) || 0
    const tt = Number(u.total_tokens ?? u.totalTokens ?? (pt + ct)) || 0
    const cached = Number(u.cached_input_tokens ?? u.cached_tokens ?? u.cachedTokens ?? 0) || 0
    if (pt || ct || tt) {
      usage = {
        promptTokens: Math.max(usage.promptTokens, pt),
        completionTokens: Math.max(usage.completionTokens, ct),
        totalTokens: Math.max(usage.totalTokens, tt),
        ...(cached ? {cachedTokens: cached} : {}),
      }
      opts.onUsage?.(usage)
    }
  }

  const handleJsonEvent = (ev: any) => {
    if (!ev || typeof ev !== 'object') return
    const type = String(ev.type || ev.event || '').toLowerCase()

    // Session / thread ID capture across Codex, Antigravity, and DeepSeek Harness
    recordSessionRef(ev.thread_id || ev.session_id || ev.sessionId || ev.conversation_id || ev.conversationId || ev.thread?.id || ev.session?.id)
    if (ev.usage) recordUsage(ev.usage)

    // Codex JSONL events
    if (type === 'item.started' && ev.item) {
      const it = ev.item
      const itType = String(it.type || '').toLowerCase()
      if (itType === 'command_execution' || itType === 'mcp_tool_call' || itType === 'file_change' || itType === 'tool_call') {
        const callId = String(it.id || `ext_${++toolSeq}`)
        const name = String(it.tool || it.name || itType)
        const summary = it.command ? `执行命令：${String(it.command).slice(0, 80)}` : `${name}`
        opts.onTool?.({callId, name, args: it.arguments || (it.command ? {command: it.command} : undefined), status: 'started', summary})
      }
      return
    }
    if (type === 'item.completed' && ev.item) {
      const it = ev.item
      const itType = String(it.type || '').toLowerCase()
      if (itType === 'reasoning') {
        const txt = extractTextField(it)
        if (txt) emitReasoning(txt + '\n')
      } else if (itType === 'agent_message' || itType === 'assistant_message' || itType === 'message') {
        const txt = extractTextField(it)
        if (txt) {
          lastFinalText = txt
          if (!streamedText) emitDelta(txt)
        }
      } else if (itType === 'command_execution' || itType === 'mcp_tool_call' || itType === 'file_change' || itType === 'tool_call') {
        const callId = String(it.id || `ext_${++toolSeq}`)
        const name = String(it.tool || it.name || itType)
        const ok = it.status !== 'failed' && it.exit_code !== 1 && !it.error
        const summary = it.command
          ? `${name}: ${String(it.command).slice(0, 80)}`
          : (it.summary || `${name} ${ok ? '完成' : '失败'}`)
        const result = it.aggregated_output ?? it.result ?? it.changes
        const error = it.error ? String(it.error?.message || it.error) : undefined
        tools.push({callId, name, ok, summary, result, error})
        opts.onTool?.({callId, name, status: ok ? 'ok' : 'error', summary, result, error})
      }
      return
    }

    // Generic / Antigravity / DeepSeek Harness streaming NDJSON events
    if (type.includes('reasoning') || type.includes('thinking') || type === 'thought') {
      const txt = extractTextField(ev.delta ?? ev)
      if (txt) emitReasoning(txt)
      return
    }
    if (type.includes('delta') || type === 'text' || type === 'content_block_delta') {
      const txt = extractTextField(ev.delta ?? ev)
      if (txt) emitDelta(txt)
      return
    }
    if (type === 'tool_use' || type === 'tool_call' || type === 'tool.start' || type === 'tool_started') {
      const callId = String(ev.id || ev.callId || `ext_${++toolSeq}`)
      const name = String(ev.name || ev.tool || 'tool')
      opts.onTool?.({callId, name, args: ev.input || ev.args, status: 'started', summary: name})
      return
    }
    if (type === 'tool_result' || type === 'tool.end' || type === 'tool_completed') {
      const callId = String(ev.id || ev.callId || `ext_${++toolSeq}`)
      const name = String(ev.name || ev.tool || 'tool')
      const ok = ev.ok !== false && !ev.is_error && !ev.error
      const summary = ev.summary || `${name} ${ok ? '完成' : '失败'}`
      const error = ev.error ? String(ev.error?.message || ev.error) : undefined
      tools.push({callId, name, ok, summary, result: ev.output ?? ev.result, error})
      opts.onTool?.({callId, name, status: ok ? 'ok' : 'error', summary, result: ev.output ?? ev.result, error})
      return
    }
    if (type === 'assistant' || type === 'message' || type === 'result' || type === 'final' || type === 'response') {
      const txt = extractTextField(ev.message ?? ev.result ?? ev)
      if (txt) {
        lastFinalText = txt
        if (!streamedText) emitDelta(txt)
      }
      return
    }
    if (typeof ev.result === 'string' && ev.result.trim()) {
      lastFinalText = ev.result.trim()
      if (!streamedText) emitDelta(lastFinalText)
    }
  }

  let cancelled = false
  let killTimer: NodeJS.Timeout | null = null
  const onAbort = () => {
    cancelled = true
    try { child.kill('SIGTERM') } catch {}
    killTimer = setTimeout(() => {
      try { child.kill('SIGKILL') } catch {}
    }, 1500)
    killTimer.unref?.()
  }
  if (opts.signal.aborted) onAbort()
  else opts.signal.addEventListener('abort', onAbort, {once: true})

  child.stderr.on('data', chunk => {
    const s = chunk.toString('utf8')
    stderrTail = (stderrTail + s).slice(-4000)
  })

  const rl = createInterface({input: child.stdout, crlfDelay: Infinity})
  rl.on('line', line => {
    const trimmed = line.trim()
    if (!trimmed) return
    if (trimmed.startsWith('{')) {
      try {
        handleJsonEvent(JSON.parse(trimmed))
        return
      } catch {
        // fall through to plain text fallback
      }
    }
    emitDelta(line + '\n')
  })

  const exitCode = await new Promise<number | null>((resolve, reject) => {
    child.on('error', reject)
    child.on('close', code => resolve(code))
  }).finally(() => {
    opts.signal.removeEventListener('abort', onAbort)
    if (killTimer) clearTimeout(killTimer)
  })

  const finalText = (lastFinalText || streamedText).trim()
  if (cancelled) {
    return {text: finalText, reasoning, engineSessionRef, usage, cancelled: true, tools}
  }
  if (exitCode !== 0 && !finalText) {
    const briefErr = stderrTail.trim().split(/\r?\n/).slice(-6).join('\n')
    throw new Error(`执行引擎 ${opts.engineId} 异常退出（code=${exitCode}）${briefErr ? '：\n' + briefErr : ''}`)
  }

  return {text: finalText, reasoning, engineSessionRef, usage, tools}
}
