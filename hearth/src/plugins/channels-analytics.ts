import {Context} from 'cordis'
import {existsSync} from 'node:fs'
import {fail} from '../core/errors.ts'
import {KeyedMutex, now, truncate} from '../core/util.ts'
import type {CorpusStore} from '../domain/corpus.ts'
import type {Llm} from '../agent/llm.ts'
import {
  cacheAvatarLocally,
  extractChannelFromUrl,
  isGenericPlatformBrandName,
  normalizeImageUrl,
  parseMetricNumber,
  sanitizeExtractedPosts,
  type ExtractedPreviewPost,
} from '../domain/channel-extractor.ts'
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

export {parseMetricNumber}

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
  accountAvatarLocalPath: string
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

export type ResolvedPreviewPost = ExtractedPreviewPost

export interface ResolvedAccountProfile {
  platformId: string
  platformName: string
  platformShort: string
  color: string
  displayName: string
  handle: string
  avatarUrl: string
  avatarLocalPath: string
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
 * Deterministic URL platform & handle router.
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

const MEDIA_COLLECTION_DENIED_MSG = '已在「插件 → 工具与权限」中关闭渠道数据采集。'

/**
 * Cordis Vertical Plugin:
 * - Magic Single-URL Account Resolver (`media.account.resolveUrl`) -> delegates to `channel-extractor.ts`
 * - Permanent Local Online Posts Wall (`media.posts.*` + auto-matching to local works)
 * - Zero-Risk Serial First-Screen Safe Sync (`media.sync.runNow`) + Referer-aware local avatar cache
 * - Governed by Built-in Tool permission `permissions.allowMediaCollection`
 * - Multi-Channel Accounts, Work Distribution Ledger & Daily AI Auto-Collector.
 */
export const channelsAnalyticsPlugin = {
  name: 'plugin-channels-analytics',
  inject: ['rpc', 'mediaLedger', 'publish', 'spaces', 'catalog', 'works', 'tools', 'settings'],
  apply(ctx: Context) {
    const ledger = ctx.mediaLedger
    const syncLock = new KeyedMutex()
    let syncInFlight = false

    const isMediaCollectionAllowed = async (): Promise<boolean> => {
      const cur = await ctx.settings.get().catch(() => null)
      return cur?.permissions?.allowMediaCollection !== false
    }

    const assertMediaCollectionAllowed = async (): Promise<void> => {
      if (!(await isMediaCollectionAllowed())) {
        fail('E_DENIED', MEDIA_COLLECTION_DENIED_MSG)
      }
    }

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
          accountAvatarLocalPath: acct?.avatarLocalPath || '',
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

    /**
     * Magic Single-URL Resolver (`media.account.resolveUrl`).
     * Delegates snapshot + AI-First semantic extraction + Referer-aware local avatar caching to `channel-extractor.ts`.
     */
    const resolveAccountUrl = async (rawUrl: string): Promise<{ok: true, resolved: ResolvedAccountProfile}> => {
      await assertMediaCollectionAllowed()
      const route = detectPlatformFromUrl(rawUrl)
      const llmSvc = ctx.get('llm' as any, true) as Llm | undefined
      const curSettings = await ctx.settings.get().catch(() => null)
      const isOfflineMode = curSettings?.provider === 'offline' || llmSvc?.defaultRoute?.provider === 'offline'
      const pubStatus = !isOfflineMode ? await ctx.publish.status().catch(() => null) : null

      const extracted = await extractChannelFromUrl({
        ctx,
        route: {
          normalizedUrl: route.normalizedUrl,
          platformId: route.platformId,
          platformName: route.platform.name,
          platformShort: route.platform.short,
          handleHint: route.handleHint,
          canonicalHomeUrl: route.canonicalHomeUrl,
          isArticleUrl: route.isArticleUrl,
        },
        egoPath: pubStatus?.egoAvailable ? pubStatus.egoPath : undefined,
        isOfflineMode,
        exactUrl: true,
      })

      let displayName = extracted.displayName
      const handle = extracted.handle || route.handleHint
      const avatarUrl = extracted.avatarUrl
      const notes = extracted.bio
      const followers = extracted.followers
      const totalPosts = extracted.totalPosts
      const totalViews = extracted.totalViews
      const totalInteractions = extracted.totalInteractions
      const previewPosts = extracted.previewPosts
      let loginStatus: AccountLoginStatus = 'unknown'
      let warning = extracted.warning || ''

      if (extracted.needsLogin) {
        loginStatus = 'expired'
        if (!warning) {
          warning = extracted.authGateReason || '该页面需要登录态才能读取完整主页数据，已先为你预填平台信息，可随时在浏览器登录后同步。'
        }
      } else if (extracted.ok) {
        loginStatus = extracted.method === 'ego' ? 'ready' : 'unknown'
      }

      if (!displayName) {
        displayName = handle
          ? (route.platformId === 'wechat_mp' ? `${route.platform.short}账号` : handle)
          : `${route.platform.name}账号`
        if (extracted.method === 'heuristic' && !warning) {
          warning = '未能直接读取公开页面内容，已根据链接自动识别平台与账号标识；确认添加后可随时点「同步」刷新。'
        }
      }

      const avatarLocalPath = avatarUrl
        ? await cacheAvatarLocally({
            avatarUrl,
            pageUrl: extracted.url || route.normalizedUrl,
            dataDir: ledger.dir,
            accountKey: `${route.platformId}_${handle || displayName}`,
          })
        : ''

      const resolved: ResolvedAccountProfile = {
        platformId: route.platformId,
        platformName: route.platform.name,
        platformShort: route.platform.short,
        color: route.platform.color,
        displayName: displayName.slice(0, 80),
        handle: handle.slice(0, 80),
        avatarUrl: avatarUrl.slice(0, 1000),
        avatarLocalPath,
        homeUrl: route.canonicalHomeUrl,
        loginStatus,
        followers: Math.max(0, followers ?? 0),
        totalPosts: Math.max(0, totalPosts ?? previewPosts.length),
        totalViews: Math.max(0, totalViews ?? 0),
        totalInteractions: Math.max(0, totalInteractions ?? 0),
        notes,
        previewPosts,
        method: extracted.method,
        aiEnhanced: extracted.aiEnhanced,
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
      await assertMediaCollectionAllowed()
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

          const llmSvc = ctx.get('llm' as any, true) as Llm | undefined
          const curSettings = await ctx.settings.get().catch(() => null)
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
            let nextDisplayName = acct.displayName
            let nextAvatarUrl = normalizeImageUrl(acct.avatarUrl) || acct.avatarUrl
            let nextAvatarLocalPath = acct.avatarLocalPath || ''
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

              if (targetUrl) {
                const route = hasHome
                  ? detectPlatformFromUrl(targetUrl)
                  : {
                      normalizedUrl: targetUrl,
                      platformId: acct.platformId,
                      platform: plat,
                      handleHint: acct.handle,
                      canonicalHomeUrl: targetUrl,
                      isArticleUrl: false,
                    }

                const extracted = await extractChannelFromUrl({
                  ctx,
                  route: {
                    normalizedUrl: route.normalizedUrl,
                    platformId: acct.platformId,
                    platformName: plat.name,
                    platformShort: plat.short,
                    handleHint: acct.handle || route.handleHint,
                    canonicalHomeUrl: route.canonicalHomeUrl,
                    isArticleUrl: route.isArticleUrl,
                  },
                  egoPath: pubStatus?.egoAvailable ? pubStatus.egoPath : undefined,
                  isOfflineMode,
                  exactUrl: hasHome,
                })

                // Safety Fuse: stop IMMEDIATELY on auth/verification gate (zero retries, zero bypasses!)
                if (extracted.needsLogin) {
                  nextLoginStatus = 'expired'
                  expiredLogins++
                } else if (extracted.ok) {
                  if (extracted.method === 'ego') nextLoginStatus = 'ready'
                  if (extracted.displayName && isGenericPlatformBrandName(nextDisplayName) && !isGenericPlatformBrandName(extracted.displayName)) {
                    nextDisplayName = extracted.displayName
                  }
                  if (extracted.avatarUrl && (!nextAvatarUrl || extracted.avatarUrl !== nextAvatarUrl)) {
                    nextAvatarUrl = extracted.avatarUrl
                  }
                  if (!nextNotes && extracted.bio) nextNotes = extracted.bio

                  const f = typeof extracted.followers === 'number' ? extracted.followers : null
                  const p = typeof extracted.totalPosts === 'number' ? extracted.totalPosts : null
                  const v = typeof extracted.totalViews === 'number' ? extracted.totalViews : null
                  const inter = typeof extracted.totalInteractions === 'number' ? extracted.totalInteractions : null
                  if (f !== null || p !== null || v !== null || inter !== null) {
                    remoteMetrics = {
                      ...(f !== null ? {followers: f} : {}),
                      ...(p !== null ? {totalPosts: p} : {}),
                      ...(v !== null ? {totalViews: v} : {}),
                      ...(inter !== null ? {totalInteractions: inter} : {}),
                    }
                    remoteHits++
                  }
                  if (Array.isArray(extracted.previewPosts) && extracted.previewPosts.length > 0) {
                    discoveredPosts = sanitizeExtractedPosts(extracted.previewPosts, targetUrl, nextAvatarUrl)
                    if (!remoteMetrics) remoteHits++
                  }
                }
              }
            }

            // Referer-aware local avatar cache refresh when missing or avatar URL updated
            if (nextAvatarUrl) {
              const needsCache =
                !nextAvatarLocalPath ||
                nextAvatarUrl !== acct.avatarUrl ||
                !existsSync(nextAvatarLocalPath)
              if (needsCache) {
                const cached = await cacheAvatarLocally({
                  avatarUrl: nextAvatarUrl,
                  pageUrl: acct.homeUrl || nextAvatarUrl,
                  dataDir: ledger.dir,
                  accountKey: acct.id,
                })
                if (cached) nextAvatarLocalPath = cached
              }
            }

            // Upsert first-screen visible posts into permanent local `channel_posts` table + purge stale pseudo/avatar rows
            if (discoveredPosts.length > 0) {
              const matchedInputs: UpsertChannelPostInput[] = discoveredPosts.map(p => {
                const hit = localWorkIndex.matchPost({url: p.url, title: p.title})
                return {
                  ...p,
                  matchedWorkId: hit?.workId || '',
                  matchedSpaceId: hit?.spaceId || '',
                }
              })
              const upserted = ledger.upsertChannelPosts(acct.id, acct.platformId, matchedInputs, {
                cleanStale: true,
                accountAvatarUrl: nextAvatarUrl,
              })
              postsSynced += upserted.length
            } else {
              ledger.cleanStaleChannelPosts(acct.id, nextAvatarUrl)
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
              displayName: nextDisplayName,
              avatarUrl: nextAvatarUrl,
              avatarLocalPath: nextAvatarLocalPath,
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
        void (async () => {
          try {
            if (!(await isMediaCollectionAllowed())) return
            const sched = ledger.getSchedule()
            if (isScheduleDue(sched, now())) {
              await runSyncNow({source: 'auto', isScheduled: true})
            }
          } catch {}
        })()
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

    m('media.account.save', async p => {
      const input = {...(p || {})}
      if (input.avatarUrl) {
        input.avatarUrl = normalizeImageUrl(input.avatarUrl) || input.avatarUrl
      }
      let saved = ledger.saveAccount(input)
      if (saved.avatarUrl && !saved.avatarLocalPath && (await isMediaCollectionAllowed())) {
        const cached = await cacheAvatarLocally({
          avatarUrl: saved.avatarUrl,
          pageUrl: saved.homeUrl || saved.avatarUrl,
          dataDir: ledger.dir,
          accountKey: saved.id,
        })
        if (cached) {
          saved = ledger.saveAccount({id: saved.id, avatarLocalPath: cached})
        }
      }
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

      const upserted = ledger.upsertChannelPosts(accountId, platformId, inputs, {
        cleanStale: true,
        accountAvatarUrl: acct?.avatarUrl || '',
      })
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
        await assertMediaCollectionAllowed()
        return runSyncNow({
          accountId: args?.accountId ? String(args.accountId) : undefined,
          source: 'manual',
        })
      },
      summarize: (_args, res) => res?.summary || '同步自媒体渠道账号快照',
    })
  },
}
