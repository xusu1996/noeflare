import {Context, Service} from 'cordis'
import {mkdirSync} from 'node:fs'
import {join} from 'node:path'
import {DatabaseSync} from 'node:sqlite'
import {fail} from '../core/errors.ts'
import {now, shortId} from '../core/util.ts'

declare module 'cordis' {
  interface Context {
    mediaLedger: MediaLedger
  }
}

export type AccountLoginStatus = 'ready' | 'expired' | 'unknown'
export type WorkBindingStatus = 'planned' | 'draft_filled' | 'published' | 'archived'
export type CollectionRunStatus = 'never' | 'ok' | 'partial' | 'error'

export interface ChannelAccount {
  id: string
  platformId: string
  handle: string
  displayName: string
  avatarUrl: string
  avatarLocalPath: string
  homeUrl: string
  notes: string
  loginStatus: AccountLoginStatus
  followers: number
  followersDelta: number
  totalPosts: number
  totalViews: number
  totalInteractions: number
  lastSyncedAt: number
  createdAt: number
  updatedAt: number
}

export interface ChannelAccountInput {
  id?: string
  platformId?: string
  platform_id?: string
  handle?: string
  displayName?: string
  display_name?: string
  name?: string
  avatarUrl?: string
  avatar_url?: string
  avatarLocalPath?: string
  avatar_local_path?: string
  homeUrl?: string
  home_url?: string
  notes?: string
  loginStatus?: AccountLoginStatus
  login_status?: AccountLoginStatus
  followers?: number
  followersDelta?: number
  followers_delta?: number
  totalPosts?: number
  total_posts?: number
  totalViews?: number
  total_views?: number
  totalInteractions?: number
  total_interactions?: number
  lastSyncedAt?: number
  last_synced_at?: number
  snapshotSource?: 'manual' | 'auto'
}

export interface WorkBinding {
  id: string
  workId: string
  spaceId: string
  workTitle: string
  workKind: string
  accountId: string
  platformId: string
  status: WorkBindingStatus
  publishedUrl: string
  publishedAt: number
  views: number
  likes: number
  comments: number
  saves: number
  shares: number
  note: string
  createdAt: number
  updatedAt: number
}

export interface WorkBindingInput {
  id?: string
  workId?: string
  work_id?: string
  spaceId?: string
  space_id?: string
  workTitle?: string
  work_title?: string
  workKind?: string
  work_kind?: string
  accountId?: string
  account_id?: string
  platformId?: string
  platform_id?: string
  status?: WorkBindingStatus | string
  publishedUrl?: string
  published_url?: string
  publishedAt?: number
  published_at?: number
  views?: number
  likes?: number
  comments?: number
  saves?: number
  shares?: number
  note?: string
  createNew?: boolean
}

export interface AccountSnapshot {
  id: string
  accountId: string
  dateKey: string
  capturedAt: number
  followers: number
  totalPosts: number
  totalViews: number
  totalInteractions: number
  source: string
}

export interface ChannelPost {
  id: string
  accountId: string
  platformId: string
  remotePostId: string
  url: string
  title: string
  excerpt: string
  coverUrl: string
  publishedAt: number
  publishedLabel: string
  views: number
  likes: number
  comments: number
  saves: number
  matchedWorkId: string
  matchedSpaceId: string
  firstSeenAt: number
  lastSyncedAt: number
}

export interface UpsertChannelPostInput {
  id?: string
  remotePostId?: string
  remote_post_id?: string
  url: string
  title: string
  excerpt?: string
  coverUrl?: string
  cover_url?: string
  publishedAt?: number
  published_at?: number
  publishedLabel?: string
  published_label?: string
  views?: number
  likes?: number
  comments?: number
  saves?: number
  matchedWorkId?: string
  matched_work_id?: string
  matchedSpaceId?: string
  matched_space_id?: string
}

export interface CollectionSchedule {
  enabled: boolean
  dailyTime: string
  intervalMinutes: number
  lastRunAt: number
  lastStatus: CollectionRunStatus
  lastSummary: string
}

export const DEFAULT_COLLECTION_SCHEDULE: CollectionSchedule = {
  enabled: true,
  dailyTime: '09:00',
  intervalMinutes: 1440,
  lastRunAt: 0,
  lastStatus: 'never',
  lastSummary: '',
}

const SCHEMA_VERSION = 1
const VALID_LOGIN_STATUS = new Set<AccountLoginStatus>(['ready', 'expired', 'unknown'])
const VALID_BINDING_STATUS = new Set<WorkBindingStatus>(['planned', 'draft_filled', 'published', 'archived'])
const VISUAL_PRUNE_PLATFORMS = new Set(['douyin', 'xiaohongshu', 'youtube'])

const LEDGER_LEADING_ENGAGEMENT_RE =
  /^(?:([♡♥❤👍▷▶·•])\s*)?([0-9][0-9,]*(?:\.[0-9]+)?\s*(?:亿|万|w|W|k|K|m|M)?)\+?\s+(.+)$/

const LEDGER_LEADING_ENGAGEMENT_GLUED_UNIT_RE =
  /^(?:([♡♥❤👍▷▶·•])\s*)?([0-9][0-9,]*(?:\.[0-9]+)?(?:亿|万|w|W|k|K))\+?([\u4e00-\u9fffA-Za-z「《【“‘].+)$/

