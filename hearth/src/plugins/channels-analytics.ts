import {Context} from 'cordis'
import {execFile} from 'node:child_process'
import {rm, writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {promisify} from 'node:util'
import {fail} from '../core/errors.ts'
import {KeyedMutex, now, shortId, truncate} from '../core/util.ts'
import {
  toLocalDateKey,
  type AccountLoginStatus,
  type AccountSnapshot,
  type ChannelAccount,
  type CollectionSchedule,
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

const PLATFORM_MAP = new Map<string, MediaPlatformMeta>(MEDIA_PLATFORMS.map(p => [p.id, p]))

export function resolvePlatformMeta(platformId: string): MediaPlatformMeta {
  const id = String(platformId || '').trim()
  const hit = PLATFORM_MAP.get(id)
  if (hit) return hit
  const short = id.slice(0, 4) || '自定义'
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
 * Build a strictly READ-ONLY ego-browser DOM collection script.
 * Never clicks buttons, never submits forms, never modifies user drafts or closes tabs.
 */
function buildEgoReadOnlyCollectScript(payloadPath: string): string {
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
const results = [];

for (const item of (Array.isArray(payload.accounts) ? payload.accounts : [])) {
  try {
    const targetUrl = item.url;
    if (!targetUrl) {
      results.push({ accountId: item.accountId, ok: false, reason: "no_url" });
      continue;
    }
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

    const snap = await page.evaluate((meta) => {
      const href = String(location.href || "");
      const hasPassword = !!document.querySelector('input[type="password"]');
      const isLoginUrl = /(?:\\/login|\\/signin|passport\\.|\\/i\\/flow\\/login)/i.test(href);
      const bodyText = (document.body?.innerText || "").slice(0, 16000);
      const loginPrompt = !meta.isPublicHome && (hasPassword || isLoginUrl || /^(?:登录|扫码登录|请登录)/m.test(bodyText));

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
        new RegExp("(?:粉丝数?|总粉丝|关注者|Followers)[\\\\s:：\\\\n]{0,12}" + numToken, "i"),
        new RegExp(numToken + "[\\\\s\\\\n]{0,8}(?:粉丝|关注者|Followers)", "i"),
      ]);
      const totalPosts = extractPair([
        new RegExp("(?:作品数?|笔记数?|文章数?|内容数?|投稿数?|总发布|Posts)[\\\\s:：\\\\n]{0,12}" + numToken, "i"),
        new RegExp(numToken + "[\\\\s\\\\n]{0,8}(?:篇作品|条笔记|篇内容|篇文章|投稿)", "i"),
      ]);
      const totalViews = extractPair([
        new RegExp("(?:总?阅读量?|总?播放量?|浏览量?|展现量?|Views)[\\\\s:：\\\\n]{0,12}" + numToken, "i"),
        new RegExp(numToken + "[\\\\s\\\\n]{0,8}(?:阅读|播放|浏览)", "i"),
      ]);
      const totalInteractions = extractPair([
        new RegExp("(?:获赞与收藏|总?获赞|总?互动量?|赞藏|点赞数?)[\\\\s:：\\\\n]{0,12}" + numToken, "i"),
        new RegExp(numToken + "[\\\\s\\\\n]{0,8}(?:获赞与收藏|获赞|赞藏)", "i"),
      ]);

      return {
        url: href,
        title: document.title || "",
        needsLogin: Boolean(loginPrompt),
        followers,
        totalPosts,
        totalViews,
        totalInteractions,
      };
    }, { platformId: item.platformId, isPublicHome: Boolean(item.isPublicHome) });

    results.push({ accountId: item.accountId, ok: true, ...snap });
  } catch (err) {
    results.push({ accountId: item.accountId, ok: false, error: String(err?.message || err) });
  }
}

console.log("__NF_MEDIA_SYNC__" + JSON.stringify({ ok: true, results }));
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

/**
 * Cordis Vertical Plugin: Multi-Channel Accounts, Work Distribution Ledger & Daily AI Auto-Collector.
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

    const enrichAccounts = (accounts: ChannelAccount[], allBindings: WorkBinding[]): EnrichedChannelAccount[] => {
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
        const delta7d = ledger.computeNetDelta(acct.id, 7, acct.followers, acct.followersDelta)
        const delta30d = ledger.computeNetDelta(acct.id, 30, acct.followers, acct.followersDelta)
        const localViews = acctBindings.reduce((sum, b) => sum + b.views, 0)
        const localInteractions = acctBindings.reduce((sum, b) => sum + b.likes + b.comments + b.saves + b.shares, 0)
        return {
          ...acct,
          totalPosts: Math.max(acct.totalPosts, publishedBindings.length),
          totalViews: Math.max(acct.totalViews, localViews),
          totalInteractions: Math.max(acct.totalInteractions, localInteractions),
          platformName: plat.name,
          platformLabel: plat.name,
          platformShort: plat.short,
          color: plat.color,
          creatorUrl: plat.creatorUrl,
          boundWorksCount: acctBindings.length,
          publishedWorksCount: publishedBindings.length,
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

      const accounts = enrichAccounts(rawAccounts, rawBindings)
      const accountsById = new Map<string, ChannelAccount>(rawAccounts.map(a => [a.id, a]))
      const bindings = enrichBindings(rawBindings, accountsById)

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
        snapshotsByAccount,
        schedule: ledger.getSchedule(),
        platforms: MEDIA_PLATFORMS,
      }
    }

    const tryResearcherProfileExtract = async (acct: ChannelAccount): Promise<{
      followers?: number
      totalPosts?: number
      totalViews?: number
      totalInteractions?: number
    } | null> => {
      if (!acct.homeUrl || !/^https?:\/\//i.test(acct.homeUrl)) return null
      const agentSvc = ctx.get('agent' as any, true) as any
      const settingsSvc = ctx.get('settings' as any, true) as any
      if (!agentSvc?.runSubagent) return null
      const curSettings = await settingsSvc?.get?.().catch(() => null)
      if (!curSettings?.provider || curSettings.provider === 'offline') return null

      const spaces = await ctx.spaces.list().catch(() => [])
      const spaceId = spaces.find(s => s.available)?.id || ''
      if (!spaceId) return null

      try {
        const res = await agentSvc.runSubagent({
          spaceId,
          role: 'researcher',
          maxSteps: 4,
          task: `请以只读方式访问公开主页 ${acct.homeUrl}，提取该账号当前的粉丝数（followers）、作品/文章数（totalPosts）、累计阅读/播放数（totalViews）与获赞/互动数（totalInteractions）。严格只输出一行 JSON：{"followers":数字或null,"totalPosts":数字或null,"totalViews":数字或null,"totalInteractions":数字或null}，绝不编造未显示的数据。`,
        })
        const report = String(res?.report || '').trim()
        const jsonMatch = report.match(/\{[\s\S]*?\}/)
        if (!jsonMatch) return null
        const parsed = JSON.parse(jsonMatch[0])
        const out: Record<string, number> = {}
        const f = parseMetricNumber(parsed.followers)
        const p = parseMetricNumber(parsed.totalPosts)
        const v = parseMetricNumber(parsed.totalViews)
        const inter = parseMetricNumber(parsed.totalInteractions)
        if (f !== null) out.followers = f
        if (p !== null) out.totalPosts = p
        if (v !== null) out.totalViews = v
        if (inter !== null) out.totalInteractions = inter
        return Object.keys(out).length > 0 ? out : null
      } catch {
        return null
      }
    }

    const runSyncNow = async (input: {accountId?: string, source?: 'manual' | 'auto'} = {}) => {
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
              accounts: [] as EnrichedChannelAccount[],
              schedule,
              summary: schedule.lastSummary,
            }
          }

          const settingsSvc = ctx.get('settings' as any, true) as any
          const curSettings = await settingsSvc?.get?.().catch(() => null)
          const isOfflineMode = curSettings?.provider === 'offline'

          const pubStatus = !isOfflineMode
            ? await ctx.publish.status().catch(() => null)
            : null

          const egoExtracted = new Map<string, {
            ok: boolean
            needsLogin?: boolean
            followers?: number | null
            totalPosts?: number | null
            totalViews?: number | null
            totalInteractions?: number | null
          }>()

          if (pubStatus?.egoAvailable && pubStatus.egoPath && !isOfflineMode) {
            const egoTargets = targetAccounts
              .map(acct => {
                const plat = resolvePlatformMeta(acct.platformId)
                const hasHome = Boolean(acct.homeUrl && /^https?:\/\//i.test(acct.homeUrl))
                const url = hasHome ? acct.homeUrl : (plat.creatorUrl || plat.loginUrl)
                return {
                  accountId: acct.id,
                  platformId: acct.platformId,
                  url,
                  isPublicHome: hasHome,
                  exactUrl: hasHome,
                }
              })
              .filter(t => Boolean(t.url))

            if (egoTargets.length > 0) {
              const payloadFile = join(tmpdir(), `noeflare-media-sync-${shortId('msync')}-${startedAt}.json`)
              try {
                await writeFile(
                  payloadFile,
                  JSON.stringify({taskSpaceName: 'noeflare-media-sync', accounts: egoTargets}),
                  {encoding: 'utf8', mode: 0o600},
                )
                const script = buildEgoReadOnlyCollectScript(payloadFile)
                const timeoutMs = Math.min(90_000, Math.max(25_000, egoTargets.length * 15_000))
                const {stdout} = await execFileAsync(pubStatus.egoPath, ['nodejs', '-e', script], {
                  timeout: timeoutMs,
                  maxBuffer: 4 * 1024 * 1024,
                })
                const parsed = extractSyncMarkerJson<{ok?: boolean, results?: any[]}>(stdout)
                for (const r of parsed?.results || []) {
                  if (r?.accountId) egoExtracted.set(String(r.accountId), r)
                }
              } catch {
                // Non-fatal: fall through to researcher / local ledger aggregation
              } finally {
                await rm(payloadFile, {force: true}).catch(() => {})
              }
            }
          }

          const allBindings = ledger.listBindings()
          const updatedIds: string[] = []
          let remoteHits = 0
          let expiredLogins = 0

          for (const acct of targetAccounts) {
            const acctBindings = allBindings.filter(b => b.accountId === acct.id && b.status !== 'archived')
            const localPublishedPosts = acctBindings.filter(b => b.status === 'published').length
            const localViews = acctBindings.reduce((s, b) => s + b.views, 0)
            const localInteractions = acctBindings.reduce((s, b) => s + b.likes + b.comments + b.saves + b.shares, 0)

            const egoRes = egoExtracted.get(acct.id)
            let remoteMetrics: {
              followers?: number
              totalPosts?: number
              totalViews?: number
              totalInteractions?: number
            } | null = null

            let nextLoginStatus: AccountLoginStatus = acct.loginStatus
            if (egoRes?.ok) {
              if (egoRes.needsLogin) {
                nextLoginStatus = 'expired'
                expiredLogins++
              } else {
                nextLoginStatus = 'ready'
                const f = typeof egoRes.followers === 'number' ? egoRes.followers : null
                const p = typeof egoRes.totalPosts === 'number' ? egoRes.totalPosts : null
                const v = typeof egoRes.totalViews === 'number' ? egoRes.totalViews : null
                const inter = typeof egoRes.totalInteractions === 'number' ? egoRes.totalInteractions : null
                if (f !== null || p !== null || v !== null || inter !== null) {
                  remoteMetrics = {
                    ...(f !== null ? {followers: f} : {}),
                    ...(p !== null ? {totalPosts: p} : {}),
                    ...(v !== null ? {totalViews: v} : {}),
                    ...(inter !== null ? {totalInteractions: inter} : {}),
                  }
                  remoteHits++
                }
              }
            }

            // Fallback to isolated read-only researcher subagent when public homeUrl is configured
            if (!remoteMetrics && !isOfflineMode && acct.homeUrl) {
              const researched = await tryResearcherProfileExtract(acct)
              if (researched) {
                remoteMetrics = researched
                remoteHits++
                if (nextLoginStatus === 'unknown') nextLoginStatus = 'ready'
              }
            }

            const nextFollowers = remoteMetrics?.followers !== undefined ? remoteMetrics.followers : acct.followers
            const nextPosts = remoteMetrics?.totalPosts !== undefined
              ? Math.max(remoteMetrics.totalPosts, localPublishedPosts)
              : Math.max(acct.totalPosts, localPublishedPosts)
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
              avatarUrl: acct.avatarUrl,
              homeUrl: acct.homeUrl,
              notes: acct.notes,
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

          const summaryParts = [`已同步 ${updatedIds.length} 个渠道账号快照`]
          if (remoteHits > 0) summaryParts.push(`浏览器实时采集 ${remoteHits} 个`)
          if (expiredLogins > 0) summaryParts.push(`${expiredLogins} 个需重新登录后台`)
          const summaryText = summaryParts.join(' · ')

          const schedule = ledger.updateSchedule({
            lastRunAt: now(),
            lastStatus: expiredLogins > 0 && remoteHits === 0 ? 'partial' : 'ok',
            lastSummary: summaryText,
          })

          const refreshedAccounts = enrichAccounts(ledger.listAccounts(), ledger.listBindings())
          notifyMediaChanged('sync', {
            syncedCount: updatedIds.length,
            remoteHits,
            expiredLogins,
            schedule,
          })

          return {
            ok: true,
            syncedCount: updatedIds.length,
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
            void runSyncNow({source: 'auto'}).catch(() => {})
          }
        } catch {}
      }, 60_000)
      timer.unref?.()
      return () => clearInterval(timer)
    }, 'channels-analytics:heartbeat')

    // ── RPC Methods ─────────────────────────────────────────────────────────

    const m = (name: string, handler: (p: any) => any, description?: string) =>
      ctx.rpc.method(name, handler, {description, plugin: 'plugin-channels-analytics'})

    m('media.overview', p => buildOverview(p?.days), '获取自媒体渠道账号总览、粉丝趋势快照、作品分发去向明细与自动搜集计划')

    m('media.account.list', () => {
      return enrichAccounts(ledger.listAccounts(), ledger.listBindings())
    }, '列出全部自媒体渠道账号（含多账号同平台支持、平台配色与关联作品统计）')

    m('media.account.save', p => {
      const saved = ledger.saveAccount(p || {})
      const enriched = enrichAccounts([saved], ledger.listBindings())[0]
      notifyMediaChanged('account.save', {accountId: saved.id})
      return enriched
    }, '新增或编辑自媒体渠道账号（粉丝 > 0 时自动记录当日快照）')

    m('media.account.remove', p => {
      if (!p?.id) fail('E_INVALID', '缺少渠道账号 id')
      const removed = ledger.removeAccount(String(p.id))
      notifyMediaChanged('account.remove', {accountId: String(p.id)})
      return {ok: true, removed, id: String(p.id)}
    }, '删除自媒体渠道账号及其快照（保留历史作品去向记录并自动解绑）')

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
      source: 'manual',
    }), '立即执行一次非破坏性只读渠道数据搜集与快照更新')

    // ── Agent Tools ─────────────────────────────────────────────────────────

    ctx.tools.register({
      name: 'media.overview',
      plugin: 'plugin-channels-analytics',
      risk: 'read',
      description: '查询创作者持有的自媒体渠道账号总览、全网粉丝与近 7/30 天净增趋势、已发布/绑定作品表现明细及每日自动搜集状态。',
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
            publishedWorksCount: a.publishedWorksCount,
            boundWorksCount: a.boundWorksCount,
            totalViews: a.totalViews,
            totalInteractions: a.totalInteractions,
            lastSyncedAt: a.lastSyncedAt,
          })),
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
      description: '立即对全部或指定自媒体渠道账号执行一次只读数据搜集，刷新粉丝数、当日趋势快照、登录健康度与作品统计。',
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
