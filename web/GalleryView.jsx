import React, { useState, useEffect } from 'react'
import {
  Library, Search, CircleHelp, Check, NotebookPen, Folder, FileText,
  Clapperboard, LayoutGrid, List, Quote, Plus, ChevronDown, ArrowDownWideNarrow,
  Ellipsis, BookOpen
} from 'lucide-react'
import { desk as d } from './main.js'
import { plainText } from './markdown.js'
import { used } from './editor.js'
import { openMenu, dialog, el, button, run, toast } from './ui.js'

export const stateName = { draft: '草稿', final: '已定稿', published: '已发布', archived: '已归档', trash: '回收站' }
export const kindName = { all: '全部', article: '文章', script: '脚本', clip: '语料' }
const kindIcon = { article: FileText, script: Clapperboard, clip: Quote }
const titleOf = x => x.title || x.text || '未命名' + (kindName[x.kind] || '稿件')
const stamp = x => x.updatedAt || x.createdAt || Date.now()

function relTime(t) {
  const n = Math.floor((Date.now() - t) / 60000)
  return n < 1 ? '刚刚' : n < 60 ? n + ' 分钟前' : n < 1440 ? Math.floor(n / 60) + ' 小时前' : Math.floor(n / 1440) + ' 天前'
}

function Preview({ x }) {
  const content = x.doc?.content || []
  if (x.kind === 'script') {
    let sec = 0
    return (
      <div className="cover script">
        <header>
          <Clapperboard size={14} />口播脚本
          <span>{Math.ceil(plainText(x.doc).length / 4)} 秒</span>
        </header>
        {content.slice(0, 4).map((node, i) => {
          const t = sec
          sec += Math.ceil(plainText(node).length / 4)
          return (
            <p key={i}>
              <time>{String(Math.floor(t / 60)).padStart(2, '0')}:{String(t % 60).padStart(2, '0')}</time>
              <span>{plainText(node)}</span>
            </p>
          )
        })}
      </div>
    )
  }
  return (
    <div className={'cover paper ' + (x.status === 'final' ? 'oat' : '')}>
      <article>
        <h3>{titleOf(x)}</h3>
        {content.slice(0, 4).map((node, i) => <p key={i}>{plainText(node)}</p>)}
      </article>
    </div>
  )
}

const active = x => !['archived', 'trash'].includes(x.status)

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
  form.append(el('small', '每项可归入一个选题，移出不会删除原稿或语料。'))
  const done = dialog('设置选题', form, '保存')
  field.focus(); field.select()
  if (!await done) return
  const next = field.value.trim()
  if (next === current) return
  if (await d.assignTopic(x, next) !== false) toast(next ? `已归入「${next}」` : '已移出选题')
}

const forms = ['语素', '小句', '语流', '待划分']
export function classify(q) {
  if (forms.includes(q.form)) return q.form
  const s = (q.text || '').trim()
  if (!/[\p{L}\p{N}]/u.test(s) || /[，、：,:…]$|\.{3,}$/.test(s)) return '待划分'
  if (/\n\s*\S|[。！？!?；;][”’」』）)\s]*[\p{L}\p{N}“‘「『]|\.\s+\p{L}/u.test(s)) return '语流'
  if (/^[\p{L}\p{N}]{1,4}$|^[a-z][\w-]*$/iu.test(s)) return '语素'
  if ([...s].length > 90 && !/[。！？!?]/.test(s)) return '待划分'
  return '小句'
}

const originLabel = q => q.source === '屏幕摘录' ? '燃料捕捉' : (q.source || q.originApp || ({ web: '网页阅读', ai: 'AI 对话', image: '图片', screen: '燃料捕捉' }[q.sourceType]) || '其他')
const unique = xs => [...new Set(xs.filter(Boolean))].sort((a, b) => a.localeCompare(b, 'zh-CN'))
const optionsOf = xs => xs.map(t => [t, t])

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
      onClick={() => run(() => assignTopicDialog(x, groups))}
    >
      <Folder size={15} />
    </button>
  )
}

