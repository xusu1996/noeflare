import {Context} from 'cordis'
import {execFile} from 'node:child_process'
import {rm, writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {promisify} from 'node:util'
import {fail} from '../core/errors.ts'
import {KeyedMutex, now, shortId, truncate} from '../core/util.ts'
import type {CorpusStore} from '../domain/corpus.ts'
import type {Llm} from '../agent/llm.ts'
import {
  toLocalDateKey,
  type AccountLoginStatus,
  type AccountSnapshot,
  type ChannelAccount,
  type ChannelPost,
  type CollectionSchedule,
  type UpsertChannelPostInput,
  type WorkBinding,
  type WorkBindingStatus,
} from '../domain/media-ledger.ts'
import {PUBLISH_PLATFORMS} from './publish.ts'

const execFileAsync = promisify(execFile)

export interface MediaPlatformMeta {
  id: string
  name: string
  short: string
  shortName: string
  color: string
  creatorUrl: string
  loginUrl: string
  editorUrl: string
}

export interface EnrichedChannelAccount extends ChannelAccount {
  platformName: string
  platformLabel: string
  platformShort: string
  color: string
  creatorUrl: string
  boundWorksCount: number
  publishedWorksCount: number
  onlinePostsCount: number
  delta7d: number
  delta30d: number
}

export interface EnrichedWorkBinding extends WorkBinding {
  platformName: string
  platformShort: string
  color: string
  accountName: string
  accountHandle: string
}

export interface EnrichedChannelPost extends ChannelPost {
  platformName: string
  platformShort: string
  color: string
  accountName: string
  accountHandle: string
  accountAvatarUrl: string
  matchedWorkTitle: string
}

export interface WorkBindingBadgeItem {
  id: string
  platformId: string
  platformName: string
  platformShort: string
  color: string
  accountId: string
  accountName: string
  status: string
  publishedUrl: string
  views: number
  likes: number
  comments: number
}

export interface ResolvedPreviewPost {
  remotePostId?: string
  url: string
  title: string
  excerpt?: string
  coverUrl?: string
  publishedAt?: number
  publishedLabel?: string
  views?: number
  likes?: number
  comments?: number
  saves?: number
}

export interface ResolvedAccountProfile {
  platformId: string
  platformName: string
  platformShort: string
  color: string
  displayName: string
  handle: string
  avatarUrl: string
  homeUrl: string
  loginStatus: AccountLoginStatus
  followers: number
  totalPosts: number
  totalViews: number
  totalInteractions: number
  notes: string
  previewPosts: ResolvedPreviewPost[]
  method: 'ego' | 'fetch' | 'heuristic'
  aiEnhanced: boolean
  warning?: string
}

export interface MediaOverviewResult {
  summary: {
    accountCount: number
    platformCount: number
    totalFollowers: number
    netFollowersDelta: number
    publishedBindingsCount: number
    totalBoundWorksCount: number
    totalViews: number
    totalInteractions: number
  }
  accounts: EnrichedChannelAccount[]
  bindings: EnrichedWorkBinding[]
  posts: EnrichedChannelPost[]
  postsCountByAccount: Record<string, number>
  snapshotsByAccount: Record<string, AccountSnapshot[]>
  schedule: CollectionSchedule
  platforms: MediaPlatformMeta[]
}

const PLATFORM_EXTRAS: Record<string, {color: string, short: string, creatorUrl: string}> = {
  wechat_mp: {color: '#07c160', short: '公众号', creatorUrl: 'https://mp.weixin.qq.com/'},
  zhihu: {color: '#0066ff', short: '知乎', creatorUrl: 'https://www.zhihu.com/creator'},
  bilibili_article: {color: '#fb7299', short: 'B站', creatorUrl: 'https://member.bilibili.com/platform/home'},
  douyin: {color: '#2b2b2e', short: '抖音', creatorUrl: 'https://creator.douyin.com/creator-micro/home'},
  xiaohongshu: {color: '#ff2442', short: '小红书', creatorUrl: 'https://creator.xiaohongshu.com/new/home'},
  weibo: {color: '#e6162d', short: '微博', creatorUrl: 'https://weibo.com/'},
  x: {color: '#2b2b2e', short: 'X', creatorUrl: 'https://x.com/home'},
  jike: {color: '#b89600', short: '即刻', creatorUrl: 'https://web.okjike.com/'},
}

const EXTRA_NON_PUBLISH_PLATFORMS: Record<string, MediaPlatformMeta> = {
  youtube: {
    id: 'youtube',
    name: 'YouTube',
    short: 'YouTube',
    shortName: 'YouTube',
    color: '#ff0000',
    creatorUrl: 'https://studio.youtube.com/',
    loginUrl: 'https://www.youtube.com/',
    editorUrl: 'https://studio.youtube.com/',
  },
}

export const MEDIA_PLATFORMS: MediaPlatformMeta[] = PUBLISH_PLATFORMS.map(p => {
  const extra = PLATFORM_EXTRAS[p.id] || {color: '#8a6a4a', short: p.shortName, creatorUrl: p.loginUrl}
  return {
    id: p.id,
    name: p.name,
    short: extra.short,
    shortName: p.shortName,
    color: extra.color,
    creatorUrl: extra.creatorUrl,
    loginUrl: p.loginUrl,
    editorUrl: p.editorUrl,
  }
})

const PLATFORM_MAP = new Map<string, MediaPlatformMeta>([
  ...MEDIA_PLATFORMS.map(p => [p.id, p] as const),
  ...Object.entries(EXTRA_NON_PUBLISH_PLATFORMS),
])

export function resolvePlatformMeta(platformId: string): MediaPlatformMeta {
  const id = String(platformId || '').trim()
  const hit = PLATFORM_MAP.get(id)
  if (hit) return hit
  const short = id.slice(0, 6) || '自定义'
  return {
    id: id || 'custom',
    name: id || '自定义渠道',
    short,
    shortName: short,
    color: '#8a6a4a',
    creatorUrl: '',
    loginUrl: '',
    editorUrl: '',
  }
}

const BINDING_STATUS_ORDER: Record<string, number> = {
  published: 0,
  draft_filled: 1,
  planned: 2,
  archived: 3,
}

const POLITE_BROWSER_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36'

/**
 * Parse human-formatted Chinese/English numbers like `"1.28万"`, `"3.5w"`, `"12,480"`, `"9.2k"`.
 */
export function parseMetricNumber(raw: unknown): number | null {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw >= 0) {
    return Math.round(raw)
  }
  const s = String(raw ?? '').trim().replace(/,/g, '')
  if (!s) return null
  const m = s.match(/^([0-9]+(?:\.[0-9]+)?)\s*(亿|万|w|W|k|K|m|M)?\+?$/i)
  if (!m) return null
  const num = Number(m[1])
  if (!Number.isFinite(num) || num < 0) return null
  const unit = (m[2] || '').toLowerCase()
  const mult = unit === '亿'
    ? 100_000_000
    : unit === '万' || unit === 'w'
      ? 10_000
      : unit === 'm'
        ? 1_000_000
        : unit === 'k'
          ? 1_000
          : 1
  return Math.round(num * mult)
}

export interface DetectedUrlRoute {
  normalizedUrl: string
  platformId: string
  platform: MediaPlatformMeta
  handleHint: string
  canonicalHomeUrl: string
  isArticleUrl: boolean
}

function safeDecodeURIComponent(raw: string): string {
  try {
    return decodeURIComponent(raw)
  } catch {
    return raw
  }
}

/**
 * Step 1: Deterministic URL platform & handle router.
 * Supports profile URLs AND single published article/post URLs (including WeChat MP `mp.weixin.qq.com/s/...`).
 */
export function detectPlatformFromUrl(rawInput: string): DetectedUrlRoute {
  let trimmed = String(rawInput || '').trim()
  if (!trimmed) fail('E_INVALID', '请粘贴账号主页链接或作品链接')

  // Extract first http(s) URL if user pasted share text like "小红书主页 https://..."
  const embedded = trimmed.match(/https?:\/\/[^\s<>"'`]+/i)
  if (embedded) {
    trimmed = embedded[0].replace(/[),。，；;!！?？]+$/, '')
  } else if (/^[a-z0-9.-]+\.[a-z]{2,}(?:\/|$)/i.test(trimmed)) {
    trimmed = 'https://' + trimmed
  }

  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    fail('E_INVALID', '链接格式无效，请输入完整的 http:// 或 https:// 链接')
  }
  if (!/^https?:$/i.test(parsed!.protocol)) {
    fail('E_INVALID', '仅支持 http 或 https 网页链接')
  }

  const host = parsed!.hostname.toLowerCase().replace(/^www\./, '')
  const path = parsed!.pathname || '/'
  const segments = path.split('/').filter(Boolean).map(safeDecodeURIComponent)
  const normalizedUrl = parsed!.toString()

  let platformId = 'custom'
  let handleHint = ''
  let canonicalHomeUrl = normalizedUrl
  let isArticleUrl = false

  if (host === 'mp.weixin.qq.com' || host.endsWith('.mp.weixin.qq.com')) {
    platformId = 'wechat_mp'
    isArticleUrl = path.startsWith('/s') || parsed!.searchParams.has('__biz')
    const biz = parsed!.searchParams.get('__biz') || ''
    if (biz) handleHint = biz.slice(0, 24)
    canonicalHomeUrl = normalizedUrl
  } else if (host === 'zhihu.com' || host.endsWith('.zhihu.com')) {
    platformId = 'zhihu'
    if (host === 'zhuanlan.zhihu.com') {
      if (segments[0] === 'p') {
        isArticleUrl = true
      } else if (segments[0]) {
        handleHint = segments[0]
        canonicalHomeUrl = `https://zhuanlan.zhihu.com/${encodeURIComponent(segments[0])}`
      }
    } else if ((segments[0] === 'people' || segments[0] === 'org') && segments[1]) {
      handleHint = segments[1]
      canonicalHomeUrl = `https://www.zhihu.com/${segments[0]}/${encodeURIComponent(segments[1])}`
    } else if (segments[0] === 'question' || segments[0] === 'pin' || segments[0] === 'zvideo') {
      isArticleUrl = true
    }
  } else if (host === 'bilibili.com' || host.endsWith('.bilibili.com') || host === 'b23.tv') {
    platformId = 'bilibili_article'
    if (host === 'space.bilibili.com' && segments[0]) {
      handleHint = segments[0]
      canonicalHomeUrl = `https://space.bilibili.com/${encodeURIComponent(segments[0])}`
    } else {
      isArticleUrl = true
    }
  } else if (host === 'xiaohongshu.com' || host.endsWith('.xiaohongshu.com') || host === 'xhslink.com') {
    platformId = 'xiaohongshu'
    if (segments[0] === 'user' && segments[1] === 'profile' && segments[2]) {
      handleHint = segments[2]
      canonicalHomeUrl = `https://www.xiaohongshu.com/user/profile/${encodeURIComponent(segments[2])}`
    } else {
      isArticleUrl = true
    }
  } else if (host === 'douyin.com' || host.endsWith('.douyin.com') || host === 'iesdouyin.com') {
    platformId = 'douyin'
    if (segments[0] === 'user' && segments[1] && segments[1] !== 'self') {
      handleHint = segments[1]
      canonicalHomeUrl = `https://www.douyin.com/user/${encodeURIComponent(segments[1])}`
    } else {
      isArticleUrl = true
    }
  } else if (host === 'weibo.com' || host === 'weibo.cn' || host.endsWith('.weibo.com') || host.endsWith('.weibo.cn')) {
    platformId = 'weibo'
    if (segments[0] === 'u' && segments[1]) {
      handleHint = segments[1]
      canonicalHomeUrl = `https://weibo.com/u/${encodeURIComponent(segments[1])}`
    } else if (segments[0] === 'n' && segments[1]) {
      handleHint = segments[1]
      canonicalHomeUrl = `https://weibo.com/n/${encodeURIComponent(segments[1])}`
    } else if (segments[0] && !['status', 'detail', 'tv', 'ttarticle', 'p'].includes(segments[0])) {
      handleHint = segments[0]
      if (segments[1]) {
        isArticleUrl = true
        canonicalHomeUrl = `https://weibo.com/${encodeURIComponent(segments[0])}`
      } else {
        canonicalHomeUrl = `https://weibo.com/${encodeURIComponent(segments[0])}`
      }
    } else {
      isArticleUrl = true
    }
  } else if (host === 'x.com' || host === 'twitter.com' || host.endsWith('.twitter.com')) {
    platformId = 'x'
    const reserved = new Set(['home', 'explore', 'i', 'search', 'settings', 'notifications', 'messages', 'compose', 'intent'])
    if (segments[0] && !reserved.has(segments[0].toLowerCase())) {
      handleHint = segments[0].replace(/^@/, '')
      canonicalHomeUrl = `https://x.com/${encodeURIComponent(handleHint)}`
      if (segments[1] === 'status' || segments[1] === 'article') {
        isArticleUrl = true
      }
    } else {
      isArticleUrl = true
    }
  } else if (host === 'okjike.com' || host.endsWith('.okjike.com')) {
    platformId = 'jike'
    if ((segments[0] === 'u' || segments[0] === 'users') && segments[1]) {
      handleHint = segments[1]
      canonicalHomeUrl = `https://web.okjike.com/u/${encodeURIComponent(segments[1])}`
    } else {
      isArticleUrl = true
    }
  } else if (host === 'youtube.com' || host.endsWith('.youtube.com') || host === 'youtu.be') {
    platformId = 'youtube'
    if (segments[0]?.startsWith('@')) {
      handleHint = segments[0].slice(1)
      canonicalHomeUrl = `https://www.youtube.com/${segments[0]}`
    } else if ((segments[0] === 'channel' || segments[0] === 'c' || segments[0] === 'user') && segments[1]) {
      handleHint = segments[1]
      canonicalHomeUrl = `https://www.youtube.com/${segments[0]}/${encodeURIComponent(segments[1])}`
    } else {
      isArticleUrl = true
    }
  } else {
    platformId = 'custom'
    handleHint = segments[0]?.replace(/^@/, '') || host.split('.')[0] || ''
  }

  return {
    normalizedUrl,
    platformId,
    platform: resolvePlatformMeta(platformId),
    handleHint: handleHint.slice(0, 80),
    canonicalHomeUrl,
    isArticleUrl,
  }
}

