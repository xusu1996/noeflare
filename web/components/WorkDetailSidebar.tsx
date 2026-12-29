import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Check, ExternalLink, File, Film, Folder, FolderOpen, Hash,
  Image as ImageIcon, Link2, Music, Paperclip, PenLine, Plus,
  Quote, Send, Trash2, X
} from 'lucide-react'
import { buildLocalPreviewUrl } from '../ArtifactPane.jsx'
import { formatCorpusOriginFull, workCategoryLabel, workCategoryOf } from '../corpus-utils.js'
import { PUBLISH_PLATFORMS } from '../extensions/PublishPluginPanel.jsx'
import { noe } from '../hearth.js'
import { fileManagerShort } from '../platform.js'
import { desk as d } from '../services/desk.js'
import { toast } from '../ui.js'

export interface WorkDetailMeta {
  spaceId: string
  spaceName: string
  spacePath: string
  workId: string
  title: string
  kind: string
  topic: string
  rel: string
  folder: string
  mtimeMs: number
  wordCount: number
  rawBody: string
  version: string
  citedQids: string[]
}

export interface WorkDetailSidebarProps {
  work: WorkDetailMeta
  attachments: string[]
  onAttachmentsChange: (next: string[]) => void
  onTopicChange: (nextTopic: string) => void
  onSelectAttachment?: (absPath: string) => void
  onClose: () => void
}

type BindingStatus = 'planned' | 'draft_filled' | 'published' | 'archived'
type RawMaterialKind = 'text' | 'image' | 'video' | 'audio' | 'other'

interface PlatformMeta {
  id: string
  name: string
  short: string
  color: string
}

interface NormalizedAccount {
  id: string
  platformId: string
  platformName: string
  platformShort: string
  color: string
  displayName: string
  handle: string
  homeUrl: string
}

interface NormalizedBinding {
  id: string
  workId: string
  spaceId: string
  accountId: string
  accountName: string
  accountHandle: string
  platformId: string
  platformName: string
  platformShort: string
  color: string
  status: BindingStatus
  publishedUrl: string
  views: number
  likes: number
  comments: number
  saves: number
  note: string
}

interface ResolvedCitation {
  qid: string
  found: boolean
  kind: RawMaterialKind
  text: string
  note: string
  fileName: string
  previewImageUrl: string
  originText: string
  originUrl: string
}

const PLATFORMS: PlatformMeta[] = (PUBLISH_PLATFORMS as PlatformMeta[]) || []
const PLATFORM_MAP = new Map<string, PlatformMeta>(PLATFORMS.map(p => [p.id, p]))

const STATUS_OPTIONS: Array<[ Exclude<BindingStatus, 'archived'>, string ]> = [
  ['planned', '计划发布'],
  ['draft_filled', '已填草稿箱'],
  ['published', '已发布'],
]

const STATUS_LABELS: Record<BindingStatus, string> = {
  planned: '计划发布',
  draft_filled: '已填草稿箱',
  published: '已发布',
  archived: '已归档',
}

const MATERIAL_KIND_LABELS: Record<RawMaterialKind, string> = {
  text: '语料',
  image: '图料',
  video: '视频',
  audio: '音频',
  other: '其他',
}

function getPlatformMeta(platformId: string): PlatformMeta {
  const hit = PLATFORM_MAP.get(platformId)
  if (hit) return hit
  return {
    id: platformId || 'custom',
    name: platformId || '外部平台',
    short: (platformId || '平台').slice(0, 3),
    color: '#706f67',
  }
}

function isNeutralDarkPlat(platformId: string): boolean {
  return platformId === 'douyin' || platformId === 'x'
}

function formatHandle(raw: string): string {
  const clean = String(raw || '').trim()
  if (!clean) return ''
  return clean.startsWith('@') ? clean : `@${clean}`
}

function normalizeStatus(raw: unknown): BindingStatus {
  const s = String(raw || '').trim()
  if (s === 'draft_filled' || s === 'published' || s === 'archived') return s
  return 'planned'
}

function normalizeAccount(raw: any): NormalizedAccount {
  const platformId = String(raw?.platformId ?? raw?.platform_id ?? 'wechat_mp')
  const plat = getPlatformMeta(platformId)
  return {
    id: String(raw?.id ?? ''),
    platformId,
    platformName: String(raw?.platformName ?? raw?.platform_name ?? plat.name),
    platformShort: String(raw?.platformShort ?? raw?.platform_short ?? plat.short),
    color: String(raw?.color ?? plat.color),
    displayName: String(raw?.displayName ?? raw?.display_name ?? raw?.name ?? plat.name),
    handle: String(raw?.handle ?? ''),
    homeUrl: String(raw?.homeUrl ?? raw?.home_url ?? ''),
  }
}

function normalizeBinding(raw: any, accountMap: Map<string, NormalizedAccount>): NormalizedBinding {
  const accountId = String(raw?.accountId ?? raw?.account_id ?? '')
  const linkedAcc = accountId ? accountMap.get(accountId) : undefined
  const platformId = String(raw?.platformId ?? raw?.platform_id ?? linkedAcc?.platformId ?? 'wechat_mp')
  const plat = getPlatformMeta(platformId)
  return {
    id: String(raw?.id ?? ''),
    workId: String(raw?.workId ?? raw?.work_id ?? ''),
    spaceId: String(raw?.spaceId ?? raw?.space_id ?? ''),
    accountId,
    accountName: String(raw?.accountName ?? raw?.account_name ?? linkedAcc?.displayName ?? ''),
    accountHandle: String(raw?.accountHandle ?? raw?.account_handle ?? raw?.handle ?? linkedAcc?.handle ?? ''),
    platformId,
    platformName: String(raw?.platformName ?? raw?.platform_name ?? plat.name),
    platformShort: String(raw?.platformShort ?? raw?.platform_short ?? plat.short),
    color: String(raw?.color ?? plat.color),
    status: normalizeStatus(raw?.status),
    publishedUrl: String(raw?.publishedUrl ?? raw?.published_url ?? ''),
    views: Math.max(0, Number(raw?.views) || 0),
    likes: Math.max(0, Number(raw?.likes) || 0),
    comments: Math.max(0, Number(raw?.comments) || 0),
    saves: Math.max(0, Number(raw?.saves) || 0),
    note: String(raw?.note ?? ''),
  }
}

