import type {Context} from 'cordis'
import {execFile} from 'node:child_process'
import {realpathSync} from 'node:fs'
import {readdir, readFile, stat} from 'node:fs/promises'
import {homedir} from 'node:os'
import {isAbsolute, join, relative, resolve} from 'node:path'
import {fail} from '../core/errors.ts'
import {truncate} from '../core/util.ts'

const fmtTime = (ms?: number) => {
  if (!ms) return ''
  return new Date(ms).toLocaleString('zh-CN', {year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false})
}

/** Strip HTML tags into readable plain text for web_fetch / web_search. */
function htmlToText(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<svg[\s\S]*?<\/svg>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|h[1-6]|tr|section|article|blockquote)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_m, n) => String.fromCharCode(Number(n)))
    .replace(/[ \t]+/g, ' ')
    .replace(/\n\s*\n\s*\n+/g, '\n\n')
    .trim()
}

/**
 * Hardened read-only diagnostic command validator:
 * - Splits across newlines (`\r`, `\n`) as well as shell operators (`&&`, `||`, `;`, `|`).
 * - Rejects subshells, command substitution, process substitution, heredocs, and file redirection.
 * - Rejects curl exfiltration flags (`-d`, `--data`, `-F`, `--upload-file`, `-T`).
 */
export function isSafeReadOnlyCommand(cmd: string, platform: NodeJS.Platform = process.platform): boolean {
  const s = cmd.trim()
  if (!s || s.length > 1000) return false
  if (/[\r\n]/.test(s)) return false
  if (platform === 'win32') {
    if (/[><`]|(\$\()|(\$\{)|(\|\s*(iex|invoke-expression|powershell|pwsh|cmd)\b)/i.test(s)) return false
    if (/\b(del|erase|rd|rmdir|remove-item|ri|move|mv|move-item|copy|cp|copy-item|ren|rename-item|reg|sc|net|netsh|schtasks|wmic|shutdown|restart-computer|stop-computer|stop-process|taskkill|powershell|pwsh|cmd|start|start-process|invoke-webrequest|iwr|irm|invoke-restmethod|invoke-expression|iex|set-content|out-file|add-content|new-item|clear-content|curl|npm\s+install|pip\s+install|winget\s+install|choco\s+install)\b/i.test(s)) {
      return false
    }
    if (/(^|\s)-(encodedcommand|enc)\b/i.test(s)) return false
    const parts = s.split(/&&|\|\||;|\|/).map(p => p.trim()).filter(Boolean)
    if (!parts.length) return false
    const winAllow = new Set([
      'dir', 'type', 'findstr', 'where', 'ipconfig', 'ping', 'nslookup', 'netstat',
      'whoami', 'hostname', 'systeminfo', 'tasklist', 'ver', 'echo',
      'get-childitem', 'gci', 'get-content', 'gc', 'get-location', 'gl', 'get-date', 'test-netconnection',
      'git', 'node', 'python', 'python3',
    ])
    for (const part of parts) {
      const tokens = part.split(/\s+/)
      const bin = (tokens[0] || '').toLowerCase()
      if (!winAllow.has(bin)) return false
      if (bin === 'git' && !['status', 'log', 'diff', 'branch', 'show', 'rev-parse'].includes((tokens[1] || '').toLowerCase())) return false
      if (bin === 'node' && tokens[1] !== '-v' && tokens[1] !== '--version') return false
      if ((bin === 'python' || bin === 'python3') && tokens[1] !== '-V' && tokens[1] !== '--version') return false
    }
    return true
  }
  const normalizedCurl = s.replace(/\b(-o|--output)\s+\/dev\/null\b/g, '')
  if (/\b(rm|rmdir|sudo|su|mv|cp|chmod|chown|kill|pkill|killall|dd|mkfs|shutdown|reboot|launchctl|osascript|open|sh|bash|zsh|python|ruby|perl|brew\s+install|npm\s+install|pip\s+install|curl\s+.*(-o\s|--output\s|-X\s*(POST|PUT|DELETE|PATCH)|-d\s|--data|-F\s|--form|-T\s|--upload-file)|tee\b|truncate\b|sed\s+-i)\b/i.test(normalizedCurl)) {
    return false
  }
  const withoutDevNull = normalizedCurl.replace(/\d*>\s*\/dev\/null/g, '').replace(/2>&1/g, '')
  if (/[><`]|(\$\()|(\$\{)/.test(withoutDevNull)) return false
  const parts = withoutDevNull.split(/&&|\|\||;|\|/).map(p => p.trim()).filter(Boolean)
  if (!parts.length) return false
  const allowFirst = new Set([
    'curl', 'ping', 'dig', 'nslookup', 'host', 'ifconfig', 'netstat', 'scutil', 'networksetup',
    'ls', 'll', 'cat', 'head', 'tail', 'wc', 'grep', 'egrep', 'fgrep', 'rg', 'find', 'stat', 'file',
    'pwd', 'date', 'uname', 'sw_vers', 'df', 'du', 'ps', 'which', 'whereis', 'echo', 'printf',
    'whoami', 'hostname', 'uptime', 'sysctl', 'node', 'python3', 'git', 'lsappinfo',
  ])
  for (const part of parts) {
    const tokens = part.split(/\s+/)
    const bin = tokens[0]
    if (!allowFirst.has(bin)) return false
    if (bin === 'git' && !['status', 'log', 'diff', 'branch', 'show', 'rev-parse'].includes(tokens[1] || '')) return false
    if (bin === 'node' && tokens[1] !== '-v' && tokens[1] !== '--version') return false
    if (bin === 'python3' && tokens[1] !== '-V' && tokens[1] !== '--version') return false
    if (bin === 'find' && /\s-(exec|execdir|delete|ok)\b/.test(part)) return false
  }
  return true
}

/** Check whether a target path resolves inside any mounted workspace root (Codex-style workspace sandbox). */
function isInsideMountedWorkspaces(ctx: Context, rawPath: string): boolean {
  const roots = ctx.spaces.mountedRoots()
  if (!roots.length) return false
  const abs = resolve(String(rawPath || '').replace(/^~(?=[\\/]|$)/, homedir()))
  let realTarget = abs
  try { realTarget = realpathSync(abs) } catch {}
  const baseName = realTarget.split(/[\\/]/).pop() || ''
  if (/^\.(env|ssh|aws|gnupg|npmrc|netrc)/i.test(baseName)) return false
  return roots.some(root => {
    let realRoot = root
    try { realRoot = realpathSync(root) } catch {}
    const rel = relative(realRoot, realTarget)
    return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))
  })
}

async function performWebSearch(query: string, limit = 6) {
  const headers = {
    'user-agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    'accept-language': 'zh-CN,zh;q=0.9,en;q=0.8',
  }
  try {
    const r = await fetch(`https://www.bing.com/search?q=${encodeURIComponent(query)}&count=${limit + 4}`, {
      headers, signal: AbortSignal.timeout(12000),
    })
    if (r.ok) {
      const html = await r.text()
      const results: {title: string, url: string, snippet: string}[] = []
      const blocks = html.match(/<li class="b_algo"[\s\S]*?<\/li>/gi) || []
      for (const b of blocks) {
        const mLink = b.match(/<h2[^>]*>[\s\S]*?<a[^>]+href="(https?:\/\/[^"]+)"[^>]*>([\s\S]*?)<\/a>/i)
        if (!mLink) continue
        const url = mLink[1].replace(/&amp;/g, '&')
        const title = htmlToText(mLink[2])
        const mSnip = b.match(/<div class="b_caption"[\s\S]*?<p[^>]*>([\s\S]*?)<\/p>/i) || b.match(/<p[^>]*>([\s\S]*?)<\/p>/i)
        const snippet = mSnip ? htmlToText(mSnip[1]) : ''
        if (title && url) results.push({title, url, snippet: truncate(snippet, 260)})
        if (results.length >= limit) break
      }
      if (results.length) return {engine: 'bing', query, results}
    }
  } catch { /* fallback below */ }

  const r2 = await fetch(`https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`, {
    headers, signal: AbortSignal.timeout(12000),
  })
  if (!r2.ok) fail('E_PROVIDER', `联网搜索失败（HTTP ${r2.status}）`)
  const html2 = await r2.text()
  const out: {title: string, url: string, snippet: string}[] = []
  const re = /<a[^>]+class="result__a"[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi
  for (const m of html2.matchAll(re)) {
    let url = m[1].replace(/&amp;/g, '&')
    const uddg = url.match(/[?&]uddg=([^&]+)/)
    if (uddg) url = decodeURIComponent(uddg[1])
    if (!/^https?:\/\//i.test(url)) continue
    out.push({title: htmlToText(m[2]), url, snippet: ''})
    if (out.length >= limit) break
  }
  return {engine: 'duckduckgo', query, results: out}
}

/**
 * Cordis Vertical Plugin: External Web Research, Built-in Browser Bridge, Workspace-Sandboxed Files & Shell Diagnostics.
 */
export const researchEnvPlugin = {
  name: 'plugin-research-env',
  inject: ['tools', 'settings', 'spaces', 'host'],
  apply(ctx: Context) {
    ctx.tools.register({
      name: 'web.search',
      plugin: 'plugin-research-env',
      risk: 'read',
      description: '联网搜索最新信息，返回标题、URL 与摘要。适合查实时动态、核实事实、找参考资料。',
      parameters: {
        type: 'object',
        required: ['query'],
        properties: {
          query: {type: 'string', maxLength: 200},
          limit: {type: 'integer', minimum: 1, maximum: 10},
        },
      },
      timeoutMs: 20000,
      async run(args) {
        const perms = (await ctx.settings.get()).permissions
        if (perms && perms.allowWebSearch === false) fail('E_DENIED', '已在「能力与权限」中关闭联网搜索权限。')
        return performWebSearch(args.query, args.limit || 6)
      },
      summarize: (a, r) => r ? `联网搜索「${a.query}」返回 ${r.results.length} 条结果` : `联网搜索「${a.query}」`,
    })

    ctx.tools.register({
      name: 'web.fetch',
      plugin: 'plugin-research-env',
      risk: 'read',
      description: '抓取指定 http/https 网页并提取可读正文，用于精读文章、官方文档或核查出处。',
      parameters: {
        type: 'object',
        required: ['url'],
        properties: {
          url: {type: 'string', maxLength: 1000},
          maxChars: {type: 'integer', minimum: 1000, maximum: 60000},
        },
      },
      timeoutMs: 20000,
      async run(args, t) {
        const perms = (await ctx.settings.get()).permissions
        if (perms && perms.allowWebSearch === false) fail('E_DENIED', '已在「能力与权限」中关闭联网抓取权限。')
        let u: URL
        try { u = new URL(args.url) } catch { fail('E_INVALID', '无效的 URL') }
        if (!/^https?:$/.test(u!.protocol)) fail('E_INVALID', '只支持 http/https 网址')
        const resp = await fetch(u!.href, {
          headers: {
            'user-agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
            'accept-language': 'zh-CN,zh;q=0.9,en;q=0.8',
          },
          signal: AbortSignal.timeout(15000),
        })
        if (!resp.ok) fail('E_PROVIDER', `抓取失败（HTTP ${resp.status}）`)
        const raw = await resp.text()
        const titleMatch = raw.match(/<title[^>]*>([\s\S]*?)<\/title>/i)
        const title = titleMatch ? htmlToText(titleMatch[1]) : u!.hostname
        const text = htmlToText(raw)
        const cap = args.maxChars || ((t.contextWindow || 131_072) >= 500_000 ? 32_000 : 16_000)
        return {url: u!.href, status: resp.status, title, text: truncate(text, cap)}
      },
      summarize: (a, r) => r ? `抓取网页《${r.title.slice(0, 28)}》` : `抓取网页 ${a.url}`,
    })

    ctx.tools.register({
      name: 'browser.read',
      plugin: 'plugin-research-env',
      risk: 'read',
      description: '读取右侧内置浏览器当前打开网页的标题、URL 与正文内容。',
      parameters: {type: 'object', properties: {}},
      async run(_args, t) {
        const perms = (await ctx.settings.get()).permissions
        if (perms && perms.allowWebPageContext === false) fail('E_DENIED', '已在「能力与权限」中关闭读取内置浏览器网页的权限。')
        const page = await ctx.host.hostRequest<{title?: string, url?: string, text?: string}>('host/browserRead', {}, 8000)
        if (!page?.text) fail('E_NOT_FOUND', '右侧内置浏览器当前没有打开网页，或页面尚未加载完成。')
        const cap = (t.contextWindow || 131_072) >= 500_000 ? 32_000 : 16_000
        return {title: page.title || '', url: page.url || '', text: truncate(page.text || '', cap)}
      },
      summarize: (_a, r) => r ? `读取内置浏览器《${String(r.title || '').slice(0, 24)}》` : '读取内置浏览器当前网页',
    })

    ctx.tools.register({
      name: 'browser.open',
      plugin: 'plugin-research-env',
      risk: 'read',
      description: '在 NoefLare 右侧打开一个内置浏览器标签页并加载指定网址。',
      parameters: {
        type: 'object',
        required: ['url'],
        properties: {
          url: {type: 'string', maxLength: 1000},
          title: {type: 'string', maxLength: 60},
        },
      },
      async run(args) {
        let u: URL
        try { u = new URL(args.url) } catch { fail('E_INVALID', '无效的网址') }
        if (!/^https?:$/.test(u!.protocol)) fail('E_INVALID', '只支持 http/https 网址')
        await ctx.host.hostRequest('host/browserOpen', {url: u!.href, title: args.title || ''}, 5000)
        return {ok: true, url: u!.href}
      },
      summarize: a => `打开网页 ${String(a.url || '').slice(0, 40)}`,
    })

    ctx.tools.register({
      name: 'fs.read',
      plugin: 'plugin-research-env',
      risk: 'read',
      description: '读取本机文本资料（Markdown / TXT / JSON / YAML / CSV 等）。已挂载工作区内的文件直接读取；工作区之外的路径会请求作者授权。',
      parameters: {
        type: 'object',
        required: ['path'],
        properties: {
          path: {type: 'string', maxLength: 600},
          maxChars: {type: 'integer', minimum: 200, maximum: 64000},
        },
      },
      requiresApproval: args => !isInsideMountedWorkspaces(ctx, String(args?.path || '')),
      async run(args, t) {
        const perms = (await ctx.settings.get()).permissions
        if (perms && perms.allowLocalFiles === false) fail('E_DENIED', '已在「能力与权限」中关闭本机文件读取权限。')
        const target = resolve(String(args.path).replace(/^~(?=[\\/]|$)/, homedir()))
        const st = await stat(target)
        if (!st.isFile()) fail('E_INVALID', '目标不是普通文件')
        if (st.size > 4 * 1024 * 1024) fail('E_LIMIT', '文件过大（上限 4MB）')
        const content = await readFile(target, 'utf8')
        const defaultCap = (t.contextWindow || 131_072) >= 500_000 ? 36_000 : 16_000
        return {path: target, size: st.size, updatedAtText: fmtTime(st.mtimeMs), content: truncate(content, args.maxChars || defaultCap)}
      },
      summarize: a => `读取文件 ${String(a.path || '').split(/[\\/]/).pop()}`,
    })

    ctx.tools.register({
      name: 'fs.search',
      plugin: 'plugin-research-env',
      risk: 'read',
      description: '在目录中按文件名或文本关键词快速搜索文档（默认在当前工作区目录搜索；跨出已挂载工作区时请求作者授权）。',
      parameters: {
        type: 'object',
        required: ['query'],
        properties: {
          query: {type: 'string', maxLength: 100},
          dir: {type: 'string', maxLength: 500},
          limit: {type: 'integer', minimum: 1, maximum: 30},
        },
      },
      requiresApproval: args => !!args?.dir && !isInsideMountedWorkspaces(ctx, String(args.dir)),
      async run(args, t) {
        const perms = (await ctx.settings.get()).permissions
        if (perms && perms.allowLocalFiles === false) fail('E_DENIED', '已在「能力与权限」中关闭本机文件读取权限。')
        const base = args.dir ? resolve(String(args.dir).replace(/^~(?=[\\/]|$)/, homedir())) : await ctx.spaces.root(t.spaceId)
        const q = String(args.query).toLowerCase()
        const maxHits = args.limit || 15
        const hits: {path: string, snippet: string}[] = []
        async function walk(d: string, depth: number) {
          if (depth > 4 || hits.length >= maxHits) return
          const entries = await readdir(d, {withFileTypes: true}).catch(() => [])
          for (const ent of entries) {
            if (hits.length >= maxHits) break
            if (ent.name.startsWith('.') || ent.name === 'node_modules') continue
            const full = join(d, ent.name)
            if (ent.isDirectory()) { await walk(full, depth + 1); continue }
            if (ent.name.toLowerCase().includes(q)) {
              hits.push({path: full, snippet: '（文件名匹配）'})
              continue
            }
            if (!/\.(md|markdown|txt|json|yaml|yml|csv)$/i.test(ent.name)) continue
            const txt = await readFile(full, 'utf8').catch(() => '')
            const idx = txt.toLowerCase().indexOf(q)
            if (idx >= 0) {
              hits.push({path: full, snippet: truncate(txt.slice(Math.max(0, idx - 35), idx + q.length + 75).replace(/\s+/g, ' '), 140)})
            }
          }
        }
        await walk(base, 0)
        return {dir: base, query: args.query, total: hits.length, hits}
      },
      summarize: (a, r) => r ? `搜索本地文件「${a.query}」找到 ${r.total} 处` : `搜索本地文件「${a.query}」`,
    })

    ctx.tools.register({
      name: 'shell.exec',
      plugin: 'plugin-research-env',
      risk: 'write',
      description: '在本机终端执行单行 shell 诊断或辅助命令。单行安全只读命令会自动放行；涉及修改、重定向或多行脚本会弹窗请作者确认。',
      parameters: {
        type: 'object',
        required: ['command'],
        properties: {
          command: {type: 'string', maxLength: 1000},
          cwd: {type: 'string', maxLength: 400},
          timeoutMs: {type: 'integer', minimum: 1000, maximum: 60000},
        },
      },
      requiresApproval: args => !isSafeReadOnlyCommand(String(args?.command || '')),
      timeoutMs: 65000,
      async run(args, t) {
        const perms = (await ctx.settings.get()).permissions
        if (perms && perms.allowShellExec === false) fail('E_DENIED', '已在「能力与权限」中关闭本机命令执行权限。')
        const cwd = args.cwd ? resolve(args.cwd.replace(/^~(?=[\\/]|$)/, homedir())) : (await ctx.spaces.root(t.spaceId).catch(() => homedir()))
        const timeout = Math.min(args.timeoutMs || 20000, 60000)
        return new Promise(res => {
          const isWin = process.platform === 'win32'
          const isMac = process.platform === 'darwin'
          const shellBin = isWin
            ? join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
            : isMac
              ? '/bin/zsh'
              : (process.env.SHELL || '/bin/sh')
          const shellArgs = isWin
            ? ['-NoProfile', '-NonInteractive', '-Command', `[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; $OutputEncoding = [System.Text.Encoding]::UTF8; ${String(args.command)}`]
            : ['-lc', String(args.command)]
          const env = isWin
            ? {...process.env}
            : isMac
              ? {...process.env, PATH: '/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin:' + (process.env.PATH || '')}
              : {...process.env}
          execFile(shellBin, shellArgs, {
            cwd, timeout, maxBuffer: 512 * 1024, windowsHide: true, env,
          }, (error, stdout, stderr) => {
            res({
              ok: !error,
              exitCode: error ? (typeof (error as any).code === 'number' ? (error as any).code : 1) : 0,
              stdout: truncate(String(stdout || ''), 12000),
              stderr: truncate(String(stderr || ''), 4000),
            })
          })
        })
      },
      summarize: (a, r) => {
        const short = truncate(String(a?.command || ''), 48)
        if (!r) return `执行命令：${short}`
        return `${r.ok ? '✓' : '×'} 执行命令：${short}`
      },
    })
  },
}
