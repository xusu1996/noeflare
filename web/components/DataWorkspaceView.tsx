import React, { useCallback, useEffect, useLayoutEffect, useMemo, useState } from 'react'
import * as Dialog from '@radix-ui/react-dialog'
import {
  AlertCircle,
  ArrowDownRight,
  ArrowUpRight,
  BarChart3,
  Clock,
  ExternalLink,
  Eye,
  FileText,
  Filter,
  Heart,
  Layers,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  TrendingUp,
  Users,
  X,
} from 'lucide-react'
import { noe } from '../hearth.js'
import { dialog, toast } from '../ui.js'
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
  expired: '需重新登录',
  unknown: '待校验',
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

function isSafeHttpUrl(url?: string): boolean {
  return Boolean(url && /^https?:\/\//i.test(url.trim()))
}

function emitLocalMediaChanged() {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('susie-media-changed'))
  }
}

/**
 * Runtime CSS safeguard: ensures `DataWorkspaceView` always renders with full Susie styling
 * even before `scripts/build-web.mjs` adds `components/data-workspace` to `productCss`.
 */
const FALLBACK_DATA_WS_CSS = `
.nf-data-ws{display:flex;flex-direction:column;flex:1;min-width:0;min-height:0;height:100%;overflow:hidden;background:var(--paper);color:var(--ink)}
.nf-data-scroll{flex:1;min-width:0;min-height:0;overflow-y:auto;overflow-x:hidden;scrollbar-width:thin;container-type:inline-size}
.nf-data-inner{width:100%;max-width:1260px;margin:0 auto;padding:28px clamp(20px,3.6cqw,52px) 64px;display:flex;flex-direction:column;gap:26px}
.nf-data-header,.nf-data-sec-head,.nf-data-filter-bar{display:flex;align-items:center;justify-content:space-between;gap:14px;flex-wrap:wrap}
.nf-data-title-group{display:flex;flex-direction:column;gap:4px;min-width:0}
.nf-data-title-row,.nf-data-head-actions,.nf-data-filter-right{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.nf-data-title{margin:0;font-size:24px;font-weight:600;letter-spacing:-.025em;line-height:1.3;color:var(--ink)}
.nf-data-sub{margin:0;font-size:12.5px;color:var(--muted)}
.nf-data-range-seg,.nf-data-tabs{display:inline-flex;align-items:center;gap:3px;padding:3px;border-radius:9px;background:var(--pale)}
.nf-data-range-btn,.nf-data-tab{height:27px;padding:0 10px;border-radius:7px;font-size:12px;color:var(--muted);display:inline-flex;align-items:center;gap:5px}
.nf-data-range-btn.is-active,.nf-data-tab.is-active{background:var(--panel);color:var(--ink);font-weight:500;box-shadow:var(--shadow-card)}
.nf-data-sched-pill{display:inline-flex;align-items:center;gap:7px;height:32px;padding:0 12px;border-radius:999px;background:var(--panel);border:1px solid var(--line);font-size:12px;box-shadow:var(--shadow-card)}
.nf-data-sched-dot{width:7px;height:7px;border-radius:50%;background:var(--faint);flex:none}
.nf-data-sched-dot.is-on{background:var(--ok-fg);box-shadow:0 0 0 3px var(--ok-bg)}
.nf-data-sched-meta{color:var(--muted);font-size:11.5px}
.nf-data-btn{display:inline-flex;align-items:center;justify-content:center;gap:6px;height:32px;padding:0 13px;border-radius:8px;font-size:12.5px;font-weight:500;background:var(--panel);color:var(--ink);border:1px solid var(--line);box-shadow:var(--shadow-card)}
.nf-data-btn:hover:not(:disabled){background:var(--pale)}
.nf-data-btn.is-primary{background:var(--ink);color:var(--paper);border-color:var(--ink)}
.nf-data-btn.is-point{background:var(--point);color:#fff;border-color:var(--point)}
.nf-data-btn.is-sm{height:27px;padding:0 9px;font-size:11.5px;border-radius:7px}
.nf-data-icon-btn{width:28px;height:28px;border-radius:7px;display:inline-flex;align-items:center;justify-content:center;color:var(--muted)}
.nf-data-icon-btn:hover:not(:disabled){background:var(--pale);color:var(--ink)}
.nf-data-icon-btn.is-danger:hover:not(:disabled){background:var(--point-soft);color:var(--point)}
@keyframes nf-data-spin{to{transform:rotate(360deg)}}
.nf-data-spin{animation:nf-data-spin .9s linear infinite}
.nf-data-notice{display:flex;align-items:center;gap:10px;padding:10px 14px;border-radius:10px;background:var(--note-bg);color:var(--note-fg);font-size:12.5px}
.nf-data-notice span{flex:1}
.nf-data-summary-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(210px,1fr));gap:14px}
.nf-data-stat-card{background:var(--panel);border:1px solid var(--line-soft);border-radius:13px;padding:16px 18px;box-shadow:var(--shadow-card);display:flex;flex-direction:column;gap:8px;min-width:0}
.nf-data-stat-head{display:flex;align-items:center;justify-content:space-between;gap:8px;color:var(--muted);font-size:12px}
.nf-data-stat-ico{width:26px;height:26px;border-radius:7px;background:var(--pale);color:var(--muted);display:grid;place-items:center}
.nf-data-stat-main{display:flex;align-items:baseline;gap:8px;flex-wrap:wrap}
.nf-data-stat-val{font-size:24px;font-weight:600;letter-spacing:-.025em;line-height:1.15;font-variant-numeric:tabular-nums}
.nf-data-stat-unit,.nf-data-stat-foot,.nf-data-sec-hint{font-size:11.5px;color:var(--muted)}
.nf-data-delta-pill{display:inline-flex;align-items:center;gap:3px;padding:1px 7px;border-radius:999px;font-size:11px;font-weight:500;background:var(--pale);color:var(--muted)}
.nf-data-delta-pill.is-up{background:var(--ok-bg);color:var(--ok-fg)}
.nf-data-delta-pill.is-down{background:var(--point-soft);color:var(--point)}
.nf-data-sec{display:flex;flex-direction:column;gap:14px}
.nf-data-sec-title-wrap{display:flex;align-items:baseline;gap:10px;flex-wrap:wrap}
.nf-data-sec-title{margin:0;font-size:15.5px;font-weight:600}
.nf-data-acct-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(300px,1fr));gap:14px}
.nf-data-acct-card{background:var(--panel);border:1px solid var(--line-soft);border-radius:14px;padding:16px;box-shadow:var(--shadow-card);display:flex;flex-direction:column;gap:13px;min-width:0;cursor:pointer}
.nf-data-acct-card:hover{box-shadow:var(--shadow-lift)}
.nf-data-acct-card.is-selected{border-color:var(--point);box-shadow:0 0 0 1px var(--point-border),var(--shadow-lift)}
.nf-data-acct-top,.nf-data-acct-foot,.nf-data-acct-mid{display:flex;align-items:center;justify-content:space-between;gap:10px}
.nf-data-acct-mid{padding:10px 12px;border-radius:10px;background:var(--surface-recessed)}
.nf-data-acct-ident{display:flex;align-items:center;gap:10px;min-width:0}
.nf-data-plat-avatar{width:34px;height:34px;border-radius:9px;display:grid;place-items:center;font-size:11.5px;font-weight:600;flex:none}
.nf-data-acct-names{display:flex;flex-direction:column;gap:2px;min-width:0}
.nf-data-acct-name-line{display:flex;align-items:center;gap:6px;min-width:0}
.nf-data-acct-name{font-size:14px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.nf-data-plat-tag,.nf-data-kind-tag{font-size:10.5px;font-weight:500;padding:1px 6px;border-radius:5px;background:var(--pale);color:var(--muted);flex:none}
.nf-data-acct-handle,.nf-data-acct-fans-lbl{font-size:11.5px;color:var(--muted)}
.nf-data-login-pill,.nf-data-status-pill{display:inline-flex;align-items:center;gap:5px;padding:2px 8px;border-radius:999px;font-size:11px;background:var(--pale);color:var(--muted);flex:none}
.nf-data-login-pill.is-ready,.nf-data-status-pill.is-published{background:var(--ok-bg);color:var(--ok-fg)}
.nf-data-login-pill.is-expired,.nf-data-status-pill.is-draft_filled{background:var(--note-bg);color:var(--note-fg)}
.nf-data-status-pill.is-planned{background:var(--point-soft);color:var(--point)}
.nf-data-acct-fans-row{display:flex;align-items:baseline;gap:7px}
.nf-data-acct-fans-num{font-size:20px;font-weight:600;font-variant-numeric:tabular-nums}
.nf-data-spark-wrap{display:flex;flex-direction:column;align-items:flex-end;gap:3px}
.nf-data-spark-svg{width:84px;height:28px;overflow:visible}
.nf-data-spark-cap{font-size:10px;color:var(--faint)}
.nf-data-acct-kpis{display:flex;align-items:center;gap:14px;font-size:11.5px;color:var(--muted);flex-wrap:wrap}
.nf-data-acct-kpis strong{color:var(--ink);font-weight:500}
.nf-data-acct-foot{padding-top:10px;border-top:1px solid var(--line-soft)}
.nf-data-open-creator{display:inline-flex;align-items:center;gap:5px;height:27px;padding:0 10px;border-radius:7px;font-size:11.5px;font-weight:500;background:var(--pale);color:var(--ink)}
.nf-data-open-creator:hover{background:var(--point-soft);color:var(--point)}
.nf-data-acct-tools,.nf-data-row-acts{display:inline-flex;align-items:center;gap:2px}
.nf-data-empty-card{background:var(--panel);border:1px dashed var(--line);border-radius:14px;padding:36px 24px;text-align:center;display:flex;flex-direction:column;align-items:center;gap:12px}
.nf-data-empty-dots{display:flex;gap:6px;flex-wrap:wrap;justify-content:center}
.nf-data-empty-chip{font-size:11px;font-weight:500;padding:2px 8px;border-radius:999px}
.nf-data-empty-card h3{margin:4px 0 0;font-size:15.5px;font-weight:600}
.nf-data-empty-card p{margin:0;max-width:480px;font-size:12.5px;color:var(--muted);line-height:1.6}
.nf-data-active-acct-chip{display:inline-flex;align-items:center;gap:6px;height:29px;padding:0 10px;border-radius:999px;background:var(--point-soft);color:var(--point);border:1px solid var(--point-border);font-size:11.5px;font-weight:500}
.nf-data-select{height:30px;padding:0 10px;border-radius:8px;background:var(--panel);border:1px solid var(--line);font-size:12px;color:var(--ink)}
.nf-data-search{display:inline-flex;align-items:center;gap:6px;height:30px;padding:0 10px;border-radius:8px;background:var(--pale);color:var(--muted)}
.nf-data-search input{width:170px;font-size:12px;color:var(--ink)}
.nf-data-table-card{background:var(--panel);border:1px solid var(--line-soft);border-radius:14px;box-shadow:var(--shadow-card);overflow-x:auto}
.nf-data-table{width:100%;border-collapse:collapse;min-width:720px}
.nf-data-table th{text-align:left;padding:11px 14px;font-size:11.5px;font-weight:500;color:var(--muted);background:var(--surface-recessed);border-bottom:1px solid var(--line-soft)}
.nf-data-table td{padding:12px 14px;font-size:13px;border-bottom:1px solid var(--line-soft);vertical-align:middle}
.nf-data-table th.is-num,.nf-data-table td.is-num{text-align:right;font-variant-numeric:tabular-nums}
.nf-data-work-link{display:inline-flex;align-items:center;gap:7px;max-width:320px;text-align:left;color:var(--ink);font-weight:500}
.nf-data-work-link:hover .nf-data-work-title{color:var(--point);text-decoration:underline}
.nf-data-work-title{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.nf-data-chan-cell{display:inline-flex;align-items:center;gap:7px}
.nf-data-ext-url{display:inline-flex;align-items:center;gap:4px;font-size:12px;color:var(--point);text-decoration:none}
.nf-data-table-empty{padding:42px 20px;text-align:center;color:var(--muted);font-size:13px;display:flex;flex-direction:column;align-items:center;gap:10px}
.nf-data-dialog-overlay{position:fixed;inset:0;z-index:900;background:rgba(15,14,12,.42);backdrop-filter:blur(2px)}
.nf-data-dialog-content{position:fixed;left:50%;top:50%;transform:translate(-50%,-50%);z-index:910;width:min(500px,calc(100vw - 32px));max-height:calc(100vh - 48px);overflow-y:auto;background:var(--panel);color:var(--ink);border:1px solid var(--line);border-radius:16px;padding:22px 24px;box-shadow:var(--shadow-pop);display:flex;flex-direction:column;gap:16px}
.nf-data-dialog-head{display:flex;align-items:flex-start;justify-content:space-between;gap:12px}
.nf-data-dialog-title{margin:0;font-size:16.5px;font-weight:600}
.nf-data-dialog-desc{margin:4px 0 0;font-size:12.5px;color:var(--muted);line-height:1.5}
.nf-data-form{display:flex;flex-direction:column;gap:13px}
.nf-data-form-row{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}
.nf-data-form-row.is-metrics{grid-template-columns:repeat(4,minmax(0,1fr));gap:8px}
.nf-data-field{display:flex;flex-direction:column;gap:5px}
.nf-data-field label{font-size:12px;font-weight:500;color:var(--muted)}
.nf-data-input,.nf-data-textarea{width:100%;border-radius:8px;background:var(--paper);border:1px solid var(--line);padding:7px 10px;font-size:13px;color:var(--ink)}
.nf-data-input{height:34px}
.nf-data-textarea{min-height:64px;resize:vertical}
.nf-data-plat-picker{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:7px}
.nf-data-plat-opt{display:flex;align-items:center;gap:6px;height:34px;padding:0 9px;border-radius:8px;border:1px solid var(--line);background:var(--paper);font-size:12px}
.nf-data-plat-opt.is-picked{border-color:var(--point);background:var(--point-soft);color:var(--point);font-weight:500}
.nf-data-plat-dot{width:8px;height:8px;border-radius:50%;flex:none}
.nf-data-switch-row{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:12px 14px;border-radius:10px;background:var(--surface-recessed);border:1px solid var(--line-soft)}
.nf-data-switch-info{display:flex;flex-direction:column;gap:2px}
.nf-data-switch-title{font-size:13px;font-weight:500}
.nf-data-switch-sub{font-size:11.5px;color:var(--muted)}
.nf-data-time-presets{display:flex;align-items:center;gap:6px;flex-wrap:wrap}
.nf-data-preset-chip{height:25px;padding:0 9px;border-radius:6px;font-size:11.5px;background:var(--pale);color:var(--muted)}
.nf-data-preset-chip.is-active{background:var(--point-soft);color:var(--point)}
.nf-data-sched-log{padding:10px 12px;border-radius:9px;background:var(--pale);font-size:11.5px;color:var(--muted);line-height:1.55}
.nf-data-dialog-foot{display:flex;align-items:center;justify-content:flex-end;gap:8px;padding-top:6px}
`.trim()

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
  const strokeColor = color || 'var(--point)'

  return (
    <svg className="nf-data-spark-svg" viewBox={`0 0 ${width} ${height}`} aria-hidden="true">
      <path
        d={pathD}
        fill="none"
        stroke={strokeColor}
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
        opacity="0.86"
      />
      {last && (
        <circle cx={last.x} cy={last.y} r="2.6" fill={strokeColor} />
      )}
    </svg>
  )
}

