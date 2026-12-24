import React, { useState, useEffect } from 'react'
import {
  Library, Search, Folder, FileText, LayoutGrid, List,
  Plus, ChevronDown, ArrowDownWideNarrow, Ellipsis,
  Copy, PanelLeft, ArrowRight
} from 'lucide-react'
import { IconNoeSpark, IconCapture, IconCorpus, IconNotePen } from './AppIcon.jsx'
import { desk as d } from './main.js'
import { plainText } from './markdown.js'
import { used } from './editor.js'
import { openMenu, dialog, el, button, run, toast } from './ui.js'
import { fmtShortcut } from './platform.js'
import { SegmentedControl } from './Primitives.jsx'

export const stateName = { draft: '草稿', final: '已定稿', published: '已发布', archived: '已归档', trash: '回收站' }
const titleOf = x => x.title || x.text || '未命名文章'
const stamp = x => x.updatedAt || x.createdAt || Date.now()

function relTime(t) {
  const n = Math.floor((Date.now() - t) / 60000)
  return n < 1 ? '刚刚' : n < 60 ? n + ' 分钟前' : n < 1440 ? Math.floor(n / 60) + ' 小时前' : Math.floor(n / 1440) + ' 天前'
}

const originLabel = q => {
  if (q.source === '屏幕摘录' || q.source === '燃料捕捉' || q.source === '语料捕捉') return '屏幕捕捉'
  return q.source || q.originApp || ({ web: '网页', ai: 'AI 对话', image: '图片识字', screen: '屏幕捕捉', manual: '手动录入' }[q.sourceType]) || '本地'
}
const unique = xs => [...new Set(xs.filter(Boolean))].sort((a, b) => a.localeCompare(b, 'zh-CN'))
const optionsOf = xs => xs.map(t => [t, t])
const active = x => x.status !== 'trash'

function Preview({ x }) {
  const content = x.doc?.content || []
  return (
    <div className={'cover paper ' + (x.status === 'final' ? 'oat' : '')}>
      <article>
        <h3>{titleOf(x)}</h3>
        {content.slice(0, 4).map((node, i) => <p key={i}>{plainText(node)}</p>)}
      </article>
    </div>
  )
}