const LEDGER_CJK_MEASURE_PREFIX_RE =
  /^(?:年|月|日|天|周|小时|分钟|秒|个|条|篇|种|步|招|点|项|件|款|套|本|部|首|支|元|块|万|亿|字|人|名|位|次|倍|期|集|章|节|课|话|题|问|强|大|%|％|#|号|版|代|岁|斤|米|公里|粉丝|粉|播放|阅读|赞)/

const LEDGER_EN_MEASURE_PREFIX_RE =
  /^(?:min|mins|hr|hrs|hours?|days?|weeks?|months?|years?|ways?|tips?|things?|steps?|reasons?|tools?|books?)\b/i

function parseLedgerMetricToken(raw: string): number | null {
  const s = String(raw || '').trim().replace(/,/g, '')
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

export function toLocalDateKey(ms: number = now()): string {
  const d = new Date(ms)
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

function clampNonNegInt(val: unknown, fallback = 0): number {
  if (val === undefined || val === null || val === '') return fallback
  const n = Math.round(Number(val))
  if (!Number.isFinite(n)) return fallback
  return Math.max(0, n)
}

function clampSignedInt(val: unknown, fallback = 0): number {
  if (val === undefined || val === null || val === '') return fallback
  const n = Math.round(Number(val))
  return Number.isFinite(n) ? n : fallback
}

function normalizeDailyTime(raw: unknown, fallback = '09:00'): string {
  const s = String(raw ?? '').trim()
  const m = s.match(/^(\d{1,2}):(\d{2})$/)
  if (!m) return fallback
  const hh = Number(m[1])
  const mm = Number(m[2])
  if (!Number.isInteger(hh) || !Number.isInteger(mm) || hh < 0 || hh > 23 || mm < 0 || mm > 59) {
    return fallback
  }
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`
}

/**
 * Sidecar SQLite Ledger (`<dataDir>/media-os.sqlite`) for Multi-Channel Creator Accounts,
 * Work Distribution Bindings, Deliverable Attachments, and Daily Growth Snapshots.
 *
 * Strictly zero modifications to user `.md` files — all linkages reference `workId`.
 */
export class MediaLedger extends Service {
  private dataDir: string
  private dbPath: string
  private dbConn: DatabaseSync | null = null

  constructor(ctx: Context, opts: {dataDir: string}) {
    super(ctx, 'mediaLedger')
    this.dataDir = opts.dataDir
    this.dbPath = join(opts.dataDir, 'media-os.sqlite')
    ctx.effect(() => () => {
      if (this.dbConn) {
        try { this.dbConn.close() } catch {}
        this.dbConn = null
      }
    }, 'mediaLedger:close')
  }

  get dir(): string {
    return this.dataDir
  }

  get filePath(): string {
    return this.dbPath
  }

  private db(): DatabaseSync {
    if (this.dbConn) return this.dbConn
    mkdirSync(this.dataDir, {recursive: true})
    const db = new DatabaseSync(this.dbPath)
    db.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL;')
    db.exec(`
      CREATE TABLE IF NOT EXISTS meta (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS channel_accounts (
        id TEXT PRIMARY KEY,
        platform_id TEXT NOT NULL,
        handle TEXT,
        display_name TEXT NOT NULL,
        avatar_url TEXT,
        avatar_local_path TEXT DEFAULT '',
        home_url TEXT,
        notes TEXT,
        login_status TEXT DEFAULT 'unknown',
        followers INTEGER DEFAULT 0,
        followers_delta INTEGER DEFAULT 0,
        total_posts INTEGER DEFAULT 0,
        total_views INTEGER DEFAULT 0,
        total_interactions INTEGER DEFAULT 0,
        last_synced_at INTEGER DEFAULT 0,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_channel_accounts_platform ON channel_accounts(platform_id);

      CREATE TABLE IF NOT EXISTS work_bindings (
        id TEXT PRIMARY KEY,
        work_id TEXT NOT NULL,
        space_id TEXT DEFAULT '',
        work_title TEXT DEFAULT '',
        work_kind TEXT DEFAULT 'article',
        account_id TEXT,
        platform_id TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'planned',
        published_url TEXT DEFAULT '',
        published_at INTEGER DEFAULT 0,
        views INTEGER DEFAULT 0,
        likes INTEGER DEFAULT 0,
        comments INTEGER DEFAULT 0,
        saves INTEGER DEFAULT 0,
        shares INTEGER DEFAULT 0,
        note TEXT DEFAULT '',
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_work_bindings_work ON work_bindings(work_id);
      CREATE INDEX IF NOT EXISTS idx_work_bindings_account ON work_bindings(account_id);
      CREATE INDEX IF NOT EXISTS idx_work_bindings_platform ON work_bindings(platform_id);

      CREATE TABLE IF NOT EXISTS work_attachments (
        work_id TEXT PRIMARY KEY,
        space_id TEXT DEFAULT '',
        attachments_json TEXT NOT NULL DEFAULT '[]',
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS account_snapshots (
        id TEXT PRIMARY KEY,
        account_id TEXT NOT NULL,
        date_key TEXT NOT NULL,
        captured_at INTEGER NOT NULL,
        followers INTEGER DEFAULT 0,
        total_posts INTEGER DEFAULT 0,
        total_views INTEGER DEFAULT 0,
        total_interactions INTEGER DEFAULT 0,
        source TEXT DEFAULT 'auto'
      );
      CREATE UNIQUE INDEX IF NOT EXISTS idx_account_snapshots_acct_date ON account_snapshots(account_id, date_key);

      CREATE TABLE IF NOT EXISTS channel_posts (
        id TEXT PRIMARY KEY,
        account_id TEXT NOT NULL,
        platform_id TEXT NOT NULL,
        remote_post_id TEXT DEFAULT '',
        url TEXT NOT NULL,
        title TEXT NOT NULL,
        excerpt TEXT DEFAULT '',
        cover_url TEXT DEFAULT '',
        published_at INTEGER DEFAULT 0,
        published_label TEXT DEFAULT '',
        views INTEGER DEFAULT 0,
        likes INTEGER DEFAULT 0,
        comments INTEGER DEFAULT 0,
        saves INTEGER DEFAULT 0,
        matched_work_id TEXT DEFAULT '',
        matched_space_id TEXT DEFAULT '',
        first_seen_at INTEGER NOT NULL,
        last_synced_at INTEGER NOT NULL
      );
      CREATE UNIQUE INDEX IF NOT EXISTS idx_channel_posts_account_url ON channel_posts(account_id, url);
      CREATE INDEX IF NOT EXISTS idx_channel_posts_account ON channel_posts(account_id);
      CREATE INDEX IF NOT EXISTS idx_channel_posts_platform ON channel_posts(platform_id);
    `)

    const acctCols = db.prepare('PRAGMA table_info(channel_accounts)').all() as Array<{name?: string}>
    if (!acctCols.some(c => c?.name === 'avatar_local_path')) {
      db.exec("ALTER TABLE channel_accounts ADD COLUMN avatar_local_path TEXT DEFAULT ''")
    }

    const schemaRow = db.prepare("SELECT value FROM meta WHERE key = 'schema'").get() as {value?: string} | undefined
    if (!schemaRow) {
      db.prepare("INSERT OR REPLACE INTO meta(key, value) VALUES ('schema', ?)").run(String(SCHEMA_VERSION))
    }
    const schedRow = db.prepare("SELECT value FROM meta WHERE key = 'collection_schedule'").get() as {value?: string} | undefined
    if (!schedRow) {
      db.prepare("INSERT OR REPLACE INTO meta(key, value) VALUES ('collection_schedule', ?)").run(
        JSON.stringify(DEFAULT_COLLECTION_SCHEDULE),
      )
    }

    this.dbConn = db
    // Idempotent historical dirty-row self-cleaning on DB open (safe, never throws)
    try {
      this.cleanDirtyChannelPosts()
    } catch {}
    return db
  }

  // ── Meta & Schedule ───────────────────────────────────────────────────────

  getMeta<T>(key: string, fallback: T): T {
    const row = this.db().prepare('SELECT value FROM meta WHERE key = ?').get(key) as {value?: string} | undefined
    if (!row || typeof row.value !== 'string') return fallback
    try {
      return JSON.parse(row.value) as T
    } catch {
      return fallback
    }
  }

  setMeta(key: string, value: unknown): void {
    this.db()
      .prepare('INSERT OR REPLACE INTO meta(key, value) VALUES (?, ?)')
      .run(String(key), JSON.stringify(value))
  }

  getSchedule(): CollectionSchedule {
    const raw = this.getMeta<Partial<CollectionSchedule>>('collection_schedule', DEFAULT_COLLECTION_SCHEDULE)
    const statusRaw = String(raw?.lastStatus || 'never')
    const lastStatus: CollectionRunStatus = (['never', 'ok', 'partial', 'error'] as const).includes(statusRaw as any)
      ? (statusRaw as CollectionRunStatus)
      : 'never'
    const intervalMinutes = Math.max(15, Math.min(10080, clampNonNegInt(raw?.intervalMinutes, 1440) || 1440))
    return {
      enabled: raw?.enabled !== false,
      dailyTime: normalizeDailyTime(raw?.dailyTime, '09:00'),
      intervalMinutes,
      lastRunAt: clampNonNegInt(raw?.lastRunAt, 0),
      lastStatus,
      lastSummary: String(raw?.lastSummary || ''),
    }
  }

  updateSchedule(patch: Partial<CollectionSchedule>): CollectionSchedule {
    const cur = this.getSchedule()
    const next: CollectionSchedule = {
      enabled: patch.enabled !== undefined ? Boolean(patch.enabled) : cur.enabled,
      dailyTime: patch.dailyTime !== undefined ? normalizeDailyTime(patch.dailyTime, cur.dailyTime) : cur.dailyTime,
      intervalMinutes: patch.intervalMinutes !== undefined
        ? Math.max(15, Math.min(10080, clampNonNegInt(patch.intervalMinutes, cur.intervalMinutes) || 1440))
        : cur.intervalMinutes,
      lastRunAt: patch.lastRunAt !== undefined ? clampNonNegInt(patch.lastRunAt, cur.lastRunAt) : cur.lastRunAt,
      lastStatus: patch.lastStatus !== undefined ? patch.lastStatus : cur.lastStatus,
      lastSummary: patch.lastSummary !== undefined ? String(patch.lastSummary || '').slice(0, 500) : cur.lastSummary,
    }
    this.setMeta('collection_schedule', next)
    return next
  }

  // ── Channel Accounts ──────────────────────────────────────────────────────

  private toAccount(r: any): ChannelAccount {
    const ls = String(r.login_status || 'unknown') as AccountLoginStatus
    return {
      id: String(r.id),
      platformId: String(r.platform_id),
      handle: String(r.handle || ''),
      displayName: String(r.display_name || ''),
      avatarUrl: String(r.avatar_url || ''),
      avatarLocalPath: String(r.avatar_local_path || ''),
      homeUrl: String(r.home_url || ''),
      notes: String(r.notes || ''),
      loginStatus: VALID_LOGIN_STATUS.has(ls) ? ls : 'unknown',
      followers: clampNonNegInt(r.followers, 0),
      followersDelta: clampSignedInt(r.followers_delta, 0),
      totalPosts: clampNonNegInt(r.total_posts, 0),
      totalViews: clampNonNegInt(r.total_views, 0),
      totalInteractions: clampNonNegInt(r.total_interactions, 0),
      lastSyncedAt: clampNonNegInt(r.last_synced_at, 0),
      createdAt: clampNonNegInt(r.created_at, 0),
      updatedAt: clampNonNegInt(r.updated_at, 0),
    }
  }

  listAccounts(): ChannelAccount[] {
    const rows = this.db()
      .prepare('SELECT * FROM channel_accounts ORDER BY created_at ASC, id ASC')
      .all() as any[]
    return rows.map(r => this.toAccount(r))
  }

  getAccount(id: string): ChannelAccount | null {
    const cleanId = String(id || '').trim()
    if (!cleanId) return null
    const row = this.db().prepare('SELECT * FROM channel_accounts WHERE id = ?').get(cleanId) as any
    return row ? this.toAccount(row) : null
  }

  saveAccount(input: ChannelAccountInput): ChannelAccount {
    const db = this.db()
    const existing = input?.id ? this.getAccount(String(input.id)) : null
    const platformId = String(input?.platformId ?? input?.platform_id ?? existing?.platformId ?? '').trim()
    if (!platformId) fail('E_INVALID', '请选择或填写所属平台（platformId）')

    const rawDisplay = String(
      input?.displayName ?? input?.display_name ?? input?.name ?? existing?.displayName ?? '',
    ).trim()
    const rawHandle = String(input?.handle ?? existing?.handle ?? '').trim().replace(/^@+/, '')
    const displayName = (rawDisplay || rawHandle).slice(0, 80)
    if (!displayName) fail('E_INVALID', '请填写渠道账号名称')

    const ts = now()
    const id = existing?.id || (input?.id && /^[\w:-]{3,64}$/.test(String(input.id)) ? String(input.id) : shortId('acct'))
    const avatarUrl = String(input?.avatarUrl ?? input?.avatar_url ?? existing?.avatarUrl ?? '').trim().slice(0, 1000)
    const avatarLocalPath = String(
      input?.avatarLocalPath ?? input?.avatar_local_path ?? existing?.avatarLocalPath ?? '',
    ).trim().slice(0, 1000)
    const homeUrl = String(input?.homeUrl ?? input?.home_url ?? existing?.homeUrl ?? '').trim().slice(0, 1000)
    const notes = String(input?.notes ?? existing?.notes ?? '').trim().slice(0, 1000)
    const rawLogin = String(input?.loginStatus ?? input?.login_status ?? existing?.loginStatus ?? 'unknown') as AccountLoginStatus
    const loginStatus: AccountLoginStatus = VALID_LOGIN_STATUS.has(rawLogin) ? rawLogin : 'unknown'

    const followers = input?.followers !== undefined
      ? clampNonNegInt(input.followers, existing?.followers ?? 0)
      : (existing?.followers ?? 0)
    const explicitDelta = input?.followersDelta ?? input?.followers_delta
    let followersDelta = explicitDelta !== undefined
      ? clampSignedInt(explicitDelta, 0)
      : (existing ? followers - existing.followers : 0)

    const totalPosts = (input?.totalPosts ?? input?.total_posts) !== undefined
      ? clampNonNegInt(input.totalPosts ?? input.total_posts, existing?.totalPosts ?? 0)
      : (existing?.totalPosts ?? 0)
    const totalViews = (input?.totalViews ?? input?.total_views) !== undefined
      ? clampNonNegInt(input.totalViews ?? input.total_views, existing?.totalViews ?? 0)
      : (existing?.totalViews ?? 0)
    const totalInteractions = (input?.totalInteractions ?? input?.total_interactions) !== undefined
      ? clampNonNegInt(input.totalInteractions ?? input.total_interactions, existing?.totalInteractions ?? 0)
      : (existing?.totalInteractions ?? 0)
    const lastSyncedAt = (input?.lastSyncedAt ?? input?.last_synced_at) !== undefined
      ? clampNonNegInt(input.lastSyncedAt ?? input.last_synced_at, existing?.lastSyncedAt ?? 0)
      : (existing?.lastSyncedAt ?? 0)
    const createdAt = existing?.createdAt || ts

    // Record initial or updated daily snapshot when followers > 0 (or metrics updated)
    if (followers > 0 || totalPosts > 0 || totalViews > 0 || totalInteractions > 0) {
      this.upsertSnapshot({
        accountId: id,
        followers,
        totalPosts,
        totalViews,
        totalInteractions,
        source: input?.snapshotSource || 'manual',
        capturedAt: ts,
      })
      if (explicitDelta === undefined) {
        followersDelta = this.computeNetDelta(id, 30, followers, followersDelta)
      }
    }

    db.prepare(`
      INSERT INTO channel_accounts (
        id, platform_id, handle, display_name, avatar_url, avatar_local_path, home_url, notes,
        login_status, followers, followers_delta, total_posts, total_views,
        total_interactions, last_synced_at, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        platform_id = excluded.platform_id,
        handle = excluded.handle,
        display_name = excluded.display_name,
        avatar_url = excluded.avatar_url,
        avatar_local_path = excluded.avatar_local_path,
        home_url = excluded.home_url,
        notes = excluded.notes,
        login_status = excluded.login_status,
        followers = excluded.followers,
        followers_delta = excluded.followers_delta,
        total_posts = excluded.total_posts,
        total_views = excluded.total_views,
        total_interactions = excluded.total_interactions,
        last_synced_at = excluded.last_synced_at,
        updated_at = excluded.updated_at
    `).run(
      id,
      platformId,
      rawHandle.slice(0, 80),
      displayName,
      avatarUrl,
      avatarLocalPath,
      homeUrl,
      notes,
      loginStatus,
      followers,
      followersDelta,
      totalPosts,
      totalViews,
      totalInteractions,
      lastSyncedAt,
      createdAt,
      ts,
    )

    return this.getAccount(id)!
  }

  removeAccount(id: string): boolean {
    const cleanId = String(id || '').trim()
    if (!cleanId) fail('E_INVALID', '缺少渠道账号 id')
    const db = this.db()
    const ts = now()
    // Unlink bindings cleanly so historical work publish records & URLs stay intact
    db.prepare('UPDATE work_bindings SET account_id = ?, updated_at = ? WHERE account_id = ?').run('', ts, cleanId)
    db.prepare('DELETE FROM account_snapshots WHERE account_id = ?').run(cleanId)
    db.prepare('DELETE FROM channel_posts WHERE account_id = ?').run(cleanId)
    const res = db.prepare('DELETE FROM channel_accounts WHERE id = ?').run(cleanId)
    return Number(res.changes || 0) > 0
  }

  // ── Account Snapshots & Growth Deltas ─────────────────────────────────────

  private toSnapshot(r: any): AccountSnapshot {
    return {
      id: String(r.id),
      accountId: String(r.account_id),
      dateKey: String(r.date_key),
      capturedAt: clampNonNegInt(r.captured_at, 0),
      followers: clampNonNegInt(r.followers, 0),
      totalPosts: clampNonNegInt(r.total_posts, 0),
      totalViews: clampNonNegInt(r.total_views, 0),
      totalInteractions: clampNonNegInt(r.total_interactions, 0),
      source: String(r.source || 'auto'),
    }
  }

  upsertSnapshot(input: {
    accountId: string
    dateKey?: string
    capturedAt?: number
    followers?: number
    totalPosts?: number
    totalViews?: number
    totalInteractions?: number
    source?: string
  }): AccountSnapshot {
    const accountId = String(input.accountId || '').trim()
    if (!accountId) fail('E_INVALID', '缺少快照 accountId')
    const ts = input.capturedAt || now()
    const dateKey = String(input.dateKey || toLocalDateKey(ts)).trim()
    const id = shortId('snap')
    const followers = clampNonNegInt(input.followers, 0)
    const totalPosts = clampNonNegInt(input.totalPosts, 0)
    const totalViews = clampNonNegInt(input.totalViews, 0)
    const totalInteractions = clampNonNegInt(input.totalInteractions, 0)
    const source = String(input.source || 'auto').slice(0, 32)

    const db = this.db()
    db.prepare(`
      INSERT INTO account_snapshots (
        id, account_id, date_key, captured_at, followers, total_posts, total_views, total_interactions, source
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(account_id, date_key) DO UPDATE SET
        captured_at = excluded.captured_at,
        followers = excluded.followers,
        total_posts = excluded.total_posts,
        total_views = excluded.total_views,
        total_interactions = excluded.total_interactions,
        source = excluded.source
    `).run(id, accountId, dateKey, ts, followers, totalPosts, totalViews, totalInteractions, source)

    const row = db
      .prepare('SELECT * FROM account_snapshots WHERE account_id = ? AND date_key = ?')
      .get(accountId, dateKey) as any
    return this.toSnapshot(row)
  }

  listSnapshots(opts: {accountId?: string, days?: number} = {}): AccountSnapshot[] {
    const db = this.db()
    const where: string[] = []
    const args: any[] = []
    if (opts.accountId) {
      where.push('account_id = ?')
      args.push(String(opts.accountId))
    }
    if (opts.days && opts.days > 0) {
      const cutoffKey = toLocalDateKey(now() - opts.days * 86_400_000)
      where.push('date_key >= ?')
      args.push(cutoffKey)
    }
    const sql = `SELECT * FROM account_snapshots ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY date_key ASC, captured_at ASC`
    const rows = db.prepare(sql).all(...args) as any[]
    return rows.map(r => this.toSnapshot(r))
  }

  computeNetDelta(accountId: string, days = 30, currentFollowers?: number, fallbackDelta = 0): number {
    const acct = currentFollowers !== undefined ? null : this.getAccount(accountId)
    const latestFollowers = currentFollowers ?? acct?.followers ?? 0
    const windowSnaps = this.listSnapshots({accountId, days: Math.max(1, days)})
    if (windowSnaps.length >= 2) {
      return latestFollowers - windowSnaps[0].followers
    }
    const cutoffKey = toLocalDateKey(now() - Math.max(1, days) * 86_400_000)
    const priorRow = this.db()
      .prepare('SELECT followers FROM account_snapshots WHERE account_id = ? AND date_key <= ? ORDER BY date_key DESC LIMIT 1')
      .get(accountId, cutoffKey) as {followers?: number} | undefined
    if (priorRow && typeof priorRow.followers === 'number') {
      return latestFollowers - clampNonNegInt(priorRow.followers, 0)
    }
    return fallbackDelta
  }

  // ── Work Distribution Bindings ────────────────────────────────────────────

  private toBinding(r: any): WorkBinding {
    const st = String(r.status || 'planned') as WorkBindingStatus
    return {
      id: String(r.id),
      workId: String(r.work_id),
      spaceId: String(r.space_id || ''),
      workTitle: String(r.work_title || ''),
      workKind: String(r.work_kind || 'article'),
      accountId: String(r.account_id || ''),
      platformId: String(r.platform_id),
      status: VALID_BINDING_STATUS.has(st) ? st : 'planned',
      publishedUrl: String(r.published_url || ''),
      publishedAt: clampNonNegInt(r.published_at, 0),
      views: clampNonNegInt(r.views, 0),
      likes: clampNonNegInt(r.likes, 0),
      comments: clampNonNegInt(r.comments, 0),
      saves: clampNonNegInt(r.saves, 0),
      shares: clampNonNegInt(r.shares, 0),
      note: String(r.note || ''),
      createdAt: clampNonNegInt(r.created_at, 0),
      updatedAt: clampNonNegInt(r.updated_at, 0),
    }
  }

  listBindings(filter: {workId?: string, accountId?: string, platformId?: string, status?: string} = {}): WorkBinding[] {
    const where: string[] = []
    const args: any[] = []
    if (filter.workId) {
      where.push('work_id = ?')
      args.push(String(filter.workId))
    }
    if (filter.accountId) {
      where.push('account_id = ?')
      args.push(String(filter.accountId))
    }
    if (filter.platformId) {
      where.push('platform_id = ?')
      args.push(String(filter.platformId))
    }
    if (filter.status) {
      where.push('status = ?')
      args.push(String(filter.status))
    }
    const sql = `SELECT * FROM work_bindings ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY updated_at DESC, created_at DESC`
    const rows = this.db().prepare(sql).all(...args) as any[]
    return rows.map(r => this.toBinding(r))
  }

  getBinding(id: string): WorkBinding | null {
    const cleanId = String(id || '').trim()
    if (!cleanId) return null
    const row = this.db().prepare('SELECT * FROM work_bindings WHERE id = ?').get(cleanId) as any
    return row ? this.toBinding(row) : null
  }

  saveBinding(input: WorkBindingInput): WorkBinding {
    const db = this.db()
    let existing = input?.id ? this.getBinding(String(input.id)) : null

    const workId = String(input?.workId ?? input?.work_id ?? existing?.workId ?? '').trim()
    if (!workId) fail('E_INVALID', '缺少关联作品 workId')

    const accountId = String(input?.accountId ?? input?.account_id ?? existing?.accountId ?? '').trim()
    const linkedAccount = accountId ? this.getAccount(accountId) : null
    const platformId = String(
      input?.platformId ?? input?.platform_id ?? linkedAccount?.platformId ?? existing?.platformId ?? '',
    ).trim()
    if (!platformId) fail('E_INVALID', '请选择目标发布平台或渠道账号')

    // Deduplicate on (work_id, account_id) or (work_id, platform_id, '') unless explicit id or createNew
    if (!existing && !input?.createNew) {
      const dupRow = accountId
        ? (db.prepare('SELECT * FROM work_bindings WHERE work_id = ? AND account_id = ? LIMIT 1').get(workId, accountId) as any)
        : (db.prepare("SELECT * FROM work_bindings WHERE work_id = ? AND platform_id = ? AND (account_id IS NULL OR account_id = '') LIMIT 1").get(workId, platformId) as any)
      if (dupRow) existing = this.toBinding(dupRow)
    }

    const ts = now()
    const id = existing?.id || (input?.id && /^[\w:-]{3,64}$/.test(String(input.id)) ? String(input.id) : shortId('bind'))
    const spaceId = String(input?.spaceId ?? input?.space_id ?? existing?.spaceId ?? '').trim()
    const workTitle = String(input?.workTitle ?? input?.work_title ?? existing?.workTitle ?? '').trim().slice(0, 240)
    const workKind = String(input?.workKind ?? input?.work_kind ?? existing?.workKind ?? 'article').trim() || 'article'

    const rawStatus = String(input?.status ?? existing?.status ?? 'planned') as WorkBindingStatus
    const status: WorkBindingStatus = VALID_BINDING_STATUS.has(rawStatus) ? rawStatus : 'planned'

    const publishedUrl = String(input?.publishedUrl ?? input?.published_url ?? existing?.publishedUrl ?? '').trim().slice(0, 2000)
    const rawPubAt = input?.publishedAt ?? input?.published_at
    const publishedAt = rawPubAt !== undefined
      ? clampNonNegInt(rawPubAt, 0)
      : (status === 'published' ? (existing?.publishedAt || ts) : (existing?.publishedAt ?? 0))

    const views = input?.views !== undefined ? clampNonNegInt(input.views, 0) : (existing?.views ?? 0)
    const likes = input?.likes !== undefined ? clampNonNegInt(input.likes, 0) : (existing?.likes ?? 0)
    const comments = input?.comments !== undefined ? clampNonNegInt(input.comments, 0) : (existing?.comments ?? 0)
    const saves = input?.saves !== undefined ? clampNonNegInt(input.saves, 0) : (existing?.saves ?? 0)
    const shares = input?.shares !== undefined ? clampNonNegInt(input.shares, 0) : (existing?.shares ?? 0)
    const note = String(input?.note ?? existing?.note ?? '').trim().slice(0, 1000)
    const createdAt = existing?.createdAt || ts

    db.prepare(`
      INSERT INTO work_bindings (
        id, work_id, space_id, work_title, work_kind, account_id, platform_id,
        status, published_url, published_at, views, likes, comments, saves, shares, note,
        created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        work_id = excluded.work_id,
        space_id = excluded.space_id,
        work_title = excluded.work_title,
        work_kind = excluded.work_kind,
        account_id = excluded.account_id,
        platform_id = excluded.platform_id,
        status = excluded.status,
        published_url = excluded.published_url,
        published_at = excluded.published_at,
        views = excluded.views,
        likes = excluded.likes,
        comments = excluded.comments,
        saves = excluded.saves,
        shares = excluded.shares,
        note = excluded.note,
        updated_at = excluded.updated_at
    `).run(
      id,
      workId,
      spaceId,
      workTitle,
      workKind,
      linkedAccount ? linkedAccount.id : accountId,
      platformId,
      status,
      publishedUrl,
      publishedAt,
      views,
      likes,
      comments,
      saves,
      shares,
      note,
      createdAt,
      ts,
    )

    return this.getBinding(id)!
  }

  removeBinding(id: string): boolean {
    const cleanId = String(id || '').trim()
    if (!cleanId) fail('E_INVALID', '缺少作品去向绑定 id')
    const res = this.db().prepare('DELETE FROM work_bindings WHERE id = ?').run(cleanId)
    return Number(res.changes || 0) > 0
  }

  // ── Work Attachments (Covers & Video Deliverables) ────────────────────────

  getAttachments(workId: string): string[] {
    const cleanId = String(workId || '').trim()
    if (!cleanId) return []
    const row = this.db()
      .prepare('SELECT attachments_json FROM work_attachments WHERE work_id = ?')
      .get(cleanId) as {attachments_json?: string} | undefined
    if (!row || typeof row.attachments_json !== 'string') return []
    try {
      const parsed = JSON.parse(row.attachments_json)
      if (!Array.isArray(parsed)) return []
      return parsed.map(x => String(x || '').trim()).filter(Boolean)
    } catch {
      return []
    }
  }

  setAttachments(workId: string, attachments: string[], spaceId = ''): string[] {
    const cleanId = String(workId || '').trim()
    if (!cleanId) fail('E_INVALID', '缺少作品 workId')
    const list = Array.isArray(attachments) ? attachments : []
    const deduped: string[] = []
    const seen = new Set<string>()
    for (const item of list) {
      const p = String(item || '').trim()
      if (!p || p.includes('\0') || seen.has(p)) continue
      seen.add(p)
      deduped.push(p)
      if (deduped.length >= 32) break
    }
    const ts = now()
    this.db()
      .prepare(`
        INSERT INTO work_attachments (work_id, space_id, attachments_json, updated_at)
        VALUES (?, ?, ?, ?)
        ON CONFLICT(work_id) DO UPDATE SET
          space_id = CASE WHEN excluded.space_id != '' THEN excluded.space_id ELSE work_attachments.space_id END,
          attachments_json = excluded.attachments_json,
          updated_at = excluded.updated_at
      `)
      .run(cleanId, String(spaceId || '').trim(), JSON.stringify(deduped), ts)
    return deduped
  }

  // ── Permanent Local Online Posts (`channel_posts`) ────────────────────────

  private toChannelPost(r: any): ChannelPost {
    return {
      id: String(r.id),
      accountId: String(r.account_id),
      platformId: String(r.platform_id),
      remotePostId: String(r.remote_post_id || ''),
      url: String(r.url || ''),
      title: String(r.title || ''),
      excerpt: String(r.excerpt || ''),
      coverUrl: String(r.cover_url || ''),
      publishedAt: clampNonNegInt(r.published_at, 0),
      publishedLabel: String(r.published_label || ''),
      views: clampNonNegInt(r.views, 0),
      likes: clampNonNegInt(r.likes, 0),
      comments: clampNonNegInt(r.comments, 0),
      saves: clampNonNegInt(r.saves, 0),
      matchedWorkId: String(r.matched_work_id || ''),
      matchedSpaceId: String(r.matched_space_id || ''),
      firstSeenAt: clampNonNegInt(r.first_seen_at, 0),
      lastSyncedAt: clampNonNegInt(r.last_synced_at, 0),
    }
  }

  getChannelPost(id: string): ChannelPost | null {
    const cleanId = String(id || '').trim()
    if (!cleanId) return null
    const row = this.db().prepare('SELECT * FROM channel_posts WHERE id = ?').get(cleanId) as any
    return row ? this.toChannelPost(row) : null
  }

  listChannelPosts(opts: {accountId?: string, platformId?: string, limit?: number} = {}): ChannelPost[] {
    const where: string[] = []
    const args: any[] = []
    if (opts.accountId) {
      where.push('account_id = ?')
      args.push(String(opts.accountId).trim())
    }
    if (opts.platformId) {
      where.push('platform_id = ?')
      args.push(String(opts.platformId).trim())
    }
    const limit = Math.max(1, Math.min(1000, clampNonNegInt(opts.limit, 200) || 200))
    const sql = `
      SELECT * FROM channel_posts
      ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
      ORDER BY CASE WHEN published_at > 0 THEN published_at ELSE first_seen_at END DESC, last_synced_at DESC, id DESC
      LIMIT ?
    `
    const rows = this.db().prepare(sql).all(...args, limit) as any[]
    return rows.map(r => this.toChannelPost(r))
  }

  private static isStalePseudoTitle(title: string): boolean {
    const t = String(title || '').replace(/\s+/g, ' ').trim()
    if (t.length < 2) return true
    if (/^\d{1,2}:\d{2}(?::\d{2})?$/.test(t)) return true
    if (/^(?:发布|编辑|更新|发表|转载|创建)于\s*\d{4}/.test(t)) return true
    if (/^\d{4}[-/.年]\d{1,2}[-/.月]\d{1,2}日?(?:\s+\d{1,2}:\d{2}(?::\d{2})?)?$/.test(t)) return true
    if (/^\d{1,2}[-/.月]\d{1,2}日?(?:\s+\d{1,2}:\d{2})?$/.test(t)) return true
    if (/^(?:刚刚|\d+\s*(?:秒|分钟|小时|天|周|个月|年)前|昨天|前天)(?:\s+\d{1,2}:\d{2})?$/.test(t)) return true
    return false
  }

  private static normalizeLedgerHttpUrl(raw: string): string {
    const s = String(raw || '').trim()
    if (!s) return ''
    if (s.startsWith('//')) return `https:${s}`
    return /^https?:\/\//i.test(s) ? s : ''
  }

  private static isSiteFaviconUrl(raw: string): boolean {
    const s = String(raw || '').trim()
    if (!s) return false
    const withProto = s.startsWith('//') ? `https:${s}` : s
    let target = withProto
    try {
      target = new URL(withProto).pathname
    } catch {
      target = withProto.split(/[?#]/)[0]
    }
    return /(?:\/favicon(?:-[a-z0-9x]+)?(?:\.[a-z0-9]+)?$|\/favicon\.ico$|apple-touch-icon)/i.test(target)
  }

  private static normalizeUrlComparisonKey(raw: string): string {
    const normalized = MediaLedger.normalizeLedgerHttpUrl(raw)
    if (!normalized) return ''
    try {
      const u = new URL(normalized)
      const host = u.hostname.toLowerCase()
      const parts = host.split('.').filter(Boolean)
      const rootDomain = /^\d+\.\d+\.\d+\.\d+$/.test(host)
        ? host
        : (parts.length >= 2 ? parts.slice(-2).join('.') : host)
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

  private static isStaleAvatarCover(coverUrl: string, accountAvatarUrl = ''): boolean {
    const c = String(coverUrl || '').trim()
    if (!c) return false
    if (MediaLedger.isSiteFaviconUrl(c)) return true
    if (accountAvatarUrl) {
      const trimmedAvatar = accountAvatarUrl.trim()
      if (c === trimmedAvatar) return true
      if (!MediaLedger.isSiteFaviconUrl(trimmedAvatar)) {
        const k1 = MediaLedger.normalizeUrlComparisonKey(c)
        const k2 = MediaLedger.normalizeUrlComparisonKey(trimmedAvatar)
        if (k1 && k2 && k1 === k2) return true
      }
    }
    return /(?:avatar|\/face\/|head_img|round_head_img|noface|user_avatar|user-avatar|profile_images|v2-[a-z0-9]+_(?:xl|xs|is)\.)/i.test(c)
  }

  private static splitLeadingEngagement(
    rawTitle: string,
    currentLikes = 0,
    currentViews = 0,
  ): {title: string, likes: number, views: number, changed: boolean} {
    const cleanTitle = String(rawTitle || '').replace(/\s+/g, ' ').trim()
    const safeLikes = clampNonNegInt(currentLikes, 0)
    const safeViews = clampNonNegInt(currentViews, 0)
    if (!cleanTitle) return {title: '', likes: safeLikes, views: safeViews, changed: false}

    const m =
      cleanTitle.match(LEDGER_LEADING_ENGAGEMENT_RE) ||
      cleanTitle.match(LEDGER_LEADING_ENGAGEMENT_GLUED_UNIT_RE)
    if (!m) return {title: cleanTitle, likes: safeLikes, views: safeViews, changed: false}

    const icon = (m[1] || '').trim()
    const token = m[2].trim()
    const rest = m[3].trim()
    if (rest.length < 4 || MediaLedger.isStalePseudoTitle(rest)) {
      return {title: cleanTitle, likes: safeLikes, views: safeViews, changed: false}
    }
    if (/^0\d/.test(token)) {
      return {title: cleanTitle, likes: safeLikes, views: safeViews, changed: false}
    }

    const hasUnit = /(?:亿|万|w|k|m)$/i.test(token)
    const hasComma = token.includes(',')
    const parsed = parseLedgerMetricToken(token)
    if (parsed === null || parsed <= 0) {
      return {title: cleanTitle, likes: safeLikes, views: safeViews, changed: false}
    }
    if (LEDGER_CJK_MEASURE_PREFIX_RE.test(rest) || LEDGER_EN_MEASURE_PREFIX_RE.test(rest)) {
      return {title: cleanTitle, likes: safeLikes, views: safeViews, changed: false}
    }
    if (!hasUnit && !hasComma) {
      if (parsed >= 1990 && parsed <= 2035) {
        return {title: cleanTitle, likes: safeLikes, views: safeViews, changed: false}
      }
      if (parsed < 10) {
        return {title: cleanTitle, likes: safeLikes, views: safeViews, changed: false}
      }
    }

    const isPlayMetric = icon === '▷' || icon === '▶'
    return {
      title: rest.slice(0, 300),
      likes: !isPlayMetric ? (safeLikes > 0 ? safeLikes : parsed) : safeLikes,
      views: isPlayMetric ? (safeViews > 0 ? safeViews : parsed) : safeViews,
      changed: rest !== cleanTitle,
    }
  }

  /**
   * Idempotent historical dirty-row self-cleaning helper (invoked cleanly on DB init & sync):
   * 0. Clears `avatar_url` and `avatar_local_path` on `channel_accounts` when `avatar_url` is a site favicon (e.g. `//www.bilibili.com/favicon.ico`).
   * 1. Deletes unmatched rows (`matched_work_id = ''`) whose title is a pure duration (`03:56`) or pure date (`发布于2024-12-12 11:12`).
   * 2. Clears `cover_url` where it equals the account's `avatar_url` (including cross-CDN shard + size-suffix equivalence) or matches avatar URL patterns.
   * 3. Splits leading glued engagement counts (`"2305 卖不出东西..."` -> `title: "卖不出东西..."`, `likes: 2305`;
   *    `"1.4万 建立个人知识体系..."` -> `title: "建立个人知识体系..."`, `likes: 14000`).
   * 4. For visual platforms (`douyin`, `xiaohongshu`, `youtube`), when an account already has >= 3 cover-bearing
   *    posts, prunes stale unmatched coverless stray recommendation rows (`cover_url = '' AND matched_work_id = ''`).
   */
  cleanDirtyChannelPosts(
    accountId?: string,
    accountAvatarUrl?: string,
  ): {removed: number, clearedCovers: number, splitTitles: number, prunedCoverless: number, clearedAvatars: number} {
    const db = this.db()
    const cleanAcctId = accountId ? String(accountId).trim() : ''

    const acctRows = cleanAcctId
      ? (db.prepare('SELECT id, platform_id, avatar_url FROM channel_accounts WHERE id = ?').all(cleanAcctId) as Array<{
          id: string
          platform_id: string
          avatar_url: string
        }>)
      : (db.prepare('SELECT id, platform_id, avatar_url FROM channel_accounts').all() as Array<{
          id: string
          platform_id: string
          avatar_url: string
        }>)

    let clearedAvatars = 0
    const clearAcctFaviconStmt = db.prepare("UPDATE channel_accounts SET avatar_url = '', avatar_local_path = '' WHERE id = ?")
    const acctMeta = new Map<string, {platformId: string, avatarUrl: string}>()
    for (const a of acctRows) {
      let av = String(a.avatar_url || '')
      if (av && MediaLedger.isSiteFaviconUrl(av)) {
        clearAcctFaviconStmt.run(a.id)
        av = ''
        clearedAvatars++
      }
      acctMeta.set(String(a.id), {
        platformId: String(a.platform_id || ''),
        avatarUrl: av,
      })
    }
    if (cleanAcctId && accountAvatarUrl !== undefined) {
      const existing = acctMeta.get(cleanAcctId)
      const overrideAv = String(accountAvatarUrl || '')
      acctMeta.set(cleanAcctId, {
        platformId: existing?.platformId || '',
        avatarUrl: overrideAv && !MediaLedger.isSiteFaviconUrl(overrideAv) ? overrideAv : (existing?.avatarUrl || ''),
      })
    }

    const rows = cleanAcctId
      ? (db
          .prepare('SELECT id, account_id, platform_id, title, cover_url, likes, views, matched_work_id FROM channel_posts WHERE account_id = ?')
          .all(cleanAcctId) as Array<{
          id: string
          account_id: string
          platform_id: string
          title: string
          cover_url: string
          likes: number
          views: number
          matched_work_id: string
        }>)
      : (db
          .prepare('SELECT id, account_id, platform_id, title, cover_url, likes, views, matched_work_id FROM channel_posts')
          .all() as Array<{
          id: string
          account_id: string
          platform_id: string
          title: string
          cover_url: string
          likes: number
          views: number
          matched_work_id: string
        }>)

    let removed = 0
    let clearedCovers = 0
    let splitTitles = 0
    let prunedCoverless = 0

    const delStmt = db.prepare('DELETE FROM channel_posts WHERE id = ?')
    const clearCoverStmt = db.prepare("UPDATE channel_posts SET cover_url = '' WHERE id = ?")
    const updateSplitStmt = db.prepare('UPDATE channel_posts SET title = ?, likes = ?, views = ? WHERE id = ?')

    const visualCoverCounts = new Map<string, number>()

    for (const row of rows) {
      const acctId = String(row.account_id || '')
      const meta = acctMeta.get(acctId)
      const platId = String(row.platform_id || meta?.platformId || '')
      const acctAvatar = meta?.avatarUrl || ''
      const matchedWorkId = String(row.matched_work_id || '').trim()

      // 1) Delete unmatched pure duration / pure date pseudo-title rows
      if (!matchedWorkId && MediaLedger.isStalePseudoTitle(row.title)) {
        delStmt.run(row.id)
        removed++
        continue
      }

      // 2) Clear avatar-as-cover URLs
      let effectiveCover = String(row.cover_url || '').trim()
      if (effectiveCover && MediaLedger.isStaleAvatarCover(effectiveCover, acctAvatar)) {
        clearCoverStmt.run(row.id)
        effectiveCover = ''
        clearedCovers++
      }

      // 3) Split leading glued engagement counts out of titles
      const split = MediaLedger.splitLeadingEngagement(
        row.title,
        clampNonNegInt(row.likes, 0),
        clampNonNegInt(row.views, 0),
      )
      if (split.changed && split.title) {
        updateSplitStmt.run(split.title, split.likes, split.views, row.id)
        splitTitles++
      }

      // Track surviving cover-bearing posts per visual-platform account
      if (VISUAL_PRUNE_PLATFORMS.has(platId) && effectiveCover) {
        visualCoverCounts.set(acctId, (visualCoverCounts.get(acctId) || 0) + 1)
      }
    }

    // 4) Prune stale unmatched coverless stray recommendation rows on visual platforms with >= 3 cover-bearing posts
    const pruneStmt = db.prepare(
      "DELETE FROM channel_posts WHERE account_id = ? AND (cover_url IS NULL OR cover_url = '') AND (matched_work_id IS NULL OR matched_work_id = '')",
    )
    for (const [acctId, coverCount] of visualCoverCounts.entries()) {
      if (coverCount >= 3) {
        const res = pruneStmt.run(acctId)
        prunedCoverless += Number(res.changes || 0)
      }
    }

    return {removed, clearedCovers, splitTitles, prunedCoverless, clearedAvatars}
  }

  /**
   * Backward-compatible alias for `cleanDirtyChannelPosts(accountId, accountAvatarUrl)`.
   */
  cleanStaleChannelPosts(accountId: string, accountAvatarUrl = ''): {removed: number, clearedCovers: number} {
    const cleanAcctId = String(accountId || '').trim()
    if (!cleanAcctId) return {removed: 0, clearedCovers: 0}
    const res = this.cleanDirtyChannelPosts(cleanAcctId, accountAvatarUrl)
    return {removed: res.removed + res.prunedCoverless, clearedCovers: res.clearedCovers}
  }

  upsertChannelPosts(
    accountId: string,
    platformId: string,
    posts: UpsertChannelPostInput[],
    opts: {cleanStale?: boolean, accountAvatarUrl?: string} = {},
  ): ChannelPost[] {
    const cleanAcctId = String(accountId || '').trim()
    const cleanPlatId = String(platformId || '').trim()
    if (!cleanAcctId) fail('E_INVALID', '缺少线上作品所属 accountId')
    if (!cleanPlatId) fail('E_INVALID', '缺少线上作品所属 platformId')
    if (!Array.isArray(posts) || posts.length === 0) return []

    const acctAvatar = opts.accountAvatarUrl ?? this.getAccount(cleanAcctId)?.avatarUrl ?? ''
    if (opts.cleanStale !== false) {
      this.cleanDirtyChannelPosts(cleanAcctId, acctAvatar)
    }

    const db = this.db()
    const ts = now()
    const stmt = db.prepare(`
      INSERT INTO channel_posts (
        id, account_id, platform_id, remote_post_id, url, title, excerpt, cover_url,
        published_at, published_label, views, likes, comments, saves,
        matched_work_id, matched_space_id, first_seen_at, last_synced_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(account_id, url) DO UPDATE SET
        platform_id = excluded.platform_id,
        remote_post_id = CASE WHEN excluded.remote_post_id != '' THEN excluded.remote_post_id ELSE channel_posts.remote_post_id END,
        title = CASE WHEN excluded.title != '' THEN excluded.title ELSE channel_posts.title END,
        excerpt = CASE WHEN excluded.excerpt != '' THEN excluded.excerpt ELSE channel_posts.excerpt END,
        cover_url = CASE WHEN excluded.cover_url != '' THEN excluded.cover_url ELSE channel_posts.cover_url END,
        published_at = CASE WHEN excluded.published_at > 0 THEN excluded.published_at ELSE channel_posts.published_at END,
        published_label = CASE WHEN excluded.published_label != '' THEN excluded.published_label ELSE channel_posts.published_label END,
        views = CASE WHEN excluded.views > 0 THEN excluded.views ELSE channel_posts.views END,
        likes = CASE WHEN excluded.likes > 0 THEN excluded.likes ELSE channel_posts.likes END,
        comments = CASE WHEN excluded.comments > 0 THEN excluded.comments ELSE channel_posts.comments END,
        saves = CASE WHEN excluded.saves > 0 THEN excluded.saves ELSE channel_posts.saves END,
        matched_work_id = CASE WHEN excluded.matched_work_id != '' THEN excluded.matched_work_id ELSE channel_posts.matched_work_id END,
        matched_space_id = CASE WHEN excluded.matched_space_id != '' THEN excluded.matched_space_id ELSE channel_posts.matched_space_id END,
        last_synced_at = excluded.last_synced_at
    `)
    const selectByAcctUrl = db.prepare('SELECT * FROM channel_posts WHERE account_id = ? AND url = ?')

    const seenUrls = new Set<string>()
    const saved: ChannelPost[] = []
    let freshCoverCount = 0

    for (const raw of posts.slice(0, 100)) {
      const url = String(raw?.url || '').trim().slice(0, 2000)
      const split = MediaLedger.splitLeadingEngagement(
        String(raw?.title || '').trim(),
        clampNonNegInt(raw?.likes, 0),
        clampNonNegInt(raw?.views, 0),
      )
      const title = split.title.slice(0, 300)
      if (!url || !title || MediaLedger.isStalePseudoTitle(title)) continue
      if (seenUrls.has(url)) continue
      seenUrls.add(url)

      const id = raw?.id && /^[\w:-]{3,64}$/.test(String(raw.id)) ? String(raw.id) : shortId('cpost')
      const remotePostId = String(raw?.remotePostId ?? raw?.remote_post_id ?? '').trim().slice(0, 128)
      const excerpt = String(raw?.excerpt || '').trim().slice(0, 600)
      let coverUrl = String(raw?.coverUrl ?? raw?.cover_url ?? '').trim().slice(0, 2000)
      if (coverUrl && MediaLedger.isStaleAvatarCover(coverUrl, acctAvatar)) {
        coverUrl = ''
      }
      if (coverUrl) freshCoverCount++
      const publishedAt = clampNonNegInt(raw?.publishedAt ?? raw?.published_at, 0)
      const publishedLabel = String(raw?.publishedLabel ?? raw?.published_label ?? '').trim().slice(0, 64)
      const views = split.views
      const likes = split.likes
      const comments = clampNonNegInt(raw?.comments, 0)
      const saves = clampNonNegInt(raw?.saves, 0)
      const matchedWorkId = String(raw?.matchedWorkId ?? raw?.matched_work_id ?? '').trim().slice(0, 128)
      const matchedSpaceId = String(raw?.matchedSpaceId ?? raw?.matched_space_id ?? '').trim().slice(0, 128)

      stmt.run(
        id,
        cleanAcctId,
        cleanPlatId,
        remotePostId,
        url,
        title,
        excerpt,
        coverUrl,
        publishedAt,
        publishedLabel,
        views,
        likes,
        comments,
        saves,
        matchedWorkId,
        matchedSpaceId,
        ts,
        ts,
      )
      const row = selectByAcctUrl.get(cleanAcctId, url) as any
      if (row) saved.push(this.toChannelPost(row))
    }

    // When a fresh sync returns >= 3 clean cover-bearing posts for a visual account,
    // prune stale unmatched coverless rows so stray recommendations never stick in SQLite.
    if (freshCoverCount >= 3) {
      if (VISUAL_PRUNE_PLATFORMS.has(cleanPlatId)) {
        db.prepare(
          "DELETE FROM channel_posts WHERE account_id = ? AND (cover_url IS NULL OR cover_url = '') AND (matched_work_id IS NULL OR matched_work_id = '')",
        ).run(cleanAcctId)
        return saved.filter(p => Boolean(p.coverUrl) || Boolean(p.matchedWorkId))
      } else if (cleanPlatId === 'bilibili_article') {
        db.prepare(
          "DELETE FROM channel_posts WHERE account_id = ? AND last_synced_at < ? AND (cover_url IS NULL OR cover_url = '') AND (matched_work_id IS NULL OR matched_work_id = '')",
        ).run(cleanAcctId, ts)
      }
    }

    return saved
  }

  linkChannelPostToWork(postId: string, workId: string, spaceId = ''): ChannelPost | null {
    const cleanPostId = String(postId || '').trim()
    if (!cleanPostId) return null
    const cleanWorkId = String(workId || '').trim().slice(0, 128)
    const cleanSpaceId = String(spaceId || '').trim().slice(0, 128)
    const res = this.db()
      .prepare('UPDATE channel_posts SET matched_work_id = ?, matched_space_id = ?, last_synced_at = ? WHERE id = ?')
      .run(cleanWorkId, cleanSpaceId, now(), cleanPostId)
    if (!res.changes) return null
    return this.getChannelPost(cleanPostId)
  }

  countPostsByAccount(): Record<string, number> {
    const rows = this.db()
      .prepare('SELECT account_id, COUNT(*) AS cnt FROM channel_posts GROUP BY account_id')
      .all() as Array<{account_id?: string, cnt?: number}>
    const out: Record<string, number> = {}
    for (const r of rows) {
      if (r?.account_id) out[String(r.account_id)] = clampNonNegInt(r.cnt, 0)
    }
    return out
  }
}