// ── HTML & Text Extraction Helpers ──────────────────────────────────────────

function decodeHtmlEntities(raw: string): string {
  return String(raw || '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex) => {
      const code = parseInt(hex, 16)
      return Number.isFinite(code) ? String.fromCodePoint(code) : ''
    })
    .replace(/&#(\d+);/g, (_m, dec) => {
      const code = parseInt(dec, 10)
      return Number.isFinite(code) ? String.fromCodePoint(code) : ''
    })
}

function stripTagsToText(html: string): string {
  return decodeHtmlEntities(
    String(html || '')
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim(),
  )
}

function extractMetaContent(html: string, attrName: 'property' | 'name', value: string): string {
  const esc = value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const re1 = new RegExp(`<meta[^>]+${attrName}=["']${esc}["'][^>]+content=["']([^"']*)["']`, 'i')
  const m1 = html.match(re1)
  if (m1?.[1]) return decodeHtmlEntities(m1[1]).trim()
  const re2 = new RegExp(`<meta[^>]+content=["']([^"']*)["'][^>]+${attrName}=["']${esc}["']`, 'i')
  const m2 = html.match(re2)
  if (m2?.[1]) return decodeHtmlEntities(m2[1]).trim()
  return ''
}

function cleanProfileTitle(rawTitle: string, platformId: string): string {
  let t = String(rawTitle || '').replace(/\s+/g, ' ').trim()
  if (!t) return ''
  // Remove common Chinese/English platform suffixes
  const suffixes = [
    /\s*[-_|·—]\s*(?:知乎|Zhihu|哔哩哔哩|bilibili|小红书|抖音|微博|Weibo|即刻|YouTube|X|Twitter).*$/i,
    /的(?:个人主页|知乎主页|个人空间|微博|小红书|抖音|即刻主页).*$/i,
    /\s*\(@[^)]+\)\s*\/\s*X$/i,
    /\s*on\s+X$/i,
  ]
  for (const re of suffixes) {
    const next = t.replace(re, '').trim()
    if (next.length >= 1) t = next
  }
  if (platformId === 'wechat_mp' && /微信公众平台/.test(t)) return ''
  return t.slice(0, 80)
}

function detectAuthGateText(url: string, title: string, bodyText: string, hasPassword = false): {
  gated: boolean
  reason?: string
} {
  const u = String(url || '')
  const t = String(title || '')
  const b = String(bodyText || '').slice(0, 4000)
  const isLoginUrl = /(?:\/login|\/signin|passport\.|\/i\/flow\/login|\/verify|captcha|waf|antispam|sec\.|access_denied)/i.test(u)
  const isSecurityText =
    /(?:安全验证|环境异常|请完成(?:安全)?验证|滑块验证|人机验证|访问过于频繁|请拖动滑块|验证身份|verify you are human|captcha)/i.test(t + '\n' + b.slice(0, 1200))
  const isLoginWall =
    /^(?:登录|扫码登录|请登录|账号登录|登录\/注册|Sign in|Log in)/im.test(b.slice(0, 600)) ||
    /^(?:登录|扫码登录|安全验证|Sign in|Log in)/i.test(t.trim())

  if (isSecurityText) {
    return {gated: true, reason: '登录已过期或触发平台安全校验，请前往浏览器重新登录'}
  }
  if (hasPassword || isLoginUrl || isLoginWall) {
    return {gated: true, reason: '登录已过期，请前往浏览器重新登录'}
  }
  return {gated: false}
}

function extractMetricsFromText(bodyText: string): {
  followers: number | null
  totalPosts: number | null
  totalViews: number | null
  totalInteractions: number | null
} {
  const text = String(bodyText || '').slice(0, 16000)
  const extractPair = (patterns: RegExp[]) => {
    for (const re of patterns) {
      const m = text.match(re)
      if (m?.[1]) {
        const n = parseMetricNumber(m[1])
        if (n !== null && n >= 0) return n
      }
    }
    return null
  }
  const numToken = '([0-9][0-9,]*(?:\\.[0-9]+)?\\s*(?:亿|万|w|W|k|K|m|M)?\\+?)'
  return {
    followers: extractPair([
      new RegExp('(?:粉丝数?|总粉丝|关注者|订阅者|Followers|Subscribers)[\\s:：\\n]{0,12}' + numToken, 'i'),
      new RegExp(numToken + '[\\s\\n]{0,8}(?:粉丝|关注者|订阅者|Followers|Subscribers)', 'i'),
    ]),
    totalPosts: extractPair([
      new RegExp('(?:作品数?|笔记数?|文章数?|内容数?|投稿数?|总发布|回答数?|Posts|Videos)[\\s:：\\n]{0,12}' + numToken, 'i'),
      new RegExp(numToken + '[\\s\\n]{0,8}(?:篇作品|条笔记|篇内容|篇文章|投稿|个视频|回答)', 'i'),
    ]),
    totalViews: extractPair([
      new RegExp('(?:总?阅读量?|总?播放量?|浏览量?|展现量?|Views)[\\s:：\\n]{0,12}' + numToken, 'i'),
      new RegExp(numToken + '[\\s\\n]{0,8}(?:阅读|播放|浏览)', 'i'),
    ]),
    totalInteractions: extractPair([
      new RegExp('(?:获赞与收藏|总?获赞|总?互动量?|赞藏|获赞数?|点赞数?)[\\s:：\\n]{0,12}' + numToken, 'i'),
      new RegExp(numToken + '[\\s\\n]{0,8}(?:获赞与收藏|获赞|赞藏)', 'i'),
    ]),
  }
}

interface RawPageExtract {
  ok: boolean
  url?: string
  title?: string
  needsLogin?: boolean
  authGateReason?: string
  displayName?: string
  handle?: string
  avatarUrl?: string
  bio?: string
  followers?: number | null
  totalPosts?: number | null
  totalViews?: number | null
  totalInteractions?: number | null
  previewPosts?: ResolvedPreviewPost[]
  visibleText?: string
  error?: string
}

