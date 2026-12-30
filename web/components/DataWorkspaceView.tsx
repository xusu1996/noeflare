import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import * as Dialog from '@radix-ui/react-dialog'
import {
  AlertCircle,
  ArrowDownRight,
  ArrowUpRight,
  BarChart3,
  Check,
  ChevronRight,
  Clock,
  ExternalLink,
  Eye,
  FileText,
  Globe,
  Heart,
  LayoutGrid,
  Link2,
  List,
  MessageSquare,
  PanelLeft,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react'
import { noe } from '../hearth.js'
import { dialog, toast } from '../ui.js'
import { AnimatedColumn } from '../motion.js'
import { buildLocalPreviewUrl } from '../ArtifactPane.jsx'
import { SecondarySidebarShell } from './SecondarySidebarShell.tsx'
import { MasonryWall } from './MasonryWall.tsx'
import { Toggle } from '../SettingsExtensions.jsx'
import { PUBLISH_PLATFORMS } from '../extensions/PublishPluginPanel.jsx'
import { useWorkbenchSelector } from '../workbench/store.js'

export interface ChannelAccountRow {
  id: string
  platformId: string
  platformName: string
  platformShort: string
  color: string
  handle: string
  displayName: string
  avatarUrl: string
  avatarLocalPath?: string
  homeUrl: string
  notes: string
  loginStatus: 'ready' | 'expired' | 'unknown'
  followers: number
  followersDelta: number
  delta7d?: number
  delta30d?: number
  totalPosts: number
  totalViews: number
  totalInteractions: number
  boundWorksCount: number
  publishedWorksCount: number
  onlinePostsCount?: number
  lastSyncedAt: number
}

export interface AccountSnapshotRow {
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

export interface ChannelPostRow {
  id: string
  accountId: string
  platformId: string
  platformName: string
  platformShort: string
  color: string
  accountName: string
  accountHandle: string
  accountAvatarUrl: string
  accountAvatarLocalPath?: string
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
  matchedWorkTitle: string
  firstSeenAt: number
  lastSyncedAt: number
}

export interface WorkBindingRow {
  id: string
  workId: string
  spaceId: string
  workTitle: string
  workKind: string
  accountId: string
  accountName: string
  accountHandle: string
  platformId: string
  platformName: string
  platformShort: string
  color: string
  status: 'planned' | 'draft_filled' | 'published' | 'archived'
  publishedUrl: string
  publishedAt: number
  views: number
  likes: number
  comments: number
  saves: number
  shares: number
  note: string
  updatedAt: number
}

export interface CollectionScheduleState {
  enabled: boolean
  dailyTime: string
  intervalMinutes: number
  lastRunAt: number
  lastStatus: 'never' | 'ok' | 'partial' | 'error'
  lastSummary: string
}

interface ResolvedPreviewPostItem {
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

interface ResolvedAccountDraft {
  platformId: string
  platformName: string
  platformShort: string
  color: string
  displayName: string
  handle: string
  avatarUrl: string
  avatarLocalPath?: string
  homeUrl: string
  loginStatus: 'ready' | 'expired' | 'unknown'
  followers: number
  totalPosts: number
  totalViews: number
  totalInteractions: number
  notes: string
  previewPosts: ResolvedPreviewPostItem[]
  method: 'ego' | 'fetch' | 'heuristic'
  aiEnhanced: boolean
  warning?: string
}

interface MediaOverviewState {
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
  accounts: ChannelAccountRow[]
  bindings: WorkBindingRow[]
  posts: ChannelPostRow[]
  postsCountByAccount: Record<string, number>
  snapshotsByAccount: Record<string, AccountSnapshotRow[]>
  schedule: CollectionScheduleState
}

const EMPTY_OVERVIEW: MediaOverviewState = {
  summary: {
    accountCount: 0,
    platformCount: 0,
    totalFollowers: 0,
    netFollowersDelta: 0,
    publishedBindingsCount: 0,
    totalBoundWorksCount: 0,
    totalViews: 0,
    totalInteractions: 0,
  },
  accounts: [],
  bindings: [],
  posts: [],
  postsCountByAccount: {},
  snapshotsByAccount: {},
  schedule: {
    enabled: true,
    dailyTime: '09:00',
    intervalMinutes: 1440,
    lastRunAt: 0,
    lastStatus: 'never',
    lastSummary: '',
  },
}

const WORK_KIND_LABELS: Record<string, string> = {
  article: '文章',
  image_text: '图文',
  video: '视频',
  script: '视频',
  short_post: '短文',
  note: '短文',
}

const STATUS_LABELS: Record<string, string> = {
  published: '已发布',
  draft_filled: '已填草稿箱',
  planned: '计划发布',
  archived: '已归档',
}

const LOGIN_LABELS: Record<string, string> = {
  ready: '已登录',
  expired: '登录已过期',
  unknown: '待校验',
}

const METHOD_LABELS: Record<string, string> = {
  ego: '浏览器态识别',
  fetch: '公开页解析',
  heuristic: '链接智能推断',
}

const VISUAL_FIRST_PLATFORMS = new Set(['douyin', 'xiaohongshu', 'bilibili_article', 'youtube'])
const PORTRAIT_COVER_PLATFORMS = new Set(['douyin', 'xiaohongshu'])
const LANDSCAPE_COVER_PLATFORMS = new Set(['bilibili_article', 'youtube', 'wechat_mp'])

function getCoverAspectKind(platformId?: string): 'portrait' | 'landscape' {
  if (platformId && PORTRAIT_COVER_PLATFORMS.has(platformId)) return 'portrait'
  if (platformId && LANDSCAPE_COVER_PLATFORMS.has(platformId)) return 'landscape'
  return 'landscape'
}

function getDefaultPostsViewMode(platformId?: string): 'list' | 'masonry' {
  return platformId && VISUAL_FIRST_PLATFORMS.has(platformId) ? 'masonry' : 'list'
}

function getPrimaryPostStat(post: ChannelPostRow): { kind: 'views' | 'likes' | 'comments'; value: number } | null {
  if (post.views > 0) return { kind: 'views', value: post.views }
  if (post.likes > 0) return { kind: 'likes', value: post.likes }
  if (post.comments > 0) return { kind: 'comments', value: post.comments }
  return null
}

function fmtCompact(n: number): string {
  const num = Number(n) || 0
  if (Math.abs(num) >= 100_000_000) return `${(num / 100_000_000).toFixed(2).replace(/\.?0+$/, '')}亿`
  if (Math.abs(num) >= 10_000) return `${(num / 10_000).toFixed(1).replace(/\.0$/, '')}万`
  return num.toLocaleString('zh-CN')
}

function fmtRelativeTime(ms?: number): string {
  if (!ms) return '尚未执行'
  const diff = Math.max(0, Date.now() - ms)
  if (diff < 60_000) return '刚刚'
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} 分钟前`
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)} 小时前`
  return `${Math.floor(diff / 86_400_000)} 天前`
}

function fmtPostDate(post: ChannelPostRow): string {
  if (post.publishedLabel) return post.publishedLabel
  if (post.publishedAt > 0) {
    const d = new Date(post.publishedAt)
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  }
  if (post.firstSeenAt > 0) return `收录于 ${fmtRelativeTime(post.firstSeenAt)}`
  return ''
}

function isSafeHttpUrl(url?: string): boolean {
  return Boolean(url && /^https?:\/\//i.test(url.trim()))
}

function looksLikeResolvableUrl(raw: string): boolean {
  const s = raw.trim()
  if (!s) return false
  if (/https?:\/\/[^\s]+\.[^\s]+/i.test(s)) return true
  return /^[a-z0-9-]+(?:\.[a-z0-9-]+)+\/\S+/i.test(s)
}

function emitLocalMediaChanged() {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('susie-media-changed'))
  }
}

const AVATAR_COVER_RE = /(?:avatar|\/face\/|head_img|round_head_img|noface|user_avatar|user-avatar|profile_images|v2-[a-z0-9]+_(?:xl|xs|is)\.)/i
const SITE_FAVICON_RE = /(?:\/favicon(?:-[a-z0-9x]+)?(?:\.[a-z0-9]+)?$|\/favicon\.ico$|apple-touch-icon)/i

function normalizeHttpImgUrl(url?: string): string {
  const s = String(url || '').trim()
  if (!s) return ''
  if (s.startsWith('//')) return `https:${s}`
  return /^https?:\/\//i.test(s) ? s : ''
}

function isSiteFaviconUrl(url?: string): boolean {
  const s = String(url || '').trim()
  if (!s) return false
  const withProto = s.startsWith('//') ? `https:${s}` : s
  let target = withProto
  try {
    target = new URL(withProto).pathname
  } catch {
    target = withProto.split(/[?#]/)[0]
  }
  return SITE_FAVICON_RE.test(target)
}

function normalizeImageComparisonKey(url?: string): string {
  const norm = normalizeHttpImgUrl(url)
  if (!norm) return ''
  try {
    const u = new URL(norm)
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
    return norm.toLowerCase()
  }
}

function isValidPostCover(coverUrl?: string, accountAvatarUrl?: string): boolean {
  const normCover = normalizeHttpImgUrl(coverUrl)
  if (!normCover) return false
  if (isSiteFaviconUrl(normCover)) return false
  if (AVATAR_COVER_RE.test(normCover)) return false
  const normAvatar = normalizeHttpImgUrl(accountAvatarUrl)
  if (normAvatar && !isSiteFaviconUrl(normAvatar)) {
    if (normCover === normAvatar) return false
    const k1 = normalizeImageComparisonKey(normCover)
    const k2 = normalizeImageComparisonKey(normAvatar)
    if (k1 && k2 && k1 === k2) return false
  }
  return true
}

function isDarkBrandColor(hex?: string): boolean {
  const m = String(hex || '').trim().match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i)
  if (!m) return false
  const h = m[1].length === 3 ? m[1].split('').map(c => c + c).join('') : m[1]
  const r = parseInt(h.slice(0, 2), 16)
  const g = parseInt(h.slice(2, 4), 16)
  const b = parseInt(h.slice(4, 6), 16)
  return (0.299 * r + 0.587 * g + 0.114 * b) < 72
}

function platToneProps(color?: string, extraClass = '') {
  const c = color || '#8a6a4a'
  const darkBrand = isDarkBrandColor(c)
  return {
    className: `${extraClass}${darkBrand ? ' is-dark-brand' : ''}`.trim(),
    style: { '--plat-color-light': c } as React.CSSProperties,
  }
}

function AccountAvatar({
  avatarLocalPath,
  avatarUrl,
  label,
  color,
  size = 'md',
}: {
  avatarLocalPath?: string
  avatarUrl?: string
  label: string
  color: string
  size?: 'sm' | 'md' | 'lg'
}) {
  const candidates = useMemo(() => {
    const out: string[] = []
    if (avatarUrl && isSiteFaviconUrl(avatarUrl)) return out
    if (avatarLocalPath && String(avatarLocalPath).trim()) {
      const localSrc = buildLocalPreviewUrl(avatarLocalPath)
      if (localSrc) out.push(localSrc)
    }
    const remoteSrc = normalizeHttpImgUrl(avatarUrl)
    if (remoteSrc && !isSiteFaviconUrl(remoteSrc)) out.push(remoteSrc)
    return out
  }, [avatarLocalPath, avatarUrl])

  const [srcIdx, setSrcIdx] = useState(0)
  useEffect(() => { setSrcIdx(0) }, [avatarLocalPath, avatarUrl])

  const activeSrc = srcIdx < candidates.length ? candidates[srcIdx] : ''
  const isRemote = activeSrc.startsWith('http://') || activeSrc.startsWith('https://')

  const tone = platToneProps(color, `nf-data-plat-avatar is-${size}`)
  return (
    <span
      className={tone.className}
      style={tone.style}
    >
      {activeSrc ? (
        <img
          src={activeSrc}
          alt={label}
          referrerPolicy={isRemote ? 'no-referrer' : undefined}
          onError={() => setSrcIdx(i => i + 1)}
        />
      ) : (
        <span>{(label || '号').slice(0, size === 'sm' ? 1 : 3)}</span>
      )}
    </span>
  )
}

function PostCoverThumb({
  url,
  title,
  variant = 'card',
  aspectKind,
  stat,
  placeholderFallback = false,
  platformShort,
  onBroken,
}: {
  url?: string
  title: string
  variant?: 'card' | 'row' | 'grid'
  aspectKind?: 'portrait' | 'landscape'
  stat?: { kind: 'views' | 'likes' | 'comments'; value: number } | null
  placeholderFallback?: boolean
  platformShort?: string
  onBroken?: () => void
}) {
  const [failed, setFailed] = useState(false)
  const normUrl = normalizeHttpImgUrl(url)
  useEffect(() => { setFailed(false) }, [normUrl])

  const hasValidImg = Boolean(normUrl && !failed)
  if (!hasValidImg && !placeholderFallback) return null

  const statPill = stat ? (
    <span
      className="nf-data-cover-stat-pill"
      title={stat.kind === 'views' ? '播放 / 阅读' : stat.kind === 'likes' ? '点赞' : '评论'}
    >
      {stat.kind === 'views' ? (
        <Play size={10} className="nf-data-cover-stat-ico" aria-hidden="true" />
      ) : stat.kind === 'likes' ? (
        <Heart size={10} className="nf-data-cover-stat-ico" aria-hidden="true" />
      ) : (
        <MessageSquare size={10} className="nf-data-cover-stat-ico" aria-hidden="true" />
      )}
      <span>{fmtCompact(stat.value)}</span>
    </span>
  ) : null

  if (variant === 'row') {
    if (!hasValidImg) return null
    return (
      <div className="nf-data-post-row-thumb">
        <img
          src={normUrl}
          alt={title}
          loading="lazy"
          referrerPolicy="no-referrer"
          onError={() => {
            setFailed(true)
            onBroken?.()
          }}
        />
      </div>
    )
  }

  const aspectCls = aspectKind === 'portrait' ? ' is-portrait' : aspectKind === 'landscape' ? ' is-landscape' : ''
  const baseCls = variant === 'grid' ? 'nf-data-cover-media' : 'nf-data-post-cover'

  return (
    <div className={`${baseCls}${aspectCls}${hasValidImg ? '' : ' is-fallback'}`}>
      {hasValidImg ? (
        <img
          src={normUrl}
          alt={title}
          loading="lazy"
          referrerPolicy="no-referrer"
          onError={() => {
            setFailed(true)
            onBroken?.()
          }}
        />
      ) : (
        <div className="nf-data-cover-placeholder" aria-hidden="true">
          <span>{(platformShort || title || '作').slice(0, 2)}</span>
        </div>
      )}
      {statPill}
    </div>
  )
}

function AccountSparkline({
  snapshots,
  currentFollowers,
  color,
}: {
  snapshots: AccountSnapshotRow[]
  currentFollowers: number
  color: string
}) {
  const pts = useMemo(() => {
    const vals = (snapshots || []).map(s => Number(s.followers) || 0)
    if (vals.length === 0) return [currentFollowers, currentFollowers]
    if (vals.length === 1) return [vals[0], currentFollowers]
    return vals.slice(-14)
  }, [snapshots, currentFollowers])

  const width = 84
  const height = 26
  const min = Math.min(...pts)
  const max = Math.max(...pts)
  const span = max - min

  const coords = pts.map((v, idx) => {
    const x = pts.length <= 1 ? width : (idx / (pts.length - 1)) * width
    const y = span === 0 ? height * 0.55 : height - 3 - ((v - min) / span) * (height - 6)
    return { x, y }
  })

  const pathD = coords
    .map((c, idx) => `${idx === 0 ? 'M' : 'L'}${c.x.toFixed(1)},${c.y.toFixed(1)}`)
    .join(' ')
  const last = coords[coords.length - 1]
  const tone = platToneProps(color || 'var(--point)', 'nf-data-spark-svg')

  return (
    <svg className={tone.className} style={tone.style} viewBox={`0 0 ${width} ${height}`} aria-hidden="true">
      <path
        d={pathD}
        fill="none"
        stroke="var(--plat-color, var(--point))"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
        opacity="0.86"
      />
      {last && <circle cx={last.x} cy={last.y} r="2.6" fill="var(--plat-color, var(--point))" />}
    </svg>
  )
}

export interface DataWorkspaceViewProps {
  sidebarOpen?: boolean
  sidebarWidth?: number
  onToggleSidebar?: () => void
}

export function DataWorkspaceView({
  sidebarOpen = true,
  sidebarWidth = 240,
  onToggleSidebar,
}: DataWorkspaceViewProps) {
  const isConnected = useWorkbenchSelector(() => Boolean(noe.connected))
  const allWorks = useWorkbenchSelector(() =>
    Array.isArray(noe.allWorks) && noe.allWorks.length ? noe.allWorks : (noe.rows || []),
  )

  const [rangeDays, setRangeDays] = useState<7 | 30>(30)
  const [overview, setOverview] = useState<MediaOverviewState>(EMPTY_OVERVIEW)
  const [loading, setLoading] = useState(false)
  const [syncing, setSyncing] = useState(false)
  const [syncingAcctId, setSyncingAcctId] = useState('')
  const [openingAcctId, setOpeningAcctId] = useState('')
  const [degraded, setDegraded] = useState('')

  // Sidebar & workspace navigation state
  const [sideQuery, setSideQuery] = useState('')
  const [selectedAccountId, setSelectedAccountId] = useState('')
  const [accountPosts, setAccountPosts] = useState<ChannelPostRow[]>([])
  const [loadingAccountPosts, setLoadingAccountPosts] = useState(false)
  const [workspaceTab, setWorkspaceTab] = useState<'posts' | 'bindings'>('posts')
  const [overviewStreamTab, setOverviewStreamTab] = useState<'posts' | 'bindings'>('posts')
  const [viewModeByScope, setViewModeByScope] = useState<Record<string, 'list' | 'masonry'>>({})

  // Filters
  const [postQuery, setPostQuery] = useState('')
  const [statusFilter, setStatusFilter] = useState<'all' | 'published' | 'draft_filled' | 'planned'>('all')
  const [platformFilter, setPlatformFilter] = useState('all')
  const [searchQuery, setSearchQuery] = useState('')

  // Schedule config modal
  const [scheduleModalOpen, setScheduleModalOpen] = useState(false)
  const [schedDraft, setSchedDraft] = useState({
    enabled: true,
    dailyTime: '09:00',
    intervalMinutes: 1440,
  })
  const [savingSchedule, setSavingSchedule] = useState(false)

  // Modal A: Ultra-Minimal Single-Link Add Account Modal
  const [addModalOpen, setAddModalOpen] = useState(false)
  const [urlInput, setUrlInput] = useState('')
  const [resolvingUrl, setResolvingUrl] = useState(false)
  const [resolveError, setResolveError] = useState('')
  const [resolvedDraft, setResolvedDraft] = useState<ResolvedAccountDraft | null>(null)
  const [editingResolvedName, setEditingResolvedName] = useState(false)
  const [showManualFallback, setShowManualFallback] = useState(false)
  const [savingAccount, setSavingAccount] = useState(false)
  const resolveDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const resolveSeqRef = useRef(0)

  // Modal B: Clean Edit / Manual Account Form State
  const [editModalOpen, setEditModalOpen] = useState(false)
  const [acctForm, setAcctForm] = useState({
    id: '',
    platformId: 'xiaohongshu',
    displayName: '',
    handle: '',
    homeUrl: '',
    followers: '0',
    totalPosts: '0',
    totalViews: '0',
    totalInteractions: '0',
    loginStatus: 'unknown' as 'ready' | 'expired' | 'unknown',
    notes: '',
  })

  // Modal C: Work Binding Create / Quick-Edit Modal
  const [bindingModalOpen, setBindingModalOpen] = useState(false)
  const [savingBinding, setSavingBinding] = useState(false)
  const [bindForm, setBindForm] = useState({
    id: '',
    workId: '',
    spaceId: '',
    workTitle: '',
    workKind: 'article',
    accountId: '',
    platformId: 'xiaohongshu',
    status: 'published' as 'planned' | 'draft_filled' | 'published' | 'archived',
    publishedUrl: '',
    views: '0',
    likes: '0',
    comments: '0',
    saves: '0',
    shares: '0',
    note: '',
  })

  const refresh = useCallback(async (daysArg?: number) => {
    const targetDays = daysArg ?? rangeDays
    if (!noe.connected) {
      setDegraded('当前尚未连接到 Hearth 内核，连接恢复后将自动同步渠道与分发数据。')
      return
    }
    setLoading(true)
    try {
      const res = await noe.request('media.overview', { days: targetDays })
      if (res && typeof res === 'object') {
        setOverview({
          summary: { ...EMPTY_OVERVIEW.summary, ...(res.summary || {}) },
          accounts: Array.isArray(res.accounts) ? res.accounts : [],
          bindings: Array.isArray(res.bindings) ? res.bindings : [],
          posts: Array.isArray(res.posts) ? res.posts : [],
          postsCountByAccount:
            res.postsCountByAccount && typeof res.postsCountByAccount === 'object' ? res.postsCountByAccount : {},
          snapshotsByAccount:
            res.snapshotsByAccount && typeof res.snapshotsByAccount === 'object' ? res.snapshotsByAccount : {},
          schedule: { ...EMPTY_OVERVIEW.schedule, ...(res.schedule || {}) },
        })
      }
      setDegraded('')
    } catch (e: any) {
      setDegraded(e?.message || '读取渠道与作品数据暂不可用。')
    } finally {
      setLoading(false)
    }
  }, [rangeDays])

  const loadSelectedAccountPosts = useCallback(async (acctId: string) => {
    if (!acctId || !noe.connected) {
      setAccountPosts([])
      return
    }
    setLoadingAccountPosts(true)
    try {
      const list = await noe.request('media.posts.list', { accountId: acctId, limit: 200 })
      setAccountPosts(Array.isArray(list) ? list : [])
    } catch {
      setAccountPosts([])
    } finally {
      setLoadingAccountPosts(false)
    }
  }, [])

  useEffect(() => {
    void refresh(rangeDays)
  }, [isConnected, rangeDays, refresh])

  useEffect(() => {
    if (selectedAccountId) {
      void loadSelectedAccountPosts(selectedAccountId)
    } else {
      setAccountPosts([])
    }
  }, [selectedAccountId, isConnected, loadSelectedAccountPosts])

  useEffect(() => {
    const onWinChanged = () => {
      void refresh()
      if (selectedAccountId) void loadSelectedAccountPosts(selectedAccountId)
    }
    window.addEventListener('susie-media-changed', onWinChanged)
    const offRpc = isConnected
      ? noe.on('media/changed', () => {
          void refresh()
          if (selectedAccountId) void loadSelectedAccountPosts(selectedAccountId)
        })
      : () => {}
    return () => {
      window.removeEventListener('susie-media-changed', onWinChanged)
      try { offRpc?.() } catch {}
    }
  }, [isConnected, refresh, selectedAccountId, loadSelectedAccountPosts])

  useEffect(() => {
    return () => {
      if (resolveDebounceRef.current) clearTimeout(resolveDebounceRef.current)
    }
  }, [])

  // Clear selection if selected account was removed
  useEffect(() => {
    if (selectedAccountId && overview.accounts.length > 0 && !overview.accounts.some(a => a.id === selectedAccountId)) {
      setSelectedAccountId('')
    }
  }, [selectedAccountId, overview.accounts])

  // ── Actions ───────────────────────────────────────────────────────────────

  const handleRunSync = async (accountId?: string) => {
    if (!noe.connected) { toast('Hearth 未连接'); return }
    if (accountId) setSyncingAcctId(accountId)
    else setSyncing(true)
    try {
      const res = await noe.request('media.sync.runNow', accountId ? { accountId } : {})
      toast(res?.summary || '已完成渠道首屏安全同步')
      await refresh()
      if (selectedAccountId) await loadSelectedAccountPosts(selectedAccountId)
      emitLocalMediaChanged()
    } catch (e: any) {
      toast(e?.message || '自动搜集执行失败')
    } finally {
      setSyncing(false)
      setSyncingAcctId('')
    }
  }

  const openScheduleModal = () => {
    setSchedDraft({
      enabled: overview.schedule.enabled !== false,
      dailyTime: overview.schedule.dailyTime || '09:00',
      intervalMinutes: Number(overview.schedule.intervalMinutes) || 1440,
    })
    setScheduleModalOpen(true)
  }

  const handleSaveSchedule = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!noe.connected) { toast('Hearth 未连接'); return }
    setSavingSchedule(true)
    try {
      await noe.request('media.sync.configure', {
        enabled: schedDraft.enabled,
        dailyTime: schedDraft.dailyTime,
        intervalMinutes: Number(schedDraft.intervalMinutes) || 1440,
      })
      toast(schedDraft.enabled ? `已开启每日 ${schedDraft.dailyTime} 自动搜集` : '已暂停定时自动搜集')
      setScheduleModalOpen(false)
      await refresh()
    } catch (err: any) {
      toast(err?.message || '保存定时设置失败')
    } finally {
      setSavingSchedule(false)
    }
  }

  // Ultra-minimal Single-Link Add Account flow
  const openAddModal = () => {
    if (resolveDebounceRef.current) clearTimeout(resolveDebounceRef.current)
    resolveSeqRef.current++
    setUrlInput('')
    setResolvingUrl(false)
    setResolveError('')
    setResolvedDraft(null)
    setEditingResolvedName(false)
    setShowManualFallback(false)
    setAcctForm({
      id: '',
      platformId: 'xiaohongshu',
      displayName: '',
      handle: '',
      homeUrl: '',
      followers: '0',
      totalPosts: '0',
      totalViews: '0',
      totalInteractions: '0',
      loginStatus: 'unknown',
      notes: '',
    })
    setAddModalOpen(true)
  }

  const triggerResolveUrl = useCallback(async (rawUrl: string) => {
    const clean = rawUrl.trim()
    if (!clean) {
      setResolveError('请先粘贴账号主页或作品链接')
      return
    }
    if (!noe.connected) {
      setResolveError('当前未连接到 Hearth 内核，请稍后重试')
      return
    }
    const seq = ++resolveSeqRef.current
    setResolvingUrl(true)
    setResolveError('')
    setEditingResolvedName(false)
    try {
      const res = await noe.request('media.account.resolveUrl', { url: clean })
      if (seq !== resolveSeqRef.current) return
      if (res?.ok && res?.resolved) {
        setResolvedDraft(res.resolved as ResolvedAccountDraft)
      } else {
        setResolveError('未能识别该链接，请检查链接格式或使用手动登记')
      }
    } catch (err: any) {
      if (seq !== resolveSeqRef.current) return
      setResolveError(err?.message || '识别链接失败，请检查链接是否正确')
      setResolvedDraft(null)
    } finally {
      if (seq === resolveSeqRef.current) setResolvingUrl(false)
    }
  }, [])

  const scheduleAutoResolve = (nextVal: string) => {
    if (resolveDebounceRef.current) clearTimeout(resolveDebounceRef.current)
    if (!looksLikeResolvableUrl(nextVal)) return
    resolveDebounceRef.current = setTimeout(() => {
      void triggerResolveUrl(nextVal)
    }, 420)
  }

  const handleConfirmAddResolved = async () => {
    if (!resolvedDraft) return
    if (!noe.connected) { toast('Hearth 未连接'); return }
    const cleanName = resolvedDraft.displayName.trim() || resolvedDraft.handle.trim() || `${resolvedDraft.platformName}账号`
    setSavingAccount(true)
    try {
      const saved = await noe.request('media.account.save', {
        platformId: resolvedDraft.platformId,
        displayName: cleanName,
        handle: resolvedDraft.handle.trim().replace(/^@+/, ''),
        avatarUrl: resolvedDraft.avatarUrl || '',
        avatarLocalPath: resolvedDraft.avatarLocalPath || '',
        homeUrl: resolvedDraft.homeUrl || urlInput.trim(),
        followers: Math.max(0, Number(resolvedDraft.followers) || 0),
        totalPosts: Math.max(0, Number(resolvedDraft.totalPosts) || 0),
        totalViews: Math.max(0, Number(resolvedDraft.totalViews) || 0),
        totalInteractions: Math.max(0, Number(resolvedDraft.totalInteractions) || 0),
        loginStatus: resolvedDraft.loginStatus || 'unknown',
        notes: resolvedDraft.notes || '',
      })

      let savedPostCount = 0
      if (saved?.id && Array.isArray(resolvedDraft.previewPosts) && resolvedDraft.previewPosts.length > 0) {
        const batchRes = await noe
          .request('media.posts.saveBatch', {
            accountId: saved.id,
            platformId: saved.platformId || resolvedDraft.platformId,
            posts: resolvedDraft.previewPosts,
          })
          .catch(() => null)
        savedPostCount = Number(batchRes?.count || 0)
      }

      toast(
        savedPostCount > 0
          ? `已添加「${cleanName}」，并收录首屏 ${savedPostCount} 篇公开作品`
          : `已添加渠道账号「${cleanName}」`,
      )
      setAddModalOpen(false)
      await refresh()
      if (saved?.id) {
        setSelectedAccountId(saved.id)
        setWorkspaceTab('posts')
        await loadSelectedAccountPosts(saved.id)
      }
      emitLocalMediaChanged()
    } catch (err: any) {
      toast(err?.message || '添加渠道账号失败')
    } finally {
      setSavingAccount(false)
    }
  }

  const handleSaveManualAccount = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!noe.connected) { toast('Hearth 未连接'); return }
    const cleanName = acctForm.displayName.trim() || acctForm.handle.trim()
    if (!cleanName) {
      toast('请填写账号名称')
      return
    }
    setSavingAccount(true)
    try {
      const saved = await noe.request('media.account.save', {
        ...(acctForm.id ? { id: acctForm.id } : {}),
        platformId: acctForm.platformId,
        displayName: cleanName,
        handle: acctForm.handle.trim().replace(/^@+/, ''),
        homeUrl: acctForm.homeUrl.trim(),
        followers: Math.max(0, Number(acctForm.followers) || 0),
        totalPosts: Math.max(0, Number(acctForm.totalPosts) || 0),
        totalViews: Math.max(0, Number(acctForm.totalViews) || 0),
        totalInteractions: Math.max(0, Number(acctForm.totalInteractions) || 0),
        loginStatus: acctForm.loginStatus,
        notes: acctForm.notes.trim(),
      })
      toast(acctForm.id ? '渠道账号已更新' : `已添加渠道账号「${cleanName}」`)
      setAddModalOpen(false)
      setEditModalOpen(false)
      await refresh()
      if (!acctForm.id && saved?.id) {
        setSelectedAccountId(saved.id)
      }
      emitLocalMediaChanged()
    } catch (err: any) {
      toast(err?.message || '保存账号失败')
    } finally {
      setSavingAccount(false)
    }
  }

  const openEditAccountModal = (acct: ChannelAccountRow) => {
    setAcctForm({
      id: acct.id,
      platformId: acct.platformId,
      displayName: acct.displayName,
      handle: acct.handle || '',
      homeUrl: acct.homeUrl || '',
      followers: String(acct.followers || 0),
      totalPosts: String(acct.totalPosts || 0),
      totalViews: String(acct.totalViews || 0),
      totalInteractions: String(acct.totalInteractions || 0),
      loginStatus: acct.loginStatus || 'unknown',
      notes: acct.notes || '',
    })
    setEditModalOpen(true)
  }

  const handleDeleteAccount = async (acct: ChannelAccountRow) => {
    const ok = await dialog(
      `移除渠道账号「${acct.displayName}」？`,
      '移除后将清空该账号的趋势快照与线上作品缓存；已关联的历史作品发布去向与本地 Markdown 文稿不受任何影响。',
      '确认移除',
    )
    if (!ok) return
    try {
      await noe.request('media.account.remove', { id: acct.id })
      if (selectedAccountId === acct.id) setSelectedAccountId('')
      toast('已移除渠道账号')
      await refresh()
      emitLocalMediaChanged()
    } catch (err: any) {
      toast(err?.message || '移除账号失败')
    }
  }

  const handleOpenCreatorCenter = async (acct: ChannelAccountRow) => {
    if (!noe.connected) { toast('Hearth 未连接'); return }
    setOpeningAcctId(acct.id)
    try {
      await noe.request('publish.openPlatform', { platformId: acct.platformId })
      toast(`已打开 ${acct.platformName} 创作者后台`)
    } catch (err: any) {
      if (isSafeHttpUrl(acct.homeUrl)) {
        window.open(acct.homeUrl, '_blank', 'noopener,noreferrer')
      } else {
        toast(err?.message || `打开 ${acct.platformName} 失败`)
      }
    } finally {
      setOpeningAcctId('')
    }
  }

  const handleOpenMatchedWork = (workId: string, spaceId: string, title: string) => {
    if (!workId) return
    window.dispatchEvent(
      new CustomEvent('susie-open-work-preview', {
        detail: {
          spaceId: spaceId || noe.space?.id || '',
          workId,
          title: title || '未命名作品',
        },
      }),
    )
  }

  const openCreateBindingModal = () => {
    const firstWork = allWorks[0]
    const defaultAcct = overview.accounts.find(a => a.id === selectedAccountId) || overview.accounts[0] || null
    setBindForm({
      id: '',
      workId: firstWork?.id || '',
      spaceId: firstWork?.spaceId || noe.space?.id || '',
      workTitle: firstWork?.title || '',
      workKind: firstWork?.kind || 'article',
      accountId: defaultAcct?.id || '',
      platformId: defaultAcct?.platformId || 'xiaohongshu',
      status: 'published',
      publishedUrl: '',
      views: '0',
      likes: '0',
      comments: '0',
      saves: '0',
      shares: '0',
      note: '',
    })
    setBindingModalOpen(true)
  }

  const openEditBindingModal = (b: WorkBindingRow) => {
    setBindForm({
      id: b.id,
      workId: b.workId,
      spaceId: b.spaceId || '',
      workTitle: b.workTitle || '',
      workKind: b.workKind || 'article',
      accountId: b.accountId || '',
      platformId: b.platformId || 'xiaohongshu',
      status: b.status || 'planned',
      publishedUrl: b.publishedUrl || '',
      views: String(b.views || 0),
      likes: String(b.likes || 0),
      comments: String(b.comments || 0),
      saves: String(b.saves || 0),
      shares: String(b.shares || 0),
      note: b.note || '',
    })
    setBindingModalOpen(true)
  }

  const handleSaveBinding = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!noe.connected) { toast('Hearth 未连接'); return }
    if (!bindForm.workId.trim()) {
      toast('请选择关联作品')
      return
    }
    setSavingBinding(true)
    try {
      const pickedAcct = overview.accounts.find(a => a.id === bindForm.accountId)
      await noe.request('media.binding.save', {
        ...(bindForm.id ? { id: bindForm.id } : {}),
        workId: bindForm.workId.trim(),
        spaceId: bindForm.spaceId,
        workTitle: bindForm.workTitle.trim(),
        workKind: bindForm.workKind,
        accountId: bindForm.accountId,
        platformId: pickedAcct ? pickedAcct.platformId : bindForm.platformId,
        status: bindForm.status,
        publishedUrl: bindForm.publishedUrl.trim(),
        views: Math.max(0, Number(bindForm.views) || 0),
        likes: Math.max(0, Number(bindForm.likes) || 0),
        comments: Math.max(0, Number(bindForm.comments) || 0),
        saves: Math.max(0, Number(bindForm.saves) || 0),
        shares: Math.max(0, Number(bindForm.shares) || 0),
        note: bindForm.note.trim(),
      })
      toast(bindForm.id ? '已更新作品分发表现' : '已登记作品发布去向')
      setBindingModalOpen(false)
      await refresh()
      emitLocalMediaChanged()
    } catch (err: any) {
      toast(err?.message || '保存去向记录失败')
    } finally {
      setSavingBinding(false)
    }
  }

  const handleDeleteBinding = async (b: WorkBindingRow) => {
    const ok = await dialog(
      '删除这条发布去向记录？',
      `将从数据账本移除《${b.workTitle || b.workId}》在 ${b.platformShort} 的去向记录，原本地文稿不受任何影响。`,
      '删除记录',
    )
    if (!ok) return
    try {
      await noe.request('media.binding.remove', { id: b.id })
      toast('已移除发布去向记录')
      await refresh()
      emitLocalMediaChanged()
    } catch (err: any) {
      toast(err?.message || '删除失败')
    }
  }

  // ── Derived Collections ───────────────────────────────────────────────────

  const selectedAccount = useMemo(
    () => overview.accounts.find(a => a.id === selectedAccountId) || null,
    [overview.accounts, selectedAccountId],
  )

  const viewScopeKey = selectedAccount ? selectedAccount.id : '__overview__'
  const defaultPostsViewMode = getDefaultPostsViewMode(selectedAccount?.platformId)
  const postsViewMode = viewModeByScope[viewScopeKey] ?? defaultPostsViewMode
  const setPostsViewMode = useCallback(
    (nextMode: 'list' | 'masonry') => {
      setViewModeByScope(prev => ({ ...prev, [viewScopeKey]: nextMode }))
    },
    [viewScopeKey],
  )
  const isVisualAccountGrid = Boolean(
    selectedAccount && VISUAL_FIRST_PLATFORMS.has(selectedAccount.platformId),
  )

  const filteredSidebarAccounts = useMemo(() => {
    const q = sideQuery.trim().toLowerCase()
    if (!q) return overview.accounts
    return overview.accounts.filter(a =>
      `${a.displayName} ${a.handle} ${a.platformName} ${a.platformShort}`.toLowerCase().includes(q),
    )
  }, [overview.accounts, sideQuery])

  const activePostsSource = selectedAccount ? accountPosts : overview.posts

  const filteredPosts = useMemo(() => {
    const q = postQuery.trim().toLowerCase()
    return activePostsSource.filter(p => {
      if (!selectedAccount && platformFilter !== 'all' && p.platformId !== platformFilter) return false
      if (!q) return true
      return `${p.title} ${p.excerpt} ${p.accountName} ${p.platformName}`.toLowerCase().includes(q)
    })
  }, [activePostsSource, selectedAccount, platformFilter, postQuery])

  const scopedBindings = useMemo(() => {
    return overview.bindings.filter(b => {
      if (b.status === 'archived') return false
      if (selectedAccountId && b.accountId !== selectedAccountId) return false
      return true
    })
  }, [overview.bindings, selectedAccountId])

  const statusCounts = useMemo(() => {
    return {
      all: scopedBindings.length,
      published: scopedBindings.filter(b => b.status === 'published').length,
      draft_filled: scopedBindings.filter(b => b.status === 'draft_filled').length,
      planned: scopedBindings.filter(b => b.status === 'planned').length,
    }
  }, [scopedBindings])

  const filteredBindings = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    return scopedBindings.filter(b => {
      if (!selectedAccountId && platformFilter !== 'all' && b.platformId !== platformFilter) return false
      if (statusFilter !== 'all' && b.status !== statusFilter) return false
      if (q) {
        const hay = `${b.workTitle} ${b.accountName} ${b.accountHandle} ${b.platformName} ${b.note}`.toLowerCase()
        if (!hay.includes(q)) return false
      }
      return true
    })
  }, [scopedBindings, selectedAccountId, platformFilter, statusFilter, searchQuery])

  const { summary, schedule } = overview
  const netDelta = summary.netFollowersDelta
  const totalOnlinePosts = useMemo(
    () => Object.values(overview.postsCountByAccount || {}).reduce((acc, n) => acc + (Number(n) || 0), 0),
    [overview.postsCountByAccount],
  )

  // ── Shared Sub-Renderers ──────────────────────────────────────────────────

  const renderPostsViewToggle = () => (
    <div className="nf-data-view-seg" role="group" aria-label="内容陈列墙视图模式">
      <button
        type="button"
        className={'nf-data-view-btn ' + (postsViewMode === 'list' ? 'is-active' : '')}
        aria-pressed={postsViewMode === 'list'}
        title="紧凑列表视图"
        onClick={() => setPostsViewMode('list')}
      >
        <List size={13} />
        <span>紧凑列表</span>
      </button>
      <button
        type="button"
        className={'nf-data-view-btn ' + (postsViewMode === 'masonry' ? 'is-active' : '')}
        aria-pressed={postsViewMode === 'masonry'}
        title="封面墙视图"
        onClick={() => setPostsViewMode('masonry')}
      >
        <LayoutGrid size={13} />
        <span>封面墙</span>
      </button>
    </div>
  )

  const renderPostsWall = (postsList: ChannelPostRow[], showAccountBadge: boolean) => {
    if (selectedAccount && loadingAccountPosts && postsList.length === 0) {
      if (postsViewMode === 'list') {
        return (
          <div className="nf-data-posts-list">
            {[0, 1, 2, 3].map(i => (
              <div key={i} className="nf-data-post-row is-skeleton">
                <div className="nf-data-post-row-main">
                  <div className="nf-data-skel-line is-w60" />
                  <div className="nf-data-skel-line is-w40" />
                </div>
              </div>
            ))}
          </div>
        )
      }
      if (isVisualAccountGrid) {
        const skelAspect = getCoverAspectKind(selectedAccount.platformId)
        return (
          <div className="nf-data-cover-grid">
            {[0, 1, 2, 3, 4, 5].map(i => (
              <div key={i} className="nf-data-cover-card is-skeleton">
                <div className={`nf-data-cover-media is-${skelAspect} nf-data-skel-cover`} />
                <div className="nf-data-cover-card-body">
                  <div className="nf-data-skel-line is-w90" />
                  <div className="nf-data-skel-line is-w60" />
                </div>
              </div>
            ))}
          </div>
        )
      }
      return (
        <MasonryWall className="nf-data-posts-masonry" gap={12} minColWidth={220}>
          {[0, 1, 2, 3].map(i => (
            <div key={i} className="nf-data-post-card is-skeleton">
              <div className="nf-data-skel-line is-w60" />
              <div className="nf-data-skel-line is-w90" />
              <div className="nf-data-skel-line is-w40" />
            </div>
          ))}
        </MasonryWall>
      )
    }

    if (postsList.length === 0) {
      return (
        <div className="nf-data-table-empty">
          <Sparkles size={22} opacity={0.45} />
          <span>
            {selectedAccount
              ? '还没有收录到该账号的线上公开作品。点击「同步此账号」只读读取主页首屏，零风控自动沉淀到本地陈列墙。'
              : '暂无已收录的线上作品。粘贴任一主页链接或公众号文章链接添加账号，或点击「立即搜集」即可自动沉淀首屏作品。'}
          </span>
          {selectedAccount && (
            <button
              type="button"
              className="nf-data-btn is-sm"
              disabled={syncingAcctId === selectedAccount.id || syncing}
              onClick={() => handleRunSync(selectedAccount.id)}
            >
              <RefreshCw size={12.5} className={syncingAcctId === selectedAccount.id ? 'nf-data-spin' : ''} />
              <span>同步首屏公开作品</span>
            </button>
          )}
        </div>
      )
    }

    if (postsViewMode === 'list') {
      return (
        <div className="nf-data-posts-list">
          {postsList.map(post => {
            const dateText = fmtPostDate(post)
            const hasMetrics = post.views > 0 || post.likes > 0 || post.comments > 0
            const acctAvatar = post.accountAvatarUrl || selectedAccount?.avatarUrl || ''
            const hasCover = isValidPostCover(post.coverUrl, acctAvatar)
            const hasLink = isSafeHttpUrl(post.url)

            return (
              <article key={post.id} className={'nf-data-post-row' + (hasCover ? ' has-thumb' : '')}>
                {hasCover && <PostCoverThumb url={post.coverUrl} title={post.title} variant="row" />}

                <div className="nf-data-post-row-main">
                  {hasLink ? (
                    <a
                      className="nf-data-post-row-title"
                      href={post.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      title={post.title}
                    >
                      <span className="nf-data-post-row-title-text">{post.title}</span>
                      <ArrowUpRight size={13} className="nf-data-post-row-ext" aria-hidden="true" />
                    </a>
                  ) : (
                    <div className="nf-data-post-row-title" title={post.title}>
                      <span className="nf-data-post-row-title-text">{post.title}</span>
                    </div>
                  )}

                  {(showAccountBadge || dateText) && (
                    <div className="nf-data-post-row-meta">
                      {showAccountBadge && (
                        <span {...platToneProps(post.color, 'nf-data-plat-tag')}>
                          {post.platformShort}
                          {post.accountName ? ` · ${post.accountName}` : ''}
                        </span>
                      )}
                      {dateText && <span className="nf-data-post-date">{dateText}</span>}
                    </div>
                  )}
                </div>

                {(hasMetrics || post.matchedWorkId) && (
                  <div className="nf-data-post-row-right">
                    {hasMetrics && (
                      <div className="nf-data-post-row-metrics">
                        {post.views > 0 && (
                          <span title="阅读 / 播放"><Eye size={12} />{fmtCompact(post.views)}</span>
                        )}
                        {post.likes > 0 && (
                          <span title="点赞"><Heart size={12} />{fmtCompact(post.likes)}</span>
                        )}
                        {post.comments > 0 && (
                          <span title="评论"><MessageSquare size={12} />{fmtCompact(post.comments)}</span>
                        )}
                      </div>
                    )}

                    {post.matchedWorkId && (
                      <button
                        type="button"
                        className="nf-data-matched-badge"
                        title="打开关联的本地作品原稿"
                        onClick={() =>
                          handleOpenMatchedWork(
                            post.matchedWorkId,
                            post.matchedSpaceId,
                            post.matchedWorkTitle || post.title,
                          )
                        }
                      >
                        <Link2 size={12} />
                        <span>本地原稿</span>
                        <ArrowUpRight size={11.5} />
                      </button>
                    )}
                  </div>
                )}
              </article>
            )
          })}
        </div>
      )
    }

    // High-Density Uniform Visual Cover Grid (5–6 crisp cards/row for douyin, xiaohongshu, bilibili_article, youtube)
    if (isVisualAccountGrid && selectedAccount) {
      const gridAspect = getCoverAspectKind(selectedAccount.platformId)
      return (
        <div className="nf-data-cover-grid">
          {postsList.map(post => {
            const acctAvatar = post.accountAvatarUrl || selectedAccount.avatarUrl || ''
            const hasCover = isValidPostCover(post.coverUrl, acctAvatar)
            const hasLink = isSafeHttpUrl(post.url)
            const primaryStat = getPrimaryPostStat(post)

            const cardBody = (
              <>
                <PostCoverThumb
                  url={hasCover ? post.coverUrl : ''}
                  title={post.title}
                  variant="grid"
                  aspectKind={gridAspect}
                  stat={primaryStat}
                  placeholderFallback
                  platformShort={post.platformShort || selectedAccount.platformShort}
                />
                <div className="nf-data-cover-card-body">
                  <div className="nf-data-cover-title" title={post.title}>
                    {post.title}
                  </div>
                </div>
              </>
            )

            return (
              <article key={post.id} className="nf-data-cover-card">
                {hasLink ? (
                  <a
                    className="nf-data-cover-card-link"
                    href={post.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    title={post.title}
                  >
                    {cardBody}
                  </a>
                ) : (
                  <div className="nf-data-cover-card-link" title={post.title}>
                    {cardBody}
                  </div>
                )}

                {post.matchedWorkId && (
                  <div className="nf-data-cover-card-foot">
                    <button
                      type="button"
                      className="nf-data-cover-matched-pill"
                      title="打开关联的本地作品原稿"
                      onClick={() =>
                        handleOpenMatchedWork(
                          post.matchedWorkId,
                          post.matchedSpaceId,
                          post.matchedWorkTitle || post.title,
                        )
                      }
                    >
                      <Link2 size={11} />
                      <span>本地原稿</span>
                    </button>
                  </div>
                )}
              </article>
            )
          })}
        </div>
      )
    }

    // Mixed-platform 全网总盘 or text-only accounts in 封面墙 mode: refined multi-column MasonryWall
    return (
      <MasonryWall className="nf-data-posts-masonry" gap={12} minColWidth={220}>
        {postsList.map(post => {
          const dateText = fmtPostDate(post)
          const hasMetrics = post.views > 0 || post.likes > 0 || post.comments > 0
          const acctAvatar = post.accountAvatarUrl || selectedAccount?.avatarUrl || ''
          const hasCover = isValidPostCover(post.coverUrl, acctAvatar)
          const hasLink = isSafeHttpUrl(post.url)
          const aspectKind = getCoverAspectKind(post.platformId)
          const primaryStat = hasCover ? getPrimaryPostStat(post) : null

          const cardInner = (
            <>
              {hasCover && (
                <PostCoverThumb
                  url={post.coverUrl}
                  title={post.title}
                  variant="card"
                  aspectKind={aspectKind}
                  stat={primaryStat}
                />
              )}

              <div className="nf-data-post-body">
                {(showAccountBadge || dateText) && (
                  <div className="nf-data-post-meta-top">
                    {showAccountBadge && (
                      <span {...platToneProps(post.color, 'nf-data-plat-tag')}>
                        {post.platformShort}
                        {post.accountName ? ` · ${post.accountName}` : ''}
                      </span>
                    )}
                    {dateText && <span className="nf-data-post-date">{dateText}</span>}
                  </div>
                )}

                <div className="nf-data-post-title" title={post.title}>
                  <span>{post.title}</span>
                </div>

                {!hasCover && post.excerpt && (
                  <p className="nf-data-post-excerpt">{post.excerpt}</p>
                )}

                {!hasCover && hasMetrics && (
                  <div className="nf-data-post-metrics">
                    {post.views > 0 && (
                      <span title="阅读 / 播放"><Eye size={11.5} />{fmtCompact(post.views)}</span>
                    )}
                    {post.likes > 0 && (
                      <span title="点赞"><Heart size={11.5} />{fmtCompact(post.likes)}</span>
                    )}
                    {post.comments > 0 && (
                      <span title="评论"><MessageSquare size={11.5} />{fmtCompact(post.comments)}</span>
                    )}
                  </div>
                )}
              </div>
            </>
          )

          return (
            <article key={post.id} className={'nf-data-post-card' + (hasCover ? '' : ' is-text-only')}>
              {hasLink ? (
                <a
                  className="nf-data-post-card-link"
                  href={post.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  title={post.title}
                >
                  {cardInner}
                </a>
              ) : (
                <div className="nf-data-post-card-link" title={post.title}>
                  {cardInner}
                </div>
              )}

              {post.matchedWorkId && (
                <div className="nf-data-post-foot">
                  <button
                    type="button"
                    className="nf-data-cover-matched-pill"
                    title="打开关联的本地作品原稿"
                    onClick={() =>
                      handleOpenMatchedWork(
                        post.matchedWorkId,
                        post.matchedSpaceId,
                        post.matchedWorkTitle || post.title,
                      )
                    }
                  >
                    <Link2 size={11} />
                    <span>本地原稿</span>
                  </button>
                </div>
              )}
            </article>
          )
        })}
      </MasonryWall>
    )
  }

  const renderBindingsSection = () => (
    <>
      <div className="nf-data-filter-bar">
        <div className="nf-data-tabs" role="tablist" aria-label="发布状态筛选">
          {([
            ['all', '全部', statusCounts.all],
            ['published', '已发布', statusCounts.published],
            ['draft_filled', '草稿箱', statusCounts.draft_filled],
            ['planned', '计划发布', statusCounts.planned],
          ] as const).map(([key, label, cnt]) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={statusFilter === key}
              className={'nf-data-tab ' + (statusFilter === key ? 'is-active' : '')}
              onClick={() => setStatusFilter(key)}
            >
              <span>{label}</span>
              <span className="nf-data-tab-cnt">{cnt}</span>
            </button>
          ))}
        </div>

        <div className="nf-data-filter-right">
          {!selectedAccount && (
            <select
              className="nf-data-select"
              aria-label="按平台筛选"
              value={platformFilter}
              onChange={e => setPlatformFilter(e.target.value)}
            >
              <option value="all">全部平台</option>
              {PUBLISH_PLATFORMS.map(p => (
                <option key={p.id} value={p.id}>{p.name}</option>
              ))}
            </select>
          )}

          <label className="nf-data-search">
            <Search size={13} />
            <input
              type="search"
              placeholder="搜索作品标题或备注…"
              value={searchQuery}
              onChange={e => setSearchQuery(e.target.value)}
            />
          </label>

          <button
            type="button"
            className="nf-data-btn is-sm"
            onClick={openCreateBindingModal}
          >
            <Plus size={13} />
            <span>登记去向</span>
          </button>
        </div>
      </div>

      <div className="nf-data-table-card">
        {filteredBindings.length === 0 ? (
          <div className="nf-data-table-empty">
            <BarChart3 size={22} opacity={0.45} />
            <span>
              {scopedBindings.length === 0
                ? '暂无作品去向绑定记录。你可以在作品库打开任一作品右侧「发布去向」绑定，或点击上方「登记去向」。'
                : '当前筛选条件下没有匹配的作品分发记录。'}
            </span>
          </div>
        ) : (
          <table className="nf-data-table">
            <thead>
              <tr>
                <th>作品标题</th>
                {!selectedAccount && <th>分发渠道与账号</th>}
                <th>状态</th>
                <th>线上链接</th>
                <th className="is-num">阅读 / 播放</th>
                <th className="is-num">点赞</th>
                <th className="is-num">评论</th>
                <th className="is-num">收藏</th>
                <th className="is-num">操作</th>
              </tr>
            </thead>
            <tbody>
              {filteredBindings.map(b => (
                <tr key={b.id}>
                  <td>
                    <button
                      type="button"
                      className="nf-data-work-link"
                      onClick={() => handleOpenMatchedWork(b.workId, b.spaceId, b.workTitle || b.workId)}
                      title="打开作品双栏详情预览"
                    >
                      <span className="nf-data-kind-tag">
                        {WORK_KIND_LABELS[b.workKind] || '文章'}
                      </span>
                      <span className="nf-data-work-title">
                        {b.workTitle || b.workId}
                      </span>
                    </button>
                  </td>
                  {!selectedAccount && (
                    <td>
                      <div className="nf-data-chan-cell">
                        <span {...platToneProps(b.color, 'nf-data-plat-tag')}>
                          {b.platformShort}
                        </span>
                        <span className="nf-data-chan-acct">
                          {b.accountName || (b.accountHandle ? `@${b.accountHandle}` : b.platformName)}
                        </span>
                      </div>
                    </td>
                  )}
                  <td>
                    <span className={`nf-data-status-pill is-${b.status}`}>
                      {STATUS_LABELS[b.status] || b.status}
                    </span>
                  </td>
                  <td>
                    {isSafeHttpUrl(b.publishedUrl) ? (
                      <a
                        className="nf-data-ext-url"
                        href={b.publishedUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        <span>线上链接</span>
                        <ExternalLink size={12} />
                      </a>
                    ) : (
                      <span className="nf-data-sec-hint">—</span>
                    )}
                  </td>
                  <td className="is-num">{fmtCompact(b.views)}</td>
                  <td className="is-num">{fmtCompact(b.likes)}</td>
                  <td className="is-num">{fmtCompact(b.comments)}</td>
                  <td className="is-num">{fmtCompact(b.saves)}</td>
                  <td className="is-num">
                    <div className="nf-data-row-acts">
                      <button
                        type="button"
                        className="nf-data-icon-btn"
                        title="编辑链接、状态与互动数据"
                        onClick={() => openEditBindingModal(b)}
                      >
                        <Pencil size={13.5} />
                      </button>
                      <button
                        type="button"
                        className="nf-data-icon-btn is-danger"
                        title="删除此条去向"
                        onClick={() => handleDeleteBinding(b)}
                      >
                        <Trash2 size={13.5} />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </>
  )

  return (
    <div className="nf-hub-layout nf-data-hub">
      {/* Unified 240px Collapsible Secondary Sidebar */}
      <AnimatedColumn
        open={sidebarOpen}
        width={sidebarWidth}
        side="left"
        className="nf-hub-nav"
        ariaLabel="渠道数据导航"
      >
        <SecondarySidebarShell
          title="数据"
          offline={!isConnected}
          primaryAction={{
            icon: Plus,
            title: '添加渠道账号',
            onClick: openAddModal,
          }}
          onToggleCollapse={onToggleSidebar}
          collapseTitle="收起侧边栏"
          search={{
            value: sideQuery,
            onChange: setSideQuery,
            placeholder: '搜索渠道账号…',
          }}
          footer={
            <button
              type="button"
              className="nf-data-side-sched-btn"
              title="配置定时自动搜集"
              onClick={openScheduleModal}
            >
              <span className={'nf-data-sched-dot ' + (schedule.enabled ? 'is-on' : '')} />
              <span className="nf-data-side-sched-text">
                {schedule.enabled ? `每日 ${schedule.dailyTime} 自动搜集` : '定时自动搜集已暂停'}
              </span>
              <Clock size={12.5} opacity={0.65} />
            </button>
          }
        >
          <div className="nf-hub-nav-list nf-data-side-list">
            {/* Top Item: 全网总盘 */}
            <button
              type="button"
              className={'nf-hub-nav-item nf-data-side-overview' + (!selectedAccountId ? ' active' : '')}
              onClick={() => setSelectedAccountId('')}
            >
              <span className="nf-data-side-overview-ico">
                <Globe size={15} />
              </span>
              <div className="nf-data-side-item-body">
                <span className="nf-data-side-item-title">全网总盘</span>
                <small className="nf-data-side-item-sub">
                  {summary.accountCount} 个账号 · {fmtCompact(summary.totalFollowers)} 粉丝
                </small>
              </div>
            </button>

            <div className="nf-data-side-sec-label">
              <span>渠道账号</span>
              <span className="nf-data-side-sec-cnt">{filteredSidebarAccounts.length}</span>
            </div>

            {filteredSidebarAccounts.length === 0 ? (
              <div className="nf-data-side-empty">
                {overview.accounts.length === 0 ? (
                  <>
                    <span>尚未添加渠道账号</span>
                    <button type="button" className="nf-data-side-add-link" onClick={openAddModal}>
                      + 粘贴链接一键添加
                    </button>
                  </>
                ) : (
                  <span>未找到匹配的渠道账号</span>
                )}
              </div>
            ) : (
              filteredSidebarAccounts.map(acct => {
                const active = selectedAccountId === acct.id
                return (
                  <button
                    key={acct.id}
                    type="button"
                    className={'nf-hub-nav-item nf-data-side-acct' + (active ? ' active' : '')}
                    onClick={() => {
                      setSelectedAccountId(acct.id)
                      setWorkspaceTab('posts')
                    }}
                  >
                    <AccountAvatar
                      avatarLocalPath={acct.avatarLocalPath}
                      avatarUrl={acct.avatarUrl}
                      label={acct.platformShort || acct.displayName}
                      color={acct.color}
                      size="sm"
                    />
                    <div className="nf-data-side-item-body">
                      <span className="nf-data-side-item-title">{acct.displayName}</span>
                      <small className="nf-data-side-item-sub">
                        {acct.platformShort}
                        {acct.handle ? ` · @${acct.handle}` : ''}
                      </small>
                    </div>
                    <div className="nf-data-side-acct-right">
                      <span className="nf-data-side-fans">{fmtCompact(acct.followers)}</span>
                      <span
                        className={`nf-data-health-dot is-${acct.loginStatus || 'unknown'}`}
                        title={LOGIN_LABELS[acct.loginStatus] || '待校验'}
                      />
                    </div>
                  </button>
                )
              })
            )}
          </div>
        </SecondarySidebarShell>
      </AnimatedColumn>

      {/* Right Main Canvas Sheet */}
      <section className="nf-hub-sheet nf-data-sheet" aria-label={selectedAccount ? selectedAccount.displayName : '全网总盘'}>
        <div className="nf-data-scroll">
          <div className="nf-data-inner">
            {degraded && (
              <div className="nf-data-notice" role="status">
                <AlertCircle size={15} />
                <span>{degraded}</span>
                <button type="button" className="nf-data-btn is-sm" onClick={() => refresh()}>
                  重试
                </button>
              </div>
            )}

            {!selectedAccount ? (
              /* ═══════════════ VIEW A: 全网总盘 ═══════════════ */
              <>
                <header className="nf-data-header">
                  <div className="nf-data-header-top">
                    <div className="nf-data-title-row">
                      {!sidebarOpen && onToggleSidebar && (
                        <button
                          type="button"
                          className="nf-icon-btn"
                          title="展开侧边栏"
                          onClick={onToggleSidebar}
                        >
                          <PanelLeft size={16} />
                        </button>
                      )}
                      <h1 className="nf-data-title">全网总盘</h1>
                      <div className="nf-data-range-seg" role="group" aria-label="统计周期">
                        <button
                          type="button"
                          className={'nf-data-range-btn ' + (rangeDays === 7 ? 'is-active' : '')}
                          onClick={() => setRangeDays(7)}
                        >
                          近 7 天
                        </button>
                        <button
                          type="button"
                          className={'nf-data-range-btn ' + (rangeDays === 30 ? 'is-active' : '')}
                          onClick={() => setRangeDays(30)}
                        >
                          近 30 天
                        </button>
                      </div>
                    </div>

                    <div className="nf-data-head-actions">
                      <button
                        type="button"
                        className="nf-data-sched-pill"
                        title="配置 AI 每日定时自动搜集"
                        onClick={openScheduleModal}
                      >
                        <span className={'nf-data-sched-dot ' + (schedule.enabled ? 'is-on' : '')} />
                        <span>
                          {schedule.enabled ? `每日 ${schedule.dailyTime} 自动搜集` : '自动搜集已暂停'}
                        </span>
                        <span className="nf-data-sched-meta">({fmtRelativeTime(schedule.lastRunAt)})</span>
                      </button>

                      <button
                        type="button"
                        className="nf-data-btn"
                        disabled={syncing || loading}
                        onClick={() => handleRunSync()}
                      >
                        <RefreshCw size={14} className={syncing ? 'nf-data-spin' : ''} />
                        <span>{syncing ? '安全同步中…' : '立即搜集'}</span>
                      </button>

                      <button
                        type="button"
                        className="nf-data-btn is-primary"
                        onClick={openAddModal}
                      >
                        <Plus size={14} />
                        <span>添加渠道账号</span>
                      </button>
                    </div>
                  </div>
                  <p className="nf-data-sub">
                    多平台矩阵资产、零风控首屏线上作品沉淀与作品分发账本（外挂独立 SQLite，零侵入本地文稿）
                  </p>
                </header>

                {/* 4 Cross-Platform Summary Cards (Crisp minimal typography, zero corner icons) */}
                <section className="nf-data-summary-grid" aria-label="渠道与分发核心指标">
                  <div className="nf-data-stat-card">
                    <div className="nf-data-stat-head">
                      <span>持有渠道账号</span>
                    </div>
                    <div className="nf-data-stat-main">
                      <span className="nf-data-stat-val">{summary.accountCount}</span>
                      <span className="nf-data-stat-unit">个账号</span>
                    </div>
                    <div className="nf-data-stat-foot">
                      覆盖 {summary.platformCount} 个内容平台 · 支持单链接一键建号
                    </div>
                  </div>

                  <div className="nf-data-stat-card">
                    <div className="nf-data-stat-head">
                      <span>全网总粉丝</span>
                    </div>
                    <div className="nf-data-stat-main">
                      <span className="nf-data-stat-val">{fmtCompact(summary.totalFollowers)}</span>
                      <span
                        className={
                          'nf-data-delta-pill ' +
                          (netDelta > 0 ? 'is-up' : netDelta < 0 ? 'is-down' : '')
                        }
                      >
                        {netDelta > 0 && <ArrowUpRight size={12} />}
                        {netDelta < 0 && <ArrowDownRight size={12} />}
                        {netDelta > 0 ? `+${fmtCompact(netDelta)}` : netDelta < 0 ? fmtCompact(netDelta) : '持平'}
                      </span>
                    </div>
                    <div className="nf-data-stat-foot">
                      近 {rangeDays} 天全网粉丝净增涨跌
                    </div>
                  </div>

                  <div className="nf-data-stat-card">
                    <div className="nf-data-stat-head">
                      <span>线上作品 / 绑定去向</span>
                    </div>
                    <div className="nf-data-stat-main">
                      <span className="nf-data-stat-val">{totalOnlinePosts}</span>
                      <span className="nf-data-stat-unit">篇线上沉淀</span>
                    </div>
                    <div className="nf-data-stat-foot">
                      已发布去向 {summary.publishedBindingsCount} 条 · 关联 {summary.totalBoundWorksCount} 篇本地稿
                    </div>
                  </div>

                  <div className="nf-data-stat-card">
                    <div className="nf-data-stat-head">
                      <span>累计阅读播放 / 互动</span>
                    </div>
                    <div className="nf-data-stat-main">
                      <span className="nf-data-stat-val">{fmtCompact(summary.totalViews)}</span>
                      <span className="nf-data-stat-unit">阅读/播放</span>
                    </div>
                    <div className="nf-data-stat-foot">
                      累计互动 {fmtCompact(summary.totalInteractions)}（点赞 · 评论 · 收藏）
                    </div>
                  </div>
                </section>

                {/* Compact Account Matrix Overview */}
                <section className="nf-data-sec" aria-label="渠道账号矩阵">
                  <div className="nf-data-sec-head">
                    <div className="nf-data-sec-title-wrap">
                      <h2 className="nf-data-sec-title">渠道矩阵（{overview.accounts.length}）</h2>
                      <span className="nf-data-sec-hint">点击任意账号进入该号专属主页与线上作品陈列墙</span>
                    </div>
                  </div>

                  {overview.accounts.length === 0 ? (
                    <div className="nf-data-empty-card">
                      <div className="nf-data-empty-dots">
                        {PUBLISH_PLATFORMS.map(p => (
                          <span key={p.id} {...platToneProps(p.color, 'nf-data-empty-chip')}>
                            {p.short}
                          </span>
                        ))}
                      </div>
                      <h3>粘贴一条链接，3 秒建立你的创作者渠道矩阵</h3>
                      <p>
                        支持粘贴知乎、小红书、B站、抖音、微博、X、即刻、YouTube 主页链接，或任意一篇微信公众号文章链接；Susie 自动识别账号信息并只读沉淀首屏公开作品。
                      </p>
                      <button
                        type="button"
                        className="nf-data-btn is-point"
                        onClick={openAddModal}
                      >
                        <Sparkles size={14} />
                        <span>粘贴链接添加第一个账号</span>
                      </button>
                    </div>
                  ) : (
                    <div className="nf-data-acct-grid">
                      {overview.accounts.map(acct => {
                        const acctDelta = rangeDays === 7
                          ? (acct.delta7d ?? acct.followersDelta)
                          : (acct.delta30d ?? acct.followersDelta)
                        const snaps = overview.snapshotsByAccount[acct.id] || []
                        const postCount = overview.postsCountByAccount[acct.id] ?? acct.onlinePostsCount ?? 0
                        const busySync = syncingAcctId === acct.id

                        return (
                          <article
                            key={acct.id}
                            className="nf-data-acct-card"
                            onClick={() => {
                              setSelectedAccountId(acct.id)
                              setWorkspaceTab('posts')
                            }}
                          >
                            <div className="nf-data-acct-top">
                              <div className="nf-data-acct-ident">
                                <AccountAvatar
                                  avatarLocalPath={acct.avatarLocalPath}
                                  avatarUrl={acct.avatarUrl}
                                  label={acct.platformShort || acct.platformName || '号'}
                                  color={acct.color}
                                  size="md"
                                />
                                <div className="nf-data-acct-names">
                                  <div className="nf-data-acct-name-line">
                                    <span className="nf-data-acct-name">{acct.displayName}</span>
                                    <span {...platToneProps(acct.color, 'nf-data-plat-tag')}>
                                      {acct.platformShort}
                                    </span>
                                  </div>
                                  <span className="nf-data-acct-handle">
                                    {acct.handle ? `@${acct.handle}` : acct.platformName}
                                  </span>
                                </div>
                              </div>

                              <span className={`nf-data-login-pill is-${acct.loginStatus || 'unknown'}`}>
                                {LOGIN_LABELS[acct.loginStatus] || '待校验'}
                              </span>
                            </div>

                            <div className="nf-data-acct-mid">
                              <div className="nf-data-acct-fans">
                                <span className="nf-data-acct-fans-lbl">粉丝规模</span>
                                <div className="nf-data-acct-fans-row">
                                  <span className="nf-data-acct-fans-num">{fmtCompact(acct.followers)}</span>
                                  <span
                                    className={
                                      'nf-data-delta-pill ' +
                                      (acctDelta > 0 ? 'is-up' : acctDelta < 0 ? 'is-down' : '')
                                    }
                                  >
                                    {acctDelta > 0 ? `+${fmtCompact(acctDelta)}` : acctDelta < 0 ? fmtCompact(acctDelta) : '0'}
                                  </span>
                                </div>
                              </div>

                              <div className="nf-data-spark-wrap">
                                <AccountSparkline
                                  snapshots={snaps}
                                  currentFollowers={acct.followers}
                                  color={acct.color}
                                />
                                <span className="nf-data-spark-cap">
                                  {snaps.length > 1 ? `${snaps.length} 日快照` : '趋势基线'}
                                </span>
                              </div>
                            </div>

                            <div className="nf-data-acct-kpis">
                              <span>线上作品 <strong>{postCount}</strong> 篇</span>
                              <span>去向绑定 <strong>{acct.boundWorksCount}</strong> 条</span>
                              <span>阅读/播放 <strong>{fmtCompact(acct.totalViews)}</strong></span>
                            </div>

                            <div className="nf-data-acct-foot" onClick={e => e.stopPropagation()}>
                              <button
                                type="button"
                                className="nf-data-open-creator"
                                onClick={() => {
                                  setSelectedAccountId(acct.id)
                                  setWorkspaceTab('posts')
                                }}
                              >
                                <span>进入作品陈列墙</span>
                                <ChevronRight size={12.5} />
                              </button>

                              <div className="nf-data-acct-tools">
                                <button
                                  type="button"
                                  className="nf-data-icon-btn"
                                  title="安全同步此账号首屏"
                                  disabled={busySync || syncing}
                                  onClick={() => handleRunSync(acct.id)}
                                >
                                  <RefreshCw size={13.5} className={busySync ? 'nf-data-spin' : ''} />
                                </button>
                                <button
                                  type="button"
                                  className="nf-data-icon-btn"
                                  title="编辑账号信息"
                                  onClick={() => openEditAccountModal(acct)}
                                >
                                  <Pencil size={13.5} />
                                </button>
                                <button
                                  type="button"
                                  className="nf-data-icon-btn is-danger"
                                  title="移除账号"
                                  onClick={() => handleDeleteAccount(acct)}
                                >
                                  <Trash2 size={13.5} />
                                </button>
                              </div>
                            </div>
                          </article>
                        )
                      })}
                    </div>
                  )}
                </section>

                {/* Recent Online Posts & Work Bindings Stream */}
                <section className="nf-data-sec" aria-label="近期线上作品与分发账本">
                  <div className="nf-data-sec-head">
                    <div className="nf-data-tabs" role="tablist" aria-label="总盘内容视图切换">
                      <button
                        type="button"
                        role="tab"
                        aria-selected={overviewStreamTab === 'posts'}
                        className={'nf-data-tab ' + (overviewStreamTab === 'posts' ? 'is-active' : '')}
                        onClick={() => setOverviewStreamTab('posts')}
                      >
                        <span>线上内容陈列墙</span>
                        <span className="nf-data-tab-cnt">{overview.posts.length}</span>
                      </button>
                      <button
                        type="button"
                        role="tab"
                        aria-selected={overviewStreamTab === 'bindings'}
                        className={'nf-data-tab ' + (overviewStreamTab === 'bindings' ? 'is-active' : '')}
                        onClick={() => setOverviewStreamTab('bindings')}
                      >
                        <span>作品去向账本</span>
                        <span className="nf-data-tab-cnt">{statusCounts.all}</span>
                      </button>
                    </div>

                    {overviewStreamTab === 'posts' && (
                      <div className="nf-data-filter-right">
                        {renderPostsViewToggle()}
                        <select
                          className="nf-data-select"
                          aria-label="按平台筛选线上作品"
                          value={platformFilter}
                          onChange={e => setPlatformFilter(e.target.value)}
                        >
                          <option value="all">全部平台</option>
                          {PUBLISH_PLATFORMS.map(p => (
                            <option key={p.id} value={p.id}>{p.name}</option>
                          ))}
                        </select>
                        <label className="nf-data-search">
                          <Search size={13} />
                          <input
                            type="search"
                            placeholder="搜索线上作品标题…"
                            value={postQuery}
                            onChange={e => setPostQuery(e.target.value)}
                          />
                        </label>
                      </div>
                    )}
                  </div>

                  {overviewStreamTab === 'posts'
                    ? renderPostsWall(filteredPosts, true)
                    : renderBindingsSection()}
                </section>
              </>
            ) : (
              /* ═══════════════ VIEW B: 专属账号主页工作区 ═══════════════ */
              <>
                <div className="nf-data-acct-hero">
                  <div className="nf-data-hero-top">
                    <div className="nf-data-hero-left">
                      {!sidebarOpen && onToggleSidebar && (
                        <button
                          type="button"
                          className="nf-icon-btn"
                          title="展开侧边栏"
                          onClick={onToggleSidebar}
                        >
                          <PanelLeft size={16} />
                        </button>
                      )}
                      <AccountAvatar
                        avatarLocalPath={selectedAccount.avatarLocalPath}
                        avatarUrl={selectedAccount.avatarUrl}
                        label={selectedAccount.platformShort || selectedAccount.displayName}
                        color={selectedAccount.color}
                        size="lg"
                      />
                      <div className="nf-data-hero-ident">
                        <div className="nf-data-hero-title-row">
                          <h1 className="nf-data-hero-name">{selectedAccount.displayName}</h1>
                          <span {...platToneProps(selectedAccount.color, 'nf-data-plat-tag')}>
                            {selectedAccount.platformName}
                          </span>
                          <span className={`nf-data-login-pill is-${selectedAccount.loginStatus || 'unknown'}`}>
                            {LOGIN_LABELS[selectedAccount.loginStatus] || '待校验'}
                          </span>
                        </div>
                        <div className="nf-data-hero-sub-row">
                          {selectedAccount.handle && <span>@{selectedAccount.handle}</span>}
                          {selectedAccount.homeUrl && isSafeHttpUrl(selectedAccount.homeUrl) && (
                            <a
                              href={selectedAccount.homeUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="nf-data-ext-url"
                            >
                              <span>主页链接</span>
                              <ExternalLink size={11.5} />
                            </a>
                          )}
                          <span>最近同步：{fmtRelativeTime(selectedAccount.lastSyncedAt)}</span>
                        </div>
                        {selectedAccount.notes && (
                          <p className="nf-data-hero-bio">{selectedAccount.notes}</p>
                        )}
                      </div>
                    </div>

                    <div className="nf-data-hero-actions">
                      <button
                        type="button"
                        className="nf-data-btn is-primary"
                        disabled={syncingAcctId === selectedAccount.id || syncing}
                        onClick={() => handleRunSync(selectedAccount.id)}
                      >
                        <RefreshCw
                          size={13.5}
                          className={syncingAcctId === selectedAccount.id ? 'nf-data-spin' : ''}
                        />
                        <span>{syncingAcctId === selectedAccount.id ? '同步中…' : '同步此账号'}</span>
                      </button>

                      <button
                        type="button"
                        className="nf-data-btn"
                        disabled={openingAcctId === selectedAccount.id}
                        onClick={() => handleOpenCreatorCenter(selectedAccount)}
                      >
                        <span>{openingAcctId === selectedAccount.id ? '打开中…' : '打开创作者后台'}</span>
                        <ExternalLink size={13} />
                      </button>

                      <button
                        type="button"
                        className="nf-data-icon-btn"
                        title="编辑账号信息"
                        onClick={() => openEditAccountModal(selectedAccount)}
                      >
                        <Pencil size={14} />
                      </button>
                      <button
                        type="button"
                        className="nf-data-icon-btn is-danger"
                        title="删除账号"
                        onClick={() => handleDeleteAccount(selectedAccount)}
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </div>

                  {selectedAccount.loginStatus === 'expired' && (
                    <div className="nf-data-notice" role="status">
                      <AlertCircle size={14} />
                      <span>登录已过期，请前往浏览器重新登录后再点击「同步此账号」（已触发零风控安全熔断，绝不重复重试）。</span>
                      <button
                        type="button"
                        className="nf-data-btn is-sm"
                        onClick={() => handleOpenCreatorCenter(selectedAccount)}
                      >
                        前往登录
                      </button>
                    </div>
                  )}

                  <div className="nf-data-hero-metrics">
                    <div className="nf-data-hero-metric-box">
                      <span className="nf-data-hero-metric-lbl">粉丝规模</span>
                      <div className="nf-data-acct-fans-row">
                        <span className="nf-data-hero-metric-val">{fmtCompact(selectedAccount.followers)}</span>
                        {(() => {
                          const d = rangeDays === 7
                            ? (selectedAccount.delta7d ?? selectedAccount.followersDelta)
                            : (selectedAccount.delta30d ?? selectedAccount.followersDelta)
                          return (
                            <span
                              className={
                                'nf-data-delta-pill ' +
                                (d > 0 ? 'is-up' : d < 0 ? 'is-down' : '')
                              }
                            >
                              {d > 0 ? `+${fmtCompact(d)}` : d < 0 ? fmtCompact(d) : '持平'}
                            </span>
                          )
                        })()}
                      </div>
                    </div>

                    <div className="nf-data-hero-metric-box">
                      <span className="nf-data-hero-metric-lbl">线上沉淀作品</span>
                      <span className="nf-data-hero-metric-val">{accountPosts.length}</span>
                    </div>

                    <div className="nf-data-hero-metric-box">
                      <span className="nf-data-hero-metric-lbl">累计阅读 / 播放</span>
                      <span className="nf-data-hero-metric-val">{fmtCompact(selectedAccount.totalViews)}</span>
                    </div>

                    <div className="nf-data-hero-metric-box">
                      <span className="nf-data-hero-metric-lbl">累计获赞 / 互动</span>
                      <span className="nf-data-hero-metric-val">{fmtCompact(selectedAccount.totalInteractions)}</span>
                    </div>

                    <div className="nf-data-hero-spark">
                      <AccountSparkline
                        snapshots={overview.snapshotsByAccount[selectedAccount.id] || []}
                        currentFollowers={selectedAccount.followers}
                        color={selectedAccount.color}
                      />
                      <span className="nf-data-spark-cap">近 {rangeDays} 天趋势</span>
                    </div>
                  </div>
                </div>

                {/* Account Content Wall vs Work Distribution Ledger Switcher */}
                <section className="nf-data-sec" aria-label="账号线上内容陈列墙与去向账本">
                  <div className="nf-data-sec-head">
                    <div className="nf-data-tabs" role="tablist" aria-label="账号内容视图">
                      <button
                        type="button"
                        role="tab"
                        aria-selected={workspaceTab === 'posts'}
                        className={'nf-data-tab ' + (workspaceTab === 'posts' ? 'is-active' : '')}
                        onClick={() => setWorkspaceTab('posts')}
                      >
                        <span>线上内容陈列墙</span>
                        <span className="nf-data-tab-cnt">{accountPosts.length}</span>
                      </button>
                      <button
                        type="button"
                        role="tab"
                        aria-selected={workspaceTab === 'bindings'}
                        className={'nf-data-tab ' + (workspaceTab === 'bindings' ? 'is-active' : '')}
                        onClick={() => setWorkspaceTab('bindings')}
                      >
                        <span>作品去向账本</span>
                        <span className="nf-data-tab-cnt">{scopedBindings.length}</span>
                      </button>
                    </div>

                    {workspaceTab === 'posts' && (
                      <div className="nf-data-filter-right">
                        {renderPostsViewToggle()}
                        <label className="nf-data-search">
                          <Search size={13} />
                          <input
                            type="search"
                            placeholder="筛选本账号线上作品…"
                            value={postQuery}
                            onChange={e => setPostQuery(e.target.value)}
                          />
                        </label>
                      </div>
                    )}
                  </div>

                  {workspaceTab === 'posts'
                    ? renderPostsWall(filteredPosts, false)
                    : renderBindingsSection()}
                </section>
              </>
            )}
          </div>
        </div>
      </section>

      {/* Modal 1: Ultra-Minimal Single-Link Add Account Modal */}
      <Dialog.Root open={addModalOpen} onOpenChange={setAddModalOpen}>
        <Dialog.Portal>
          <Dialog.Overlay className="nf-data-dialog-overlay" />
          <Dialog.Content className="nf-data-dialog-content is-magic">
            <div className="nf-data-dialog-head">
              <div>
                <Dialog.Title className="nf-data-dialog-title">添加渠道账号</Dialog.Title>
                <Dialog.Description className="nf-data-dialog-desc">
                  粘贴账号主页链接或任意一篇已发作品链接，自动识别平台、账号资料与首屏公开作品。
                </Dialog.Description>
              </div>
              <Dialog.Close asChild>
                <button type="button" className="nf-data-icon-btn" aria-label="关闭">
                  <X size={15} />
                </button>
              </Dialog.Close>
            </div>

            {!showManualFallback ? (
              <div className="nf-data-magic-body">
                {/* Single Focused URL Input */}
                <form
                  className="nf-data-magic-input-bar"
                  onSubmit={e => {
                    e.preventDefault()
                    void triggerResolveUrl(urlInput)
                  }}
                >
                  <Link2 size={15} className="nf-data-magic-ico" />
                  <input
                    type="text"
                    autoFocus
                    className="nf-data-magic-input"
                    placeholder="粘贴账号主页链接，或该账号发布的任意一篇作品链接（支持知乎、小红书、B站、抖音、微博、X、即刻、公众号文章链接…）"
                    value={urlInput}
                    onChange={e => {
                      const val = e.target.value
                      setUrlInput(val)
                      setResolveError('')
                      scheduleAutoResolve(val)
                    }}
                    onPaste={e => {
                      const pasted = e.clipboardData?.getData('text') || ''
                      if (pasted && looksLikeResolvableUrl(pasted)) {
                        scheduleAutoResolve(pasted)
                      }
                    }}
                  />
                  <button
                    type="submit"
                    className="nf-data-btn is-sm is-primary"
                    disabled={resolvingUrl || !urlInput.trim()}
                  >
                    <Sparkles size={12.5} className={resolvingUrl ? 'nf-data-spin' : ''} />
                    <span>{resolvingUrl ? '识别中…' : '智能识别'}</span>
                  </button>
                </form>

                {resolveError && (
                  <div className="nf-data-resolve-err" role="alert">
                    <AlertCircle size={13.5} />
                    <span>{resolveError}</span>
                  </div>
                )}

                {/* Resolving Skeleton Preview Card */}
                {resolvingUrl && (
                  <div className="nf-data-resolve-skel">
                    <div className="nf-data-resolve-skel-head">
                      <span className="nf-data-skel-avatar" />
                      <div className="nf-data-resolve-skel-lines">
                        <span className="nf-data-skel-line is-w40" />
                        <span className="nf-data-skel-line is-w60" />
                      </div>
                    </div>
                    <div className="nf-data-resolve-skel-status">
                      <Sparkles size={13} className="nf-data-spin" />
                      <span>AI 嗅探解析中…（只读读取首屏公开信息，零风控安全检测）</span>
                    </div>
                  </div>
                )}

                {/* Resolved Account Confirmation Card */}
                {!resolvingUrl && resolvedDraft && (
                  <div className="nf-data-confirm-card">
                    <div className="nf-data-confirm-top">
                      <AccountAvatar
                        avatarLocalPath={resolvedDraft.avatarLocalPath}
                        avatarUrl={resolvedDraft.avatarUrl}
                        label={resolvedDraft.platformShort || resolvedDraft.displayName}
                        color={resolvedDraft.color}
                        size="lg"
                      />
                      <div className="nf-data-confirm-info">
                        <div className="nf-data-confirm-name-row">
                          {editingResolvedName ? (
                            <input
                              type="text"
                              autoFocus
                              className="nf-data-inline-name-input"
                              value={resolvedDraft.displayName}
                              onChange={e =>
                                setResolvedDraft(prev => (prev ? { ...prev, displayName: e.target.value } : prev))
                              }
                              onBlur={() => setEditingResolvedName(false)}
                              onKeyDown={e => {
                                if (e.key === 'Enter' || e.key === 'Escape') setEditingResolvedName(false)
                              }}
                            />
                          ) : (
                            <>
                              <strong className="nf-data-confirm-name">{resolvedDraft.displayName}</strong>
                              <button
                                type="button"
                                className="nf-data-icon-btn is-xs"
                                title="修改账号显示名"
                                onClick={() => setEditingResolvedName(true)}
                              >
                                <Pencil size={12} />
                              </button>
                            </>
                          )}
                          <span {...platToneProps(resolvedDraft.color, 'nf-data-plat-tag')}>
                            {resolvedDraft.platformShort}
                          </span>
                        </div>

                        <div className="nf-data-confirm-meta">
                          {resolvedDraft.handle && <span>@{resolvedDraft.handle}</span>}
                          <span className="nf-data-method-chip">
                            {METHOD_LABELS[resolvedDraft.method] || '智能识别'}
                            {resolvedDraft.aiEnhanced ? ' · AI 补全' : ''}
                          </span>
                        </div>

                        {resolvedDraft.notes && (
                          <p className="nf-data-confirm-bio">{resolvedDraft.notes}</p>
                        )}
                      </div>
                    </div>

                    <div className="nf-data-confirm-stats">
                      <div className="nf-data-confirm-stat">
                        <span>粉丝</span>
                        <strong>{fmtCompact(resolvedDraft.followers)}</strong>
                      </div>
                      <div className="nf-data-confirm-stat">
                        <span>作品</span>
                        <strong>{fmtCompact(resolvedDraft.totalPosts)}</strong>
                      </div>
                      <div className="nf-data-confirm-stat">
                        <span>获赞/互动</span>
                        <strong>{fmtCompact(resolvedDraft.totalInteractions)}</strong>
                      </div>
                    </div>

                    {resolvedDraft.previewPosts.length > 0 && (
                      <div className="nf-data-confirm-posts">
                        <div className="nf-data-confirm-posts-badge">
                          <Check size={12.5} />
                          <span>已发现首屏 {resolvedDraft.previewPosts.length} 篇公开作品（确认后立即写入陈列墙）</span>
                        </div>
                        <ul className="nf-data-confirm-posts-list">
                          {resolvedDraft.previewPosts.slice(0, 3).map((p, idx) => (
                            <li key={p.url || idx}>
                              <FileText size={11.5} />
                              <span>{p.title}</span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}

                    {resolvedDraft.warning && (
                      <div className="nf-data-confirm-warn">
                        <AlertCircle size={13} />
                        <span>{resolvedDraft.warning}</span>
                      </div>
                    )}
                  </div>
                )}

                <div className="nf-data-magic-foot">
                  <button
                    type="button"
                    className="nf-data-manual-link"
                    onClick={() => setShowManualFallback(true)}
                  >
                    还没有主页链接？手动登记 →
                  </button>

                  <div className="nf-data-magic-foot-acts">
                    <Dialog.Close asChild>
                      <button type="button" className="nf-data-btn">取消</button>
                    </Dialog.Close>
                    {resolvedDraft && (
                      <button
                        type="button"
                        className="nf-data-btn is-primary"
                        disabled={savingAccount}
                        onClick={handleConfirmAddResolved}
                      >
                        {savingAccount ? '添加中…' : '确认添加'}
                      </button>
                    )}
                  </div>
                </div>
              </div>
            ) : (
              /* Compact Manual Fallback Form (only expanded when explicitly clicked) */
              <form className="nf-data-form" onSubmit={handleSaveManualAccount}>
                <div className="nf-data-field">
                  <label>所属内容平台</label>
                  <div className="nf-data-plat-picker">
                    {PUBLISH_PLATFORMS.map(p => (
                      <button
                        key={p.id}
                        type="button"
                        className={'nf-data-plat-opt ' + (acctForm.platformId === p.id ? 'is-picked' : '')}
                        onClick={() => setAcctForm(f => ({ ...f, platformId: p.id }))}
                      >
                        <span {...platToneProps(p.color, 'nf-data-plat-dot')} />
                        <span>{p.short}</span>
                      </button>
                    ))}
                  </div>
                </div>

                <div className="nf-data-form-row">
                  <div className="nf-data-field">
                    <label htmlFor="nf-manual-name">账号显示名称 *</label>
                    <input
                      id="nf-manual-name"
                      className="nf-data-input"
                      placeholder="如：思维燃烧 / 公众号主号"
                      value={acctForm.displayName}
                      onChange={e => setAcctForm(f => ({ ...f, displayName: e.target.value }))}
                      required
                    />
                  </div>
                  <div className="nf-data-field">
                    <label htmlFor="nf-manual-handle">账号标识 / @Handle</label>
                    <input
                      id="nf-manual-handle"
                      className="nf-data-input"
                      placeholder="选填"
                      value={acctForm.handle}
                      onChange={e => setAcctForm(f => ({ ...f, handle: e.target.value }))}
                    />
                  </div>
                </div>

                <div className="nf-data-form-row">
                  <div className="nf-data-field">
                    <label htmlFor="nf-manual-fans">当前粉丝数</label>
                    <input
                      id="nf-manual-fans"
                      type="number"
                      min={0}
                      className="nf-data-input"
                      value={acctForm.followers}
                      onChange={e => setAcctForm(f => ({ ...f, followers: e.target.value }))}
                    />
                  </div>
                  <div className="nf-data-field">
                    <label htmlFor="nf-manual-notes">定位备注</label>
                    <input
                      id="nf-manual-notes"
                      className="nf-data-input"
                      placeholder="选填"
                      value={acctForm.notes}
                      onChange={e => setAcctForm(f => ({ ...f, notes: e.target.value }))}
                    />
                  </div>
                </div>

                <div className="nf-data-magic-foot">
                  <button
                    type="button"
                    className="nf-data-manual-link"
                    onClick={() => setShowManualFallback(false)}
                  >
                    ← 返回单链接智能识别
                  </button>
                  <div className="nf-data-magic-foot-acts">
                    <Dialog.Close asChild>
                      <button type="button" className="nf-data-btn">取消</button>
                    </Dialog.Close>
                    <button type="submit" className="nf-data-btn is-primary" disabled={savingAccount}>
                      {savingAccount ? '保存中…' : '确认登记'}
                    </button>
                  </div>
                </div>
              </form>
            )}
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>

      {/* Modal 2: Edit Existing Channel Account */}
      <Dialog.Root open={editModalOpen} onOpenChange={setEditModalOpen}>
        <Dialog.Portal>
          <Dialog.Overlay className="nf-data-dialog-overlay" />
          <Dialog.Content className="nf-data-dialog-content">
            <div className="nf-data-dialog-head">
              <div>
                <Dialog.Title className="nf-data-dialog-title">编辑渠道账号</Dialog.Title>
                <Dialog.Description className="nf-data-dialog-desc">
                  修改账号显示名称、主页链接或手动校准核心指标。
                </Dialog.Description>
              </div>
              <Dialog.Close asChild>
                <button type="button" className="nf-data-icon-btn" aria-label="关闭">
                  <X size={15} />
                </button>
              </Dialog.Close>
            </div>

            <form className="nf-data-form" onSubmit={handleSaveManualAccount}>
              <div className="nf-data-form-row">
                <div className="nf-data-field">
                  <label htmlFor="nf-edit-name">账号显示名称 *</label>
                  <input
                    id="nf-edit-name"
                    className="nf-data-input"
                    value={acctForm.displayName}
                    onChange={e => setAcctForm(f => ({ ...f, displayName: e.target.value }))}
                    required
                  />
                </div>
                <div className="nf-data-field">
                  <label htmlFor="nf-edit-handle">账号标识 / @Handle</label>
                  <input
                    id="nf-edit-handle"
                    className="nf-data-input"
                    value={acctForm.handle}
                    onChange={e => setAcctForm(f => ({ ...f, handle: e.target.value }))}
                  />
                </div>
              </div>

              <div className="nf-data-field">
                <label htmlFor="nf-edit-url">主页 / 作品参考链接</label>
                <input
                  id="nf-edit-url"
                  type="url"
                  className="nf-data-input"
                  placeholder="https://..."
                  value={acctForm.homeUrl}
                  onChange={e => setAcctForm(f => ({ ...f, homeUrl: e.target.value }))}
                />
              </div>

              <div className="nf-data-form-row is-metrics">
                <div className="nf-data-field">
                  <label htmlFor="nf-edit-fans">当前粉丝</label>
                  <input
                    id="nf-edit-fans"
                    type="number"
                    min={0}
                    className="nf-data-input"
                    value={acctForm.followers}
                    onChange={e => setAcctForm(f => ({ ...f, followers: e.target.value }))}
                  />
                </div>
                <div className="nf-data-field">
                  <label htmlFor="nf-edit-posts">累计作品</label>
                  <input
                    id="nf-edit-posts"
                    type="number"
                    min={0}
                    className="nf-data-input"
                    value={acctForm.totalPosts}
                    onChange={e => setAcctForm(f => ({ ...f, totalPosts: e.target.value }))}
                  />
                </div>
                <div className="nf-data-field">
                  <label htmlFor="nf-edit-views">阅读/播放</label>
                  <input
                    id="nf-edit-views"
                    type="number"
                    min={0}
                    className="nf-data-input"
                    value={acctForm.totalViews}
                    onChange={e => setAcctForm(f => ({ ...f, totalViews: e.target.value }))}
                  />
                </div>
                <div className="nf-data-field">
                  <label htmlFor="nf-edit-inter">获赞/互动</label>
                  <input
                    id="nf-edit-inter"
                    type="number"
                    min={0}
                    className="nf-data-input"
                    value={acctForm.totalInteractions}
                    onChange={e => setAcctForm(f => ({ ...f, totalInteractions: e.target.value }))}
                  />
                </div>
              </div>

              <div className="nf-data-form-row">
                <div className="nf-data-field">
                  <label htmlFor="nf-edit-login">后台登录态</label>
                  <select
                    id="nf-edit-login"
                    className="nf-data-input"
                    value={acctForm.loginStatus}
                    onChange={e => setAcctForm(f => ({ ...f, loginStatus: e.target.value as any }))}
                  >
                    <option value="unknown">待校验</option>
                    <option value="ready">已登录</option>
                    <option value="expired">登录已过期</option>
                  </select>
                </div>
                <div className="nf-data-field">
                  <label htmlFor="nf-edit-notes">简介 / 备注</label>
                  <input
                    id="nf-edit-notes"
                    className="nf-data-input"
                    value={acctForm.notes}
                    onChange={e => setAcctForm(f => ({ ...f, notes: e.target.value }))}
                  />
                </div>
              </div>

              <div className="nf-data-dialog-foot">
                <Dialog.Close asChild>
                  <button type="button" className="nf-data-btn">取消</button>
                </Dialog.Close>
                <button type="submit" className="nf-data-btn is-primary" disabled={savingAccount}>
                  {savingAccount ? '保存中…' : '保存修改'}
                </button>
              </div>
            </form>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>

      {/* Modal 3: Auto-Collection Schedule Settings */}
      <Dialog.Root open={scheduleModalOpen} onOpenChange={setScheduleModalOpen}>
        <Dialog.Portal>
          <Dialog.Overlay className="nf-data-dialog-overlay" />
          <Dialog.Content className="nf-data-dialog-content">
            <div className="nf-data-dialog-head">
              <div>
                <Dialog.Title className="nf-data-dialog-title">定时自动搜集设置</Dialog.Title>
                <Dialog.Description className="nf-data-dialog-desc">
                  Susie 严格采用串行排队与首屏只读策略（账号间自动随机间隔 15–30 秒，遇登录拦截立即熔断跳过），绝不触发风控或改动本地文稿。
                </Dialog.Description>
              </div>
              <Dialog.Close asChild>
                <button type="button" className="nf-data-icon-btn" aria-label="关闭">
                  <X size={15} />
                </button>
              </Dialog.Close>
            </div>

            <form className="nf-data-form" onSubmit={handleSaveSchedule}>
              <div className="nf-data-switch-row">
                <div className="nf-data-switch-info">
                  <span className="nf-data-switch-title">启用每日零风控首屏自动搜集</span>
                  <span className="nf-data-switch-sub">每日增量同步粉丝趋势与首屏公开作品，按账号串行平滑执行</span>
                </div>
                <Toggle
                  checked={schedDraft.enabled}
                  label="启用每日零风控首屏自动搜集"
                  onChange={(v: boolean) => setSchedDraft(s => ({ ...s, enabled: v }))}
                />
              </div>

              <div className="nf-data-form-row">
                <div className="nf-data-field">
                  <label htmlFor="nf-sched-time">每日触发时间</label>
                  <input
                    id="nf-sched-time"
                    type="time"
                    className="nf-data-input"
                    value={schedDraft.dailyTime}
                    onChange={e => setSchedDraft(s => ({ ...s, dailyTime: e.target.value || '09:00' }))}
                  />
                </div>

                <div className="nf-data-field">
                  <label htmlFor="nf-sched-interval">搜集频率</label>
                  <select
                    id="nf-sched-interval"
                    className="nf-data-input"
                    value={schedDraft.intervalMinutes}
                    onChange={e => setSchedDraft(s => ({ ...s, intervalMinutes: Number(e.target.value) || 1440 }))}
                  >
                    <option value={1440}>每日一次（推荐 · 零风控）</option>
                    <option value={720}>每 12 小时</option>
                    <option value={360}>每 6 小时</option>
                  </select>
                </div>
              </div>

              <div className="nf-data-time-presets">
                {['08:00', '09:00', '12:30', '21:00'].map(t => (
                  <button
                    key={t}
                    type="button"
                    className={'nf-data-preset-chip ' + (schedDraft.dailyTime === t ? 'is-active' : '')}
                    onClick={() => setSchedDraft(s => ({ ...s, dailyTime: t }))}
                  >
                    <Clock size={11} style={{ marginRight: 4, verticalAlign: '-1px' }} />
                    {t}
                  </button>
                ))}
              </div>

              <div className="nf-data-sched-log">
                <div>
                  最近执行：
                  {schedule.lastRunAt
                    ? `${new Date(schedule.lastRunAt).toLocaleString('zh-CN', { hour12: false })}（${fmtRelativeTime(schedule.lastRunAt)}）`
                    : '尚未自动执行'}
                </div>
                {schedule.lastSummary && <div>执行摘要：{schedule.lastSummary}</div>}
              </div>

              <div className="nf-data-dialog-foot">
                <Dialog.Close asChild>
                  <button type="button" className="nf-data-btn">取消</button>
                </Dialog.Close>
                <button type="submit" className="nf-data-btn is-primary" disabled={savingSchedule}>
                  {savingSchedule ? '保存中…' : '保存设置'}
                </button>
              </div>
            </form>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>

      {/* Modal 4: Create / Quick-Edit Work Binding */}
      <Dialog.Root open={bindingModalOpen} onOpenChange={setBindingModalOpen}>
        <Dialog.Portal>
          <Dialog.Overlay className="nf-data-dialog-overlay" />
          <Dialog.Content className="nf-data-dialog-content">
            <div className="nf-data-dialog-head">
              <div>
                <Dialog.Title className="nf-data-dialog-title">
                  {bindForm.id ? '更新作品分发链接与表现' : '登记作品发布去向'}
                </Dialog.Title>
                <Dialog.Description className="nf-data-dialog-desc">
                  记录单篇本地作品在目标平台/账号的发布状态、线上链接与阅读互动指标。
                </Dialog.Description>
              </div>
              <Dialog.Close asChild>
                <button type="button" className="nf-data-icon-btn" aria-label="关闭">
                  <X size={15} />
                </button>
              </Dialog.Close>
            </div>

            <form className="nf-data-form" onSubmit={handleSaveBinding}>
              {!bindForm.id ? (
                <div className="nf-data-field">
                  <label htmlFor="nf-bind-work">选择本地作品 *</label>
                  {allWorks.length > 0 ? (
                    <select
                      id="nf-bind-work"
                      className="nf-data-input"
                      value={bindForm.workId}
                      onChange={e => {
                        const hit = allWorks.find((w: any) => (w.id || w.hlink?.id) === e.target.value)
                        setBindForm(f => ({
                          ...f,
                          workId: e.target.value,
                          spaceId: hit?.spaceId || hit?.hlink?.spaceId || noe.space?.id || '',
                          workTitle: hit?.title || '',
                          workKind: hit?.kind || 'article',
                        }))
                      }}
                    >
                      {allWorks.map((w: any) => {
                        const wid = w.id || w.hlink?.id
                        return (
                          <option key={`${w.spaceId || ''}:${wid}`} value={wid}>
                            {w.title || wid}
                          </option>
                        )
                      })}
                    </select>
                  ) : (
                    <input
                      id="nf-bind-work"
                      className="nf-data-input"
                      placeholder="输入作品 ID（如 w-...）"
                      value={bindForm.workId}
                      onChange={e => setBindForm(f => ({ ...f, workId: e.target.value }))}
                      required
                    />
                  )}
                </div>
              ) : (
                <div className="nf-data-sched-log">
                  关联作品：<strong>《{bindForm.workTitle || bindForm.workId}》</strong>
                </div>
              )}

              <div className="nf-data-form-row">
                <div className="nf-data-field">
                  <label htmlFor="nf-bind-acct">分发渠道账号</label>
                  <select
                    id="nf-bind-acct"
                    className="nf-data-input"
                    value={bindForm.accountId}
                    onChange={e => {
                      const acct = overview.accounts.find(a => a.id === e.target.value)
                      setBindForm(f => ({
                        ...f,
                        accountId: e.target.value,
                        platformId: acct ? acct.platformId : f.platformId,
                      }))
                    }}
                  >
                    <option value="">（仅指定平台，不绑定具体账号）</option>
                    {overview.accounts.map(a => (
                      <option key={a.id} value={a.id}>
                        {a.platformShort} · {a.displayName}
                        {a.handle ? ` (@${a.handle})` : ''}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="nf-data-field">
                  <label htmlFor="nf-bind-status">当前状态</label>
                  <select
                    id="nf-bind-status"
                    className="nf-data-input"
                    value={bindForm.status}
                    onChange={e => setBindForm(f => ({ ...f, status: e.target.value as any }))}
                  >
                    <option value="planned">计划发布</option>
                    <option value="draft_filled">已填草稿箱</option>
                    <option value="published">已发布</option>
                  </select>
                </div>
              </div>

              {!bindForm.accountId && (
                <div className="nf-data-field">
                  <label htmlFor="nf-bind-plat">目标平台</label>
                  <select
                    id="nf-bind-plat"
                    className="nf-data-input"
                    value={bindForm.platformId}
                    onChange={e => setBindForm(f => ({ ...f, platformId: e.target.value }))}
                  >
                    {PUBLISH_PLATFORMS.map(p => (
                      <option key={p.id} value={p.id}>{p.name}</option>
                    ))}
                  </select>
                </div>
              )}

              <div className="nf-data-field">
                <label htmlFor="nf-bind-url">线上已发布链接 URL</label>
                <input
                  id="nf-bind-url"
                  type="url"
                  className="nf-data-input"
                  placeholder="https://..."
                  value={bindForm.publishedUrl}
                  onChange={e => setBindForm(f => ({ ...f, publishedUrl: e.target.value }))}
                />
              </div>

              <div className="nf-data-form-row is-metrics">
                <div className="nf-data-field">
                  <label htmlFor="nf-bind-views">
                    <Eye size={11} style={{ marginRight: 3, verticalAlign: '-1px' }} />
                    阅读/播放
                  </label>
                  <input
                    id="nf-bind-views"
                    type="number"
                    min={0}
                    className="nf-data-input"
                    value={bindForm.views}
                    onChange={e => setBindForm(f => ({ ...f, views: e.target.value }))}
                  />
                </div>
                <div className="nf-data-field">
                  <label htmlFor="nf-bind-likes">
                    <Heart size={11} style={{ marginRight: 3, verticalAlign: '-1px' }} />
                    点赞
                  </label>
                  <input
                    id="nf-bind-likes"
                    type="number"
                    min={0}
                    className="nf-data-input"
                    value={bindForm.likes}
                    onChange={e => setBindForm(f => ({ ...f, likes: e.target.value }))}
                  />
                </div>
                <div className="nf-data-field">
                  <label htmlFor="nf-bind-comments">评论</label>
                  <input
                    id="nf-bind-comments"
                    type="number"
                    min={0}
                    className="nf-data-input"
                    value={bindForm.comments}
                    onChange={e => setBindForm(f => ({ ...f, comments: e.target.value }))}
                  />
                </div>
                <div className="nf-data-field">
                  <label htmlFor="nf-bind-saves">收藏</label>
                  <input
                    id="nf-bind-saves"
                    type="number"
                    min={0}
                    className="nf-data-input"
                    value={bindForm.saves}
                    onChange={e => setBindForm(f => ({ ...f, saves: e.target.value }))}
                  />
                </div>
              </div>

              <div className="nf-data-field">
                <label htmlFor="nf-bind-note">备注（选填）</label>
                <input
                  id="nf-bind-note"
                  className="nf-data-input"
                  placeholder="如：头条次条 / 改写版标题表现更好"
                  value={bindForm.note}
                  onChange={e => setBindForm(f => ({ ...f, note: e.target.value }))}
                />
              </div>

              <div className="nf-data-dialog-foot">
                <Dialog.Close asChild>
                  <button type="button" className="nf-data-btn">取消</button>
                </Dialog.Close>
                <button type="submit" className="nf-data-btn is-primary" disabled={savingBinding}>
                  {savingBinding ? '保存中…' : '保存记录'}
                </button>
              </div>
            </form>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </div>
  )
}
