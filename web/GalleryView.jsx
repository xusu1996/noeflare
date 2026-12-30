import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react'
import * as Dialog from '@radix-ui/react-dialog'
import {
  Library, Search, FileText, LayoutGrid, List, Folder, FolderOpen,
  Plus, ChevronDown, ChevronRight, ArrowDownWideNarrow, Ellipsis,
  Copy, PanelLeft, ArrowRight, Check, Tag, FolderInput,
  Trash2, CheckSquare, X, Upload, Link2, Play, ExternalLink,
  Image as ImageIcon, Video, AlignLeft, AlertCircle,
  Music, File as FileIcon, ZoomIn, ZoomOut, RotateCcw, Layers, Pencil,
  Hash, Inbox
} from 'lucide-react'
import { IconNoeSpark, IconCapture, IconCorpus, IconNotePen } from './AppIcon.jsx'
import { desk as d } from './services/desk.js'
import { noe } from './hearth.js'
import { plainText } from './markdown.js'
import { used } from './editor.js'
import { openMenu, dialog, run, toast } from './ui.js'
import { fileManagerName, fmtShortcut } from './platform.js'
import { SegmentedControl } from './Primitives.jsx'
import { buildLocalPreviewUrl } from './ArtifactPane.jsx'
import { AnimatedColumn } from './motion.js'
import { SecondarySidebarShell } from './components/SecondarySidebarShell.tsx'
import { CascadingFilterMenu } from './components/CascadingFilterMenu.tsx'
import {
  formatCorpusOriginLabel,
  getCorpusTags,
  normalizeCorpusTags,
  WORK_CATEGORIES,
  workCategoryOf,
  workCategoryLabel,
  CORPUS_MEDIA_TYPES,
  getCorpusMediaType,
  corpusMediaLabel,
  corpusFileExtBadge,
  formatDuration,
} from './corpus-utils.js'
import { useWorkbenchVersion } from './workbench/store.js'

const titleOf = x => x.title || x.name || x.text || '未命名文稿'
const stamp = x => x.updatedAt || x.mtimeMs || x.createdAt || Date.now()
const EMPTY_LIST = []

// Buffer recent `susie-filter-series` events so cross-view jumps (e.g. ReaderDialog -> AppShell setMode('works') -> GalleryView mount) never miss the target series.
let pendingSeriesJump = null
if (typeof window !== 'undefined') {
  window.addEventListener('susie-filter-series', ev => {
    const series = String(ev?.detail?.series || '').trim()
    pendingSeriesJump = { series, at: Date.now() }
  })
}

const PLATFORM_BADGE_FALLBACKS = {
  wechat: { short: '公众号', color: '#07c160' },
  wechat_mp: { short: '公众号', color: '#07c160' },
  gzh: { short: '公众号', color: '#07c160' },
  xiaohongshu: { short: '小红书', color: '#ff2442' },
  xhs: { short: '小红书', color: '#ff2442' },
  zhihu: { short: '知乎', color: '#056de8' },
  bilibili: { short: 'B站', color: '#fb7299' },
  bili: { short: 'B站', color: '#fb7299' },
  douyin: { short: '抖音', color: '#3b4252' },
  channels: { short: '视频号', color: '#fa9d3b' },
  weixin_channels: { short: '视频号', color: '#fa9d3b' },
  sph: { short: '视频号', color: '#fa9d3b' },
  weibo: { short: '微博', color: '#e6162d' },
  toutiao: { short: '头条', color: '#f85959' },
  jike: { short: '即刻', color: '#d4a000' },
  x: { short: 'X', color: '#475569' },
  twitter: { short: 'X', color: '#475569' },
}

const BINDING_STATUS_SHORT = {
  published: '已发',
  draft_filled: '草稿',
  planned: '计划',
  archived: '归档',
}

const WORK_FORMAT_TABS = WORK_CATEGORIES.filter(([k]) => k !== 'series')

const TIME_FILTER_OPTIONS = [
  { value: '', label: '不限时间' },
  { value: 'today', label: '今天' },
  { value: '7d', label: '最近 7 天' },
  { value: '30d', label: '最近 30 天' },
  { value: '90d', label: '最近 90 天' },
]

const WORK_PLATFORM_FILTERS = [
  { value: 'wechat', label: '公众号', color: '#07c160', aliases: ['wechat', 'wechat_mp', 'gzh'] },
  { value: 'xiaohongshu', label: '小红书', color: '#ff2442', aliases: ['xiaohongshu', 'xhs'] },
  { value: 'zhihu', label: '知乎', color: '#056de8', aliases: ['zhihu'] },
  { value: 'bilibili', label: 'B站', color: '#fb7299', aliases: ['bilibili', 'bili'] },
  { value: 'douyin', label: '抖音', color: '#3b4252', aliases: ['douyin'] },
  { value: 'weibo', label: '微博', color: '#e6162d', aliases: ['weibo'] },
  { value: 'x', label: 'X', color: '#475569', aliases: ['x', 'twitter'] },
  { value: 'jike', label: '即刻', color: '#d4a000', aliases: ['jike'] },
]

function normalizePlatformFilterKey(platformId) {
  const pid = String(platformId || '').toLowerCase().trim()
  if (!pid) return ''
  for (const pf of WORK_PLATFORM_FILTERS) {
    if (pf.aliases.includes(pid)) return pf.value
  }
  return pid
}

function matchesTimeRange(ts, range) {
  if (!range) return true
  const t = Number(ts) || 0
  if (!t) return false
  if (range === 'today') {
    const start = new Date()
    start.setHours(0, 0, 0, 0)
    return t >= start.getTime()
  }
  const days = range === '7d' ? 7 : range === '30d' ? 30 : range === '90d' ? 90 : 0
  if (!days) return true
  return (Date.now() - t) <= days * 24 * 60 * 60 * 1000
}

function getCorpusFileExtension(q) {
  const cand = String(q?.media?.fileName || q?.media?.relPath || '').split(/[?#]/)[0]
  const m = cand.match(/\.([a-z0-9]{1,8})$/i)
  if (m) return m[1].toUpperCase()
  const mime = String(q?.media?.mime || '').toLowerCase()
  if (mime.includes('pdf')) return 'PDF'
  if (mime.includes('png')) return 'PNG'
  if (mime.includes('jpeg') || mime.includes('jpg')) return 'JPG'
  if (mime.includes('webp')) return 'WEBP'
  if (mime.includes('svg')) return 'SVG'
  if (mime.includes('gif')) return 'GIF'
  if (mime.includes('mp4')) return 'MP4'
  if (mime.includes('webm')) return 'WEBM'
  if (mime.includes('mpeg') && mime.startsWith('audio/')) return 'MP3'
  if (mime.includes('wav')) return 'WAV'
  if (mime.includes('html')) return 'HTML'
  if (mime.includes('json')) return 'JSON'
  if (mime.includes('markdown')) return 'MD'
  return ''
}

function buildCorpusTagTree(quotes) {
  const exactCounts = new Map()
  const prefixItems = new Map()

  for (const q of quotes) {
    const tags = getCorpusTags(q)
    for (const tag of tags) {
      exactCounts.set(tag, (exactCounts.get(tag) || 0) + 1)
      const parts = tag.split('/').filter(Boolean)
      let acc = ''
      for (let i = 0; i < parts.length; i++) {
        acc = i === 0 ? parts[0] : `${acc}/${parts[i]}`
        if (!prefixItems.has(acc)) prefixItems.set(acc, new Set())
        prefixItems.get(acc).add(q.id)
      }
    }
  }

  const root = []
  const nodeMap = new Map()

  const ensureNode = (fullPath, label, depth) => {
    if (nodeMap.has(fullPath)) return nodeMap.get(fullPath)
    const node = {
      path: fullPath,
      label,
      depth,
      isExactTag: exactCounts.has(fullPath),
      exactCount: exactCounts.get(fullPath) || 0,
      totalCount: prefixItems.get(fullPath)?.size || 0,
      children: [],
    }
    nodeMap.set(fullPath, node)
    const slashIdx = fullPath.lastIndexOf('/')
    if (slashIdx < 0) {
      root.push(node)
    } else {
      const parentPath = fullPath.slice(0, slashIdx)
      const parentLabel = parentPath.split('/').pop() || parentPath
      const parent = ensureNode(parentPath, parentLabel, depth - 1)
      parent.children.push(node)
    }
    return node
  }

  const allPaths = [...prefixItems.keys()].sort((a, b) => a.localeCompare(b, 'zh-CN'))
  for (const fullPath of allPaths) {
    const parts = fullPath.split('/')
    ensureNode(fullPath, parts[parts.length - 1], parts.length - 1)
  }

  const sortNodes = list => {
    list.sort((a, b) => a.label.localeCompare(b.label, 'zh-CN'))
    for (const n of list) sortNodes(n.children)
  }
  sortNodes(root)
  return root
}

function filterCorpusTagTree(nodes, rawQuery) {
  const q = String(rawQuery || '').trim().toLowerCase()
  if (!q) return nodes
  const out = []
  for (const node of nodes) {
    const filteredChildren = filterCorpusTagTree(node.children, q)
    const selfMatch = node.label.toLowerCase().includes(q) || node.path.toLowerCase().includes(q)
    if (selfMatch || filteredChildren.length > 0) {
      out.push({ ...node, children: filteredChildren })
    }
  }
  return out
}

function resolveWorkCanonicalId(x) {
  if (!x) return ''
  if (x.hlink?.id) return x.hlink.id
  const raw = String(x.workId || x.id || '')
  if (raw.startsWith('remote:')) {
    const parts = raw.split(':')
    return parts.slice(2).join(':')
  }
  return raw
}

function formatBindingBadge(b) {
  const pid = String(b?.platformId || '').toLowerCase()
  const fb = PLATFORM_BADGE_FALLBACKS[pid] || { short: '平台', color: '#7c6f64' }
  const short = String(b?.platformShort || b?.platformName || fb.short).trim()
  const color = String(b?.color || fb.color).trim()
  const stShort = BINDING_STATUS_SHORT[b?.status] || '已绑'
  const acc = b?.accountName ? `（${b.accountName}）` : ''
  return {
    key: b?.id || `${pid}-${b?.accountId || ''}-${b?.status || ''}`,
    text: `${short} · ${stShort}`,
    tooltip: `${b?.platformName || short}${acc} · ${stShort}${b?.publishedUrl ? '\n' + b.publishedUrl : ''}`,
    color,
    status: b?.status || 'planned',
  }
}

function relTime(t) {
  if (!t) return ''
  const n = Math.floor((Date.now() - t) / 60000)
  return n < 1 ? '刚刚' : n < 60 ? n + ' 分钟前' : n < 1440 ? Math.floor(n / 60) + ' 小时前' : Math.floor(n / 1440) + ' 天前'
}

function formatBytes(bytes) {
  if (!bytes) return ''
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`
}

function shortenPathLabel(p) {
  if (!p) return ''
  const clean = String(p).replace(/\\/g, '/')
  const docsIdx = clean.indexOf('/Documents/')
  if (docsIdx >= 0) return '~' + clean.slice(docsIdx)
  const parts = clean.split('/').filter(Boolean)
  if (parts.length <= 3) return clean
  return '…/' + parts.slice(-3).join('/')
}

function pathParentDir(p) {
  const s = String(p || '').replace(/[\\/]+$/, '')
  const idx = Math.max(s.lastIndexOf('/'), s.lastIndexOf('\\'))
  return idx > 0 ? s.slice(0, idx) : ''
}

function extractLocalFilePath(file) {
  if (!file) return ''
  if (typeof file.path === 'string' && file.path.trim()) return file.path.trim()
  try {
    const viaBridge = window.noeflareElectron?.getPathForFile?.(file)
    if (typeof viaBridge === 'string' && viaBridge.trim()) return viaBridge.trim()
  } catch {}
  return ''
}

function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result || ''))
    reader.onerror = () => reject(new Error('读取文件失败'))
    reader.readAsDataURL(file)
  })
}

function guessVideoSource(url) {
  const lower = String(url || '').toLowerCase()
  if (lower.includes('douyin.com') || lower.includes('iesdouyin.com')) return '抖音'
  if (lower.includes('bilibili.com') || lower.includes('b23.tv')) return 'B站'
  if (lower.includes('xiaohongshu.com') || lower.includes('xhslink.com')) return '小红书'
  if (lower.includes('weixin.qq.com') || lower.includes('channels.weixin')) return '视频号'
  if (lower.includes('youtube.com') || lower.includes('youtu.be')) return 'YouTube'
  if (lower.includes('xiaoyuzhoufm.com')) return '小宇宙'
  return '外部媒体链接'
}

function safeHost(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, '')
  } catch {
    return ''
  }
}

function isValidHttpUrl(raw) {
  const s = String(raw || '').trim()
  if (!s) return false
  try {
    const u = new URL(s)
    return /^https?:$/.test(u.protocol) && !!u.hostname && !u.username && !u.password
  } catch {
    return false
  }
}

async function assignWorkSeriesOnDisk(work, nextSeries) {
  const clean = String(nextSeries || '').trim().replace(/^#+/, '').trim()
  if (!work) return false
  if (work.unmaterialized) {
    work.topic = clean
    d.notify?.()
    return true
  }
  const sid = work.hlink?.spaceId || work.spaceId || work.hspace || noe.space?.id || ''
  const wid = resolveWorkCanonicalId(work)
  if (!noe.connected || !sid || !wid) {
    return d.assignTopic?.(work, clean) || false
  }
  if (!await d.flush()) return false
  const remote = await noe.call('work.read', { workId: wid }, sid)
  const curTopic = String(remote?.topic || '').trim()
  if (curTopic === clean) return true
  const updated = await noe.call('work.write', {
    workId: wid,
    expectVersion: remote.version,
    meta: { topic: clean || null },
  }, sid)
  work.topic = clean
  const local = noe.find?.(sid, wid)
  if (local && !local.hpending && !local.herror) {
    noe.localDoc?.(updated)
    local.topic = clean
  }
  if (d.current?.hlink?.id === wid) {
    d.current.topic = clean
  }
  return true
}

const originLabel = formatCorpusOriginLabel
const unique = xs => [...new Set(xs.filter(Boolean))].sort((a, b) => a.localeCompare(b, 'zh-CN'))

function Preview({ x }) {
  const lines = (x.doc?.content || []).slice(0, 4)
    .flatMap(node => plainText(node).split(/\n+/)).map(line => line.trim()).filter(Boolean)
  if (lines[0] === titleOf(x).trim()) lines.shift()
  return (
    <div className="cover paper">
      <article>
        {lines.length ? lines.slice(0, 4).map((line, i) => <p key={i}>{line}</p>) : <p>暂无正文</p>}
      </article>
    </div>
  )
}

function SelectCheck({ selected }) {
  return (
    <span className={'nf-select-check' + (selected ? ' is-checked' : '')} aria-hidden="true">
      {selected && <Check size={12} strokeWidth={2.6} />}
    </span>
  )
}

function WorkCard({
  x,
  groups,
  view,
  onOpenWork,
  showSpaceBadge,
  selectMode,
  selected,
  onToggleSelect,
  bindings = EMPTY_LIST,
  onClickSeries,
  hideTopicTag = false,
}) {
  const refs = x.doc ? used(x.doc).size : 0
  const cat = workCategoryOf(x.kind)
  const catLabel = workCategoryLabel(x.kind)
  const formattedBindings = useMemo(
    () => (Array.isArray(bindings) ? bindings.map(formatBindingBadge) : EMPTY_LIST),
    [bindings]
  )
  const shownBindings = formattedBindings.slice(0, 3)
  const overflowCount = Math.max(0, formattedBindings.length - shownBindings.length)
  const fullBindingsTooltip = formattedBindings.map(b => b.tooltip).join('\n')

  return (
    <div className={'gItem' + (selectMode ? ' is-selectable' : '') + (selected ? ' is-selected' : '')}>
      {selectMode && <SelectCheck selected={selected} />}
      <button
        className="gOpen"
        aria-pressed={selectMode ? selected : undefined}
        onClick={e => {
          if (selectMode) {
            onToggleSelect(e.shiftKey)
            return
          }
          onOpenWork(x)
        }}
        title={titleOf(x)}
        aria-label={(selectMode ? (selected ? '取消选择' : '选择') : '打开') + titleOf(x)}
      >
        {view === 'grid' && <Preview x={x} />}
        <div className="gLine">
          {view === 'list' && <FileText size={15} />}
          <strong>{titleOf(x)}</strong>
        </div>
        <div className="gMeta">
          <span className={'nf-work-cat is-' + cat + (x.kind === 'script' ? ' is-script' : '')}>
            {catLabel}
          </span>
          {x.kind === 'script' && <span className="gContinue">口播</span>}
          {shownBindings.map(b => (
            <span
              key={b.key}
              className={'nf-plat-badge is-' + b.status}
              style={{ '--plat-color': b.color }}
              title={b.tooltip}
            >
              <i className="nf-plat-dot" aria-hidden="true" />
              {b.text}
            </span>
          ))}
          {overflowCount > 0 && (
            <span className="nf-plat-more" title={fullBindingsTooltip}>
              +{overflowCount}
            </span>
          )}
          {showSpaceBadge && x.spaceName && <span className="status">{x.spaceName}</span>}
          {x.folder && <span className="gFolderTag"><Folder size={11} />{x.folder}</span>}
          {!hideTopicTag && x.topic && (
            <span
              className="gTopicTag is-clickable"
              onClick={e => {
                if (selectMode || !onClickSeries) return
                e.preventDefault()
                e.stopPropagation()
                onClickSeries(x.topic)
              }}
              title={`查看系列 #${x.topic}`}
            >
              #{x.topic}
            </span>
          )}
          <time>{relTime(stamp(x))}</time>
          {!!refs && <span>引用 {refs}</span>}
        </div>
      </button>
      {!selectMode && (
        <div className="gActions">
          <button aria-label="更多操作" className="dotMenu" onClick={e => { e.stopPropagation(); d.openWorkMenu(x, e.currentTarget, { groups }) }}>
            <Ellipsis size={17} />
          </button>
        </div>
      )}
    </div>
  )
}

function TagPillsEditor({ tags, tagInput, setTagInput, allTags = [], onAddTags, onRemoveTag, placeholder }) {
  const suggested = useMemo(() => allTags.filter(t => !tags.includes(t)), [allTags, tags])
  return (
    <>
      <div className="nf-tag-pills is-dialog">
        {tags.map(tag => (
          <span key={tag} className="nf-tag-pill">
            <span>#{tag}</span>
            <button type="button" aria-label={`移除标签 ${tag}`} onClick={() => onRemoveTag(tag)}>×</button>
          </span>
        ))}
        <input
          type="text"
          className="nf-tag-inline-input"
          maxLength={48}
          placeholder={placeholder || (tags.length ? '回车或逗号继续添加…' : '输入标签，回车或逗号添加…')}
          value={tagInput}
          onChange={e => {
            const val = e.target.value
            if (/[,，]/.test(val)) onAddTags(val)
            else setTagInput(val)
          }}
          onKeyDown={e => {
            if (e.nativeEvent.isComposing || e.keyCode === 229) return
            if (e.key === 'Enter') {
              e.preventDefault()
              if (tagInput.trim()) onAddTags(tagInput)
            } else if (e.key === 'Backspace' && !tagInput && tags.length) {
              onRemoveTag(tags[tags.length - 1])
            }
          }}
          onBlur={() => {
            if (tagInput.trim()) onAddTags(tagInput)
          }}
        />
      </div>
      {suggested.length > 0 && (
        <div className="nf-tag-candidates">
          {suggested.slice(0, 18).map(tag => (
            <button key={tag} type="button" className="nf-tag-cand" onClick={() => onAddTags([tag])}>
              + #{tag}
            </button>
          ))}
        </div>
      )}
    </>
  )
}

