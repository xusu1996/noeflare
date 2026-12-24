import React, { useState, useEffect, useMemo, useCallback } from 'react'
import {
  FolderOpen, Globe, ChevronRight, ArrowLeft, Folder, FileText,
  Image as ImageIcon, File, Music, Video, Plus, Upload, ExternalLink,
  Search, RefreshCw, FilePlus2, Trash2
} from 'lucide-react'
import { IconNewTabHero, IconCorpus, IconNoeSpark } from './AppIcon.jsx'
import { noe } from './hearth.js'
import { desk as d } from './main.js'
import { fileManagerName, fmtShortcut } from './platform.js'
import { dialog, toast, run } from './ui.js'

function fmtSize(bytes) {
  if (!bytes) return ''
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

function relTime(ms) {
  if (!ms) return ''
  const diff = Math.max(0, Date.now() - ms)
  if (diff < 60000) return '刚刚'
  if (diff < 3600000) return `${Math.floor(diff / 60000)} 分前`
  if (diff < 86400000) return `${Math.floor(diff / 3600000)} 小时前`
  return `${Math.floor(diff / 86400000)} 天前`
}

function normalizeUrl(raw) {
  const s = (raw || '').trim()
  if (!s) return ''
  if (/^https?:\/\//i.test(s)) return s
  if (/^[a-z0-9-]+(\.[a-z0-9-]+)+(\/.*)?$/i.test(s)) return 'https://' + s
  return 'https://www.bing.com/search?q=' + encodeURIComponent(s)
}

function iconForKind(kind) {
  if (kind === 'dir') return Folder
  if (kind === 'image') return ImageIcon
  if (kind === 'pdf') return FileText
  if (kind === 'markdown') return FileText
  if (kind === 'text') return FileText
  if (kind === 'audio') return Music
  if (kind === 'video') return Video
  return File
}

function FilePreview({ file, onBack }) {
  const [textData, setTextData] = useState(null)
  const [err, setErr] = useState('')

  useEffect(() => {
    setTextData(null); setErr('')
    if (file.kind === 'text') {
      d.call('readLocalText', { absPath: file.absPath, maxBytes: 40000 })
        .then(setTextData)
        .catch(e => setErr(e.message || String(e)))
    }
  }, [file.absPath, file.kind])

  const sendToNoe = () => {
    window.dispatchEvent(new CustomEvent('compose-request', {
      detail: { text: `请帮我分析工作区里的资料文件：${file.absPath}\n`, seed: true }
    }))
    toast('已将文件路径填入对话框')
  }

  return (
    <div className="nf-file-preview">
      <div className="nf-preview-bar">
        <button type="button" className="nf-back-btn" onClick={onBack}>
          <ArrowLeft size={14} /><span>返回列表</span>
        </button>
        <span className="nf-preview-name" title={file.rel}>{file.name}</span>
        <span className="nf-spacer" />
        {file.kind === 'image' && (
          <button
            type="button"
            className="nf-btn-soft accent"
            onClick={() => {
              window.dispatchEvent(new CustomEvent('editor-insert-image', { detail: { fileUrl: file.fileUrl, name: file.name.replace(/\.[^.]+$/, '') } }))
            }}
          >
            插入文章
          </button>
        )}
        {file.kind === 'text' && textData?.text && (
          <button
            type="button"
            className="nf-btn-soft"
            onClick={async () => {
              const ok = await d.add(textData.text.slice(0, 2000), '', { source: file.name, sourceType: 'file' })
              toast(ok ? '已收入语料库' : '语料库中已有相似内容')
            }}
          >
            <IconCorpus size={12} />存语料
          </button>
        )}
        <button type="button" className="nf-btn-soft" onClick={sendToNoe}>
          <IconNoeSpark size={12} />问 Noe
        </button>
        <button type="button" className="nf-btn-soft" onClick={() => d.call('revealPath', { path: file.absPath })}>
          <ExternalLink size={12} />{fileManagerName}
        </button>
        <button
          type="button"
          className="nf-btn-soft danger"
          onClick={() => run(async () => {
            if (!await dialog('删除文件？', `确定删除「${file.name}」吗？文件将移入系统废纸篓。`, '删除')) return
            await d.call('trashLocalFile', { absPath: file.absPath })
            await noe.refresh?.()
            toast('已移入系统废纸篓')
            onBack()
          })}
        >
          <Trash2 size={12} />删除
        </button>
      </div>

      <div className="nf-preview-stage">
        {file.kind === 'image' && (
          <div className="nf-img-preview">
            <img src={file.fileUrl} alt={file.name} />
            <small>{fmtSize(file.size)} · {file.rel}</small>
          </div>
        )}
        {file.kind === 'pdf' && (
          <iframe src={file.fileUrl} title={file.name} className="nf-pdf-frame" />
        )}
        {file.kind === 'audio' && (
          <div className="nf-media-preview">
            <Music size={34} />
            <strong>{file.name}</strong>
            <audio controls src={file.fileUrl} />
          </div>
        )}
        {file.kind === 'video' && (
          <div className="nf-media-preview">
            <video controls src={file.fileUrl} />
          </div>
        )}
        {file.kind === 'text' && (
          err
            ? <div className="nf-nt-empty">{err}</div>
            : textData
              ? <pre className="nf-text-preview">{textData.text}{textData.truncated ? '\n\n…（内容较长，仅预览前 40 KB）' : ''}</pre>
              : <div className="nf-nt-empty">正在读取文件内容…</div>
        )}
        {file.kind === 'other' && (
          <div className="nf-media-preview">
            <File size={34} />
            <strong>{file.name}</strong>
            <small>{fmtSize(file.size)} · 暂不支持内置预览</small>
            <button type="button" className="nf-btn-soft" onClick={() => d.call('revealPath', { path: file.absPath })}>在 {fileManagerName} 中打开</button>
          </div>
        )}
      </div>
    </div>
  )
}

function WorkspaceMaterialsTool({ onOpenArticle }) {
  const [entries, setEntries] = useState([])
  const [loading, setLoading] = useState(true)
  const [cwd, setCwd] = useState('')
  const [typeFilter, setTypeFilter] = useState('all') // 'all' | 'image' | 'pdf' | 'doc' | 'media'
  const [query, setQuery] = useState('')
  const [previewFile, setPreviewFile] = useState(null)

  const spaceRoot = noe.space?.path || ''

  const refreshFiles = useCallback(async () => {
    if (!spaceRoot) { setEntries([]); setLoading(false); return }
    setLoading(true)
    try {
      const res = await d.call('listWorkspaceFiles', { spaceRoot })
      setEntries(Array.isArray(res?.entries) ? res.entries : [])
    } catch {
      setEntries([])
    } finally {
      setLoading(false)
    }
  }, [spaceRoot])

  useEffect(() => { refreshFiles() }, [refreshFiles])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    const list = entries.filter(item => {
      if (q) {
        if (!item.rel.toLowerCase().includes(q) && !item.name.toLowerCase().includes(q)) return false
      } else if (typeFilter === 'all') {
        if ((item.folder || '') !== cwd) return false
      }
      if (typeFilter === 'image' && item.kind !== 'image') return false
      if (typeFilter === 'pdf' && item.kind !== 'pdf') return false
      if (typeFilter === 'doc' && !['markdown', 'text'].includes(item.kind)) return false
      if (typeFilter === 'media' && !['audio', 'video'].includes(item.kind)) return false
      return true
    })
    return list.sort((a, b) => {
      if (a.isDir !== b.isDir) return a.isDir ? -1 : 1
      return (b.mtimeMs || 0) - (a.mtimeMs || 0)
    })
  }, [entries, cwd, typeFilter, query])

  const handleImport = () => run(async () => {
    if (!spaceRoot) return
    const res = await d.call('importWorkspaceFiles', { spaceRoot, folder: cwd })
    if (res?.count > 0) {
      toast(`已导入 ${res.count} 个文件`)
      await refreshFiles()
    }
  })

  const handleMkdir = () => run(async () => {
    const name = await dialog('新建文件夹', '输入子文件夹名称', '创建', '')
    if (!name?.trim()) return
    const target = cwd ? `${cwd}/${name.trim()}` : name.trim()
    await d.addFolder(target)
    await refreshFiles()
    setCwd(target)
    toast('已创建文件夹：' + name.trim())
  })

  const handleOpenItem = item => {
    if (item.isDir) { setCwd(item.rel); setQuery(''); return }
    if (item.kind === 'markdown') {
      const hit = noe.rows.find(r => r.rel === item.rel)
      if (hit) { onOpenArticle(hit); return }
    }
    setPreviewFile(item)
  }

  if (previewFile) {
    return <FilePreview file={previewFile} onBack={() => setPreviewFile(null)} />
  }

  const crumbs = cwd ? cwd.split('/') : []

  return (
    <div className="nf-tool-sub">
      <div className="nf-tool-sub-bar">
        <button type="button" className="nf-btn-soft accent" onClick={handleImport}>
          <Upload size={13} />导入资料
        </button>
        <button type="button" className="nf-btn-soft" onClick={handleMkdir}>
          <Plus size={13} />新建文件夹
        </button>
        <button type="button" className="nf-btn-soft" onClick={refreshFiles} title="刷新">
          <RefreshCw size={13} />
        </button>
        {spaceRoot && (
          <button type="button" className="nf-btn-soft" onClick={() => d.call('revealPath', { path: cwd ? `${spaceRoot}/${cwd}` : spaceRoot })}>
            <ExternalLink size={12} />{fileManagerName}
          </button>
        )}
      </div>

      <div className="nf-file-search-row">
        <Search size={13} />
        <input
          type="search"
          placeholder="搜索图片、PDF、文档或素材文件名…"
          value={query}
          onChange={e => setQuery(e.target.value)}
        />
      </div>

      <div className="nf-file-filters">
        {[['all', '全部'], ['image', '图片'], ['pdf', 'PDF'], ['doc', '文档'], ['media', '音视频']].map(([k, lbl]) => (
          <button key={k} type="button" className={typeFilter === k ? 'on' : ''} onClick={() => setTypeFilter(k)}>{lbl}</button>
        ))}
      </div>

      {!query && typeFilter === 'all' && (
        <div className="nf-file-crumbs">
          <button type="button" onClick={() => setCwd('')}>{noe.space?.name || '工作区'}</button>
          {crumbs.map((seg, i) => {
            const path = crumbs.slice(0, i + 1).join('/')
            return (
              <React.Fragment key={path}>
                <span>/</span>
                <button type="button" onClick={() => setCwd(path)}>{seg}</button>
              </React.Fragment>
            )
          })}
        </div>
      )}

      <div className="nf-nt-list">
        {loading && <div className="nf-nt-empty">正在读取工作区文件…</div>}
        {!loading && filtered.map(item => {
          const Icon = iconForKind(item.kind)
          return (
            <div key={item.absPath} className="nf-nt-row-wrap">
              <button type="button" className="nf-nt-row nf-file-row" onClick={() => handleOpenItem(item)}>
                <Icon size={15} className={'nf-nt-row-icon kind-' + item.kind} />
                <span className="nf-nt-row-main">
                  <strong>{item.name}</strong>
                  <small>{item.isDir ? '文件夹' : [fmtSize(item.size), relTime(item.mtimeMs)].filter(Boolean).join(' · ')}</small>
                </span>
                {item.isDir && <ChevronRight size={14} className="nf-nt-row-caret" />}
              </button>
              {!item.isDir && (
                <button
                  type="button"
                  className="nf-nt-row-del"
                  title="删除文件（移入系统废纸篓）"
                  aria-label={`删除 ${item.name}`}
                  onClick={e => {
                    e.stopPropagation()
                    run(async () => {
                      if (!await dialog('删除文件？', `确定删除「${item.name}」吗？文件将从工作区移除并移入系统废纸篓。`, '删除')) return
                      const hit = item.kind === 'markdown' ? noe.rows.find(r => r.rel === item.rel) : null
                      await d.call('trashLocalFile', { absPath: item.absPath })
                      if (hit) {
                        await noe.request('work.delete', { spaceId: noe.space.id, workId: hit.id }).catch(() => {})
                        window.dispatchEvent(new CustomEvent('article-deleted', { detail: { workId: hit.id, localId: '' } }))
                      }
                      await refreshFiles()
                      await noe.refresh?.()
                      toast('已删除并移入系统废纸篓')
                    })
                  }}
                >
                  <Trash2 size={13} />
                </button>
              )}
            </div>
          )
        })}
        {!loading && !filtered.length && (
          <div className="nf-nt-empty">当前位置还没有匹配的资料。点上方「导入资料」把图片、PDF、参考文档放进来，即可在右侧预览并一键插入文章或发给 Noe。</div>
        )}
      </div>
    </div>
  )
}

