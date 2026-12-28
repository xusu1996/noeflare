import {Context, Service} from 'cordis'
import {execFile} from 'node:child_process'
import {constants, existsSync, statSync} from 'node:fs'
import {access, rm, writeFile} from 'node:fs/promises'
import {homedir, tmpdir} from 'node:os'
import {join} from 'node:path'
import {promisify} from 'node:util'
import {fail} from '../core/errors.ts'
import {now, readJSON, shortId, truncate, writeJSON} from '../core/util.ts'

const execFileAsync = promisify(execFile)

declare module 'cordis' {
  interface Context {
    publish: PublishService
  }
}

export type PublishTarget = 'auto' | 'ego' | 'builtin'

export interface PublishPlatformConfig {
  enabled?: boolean
  customUrl?: string
}

export interface PublishSettings {
  schema: number
  enabled: boolean
  target: PublishTarget
  taskSpaceName: string
  platforms: Record<string, PublishPlatformConfig>
}

export interface PublishPlatform {
  id: 'wechat_mp' | 'zhihu' | 'xiaohongshu' | 'weibo' | 'x'
  name: string
  shortName: string
  kind: 'longform' | 'short'
  loginUrl: string
  editorUrl: string
  maxLength: number
  supportsHtml: boolean
  supportsImages: boolean
  description: string
  enabled: boolean
}

export interface PublishStatus {
  enabled: boolean
  target: PublishTarget
  taskSpaceName: string
  egoAvailable: boolean
  egoPath: string | null
  platforms: PublishPlatform[]
}

export interface PublishAdaptInput {
  workId?: string
  spaceId?: string
  title?: string
  content?: string
  platformId?: string
  tone?: string
}

export interface PublishAdaptResult {
  platformId: string
  title: string
  text: string
  tags: string[]
  model: string
}

export interface PublishDispatchInput {
  platformId: string
  title?: string
  html?: string
  text?: string
  markdown?: string
  images?: string[]
}

export interface PublishDispatchResult {
  ok: boolean
  engine: 'ego' | 'builtin'
  platformId: string
  url: string
  filledTitle?: boolean
  filledBody?: boolean
  uploadedImages?: number
  needsLogin?: boolean
  clipboardCopied?: boolean
  message?: string
}

const CITE_MARKER_RE = /[ \t]*\[@q-[0-9a-z]{4,32}\]/gi

export const PUBLISH_PLATFORMS: readonly Omit<PublishPlatform, 'enabled'>[] = [
  {
    id: 'wechat_mp',
    name: '微信公众号',
    shortName: '公众号',
    kind: 'longform',
    loginUrl: 'https://mp.weixin.qq.com/',
    editorUrl: 'https://mp.weixin.qq.com/',
    maxLength: 20000,
    supportsHtml: true,
    supportsImages: true,
    description: '登录公众号后台后新建图文，自动填充标题与富文本正文',
  },
  {
    id: 'zhihu',
    name: '知乎专栏',
    shortName: '知乎',
    kind: 'longform',
    loginUrl: 'https://www.zhihu.com/signin',
    editorUrl: 'https://zhuanlan.zhihu.com/write',
    maxLength: 50000,
    supportsHtml: true,
    supportsImages: true,
    description: '在知乎写文章编辑器填充标题与富文本正文',
  },
  {
    id: 'xiaohongshu',
    name: '小红书图文',
    shortName: '小红书',
    kind: 'short',
    loginUrl: 'https://creator.xiaohongshu.com/login',
    editorUrl: 'https://creator.xiaohongshu.com/publish/publish?from=tab_switch&target=image',
    maxLength: 1000,
    supportsHtml: false,
    supportsImages: true,
    description: '标题建议 ≤20 字、正文 ≤1000 字，支持附带高清长图',
  },
  {
    id: 'weibo',
    name: '微博',
    shortName: '微博',
    kind: 'short',
    loginUrl: 'https://weibo.com/',
    editorUrl: 'https://weibo.com/',
    maxLength: 2000,
    supportsHtml: false,
    supportsImages: true,
    description: '适合提炼观点摘要与配图短帖',
  },
  {
    id: 'x',
    name: 'X / Twitter',
    shortName: 'X',
    kind: 'short',
    loginUrl: 'https://x.com/i/flow/login',
    editorUrl: 'https://x.com/compose/post',
    maxLength: 280,
    supportsHtml: false,
    supportsImages: true,
    description: '单条建议控制在 280 字符内，长文可先由 Noe 改写',
  },
] as const