function normalizeHttpUrl(raw: string): string {
  const trimmed = String(raw || '').trim()
  if (!trimmed) return ''
  const withProto = /^https?:\/\//i.test(trimmed)
    ? trimmed
    : (/^[a-z0-9.-]+\.[a-z]{2,}(?:\/|$)/i.test(trimmed) ? `https://${trimmed}` : '')
  if (!withProto) return ''
  try {
    const u = new URL(withProto)
    if ((u.protocol === 'http:' || u.protocol === 'https:') && u.hostname && !u.username && !u.password) {
      return u.href
    }
  } catch {}
  return ''
}

function openExternalUrl(rawUrl: string) {
  const safe = normalizeHttpUrl(rawUrl)
  if (!safe) {
    toast('链接格式无效，请使用 http:// 或 https:// 链接')
    return
  }
  window.open(safe, '_blank', 'noopener,noreferrer')
}

function formatHostLabel(rawUrl: string): string {
  try {
    const u = new URL(normalizeHttpUrl(rawUrl) || rawUrl)
    return u.hostname.replace(/^www\./, '')
  } catch {
    return '查看线上链接'
  }
}

function formatCount(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return '0'
  if (n >= 10000) return `${(n / 10000).toFixed(n >= 100000 ? 0 : 1).replace(/\.0$/, '')}w`
  return n.toLocaleString('zh-CN')
}

function formatDateTime(ms: number): string {
  if (!ms || !Number.isFinite(ms)) return '—'
  try {
    return new Date(ms).toLocaleString('zh-CN', {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    })
  } catch {
    return '—'
  }
}

function fileBaseName(p: string): string {
  return String(p || '').split(/[\\/]/).filter(Boolean).pop() || String(p || '')
}

function classifyAttachmentKind(p: string): 'video' | 'image' | 'other' {
  const lower = String(p || '').toLowerCase()
  if (/\.(mp4|mov|webm|m4v)(\?|$)/.test(lower)) return 'video'
  if (/\.(png|jpe?g|webp|gif|svg|avif|bmp)(\?|$)/.test(lower)) return 'image'
  return 'other'
}

function resolveAbsAttachmentPath(rawPath: string, spacePath: string): string {
  const clean = String(rawPath || '').trim()
  if (!clean) return ''
  if (clean.startsWith('/') || /^[a-zA-Z]:[\\/]/.test(clean) || /^(nf-local|https?|data|blob):/i.test(clean)) {
    return clean
  }
  if (spacePath) {
    return `${spacePath.replace(/[\\/]+$/, '')}/${clean.replace(/^[\\/]+/, '')}`
  }
  return clean
}

function resolveMaterialKind(item: any): RawMaterialKind {
  const t = String(item?.mediaType || '').toLowerCase()
  if (t === 'text' || t === 'image' || t === 'video' || t === 'audio' || t === 'other') return t
  const mime = String(item?.media?.mime || '').toLowerCase()
  const pathHint = String(item?.media?.fileName || item?.media?.absPath || item?.media?.relPath || '').toLowerCase()
  if (mime.startsWith('image/') || /\.(png|jpe?g|webp|gif|svg|avif|bmp)$/.test(pathHint)) return 'image'
  if (mime.startsWith('video/') || /\.(mp4|mov|webm|m4v|mkv)$/.test(pathHint)) return 'video'
  if (mime.startsWith('audio/') || /\.(mp3|wav|m4a|flac|aac|ogg|opus)$/.test(pathHint)) return 'audio'
  if (item?.media && (mime || pathHint)) return 'other'
  return 'text'
}

function toResolvedCitation(qid: string, item: any): ResolvedCitation {
  if (!item) {
    return {
      qid,
      found: false,
      kind: 'text',
      text: '',
      note: '',
      fileName: '',
      previewImageUrl: '',
      originText: '',
      originUrl: '',
    }
  }
  const kind = resolveMaterialKind(item)
  const mediaAbs = String(item.media?.absPath || '').trim()
  const fileName = String(item.media?.fileName || (mediaAbs ? fileBaseName(mediaAbs) : '') || (item.media?.relPath ? fileBaseName(item.media.relPath) : '')).trim()
  const previewImageUrl = kind === 'image' && mediaAbs ? buildLocalPreviewUrl(mediaAbs) : ''
  const originUrl = normalizeHttpUrl(String(item.originUrl || item.media?.externalUrl || ''))
  return {
    qid: String(item.qid || qid).toLowerCase(),
    found: true,
    kind,
    text: String(item.text || '').trim(),
    note: String(item.note || '').trim(),
    fileName,
    previewImageUrl,
    originText: formatCorpusOriginFull(item),
    originUrl,
  }
}

function emitMediaChanged() {
  window.dispatchEvent(new CustomEvent('susie-media-changed'))
}