export interface DataWorkspaceViewProps {
  sidebarOpen?: boolean
  onToggleSidebar?: () => void
}

export function DataWorkspaceView(_props: DataWorkspaceViewProps) {
  const isConnected = useWorkbenchSelector(() => Boolean(noe.connected))
  const allWorks = useWorkbenchSelector(() => (Array.isArray(noe.allWorks) && noe.allWorks.length ? noe.allWorks : (noe.rows || [])))

  useLayoutEffect(() => {
    if (typeof document === 'undefined') return
    const prod = document.getElementById('nf-product-css')
    if (prod?.textContent?.includes('.nf-data-ws')) return
    if (document.getElementById('nf-data-ws-runtime-style')) return
    const st = document.createElement('style')
    st.id = 'nf-data-ws-runtime-style'
    st.textContent = FALLBACK_DATA_WS_CSS
    document.head.appendChild(st)
  }, [])

  const [rangeDays, setRangeDays] = useState<7 | 30>(30)
  const [overview, setOverview] = useState<MediaOverviewState>(EMPTY_OVERVIEW)
  const [loading, setLoading] = useState(false)
  const [syncing, setSyncing] = useState(false)
  const [syncingAcctId, setSyncingAcctId] = useState('')
  const [openingAcctId, setOpeningAcctId] = useState('')
  const [degraded, setDegraded] = useState('')

  // Works table filter state
  const [selectedAccountId, setSelectedAccountId] = useState('')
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

  // Account create/edit modal
  const [accountModalOpen, setAccountModalOpen] = useState(false)
  const [savingAccount, setSavingAccount] = useState(false)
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

  // Work binding create/edit modal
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
          snapshotsByAccount: res.snapshotsByAccount && typeof res.snapshotsByAccount === 'object' ? res.snapshotsByAccount : {},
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

  useEffect(() => {
    void refresh(rangeDays)
  }, [isConnected, rangeDays, refresh])

  useEffect(() => {
    const onWinChanged = () => { void refresh() }
    window.addEventListener('susie-media-changed', onWinChanged)
    const offRpc = isConnected ? noe.on('media/changed', () => { void refresh() }) : () => {}
    return () => {
      window.removeEventListener('susie-media-changed', onWinChanged)
      try { offRpc?.() } catch {}
    }
  }, [isConnected, refresh])

  // ── Actions ───────────────────────────────────────────────────────────────

  const handleRunSync = async (accountId?: string) => {
    if (!noe.connected) { toast('Hearth 未连接'); return }
    if (accountId) setSyncingAcctId(accountId)
    else setSyncing(true)
    try {
      const res = await noe.request('media.sync.runNow', accountId ? { accountId } : {})
      toast(res?.summary || '已完成渠道数据搜集与快照更新')
      await refresh()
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

  const openAddAccountModal = (defaultPlatformId = 'xiaohongshu') => {
    setAcctForm({
      id: '',
      platformId: defaultPlatformId,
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
    setAccountModalOpen(true)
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
    setAccountModalOpen(true)
  }

  const handleSaveAccount = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!noe.connected) { toast('Hearth 未连接'); return }
    const cleanName = acctForm.displayName.trim() || acctForm.handle.trim()
    if (!cleanName) {
      toast('请填写账号名称')
      return
    }
    setSavingAccount(true)
    try {
      await noe.request('media.account.save', {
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
      toast(acctForm.id ? '渠道账号已更新' : '已添加渠道账号')
      setAccountModalOpen(false)
      await refresh()
      emitLocalMediaChanged()
    } catch (err: any) {
      toast(err?.message || '保存账号失败')
    } finally {
      setSavingAccount(false)
    }
  }

  const handleDeleteAccount = async (acct: ChannelAccountRow) => {
    const ok = await dialog(
      `移除渠道账号「${acct.displayName}」？`,
      '移除后将清空该账号的趋势快照；已关联的历史作品发布去向与线上链接会安全保留，不会修改任何本地文稿。',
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
      toast(err?.message || `打开 ${acct.platformName} 失败`)
    } finally {
      setOpeningAcctId('')
    }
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

  const handleOpenWorkPreview = (b: WorkBindingRow) => {
    window.dispatchEvent(
      new CustomEvent('susie-open-work-preview', {
        detail: {
          spaceId: b.spaceId || noe.space?.id || '',
          workId: b.workId,
          title: b.workTitle || '未命名作品',
        },
      }),
    )
  }

  // ── Derived Filters ───────────────────────────────────────────────────────

  const selectedAccount = useMemo(
    () => overview.accounts.find(a => a.id === selectedAccountId) || null,
    [overview.accounts, selectedAccountId],
  )

  const statusCounts = useMemo(() => {
    const active = overview.bindings.filter(b => b.status !== 'archived')
    return {
      all: active.length,
      published: active.filter(b => b.status === 'published').length,
      draft_filled: active.filter(b => b.status === 'draft_filled').length,
      planned: active.filter(b => b.status === 'planned').length,
    }
  }, [overview.bindings])

  const filteredBindings = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    return overview.bindings.filter(b => {
      if (b.status === 'archived') return false
      if (selectedAccountId && b.accountId !== selectedAccountId) return false
      if (platformFilter !== 'all' && b.platformId !== platformFilter) return false
      if (statusFilter !== 'all' && b.status !== statusFilter) return false
      if (q) {
        const hay = `${b.workTitle} ${b.accountName} ${b.accountHandle} ${b.platformName} ${b.note}`.toLowerCase()
        if (!hay.includes(q)) return false
      }
      return true
    })
  }, [overview.bindings, selectedAccountId, platformFilter, statusFilter, searchQuery])

  const { summary, schedule } = overview
  const netDelta = summary.netFollowersDelta

  return (
    <div className="nf-data-ws">
      <div className="nf-data-scroll">
        <div className="nf-data-inner">
          {/* 1. Header */}
          <header className="nf-data-header">
            <div className="nf-data-title-group">
              <div className="nf-data-title-row">
                <h1 className="nf-data-title">数据</h1>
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
              <p className="nf-data-sub">
                多平台自媒体矩阵资产、粉丝趋势快照与作品发布去向账本（独立外挂存储，零侵入本地 Markdown 文稿）
              </p>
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
                  {schedule.enabled ? `定时自动搜集 · 每日 ${schedule.dailyTime}` : '定时自动搜集 · 已暂停'}
                </span>
                <span className="nf-data-sched-meta">
                  ({fmtRelativeTime(schedule.lastRunAt)})
                </span>
              </button>

              <button
                type="button"
                className="nf-data-btn"
                disabled={syncing || loading}
                onClick={() => handleRunSync()}
              >
                <RefreshCw size={14} className={syncing ? 'nf-data-spin' : ''} />
                <span>{syncing ? '搜集中…' : '立即搜集'}</span>
              </button>

              <button
                type="button"
                className="nf-data-btn is-primary"
                onClick={() => openAddAccountModal()}
              >
                <Plus size={14} />
                <span>添加渠道账号</span>
              </button>
            </div>
          </header>

          {degraded && (
            <div className="nf-data-notice" role="status">
              <AlertCircle size={15} />
              <span>{degraded}</span>
              <button type="button" className="nf-data-btn is-sm" onClick={() => refresh()}>
                重试
              </button>
            </div>
          )}

          {/* 2. Summary Bar (4 Stat Cards) */}
          <section className="nf-data-summary-grid" aria-label="渠道与分发核心指标">
            <div className="nf-data-stat-card">
              <div className="nf-data-stat-head">
                <span>持有渠道账号</span>
                <span className="nf-data-stat-ico"><Layers size={14} /></span>
              </div>
              <div className="nf-data-stat-main">
                <span className="nf-data-stat-val">{summary.accountCount}</span>
                <span className="nf-data-stat-unit">个账号</span>
              </div>
              <div className="nf-data-stat-foot">
                覆盖 {summary.platformCount} 个内容平台 · 支持同平台多矩阵号
              </div>
            </div>

            <div className="nf-data-stat-card">
              <div className="nf-data-stat-head">
                <span>全网总粉丝</span>
                <span className="nf-data-stat-ico"><Users size={14} /></span>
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
                <span>已发布 / 绑定作品</span>
                <span className="nf-data-stat-ico"><FileText size={14} /></span>
              </div>
              <div className="nf-data-stat-main">
                <span className="nf-data-stat-val">{summary.publishedBindingsCount}</span>
                <span className="nf-data-stat-unit">条已发</span>
              </div>
              <div className="nf-data-stat-foot">
                累计关联 {summary.totalBoundWorksCount} 篇本地独立作品
              </div>
            </div>

            <div className="nf-data-stat-card">
              <div className="nf-data-stat-head">
                <span>累计阅读播放 / 互动</span>
                <span className="nf-data-stat-ico"><TrendingUp size={14} /></span>
              </div>
              <div className="nf-data-stat-main">
                <span className="nf-data-stat-val">{fmtCompact(summary.totalViews)}</span>
                <span className="nf-data-stat-unit">阅读/播放</span>
              </div>
              <div className="nf-data-stat-foot">
                累计互动 {fmtCompact(summary.totalInteractions)}（点赞 · 评论 · 收藏 · 转发）
              </div>
            </div>
          </section>

          {/* 3. Channel Accounts Grid */}
          <section className="nf-data-sec" aria-label="渠道账号矩阵">
            <div className="nf-data-sec-head">
              <div className="nf-data-sec-title-wrap">
                <h2 className="nf-data-sec-title">渠道账号（{overview.accounts.length}）</h2>
                <span className="nf-data-sec-hint">
                  点击账号卡片可联动筛选下方作品分发表现
                </span>
              </div>
              {selectedAccount && (
                <button
                  type="button"
                  className="nf-data-btn is-sm"
                  onClick={() => setSelectedAccountId('')}
                >
                  <X size={12} />
                  <span>清除账号筛选：{selectedAccount.displayName}</span>
                </button>
              )}
            </div>

            {overview.accounts.length === 0 ? (
              <div className="nf-data-empty-card">
                <div className="nf-data-empty-dots">
                  {PUBLISH_PLATFORMS.map(p => (
                    <span
                      key={p.id}
                      className="nf-data-empty-chip"
                      style={{
                        background: `color-mix(in srgb, ${p.color} 13%, transparent)`,
                        color: p.color,
                      }}
                    >
                      {p.short}
                    </span>
                  ))}
                </div>
                <h3>还没有登记任何自媒体渠道账号</h3>
                <p>
                  将你的公众号、小红书、B站、知乎、抖音、微博、X 或即刻账号加入账本（同一平台可添加多个矩阵账号），即可每日自动记录粉丝增长趋势并追踪每篇作品的发布去向。
                </p>
                <button
                  type="button"
                  className="nf-data-btn is-point"
                  onClick={() => openAddAccountModal('xiaohongshu')}
                >
                  <Plus size={14} />
                  <span>+ 添加第一个平台账号</span>
                </button>
              </div>
            ) : (
              <div className="nf-data-acct-grid">
                {overview.accounts.map(acct => {
                  const selected = selectedAccountId === acct.id
                  const acctDelta = rangeDays === 7
                    ? (acct.delta7d ?? acct.followersDelta)
                    : (acct.delta30d ?? acct.followersDelta)
                  const snaps = overview.snapshotsByAccount[acct.id] || []
                  const busyOpen = openingAcctId === acct.id
                  const busySync = syncingAcctId === acct.id

                  return (
                    <article
                      key={acct.id}
                      className={'nf-data-acct-card ' + (selected ? 'is-selected' : '')}
                      onClick={() => setSelectedAccountId(prev => (prev === acct.id ? '' : acct.id))}
                    >
                      <div className="nf-data-acct-top">
                        <div className="nf-data-acct-ident">
                          <span
                            className="nf-data-plat-avatar"
                            style={{
                              background: `color-mix(in srgb, ${acct.color} 14%, transparent)`,
                              color: acct.color,
                            }}
                          >
                            {(acct.platformShort || acct.platformName || '号').slice(0, 3)}
                          </span>
                          <div className="nf-data-acct-names">
                            <div className="nf-data-acct-name-line">
                              <span className="nf-data-acct-name">{acct.displayName}</span>
                              <span
                                className="nf-data-plat-tag"
                                style={{
                                  background: `color-mix(in srgb, ${acct.color} 12%, transparent)`,
                                  color: acct.color,
                                }}
                              >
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
                        <span>已发布 <strong>{acct.publishedWorksCount}</strong> 篇</span>
                        <span>关联去向 <strong>{acct.boundWorksCount}</strong> 条</span>
                        <span>阅读/播放 <strong>{fmtCompact(acct.totalViews)}</strong></span>
                      </div>

                      <div className="nf-data-acct-foot" onClick={e => e.stopPropagation()}>
                        <button
                          type="button"
                          className="nf-data-open-creator"
                          disabled={busyOpen}
                          onClick={() => handleOpenCreatorCenter(acct)}
                        >
                          <span>{busyOpen ? '打开中…' : '打开创作者后台'}</span>
                          <ExternalLink size={12} />
                        </button>

                        <div className="nf-data-acct-tools">
                          <button
                            type="button"
                            className="nf-data-icon-btn"
                            title="单独搜集此账号快照"
                            disabled={busySync || syncing}
                            onClick={() => handleRunSync(acct.id)}
                          >
                            <RefreshCw size={13.5} className={busySync ? 'nf-data-spin' : ''} />
                          </button>
                          <button
                            type="button"
                            className="nf-data-icon-btn"
                            title="编辑账号信息与指标"
                            onClick={() => openEditAccountModal(acct)}
                          >
                            <Pencil size={13.5} />
                          </button>
                          <button
                            type="button"
                            className="nf-data-icon-btn is-danger"
                            title="移除渠道账号"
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

          {/* 4. Works Distribution & Performance Table */}
          <section className="nf-data-sec" aria-label="作品分发与表现明细">
            <div className="nf-data-sec-head">
              <div className="nf-data-sec-title-wrap">
                <h2 className="nf-data-sec-title">作品分发与表现明细</h2>
                <span className="nf-data-sec-hint">
                  点击作品标题可直接打开单篇双栏预览详情
                </span>
              </div>

              <button
                type="button"
                className="nf-data-btn is-sm"
                onClick={openCreateBindingModal}
              >
                <Plus size={13} />
                <span>登记作品去向</span>
              </button>
            </div>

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
                {selectedAccount && (
                  <button
                    type="button"
                    className="nf-data-active-acct-chip"
                    onClick={() => setSelectedAccountId('')}
                    title="点击取消该账号筛选"
                  >
                    <Filter size={11.5} />
                    <span>{selectedAccount.platformShort} · {selectedAccount.displayName}</span>
                    <X size={12} />
                  </button>
                )}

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

                <label className="nf-data-search">
                  <Search size={13} />
                  <input
                    type="search"
                    placeholder="搜索作品标题或账号…"
                    value={searchQuery}
                    onChange={e => setSearchQuery(e.target.value)}
                  />
                </label>
              </div>
            </div>

            <div className="nf-data-table-card">
              {filteredBindings.length === 0 ? (
                <div className="nf-data-table-empty">
                  <BarChart3 size={22} opacity={0.45} />
                  <span>
                    {overview.bindings.length === 0
                      ? '暂无作品分发记录。你可以在作品库打开任一作品的右侧「发布去向」绑定，或点击右上方「登记作品去向」。'
                      : '当前筛选条件下没有匹配的作品分发记录。'}
                  </span>
                </div>
              ) : (
                <table className="nf-data-table">
                  <thead>
                    <tr>
                      <th>作品标题</th>
                      <th>分发渠道与账号</th>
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
                            onClick={() => handleOpenWorkPreview(b)}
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
                        <td>
                          <div className="nf-data-chan-cell">
                            <span
                              className="nf-data-plat-tag"
                              style={{
                                background: `color-mix(in srgb, ${b.color} 13%, transparent)`,
                                color: b.color,
                              }}
                            >
                              {b.platformShort}
                            </span>
                            <span className="nf-data-chan-acct">
                              {b.accountName || (b.accountHandle ? `@${b.accountHandle}` : b.platformName)}
                            </span>
                          </div>
                        </td>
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
          </section>
        </div>
      </div>

      {/* Modal 1: Auto-Collection Schedule Settings */}
      <Dialog.Root open={scheduleModalOpen} onOpenChange={setScheduleModalOpen}>
        <Dialog.Portal>
          <Dialog.Overlay className="nf-data-dialog-overlay" />
          <Dialog.Content className="nf-data-dialog-content">
            <div className="nf-data-dialog-head">
              <div>
                <Dialog.Title className="nf-data-dialog-title">定时自动搜集设置</Dialog.Title>
                <Dialog.Description className="nf-data-dialog-desc">
                  Susie 每日在后台以严格只读方式刷新各平台粉丝与作品快照，绝不触发发布操作，也绝不改动本地文稿。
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
                  <span className="nf-data-switch-title">启用 AI 每日定时自动搜集</span>
                  <span className="nf-data-switch-sub">优先复用本机 ego lite 登录态提取创作者中心与公开主页指标</span>
                </div>
                <Toggle
                  checked={schedDraft.enabled}
                  label="启用 AI 每日定时自动搜集"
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
                    <option value={1440}>每日一次（24 小时）</option>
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
                <div>最近执行：{schedule.lastRunAt ? `${new Date(schedule.lastRunAt).toLocaleString('zh-CN', { hour12: false })}（${fmtRelativeTime(schedule.lastRunAt)}）` : '尚未自动执行'}</div>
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

      {/* Modal 2: Create / Edit Channel Account */}
      <Dialog.Root open={accountModalOpen} onOpenChange={setAccountModalOpen}>
        <Dialog.Portal>
          <Dialog.Overlay className="nf-data-dialog-overlay" />
          <Dialog.Content className="nf-data-dialog-content">
            <div className="nf-data-dialog-head">
              <div>
                <Dialog.Title className="nf-data-dialog-title">
                  {acctForm.id ? '编辑渠道账号' : '添加自媒体渠道账号'}
                </Dialog.Title>
                <Dialog.Description className="nf-data-dialog-desc">
                  同一平台可添加多个不同定位的账号（例如主号与垂类矩阵号）。
                </Dialog.Description>
              </div>
              <Dialog.Close asChild>
                <button type="button" className="nf-data-icon-btn" aria-label="关闭">
                  <X size={15} />
                </button>
              </Dialog.Close>
            </div>

            <form className="nf-data-form" onSubmit={handleSaveAccount}>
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
                      <span className="nf-data-plat-dot" style={{ background: p.color }} />
                      <span>{p.short}</span>
                    </button>
                  ))}
                </div>
              </div>

              <div className="nf-data-form-row">
                <div className="nf-data-field">
                  <label htmlFor="nf-acct-name">账号显示名称 *</label>
                  <input
                    id="nf-acct-name"
                    className="nf-data-input"
                    placeholder="如：思维燃烧 / 读书矩阵号"
                    value={acctForm.displayName}
                    onChange={e => setAcctForm(f => ({ ...f, displayName: e.target.value }))}
                    required
                  />
                </div>
                <div className="nf-data-field">
                  <label htmlFor="nf-acct-handle">账号标识 / @Handle</label>
                  <input
                    id="nf-acct-handle"
                    className="nf-data-input"
                    placeholder="如：susie_notes（选填）"
                    value={acctForm.handle}
                    onChange={e => setAcctForm(f => ({ ...f, handle: e.target.value }))}
                  />
                </div>
              </div>

              <div className="nf-data-field">
                <label htmlFor="nf-acct-url">公开主页链接（用于只读自动采集粉丝与阅读数据，选填）</label>
                <input
                  id="nf-acct-url"
                  type="url"
                  className="nf-data-input"
                  placeholder="https://..."
                  value={acctForm.homeUrl}
                  onChange={e => setAcctForm(f => ({ ...f, homeUrl: e.target.value }))}
                />
              </div>

              <div className="nf-data-form-row is-metrics">
                <div className="nf-data-field">
                  <label htmlFor="nf-acct-fans">当前粉丝数</label>
                  <input
                    id="nf-acct-fans"
                    type="number"
                    min={0}
                    className="nf-data-input"
                    value={acctForm.followers}
                    onChange={e => setAcctForm(f => ({ ...f, followers: e.target.value }))}
                  />
                </div>
                <div className="nf-data-field">
                  <label htmlFor="nf-acct-posts">累计作品数</label>
                  <input
                    id="nf-acct-posts"
                    type="number"
                    min={0}
                    className="nf-data-input"
                    value={acctForm.totalPosts}
                    onChange={e => setAcctForm(f => ({ ...f, totalPosts: e.target.value }))}
                  />
                </div>
                <div className="nf-data-field">
                  <label htmlFor="nf-acct-views">累计阅读/播放</label>
                  <input
                    id="nf-acct-views"
                    type="number"
                    min={0}
                    className="nf-data-input"
                    value={acctForm.totalViews}
                    onChange={e => setAcctForm(f => ({ ...f, totalViews: e.target.value }))}
                  />
                </div>
                <div className="nf-data-field">
                  <label htmlFor="nf-acct-inter">累计获赞/互动</label>
                  <input
                    id="nf-acct-inter"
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
                  <label htmlFor="nf-acct-login">后台登录态标记</label>
                  <select
                    id="nf-acct-login"
                    className="nf-data-input"
                    value={acctForm.loginStatus}
                    onChange={e => setAcctForm(f => ({ ...f, loginStatus: e.target.value as any }))}
                  >
                    <option value="unknown">待校验</option>
                    <option value="ready">已登录就绪</option>
                    <option value="expired">需重新登录</option>
                  </select>
                </div>
                <div className="nf-data-field">
                  <label htmlFor="nf-acct-notes">账号定位备注</label>
                  <input
                    id="nf-acct-notes"
                    className="nf-data-input"
                    placeholder="如：深度长文首发号"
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
                  {savingAccount ? '保存中…' : (acctForm.id ? '保存修改' : '添加账号')}
                </button>
              </div>
            </form>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>

      {/* Modal 3: Create / Quick-Edit Work Binding */}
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
                  记录单篇作品在目标平台/账号的发布状态、线上链接与阅读互动指标。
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
                        {a.platformShort} · {a.displayName}{a.handle ? ` (@${a.handle})` : ''}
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