async function assignTopicDialog(x, groups) {
  const current = x.topic || ''
  const form = el('div', null, 'topicForm')
  form.append(el('div', titleOf(x), 'topicSummary'))
  const field = el('input')
  field.value = current
  field.type = 'text'
  field.maxLength = 48
  field.placeholder = '输入新选题，或选择已有选题'
  field.onkeydown = e => {
    if (e.key === 'Enter' && !e.isComposing && e.keyCode !== 229) {
      e.preventDefault()
      document.querySelector('#dialog')?.close('ok')
    }
  }
  form.append(field)
  const choices = el('div', null, 'topicChoices')
  function choose(t, label) {
    const b = button(label, () => { field.value = t; paint(); field.focus() })
    b.dataset.value = t
    choices.append(b)
  }
  const paint = () => { for (const b of choices.children) b.setAttribute('aria-pressed', String(b.dataset.value === field.value.trim())) }
  if (current) choose('', '移出选题')
  for (const t of groups) choose(t, t)
  field.oninput = paint
  paint()
  if (choices.childElementCount) form.append(choices)
  form.append(el('small', '每条可归入一个选题，移出不会删除原稿或语料。'))
  const done = dialog('设置选题', form, '保存')
  field.focus(); field.select()
  if (!await done) return
  const next = field.value.trim()
  if (next === current) return
  if (await d.assignTopic(x, next) !== false) toast(next ? `已归入「${next}」` : '已移出选题')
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

function TopicBtn({ x, groups }) {
  return (
    <button
      aria-label={'设置选题 · ' + titleOf(x)}
      title={x.topic ? '更改选题 · ' + x.topic : '设置选题'}
      className="gTopic"
      data-assigned={!!x.topic}
      onClick={e => { e.stopPropagation(); run(() => assignTopicDialog(x, groups)) }}
    >
      <Folder size={14} />
    </button>
  )
}

function WorkCard({ x, groups, view, recent, onOpenWork }) {
  const parent = x.parent && d.db.works.find(y => y.id === x.parent && y.status !== 'trash')
  const refs = x.doc ? used(x.doc).size : 0
  function show() {
    onOpenWork(x)
  }
  return (
    <div className="gItem">
      <button className="gOpen" onClick={show} title={titleOf(x)} aria-label={'打开' + titleOf(x)}>
        {view === 'grid' && <Preview x={x} />}
        <div className="gLine"><FileText size={15} /><strong>{titleOf(x)}</strong></div>
        <div className="gMeta">
          <span className={'status ' + x.status}>{stateName[x.status] || '草稿'}</span>
          {x.folder && <span>{x.folder}</span>}
          {x === recent && <span className="gContinue">继续写</span>}
          <time>{relTime(stamp(x))}</time>
          {parent && <span>来自《{titleOf(parent)}》</span>}
          {!parent && !!refs && <span>引用 {refs}</span>}
        </div>
      </button>
      <div className="gActions">
        {active(x) && <TopicBtn x={x} groups={groups} />}
        <button aria-label="更多操作" className="dotMenu" onClick={e => d.workMenu(x, e.currentTarget)}>
          <Ellipsis size={17} />
        </button>
      </div>
    </div>
  )
}

async function inspectClip(q, refs, onLeaveGallery) {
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
    button('问 Noe', () => { document.querySelector('#dialog')?.close('cancel'); onLeaveGallery(); d.toChat(q) }, 'soft'),
    button('用于起稿', () => { document.querySelector('#dialog')?.close('cancel'); onLeaveGallery(); d.startWith(q) }, 'soft')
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

function CorpusCard({ q, groups, refs, view, onLeaveGallery }) {
  const srcLabel = originLabel(q)
  const openActions = e => {
    e.stopPropagation()
    openMenu(e.currentTarget, [
      ['问 Noe', () => { onLeaveGallery(); return d.toChat(q) }],
      ['用于起稿', () => { onLeaveGallery(); return d.startWith(q) }],
      ['加入当前稿件', () => { onLeaveGallery(); return d.addMaterial(q) }],
      ...(q.originUrl ? [['在内置浏览器打开出处', () => d.origin(q)]] : []),
      null,
      ['编辑详情与备注', () => inspectClip(q, refs, onLeaveGallery)],
      ['复制原文', () => d.copy(q.text)],
      ...(q.note ? [['连同备注复制', () => d.copy(q.text + '\n\n备注　' + q.note)]] : []),
      null,
      ['删除语料', async () => {
        if (!await dialog('删除这条语料？', q.text.slice(0, 80), '删除')) return
        const ok = await d.call('remove', { id: q.id }).then(() => true).catch(() => false)
        if (ok) {
          d.corpus.splice(d.corpus.findIndex(x => x.id === q.id), 1)
          d.notify()
          toast('已删除')
        }
      }, null, 'danger']
    ], true)
  }

  return (
    <article
      className={'nf-corpus-card' + (view === 'list' ? ' is-list' : '')}
      onClick={() => run(() => inspectClip(q, refs, onLeaveGallery))}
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
          <button type="button" title="问 Noe" aria-label="问 Noe" onClick={() => { onLeaveGallery(); d.toChat(q) }}>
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
  onCreateWork,
  onLeaveGallery,
  sidebarOpen = true,
  onToggleSidebar,
  openSpaceCount = 0,
  onResumeSpaceEditor
}) {
  const isCorpus = mode === 'corpus'
  const works = d.gallery()
  const quotes = d.corpus
  const [view, setView] = useState('grid')
  const [order, setOrder] = useState(true)
  const [status, setStatus] = useState('')
  const [folder, setFolder] = useState('')
  const [clipFilter, setClipFilter] = useState('all') // 'all' | 'noted' | 'cited' | 'uncited'
  const [source, setSource] = useState('')
  const [query, setQuery] = useState('')
  const [topic, setTopic] = useState('')

  const groups = unique([...works.filter(active), ...quotes].map(x => x.topic))
  const topics = unique((isCorpus ? quotes : works).map(x => x.topic))
  const folders = unique(works.filter(active).map(x => x.folder))
  const sources = unique(quotes.map(originLabel))

  useEffect(() => {
    setQuery(''); setTopic(''); setStatus(''); setFolder(''); setClipFilter('all'); setSource('')
  }, [mode])

  const references = new Map()
  if (isCorpus) {
    for (const w of works.filter(active)) {
      if (!w.doc) continue
      for (const id of used(w.doc)) {
        if (!references.has(id)) references.set(id, [])
        references.get(id).push(w)
      }
    }
  }

  const recent = works.reduce((last, x) => x.status === 'draft' && (!last || stamp(x) > stamp(last)) ? x : last, null)
  const needle = query.toLowerCase().trim()
  const matchesText = x => !needle || [titleOf(x), x.topic, x.folder, x.note, x.source, x.originTitle, x.originApp, x.context, x.doc && plainText(x.doc)].join(' ').toLowerCase().includes(needle)
  const matchesWork = x => (status ? x.status === status : active(x)) && (!folder || x.folder === folder)
  const matchesClip = x => {
    if (source && source !== originLabel(x)) return false
    const citedCount = (references.get(x.id) || []).length
    if (clipFilter === 'noted') return !!x.note?.trim()
    if (clipFilter === 'cited') return citedCount > 0
    if (clipFilter === 'uncited') return citedCount === 0
    return true
  }

  const rows = (isCorpus ? quotes : works).filter(x => (!topic || x.topic === topic) && (isCorpus ? matchesClip(x) : matchesWork(x)) && matchesText(x))
  rows.sort((a, b) => (isCorpus || order) ? stamp(b) - stamp(a) : titleOf(a).localeCompare(titleOf(b), 'zh-CN'))

  const hasFilters = !!(query || topic || (isCorpus ? (source || clipFilter !== 'all') : (status || folder)))
  const heading = isCorpus ? '语料库' : '文章库'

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
        <header className="nf-pane-head nf-gallery-head" aria-label="资料空间顶栏">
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
            <em>{rows.length} {isCorpus ? '条' : '篇'}</em>
            <label className="find">
              <Search size={15} />
              <input
                placeholder={isCorpus ? '搜索原文、来源、备注或标签…' : '搜索标题、正文、文件夹或备注…'}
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
                  <button className="soft add" onClick={() => onCreateWork ? onCreateWork('article') : d.create('article')}>
                    <Plus size={15} />新建文章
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
                : [['', '全部'], ['draft', '草稿'], ['final', '已定稿']].map(([k, lbl]) => (
                    <button key={k} className="tab" aria-pressed={status === k} onClick={() => setStatus(k)}>{lbl}</button>
                  ))
              }
            </div>
            <div className="gControls">
              {isCorpus
                ? (sources.length > 1 && <Filter label="来源" value={source} options={optionsOf(sources)} set={setSource} />)
                : (folders.length > 0 && <Filter label="文件夹" value={folder} options={optionsOf(folders)} set={setFolder} />)
              }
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
            ? <div className={'nf-corpus-grid ' + view}>{rows.map(q => <CorpusCard key={q.id} q={q} groups={groups} refs={references.get(q.id) || []} view={view} onLeaveGallery={onLeaveGallery} />)}</div>
            : <div className={'collection ' + view}>{rows.map(x => <WorkCard key={x.id} x={x} groups={groups} view={view} recent={recent} onOpenWork={onOpenWork} />)}</div>
          }

          {!rows.length && (
            <div className="zero">
              {isCorpus ? <IconCorpus size={28} /> : <Library size={28} />}
              <h2>{hasFilters ? `没有符合条件的${heading}` : isCorpus ? '还没有语料' : '还没有文章'}</h2>
              {hasFilters
                ? <button className="soft" onClick={() => { setQuery(''); setTopic(''); setStatus(''); setFolder(''); setClipFilter('all'); setSource('') }}>清空筛选</button>
                : <p>{isCorpus ? `按 ${fmtShortcut('⌥⇧S')} 捕捉屏幕金句，或在内置浏览器划选文字即可收录。` : '点击右上角「新建文章」开始你的第一篇创作。'}</p>
              }
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
