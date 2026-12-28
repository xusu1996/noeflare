import React, { useState, useEffect, useMemo } from 'react'
import {
  Library, Search, FileText, LayoutGrid, List, Folder,
  Plus, ChevronDown, ArrowDownWideNarrow, Ellipsis,
  Copy, PanelLeft, ArrowRight, Upload,
  Image as ImageIcon, File, Music, Video
} from 'lucide-react'
import { IconNoeSpark, IconCapture, IconCorpus, IconNotePen } from './AppIcon.jsx'
import { desk as d } from './services/desk.js'
import { noe } from './hearth.js'
import { plainText } from './markdown.js'
import { used } from './editor.js'
import { openMenu, dialog, closeDialog, el, button, run, toast } from './ui.js'
import { fileManagerName, fmtShortcut } from './platform.js'
import { SegmentedControl } from './Primitives.jsx'
import { buildLocalPreviewUrl } from './ArtifactPane.jsx'
import { openAssignTopicDialog } from './work-dialogs.js'
import { formatCorpusOriginLabel } from './corpus-utils.js'
import { useWorkbenchVersion } from './workbench/store.js'

const titleOf = x => x.title || x.name || x.text || '未命名文稿'
const stamp = x => x.updatedAt || x.mtimeMs || x.createdAt || Date.now()

function relTime(t) {
  if (!t) return ''
  const n = Math.floor((Date.now() - t) / 60000)
  return n < 1 ? '刚刚' : n < 60 ? n + ' 分钟前' : n < 1440 ? Math.floor(n / 60) + ' 小时前' : Math.floor(n / 1440) + ' 天前'
}

