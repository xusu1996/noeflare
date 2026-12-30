import {execFile} from 'node:child_process'
import {createHash} from 'node:crypto'
import {mkdir, rm, writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {promisify} from 'node:util'
import type {Context} from 'cordis'
import type {Llm} from '../agent/llm.ts'
import {now, shortId} from '../core/util.ts'
import {toLocalDateKey} from './media-ledger.ts'

const execFileAsync = promisify(execFile)

export const POLITE_BROWSER_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36'

export interface SnapshotLinkCandidate {
  text: string
  href: string
  nearbyText: string
  imgUrl?: string
  groupKey?: string
  groupSize?: number
}

export const VISUAL_PLATFORMS = new Set([
  'douyin',
  'xiaohongshu',
  'bilibili_article',
  'youtube',
])

export interface SnapshotImageCandidate {
  url: string
  alt: string
  width: number
  height: number
  nearTop: boolean
}

export interface PageSnapshot {
  ok: boolean
  url: string
  title: string
  needsLogin?: boolean
  authGateReason?: string
  meta: {
    ogTitle: string
    ogDescription: string
    description: string
    ogImage: string
  }
  jsonLd: Array<{
    type?: string
    name?: string
    authorName?: string
    image?: string
    description?: string
  }>
  wechatMeta?: {
    displayName?: string
    handle?: string
    avatarUrl?: string
    bio?: string
    msgTitle?: string
    msgDesc?: string
    msgCover?: string
    publishedAt?: number
    publishedLabel?: string
  }
  visibleText: string
  links: SnapshotLinkCandidate[]
  imageCandidates: SnapshotImageCandidate[]
  error?: string
}

export interface ExtractedPreviewPost {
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

export interface ExtractChannelRoute {
  normalizedUrl: string
  platformId: string
  platformName: string
  platformShort: string
  handleHint: string
  canonicalHomeUrl: string
  isArticleUrl: boolean
}

export interface ExtractChannelOptions {
  ctx: Context
  route: ExtractChannelRoute
  egoPath?: string
  isOfflineMode?: boolean
  exactUrl?: boolean
}

export interface ExtractedChannelResult {
  ok: boolean
  url: string
  method: 'ego' | 'fetch' | 'heuristic'
  aiEnhanced: boolean
  needsLogin: boolean
  authGateReason?: string
  displayName: string
  handle: string
  avatarUrl: string
  bio: string
  followers: number | null
  totalPosts: number | null
  totalViews: number | null
  totalInteractions: number | null
  previewPosts: ExtractedPreviewPost[]
  warning?: string
}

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

/**
 * Normalize protocol-relative (`//i0.hdslb.com/...`) and relative URLs to absolute `https://` / `http://`.
 */
export function normalizeImageUrl(raw: unknown, baseUrl?: string): string {
  const s = String(raw ?? '').trim()
  if (!s || /^data:/i.test(s) || /^blob:/i.test(s) || /^javascript:/i.test(s)) return ''
  const cleaned = s.replace(/\\x26/g, '&').replace(/\\\//g, '/')
  if (cleaned.startsWith('//')) {
    return `https:${cleaned}`.slice(0, 2000)
  }
  try {
    const resolved = baseUrl ? new URL(cleaned, baseUrl).toString() : new URL(cleaned).toString()
    if (!/^https?:\/\//i.test(resolved)) return ''
    return resolved.slice(0, 2000)
  } catch {
    return ''
  }
}

const SITE_FAVICON_URL_RE = /(?:\/favicon(?:-[a-z0-9x]+)?(?:\.[a-z0-9]+)?$|\/favicon\.ico$|apple-touch-icon)/i

/**
 * Reject generic site icons (e.g. `//www.bilibili.com/favicon.ico`, `apple-touch-icon`)
 * so they are never mistaken for a creator's avatar or post cover.
 */
export function isSiteFaviconUrl(raw: unknown): boolean {
  const s = String(raw ?? '').trim()
  if (!s) return false
  const withProto = s.startsWith('//') ? `https:${s}` : s
  let target = withProto
  try {
    target = new URL(withProto).pathname
  } catch {
    target = withProto.split(/[?#]/)[0]
  }
  return SITE_FAVICON_URL_RE.test(target)
}

function isAvifImageUrl(url: string, mimeType = ''): boolean {
  return /image\/avif/i.test(mimeType) || /\.avif(?:[@?#]|$)/i.test(url)
}

/**
 * Extract the first valid `http(s)://` URL from an HTML `srcset` attribute,
 * prioritizing non-AVIF (jpg/webp/png) candidates before AVIF for compatibility.
 */
function pickFirstSrcsetUrl(rawSrcset: unknown, baseUrl?: string): string {
  const s = String(rawSrcset ?? '').trim()
  if (!s) return ''
  const parts = s.split(/,(?:\s+|(?=(?:https?:)?\/\/))/)
  let avifFallback = ''
  for (const part of parts) {
    const token = part.trim().split(/\s+/)[0]
    if (!token) continue
    const norm = normalizeImageUrl(token, baseUrl)
    if (!norm) continue
    if (!isAvifImageUrl(norm)) return norm
    if (!avifFallback) avifFallback = norm
  }
  return avifFallback
}

export function normalizeUrlComparisonKey(raw: string): string {
  const normalized = normalizeImageUrl(raw)
  if (!normalized) return ''
  try {
    const u = new URL(normalized)
    // Extract registered root domain (last 2 labels, e.g. zhimg.com / hdslb.com / douyinpic.com)
    // so cross-CDN shards (pica.zhimg.com vs picx.zhimg.com) compare equal.
    const host = u.hostname.toLowerCase()
    const parts = host.split('.').filter(Boolean)
    const rootDomain = /^\d+\.\d+\.\d+\.\d+$/.test(host)
      ? host
      : (parts.length >= 2 ? parts.slice(-2).join('.') : host)
    // Normalize path: strip trailing slash, `@...` resize suffix, image extension, and size suffix
    const path = u.pathname
      .replace(/\/+$/, '')
      .replace(/@[0-9a-zA-Z_.-]+$/, '')
      .replace(/\.(?:jpe?g|png|webp|gif|avif|bmp|heic|jfif)$/i, '')
      .replace(/_(?:xl|l|m|s|xs|is|hd|r|b|qhd|720w|1080w)$/i, '')
    if (!path) return ''
    return `${rootDomain}${path}`.toLowerCase()
  } catch {
    return normalized.toLowerCase()
  }
}

// ── Post-Extraction Hygiene Guards ──────────────────────────────────────────

const GENERIC_PLATFORM_BRAND_NAMES = new Set([
  '抖音',
  '抖音短视频',
  'douyin',
  '知乎',
  'zhihu',
  'b站',
  '哔哩哔哩',
  'bilibili',
  '哔哩哔哩弹幕视频网',
  '小红书',
  'xiaohongshu',
  'rednote',
  '微博',
  '新浪微博',
  'weibo',
  '微信公众平台',
  '微信公众号',
  '公众号',
  'wechat',
  '即刻',
  'jike',
  'youtube',
  'x',
  'twitter',
  '首页',
  '登录',
  '安全验证',
])

const NAV_PSEUDO_TITLES = new Set([
  '首页',
  '动态',
  '投稿',
  '视频',
  '合集',
  '专栏',
  '文章',
  '回答',
  '提问',
  '想法',
  '收藏',
  '关注',
  '粉丝',
  '喜欢',
  '作品',
  '笔记',
  '全部',
  '更多',
  '展开',
  '收起',
  '登录',
  '注册',
  '私信',
  '分享',
  '转发',
  '评论',
  '点赞',
  '查看全部',
  '查看更多',
  '主页',
  '个人主页',
  '创作者中心',
  '消息',
  '设置',
  '返回顶部',
  '立即登录',
  'home',
  'videos',
  'posts',
  'shorts',
  'playlists',
  'community',
  'about',
])

export function isGenericPlatformBrandName(rawName: string): boolean {
  const s = String(rawName || '').replace(/\s+/g, ' ').trim()
  if (!s) return true
  const lower = s.toLowerCase()
  if (GENERIC_PLATFORM_BRAND_NAMES.has(lower)) return true
  if (/^(?:知乎\s*[-—·|]\s*有问题|抖音\s*[-—·|]\s*记录美好生活|哔哩哔哩\s*[(（]?゜-゜[)）]?つロ|小红书\s*[-—·|]\s*你的生活)/i.test(s)) {
    return true
  }
  return false
}

/**
 * Reject pseudo-titles: video durations (`03:56`), bare publish/edit dates (`发布于2024-12-12 11:12`),
 * relative timestamps, bare counters, and generic nav button labels.
 */
export function isPseudoPostTitle(rawTitle: string): boolean {
  const t = String(rawTitle || '').replace(/\s+/g, ' ').trim()
  if (t.length < 2) return true
  // Video duration: 03:56, 12:34, 1:02:03
  if (/^\d{1,2}:\d{2}(?::\d{2})?$/.test(t)) return true
  // Bare publish/edit/update date labels
  if (/^(?:发布|编辑|更新|发表|转载|创建)于\s*\d{4}/.test(t)) return true
  if (/^\d{4}[-/.年]\d{1,2}[-/.月]\d{1,2}日?(?:\s+\d{1,2}:\d{2}(?::\d{2})?)?$/.test(t)) return true
  if (/^\d{1,2}[-/.月]\d{1,2}日?(?:\s+\d{1,2}:\d{2})?$/.test(t)) return true
  // Relative timestamps
  if (/^(?:刚刚|\d+\s*(?:秒|分钟|小时|天|周|个月|年)前|昨天|前天)(?:\s+\d{1,2}:\d{2})?$/.test(t)) return true
  // Pure numeric / metric counters (including combined video-card stats + duration like "1.2万 18 03:56")
  if (/^[\d.,]+\s*(?:亿|万|w|k|m)?\+?\s*(?:播放|观看|阅读|赞|点赞|赞同|评论|收藏|转发|分享|次|条)?$/i.test(t)) return true
  if (/^(?:(?:[▷▶♡♥❤👍]?\s*[\d.,]+\s*(?:亿|万|w|k|m)?\+?|\d{1,2}:\d{2}(?::\d{2})?)(?:\s+|$))+$/i.test(t)) return true
  // Profile summary stat bars (e.g. "粉丝 2.4万 · 获赞 18.6万 · 作品 56")
  if (/^(?:(?:粉丝|关注|获赞与收藏|获赞|赞藏|点赞|作品|笔记|投稿|文章|回答|播放|阅读|收藏|互动)[\s:：]*[\d.,]+\s*(?:亿|万|w|k|m)?\+?(?:\s*[·•|｜/、,，]\s*|$))+$/i.test(t)) return true
  // Generic nav buttons
  if (NAV_PSEUDO_TITLES.has(t.toLowerCase())) return true
  return false
}

const AVATAR_URL_PATTERN = /(?:avatar|\/face\/|head_img|round_head_img|noface|user_avatar|user-avatar|profile_images|v2-[a-z0-9]+_(?:xl|xs|is)\.)/i

/**
 * Reject cover URLs that equal the author's avatar or match avatar/face URL patterns.
 */
export function isLikelyAvatarUrl(url: string, accountAvatarUrl = ''): boolean {
  const norm = normalizeImageUrl(url)
  if (!norm || isSiteFaviconUrl(norm)) return true
  if (accountAvatarUrl) {
    const aNorm = normalizeImageUrl(accountAvatarUrl)
    if (aNorm && !isSiteFaviconUrl(aNorm)) {
      const k1 = normalizeUrlComparisonKey(norm)
      const k2 = normalizeUrlComparisonKey(aNorm)
      if (norm === aNorm || (k1 && k2 && k1 === k2)) {
        return true
      }
    }
  }
  if (AVATAR_URL_PATTERN.test(norm)) return true
  return false
}

function stripPlatformTitleSuffix(rawTitle: string, platformId: string): string {
  let t = String(rawTitle || '').replace(/\s+/g, ' ').trim()
  if (!t) return ''
  const suffixes = [
    /\s*[-_|·—]\s*(?:知乎|Zhihu|哔哩哔哩|bilibili|小红书|抖音|微博|Weibo|即刻|YouTube|X|Twitter).*$/i,
    /的(?:个人主页|知乎主页|个人空间|微博|小红书|抖音|即刻主页|主页).*$/i,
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

function extractNameFromDescriptionText(rawDesc: string): string {
  const text = String(rawDesc || '').replace(/\s+/g, ' ').trim()
  if (!text) return ''

  // Pattern 1: "徐宿。徐宿的抖音主页、视频、合集..." -> "徐宿"
  const repeated = text.match(/^([^。，,、；;：:\n|·]{1,40})[。，,]\s*\1的/)
  if (repeated?.[1]) {
    const cand = repeated[1].trim()
    if (cand && !isGenericPlatformBrandName(cand)) return cand
  }

  // Pattern 2: "XXX的抖音主页..." / "XXX的个人空间..." / "XXX的知乎主页..."
  const possessive = text.match(/^([^。，,、；;：:\n|·]{1,40})的(?:抖音|知乎|小红书|微博|B站|哔哩哔哩|即刻|个人)?(?:主页|个人主页|个人空间|抖音|小红书|微博)/)
  if (possessive?.[1]) {
    const cand = possessive[1].trim()
    if (cand && !isGenericPlatformBrandName(cand)) return cand
  }

  // Pattern 3: "XXX，..." when followed by bio/platform keywords
  const bilibiliSpace = text.match(/^([^。，,、；;：:\n|·]{1,40})的个人空间/)
  if (bilibiliSpace?.[1]) {
    const cand = bilibiliSpace[1].trim()
    if (cand && !isGenericPlatformBrandName(cand)) return cand
  }

  return ''
}

/**
 * Clean creator displayName and rescue real creator names from title / og:description / description
 * whenever the extracted name is empty or equals a generic platform brand word (e.g. `抖音`, `知乎`, `哔哩哔哩`).
 */
export function cleanCreatorDisplayName(
  rawName: string,
  platformId: string,
  fallbacks?: {
    ogTitle?: string
    title?: string
    ogDescription?: string
    description?: string
    visibleText?: string
  },
): string {
  const cleanedPrimary = stripPlatformTitleSuffix(rawName, platformId)
  if (cleanedPrimary && !isGenericPlatformBrandName(cleanedPrimary)) {
    return cleanedPrimary
  }

  const descCandidates = [
    fallbacks?.ogDescription || '',
    fallbacks?.description || '',
    fallbacks?.ogTitle || '',
    fallbacks?.title || '',
  ]
  for (const src of descCandidates) {
    const rescued = extractNameFromDescriptionText(src)
    if (rescued && !isGenericPlatformBrandName(rescued)) {
      return rescued.slice(0, 80)
    }
  }

  for (const src of [fallbacks?.ogTitle || '', fallbacks?.title || '']) {
    const stripped = stripPlatformTitleSuffix(src, platformId)
    if (stripped && !isGenericPlatformBrandName(stripped)) {
      return stripped.slice(0, 80)
    }
  }

  if (fallbacks?.visibleText) {
    const rescuedFromBody = extractNameFromDescriptionText(fallbacks.visibleText.slice(0, 600))
    if (rescuedFromBody && !isGenericPlatformBrandName(rescuedFromBody)) {
      return rescuedFromBody.slice(0, 80)
    }
  }

  return ''
}

const LEADING_ENGAGEMENT_RE =
  /^(?:([♡♥❤👍▷▶·•])\s*)?([0-9][0-9,]*(?:\.[0-9]+)?\s*(?:亿|万|w|W|k|K|m|M)?)\+?\s+(.+)$/

const LEADING_ENGAGEMENT_GLUED_UNIT_RE =
  /^(?:([♡♥❤👍▷▶·•])\s*)?([0-9][0-9,]*(?:\.[0-9]+)?(?:亿|万|w|W|k|K))\+?([\u4e00-\u9fffA-Za-z「《【“‘].+)$/

const CJK_MEASURE_PREFIX_RE =
  /^(?:年|月|日|天|周|小时|分钟|秒|个|条|篇|种|步|招|点|项|件|款|套|本|部|首|支|元|块|万|亿|字|人|名|位|次|倍|期|集|章|节|课|话|题|问|强|大|%|％|#|号|版|代|岁|斤|米|公里|粉丝|粉|播放|阅读|赞)/

const EN_MEASURE_PREFIX_RE =
  /^(?:min|mins|hr|hrs|hours?|days?|weeks?|months?|years?|ways?|tips?|things?|steps?|reasons?|tools?|books?)\b/i

/**
 * Deterministic post-hygiene pass: if a card/anchor title starts with a glued engagement count
 * followed by the real title (e.g. `"2990 表达能力 99% 跟表达频次相关..."`, `"5782 定量思维：..."`,
 * `"1.4万 建立个人知识体系..."`), strip the leading count out of `title` and assign it to `likes`
 * (or `views` when preceded by a play icon `▷`/`▶`) when unset. Preserves real titles starting with
 * years (`2025 ...`), chapter numbers (`01 ...`), or numbered lists (`10 个...`).
 */
export function stripLeadingEngagementFromTitle(
  rawTitle: string,
  currentLikes = 0,
  currentViews = 0,
): {title: string, likes: number, views: number} {
  const cleanTitle = String(rawTitle || '').replace(/\s+/g, ' ').trim()
  const safeLikes = Number.isFinite(currentLikes) && currentLikes > 0 ? Math.round(currentLikes) : 0
  const safeViews = Number.isFinite(currentViews) && currentViews > 0 ? Math.round(currentViews) : 0
  if (!cleanTitle) return {title: '', likes: safeLikes, views: safeViews}

  const m = cleanTitle.match(LEADING_ENGAGEMENT_RE) || cleanTitle.match(LEADING_ENGAGEMENT_GLUED_UNIT_RE)
  if (!m) return {title: cleanTitle, likes: safeLikes, views: safeViews}

  const icon = (m[1] || '').trim()
  const token = m[2].trim()
  const rest = m[3].trim()
  if (rest.length < 4 || isPseudoPostTitle(rest)) {
    return {title: cleanTitle, likes: safeLikes, views: safeViews}
  }

  // Leading-zero numbering like "01 序言" is an episode/chapter index, never an engagement count
  if (/^0\d/.test(token)) {
    return {title: cleanTitle, likes: safeLikes, views: safeViews}
  }

  const hasUnit = /(?:亿|万|w|k|m)$/i.test(token)
  const hasComma = token.includes(',')
  const parsed = parseMetricNumber(token)
  if (parsed === null || parsed <= 0) {
    return {title: cleanTitle, likes: safeLikes, views: safeViews}
  }

  // Guard against real numbered list / quantifier titles like "10 个方法", "100 天计划", "10万 字长文"
  if (CJK_MEASURE_PREFIX_RE.test(rest) || EN_MEASURE_PREFIX_RE.test(rest)) {
    return {title: cleanTitle, likes: safeLikes, views: safeViews}
  }

  if (!hasUnit && !hasComma) {
    // Guard against bare years like "2024 年度总结" / "2025 AI 趋势"
    if (parsed >= 1990 && parsed <= 2035) {
      return {title: cleanTitle, likes: safeLikes, views: safeViews}
    }
    // Very small bare integers (< 10) without a unit are usually list/part prefixes
    if (parsed < 10) {
      return {title: cleanTitle, likes: safeLikes, views: safeViews}
    }
  }

  const isPlayMetric = icon === '▷' || icon === '▶'
  return {
    title: rest,
    likes: !isPlayMetric ? (safeLikes > 0 ? safeLikes : parsed) : safeLikes,
    views: isPlayMetric ? (safeViews > 0 ? safeViews : parsed) : safeViews,
  }
}

/**
 * Post-extraction hygiene filter for preview posts:
 * - Normalizes URLs and cover URLs (`//...` -> `https://...`)
 * - Strips glued leading engagement counts from titles (populating `likes`/`views` when 0)
 * - Rejects pseudo-titles (durations, bare publish dates, nav buttons)
 * - Strips author avatar URLs out of `coverUrl` so text-only posts stay clean (`coverUrl: ""`)
 */
export function sanitizeExtractedPosts(
  rawPosts: unknown,
  baseUrl: string,
  accountAvatarUrl = '',
): ExtractedPreviewPost[] {
  if (!Array.isArray(rawPosts)) return []
  const seen = new Set<string>()
  const out: ExtractedPreviewPost[] = []

  for (const item of rawPosts) {
    if (!item || typeof item !== 'object') continue
    const initialTitle = String((item as any).title || '').replace(/\s+/g, ' ').trim()
    const initialLikes = parseMetricNumber((item as any).likes) ?? 0
    const initialViews = parseMetricNumber((item as any).views) ?? 0
    const stripped = stripLeadingEngagementFromTitle(initialTitle, initialLikes, initialViews)
    const rawTitle = stripped.title
    if (isPseudoPostTitle(rawTitle)) continue

    const rawUrl = normalizeImageUrl((item as any).url || '', baseUrl)
    if (!rawUrl || seen.has(rawUrl)) continue
    seen.add(rawUrl)

    let coverUrl = normalizeImageUrl((item as any).coverUrl || (item as any).cover_url || '', baseUrl)
    if (coverUrl && isLikelyAvatarUrl(coverUrl, accountAvatarUrl)) {
      coverUrl = ''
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
      views: stripped.views,
      likes: stripped.likes,
      comments: parseMetricNumber((item as any).comments) ?? 0,
      saves: parseMetricNumber((item as any).saves) ?? 0,
    })
    if (out.length >= 20) break
  }

  return out
}

// ── Generic HTML / Text Helpers (Zero Platform CSS Selectors) ───────────────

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

// Generic recommendation / related-feed section markers (ZERO platform CSS selectors!)
export const RECOMMENDATION_SECTION_MARKER_RE =
  /^(?:猜你喜欢|相关推荐|热门推荐|为你推荐|推荐视频|大家都在搜|你可能喜欢|热搜|Recommended(?:\s+for\s+you)?|More\s+videos)\s*[:：>›»·]*$/i

const RECOMMENDATION_SECTION_INLINE_RE =
  /(?:猜你喜欢|相关推荐|热门推荐|为你推荐|推荐视频|大家都在搜|你可能喜欢|热搜|Recommended|More\s+videos)/i

/**
 * Truncate generic HTML at the earliest recommendation/related-feed section heading
 * (stripping recommendation `<aside>` blocks first so sidebars before `<main>` don't
 * truncate the creator's own feed). Uses ZERO platform-specific CSS selectors.
 */
export function truncateHtmlAtRecommendationSection(bodyHtml: string): string {
  if (!bodyHtml) return ''

  // 1) Strip any <aside> block containing recommendation markers
  let cleaned = bodyHtml.replace(/<aside\b[^>]*>[\s\S]*?<\/aside>/gi, block =>
    RECOMMENDATION_SECTION_INLINE_RE.test(stripTagsToText(block)) ? ' ' : block,
  )

  // 2) Record <header> / <nav> / <a> byte ranges so top search bars ("大家都在搜"/"热搜") and post links don't cut off main content
  const ignoredRanges: Array<[number, number]> = []
  const chromeRe = /<(header|nav|a)\b[^>]*>[\s\S]*?<\/\1>/gi
  let cm: RegExpExecArray | null
  while ((cm = chromeRe.exec(cleaned)) !== null) {
    ignoredRanges.push([cm.index, cm.index + cm[0].length])
  }
  const isInIgnoredChrome = (idx: number) => ignoredRanges.some(([s, e]) => idx >= s && idx < e)

  // 3) Stop at the first generic recommendation section heading/label in document flow
  const headingRe =
    /<(h[1-6]|div|span|p|strong|b|dt|li)\b[^>]*>(?:\s|<\/?(?:span|i|em|b|strong|small)\b[^>]*>)*((?:猜你喜欢|相关推荐|热门推荐|为你推荐|推荐视频|大家都在搜|你可能喜欢|热搜|Recommended(?:\s+for\s+you)?|More\s+videos)\s*[:：>›»·]*)(?:\s|<\/?(?:span|i|em|b|strong|small)\b[^>]*>)*<\/\1>/gi
  let hm: RegExpExecArray | null
  while ((hm = headingRe.exec(cleaned)) !== null) {
    if (isInIgnoredChrome(hm.index)) continue
    cleaned = cleaned.slice(0, hm.index)
    break
  }

  return cleaned
}

/**
 * Strip generic page chrome (`<header>`, `<nav>`, `<aside>`, `<footer>`, `<dialog>`)
 * before scanning anchor links in HTML fallback so nav/search/sidebar/footer links never pollute posts.
 */
function stripChromeContainersForLinkScan(bodyHtml: string): string {
  if (!bodyHtml) return ''
  return bodyHtml
    .replace(/<(header|nav|aside|footer|dialog)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ')
}

function truncateTextAtRecommendationSection(visibleText: string): string {
  const lines = String(visibleText || '').split('\n')
  let accLen = 0
  const kept: string[] = []
  for (const line of lines) {
    const trimmed = line.trim()
    if (accLen >= 120 && trimmed.length <= 28 && RECOMMENDATION_SECTION_MARKER_RE.test(trimmed)) {
      break
    }
    kept.push(line)
    accLen += line.length + 1
  }
  return kept.join('\n').trim()
}

// Generic post URL pattern matching (includes Douyin /video/\d+ and /note/\d+, Bilibili, Zhihu, XHS, WeChat, X, Weibo, Jike, YouTube)
export const GENERIC_POST_HREF_PATTERN =
  /(?:\/video\/\d+|\/note\/\d+|\/video\/BV[\w]+|\/read\/cv\d+|\/opus\/\d+|\/p\/\d+|\/question\/\d+\/answer\/\d+|\/zvideo\/\d+|\/explore\/[0-9a-zA-Z]+|\/discovery\/item\/[0-9a-zA-Z]+|\/status\/\d+|\/originalPost\/[\w-]+|\/watch\?v=[\w-]+|\/shorts\/[\w-]+|\/detail\/\d+|\/ttarticle\/|mp\.weixin\.qq\.com\/s)/i

/**
 * Canonical URL pattern key for HTML-fallback clustering (ZERO platform CSS class hardcoding).
 * Groups same-family creator content URLs together (e.g. Douyin `/video/` & `/note/` -> `douyin.com/post`).
 */
function extractPostUrlPatternKey(rawHref: string): string {
  try {
    const u = new URL(rawHref)
    const host = u.hostname.toLowerCase().replace(/^www\./, '')
    const path = u.pathname.toLowerCase()
    if (/\/(?:video|note)\/\d+/i.test(path)) return `${host}/post`
    if (/\/(?:explore|discovery\/item)\/[0-9a-z]+/i.test(path)) return `${host}/post`
    if (/\/(?:watch|shorts)/i.test(path) || u.searchParams.has('v')) return `${host}/post`
    if (/\/video\/bv[\w]+/i.test(path)) return `${host}/video`
    const firstSeg = path.split('/').filter(Boolean)[0] || 'root'
    return `${host}/${firstSeg}`
  } catch {
    return 'unknown'
  }
}

export interface DominantGroupFilterResult {
  filteredLinks: SnapshotLinkCandidate[]
  dominantGroupKey: string | null
  dominantTotalCount: number
  dominantCoverCount: number
  excludedCount: number
}

/**
 * Generic Dominant Repeating Sibling Group clustering algorithm (ZERO platform CSS hardcoding):
 * - Clusters post-like links by their repeating DOM parent container (`dom-group-*`) when captured
 *   in browser DOM, or by `URL pattern + real cover presence` (`html-group:*`) in HTML fallback.
 * - Scores qualifying repeating groups (`>= 3` items) by combining item count and real non-avatar
 *   cover consistency.
 * - For visual platforms (`douyin`, `xiaohongshu`, `bilibili_article`, `youtube`), when the
 *   dominant repeating group has `>= 3` cover-bearing cards, STRICTLY excludes stray coverless
 *   links (and non-dominant feed links) from outside that group!
 */
export function selectDominantRepeatingGroupLinks(
  links: SnapshotLinkCandidate[],
  platformId: string,
  accountAvatarUrl = '',
): DominantGroupFilterResult {
  if (!Array.isArray(links) || links.length === 0) {
    return {
      filteredLinks: [],
      dominantGroupKey: null,
      dominantTotalCount: 0,
      dominantCoverCount: 0,
      excludedCount: 0,
    }
  }

  const hasRealCover = (link: SnapshotLinkCandidate): boolean =>
    Boolean(link.imgUrl && !isLikelyAvatarUrl(link.imgUrl, accountAvatarUrl))

  const postLinks = links.filter(l => GENERIC_POST_HREF_PATTERN.test(l.href))
  const hasDomGroups = postLinks.some(l => Boolean(l.groupKey && l.groupKey.startsWith('dom-group-')))

  const resolvedGroupKey = (link: SnapshotLinkCandidate): string | null => {
    if (!GENERIC_POST_HREF_PATTERN.test(link.href)) return null
    if (link.groupKey) return link.groupKey
    // When browser DOM grouping ran, links without groupKey are genuinely outside any repeating container
    if (hasDomGroups) return null
    // HTML / synthetic fallback: cluster by URL pattern + real non-avatar cover presence
    const pat = extractPostUrlPatternKey(link.href)
    return `html-group:${pat}:${hasRealCover(link) ? 'cover' : 'nocover'}`
  }

  const groups = new Map<string, SnapshotLinkCandidate[]>()
  for (const link of postLinks) {
    const gk = resolvedGroupKey(link)
    if (!gk) continue
    const list = groups.get(gk)
    if (list) list.push(link)
    else groups.set(gk, [link])
  }

  let bestKey: string | null = null
  let bestScore = -1
  let bestTotal = 0
  let bestCover = 0

  for (const [gk, items] of groups.entries()) {
    if (items.length < 3) continue
    const totalCount = items.length
    const coverCount = items.filter(hasRealCover).length
    const coverRatio = totalCount > 0 ? coverCount / totalCount : 0
    const validTitleCount = items.filter(l => Boolean(recoverTitleFromLinkCandidate(l))).length
    const score = totalCount * 10 + coverCount * 25 + coverRatio * 40 + validTitleCount * 5
    if (score > bestScore) {
      bestScore = score
      bestKey = gk
      bestTotal = totalCount
      bestCover = coverCount
    }
  }

  const isVisualPlatform = VISUAL_PLATFORMS.has(platformId)

  // Strict exclusion on visual platforms when dominant repeating group has >= 3 cover-bearing cards
  if (isVisualPlatform && bestKey && bestCover >= 3) {
    const filtered: SnapshotLinkCandidate[] = []
    let excludedCount = 0
    for (const link of links) {
      if (!GENERIC_POST_HREF_PATTERN.test(link.href)) {
        filtered.push(link)
        continue
      }
      const gk = resolvedGroupKey(link)
      if (gk === bestKey) {
        filtered.push(link)
      } else {
        excludedCount++
      }
    }
    return {
      filteredLinks: filtered,
      dominantGroupKey: bestKey,
      dominantTotalCount: bestTotal,
      dominantCoverCount: bestCover,
      excludedCount,
    }
  }

  // Even when a visual platform had no DOM container with >= 3 items (e.g. mixed wrappers),
  // if >= 3 post links carry real covers, fall back to cover-presence clustering to drop stray coverless links
  if (isVisualPlatform && hasDomGroups) {
    const coverPostLinks = postLinks.filter(hasRealCover)
    if (coverPostLinks.length >= 3) {
      const filtered: SnapshotLinkCandidate[] = []
      let excludedCount = 0
      for (const link of links) {
        if (!GENERIC_POST_HREF_PATTERN.test(link.href)) {
          filtered.push(link)
          continue
        }
        if (hasRealCover(link)) {
          filtered.push(link)
        } else {
          excludedCount++
        }
      }
      return {
        filteredLinks: filtered,
        dominantGroupKey: bestKey || 'visual-cover-fallback',
        dominantTotalCount: coverPostLinks.length,
        dominantCoverCount: coverPostLinks.length,
        excludedCount,
      }
    }
  }

  // For non-visual platforms, prioritize dominant repeating group items first without dropping text posts
  if (bestKey) {
    const inGroup: SnapshotLinkCandidate[] = []
    const others: SnapshotLinkCandidate[] = []
    for (const link of links) {
      if (resolvedGroupKey(link) === bestKey) inGroup.push(link)
      else others.push(link)
    }
    return {
      filteredLinks: [...inGroup, ...others],
      dominantGroupKey: bestKey,
      dominantTotalCount: bestTotal,
      dominantCoverCount: bestCover,
      excludedCount: 0,
    }
  }

  return {
    filteredLinks: links,
    dominantGroupKey: null,
    dominantTotalCount: 0,
    dominantCoverCount: 0,
    excludedCount: 0,
  }
}

function recoverTitleFromLinkCandidate(link: SnapshotLinkCandidate): string {
  const direct = String(link.text || '').replace(/\s+/g, ' ').trim()
  if (direct && !isPseudoPostTitle(direct) && direct.length <= 220) {
    return direct
  }
  const nearby = String(link.nearbyText || '').trim()
  if (!nearby) return ''
  // Split nearbyText into segments by newline or double spaces and pick the cleanest non-pseudo line
  const parts = nearby
    .split(/[\n\r]+|\s{2,}/)
    .map(p => p.replace(/\s+/g, ' ').trim())
    .filter(p =>
      p.length >= 4 &&
      p.length <= 200 &&
      !isPseudoPostTitle(p) &&
      !/<[a-z/]|"\s*\/?>|\b(?:content|src|href)=["']/i.test(p),
    )
  if (parts.length > 0) {
    // Prefer the longest descriptive segment that isn't a pure date/counter
    parts.sort((a, b) => b.length - a.length)
    return parts[0]
  }
  return ''
}

const VIDEO_DURATION_TOKEN_RE = /(?:^|[\s\n])(\d{1,2}:\d{2}(?::\d{2})?)(?=$|[\s\n])/
const STANDALONE_COMPACT_NUM_RE = /^(?:[▷▶]\s*)?([0-9][0-9,]*(?:\.[0-9]+)?\s*(?:亿|万|w|W|k|K|m|M)?)\+?$/i

function parseBareViewToken(rawToken: string): number | null {
  const m = String(rawToken || '').trim().match(STANDALONE_COMPACT_NUM_RE)
  if (!m?.[1]) return null
  const token = m[1].trim()
  // Exclude zero-padded episode/chapter numbers like "01"
  if (/^0\d+$/.test(token)) return null
  const hasUnit = /(?:亿|万|w|k|m)$/i.test(token)
  const hasComma = token.includes(',')
  const val = parseMetricNumber(token)
  if (val === null || val <= 0) return null
  // Exclude bare years (e.g. 2024 / 2025)
  if (!hasUnit && !hasComma && val >= 1990 && val <= 2035) return null
  return val
}

export function extractPostMetricsFromNearby(nearbyText: string): {
  publishedLabel: string
  views: number
  likes: number
  comments: number
} {
  const text = String(nearbyText || '').slice(0, 400)
  const numToken = '([0-9][0-9,]*(?:\\.[0-9]+)?\\s*(?:亿|万|w|W|k|K|m|M)?\\+?)'
  const vMatch = text.match(new RegExp(numToken + '\\s*(?:播放|阅读|浏览|次观看|views)', 'i'))
  const lMatch = text.match(new RegExp('(?:赞同|点赞|(?<!获)赞)\\s*' + numToken + '|' + numToken + '\\s*(?:赞|点赞|likes)', 'i'))
  const cMatch = text.match(new RegExp(numToken + '\\s*(?:评论|条评论|comments)', 'i'))
  const dateMatch = text.match(/(?:\d{4}[-/.年]\d{1,2}[-/.月]\d{1,2}日?|\d+\s*(?:分钟|小时|天|周|个月)前|昨天|前天)/)
  let views = vMatch ? (parseMetricNumber(vMatch[1]) ?? 0) : 0

  // Bare icon-prefixed view count recognition on video cards:
  // When nearbyText contains a real video duration (e.g. 03:56 / 12:08, excluding date timestamps)
  // and standalone/leading compact numbers nearby (e.g. "1.2万\n18\n03:56\n标题"), recognize primary count as views.
  if (views === 0) {
    const textWithoutDates = text
      .replace(/\d{4}[-/.年]\d{1,2}[-/.月]\d{1,2}日?(?:\s+\d{1,2}:\d{2}(?::\d{2})?)?/g, ' ')
      .replace(/\d{1,2}[-/.月]\d{1,2}日?\s+\d{1,2}:\d{2}(?::\d{2})?/g, ' ')
    if (VIDEO_DURATION_TOKEN_RE.test(textWithoutDates)) {
      const lines = textWithoutDates
        .split(/\r?\n/)
        .map(l => l.trim())
        .filter(Boolean)
      const durationLineIdx = lines.findIndex(l => VIDEO_DURATION_TOKEN_RE.test(l))
      const beforeOrOnDuration: number[] = []
      const afterDuration: number[] = []

      for (let i = 0; i < lines.length; i++) {
        const line = lines[i]
        if (/^\d{1,2}:\d{2}(?::\d{2})?$/.test(line)) continue
        const bucket = (durationLineIdx < 0 || i <= durationLineIdx) ? beforeOrOnDuration : afterDuration
        const standalone = parseBareViewToken(line)
        if (standalone !== null) {
          bucket.push(standalone)
          continue
        }
        if (VIDEO_DURATION_TOKEN_RE.test(line)) {
          const tokens = line.replace(/\b\d{1,2}:\d{2}(?::\d{2})?\b/g, ' ').trim().split(/\s+/)
          for (const tok of tokens) {
            const v = parseBareViewToken(tok)
            if (v !== null) bucket.push(v)
          }
        }
      }

      if (beforeOrOnDuration.length > 0) {
        views = beforeOrOnDuration[0]
      } else if (afterDuration.length > 0) {
        views = afterDuration[0]
      }
    }
  }

  return {
    publishedLabel: dateMatch?.[0] || '',
    views,
    likes: lMatch ? (parseMetricNumber(lMatch[1] || lMatch[2]) ?? 0) : 0,
    comments: cMatch ? (parseMetricNumber(cMatch[1]) ?? 0) : 0,
  }
}

function pickAvatarFromCandidates(
  candidates: SnapshotImageCandidate[],
  ogImage: string,
  baseUrl: string,
): string {
  // 1) Explicit avatar URL pattern near top (strictly rejecting site favicons)
  const ranked = candidates
    .map(c => ({
      ...c,
      normUrl: normalizeImageUrl(c.url, baseUrl),
    }))
    .filter(c => Boolean(c.normUrl) && !isSiteFaviconUrl(c.normUrl))

  const explicitTop = ranked.find(c => c.nearTop && AVATAR_URL_PATTERN.test(c.normUrl))
  if (explicitTop) return explicitTop.normUrl

  // 2) Square-ish image near top (width & height between 32 and 360, aspect ratio ~1:1)
  const squareTop = ranked.find(c => {
    if (!c.nearTop) return false
    if (c.width >= 32 && c.height >= 32 && c.width <= 360 && c.height <= 360) {
      const ratio = c.width / c.height
      return ratio >= 0.75 && ratio <= 1.35
    }
    return false
  })
  if (squareTop) return squareTop.normUrl

  // 3) Any explicit avatar URL
  const explicitAny = ranked.find(c => AVATAR_URL_PATTERN.test(c.normUrl))
  if (explicitAny) return explicitAny.normUrl

  // 4) Fallback to og:image (rejecting site favicons like //www.bilibili.com/favicon.ico)
  const normOg = normalizeImageUrl(ogImage, baseUrl)
  return normOg && !isSiteFaviconUrl(normOg) ? normOg : ''
}

// ── Generic Read-Only Page Snapshotter (Path 1: ego-browser) ────────────────

/**
 * Strictly READ-ONLY, FIRST-SCREEN-ONLY, ZERO-PLATFORM-SELECTOR ego-browser page snapshotter.
 * Uses ONLY generic browser DOM APIs (meta tags, JSON-LD, visible text, anchor links, dimensioned images).
 */
function buildGenericEgoSnapshotScript(payloadPath: string): string {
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
let result = { ok: false, error: "no_target" };

try {
  const targetUrl = item?.url;
  if (!targetUrl) {
    result = { ok: false, error: "no_url" };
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
    // Adaptive read-only SPA readiness wait (zero scrolling, zero clicking):
    // Wait 600ms initially, then poll every 250ms up to 3500ms, exiting early once >= 3 post links carry valid non-avatar covers.
    const spaWaitStart = Date.now();
    await new Promise(r => setTimeout(r, 600));
    while (Date.now() - spaWaitStart < 3500) {
      const ready = await page.evaluate(() => {
        const href = String(location.href || "");
        const postHrefRe = /(?:\\/video\\/\\d+|\\/note\\/\\d+|\\/video\\/BV[\\w]+|\\/read\\/cv\\d+|\\/opus\\/\\d+|\\/p\\/\\d+|\\/question\\/\\d+\\/answer\\/\\d+|\\/zvideo\\/\\d+|\\/explore\\/[0-9a-zA-Z]+|\\/discovery\\/item\\/[0-9a-zA-Z]+|\\/status\\/\\d+|\\/originalPost\\/[\\w-]+|\\/watch\\?v=[\\w-]+|\\/shorts\\/[\\w-]+|\\/detail\\/\\d+|\\/ttarticle\\/|mp\\.weixin\\.qq\\.com\\/s)/i;
        const avatarUrlRe = /(?:avatar|\\/face\\/|head_img|round_head_img|noface|user_avatar|user-avatar|profile_images|v2-[a-z0-9]+_(?:xl|xs|is)\\.)/i;
        const siteFaviconRe = /(?:\\/favicon(?:-[a-z0-9x]+)?(?:\\.[a-z0-9]+)?$|\\/favicon\\.ico$|apple-touch-icon)/i;
        const chromeSel = "header,nav,aside,footer,dialog,[role='banner'],[role='navigation'],[role='complementary'],[role='contentinfo']";
        const normUrl = (raw) => {
          const s = String(raw || "").trim();
          if (!s || /^data:/i.test(s) || /^blob:/i.test(s) || /^javascript:/i.test(s)) return "";
          if (s.startsWith("//")) return "https:" + s;
          try {
            const u = new URL(s, href).toString();
            return /^https?:\\/\\//i.test(u) ? u : "";
          } catch { return ""; }
        };
        const isFavicon = (u) => {
          try { return siteFaviconRe.test(new URL(u).pathname); } catch { return siteFaviconRe.test(String(u || "").split(/[?#]/)[0]); }
        };
        const isAvif = (u, t) => /image\\/avif/i.test(String(t || "")) || /\\.avif(?:[@?#]|$)/i.test(String(u || ""));
        const pickFirstSrcsetUrl = (raw) => {
          const s = String(raw || "").trim();
          if (!s) return "";
          const parts = s.split(/,(?:\\s+|(?=(?:https?:)?\\/\\/))/);
          let avifFb = "";
          for (const part of parts) {
            const tok = part.trim().split(/\\s+/)[0];
            if (!tok) continue;
            const u = normUrl(tok);
            if (!u) continue;
            if (!isAvif(u)) return u;
            if (!avifFb) avifFb = u;
          }
          return avifFb;
        };
        const resolveImgUrl = (img) => {
          if (!img) return "";
          const direct = [
            normUrl(img.getAttribute("data-src")),
            normUrl(img.getAttribute("data-original")),
            normUrl(img.getAttribute("data-lazy-src")),
            pickFirstSrcsetUrl(img.getAttribute("srcset") || img.getAttribute("data-srcset")),
          ];
          for (const u of direct) { if (u) return u; }
          let picAvif = "";
          if (img.parentElement && img.parentElement.tagName === "PICTURE") {
            const sources = img.parentElement.querySelectorAll("source");
            for (const srcEl of sources) {
              const u = pickFirstSrcsetUrl(srcEl.getAttribute("srcset") || srcEl.getAttribute("data-srcset"));
              if (!u) continue;
              if (!isAvif(u, srcEl.getAttribute("type"))) return u;
              if (!picAvif) picAvif = u;
            }
          }
          const curSrc = normUrl(img.currentSrc);
          if (curSrc && !isAvif(curSrc)) return curSrc;
          const attrSrc = normUrl(img.getAttribute("src"));
          if (attrSrc && !isAvif(attrSrc)) return attrSrc;
          return picAvif || curSrc || attrSrc || "";
        };
        const hasValidCover = (el) => {
          if (!el || !el.querySelectorAll) return false;
          const imgs = el.querySelectorAll("img");
          for (let i = 0; i < imgs.length && i < 6; i++) {
            const u = resolveImgUrl(imgs[i]);
            if (u && !avatarUrlRe.test(u) && !isFavicon(u)) return true;
          }
          const sources = el.querySelectorAll("picture source");
          for (let i = 0; i < sources.length && i < 6; i++) {
            const u = pickFirstSrcsetUrl(sources[i].getAttribute("srcset") || sources[i].getAttribute("data-srcset"));
            if (u && !avatarUrlRe.test(u) && !isFavicon(u)) return true;
          }
          return false;
        };
        const readyHrefs = new Set();
        const anchors = Array.from(document.querySelectorAll("a[href]")).slice(0, 260);
        for (const a of anchors) {
          if (a.closest(chromeSel)) continue;
          const absHref = normUrl(a.getAttribute("href") || "");
          if (!absHref || !postHrefRe.test(absHref) || readyHrefs.has(absHref)) continue;
          let cur = a;
          for (let d = 0; d < 4 && cur && cur !== document.body; d++) {
            if (d > 0) {
              const subSet = new Set();
              for (const sa of cur.querySelectorAll("a[href]")) {
                const sh = normUrl(sa.getAttribute("href") || "");
                if (sh && postHrefRe.test(sh)) { subSet.add(sh); if (subSet.size >= 3) break; }
              }
              if (subSet.size >= 3) break;
            }
            if (hasValidCover(cur)) {
              readyHrefs.add(absHref);
              break;
            }
            cur = cur.parentElement;
          }
          if (readyHrefs.size >= 3) return true;
        }
        return false;
      }).catch(() => false);
      if (ready) break;
      const remaining = 3500 - (Date.now() - spaWaitStart);
      if (remaining <= 0) break;
      await new Promise(r => setTimeout(r, Math.min(250, remaining)));
    }

    const snap = await page.evaluate(() => {
      const href = String(location.href || "");
      const docTitle = String(document.title || "").trim();
      const hasPassword = !!document.querySelector('input[type="password"]');
      const isLoginUrl = /(?:\\/login|\\/signin|passport\\.|\\/i\\/flow\\/login|\\/verify|captcha|waf|antispam|sec\\.|access_denied)/i.test(href);
      const rawBodyText = (document.body?.innerText || "").replace(/\\r/g, "");
      const bodyText = rawBodyText.replace(/[ \\t]+/g, " ").replace(/\\n{3,}/g, "\\n\\n").trim().slice(0, 12000);
      const secGate = /(?:安全验证|环境异常|请完成(?:安全)?验证|滑块验证|人机验证|访问过于频繁|请拖动滑块|verify you are human|captcha)/i.test(docTitle + "\\n" + bodyText.slice(0, 1200));
      const loginWall = hasPassword || isLoginUrl || /^(?:登录|扫码登录|请登录|账号登录|登录\\/注册|Sign in|Log in)/m.test(bodyText.slice(0, 600));

      const normUrl = (raw) => {
        const s = String(raw || "").trim();
        if (!s || /^data:/i.test(s) || /^blob:/i.test(s) || /^javascript:/i.test(s)) return "";
        if (s.startsWith("//")) return "https:" + s;
        try {
          const u = new URL(s, href).toString();
          return /^https?:\\/\\//i.test(u) ? u : "";
        } catch {
          return "";
        }
      };

      const siteFaviconRe = /(?:\\/favicon(?:-[a-z0-9x]+)?(?:\\.[a-z0-9]+)?$|\\/favicon\\.ico$|apple-touch-icon)/i;
      const isSiteFavicon = (u) => {
        const n = normUrl(u);
        if (!n) return false;
        try { return siteFaviconRe.test(new URL(n).pathname); } catch { return siteFaviconRe.test(n.split(/[?#]/)[0]); }
      };
      const isAvifUrl = (u, mime) => /image\\/avif/i.test(String(mime || "")) || /\\.avif(?:[@?#]|$)/i.test(String(u || ""));
      const pickFirstSrcsetUrl = (raw) => {
        const s = String(raw || "").trim();
        if (!s) return "";
        const parts = s.split(/,(?:\\s+|(?=(?:https?:)?\\/\\/))/);
        let avifFallback = "";
        for (const part of parts) {
          const tok = part.trim().split(/\\s+/)[0];
          if (!tok) continue;
          const u = normUrl(tok);
          if (!u) continue;
          if (!isAvifUrl(u)) return u;
          if (!avifFallback) avifFallback = u;
        }
        return avifFallback;
      };
      const resolveImgUrl = (img) => {
        if (!img) return "";
        const candidates = [
          normUrl(img.getAttribute("data-src")),
          normUrl(img.getAttribute("data-original")),
          normUrl(img.getAttribute("data-lazy-src")),
          pickFirstSrcsetUrl(img.getAttribute("srcset") || img.getAttribute("data-srcset")),
        ];
        for (const u of candidates) {
          if (u) return u;
        }
        let picAvif = "";
        if (img.parentElement && img.parentElement.tagName === "PICTURE") {
          const sources = img.parentElement.querySelectorAll("source");
          for (const srcEl of sources) {
            const u = pickFirstSrcsetUrl(srcEl.getAttribute("srcset") || srcEl.getAttribute("data-srcset"));
            if (!u) continue;
            if (!isAvifUrl(u, srcEl.getAttribute("type"))) return u;
            if (!picAvif) picAvif = u;
          }
        }
        const curSrc = normUrl(img.currentSrc);
        if (curSrc && !isAvifUrl(curSrc)) return curSrc;
        const attrSrc = normUrl(img.getAttribute("src"));
        if (attrSrc && !isAvifUrl(attrSrc)) return attrSrc;
        return picAvif || curSrc || attrSrc || "";
      };

      const metaVal = (attr, val) => {
        const el = document.querySelector('meta[' + attr + '="' + val + '"]');
        return (el?.getAttribute("content") || "").trim();
      };

      const meta = {
        ogTitle: metaVal("property", "og:title") || metaVal("name", "twitter:title") || "",
        ogDescription: metaVal("property", "og:description") || metaVal("name", "twitter:description") || "",
        description: metaVal("name", "description") || "",
        ogImage: normUrl(metaVal("property", "og:image") || metaVal("name", "twitter:image") || ""),
      };

      // Standard W3C JSON-LD metadata
      const jsonLd = [];
      for (const s of Array.from(document.querySelectorAll('script[type="application/ld+json"]')).slice(0, 6)) {
        try {
          const parsed = JSON.parse(s.textContent || "");
          const items = Array.isArray(parsed) ? parsed : [parsed];
          for (const node of items) {
            if (!node || typeof node !== "object") continue;
            const imgRaw = typeof node.image === "string"
              ? node.image
              : (typeof node.author?.image === "string" ? node.author.image : (typeof node.mainEntity?.image === "string" ? node.mainEntity.image : ""));
            jsonLd.push({
              type: String(node["@type"] || ""),
              name: String(node.mainEntity?.name || node.name || "").trim().slice(0, 120),
              authorName: String(node.author?.name || "").trim().slice(0, 120),
              image: normUrl(imgRaw),
              description: String(node.description || "").trim().slice(0, 300),
            });
          }
        } catch {}
      }

      // Generic recommendation/related-feed section cutoff (ZERO platform CSS selectors!)
      const recMarkerRe = /^(?:猜你喜欢|相关推荐|热门推荐|为你推荐|推荐视频|大家都在搜|你可能喜欢|热搜|Recommended(?:\\s+for\\s+you)?|More\\s+videos)\\s*[:：>›»·]*$/i;
      const postHrefRe = /(?:\\/video\\/\\d+|\\/note\\/\\d+|\\/video\\/BV[\\w]+|\\/read\\/cv\\d+|\\/opus\\/\\d+|\\/p\\/\\d+|\\/question\\/\\d+\\/answer\\/\\d+|\\/zvideo\\/\\d+|\\/explore\\/[0-9a-zA-Z]+|\\/discovery\\/item\\/[0-9a-zA-Z]+|\\/status\\/\\d+|\\/originalPost\\/[\\w-]+|\\/watch\\?v=[\\w-]+|\\/shorts\\/[\\w-]+|\\/detail\\/\\d+|\\/ttarticle\\/|mp\\.weixin\\.qq\\.com\\/s)/i;
      const avatarUrlRe = /(?:avatar|\\/face\\/|head_img|round_head_img|noface|user_avatar|user-avatar|profile_images|v2-[a-z0-9]+_(?:xl|xs|is)\\.)/i;
      const chromeSelector = "header,nav,aside,footer,dialog,[role='banner'],[role='navigation'],[role='complementary'],[role='contentinfo'],[role='listbox'],[role='menu'],[role='combobox'],[role='search'],[role='dialog'],[aria-autocomplete],[aria-haspopup='listbox']";

      const excludedAsides = [];
      let recCutoffEl = null;
      const sectionNodes = Array.from(document.querySelectorAll("h1,h2,h3,h4,h5,h6,section,aside,div,span,p,strong,b")).slice(0, 1200);
      for (const el of sectionNodes) {
        if (el.closest("header,nav,a")) continue;
        const txt = String(el.innerText || "").replace(/\\s+/g, " ").trim();
        if (!txt || txt.length > 28 || !recMarkerRe.test(txt)) continue;
        const asideParent = el.closest("aside");
        if (asideParent) {
          if (!excludedAsides.includes(asideParent)) excludedAsides.push(asideParent);
          continue;
        }
        if (!recCutoffEl) {
          recCutoffEl = el;
          break;
        }
      }

      // Truncate visibleText at standalone recommendation marker line so LLM stays focused on the creator
      const cleanBodyText = (() => {
        const lines = bodyText.split("\\n");
        let acc = 0;
        const kept = [];
        for (const ln of lines) {
          const t = ln.trim();
          if (acc >= 120 && t.length <= 28 && recMarkerRe.test(t)) break;
          kept.push(ln);
          acc += ln.length + 1;
        }
        return kept.join("\\n").trim().slice(0, 12000);
      })();

      // Helpers for generic Dominant Repeating Sibling Group DOM clustering (ZERO platform CSS classes!)
      const isVisibleEl = (el) => {
        if (!el || el.nodeType !== 1) return false;
        try {
          const cs = window.getComputedStyle(el);
          if (!cs || cs.display === "none" || cs.visibility === "hidden" || cs.opacity === "0") return false;
        } catch {}
        return true;
      };

      const countDistinctPostHrefs = (container) => {
        const set = new Set();
        if (!container) return set;
        if (container.tagName === "A") {
          const h = normUrl(container.getAttribute("href") || "");
          if (h && postHrefRe.test(h)) set.add(h);
        }
        const subLinks = container.querySelectorAll ? container.querySelectorAll("a[href]") : [];
        for (let i = 0; i < subLinks.length; i++) {
          const h = normUrl(subLinks[i].getAttribute("href") || "");
          if (h && postHrefRe.test(h)) {
            set.add(h);
            if (set.size >= 4) break;
          }
        }
        return set;
      };

      const extractCardCoverUrl = (container) => {
        if (!container || !container.querySelectorAll) return "";
        let bestUrl = "";
        let bestArea = -1;
        const imgs = container.querySelectorAll("img");
        for (let i = 0; i < imgs.length && i < 8; i++) {
          const img = imgs[i];
          const src = resolveImgUrl(img);
          if (!src || avatarUrlRe.test(src) || isSiteFavicon(src)) continue;
          const r = img.getBoundingClientRect();
          const w = r.width || img.naturalWidth || 0;
          const h = r.height || img.naturalHeight || 0;
          if (w > 0 && h > 0 && (w < 70 || h < 45)) continue;
          const area = w * h;
          if (area > bestArea) {
            bestArea = area;
            bestUrl = src;
          }
        }
        if (bestUrl) return bestUrl;
        // Fallback: <picture><source srcset> without a resolved <img>
        const pictures = container.querySelectorAll("picture");
        for (let i = 0; i < pictures.length && i < 4; i++) {
          const pic = pictures[i];
          let picAvif = "";
          for (const srcEl of pic.querySelectorAll("source")) {
            const u = pickFirstSrcsetUrl(srcEl.getAttribute("srcset") || srcEl.getAttribute("data-srcset"));
            if (!u || avatarUrlRe.test(u) || isSiteFavicon(u)) continue;
            if (!isAvifUrl(u, srcEl.getAttribute("type"))) return u;
            if (!picAvif) picAvif = u;
          }
          if (picAvif) return picAvif;
        }
        // Fallback: background-image cover on non-tiny descendant elements
        const styled = container.querySelectorAll("[style*='background']");
        for (let i = 0; i < styled.length && i < 6; i++) {
          const el = styled[i];
          const bg = String(el.style?.backgroundImage || "");
          const m = bg.match(/url\\(["']?([^"')]+)["']?\\)/i);
          if (!m || !m[1]) continue;
          const src = normUrl(m[1]);
          if (!src || avatarUrlRe.test(src) || isSiteFavicon(src)) continue;
          const r = el.getBoundingClientRect();
          if ((r.width === 0 && r.height === 0) || (r.width >= 70 && r.height >= 45)) {
            return src;
          }
        }
        return "";
      };

      const parentGroupIds = new Map();
      let nextGroupSeq = 1;

      const findRepeatingItemContext = (a) => {
        let cur = a;
        for (let depth = 0; depth <= 4 && cur && cur !== document.body && cur !== document.documentElement; depth++) {
          if (cur.tagName === "MAIN" || cur.tagName === "BODY" || cur.tagName === "HTML") break;
          if (depth > 0 && countDistinctPostHrefs(cur).size >= 3) break;
          const parent = cur.parentElement;
          if (!parent || parent === document.body || parent === document.documentElement) break;
          const siblings = Array.from(parent.children);
          if (siblings.length >= 3) {
            let matchingSibs = 0;
            const distinctHrefs = new Set();
            for (let i = 0; i < siblings.length && i < 120; i++) {
              const sib = siblings[i];
              if (sib.tagName !== cur.tagName) continue;
              if (!isVisibleEl(sib)) continue;
              const sh = countDistinctPostHrefs(sib);
              if (sh.size >= 1 && sh.size <= 2) {
                matchingSibs++;
                sh.forEach(h => distinctHrefs.add(h));
              }
            }
            if (matchingSibs >= 3 && distinctHrefs.size >= 3) {
              let gid = parentGroupIds.get(parent);
              if (!gid) {
                gid = "dom-group-" + nextGroupSeq++;
                parentGroupIds.set(parent, gid);
              }
              return { groupKey: gid, groupSize: distinctHrefs.size, itemEl: cur };
            }
          }
          cur = parent;
        }
        return { groupKey: "", groupSize: 0, itemEl: null };
      };

      // Generic anchor link collection with Dominant Repeating Sibling Group tagging (ZERO platform CSS selectors!)
      const links = [];
      const linkByHref = new Map();
      const anchors = Array.from(document.querySelectorAll("a[href]")).slice(0, 420);
      for (const a of anchors) {
        if (links.length >= 120) break;
        if (a.closest(chromeSelector)) continue;
        const formAncestor = a.closest("form");
        if (formAncestor && formAncestor.querySelector("input")) continue;
        if (!isVisibleEl(a)) continue;
        const aRect = a.getBoundingClientRect();
        if (aRect.width === 0 && aRect.height === 0) continue;
        if (excludedAsides.some(as => as.contains(a))) continue;
        if (recCutoffEl && (recCutoffEl.contains(a) || (recCutoffEl.compareDocumentPosition(a) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0)) {
          break;
        }
        const absHref = normUrl(a.getAttribute("href") || "");
        if (!absHref) continue;
        const isPostLink = postHrefRe.test(absHref);
        const text = String(a.getAttribute("title") || a.innerText || a.textContent || "").replace(/\\s+/g, " ").trim().slice(0, 200);

        const groupCtx = isPostLink ? findRepeatingItemContext(a) : { groupKey: "", groupSize: 0, itemEl: null };

        // Extract nearbyText & cover image scoped strictly within the item card wrapper (never bleeding across sibling cards)
        let nearbyText = "";
        let imgUrl = "";
        if (groupCtx.itemEl) {
          nearbyText = String(groupCtx.itemEl.innerText || "").replace(/[ \\t]+/g, " ").replace(/\\n{2,}/g, "\\n").trim();
          imgUrl = extractCardCoverUrl(groupCtx.itemEl);
        }
        if (!nearbyText || !imgUrl) {
          let cur = a;
          for (let depth = 0; depth < 5 && cur && cur !== document.body; depth++) {
            if (depth > 0 && countDistinctPostHrefs(cur).size >= 3) break;
            if (!nearbyText) {
              const txt = String(cur.innerText || "").replace(/[ \\t]+/g, " ").replace(/\\n{2,}/g, "\\n").trim();
              if (txt.length >= 12 && txt.length <= 420) {
                nearbyText = txt;
              }
            }
            if (!imgUrl) {
              imgUrl = extractCardCoverUrl(cur);
            }
            if (nearbyText.length >= 25 && imgUrl) break;
            cur = cur.parentElement;
          }
        }

        if (!text && !nearbyText && !imgUrl) continue;

        const existing = linkByHref.get(absHref);
        const isPureStatsText = (t) => !t || t.length < 4 || /^(?:(?:[▷▶♡♥❤👍]?\\s*[\\d.,]+\\s*(?:亿|万|w|k|m)?\\+?|\\d{1,2}:\\d{2}(?::\\d{2})?)(?:\\s+|$))+$/i.test(t);
        if (existing) {
          // Merge sibling anchors pointing to the same post (e.g. cover <a> + title <a>)
          if (isPureStatsText(existing.text) && !isPureStatsText(text)) existing.text = text;
          if (nearbyText && !existing.nearbyText.includes(nearbyText)) {
            if (nearbyText.includes(existing.nearbyText)) {
              existing.nearbyText = nearbyText.slice(0, 360);
            } else {
              existing.nearbyText = (existing.nearbyText + "\\n" + nearbyText).trim().slice(0, 360);
            }
          }
          if (!existing.imgUrl && imgUrl) existing.imgUrl = imgUrl.slice(0, 1000);
          if (!existing.groupKey && groupCtx.groupKey) {
            existing.groupKey = groupCtx.groupKey;
            existing.groupSize = groupCtx.groupSize;
          }
          continue;
        }

        const entry = {
          text,
          href: absHref.slice(0, 1000),
          nearbyText: nearbyText.slice(0, 360),
          ...(imgUrl ? { imgUrl: imgUrl.slice(0, 1000) } : {}),
          ...(groupCtx.groupKey ? { groupKey: groupCtx.groupKey, groupSize: groupCtx.groupSize } : {}),
        };
        linkByHref.set(absHref, entry);
        links.push(entry);
      }

      // Generic dimensioned image candidates (ALWAYS normalized to https://, resolving lazy attrs & <picture><source>)
      const imageCandidates = [];
      const seenImg = new Set();
      const imgs = Array.from(document.querySelectorAll("img")).slice(0, 180);
      for (const img of imgs) {
        if (imageCandidates.length >= 50) break;
        const src = resolveImgUrl(img);
        if (!src || isSiteFavicon(src) || seenImg.has(src)) continue;
        const rect = img.getBoundingClientRect();
        const width = Math.round(rect.width || img.naturalWidth || 0);
        const height = Math.round(rect.height || img.naturalHeight || 0);
        // Skip tiny icons / tracking pixels when dimensions are known
        if (width > 0 && height > 0 && width < 24 && height < 24) continue;
        const nearTop = rect.top >= -40 && rect.top <= 560;
        seenImg.add(src);
        imageCandidates.push({
          url: src.slice(0, 1000),
          alt: String(img.getAttribute("alt") || "").replace(/\\s+/g, " ").trim().slice(0, 120),
          width,
          height,
          nearTop,
        });
      }

      const hasUsefulData = Boolean(
        meta.ogTitle ||
        jsonLd.length > 0 ||
        links.length > 0 ||
        bodyText.length > 200
      );
      const needsLogin = secGate || (loginWall && !hasUsefulData);

      return {
        ok: true,
        url: href,
        title: docTitle,
        needsLogin,
        authGateReason: secGate
          ? "登录已过期或触发平台安全校验，请前往浏览器重新登录"
          : (needsLogin ? "登录已过期，请前往浏览器重新登录" : ""),
        meta,
        jsonLd,
        visibleText: cleanBodyText,
        links,
        imageCandidates,
      };
    });

    result = snap;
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

async function captureEgoPageSnapshot(
  egoPath: string,
  target: {url: string, exactUrl?: boolean},
): Promise<PageSnapshot | null> {
  const payloadFile = join(tmpdir(), `noeflare-media-snap-${shortId('msnap')}-${now()}.json`)
  try {
    await writeFile(
      payloadFile,
      JSON.stringify({taskSpaceName: 'noeflare-media-sync', target}),
      {encoding: 'utf8', mode: 0o600},
    )
    const script = buildGenericEgoSnapshotScript(payloadFile)
    const {stdout} = await execFileAsync(egoPath, ['nodejs', '-e', script], {
      timeout: 22_000,
      maxBuffer: 4 * 1024 * 1024,
    })
    return extractSyncMarkerJson<PageSnapshot>(stdout)
  } catch {
    return null
  } finally {
    await rm(payloadFile, {force: true}).catch(() => {})
  }
}

// ── Generic Read-Only Page Snapshotter (Path 2: Polite Fetch HTML Fallback) ─

function extractHtmlAttr(attrs: string, attrName: string): string {
  const esc = attrName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const m = attrs.match(new RegExp(`(?:^|\\s)${esc}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i'))
  return m ? decodeHtmlEntities(m[1] ?? m[2] ?? '').trim() : ''
}

function resolveHtmlPictureSources(pictureInnerHtml: string, baseUrl: string): {nonAvif: string, avif: string} {
  let nonAvif = ''
  let avif = ''
  const sourceRe = /<source\b([^>]*)>/gi
  let sm: RegExpExecArray | null
  while ((sm = sourceRe.exec(pictureInnerHtml)) !== null) {
    const sAttrs = sm[1] || ''
    const sType = extractHtmlAttr(sAttrs, 'type')
    const sSrcset = extractHtmlAttr(sAttrs, 'srcset') || extractHtmlAttr(sAttrs, 'data-srcset')
    const u = pickFirstSrcsetUrl(sSrcset, baseUrl)
    if (!u) continue
    if (!isAvifImageUrl(u, sType)) {
      if (!nonAvif) nonAvif = u
    } else if (!avif) {
      avif = u
    }
  }
  return {nonAvif, avif}
}

function resolveHtmlImgUrl(attrs: string, baseUrl: string, pictureInnerHtml = ''): string {
  const directCandidates = [
    normalizeImageUrl(extractHtmlAttr(attrs, 'data-src'), baseUrl),
    normalizeImageUrl(extractHtmlAttr(attrs, 'data-original'), baseUrl),
    normalizeImageUrl(extractHtmlAttr(attrs, 'data-lazy-src'), baseUrl),
    pickFirstSrcsetUrl(extractHtmlAttr(attrs, 'srcset') || extractHtmlAttr(attrs, 'data-srcset'), baseUrl),
  ]
  for (const u of directCandidates) {
    if (u) return u
  }
  const pic = pictureInnerHtml ? resolveHtmlPictureSources(pictureInnerHtml, baseUrl) : {nonAvif: '', avif: ''}
  if (pic.nonAvif) return pic.nonAvif
  const attrSrc = normalizeImageUrl(extractHtmlAttr(attrs, 'src'), baseUrl)
  if (attrSrc && !isAvifImageUrl(attrSrc)) return attrSrc
  return pic.avif || attrSrc || ''
}

function extractFirstImageFromHtmlFragment(
  fragment: string,
  baseUrl: string,
  opts: {skipAvatar?: boolean} = {},
): string {
  if (!fragment) return ''
  const mediaRe = /<picture\b[^>]*>([\s\S]*?)<\/picture>|<img\b([^>]*)>/gi
  let m: RegExpExecArray | null
  while ((m = mediaRe.exec(fragment)) !== null) {
    let url = ''
    if (m[1] !== undefined) {
      const innerImgAttrs = m[1].match(/<img\b([^>]*)>/i)?.[1] || ''
      if (innerImgAttrs) {
        url = resolveHtmlImgUrl(innerImgAttrs, baseUrl, m[1])
      } else {
        const pic = resolveHtmlPictureSources(m[1], baseUrl)
        url = pic.nonAvif || pic.avif
      }
    } else if (m[2] !== undefined) {
      url = resolveHtmlImgUrl(m[2], baseUrl)
    }
    if (!url || isSiteFaviconUrl(url)) continue
    if (opts.skipAvatar && AVATAR_URL_PATTERN.test(url)) continue
    return url
  }
  return ''
}

async function fetchGenericHtmlSnapshot(route: ExtractChannelRoute): Promise<PageSnapshot> {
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
      const needsLogin = res.status === 401 || res.status === 403
      return {
        ok: false,
        url: finalUrl,
        title: '',
        needsLogin,
        authGateReason: needsLogin ? '登录已过期或该页面需要登录访问，请前往浏览器重新登录' : undefined,
        meta: {ogTitle: '', ogDescription: '', description: '', ogImage: ''},
        jsonLd: [],
        visibleText: '',
        links: [],
        imageCandidates: [],
        error: `HTTP ${res.status}`,
      }
    }

    const html = (await res.text()).slice(0, 480_000)
    const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)
    const pageTitle = decodeHtmlEntities(titleMatch?.[1] || '').replace(/\s+/g, ' ').trim()
    const ogTitle = extractMetaContent(html, 'property', 'og:title') || extractMetaContent(html, 'name', 'twitter:title')
    const ogDescription = extractMetaContent(html, 'property', 'og:description') || extractMetaContent(html, 'name', 'twitter:description')
    const description = extractMetaContent(html, 'name', 'description')
    const ogImage = normalizeImageUrl(
      extractMetaContent(html, 'property', 'og:image') || extractMetaContent(html, 'name', 'twitter:image'),
      finalUrl,
    )
    const visibleText = stripTagsToText(html).slice(0, 12000)
    const gate = detectAuthGateText(finalUrl, pageTitle, visibleText, /<input[^>]+type=["']password["']/i.test(html))

    // Standard JSON-LD extraction
    const jsonLd: PageSnapshot['jsonLd'] = []
    const ldMatches = [...html.matchAll(/<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)]
    for (const m of ldMatches.slice(0, 6)) {
      try {
        const parsed = JSON.parse(m[1])
        const items = Array.isArray(parsed) ? parsed : [parsed]
        for (const node of items) {
          if (!node || typeof node !== 'object') continue
          const imgRaw = typeof node.image === 'string'
            ? node.image
            : (typeof node.author?.image === 'string' ? node.author.image : (typeof node.mainEntity?.image === 'string' ? node.mainEntity.image : ''))
          jsonLd.push({
            type: String(node['@type'] || ''),
            name: String(node.mainEntity?.name || node.name || '').trim().slice(0, 120),
            authorName: String(node.author?.name || '').trim().slice(0, 120),
            image: normalizeImageUrl(imgRaw, finalUrl),
            description: String(node.description || '').trim().slice(0, 300),
          })
        }
      } catch {}
    }

    // Standard WeChat MP page script globals (JS metadata, no fragile CSS selectors)
    let wechatMeta: PageSnapshot['wechatMeta']
    if (route.platformId === 'wechat_mp') {
      const varNicknameMatch =
        html.match(/var\s+nickname\s*=\s*(?:htmlDecode\()?\s*["']([^"']+)["']/i) ||
        html.match(/nickname\s*:\s*["']([^"']+)["']/i)
      const jsNameMatch = html.match(/id=["']js_name["'][^>]*>([\s\S]*?)<\/a>/i)
      const wxName = decodeHtmlEntities(
        (jsNameMatch?.[1] ? stripTagsToText(jsNameMatch[1]) : '') || varNicknameMatch?.[1] || '',
      ).trim()
      const wxUserName = html.match(/var\s+user_name\s*=\s*["']([^"']+)["']/i)?.[1]?.trim() || ''
      const wxAvatar = normalizeImageUrl(
        html.match(/var\s+round_head_img\s*=\s*["']([^"']+)["']/i)?.[1] ||
        html.match(/var\s+ori_head_img_url\s*=\s*["']([^"']+)["']/i)?.[1] ||
        html.match(/hd_head_img\s*:\s*["']([^"']+)["']/i)?.[1] ||
        '',
        finalUrl,
      )
      const msgTitle = decodeHtmlEntities(
        html.match(/var\s+msg_title\s*=\s*['"]([^'"]+)['"]/i)?.[1] || ogTitle || pageTitle,
      ).trim()
      const msgDesc = decodeHtmlEntities(
        html.match(/var\s+msg_desc\s*=\s*['"]([^'"]+)['"]/i)?.[1] || ogDescription || description,
      ).trim()
      const msgCover = normalizeImageUrl(
        html.match(/var\s+msg_cdn_url\s*=\s*["']([^"']+)["']/i)?.[1] || ogImage || '',
        finalUrl,
      )
      const ctMatch = html.match(/var\s+ct\s*=\s*["'](\d{9,11})["']/i)
      const pubTimeSec = ctMatch ? Number(ctMatch[1]) : 0
      const publishedAt = pubTimeSec > 0 ? pubTimeSec * 1000 : 0
      const pubLabelMatch = html.match(/var\s+publish_time\s*=\s*["']([^"']+)["']/i)
      const publishedLabel = pubLabelMatch?.[1] || (publishedAt ? toLocalDateKey(publishedAt) : '')
      wechatMeta = {
        displayName: wxName,
        handle: wxUserName,
        avatarUrl: wxAvatar,
        bio: msgDesc,
        msgTitle,
        msgDesc,
        msgCover,
        publishedAt,
        publishedLabel,
      }
    }

    // Generic <a href="..."> link candidates (body-only, recommendation-section truncated, chrome stripped for links, safe HTML boundaries)
    const rawBodyHtml = html
      .replace(/<head\b[^>]*>[\s\S]*?<\/head>/gi, ' ')
      .replace(/<(script|style|noscript|svg|template)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    const bodyHtml = truncateHtmlAtRecommendationSection(rawBodyHtml)
    const mainLinksHtml = stripChromeContainersForLinkScan(bodyHtml)
    const cleanVisibleText = truncateTextAtRecommendationSection(
      stripTagsToText(bodyHtml) || visibleText,
    ).slice(0, 12000)
    const links: SnapshotLinkCandidate[] = []
    const linkByHref = new Map<string, SnapshotLinkCandidate>()
    const anchorRe = /<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi
    let aMatch: RegExpExecArray | null
    let scannedLinks = 0
    while ((aMatch = anchorRe.exec(mainLinksHtml)) !== null && links.length < 120 && scannedLinks < 1000) {
      scannedLinks++
      const absHref = normalizeImageUrl(decodeHtmlEntities(aMatch[1] || ''), finalUrl)
      if (!absHref) continue
      const text = stripTagsToText(aMatch[2] || '').slice(0, 200)
      const beforeRaw = mainLinksHtml.slice(Math.max(0, aMatch.index - 480), aMatch.index)
        .replace(/^[^<>]*>/, '')
        .replace(/<a\b[^>]*>[\s\S]*?<\/a>/gi, '\n')
        .replace(/^[\s\S]*?<\/a>/i, '\n')
        .replace(/<a\b[^>]*>[\s\S]*$/i, '\n')
      const afterRaw = mainLinksHtml.slice(aMatch.index + aMatch[0].length, Math.min(mainLinksHtml.length, aMatch.index + aMatch[0].length + 360))
        .replace(/<[^<>]*$/, '')
        .replace(/<a\b[^>]*>[\s\S]*?<\/a>/gi, '\n')
        .replace(/^[\s\S]*?<\/a>/i, '\n')
        .replace(/<a\b[^>]*>[\s\S]*$/i, '\n')
      const nearbyChunk = `${beforeRaw}\n${aMatch[2] || ''}\n${afterRaw}`
        .replace(/<(?:br\s*\/?|\/(?:div|p|li|article|section|h[1-6]|tr|dd|dt))>/gi, '\n')
        .replace(/<[^>]+>/g, ' ')
      const nearbyText = decodeHtmlEntities(nearbyChunk)
        .split(/\r?\n/)
        .map(line => line.replace(/\s+/g, ' ').trim())
        .filter(Boolean)
        .join('\n')
        .slice(0, 320)
      const imgUrl =
        extractFirstImageFromHtmlFragment(aMatch[2] || '', finalUrl, {skipAvatar: true}) ||
        extractFirstImageFromHtmlFragment(`${beforeRaw} ${afterRaw}`, finalUrl, {skipAvatar: true})
      if (!text && !nearbyText && !imgUrl) continue

      const existing = linkByHref.get(absHref)
      if (existing) {
        if ((!existing.text || isPseudoPostTitle(existing.text)) && text && !isPseudoPostTitle(text)) existing.text = text
        if (nearbyText && !existing.nearbyText.includes(nearbyText)) {
          if (nearbyText.includes(existing.nearbyText)) {
            existing.nearbyText = nearbyText.slice(0, 360)
          } else {
            existing.nearbyText = `${existing.nearbyText}\n${nearbyText}`.trim().slice(0, 360)
          }
        }
        if (!existing.imgUrl && imgUrl) existing.imgUrl = imgUrl.slice(0, 1000)
        continue
      }

      const entry: SnapshotLinkCandidate = {
        text,
        href: absHref.slice(0, 1000),
        nearbyText,
        ...(imgUrl ? {imgUrl: imgUrl.slice(0, 1000)} : {}),
      }
      linkByHref.set(absHref, entry)
      links.push(entry)
    }

    // HTML-fallback clustering: group post-like links by canonical URL pattern + real cover presence
    const htmlGroupCounts = new Map<string, number>()
    for (const l of links) {
      if (!GENERIC_POST_HREF_PATTERN.test(l.href)) continue
      const hasCover = Boolean(l.imgUrl && !isLikelyAvatarUrl(l.imgUrl))
      const gk = `html-group:${extractPostUrlPatternKey(l.href)}:${hasCover ? 'cover' : 'nocover'}`
      l.groupKey = gk
      htmlGroupCounts.set(gk, (htmlGroupCounts.get(gk) || 0) + 1)
    }
    for (const l of links) {
      if (l.groupKey) {
        l.groupSize = htmlGroupCounts.get(l.groupKey) || 1
      }
    }

    // Generic <img> & <picture><source srcset> candidates (normalized to https://, skipping lazy placeholders & site favicons)
    const imageCandidates: SnapshotImageCandidate[] = []
    const seenImg = new Set<string>()
    const mediaTagRe = /<picture\b[^>]*>([\s\S]*?)<\/picture>|<img\b([^>]*)>/gi
    let imgMatch: RegExpExecArray | null
    const topThreshold = Math.max(4000, Math.floor(html.length * 0.3))
    let scannedImgs = 0
    while ((imgMatch = mediaTagRe.exec(html)) !== null && imageCandidates.length < 50 && scannedImgs < 300) {
      scannedImgs++
      const pictureInner = imgMatch[1] ?? ''
      const attrs = pictureInner ? (pictureInner.match(/<img\b([^>]*)>/i)?.[1] || '') : (imgMatch[2] || '')
      const norm = attrs
        ? resolveHtmlImgUrl(attrs, finalUrl, pictureInner)
        : (() => {
            const pic = resolveHtmlPictureSources(pictureInner, finalUrl)
            return pic.nonAvif || pic.avif
          })()
      if (!norm || isSiteFaviconUrl(norm) || seenImg.has(norm)) continue
      const alt = extractHtmlAttr(attrs, 'alt').slice(0, 120)
      const width = Number(attrs.match(/\bwidth=["']?(\d+)/i)?.[1] || 0) || 0
      const height = Number(attrs.match(/\bheight=["']?(\d+)/i)?.[1] || 0) || 0
      if (width > 0 && height > 0 && width < 24 && height < 24) continue
      seenImg.add(norm)
      imageCandidates.push({
        url: norm.slice(0, 1000),
        alt,
        width,
        height,
        nearTop: imgMatch.index <= topThreshold,
      })
    }

    const hasUsefulData = Boolean(
      ogTitle ||
      jsonLd.length > 0 ||
      wechatMeta?.displayName ||
      wechatMeta?.msgTitle ||
      links.some(l => GENERIC_POST_HREF_PATTERN.test(l.href)),
    )
    const needsLogin = gate.gated && !hasUsefulData

    return {
      ok: true,
      url: finalUrl,
      title: pageTitle,
      needsLogin,
      authGateReason: needsLogin ? gate.reason : undefined,
      meta: {ogTitle, ogDescription, description, ogImage},
      jsonLd,
      ...(wechatMeta ? {wechatMeta} : {}),
      visibleText: cleanVisibleText,
      links,
      imageCandidates,
    }
  } catch (err: any) {
    return {
      ok: false,
      url: route.normalizedUrl,
      title: '',
      meta: {ogTitle: '', ogDescription: '', description: '', ogImage: ''},
      jsonLd: [],
      visibleText: '',
      links: [],
      imageCandidates: [],
      error: String(err?.message || err),
    }
  }
}

// ── AI-First Structured JSON Extraction (`ctx.llm`) ─────────────────────────

interface LlmExtractedPayload {
  displayName?: string
  handle?: string
  bio?: string
  avatarUrl?: string
  followers?: number | null
  totalPosts?: number | null
  totalViews?: number | null
  totalInteractions?: number | null
  previewPosts?: ExtractedPreviewPost[]
}

function selectTopLinksForLlm(links: SnapshotLinkCandidate[], maxCount = 42): SnapshotLinkCandidate[] {
  const scored = links.map((l, idx) => {
    let score = 0
    if (GENERIC_POST_HREF_PATTERN.test(l.href)) score += 100
    if (l.groupKey && (l.groupSize || 0) >= 3) score += 35
    if (l.text && !isPseudoPostTitle(l.text) && l.text.length >= 6) score += 20
    if (l.nearbyText && l.nearbyText.length >= 20) score += 10
    if (l.imgUrl) score += 15
    return {l, score, idx}
  })
  scored.sort((a, b) => (b.score - a.score) || (a.idx - b.idx))
  return scored.slice(0, maxCount).map(x => x.l)
}

function selectTopImagesForLlm(images: SnapshotImageCandidate[], maxCount = 24): SnapshotImageCandidate[] {
  const scored = images.map((img, idx) => {
    let score = 0
    if (img.nearTop) score += 30
    if (AVATAR_URL_PATTERN.test(img.url)) score += 25
    if (img.width >= 40 && img.height >= 40) score += 15
    if (img.alt) score += 5
    return {img, score, idx}
  })
  scored.sort((a, b) => (b.score - a.score) || (a.idx - b.idx))
  return scored.slice(0, maxCount).map(x => x.img)
}

async function runAiSemanticExtraction(
  ctx: Context,
  route: ExtractChannelRoute,
  snapshot: PageSnapshot,
): Promise<LlmExtractedPayload | null> {
  const llmSvc = ctx.get('llm' as any, true) as Llm | undefined
  const settingsSvc = ctx.get('settings' as any, true) as any
  if (!llmSvc?.chat) return null

  const curSettings = await settingsSvc?.get?.().catch(() => null)
  const providerId = String(curSettings?.provider || llmSvc.defaultRoute?.provider || '')
  if (!providerId || providerId === 'offline' || providerId === 'clipboard') return null

  const cleanText = String(snapshot.visibleText || '').trim().slice(0, 3500)
  const topLinks = selectTopLinksForLlm(snapshot.links, 40)
  const topImages = selectTopImagesForLlm(snapshot.imageCandidates, 24)
  if (cleanText.length < 25 && topLinks.length === 0 && !snapshot.meta.ogTitle) return null

  const promptContext = {
    platform: route.platformName,
    platformId: route.platformId,
    url: snapshot.url || route.normalizedUrl,
    isArticleUrl: route.isArticleUrl,
    title: snapshot.title,
    meta: snapshot.meta,
    jsonLd: snapshot.jsonLd.slice(0, 4),
    visibleText: cleanText,
    linkCandidates: topLinks.map(l => ({
      text: l.text.slice(0, 140),
      href: l.href,
      nearbyText: l.nearbyText.slice(0, 220),
      ...(l.imgUrl ? {imgUrl: l.imgUrl} : {}),
    })),
    imageCandidates: topImages.map(img => ({
      url: img.url,
      alt: img.alt.slice(0, 60),
      width: img.width,
      height: img.height,
      nearTop: img.nearTop,
    })),
  }

  const systemPrompt = [
    '你是一个严格基于网页拍平快照（Stagehand/Firecrawl AI-First 模式）的自媒体创作者信息与首屏作品结构化抽取器。',
    '只输出严格合法的 JSON 对象，绝不编造快照中不存在的数据。',
    '输出 Schema：',
    '{"displayName":string|null,"handle":string|null,"bio":string|null,"avatarUrl":string|null,"followers":number|null,"totalPosts":number|null,"totalViews":number|null,"totalInteractions":number|null,"previewPosts":[{"title":string,"url":string,"coverUrl":string,"publishedLabel":string,"views":number,"likes":number,"comments":number}]}',
    '强制规则（必须严格遵守）：',
    '1. displayName 绝不能是平台品牌名或站名（如 抖音、知乎、哔哩哔哩、B站、小红书、微博、微信公众平台、即刻、YouTube、X）。如果页面 title/meta.ogDescription/meta.description/visibleText 中出现真实创作者昵称（例如 "徐宿。徐宿的抖音主页..." -> "徐宿"），必须抽取真实创作者昵称。',
    '2. previewPosts 中的 title 绝不能是视频时长（如 03:56、12:08）、发布/编辑时间戳（如 发布于2024-12-12 11:12、2024-12-12）、纯数字指标或导航按钮（如 首页、动态、投稿、合集、全部）。若 linkCandidates.text 是时长或日期，请结合 nearbyText 还原真实作品标题；若无法还原真实标题则丢弃该条。',
    '3. avatarUrl 必须从 imageCandidates（优先 nearTop=true 的小图/方形头像或明确头像链接）或 meta.ogImage 中选取真实作者头像，并确保以 https:// 开头；绝不能选取站点 favicon（如 favicon.ico、apple-touch-icon）。',
    '4. 绝不能把作者头像 URL 放进任何 post.coverUrl 中！若某篇作品是纯文字内容（例如知乎回答、无封面的文章/动态），其 coverUrl 必须为空字符串 ""。',
    '5. 将中文/英文简写数字（如 1.8万、3.2k）准确转换为整数；找不到数字填 null（previewPosts 内部找不到的指标填 0）。最多返回 20 篇首屏真实作品。',
    '6. 同作者一致性过滤（Author Coherence）：提取主页作品时，只保留真正由该主页创作者（与 displayName、简介及内容领域一致）发布的原创作品；严格剔除平台推荐流、猜你喜欢、相关推荐、侧边栏广告或与该创作者主题明显无关的他者热门视频（例如知识/创作类创作者主页下方混入的无关本地探店或娱乐推荐视频）。',
    '7. 前置互动数剥离（Leading Metric Stripping）：若锚点或卡片文本开头粘连了点赞/互动数字和真实标题（如 "2990 表达能力 99% 跟表达频次相关..."、"5782 定量思维：..."、"1.4万 建立个人知识体系..."），必须剥离前置数字只保留干净的真实 title，并在该条 likes 为 0 时将该数字整数赋值给 likes（如 1.4万 -> 14000）；注意不要误删正常标题中的年份（如 "2025 ..."）或序号量词（如 "10 个..."）。',
    '8. 视频卡片裸播放量识别：视频卡片中紧邻时长（如 03:56、12:08）的裸数字计数（如 1.2万、4320）通常是播放量 views（其次是弹幕/评论数），应提取到 views 而非留 0。',
  ].join('\n')

  const routeOverride = curSettings?.provider
    ? {provider: String(curSettings.provider), ...(curSettings.model ? {model: String(curSettings.model)} : {})}
    : {}

  try {
    const res = await llmSvc.chat(
      routeOverride,
      {
        json: true,
        temperature: 0,
        maxTokens: 1600,
        reasoningEffort: 'off',
        signal: AbortSignal.timeout(15_000),
        messages: [
          {role: 'system', content: systemPrompt},
          {role: 'user', content: JSON.stringify(promptContext)},
        ],
      },
    )

    const raw = String(res?.text || '').trim()
    const jsonMatch = raw.match(/\{[\s\S]*\}/)
    if (!jsonMatch) return null
    const parsed = JSON.parse(jsonMatch[0])
    if (!parsed || typeof parsed !== 'object') return null

    const out: LlmExtractedPayload = {}
    if (typeof parsed.displayName === 'string' && parsed.displayName.trim()) {
      out.displayName = parsed.displayName.trim().slice(0, 80)
    }
    if (typeof parsed.handle === 'string' && parsed.handle.trim()) {
      out.handle = parsed.handle.trim().replace(/^@+/, '').slice(0, 80)
    }
    if (typeof parsed.bio === 'string' && parsed.bio.trim()) {
      out.bio = parsed.bio.trim().slice(0, 400)
    }
    if (typeof parsed.avatarUrl === 'string' && parsed.avatarUrl.trim()) {
      const normAvatar = normalizeImageUrl(parsed.avatarUrl, snapshot.url || route.normalizedUrl)
      if (normAvatar && !isSiteFaviconUrl(normAvatar)) out.avatarUrl = normAvatar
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
      out.previewPosts = sanitizeExtractedPosts(
        parsed.previewPosts.map((item: any) => ({
          ...item,
          url: item?.url || (route.isArticleUrl ? (snapshot.url || route.normalizedUrl) : ''),
        })),
        snapshot.url || route.normalizedUrl,
        out.avatarUrl || '',
      )
    }

    return out
  } catch {
    return null
  }
}

// ── Deterministic Snapshot Fallback (Offline / LLM-Unavailable Safety) ──────

function extractDeterministicFromSnapshot(
  route: ExtractChannelRoute,
  snapshot: PageSnapshot,
): {
  displayName: string
  handle: string
  avatarUrl: string
  bio: string
  followers: number | null
  totalPosts: number | null
  totalViews: number | null
  totalInteractions: number | null
  previewPosts: ExtractedPreviewPost[]
} {
  const baseUrl = snapshot.url || route.normalizedUrl
  let rawDisplayName = ''
  let handle = route.handleHint
  let avatarUrl = ''
  let bio = snapshot.meta.ogDescription || snapshot.meta.description || ''
  const rawPosts: ExtractedPreviewPost[] = []

  // 1) WeChat MP article JS metadata
  if (snapshot.wechatMeta) {
    if (snapshot.wechatMeta.displayName) rawDisplayName = snapshot.wechatMeta.displayName
    if (snapshot.wechatMeta.handle) handle = snapshot.wechatMeta.handle
    if (snapshot.wechatMeta.avatarUrl) avatarUrl = snapshot.wechatMeta.avatarUrl
    if (snapshot.wechatMeta.bio) bio = snapshot.wechatMeta.bio
    if (snapshot.wechatMeta.msgTitle && !/微信公众平台|验证|环境异常/.test(snapshot.wechatMeta.msgTitle)) {
      rawPosts.push({
        url: baseUrl,
        title: snapshot.wechatMeta.msgTitle,
        excerpt: snapshot.wechatMeta.msgDesc || '',
        coverUrl: snapshot.wechatMeta.msgCover || '',
        publishedAt: snapshot.wechatMeta.publishedAt || 0,
        publishedLabel: snapshot.wechatMeta.publishedLabel || '',
      })
    }
  }

  // 2) Standard JSON-LD metadata
  for (const node of snapshot.jsonLd) {
    if (!rawDisplayName && node.authorName) rawDisplayName = node.authorName
    if (!rawDisplayName && (node.type === 'Person' || node.type === 'ProfilePage') && node.name) {
      rawDisplayName = node.name
    }
    if (!avatarUrl && node.image && !isSiteFaviconUrl(node.image)) avatarUrl = node.image
    if (!bio && node.description) bio = node.description
  }

  const displayName = cleanCreatorDisplayName(rawDisplayName, route.platformId, {
    ogTitle: route.isArticleUrl ? '' : snapshot.meta.ogTitle,
    title: route.isArticleUrl ? '' : snapshot.title,
    ogDescription: snapshot.meta.ogDescription,
    description: snapshot.meta.description,
    visibleText: snapshot.visibleText,
  })

  if (!avatarUrl && !route.isArticleUrl) {
    avatarUrl = pickAvatarFromCandidates(snapshot.imageCandidates, snapshot.meta.ogImage, baseUrl)
  }

  // 3) Posts fallback (article page vs profile link scan including Douyin /video/\d+ & /note/\d+)
  if (route.isArticleUrl && rawPosts.length === 0) {
    const postTitle = stripPlatformTitleSuffix(snapshot.meta.ogTitle || snapshot.title, route.platformId) || snapshot.meta.ogTitle || snapshot.title
    if (postTitle && !isPseudoPostTitle(postTitle)) {
      rawPosts.push({
        url: baseUrl,
        title: postTitle,
        excerpt: bio,
        coverUrl: snapshot.meta.ogImage || '',
      })
    }
  } else if (!route.isArticleUrl && rawPosts.length === 0) {
    const grouped = selectDominantRepeatingGroupLinks(snapshot.links, route.platformId, avatarUrl)
    for (const link of grouped.filteredLinks) {
      if (rawPosts.length >= 20) break
      if (!GENERIC_POST_HREF_PATTERN.test(link.href)) continue
      const title = recoverTitleFromLinkCandidate(link)
      if (!title) continue
      const m = extractPostMetricsFromNearby(link.nearbyText)
      rawPosts.push({
        url: link.href,
        title,
        coverUrl: link.imgUrl || '',
        publishedLabel: m.publishedLabel,
        views: m.views,
        likes: m.likes,
        comments: m.comments,
      })
    }
  }

  const metrics = extractMetricsFromText(snapshot.visibleText)
  const previewPosts = sanitizeExtractedPosts(rawPosts, baseUrl, avatarUrl)

  return {
    displayName,
    handle: String(handle || '').trim().replace(/^@+/, '').slice(0, 80),
    avatarUrl: normalizeImageUrl(avatarUrl, baseUrl),
    bio: String(bio || '').trim().slice(0, 400),
    followers: metrics.followers,
    totalPosts: metrics.totalPosts,
    totalViews: metrics.totalViews,
    totalInteractions: metrics.totalInteractions,
    previewPosts,
  }
}

// ── Main Orchestrator (`extractChannelFromUrl`) ─────────────────────────────

/**
 * Modern Stagehand/Firecrawl AI-First Semantic Channel Extractor:
 * 1. Generic Read-Only Page Snapshot (ego-browser real session when available, or polite fetch HTML fallback; zero platform CSS selectors).
 * 2. AI-First Structured JSON Extraction (`ctx.llm`) whenever online & configured.
 * 3. Deterministic fallback + Post-Extraction Hygiene Guard (rejects pseudo-titles, strips avatar covers, rescues real creator names).
 */
export async function extractChannelFromUrl(opts: ExtractChannelOptions): Promise<ExtractedChannelResult> {
  const {ctx, route, egoPath, isOfflineMode = false, exactUrl = true} = opts
  let snapshot: PageSnapshot | null = null
  let method: 'ego' | 'fetch' | 'heuristic' = 'heuristic'

  // Step 1A: Prefer real logged-in ego-browser session when available (skipped in offline test mode)
  if (egoPath && !isOfflineMode) {
    const egoSnap = await captureEgoPageSnapshot(egoPath, {
      url: route.normalizedUrl,
      exactUrl,
    })
    if (egoSnap?.ok) {
      snapshot = egoSnap
      method = 'ego'
    }
  }

  // Step 1B: Polite HTTP fetch HTML fallback (ideal for public pages, WeChat MP articles, or when ego had thin content)
  const needsFetchFallback =
    !snapshot ||
    (!snapshot.needsLogin && snapshot.visibleText.length < 120 && snapshot.links.length === 0 && !snapshot.meta.ogTitle)
  if (needsFetchFallback) {
    const fetchSnap = await fetchGenericHtmlSnapshot(route)
    if (fetchSnap.ok) {
      if (!snapshot || fetchSnap.visibleText.length > snapshot.visibleText.length || fetchSnap.links.length > snapshot.links.length) {
        snapshot = {
          ...fetchSnap,
          meta: {
            ogTitle: snapshot?.meta.ogTitle || fetchSnap.meta.ogTitle,
            ogDescription: snapshot?.meta.ogDescription || fetchSnap.meta.ogDescription,
            description: snapshot?.meta.description || fetchSnap.meta.description,
            ogImage: snapshot?.meta.ogImage || fetchSnap.meta.ogImage,
          },
          links: snapshot?.links.length ? snapshot.links : fetchSnap.links,
          imageCandidates: snapshot?.imageCandidates.length ? snapshot.imageCandidates : fetchSnap.imageCandidates,
          visibleText: snapshot?.visibleText.length ? snapshot.visibleText : fetchSnap.visibleText,
        }
        if (method === 'heuristic') method = 'fetch'
      }
    } else if (fetchSnap.needsLogin && !snapshot) {
      snapshot = fetchSnap
      method = 'fetch'
    }
  }

  if (!snapshot || (!snapshot.ok && !snapshot.needsLogin)) {
    return {
      ok: false,
      url: route.normalizedUrl,
      method: 'heuristic',
      aiEnhanced: false,
      needsLogin: false,
      displayName: '',
      handle: route.handleHint,
      avatarUrl: '',
      bio: '',
      followers: null,
      totalPosts: null,
      totalViews: null,
      totalInteractions: null,
      previewPosts: [],
    }
  }

  if (snapshot.needsLogin) {
    return {
      ok: true,
      url: snapshot.url || route.normalizedUrl,
      method,
      aiEnhanced: false,
      needsLogin: true,
      authGateReason: snapshot.authGateReason || '登录已过期，请前往浏览器重新登录',
      displayName: '',
      handle: route.handleHint,
      avatarUrl: '',
      bio: '',
      followers: null,
      totalPosts: null,
      totalViews: null,
      totalInteractions: null,
      previewPosts: [],
      warning: snapshot.authGateReason || '该页面需要登录态才能读取完整主页数据，已先为你预填平台信息，可随时在浏览器登录后同步。',
    }
  }

  // Step 1.5: Apply Dominant Repeating Sibling Group filtering on profile pages
  // before BOTH deterministic extraction and LLM semantic extraction so stray
  // coverless search suggestions / non-dominant feed links never leak in.
  const baseUrl = snapshot.url || route.normalizedUrl
  const preliminaryAvatar = !route.isArticleUrl
    ? pickAvatarFromCandidates(snapshot.imageCandidates, snapshot.meta.ogImage, baseUrl)
    : ''
  const scopedSnapshot: PageSnapshot = !route.isArticleUrl
    ? {
        ...snapshot,
        links: selectDominantRepeatingGroupLinks(snapshot.links, route.platformId, preliminaryAvatar).filteredLinks,
      }
    : snapshot

  // Step 2: Deterministic baseline from generic snapshot
  const fallback = extractDeterministicFromSnapshot(route, scopedSnapshot)

  // Step 3: AI-First Structured JSON Extraction whenever LLM is configured & online
  let aiData: LlmExtractedPayload | null = null
  if (!isOfflineMode) {
    aiData = await runAiSemanticExtraction(ctx, route, scopedSnapshot)
  }

  // Step 4: Merge (AI-First takes precedence when valid) + Post-Extraction Hygiene Guard
  const rawAiAvatar = normalizeImageUrl(aiData?.avatarUrl || '', baseUrl)
  const rawFallbackAvatar = normalizeImageUrl(fallback.avatarUrl || '', baseUrl)
  const mergedAvatarUrl =
    (rawAiAvatar && !isSiteFaviconUrl(rawAiAvatar) ? rawAiAvatar : '') ||
    (rawFallbackAvatar && !isSiteFaviconUrl(rawFallbackAvatar) ? rawFallbackAvatar : '')

  const aiCleanName = aiData?.displayName
    ? cleanCreatorDisplayName(aiData.displayName, route.platformId, {
        ogTitle: route.isArticleUrl ? '' : scopedSnapshot.meta.ogTitle,
        title: route.isArticleUrl ? '' : scopedSnapshot.title,
        ogDescription: scopedSnapshot.meta.ogDescription,
        description: scopedSnapshot.meta.description,
        visibleText: scopedSnapshot.visibleText,
      })
    : ''
  const displayName = aiCleanName || fallback.displayName
  const handle = String(aiData?.handle || fallback.handle || route.handleHint || '').trim().replace(/^@+/, '').slice(0, 80)
  const bio = String(aiData?.bio || fallback.bio || '').trim().slice(0, 400)

  const followers = aiData?.followers !== undefined && aiData.followers !== null ? aiData.followers : fallback.followers
  const totalPosts = aiData?.totalPosts !== undefined && aiData.totalPosts !== null ? aiData.totalPosts : fallback.totalPosts
  const totalViews = aiData?.totalViews !== undefined && aiData.totalViews !== null ? aiData.totalViews : fallback.totalViews
  const totalInteractions = aiData?.totalInteractions !== undefined && aiData.totalInteractions !== null
    ? aiData.totalInteractions
    : fallback.totalInteractions

  // Re-run hygiene guard with the final merged avatarUrl so NO post cover can ever match the author avatar
  const rawMergedPosts = (aiData?.previewPosts && aiData.previewPosts.length > 0)
    ? aiData.previewPosts
    : fallback.previewPosts
  let previewPosts = sanitizeExtractedPosts(rawMergedPosts, baseUrl, mergedAvatarUrl)

  // Final visual-platform coherence guard: if a visual profile already has >= 3 cover-bearing
  // posts, strictly drop any coverless stray post that may have slipped in from visibleText.
  if (!route.isArticleUrl && VISUAL_PLATFORMS.has(route.platformId)) {
    const coverBearing = previewPosts.filter(p => Boolean(p.coverUrl))
    if (coverBearing.length >= 3) {
      previewPosts = coverBearing
    }
  }

  return {
    ok: true,
    url: baseUrl,
    method,
    aiEnhanced: Boolean(aiData),
    needsLogin: false,
    displayName: displayName.slice(0, 80),
    handle,
    avatarUrl: mergedAvatarUrl.slice(0, 1000),
    bio,
    followers,
    totalPosts,
    totalViews,
    totalInteractions,
    previewPosts,
  }
}

// ── Universal Referer-Aware Local Avatar Cache ──────────────────────────────

const MAX_AVATAR_BYTES = 2 * 1024 * 1024 // 2 MB

function extFromContentTypeOrUrl(contentType: string, url: string): string {
  const ct = String(contentType || '').toLowerCase()
  if (ct.includes('image/webp')) return 'webp'
  if (ct.includes('image/png')) return 'png'
  if (ct.includes('image/gif')) return 'gif'
  if (ct.includes('image/avif')) return 'avif'
  if (ct.includes('image/jpeg') || ct.includes('image/jpg')) return 'jpg'
  try {
    const pathname = new URL(url).pathname.toLowerCase()
    const m = pathname.match(/\.(webp|png|gif|avif|jpe?g)(?:@|$)/i)
    if (m?.[1]) return m[1] === 'jpeg' ? 'jpg' : m[1]
  } catch {}
  return 'jpg'
}

function looksLikeImageBuffer(buf: Buffer, contentType: string): boolean {
  if (buf.length < 32 || buf.length > MAX_AVATAR_BYTES) return false
  const ct = String(contentType || '').toLowerCase()
  if (ct.includes('text/html') || ct.includes('application/json') || ct.includes('text/plain')) {
    return false
  }
  if (ct.startsWith('image/')) return true
  // Check magic bytes for JPEG / PNG / GIF / WEBP / AVIF when server omits content-type
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return true // JPEG
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return true // PNG
  if (buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46) return true // GIF
  if (buf.slice(0, 4).toString('ascii') === 'RIFF' && buf.slice(8, 12).toString('ascii') === 'WEBP') return true // WEBP
  if (buf.slice(4, 8).toString('ascii') === 'ftyp') return true // AVIF / HEIF
  return false
}

/**
 * Download and locally cache a creator avatar with Referer header (`<origin of pageUrl>/`)
 * so anti-hotlink CDNs (Bilibili `i0.hdslb.com`, Douyin `douyinpic.com`, XHS `xhscdn.com`) pass cleanly.
 * Saves to `<dataDir>/media-avatars/<safeId>.<ext>` and returns the absolute local path (or `""` on failure).
 */
export async function cacheAvatarLocally(opts: {
  avatarUrl: string
  pageUrl?: string
  dataDir: string
  accountKey: string
}): Promise<string> {
  const normalizedAvatar = normalizeImageUrl(opts.avatarUrl, opts.pageUrl)
  if (!normalizedAvatar || isSiteFaviconUrl(normalizedAvatar) || !opts.dataDir) return ''

  let avatarParsed: URL
  try {
    avatarParsed = new URL(normalizedAvatar)
  } catch {
    return ''
  }
  // Skip RFC 2606 synthetic test domains immediately
  if (avatarParsed.hostname.endsWith('.invalid') || avatarParsed.hostname.endsWith('.example')) {
    return ''
  }

  let referer = `${avatarParsed.origin}/`
  if (opts.pageUrl) {
    try {
      const pageParsed = new URL(opts.pageUrl)
      if (/^https?:$/i.test(pageParsed.protocol)) {
        referer = `${pageParsed.origin}/`
      }
    } catch {}
  }

  try {
    const res = await fetch(normalizedAvatar, {
      method: 'GET',
      redirect: 'follow',
      signal: AbortSignal.timeout(6000),
      headers: {
        'user-agent': POLITE_BROWSER_UA,
        'referer': referer,
        'accept': 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
      },
    })
    if (!res.ok) return ''

    const contentLength = Number(res.headers.get('content-length') || 0)
    if (contentLength > MAX_AVATAR_BYTES) return ''

    const contentType = res.headers.get('content-type') || ''
    const arrBuf = await res.arrayBuffer()
    const buf = Buffer.from(arrBuf)
    if (!looksLikeImageBuffer(buf, contentType)) return ''

    const ext = extFromContentTypeOrUrl(contentType, normalizedAvatar)
    const urlHash = createHash('sha1').update(normalizedAvatar).digest('hex').slice(0, 10)
    const keyBase = String(opts.accountKey || 'acct')
      .replace(/[^a-zA-Z0-9_-]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 48) || 'acct'
    const safeId = `${keyBase}_${urlHash}`

    const avatarDir = join(opts.dataDir, 'media-avatars')
    await mkdir(avatarDir, {recursive: true})
    const outPath = join(avatarDir, `${safeId}.${ext}`)
    await writeFile(outPath, buf)
    return outPath
  } catch {
    return ''
  }
}
