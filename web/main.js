import React from 'react'
import { createRoot } from 'react-dom/client'
import { flushSync } from 'react-dom'
import { noe } from './hearth.js'
import { fileWorkspace } from './files.js'
import { createLibrary } from './library.js'
import { createStudio, used, blank } from './editor.js'
import { plainText, exportMarkdown, fromMarkdown } from './markdown.js'
import { $, el, action, dialog, toast, report, openMenu, run } from './ui.js'
import { fmtShortcut } from './platform.js'
import { AppShell } from './AppShell.jsx'
import { mountLaunchSplash, getSplashPrefs, saveSplashPrefs, syncAppThemeCache } from './splash-themes.js'

const bridge = window.webkit?.messageHandlers?.noeflare
const native = !!bridge
const call = async (op, data = {}) => {
  if (!native) throw Error('请在 NoefLare 桌面应用中运行。')
  const result = await bridge.postMessage({ ...data, op })
  if (op === 'load') return JSON.parse(JSON.stringify(result))
  if (op === 'workspaceChoose') files.set(result)
  return result
}

const signal = (name, detail) => window.dispatchEvent(new CustomEvent(name, { detail }))
const notify = () => signal('workspace')
const uid = () => crypto.randomUUID()
const copyValue = value => JSON.parse(JSON.stringify(value))
const dateFmt = t => new Date(t).toLocaleString('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false })
const kinds = { article: '文章', script: '口播脚本' }
const stages = { draft: '草稿', final: '已定稿', published: '已发布', archived: '已归档', trash: '回收站' }

let lib, studio, corpus = [], db, current, usedIds = new Set(), revision = 0, saved = 0, task = null, delay
let prefs = { startup: 'split', icon: 'core', displayName: '本地用户', engine: 'magpie' }
let layout = {}, layoutDelay, layoutPending = false, fatal = false
let draggingCorpus = null

function normalizeDocMarks(node) {
  if (!node || typeof node !== 'object') return node
  if (Array.isArray(node.marks)) {
    for (const m of node.marks) {
      if (m && m.type === 'shijuMark') m.type = 'corpusMark'
    }
  }
  if (Array.isArray(node.content)) node.content.forEach(normalizeDocMarks)
  return node
}

function remember(change) {
  if (Object.entries(change).every(([k, v]) => layout[k] === v)) return
  Object.assign(layout, change)
  layoutPending = true
  clearTimeout(layoutDelay)
  layoutDelay = setTimeout(storeLayout, 260)
}
async function storeLayout() {
  if (!layoutPending) return
  layoutPending = false
  try {
    if (native) await call('layout', { layout })
  } catch (e) { report(e) }
}

function rememberCursor() {
  if (!tracked() || !studio || studio.editor.isDestroyed || !$('#raw').hidden) return
  const { from } = studio.editor.state.selection
  const top = Math.round($('#canvas').scrollTop)
  if (!current.position && from === 1 && !top) return
  if (current.position?.from !== from || current.position?.top !== top) {
    current.position = { from, top }
    dirty()
  }
}
function restoreCursor(work, last) {
  if (!last || !studio?.editor) return
  const from = Math.max(1, Math.min(last.from || 1, studio.editor.state.doc.content.size - 1))
  studio.editor.commands.setTextSelection({ from, to: Math.max(from, Math.min(last.to || from, studio.editor.state.doc.content.size - 1)) })
  requestAnimationFrame(() => { if (current === work) $('#canvas').scrollTop = last.scroll ?? last.top ?? 0 })
}

const byId = id => corpus.find(x => x.id === id)
const lookup = (id, d = current) => d.sources?.[id] || byId(id)
const resolveCorpus = d => [...used(d.doc)].map(id => lookup(id, d)).filter(Boolean)
const name = d => d?.title?.trim() || '未命名' + (kinds[d?.kind] || '稿件')
const recent = () => [...db.works].sort((a, b) => b.updatedAt - a.updatedAt)
const writable = d => d && ['draft', 'final', 'published'].includes(d.status)
const empty = (kind = 'article') => ({ id: uid(), title: '', kind, status: 'draft', updatedAt: Date.now(), doc: blank(), sources: {}, versions: [] })
const tracked = () => db.works.includes(current)
const files = fileWorkspace({
  native, call, notify, flush, openWork,
  bind: x => { if (noe.connected) mark(x) },
  db: () => db, empty,
  validate: doc => { normalizeDocMarks(doc); return studio.editor.schema.nodeFromJSON(doc).check() },
  save: async () => { dirty(); return save() }
})
const mark = x => noe.connected ? noe.mark(x) : files.mark(x)

function status() {
  if (current.herror) { storeStatus('待同步', true); $('#saved').title = current.herror + ' 点击处理'; return }
  if (current.hpending) { storeStatus('同步中'); return }
  if (current.hlink) { storeStatus('已同步'); $('#saved').title = current.hlink.rel; return }
  storeStatus('已保存')
}
function storeStatus(msg, failed = false) {
  const s = $('#saved')
  if (!s) return
  s.textContent = msg; s.title = failed ? '保存失败，点击重试' : msg
  s.classList.toggle('error', failed)
}
function pending() { storeStatus('保存中') }
function dirty() {
  notify()
  revision++
  pending()
  clearTimeout(delay)
  delay = setTimeout(save, 400)
}

async function save() {
  if (task) return task
  if (fatal || saved === revision) return !fatal
  task = (async () => {
    try {
      while (revision > saved) {
        const n = revision
        if (native) {
          await call('save', { db })
          if (noe.connected && await noe.sync()) revision++
        }
        saved = n
      }
      status()
      return true
    } catch (e) {
      storeStatus('保存失败', true)
      report(e)
      return false
    }
  })()
  try { return await task } finally { task = null }
}

async function flush() {
  try {
    await storeLayout()
    studio?.flushRaw()
    const ok = lib ? await lib.flush() : true
    return (await save()) && ok
  } catch (e) { report(e); return false }
}

function usage(ids) {
  usedIds = ids
  lib?.update(corpus, ids)
}

function changed(ids) {
  if (!tracked()) db.works.unshift(current)
  if (current.status === 'final' || current.status === 'published') {
    current.status = 'draft'
    toast('已保留定稿，当前修改作为草稿保存')
  }
  mark(current)
  current.updatedAt = Date.now()
  db.active = current.id
  for (const id of ids) if (!current.sources[id] && byId(id)) current.sources[id] = copyValue(byId(id))
  usage(ids); dirty()
}

const caretByWork = new Map()
function openWork(d, focus = false) {
  if (noe.connected && d.hlink) return noe.openWork(d.hlink.id, d.hlink.spaceId, focus).catch(report)
  return openBound(d, focus)
}
function openBound(d, focus = false) {
  if (!writable(d)) return
  normalizeDocMarks(d.doc)
  studio.flushRaw()
  if (current === d && JSON.stringify(studio.editor.getJSON()) === JSON.stringify(d.doc) && $('#title').value === d.title) {
    d.openedAt = Date.now(); restoreCursor(d, d.position); notify(); return
  }
  studio.source(false)
  if (current && tracked()) {
    rememberCursor()
    const { from, to } = studio.editor.state.selection
    caretByWork.set(current.id, { from, to, scroll: $('#canvas').scrollTop, doc: current.doc })
  }
  current = d
  d.openedAt = Date.now()
  db.active = d.id
  studio.load()
  const last = caretByWork.get(d.id)
  restoreCursor(d, last?.doc === d.doc ? last : d.position)
  status()
  if (tracked()) dirty()
  if (focus) studio.focusTitle()
  notify()
}

function create(kind, source) {
  if (noe.connected) {
    if (!source) return noe.createWork('', '', kind).catch(report)
    return desk.draft({ title: name(source) + (kind === source.kind ? ' · 副本' : ' · ' + kinds[kind]), folder: source.folder, kind, cloneOf: source }).catch(report)
  }
  const d = empty(kind)
  if (source) {
    d.title = name(source) + (source.kind === kind ? ' · 副本' : ' · ' + kinds[kind])
    d.doc = copyValue(source.doc); d.sources = copyValue(source.sources)
    d.parent = source.id; d.topic = source.topic; d.folder = source.folder
  }
  db.works.unshift(d)
  openWork(d, true)
}

function insert(q) {
  signal('workbench-reveal-citation')
  requestAnimationFrame(() => studio.insert(q))
}

async function copy(text) {
  try {
    if (native) await call('copy', { text })
    else await navigator.clipboard.writeText(text)
    toast('已复制'); return true
  } catch (e) { report(e) }
}

async function exportCorpus(values) {
  try {
    if (!values.length) { toast('没有可导出的语料'); return }
    if (!await lib.flush()) return
    await call('export', { ids: values.map(q => q.id) })
    toast('已导出语料 Markdown')
  } catch (e) { report(e) }
}

async function updateCorpusItem(q) {
  try {
    if (!byId(q.id)) throw Error('未找到这条语料。')
    let value
    if (noe.connected) {
      value = await noe.request('corpus.update', { ...q, ref: q.id })
    } else {
      value = await call('update', q)
    }
    corpus = corpus.map(old => old.id === q.id ? value : old)
    notify()
    let touch = false
    for (const d of db.works) if (d.sources[q.id] && d.status === 'draft') {
      d.sources[q.id] = copyValue(value); touch = true
    }
    if (touch) dirty()
    usage(usedIds)
    return true
  } catch (e) { report(e); return false }
}

async function removeCorpusItem(q) {
  try {
    if (!await save()) return false
    if (db.works.some(x => used(x.doc).has(q.id) || x.versions?.some(v => v.doc && used(v.doc).has(q.id)))) {
      toast('该语料仍被稿件或历史版本引用，请保留原始出处。'); return false
    }
    if (noe.connected) {
      await noe.request('corpus.remove', { ref: q.id })
    } else {
      await call('remove', { id: q.id })
    }
    corpus = corpus.filter(old => old.id !== q.id)
    notify(); usage(usedIds)
    return true
  } catch (e) { report(e); return false }
}

async function openOrigin(q) {
  if (/^https?:\/\//i.test(q.originUrl || '')) {
    signal('open-browser-tab', { url: q.originUrl, title: q.originTitle || '' })
    toast('已在顶部新开浏览器标签页打开出处')
    return
  }
  toast('这条本地语料没有附带网页链接，可在「校对」中补充。')
}

async function newClip() {
  const box = el('div'), input = el('textarea'), note = el('input')
  input.placeholder = '输入或粘贴原文'; input.rows = 5
  note.placeholder = '给自己留一句备注（选填）'
  const source = el('input'), originTitle = el('input'), originUrl = el('input')
  source.placeholder = '来源（选填）'; originTitle.placeholder = '标题（选填）'; originUrl.placeholder = '出处链接 https://…（选填）'
  box.append(input, note, source, originTitle, originUrl)
  const ok = dialog('手动录入语料', box, '收入语料')
  input.focus()
  if (!await ok || !input.value.trim()) return
  const added = await desk.add(input.value.trim(), note.value.trim(), {
    sourceType: 'manual',
    source: source.value.trim() || '手动录入',
    originTitle: originTitle.value.trim(),
    originUrl: originUrl.value.trim()
  })
  toast(added ? '已收入语料库' : '这条语料已存在')
}

function snapshot(d, label) {
  d.versions.unshift({ at: Date.now(), title: d.title, doc: copyValue(d.doc), sources: copyValue(d.sources), label })
}

async function checkpoint(d, nextStatus) {
  if (!await flush()) return
  if (d === current) studio.source(false)
  if (!plainText(d.doc).trim()) { toast('先写点正文，再保存版本。'); return }
  if (nextStatus === 'final' && !d.title.trim()) {
    const title = await dialog('给作品起个标题', '定稿会保留当前正文和出处。', '定稿', '')
    if (!title?.trim()) return
    d.title = title.trim(); if (d === current) $('#title').value = d.title
  }
  if (!db.works.includes(d)) db.works.unshift(d)
  snapshot(d, nextStatus ? stages[nextStatus] : '手动存档')
  if (nextStatus) d.status = nextStatus
  mark(d); d.updatedAt = Date.now()
  dirty(); if (!await save()) return
  studio.updateStats()
  toast(nextStatus ? stages[nextStatus] + ' · 已保留版本' : '已保存当前版本')
}

function historyMenu(d, anchor) {
  const rows = d.versions.map((v, i) => [v.label + ' · ' + dateFmt(v.at), async () => {
    const preview = el('div', null, 'preview')
    preview.append(el('h3', v.title || name(d)), el('div', plainText(v.doc)))
    if (!await dialog('版本预览', preview, '恢复为草稿')) return
    if (!await flush()) return
    studio.source(false)
    snapshot(d, '恢复前')
    d.title = v.title; d.doc = normalizeDocMarks(copyValue(v.doc)); d.sources = copyValue(v.sources)
    d.updatedAt = Date.now(); d.status = 'draft'
    mark(d); openWork(d); dirty(); if (await save()) toast('已恢复此版本')
  }, 'v' + (d.versions.length - i)])
  openMenu(anchor, [...(noe.connected && d.hlink ? [['查看磁盘历史版本', () => noe.versions(d, anchor)], null] : []), '选择版本预览', ...(rows.length ? rows : ['尚未保存版本'])], true)
}

async function setStatus(d, nextStatus) {
  if (nextStatus === 'trash') return deleteWork(d)
  if (!await flush()) return
  d.status = nextStatus === 'final' ? 'final' : 'draft'; d.updatedAt = Date.now(); mark(d)
  if (d === current && !writable(d)) {
    current = recent().find(x => writable(x) && (!noe.connected || x.hspace === noe.space.id)) || empty()
    db.active = tracked() ? current.id : ''
    studio.load()
  }
  dirty(); await save(); notify()
}

const fileMenu = x => !noe.connected ? files.menu(x) : x.hlink ? [
  ['核对全文引用', () => noe.checkCites(x)],
  ['移动或重命名…', async () => { if (await flush()) await noe.move(await noe.request('work.read', { spaceId: x.hspace, workId: x.hlink.id })) }],
  ...(x.herror ? [['处理同步冲突…', () => noe.conflict(x)]] : [])
] : []

const other = d => d.kind === 'script' ? 'article' : 'script'
const derive = d => ['另存为' + kinds[other(d)] + '初稿', () => create(other(d), d)]

async function deleteWork(x) {
  if (!x) return false
  const label = name(x)
  if (!await dialog('删除文章？', `确定删除《${label}》吗？文件将从工作区移除并移入系统废纸篓。`, '删除')) return false
  const workId = x.hlink?.id || (x.remote ? '' : x.id)
  const localId = x.id
  if (noe.connected && (x.hlink || x.remote)) {
    await noe.deleteWork(x)
  }
  const idx = db.works.findIndex(w => w.id === localId || (workId && w.hlink?.id === workId))
  const removed = idx >= 0 ? db.works.splice(idx, 1)[0] : null
  if (current === x || (removed && current === removed) || (workId && current?.hlink?.id === workId)) {
    current = recent().find(w => w.status !== 'trash' && (!noe.connected || w.hspace === noe.space?.id)) || empty()
    db.active = tracked() ? current.id : ''
    studio.load()
  }
  dirty(); await save(); notify()
  window.dispatchEvent(new CustomEvent('article-deleted', { detail: { workId, localId } }))
  toast('已删除文章（可在系统废纸篓找回）')
  return true
}

function workMenu(d, anchor) {
  const rows = [
    derive(d),
    ['复制为新稿', () => create(d.kind, d)],
    null,
    d.status === 'draft' ? ['定稿并留存版本', () => checkpoint(d, 'final')] : ['继续修订', () => setStatus(d, 'draft')],
    ['历史版本', () => historyMenu(d, anchor), String(d.versions?.length || 0)],
    ['导出 Markdown…', () => writeExport(d)],
    ...fileMenu(d),
    null,
    ['删除文章', () => deleteWork(d), null, 'danger']
  ]
  openMenu(anchor, rows, true)
}

async function writeExport(d, vault = false, refs = false) {
  if (!await lib.flush()) return
  studio.flushRaw()
  const text = exportMarkdown(d, resolveCorpus(d), refs)
  if (!text.trim()) { toast('还没有正文'); return }
  if (await call('write', { text, title: name(d), vault })) toast('已导出 Markdown')
}

function exportsMenu() {
  studio.flushRaw()
  const d = current
  openMenu($('#output'), [
    ['复制纯净正文 / 口播稿', () => copy(plainText(d.doc))],
    ['复制标准 Markdown', () => copy(exportMarkdown(d, resolveCorpus(d)))],
    ['复制 Markdown（附出处与备注）', () => copy(exportMarkdown(d, resolveCorpus(d), true))],
    null,
    ['导出 Markdown 文件…', () => writeExport(d)],
    ['导出文件（附出处与备注）…', () => writeExport(d, false, true)],
    ['保存到 Obsidian 目录', () => writeExport(d, true)],
    null,
    ['定稿并留存版本', () => checkpoint(d, 'final'), fmtShortcut('⇧⌘S')]
  ], true)
}

function theme(next) {
  document.documentElement.dataset.theme = next
  syncAppThemeCache(next)
  call('theme', { night: next === 'night' }).catch(() => {})
}

function applyTypography() {
  const t = db.typography || {}
  const st = $('#studio')
  if (!st) return
  st.style.setProperty('--s6-size', (t.size || 17) + 'px')
  st.style.setProperty('--s6-lines', t.lineHeight || 1.9)
  st.style.setProperty('--s6-font', t.serif === false ? 'var(--font-sans)' : '"Songti SC","STSong","Source Han Serif SC","Noto Serif SC","SimSun",serif')
}

function bindEditorControls() {
  action($('#output'), exportsMenu)
  action($('#saved'), () => current.herror ? noe.conflict(current) : save())
  action($('#editOptions'), () => {
    studio.flushRaw()
    openMenu($('#editOptions'), [
      '编辑工具',
      ['格式与段落', studio.formatMenu, '/'],
      ['文章大纲', studio.outline],
      ['查找与替换', studio.find, fmtShortcut('⌘F')],
      ...fileMenu(current),
      '作品 · ' + stages[current.status],
      ['保存当前版本', () => checkpoint(current)],
      ['历史版本', () => historyMenu(current, $('#editOptions')), String(current.versions.length)],
      ...(tracked() ? [derive(current)] : [])
    ], true)
  })

  // Clicking a cited corpus mark inside the editor reveals & highlights its source card in split view!
  $('#body').addEventListener('click', e => {
    const markEl = e.target.closest?.('.nf-corpus-mark[data-qid], .shiju-mark[data-qid]')
    if (!markEl) return
    const qid = markEl.dataset.qid
    if (!qid) return
    signal('workbench-reveal-citation')
    requestAnimationFrame(() => {
      const card = document.querySelector('#library article[data-id="' + CSS.escape(String(qid)) + '"]')
      if (card) {
        card.scrollIntoView({ block: 'center', behavior: 'smooth' })
        card.classList.add('is-active')
        setTimeout(() => card.classList.remove('is-active'), 1100)
      }
    })
  })

  window.addEventListener('keydown', e => {
    if (e.defaultPrevented || e.isComposing || !(e.metaKey || e.ctrlKey) || $('dialog[open]')) return
    const key = e.key.toLowerCase()
    if (key === 's') {
      e.preventDefault()
      run(async () => {
        if (e.shiftKey) await checkpoint(current, 'final')
        else if (await flush()) toast(current.herror || '已保存到本地')
      })
    }
    if (key === 'f') { e.preventDefault(); studio.find() }
    if (key === 'o') { e.preventDefault(); call('image') }
  })

  window.addEventListener('resize', () => studio?.resize())
  window.addEventListener('blur', flush)
  window.addEventListener('pagehide', () => { studio?.flushRaw(); save(); lib?.flush() })
}

async function boot() {
  const loaded = await call('load')
  db = loaded.db || { schema: 1, works: [] }
  corpus = loaded.corpus || loaded.quotes || []
  prefs = { ...prefs, ...(loaded.prefs || {}) }
  if (prefs.splashEye || prefs.splashTheme) {
    saveSplashPrefs({ eye: prefs.splashEye, theme: prefs.splashTheme })
  }
  if (db.theme) syncAppThemeCache(db.theme)
  layout = loaded.layout || {}
  files.set(loaded.workspace)

  if (!Array.isArray(db.works) || db.schema !== 1) throw Error('作品库版本不匹配。')
  for (const w of db.works) {
    w.versions ??= []
    w.sources ??= {}
    if (w.doc) normalizeDocMarks(w.doc)
    for (const v of w.versions) if (v?.doc) normalizeDocMarks(v.doc)
  }
  current = db.works.find(w => w.id === db.active && writable(w)) || recent().find(writable) || empty()

  // Cross-pane pointer drag:
  // - Drag over #canvas (editor) -> live caret drop with corpusMark citation!
  // - Drag over #centerHost (Noe chat) -> attach corpus chip directly into Noe!
  const centerHost = $('#centerHost')
  lib = createLibrary($('#library'), {
    native,
    insert,
    askNoe: q => {
      signal('ensure-chat-open')
      signal('attach', q)
    },
    getBacklinks: id => {
      const list = []
      const works = (db?.works || []).filter(w => !['archived', 'trash'].includes(w.status))
      for (const w of works) {
        if (w.doc && used(w.doc).has(id)) {
          list.push({ id: w.id, title: w.title || '未命名稿件', work: w })
        }
      }
      return list
    },
    openBacklink: bl => {
      if (bl?.work) openWork(bl.work)
    },
    openOrigin,
    copy,
    update: updateCorpusItem,
    remove: removeCorpusItem,
    exportQuotes: exportCorpus,
    toast,
    practice: () => call('practice'),
    openImage: () => call('image'),
    reveal(id, mode) {
      if (mode === 'click') signal('workbench-reveal-citation')
      requestAnimationFrame(() => studio.reveal(id, mode))
    },
    drag: q => {
      draggingCorpus = q
      studio.onDrag(q)
      if (!q) centerHost.style.outline = ''
    },
    locate: (event, commit = false) => {
      const hit = document.elementFromPoint(event.clientX, event.clientY)
      const chatVisible = centerHost.offsetParent !== null && getComputedStyle(centerHost).display !== 'none'
      if (draggingCorpus && chatVisible && centerHost.contains(hit)) {
        $('#caret').hidden = true
        centerHost.style.outline = commit ? '' : '2px dashed var(--point)'
        centerHost.style.outlineOffset = '-6px'
        if (commit) {
          signal('attach', draggingCorpus)
          toast('已将语料附带给 Noe 对话')
        }
        return
      }
      centerHost.style.outline = ''
      studio.locate(event, commit)
    }
  })

  studio = createStudio({
    current: () => current,
    quotes: () => corpus,
    lookup,
    changed,
    usage,
    pending,
    call,
    spaceRoot: () => noe.space?.path || '',
    inlineAI: payload => noe.request('agent.inline', { spaceId: noe.space?.id, ...payload }),
    stageName: d => stages[d.status],
    rate: () => noe.settings.speakingRate || 240,
    setRate: v => {
      const rate = Math.max(120, Math.min(420, Number(v) || 240))
      noe.settings.speakingRate = rate
      if (noe.connected) noe.request('settings.update', { speakingRate: rate }).catch(() => {})
    },
    connected: () => noe.connected
  })

  theme(db.theme || 'ink')
  applyTypography()
  studio.load()
  bindEditorControls()

  // Mount React unified shell immediately so UI renders fast
  const root = createRoot(document.createElement('div'))
  flushSync(() => root.render(<AppShell />))

  // Connect Electron live corpus updates & app events
  if (window.noeflareElectron) {
    const onCorpusSync = items => {
      corpus = items
      usage(usedIds)
      notify()
      noe.loadCorpus?.().catch(() => {})
    }
    if (window.noeflareElectron.onCorpusUpdated) window.noeflareElectron.onCorpusUpdated(onCorpusSync)
    else if (window.noeflareElectron.onClipsUpdated) window.noeflareElectron.onClipsUpdated(onCorpusSync)

    window.noeflareElectron.onAppEvent(ev => {
      if (ev.type === 'toast' && ev.message) toast(ev.message)
      else if (ev.type === 'ignite') window.dispatchEvent(new Event('nf-ignite'))
      else if (ev.type === 'focus-search') signal('focus-corpus-search')
      else if (ev.type === 'open-settings') signal('open-settings', ev.tab || 'general')
      else if (ev.type === 'browser-open-url' && ev.url) {
        signal('open-browser-tab', { url: ev.url, title: ev.title || '' })
      }
    })
  }

  // Boot Hearth (Cordis 4) kernel
  try {
    await noe.start()
  } catch (e) {
    console.error('Hearth start error:', e)
    noe.failure = e.message || String(e)
    toast('Hearth 内核初始化遇到问题，本地编辑仍可正常使用。')
  }

  restoreCursor(current, current.position)
  const appApi = {
    focusLibrarySearch: () => lib.focusSearch(),
    flush: () => { rememberCursor(); return flush() },
    settings: tab => signal('open-settings', tab || 'general'),
    corpus(items) { corpus = items; usage(usedIds); notify() },
    clips(items) { corpus = items; usage(usedIds); notify() }
  }
  window.noeflareApp = appApi
  await call('ready')
  document.body.dataset.ready = 'true'
  notify()
}

export const desk = {
  get prefs() { return prefs },
  get hasWork() { return tracked() && writable(current) },
  get folders() { return noe.connected ? noe.folders : files.folders() },
  name,
  recent: () => recent().filter(x => writable(x) && (!noe.connected || x.hspace === noe.space?.id) && x.hlink?.rel !== 'AGENTS.md' && x.hlink?.rel !== 'NOEFLARE.md'),
  text: x => plainText(x.doc),
  native, files, call, origin: openOrigin, newClip, remember, updateQuote: updateCorpusItem, updateCorpusItem, openBound,
  setStatus, deleteWork, checkpoint, historyMenu, notify, theme, applyTypography,
  get layout() { return layout },
  dirty() { if (!tracked() && current.sessions) { db.works.unshift(current); db.active = current.id; mark(current) } dirty() },
  async addFolder(folder) { if (noe.connected) { await noe.call('space.mkdir', { folder }); await noe.refresh(); return true } return files.mkdir(folder) },
  async draft({ title = '', folder = '', kind = 'article', text = '', clips = [], body = '', cloneOf } = {}) {
    if (!await flush()) return false
    const x = empty(kind)
    Object.assign(x, { title, folder })
    if (body) { x.doc = fromMarkdown(body); studio.editor.schema.nodeFromJSON(x.doc).check() }
    if (cloneOf) { x.parent = cloneOf.id; x.doc = copyValue(cloneOf.doc); x.sources = copyValue(cloneOf.sources); x.topic = cloneOf.topic }
    db.works.unshift(x)
    if (noe.connected) noe.mark(x)
    openWork(x, !title)
    if (noe.connected) { dirty(); if (!await save() || x.herror) return false; await noe.refresh() }
    if (text || clips.length) setTimeout(() => signal('compose-request', { text, clips, workId: x.id }), 75)
    return true
  },
  get db() { return db },
  get current() { return current },
  get corpus() { return corpus },
  get quotes() { return corpus },
  get studio() { return studio },
  openWork, create, copy, workMenu, flush,
  gallery() {
    if (!noe.connected || !noe.space?.id) return db.works.filter(x => x.status !== 'trash')
    const visible = noe.rows.filter(w => w.rel !== 'AGENTS.md' && w.rel !== 'NOEFLARE.md').map(w => {
      const x = noe.find(noe.space.id, w.id)
      if (x && (x.hpending || x.herror || x.hlink?.version === w.version)) {
        if (x.status === 'trash' || x.status === 'archived') {
          x.status = w.status === 'final' ? 'final' : 'draft'
        }
        return x
      }
      return {
        id: 'remote:' + w.id,
        kind: w.kind === 'script' ? 'script' : 'article',
        status: w.status === 'final' ? 'final' : 'draft',
        topic: w.topic || '',
        folder: w.folder || '',
        title: w.title || '未命名',
        updatedAt: w.mtimeMs || Date.now(),
        remote: true,
        hlink: { spaceId: noe.space.id, id: w.id },
        doc: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: w.excerpt || ' ' }] }] }
      }
    })
    return [
      ...visible,
      ...db.works.filter(x => x.hspace === noe.space.id && x.status !== 'trash' && (!x.hlink || (x.herror && !noe.rows.some(w => w.id === x.hlink.id))))
    ]
  },
  async assignTopic(x, topic) {
    if (!await flush()) return false
    const item = x.remote
      ? noe.localDoc(await noe.call('work.read', { workId: x.hlink.id }))
      : x.doc ? db.works.find(w => w.id === x.id) : byId(x.id)
    if (!item) return false
    if (!x.doc) return updateCorpusItem({ ...item, topic })
    item.topic = topic
    mark(item)
    dirty()
    return await save()
  },
  setForm(q, form) { return updateCorpusItem({ ...q, form }) },
  startWith(q) {
    return this.draft({ title: '', kind: 'article', text: '围绕这条语料帮我拟一份提纲。', clips: [q] })
  },
  addMaterial(q) {
    signal('switch-to-editor', { openCorpus: true })
    requestAnimationFrame(() => studio.insert(q))
  },
  toChat(q) {
    signal('ensure-chat-open')
    signal('attach', q)
  },
  async add(text, note, meta = {}) {
    if (noe.connected) {
      try {
        const added = await noe.request('corpus.add', { text, note, ...meta })
        if (added?.id && !corpus.some(c => c.id === added.id)) {
          corpus = [added, ...corpus]
          usage(usedIds)
          notify()
          window.dispatchEvent(new Event('nf-ignite'))
          return true
        }
        return false
      } catch {}
    }
    return call('storeSuggestion', { text, note, ...meta })
  }
}

const splash = !location.search.includes('nosplash=1')
  ? mountLaunchSplash(document.body, getSplashPrefs())
  : (document.documentElement.classList.remove('nf-booting'), null)
window.__replayNoefLareSplash = opts => mountLaunchSplash(document.body, {
  ...getSplashPrefs(),
  ...(opts && typeof opts === 'object' ? opts : {}),
  previewMs: 1850
})

boot().catch(e => {
  splash?.close()
  fatal = true
  $('#fatal').textContent = '无法启动本地工作台，原文件安全保留。\n' + (e?.message || String(e))
  $('#fatal').hidden = false
  console.error(e)
})
