import type {Context} from 'cordis'
import {execFile} from 'node:child_process'
import {existsSync, statSync} from 'node:fs'
import {mkdir, readdir, readFile, stat} from 'node:fs/promises'
import {homedir, tmpdir} from 'node:os'
import {basename, dirname, extname, join, relative, resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {fail} from '../core/errors.ts'
import {truncate} from '../core/util.ts'
import {spillTextIfNeeded} from '../agent/tools.ts'

const fmtTime = (ms?: number) => {
  if (!ms) return ''
  return new Date(ms).toLocaleString('zh-CN', {year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false})
}

/** Convert HTML into compact structured Markdown-like text for web_fetch / web_search. */
function htmlToText(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<svg[\s\S]*?<\/svg>/gi, ' ')
    .replace(/<pre[^>]*>([\s\S]*?)<\/pre>/gi, (_m, c) => `\n\n\`\`\`\n${c.replace(/<[^>]+>/g, '')}\n\`\`\`\n\n`)
    .replace(/<code[^>]*>([\s\S]*?)<\/code>/gi, (_m, c) => `\`${c.replace(/<[^>]+>/g, '')}\``)
    .replace(/<h([1-6])[^>]*>([\s\S]*?)<\/h\1>/gi, (_m, n, c) => `\n\n${'#'.repeat(Number(n))} ${c.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()}\n\n`)
    .replace(/<li[^>]*>/gi, '\n- ')
    .replace(/<blockquote[^>]*>/gi, '\n> ')
    .replace(/<\/(th|td)>/gi, ' | ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|tr|section|article|blockquote)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_m, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_m, n) => String.fromCodePoint(Number(n)))
    .replace(/[ \t]+/g, ' ')
    .replace(/\n[ \t]+/g, '\n')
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

const PREVIEWABLE_EXT_RE = /\.(svg|html?|png|jpe?g|webp|gif|mp4|webm|mov|wav|mp3|m4a|ogg|flac|aac|pdf|txt|json|csv|xml|ya?ml|md)$/i
const VISUAL_PREVIEW_EXT_RE = /\.(svg|html?|png|jpe?g|webp|gif|mp4|webm|mov|wav|mp3|m4a|ogg|flac|aac)$/i

const DESTRUCTIVE_SHELL_RE = /\b(sudo|su|rm|rmdir|unlink|mv|dd|mkfs|chmod|chown|launchctl|osascript|shutdown|reboot|kill|pkill|killall|truncate|sed\s+-i|perl\s+-[a-z]*i|git\s+(push|reset\s+--hard|clean\s+-f))\b/i

function normalizeGrantDir(rawPath: string): string | null {
  const trimmed = String(rawPath || '').trim()
  if (!trimmed || trimmed.includes('\0')) return null
  const abs = resolve(trimmed.replace(/^~(?=[\\/]|$)/, homedir()))
  try {
    return statSync(abs).isDirectory() ? abs : dirname(abs)
  } catch {
    return dirname(abs)
  }
}

/**
 * Policy x OS Sandbox check for `managed` mode:
 * Allow normal workspace commands ONLY when backed by macOS Seatbelt write confinement
 * inside mounted workspaces and free of destructive / privilege-escalation commands.
 */
export function isSafeManagedShellCommand(cmd: string, cwdInsideWorkspace: boolean, sandboxBackend: string): boolean {
  if (sandboxBackend !== 'darwin-seatbelt' || !cwdInsideWorkspace) return false
  const s = String(cmd || '').trim()
  if (!s) return false
  return !DESTRUCTIVE_SHELL_RE.test(s)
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
  inject: ['tools', 'settings', 'spaces', 'host', 'sandbox', 'fs', 'catalog'],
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
        const scriptCount = (raw.match(/<script\b/gi) || []).length
        const likelySpaShell = text.length < 200 && scriptCount >= 2
        const cap = args.maxChars || ((t.contextWindow || 131_072) >= 500_000 ? 48_000 : 20_000)
        const spilled = spillTextIfNeeded('web-fetch', text, cap)
        return {
          url: u!.href, status: resp.status, title, text: spilled.text,
          ...(spilled.spillPath ? {truncated: true, spillPath: spilled.spillPath} : {}),
          ...(likelySpaShell ? {
            likelySpaShell: true,
            hint: '该网页是前端动态渲染应用（SPA 空壳），静态抓取不含正文。请调用 subagent_research（或在 /tmp 运行浏览器自动化脚本）优先捕获页面后台数据接口 JSON，或将虚拟滚动列表完整滚到底部后再提取，切勿仅凭首屏可见节点交稿。',
          } : {}),
        }
      },
      summarize: (a, r) => r ? `抓取网页《${r.title.slice(0, 28)}》` : `抓取网页 ${a.url}`,
    })

    ctx.tools.register({
      name: 'browser.read',
      plugin: 'plugin-research-env',
      risk: 'read',
      description: '读取右侧内置浏览器当前打开网页的标题、URL 与可见正文（含 SVG 图表文字；超长内容自动落盘并用头尾摘要返回）。',
      parameters: {type: 'object', properties: {}},
      async run(_args, t) {
        const perms = (await ctx.settings.get()).permissions
        if (perms && perms.allowWebPageContext === false) fail('E_DENIED', '已在「能力与权限」中关闭读取内置浏览器网页的权限。')
        const page = await ctx.host.hostRequest<{title?: string, url?: string, text?: string}>('host/browserRead', {}, 8000)
        if (!page?.text) fail('E_NOT_FOUND', '右侧内置浏览器当前没有打开网页，或页面尚未加载完成。')
        const cap = (t.contextWindow || 131_072) >= 500_000 ? 48_000 : 20_000
        const spilled = spillTextIfNeeded('browser-read', page.text || '', cap)
        return {
          title: page.title || '',
          url: page.url || '',
          text: spilled.text,
          ...(spilled.spillPath ? {truncated: true, spillPath: spilled.spillPath} : {}),
          ...(String(page.text || '').trim().length < 80 ? {hint: '页面正文极少（可能是 Canvas/思维导图/图片渲染），请调用 browser_screenshot 直接查看画面。'} : {}),
        }
      },
      summarize: (_a, r) => r ? `读取内置浏览器《${String(r.title || '').slice(0, 24)}》` : '读取内置浏览器当前网页',
    })

    ctx.tools.register({
      name: 'browser.screenshot',
      plugin: 'plugin-research-env',
      risk: 'read',
      description: '截取右侧内置浏览器当前可见画面并通过多模态通道返回给模型查看。当 browser_read 读取思维导图、画板、Canvas、图表或复杂排版网页信息不完整时，优先调用此工具直接看图。',
      parameters: {type: 'object', properties: {}},
      async run() {
        const perms = (await ctx.settings.get()).permissions
        if (perms && perms.allowWebPageContext === false) fail('E_DENIED', '已在「能力与权限」中关闭读取内置浏览器网页的权限。')
        const shot = await ctx.host.hostRequest<{dataUrl: string, title?: string, url?: string, width?: number, height?: number}>('host/browserCapture', {}, 8000)
        if (!shot?.dataUrl) fail('E_NOT_FOUND', '无法截取右侧内置浏览器画面')
        return {
          ok: true,
          title: shot.title || '',
          url: shot.url || '',
          width: shot.width || 0,
          height: shot.height || 0,
          __toolImages: [{dataUrl: shot.dataUrl, name: 'browser-screenshot.jpg'}],
        }
      },
      summarize: (_a, r) => r ? `截取内置浏览器画面《${String(r.title || '').slice(0, 20)}》` : '截取内置浏览器画面',
    })

    ctx.tools.register({
      name: 'browser.open',
      plugin: 'plugin-research-env',
      risk: 'read',
      description: '在 NoefLare 右侧内置浏览器打开网页（http/https）或工作区内的本地可视化预览文件（file:// 或相对/绝对路径，支持 .svg / .html / 图片 / .pdf / .json / .txt；SVG 自带背景切换与 2x PNG 导出）。Markdown 文稿由 work_create 自动在编辑器打开，读取请用 work_read。',
      parameters: {
        type: 'object',
        required: ['url'],
        properties: {
          url: {type: 'string', maxLength: 1000},
          title: {type: 'string', maxLength: 80},
        },
      },
      async run(args, t) {
        const raw = String(args.url || '').trim()
        if (!raw) fail('E_INVALID', '缺少 url 或本地文件路径')
        if (/^https?:\/\//i.test(raw)) {
          let u: URL
          try { u = new URL(raw) } catch { fail('E_INVALID', '无效的网址') }
          const res = await ctx.host.hostRequest<{ok?: boolean, url?: string, title?: string, loaded?: boolean}>('host/browserOpen', {url: u!.href, title: args.title || ''}, 10000)
          return {ok: true, url: res?.url || u!.href, title: res?.title || '', loaded: res?.loaded ?? true}
        }
        let targetPath = raw
        if (/^file:\/\//i.test(raw)) {
          try { targetPath = fileURLToPath(raw) } catch { fail('E_INVALID', '无效的 file:// 路径') }
        }
        const absPath = await ctx.fs.resolvePath(targetPath, t.spaceId)
        if (!ctx.fs.isInsideMountedWorkspaces(absPath, t.spaceId)) {
          fail('E_DENIED', '仅允许在内置浏览器中预览已挂载工作区内的本地文件')
        }
        if (!existsSync(absPath)) fail('E_NOT_FOUND', `找不到待预览文件：${basename(absPath)}`)
        const st = await stat(absPath)
        if (!st.isFile()) fail('E_INVALID', '目标不是普通文件')
        if (!PREVIEWABLE_EXT_RE.test(absPath)) {
          fail('E_INVALID', `不支持在内置浏览器直接预览 ${extname(absPath) || '该类型'} 文件`)
        }
        if (/\.(md|markdown)$/i.test(absPath) && t.spaceId) {
          const spaceRoot = await ctx.spaces.root(t.spaceId).catch(() => '')
          if (spaceRoot) {
            const rel = relative(spaceRoot, absPath).replace(/\\/g, '/')
            if (rel && !rel.startsWith('..') && !rel.includes('/../')) {
              const work = await ctx.catalog.byRel(t.spaceId, rel)
              if (work) {
                await ctx.host.hostRequest('host/browserOpen', {workId: work.id, spaceId: t.spaceId, title: work.title || args.title || basename(absPath)}, 5000)
                return {
                  ok: true, workId: work.id, rel: work.rel, title: work.title, openedIn: 'article-editor',
                  note: '已在右侧文稿编辑器打开（非网页浏览器标签页；如需读取核对稿件内容请调用 work_read，不要调用 browser_read）',
                }
              }
            }
          }
        }
        await ctx.host.hostRequest('host/browserOpen', {localPath: absPath, title: args.title || basename(absPath)}, 5000)
        return {ok: true, localPath: absPath, preview: true}
      },
      summarize: a => `打开预览 ${String(a.title || a.url || '').slice(0, 40)}`,
    })

    ctx.tools.register({
      name: 'fs.read',
      plugin: 'plugin-research-env',
      risk: 'read',
      description: '读取 UTF-8 文本文件并返回带行号的窗口内容（支持 offset / limit 分段读取，自动记录读取版本以支持 fs_edit）。工作区外路径需作者授权。',
      parameters: {
        type: 'object',
        required: ['path'],
        properties: {
          path: {type: 'string', maxLength: 600},
          offset: {type: 'integer', minimum: 1},
          limit: {type: 'integer', minimum: 1, maximum: 2000},
          maxChars: {type: 'integer', minimum: 200, maximum: 120000},
        },
      },
      requiresApproval: (args, t) => !ctx.fs.isReadSafePath(String(args?.path || ''), t.spaceId),
      sessionGrantKey: (args) => {
        const dir = normalizeGrantDir(String(args?.path || ''))
        return dir ? `fs.read:${dir}` : null
      },
      async run(args, t) {
        const perms = (await ctx.settings.get()).permissions
        if (perms && perms.allowLocalFiles === false) fail('E_DENIED', '已在「能力与权限」中关闭本机文件权限。')
        const defaultCap = (t.contextWindow || 131_072) >= 500_000 ? 64000 : 32000
        return ctx.fs.readWindow({
          rawPath: args.path,
          spaceId: t.spaceId,
          sessionId: t.sessionId,
          offset: args.offset,
          limit: args.limit,
          maxChars: args.maxChars || defaultCap,
        })
      },
      summarize: a => `读取文件 ${String(a.path || '').split(/[\\/]/).pop()}`,
    })

    ctx.tools.register({
      name: 'fs.write',
      plugin: 'plugin-research-env',
      risk: 'write',
      description: '在工作区创建或写入 UTF-8 文本/代码/素材文件（如 .svg、.html、.css、.js、.json、.csv、.txt 等），自动创建父目录。不要用 shell_exec 写入长文件；已有 Markdown 稿件请用 work_propose。',
      parameters: {
        type: 'object',
        required: ['path', 'content'],
        properties: {
          path: {type: 'string', maxLength: 600},
          content: {type: 'string', maxLength: 256000},
          overwrite: {type: 'boolean'},
          append: {type: 'boolean'},
        },
      },
      requiresApproval: (args, t) => t.subagentTmpOnly
        ? !ctx.fs.isTempSandboxPath(String(args?.path || ''), t.spaceId)
        : !ctx.fs.isSandboxSafePath(String(args?.path || ''), t.spaceId),
      sessionGrantKey: (args, t) => (!t.subagentTmpOnly && ctx.fs.isSandboxSafePath(String(args?.path || ''), t.spaceId)) ? 'fs.write' : null,
      async run(args, t) {
        const perms = (await ctx.settings.get()).permissions
        if (perms && perms.allowLocalFiles === false) fail('E_DENIED', '已在「能力与权限」中关闭本机文件权限。')
        if (t.subagentTmpOnly && !ctx.fs.isTempSandboxPath(String(args?.path || ''), t.spaceId)) {
          fail('E_DENIED', '子智能体仅允许在 /tmp 临时目录写入中间数据或脚本，正式文稿请交由主智能体创建。')
        }
        const res = await ctx.fs.writeText({
          rawPath: args.path,
          content: args.content,
          spaceId: t.spaceId,
          sessionId: t.sessionId,
          overwrite: !!args.overwrite,
          append: !!args.append,
        })
        if (VISUAL_PREVIEW_EXT_RE.test(res.path)) {
          return {
            ...res,
            previewHint: '已写入可预览文件，请调用 browser_open（传入该 path）在右侧内置浏览器展示预览与导出。',
          }
        }
        return res
      },
      summarize: (a, r) => {
        const name = String(a?.path || '').split(/[\\/]/).pop()
        return r ? `${r.operation === 'create' ? '新建' : '写入'}文件 ${name}（${r.bytes} B）` : `写入文件 ${name}`
      },
    })

    ctx.tools.register({
      name: 'fs.edit',
      plugin: 'plugin-research-env',
      risk: 'write',
      description: '精确替换已有 UTF-8 文本文件中的字面片段（支持单次替换 old_string/new_string 或多处原子批量替换 edits）。编辑前必须先用 fs_read 读取该文件；已有 Markdown 稿件请用 work_propose。',
      parameters: {
        type: 'object',
        required: ['path'],
        properties: {
          path: {type: 'string', maxLength: 600},
          old_string: {type: 'string', maxLength: 128000},
          new_string: {type: 'string', maxLength: 128000},
          replace_all: {type: 'boolean'},
          edits: {
            type: 'array',
            maxItems: 40,
            items: {
              type: 'object',
              required: ['old_string', 'new_string'],
              properties: {
                old_string: {type: 'string', maxLength: 128000},
                new_string: {type: 'string', maxLength: 128000},
                replace_all: {type: 'boolean'},
              },
            },
          },
        },
      },
      requiresApproval: (args, t) => t.subagentTmpOnly
        ? !ctx.fs.isTempSandboxPath(String(args?.path || ''), t.spaceId)
        : !ctx.fs.isSandboxSafePath(String(args?.path || ''), t.spaceId),
      sessionGrantKey: (args, t) => (!t.subagentTmpOnly && ctx.fs.isSandboxSafePath(String(args?.path || ''), t.spaceId)) ? 'fs.edit' : null,
      async run(args, t) {
        const perms = (await ctx.settings.get()).permissions
        if (perms && perms.allowLocalFiles === false) fail('E_DENIED', '已在「能力与权限」中关闭本机文件权限。')
        if (t.subagentTmpOnly && !ctx.fs.isTempSandboxPath(String(args?.path || ''), t.spaceId)) {
          fail('E_DENIED', '子智能体仅允许在 /tmp 临时目录编辑中间数据或脚本，正式文稿请交由主智能体创建。')
        }
        const edits = Array.isArray(args.edits) && args.edits.length
          ? args.edits
          : (typeof args.old_string === 'string' && args.old_string.length > 0
              ? [{old_string: args.old_string, new_string: args.new_string ?? '', replace_all: !!args.replace_all}]
              : [])
        return ctx.fs.editText({
          rawPath: args.path,
          edits,
          spaceId: t.spaceId,
          sessionId: t.sessionId,
        })
      },
      summarize: (a, r) => {
        const name = String(a?.path || '').split(/[\\/]/).pop()
        return r ? `编辑文件 ${name}（替换 ${r.replacements} 处）` : `编辑文件 ${name}`
      },
    })

    ctx.tools.register({
      name: 'fs.patch',
      plugin: 'plugin-research-env',
      risk: 'write',
      description: '应用 OpenAI Codex 标准 apply_patch 补丁（*** Begin Patch / *** Add File / *** Update File / *** Delete File / *** End Patch），一次原子修改多个工作区文件。',
      parameters: {
        type: 'object',
        required: ['patch'],
        properties: {
          patch: {type: 'string', maxLength: 256000},
        },
      },
      requiresApproval: (_args, t) => !!t.subagentTmpOnly,
      sessionGrantKey: (_args, t) => t.subagentTmpOnly ? null : 'fs.patch',
      async run(args, t) {
        const perms = (await ctx.settings.get()).permissions
        if (perms && perms.allowLocalFiles === false) fail('E_DENIED', '已在「能力与权限」中关闭本机文件权限。')
        if (t.subagentTmpOnly) fail('E_DENIED', '子智能体不允许使用 fs_patch 修改工作区文件，请仅在 /tmp 临时目录写入。')
        return ctx.fs.applyPatch(args.patch, {spaceId: t.spaceId, sessionId: t.sessionId})
      },
      summarize: (_a, r) => r ? `应用补丁（${r.files?.length || 0} 个文件）` : '应用文件补丁',
    })

    ctx.tools.register({
      name: 'fs.list',
      plugin: 'plugin-research-env',
      risk: 'read',
      description: '列出工作区或指定目录的文件与子目录树（支持 depth / limit，工作区内直接放行，不要用 shell_exec 跑 ls / find 查目录）。',
      parameters: {
        type: 'object',
        properties: {
          path: {type: 'string', maxLength: 600},
          depth: {type: 'integer', minimum: 1, maximum: 4},
          limit: {type: 'integer', minimum: 1, maximum: 300},
        },
      },
      requiresApproval: (args, t) => !!args?.path && !ctx.fs.isReadSafePath(String(args.path), t.spaceId),
      sessionGrantKey: (args) => {
        const p = String(args?.path || '').trim()
        if (!p) return 'fs.list'
        const d = normalizeGrantDir(p)
        return d ? `fs.list:${d}` : null
      },
      async run(args, t) {
        const perms = (await ctx.settings.get()).permissions
        if (perms && perms.allowLocalFiles === false) fail('E_DENIED', '已在「能力与权限」中关闭本机文件权限。')
        return ctx.fs.listDir({
          rawPath: args.path,
          spaceId: t.spaceId,
          depth: args.depth,
          limit: args.limit,
        })
      },
      summarize: (a, r) => r ? `列出目录 ${a?.path || '工作区'}（${r.total} 项）` : `列出目录 ${a?.path || '工作区'}`,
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
      requiresApproval: (args, t) => !!args?.dir && !ctx.fs.isReadSafePath(String(args.dir), t.spaceId),
      sessionGrantKey: (args) => {
        const p = String(args?.dir || '').trim()
        if (!p) return 'fs.search'
        const d = normalizeGrantDir(p)
        return d ? `fs.search:${d}` : null
      },
      async run(args, t) {
        const perms = (await ctx.settings.get()).permissions
        if (perms && perms.allowLocalFiles === false) fail('E_DENIED', '已在「能力与权限」中关闭本机文件读取权限。')
        const base = args.dir ? await ctx.fs.resolvePath(args.dir, t.spaceId) : await ctx.spaces.root(t.spaceId)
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
            if (!/\.(md|markdown|txt|json|yaml|yml|csv|svg|html?|css|js|ts)$/i.test(ent.name)) continue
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
      description: '执行本机终端命令（单行安全只读诊断免打扰，写操作与多行命令弹窗确认并在沙箱内运行）。写入或修改文件请直接用 fs_write / fs_edit / fs_patch，不要把长文件内容塞进 shell_exec。',
      parameters: {
        type: 'object',
        required: ['command'],
        properties: {
          command: {type: 'string', maxLength: 16000},
          description: {type: 'string', maxLength: 200},
          cwd: {type: 'string', maxLength: 400},
          timeoutMs: {type: 'integer', minimum: 1000, maximum: 120000},
        },
      },
      requiresApproval: (args, t) => {
        const cmd = String(args?.command || '')
        if (isSafeReadOnlyCommand(cmd)) return false
        if (t.policy === 'managed') {
          const cwdOk = t.subagentTmpOnly
            ? (!args?.cwd || ctx.fs.isTempSandboxPath(String(args.cwd), t.spaceId))
            : (!args?.cwd || ctx.fs.isSandboxSafePath(String(args.cwd), t.spaceId))
          return !isSafeManagedShellCommand(cmd, cwdOk, ctx.sandbox.backend)
        }
        return true
      },
      sessionGrantKey: () => null,
      timeoutMs: 125000,
      async run(args, t) {
        const perms = (await ctx.settings.get()).permissions
        if (perms && perms.allowShellExec === false) fail('E_DENIED', '已在「能力与权限」中关闭本机命令执行权限。')
        const scratchDir = t.scratchDir || join(tmpdir(), 'noeflare-runs', String(t.runId || t.sessionId || 'default').replace(/[^a-zA-Z0-9_-]/g, '_'))
        await mkdir(scratchDir, {recursive: true}).catch(() => {})
        if (t.subagentTmpOnly && args.cwd && !ctx.fs.isTempSandboxPath(String(args.cwd), t.spaceId)) {
          fail('E_DENIED', '子智能体命令工作目录仅限 /tmp 临时目录')
        }
        const cwd = args.cwd
          ? resolve(args.cwd.replace(/^~(?=[\\/]|$)/, homedir()))
          : (t.subagentTmpOnly ? scratchDir : (await ctx.spaces.root(t.spaceId).catch(() => homedir())))
        const timeout = Math.min(args.timeoutMs || 45000, 120000)
        const isReadOnly = isSafeReadOnlyCommand(String(args?.command || ''))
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
        const confined = ctx.sandbox.confine(shellBin, shellArgs, {
          mode: (isReadOnly || t.subagentTmpOnly) ? 'readonly' : 'workspace-write',
          cwd,
        })
        const env = ctx.sandbox.scrubEnv({
          NOE_TMP_DIR: scratchDir,
          ...(t.sessionId ? {NOE_SESSION_ID: t.sessionId} : {}),
        })
        return new Promise(res => {
          execFile(confined.file, confined.args, {
            cwd, timeout, maxBuffer: 2 * 1024 * 1024, windowsHide: true, env,
          }, (error, stdout, stderr) => {
            const rawOut = String(stdout || '')
            const rawErr = String(stderr || '')
            const out = spillTextIfNeeded('shell-stdout', rawOut, 12000)
            const err = spillTextIfNeeded('shell-stderr', rawErr, 4000)
            const timedOut = !!(error && (error as any).killed)
            const exitCode = error ? (typeof (error as any).code === 'number' ? (error as any).code : 1) : 0
            const sandboxDenied = !!(confined.confined && error && /Operation not permitted|Permission denied/i.test(rawErr))

            const markers: string[] = []
            if (sandboxDenied) markers.push(`[sandbox: file access denied under ${confined.mode} mode — 已有 Markdown 稿件与 .noeflare 目录受正文硬保护，修改稿件请用 work_propose]`)
            if (timedOut) markers.push(`[timed out after ${timeout}ms]`)
            if (exitCode !== 0) markers.push(`[exit code: ${exitCode}]`)

            let rendered = out.truncated
              ? `${out.text}\n[output truncated; full output: ${out.spillPath || '(unavailable)'}]`
              : out.text
            if (err.text.length > 0) {
              const errBody = err.truncated
                ? `${err.text}\n[output truncated; full output: ${err.spillPath || '(unavailable)'}]`
                : err.text
              rendered = rendered ? `${rendered.replace(/\n$/, '')}\n[stderr]\n${errBody}` : `[stderr]\n${errBody}`
            }
            if (!rendered) rendered = '(no output)'
            if (markers.length) rendered = `${rendered.replace(/\n$/, '')}\n${markers.join('\n')}`

            res({
              ok: !error,
              exitCode,
              timedOut,
              sandboxDenied,
              sandbox: confined.backend,
              sandboxMode: confined.mode,
              confined: confined.confined,
              stdout: out.text,
              stderr: err.text,
              ...(out.spillPath ? {stdoutSpillPath: out.spillPath} : {}),
              ...(err.spillPath ? {stderrSpillPath: err.spillPath} : {}),
              output: rendered,
            })
          })
        })
      },
      summarize: (a, r) => {
        const short = truncate(String(a?.description || a?.command || ''), 48)
        if (!r) return `执行命令：${short}`
        return `${r.ok ? '✓' : '×'} 执行命令：${short}`
      },
    })
  },
}