function sanitizePreviewPosts(rawPosts: unknown, baseUrl: string): ResolvedPreviewPost[] {
  if (!Array.isArray(rawPosts)) return []
  const seen = new Set<string>()
  const out: ResolvedPreviewPost[] = []
  for (const item of rawPosts) {
    if (!item || typeof item !== 'object') continue
    const rawTitle = String((item as any).title || '').replace(/\s+/g, ' ').trim()
    let rawUrl = String((item as any).url || '').trim()
    if (!rawTitle || rawTitle.length < 2) continue
    if (!rawUrl) continue
    try {
      rawUrl = new URL(rawUrl, baseUrl).toString()
    } catch {
      continue
    }
    if (!/^https?:\/\//i.test(rawUrl)) continue
    if (seen.has(rawUrl)) continue
    seen.add(rawUrl)

    let coverUrl = String((item as any).coverUrl || (item as any).cover_url || '').trim()
    if (coverUrl) {
      try {
        coverUrl = new URL(coverUrl, baseUrl).toString()
        if (!/^https?:\/\//i.test(coverUrl)) coverUrl = ''
      } catch {
        coverUrl = ''
      }
    }

    const rawPubAt = Number((item as any).publishedAt || (item as any).published_at || 0)
    const publishedAt = Number.isFinite(rawPubAt) && rawPubAt > 0 ? Math.round(rawPubAt) : 0

    out.push({
      remotePostId: String((item as any).remotePostId || (item as any).remote_post_id || '').trim().slice(0, 128),
      url: rawUrl.slice(0, 2000),
      title: rawTitle.slice(0, 300),
      excerpt: String((item as any).excerpt || '').replace(/\s+/g, ' ').trim().slice(0, 600),
      coverUrl: coverUrl.slice(0, 2000),
      publishedAt,
      publishedLabel: String((item as any).publishedLabel || (item as any).published_label || '').trim().slice(0, 64),
      views: parseMetricNumber((item as any).views) ?? 0,
      likes: parseMetricNumber((item as any).likes) ?? 0,
      comments: parseMetricNumber((item as any).comments) ?? 0,
      saves: parseMetricNumber((item as any).saves) ?? 0,
    })
    if (out.length >= 20) break
  }
  return out
}

/**
 * Deterministic HTML extractor for public pages (WeChat MP articles, Zhihu, Bilibili, XHS, YouTube, etc.).
 * Single GET request with 8s timeout; zero retries, zero anti-bot bypasses.
 */
async function fetchPublicHtmlExtract(route: DetectedUrlRoute): Promise<RawPageExtract> {
  try {
    const res = await fetch(route.normalizedUrl, {
      method: 'GET',
      redirect: 'follow',
      signal: AbortSignal.timeout(8000),
      headers: {
        'user-agent': POLITE_BROWSER_UA,
        'accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'accept-language': 'zh-CN,zh;q=0.9,en;q=0.8',
      },
    })
    const finalUrl = res.url || route.normalizedUrl
    if (!res.ok) {
      if (res.status === 401 || res.status === 403) {
        return {
          ok: false,
          url: finalUrl,
          needsLogin: true,
          authGateReason: '登录已过期或该页面需要登录访问，请前往浏览器重新登录',
        }
      }
      return {ok: false, url: finalUrl, error: `HTTP ${res.status}`}
    }

    const html = (await res.text()).slice(0, 450_000)
    const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)
    const pageTitle = decodeHtmlEntities(titleMatch?.[1] || '').replace(/\s+/g, ' ').trim()
    const ogTitle = extractMetaContent(html, 'property', 'og:title')
    const ogImage = extractMetaContent(html, 'property', 'og:image')
    const ogDesc = extractMetaContent(html, 'property', 'og:description') || extractMetaContent(html, 'name', 'description')
    const visibleText = stripTagsToText(html).slice(0, 6000)

    const gate = detectAuthGateText(finalUrl, pageTitle, visibleText, /<input[^>]+type=["']password["']/i.test(html))

    let displayName = ''
    let handle = route.handleHint
    let avatarUrl = ''
    let bio = ogDesc
    const previewPosts: ResolvedPreviewPost[] = []

    // 1) WeChat MP article page (`mp.weixin.qq.com/s/...`) deterministic extraction
    if (route.platformId === 'wechat_mp') {
      const jsNameMatch = html.match(/id=["']js_name["'][^>]*>([\s\S]*?)<\/a>/i)
      const varNicknameMatch =
        html.match(/var\s+nickname\s*=\s*(?:htmlDecode\()?\s*["']([^"']+)["']/i) ||
        html.match(/nickname\s*:\s*["']([^"']+)["']/i)
      const wxName = decodeHtmlEntities(
        (jsNameMatch?.[1] ? stripTagsToText(jsNameMatch[1]) : '') || varNicknameMatch?.[1] || '',
      ).trim()
      if (wxName) displayName = wxName

      const wxUserName = html.match(/var\s+user_name\s*=\s*["']([^"']+)["']/i)?.[1]?.trim()
      if (wxUserName) handle = wxUserName

      const wxAvatar =
        html.match(/var\s+round_head_img\s*=\s*["'](https?:\/\/[^"']+)["']/i)?.[1] ||
        html.match(/var\s+ori_head_img_url\s*=\s*["'](https?:\/\/[^"']+)["']/i)?.[1] ||
        html.match(/hd_head_img\s*:\s*["'](https?:\/\/[^"']+)["']/i)?.[1] ||
        ''
      if (wxAvatar) avatarUrl = wxAvatar.replace(/\\x26/g, '&').replace(/\\\//g, '/')

      const wxBio = html.match(/profile_meta_value[^>]*>([\s\S]*?)<\/span>/i)?.[1]
      if (wxBio) {
        const cleanBio = stripTagsToText(wxBio)
        if (cleanBio && cleanBio.length > 2) bio = cleanBio
      }

      const msgTitle =
        decodeHtmlEntities(
          html.match(/var\s+msg_title\s*=\s*['"]([^'"]+)['"]/i)?.[1] ||
          ogTitle ||
          pageTitle,
        ).trim()
      const msgDesc =
        decodeHtmlEntities(
          html.match(/var\s+msg_desc\s*=\s*['"]([^'"]+)['"]/i)?.[1] || ogDesc,
        ).trim()
      const msgCover = (
        html.match(/var\s+msg_cdn_url\s*=\s*["'](https?:\/\/[^"']+)["']/i)?.[1] ||
        ogImage ||
        ''
      ).replace(/\\x26/g, '&').replace(/\\\//g, '/')

      const ctMatch = html.match(/var\s+ct\s*=\s*["'](\d{9,11})["']/i)
      const pubTimeSec = ctMatch ? Number(ctMatch[1]) : 0
      const publishedAt = pubTimeSec > 0 ? pubTimeSec * 1000 : 0
      const pubLabelMatch = html.match(/var\s+publish_time\s*=\s*["']([^"']+)["']/i)
      const publishedLabel = pubLabelMatch?.[1] || (publishedAt ? toLocalDateKey(publishedAt) : '')

      if (msgTitle && !/微信公众平台|验证|环境异常/.test(msgTitle)) {
        previewPosts.push({
          url: route.normalizedUrl,
          title: msgTitle,
          excerpt: msgDesc,
          coverUrl: msgCover,
          publishedAt,
          publishedLabel,
        })
      }
    } else {
      // 2) General OpenGraph + JSON-LD + Anchor extraction
      const ldMatches = [...html.matchAll(/<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)]
      for (const m of ldMatches.slice(0, 4)) {
        try {
          const parsed = JSON.parse(m[1])
          const items = Array.isArray(parsed) ? parsed : [parsed]
          for (const node of items) {
            if (!node || typeof node !== 'object') continue
            if (!displayName && typeof node.author?.name === 'string') displayName = node.author.name.trim()
            if (!displayName && (node['@type'] === 'Person' || node['@type'] === 'ProfilePage')) {
              const name = node.mainEntity?.name || node.name
              if (typeof name === 'string') displayName = name.trim()
            }
            if (!avatarUrl && typeof node.author?.image === 'string') avatarUrl = node.author.image
            if (!avatarUrl && typeof node.mainEntity?.image === 'string') avatarUrl = node.mainEntity.image
          }
        } catch {}
      }

      if (!displayName && !route.isArticleUrl && !gate.gated) {
        displayName = cleanProfileTitle(ogTitle || pageTitle, route.platformId)
      }
      if (!avatarUrl && ogImage && !route.isArticleUrl && !gate.gated) {
        avatarUrl = ogImage
      }

      if (route.isArticleUrl) {
        const postTitle = cleanProfileTitle(ogTitle || pageTitle, route.platformId) || ogTitle || pageTitle
        if (postTitle && !gate.gated) {
          previewPosts.push({
            url: route.normalizedUrl,
            title: postTitle,
            excerpt: ogDesc,
            coverUrl: ogImage,
          })
        }
      } else {
        // Scan anchor links matching known post URL patterns in initial HTML (read-only, first-screen only)
        const postHrefRe = /<a[^>]+href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi
        const postPathPattern = /(?:\/p\/\d+|\/question\/\d+\/answer\/\d+|\/video\/BV[\w]+|\/read\/cv\d+|\/explore\/[0-9a-zA-Z]+|\/status\/\d+|\/originalPost\/[\w-]+|\/watch\?v=[\w-]+)/i
        let match: RegExpExecArray | null
        let scanned = 0
        while ((match = postHrefRe.exec(html)) !== null && previewPosts.length < 20 && scanned < 1200) {
          scanned++
          const href = decodeHtmlEntities(match[1] || '').trim()
          if (!href || !postPathPattern.test(href)) continue
          const linkText = stripTagsToText(match[2] || '')
          if (linkText.length < 5 || linkText.length > 160) continue
          previewPosts.push({url: href, title: linkText})
        }
      }
    }

    const metrics = extractMetricsFromText(visibleText)
    const sanitizedPosts = sanitizePreviewPosts(previewPosts, finalUrl)

    // Only flag auth-gated if we actually didn't retrieve real profile/post data
    const hasUsefulData = Boolean(displayName || sanitizedPosts.length > 0 || metrics.followers !== null)
    const needsLogin = gate.gated && !hasUsefulData

    return {
      ok: true,
      url: finalUrl,
      title: pageTitle,
      needsLogin,
      authGateReason: needsLogin ? gate.reason : undefined,
      displayName: displayName.slice(0, 80),
      handle: handle.slice(0, 80),
      avatarUrl: avatarUrl.slice(0, 1000),
      bio: bio.slice(0, 400),
      followers: metrics.followers,
      totalPosts: metrics.totalPosts,
      totalViews: metrics.totalViews,
      totalInteractions: metrics.totalInteractions,
      previewPosts: sanitizedPosts,
      visibleText: visibleText.slice(0, 3200),
    }
  } catch (err: any) {
    return {
      ok: false,
      url: route.normalizedUrl,
      error: String(err?.message || err),
    }
  }
}

/**
 * Build a strictly READ-ONLY, FIRST-SCREEN-ONLY ego-browser extraction script for ONE target URL.
 * Zero scrolling, zero pagination clicks, zero form submissions, immediate stop on auth/captcha gate.
 */
function buildEgoSinglePageReadScript(payloadPath: string): string {
  const pathLit = JSON.stringify(payloadPath)
  return `
const fs = await import("node:fs/promises");
const payload = JSON.parse(await fs.readFile(${pathLit}, "utf8"));
const spaceName = payload.taskSpaceName || "noeflare-media-sync";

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
const item = payload.target;
let result = { ok: false, reason: "no_target" };

try {
  const targetUrl = item?.url;
  if (!targetUrl) {
    result = { ok: false, reason: "no_url" };
  } else {
    const tabs = await task.tabs().catch(() => []);
    const targetHost = (() => { try { return new URL(targetUrl).hostname.replace(/^www\\./, ""); } catch { return ""; } })();
    let matchTab = tabs.find(t => {
      if (!t || !t.label) return false;
      try {
        const u = new URL(t.url || "");
        return item.exactUrl ? t.url === targetUrl : (targetHost && u.hostname.replace(/^www\\./, "").endsWith(targetHost));
      } catch { return false; }
    });
    const blankTab = !matchTab
      ? tabs.find(t => t && t.label && t.openedBy !== "unknown" && (!t.url || t.url === "about:blank"))
      : null;
    const page = matchTab ? task.page(matchTab.label) : (blankTab ? task.page(blankTab.label) : await task.newPage());
    const curUrl = await page.url().catch(() => "");
    if (!curUrl || curUrl === "about:blank" || (item.exactUrl && curUrl !== targetUrl)) {
      await page.goto(targetUrl);
    }
    await page.waitForFunction(() => document.readyState === "interactive" || document.readyState === "complete", undefined, { timeout: 8000 }).catch(() => {});
    // Brief settle for SPA hydration (read-only, zero scrolling or clicking)
    await new Promise(r => setTimeout(r, 1200));

    const snap = await page.evaluate((meta) => {
      const href = String(location.href || "");
      const docTitle = String(document.title || "").trim();
      const hasPassword = !!document.querySelector('input[type="password"]');
      const isLoginUrl = /(?:\\/login|\\/signin|passport\\.|\\/i\\/flow\\/login|\\/verify|captcha|waf|antispam|sec\\.)/i.test(href);
      const bodyText = (document.body?.innerText || "").slice(0, 16000);
      const secGate = /(?:安全验证|环境异常|请完成(?:安全)?验证|滑块验证|人机验证|访问过于频繁|请拖动滑块|verify you are human)/i.test(docTitle + "\\n" + bodyText.slice(0, 1200));
      const loginWall = hasPassword || isLoginUrl || /^(?:登录|扫码登录|请登录|账号登录|登录\\/注册)/m.test(bodyText.slice(0, 600));

      const pickText = (selectors) => {
        for (const sel of selectors) {
          try {
            const el = document.querySelector(sel);
            const t = (el?.textContent || "").replace(/\\s+/g, " ").trim();
            if (t && t.length >= 1 && t.length <= 120) return t;
          } catch {}
        }
        return "";
      };
      const pickImg = (selectors) => {
        for (const sel of selectors) {
          try {
            const el = document.querySelector(sel);
            const src = el?.getAttribute?.("src") || el?.getAttribute?.("data-src") || el?.getAttribute?.("content") || "";
            if (src && /^https?:\\/\\//i.test(src)) return src;
          } catch {}
        }
        return "";
      };

      const metaVal = (attr, val) => {
        const el = document.querySelector('meta[' + attr + '="' + val + '"]');
        return (el?.getAttribute("content") || "").trim();
      };

      const plat = meta.platformId || "";
      let displayName = "";
      let handle = meta.handleHint || "";
      let avatarUrl = "";
      let bio = metaVal("property", "og:description") || metaVal("name", "description") || "";

      if (plat === "wechat_mp") {
        displayName = pickText(["#js_name", ".rich_media_meta_nickname", "#profileBt a"]);
        avatarUrl = pickImg([".wx_follow_avatar img", "#js_profile_qrcode img"]);
      } else if (plat === "zhihu") {
        displayName = pickText([".ProfileHeader-name", ".AuthorInfo-name", "h1.ProfileHeader-title span"]);
        avatarUrl = pickImg(["img.UserAvatar-inner", ".AuthorInfo-avatar img", 'meta[property="og:image"]']);
        bio = pickText([".ProfileHeader-headline", ".ztext.ProfileHeader-headline"]) || bio;
      } else if (plat === "bilibili_article") {
        displayName = pickText(["#h-name", ".nickname", ".up-name", ".user-name"]);
        avatarUrl = pickImg(["#h-avatar", ".bili-avatar-img", ".up-face img", 'meta[property="og:image"]']);
        bio = pickText([".h-sign", ".user-sign"]) || bio;
      } else if (plat === "xiaohongshu") {
        displayName = pickText([".user-name", ".username", ".info-part .name"]);
        avatarUrl = pickImg([".avatar-wrapper img", ".user-avatar img", 'meta[property="og:image"]']);
        bio = pickText([".user-desc", ".desc"]) || bio;
      } else if (plat === "douyin") {
        displayName = pickText(['[data-e2e="user-info"] h1', "h1"]);
        avatarUrl = pickImg(['[data-e2e="user-info"] img', 'meta[property="og:image"]']);
      } else if (plat === "weibo") {
        displayName = pickText(['[class*="ProfileHeader_name"]', "h1"]);
        avatarUrl = pickImg(['[class*="ProfileHeader_avatar"] img', 'meta[property="og:image"]']);
      } else if (plat === "x") {
        displayName = pickText(['[data-testid="UserName"] span', "h2"]);
        avatarUrl = pickImg(['[data-testid="UserAvatar"] img', 'meta[property="og:image"]']);
        bio = pickText(['[data-testid="UserDescription"]']) || bio;
      } else if (plat === "jike") {
        displayName = pickText(["h1", '[class*="UserHeader"] span']);
        avatarUrl = pickImg(['[class*="Avatar"] img', 'meta[property="og:image"]']);
      } else if (plat === "youtube") {
        displayName = pickText(["yt-dynamic-text-view-model h1", "#channel-name #text", "h1"]);
        avatarUrl = pickImg(["yt-avatar-shape img", "#avatar img", 'meta[property="og:image"]']);
      }

      if (!displayName && !meta.isArticleUrl && !secGate && !loginWall) {
        displayName = metaVal("property", "og:title") || docTitle;
      }
      if (!avatarUrl && !meta.isArticleUrl && !secGate && !loginWall) {
        avatarUrl = metaVal("property", "og:image");
      }

      const parseNum = (raw) => {
        const clean = String(raw || "").trim().replace(/,/g, "");
        const m = clean.match(/^([0-9]+(?:\\.[0-9]+)?)\\s*(亿|万|w|W|k|K|m|M)?\\+?$/);
        if (!m) return null;
        const v = Number(m[1]);
        if (!Number.isFinite(v)) return null;
        const u = (m[2] || "").toLowerCase();
        const mult = u === "亿" ? 1e8 : (u === "万" || u === "w") ? 1e4 : u === "m" ? 1e6 : u === "k" ? 1e3 : 1;
        return Math.round(v * mult);
      };

      const extractPair = (patterns) => {
        for (const re of patterns) {
          const m = bodyText.match(re);
          if (m && m[1]) {
            const n = parseNum(m[1]);
            if (n !== null && n >= 0) return n;
          }
        }
        return null;
      };

      const numToken = "([0-9][0-9,]*(?:\\\\.[0-9]+)?\\\\s*(?:亿|万|w|W|k|K|m|M)?\\\\+?)";
      const followers = extractPair([
        new RegExp("(?:粉丝数?|总粉丝|关注者|订阅者|Followers|Subscribers)[\\\\s:：\\\\n]{0,12}" + numToken, "i"),
        new RegExp(numToken + "[\\\\s\\\\n]{0,8}(?:粉丝|关注者|订阅者|Followers|Subscribers)", "i"),
      ]);
      const totalPosts = extractPair([
        new RegExp("(?:作品数?|笔记数?|文章数?|内容数?|投稿数?|总发布|Posts|Videos)[\\\\s:：\\\\n]{0,12}" + numToken, "i"),
        new RegExp(numToken + "[\\\\s\\\\n]{0,8}(?:篇作品|条笔记|篇内容|篇文章|投稿|个视频)", "i"),
      ]);
      const totalViews = extractPair([
        new RegExp("(?:总?阅读量?|总?播放量?|浏览量?|展现量?|Views)[\\\\s:：\\\\n]{0,12}" + numToken, "i"),
        new RegExp(numToken + "[\\\\s\\\\n]{0,8}(?:阅读|播放|浏览)", "i"),
      ]);
      const totalInteractions = extractPair([
        new RegExp("(?:获赞与收藏|总?获赞|总?互动量?|赞藏|点赞数?)[\\\\s:：\\\\n]{0,12}" + numToken, "i"),
        new RegExp(numToken + "[\\\\s\\\\n]{0,8}(?:获赞与收藏|获赞|赞藏)", "i"),
      ]);

      // First-screen visible posts ONLY (zero scrolling, capped at 20)
      const previewPosts = [];
      const seenPostUrls = new Set();

      if (meta.isArticleUrl) {
        const artTitle = pickText(["#activity-name", "h1.Post-Title", "h1.video-title", "h1.title", "h1"]) || metaVal("property", "og:title") || docTitle;
        const artCover = metaVal("property", "og:image") || pickImg(["article img", ".rich_media_content img"]);
        const artExcerpt = metaVal("property", "og:description") || metaVal("name", "description") || "";
        const artDate = pickText(["#publish_time", "time", ".ContentItem-time", ".pubdate"]);
        if (artTitle) {
          previewPosts.push({
            url: href,
            title: artTitle,
            excerpt: artExcerpt,
            coverUrl: artCover,
            publishedLabel: artDate,
          });
        }
      } else {
        const cardSelectors = [
          "article",
          '[class*="ContentItem"]',
          '[class*="note-item"]',
          '[class*="bili-video-card"]',
          '[class*="small-item"]',
          '[class*="video-card"]',
          '[data-testid="tweet"]',
          '[class*="FeedCard"]',
          "ytd-rich-grid-media",
          "ytd-grid-video-renderer",
        ];
        const postHrefPattern = /(?:\\/p\\/\\d+|\\/question\\/\\d+|\\/video\\/BV[\\w]+|\\/read\\/cv\\d+|\\/explore\\/[0-9a-zA-Z]+|\\/status\\/\\d+|\\/originalPost\\/[\\w-]+|\\/watch\\?v=[\\w-]+|\\/note\\/[0-9a-zA-Z]+|mp\\.weixin\\.qq\\.com\\/s)/i;

        const addPost = (p) => {
          if (!p || !p.url || !p.title) return;
          const cleanTitle = String(p.title).replace(/\\s+/g, " ").trim();
          if (cleanTitle.length < 3 || cleanTitle.length > 220) return;
          let fullUrl = p.url;
          try { fullUrl = new URL(p.url, href).toString(); } catch { return; }
          if (!/^https?:\\/\\//i.test(fullUrl) || seenPostUrls.has(fullUrl)) return;
          seenPostUrls.add(fullUrl);
          previewPosts.push({
            url: fullUrl,
            title: cleanTitle,
            excerpt: String(p.excerpt || "").replace(/\\s+/g, " ").trim().slice(0, 300),
            coverUrl: String(p.coverUrl || "").trim(),
            publishedLabel: String(p.publishedLabel || "").trim().slice(0, 40),
            views: p.views || 0,
            likes: p.likes || 0,
            comments: p.comments || 0,
          });
        };

        for (const sel of cardSelectors) {
          if (previewPosts.length >= 20) break;
          const cards = Array.from(document.querySelectorAll(sel)).slice(0, 24);
          for (const card of cards) {
            if (previewPosts.length >= 20) break;
            const links = Array.from(card.querySelectorAll("a[href]"));
            const bestLink = links.find(a => postHrefPattern.test(a.getAttribute("href") || "")) || links.find(a => (a.textContent || "").trim().length >= 6);
            if (!bestLink) continue;
            const heading = card.querySelector("h1,h2,h3,h4,[class*='title'],[data-testid='tweetText']");
            const title = (heading?.textContent || bestLink.getAttribute("title") || bestLink.textContent || "").trim();
            const img = card.querySelector("img");
            const cover = img?.getAttribute("src") || img?.getAttribute("data-src") || "";
            const timeEl = card.querySelector("time,[class*='time'],[class*='date']");
            const cardText = (card.innerText || "").slice(0, 400);
            const vMatch = cardText.match(new RegExp(numToken + "\\\\s*(?:播放|阅读|浏览|次观看|views)", "i"));
            const lMatch = cardText.match(new RegExp("(?:赞同|点赞|赞)\\\\s*" + numToken + "|" + numToken + "\\\\s*(?:赞|点赞|likes)", "i"));
            const cMatch = cardText.match(new RegExp(numToken + "\\\\s*(?:评论|条评论|comments)", "i"));
            addPost({
              url: bestLink.getAttribute("href"),
              title,
              coverUrl: /^https?:\\/\\//i.test(cover) ? cover : "",
              publishedLabel: (timeEl?.textContent || "").trim(),
              views: vMatch ? parseNum(vMatch[1]) : 0,
              likes: lMatch ? parseNum(lMatch[1] || lMatch[2]) : 0,
              comments: cMatch ? parseNum(cMatch[1]) : 0,
            });
          }
        }

        // Fallback link scan if cards didn't match
        if (previewPosts.length === 0) {
          const anchors = Array.from(document.querySelectorAll("a[href]")).slice(0, 200);
          for (const a of anchors) {
            if (previewPosts.length >= 20) break;
            const h = a.getAttribute("href") || "";
            if (!postHrefPattern.test(h)) continue;
            const title = (a.getAttribute("title") || a.textContent || "").trim();
            addPost({ url: h, title });
          }
        }
      }

      const hasUsefulData = Boolean(displayName || previewPosts.length > 0 || followers !== null);
      const needsLogin = secGate || (loginWall && !hasUsefulData);

      return {
        url: href,
        title: docTitle,
        needsLogin,
        authGateReason: secGate
          ? "登录已过期或触发平台安全校验，请前往浏览器重新登录"
          : (needsLogin ? "登录已过期，请前往浏览器重新登录" : ""),
        displayName,
        handle,
        avatarUrl,
        bio,
        followers,
        totalPosts,
        totalViews,
        totalInteractions,
        previewPosts,
        visibleText: bodyText.slice(0, 3200),
      };
    }, {
      platformId: item.platformId,
      handleHint: item.handleHint || "",
      isArticleUrl: Boolean(item.isArticleUrl),
      isPublicHome: Boolean(item.isPublicHome),
    });

    result = { ok: true, ...snap };
  }
} catch (err) {
  result = { ok: false, error: String(err?.message || err) };
}

console.log("__NF_MEDIA_SYNC__" + JSON.stringify(result));
`.trim()
}

function extractSyncMarkerJson<T>(stdout: string): T | null {
  const lines = String(stdout || '').split('\n')
  for (let i = lines.length - 1; i >= 0; i--) {
    const idx = lines[i].indexOf('__NF_MEDIA_SYNC__')
    if (idx >= 0) {
      try {
        return JSON.parse(lines[i].slice(idx + '__NF_MEDIA_SYNC__'.length)) as T
      } catch {}
    }
  }
  return null
}

function parseDailyTargetMs(dailyTime: string, refMs: number): number {
  const d = new Date(refMs)
  const m = String(dailyTime || '09:00').match(/^(\d{1,2}):(\d{2})$/)
  const hh = m ? Math.min(23, Math.max(0, Number(m[1]))) : 9
  const mm = m ? Math.min(59, Math.max(0, Number(m[2]))) : 0
  d.setHours(hh, mm, 0, 0)
  return d.getTime()
}

export function isScheduleDue(schedule: CollectionSchedule, nowMs: number = now()): boolean {
  if (!schedule.enabled) return false
  const todayKey = toLocalDateKey(nowMs)
  const lastRunKey = schedule.lastRunAt > 0 ? toLocalDateKey(schedule.lastRunAt) : ''
  const targetTodayMs = parseDailyTargetMs(schedule.dailyTime, nowMs)

  // Sub-daily custom interval (e.g., every 6h or 12h)
  if (schedule.intervalMinutes > 0 && schedule.intervalMinutes < 1440) {
    if (schedule.lastRunAt === 0) return nowMs >= targetTodayMs
    return nowMs - schedule.lastRunAt >= schedule.intervalMinutes * 60_000
  }

  // Daily (or multi-day) schedule: run once dailyTime is reached if not yet run today
  if (lastRunKey === todayKey) return false
  if (nowMs < targetTodayMs) return false
  if (schedule.intervalMinutes > 1440 && schedule.lastRunAt > 0) {
    return nowMs - schedule.lastRunAt >= schedule.intervalMinutes * 60_000
  }
  return true
}

function normalizeUrlForMatch(raw: string): string {
  const s = String(raw || '').trim()
  if (!s) return ''
  try {
    const u = new URL(s)
    const dropKeys = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content', 'spm_id_from', 'vd_source', 'xsec_token', 'xsec_source', 'from', 'share_token']
    for (const k of dropKeys) u.searchParams.delete(k)
    const host = u.hostname.toLowerCase().replace(/^www\./, '')
    const path = u.pathname.replace(/\/+$/, '')
    const qs = u.searchParams.toString()
    return `${host}${path}${qs ? '?' + qs : ''}`
  } catch {
    return s.toLowerCase().replace(/^https?:\/\/(www\.)?/, '').replace(/\/+$/, '')
  }
}

function normalizeTitleForMatch(raw: string): string {
  return String(raw || '')
    .toLowerCase()
    .replace(/[\s\-_|·—:：,，.。!！?？"'`~()（）【】《》「」『』\[\]]+/g, '')
    .trim()
}

function sleepMs(ms: number): Promise<void> {
  return new Promise(resolve => {
    const t = setTimeout(resolve, ms)
    t.unref?.()
  })
}

/**
 * Cordis Vertical Plugin:
 * - Magic Single-URL Account Resolver (`media.account.resolveUrl`)
 * - Permanent Local Online Posts Wall (`media.posts.*` + auto-matching to local works)
 * - Zero-Risk Serial First-Screen Safe Sync (`media.sync.runNow`)
 * - Multi-Channel Accounts, Work Distribution Ledger & Daily AI Auto-Collector.
 */
export const channelsAnalyticsPlugin = {
  name: 'plugin-channels-analytics',
  inject: ['rpc', 'mediaLedger', 'publish', 'spaces', 'catalog', 'works', 'tools'],
  apply(ctx: Context) {
    const ledger = ctx.mediaLedger
    const syncLock = new KeyedMutex()
    let syncInFlight = false

    const notifyMediaChanged = (action: string, extra: Record<string, any> = {}) => {
      const payload = {action, ts: now(), ...extra}
      ctx.rpc.notify('media/changed', payload)
      ctx.emit('media/changed' as any, payload)
    }

    const resolveWorkFallbackMeta = async (workId: string, spaceId?: string): Promise<{title: string, kind: string, spaceId: string} | null> => {
      const cleanWid = String(workId || '').trim()
      if (!cleanWid) return null
      try {
        if (spaceId) {
          const row = await ctx.catalog.byId(spaceId, cleanWid).catch(() => null)
          if (row) return {title: row.title, kind: row.kind, spaceId}
        }
        const spaces = await ctx.spaces.list().catch(() => [])
        for (const sp of spaces) {
          if (!sp?.available) continue
          const row = await ctx.catalog.byId(sp.id, cleanWid).catch(() => null)
          if (row) return {title: row.title, kind: row.kind, spaceId: sp.id}
        }
      } catch {}
      return null
    }

    const buildLocalWorkMatchIndex = async () => {
      const byUrl = new Map<string, {workId: string, spaceId: string, title: string}>()
      const byTitle = new Map<string, {workId: string, spaceId: string, title: string}>()
      const byWorkId = new Map<string, {workId: string, spaceId: string, title: string}>()
      const allTitleEntries: Array<{norm: string, workId: string, spaceId: string, title: string}> = []

      // 1) Index existing work_bindings by publishedUrl
      const bindings = ledger.listBindings()
      for (const b of bindings) {
        if (b.workId && b.workTitle && !byWorkId.has(b.workId)) {
          byWorkId.set(b.workId, {workId: b.workId, spaceId: b.spaceId, title: b.workTitle})
        }
        if (b.publishedUrl && b.workId) {
          const key = normalizeUrlForMatch(b.publishedUrl)
          if (key) byUrl.set(key, {workId: b.workId, spaceId: b.spaceId, title: b.workTitle})
        }
      }

      // 2) Index local catalog works across all available spaces
      try {
        const spaces = await ctx.spaces.list().catch(() => [])
        for (const sp of spaces) {
          if (!sp?.available) continue
          const listed = await ctx.catalog.list(sp.id, {limit: 1000}).catch(() => null)
          for (const w of listed?.items || []) {
            const entry = {workId: w.id, spaceId: sp.id, title: w.title}
            byWorkId.set(w.id, entry)
            const norm = normalizeTitleForMatch(w.title)
            if (norm.length >= 3) {
              if (!byTitle.has(norm)) byTitle.set(norm, entry)
              allTitleEntries.push({norm, ...entry})
            }
          }
        }
      } catch {}

      const matchPost = (post: {url: string, title: string, matchedWorkId?: string, matchedSpaceId?: string}) => {
        if (post.matchedWorkId) {
          const existing = byWorkId.get(post.matchedWorkId)
          return {
            workId: post.matchedWorkId,
            spaceId: post.matchedSpaceId || existing?.spaceId || '',
            title: existing?.title || '',
          }
        }
        const urlKey = normalizeUrlForMatch(post.url)
        if (urlKey && byUrl.has(urlKey)) {
          return byUrl.get(urlKey)!
        }
        const titleKey = normalizeTitleForMatch(post.title)
        if (titleKey.length >= 4) {
          const exact = byTitle.get(titleKey)
          if (exact) return exact
          if (titleKey.length >= 8) {
            for (const cand of allTitleEntries) {
              if (cand.norm.length >= 8 && (titleKey.includes(cand.norm) || cand.norm.includes(titleKey))) {
                return {workId: cand.workId, spaceId: cand.spaceId, title: cand.title}
              }
            }
          }
        }
        return null
      }

      return {byWorkId, matchPost}
    }

    const autoMatchAndEnrichPosts = async (
      posts: ChannelPost[],
      accountsById: Map<string, ChannelAccount>,
    ): Promise<EnrichedChannelPost[]> => {
      if (posts.length === 0) return []
      const idx = await buildLocalWorkMatchIndex()
      return posts.map(post => {
        let matchedWorkId = post.matchedWorkId
        let matchedSpaceId = post.matchedSpaceId
        let matchedWorkTitle = ''

        const hit = idx.matchPost(post)
        if (hit) {
          matchedWorkTitle = hit.title
          if (!matchedWorkId && hit.workId) {
            matchedWorkId = hit.workId
            matchedSpaceId = hit.spaceId
            ledger.linkChannelPostToWork(post.id, matchedWorkId, matchedSpaceId)
          }
        }

        const acct = accountsById.get(post.accountId)
        const plat = resolvePlatformMeta(post.platformId || acct?.platformId || '')
        return {
          ...post,
          matchedWorkId,
          matchedSpaceId,
          matchedWorkTitle,
          platformName: plat.name,
          platformShort: plat.short,
          color: plat.color,
          accountName: acct?.displayName || '',
          accountHandle: acct?.handle || '',
          accountAvatarUrl: acct?.avatarUrl || '',
        }
      })
    }

    const enrichAccounts = (
      accounts: ChannelAccount[],
      allBindings: WorkBinding[],
      postsCountByAccount: Record<string, number>,
    ): EnrichedChannelAccount[] => {
      const bindingsByAccount = new Map<string, WorkBinding[]>()
      for (const b of allBindings) {
        if (!b.accountId) continue
        const list = bindingsByAccount.get(b.accountId)
        if (list) list.push(b)
        else bindingsByAccount.set(b.accountId, [b])
      }
      return accounts.map(acct => {
        const plat = resolvePlatformMeta(acct.platformId)
        const acctBindings = (bindingsByAccount.get(acct.id) || []).filter(b => b.status !== 'archived')
        const publishedBindings = acctBindings.filter(b => b.status === 'published')
        const onlinePostsCount = postsCountByAccount[acct.id] || 0
        const delta7d = ledger.computeNetDelta(acct.id, 7, acct.followers, acct.followersDelta)
        const delta30d = ledger.computeNetDelta(acct.id, 30, acct.followers, acct.followersDelta)
        const localViews = acctBindings.reduce((sum, b) => sum + b.views, 0)
        const localInteractions = acctBindings.reduce((sum, b) => sum + b.likes + b.comments + b.saves + b.shares, 0)
        return {
          ...acct,
          totalPosts: Math.max(acct.totalPosts, publishedBindings.length, onlinePostsCount),
          totalViews: Math.max(acct.totalViews, localViews),
          totalInteractions: Math.max(acct.totalInteractions, localInteractions),
          platformName: plat.name,
          platformLabel: plat.name,
          platformShort: plat.short,
          color: plat.color,
          creatorUrl: plat.creatorUrl,
          boundWorksCount: acctBindings.length,
          publishedWorksCount: publishedBindings.length,
          onlinePostsCount,
          delta7d,
          delta30d,
        }
      })
    }

    const enrichBindings = (bindings: WorkBinding[], accountsById: Map<string, ChannelAccount>): EnrichedWorkBinding[] => {
      return bindings.map(b => {
        const acct = b.accountId ? accountsById.get(b.accountId) : undefined
        const plat = resolvePlatformMeta(b.platformId || acct?.platformId || '')
        return {
          ...b,
          platformName: plat.name,
          platformShort: plat.short,
          color: plat.color,
          accountName: acct?.displayName || '',
          accountHandle: acct?.handle || '',
        }
      })
    }

    const buildOverview = async (daysInput?: number): Promise<MediaOverviewResult> => {
      const days = Math.max(1, Math.min(365, Math.round(Number(daysInput) || 30)))
      const rawAccounts = ledger.listAccounts()
      const rawBindings = ledger.listBindings()
      const postsCountByAccount = ledger.countPostsByAccount()

      // Backfill missing workTitle lazily if available in mounted catalogs
      for (const b of rawBindings) {
        if (!b.workTitle && b.workId) {
          const found = await resolveWorkFallbackMeta(b.workId, b.spaceId)
          if (found?.title) {
            b.workTitle = found.title
            b.workKind = found.kind || b.workKind
            if (!b.spaceId && found.spaceId) b.spaceId = found.spaceId
          }
        }
      }

      const accounts = enrichAccounts(rawAccounts, rawBindings, postsCountByAccount)
      const accountsById = new Map<string, ChannelAccount>(rawAccounts.map(a => [a.id, a]))
      const bindings = enrichBindings(rawBindings, accountsById)
      const rawPosts = ledger.listChannelPosts({limit: 120})
      const posts = await autoMatchAndEnrichPosts(rawPosts, accountsById)

      const snapshots = ledger.listSnapshots({days: Math.max(days, 30)})
      const snapshotsByAccount: Record<string, AccountSnapshot[]> = {}
      for (const acct of rawAccounts) snapshotsByAccount[acct.id] = []
      for (const snap of snapshots) {
        if (!snapshotsByAccount[snap.accountId]) snapshotsByAccount[snap.accountId] = []
        snapshotsByAccount[snap.accountId].push(snap)
      }

      const platformSet = new Set(rawAccounts.map(a => a.platformId))
      const totalFollowers = rawAccounts.reduce((sum, a) => sum + a.followers, 0)
      const netFollowersDelta = rawAccounts.reduce(
        (sum, a) => sum + ledger.computeNetDelta(a.id, days, a.followers, a.followersDelta),
        0,
      )

      const activeBindings = rawBindings.filter(b => b.status !== 'archived')
      const publishedBindingsCount = activeBindings.filter(b => b.status === 'published').length
      const totalBoundWorksCount = new Set(activeBindings.map(b => b.workId).filter(Boolean)).size

      const unboundViews = activeBindings
        .filter(b => !b.accountId || !accountsById.has(b.accountId))
        .reduce((sum, b) => sum + b.views, 0)
      const unboundInteractions = activeBindings
        .filter(b => !b.accountId || !accountsById.has(b.accountId))
        .reduce((sum, b) => sum + b.likes + b.comments + b.saves + b.shares, 0)

      const totalViews = accounts.reduce((sum, a) => sum + a.totalViews, 0) + unboundViews
      const totalInteractions = accounts.reduce((sum, a) => sum + a.totalInteractions, 0) + unboundInteractions

      return {
        summary: {
          accountCount: accounts.length,
          platformCount: platformSet.size,
          totalFollowers,
          netFollowersDelta,
          publishedBindingsCount,
          totalBoundWorksCount,
          totalViews,
          totalInteractions,
        },
        accounts,
        bindings,
        posts,
        postsCountByAccount,
        snapshotsByAccount,
        schedule: ledger.getSchedule(),
        platforms: MEDIA_PLATFORMS,
      }
    }

    const runEgoSinglePageRead = async (
      egoPath: string,
      target: {url: string, platformId: string, handleHint?: string, isArticleUrl?: boolean, isPublicHome?: boolean, exactUrl?: boolean},
    ): Promise<RawPageExtract | null> => {
      const payloadFile = join(tmpdir(), `noeflare-media-read-${shortId('mread')}-${now()}.json`)
      try {
        await writeFile(
          payloadFile,
          JSON.stringify({taskSpaceName: 'noeflare-media-sync', target}),
          {encoding: 'utf8', mode: 0o600},
        )
        const script = buildEgoSinglePageReadScript(payloadFile)
        const {stdout} = await execFileAsync(egoPath, ['nodejs', '-e', script], {
          timeout: 22_000,
          maxBuffer: 4 * 1024 * 1024,
        })
        return extractSyncMarkerJson<RawPageExtract>(stdout)
      } catch {
        return null
      } finally {
        await rm(payloadFile, {force: true}).catch(() => {})
      }
    }

    /**
     * Step 3 (Optional): ONE fast lightweight LLM JSON-extraction call on the first ~2500 chars of visible page text.
     * Strict try/catch + short timeout (12s); skipped when provider is 'offline' / 'clipboard' / unavailable.
     */
    const tryLlmProfileEnhance = async (input: {
      url: string
      platformName: string
      visibleText: string
      current: {
        displayName: string
        handle: string
        notes: string
        followers: number | null
        totalPosts: number | null
        totalViews: number | null
        totalInteractions: number | null
        previewPosts: ResolvedPreviewPost[]
      }
    }): Promise<{
      displayName?: string
      handle?: string
      bio?: string
      followers?: number
      totalPosts?: number
      totalViews?: number
      totalInteractions?: number
      previewPosts?: ResolvedPreviewPost[]
    } | null> => {
      const text = String(input.visibleText || '').trim().slice(0, 2500)
      if (text.length < 40) return null

      const llmSvc = ctx.get('llm' as any, true) as Llm | undefined
      const settingsSvc = ctx.get('settings' as any, true) as any
      if (!llmSvc?.chat) return null
      const curSettings = await settingsSvc?.get?.().catch(() => null)
      const providerId = String(curSettings?.provider || llmSvc.defaultRoute?.provider || '')
      if (!providerId || providerId === 'offline' || providerId === 'clipboard') return null

      try {
        const res = await llmSvc.chat(
          {},
          {
            json: true,
            temperature: 0,
            maxTokens: 900,
            reasoningEffort: 'off',
            signal: AbortSignal.timeout(12_000),
            messages: [
              {
                role: 'system',
                content:
                  '你是一个严格只从给定网页可见文本中提取自媒体创作者资料的结构化提取器。只输出合法 JSON 对象，绝不编造文本中未出现的数据。字段：{"displayName":string|null,"handle":string|null,"bio":string|null,"followers":number|null,"totalPosts":number|null,"totalViews":number|null,"totalInteractions":number|null,"previewPosts":[{"title":string,"url":string,"publishedLabel":string,"views":number,"likes":number,"comments":number}]}。找不到的字段填 null 或空数组。',
              },
              {
                role: 'user',
                content: `平台：${input.platformName}\n链接：${input.url}\n页面可见文本（前 2500 字）：\n${text}`,
              },
            ],
          },
        )
        const raw = String(res?.text || '').trim()
        const jsonMatch = raw.match(/\{[\s\S]*\}/)
        if (!jsonMatch) return null
        const parsed = JSON.parse(jsonMatch[0])
        if (!parsed || typeof parsed !== 'object') return null

        const out: {
          displayName?: string
          handle?: string
          bio?: string
          followers?: number
          totalPosts?: number
          totalViews?: number
          totalInteractions?: number
          previewPosts?: ResolvedPreviewPost[]
        } = {}

        if (typeof parsed.displayName === 'string' && parsed.displayName.trim()) {
          out.displayName = parsed.displayName.trim().slice(0, 80)
        }
        if (typeof parsed.handle === 'string' && parsed.handle.trim()) {
          out.handle = parsed.handle.trim().replace(/^@+/, '').slice(0, 80)
        }
        if (typeof parsed.bio === 'string' && parsed.bio.trim()) {
          out.bio = parsed.bio.trim().slice(0, 400)
        }
        const f = parseMetricNumber(parsed.followers)
        const p = parseMetricNumber(parsed.totalPosts)
        const v = parseMetricNumber(parsed.totalViews)
        const inter = parseMetricNumber(parsed.totalInteractions)
        if (f !== null) out.followers = f
        if (p !== null) out.totalPosts = p
        if (v !== null) out.totalViews = v
        if (inter !== null) out.totalInteractions = inter
        if (Array.isArray(parsed.previewPosts) && parsed.previewPosts.length > 0) {
          const cleanPosts = sanitizePreviewPosts(
            parsed.previewPosts.map((item: any) => ({
              ...item,
              url: item?.url || input.url,
            })),
            input.url,
          )
          if (cleanPosts.length > 0) out.previewPosts = cleanPosts
        }
        return Object.keys(out).length > 0 ? out : null
      } catch {
        return null
      }
    }

    /**
     * Magic Single-URL Resolver (`media.account.resolveUrl`).
     */
    const resolveAccountUrl = async (rawUrl: string): Promise<{ok: true, resolved: ResolvedAccountProfile}> => {
      const route = detectPlatformFromUrl(rawUrl)
      const settingsSvc = ctx.get('settings' as any, true) as any
      const llmSvc = ctx.get('llm' as any, true) as Llm | undefined
      const curSettings = await settingsSvc?.get?.().catch(() => null)
      const isOfflineMode = curSettings?.provider === 'offline' || llmSvc?.defaultRoute?.provider === 'offline'

      const pubStatus = !isOfflineMode ? await ctx.publish.status().catch(() => null) : null

      let extracted: RawPageExtract | null = null
      let method: 'ego' | 'fetch' | 'heuristic' = 'heuristic'
      let warning = ''

      // Prefer real logged-in ego-browser session when available (skipping ego in offline test mode)
      if (pubStatus?.egoAvailable && pubStatus.egoPath && !isOfflineMode) {
        const egoRes = await runEgoSinglePageRead(pubStatus.egoPath, {
          url: route.normalizedUrl,
          platformId: route.platformId,
          handleHint: route.handleHint,
          isArticleUrl: route.isArticleUrl,
          isPublicHome: true,
          exactUrl: true,
        })
        if (egoRes?.ok) {
          extracted = egoRes
          method = 'ego'
        }
      }

      // Clean standard HTTP fetch HTML fallback (also ideal for WeChat MP `mp.weixin.qq.com/s/...` or when ego didn't extract displayName)
      const needsFetchFallback =
        !extracted ||
        (!extracted.needsLogin && !extracted.displayName && (extracted.previewPosts?.length || 0) === 0)
      if (needsFetchFallback) {
        const fetchRes = await fetchPublicHtmlExtract(route)
        if (fetchRes.ok) {
          if (!extracted || (!extracted.displayName && fetchRes.displayName) || (fetchRes.previewPosts?.length || 0) > (extracted.previewPosts?.length || 0)) {
            extracted = {
              ...(extracted || {}),
              ...fetchRes,
              displayName: extracted?.displayName || fetchRes.displayName,
              handle: extracted?.handle || fetchRes.handle,
              avatarUrl: extracted?.avatarUrl || fetchRes.avatarUrl,
              bio: extracted?.bio || fetchRes.bio,
              followers: extracted?.followers ?? fetchRes.followers ?? null,
              totalPosts: extracted?.totalPosts ?? fetchRes.totalPosts ?? null,
              totalViews: extracted?.totalViews ?? fetchRes.totalViews ?? null,
              totalInteractions: extracted?.totalInteractions ?? fetchRes.totalInteractions ?? null,
              previewPosts: (extracted?.previewPosts?.length ? extracted.previewPosts : fetchRes.previewPosts) || [],
              visibleText: extracted?.visibleText || fetchRes.visibleText || '',
            }
            if (method === 'heuristic') method = 'fetch'
          }
        } else if (fetchRes.needsLogin && !extracted) {
          extracted = fetchRes
          method = 'fetch'
        }
      }

      let displayName = cleanProfileTitle(extracted?.displayName || '', route.platformId)
      let handle = String(extracted?.handle || route.handleHint || '').trim().replace(/^@+/, '')
      const avatarUrl = String(extracted?.avatarUrl || '').trim()
      let notes = String(extracted?.bio || '').trim().slice(0, 400)
      let followers: number | null = extracted?.followers ?? null
      let totalPosts: number | null = extracted?.totalPosts ?? null
      let totalViews: number | null = extracted?.totalViews ?? null
      let totalInteractions: number | null = extracted?.totalInteractions ?? null
      let previewPosts: ResolvedPreviewPost[] = sanitizePreviewPosts(extracted?.previewPosts || [], route.normalizedUrl)
      let loginStatus: AccountLoginStatus = 'unknown'
      let aiEnhanced = false

      if (extracted?.needsLogin) {
        loginStatus = 'expired'
        warning = extracted.authGateReason || '该页面需要登录态才能读取完整主页数据，已先为你预填平台信息，可随时在浏览器登录后同步。'
      } else if (extracted?.ok) {
        loginStatus = method === 'ego' ? 'ready' : 'unknown'
      }

      // Step 3: Optional lightweight LLM structured extraction if key fields are still missing
      const missingKeyFields = !displayName || (followers === null && totalPosts === null) || previewPosts.length === 0
      if (missingKeyFields && !extracted?.needsLogin && extracted?.visibleText && !isOfflineMode) {
        const llmData = await tryLlmProfileEnhance({
          url: route.normalizedUrl,
          platformName: route.platform.name,
          visibleText: extracted.visibleText,
          current: {displayName, handle, notes, followers, totalPosts, totalViews, totalInteractions, previewPosts},
        })
        if (llmData) {
          let changed = false
          if (!displayName && llmData.displayName) { displayName = llmData.displayName; changed = true }
          if (!handle && llmData.handle) { handle = llmData.handle; changed = true }
          if (!notes && llmData.bio) { notes = llmData.bio; changed = true }
          if (followers === null && llmData.followers !== undefined) { followers = llmData.followers; changed = true }
          if (totalPosts === null && llmData.totalPosts !== undefined) { totalPosts = llmData.totalPosts; changed = true }
          if (totalViews === null && llmData.totalViews !== undefined) { totalViews = llmData.totalViews; changed = true }
          if (totalInteractions === null && llmData.totalInteractions !== undefined) { totalInteractions = llmData.totalInteractions; changed = true }
          if (previewPosts.length === 0 && llmData.previewPosts?.length) { previewPosts = llmData.previewPosts; changed = true }
          if (changed) aiEnhanced = true
        }
      }

      // Heuristic fallback when unreachable / offline / synthetic
      if (!displayName) {
        displayName = handle
          ? (route.platformId === 'wechat_mp' ? `${route.platform.short}账号` : handle)
          : `${route.platform.name}账号`
        if (method === 'heuristic' && !warning) {
          warning = '未能直接读取公开页面内容，已根据链接自动识别平台与账号标识；确认添加后可随时点「同步」刷新。'
        }
      }

      const resolved: ResolvedAccountProfile = {
        platformId: route.platformId,
        platformName: route.platform.name,
        platformShort: route.platform.short,
        color: route.platform.color,
        displayName: displayName.slice(0, 80),
        handle: handle.slice(0, 80),
        avatarUrl: avatarUrl.slice(0, 1000),
        homeUrl: route.canonicalHomeUrl,
        loginStatus,
        followers: Math.max(0, followers ?? 0),
        totalPosts: Math.max(0, totalPosts ?? previewPosts.length),
        totalViews: Math.max(0, totalViews ?? 0),
        totalInteractions: Math.max(0, totalInteractions ?? 0),
        notes,
        previewPosts,
        method,
        aiEnhanced,
        ...(warning ? {warning} : {}),
      }

      return {ok: true, resolved}
    }

    /**
     * Zero-Risk Safe First-Screen Sync (`media.sync.runNow`):
     * - Strictly SERIAL queue across accounts (never concurrent bursts!)
     * - Polite 15~30s random jitter between accounts on scheduled background runs (`isScheduled === true`, skipped in offline/test mode)
     * - First-screen read-only ONLY (max 20 posts, zero scrolling/pagination)
     * - Safety Fuse: immediately stop for any account hitting a login/verification gate (zero retries/bypasses)
     */
    const runSyncNow = async (input: {accountId?: string, source?: 'manual' | 'auto', isScheduled?: boolean} = {}) => {
      return syncLock.run('media:sync', async () => {
        syncInFlight = true
        const startedAt = now()
        try {
          const allAccounts = ledger.listAccounts()
          const targetAccounts = input?.accountId
            ? allAccounts.filter(a => a.id === String(input.accountId))
            : allAccounts

          if (input?.accountId && targetAccounts.length === 0) {
            fail('E_NOT_FOUND', `找不到渠道账号：${input.accountId}`)
          }

          if (targetAccounts.length === 0) {
            const schedule = ledger.updateSchedule({
              lastRunAt: startedAt,
              lastStatus: 'ok',
              lastSummary: '暂无已添加的渠道账号，无需搜集。',
            })
            notifyMediaChanged('sync', {syncedCount: 0, schedule})
            return {
              ok: true,
              syncedCount: 0,
              postsSynced: 0,
              accounts: [] as EnrichedChannelAccount[],
              schedule,
              summary: schedule.lastSummary,
            }
          }

          const settingsSvc = ctx.get('settings' as any, true) as any
          const llmSvc = ctx.get('llm' as any, true) as Llm | undefined
          const curSettings = await settingsSvc?.get?.().catch(() => null)
          const isOfflineMode = curSettings?.provider === 'offline' || llmSvc?.defaultRoute?.provider === 'offline'

          const pubStatus = !isOfflineMode
            ? await ctx.publish.status().catch(() => null)
            : null

          const allBindings = ledger.listBindings()
          const localWorkIndex = await buildLocalWorkMatchIndex()
          const updatedIds: string[] = []
          let remoteHits = 0
          let expiredLogins = 0
          let postsSynced = 0

          // Strictly serial loop across accounts
          for (let i = 0; i < targetAccounts.length; i++) {
            const acct = targetAccounts[i]

            // Polite pacing on scheduled background runs (15~30s jitter between accounts, skipped in offline/test mode)
            if (i > 0 && input?.isScheduled && !isOfflineMode) {
              const jitterMs = 15_000 + Math.floor(Math.random() * 15_000)
              await sleepMs(jitterMs)
            }

            const acctBindings = allBindings.filter(b => b.accountId === acct.id && b.status !== 'archived')
            const localPublishedPosts = acctBindings.filter(b => b.status === 'published').length
            const localViews = acctBindings.reduce((s, b) => s + b.views, 0)
            const localInteractions = acctBindings.reduce((s, b) => s + b.likes + b.comments + b.saves + b.shares, 0)

            let nextLoginStatus: AccountLoginStatus = acct.loginStatus
            let nextAvatarUrl = acct.avatarUrl
            let nextNotes = acct.notes
            let remoteMetrics: {
              followers?: number
              totalPosts?: number
              totalViews?: number
              totalInteractions?: number
            } | null = null
            let discoveredPosts: ResolvedPreviewPost[] = []

            if (!isOfflineMode) {
              const plat = resolvePlatformMeta(acct.platformId)
              const hasHome = Boolean(acct.homeUrl && /^https?:\/\//i.test(acct.homeUrl))
              const targetUrl = hasHome ? acct.homeUrl : (plat.creatorUrl || plat.loginUrl)

              let pageRes: RawPageExtract | null = null
              if (targetUrl && pubStatus?.egoAvailable && pubStatus.egoPath) {
                const route = hasHome ? detectPlatformFromUrl(targetUrl) : null
                pageRes = await runEgoSinglePageRead(pubStatus.egoPath, {
                  url: targetUrl,
                  platformId: acct.platformId,
                  handleHint: acct.handle,
                  isArticleUrl: Boolean(route?.isArticleUrl),
                  isPublicHome: hasHome,
                  exactUrl: hasHome,
                })
              } else if (hasHome) {
                const route = detectPlatformFromUrl(acct.homeUrl)
                pageRes = await fetchPublicHtmlExtract(route)
              }

              // Safety Fuse: stop IMMEDIATELY on auth/verification gate (zero retries, zero bypasses!)
              if (pageRes?.needsLogin) {
                nextLoginStatus = 'expired'
                expiredLogins++
              } else if (pageRes?.ok) {
                if (pubStatus?.egoAvailable) nextLoginStatus = 'ready'
                if (!nextAvatarUrl && pageRes.avatarUrl) nextAvatarUrl = pageRes.avatarUrl
                if (!nextNotes && pageRes.bio) nextNotes = pageRes.bio

                const f = typeof pageRes.followers === 'number' ? pageRes.followers : null
                const p = typeof pageRes.totalPosts === 'number' ? pageRes.totalPosts : null
                const v = typeof pageRes.totalViews === 'number' ? pageRes.totalViews : null
                const inter = typeof pageRes.totalInteractions === 'number' ? pageRes.totalInteractions : null
                if (f !== null || p !== null || v !== null || inter !== null) {
                  remoteMetrics = {
                    ...(f !== null ? {followers: f} : {}),
                    ...(p !== null ? {totalPosts: p} : {}),
                    ...(v !== null ? {totalViews: v} : {}),
                    ...(inter !== null ? {totalInteractions: inter} : {}),
                  }
                  remoteHits++
                }
                if (Array.isArray(pageRes.previewPosts) && pageRes.previewPosts.length > 0) {
                  discoveredPosts = sanitizePreviewPosts(pageRes.previewPosts, targetUrl)
                  if (!remoteMetrics) remoteHits++
                }
              }
            }

            // Upsert first-screen visible posts into permanent local `channel_posts` table + auto-match local works
            if (discoveredPosts.length > 0) {
              const matchedInputs: UpsertChannelPostInput[] = discoveredPosts.map(p => {
                const hit = localWorkIndex.matchPost({url: p.url, title: p.title})
                return {
                  ...p,
                  matchedWorkId: hit?.workId || '',
                  matchedSpaceId: hit?.spaceId || '',
                }
              })
              const upserted = ledger.upsertChannelPosts(acct.id, acct.platformId, matchedInputs)
              postsSynced += upserted.length
            }

            const existingPostCount = ledger.countPostsByAccount()[acct.id] || 0
            const nextFollowers = remoteMetrics?.followers !== undefined ? remoteMetrics.followers : acct.followers
            const nextPosts = remoteMetrics?.totalPosts !== undefined
              ? Math.max(remoteMetrics.totalPosts, localPublishedPosts, existingPostCount)
              : Math.max(acct.totalPosts, localPublishedPosts, existingPostCount)
            const nextViews = remoteMetrics?.totalViews !== undefined
              ? Math.max(remoteMetrics.totalViews, localViews)
              : Math.max(acct.totalViews, localViews)
            const nextInteractions = remoteMetrics?.totalInteractions !== undefined
              ? Math.max(remoteMetrics.totalInteractions, localInteractions)
              : Math.max(acct.totalInteractions, localInteractions)

            const syncedAt = now()
            ledger.upsertSnapshot({
              accountId: acct.id,
              dateKey: toLocalDateKey(syncedAt),
              capturedAt: syncedAt,
              followers: nextFollowers,
              totalPosts: nextPosts,
              totalViews: nextViews,
              totalInteractions: nextInteractions,
              source: input?.source || 'auto',
            })

            const delta30d = ledger.computeNetDelta(
              acct.id,
              30,
              nextFollowers,
              nextFollowers - acct.followers || acct.followersDelta,
            )

            ledger.saveAccount({
              id: acct.id,
              platformId: acct.platformId,
              handle: acct.handle,
              displayName: acct.displayName,
              avatarUrl: nextAvatarUrl,
              homeUrl: acct.homeUrl,
              notes: nextNotes,
              loginStatus: nextLoginStatus,
              followers: nextFollowers,
              followersDelta: delta30d,
              totalPosts: nextPosts,
              totalViews: nextViews,
              totalInteractions: nextInteractions,
              lastSyncedAt: syncedAt,
              snapshotSource: input?.source || 'auto',
            })
            updatedIds.push(acct.id)
          }

          const summaryParts = [`已安全同步 ${updatedIds.length} 个渠道账号首屏快照`]
          if (postsSynced > 0) summaryParts.push(`更新 ${postsSynced} 篇线上作品`)
          if (remoteHits > 0) summaryParts.push(`实时采集 ${remoteHits} 个`)
          if (expiredLogins > 0) summaryParts.push(`${expiredLogins} 个登录已过期，请前往浏览器重新登录`)
          const summaryText = summaryParts.join(' · ')

          const schedule = ledger.updateSchedule({
            lastRunAt: now(),
            lastStatus: expiredLogins > 0 && remoteHits === 0 ? 'partial' : 'ok',
            lastSummary: summaryText,
          })

          const refreshedAccounts = enrichAccounts(ledger.listAccounts(), ledger.listBindings(), ledger.countPostsByAccount())
          notifyMediaChanged('sync', {
            syncedCount: updatedIds.length,
            postsSynced,
            remoteHits,
            expiredLogins,
            schedule,
          })

          return {
            ok: true,
            syncedCount: updatedIds.length,
            postsSynced,
            remoteHits,
            expiredLogins,
            accounts: refreshedAccounts,
            schedule,
            summary: summaryText,
          }
        } catch (e: any) {
          const errMsg = truncate(e?.message || String(e), 180)
          ledger.updateSchedule({
            lastRunAt: now(),
            lastStatus: 'error',
            lastSummary: errMsg,
          })
          throw e
        } finally {
          syncInFlight = false
        }
      })
    }

    // Background 60s Daily Scheduled Heartbeat (unref'd so CLI exits cleanly)
    ctx.effect(() => {
      const timer = setInterval(() => {
        if (syncInFlight) return
        try {
          const sched = ledger.getSchedule()
          if (isScheduleDue(sched, now())) {
            void runSyncNow({source: 'auto', isScheduled: true}).catch(() => {})
          }
        } catch {}
      }, 60_000)
      timer.unref?.()
      return () => clearInterval(timer)
    }, 'channels-analytics:heartbeat')

    // ── RPC Methods ─────────────────────────────────────────────────────────

    const m = (name: string, handler: (p: any) => any, description?: string) =>
      ctx.rpc.method(name, handler, {description, plugin: 'plugin-channels-analytics'})

    m('media.overview', p => buildOverview(p?.days), '获取自媒体渠道账号总览、粉丝趋势快照、线上作品陈列墙、作品分发去向明细与自动搜集计划')

    m('media.account.resolveUrl', p => resolveAccountUrl(String(p?.url || '')), '单链接智能识别渠道平台、账号资料与首屏公开作品（支持主页链接与公众号等单篇作品链接）')

    m('media.account.list', () => {
      return enrichAccounts(ledger.listAccounts(), ledger.listBindings(), ledger.countPostsByAccount())
    }, '列出全部自媒体渠道账号（含多账号同平台支持、平台配色与关联作品统计）')

    m('media.account.save', p => {
      const saved = ledger.saveAccount(p || {})
      const enriched = enrichAccounts([saved], ledger.listBindings(), ledger.countPostsByAccount())[0]
      notifyMediaChanged('account.save', {accountId: saved.id})
      return enriched
    }, '新增或编辑自媒体渠道账号（粉丝 > 0 时自动记录当日快照）')

    m('media.account.remove', p => {
      if (!p?.id) fail('E_INVALID', '缺少渠道账号 id')
      const removed = ledger.removeAccount(String(p.id))
      notifyMediaChanged('account.remove', {accountId: String(p.id)})
      return {ok: true, removed, id: String(p.id)}
    }, '删除自媒体渠道账号及其快照与线上作品缓存（保留历史作品去向记录并自动解绑）')

    m('media.posts.list', async p => {
      const rawPosts = ledger.listChannelPosts({
        accountId: p?.accountId ? String(p.accountId) : undefined,
        platformId: p?.platformId ? String(p.platformId) : undefined,
        limit: p?.limit ? Number(p.limit) : undefined,
      })
      const accountsById = new Map(ledger.listAccounts().map(a => [a.id, a]))
      return autoMatchAndEnrichPosts(rawPosts, accountsById)
    }, '列出本地永久沉淀的线上作品陈列墙（自动匹配关联本地作品）')

    m('media.posts.saveBatch', async p => {
      const accountId = String(p?.accountId || '').trim()
      if (!accountId) fail('E_INVALID', '缺少 accountId')
      const acct = ledger.getAccount(accountId)
      const platformId = String(p?.platformId || acct?.platformId || '').trim()
      if (!platformId) fail('E_INVALID', '缺少 platformId')
      const rawPosts = Array.isArray(p?.posts) ? p.posts : []
      if (rawPosts.length === 0) return {ok: true, count: 0, posts: []}

      const idx = await buildLocalWorkMatchIndex()
      const inputs: UpsertChannelPostInput[] = rawPosts.map((item: any) => {
        const url = String(item?.url || '').trim()
        const title = String(item?.title || '').trim()
        const hit = url && title ? idx.matchPost({url, title}) : null
        return {
          ...item,
          url,
          title,
          matchedWorkId: item?.matchedWorkId || hit?.workId || '',
          matchedSpaceId: item?.matchedSpaceId || hit?.spaceId || '',
        }
      })

      const upserted = ledger.upsertChannelPosts(accountId, platformId, inputs)
      const accountsById = new Map(ledger.listAccounts().map(a => [a.id, a]))
      const enriched = await autoMatchAndEnrichPosts(upserted, accountsById)
      notifyMediaChanged('posts.saveBatch', {accountId, count: enriched.length})
      return {ok: true, count: enriched.length, posts: enriched}
    }, '批量保存首屏发现的线上公开作品到本地永久表（按 account_id + url 幂等去重）')

    m('media.posts.importToCorpus', async p => {
      const postId = String(p?.postId || p?.id || '').trim()
      if (!postId) fail('E_INVALID', '缺少线上作品 postId')
      const post = ledger.getChannelPost(postId)
      if (!post) fail('E_NOT_FOUND', `找不到线上作品：${postId}`)

      const corpusSvc = ctx.get('corpus' as any, true) as CorpusStore | undefined
      if (!corpusSvc?.add) fail('E_UNAVAILABLE', '原料库服务当前不可用')

      const acct = ledger.getAccount(post!.accountId)
      const plat = resolvePlatformMeta(post!.platformId || acct?.platformId || '')
      const sourceLabel = acct?.displayName ? `${plat.short} · ${acct.displayName}` : plat.name
      const textBody = post!.excerpt
        ? `${post!.title}\n\n${post!.excerpt}`
        : post!.title
      const metricNotes: string[] = []
      if (post!.views > 0) metricNotes.push(`阅读/播放 ${post!.views}`)
      if (post!.likes > 0) metricNotes.push(`点赞 ${post!.likes}`)
      if (post!.comments > 0) metricNotes.push(`评论 ${post!.comments}`)
      const note = [
        post!.publishedLabel ? `发布时间：${post!.publishedLabel}` : '',
        metricNotes.length ? metricNotes.join(' · ') : '',
      ].filter(Boolean).join(' ｜ ')

      const item = await corpusSvc!.add({
        text: textBody,
        note,
        source: sourceLabel,
        sourceType: 'web',
        originUrl: post!.url,
        originTitle: post!.title,
        tags: [plat.short].filter(Boolean),
      })
      return {ok: true, item, created: item.created, duplicate: item.duplicate}
    }, '将线上作品陈列墙中的单篇作品一键收入原料库')

    m('media.binding.listForWork', async p => {
      if (!p?.workId) fail('E_INVALID', '缺少作品 workId')
      const workId = String(p.workId)
      const accountsById = new Map(ledger.listAccounts().map(a => [a.id, a]))
      const rawBindings = ledger.listBindings({workId})
      const bindings = enrichBindings(rawBindings, accountsById)
      const attachments = ledger.getAttachments(workId)
      return {bindings, attachments}
    }, '查询单篇作品绑定的全平台发布去向与本地成片/封面附件')

    m('media.workBindingsMap', () => {
      const accountsById = new Map(ledger.listAccounts().map(a => [a.id, a]))
      const rawBindings = ledger.listBindings()
      const out: Record<string, WorkBindingBadgeItem[]> = {}
      for (const b of rawBindings) {
        if (!b.workId) continue
        const acct = b.accountId ? accountsById.get(b.accountId) : undefined
        const plat = resolvePlatformMeta(b.platformId || acct?.platformId || '')
        const item: WorkBindingBadgeItem = {
          id: b.id,
          platformId: plat.id,
          platformName: plat.name,
          platformShort: plat.short,
          color: plat.color,
          accountId: b.accountId,
          accountName: acct?.displayName || '',
          status: b.status,
          publishedUrl: b.publishedUrl,
          views: b.views,
          likes: b.likes,
          comments: b.comments,
        }
        if (!out[b.workId]) out[b.workId] = [item]
        else out[b.workId].push(item)
      }
      for (const list of Object.values(out)) {
        list.sort((a, b) => (BINDING_STATUS_ORDER[a.status] ?? 9) - (BINDING_STATUS_ORDER[b.status] ?? 9))
      }
      return out
    }, '按 workId 批量映射作品去向徽章与表现摘要（供作品库卡片零延迟渲染）')

    m('media.binding.save', async p => {
      const input = {...(p || {})}
      const workId = String(input.workId ?? input.work_id ?? '').trim()
      if (!workId) fail('E_INVALID', '缺少作品 workId')
      if (!input.workTitle && !input.work_title) {
        const meta = await resolveWorkFallbackMeta(workId, input.spaceId ?? input.space_id)
        if (meta) {
          input.workTitle = meta.title
          if (!input.workKind && !input.work_kind) input.workKind = meta.kind
          if (!input.spaceId && !input.space_id) input.spaceId = meta.spaceId
        }
      }
      const saved = ledger.saveBinding(input)
      const accountsById = new Map(ledger.listAccounts().map(a => [a.id, a]))
      const enriched = enrichBindings([saved], accountsById)[0]
      notifyMediaChanged('binding.save', {workId: saved.workId, bindingId: saved.id})
      return enriched
    }, '绑定或更新单篇作品的渠道发布去向、线上链接与阅读互动指标')

    m('media.binding.remove', p => {
      if (!p?.id) fail('E_INVALID', '缺少去向绑定 id')
      const existing = ledger.getBinding(String(p.id))
      const removed = ledger.removeBinding(String(p.id))
      notifyMediaChanged('binding.remove', {bindingId: String(p.id), workId: existing?.workId || ''})
      return {ok: true, removed, id: String(p.id)}
    }, '移除单条作品渠道发布去向记录')

    m('media.work.getAttachments', p => {
      if (!p?.workId) fail('E_INVALID', '缺少作品 workId')
      return {attachments: ledger.getAttachments(String(p.workId))}
    }, '获取作品关联的本地封面图片与成片视频路径列表')

    m('media.work.setAttachments', p => {
      if (!p?.workId) fail('E_INVALID', '缺少作品 workId')
      const attachments = ledger.setAttachments(
        String(p.workId),
        Array.isArray(p.attachments) ? p.attachments : [],
        String(p.spaceId || ''),
      )
      notifyMediaChanged('work.attachments', {workId: String(p.workId)})
      return {ok: true, attachments}
    }, '更新作品关联的本地封面图片与成片视频路径列表（零侵入外挂 SQLite）')

    m('media.sync.configure', p => {
      const schedule = ledger.updateSchedule({
        ...(p?.enabled !== undefined ? {enabled: Boolean(p.enabled)} : {}),
        ...(p?.dailyTime !== undefined ? {dailyTime: String(p.dailyTime)} : {}),
        ...(p?.intervalMinutes !== undefined ? {intervalMinutes: Number(p.intervalMinutes)} : {}),
      })
      notifyMediaChanged('sync.configure', {schedule})
      return schedule
    }, '配置每日 AI 自动搜集时间与开关')

    m('media.sync.runNow', p => runSyncNow({
      accountId: p?.accountId ? String(p.accountId) : undefined,
      source: p?.isScheduled ? 'auto' : 'manual',
      isScheduled: Boolean(p?.isScheduled),
    }), '立即执行一次零风控串行首屏只读数据搜集与快照更新')

    // ── Agent Tools ─────────────────────────────────────────────────────────

    ctx.tools.register({
      name: 'media.overview',
      plugin: 'plugin-channels-analytics',
      risk: 'read',
      description: '查询创作者持有的自媒体渠道账号总览、全网粉丝与近 7/30 天净增趋势、线上作品陈列墙、已发布/绑定作品表现明细及每日自动搜集状态。',
      parameters: {
        type: 'object',
        properties: {
          days: {type: 'integer', minimum: 1, maximum: 365, description: '统计粉丝净增的时间窗口天数（默认 30）'},
        },
      },
      async run(args) {
        const ov = await buildOverview(args?.days)
        return {
          summary: ov.summary,
          schedule: ov.schedule,
          accounts: ov.accounts.map(a => ({
            id: a.id,
            platformId: a.platformId,
            platformName: a.platformName,
            displayName: a.displayName,
            handle: a.handle,
            loginStatus: a.loginStatus,
            followers: a.followers,
            delta7d: a.delta7d,
            delta30d: a.delta30d,
            onlinePostsCount: a.onlinePostsCount,
            publishedWorksCount: a.publishedWorksCount,
            boundWorksCount: a.boundWorksCount,
            totalViews: a.totalViews,
            totalInteractions: a.totalInteractions,
            lastSyncedAt: a.lastSyncedAt,
          })),
          recentPosts: ov.posts.slice(0, 30),
          recentBindings: ov.bindings.slice(0, 30),
        }
      },
      summarize: (_args, res) =>
        `查询渠道数据总览（${res?.summary?.accountCount || 0} 账号 · 总粉丝 ${res?.summary?.totalFollowers || 0}）`,
    })

    ctx.tools.register({
      name: 'media.bindWork',
      plugin: 'plugin-channels-analytics',
      risk: 'write',
      description: '将一篇作品绑定到目标自媒体平台/渠道账号，记录或更新其发布状态（planned / draft_filled / published / archived）、线上链接与阅读互动数据（存储于外挂 SQLite，绝不改动本地 .md 原文）。',
      parameters: {
        type: 'object',
        properties: {
          workId: {type: 'string', description: '作品 ID（默认当前对话绑定稿件）'},
          spaceId: {type: 'string', description: '作品所属空间 ID（默认当前空间）'},
          accountId: {type: 'string', description: '目标渠道账号 ID（可从 media.overview 获取）'},
          platformId: {type: 'string', description: '目标平台 ID（如 wechat_mp / xiaohongshu / bilibili_article / zhihu / douyin / weibo / x / jike）'},
          status: {type: 'string', enum: ['planned', 'draft_filled', 'published', 'archived'], description: '发布状态'},
          publishedUrl: {type: 'string', maxLength: 2000, description: '线上已发布链接 URL'},
          views: {type: 'integer', minimum: 0, description: '阅读量 / 播放量'},
          likes: {type: 'integer', minimum: 0, description: '点赞数'},
          comments: {type: 'integer', minimum: 0, description: '评论数'},
          saves: {type: 'integer', minimum: 0, description: '收藏数'},
          shares: {type: 'integer', minimum: 0, description: '转发/分享数'},
          note: {type: 'string', maxLength: 500, description: '分发备注'},
        },
      },
      async run(args, t) {
        const workId = String(args?.workId || t.workId || '').trim()
        if (!workId) fail('E_INVALID', '请提供要绑定的作品 workId')
        const spaceId = String(args?.spaceId || t.spaceId || '').trim()
        const meta = await resolveWorkFallbackMeta(workId, spaceId)
        const saved = ledger.saveBinding({
          workId,
          spaceId: meta?.spaceId || spaceId,
          workTitle: meta?.title || '',
          workKind: meta?.kind || 'article',
          accountId: args?.accountId,
          platformId: args?.platformId,
          status: (args?.status as WorkBindingStatus) || 'planned',
          publishedUrl: args?.publishedUrl,
          views: args?.views,
          likes: args?.likes,
          comments: args?.comments,
          saves: args?.saves,
          shares: args?.shares,
          note: args?.note,
        })
        const accountsById = new Map(ledger.listAccounts().map(a => [a.id, a]))
        const enriched = enrichBindings([saved], accountsById)[0]
        notifyMediaChanged('binding.save', {workId: saved.workId, bindingId: saved.id})
        return enriched
      },
      summarize: (_args, res) =>
        `登记作品发布去向（${res?.platformShort || res?.platformId || ''} · ${res?.status || 'planned'}）`,
    })

    ctx.tools.register({
      name: 'media.syncNow',
      plugin: 'plugin-channels-analytics',
      risk: 'read',
      timeoutMs: 120_000,
      description: '立即对全部或指定自媒体渠道账号执行一次零风控串行首屏只读数据搜集，刷新粉丝数、当日趋势快照、首屏线上作品陈列墙、登录健康度与作品统计。',
      parameters: {
        type: 'object',
        properties: {
          accountId: {type: 'string', description: '可选：仅同步指定渠道账号 ID；不填则同步全部账号'},
        },
      },
      async run(args) {
        return runSyncNow({
          accountId: args?.accountId ? String(args.accountId) : undefined,
          source: 'manual',
        })
      },
      summarize: (_args, res) => res?.summary || '同步自媒体渠道账号快照',
    })
  },
}