function WorkCard({ x, groups, view, recent, onOpenWork }) {
  const parent = x.parent && d.db.works.find(y => y.id === x.parent && y.status !== 'trash')
  const Icon = kindIcon[x.kind] || FileText
  const refs = x.doc ? used(x.doc).size : 0
  function show() {
    if (!active(x)) { dialog(titleOf(x), plainText(x.doc), '关闭'); return }
    onOpenWork(x)
  }
  return (
    <div data-kind={x.kind} className="gItem">
      <button className="gOpen" onClick={show} title={titleOf(x)} aria-label={'打开' + titleOf(x)}>
        {view === 'grid' && <Preview x={x} />}
        <div className="gLine"><Icon size={15} /><strong>{titleOf(x)}</strong></div>
        <div className="gMeta">
          <span className={'status ' + x.status}>{stateName[x.status] || '草稿'}</span>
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

async function inspectClip(q, refs) {
  if (!await d.flush()) return
  q = d.quotes.find(item => item.id === q.id)
  if (!q) { toast('这条语料已移除'); return }
  const box = el('div', null, 'corpusRead')
  const pair = (label, text) => { if (text) box.append(el('strong', label), el('p', text)) }
  pair('原话', q.text)
  if (q.context && q.context !== q.text) pair('所在原文', q.context)
  pair('来源', [...new Set([originLabel(q), q.originApp || q.originBundleID, q.originTitle, q.originUrl].filter(Boolean))].join(' · '))
  pair('记录时间', new Date(q.createdAt).toLocaleString('zh-CN', { hour12: false }))
  if (q.topic) pair('选题', q.topic)
  pair('引用作品', refs.map(titleOf).join('、') || '暂无引用')
  const label = el('label', '备注', 'corpus-edit'), note = el('textarea')
  note.value = q.note || ''; note.rows = 2; note.placeholder = '添加备注、灵感或稿件用途…'
  label.append(note); box.append(label)
  if (await dialog('原始信息与备注', box, '保存备注')) {
    if (note.value === (q.note || '')) return
    if (await d.updateQuote({ ...q, note: note.value })) toast('备注已保存')
  }
}

function CorpusRow({ q, groups, refs, onLeaveGallery }) {
  const form = classify(q)
  const openCorrection = e => openMenu(e.currentTarget, [
    forms.includes(q.form) ? '校正形态 · 已手动设置' : '校正形态 · 自动建议',
    ...forms.map(f => [f, async () => { if (await d.setForm(q, f) !== false) toast('已设为' + f) }, f === form ? '当前' : ''])
  ])
  const openActions = e => openMenu(e.currentTarget, [
    ['查看原文与备注', () => inspectClip(q, refs)],
    ['用于起稿', () => { onLeaveGallery(); return d.startWith(q) }],
    ...(q.originUrl ? [['在内置浏览器打开出处', () => d.origin(q)]] : []),
    ['加入本稿', () => { onLeaveGallery(); return d.addMaterial(q) }],
    ['添加到 Noe 对话', () => { onLeaveGallery(); return d.toChat(q) }],
    null,
    ['复制原文', () => d.copy(q.text)],
    ...(q.note ? [['连同备注复制', () => d.copy(q.text + '\n\n备注　' + q.note)]] : [])
  ], true)

  return (
    <div className="corpusRow" data-form={form}>
      <button className="formChoice" aria-label={'校正形态 · ' + form} onClick={openCorrection}>
        {form}<ChevronDown size={12} />
      </button>
      <button className="corpusOpen" onClick={() => run(() => inspectClip(q, refs))} title="查看原文与备注">
        <span className="corpusText">{q.text || '空白语料'}</span>
        {q.note && <span className="corpusNoteTag">✎ {q.note}</span>}
        <span className="corpusInfo">
          <span>{[originLabel(q), q.originTitle].filter(Boolean).join(' · ')}</span>
          {q.topic && <span>#{q.topic}</span>}
          <time>{relTime(q.createdAt)}</time>
          <span className={refs.length ? 'cited' : ''}>{refs.length ? refs.length + ' 篇引用' : '未引用'}</span>
        </span>
      </button>
      <div className="gActions">
        <TopicBtn x={q} groups={groups} />
        <button className="dotMenu" aria-label="语料操作" onClick={openActions}><Ellipsis size={17} /></button>
      </div>
    </div>
  )
}

export function GalleryView({ mode = 'works', onOpenWork, onLeaveGallery }) {
  const isCorpus = mode === 'corpus'
  const works = d.gallery()
  const quotes = d.quotes
  const [view, setView] = useState('grid')
  const [order, setOrder] = useState(true)
  const [status, setStatus] = useState('')
  const [kind, setKind] = useState('all')
  const [form, setForm] = useState('全部')
  const [source, setSource] = useState('')
  const [notesOnly, setNotesOnly] = useState(false)
  const [query, setQuery] = useState('')
  const [topic, setTopic] = useState('')

  const groups = unique([...works.filter(active), ...quotes].map(x => x.topic))
  const topics = unique((isCorpus ? quotes : works).map(x => x.topic))
  const sources = unique(quotes.map(originLabel))

  useEffect(() => {
    setQuery(''); setTopic(''); setStatus(''); setKind('all'); setForm('全部'); setSource(''); setNotesOnly(false)
  }, [mode])

  const recent = works.reduce((last, x) => x.status === 'draft' && (!last || stamp(x) > stamp(last)) ? x : last, null)
  const needle = query.toLowerCase().trim()
  const matchesText = x => !needle || [titleOf(x), x.topic, x.note, x.source, x.originTitle, x.originApp, x.context, x.doc && plainText(x.doc)].join(' ').toLowerCase().includes(needle)
  const matchesWork = x => (status ? x.status === status : active(x)) && (kind === 'all' || kind === x.kind)
  const matchesClip = x => (form === '全部' || form === classify(x)) && (!source || source === originLabel(x)) && (!notesOnly || !!x.note?.trim())

  const rows = (isCorpus ? quotes : works).filter(x => (!topic || x.topic === topic) && (isCorpus ? matchesClip(x) : matchesWork(x)) && matchesText(x))
  rows.sort((a, b) => (isCorpus || order) ? stamp(b) - stamp(a) : titleOf(a).localeCompare(titleOf(b), 'zh-CN'))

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

  const hasFilters = !!(query || topic || (isCorpus ? (notesOnly || source || form !== '全部') : (status || kind !== 'all')))
  const heading = isCorpus ? '语料总库' : '作品库'

  const newWorkMenu = e => openMenu(e.currentTarget, [
    ['新建文章', () => { onLeaveGallery(); return d.create('article') }, '⌘N'],
    ['新建口播脚本', () => { onLeaveGallery(); return d.create('script') }]
  ], true)

  return (
    <div className="gWrap">
      <div className="gMain">
        <div className="max">
          <header className="gh">
            <h1>{heading}</h1>
            <em>{rows.length} {isCorpus ? '条' : '篇'}</em>
            {isCorpus && (
              <button
                className="gFormGuide"
                title="查看形态划分说明"
                onClick={() => dialog('语料形态划分说明', [
                  '自动分类提供初步建议，点击任意条目前的形态标签可手动校正（手动选择优先）。',
                  '语素：四字以内无标点短词或单个英文词。',
                  '小句：单句或较短的表达。',
                  '语流：由多个句子或段落组成的连续表达。',
                  '待划分：疑似截断、缺失标点或过长无句号的内容。'
                ].join('\n\n'), '知道了')}
              >
                <CircleHelp size={15} />
              </button>
            )}
            <label className="find">
              <Search size={15} />
              <input
                placeholder={isCorpus ? '搜索原文、来源或备注…' : '搜索标题、正文或备注…'}
                type="search"
                value={query}
                onChange={e => setQuery(e.target.value)}
              />
            </label>
            {isCorpus
              ? <button className="soft add" onClick={() => d.newClip()}><Plus size={15} />录入</button>
              : <button className="soft add" onClick={newWorkMenu}><Plus size={15} />新建<ChevronDown size={13} /></button>
            }
          </header>

          <div className="gTabs gToolbar">
            <div className="gKinds">
              {(isCorpus ? ['全部', ...forms] : ['all', 'article', 'script']).map(k => (
                <button key={k} className="tab" aria-pressed={(isCorpus ? form : kind) === k} onClick={() => isCorpus ? setForm(k) : setKind(k)}>
                  {isCorpus ? k : kindName[k]}
                </button>
              ))}
            </div>
            <div className="gControls">
              {isCorpus ? <>
                <button className="gNotes" aria-pressed={notesOnly} onClick={() => setNotesOnly(!notesOnly)}>
                  {notesOnly ? <Check size={13} /> : <NotebookPen size={13} />}有备注
                </button>
                <Filter label="来源" value={source} options={optionsOf(sources)} set={setSource} />
              </> : (
                <Filter label="状态" value={status} options={Object.entries(stateName)} set={setStatus} />
              )}
              {!!topics.length && <Filter label="选题" value={topic} options={optionsOf(topics)} set={setTopic} />}
              {!isCorpus && <>
                <button className="sort" onClick={() => setOrder(!order)}>
                  <ArrowDownWideNarrow size={14} />{order ? '最近更新' : '按名称'}
                </button>
                <div className="gView">
                  {[LayoutGrid, List].map((Icon, i) => (
                    <button key={i} aria-label={i ? '列表' : '平铺'} aria-pressed={i ? view === 'list' : view === 'grid'} onClick={() => setView(i ? 'list' : 'grid')}>
                      <Icon size={15} />
                    </button>
                  ))}
                </div>
              </>}
            </div>
          </div>

          {isCorpus
            ? <div className="corpusRows">{rows.map(q => <CorpusRow key={q.id} q={q} groups={groups} refs={references.get(q.id) || []} onLeaveGallery={onLeaveGallery} />)}</div>
            : <div className={'collection ' + view}>{rows.map(x => <WorkCard key={x.id} x={x} groups={groups} view={view} recent={recent} onOpenWork={onOpenWork} />)}</div>
          }

          {!rows.length && (
            <div className="zero">
              {isCorpus ? <BookOpen size={28} /> : <Library size={28} />}
              <h2>{hasFilters ? `没有符合条件的${heading}` : isCorpus ? '还没有语料' : '还没有作品'}</h2>
              {hasFilters
                ? <button className="soft" onClick={() => { setQuery(''); setTopic(''); setStatus(''); setKind('all'); setForm('全部'); setSource(''); setNotesOnly(false) }}>清空筛选</button>
                : <p>{isCorpus ? '点击左侧「燃料捕捉」或在内置浏览器划选文字即可收录。' : '点击右上角「新建」开始你的第一篇创作。'}</p>
              }
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