export function WorkDetailSidebar({
  work,
  attachments,
  onAttachmentsChange,
  onTopicChange,
  onSelectAttachment,
  onClose,
}: WorkDetailSidebarProps) {
  // ---- Section 1: 发布去向 state ----
  const [accounts, setAccounts] = useState<NormalizedAccount[]>([])
  const [bindings, setBindings] = useState<NormalizedBinding[]>([])
  const [loadingMedia, setLoadingMedia] = useState(false)

  // Add binding inline form
  const [addOpen, setAddOpen] = useState(false)
  const [quickAccountMode, setQuickAccountMode] = useState(false)
  const [selectedAccountId, setSelectedAccountId] = useState('')
  const [newAccPlatformId, setNewAccPlatformId] = useState<string>(PLATFORMS[0]?.id || 'wechat_mp')
  const [newAccName, setNewAccName] = useState('')
  const [newAccHandle, setNewAccHandle] = useState('')
  const [addStatus, setAddStatus] = useState<Exclude<BindingStatus, 'archived'>>('planned')
  const [addUrl, setAddUrl] = useState('')
  const [savingBind, setSavingBind] = useState(false)

  // Edit existing binding inline state
  const [editingBindId, setEditingBindId] = useState<string | null>(null)
  const [editDraft, setEditDraft] = useState<{
    accountId: string
    platformId: string
    status: BindingStatus
    publishedUrl: string
    views: string
    likes: string
    comments: string
  } | null>(null)
  const [dispatchingId, setDispatchingId] = useState<string | null>(null)

  // ---- Section 2: 作品信息 (所属系列 & 附件) state ----
  const [editingTopic, setEditingTopic] = useState(false)
  const [topicDraft, setTopicDraft] = useState(work.topic || '')
  const [savingTopic, setSavingTopic] = useState(false)
  const [savingAttach, setSavingAttach] = useState(false)
  const attachInputRef = useRef<HTMLInputElement>(null)
  const topicInputRef = useRef<HTMLInputElement>(null)

  // ---- Section 3: 引用的原料 state ----
  const [citations, setCitations] = useState<ResolvedCitation[]>([])

  useEffect(() => {
    setTopicDraft(work.topic || '')
  }, [work.topic])

  const existingSeries = useMemo(() => {
    const names = new Set<string>()
    const rows: any[] = Array.isArray((noe as any).allWorks) && (noe as any).allWorks.length
      ? (noe as any).allWorks
      : (typeof d.gallery === 'function' ? d.gallery() : [])
    for (const r of rows) {
      const t = String(r?.topic || '').trim()
      if (t) names.add(t)
    }
    return Array.from(names).sort((a, b) => a.localeCompare(b, 'zh-CN'))
  }, [work.topic, work.workId])

  const loadBindingsAndAccounts = useCallback(async (syncAttachments = false) => {
    if (!noe.connected || !work.workId) {
      setAccounts([])
      setBindings([])
      return
    }
    setLoadingMedia(true)
    try {
      const [accRes, bindRes] = await Promise.allSettled([
        noe.request('media.account.list', {}),
        noe.request('media.binding.listForWork', { workId: work.workId, spaceId: work.spaceId }),
      ])

      let nextAccounts: NormalizedAccount[] = []
      if (accRes.status === 'fulfilled' && accRes.value) {
        const rawAccList = Array.isArray(accRes.value)
          ? accRes.value
          : (Array.isArray(accRes.value?.accounts) ? accRes.value.accounts : (Array.isArray(accRes.value?.items) ? accRes.value.items : []))
        nextAccounts = rawAccList.map(normalizeAccount).filter((a: NormalizedAccount) => Boolean(a.id))
      }
      setAccounts(nextAccounts)
      const accMap = new Map(nextAccounts.map(a => [a.id, a]))

      if (bindRes.status === 'fulfilled' && bindRes.value) {
        const val = bindRes.value
        const rawBinds = Array.isArray(val)
          ? val
          : (Array.isArray(val?.bindings) ? val.bindings : [])
        setBindings(rawBinds.map((b: any) => normalizeBinding(b, accMap)))
        if (syncAttachments && Array.isArray(val?.attachments)) {
          onAttachmentsChange(val.attachments.map((p: any) => String(p || '').trim()).filter(Boolean))
        }
      } else {
        setBindings([])
      }
    } catch {
      setAccounts([])
      setBindings([])
    } finally {
      setLoadingMedia(false)
    }
  }, [work.workId, work.spaceId, onAttachmentsChange])

  useEffect(() => {
    loadBindingsAndAccounts(true)
    const handleSync = () => { loadBindingsAndAccounts(true) }
    window.addEventListener('susie-media-changed', handleSync)
    const offNoe = typeof noe.on === 'function' ? noe.on('media/changed', handleSync) : null
    return () => {
      window.removeEventListener('susie-media-changed', handleSync)
      if (typeof offNoe === 'function') offNoe()
    }
  }, [loadBindingsAndAccounts])

  // Open add form cleanly: if no accounts exist yet, default directly into quick-create mode
  function openAddBindingForm() {
    setAddOpen(true)
    setAddStatus('planned')
    setAddUrl('')
    if (accounts.length === 0) {
      setQuickAccountMode(true)
      setSelectedAccountId('')
    } else {
      setQuickAccountMode(false)
      if (!selectedAccountId || !accounts.some(a => a.id === selectedAccountId)) {
        setSelectedAccountId(accounts[0].id)
      }
    }
  }

  async function handleCreateQuickAccountOnly() {
    if (!noe.connected) { toast('尚未连接 Hearth 内核'); return }
    const cleanName = newAccName.trim()
    if (!cleanName) { toast('请输入渠道账号名称'); return }
    setSavingBind(true)
    try {
      const created = await noe.request('media.account.save', {
        platformId: newAccPlatformId,
        displayName: cleanName,
        handle: newAccHandle.trim().replace(/^@+/, ''),
      })
      const norm = normalizeAccount(created?.account || created)
      await loadBindingsAndAccounts(false)
      if (norm.id) setSelectedAccountId(norm.id)
      setQuickAccountMode(false)
      setNewAccName('')
      setNewAccHandle('')
      emitMediaChanged()
      toast(`已添加渠道账号「${cleanName}」`)
    } catch (e: any) {
      toast(e?.message || '创建渠道账号失败')
    } finally {
      setSavingBind(false)
    }
  }

  async function handleSaveNewBinding(e: React.FormEvent) {
    e.preventDefault()
    if (savingBind) return
    if (!noe.connected) { toast('尚未连接 Hearth 内核'); return }
    const rawUrl = addUrl.trim()
    const validUrl = rawUrl ? normalizeHttpUrl(rawUrl) : ''
    if (rawUrl && !validUrl) {
      toast('请填写有效的 http:// 或 https:// 发布链接')
      return
    }

    setSavingBind(true)
    try {
      let accountId = selectedAccountId
      let platformId = accounts.find(a => a.id === accountId)?.platformId || newAccPlatformId

      if (quickAccountMode || !accountId) {
        const cleanName = newAccName.trim()
        if (!cleanName) {
          toast('请先填写要绑定的渠道账号名称')
          setSavingBind(false)
          return
        }
        const created = await noe.request('media.account.save', {
          platformId: newAccPlatformId,
          displayName: cleanName,
          handle: newAccHandle.trim().replace(/^@+/, ''),
        })
        const norm = normalizeAccount(created?.account || created)
        accountId = norm.id
        platformId = norm.platformId || newAccPlatformId
      }

      await noe.request('media.binding.save', {
        workId: work.workId,
        spaceId: work.spaceId,
        workTitle: work.title,
        workKind: work.kind,
        accountId,
        platformId,
        status: addStatus,
        publishedUrl: validUrl,
      })
      setAddOpen(false)
      setNewAccName('')
      setNewAccHandle('')
      setAddUrl('')
      await loadBindingsAndAccounts(false)
      emitMediaChanged()
      toast('已绑定发布去向')
    } catch (err: any) {
      toast(err?.message || '保存发布去向失败')
    } finally {
      setSavingBind(false)
    }
  }

  async function handleQuickStatusChange(b: NormalizedBinding, nextStatus: BindingStatus) {
    if (!noe.connected) { toast('尚未连接 Hearth 内核'); return }
    const prev = bindings
    setBindings(list => list.map(item => item.id === b.id ? { ...item, status: nextStatus } : item))
    try {
      await noe.request('media.binding.save', {
        id: b.id,
        workId: work.workId,
        spaceId: work.spaceId,
        workTitle: work.title,
        workKind: work.kind,
        accountId: b.accountId,
        platformId: b.platformId,
        status: nextStatus,
        publishedUrl: b.publishedUrl,
        views: b.views,
        likes: b.likes,
        comments: b.comments,
        saves: b.saves,
        note: b.note,
      })
      emitMediaChanged()
      toast(`已更新为「${STATUS_LABELS[nextStatus]}」`)
    } catch (err: any) {
      setBindings(prev)
      toast(err?.message || '更新发布状态失败')
    }
  }

  function startEditBinding(b: NormalizedBinding) {
    setEditingBindId(b.id)
    setEditDraft({
      accountId: b.accountId,
      platformId: b.platformId,
      status: b.status,
      publishedUrl: b.publishedUrl,
      views: b.views > 0 ? String(b.views) : '',
      likes: b.likes > 0 ? String(b.likes) : '',
      comments: b.comments > 0 ? String(b.comments) : '',
    })
  }

  async function handleSaveBindingEdit(b: NormalizedBinding) {
    if (!editDraft || savingBind) return
    if (!noe.connected) { toast('尚未连接 Hearth 内核'); return }
    const rawUrl = editDraft.publishedUrl.trim()
    const validUrl = rawUrl ? normalizeHttpUrl(rawUrl) : ''
    if (rawUrl && !validUrl) {
      toast('请填写有效的 http:// 或 https:// 链接')
      return
    }
    const targetAcc = accounts.find(a => a.id === editDraft.accountId)
    const platformId = targetAcc?.platformId || editDraft.platformId || b.platformId
    setSavingBind(true)
    try {
      await noe.request('media.binding.save', {
        id: b.id,
        workId: work.workId,
        spaceId: work.spaceId,
        workTitle: work.title,
        workKind: work.kind,
        accountId: editDraft.accountId,
        platformId,
        status: editDraft.status,
        publishedUrl: validUrl,
        views: Math.max(0, parseInt(editDraft.views || '0', 10) || 0),
        likes: Math.max(0, parseInt(editDraft.likes || '0', 10) || 0),
        comments: Math.max(0, parseInt(editDraft.comments || '0', 10) || 0),
        saves: b.saves,
        note: b.note,
      })
      setEditingBindId(null)
      setEditDraft(null)
      await loadBindingsAndAccounts(false)
      emitMediaChanged()
      toast('已更新发布去向')
    } catch (err: any) {
      toast(err?.message || '保存失败')
    } finally {
      setSavingBind(false)
    }
  }

  async function handleRemoveBinding(b: NormalizedBinding) {
    if (!noe.connected) { toast('尚未连接 Hearth 内核'); return }
    try {
      await noe.request('media.binding.remove', { id: b.id })
      setBindings(list => list.filter(item => item.id !== b.id))
      if (editingBindId === b.id) {
        setEditingBindId(null)
        setEditDraft(null)
      }
      emitMediaChanged()
      toast('已移除发布去向')
    } catch (err: any) {
      toast(err?.message || '移除失败')
    }
  }

  async function handleDispatchToDraftBox(b: NormalizedBinding) {
    if (dispatchingId) return
    if (!noe.connected) { toast('尚未连接 Hearth 内核'); return }
    setDispatchingId(b.id)
    try {
      const res = await noe.request('publish.dispatch', {
        platformId: b.platformId,
        workId: work.workId,
        title: work.title,
        markdown: work.rawBody,
      })
      await noe.request('media.binding.save', {
        id: b.id,
        workId: work.workId,
        spaceId: work.spaceId,
        workTitle: work.title,
        workKind: work.kind,
        accountId: b.accountId,
        platformId: b.platformId,
        status: 'draft_filled',
        publishedUrl: b.publishedUrl,
        views: b.views,
        likes: b.likes,
        comments: b.comments,
        saves: b.saves,
        note: b.note,
      }).catch(() => {})
      setBindings(list => list.map(item => item.id === b.id ? { ...item, status: 'draft_filled' } : item))
      emitMediaChanged()
      if (res?.needsLogin) {
        toast(`已打开${b.platformName}登录页，登录后即可填入草稿箱`)
      } else {
        toast(res?.message || `已填入${b.platformName}草稿箱，请在浏览器核对后发布`)
      }
    } catch (err: any) {
      toast(err?.message || `填入${b.platformName}草稿箱失败`)
    } finally {
      setDispatchingId(null)
    }
  }

  // ---- Section 2: 所属系列 & 附件 handlers ----
  function handleJumpToSeries(seriesName: string) {
    const clean = seriesName.trim()
    if (!clean) return
    window.dispatchEvent(new CustomEvent('susie-filter-series', { detail: { series: clean } }))
    onClose()
  }

  async function handleSaveTopic(overrideValue?: string) {
    if (savingTopic) return
    const cleanTopic = String(overrideValue !== undefined ? overrideValue : topicDraft)
      .trim()
      .replace(/^#+/, '')
      .trim()
    if (cleanTopic === (work.topic || '').trim()) {
      setEditingTopic(false)
      return
    }
    setSavingTopic(true)
    try {
      if (noe.connected && work.spaceId && work.workId) {
        await d.flush?.()
        const remote = await noe.call('work.read', { workId: work.workId }, work.spaceId)
        const updated = await noe.call('work.write', {
          workId: remote?.id || work.workId,
          expectVersion: remote.version,
          meta: { topic: cleanTopic || null },
        }, work.spaceId)
        const local = noe.find?.(work.spaceId, work.workId)
        if (local && !local.hpending && !local.herror) {
          local.topic = cleanTopic
          noe.localDoc?.(updated)
        }
        if (d.current?.hlink?.id === work.workId && d.current?.hlink?.spaceId === work.spaceId) {
          d.current.topic = cleanTopic
        }
        await noe.refresh?.()
        d.notify?.()
      } else {
        const localWork = d.db?.works?.find((w: any) => w.id === work.workId || w.hlink?.id === work.workId)
        if (localWork && typeof d.assignTopic === 'function') {
          await d.assignTopic(localWork, cleanTopic)
        } else {
          throw new Error('尚未连接作品库，无法保存系列')
        }
      }
      onTopicChange(cleanTopic)
      setTopicDraft(cleanTopic)
      setEditingTopic(false)
      toast(cleanTopic ? `已归入系列 #${cleanTopic}` : '已从系列中移出')
    } catch (err: any) {
      toast(err?.message || '更新所属系列失败')
    } finally {
      setSavingTopic(false)
    }
  }

  async function persistAttachments(nextList: string[], successMsg?: string) {
    const deduped = Array.from(new Set(nextList.map(p => String(p || '').trim()).filter(Boolean)))
    const prev = attachments
    onAttachmentsChange(deduped)
    if (!noe.connected) {
      if (successMsg) toast(successMsg)
      return
    }
    setSavingAttach(true)
    try {
      const res = await noe.request('media.work.setAttachments', {
        workId: work.workId,
        spaceId: work.spaceId,
        attachments: deduped,
      })
      if (Array.isArray(res?.attachments)) {
        onAttachmentsChange(res.attachments)
      }
      emitMediaChanged()
      if (successMsg) toast(successMsg)
    } catch (err: any) {
      onAttachmentsChange(prev)
      toast(err?.message || '保存附件关联失败')
    } finally {
      setSavingAttach(false)
    }
  }

  function handleAttachmentFilesSelected(e: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files || [])
    e.target.value = ''
    if (!files.length) return
    const electronBridge = (window as any).noeflareElectron
    const pickedPaths: string[] = []
    for (const f of files) {
      const p = String((f as any).path || electronBridge?.getPathForFile?.(f) || '').trim()
      if (p) pickedPaths.push(p)
    }
    if (!pickedPaths.length) {
      toast('未能读取本地文件绝对路径，请在桌面端选择本地视频或图片')
      return
    }
    const merged = [...attachments, ...pickedPaths]
    persistAttachments(merged, `已关联 ${pickedPaths.length} 个本地成片/配图`)
    onSelectAttachment?.(pickedPaths[0])
  }

  function handleRevealAttachment(rawPath: string) {
    const abs = resolveAbsAttachmentPath(rawPath, work.spacePath)
    if (!abs) return
    const bridge = (window as any).noeflareElectron
    if (bridge?.invoke) {
      bridge.invoke('openLocalPath', { path: abs, reveal: true }).catch((err: any) => {
        toast(err?.message || '无法在文件夹中显示该附件')
      })
    }
  }

  // ---- Section 3: 引用的原料 resolution ----
  useEffect(() => {
    let active = true
    async function resolveAll() {
      if (!work.citedQids.length) {
        if (active) setCitations([])
        return
      }
      const localList: any[] = Array.isArray(d.corpus) ? d.corpus : []
      const findInLocal = (targetQid: string) => {
        const want = targetQid.toLowerCase()
        return localList.find(item => {
          if (!item) return false
          const itemQid = String(item.qid || '').toLowerCase()
          const itemId = String(item.id || '').toLowerCase()
          const derived = itemId ? `q-${itemId.replace(/-/g, '').slice(0, 8)}` : ''
          return itemQid === want || itemId === want || derived === want
        }) || null
      }

      const initial = work.citedQids.map(qid => ({ qid, local: findInLocal(qid) }))
      if (active) {
        setCitations(initial.map(({ qid, local }) => toResolvedCitation(qid, local)))
      }

      const missing = initial.filter(x => !x.local)
      if (!missing.length || !noe.connected) return

      const fetched = await Promise.all(
        missing.map(async ({ qid }) => {
          const remote = await noe.request('corpus.get', { ref: qid }).catch(() => null)
          return [qid, remote] as const
        })
      )
      if (!active) return
      const remoteMap = new Map(fetched)
      setCitations(
        initial.map(({ qid, local }) => toResolvedCitation(qid, local || remoteMap.get(qid) || null))
      )
    }

    resolveAll()
    const onCorpusLoaded = () => { resolveAll() }
    window.addEventListener('corpus-loaded', onCorpusLoaded)
    return () => {
      active = false
      window.removeEventListener('corpus-loaded', onCorpusLoaded)
    }
  }, [work.citedQids])

  const catKey = workCategoryOf(work.kind)
  const catLabel = workCategoryLabel(work.kind)
  const locationLabel = [work.spaceName || '作品库', work.folder].filter(Boolean).join(' / ')

  return (
    <div className="nf-work-detail">
      {/* ==================== Section 1: 发布去向 ==================== */}
      <section className="nf-wd-sec" aria-labelledby="nf-wd-pub-heading">
        <div className="nf-wd-sec-head">
          <div className="nf-wd-sec-title-wrap">
            <h2 id="nf-wd-pub-heading" className="nf-wd-sec-title">发布去向</h2>
            {bindings.length > 0 && <span className="nf-wd-count">{bindings.length}</span>}
          </div>
          {!addOpen && (
            <button type="button" className="nf-wd-head-action" onClick={openAddBindingForm}>
              <Plus size={12} aria-hidden />
              <span>绑定去向</span>
            </button>
          )}
        </div>

        {bindings.length === 0 && !addOpen && (
          <div className="nf-wd-empty-box">
            <p>尚未登记发布渠道，可绑定目标账号并一键填入平台草稿箱。</p>
            <button type="button" className="nf-wd-dashed-btn" onClick={openAddBindingForm}>
              <Plus size={13} aria-hidden />
              <span>绑定去向</span>
            </button>
          </div>
        )}

        {bindings.length > 0 && (
          <div className="nf-wd-list">
            {bindings.map(b => {
              const isEditing = editingBindId === b.id && editDraft !== null
              const isDispatching = dispatchingId === b.id
              const hasMetrics = b.views > 0 || b.likes > 0 || b.comments > 0
              const handleLabel = formatHandle(b.accountHandle)
              const platStyle = { '--plat-color': b.color } as React.CSSProperties

              return (
                <div key={b.id} className="nf-wd-card nf-wd-bind-card">
                  <div className="nf-wd-bind-top">
                    <span
                      className={'nf-wd-plat-badge' + (isNeutralDarkPlat(b.platformId) ? ' is-neutral-plat' : '')}
                      style={platStyle}
                    >
                      {b.platformShort}
                    </span>
                    <div className="nf-wd-bind-acc" title={`${b.platformName}${b.accountName ? ' · ' + b.accountName : ''}${handleLabel ? ' ' + handleLabel : ''}`}>
                      <span className="nf-wd-acc-name">{b.accountName || b.platformName}</span>
                      {handleLabel && <span className="nf-wd-acc-handle">{handleLabel}</span>}
                    </div>
                    {!isEditing && (
                      <select
                        aria-label="发布状态"
                        className={`nf-wd-status-select is-${b.status}`}
                        value={b.status}
                        onChange={e => handleQuickStatusChange(b, e.target.value as BindingStatus)}
                      >
                        {STATUS_OPTIONS.map(([val, label]) => (
                          <option key={val} value={val}>{label}</option>
                        ))}
                        {b.status === 'archived' && <option value="archived">已归档</option>}
                      </select>
                    )}
                  </div>

                  {!isEditing && b.publishedUrl && (
                    <button
                      type="button"
                      className="nf-wd-url-link"
                      onClick={() => openExternalUrl(b.publishedUrl)}
                      title={b.publishedUrl}
                    >
                      <Link2 size={11} aria-hidden />
                      <span>{formatHostLabel(b.publishedUrl)}</span>
                      <span aria-hidden>↗</span>
                    </button>
                  )}

                  {!isEditing && hasMetrics && (
                    <div className="nf-wd-metrics" aria-label="单篇作品互动数据">
                      <span>阅读/播放 <strong>{formatCount(b.views)}</strong></span>
                      <span className="nf-wd-dot">·</span>
                      <span>点赞 <strong>{formatCount(b.likes)}</strong></span>
                      <span className="nf-wd-dot">·</span>
                      <span>评论 <strong>{formatCount(b.comments)}</strong></span>
                    </div>
                  )}

                  {isEditing && editDraft ? (
                    <div
                      className="nf-wd-inline-form is-nested"
                      onKeyDown={e => {
                        if (e.key === 'Escape') {
                          e.stopPropagation()
                          setEditingBindId(null)
                          setEditDraft(null)
                        }
                      }}
                    >
                      {accounts.length > 0 && (
                        <label className="nf-wd-field">
                          <span>渠道账号</span>
                          <select
                            value={editDraft.accountId}
                            onChange={e => {
                              const accId = e.target.value
                              const acc = accounts.find(a => a.id === accId)
                              setEditDraft(d0 => d0 ? { ...d0, accountId: accId, platformId: acc?.platformId || d0.platformId } : d0)
                            }}
                          >
                            {!editDraft.accountId && <option value="">（未指定账号 · {b.platformName}）</option>}
                            {accounts.map(a => (
                              <option key={a.id} value={a.id}>
                                [{a.platformShort}] {a.displayName}{a.handle ? ` (${formatHandle(a.handle)})` : ''}
                              </option>
                            ))}
                          </select>
                        </label>
                      )}

                      <label className="nf-wd-field">
                        <span>状态</span>
                        <select
                          value={editDraft.status}
                          onChange={e => setEditDraft(d0 => d0 ? { ...d0, status: e.target.value as BindingStatus } : d0)}
                        >
                          {STATUS_OPTIONS.map(([val, label]) => (
                            <option key={val} value={val}>{label}</option>
                          ))}
                        </select>
                      </label>

                      <label className="nf-wd-field">
                        <span>线上发布链接</span>
                        <input
                          type="url"
                          placeholder="https://…"
                          value={editDraft.publishedUrl}
                          onChange={e => setEditDraft(d0 => d0 ? { ...d0, publishedUrl: e.target.value } : d0)}
                        />
                      </label>

                      <div className="nf-wd-metric-inputs">
                        <label className="nf-wd-field">
                          <span>阅读/播放</span>
                          <input
                            type="number"
                            min={0}
                            placeholder="0"
                            value={editDraft.views}
                            onChange={e => setEditDraft(d0 => d0 ? { ...d0, views: e.target.value } : d0)}
                          />
                        </label>
                        <label className="nf-wd-field">
                          <span>点赞</span>
                          <input
                            type="number"
                            min={0}
                            placeholder="0"
                            value={editDraft.likes}
                            onChange={e => setEditDraft(d0 => d0 ? { ...d0, likes: e.target.value } : d0)}
                          />
                        </label>
                        <label className="nf-wd-field">
                          <span>评论</span>
                          <input
                            type="number"
                            min={0}
                            placeholder="0"
                            value={editDraft.comments}
                            onChange={e => setEditDraft(d0 => d0 ? { ...d0, comments: e.target.value } : d0)}
                          />
                        </label>
                      </div>

                      <div className="nf-wd-form-btns">
                        <button
                          type="button"
                          className="nf-wd-btn-ghost"
                          onClick={() => { setEditingBindId(null); setEditDraft(null) }}
                        >
                          取消
                        </button>
                        <button
                          type="button"
                          className="nf-wd-btn-primary"
                          disabled={savingBind}
                          onClick={() => handleSaveBindingEdit(b)}
                        >
                          <Check size={12} aria-hidden />
                          <span>{savingBind ? '保存中…' : '保存'}</span>
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="nf-wd-bind-actions">
                      <button
                        type="button"
                        className="nf-wd-dispatch-btn"
                        disabled={!!dispatchingId}
                        onClick={() => handleDispatchToDraftBox(b)}
                        title={`将《${work.title}》自动剥离引用标注并填入${b.platformName}草稿箱`}
                      >
                        <Send size={11} aria-hidden />
                        <span>{isDispatching ? '正在填入…' : '填入草稿箱 ↗'}</span>
                      </button>
                      <div className="nf-wd-bind-icons">
                        <button
                          type="button"
                          className="nf-wd-icon-btn"
                          title="编辑链接与数据"
                          aria-label="编辑发布去向"
                          onClick={() => startEditBinding(b)}
                        >
                          <PenLine size={12.5} />
                        </button>
                        <button
                          type="button"
                          className="nf-wd-icon-btn is-danger"
                          title="移除此发布去向"
                          aria-label="移除发布去向"
                          onClick={() => handleRemoveBinding(b)}
                        >
                          <Trash2 size={12.5} />
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        )}

        {addOpen && (
          <form
            className="nf-wd-card nf-wd-inline-form"
            onSubmit={handleSaveNewBinding}
            onKeyDown={e => {
              if (e.key === 'Escape') {
                e.stopPropagation()
                setAddOpen(false)
              }
            }}
          >
            <div className="nf-wd-form-title-row">
              <strong>绑定发布去向</strong>
              {accounts.length > 0 && (
                <button
                  type="button"
                  className="nf-wd-text-link"
                  onClick={() => setQuickAccountMode(v => !v)}
                >
                  {quickAccountMode ? '选择已有账号' : '+ 新建渠道账号'}
                </button>
              )}
            </div>

            {!quickAccountMode && accounts.length > 0 ? (
              <label className="nf-wd-field">
                <span>目标渠道账号</span>
                <select
                  value={selectedAccountId}
                  onChange={e => setSelectedAccountId(e.target.value)}
                >
                  {accounts.map(a => (
                    <option key={a.id} value={a.id}>
                      [{a.platformShort}] {a.displayName}{a.handle ? ` (${formatHandle(a.handle)})` : ''}
                    </option>
                  ))}
                </select>
              </label>
            ) : (
              <div className="nf-wd-quick-acc">
                <div className="nf-wd-quick-acc-hint">
                  {accounts.length === 0 ? '尚未添加渠道账号，直接新建并绑定：' : '快速新建渠道账号：'}
                </div>
                <label className="nf-wd-field">
                  <span>所属平台</span>
                  <select value={newAccPlatformId} onChange={e => setNewAccPlatformId(e.target.value)}>
                    {PLATFORMS.map(p => (
                      <option key={p.id} value={p.id}>{p.name}</option>
                    ))}
                  </select>
                </label>
                <div className="nf-wd-two-col">
                  <label className="nf-wd-field">
                    <span>账号名称</span>
                    <input
                      type="text"
                      placeholder="例如：思维燃烧"
                      value={newAccName}
                      onChange={e => setNewAccName(e.target.value)}
                    />
                  </label>
                  <label className="nf-wd-field">
                    <span>@账号 ID（选填）</span>
                    <input
                      type="text"
                      placeholder="@handle"
                      value={newAccHandle}
                      onChange={e => setNewAccHandle(e.target.value)}
                    />
                  </label>
                </div>
                {accounts.length > 0 && (
                  <div className="nf-wd-quick-acc-act">
                    <button
                      type="button"
                      className="nf-wd-btn-ghost"
                      disabled={savingBind || !newAccName.trim()}
                      onClick={handleCreateQuickAccountOnly}
                    >
                      保存至账号列表
                    </button>
                  </div>
                )}
              </div>
            )}

            <label className="nf-wd-field">
              <span>当前状态</span>
              <select
                value={addStatus}
                onChange={e => setAddStatus(e.target.value as Exclude<BindingStatus, 'archived'>)}
              >
                {STATUS_OPTIONS.map(([val, label]) => (
                  <option key={val} value={val}>{label}</option>
                ))}
              </select>
            </label>

            <label className="nf-wd-field">
              <span>发布链接（选填）</span>
              <input
                type="url"
                placeholder="https://…"
                value={addUrl}
                onChange={e => setAddUrl(e.target.value)}
              />
            </label>

            <div className="nf-wd-form-btns">
              <button type="button" className="nf-wd-btn-ghost" onClick={() => setAddOpen(false)}>
                取消
              </button>
              <button type="submit" className="nf-wd-btn-primary" disabled={savingBind}>
                <Check size={12} aria-hidden />
                <span>{savingBind ? '保存中…' : '确认绑定'}</span>
              </button>
            </div>
          </form>
        )}
        {loadingMedia && bindings.length === 0 && !addOpen && (
          <div className="nf-wd-subtle-note">正在同步渠道状态…</div>
        )}
      </section>

      {/* ==================== Section 2: 作品信息 ==================== */}
      <section className="nf-wd-sec" aria-labelledby="nf-wd-info-heading">
        <div className="nf-wd-sec-head">
          <h2 id="nf-wd-info-heading" className="nf-wd-sec-title">作品信息</h2>
        </div>

        <div className="nf-wd-card nf-wd-meta-card">
          <div className="nf-wd-meta-row">
            <span className="nf-wd-meta-key">体裁</span>
            <span className="nf-wd-meta-val">
              <span className={`nf-reader-cat is-${catKey}`}>{catLabel}</span>
              {work.kind === 'script' && <span className="nf-wd-sub-tag">口播脚本</span>}
            </span>
          </div>

          <div className="nf-wd-meta-row">
            <span className="nf-wd-meta-key">字数</span>
            <span className="nf-wd-meta-val">{work.wordCount.toLocaleString('zh-CN')} 字</span>
          </div>

          <div className="nf-wd-meta-row">
            <span className="nf-wd-meta-key">最近更新</span>
            <span className="nf-wd-meta-val">{formatDateTime(work.mtimeMs)}</span>
          </div>

          <div className="nf-wd-meta-row">
            <span className="nf-wd-meta-key">所在文件夹</span>
            <span className="nf-wd-meta-val nf-wd-folder-val" title={work.rel ? `${work.spaceName} / ${work.rel}` : locationLabel}>
              <Folder size={12} aria-hidden />
              <span>{locationLabel}</span>
            </span>
          </div>

          <div className="nf-wd-meta-row is-series">
            <span className="nf-wd-meta-key">所属系列</span>
            <div className="nf-wd-series-cell">
              {!editingTopic ? (
                <div className="nf-wd-series-view">
                  {work.topic ? (
                    <button
                      type="button"
                      className="nf-wd-series-pill"
                      title={`在作品库查看「#${work.topic}」系列全部作品`}
                      onClick={() => handleJumpToSeries(work.topic)}
                    >
                      <Hash size={11} aria-hidden />
                      <span>{work.topic}</span>
                    </button>
                  ) : (
                    <span className="nf-wd-unassigned">未归入系列</span>
                  )}
                  <button
                    type="button"
                    className="nf-wd-icon-btn"
                    title={work.topic ? '修改所属系列' : '归入系列'}
                    aria-label={work.topic ? '修改所属系列' : '设置所属系列'}
                    onClick={() => {
                      setTopicDraft(work.topic || '')
                      setEditingTopic(true)
                      requestAnimationFrame(() => topicInputRef.current?.focus())
                    }}
                  >
                    <PenLine size={12} />
                  </button>
                </div>
              ) : (
                <div
                  className="nf-wd-series-edit"
                  onKeyDown={e => {
                    if (e.key === 'Escape') {
                      e.stopPropagation()
                      setEditingTopic(false)
                      setTopicDraft(work.topic || '')
                    }
                  }}
                >
                  <div className="nf-wd-series-input-row">
                    <input
                      ref={topicInputRef}
                      type="text"
                      list="nf-wd-series-datalist"
                      maxLength={60}
                      placeholder="输入系列名称（留空移出）"
                      value={topicDraft}
                      onChange={e => setTopicDraft(e.target.value)}
                      onKeyDown={e => {
                        if (e.nativeEvent.isComposing || e.keyCode === 229) return
                        if (e.key === 'Enter') {
                          e.preventDefault()
                          handleSaveTopic()
                        }
                      }}
                    />
                    <datalist id="nf-wd-series-datalist">
                      {existingSeries.map(s => <option key={s} value={s} />)}
                    </datalist>
                    <button
                      type="button"
                      className="nf-wd-btn-primary is-compact"
                      disabled={savingTopic}
                      onClick={() => handleSaveTopic()}
                    >
                      保存
                    </button>
                    <button
                      type="button"
                      className="nf-wd-btn-ghost is-compact"
                      disabled={savingTopic}
                      onClick={() => { setEditingTopic(false); setTopicDraft(work.topic || '') }}
                    >
                      取消
                    </button>
                  </div>
                  {existingSeries.length > 0 && (
                    <div className="nf-wd-series-suggests">
                      {existingSeries.slice(0, 6).map(s => (
                        <button
                          key={s}
                          type="button"
                          className={'nf-wd-series-suggest' + (topicDraft.trim() === s ? ' is-active' : '')}
                          onClick={() => handleSaveTopic(s)}
                        >
                          #{s}
                        </button>
                      ))}
                      {work.topic && (
                        <button
                          type="button"
                          className="nf-wd-series-suggest is-clear"
                          onClick={() => handleSaveTopic('')}
                        >
                          移出系列
                        </button>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>

          <div className="nf-wd-attach-block">
            <div className="nf-wd-attach-head">
              <span className="nf-wd-meta-key">成片与封面附件</span>
              {attachments.length > 0 && <span className="nf-wd-count">{attachments.length}</span>}
            </div>

            <input
              ref={attachInputRef}
              type="file"
              hidden
              multiple
              accept="video/*,image/*,.mp4,.mov,.webm,.m4v,.png,.jpg,.jpeg,.webp,.gif,.svg"
              onChange={handleAttachmentFilesSelected}
            />

            {attachments.length > 0 && (
              <ul className="nf-wd-attach-list">
                {attachments.map(att => {
                  const attKind = classifyAttachmentKind(att)
                  const name = fileBaseName(att)
                  return (
                    <li key={att} className="nf-wd-attach-item">
                      <button
                        type="button"
                        className="nf-wd-attach-main"
                        title={`点击在左侧预览：${att}`}
                        onClick={() => onSelectAttachment?.(att)}
                      >
                        {attKind === 'video' ? (
                          <Film size={13} className="nf-wd-att-ico is-video" aria-hidden />
                        ) : attKind === 'image' ? (
                          <ImageIcon size={13} className="nf-wd-att-ico is-image" aria-hidden />
                        ) : (
                          <Paperclip size={13} className="nf-wd-att-ico" aria-hidden />
                        )}
                        <span className="nf-wd-attach-name">{name}</span>
                      </button>
                      <button
                        type="button"
                        className="nf-wd-icon-btn"
                        title={`在${fileManagerShort}中显示`}
                        aria-label={`在${fileManagerShort}中显示 ${name}`}
                        onClick={() => handleRevealAttachment(att)}
                      >
                        <FolderOpen size={12} />
                      </button>
                      <button
                        type="button"
                        className="nf-wd-icon-btn is-danger"
                        title="移除关联（不删除本地源文件）"
                        aria-label={`移除附件 ${name}`}
                        disabled={savingAttach}
                        onClick={() => persistAttachments(attachments.filter(p => p !== att), '已移除附件关联')}
                      >
                        <X size={12.5} />
                      </button>
                    </li>
                  )
                })}
              </ul>
            )}

            <button
              type="button"
              className="nf-wd-dashed-btn"
              disabled={savingAttach}
              onClick={() => attachInputRef.current?.click()}
            >
              <Plus size={13} aria-hidden />
              <span>关联本地视频/配图</span>
            </button>
          </div>
        </div>
      </section>

      {/* ==================== Section 3: 引用的原料 ==================== */}
      <section className="nf-wd-sec" aria-labelledby="nf-wd-cite-heading">
        <div className="nf-wd-sec-head">
          <div className="nf-wd-sec-title-wrap">
            <h2 id="nf-wd-cite-heading" className="nf-wd-sec-title">引用的原料</h2>
            {work.citedQids.length > 0 && <span className="nf-wd-count">{work.citedQids.length}</span>}
          </div>
        </div>

        {citations.length === 0 ? (
          <div className="nf-wd-subtle-empty">
            本篇未包含原料引用标注
          </div>
        ) : (
          <div className="nf-wd-list">
            {citations.map(cite => (
              <div key={cite.qid} className={'nf-wd-card nf-wd-cite-card' + (!cite.found ? ' is-missing' : '')}>
                <div className="nf-wd-cite-top">
                  <span className={`nf-wd-mat-tag is-${cite.kind}`}>
                    {cite.kind === 'image' && <ImageIcon size={10.5} aria-hidden />}
                    {cite.kind === 'video' && <Film size={10.5} aria-hidden />}
                    {cite.kind === 'audio' && <Music size={10.5} aria-hidden />}
                    {cite.kind === 'other' && <File size={10.5} aria-hidden />}
                    {cite.kind === 'text' && <Quote size={10.5} aria-hidden />}
                    <span>{MATERIAL_KIND_LABELS[cite.kind]}</span>
                  </span>
                  <code className="nf-wd-qid">@{cite.qid}</code>
                </div>

                {!cite.found ? (
                  <p className="nf-wd-cite-missing">未在原料库中找到该条目（可能已被移除）</p>
                ) : (
                  <>
                    {cite.previewImageUrl && (
                      <div className="nf-wd-cite-thumb">
                        <img src={cite.previewImageUrl} alt={cite.fileName || cite.text || cite.qid} loading="lazy" />
                      </div>
                    )}

                    {(cite.text || cite.note) && (
                      <p className="nf-wd-cite-text">
                        {cite.text || cite.note}
                      </p>
                    )}

                    {cite.fileName && (
                      <div className="nf-wd-cite-file" title={cite.fileName}>
                        <Paperclip size={11} aria-hidden />
                        <span>{cite.fileName}</span>
                      </div>
                    )}

                    {cite.originText && (
                      <div className="nf-wd-cite-origin">
                        {cite.originUrl ? (
                          <button
                            type="button"
                            className="nf-wd-origin-btn"
                            title={`${cite.originText}\n${cite.originUrl}`}
                            onClick={() => openExternalUrl(cite.originUrl)}
                          >
                            <span>{cite.originText}</span>
                            <ExternalLink size={10.5} aria-hidden />
                          </button>
                        ) : (
                          <span className="nf-wd-origin-text" title={cite.originText}>
                            {cite.originText}
                          </span>
                        )}
                      </div>
                    )}
                  </>
                )}
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  )
}