function CorpusInspectDialog({ q, refs, allTags, onOpenWork, onClose }) {
  const [text, setText] = useState(q.text || '')
  const [note, setNote] = useState(q.note || '')
  const [tags, setTags] = useState(() => getCorpusTags(q))
  const [tagInput, setTagInput] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [mediaBroken, setMediaBroken] = useState(false)
  const [imgZoom, setImgZoom] = useState(1)
  const [liveDuration, setLiveDuration] = useState(() => Number(q.media?.durationSec) || 0)
  const [remoteBacklinks, setRemoteBacklinks] = useState([])
  const textRef = useRef(null)

  const mediaType = getCorpusMediaType(q)
  const mediaUrl = q.media?.absPath ? buildLocalPreviewUrl(q.media.absPath) : (q.media?.externalUrl || '')
  const hasMedia = !!(q.media?.relPath || q.media?.absPath || q.media?.externalUrl)
  const duration = formatDuration(liveDuration || q.media?.durationSec)
  const extBadge = corpusFileExtBadge(q)

  const ctxText = (q.context || '').trim()
  const cleanText = (q.text || '').trim()
  const hasExtraContext = !!ctxText && ctxText !== cleanText
  const canRepair = hasExtraContext && ctxText.includes(cleanText) && ctxText.length > cleanText.length && ctxText.length <= 420

  useEffect(() => {
    let alive = true
    setRemoteBacklinks([])
    if (!noe.connected || !noe.space?.id || !q?.id) return () => { alive = false }
    const sid = noe.space.id
    noe.request('corpus.backlinks', { spaceId: sid, ref: q.id })
      .then(res => {
        if (!alive) return
        const rows = Array.isArray(res?.backlinks) ? res.backlinks : []
        setRemoteBacklinks(rows.map(b => ({
          id: b.workId,
          workId: b.workId,
          spaceId: sid,
          title: b.title || '未命名稿件',
          count: b.count || 1,
        })))
      })
      .catch(() => {})
    return () => { alive = false }
  }, [q.id])

  const mergedBacklinks = useMemo(() => {
    const map = new Map()
    for (const w of (refs || [])) {
      const wid = resolveWorkCanonicalId(w)
      map.set(wid, {
        id: wid,
        workId: w.hlink?.id || '',
        spaceId: w.hlink?.spaceId || w.spaceId || noe.space?.id || '',
        title: titleOf(w),
        work: w,
      })
    }
    for (const rb of remoteBacklinks) {
      if (!map.has(rb.workId)) map.set(rb.workId, rb)
    }
    return [...map.values()]
  }, [refs, remoteBacklinks])

  const addTags = raw => {
    const added = normalizeCorpusTags(raw)
    if (!added.length) { setTagInput(''); return }
    setTags(prev => normalizeCorpusTags([...prev, ...added]))
    setTagInput('')
  }

  const removeTag = tag => setTags(prev => prev.filter(t => t !== tag))

  const handleOpenLocalFile = () => {
    if (!q.media?.absPath) return
    if (d.native) {
      d.call('openLocalPath', { path: q.media.absPath }).catch(err => toast(err?.message || '无法打开文件'))
    } else if (mediaUrl) {
      window.open(mediaUrl, '_blank', 'noopener')
    }
  }

  const handleRevealLocalFile = () => {
    if (!d.native || !q.media?.absPath) return
    d.call('revealPath', { path: q.media.absPath }).catch(() => {
      d.call('openLocalPath', { path: q.media.absPath, reveal: true }).catch(() => {})
    })
  }

  const handleSave = async () => {
    if (busy) return
    const nextText = text.trim()
    if (!nextText && !hasMedia) {
      setError('原文不能为空')
      textRef.current?.focus()
      return
    }
    const mergedTags = normalizeCorpusTags([...tags, ...normalizeCorpusTags(tagInput)])
    setBusy(true)
    setError('')
    try {
      const nextMedia = q.media && liveDuration > 0 && !q.media.durationSec
        ? { ...q.media, durationSec: Math.round(liveDuration) }
        : q.media
      const ok = await d.updateCorpusItem({
        ...q,
        text: nextText,
        note,
        tags: mergedTags,
        topic: mergedTags[0] || '',
        ...(nextMedia ? { media: nextMedia } : {}),
      })
      if (!ok) {
        setError('保存失败，请检查后重试')
        setBusy(false)
        return
      }
      toast('已保存原料')
      onClose()
    } catch (err) {
      setError(err?.message || String(err))
      setBusy(false)
    }
  }

  const metaLine = [
    ...new Set([
      corpusMediaLabel(mediaType),
      originLabel(q),
      q.originTitle,
      q.media?.fileName,
      q.media?.size ? formatBytes(q.media.size) : '',
      q.createdAt ? new Date(q.createdAt).toLocaleString('zh-CN', { hour12: false }) : '',
    ].filter(Boolean))
  ].join(' · ')

  const fieldLabel = mediaType === 'text'
    ? '摘录原文'
    : mediaType === 'image'
      ? '画面描述 / 识字文本'
      : mediaType === 'video'
        ? '视频摘要 / 台词记录'
        : mediaType === 'audio'
          ? '音频摘要 / 听记要点'
          : '文件说明 / 摘要'

  return (
    <Dialog.Root open={true} onOpenChange={open => { if (!open && !busy) onClose() }}>
      <Dialog.Portal>
        <Dialog.Overlay className="nf-radix-backdrop" />
        <Dialog.Content
          id="dialog"
          className="nf-radix-dialog nf-inspect-dialog is-two-col"
          data-nf-dialog-open="true"
          aria-describedby={undefined}
          onKeyDown={e => {
            if (e.key === 'Enter' && !e.nativeEvent.isComposing && (e.metaKey || e.ctrlKey)) {
              e.preventDefault()
              handleSave()
            }
          }}
        >
          <div className="nf-dlg-head">
            <div className="nf-dlg-title-group">
              <Dialog.Title asChild>
                <h2>原料详情</h2>
              </Dialog.Title>
              <span className={'nf-cc-media-tag is-' + mediaType}>{corpusMediaLabel(mediaType)}</span>
              {q.qid && (
                <button
                  type="button"
                  className="nf-qid-chip"
                  title="点击复制引用标识"
                  onClick={() => d.copy(`[@${q.qid}]`)}
                >
                  [@{q.qid}]
                </button>
              )}
            </div>
            <button type="button" className="nf-dlg-close" aria-label="关闭" onClick={() => { if (!busy) onClose() }}>
              <X size={16} />
            </button>
          </div>

          <div className="nf-inspect-split">
            {/* Left Column: Dedicated Media / Quote Preview Stage */}
            <div className={'nf-inspect-stage is-' + mediaType}>
              {mediaType === 'text' && (
                <div className="nf-stage-quote-card">
                  <span className="nf-stage-quote-mark" aria-hidden="true">“</span>
                  <blockquote className="nf-stage-quote-body">
                    {text.trim() || q.text || '（空白语料）'}
                  </blockquote>
                  <footer className="nf-stage-quote-foot">
                    <span>{originLabel(q)}{q.originTitle ? ` · ${q.originTitle}` : ''}</span>
                    {q.createdAt > 0 && (
                      <time>{new Date(q.createdAt).toLocaleDateString('zh-CN')}</time>
                    )}
                  </footer>
                  {hasExtraContext && (
                    <div className="nf-stage-context-box">
                      <strong>原始语境</strong>
                      <div className="nf-inspect-context">{ctxText}</div>
                    </div>
                  )}
                </div>
              )}

              {mediaType === 'image' && (
                <div className="nf-stage-image-box">
                  <div className="nf-stage-image-viewport">
                    {mediaUrl && !mediaBroken ? (
                      <img
                        src={mediaUrl}
                        alt={q.text || q.media?.fileName || '图料'}
                        style={{
                          transform: `scale(${imgZoom})`,
                          cursor: imgZoom > 1 ? 'zoom-out' : 'zoom-in',
                        }}
                        onClick={() => setImgZoom(z => (z > 1 ? 1 : 2))}
                        onError={() => setMediaBroken(true)}
                      />
                    ) : (
                      <div className="nf-media-fallback">
                        <ImageIcon size={28} />
                        <span>{q.media?.fileName || '图料暂时无法预览'}</span>
                      </div>
                    )}
                  </div>
                  <div className="nf-stage-toolbar">
                    <div className="nf-stage-zoom-controls">
                      <button
                        type="button"
                        className="nf-stage-tool-btn"
                        title="缩小"
                        disabled={imgZoom <= 0.6}
                        onClick={() => setImgZoom(z => Math.max(0.5, Number((z - 0.25).toFixed(2))))}
                      >
                        <ZoomOut size={13} />
                      </button>
                      <span className="nf-stage-zoom-label">{Math.round(imgZoom * 100)}%</span>
                      <button
                        type="button"
                        className="nf-stage-tool-btn"
                        title="放大"
                        disabled={imgZoom >= 3}
                        onClick={() => setImgZoom(z => Math.min(3, Number((z + 0.25).toFixed(2))))}
                      >
                        <ZoomIn size={13} />
                      </button>
                      {imgZoom !== 1 && (
                        <button
                          type="button"
                          className="nf-stage-tool-btn"
                          title="还原比例"
                          onClick={() => setImgZoom(1)}
                        >
                          <RotateCcw size={12} />
                        </button>
                      )}
                    </div>
                    {d.native && q.media?.absPath && (
                      <div className="nf-stage-file-btns">
                        <button type="button" className="nf-stage-tool-btn" onClick={handleOpenLocalFile}>打开原图</button>
                        <button type="button" className="nf-stage-tool-btn" onClick={handleRevealLocalFile}>在{fileManagerName}中显示</button>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {mediaType === 'video' && (
                <div className="nf-stage-video-card">
                  {q.media?.absPath && !mediaBroken ? (
                    <>
                      <div className="nf-inspect-video-box is-stage">
                        <video
                          src={mediaUrl}
                          preload="metadata"
                          controls
                          onLoadedMetadata={e => {
                            const dur = e.currentTarget.duration
                            if (Number.isFinite(dur) && dur > 0) setLiveDuration(dur)
                          }}
                          onError={() => setMediaBroken(true)}
                        />
                        {duration && <span className="nf-cc-duration">{duration}</span>}
                      </div>
                      <div className="nf-stage-toolbar">
                        <span className="nf-stage-filename" title={q.media.fileName}>
                          {q.media.fileName || '本地视频'}
                          {q.media.size ? ` · ${formatBytes(q.media.size)}` : ''}
                        </span>
                        {d.native && (
                          <div className="nf-stage-file-btns">
                            <button type="button" className="nf-stage-tool-btn" onClick={handleRevealLocalFile}>在{fileManagerName}中显示</button>
                          </div>
                        )}
                      </div>
                    </>
                  ) : (q.media?.externalUrl || q.originUrl) ? (
                    <div className="nf-stage-ext-card">
                      <Video size={28} />
                      <strong>{q.media?.fileName || q.originTitle || guessVideoSource(q.media?.externalUrl || q.originUrl)}</strong>
                      <small>{q.media?.externalUrl || q.originUrl}</small>
                      <button
                        type="button"
                        className="primary nf-stage-open-btn"
                        onClick={() => {
                          const targetUrl = q.originUrl || q.media?.externalUrl
                          onClose()
                          d.origin({ ...q, originUrl: targetUrl })
                        }}
                      >
                        <Play size={13} fill="currentColor" /> 在内置浏览器打开视频
                      </button>
                    </div>
                  ) : (
                    <div className="nf-media-fallback">
                      <Video size={28} />
                      <span>{q.media?.fileName || '视频文件不可用'}</span>
                    </div>
                  )}
                </div>
              )}

              {mediaType === 'audio' && (
                <div className="nf-stage-audio-card">
                  <div className="nf-stage-audio-hero">
                    <div className="nf-stage-audio-disc">
                      <Music size={24} />
                    </div>
                    <div className="nf-stage-audio-wave" aria-hidden="true">
                      <span /><span /><span /><span /><span /><span /><span /><span /><span /><span /><span /><span />
                    </div>
                  </div>
                  <div className="nf-stage-audio-meta">
                    <strong>{q.media?.fileName || q.originTitle || '音频原料'}</strong>
                    <div className="nf-stage-audio-pills">
                      <span className="nf-file-ext-pill">{extBadge}</span>
                      {duration && <span>{duration}</span>}
                      {q.media?.size > 0 && <span>{formatBytes(q.media.size)}</span>}
                    </div>
                  </div>
                  {mediaUrl && !mediaBroken ? (
                    <audio
                      className="nf-stage-audio-player"
                      src={mediaUrl}
                      preload="metadata"
                      controls
                      onLoadedMetadata={e => {
                        const dur = e.currentTarget.duration
                        if (Number.isFinite(dur) && dur > 0) setLiveDuration(dur)
                      }}
                      onError={() => setMediaBroken(true)}
                    />
                  ) : (q.media?.externalUrl || q.originUrl) ? (
                    <button
                      type="button"
                      className="soft nf-stage-open-btn"
                      onClick={() => {
                        const targetUrl = q.originUrl || q.media?.externalUrl
                        onClose()
                        d.origin({ ...q, originUrl: targetUrl })
                      }}
                    >
                      <ExternalLink size={13} /> 打开外部音频链接
                    </button>
                  ) : (
                    <div className="nf-media-fallback is-compact">
                      <span>音频文件暂不可播放</span>
                    </div>
                  )}
                  {d.native && q.media?.absPath && (
                    <div className="nf-stage-file-btns is-centered">
                      <button type="button" className="nf-stage-tool-btn" onClick={handleOpenLocalFile}>系统播放器打开</button>
                      <button type="button" className="nf-stage-tool-btn" onClick={handleRevealLocalFile}>在{fileManagerName}中显示</button>
                    </div>
                  )}
                </div>
              )}

              {mediaType === 'other' && (
                <div className="nf-stage-file-card">
                  <div className="nf-stage-file-emblem">
                    <FileIcon size={30} strokeWidth={1.5} />
                    <span>{extBadge}</span>
                  </div>
                  <strong className="nf-stage-file-title">{q.media?.fileName || q.originTitle || '未命名文件'}</strong>
                  <div className="nf-stage-file-specs">
                    {q.media?.size > 0 && <span>{formatBytes(q.media.size)}</span>}
                    {q.media?.mime && <span>{q.media.mime}</span>}
                  </div>
                  {q.media?.absPath && (
                    <p className="nf-stage-file-path" title={q.media.absPath}>
                      {shortenPathLabel(q.media.absPath)}
                    </p>
                  )}
                  <div className="nf-stage-file-actions">
                    {q.media?.absPath && (
                      <button type="button" className="primary nf-stage-open-btn" onClick={handleOpenLocalFile}>
                        <FolderOpen size={14} /> 打开文件
                      </button>
                    )}
                    {d.native && q.media?.absPath && (
                      <button type="button" className="soft nf-stage-open-btn" onClick={handleRevealLocalFile}>
                        <Folder size={14} /> 在{fileManagerName}中显示
                      </button>
                    )}
                    {!q.media?.absPath && (q.media?.externalUrl || q.originUrl) && (
                      <button
                        type="button"
                        className="primary nf-stage-open-btn"
                        onClick={() => {
                          onClose()
                          d.origin({ ...q, originUrl: q.originUrl || q.media?.externalUrl })
                        }}
                      >
                        <ExternalLink size={14} /> 打开文件出处
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* Right Column: Editable Text/Caption, Tags, Notes, Provenance & Cited Works */}
            <div className="nf-inspect-form">
              <div className="nf-inspect-field">
                <div className="nf-inspect-label-row">
                  <label htmlFor="nf-inspect-text">{fieldLabel}</label>
                  {canRepair && (
                    <button
                      type="button"
                      className="nf-inspect-repair"
                      onClick={() => {
                        setText(ctxText)
                        toast('已填入完整上下文，点「保存」生效')
                      }}
                    >
                      补全为完整上下文
                    </button>
                  )}
                </div>
                <textarea
                  id="nf-inspect-text"
                  ref={textRef}
                  rows={mediaType === 'text' ? 5 : 3}
                  value={text}
                  onChange={e => setText(e.target.value)}
                  placeholder={mediaType === 'text' ? '输入或编辑语料原文…' : '补充文字说明、核心观点或检索关键词…'}
                />
              </div>

              <div className="nf-inspect-field">
                <label>标签</label>
                <TagPillsEditor
                  tags={tags}
                  tagInput={tagInput}
                  setTagInput={setTagInput}
                  allTags={allTags}
                  onAddTags={addTags}
                  onRemoveTag={removeTag}
                />
              </div>

              <div className="nf-inspect-field">
                <label htmlFor="nf-inspect-note">备注</label>
                <textarea
                  id="nf-inspect-note"
                  rows={2}
                  value={note}
                  onChange={e => setNote(e.target.value)}
                  placeholder="添加灵感、看法或稿件用途…"
                />
              </div>

              <div className="nf-inspect-meta-grid">
                <div className="nf-inspect-info">
                  <strong>来源与时间</strong>
                  <p>{metaLine || '本地原料'}</p>
                </div>
                {(q.originUrl || q.media?.externalUrl) && (
                  <div className="nf-inspect-info">
                    <strong>出处链接</strong>
                    <p className="nf-inspect-url">
                      <button type="button" onClick={() => { onClose(); d.origin({ ...q, originUrl: q.originUrl || q.media?.externalUrl }) }}>
                        {q.originUrl || q.media?.externalUrl} ↗
                      </button>
                    </p>
                  </div>
                )}
                <div className="nf-inspect-info">
                  <strong>引用此原料的作品（{mergedBacklinks.length}）</strong>
                  {mergedBacklinks.length > 0 ? (
                    <div className="nf-inspect-backlinks">
                      {mergedBacklinks.map(bl => (
                        <button
                          key={bl.id}
                          type="button"
                          className="nf-inspect-bl-chip"
                          onClick={() => {
                            onClose()
                            if (bl.work && onOpenWork) onOpenWork(bl.work)
                            else if (bl.work) d.openWork(bl.work)
                            else if (bl.workId && noe.connected) noe.openWork(bl.workId, bl.spaceId || noe.space?.id).catch(() => {})
                          }}
                        >
                          <FileText size={11} />
                          <span>{bl.title}</span>
                        </button>
                      ))}
                    </div>
                  ) : (
                    <p className="is-muted">暂未被任何作品引用</p>
                  )}
                </div>
              </div>

              {error && <div className="nf-inspect-error" role="alert">{error}</div>}
            </div>
          </div>

          <div className="nf-inspect-foot">
            <div className="nf-inspect-foot-left">
              <button
                type="button"
                className="soft nf-inspect-ask"
                disabled={busy}
                onClick={() => {
                  onClose()
                  d.toChat(d.corpus.find(item => item.id === q.id) || q)
                }}
              >
                <IconNoeSpark size={13} />问 Susie
              </button>
              <button
                type="button"
                className="soft"
                disabled={busy}
                onClick={() => d.copy(text || q.text || q.media?.fileName || '')}
              >
                <Copy size={13} />复制文本
              </button>
            </div>
            <div className="nf-inspect-foot-right">
              <button type="button" className="soft" disabled={busy} onClick={onClose}>取消</button>
              <button type="button" className="primary" disabled={busy} onClick={handleSave}>
                {busy ? '保存中…' : '保存'}
              </button>
            </div>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

function CorpusCreateDialog({ initialMediaType = 'text', allTags, onClose }) {
  const validInit = ['text', 'image', 'video', 'audio', 'other'].includes(initialMediaType) ? initialMediaType : 'text'
  const [mediaType, setMediaType] = useState(validInit)
  const [text, setText] = useState('')
  const [note, setNote] = useState('')
  const [tags, setTags] = useState([])
  const [tagInput, setTagInput] = useState('')
  const [source, setSource] = useState('')
  const [originTitle, setOriginTitle] = useState('')
  const [originUrl, setOriginUrl] = useState('')

  // Unified local file drafts per category: { sourcePath?, file?, dataUrl?, previewUrl?, fileName, mime, size }
  const [imageDraft, setImageDraft] = useState(null)
  const [imgPreviewBroken, setImgPreviewBroken] = useState(false)

  const [videoMode, setVideoMode] = useState('local') // 'local' | 'url'
  const [videoDraft, setVideoDraft] = useState(null)
  const [videoPreviewBroken, setVideoPreviewBroken] = useState(false)
  const [videoDuration, setVideoDuration] = useState(0)
  const [videoUrl, setVideoUrl] = useState('')

  const [audioDraft, setAudioDraft] = useState(null)
  const [audioDuration, setAudioDuration] = useState(0)
  const [audioPreviewBroken, setAudioPreviewBroken] = useState(false)

  const [otherDraft, setOtherDraft] = useState(null)

  const [dragOver, setDragOver] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const textRef = useRef(null)
  const fileInputRef = useRef(null)
  const blobUrlsRef = useRef(new Set())

  const isOffline = !noe.connected

  const makePreviewBlob = useCallback(file => {
    const u = URL.createObjectURL(file)
    blobUrlsRef.current.add(u)
    return u
  }, [])

  useEffect(() => {
    return () => {
      for (const u of blobUrlsRef.current) {
        try { URL.revokeObjectURL(u) } catch {}
      }
      blobUrlsRef.current.clear()
    }
  }, [])

  const addTags = raw => {
    const added = normalizeCorpusTags(raw)
    if (!added.length) { setTagInput(''); return }
    setTags(prev => normalizeCorpusTags([...prev, ...added]))
    setTagInput('')
  }

  const removeTag = tag => setTags(prev => prev.filter(t => t !== tag))

  const acceptImageFile = useCallback(async file => {
    if (!file) return
    const ext = (file.name || '').toLowerCase()
    if (!String(file.type || '').startsWith('image/') && !/\.(png|jpg|jpeg|webp|gif|svg|avif|bmp)$/i.test(ext)) {
      setError('请选择图片格式文件（PNG / JPG / WebP / GIF / SVG / AVIF / BMP）')
      return
    }
    const localPath = extractLocalFilePath(file)
    setImgPreviewBroken(false)
    if (localPath) {
      setImageDraft({
        sourcePath: localPath,
        file,
        previewUrl: makePreviewBlob(file),
        fileName: file.name || localPath.split(/[\\/]/).pop() || 'image.png',
        mime: file.type || 'image/png',
        size: file.size || 0,
      })
      setError('')
      return
    }
    try {
      const dataUrl = await readFileAsDataUrl(file)
      setImageDraft({
        dataUrl,
        file,
        previewUrl: dataUrl,
        fileName: file.name || `image-${Date.now()}.${(file.type.split('/')[1] || 'png').replace(/[^a-z0-9]/gi, '')}`,
        mime: file.type || 'image/png',
        size: file.size || 0,
      })
      setError('')
    } catch (err) {
      setError(err?.message || '读取图料失败')
    }
  }, [makePreviewBlob])

  const acceptVideoFile = useCallback(file => {
    if (!file) return
    const ext = (file.name || '').toLowerCase()
    if (!String(file.type || '').startsWith('video/') && !/\.(mp4|mov|webm|m4v|mkv)$/i.test(ext)) {
      setError('请选择视频格式文件（MP4 / MOV / WebM / M4V / MKV）')
      return
    }
    const localPath = extractLocalFilePath(file)
    const blobUrl = makePreviewBlob(file)
    setVideoMode('local')
    setVideoDuration(0)
    setVideoPreviewBroken(false)
    setVideoDraft({
      sourcePath: localPath || undefined,
      file,
      previewUrl: blobUrl,
      fileName: file.name || `video-${Date.now()}.mp4`,
      mime: file.type || 'video/mp4',
      size: file.size || 0,
    })
    setError('')
  }, [makePreviewBlob])

  const acceptAudioFile = useCallback(file => {
    if (!file) return
    const ext = (file.name || '').toLowerCase()
    if (!String(file.type || '').startsWith('audio/') && !/\.(mp3|wav|m4a|flac|aac|ogg|opus)$/i.test(ext)) {
      setError('请选择音频格式文件（MP3 / WAV / M4A / FLAC / AAC / OGG / OPUS）')
      return
    }
    const localPath = extractLocalFilePath(file)
    const blobUrl = makePreviewBlob(file)
    setAudioDuration(0)
    setAudioPreviewBroken(false)
    setAudioDraft({
      sourcePath: localPath || undefined,
      file,
      previewUrl: blobUrl,
      fileName: file.name || `audio-${Date.now()}.mp3`,
      mime: file.type || 'audio/mpeg',
      size: file.size || 0,
    })
    setError('')
  }, [makePreviewBlob])

  const acceptOtherFile = useCallback(file => {
    if (!file) return
    const name = String(file.name || '').trim()
    if (!/\.[a-z0-9][a-z0-9._-]{0,15}$/i.test(name)) {
      setError('所选文件缺少扩展名，请保留有效的文件扩展名（如 .pdf / .docx / .html / .csv / .zip）')
      return
    }
    const localPath = extractLocalFilePath(file)
    setOtherDraft({
      sourcePath: localPath || undefined,
      file,
      fileName: name,
      mime: file.type || 'application/octet-stream',
      size: file.size || 0,
    })
    setError('')
  }, [])

  const handlePickMedia = async kind => {
    setError('')
    if (d.native && (kind === 'image' || kind === 'video')) {
      try {
        const res = await d.call('pickCorpusMedia', { mediaType: kind })
        if (!res || res.cancelled) return
        if (kind === 'image') {
          setImgPreviewBroken(false)
          setImageDraft({
            sourcePath: res.sourcePath,
            previewUrl: buildLocalPreviewUrl(res.sourcePath),
            fileName: res.fileName || String(res.sourcePath || '').split(/[\\/]/).pop() || 'image',
            mime: res.mime || 'image/png',
            size: res.size || 0,
          })
        } else {
          setVideoDuration(0)
          setVideoPreviewBroken(false)
          setVideoDraft({
            sourcePath: res.sourcePath,
            previewUrl: buildLocalPreviewUrl(res.sourcePath),
            fileName: res.fileName || String(res.sourcePath || '').split(/[\\/]/).pop() || 'video',
            mime: res.mime || 'video/mp4',
            size: res.size || 0,
          })
        }
        return
      } catch {
        // Fallback to standard file input below
      }
    }
    fileInputRef.current?.click()
  }

  const handleDrop = e => {
    e.preventDefault()
    e.stopPropagation()
    setDragOver(false)
    const file = e.dataTransfer?.files?.[0]
    if (!file) return
    if (mediaType === 'image') acceptImageFile(file)
    else if (mediaType === 'video') acceptVideoFile(file)
    else if (mediaType === 'audio') acceptAudioFile(file)
    else if (mediaType === 'other') acceptOtherFile(file)
  }

  const handlePaste = e => {
    if (mediaType !== 'image') return
    const items = Array.from(e.clipboardData?.items || [])
    const imgItem = items.find(it => it.kind === 'file' && String(it.type || '').startsWith('image/'))
    if (!imgItem) return
    const file = imgItem.getAsFile()
    if (!file) return
    e.preventDefault()
    acceptImageFile(file)
    toast('已从剪贴板粘贴图片')
  }

  const buildSaveMediaPayload = async draft => {
    if (draft.sourcePath) {
      return {
        sourcePath: draft.sourcePath,
        fileName: draft.fileName,
        mime: draft.mime,
      }
    }
    const dataUrl = draft.dataUrl || (draft.file ? await readFileAsDataUrl(draft.file) : '')
    return {
      dataUrl,
      fileName: draft.fileName,
      mime: draft.mime,
    }
  }

  const handleSave = async () => {
    if (busy) return
    setError('')
    const mergedTags = normalizeCorpusTags([...tags, ...normalizeCorpusTags(tagInput)])
    const cleanText = text.trim()
    const cleanNote = note.trim()
    const cleanSource = source.trim()
    const cleanTitle = originTitle.trim()

    if (mediaType === 'text') {
      if (!cleanText) {
        setError('请输入或粘贴语料原文')
        textRef.current?.focus()
        return
      }
      const cleanUrl = originUrl.trim()
      if (cleanUrl && !isValidHttpUrl(cleanUrl)) {
        setError('出处链接请填写合法的 http:// 或 https:// 地址')
        return
      }
      setBusy(true)
      try {
        const added = await d.add(cleanText, cleanNote, {
          sourceType: 'manual',
          source: cleanSource || '手动录入',
          originTitle: cleanTitle,
          originUrl: cleanUrl,
          tags: mergedTags,
          topic: mergedTags[0] || '',
          mediaType: 'text',
        })
        if (!added) {
          setError('这条语料已存在，或当前离线未能写入。已保留你的输入。')
          setBusy(false)
          return
        }
        toast('已收入原料库')
        onClose()
      } catch (err) {
        setError(err?.message || '录入失败，已保留你的输入')
        setBusy(false)
      }
      return
    }

    if (mediaType === 'image') {
      if (!imageDraft) {
        setError('请先选择、拖入或 ⌘V 粘贴一张图料')
        return
      }
      if (!noe.connected) {
        setError('当前未连接 Hearth 内核，暂无法保存本地图料。已保留你的输入，连接后再试。')
        return
      }
      setBusy(true)
      try {
        const payload = await buildSaveMediaPayload(imageDraft)
        const savedMedia = await noe.request('corpus.saveMedia', payload)
        const added = await d.add(cleanText, cleanNote, {
          sourceType: 'image',
          source: cleanSource || '图料录入',
          originTitle: cleanTitle || imageDraft.fileName,
          tags: mergedTags,
          topic: mergedTags[0] || '',
          mediaType: 'image',
          media: savedMedia,
        })
        if (!added) {
          setError('保存图料失败，请重试。已保留你的输入。')
          setBusy(false)
          return
        }
        toast('已收入图料')
        onClose()
      } catch (err) {
        setError(err?.message || '保存图料失败，已保留你的输入')
        setBusy(false)
      }
      return
    }

    if (mediaType === 'video') {
      if (videoMode === 'url') {
        const cleanUrl = videoUrl.trim()
        if (!isValidHttpUrl(cleanUrl)) {
          setError('请填写合法的视频链接（http:// 或 https://）')
          return
        }
        setBusy(true)
        try {
          const added = await d.add(cleanText, cleanNote, {
            sourceType: 'web',
            source: cleanSource || guessVideoSource(cleanUrl),
            originTitle: cleanTitle,
            originUrl: cleanUrl,
            tags: mergedTags,
            topic: mergedTags[0] || '',
            mediaType: 'video',
            media: { externalUrl: cleanUrl },
          })
          if (!added) {
            setError('这条视频原料已存在，或当前未能写入。已保留你的输入。')
            setBusy(false)
            return
          }
          toast('已收入视频原料')
          onClose()
        } catch (err) {
          setError(err?.message || '保存视频原料失败，已保留你的输入')
          setBusy(false)
        }
        return
      }

      if (!videoDraft) {
        setError('请选择或拖入一个本地视频，或切换到「外部链接」模式')
        return
      }
      if (!noe.connected) {
        setError('当前未连接 Hearth 内核，暂无法保存本地视频。已保留你的输入，或改用「外部链接」。')
        return
      }
      setBusy(true)
      try {
        const payload = await buildSaveMediaPayload(videoDraft)
        const savedMedia = await noe.request('corpus.saveMedia', payload)
        const mediaPayload = videoDuration > 0
          ? { ...savedMedia, durationSec: Math.round(videoDuration) }
          : savedMedia
        const added = await d.add(cleanText, cleanNote, {
          sourceType: 'video',
          source: cleanSource || '视频录入',
          originTitle: cleanTitle || videoDraft.fileName,
          tags: mergedTags,
          topic: mergedTags[0] || '',
          mediaType: 'video',
          media: mediaPayload,
        })
        if (!added) {
          setError('保存视频原料失败，请重试。已保留你的输入。')
          setBusy(false)
          return
        }
        toast('已收入视频原料')
        onClose()
      } catch (err) {
        setError(err?.message || '保存视频原料失败，已保留你的输入')
        setBusy(false)
      }
      return
    }

    if (mediaType === 'audio') {
      if (!audioDraft) {
        setError('请先选择或拖入一个音频文件（MP3 / WAV / M4A / FLAC 等）')
        return
      }
      if (!noe.connected) {
        setError('当前未连接 Hearth 内核，暂无法保存本地音频。已保留你的输入。')
        return
      }
      setBusy(true)
      try {
        const payload = await buildSaveMediaPayload(audioDraft)
        const savedMedia = await noe.request('corpus.saveMedia', payload)
        const mediaPayload = audioDuration > 0
          ? { ...savedMedia, durationSec: Math.round(audioDuration) }
          : savedMedia
        const added = await d.add(cleanText, cleanNote, {
          sourceType: 'audio',
          source: cleanSource || '音频录入',
          originTitle: cleanTitle || audioDraft.fileName,
          tags: mergedTags,
          topic: mergedTags[0] || '',
          mediaType: 'audio',
          media: mediaPayload,
        })
        if (!added) {
          setError('保存音频原料失败，请重试。已保留你的输入。')
          setBusy(false)
          return
        }
        toast('已收入音频原料')
        onClose()
      } catch (err) {
        setError(err?.message || '保存音频原料失败，已保留你的输入')
        setBusy(false)
      }
      return
    }

    // mediaType === 'other'
    if (!otherDraft) {
      setError('请先选择或拖入要归档的参考文件（PDF / HTML / 文档 / 表格 / 压缩包等）')
      return
    }
    if (!noe.connected) {
      setError('当前未连接 Hearth 内核，暂无法保存本地文件。已保留你的输入。')
      return
    }
    setBusy(true)
    try {
      const payload = await buildSaveMediaPayload(otherDraft)
      const savedMedia = await noe.request('corpus.saveMedia', payload)
      const added = await d.add(cleanText, cleanNote, {
        sourceType: 'file',
        source: cleanSource || '文件录入',
        originTitle: cleanTitle || otherDraft.fileName,
        tags: mergedTags,
        topic: mergedTags[0] || '',
        mediaType: 'other',
        media: savedMedia,
      })
      if (!added) {
        setError('保存文件原料失败，请重试。已保留你的输入。')
        setBusy(false)
        return
      }
      toast('已收入文件原料')
      onClose()
    } catch (err) {
      setError(err?.message || '保存文件原料失败，已保留你的输入')
      setBusy(false)
    }
  }

  const imagePreviewSrc = imageDraft?.previewUrl || imageDraft?.dataUrl || (imageDraft?.sourcePath ? buildLocalPreviewUrl(imageDraft.sourcePath) : '')
  const fileAccept = mediaType === 'image'
    ? 'image/*,.svg,.avif,.bmp'
    : mediaType === 'video'
      ? 'video/*,.mkv,.mov,.m4v'
      : mediaType === 'audio'
        ? 'audio/*,.mp3,.wav,.m4a,.flac,.aac,.ogg,.opus'
        : '*/*'

  return (
    <Dialog.Root open={true} onOpenChange={open => { if (!open && !busy) onClose() }}>
      <Dialog.Portal>
        <Dialog.Overlay className="nf-radix-backdrop" />
        <Dialog.Content
          id="dialog"
          className="nf-radix-dialog nf-create-dialog"
          data-nf-dialog-open="true"
          aria-describedby={undefined}
          onPaste={handlePaste}
          onKeyDown={e => {
            if (e.key === 'Enter' && !e.nativeEvent.isComposing && (e.metaKey || e.ctrlKey)) {
              e.preventDefault()
              handleSave()
            }
          }}
        >
          <div className="nf-dlg-head">
            <Dialog.Title asChild>
              <h2>录入原料</h2>
            </Dialog.Title>
            <button type="button" className="nf-dlg-close" aria-label="关闭" onClick={() => { if (!busy) onClose() }}>
              <X size={16} />
            </button>
          </div>

          <div className="nf-create-tabs">
            <SegmentedControl
              ariaLabel="选择原料形态"
              value={mediaType}
              onChange={val => { setMediaType(val); setError('') }}
              options={[
                { value: 'text', label: '语料', icon: AlignLeft },
                { value: 'image', label: '图料', icon: ImageIcon },
                { value: 'video', label: '视频', icon: Video },
                { value: 'audio', label: '音频', icon: Music },
                { value: 'other', label: '其他', icon: FileIcon },
              ]}
            />
          </div>

          {isOffline && (
            <div className="nf-create-offline" role="status">
              <AlertCircle size={14} />
              <span>当前未连接 Hearth 内核：本地媒体与文件暂无法落盘保存，已保留你的输入内容。</span>
            </div>
          )}

          <input
            ref={fileInputRef}
            type="file"
            hidden
            accept={fileAccept}
            onChange={e => {
              const file = e.target.files?.[0]
              e.target.value = ''
              if (!file) return
              if (mediaType === 'image') acceptImageFile(file)
              else if (mediaType === 'video') acceptVideoFile(file)
              else if (mediaType === 'audio') acceptAudioFile(file)
              else if (mediaType === 'other') acceptOtherFile(file)
            }}
          />

          <div className="nf-inspect-body">
            {mediaType === 'text' && (
              <>
                <div className="nf-inspect-field">
                  <label htmlFor="nf-create-text">原文</label>
                  <textarea
                    id="nf-create-text"
                    ref={textRef}
                    rows={4}
                    autoFocus
                    value={text}
                    onChange={e => setText(e.target.value)}
                    placeholder="输入或粘贴值得留下的金句、观点或段落…"
                  />
                </div>
                <div className="nf-inspect-field">
                  <label htmlFor="nf-create-note">备注（选填）</label>
                  <textarea
                    id="nf-create-note"
                    rows={2}
                    value={note}
                    onChange={e => setNote(e.target.value)}
                    placeholder="给自己留一句启发或稿件用途…"
                  />
                </div>
                <div className="nf-inspect-field">
                  <label>标签</label>
                  <TagPillsEditor
                    tags={tags}
                    tagInput={tagInput}
                    setTagInput={setTagInput}
                    allTags={allTags}
                    onAddTags={addTags}
                    onRemoveTag={removeTag}
                  />
                </div>
                <div className="nf-create-meta-grid">
                  <div className="nf-inspect-field">
                    <label htmlFor="nf-create-source">来源（选填）</label>
                    <input
                      id="nf-create-source"
                      type="text"
                      value={source}
                      onChange={e => setSource(e.target.value)}
                      placeholder="例如：播客 / 书籍 / 手动录入"
                    />
                  </div>
                  <div className="nf-inspect-field">
                    <label htmlFor="nf-create-title">标题（选填）</label>
                    <input
                      id="nf-create-title"
                      type="text"
                      value={originTitle}
                      onChange={e => setOriginTitle(e.target.value)}
                      placeholder="文章或章节标题"
                    />
                  </div>
                  <div className="nf-inspect-field is-span-2">
                    <label htmlFor="nf-create-url">出处链接（选填）</label>
                    <input
                      id="nf-create-url"
                      type="url"
                      value={originUrl}
                      onChange={e => setOriginUrl(e.target.value)}
                      placeholder="https://…"
                    />
                  </div>
                </div>
              </>
            )}

            {mediaType === 'image' && (
              <>
                <div
                  className={'nf-dropzone' + (dragOver ? ' is-drag' : '') + (imageDraft ? ' has-file' : '')}
                  onDragOver={e => { e.preventDefault(); setDragOver(true) }}
                  onDragLeave={() => setDragOver(false)}
                  onDrop={handleDrop}
                  onClick={() => { if (!imageDraft) handlePickMedia('image') }}
                  role={imageDraft ? undefined : 'button'}
                  tabIndex={imageDraft ? undefined : 0}
                  onKeyDown={e => {
                    if (!imageDraft && (e.key === 'Enter' || e.key === ' ')) {
                      e.preventDefault()
                      handlePickMedia('image')
                    }
                  }}
                >
                  {imageDraft ? (
                    <div className="nf-drop-preview">
                      {imagePreviewSrc && !imgPreviewBroken ? (
                        <img
                          src={imagePreviewSrc}
                          alt={imageDraft.fileName}
                          onError={() => setImgPreviewBroken(true)}
                        />
                      ) : (
                        <div className="nf-media-fallback">
                          <ImageIcon size={24} />
                          <span>已选本地图料（保存后可预览）</span>
                        </div>
                      )}
                      <div className="nf-drop-meta">
                        <span className="nf-drop-name">{imageDraft.fileName}</span>
                        {imageDraft.size > 0 && <span className="nf-drop-size">{formatBytes(imageDraft.size)}</span>}
                        <div className="nf-drop-actions">
                          <button type="button" className="mini-act" onClick={() => fileInputRef.current?.click()}>更换</button>
                          <button type="button" className="mini-act" onClick={() => { setImageDraft(null); setImgPreviewBroken(false) }}>移除</button>
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div className="nf-drop-empty">
                      <Upload size={22} />
                      <strong>点击选择图料、拖拽到此，或按 {fmtShortcut('⌘V')} 粘贴截图</strong>
                      <span>支持 PNG / JPG / WebP / GIF / SVG / AVIF / BMP，原文件流式落盘无大小限制</span>
                    </div>
                  )}
                </div>

                <div className="nf-inspect-field">
                  <label htmlFor="nf-create-img-text">画面描述 / 识字文本（选填）</label>
                  <textarea
                    id="nf-create-img-text"
                    rows={3}
                    value={text}
                    onChange={e => setText(e.target.value)}
                    placeholder="补充图中的关键文字、构图亮点或灵感描述，便于检索与引用…"
                  />
                </div>
                <div className="nf-inspect-field">
                  <label htmlFor="nf-create-img-note">备注（选填）</label>
                  <textarea
                    id="nf-create-img-note"
                    rows={2}
                    value={note}
                    onChange={e => setNote(e.target.value)}
                    placeholder="记录用途或想法…"
                  />
                </div>
                <div className="nf-inspect-field">
                  <label>标签</label>
                  <TagPillsEditor
                    tags={tags}
                    tagInput={tagInput}
                    setTagInput={setTagInput}
                    allTags={allTags}
                    onAddTags={addTags}
                    onRemoveTag={removeTag}
                  />
                </div>
              </>
            )}

            {mediaType === 'video' && (
              <>
                <div className="nf-create-video-modes">
                  <button
                    type="button"
                    className={'nf-vmode-btn' + (videoMode === 'local' ? ' is-active' : '')}
                    onClick={() => { setVideoMode('local'); setError('') }}
                  >
                    <Video size={13} />本地视频文件
                  </button>
                  <button
                    type="button"
                    className={'nf-vmode-btn' + (videoMode === 'url' ? ' is-active' : '')}
                    onClick={() => { setVideoMode('url'); setError('') }}
                  >
                    <Link2 size={13} />外部链接（抖音 / B站 / 小红书 / 视频号）
                  </button>
                </div>

                {videoMode === 'local' ? (
                  <div
                    className={'nf-dropzone' + (dragOver ? ' is-drag' : '') + (videoDraft ? ' has-file' : '')}
                    onDragOver={e => { e.preventDefault(); setDragOver(true) }}
                    onDragLeave={() => setDragOver(false)}
                    onDrop={handleDrop}
                    onClick={() => { if (!videoDraft) handlePickMedia('video') }}
                    role={videoDraft ? undefined : 'button'}
                    tabIndex={videoDraft ? undefined : 0}
                    onKeyDown={e => {
                      if (!videoDraft && (e.key === 'Enter' || e.key === ' ')) {
                        e.preventDefault()
                        handlePickMedia('video')
                      }
                    }}
                  >
                    {videoDraft ? (
                      <div className="nf-drop-preview">
                        {videoDraft.previewUrl && !videoPreviewBroken ? (
                          <div className="nf-inspect-video-box">
                            <video
                              src={videoDraft.previewUrl}
                              preload="metadata"
                              controls
                              onLoadedMetadata={e => {
                                const dur = e.currentTarget.duration
                                if (Number.isFinite(dur) && dur > 0) setVideoDuration(dur)
                              }}
                              onError={() => setVideoPreviewBroken(true)}
                            />
                            {videoDuration > 0 && <span className="nf-cc-duration">{formatDuration(videoDuration)}</span>}
                          </div>
                        ) : (
                          <div className="nf-media-fallback">
                            <Video size={24} />
                            <span>已选本地视频（保存后可播放）</span>
                          </div>
                        )}
                        <div className="nf-drop-meta">
                          <span className="nf-drop-name">{videoDraft.fileName}</span>
                          {videoDraft.size > 0 && <span className="nf-drop-size">{formatBytes(videoDraft.size)}</span>}
                          {videoDuration > 0 && <span className="nf-drop-size">{formatDuration(videoDuration)}</span>}
                          <div className="nf-drop-actions">
                            <button type="button" className="mini-act" onClick={() => handlePickMedia('video')}>更换</button>
                            <button type="button" className="mini-act" onClick={() => { setVideoDraft(null); setVideoDuration(0); setVideoPreviewBroken(false) }}>移除</button>
                          </div>
                        </div>
                      </div>
                    ) : (
                      <div className="nf-drop-empty">
                        <Video size={22} />
                        <strong>点击选择本地视频，或拖拽视频到此</strong>
                        <span>支持 MP4 / MOV / WebM / M4V / MKV，流式复制不限文件体积</span>
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="nf-inspect-field">
                    <label htmlFor="nf-create-video-url">外部视频链接</label>
                    <input
                      id="nf-create-video-url"
                      type="url"
                      value={videoUrl}
                      onChange={e => setVideoUrl(e.target.value)}
                      placeholder="粘贴抖音 / B站 / 小红书 / 视频号链接 https://…"
                    />
                  </div>
                )}

                <div className="nf-inspect-field">
                  <label htmlFor="nf-create-video-text">摘要 / 标题（选填）</label>
                  <textarea
                    id="nf-create-video-text"
                    rows={3}
                    value={text}
                    onChange={e => setText(e.target.value)}
                    placeholder="记录核心台词、节奏拆解、钩子或标题摘要…"
                  />
                </div>
                <div className="nf-inspect-field">
                  <label htmlFor="nf-create-video-note">备注（选填）</label>
                  <textarea
                    id="nf-create-video-note"
                    rows={2}
                    value={note}
                    onChange={e => setNote(e.target.value)}
                    placeholder="写下可复用的拍摄手法或选题灵感…"
                  />
                </div>
                <div className="nf-inspect-field">
                  <label>标签</label>
                  <TagPillsEditor
                    tags={tags}
                    tagInput={tagInput}
                    setTagInput={setTagInput}
                    allTags={allTags}
                    onAddTags={addTags}
                    onRemoveTag={removeTag}
                  />
                </div>
              </>
            )}

            {mediaType === 'audio' && (
              <>
                <div
                  className={'nf-dropzone' + (dragOver ? ' is-drag' : '') + (audioDraft ? ' has-file' : '')}
                  onDragOver={e => { e.preventDefault(); setDragOver(true) }}
                  onDragLeave={() => setDragOver(false)}
                  onDrop={handleDrop}
                  onClick={() => { if (!audioDraft) handlePickMedia('audio') }}
                  role={audioDraft ? undefined : 'button'}
                  tabIndex={audioDraft ? undefined : 0}
                  onKeyDown={e => {
                    if (!audioDraft && (e.key === 'Enter' || e.key === ' ')) {
                      e.preventDefault()
                      handlePickMedia('audio')
                    }
                  }}
                >
                  {audioDraft ? (
                    <div className="nf-drop-preview">
                      {audioDraft.previewUrl && !audioPreviewBroken && (
                        <audio
                          className="nf-drop-audio"
                          src={audioDraft.previewUrl}
                          preload="metadata"
                          controls
                          onLoadedMetadata={e => {
                            const dur = e.currentTarget.duration
                            if (Number.isFinite(dur) && dur > 0) setAudioDuration(dur)
                          }}
                          onError={() => setAudioPreviewBroken(true)}
                        />
                      )}
                      <div className="nf-drop-meta">
                        <span className="nf-drop-name">♪ {audioDraft.fileName}</span>
                        {audioDraft.size > 0 && <span className="nf-drop-size">{formatBytes(audioDraft.size)}</span>}
                        {audioDuration > 0 && <span className="nf-drop-size">{formatDuration(audioDuration)}</span>}
                        <div className="nf-drop-actions">
                          <button type="button" className="mini-act" onClick={() => handlePickMedia('audio')}>更换</button>
                          <button type="button" className="mini-act" onClick={() => { setAudioDraft(null); setAudioDuration(0); setAudioPreviewBroken(false) }}>移除</button>
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div className="nf-drop-empty">
                      <Music size={22} />
                      <strong>点击选择音频录音 / 播客片段，或拖拽音频到此</strong>
                      <span>支持 MP3 / WAV / M4A / FLAC / AAC / OGG / OPUS，无大小限制</span>
                    </div>
                  )}
                </div>

                <div className="nf-inspect-field">
                  <label htmlFor="nf-create-audio-text">音频摘要 / 听记（选填）</label>
                  <textarea
                    id="nf-create-audio-text"
                    rows={3}
                    value={text}
                    onChange={e => setText(e.target.value)}
                    placeholder="记录访谈原话、时间点重点或声音灵感…"
                  />
                </div>
                <div className="nf-inspect-field">
                  <label htmlFor="nf-create-audio-note">备注（选填）</label>
                  <textarea
                    id="nf-create-audio-note"
                    rows={2}
                    value={note}
                    onChange={e => setNote(e.target.value)}
                    placeholder="备注录制背景或用途…"
                  />
                </div>
                <div className="nf-inspect-field">
                  <label>标签</label>
                  <TagPillsEditor
                    tags={tags}
                    tagInput={tagInput}
                    setTagInput={setTagInput}
                    allTags={allTags}
                    onAddTags={addTags}
                    onRemoveTag={removeTag}
                  />
                </div>
              </>
            )}

            {mediaType === 'other' && (
              <>
                <div
                  className={'nf-dropzone' + (dragOver ? ' is-drag' : '') + (otherDraft ? ' has-file' : '')}
                  onDragOver={e => { e.preventDefault(); setDragOver(true) }}
                  onDragLeave={() => setDragOver(false)}
                  onDrop={handleDrop}
                  onClick={() => { if (!otherDraft) handlePickMedia('other') }}
                  role={otherDraft ? undefined : 'button'}
                  tabIndex={otherDraft ? undefined : 0}
                  onKeyDown={e => {
                    if (!otherDraft && (e.key === 'Enter' || e.key === ' ')) {
                      e.preventDefault()
                      handlePickMedia('other')
                    }
                  }}
                >
                  {otherDraft ? (
                    <div className="nf-drop-preview">
                      <div className="nf-drop-file-summary">
                        <span className="nf-file-ext-pill is-lg">
                          {(otherDraft.fileName.split('.').pop() || 'FILE').toUpperCase().slice(0, 8)}
                        </span>
                        <div className="nf-drop-file-info">
                          <strong>{otherDraft.fileName}</strong>
                          <small>{[otherDraft.size ? formatBytes(otherDraft.size) : '', otherDraft.mime].filter(Boolean).join(' · ')}</small>
                        </div>
                      </div>
                      <div className="nf-drop-meta">
                        <span className="nf-drop-name">{otherDraft.sourcePath ? shortenPathLabel(otherDraft.sourcePath) : otherDraft.fileName}</span>
                        <div className="nf-drop-actions">
                          <button type="button" className="mini-act" onClick={() => handlePickMedia('other')}>更换</button>
                          <button type="button" className="mini-act" onClick={() => setOtherDraft(null)}>移除</button>
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div className="nf-drop-empty">
                      <FileIcon size={22} />
                      <strong>点击选择参考资料文件，或拖拽文件到此</strong>
                      <span>支持 PDF / HTML / Word / Excel / PPT / CSV / Markdown / TXT / ZIP 等任意文件</span>
                    </div>
                  )}
                </div>

                <div className="nf-inspect-field">
                  <label htmlFor="nf-create-other-text">文件摘要 / 核心结论（选填）</label>
                  <textarea
                    id="nf-create-other-text"
                    rows={3}
                    value={text}
                    onChange={e => setText(e.target.value)}
                    placeholder="写下这份资料的核心数据或摘要，方便日后检索引用…"
                  />
                </div>
                <div className="nf-inspect-field">
                  <label htmlFor="nf-create-other-note">备注（选填）</label>
                  <textarea
                    id="nf-create-other-note"
                    rows={2}
                    value={note}
                    onChange={e => setNote(e.target.value)}
                    placeholder="备注资料出处或使用章节…"
                  />
                </div>
                <div className="nf-inspect-field">
                  <label>标签</label>
                  <TagPillsEditor
                    tags={tags}
                    tagInput={tagInput}
                    setTagInput={setTagInput}
                    allTags={allTags}
                    onAddTags={addTags}
                    onRemoveTag={removeTag}
                  />
                </div>
              </>
            )}

            {error && <div className="nf-inspect-error" role="alert">{error}</div>}
          </div>

          <div className="nf-inspect-foot">
            <span className="nf-create-hint">按 {fmtShortcut('⌘Enter')} 快速录入</span>
            <div className="nf-inspect-foot-right">
              <button type="button" className="soft" disabled={busy} onClick={onClose}>取消</button>
              <button type="button" className="primary" disabled={busy} onClick={handleSave}>
                {busy ? '保存中…' : '收入原料库'}
              </button>
            </div>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

function SeriesAssignDialog({ initialSeries = '', allWorks, existingSeriesNames, onClose, onSaved }) {
  const [seriesName, setSeriesName] = useState(initialSeries)
  const [search, setSearch] = useState('')
  const [pickedIds, setPickedIds] = useState(() => {
    if (!initialSeries) return new Set()
    return new Set(
      allWorks
        .filter(w => String(w.topic || '').trim() === initialSeries)
        .map(w => resolveWorkCanonicalId(w))
        .filter(Boolean)
    )
  })
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')

  const visibleWorks = useMemo(() => {
    const q = search.trim().toLowerCase()
    return allWorks.filter(w => {
      if (!q) return true
      return `${titleOf(w)} ${w.topic || ''} ${workCategoryLabel(w.kind)}`.toLowerCase().includes(q)
    })
  }, [allWorks, search])

  const togglePick = wid => {
    setPickedIds(prev => {
      const next = new Set(prev)
      if (next.has(wid)) next.delete(wid)
      else next.add(wid)
      return next
    })
  }

  const handleConfirm = async () => {
    if (busy) return
    const cleanName = seriesName.trim().replace(/^#+/, '').trim()
    if (!cleanName) {
      setErr('请输入系列名称')
      return
    }
    if (!pickedIds.size) {
      setErr('请至少勾选一篇要归入该系列的作品')
      return
    }
    setBusy(true)
    setErr('')
    try {
      let updated = 0
      for (const w of allWorks) {
        const wid = resolveWorkCanonicalId(w)
        if (!wid) continue
        const wasInTarget = initialSeries && String(w.topic || '').trim() === initialSeries
        const shouldBeInTarget = pickedIds.has(wid)
        if (shouldBeInTarget && String(w.topic || '').trim() !== cleanName) {
          if (await assignWorkSeriesOnDisk(w, cleanName)) updated++
        } else if (wasInTarget && !shouldBeInTarget) {
          if (await assignWorkSeriesOnDisk(w, '')) updated++
        }
      }
      if (noe.connected) await noe.refresh?.()
      d.notify?.()
      toast(`已整理系列「#${cleanName}」（更新 ${updated} 篇作品）`)
      onSaved?.(cleanName)
      onClose()
    } catch (e) {
      setErr(e?.message || '更新作品系列失败')
      setBusy(false)
    }
  }

  return (
    <Dialog.Root open={true} onOpenChange={open => { if (!open && !busy) onClose() }}>
      <Dialog.Portal>
        <Dialog.Overlay className="nf-radix-backdrop" />
        <Dialog.Content
          id="dialog"
          className="nf-radix-dialog nf-batch-dialog nf-series-dialog"
          data-nf-dialog-open="true"
          aria-describedby={undefined}
        >
          <div className="nf-dlg-head">
            <Dialog.Title asChild>
              <h2>{initialSeries ? `整理系列「#${initialSeries}」` : '新建系列并归入作品'}</h2>
            </Dialog.Title>
            <button type="button" className="nf-dlg-close" aria-label="关闭" onClick={() => { if (!busy) onClose() }}>
              <X size={16} />
            </button>
          </div>

          <div className="nf-inspect-body">
            <div className="nf-inspect-field">
              <label htmlFor="nf-series-name-input">系列名称</label>
              <input
                id="nf-series-name-input"
                type="text"
                autoFocus={!initialSeries}
                value={seriesName}
                onChange={e => setSeriesName(e.target.value)}
                placeholder="例如：AI 创作方法论 / 独立开发周记"
              />
              {!initialSeries && existingSeriesNames.length > 0 && (
                <div className="nf-tag-candidates">
                  {existingSeriesNames.slice(0, 12).map(name => (
                    <button
                      key={name}
                      type="button"
                      className={'nf-tag-cand' + (seriesName.trim() === name ? ' is-selected' : '')}
                      onClick={() => setSeriesName(name)}
                    >
                      #{name}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="nf-inspect-field">
              <div className="nf-inspect-label-row">
                <label>勾选归入此系列的独立作品（已选 {pickedIds.size} 篇）</label>
              </div>
              <input
                type="search"
                value={search}
                onChange={e => setSearch(e.target.value)}
                placeholder="搜索作品标题筛选…"
              />
              <div className="nf-assign-work-list">
                {visibleWorks.map(w => {
                  const wid = resolveWorkCanonicalId(w)
                  const checked = pickedIds.has(wid)
                  const curSeries = String(w.topic || '').trim()
                  return (
                    <label key={`${w.spaceId || ''}:${wid}`} className={'nf-assign-work-row' + (checked ? ' is-checked' : '')}>
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => togglePick(wid)}
                      />
                      <span className={'nf-work-cat is-' + workCategoryOf(w.kind)}>{workCategoryLabel(w.kind)}</span>
                      <span className="nf-assign-work-title">{titleOf(w)}</span>
                      {curSeries && curSeries !== initialSeries && (
                        <span className="nf-assign-work-cur">当前 #{curSeries}</span>
                      )}
                    </label>
                  )
                })}
                {!visibleWorks.length && (
                  <div className="nf-assign-empty">没有找到匹配的作品</div>
                )}
              </div>
            </div>

            {err && <div className="nf-inspect-error" role="alert">{err}</div>}
          </div>

          <div className="actions">
            <button type="button" className="soft" disabled={busy} onClick={onClose}>取消</button>
            <button type="button" className="primary" disabled={busy} onClick={handleConfirm}>
              {busy ? '保存中…' : '保存系列归属'}
            </button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

function BatchTagDialog({ selectedItems, allTags, onClose, onConfirm }) {
  const [addTags, setAddTags] = useState([])
  const [removeTags, setRemoveTags] = useState([])
  const [input, setInput] = useState('')
  const [busy, setBusy] = useState(false)

  const existingCounts = useMemo(() => {
    const map = new Map()
    for (const q of selectedItems) {
      for (const t of getCorpusTags(q)) {
        map.set(t, (map.get(t) || 0) + 1)
      }
    }
    return [...map.entries()].sort((a, b) => a[0].localeCompare(b[0], 'zh-CN'))
  }, [selectedItems])

  const candidateTags = useMemo(
    () => allTags.filter(t => !addTags.includes(t)),
    [allTags, addTags]
  )

  const queueAdd = raw => {
    const added = normalizeCorpusTags(raw)
    if (!added.length) { setInput(''); return }
    setAddTags(prev => normalizeCorpusTags([...prev, ...added]))
    setRemoveTags(prev => prev.filter(t => !added.includes(t)))
    setInput('')
  }

  const toggleRemove = tag => {
    setRemoveTags(prev => {
      if (prev.includes(tag)) return prev.filter(t => t !== tag)
      setAddTags(a => a.filter(t => t !== tag))
      return [...prev, tag]
    })
  }

  const handleApply = async () => {
    if (busy) return
    const finalAdd = normalizeCorpusTags([...addTags, ...normalizeCorpusTags(input)])
    const finalRemove = removeTags.filter(t => !finalAdd.includes(t))
    if (!finalAdd.length && !finalRemove.length) {
      toast('请先选择要添加或移除的标签')
      return
    }
    setBusy(true)
    try {
      await onConfirm({ addTags: finalAdd, removeTags: finalRemove })
      onClose()
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog.Root open={true} onOpenChange={open => { if (!open && !busy) onClose() }}>
      <Dialog.Portal>
        <Dialog.Overlay className="nf-radix-backdrop" />
        <Dialog.Content
          id="dialog"
          className="nf-radix-dialog nf-batch-dialog"
          data-nf-dialog-open="true"
          aria-describedby={undefined}
        >
          <div className="nf-dlg-head">
            <Dialog.Title asChild>
              <h2>批量打标签（已选 {selectedItems.length} 条）</h2>
            </Dialog.Title>
            <button type="button" className="nf-dlg-close" aria-label="关闭" onClick={() => { if (!busy) onClose() }}>
              <X size={16} />
            </button>
          </div>

          <div className="nf-inspect-body">
            <div className="nf-inspect-field">
              <label>批量新增标签</label>
              <div className="nf-tag-pills is-dialog">
                {addTags.map(tag => (
                  <span key={tag} className="nf-tag-pill is-add">
                    <span>+#{tag}</span>
                    <button type="button" aria-label={`取消新增 ${tag}`} onClick={() => setAddTags(prev => prev.filter(t => t !== tag))}>×</button>
                  </span>
                ))}
                <input
                  type="text"
                  className="nf-tag-inline-input"
                  placeholder="输入新标签，回车或逗号添加…"
                  value={input}
                  onChange={e => {
                    const val = e.target.value
                    if (/[,，]/.test(val)) queueAdd(val)
                    else setInput(val)
                  }}
                  onKeyDown={e => {
                    if (e.nativeEvent.isComposing || e.keyCode === 229) return
                    if (e.key === 'Enter') {
                      e.preventDefault()
                      if (input.trim()) queueAdd(input)
                    } else if (e.key === 'Backspace' && !input && addTags.length) {
                      setAddTags(prev => prev.slice(0, -1))
                    }
                  }}
                />
              </div>
              {candidateTags.length > 0 && (
                <div className="nf-tag-candidates">
                  {candidateTags.slice(0, 18).map(tag => (
                    <button key={tag} type="button" className="nf-tag-cand" onClick={() => queueAdd([tag])}>
                      + #{tag}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {existingCounts.length > 0 && (
              <div className="nf-inspect-field">
                <label>点击移除已选原料已有标签</label>
                <div className="nf-tag-candidates">
                  {existingCounts.map(([tag, count]) => {
                    const marked = removeTags.includes(tag)
                    return (
                      <button
                        key={tag}
                        type="button"
                        className={'nf-tag-cand' + (marked ? ' is-remove' : '')}
                        aria-pressed={marked}
                        onClick={() => toggleRemove(tag)}
                      >
                        {marked ? `× #${tag}` : `#${tag}`} <span>({count})</span>
                      </button>
                    )
                  })}
                </div>
              </div>
            )}
          </div>

          <div className="actions">
            <button type="button" className="soft" disabled={busy} onClick={onClose}>取消</button>
            <button
              type="button"
              className="primary"
              disabled={busy || (!addTags.length && !removeTags.length && !input.trim())}
              onClick={handleApply}
            >
              {busy ? '应用中…' : '应用标签'}
            </button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

function BatchMoveDialog({ selectedWorks, folderOptions, onClose, onConfirm }) {
  const [targetFolder, setTargetFolder] = useState('')
  const [busy, setBusy] = useState(false)

  const handleMove = async () => {
    if (busy) return
    setBusy(true)
    try {
      await onConfirm(targetFolder.trim().replace(/^\/+|\/+$/g, ''))
      onClose()
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog.Root open={true} onOpenChange={open => { if (!open && !busy) onClose() }}>
      <Dialog.Portal>
        <Dialog.Overlay className="nf-radix-backdrop" />
        <Dialog.Content
          id="dialog"
          className="nf-radix-dialog nf-batch-dialog"
          data-nf-dialog-open="true"
          aria-describedby={undefined}
          onKeyDown={e => {
            if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
              e.preventDefault()
              handleMove()
            }
          }}
        >
          <div className="nf-dlg-head">
            <Dialog.Title asChild>
              <h2>移动到文件夹（已选 {selectedWorks.length} 篇）</h2>
            </Dialog.Title>
            <button type="button" className="nf-dlg-close" aria-label="关闭" onClick={() => { if (!busy) onClose() }}>
              <X size={16} />
            </button>
          </div>

          <div className="nf-inspect-body">
            <div className="nf-inspect-field">
              <label htmlFor="nf-batch-move-folder">目标子文件夹（留空表示根目录）</label>
              <input
                id="nf-batch-move-folder"
                type="text"
                placeholder="例如：专栏/随笔 或留空移回根目录"
                value={targetFolder}
                onChange={e => setTargetFolder(e.target.value)}
              />
            </div>

            <div className="nf-inspect-field">
              <label>快捷选择已有文件夹</label>
              <div className="nf-tag-candidates">
                <button
                  type="button"
                  className={'nf-tag-cand' + (targetFolder.trim() === '' ? ' is-selected' : '')}
                  aria-pressed={targetFolder.trim() === ''}
                  onClick={() => setTargetFolder('')}
                >
                  根目录
                </button>
                {folderOptions.map(folder => (
                  <button
                    key={folder}
                    type="button"
                    className={'nf-tag-cand' + (targetFolder.trim() === folder ? ' is-selected' : '')}
                    aria-pressed={targetFolder.trim() === folder}
                    onClick={() => setTargetFolder(folder)}
                  >
                    <Folder size={11} /> {folder}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="actions">
            <button type="button" className="soft" disabled={busy} onClick={onClose}>取消</button>
            <button type="button" className="primary" disabled={busy} onClick={handleMove}>
              {busy ? '移动中…' : '移动文稿'}
            </button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

function CorpusCard({
  q,
  refs,
  view,
  hasActiveWork = false,
  selectMode = false,
  selected = false,
  onToggleSelect,
  onInspect,
  onEnterSelect,
  onDragStartCard,
  onDragEndCard,
}) {
  const srcLabel = originLabel(q)
  const tags = getCorpusTags(q)
  const mediaType = getCorpusMediaType(q)
  const mediaUrl = q.media?.absPath ? buildLocalPreviewUrl(q.media.absPath) : (q.media?.externalUrl || '')
  const duration = formatDuration(q.media?.durationSec)
  const extBadge = corpusFileExtBadge(q)
  const [imgErr, setImgErr] = useState(false)
  useEffect(() => { setImgErr(false) }, [q.id, mediaUrl])

  const openActions = e => {
    e.stopPropagation()
    const targetUrl = q.originUrl || q.media?.externalUrl
    const topRows = [
      ...(hasActiveWork ? [['插入当前稿件', () => d.addMaterial(q)]] : []),
      ...(d.native && q.media?.absPath ? [
        ['打开文件', () => d.call('openLocalPath', { path: q.media.absPath }).catch(() => {})],
        [`在${fileManagerName}中显示`, () => d.call('revealPath', { path: q.media.absPath }).catch(() => {})],
      ] : []),
      ...(targetUrl ? [['在内置浏览器打开出处', () => d.origin({ ...q, originUrl: targetUrl })]] : []),
    ]
    openMenu(e.currentTarget, [
      ...topRows,
      ...(topRows.length ? [null] : []),
      ['查看详情与编辑标签', () => onInspect(q, refs)],
      ...(q.note ? [['连同备注复制', () => d.copy((q.text || '') + '\n\n备注　' + q.note)]] : []),
      ['批量选择…', () => onEnterSelect(q)],
      null,
      ['删除原料', async () => {
        if (!await dialog('删除这条原料？', (q.text || q.media?.fileName || '').slice(0, 80), '删除')) return
        if (await d.removeCorpusItem(q)) toast('已删除')
      }, null, 'danger']
    ], true)
  }

  const displayText = q.text || q.media?.fileName || corpusMediaLabel(mediaType)
  const extUrl = q.media?.externalUrl || (mediaType === 'video' || mediaType === 'audio' ? q.originUrl : '')

  return (
    <article
      className={
        'nf-corpus-card' +
        (view === 'list' ? ' is-list' : '') +
        (mediaType !== 'text' ? ` is-media-${mediaType}` : '') +
        (selectMode ? ' is-selectable' : '') +
        (selected ? ' is-selected' : '')
      }
      aria-selected={selectMode ? selected : undefined}
      draggable={!selectMode || selected}
      onDragStart={e => {
        if (selectMode && !selected) {
          e.preventDefault()
          return
        }
        e.dataTransfer.effectAllowed = 'copy'
        e.dataTransfer.setData('application/x-susie-corpus-id', q.id)
        e.dataTransfer.setData('text/plain', q.text || q.media?.fileName || q.id)
        onDragStartCard?.(q.id)
      }}
      onDragEnd={() => onDragEndCard?.()}
      onClick={e => {
        if (selectMode) {
          onToggleSelect(e.shiftKey)
          return
        }
        run(() => onInspect(q, refs))
      }}
      title={selectMode ? '点击切换选中（Shift 连选）' : '点击查看详情与编辑标签；拖拽到左侧标签可快速打标'}
    >
      {selectMode && <SelectCheck selected={selected} />}

      {view === 'list' && mediaType !== 'text' && (
        <div className={'nf-cc-thumb is-' + mediaType}>
          {mediaType === 'image' && mediaUrl && !imgErr ? (
            <img src={mediaUrl} alt={displayText} loading="lazy" onError={() => setImgErr(true)} />
          ) : mediaType === 'video' ? (
            <div className="nf-cc-thumb-video">
              <Play size={14} fill="currentColor" />
              {duration && <span className="nf-cc-duration is-mini">{duration}</span>}
            </div>
          ) : mediaType === 'audio' ? (
            <div className="nf-cc-thumb-audio">
              <Music size={14} />
              {duration && <span className="nf-cc-duration is-mini">{duration}</span>}
            </div>
          ) : mediaType === 'other' ? (
            <div className="nf-cc-thumb-other">
              <span>{extBadge}</span>
            </div>
          ) : (
            <ImageIcon size={16} />
          )}
        </div>
      )}

      <div className="nf-cc-body">
        {view !== 'list' && mediaType === 'image' && (
          <div className="nf-cc-media is-image">
            {mediaUrl && !imgErr ? (
              <img src={mediaUrl} alt={displayText} loading="lazy" onError={() => setImgErr(true)} />
            ) : (
              <div className="nf-media-fallback is-compact">
                <ImageIcon size={20} />
                <span>{q.media?.fileName || '图料预览不可用'}</span>
              </div>
            )}
          </div>
        )}

        {view !== 'list' && mediaType === 'video' && (
          <div className="nf-cc-media is-video">
            {q.media?.absPath && !imgErr ? (
              <div className="nf-cc-video-wrap" onClick={e => e.stopPropagation()}>
                <video
                  src={mediaUrl}
                  preload="metadata"
                  controls
                  onError={() => setImgErr(true)}
                />
                {duration && <span className="nf-cc-duration">{duration}</span>}
              </div>
            ) : (
              <button
                type="button"
                className="nf-cc-video-link"
                onClick={e => {
                  if (selectMode || !extUrl) return
                  e.stopPropagation()
                  d.origin({ ...q, originUrl: extUrl })
                }}
              >
                <span className="nf-cc-play"><Play size={14} fill="currentColor" /></span>
                <span className="nf-cc-video-link-info">
                  <strong>{q.media?.fileName || (extUrl ? guessVideoSource(extUrl) : '视频')}</strong>
                  {extUrl && <small>{safeHost(extUrl) || extUrl}</small>}
                </span>
                {duration && <span className="nf-cc-duration is-inline">{duration}</span>}
                {extUrl && <ExternalLink size={13} className="nf-cc-ext" />}
              </button>
            )}
          </div>
        )}

        {view !== 'list' && mediaType === 'audio' && (
          <div className="nf-cc-media is-audio" onClick={e => e.stopPropagation()}>
            <div className="nf-cc-audio-card">
              <div className="nf-cc-audio-top">
                <span className="nf-cc-audio-ico"><Music size={14} /></span>
                <span className="nf-cc-audio-name">{q.media?.fileName || q.originTitle || '音频原料'}</span>
                {duration && <span className="nf-cc-duration is-inline">{duration}</span>}
              </div>
              {mediaUrl && !imgErr ? (
                <audio
                  src={mediaUrl}
                  preload="metadata"
                  controls
                  onError={() => setImgErr(true)}
                />
              ) : (
                <span className="nf-cc-audio-meta">
                  {[extBadge, q.media?.size ? formatBytes(q.media.size) : ''].filter(Boolean).join(' · ')}
                </span>
              )}
            </div>
          </div>
        )}

        {view !== 'list' && mediaType === 'other' && (
          <div className="nf-cc-media is-other">
            <div className="nf-cc-file-card">
              <span className="nf-file-ext-pill">{extBadge}</span>
              <div className="nf-cc-file-info">
                <strong>{q.media?.fileName || q.originTitle || '参考文件'}</strong>
                <small>{[q.media?.size ? formatBytes(q.media.size) : '', q.media?.mime || ''].filter(Boolean).join(' · ') || '本地归档文件'}</small>
              </div>
            </div>
          </div>
        )}

        {(mediaType === 'text' || (q.text && q.text !== (q.media?.fileName || '').replace(/\.[^.]+$/, '')) || view === 'list') && (
          <p className="nf-cc-text">{displayText}</p>
        )}
        {view === 'list' ? (
          (q.note || tags.length > 0 || refs.length > 0) && (
            <div className="nf-cc-sub">
              {q.note && <span className="nf-cc-note"><IconNotePen size={11} /><span>{q.note}</span></span>}
              {tags.map(tag => (
                <span key={tag} className="nf-cc-tag">#{tag}</span>
              ))}
              {refs.length > 0 && <span className="nf-cc-cited">被 {refs.length} 篇引用</span>}
            </div>
          )
        ) : (
          q.note && <div className="nf-cc-note"><IconNotePen size={12} />{q.note}</div>
        )}
      </div>

      <div className="nf-cc-foot">
        <div className="nf-cc-meta">
          <span className="nf-cc-dot" data-type={q.sourceType || 'screen'} />
          {mediaType !== 'text' && (
            <span className={'nf-cc-media-tag is-' + mediaType}>{corpusMediaLabel(mediaType)}</span>
          )}
          <span className="nf-cc-src">{srcLabel}</span>
          <time>{relTime(q.createdAt)}</time>
          {view !== 'list' && tags.map(tag => (
            <span key={tag} className="nf-cc-tag">#{tag}</span>
          ))}
          {view !== 'list' && refs.length > 0 && <span className="nf-cc-cited">被 {refs.length} 篇引用</span>}
        </div>
        {!selectMode && (
          <div className="nf-cc-actions" onClick={e => e.stopPropagation()}>
            <button type="button" title="问 Susie" aria-label="问 Susie" onClick={() => d.toChat(q)}>
              <IconNoeSpark size={13} />
            </button>
            <button type="button" title="复制文本" aria-label="复制文本" onClick={() => d.copy(q.text || q.media?.externalUrl || q.media?.fileName || '')}>
              <Copy size={13} />
            </button>
            <button type="button" title="更多操作" aria-label="更多操作" onClick={openActions}>
              <Ellipsis size={14} />
            </button>
          </div>
        )}
      </div>
    </article>
  )
}

export function GalleryView({
  mode = 'works',
  onOpenWork,
  onPreviewWork,
  sidebarOpen = true,
  sidebarWidth = 240,
  onToggleSidebar,
  openSpaceCount = 0,
  onResumeSpaceEditor,
  externalSpaceFilter = '',
}) {
  useWorkbenchVersion()
  const isCorpus = mode === 'corpus'
  const works = d.gallery()
  const quotes = d.corpus
  const [view, setView] = useState('grid')
  const [order, setOrder] = useState(true)
  const [category, setCategory] = useState('all') // 'all' | 'article' | 'image_text' | 'video' | 'short_post'
  const [mediaFilter, setMediaFilter] = useState('all') // 'all' | 'text' | 'image' | 'video' | 'audio' | 'other'
  const [spaceFilter, setSpaceFilter] = useState('')
  const [clipFilter, setClipFilter] = useState('') // '' | 'noted' | 'cited' | 'uncited'
  const [source, setSource] = useState('')
  const [timeRange, setTimeRange] = useState('') // '' | 'today' | '7d' | '30d' | '90d'
  const [extFilter, setExtFilter] = useState('') // '' | 'PDF' | 'PNG' | ...
  const [publishStatusFilter, setPublishStatusFilter] = useState('') // '' | 'published' | 'draft_filled' | 'planned' | 'unbound'
  const [platformFilter, setPlatformFilter] = useState('') // '' | 'wechat' | 'xiaohongshu' | ...
  const [untaggedOnly, setUntaggedOnly] = useState(false)
  const [unassignedSeriesOnly, setUnassignedSeriesOnly] = useState(false)
  const [tagSearch, setTagSearch] = useState('')
  const [collapsedTagNodes, setCollapsedTagNodes] = useState(() => new Set())
  const [dragOverTag, setDragOverTag] = useState(null)
  const [query, setQuery] = useState('')
  const [topic, setTopic] = useState('')
  const [inspectState, setInspectState] = useState(null) // { q, refs }
  const [createDialog, setCreateDialog] = useState(null) // { mediaType } | null
  const [seriesDialog, setSeriesDialog] = useState(null) // { initialSeries } | null
  const [corpusStorage, setCorpusStorage] = useState(null) // { folderPath, isDefault }
  const [workBindingsMap, setWorkBindingsMap] = useState({})
  const [selectMode, setSelectMode] = useState(false)
  const [selectedKeys, setSelectedKeys] = useState(() => new Set())
  const [lastSelectedKey, setLastSelectedKey] = useState(null)
  const [batchDialog, setBatchDialog] = useState(null) // 'tag' | 'move' | null

  const mainScrollRef = useRef(null)
  const draggingCorpusIdsRef = useRef([])

  const refreshCorpusListFromKernel = useCallback(async () => {
    if (!noe.connected) return
    try {
      const [listRes, infoRes] = await Promise.all([
        noe.request('corpus.list', { limit: 1000 }).catch(() => null),
        noe.request('corpus.storageInfo', {}).catch(() => null),
      ])
      if (Array.isArray(listRes?.items)) {
        window.noeflareApp?.corpus?.(listRes.items)
      }
      if (infoRes && typeof infoRes === 'object') {
        setCorpusStorage(infoRes)
      }
    } catch {}
  }, [])

  // Sync corpus storage info & live FSWatcher auto-ingested items
  useEffect(() => {
    if (noe.connected) {
      noe.request('corpus.storageInfo', {})
        .then(res => { if (res && typeof res === 'object') setCorpusStorage(res) })
        .catch(() => {})
    }
    const onCorpusLoaded = () => { refreshCorpusListFromKernel() }
    window.addEventListener('corpus-loaded', onCorpusLoaded)
    return () => window.removeEventListener('corpus-loaded', onCorpusLoaded)
  }, [noe.connected, isCorpus, refreshCorpusListFromKernel])

  // Fetch & subscribe to `media.workBindingsMap` for WorkCard platform destination badges & filters
  useEffect(() => {
    let alive = true
    const reloadBindings = () => {
      if (!noe.connected) return
      noe.request('media.workBindingsMap', {})
        .then(res => {
          if (alive && res && typeof res === 'object') setWorkBindingsMap(res)
        })
        .catch(() => {})
    }
    reloadBindings()
    window.addEventListener('susie-media-changed', reloadBindings)
    const offRpc = noe.on ? noe.on('media/changed', reloadBindings) : null
    return () => {
      alive = false
      window.removeEventListener('susie-media-changed', reloadBindings)
      if (typeof offRpc === 'function') offRpc()
    }
  }, [noe.connected, isCorpus])

  const activateSeriesFilter = useCallback(seriesName => {
    const clean = String(seriesName || '').trim()
    setUnassignedSeriesOnly(false)
    setTopic(clean)
    mainScrollRef.current?.scrollTo?.({ top: 0, behavior: 'smooth' })
  }, [])

  const spaceOptions = useMemo(() => {
    const map = new Map()
    for (const s of (noe.spaces || [])) {
      if (s.available !== false) map.set(s.id, s.name)
    }
    for (const w of works) if (w.spaceId && w.spaceName) map.set(w.spaceId, w.spaceName)
    return [...map.entries()]
  }, [noe.spaces, works])

  const defaultSpaceId = noe.getDefaultSpace?.()?.id || ''

  const allCorpusTags = useMemo(
    () => unique(quotes.flatMap(getCorpusTags)),
    [quotes]
  )
  const existingSeriesNames = useMemo(
    () => unique(works.map(x => String(x.topic || '').trim()).filter(Boolean)),
    [works]
  )
  const groups = unique([...existingSeriesNames, ...allCorpusTags])
  const showSpaceBadge = spaceOptions.length > 1 && !spaceFilter

  // Left-sidebar counts & trees
  const untaggedCorpusCount = useMemo(
    () => quotes.reduce((acc, q) => acc + (getCorpusTags(q).length === 0 ? 1 : 0), 0),
    [quotes]
  )
  const corpusTagTree = useMemo(() => buildCorpusTagTree(quotes), [quotes])
  const visibleCorpusTagTree = useMemo(
    () => filterCorpusTagTree(corpusTagTree, tagSearch),
    [corpusTagTree, tagSearch]
  )

  const unassignedSeriesCount = useMemo(
    () => works.reduce((acc, w) => acc + (!String(w.topic || '').trim() ? 1 : 0), 0),
    [works]
  )
  const seriesCounts = useMemo(() => {
    const map = new Map()
    for (const w of works) {
      const s = String(w.topic || '').trim()
      if (s) map.set(s, (map.get(s) || 0) + 1)
    }
    return map
  }, [works])

  const spaceWorkCounts = useMemo(() => {
    const map = new Map()
    for (const w of works) {
      if (w.spaceId) map.set(w.spaceId, (map.get(w.spaceId) || 0) + 1)
    }
    return map
  }, [works])

  const exitSelectMode = useCallback(() => {
    setSelectMode(false)
    setSelectedKeys(new Set())
    setLastSelectedKey(null)
    setBatchDialog(null)
  }, [])

  useEffect(() => {
    setQuery('')
    setMediaFilter('all')
    setSpaceFilter(externalSpaceFilter || '')
    setClipFilter('')
    setSource('')
    setTimeRange('')
    setExtFilter('')
    setPublishStatusFilter('')
    setPlatformFilter('')
    setUntaggedOnly(false)
    setUnassignedSeriesOnly(false)
    setTagSearch('')
    setDragOverTag(null)
    setInspectState(null)
    exitSelectMode()
    setCategory('all')
    if (mode === 'works' && pendingSeriesJump && Date.now() - pendingSeriesJump.at < 4000) {
      const targetSeries = pendingSeriesJump.series
      pendingSeriesJump = null
      setTopic(targetSeries || '')
    } else {
      setTopic('')
    }
  }, [mode, externalSpaceFilter, exitSelectMode])

  useEffect(() => {
    if (mode !== 'works') return
    const onFilterSeries = ev => {
      const targetSeries = String(ev?.detail?.series || '').trim()
      pendingSeriesJump = null
      activateSeriesFilter(targetSeries)
    }
    window.addEventListener('susie-filter-series', onFilterSeries)
    return () => window.removeEventListener('susie-filter-series', onFilterSeries)
  }, [mode, activateSeriesFilter])

  useEffect(() => {
    const onOpenCreate = ev => {
      const requested = ev?.detail?.mediaType
      const fallback = mediaFilter !== 'all' ? mediaFilter : 'text'
      setCreateDialog({
        mediaType: ['text', 'image', 'video', 'audio', 'other'].includes(requested) ? requested : fallback,
      })
    }
    window.addEventListener('open-corpus-create', onOpenCreate)
    return () => window.removeEventListener('open-corpus-create', onOpenCreate)
  }, [mediaFilter])

  useEffect(() => {
    if (!selectMode) return
    const onKeyDown = e => {
      if (e.key !== 'Escape' || e.isComposing || e.defaultPrevented) return
      if (inspectState || batchDialog || seriesDialog || document.querySelector('[data-nf-dialog-open="true"]')) return
      e.preventDefault()
      exitSelectMode()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [selectMode, inspectState, batchDialog, seriesDialog, exitSelectMode])

  const references = useMemo(() => {
    const map = new Map()
    if (!isCorpus) return map
    for (const w of works) {
      if (!w.doc) continue
      for (const id of used(w.doc)) {
        if (!map.has(id)) map.set(id, [])
        map.get(id).push(w)
      }
    }
    return map
  }, [isCorpus, works])

  // Dynamic options for cascading filter menu
  const corpusSourceOptions = useMemo(() => {
    const counts = new Map()
    for (const q of quotes) {
      const lbl = originLabel(q)
      counts.set(lbl, (counts.get(lbl) || 0) + 1)
    }
    return [...counts.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'zh-CN'))
      .map(([lbl, cnt]) => ({ value: lbl, label: lbl, count: cnt }))
  }, [quotes])

  const corpusExtOptions = useMemo(() => {
    const counts = new Map()
    for (const q of quotes) {
      const ext = getCorpusFileExtension(q)
      if (ext) counts.set(ext, (counts.get(ext) || 0) + 1)
    }
    return [...counts.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([ext, cnt]) => ({ value: ext, label: ext, count: cnt }))
  }, [quotes])

  const corpusFilterGroups = useMemo(() => {
    const citedCount = quotes.reduce((n, q) => n + ((references.get(q.id) || []).length > 0 ? 1 : 0), 0)
    const uncitedCount = quotes.length - citedCount
    const notedCount = quotes.reduce((n, q) => n + (q.note?.trim() ? 1 : 0), 0)
    return [
      {
        id: 'time',
        label: '时间',
        value: timeRange,
        onChange: setTimeRange,
        options: TIME_FILTER_OPTIONS,
      },
      {
        id: 'source',
        label: '来源',
        value: source,
        onChange: setSource,
        options: [
          { value: '', label: '全部来源', count: quotes.length },
          ...corpusSourceOptions,
        ],
      },
      {
        id: 'status',
        label: '状态',
        value: clipFilter,
        onChange: setClipFilter,
        options: [
          { value: '', label: '全部状态', count: quotes.length },
          { value: 'cited', label: '已被作品引用', count: citedCount },
          { value: 'uncited', label: '尚未引用', count: uncitedCount },
          { value: 'noted', label: '有备注', count: notedCount },
        ],
      },
      {
        id: 'format',
        label: '格式',
        value: extFilter,
        onChange: setExtFilter,
        options: [
          { value: '', label: '全部格式' },
          ...(corpusExtOptions.length
            ? corpusExtOptions
            : [{ value: '__none__', label: '暂无文件扩展名', disabled: true }]),
        ],
      },
    ]
  }, [quotes, references, timeRange, source, clipFilter, extFilter, corpusSourceOptions, corpusExtOptions])

  const workFilterGroups = useMemo(() => {
    let publishedCnt = 0
    let draftCnt = 0
    let plannedCnt = 0
    let unboundCnt = 0
    const platCounts = new Map()
    for (const w of works) {
      const wid = resolveWorkCanonicalId(w)
      const bindings = workBindingsMap[wid] || EMPTY_LIST
      if (!bindings.length) {
        unboundCnt++
      } else {
        if (bindings.some(b => b.status === 'published')) publishedCnt++
        if (bindings.some(b => b.status === 'draft_filled')) draftCnt++
        if (bindings.some(b => b.status === 'planned')) plannedCnt++
        const seenPlats = new Set()
        for (const b of bindings) {
          const pk = normalizePlatformFilterKey(b.platformId)
          if (pk && !seenPlats.has(pk)) {
            seenPlats.add(pk)
            platCounts.set(pk, (platCounts.get(pk) || 0) + 1)
          }
        }
      }
    }
    return [
      {
        id: 'time',
        label: '时间',
        value: timeRange,
        onChange: setTimeRange,
        options: TIME_FILTER_OPTIONS,
      },
      {
        id: 'publishStatus',
        label: '发布状态',
        value: publishStatusFilter,
        onChange: setPublishStatusFilter,
        options: [
          { value: '', label: '全部状态', count: works.length },
          { value: 'published', label: '已发布', count: publishedCnt },
          { value: 'draft_filled', label: '草稿箱', count: draftCnt },
          { value: 'planned', label: '计划发布', count: plannedCnt },
          { value: 'unbound', label: '未绑定渠道', count: unboundCnt },
        ],
      },
      {
        id: 'platform',
        label: '目标平台',
        value: platformFilter,
        onChange: setPlatformFilter,
        options: [
          { value: '', label: '全部平台', count: works.length },
          ...WORK_PLATFORM_FILTERS.map(pf => ({
            value: pf.value,
            label: pf.label,
            dotColor: pf.color,
            count: platCounts.get(pf.value) || 0,
          })),
        ],
      },
    ]
  }, [works, workBindingsMap, timeRange, publishStatusFilter, platformFilter])

  const needle = query.toLowerCase().trim()
  const matchesText = useCallback(x => !needle || [
    titleOf(x), x.spaceName, x.topic, getCorpusTags(x).join(' '),
    x.folder, x.note, x.source, x.originTitle, x.originApp, x.context,
    x.media?.fileName, x.media?.externalUrl, x.originUrl,
    x.doc && plainText(x.doc),
  ].join(' ').toLowerCase().includes(needle), [needle])

  const filteredRows = useMemo(() => {
    if (isCorpus) {
      const list = quotes.filter(x => {
        if (mediaFilter !== 'all' && getCorpusMediaType(x) !== mediaFilter) return false
        const itemTags = getCorpusTags(x)
        if (untaggedOnly && itemTags.length > 0) return false
        if (topic && !itemTags.some(t => t === topic || t.startsWith(topic + '/'))) return false
        if (timeRange && !matchesTimeRange(x.createdAt || stamp(x), timeRange)) return false
        if (source && source !== originLabel(x)) return false
        const citedCount = (references.get(x.id) || []).length
        if (clipFilter === 'noted' && !x.note?.trim()) return false
        if (clipFilter === 'cited' && citedCount === 0) return false
        if (clipFilter === 'uncited' && citedCount > 0) return false
        if (extFilter && getCorpusFileExtension(x) !== extFilter) return false
        return matchesText(x)
      })
      return list.sort((a, b) => stamp(b) - stamp(a))
    }
    const workItems = works
      .filter(w => {
        if (spaceFilter && w.spaceId !== spaceFilter) return false
        const wSeries = String(w.topic || '').trim()
        if (unassignedSeriesOnly && wSeries) return false
        if (topic && wSeries !== topic) return false
        if (category !== 'all' && workCategoryOf(w.kind) !== category) return false
        if (timeRange && !matchesTimeRange(stamp(w), timeRange)) return false
        const wid = resolveWorkCanonicalId(w)
        const bindings = workBindingsMap[wid] || EMPTY_LIST
        if (publishStatusFilter === 'unbound' && bindings.length > 0) return false
        if (publishStatusFilter && publishStatusFilter !== 'unbound' && !bindings.some(b => b.status === publishStatusFilter)) return false
        if (platformFilter && !bindings.some(b => normalizePlatformFilterKey(b.platformId) === platformFilter)) return false
        return matchesText(w)
      })
      .map(w => ({ key: `w:${w.spaceId || 'local'}:${w.hlink?.id || w.id}`, data: w }))

    workItems.sort((a, b) => order
      ? stamp(b.data) - stamp(a.data)
      : titleOf(a.data).localeCompare(titleOf(b.data), 'zh-CN'))
    return workItems
  }, [
    isCorpus, quotes, works, references, workBindingsMap,
    category, mediaFilter, spaceFilter, topic, untaggedOnly, unassignedSeriesOnly,
    timeRange, source, clipFilter, extFilter, publishStatusFilter, platformFilter,
    matchesText, order,
  ])

  const handleRenameSeries = async sName => {
    const nextRaw = await dialog('重命名系列', `将系列「#${sName}」下所有作品统一更新为新系列名称：`, '保存', sName)
    const nextClean = String(nextRaw || '').trim().replace(/^#+/, '').trim()
    if (!nextClean || nextClean === sName) return
    const matching = works.filter(w => String(w.topic || '').trim() === sName)
    let count = 0
    for (const w of matching) {
      if (await assignWorkSeriesOnDisk(w, nextClean)) count++
    }
    if (noe.connected) await noe.refresh?.()
    if (topic === sName) setTopic(nextClean)
    d.notify?.()
    toast(`已将 ${count} 篇作品重命名至系列「#${nextClean}」`)
  }

  const selectableKeys = useMemo(() => {
    if (isCorpus) return filteredRows.map(q => q.id)
    return filteredRows.map(e => e.key)
  }, [isCorpus, filteredRows])

  const selectedVisibleKeys = useMemo(
    () => selectableKeys.filter(k => selectedKeys.has(k)),
    [selectableKeys, selectedKeys]
  )
  const selectedCorpusItems = useMemo(() => {
    if (!isCorpus) return []
    return quotes.filter(q => selectedKeys.has(q.id))
  }, [isCorpus, quotes, selectedKeys])
  const selectedWorks = useMemo(() => {
    if (isCorpus) return []
    return filteredRows.filter(e => selectedKeys.has(e.key)).map(e => e.data)
  }, [isCorpus, filteredRows, selectedKeys])

  const selectedCount = isCorpus ? selectedCorpusItems.length : selectedWorks.length
  const allVisibleSelected = selectableKeys.length > 0 && selectedVisibleKeys.length === selectableKeys.length

  const toggleSelectKey = (key, shiftKey = false) => {
    if (shiftKey && lastSelectedKey && selectableKeys.includes(lastSelectedKey)) {
      const start = selectableKeys.indexOf(lastSelectedKey)
      const end = selectableKeys.indexOf(key)
      if (start >= 0 && end >= 0) {
        const [lo, hi] = start <= end ? [start, end] : [end, start]
        const range = selectableKeys.slice(lo, hi + 1)
        const shouldSelect = !selectedKeys.has(key)
        setSelectedKeys(prev => {
          const next = new Set(prev)
          for (const k of range) {
            if (shouldSelect) next.add(k)
            else next.delete(k)
          }
          return next
        })
        setLastSelectedKey(key)
        return
      }
    }
    setSelectedKeys(prev => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
    setLastSelectedKey(key)
  }

  const toggleSelectAllVisible = () => {
    if (allVisibleSelected) {
      setSelectedKeys(prev => {
        const next = new Set(prev)
        for (const k of selectableKeys) next.delete(k)
        return next
      })
    } else {
      setSelectedKeys(prev => {
        const next = new Set(prev)
        for (const k of selectableKeys) next.add(k)
        return next
      })
    }
  }

  const handleOpenInspect = async (q, refs) => {
    if (!await d.flush()) return
    const latest = d.corpus.find(item => item.id === q.id)
    if (!latest) { toast('这条原料已移除'); return }
    setInspectState({ q: latest, refs })
  }

  const handleEnterSelectWith = q => {
    setSelectMode(true)
    setSelectedKeys(new Set([q.id]))
    setLastSelectedKey(q.id)
  }

  const handleDragStartCorpus = useCallback(id => {
    if (selectMode && selectedKeys.has(id)) {
      draggingCorpusIdsRef.current = selectedCorpusItems.map(item => item.id)
    } else {
      draggingCorpusIdsRef.current = [id]
    }
  }, [selectMode, selectedKeys, selectedCorpusItems])

  const handleDragEndCorpus = useCallback(() => {
    draggingCorpusIdsRef.current = []
    setDragOverTag(null)
  }, [])

  const handleDropCorpusOnTag = useCallback(async (e, tagPath) => {
    e.preventDefault()
    e.stopPropagation()
    setDragOverTag(null)
    const transferredId = e.dataTransfer?.getData('application/x-susie-corpus-id') || ''
    const ids = draggingCorpusIdsRef.current.length
      ? [...draggingCorpusIdsRef.current]
      : (transferredId ? [transferredId] : [])
    draggingCorpusIdsRef.current = []
    if (!ids.length || !tagPath) return
    const { updated } = await d.batchTagCorpus(ids, { addTags: [tagPath], removeTags: [] })
    if (updated > 0) {
      toast(ids.length > 1 ? `已为 ${updated} 条原料打上 #${tagPath}` : `已添加标签 #${tagPath}`)
    } else {
      toast(`所选原料已有标签 #${tagPath}`)
    }
  }, [])

  const toggleTagNodeCollapsed = useCallback(path => {
    setCollapsedTagNodes(prev => {
      const next = new Set(prev)
      if (next.has(path)) next.delete(path)
      else next.add(path)
      return next
    })
  }, [])

  const handleBatchDeleteCorpus = async () => {
    const ids = selectedCorpusItems.map(q => q.id)
    if (!ids.length) return
    const ok = await dialog(
      `删除 ${ids.length} 条原料？`,
      '未被引用的原料将被删除；仍被稿件或历史版本引用的原料会自动跳过以保留出处。',
      '确认删除'
    )
    if (!ok) return
    const { removed, skippedCited } = await d.batchRemoveCorpus(ids)
    const msg = skippedCited > 0
      ? `已删除 ${removed} 条原料（跳过 ${skippedCited} 条被引用原料）`
      : `已删除 ${removed} 条原料`
    toast(msg)
    setSelectedKeys(new Set())
    setLastSelectedKey(null)
    if (removed > 0 && skippedCited === 0) setSelectMode(false)
  }

  const handleBatchTagConfirm = async ({ addTags, removeTags }) => {
    const ids = selectedCorpusItems.map(q => q.id)
    const { updated } = await d.batchTagCorpus(ids, { addTags, removeTags })
    toast(updated > 0 ? `已更新 ${updated} 条原料的标签` : '未有需要变更的原料')
  }

  const moveFolderOptions = useMemo(() => {
    const activeSpaceIds = new Set(
      selectedWorks.map(w => w.hlink?.spaceId || w.spaceId || w.hspace || noe.space?.id).filter(Boolean)
    )
    const folders = []
    if (noe.space?.id && (activeSpaceIds.size === 0 || activeSpaceIds.has(noe.space.id))) {
      for (const f of (noe.folders || [])) folders.push(f)
    }
    for (const w of works) {
      const sid = w.hlink?.spaceId || w.spaceId || w.hspace || ''
      if (w.folder && (!activeSpaceIds.size || activeSpaceIds.has(sid))) folders.push(w.folder)
    }
    return unique(folders)
  }, [selectedWorks, works, noe.folders, noe.space?.id])

  const handleBatchMoveConfirm = async folder => {
    const bySpace = new Map()
    const failed = []
    for (const w of selectedWorks) {
      const sid = w.hlink?.spaceId || w.spaceId || w.hspace || noe.space?.id || ''
      const wid = w.hlink?.id || ''
      if (!sid || !wid) {
        failed.push({ workId: w.id, error: '未关联本地工作区文件' })
        continue
      }
      if (!bySpace.has(sid)) bySpace.set(sid, [])
      bySpace.get(sid).push(wid)
    }
    let moved = 0
    for (const [sid, workIds] of bySpace) {
      const res = await d.batchMoveWorks(sid, workIds, folder)
      moved += res.moved || 0
      if (Array.isArray(res.failed)) failed.push(...res.failed)
    }
    const targetName = folder || '根目录'
    if (failed.length) {
      toast(`已移动 ${moved} 篇至「${targetName}」，${failed.length} 篇失败`)
    } else {
      toast(`已移动 ${moved} 篇至「${targetName}」`)
    }
    exitSelectMode()
  }

  const handleBatchDeleteWorks = async () => {
    if (!selectedWorks.length) return
    const ok = await dialog(
      `删除 ${selectedWorks.length} 篇文稿？`,
      '所选文稿文件将从工作区移除并移入系统废纸篓，可在废纸篓找回。',
      '确认删除'
    )
    if (!ok) return
    const { deleted, failed } = await d.batchDeleteWorks(selectedWorks)
    if (failed.length) {
      toast(`已删除 ${deleted} 篇文稿，${failed.length} 篇失败已保留`)
    } else {
      toast(`已删除 ${deleted} 篇文稿（可在系统废纸篓找回）`)
    }
    exitSelectMode()
  }

  const clearCascadingFilters = useCallback(() => {
    setTimeRange('')
    if (isCorpus) {
      setSource('')
      setClipFilter('')
      setExtFilter('')
    } else {
      setPublishStatusFilter('')
      setPlatformFilter('')
    }
  }, [isCorpus])

  const clearAllFilters = useCallback(() => {
    setQuery('')
    setTopic('')
    setTimeRange('')
    if (isCorpus) {
      setMediaFilter('all')
      setUntaggedOnly(false)
      setSource('')
      setClipFilter('')
      setExtFilter('')
    } else {
      setCategory('all')
      setSpaceFilter('')
      setUnassignedSeriesOnly(false)
      setPublishStatusFilter('')
      setPlatformFilter('')
    }
  }, [isCorpus])

  const hasFilters = !!(
    query ||
    topic ||
    timeRange ||
    (isCorpus
      ? (untaggedOnly || source || !!clipFilter || !!extFilter || mediaFilter !== 'all')
      : (unassignedSeriesOnly || category !== 'all' || spaceFilter || !!publishStatusFilter || !!platformFilter))
  )
  const heading = isCorpus ? '原料库' : '作品库'

  const openCorpusFolderInOS = async () => {
    const folderPath = corpusStorage?.folderPath || ''
    if (!d.native || !folderPath) {
      toast('请在 Susie 桌面应用中打开本地文件夹')
      return
    }
    const revealed = await d.call('revealPath', { path: folderPath }).catch(() => false)
    if (revealed) return
    // Folder has not been lazily created on disk yet: open its existing parent home directory cleanly.
    const parent = pathParentDir(folderPath)
    if (parent) {
      const parentOk = await d.call('revealPath', { path: parent }).catch(() => false)
      if (parentOk) {
        toast('原料目录将在首次存入媒体文件时按需创建，已打开上级总空间')
        return
      }
    }
    toast('当前目录尚未在磁盘创建（首次存入媒体或文件时自动生成）')
  }

  const handleManageCorpusFolder = e => {
    const anchor = e.currentTarget
    const folderPath = corpusStorage?.folderPath || '~/Documents/Susie/原料'
    const isDefault = corpusStorage?.isDefault !== false
    const items = [
      '原料库本地位置',
      {
        label: `${shortenPathLabel(folderPath)}${isDefault ? '（默认）' : ''}`,
        icon: 'folder',
        checked: true,
        onClick: () => run(openCorpusFolderInOS),
      },
      {
        label: `在${fileManagerName}中打开`,
        icon: 'folder-open',
        onClick: () => run(openCorpusFolderInOS),
      },
      null,
      {
        label: '更改原料库位置…',
        icon: 'folder-plus',
        onClick: () => run(async () => {
          if (!noe.connected) { toast('当前未连接 Hearth 内核'); return }
          const picked = await d.call('hearthPick')
          if (!picked?.path) return
          const res = await noe.request('corpus.setFolder', { folderPath: picked.path })
          setCorpusStorage(res)
          await refreshCorpusListFromKernel()
          toast(`原料库位置已更新为：${shortenPathLabel(res.folderPath)}`)
        }),
      },
      ...(!isDefault ? [{
        label: '恢复默认位置',
        icon: 'rotate-ccw',
        onClick: () => run(async () => {
          if (!noe.connected) return
          const res = await noe.request('corpus.setFolder', { folderPath: null })
          setCorpusStorage(res)
          await refreshCorpusListFromKernel()
          toast('已恢复默认原料库位置')
        }),
      }] : []),
    ]
    openMenu(anchor, items, true)
  }

  const corpusFolderButtonLabel = useMemo(() => {
    if (!corpusStorage?.folderPath) return '原料 (默认)'
    if (corpusStorage.isDefault) return '原料 (默认)'
    const segs = String(corpusStorage.folderPath).replace(/[\\/]+$/, '').split(/[\\/]/).filter(Boolean)
    return segs[segs.length - 1] || '自定义目录'
  }, [corpusStorage])

  const handleManageFolders = e => {
    const anchor = e.currentTarget
    const allSpaces = noe.connected ? (noe.spaces || []) : []
    const defId = noe.getDefaultSpace?.()?.id || ''
    const items = [
      '作品库文件夹',
      {
        label: '全部文件夹',
        icon: 'layers',
        checked: !spaceFilter,
        onClick: () => setSpaceFilter(''),
      },
      ...allSpaces.map(sp => ({
        label: `${sp.name}${sp.id === defId ? '（默认交付）' : ''}${sp.available === false ? '（离线）' : ''}`,
        icon: 'folder',
        checked: spaceFilter === sp.id,
        onClick: () => setSpaceFilter(sp.id),
        children: [
          { label: '仅筛选此文件夹', icon: 'search', onClick: () => setSpaceFilter(sp.id) },
          ...(sp.available !== false && sp.id !== defId ? [{
            label: '设为默认交付文件夹',
            icon: 'check',
            onClick: () => { noe.setDefaultSpace?.(sp.id); toast(`已设「${sp.name}」为默认交付文件夹`) },
          }] : []),
          {
            label: '重命名…',
            icon: 'pencil',
            onClick: async () => {
              const next = await dialog('重命名文件夹', null, '保存', sp.name)
              if (next?.trim()) { await noe.request('space.rename', { spaceId: sp.id, name: next.trim() }); await noe.refresh() }
            },
          },
          ...(sp.path ? [{ label: `在 ${fileManagerName} 中显示`, icon: 'folder-open', onClick: () => d.call('revealPath', { path: sp.path }) }] : []),
          null,
          {
            label: '移除挂载（不删磁盘文件）',
            icon: 'trash',
            cls: 'danger',
            onClick: async () => {
              if (!await dialog('移除文件夹？', `将把「${sp.name}」从作品库列表中移除，磁盘文件完好保留。`, '移除')) return
              await noe.request('space.unmount', { spaceId: sp.id })
              if (spaceFilter === sp.id) setSpaceFilter('')
              await noe.refresh()
              toast('已移除文件夹')
            },
          },
        ],
      })),
      null,
      { label: '添加或新建本地文件夹…', icon: 'folder-plus', onClick: () => run(() => noe.mountSpace?.()) },
    ]
    openMenu(anchor, items, true)
  }

  const handleOpenSpaceItemMenu = (e, spaceId) => {
    e.stopPropagation()
    const sp = (noe.spaces || []).find(s => s.id === spaceId)
    if (!sp) return
    const defId = noe.getDefaultSpace?.()?.id || ''
    openMenu(e.currentTarget, [
      ...(sp.available !== false && sp.id !== defId ? [{
        label: '设为默认交付文件夹',
        icon: 'check',
        onClick: () => { noe.setDefaultSpace?.(sp.id); toast(`已设「${sp.name}」为默认交付文件夹`) },
      }] : []),
      {
        label: '重命名…',
        icon: 'pencil',
        onClick: async () => {
          const next = await dialog('重命名文件夹', null, '保存', sp.name)
          if (next?.trim()) { await noe.request('space.rename', { spaceId: sp.id, name: next.trim() }); await noe.refresh() }
        },
      },
      ...(sp.path ? [{ label: `在 ${fileManagerName} 中显示`, icon: 'folder-open', onClick: () => d.call('revealPath', { path: sp.path }) }] : []),
      null,
      {
        label: '移除挂载（不删磁盘文件）',
        icon: 'trash',
        cls: 'danger',
        onClick: async () => {
          if (!await dialog('移除文件夹？', `将把「${sp.name}」从作品库列表中移除，磁盘文件完好保留。`, '移除')) return
          await noe.request('space.unmount', { spaceId: sp.id })
          if (spaceFilter === sp.id) setSpaceFilter('')
          await noe.refresh()
          toast('已移除文件夹')
        },
      },
    ], true)
  }

  const selectedFolderName = spaceFilter
    ? (spaceOptions.find(([id]) => id === spaceFilter)?.[1] || '文件夹')
    : ''

  const captureMenu = e => openMenu(e.currentTarget, [
    ['全屏原料捕捉', () => d.call('scan'), fmtShortcut('⌥⇧S')],
    ['选择窗口或屏幕捕捉…', () => d.call('pickScreen')],
    ['打开图片识字…', () => d.call('image'), fmtShortcut('⌘O')],
  ], true)

  const renderWorkCard = (entry, opts = {}) => {
    const wid = resolveWorkCanonicalId(entry.data)
    return (
      <WorkCard
        key={entry.key}
        x={entry.data}
        groups={groups}
        view={view}
        onOpenWork={onPreviewWork || onOpenWork}
        showSpaceBadge={showSpaceBadge}
        selectMode={selectMode}
        selected={selectedKeys.has(entry.key)}
        onToggleSelect={shift => toggleSelectKey(entry.key, shift)}
        bindings={workBindingsMap[wid] || EMPTY_LIST}
        onClickSeries={activateSeriesFilter}
        hideTopicTag={opts.hideTopicTag}
      />
    )
  }

  const renderCorpusTagNodes = nodes => nodes.map(node => {
    const hasChildren = node.children.length > 0
    const isExpanded = !!tagSearch.trim() || !collapsedTagNodes.has(node.path)
    const isActive = !untaggedOnly && topic === node.path
    const isDropTarget = dragOverTag === node.path

    return (
      <div key={node.path} className="nf-gnav-tree-branch">
        <div
          className={
            'nf-gnav-row nf-gnav-tag-row' +
            (isActive ? ' active' : '') +
            (isDropTarget ? ' is-drop-target' : '')
          }
          style={{ '--gnav-depth': node.depth }}
          onDragOver={e => {
            e.preventDefault()
            e.dataTransfer.dropEffect = 'copy'
            if (dragOverTag !== node.path) setDragOverTag(node.path)
          }}
          onDragLeave={e => {
            if (!e.currentTarget.contains(e.relatedTarget)) {
              setDragOverTag(prev => (prev === node.path ? null : prev))
            }
          }}
          onDrop={e => run(() => handleDropCorpusOnTag(e, node.path))}
        >
          {hasChildren ? (
            <button
              type="button"
              className="nf-gnav-chevron-btn"
              aria-label={isExpanded ? '收起子标签' : '展开子标签'}
              aria-expanded={isExpanded}
              onClick={e => {
                e.stopPropagation()
                toggleTagNodeCollapsed(node.path)
              }}
            >
              {isExpanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
            </button>
          ) : (
            <span className="nf-gnav-hash-ico" aria-hidden="true">
              <Hash size={13} />
            </span>
          )}
          <button
            type="button"
            className="nf-gnav-row-btn"
            onClick={() => {
              setUntaggedOnly(false)
              setTopic(prev => (prev === node.path ? '' : node.path))
            }}
            title={`#${node.path}（拖拽原料到此快速打标）`}
          >
            <span className="nf-gnav-label">{node.label}</span>
            <span className="nf-gnav-count">{node.totalCount}</span>
          </button>
        </div>
        {hasChildren && isExpanded && (
          <div className="nf-gnav-tree-children">
            {renderCorpusTagNodes(node.children)}
          </div>
        )}
      </div>
    )
  })

  const corpusSidebar = (
    <SecondarySidebarShell
      title="原料库"
      primaryAction={{
        icon: Plus,
        title: '录入原料',
        ariaLabel: '录入原料',
        onClick: () => setCreateDialog({ mediaType: mediaFilter !== 'all' ? mediaFilter : 'text' }),
      }}
      onToggleCollapse={onToggleSidebar}
      search={
        (allCorpusTags.length > 0 || tagSearch)
          ? {
              value: tagSearch,
              onChange: setTagSearch,
              placeholder: '筛选标签…',
            }
          : null
      }
      footer={
        <button
          type="button"
          className="nf-gnav-folder-foot"
          onClick={handleManageCorpusFolder}
          title={corpusStorage?.folderPath ? `原料库存储位置：${corpusStorage.folderPath}` : '管理原料库存储位置'}
        >
          <Folder size={13.5} />
          <span className="nf-gnav-folder-foot-label">{corpusFolderButtonLabel}</span>
          <ChevronDown size={12} className="nf-gnav-folder-foot-caret" />
        </button>
      }
    >
      <div className="nf-gnav-scroll">
        <div className="nf-gnav-group">
          <button
            type="button"
            className={'nf-gnav-item' + (!topic && !untaggedOnly ? ' active' : '')}
            onClick={() => {
              setTopic('')
              setUntaggedOnly(false)
            }}
          >
            <IconCorpus size={14} />
            <span className="nf-gnav-label">全部原料</span>
            <span className="nf-gnav-count">{quotes.length}</span>
          </button>
          <button
            type="button"
            className={'nf-gnav-item' + (untaggedOnly ? ' active' : '')}
            onClick={() => {
              setTopic('')
              setUntaggedOnly(true)
            }}
          >
            <Inbox size={14} />
            <span className="nf-gnav-label">未打标</span>
            <span className={'nf-gnav-count' + (untaggedCorpusCount > 0 ? ' is-accent' : '')}>
              {untaggedCorpusCount}
            </span>
          </button>
        </div>

        <div className="nf-gnav-divider" />

        <div className="nf-gnav-section">
          <div className="nf-gnav-sec-head">
            <span>标签</span>
            {allCorpusTags.length > 0 && <em>{allCorpusTags.length}</em>}
          </div>
          {visibleCorpusTagTree.length > 0 ? (
            <div className="nf-gnav-tree">
              {renderCorpusTagNodes(visibleCorpusTagTree)}
            </div>
          ) : (
            <div className="nf-gnav-empty">
              {tagSearch.trim() ? '无匹配标签' : '暂无标签，点击卡片或录入时添加'}
            </div>
          )}
        </div>
      </div>
    </SecondarySidebarShell>
  )

  const worksSidebar = (
    <SecondarySidebarShell
      title="作品库"
      primaryAction={{
        icon: Plus,
        title: '新创作',
        ariaLabel: '新创作',
        onClick: () => window.dispatchEvent(new CustomEvent('open-new-creation')),
      }}
      onToggleCollapse={onToggleSidebar}
    >
      <div className="nf-gnav-scroll">
        <div className="nf-gnav-group">
          <button
            type="button"
            className={'nf-gnav-item' + (!topic && !unassignedSeriesOnly && !spaceFilter ? ' active' : '')}
            onClick={() => {
              setTopic('')
              setUnassignedSeriesOnly(false)
              setSpaceFilter('')
            }}
          >
            <Library size={14} />
            <span className="nf-gnav-label">全部作品</span>
            <span className="nf-gnav-count">{works.length}</span>
          </button>
          <button
            type="button"
            className={'nf-gnav-item' + (unassignedSeriesOnly ? ' active' : '')}
            onClick={() => {
              setTopic('')
              setUnassignedSeriesOnly(true)
            }}
          >
            <Inbox size={14} />
            <span className="nf-gnav-label">未归入系列</span>
            <span className="nf-gnav-count">{unassignedSeriesCount}</span>
          </button>
        </div>

        <div className="nf-gnav-divider" />

        <div className="nf-gnav-section">
          <div className="nf-gnav-sec-head">
            <span>系列</span>
            <button
              type="button"
              className="nf-gnav-sec-add"
              title="新建系列或归入作品"
              aria-label="新建系列"
              onClick={() => setSeriesDialog({ initialSeries: '' })}
            >
              <Plus size={13} />
            </button>
          </div>
          {existingSeriesNames.length > 0 ? (
            <div className="nf-gnav-list">
              {existingSeriesNames.map(sName => {
                const active = !unassignedSeriesOnly && topic === sName
                const cnt = seriesCounts.get(sName) || 0
                return (
                  <div key={sName} className={'nf-gnav-row nf-gnav-series-row' + (active ? ' active' : '')}>
                    <button
                      type="button"
                      className="nf-gnav-row-btn"
                      onClick={() => {
                        setUnassignedSeriesOnly(false)
                        setTopic(prev => (prev === sName ? '' : sName))
                      }}
                      title={`查看系列 #${sName}`}
                    >
                      <Layers size={13.5} className="nf-gnav-row-ico" />
                      <span className="nf-gnav-label">{sName}</span>
                      <span className="nf-gnav-count">{cnt}</span>
                    </button>
                    <div className="nf-gnav-row-acts">
                      <button
                        type="button"
                        className="nf-gnav-mini-btn"
                        title="归入作品"
                        aria-label={`归入作品到 ${sName}`}
                        onClick={e => {
                          e.stopPropagation()
                          setSeriesDialog({ initialSeries: sName })
                        }}
                      >
                        <Plus size={12} />
                      </button>
                      <button
                        type="button"
                        className="nf-gnav-mini-btn"
                        title="重命名系列"
                        aria-label={`重命名系列 ${sName}`}
                        onClick={e => {
                          e.stopPropagation()
                          run(() => handleRenameSeries(sName))
                        }}
                      >
                        <Pencil size={11.5} />
                      </button>
                    </div>
                  </div>
                )
              })}
            </div>
          ) : (
            <div className="nf-gnav-empty">暂无系列，点右上角 + 创建</div>
          )}
        </div>

        <div className="nf-gnav-divider" />

        <div className="nf-gnav-section">
          <div className="nf-gnav-sec-head">
            <span>文件夹</span>
            <button
              type="button"
              className="nf-gnav-sec-add"
              title="管理或挂载本地文件夹"
              aria-label="管理或挂载本地文件夹"
              onClick={handleManageFolders}
            >
              <Plus size={13} />
            </button>
          </div>
          <div className="nf-gnav-list">
            {spaceOptions.length > 0 ? (
              spaceOptions.map(([sid, sname]) => {
                const active = spaceFilter === sid
                const isDef = sid === defaultSpaceId
                const cnt = spaceWorkCounts.get(sid) || 0
                return (
                  <div key={sid} className={'nf-gnav-row nf-gnav-folder-row' + (active ? ' active' : '')}>
                    <button
                      type="button"
                      className="nf-gnav-row-btn"
                      onClick={() => setSpaceFilter(prev => (prev === sid ? '' : sid))}
                      title={isDef ? `${sname}（默认空间）` : sname}
                    >
                      {active ? <FolderOpen size={13.5} className="nf-gnav-row-ico" /> : <Folder size={13.5} className="nf-gnav-row-ico" />}
                      <span className="nf-gnav-label">{sname}</span>
                      {isDef && <span className="nf-gnav-badge">默认</span>}
                      <span className="nf-gnav-count">{cnt}</span>
                    </button>
                    {noe.connected && (
                      <div className="nf-gnav-row-acts">
                        <button
                          type="button"
                          className="nf-gnav-mini-btn"
                          title="管理文件夹"
                          aria-label={`管理文件夹 ${sname}`}
                          onClick={e => handleOpenSpaceItemMenu(e, sid)}
                        >
                          <Ellipsis size={12.5} />
                        </button>
                      </div>
                    )}
                  </div>
                )
              })
            ) : (
              <button
                type="button"
                className={'nf-gnav-item' + (!spaceFilter ? ' active' : '')}
                onClick={() => setSpaceFilter('')}
              >
                <Folder size={13.5} />
                <span className="nf-gnav-label">默认空间</span>
                <span className="nf-gnav-count">{works.length}</span>
              </button>
            )}
          </div>
        </div>
      </div>
    </SecondarySidebarShell>
  )

  return (
    <div className="nf-hub-layout nf-gallery-hub">
      <AnimatedColumn
        open={sidebarOpen}
        width={sidebarWidth}
        side="left"
        className="nf-hub-nav"
        ariaLabel={isCorpus ? '原料库导航' : '作品库导航'}
        style={{ '--sidebar-w': `${sidebarWidth}px` }}
      >
        {isCorpus ? corpusSidebar : worksSidebar}
      </AnimatedColumn>

      <div className="gWrap">
        {!sidebarOpen && (
          <header className="nf-pane-head nf-gallery-head" aria-label={`${heading}顶栏`}>
            <button type="button" className="nf-icon-btn" title={`展开侧边栏 (${fmtShortcut('⌘\\')})`} onClick={onToggleSidebar}>
              <PanelLeft size={16} />
            </button>
            <span className="nf-gallery-head-title">{heading}</span>
          </header>
        )}
        <div ref={mainScrollRef} className="gMain">
          <div className={'max' + (selectMode ? ' has-batch-bar' : '')}>
            <header className="gh">
              <h1>{heading}</h1>
              <em>{filteredRows.length} {isCorpus ? '条' : '篇'}</em>
              <label className="find">
                <Search size={15} />
                <input
                  placeholder={isCorpus ? '搜索原文、来源、备注、标签或文件名…' : '搜索标题、正文、系列或文件夹…'}
                  type="search"
                  value={query}
                  onChange={e => setQuery(e.target.value)}
                />
              </label>
              {isCorpus
                ? <>
                    <button className="soft add" onClick={captureMenu}><IconCapture size={14} />捕捉<ChevronDown size={13} /></button>
                    <button className="soft add" onClick={() => setCreateDialog({ mediaType: mediaFilter !== 'all' ? mediaFilter : 'text' })}><Plus size={15} />录入</button>
                  </>
                : <>
                    {openSpaceCount > 0 && (
                      <button className="soft add nf-resume-space" onClick={() => onResumeSpaceEditor?.()}>
                        <span>返回编辑中 ({openSpaceCount})</span><ArrowRight size={13} />
                      </button>
                    )}
                  </>
              }
            </header>

            {/* Active orthogonal collection banner (Series / Folder / Tag / Triage Inbox) */}
            {!isCorpus && (topic || unassignedSeriesOnly || selectedFolderName) && (
              <div className="nf-scope-banner" role="region" aria-label="当前筛选集合">
                <div className="nf-scope-banner-left">
                  {topic ? (
                    <>
                      <span className="nf-scope-pill is-series">
                        <Layers size={13} />
                        <strong>#{topic}</strong>
                        <em>{filteredRows.length} 篇</em>
                      </span>
                    </>
                  ) : unassignedSeriesOnly ? (
                    <span className="nf-scope-pill">
                      <Inbox size={13} />
                      <strong>未归入系列</strong>
                      <em>{filteredRows.length} 篇</em>
                    </span>
                  ) : null}
                  {selectedFolderName && (
                    <span className="nf-scope-pill is-folder">
                      <Folder size={12.5} />
                      <span>{selectedFolderName}</span>
                      <button
                        type="button"
                        className="nf-scope-pill-x"
                        aria-label="清除文件夹筛选"
                        onClick={() => setSpaceFilter('')}
                      >
                        <X size={11.5} />
                      </button>
                    </span>
                  )}
                </div>
                <div className="nf-scope-banner-acts">
                  {topic && (
                    <>
                      <button
                        type="button"
                        className="nf-series-act-btn"
                        onClick={() => setSeriesDialog({ initialSeries: topic })}
                      >
                        <Plus size={12} />归入作品
                      </button>
                      <button
                        type="button"
                        className="nf-series-act-btn"
                        onClick={() => run(() => handleRenameSeries(topic))}
                      >
                        <Pencil size={12} />重命名
                      </button>
                      <button
                        type="button"
                        className="nf-series-act-btn is-clear"
                        onClick={() => setTopic('')}
                      >
                        <X size={12} />清除
                      </button>
                    </>
                  )}
                  {!topic && unassignedSeriesOnly && (
                    <>
                      <button
                        type="button"
                        className="nf-series-act-btn"
                        onClick={() => setSeriesDialog({ initialSeries: '' })}
                      >
                        <Plus size={12} />归入系列…
                      </button>
                      <button
                        type="button"
                        className="nf-series-act-btn is-clear"
                        onClick={() => setUnassignedSeriesOnly(false)}
                      >
                        <X size={12} />清除
                      </button>
                    </>
                  )}
                </div>
              </div>
            )}

            {isCorpus && (topic || untaggedOnly) && (
              <div className="nf-scope-banner" role="region" aria-label="当前原料集合">
                <div className="nf-scope-banner-left">
                  {topic ? (
                    <span className="nf-scope-pill is-series">
                      <Hash size={13} />
                      <strong>{topic}</strong>
                      <em>{filteredRows.length} 条</em>
                    </span>
                  ) : (
                    <span className="nf-scope-pill">
                      <Inbox size={13} />
                      <strong>未打标 · 待整理</strong>
                      <em>{filteredRows.length} 条</em>
                    </span>
                  )}
                </div>
                <div className="nf-scope-banner-acts">
                  <button
                    type="button"
                    className="nf-series-act-btn is-clear"
                    onClick={() => {
                      setTopic('')
                      setUntaggedOnly(false)
                    }}
                  >
                    <X size={12} />清除
                  </button>
                </div>
              </div>
            )}

            <div className="gTabs gToolbar">
              <div className="gKinds">
                {isCorpus
                  ? CORPUS_MEDIA_TYPES.map(([k, lbl]) => (
                      <button key={k} className="tab" aria-pressed={mediaFilter === k} onClick={() => setMediaFilter(k)}>{lbl}</button>
                    ))
                  : WORK_FORMAT_TABS.map(([k, lbl]) => (
                      <button
                        key={k}
                        className="tab"
                        aria-pressed={category === k}
                        onClick={() => setCategory(k)}
                      >
                        {lbl}
                      </button>
                    ))
                }
              </div>
              <div className="gControls">
                <CascadingFilterMenu
                  groups={isCorpus ? corpusFilterGroups : workFilterGroups}
                  onClearAll={clearCascadingFilters}
                />
                {!isCorpus && (
                  <button className="sort" onClick={() => setOrder(!order)}>
                    <ArrowDownWideNarrow size={14} />{order ? '最近更新' : '按名称'}
                  </button>
                )}
                <button
                  type="button"
                  className={'gSelectBtn' + (selectMode ? ' is-active' : '')}
                  aria-pressed={selectMode}
                  onClick={() => {
                    if (selectMode) exitSelectMode()
                    else setSelectMode(true)
                  }}
                >
                  <CheckSquare size={13} />
                  {selectMode ? '完成' : '多选'}
                </button>
                <SegmentedControl
                  iconOnly
                  ariaLabel="切换网格或列表视图"
                  value={view}
                  onChange={setView}
                  options={[
                    { value: 'grid', label: '卡片', ariaLabel: '卡片', icon: LayoutGrid },
                    { value: 'list', label: '列表', ariaLabel: '列表', icon: List }
                  ]}
                />
              </div>
            </div>

            {isCorpus ? (
              <div className={'nf-corpus-grid ' + view}>
                {filteredRows.map(q => (
                  <CorpusCard
                    key={q.id}
                    q={q}
                    refs={references.get(q.id) || []}
                    view={view}
                    hasActiveWork={openSpaceCount > 0}
                    selectMode={selectMode}
                    selected={selectedKeys.has(q.id)}
                    onToggleSelect={shift => toggleSelectKey(q.id, shift)}
                    onInspect={handleOpenInspect}
                    onEnterSelect={handleEnterSelectWith}
                    onDragStartCard={handleDragStartCorpus}
                    onDragEndCard={handleDragEndCorpus}
                  />
                ))}
              </div>
            ) : (
              <div className={'collection ' + view}>
                {filteredRows.map(entry => renderWorkCard(entry, { hideTopicTag: !!topic }))}
              </div>
            )}

            {!filteredRows.length && (
              <div className="zero">
                {isCorpus ? <IconCorpus size={28} /> : <Library size={28} />}
                <h2>{hasFilters ? `没有符合条件的${heading}` : isCorpus ? '还没有原料' : '作品库还是空的'}</h2>
                {hasFilters
                  ? <button className="soft" onClick={clearAllFilters}>清空筛选</button>
                  : <p>{isCorpus ? `按 ${fmtShortcut('⌥⇧S')} 捕捉屏幕金句，或在内置浏览器划选文字，也可以点右上角「录入」添加语料、图料、视频、音频或其他文件。` : '点左上角「+」新创作开始写文章，完成后可在这里阅读或修订。'}</p>
                }
              </div>
            )}
          </div>
        </div>

        {selectMode && (
          <div className="nf-batch-bar" role="toolbar" aria-label="批量操作栏">
            <span className="nf-batch-count">已选 <strong>{selectedCount}</strong> {isCorpus ? '条' : '篇'}</span>
            <span className="nf-batch-sep" aria-hidden="true" />
            <button
              type="button"
              className="nf-batch-btn"
              disabled={!selectableKeys.length}
              onClick={toggleSelectAllVisible}
            >
              {allVisibleSelected ? '取消全选' : '全选当前'}
            </button>
            <span className="nf-batch-sep" aria-hidden="true" />
            {isCorpus ? (
              <>
                <button
                  type="button"
                  className="nf-batch-btn"
                  disabled={!selectedCount}
                  onClick={() => setBatchDialog('tag')}
                >
                  <Tag size={13} />打标签…
                </button>
                <button
                  type="button"
                  className="nf-batch-btn is-danger"
                  disabled={!selectedCount}
                  onClick={() => run(handleBatchDeleteCorpus)}
                >
                  <Trash2 size={13} />批量删除
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  className="nf-batch-btn"
                  disabled={!selectedCount}
                  onClick={() => setBatchDialog('move')}
                >
                  <FolderInput size={13} />移动到文件夹…
                </button>
                <button
                  type="button"
                  className="nf-batch-btn is-danger"
                  disabled={!selectedCount}
                  onClick={() => run(handleBatchDeleteWorks)}
                >
                  <Trash2 size={13} />批量删除
                </button>
              </>
            )}
            <span className="nf-batch-sep" aria-hidden="true" />
            <button type="button" className="nf-batch-btn is-exit" onClick={exitSelectMode}>
              退出
            </button>
          </div>
        )}

        {inspectState && (
          <CorpusInspectDialog
            q={inspectState.q}
            refs={inspectState.refs}
            allTags={allCorpusTags}
            onOpenWork={onPreviewWork || onOpenWork}
            onClose={() => setInspectState(null)}
          />
        )}

        {createDialog && (
          <CorpusCreateDialog
            initialMediaType={createDialog.mediaType}
            allTags={allCorpusTags}
            onClose={() => setCreateDialog(null)}
          />
        )}

        {seriesDialog && !isCorpus && (
          <SeriesAssignDialog
            initialSeries={seriesDialog.initialSeries}
            allWorks={works}
            existingSeriesNames={existingSeriesNames}
            onClose={() => setSeriesDialog(null)}
            onSaved={savedName => {
              if (savedName) {
                setUnassignedSeriesOnly(false)
                setTopic(savedName)
              }
            }}
          />
        )}

        {batchDialog === 'tag' && isCorpus && (
          <BatchTagDialog
            selectedItems={selectedCorpusItems}
            allTags={allCorpusTags}
            onClose={() => setBatchDialog(null)}
            onConfirm={handleBatchTagConfirm}
          />
        )}

        {batchDialog === 'move' && !isCorpus && (
          <BatchMoveDialog
            selectedWorks={selectedWorks}
            folderOptions={moveFolderOptions}
            onClose={() => setBatchDialog(null)}
            onConfirm={handleBatchMoveConfirm}
          />
        )}
      </div>
    </div>
  )
}