function fmtSize(bytes) {
  if (!bytes) return ''
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

const originLabel = formatCorpusOriginLabel
const unique = xs => [...new Set(xs.filter(Boolean))].sort((a, b) => a.localeCompare(b, 'zh-CN'))
const optionsOf = xs => xs.map(t => [t, t])

function Preview({ x }) {
  const content = x.doc?.content || []
  return (
    <div className="cover paper">
      <article>
        <h3>{titleOf(x)}</h3>
        {content.slice(0, 4).map((node, i) => <p key={i}>{plainText(node)}</p>)}
      </article>
    </div>
  )
}

function MaterialIcon({ kind, size = 22 }) {
  if (kind === 'image') return <ImageIcon size={size} />
  if (kind === 'audio') return <Music size={size} />
  if (kind === 'video') return <Video size={size} />
  if (kind === 'pdf') return <FileText size={size} />
  return <File size={size} />
}

function Filter({ label, value, set, options }) {
  const name = options.find(([k]) => k === value)?.[1] || '全部' + label
  return (
    <label className="gFilter" data-active={!!value} title={name}>
      <span>{name}</span><ChevronDown size={13} />
      <select aria-label={label} value={value} onChange={e => set(e.target.value)}>
        <option value="">全部{label}</option>
        {options.map(([k, text]) => <option key={k} value={k}>{text}</option>)}
      </select>
    </label>
  )
}

function WorkCard({ x, groups, view, onOpenWork, showSpaceBadge }) {
  const refs = x.doc ? used(x.doc).size : 0
  return (
    <div className="gItem">
      <button className="gOpen" onClick={() => onOpenWork(x)} title={titleOf(x)} aria-label={'打开' + titleOf(x)}>
        {view === 'grid' && <Preview x={x} />}
        <div className="gLine">
          {view === 'list' && <FileText size={15} />}
          <strong>{titleOf(x)}</strong>
        </div>
        <div className="gMeta">
          {showSpaceBadge && x.spaceName && <span className="status">{x.spaceName}</span>}
          {x.kind === 'script' && <span className="gContinue">口播</span>}
          {x.topic && <span className="gTopicTag">#{x.topic}</span>}
          <time>{relTime(stamp(x))}</time>
          {!!refs && <span>引用 {refs}</span>}
        </div>
      </button>
      <div className="gActions">
        <button aria-label="更多操作" className="dotMenu" onClick={e => { e.stopPropagation(); d.openWorkMenu(x, e.currentTarget, { groups }) }}>
          <Ellipsis size={17} />
        </button>
      </div>
    </div>
  )
}

function MaterialCard({ item, view, showSpaceBadge, onOpenMaterial }) {
  const openMenuForMaterial = e => {
    e.stopPropagation()
    openMenu(e.currentTarget, [
      { label: '在右侧预览', icon: 'file-text', onClick: () => onOpenMaterial(item) },
      { label: `在 ${fileManagerName} 中显示`, icon: 'folder-open', onClick: () => d.call('revealPath', { path: item.absPath }) },
      null,
      {
        label: '删除资料',
        icon: 'trash',
        cls: 'danger',
        onClick: async () => {
          if (!await dialog('删除资料？', `确定删除「${item.name}」吗？文件将移入系统废纸篓。`, '删除')) return
          await d.call('trashLocalFile', { absPath: item.absPath })
          await noe.refresh?.()
          toast('已删除并移入系统废纸篓')
        }
      }
    ], true)
  }

  return (
    <div className="gItem">
      <button className="gOpen" onClick={() => onOpenMaterial(item)} title={item.name} aria-label={'预览' + item.name}>
        {view === 'grid' && (
          <div className="cover nf-mat-cover">
            {item.kind === 'image' ? (
              <img src={buildLocalPreviewUrl(item.absPath)} alt={item.name} loading="lazy" />
            ) : (
              <div className={'nf-mat-icon kind-' + item.kind}>
                <MaterialIcon kind={item.kind} size={30} />
                <span>{(item.ext || '').replace(/^\./, '').toUpperCase() || 'FILE'}</span>
              </div>
            )}
          </div>
        )}
        <div className="gLine"><MaterialIcon kind={item.kind} size={14} /><strong>{item.name}</strong></div>
        <div className="gMeta">
          {showSpaceBadge && item.spaceName && <span className="status">{item.spaceName}</span>}
          {item.size > 0 && <span>{fmtSize(item.size)}</span>}
          <time>{relTime(item.mtimeMs)}</time>
        </div>
      </button>
      <div className="gActions">
        <button aria-label="更多操作" className="dotMenu" onClick={openMenuForMaterial}>
          <Ellipsis size={17} />
        </button>
      </div>
    </div>
  )
}

async function inspectClip(q, refs) {
  if (!await d.flush()) return
  q = d.corpus.find(item => item.id === q.id)
  if (!q) { toast('这条语料已移除'); return }
  const box = el('div', null, 'corpusRead')
  const pair = (label, text) => { if (text) box.append(el('strong', label), el('p', text)) }

  const textField = el('textarea')
  textField.value = q.text || ''
  textField.rows = 3
  const ctxText = (q.context || '').trim()
  const cleanText = (q.text || '').trim()
  const textLabel = el('label', '摘录原文', 'corpus-edit')
  textLabel.append(textField)
  box.append(textLabel)

  if (ctxText && ctxText !== cleanText) {
    pair('所在上下文', ctxText)
    if (ctxText.includes(cleanText) && ctxText.length > cleanText.length && ctxText.length <= 420) {
      const repair = button('补全为完整上下文', () => {
        textField.value = ctxText
        toast('已填入完整上下文，点「保存」生效')
      }, 'soft')
      repair.style.marginTop = '4px'
      box.append(repair)
    }
  }

  pair('来源与时间', [...new Set([originLabel(q), q.originTitle, new Date(q.createdAt).toLocaleString('zh-CN', { hour12: false })].filter(Boolean))].join(' · '))
  if (q.originUrl) pair('出处链接', q.originUrl)
  pair('引用稿件', refs.map(titleOf).join('、') || '暂无引用')

  const topicLabel = el('label', '选题标签', 'corpus-edit')
  const topicInput = el('input')
  topicInput.type = 'text'
  topicInput.value = q.topic || ''
  topicInput.placeholder = '例如：AI 产品 / 口播素材'
  topicLabel.append(topicInput)
  box.append(topicLabel)

  const noteLabel = el('label', '备注', 'corpus-edit')
  const noteInput = el('textarea')
  noteInput.value = q.note || ''
  noteInput.rows = 2
  noteInput.placeholder = '添加灵感、看法或用途…'
  noteLabel.append(noteInput)
  box.append(noteLabel)

  const quick = el('div')
  quick.style.cssText = 'display:flex;gap:8px;margin-top:12px;'
  quick.append(
    button('问 Noe', () => { closeDialog('cancel'); d.toChat(q) }, 'soft')
  )
  box.append(quick)

  if (await dialog('语料详情', box, '保存')) {
    const nextText = textField.value.trim()
    if (!nextText) { toast('原文不能为空'); return }
    if (await d.updateQuote({ ...q, text: nextText, topic: topicInput.value.trim(), note: noteInput.value })) {
      toast('已保存语料')
    }
  }
}

function CorpusCard({ q, refs, view, hasActiveWork = false }) {
  const srcLabel = originLabel(q)
  const openActions = e => {
    e.stopPropagation()
    openMenu(e.currentTarget, [
      ['问 Noe', () => d.toChat(q)],
      ...(hasActiveWork ? [['插入当前稿件', () => d.addMaterial(q)]] : []),
      ...(q.originUrl ? [['在内置浏览器打开出处', () => d.origin(q)]] : []),
      null,
      ['编辑详情与备注', () => inspectClip(q, refs)],
      ['复制原文', () => d.copy(q.text)],
      ...(q.note ? [['连同备注复制', () => d.copy(q.text + '\n\n备注　' + q.note)]] : []),
      null,
      ['删除语料', async () => {
        if (!await dialog('删除这条语料？', q.text.slice(0, 80), '删除')) return
        if (await d.removeCorpusItem(q)) toast('已删除')
      }, null, 'danger']
    ], true)
  }

  return (
    <article
      className={'nf-corpus-card' + (view === 'list' ? ' is-list' : '')}
      onClick={() => run(() => inspectClip(q, refs))}
      title="点击查看详情与编辑备注"
    >
      <div className="nf-cc-body">
        <p className="nf-cc-text">{q.text || '空白语料'}</p>
        {q.note && <div className="nf-cc-note"><IconNotePen size={12} />{q.note}</div>}
      </div>

      <div className="nf-cc-foot">
        <div className="nf-cc-meta">
          <span className="nf-cc-dot" data-type={q.sourceType || 'screen'} />
          <span className="nf-cc-src">{srcLabel}</span>
          <time>{relTime(q.createdAt)}</time>
          {q.topic && <span className="nf-cc-tag">#{q.topic}</span>}
          {refs.length > 0 && <span className="nf-cc-cited">被 {refs.length} 篇引用</span>}
        </div>
        <div className="nf-cc-actions" onClick={e => e.stopPropagation()}>
          <button type="button" title="问 Noe" aria-label="问 Noe" onClick={() => d.toChat(q)}>
            <IconNoeSpark size={13} />
          </button>
          <button type="button" title="复制原文" aria-label="复制原文" onClick={() => d.copy(q.text)}>
            <Copy size={13} />
          </button>
          <button type="button" title="更多操作" aria-label="更多操作" onClick={openActions}>
            <Ellipsis size={14} />
          </button>
        </div>
      </div>
    </article>
  )
}

export function GalleryView({
  mode = 'works',
  onOpenWork,
  onPreviewWork,
  onCreateWork,
  onLeaveGallery,
  sidebarOpen = true,
  onToggleSidebar,
  openSpaceCount = 0,
  onResumeSpaceEditor,
  externalSpaceFilter = '',
}) {
  useWorkbenchVersion()
  const isCorpus = mode === 'corpus'
  const works = d.gallery()
  const materials = useMemo(() => (noe.connected ? (noe.allMaterials || []) : []), [noe.connected, noe.allMaterials])
  const quotes = d.corpus
  const [view, setView] = useState('grid')
  const [order, setOrder] = useState(true)
  const [category, setCategory] = useState('all') // 'all' | 'work' | 'file'
  const [spaceFilter, setSpaceFilter] = useState('')
  const [clipFilter, setClipFilter] = useState('all') // 'all' | 'noted' | 'cited' | 'uncited'
  const [source, setSource] = useState('')
  const [query, setQuery] = useState('')
  const [topic, setTopic] = useState('')

  const spaceOptions = useMemo(() => {
    const map = new Map()
    for (const s of (noe.spaces || [])) {
      if (s.available !== false) map.set(s.id, s.name)
    }
    for (const w of works) if (w.spaceId && w.spaceName) map.set(w.spaceId, w.spaceName)
    return [...map.entries()]
  }, [noe.spaces, works])

  const groups = unique([...works, ...quotes].map(x => x.topic))
  const topics = unique((isCorpus ? quotes : works).map(x => x.topic))
  const sources = unique(quotes.map(originLabel))
  const showSpaceBadge = spaceOptions.length > 1 && !spaceFilter

  useEffect(() => {
    setQuery(''); setTopic(''); setCategory('all'); setSpaceFilter(externalSpaceFilter || ''); setClipFilter('all'); setSource('')
  }, [mode, externalSpaceFilter])

  const references = new Map()
  if (isCorpus) {
    for (const w of works) {
      if (!w.doc) continue
      for (const id of used(w.doc)) {
        if (!references.has(id)) references.set(id, [])
        references.get(id).push(w)
      }
    }
  }

  const needle = query.toLowerCase().trim()
  const matchesText = x => !needle || [titleOf(x), x.spaceName, x.topic, x.folder, x.note, x.source, x.originTitle, x.originApp, x.context, x.doc && plainText(x.doc)].join(' ').toLowerCase().includes(needle)

  const filteredRows = useMemo(() => {
    if (isCorpus) {
      const list = quotes.filter(x => {
        if (topic && x.topic !== topic) return false
        if (source && source !== originLabel(x)) return false
        const citedCount = (references.get(x.id) || []).length
        if (clipFilter === 'noted' && !x.note?.trim()) return false
        if (clipFilter === 'cited' && citedCount === 0) return false
        if (clipFilter === 'uncited' && citedCount > 0) return false
        return matchesText(x)
      })
      return list.sort((a, b) => stamp(b) - stamp(a))
    }
    const workItems = (category === 'file' ? [] : works)
      .filter(w => {
        if (spaceFilter && w.spaceId !== spaceFilter) return false
        if (topic && w.topic !== topic) return false
        return matchesText(w)
      })
      .map(w => ({ _itemType: 'work', key: `w:${w.spaceId || 'local'}:${w.hlink?.id || w.id}`, data: w }))

    const matItems = (category === 'work' || topic ? [] : materials)
      .filter(m => {
        if (spaceFilter && m.spaceId !== spaceFilter) return false
        return matchesText(m)
      })
      .map(m => ({ _itemType: 'file', key: `f:${m.absPath}`, data: m }))

    const combined = [...workItems, ...matItems]
    combined.sort((a, b) => order
      ? stamp(b.data) - stamp(a.data)
      : titleOf(a.data).localeCompare(titleOf(b.data), 'zh-CN'))
    return combined
  }, [isCorpus, quotes, works, materials, category, spaceFilter, topic, source, clipFilter, needle, order])

  const hasFilters = !!(query || topic || (isCorpus ? (source || clipFilter !== 'all') : (category !== 'all' || spaceFilter)))
  const heading = isCorpus ? '语料库' : '作品库'

  const resolveTargetSpace = () => {
    if (spaceFilter) return (noe.spaces || []).find(s => s.id === spaceFilter && s.available !== false) || noe.getDefaultSpace?.() || noe.space
    return noe.getDefaultSpace?.() || noe.space
  }

  const openMaterial = item => {
    window.dispatchEvent(new CustomEvent('open-artifact-tab', {
      detail: {
        localPath: item.absPath,
        url: buildLocalPreviewUrl(item.absPath),
        title: item.name,
      }
    }))
  }

  const handleImportMaterial = () => run(async () => {
    const sp = resolveTargetSpace()
    if (!sp?.path) { toast('请先添加一个文件夹'); return }
    const res = await d.call('importWorkspaceFiles', { spaceRoot: sp.path, folder: '' })
    if (res?.count > 0) {
      const skipped = res.skipped?.length ? `（已跳过 ${res.skipped.length} 个不支持的格式）` : ''
      toast(`已导入 ${res.count} 份资料至「${sp.name}」${skipped}`)
      await noe.refresh?.()
    } else if (res?.skipped?.length) {
      toast(`所选文件格式暂不支持内置预览，未导入`)
    }
  })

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

  const selectedFolderName = spaceFilter
    ? (spaceOptions.find(([id]) => id === spaceFilter)?.[1] || '文件夹')
    : '全部文件夹'

  const captureMenu = e => openMenu(e.currentTarget, [
    ['全屏语料捕捉', () => d.call('scan'), fmtShortcut('⌥⇧S')],
    ['选择窗口或屏幕捕捉…', () => d.call('pickScreen')],
    ['打开图片识字…', () => d.call('image'), fmtShortcut('⌘O')],
    null,
    ['手动录入一条语料…', () => d.newClip()]
  ], true)

  return (
    <div className="gWrap">
      {!sidebarOpen && (
        <header className="nf-pane-head nf-gallery-head" aria-label="作品库顶栏">
          <button type="button" className="nf-icon-btn" title={`展开侧边栏 (${fmtShortcut('⌘\\')})`} onClick={onToggleSidebar}>
            <PanelLeft size={16} />
          </button>
          <span className="nf-gallery-head-title">{heading}</span>
        </header>
      )}
      <div className="gMain">
        <div className="max">
          <header className="gh">
            <h1>{heading}</h1>
            <em>{filteredRows.length} {isCorpus ? '条' : '项'}</em>
            <label className="find">
              <Search size={15} />
              <input
                placeholder={isCorpus ? '搜索原文、来源、备注或标签…' : '搜索标题、正文、文件夹或资料…'}
                type="search"
                value={query}
                onChange={e => setQuery(e.target.value)}
              />
            </label>
            {isCorpus
              ? <>
                  <button className="soft add" onClick={captureMenu}><IconCapture size={14} />捕捉<ChevronDown size={13} /></button>
                  <button className="soft add" onClick={() => d.newClip()}><Plus size={15} />录入</button>
                </>
              : <>
                  {openSpaceCount > 0 && (
                    <button className="soft add nf-resume-space" onClick={() => onResumeSpaceEditor?.()}>
                      <span>返回编辑中 ({openSpaceCount})</span><ArrowRight size={13} />
                    </button>
                  )}
                  <button className="soft add" onClick={handleManageFolders} title="筛选或管理作品库文件夹">
                    <Folder size={14} />{selectedFolderName}<ChevronDown size={13} />
                  </button>
                  <button className="soft add" onClick={handleImportMaterial} title={`导入资料至「${resolveTargetSpace()?.name || '默认文件夹'}」`}>
                    <Upload size={14} />导入资料
                  </button>
                </>
            }
          </header>

          <div className="gTabs gToolbar">
            <div className="gKinds">
              {isCorpus
                ? [['all', '全部'], ['noted', '有备注'], ['cited', '已被引用'], ['uncited', '未引用']].map(([k, lbl]) => (
                    <button key={k} className="tab" aria-pressed={clipFilter === k} onClick={() => setClipFilter(k)}>{lbl}</button>
                  ))
                : [['all', '全部'], ['work', '成品文章'], ['file', '参考资料']].map(([k, lbl]) => (
                    <button key={k} className="tab" aria-pressed={category === k} onClick={() => setCategory(k)}>{lbl}</button>
                  ))
              }
            </div>
            <div className="gControls">
              {isCorpus && sources.length > 1 && <Filter label="来源" value={source} options={optionsOf(sources)} set={setSource} />}
              {!!topics.length && <Filter label="选题" value={topic} options={optionsOf(topics)} set={setTopic} />}
              {!isCorpus && (
                <button className="sort" onClick={() => setOrder(!order)}>
                  <ArrowDownWideNarrow size={14} />{order ? '最近更新' : '按名称'}
                </button>
              )}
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

          {isCorpus
            ? <div className={'nf-corpus-grid ' + view}>{filteredRows.map(q => <CorpusCard key={q.id} q={q} refs={references.get(q.id) || []} view={view} hasActiveWork={openSpaceCount > 0} />)}</div>
            : <div className={'collection ' + view}>
                {filteredRows.map(entry => entry._itemType === 'file'
                  ? <MaterialCard key={entry.key} item={entry.data} view={view} showSpaceBadge={showSpaceBadge} onOpenMaterial={openMaterial} />
                  : <WorkCard key={entry.key} x={entry.data} groups={groups} view={view} onOpenWork={onPreviewWork || onOpenWork} showSpaceBadge={showSpaceBadge} />
                )}
              </div>
          }

          {!filteredRows.length && (
            <div className="zero">
              {isCorpus ? <IconCorpus size={28} /> : <Library size={28} />}
              <h2>{hasFilters ? `没有符合条件的${heading}` : isCorpus ? '还没有语料' : '作品库还是空的'}</h2>
              {hasFilters
                ? <button className="soft" onClick={() => { setQuery(''); setTopic(''); setCategory('all'); setSpaceFilter(''); setClipFilter('all'); setSource('') }}>清空筛选</button>
                : <p>{isCorpus ? `按 ${fmtShortcut('⌥⇧S')} 捕捉屏幕金句，或在内置浏览器划选文字即可收录。` : '点击右上角「新创作」开启闭环创作任务，定稿成品会自动归入作品库；也可以「导入资料」沉淀参考文件。'}</p>
              }
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