const DEFAULT_SETTINGS: PublishSettings = {
  schema: 1,
  enabled: true,
  target: 'auto',
  taskSpaceName: 'noeflare-publish',
  platforms: {},
}

/**
 * Strip internal NoefLare corpus citation markers (`[@q-...]`) cleanly for external publishing.
 */
export function sanitizeForPublish(input: string): string {
  return String(input ?? '')
    .replace(CITE_MARKER_RE, '')
    .replace(/[ \t]+([，。！？；：、,.!?;:])/g, '$1')
    .replace(/^[ \t]+$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

function escapeHtml(s: string): string {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function renderInlineMarkdown(text: string): string {
  let out = escapeHtml(text)
  out = out.replace(/!\[([^\]]*)\]\((https?:\/\/[^\s)]+)\)/g, (_m, alt, url) => `<img src="${url}" alt="${alt}" />`)
  out = out.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, (_m, label, url) => `<a href="${url}">${label}</a>`)
  out = out.replace(/`([^`]+)`/g, '<code>$1</code>')
  out = out.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
  out = out.replace(/~~([^~]+)~~/g, '<s>$1</s>')
  out = out.replace(/(^|[^*])\*([^*]+)\*/g, '$1<em>$2</em>')
  return out
}

/**
 * Zero-dependency Markdown -> clean HTML converter for rich-text editor paste.
 */
export function markdownToHtml(markdown: string): string {
  const clean = sanitizeForPublish(markdown).replace(/\r\n/g, '\n')
  if (!clean) return ''
  const lines = clean.split('\n')
  const blocks: string[] = []
  let i = 0

  while (i < lines.length) {
    const line = lines[i]
    if (!line.trim()) { i++; continue }

    // Fenced code block
    const fence = line.match(/^```(\w*)\s*$/)
    if (fence) {
      const codeLines: string[] = []
      i++
      while (i < lines.length && !/^```\s*$/.test(lines[i])) {
        codeLines.push(lines[i])
        i++
      }
      if (i < lines.length) i++
      blocks.push(`<pre><code>${escapeHtml(codeLines.join('\n'))}</code></pre>`)
      continue
    }

    // Horizontal rule
    if (/^\s*(?:---+|===+|\*\*\*+)\s*$/.test(line)) {
      blocks.push('<hr />')
      i++
      continue
    }

    // Heading
    const heading = line.match(/^(#{1,3})\s+(.+)$/)
    if (heading) {
      const lv = heading[1].length
      blocks.push(`<h${lv}>${renderInlineMarkdown(heading[2].trim())}</h${lv}>`)
      i++
      continue
    }

    // Blockquote
    if (/^>\s?/.test(line)) {
      const quoteLines: string[] = []
      while (i < lines.length && /^>\s?/.test(lines[i])) {
        quoteLines.push(lines[i].replace(/^>\s?/, ''))
        i++
      }
      blocks.push(`<blockquote>${quoteLines.map(q => `<p>${renderInlineMarkdown(q)}</p>`).join('')}</blockquote>`)
      continue
    }

    // Unordered list
    if (/^[-*+]\s+/.test(line)) {
      const items: string[] = []
      while (i < lines.length && /^[-*+]\s+/.test(lines[i])) {
        items.push(`<li>${renderInlineMarkdown(lines[i].replace(/^[-*+]\s+/, '').trim())}</li>`)
        i++
      }
      blocks.push(`<ul>${items.join('')}</ul>`)
      continue
    }

    // Ordered list
    if (/^\d+\.\s+/.test(line)) {
      const items: string[] = []
      while (i < lines.length && /^\d+\.\s+/.test(lines[i])) {
        items.push(`<li>${renderInlineMarkdown(lines[i].replace(/^\d+\.\s+/, '').trim())}</li>`)
        i++
      }
      blocks.push(`<ol>${items.join('')}</ol>`)
      continue
    }

    // Paragraph (coalesce consecutive non-special lines)
    const para: string[] = [line.trim()]
    i++
    while (
      i < lines.length
      && lines[i].trim()
      && !/^(?:```|#{1,3}\s|>\s?|[-*+]\s+|\d+\.\s+|(?:---+|===+|\*\*\*+)\s*$)/.test(lines[i])
    ) {
      para.push(lines[i].trim())
      i++
    }
    blocks.push(`<p>${para.map(renderInlineMarkdown).join('<br />')}</p>`)
  }

  return blocks.join('\n')
}

/**
 * Zero-dependency Markdown -> readable plain text converter for short-form platforms.
 */