export function NewTabPanel({
  initialTool = '',
  onOpenArticle,
  onCreateArticle,
  openWorkIds = [],
  onOpenUrl
}) {
  const [tool, setTool] = useState(initialTool || '') // '' | 'files' | 'browser'
  const [urlInput, setUrlInput] = useState('')
  const [articleQuery, setArticleQuery] = useState('')

  useEffect(() => {
    if (initialTool === 'files' || initialTool === 'browser') setTool(initialTool)
    else setTool('')
  }, [initialTool])

  const openIdSet = useMemo(() => new Set(openWorkIds || []), [openWorkIds])

  const recentArticles = useMemo(() => {
    const q = articleQuery.trim().toLowerCase()
    const rows = (noe.connected ? noe.rows : (d.db?.works || []))
      .filter(x => x.rel !== 'AGENTS.md' && x.rel !== 'NOEFLARE.md' && x.status !== 'trash')
      .map(x => ({
        id: x.hlink?.id || x.id,
        title: x.title || '未命名文章',
        kind: x.kind === 'script' ? 'script' : 'article',
        folder: x.folder || '',
        status: x.status || 'draft',
        mtimeMs: x.mtimeMs || x.updatedAt || 0,
        raw: x
      }))
      .filter(item => !q || item.title.toLowerCase().includes(q) || item.folder.toLowerCase().includes(q))
      .sort((a, b) => (b.mtimeMs || 0) - (a.mtimeMs || 0))
    return rows.slice(0, 12)
  }, [articleQuery, noe.connected, noe.rows, d.db?.works])

  const TOOLS = [
    ['files', FolderOpen, '工作区资料', '浏览与预览图片、PDF、文档与音视频素材', fmtShortcut('⌘P')],
    ['browser', Globe, '内置浏览器', '打开网页查资料，划选文字收入语料库', fmtShortcut('⌘T')]
  ]

  const currentMeta = TOOLS.find(([k]) => k === tool)

  if (tool && currentMeta) {
    return (
      <div className="nf-tool-panel">
        <div className="nf-tool-panel-head">
          <button type="button" className="nf-back-btn" onClick={() => setTool('')}>
            <ArrowLeft size={14} /><span>返回</span>
          </button>
          <strong>{currentMeta[2]}</strong>
        </div>
        <div className="nf-tool-panel-body">
          {tool === 'files' && <WorkspaceMaterialsTool onOpenArticle={onOpenArticle} />}
          {tool === 'browser' && (
            <form className="nf-browser-launch" onSubmit={e => {
              e.preventDefault()
              const url = normalizeUrl(urlInput)
              if (url) onOpenUrl(url)
            }}>
              <input
                type="text"
                autoFocus
                value={urlInput}
                onChange={e => setUrlInput(e.target.value)}
                placeholder="输入网址（如 sspai.com）或搜索关键词…"
              />
              <button type="submit" className="nf-btn-soft accent">打开</button>
            </form>
          )}
        </div>
      </div>
    )
  }

  return (
    <div className="nf-tool-panel">
      <div className="nf-tool-panel-intro">
        <div className="nf-tool-compass"><IconNewTabHero size={22} /></div>
        <h3>新标签页</h3>
        <p>新建多篇文章、打开已有稿件，或浏览工作区资料与网页</p>
      </div>
      <div className="nf-tool-list">
        <button type="button" className="nf-tool-item is-primary" onClick={() => onCreateArticle?.('article')}>
          <span className="nf-tool-item-ico"><FilePlus2 size={17} /></span>
          <span className="nf-tool-item-main">
            <strong>新建文稿</strong>
            <small>打开一篇空白文稿，支持随时一键切换长文 / 口播计时模式</small>
          </span>
          <span className="nf-nav-kbd">{fmtShortcut('⇧⌘N')}</span>
          <ChevronRight size={14} className="nf-nt-row-caret" />
        </button>

        {TOOLS.map(([key, Icon, title, desc, kbd]) => (
          <button key={key} type="button" className="nf-tool-item" onClick={() => setTool(key)}>
            <span className="nf-tool-item-ico"><Icon size={17} /></span>
            <span className="nf-tool-item-main">
              <strong>{title}</strong>
              <small>{desc}</small>
            </span>
            {kbd && <span className="nf-nav-kbd">{kbd}</span>}
            <ChevronRight size={14} className="nf-nt-row-caret" />
          </button>
        ))}

        <div className="nf-nt-recent-wrap">
          <div className="nf-nt-recent-head">
            <span>最近文章</span>
            <div className="nf-nt-recent-search">
              <Search size={12} />
              <input
                type="search"
                placeholder="筛选标题…"
                value={articleQuery}
                onChange={e => setArticleQuery(e.target.value)}
              />
            </div>
          </div>
          <div className="nf-nt-list">
            {recentArticles.map(item => {
              const isOpen = openIdSet.has(item.id)
              return (
                <button
                  key={item.id}
                  type="button"
                  className="nf-nt-row"
                  onClick={() => onOpenArticle?.(item.raw)}
                >
                  <FileText size={15} className="nf-nt-row-icon" />
                  <span className="nf-nt-row-main">
                    <strong>{item.title}</strong>
                    <small>{[item.kind === 'script' ? '口播脚本' : '文章', item.folder, item.status === 'final' ? '已定稿' : '草稿'].filter(Boolean).join(' · ')}</small>
                  </span>
                  {isOpen && <span className="nf-nt-opened-badge">已打开</span>}
                  {!isOpen && item.mtimeMs > 0 && <span className="nf-nt-row-time">{relTime(item.mtimeMs)}</span>}
                </button>
              )
            })}
            {!recentArticles.length && (
              <div className="nf-nt-empty">{articleQuery ? '没有匹配的文稿' : '当前工作区还没有文稿，点上方「新建文稿」开始。'}</div>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