export function markdownToPlainText(markdown: string): string {
  return sanitizeForPublish(markdown)
    .replace(/\r\n/g, '\n')
    .replace(/```[\w]*\n([\s\S]*?)```/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^>\s?/gm, '')
    .replace(/!\[([^\]]*)\]\([^)]+\)/g, '$1')
    .replace(/\[([^\]]+)\]\((https?:\/\/[^)]+)\)/g, '$1 ($2)')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/~~([^~]+)~~/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

function htmlToPlainText(html: string): string {
  return sanitizeForPublish(
    String(html ?? '')
      .replace(/<\s*(?:br|\/p|\/div|\/li|\/h[1-6]|\/blockquote)\s*\/?>/gi, '\n')
      .replace(/<[^>]+>/g, '')
      .replace(/&nbsp;/gi, ' ')
      .replace(/&lt;/gi, '<')
      .replace(/&gt;/gi, '>')
      .replace(/&quot;/gi, '"')
      .replace(/&#39;/gi, "'")
      .replace(/&amp;/gi, '&'),
  )
}

async function isExecutableFile(filePath: string): Promise<boolean> {
  if (!filePath) return false
  try {
    if (!existsSync(filePath)) return false
    const st = statSync(filePath)
    if (!st.isFile()) return false
    if (process.platform === 'win32') return true
    await access(filePath, constants.X_OK)
    return true
  } catch {
    return false
  }
}

/**
 * Locate the `ego-browser` binary across common GUI-app paths (macOS `.app` launches
 * often omit `~/.local/bin` from `PATH`).
 */
export async function detectEgoBrowser(): Promise<string | null> {
  const home = homedir()
  const binName = process.platform === 'win32' ? 'ego-browser.exe' : 'ego-browser'
  const candidates: string[] = []

  if (process.env.EGO_BROWSER_BIN?.trim()) {
    candidates.push(process.env.EGO_BROWSER_BIN.trim())
  }
  candidates.push(
    join(home, '.local', 'bin', binName),
    join(home, '.local', 'share', 'ego', 'active_version_dir', 'Helpers', binName),
    '/opt/homebrew/bin/ego-browser',
    '/usr/local/bin/ego-browser',
  )
  const pathDirs = String(process.env.PATH || '').split(process.platform === 'win32' ? ';' : ':').filter(Boolean)
  for (const dir of pathDirs) {
    candidates.push(join(dir, binName))
  }

  const seen = new Set<string>()
  for (const p of candidates) {
    if (seen.has(p)) continue
    seen.add(p)
    if (await isExecutableFile(p)) return p
  }
  return null
}

function parseAdaptedJson(raw: string, fallbackPlatformId: string): {title: string, text: string, tags: string[]} {
  const trimmed = String(raw || '').trim()
  const stripped = trimmed
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim()
  try {
    const obj = JSON.parse(stripped)
    if (obj && typeof obj === 'object') {
      const title = sanitizeForPublish(String(obj.title || ''))
      const text = sanitizeForPublish(String(obj.text || obj.body || obj.content || ''))
      const tags = Array.isArray(obj.tags)
        ? obj.tags.map((t: any) => String(t || '').replace(/^#+/, '').trim()).filter(Boolean).slice(0, 8)
        : []
      if (title || text) return {title, text, tags}
    }
  } catch {}

  const lines = sanitizeForPublish(trimmed).split('\n').filter(Boolean)
  const first = lines[0]?.replace(/^(?:标题|Title)[：:]\s*/i, '').trim() || ''
  const rest = lines.slice(1).join('\n').trim()
  if (fallbackPlatformId === 'x' || fallbackPlatformId === 'weibo') {
    return {title: '', text: sanitizeForPublish(trimmed), tags: []}
  }
  return {title: first.slice(0, 40), text: rest || first, tags: []}
}

/**
 * Build the self-contained ESM script fed to `ego-browser nodejs -e ...`.
 * IMPORTANT:
 * - ego-browser is NOT Playwright (no `locator()`, `getByRole()`, `context()`).
 * - Script does not inherit env or cwd; payload is read from an absolute temp JSON path.
 * - NEVER clicks any publish/post/send button and NEVER calls `task.finish()`.
 */
function buildEgoOpenScript(taskSpaceName: string, url: string): string {
  const spaceLit = JSON.stringify(taskSpaceName)
  const urlLit = JSON.stringify(url)
  return `
const spaceName = ${spaceLit};
const targetUrl = ${urlLit};
async function acquireTask() {
  try {
    return await useTaskSpace(spaceName);
  } catch {
    try {
      return await createTaskSpace(spaceName);
    } catch {
      return await claimTaskSpace(spaceName);
    }
  }
}
const task = await acquireTask();
let page = null;
const tabs = await task.tabs().catch(() => []);
const targetHost = (() => { try { return new URL(targetUrl).hostname; } catch { return ""; } })();
const existing = tabs.find(t => {
  if (!t || !t.label) return false;
  try { return targetHost && new URL(t.url || "").hostname.endsWith(targetHost.replace(/^www\\./, "")); } catch { return false; }
});
if (existing && existing.label) {
  page = task.page(existing.label);
  const cur = await page.url().catch(() => "");
  if (!cur || cur === "about:blank") {
    await page.goto(targetUrl);
  }
} else {
  const blank = tabs.find(t => t && t.label && t.openedBy !== "unknown" && (!t.url || t.url === "about:blank"));
  page = blank ? task.page(blank.label) : await task.newPage();
  await page.goto(targetUrl);
}
const finalUrl = await page.url().catch(() => targetUrl);
const finalTitle = await page.title().catch(() => "");
console.log("__NF_PUBLISH_JSON__" + JSON.stringify({ ok: true, url: finalUrl, title: finalTitle }));
`.trim()
}

function buildEgoDispatchScript(payloadPath: string): string {
  const pathLit = JSON.stringify(payloadPath)
  return `
const fs = await import("node:fs/promises");
const payload = JSON.parse(await fs.readFile(${pathLit}, "utf8"));
const spaceName = payload.taskSpaceName || "noeflare-publish";
const targetUrl = payload.url;
async function acquireTask() {
  try {
    return await useTaskSpace(spaceName);
  } catch {
    try {
      return await createTaskSpace(spaceName);
    } catch {
      return await claimTaskSpace(spaceName);
    }
  }
}
const task = await acquireTask();
const tabs = await task.tabs().catch(() => []);
const targetHost = (() => { try { return new URL(targetUrl).hostname.replace(/^www\\./, ""); } catch { return ""; } })();
const matchTab = tabs.find(t => {
  if (!t || !t.label) return false;
  try { return targetHost && new URL(t.url || "").hostname.endsWith(targetHost); } catch { return false; }
});
const blankTab = !matchTab ? tabs.find(t => t && t.label && t.openedBy !== "unknown" && (!t.url || t.url === "about:blank")) : null;
const page = matchTab ? task.page(matchTab.label) : (blankTab ? task.page(blankTab.label) : await task.newPage());
const currentUrl = await page.url().catch(() => "");
const sameEditor = (() => {
  try {
    const a = new URL(currentUrl);
    const b = new URL(targetUrl);
    return a.hostname === b.hostname && a.pathname === b.pathname;
  } catch { return false; }
})();
if (!sameEditor) {
  await page.goto(targetUrl);
}
await page.waitForFunction(() => document.readyState === "interactive" || document.readyState === "complete", undefined, { timeout: 10000 }).catch(() => {});

const fillResult = await page.evaluate((p) => {
  const isVisible = (el) => {
    if (!el || !(el instanceof HTMLElement)) return false;
    const r = el.getBoundingClientRect();
    const st = window.getComputedStyle(el);
    return r.width > 0 && r.height > 0 && st.visibility !== "hidden" && st.display !== "none";
  };
  const setNativeValue = (el, val) => {
    if (!el) return false;
    el.focus();
    const proto = el.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
    if (setter) setter.call(el, val);
    else el.value = val;
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
    return true;
  };
  const pickFirst = (selectors) => {
    for (const sel of selectors) {
      const list = [...document.querySelectorAll(sel)];
      const hit = list.find(isVisible);
      if (hit) return hit;
    }
    return null;
  };
  const href = String(location.href || "");
  const hasPassword = !!pickFirst(['input[type="password"]']);
  const loginHint = /login|signin|passport|accounts\\.google/i.test(href);
  const titleSelectorsByPlatform = {
    wechat_mp: ['#title', 'textarea[placeholder*="标题"]', 'input[placeholder*="标题"]', '#js_title'],
    zhihu: ['textarea[placeholder*="请输入标题"]', 'input[placeholder*="标题"]', 'textarea.Input'],
    xiaohongshu: ['input[placeholder*="填写标题"]', 'input[placeholder*="标题"]'],
    weibo: [],
    x: [],
  };
  const bodySelectorsByPlatform = {
    wechat_mp: ['.ProseMirror[contenteditable="true"]', '#ueditor_0', '[contenteditable="true"].rich_media_content', 'div[contenteditable="true"]'],
    zhihu: ['.public-DraftEditor-content[contenteditable="true"]', '.ProseMirror[contenteditable="true"]', '[contenteditable="true"]'],
    xiaohongshu: ['.tiptap[contenteditable="true"]', '.ProseMirror[contenteditable="true"]', '.ql-editor[contenteditable="true"]', '[contenteditable="true"]', 'textarea[placeholder*="正文"]'],
    weibo: ['textarea[placeholder*="有什么新鲜事"]', 'textarea.Form_input_2gtXx', 'textarea'],
    x: ['[data-testid="tweetTextarea_0"][contenteditable="true"]', '[role="textbox"][contenteditable="true"]', '[contenteditable="true"]'],
  };
  const titleEl = p.title ? pickFirst(titleSelectorsByPlatform[p.platformId] || ['input[placeholder*="标题"]', 'textarea[placeholder*="标题"]']) : null;
  let filledTitle = false;
  if (titleEl && p.title) {
    if (titleEl.tagName === "INPUT" || titleEl.tagName === "TEXTAREA") {
      filledTitle = setNativeValue(titleEl, p.title);
    } else if (titleEl.isContentEditable) {
      titleEl.focus();
      document.execCommand("selectAll", false);
      filledTitle = document.execCommand("insertText", false, p.title);
      titleEl.dispatchEvent(new Event("input", { bubbles: true }));
    }
  }
  const bodyEl = (p.html || p.text) ? pickFirst(bodySelectorsByPlatform[p.platformId] || ['[contenteditable="true"]', 'textarea']) : null;
  let filledBody = false;
  if (bodyEl && (p.html || p.text)) {
    if (bodyEl.tagName === "TEXTAREA" || bodyEl.tagName === "INPUT") {
      filledBody = setNativeValue(bodyEl, p.text || "");
    } else if (bodyEl.isContentEditable) {
      bodyEl.focus();
      try {
        const dt = new DataTransfer();
        if (p.supportsHtml && p.html) dt.setData("text/html", p.html);
        dt.setData("text/plain", p.text || "");
        const evt = new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData: dt });
        bodyEl.dispatchEvent(evt);
        filledBody = true;
      } catch {}
      const afterLen = (bodyEl.textContent || "").trim().length;
      if (afterLen < Math.min(4, (p.text || "").trim().length)) {
        try {
          if (p.supportsHtml && p.html) {
            filledBody = document.execCommand("insertHTML", false, p.html) || filledBody;
          } else {
            filledBody = document.execCommand("insertText", false, p.text || "") || filledBody;
          }
          bodyEl.dispatchEvent(new Event("input", { bubbles: true }));
        } catch {}
      }
    }
  }
  const needsLogin = (hasPassword || loginHint) && !filledTitle && !filledBody;
  return { filledTitle, filledBody, needsLogin, url: href, hasFileInput: !!document.querySelector('input[type="file"]') };
}, payload);

let uploadedImages = 0;
if (Array.isArray(payload.images) && payload.images.length > 0 && fillResult.hasFileInput && !fillResult.needsLogin) {
  try {
    await page.setInputFiles('input[type="file"]', payload.images);
    uploadedImages = payload.images.length;
  } catch {}
}

// Intentionally DO NOT click any publish/post/submit button and DO NOT call task.finish().
console.log("__NF_PUBLISH_JSON__" + JSON.stringify({ ok: true, ...fillResult, uploadedImages }));
`.trim()
}

function extractMarkerJson<T>(stdout: string): T | null {
  const lines = String(stdout || '').split('\n')
  for (let i = lines.length - 1; i >= 0; i--) {
    const idx = lines[i].indexOf('__NF_PUBLISH_JSON__')
    if (idx >= 0) {
      try { return JSON.parse(lines[i].slice(idx + '__NF_PUBLISH_JSON__'.length)) as T } catch {}
    }
  }
  return null
}

/**
 * Cordis Service: Multi-Platform Semi-Automated Publishing (`ego lite` primary, built-in `<webview>` fallback).
 * Strictly NEVER clicks any final publish/post/send button and NEVER closes user review tabs.
 */
export class PublishService extends Service {
  static inject = ['rpc', 'host', 'llm', 'settings', 'memory', 'works']
  private file: string

  constructor(ctx: Context, opts: {dataDir: string}) {
    super(ctx, 'publish')
    this.file = join(opts.dataDir, 'publish.json')
  }

  private async loadConfig(): Promise<PublishSettings> {
    const raw = await readJSON<Partial<PublishSettings>>(this.file, DEFAULT_SETTINGS)
    const target: PublishTarget = raw?.target === 'ego' || raw?.target === 'builtin' ? raw.target : 'auto'
    const taskSpaceName = String(raw?.taskSpaceName || 'noeflare-publish').trim().slice(0, 64) || 'noeflare-publish'
    const platforms = raw?.platforms && typeof raw.platforms === 'object' ? raw.platforms : {}
    return {
      schema: 1,
      enabled: raw?.enabled !== false,
      target,
      taskSpaceName,
      platforms,
    }
  }

  private resolvePlatforms(cfg: PublishSettings): PublishPlatform[] {
    return PUBLISH_PLATFORMS.map(p => {
      const ov = cfg.platforms?.[p.id] || {}
      const customUrl = typeof ov.customUrl === 'string' && /^https?:\/\//i.test(ov.customUrl) ? ov.customUrl : ''
      return {
        ...p,
        editorUrl: customUrl || p.editorUrl,
        enabled: ov.enabled !== false,
      }
    })
  }

  private getPlatform(cfg: PublishSettings, platformId: string): PublishPlatform {
    const id = String(platformId || '').trim()
    const hit = this.resolvePlatforms(cfg).find(p => p.id === id)
    if (!hit) fail('E_INVALID', `不支持的发布平台：${id || '(空)'}`)
    return hit!
  }

  async status(): Promise<PublishStatus> {
    const cfg = await this.loadConfig()
    const egoPath = await detectEgoBrowser()
    return {
      enabled: cfg.enabled,
      target: cfg.target,
      taskSpaceName: cfg.taskSpaceName,
      egoAvailable: !!egoPath,
      egoPath,
      platforms: this.resolvePlatforms(cfg),
    }
  }

  async configure(patch: Partial<PublishSettings> = {}): Promise<PublishStatus> {
    const cur = await this.loadConfig()
    const next: PublishSettings = {
      schema: 1,
      enabled: patch.enabled !== undefined ? !!patch.enabled : cur.enabled,
      target: patch.target === 'auto' || patch.target === 'ego' || patch.target === 'builtin' ? patch.target : cur.target,
      taskSpaceName: patch.taskSpaceName !== undefined
        ? (String(patch.taskSpaceName || '').trim().slice(0, 64) || 'noeflare-publish')
        : cur.taskSpaceName,
      platforms: patch.platforms && typeof patch.platforms === 'object'
        ? {...cur.platforms, ...patch.platforms}
        : cur.platforms,
    }
    await writeJSON(this.file, next)
    return this.status()
  }

  async openPlatform(input: {platformId?: string, mode?: 'login' | 'editor'} = {}) {
    const cfg = await this.loadConfig()
    const platform = this.getPlatform(cfg, String(input?.platformId || ''))
    const url = input?.mode === 'editor' ? platform.editorUrl : platform.loginUrl
    const egoPath = await detectEgoBrowser()
    const shouldUseEgo = cfg.target === 'ego' || (cfg.target === 'auto' && !!egoPath)

    if (shouldUseEgo) {
      if (!egoPath) fail('E_UNAVAILABLE', '未检测到 ego lite / ego-browser，请在「自动操作」设置中切换为「自动优先」或「仅内置浏览器」。')
      const script = buildEgoOpenScript(cfg.taskSpaceName, url)
      const {stdout} = await execFileAsync(egoPath!, ['nodejs', '-e', script], {
        timeout: 30_000,
        maxBuffer: 2 * 1024 * 1024,
      })
      const parsed = extractMarkerJson<{ok?: boolean, url?: string, title?: string}>(stdout)
      return {
        ok: true,
        engine: 'ego' as const,
        platformId: platform.id,
        url: parsed?.url || url,
        title: parsed?.title || platform.name,
      }
    }

    const res = await this.ctx.host.hostRequest<{ok?: boolean, url?: string, title?: string}>('host/browserOpen', {
      url,
      title: platform.name,
    }, 10_000)
    return {
      ok: true,
      engine: 'builtin' as const,
      platformId: platform.id,
      url: res?.url || url,
      title: res?.title || platform.name,
    }
  }

  async adapt(input: PublishAdaptInput = {}): Promise<PublishAdaptResult> {
    const cfg = await this.loadConfig()
    const platform = this.getPlatform(cfg, String(input?.platformId || 'xiaohongshu'))
    let rawTitle = String(input?.title || '')
    let rawContent = String(input?.content || '')

    if ((!rawContent.trim() || !rawTitle.trim()) && input?.workId && input?.spaceId) {
      const work = await this.ctx.works.read(String(input.spaceId), String(input.workId))
      if (!rawTitle.trim()) rawTitle = work.title || ''
      if (!rawContent.trim()) rawContent = work.body || ''
    }

    const title = sanitizeForPublish(rawTitle)
    const content = sanitizeForPublish(rawContent)
    if (!title && !content) fail('E_INVALID', '没有可用于改写的标题或正文')

    const settings = await this.ctx.settings.get()
    if (!settings?.provider || !settings?.model) {
      fail('E_PROVIDER', '尚未配置默认模型供应商或模型，请先前往「设置 → 模型供应商」完成配置。')
    }

    const profile = await this.ctx.memory.profile().catch(() => '')
    const targetGuide = platform.id === 'xiaohongshu'
      ? '目标平台：小红书图文。标题不超过 20 字（有网感但不夸张），正文 200-600 字，分段清爽、适量使用少量自然表情，附 3-6 个话题标签。'
      : platform.id === 'weibo'
        ? '目标平台：微博。无需标题，正文 120-350 字，直奔核心观点与金句，结尾可附 1-3 个话题标签。'
        : platform.id === 'x'
          ? '目标平台：X / Twitter。无需标题，精炼为 280 字符以内（中文约 100-140 字），观点锐利克制，附 1-3 个简短标签。'
          : `目标平台：${platform.name}。保留作者核心观点与逻辑，优化为可直接发布的标题、正文与标签。`

    const system = [
      '你是 Noe，作者的长期创作伙伴。请把长文改写为适合指定社交平台发布的短图文版本。',
      '严格要求：',
      '1. 只输出 JSON 对象，格式为 {"title":"...","text":"...","tags":["标签1","标签2"]}，不要附加解释或多余文字。',
      '2. 绝不包含任何 [@q-...] 引用标记。',
      '3. 忠于原文事实与作者语气，不要编造数据或夸大承诺。',
      targetGuide,
      input.tone ? `语气要求：${String(input.tone).slice(0, 80)}` : '',
      profile ? `<writing_profile>\n${profile.slice(0, 2000)}\n</writing_profile>` : '',
    ].filter(Boolean).join('\n\n')

    const user = [
      title ? `原标题：${title}` : '',
      `原文正文：\n${truncate(content, 10000)}`,
    ].filter(Boolean).join('\n\n')

    let res: {text?: string, model?: string}
    try {
      res = await this.ctx.llm.chat(
        {provider: settings.provider, model: settings.model},
        {
          messages: [{role: 'system', content: system}, {role: 'user', content: user}],
          temperature: 0.65,
          maxTokens: 1600,
        },
      )
    } catch (e: any) {
      const msg = e?.message || String(e)
      fail('E_PROVIDER', `智能改写调用模型失败：${msg}`)
    }

    const outText = String(res!.text || '').trim()
    if (!outText) fail('E_PROVIDER', '模型没有返回可用内容，请检查模型配置后重试。')
    const parsed = parseAdaptedJson(outText, platform.id)
    return {
      platformId: platform.id,
      title: parsed.title,
      text: parsed.text,
      tags: parsed.tags,
      model: String(res!.model || settings.model),
    }
  }

  async dispatch(input: PublishDispatchInput): Promise<PublishDispatchResult> {
    const cfg = await this.loadConfig()
    if (!cfg.enabled) {
      fail('E_INVALID', '半自动多平台分发已在设置中关闭，请先在「设置 → 自动操作」中开启。')
    }
    const platform = this.getPlatform(cfg, String(input?.platformId || ''))
    const cleanTitle = sanitizeForPublish(String(input?.title || ''))
    const rawMarkdown = typeof input?.markdown === 'string' ? input.markdown : ''
    const rawText = typeof input?.text === 'string' ? input.text : ''
    const rawHtml = typeof input?.html === 'string' ? input.html : ''

    const cleanHtml = rawHtml
      ? rawHtml.replace(CITE_MARKER_RE, '').trim()
      : (rawMarkdown ? markdownToHtml(rawMarkdown) : markdownToHtml(rawText))
    const cleanText = rawText
      ? sanitizeForPublish(rawText)
      : (rawMarkdown ? markdownToPlainText(rawMarkdown) : htmlToPlainText(cleanHtml))

    if (!cleanTitle && !cleanText && !cleanHtml) {
      fail('E_INVALID', '没有可分发的标题或正文')
    }

    const validImages = Array.isArray(input?.images)
      ? input.images
          .map(p => String(p || '').trim())
          .filter(p => p && existsSync(p))
          .slice(0, 9)
      : []

    const egoPath = await detectEgoBrowser()
    const useEgo = cfg.target === 'ego' || (cfg.target === 'auto' && !!egoPath)

    if (useEgo) {
      if (!egoPath) {
        fail('E_UNAVAILABLE', '未检测到 ego lite / ego-browser，请在「设置 → 自动操作」中切换为「自动优先」或「仅内置浏览器」。')
      }
      const payloadFile = join(tmpdir(), `noeflare-publish-${shortId('pub')}-${now()}.json`)
      const payload = {
        taskSpaceName: cfg.taskSpaceName,
        platformId: platform.id,
        url: platform.editorUrl,
        title: cleanTitle,
        html: cleanHtml,
        text: cleanText,
        supportsHtml: platform.supportsHtml,
        images: validImages,
      }
      try {
        await writeFile(payloadFile, JSON.stringify(payload), {encoding: 'utf8', mode: 0o600})
        const script = buildEgoDispatchScript(payloadFile)
        const {stdout} = await execFileAsync(egoPath!, ['nodejs', '-e', script], {
          timeout: 60_000,
          maxBuffer: 4 * 1024 * 1024,
        })
        const parsed = extractMarkerJson<any>(stdout) || {}
        const needsLogin = !!parsed.needsLogin
        return {
          ok: true,
          engine: 'ego',
          platformId: platform.id,
          url: parsed.url || platform.editorUrl,
          filledTitle: !!parsed.filledTitle,
          filledBody: !!parsed.filledBody,
          uploadedImages: Number(parsed.uploadedImages || 0),
          needsLogin,
          message: needsLogin
            ? `已在 ego lite 打开 ${platform.name}，检测到未登录状态，请先完成登录后再填充。`
            : `已在 ego lite 的「${cfg.taskSpaceName}」空间打开 ${platform.name} 草稿（不会自动点击发布按钮）。`,
        }
      } finally {
        await rm(payloadFile, {force: true}).catch(() => {})
      }
    }

    const hostRes = await this.ctx.host.hostRequest<any>('host/browserPublishFill', {
      platformId: platform.id,
      url: platform.editorUrl,
      title: cleanTitle,
      html: cleanHtml,
      text: cleanText,
      supportsHtml: platform.supportsHtml,
      images: validImages,
    }, 25_000)

    return {
      ok: true,
      engine: 'builtin',
      platformId: platform.id,
      url: hostRes?.url || platform.editorUrl,
      filledTitle: !!hostRes?.filledTitle,
      filledBody: !!hostRes?.filledBody,
      needsLogin: !!hostRes?.needsLogin,
      clipboardCopied: hostRes?.clipboardCopied !== false,
      message: hostRes?.message || `已在内置浏览器打开 ${platform.name}，正文已复制到剪贴板兜底（不会自动点击发布按钮）。`,
    }
  }
}

/**
 * Cordis Vertical Plugin: Multi-Platform Semi-Automated Publishing RPCs.
 * Mount in `kernel.ts` with: `await ctx.plugin(publishPlugin, { dataDir: opts.dataDir })`
 */
export const publishPlugin = {
  name: 'plugin-publish',
  inject: ['rpc', 'host', 'llm', 'settings', 'memory', 'works'],
  apply(ctx: Context, opts: {dataDir?: string} = {}) {
    const svc = (ctx as any).publish as PublishService | undefined
      || (opts.dataDir ? new PublishService(ctx, {dataDir: opts.dataDir}) : undefined)
    if (!svc) fail('E_INTERNAL', 'publishPlugin 缺少 dataDir 参数')

    const m = (name: string, handler: (p: any) => any, description?: string) =>
      ctx.rpc.method(name, handler, {description, plugin: 'plugin-publish'})

    m('publish.status', () => svc!.status(), '获取多平台半自动分发状态、ego lite 探测结果与平台列表')
    m('publish.configure', p => svc!.configure(p || {}), '更新并保存多平台分发配置（publish.json）')
    m('publish.openPlatform', p => svc!.openPlatform(p || {}), '在 ego lite 或内置浏览器打开指定平台登录/编辑页')
    m('publish.adapt', p => svc!.adapt(p || {}), '读取写作档案并调用模型将长文改写为适合短图文平台的标题、正文与标签')
    m('publish.dispatch', p => svc!.dispatch(p || {}), '剥离 [@q-...] 引用标记并向 ego lite 或内置浏览器半自动填充草稿（绝不自动发布）')
  },
}
