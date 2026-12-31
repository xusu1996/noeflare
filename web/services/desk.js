import { createStudio, used, blank } from '../editor.js'
import { plainText, fromMarkdown } from '../markdown.js'
import { $, el, action, dialog, toast, report, openMenu, run } from '../ui.js'
import { fmtShortcut } from '../platform.js'
import { syncAppThemeCache } from '../splash-themes.js'
import { normalizeCorpusTags, getCorpusTags } from '../corpus-utils.js'
import { getWorkMenuItems, getExporters, getEditorTools } from '../workbench/registry.js'
import {
  notifyWorkbench,
  getCurrentWork,
  setCurrentWork,
  getWorks,
  setWorks,
  getCorpus,
  setCorpus,
  getUsedCorpusIds,
  setUsedCorpusIds,
} from '../workbench/store.js'

// Late-bound Hearth bridge breaks the circular dependency between desk.js and hearth.js.
// main.js injects the real `noe` instance at startup before any kernel interaction runs.
let noe = {
  connected: false,
  failure: '',
  space: null,
  spaces: [],
  rows: [],
  allWorks: [],
  allMaterials: [],
  folders: [],
  settings: { speakingRate: 240 },
}

export function bindHearthBridge(bridge) {
  if (bridge) noe = bridge
}

const bridge = typeof window !== 'undefined' ? window.webkit?.messageHandlers?.noeflare : null
const native = !!bridge
const call = async (op, data = {}) => {
  if (!native) throw Error('请在 Susie 桌面应用中运行。')
  const result = await bridge.postMessage({ ...data, op })
  if (op === 'load') return JSON.parse(JSON.stringify(result))
  return result
}

const signal = (name, detail) => window.dispatchEvent(new CustomEvent(name, { detail }))
const notify = () => notifyWorkbench()
const uid = () => crypto.randomUUID()
const copyValue = value => JSON.parse(JSON.stringify(value))
const kinds = { article: '文章', image_text: '图文', video: '视频', short_post: '短文', script: '口播脚本', note: '文章' }
const WORK_KINDS = new Set(['article', 'image_text', 'video', 'short_post', 'script', 'note'])
const normalizeWorkKind = k => WORK_KINDS.has(k) ? k : 'article'

let studio, deskMeta = { schema: 1, active: '' }, db, revision = 0, saved = 0, metaDirty = false, task = null, delay
let corpusDrawerApi = null
let updateState = null
const META_KEYS = new Set(['schema', 'active', 'theme', 'typography', 'bio', 'defaultSpace', 'lastSpace', 'hearthSetup'])

function makeDbProxy() {
  return new Proxy({}, {
    get(_, prop) {
      if (prop === 'works') return getWorks()
      return deskMeta[prop]
    },
    set(_, prop, value) {
      if (prop === 'works') {
        setWorks(value, true)
        return true
      }
      if (deskMeta[prop] !== value) {
        deskMeta[prop] = value
        if (META_KEYS.has(String(prop))) metaDirty = true
      }
      return true
    },
    has(_, prop) {
      return prop === 'works' || prop in deskMeta
    },
    ownKeys() {
      return [...new Set([...Object.keys(deskMeta), 'works'])]
    },
    getOwnPropertyDescriptor(_, prop) {
      if (prop === 'works' || prop in deskMeta) {
        return { enumerable: true, configurable: true, writable: true, value: prop === 'works' ? getWorks() : deskMeta[prop] }
      }
      return undefined
    }
  })
}
db = makeDbProxy()
let prefs = { startup: 'split', icon: 'core', displayName: '本地用户', engine: 'magpie' }
let appInfo = {
  channel: 'test',
  appId: 'com.xusulabs.noeflaretest',
  appName: 'noeflaretest',
  displayName: 'noeflaretest 0.98',
  brandLabel: 'noeflaretest',
  badge: '0.98',
  version: '0.98.0',
  shortVersion: '0.98',
  dataDir: '',
  hasReleaseCorpus: false
}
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
  const cur = getCurrentWork()
  if (!tracked() || !studio || studio.editor.isDestroyed || !$('#raw').hidden) return
  const { from } = studio.editor.state.selection
  const top = Math.round($('#canvas').scrollTop)
  if (!cur.position && from === 1 && !top) return
  if (cur.position?.from !== from || cur.position?.top !== top) {
    cur.position = { from, top }
    dirty()
  }
}
function restoreCursor(work, last) {
  if (!last || !studio?.editor) return
  const from = Math.max(1, Math.min(last.from || 1, studio.editor.state.doc.content.size - 1))
  studio.editor.commands.setTextSelection({ from, to: Math.max(from, Math.min(last.to || from, studio.editor.state.doc.content.size - 1)) })
  requestAnimationFrame(() => { if (getCurrentWork() === work) $('#canvas').scrollTop = last.scroll ?? last.top ?? 0 })
}

const byId = id => getCorpus().find(x => x.id === id)
const lookup = (id, d = getCurrentWork()) => d.sources?.[id] || byId(id)
const resolveCorpus = d => [...used(d.doc)].map(id => lookup(id, d)).filter(Boolean)
const name = d => d?.title?.trim() || '未命名' + (kinds[d?.kind] || '稿件')
const recent = () => [...db.works].sort((a, b) => b.updatedAt - a.updatedAt)
const writable = d => d && ['draft', 'final', 'published'].includes(d.status)
const empty = (kind = 'article') => ({ id: uid(), title: '', kind, status: 'draft', updatedAt: Date.now(), doc: blank(), sources: {}, versions: [] })
const tracked = () => db.works.includes(getCurrentWork())
const mark = x => noe.connected ? noe.mark(x) : undefined

function status() {
  const cur = getCurrentWork()
  if (cur.unmaterialized) { storeStatus('输入后自动保存'); $('#saved').title = '输入文字或让 Susie 写作时会自动保存为本地文件'; return }
  if (cur.herror) { storeStatus('待同步', true); $('#saved').title = cur.herror + ' 点击处理'; return }
  if (cur.hpending) { storeStatus('同步中'); return }
  if (cur.hlink) { storeStatus('已保存'); $('#saved').title = cur.hlink.rel; return }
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

async function saveDeskMeta() {
  if (!native) return true
  const payload = { ...deskMeta, schema: 1, works: [] }
  await call('save', { db: payload })
  metaDirty = false
  return true
}

async function save() {
  if (task) return task
  if (fatal || (saved === revision && !metaDirty)) return !fatal
  task = (async () => {
    try {
      while (revision > saved || metaDirty) {
        const n = revision
        if (native) {
          if (noe.connected) {
            // Single source of truth: Hearth writes directly to local workspace .md files.
            // Only lightweight UI metadata (theme, typography, bio, lastSpace) is saved to drafts.json.
            if (metaDirty) await saveDeskMeta()
            if (await noe.sync()) revision++
          } else {
            // Emergency offline fallback: keep local draft payload safe if Hearth failed to connect.
            await call('save', { db: { ...deskMeta, schema: 1, works: getWorks() } })
            metaDirty = false
          }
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
    const ok = corpusDrawerApi ? await corpusDrawerApi.flush() : true
    return (await save()) && ok
  } catch (e) { report(e); return false }
}

function usage(ids) {
  setUsedCorpusIds(ids)
}

function changed(ids) {
  const cur = getCurrentWork()
  const hasRealContent = !!(cur.title?.trim() || plainText(cur.doc).trim() || ids?.size)
  if (cur.unmaterialized) {
    if (!hasRealContent) {
      usage(ids)
      return
    }
    delete cur.unmaterialized
    blankDrafts.delete(cur.id)
  }
  if (!tracked()) db.works.unshift(cur)
  mark(cur)
  cur.updatedAt = Date.now()
  db.active = cur.id
  for (const id of ids) if (!cur.sources[id] && byId(id)) cur.sources[id] = copyValue(byId(id))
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
  const cur = getCurrentWork()
  if (cur === d && JSON.stringify(studio.editor.getJSON()) === JSON.stringify(d.doc) && $('#title').value === d.title) {
    d.openedAt = Date.now(); restoreCursor(d, d.position); notify(); return
  }
  studio.source(false)
  if (cur && tracked()) {
    rememberCursor()
    const { from, to } = studio.editor.state.selection
    caretByWork.set(cur.id, { from, to, scroll: $('#canvas').scrollTop, doc: cur.doc })
  }
  setCurrentWork(d, true)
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

const blankDrafts = new Map()
function openBlankDraft(kind = 'article', spaceId = noe.space?.id, folder = '') {
  const d = empty(kind)
  d.unmaterialized = true
  d.hspace = spaceId || noe.space?.id || ''
  d.folder = folder || ''
  blankDrafts.set(d.id, d)
  openBound(d, true)
  return d
}

function discardDraft(localId) {
  const rawId = String(localId || '').replace(/^local:/, '')
  blankDrafts.delete(rawId)
  const idx = db.works.findIndex(w => w.id === rawId && w.unmaterialized)
  if (idx >= 0) db.works.splice(idx, 1)
  const cur = getCurrentWork()
  if (cur?.id === rawId && cur?.unmaterialized) {
    setCurrentWork(recent().find(w => w.status !== 'trash' && (!noe.connected || w.hspace === noe.space?.id)) || empty(), true)
    studio?.load()
  }
}

function create(kind, source) {
  if (noe.connected) {
    if (!source) return openBlankDraft(kind, noe.space?.id, '')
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
    if (corpusDrawerApi && !await corpusDrawerApi.flush()) return
    await call('export', { ids: values.map(q => q.id) })
    toast('已导出语料 Markdown')
  } catch (e) { report(e) }
}

const isCorpusCited = id =>
  db.works.some(x => used(x.doc).has(id) || x.versions?.some(v => v.doc && used(v.doc).has(id)))

async function updateCorpusItem(q) {
  try {
    if (!byId(q.id)) throw Error('未找到这条语料。')
    const payload = { ...q }
    const hasTags = Object.prototype.hasOwnProperty.call(q, 'tags') && q.tags !== undefined
    const hasTopic = Object.prototype.hasOwnProperty.call(q, 'topic') && q.topic !== undefined
    if (hasTags) {
      const nextTags = normalizeCorpusTags(q.tags)
      payload.tags = nextTags
      payload.topic = nextTags[0] || ''
    } else if (hasTopic) {
      const nextTags = normalizeCorpusTags(q.topic)
      payload.tags = nextTags
      payload.topic = nextTags[0] || ''
    }
    let value
    if (noe.connected) {
      value = await noe.request('corpus.update', { ...payload, ref: payload.id })
    } else {
      value = await call('update', payload)
    }
    setCorpus(getCorpus().map(old => old.id === q.id ? value : old))
    let touch = false
    for (const d of db.works) if (d.sources[q.id] && d.status === 'draft') {
      d.sources[q.id] = copyValue(value); touch = true
    }
    if (touch) dirty()
    usage(getUsedCorpusIds())
    return true
  } catch (e) { report(e); return false }
}

async function removeCorpusItem(q) {
  try {
    if (!await save()) return false
    if (isCorpusCited(q.id)) {
      toast('该语料仍被稿件或历史版本引用，请保留原始出处。'); return false
    }
    if (noe.connected) {
      await noe.request('corpus.remove', { ref: q.id })
    } else {
      await call('remove', { id: q.id })
    }
    setCorpus(getCorpus().filter(old => old.id !== q.id))
    usage(getUsedCorpusIds())
    return true
  } catch (e) { report(e); return false }
}

async function batchRemoveCorpus(ids) {
  try {
    if (!await save()) return { removed: 0, skippedCited: 0 }
    const uniqueIds = [...new Set((ids || []).filter(Boolean))]
    if (!uniqueIds.length) return { removed: 0, skippedCited: 0 }
    const deletableIds = []
    let skippedCited = 0
    for (const id of uniqueIds) {
      if (isCorpusCited(id)) skippedCited++
      else deletableIds.push(id)
    }
    if (!deletableIds.length) return { removed: 0, skippedCited }
    let removedIds = new Set()
    let removed = 0
    if (noe.connected) {
      const res = await noe.request('corpus.batchRemove', { ids: deletableIds })
      const list = Array.isArray(res?.removedIds) ? res.removedIds : deletableIds
      removedIds = new Set(list)
      removed = typeof res?.removed === 'number' ? res.removed : removedIds.size
    } else {
      for (const id of deletableIds) {
        await call('remove', { id })
        removedIds.add(id)
      }
      removed = removedIds.size
    }
    setCorpus(getCorpus().filter(old => !removedIds.has(old.id)))
    usage(getUsedCorpusIds())
    return { removed, skippedCited }
  } catch (e) {
    report(e)
    return { removed: 0, skippedCited: 0 }
  }
}

async function batchTagCorpus(ids, { addTags = [], removeTags = [] } = {}) {
  try {
    const uniqueIds = [...new Set((ids || []).filter(Boolean))]
    const normAdd = normalizeCorpusTags(addTags)
    const normRemove = normalizeCorpusTags(removeTags)
    if (!uniqueIds.length || (!normAdd.length && !normRemove.length)) {
      return { updated: 0, items: [] }
    }
    let items = []
    let updated = 0
    if (noe.connected) {
      const res = await noe.request('corpus.batchTag', { ids: uniqueIds, addTags: normAdd, removeTags: normRemove })
      items = Array.isArray(res?.items) ? res.items : []
      updated = typeof res?.updated === 'number' ? res.updated : items.length
    } else {
      const removeSet = new Set(normRemove)
      const byIdMap = new Map(getCorpus().map(item => [item.id, item]))
      for (const id of uniqueIds) {
        const old = byIdMap.get(id)
        if (!old) continue
        const nextTags = normalizeCorpusTags([
          ...getCorpusTags(old).filter(t => !removeSet.has(t)),
          ...normAdd,
        ])
        const next = await call('update', { ...old, tags: nextTags, topic: nextTags[0] || '' })
        items.push(next)
      }
      updated = items.length
    }
    if (items.length) {
      const patchMap = new Map(items.map(it => [it.id, it]))
      setCorpus(getCorpus().map(old => patchMap.get(old.id) || old))
      let touch = false
      for (const d of db.works) {
        if (d.status !== 'draft') continue
        for (const [id, val] of patchMap) {
          if (d.sources[id]) { d.sources[id] = copyValue(val); touch = true }
        }
      }
      if (touch) dirty()
      usage(getUsedCorpusIds())
    }
    return { updated, items }
  } catch (e) {
    report(e)
    return { updated: 0, items: [] }
  }
}

async function batchMoveWorks(spaceId, workIds, folder) {
  const uniqueIds = [...new Set((workIds || []).filter(Boolean))]
  if (!uniqueIds.length) return { moved: 0, failed: [] }
  if (!noe.connected || !spaceId) {
    return { moved: 0, failed: uniqueIds.map(workId => ({ workId, error: '未连接到工作区' })) }
  }
  try {
    const res = await noe.request('work.batchMove', { spaceId, workIds: uniqueIds, folder: String(folder || '').trim() })
    await noe.refresh?.()
    return {
      moved: typeof res?.moved === 'number' ? res.moved : 0,
      failed: Array.isArray(res?.failed) ? res.failed : [],
    }
  } catch (e) {
    report(e)
    return { moved: 0, failed: uniqueIds.map(workId => ({ workId, error: e?.message || String(e) })) }
  }
}

async function batchDeleteWorks(worksList) {
  const items = Array.isArray(worksList) ? worksList.filter(Boolean) : []
  if (!items.length) return { deleted: 0, failed: [] }
  const failed = []
  const deletedLocalIds = new Set()
  const deletedWorkIds = new Set()
  const deletedEvents = []
  const groups = new Map()
  let deleted = 0

  for (const x of items) {
    if (x.unmaterialized) {
      discardDraft(x.id)
      deletedEvents.push({ workId: '', localId: x.id })
      deleted++
      continue
    }
    const spaceId = x.hlink?.spaceId || x.spaceId || x.hspace || noe.space?.id || ''
    const workId = x.hlink?.id || (x.remote ? '' : x.id)
    const localId = x.id
    let rel = x.hlink?.rel || x.rel || ''
    if (!rel && noe.connected && spaceId && workId && !String(workId).startsWith('local:')) {
      const w = await noe.request('work.read', { spaceId, workId }).catch(() => null)
      rel = w?.rel || ''
    }
    const spacePath = x.spacePath || noe.spaces.find(s => s.id === spaceId)?.path || noe.space?.path || ''
    const needsTrash = !!(spacePath && rel)
    if (needsTrash) {
      try {
        await call('trashLocalFile', { absPath: spacePath + '/' + rel })
      } catch (err) {
        failed.push({ workId: workId || localId, error: err?.message || '移入系统废纸篓失败' })
        continue
      }
    }
    if (!noe.connected || !spaceId || !workId || String(workId).startsWith('local:')) {
      if (localId) deletedLocalIds.add(localId)
      if (workId) deletedWorkIds.add(workId)
      deletedEvents.push({ workId: String(workId).startsWith('local:') ? '' : workId, localId })
      deleted++
      continue
    }
    const key = `${spaceId}::${needsTrash ? '1' : '0'}`
    if (!groups.has(key)) groups.set(key, { spaceId, expectAlreadyTrashed: needsTrash, entries: [] })
    groups.get(key).entries.push({ workId, localId })
  }

  for (const group of groups.values()) {
    const groupIds = group.entries.map(e => e.workId)
    try {
      const res = await noe.request('work.batchDelete', {
        spaceId: group.spaceId,
        workIds: groupIds,
        expectAlreadyTrashed: group.expectAlreadyTrashed,
      })
      const groupFailed = Array.isArray(res?.failed) ? res.failed : []
      const failedIds = new Set(groupFailed.map(f => f?.workId).filter(Boolean))
      failed.push(...groupFailed)
      for (const entry of group.entries) {
        if (failedIds.has(entry.workId)) continue
        if (entry.localId) deletedLocalIds.add(entry.localId)
        if (entry.workId) deletedWorkIds.add(entry.workId)
        deletedEvents.push(entry)
      }
      deleted += typeof res?.deleted === 'number'
        ? res.deleted
        : group.entries.filter(e => !failedIds.has(e.workId)).length
    } catch (err) {
      const msg = err?.message || String(err)
      for (const entry of group.entries) {
        failed.push({ workId: entry.workId, error: msg })
      }
    }
  }

  if (deletedLocalIds.size || deletedWorkIds.size) {
    const remaining = db.works.filter(w => !deletedLocalIds.has(w.id) && !(w.hlink?.id && deletedWorkIds.has(w.hlink.id)))
    if (remaining.length !== db.works.length) {
      db.works.splice(0, db.works.length, ...remaining)
    }
    const cur = getCurrentWork()
    if (cur && (deletedLocalIds.has(cur.id) || (cur.hlink?.id && deletedWorkIds.has(cur.hlink.id)))) {
      setCurrentWork(recent().find(w => w.status !== 'trash' && (!noe.connected || w.hspace === noe.space?.id)) || empty(), true)
      db.active = tracked() ? getCurrentWork().id : ''
      studio?.load()
    }
    dirty(); await save(); notify()
  }

  for (const ev of deletedEvents) {
    window.dispatchEvent(new CustomEvent('article-deleted', { detail: ev }))
  }
  await noe.refresh?.()
  return { deleted, failed }
}

async function openOrigin(q) {
  if (/^https?:\/\//i.test(q.originUrl || '')) {
    signal('open-browser-tab', { url: q.originUrl, title: q.originTitle || '' })
    toast('已在顶部新开浏览器标签页打开出处')
    return
  }
  toast('这条本地语料没有附带网页链接，可在「校对」中补充。')
}

function newClip(mediaType) {
  const detail = ['text', 'image', 'video'].includes(mediaType) ? { mediaType } : undefined
  window.dispatchEvent(new CustomEvent('open-corpus-create', { detail }))
}

async function deleteWork(x) {
  if (!x) return false
  if (x.unmaterialized) {
    discardDraft(x.id)
    window.dispatchEvent(new CustomEvent('article-deleted', { detail: { workId: '', localId: x.id } }))
    return true
  }
  const label = name(x)
  if (!await dialog('删除文稿？', `确定删除《${label}》吗？文件将从工作区移除并移入系统废纸篓。`, '删除')) return false
  const workId = x.hlink?.id || (x.remote ? '' : x.id)
  const localId = x.id
  if (noe.connected && (x.hlink || x.remote)) {
    await noe.deleteWork(x)
  }
  const idx = db.works.findIndex(w => w.id === localId || (workId && w.hlink?.id === workId))
  const removed = idx >= 0 ? db.works.splice(idx, 1)[0] : null
  const cur = getCurrentWork()
  if (cur === x || (removed && cur === removed) || (workId && cur?.hlink?.id === workId)) {
    setCurrentWork(recent().find(w => w.status !== 'trash' && (!noe.connected || w.hspace === noe.space?.id)) || empty(), true)
    db.active = tracked() ? getCurrentWork().id : ''
    studio.load()
  }
  dirty(); await save(); notify()
  window.dispatchEvent(new CustomEvent('article-deleted', { detail: { workId, localId } }))
  toast('已删除文稿（可在系统废纸篓找回）')
  return true
}

function workMenu(d, anchor, extra = {}) {
  const ctx = { work: d, anchor, ...extra }
  const rows = getWorkMenuItems(ctx)
  openMenu(anchor, rows.length ? rows : ['暂无可用操作'], true)
}

function exportsMenu(anchor = $('#editOptions'), targetWork = getCurrentWork()) {
  studio?.flushRaw()
  const w = targetWork || current
  const rows = getExporters({ work: w, anchor })
  openMenu(anchor, rows.length ? rows : ['请先启用「多格式交付导出」插件'], true)
}

let themePreference = 'auto'
let systemThemeMql = null
let systemThemeBound = false

function resolveEffectiveTheme(pref) {
  if (pref === 'night') return 'night'
  if (pref === 'ink') return 'ink'
  const isDark = typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: dark)')?.matches
  return isDark ? 'night' : 'ink'
}

function applyResolvedTheme(pref) {
  const effective = resolveEffectiveTheme(pref)
  document.documentElement.dataset.theme = effective
  syncAppThemeCache(pref)
  call('theme', { mode: pref === 'auto' ? 'auto' : 'manual', night: effective === 'night' }).catch(() => {})
}

function theme(next = 'auto') {
  const normalized = next === 'ink' || next === 'night' || next === 'auto' ? next : 'auto'
  themePreference = normalized
  applyResolvedTheme(normalized)
  if (!systemThemeBound && typeof window !== 'undefined' && window.matchMedia) {
    systemThemeBound = true
    systemThemeMql = window.matchMedia('(prefers-color-scheme: dark)')
    const onSysChange = () => {
      if (themePreference === 'auto') applyResolvedTheme('auto')
    }
    if (typeof systemThemeMql.addEventListener === 'function') {
      systemThemeMql.addEventListener('change', onSysChange)
    } else if (typeof systemThemeMql.addListener === 'function') {
      systemThemeMql.addListener(onSysChange)
    }
  }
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
  action($('#saved'), () => {
    const cur = getCurrentWork()
    if (cur.unmaterialized) toast('输入文字或让 Susie 写作时会自动保存为本地文件')
    else if (cur.herror) noe.conflict(cur)
    else save()
  })
  action($('#editOptions'), () => {
    studio.flushRaw()
    const isMd = Boolean($('#md')?.classList.contains('on'))
    const quickEditRows = [
      ['撤销', () => studio.undo(), fmtShortcut('⌘Z')],
      ['重做', () => studio.redo(), fmtShortcut('⇧⌘Z')],
      [(isMd ? '✓ ' : '') + 'Markdown 源码视图', () => studio.source(!isMd), '</>'],
      null,
    ]
    const rows = getEditorTools({ work: getCurrentWork(), anchor: $('#editOptions') })
    openMenu($('#editOptions'), [...quickEditRows, ...(rows.length ? rows : ['暂无编辑工具'])], true)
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
    if (e.defaultPrevented || e.isComposing || !(e.metaKey || e.ctrlKey) || $('[data-nf-dialog-open="true"], dialog[open]')) return
    const key = e.key.toLowerCase()
    if (key === 's') {
      e.preventDefault()
      run(async () => {
        const cur = getCurrentWork()
        if (e.shiftKey) await noe.saveSnapshot(cur)
        else if (cur.unmaterialized) toast('尚未写入内容，无需落盘')
        else if (await flush()) toast(cur.herror || '已保存到本地')
      })
    }
    if (key === 'f') { e.preventDefault(); studio.find() }
    if (key === 'o') { e.preventDefault(); call('image') }
  })

  window.addEventListener('resize', () => studio?.resize())
  window.addEventListener('blur', flush)
  window.addEventListener('pagehide', () => { studio?.flushRaw(); save(); corpusDrawerApi?.flush() })
}

export async function loadInitialState() {
  const loaded = await call('load')
  const rawDb = loaded.db || { schema: 1, works: [] }
  const { works: loadedWorks = [], ...metaFields } = rawDb
  deskMeta = { schema: 1, active: '', ...metaFields }
  // Only keep legacy unlinked drafts in memory for one-time migration into Hearth works.
  const initialWorks = Array.isArray(loadedWorks) ? loadedWorks.filter(w => w && !w.hlink && !w.hspace) : []
  setWorks(initialWorks, true)
  db = makeDbProxy()
  setCorpus(loaded.corpus || loaded.quotes || [], true)
  prefs = { ...prefs, ...(loaded.prefs || {}) }
  if (loaded.appInfo) appInfo = { ...appInfo, ...loaded.appInfo }
  document.title = appInfo.displayName || 'Susie'
  if (db.theme) syncAppThemeCache(db.theme)
  layout = loaded.layout || {}

  if (!Array.isArray(loadedWorks) || rawDb.schema !== 1) throw Error('作品库版本不匹配。')
  for (const w of initialWorks) {
    w.versions ??= []
    w.sources ??= {}
    if (w.doc) normalizeDocMarks(w.doc)
    for (const v of w.versions) if (v?.doc) normalizeDocMarks(v.doc)
  }
  setCurrentWork(initialWorks.find(w => w.id === db.active && writable(w)) || recent().find(writable) || empty(), true)
  theme(db.theme || 'auto')
  return { prefs, db, appInfo }
}

export function initStudio() {
  studio = createStudio({
    current: () => getCurrentWork(),
    quotes: () => getCorpus(),
    lookup,
    changed,
    usage,
    pending,
    call,
    spaceRoot: () => noe.space?.path || '',
    inlineAI: payload => noe.request('agent.inline', { spaceId: noe.space?.id, ...payload }),
    onTitleBlur: () => { noe.syncTitleFileName(getCurrentWork()).catch(() => {}) },
    checkCites: w => noe.checkCites(w),
    stageName: () => '已保存',
    rate: () => noe.settings.speakingRate || 240,
    setRate: v => {
      const rate = Math.max(120, Math.min(420, Number(v) || 240))
      noe.settings.speakingRate = rate
      if (noe.connected) noe.request('settings.update', { speakingRate: rate }).catch(() => {})
    },
    connected: () => noe.connected
  })

  applyTypography()
  studio.load()
  bindEditorControls()
  notify()
}

export async function finishBoot() {
  // Connect Electron live corpus updates & app events
  if (window.noeflareElectron) {
    const onCorpusSync = items => {
      setCorpus(items, true)
      usage(getUsedCorpusIds())
      noe.loadCorpus?.().catch(() => {})
    }
    if (window.noeflareElectron.onCorpusUpdated) window.noeflareElectron.onCorpusUpdated(onCorpusSync)
    else if (window.noeflareElectron.onClipsUpdated) window.noeflareElectron.onClipsUpdated(onCorpusSync)

    window.noeflareElectron.onAppEvent(ev => {
      if (ev.type === 'toast' && ev.message) toast(ev.message)
      else if (ev.type === 'ignite') window.dispatchEvent(new Event('nf-ignite'))
      else if (ev.type === 'focus-search') signal('focus-corpus-search')
      else if (ev.type === 'open-settings') signal('open-settings', ev.tab || 'general')
      else if (ev.type === 'open-article-tab' && ev.workId) {
        signal('open-article-tab', { workId: ev.workId, spaceId: ev.spaceId || '', title: ev.title || '' })
      }
      else if (ev.type === 'artifact-open-file' && ev.localPath) {
        signal('open-artifact-tab', { localPath: ev.localPath, url: ev.url || '', title: ev.title || '' })
      }
      else if (ev.type === 'browser-open-url' && ev.url) {
        signal('open-browser-tab', { url: ev.url, title: ev.title || '' })
      }
      else if (ev.type === 'update-state') {
        const { type: _t, ...nextState } = ev
        updateState = nextState
        notify()
      }
    })
    call('updateState').then(st => {
      if (st && typeof st === 'object') {
        updateState = st
        notify()
      }
    }).catch(() => {})
  }

  // Boot Hearth (Cordis 4) kernel
  try {
    await noe.start()
  } catch (e) {
    console.error('Hearth start error:', e)
    noe.failure = e.message || String(e)
    toast('Hearth 内核初始化遇到问题，本地编辑仍可正常使用。')
  }

  const cur = getCurrentWork()
  restoreCursor(cur, cur.position)
  const appApi = {
    focusLibrarySearch: () => corpusDrawerApi?.focusSearch?.(),
    flush: () => { rememberCursor(); return flush() },
    settings: tab => signal('open-settings', tab || 'general'),
    corpus(items) { setCorpus(items, true); usage(getUsedCorpusIds()) },
    clips(items) { setCorpus(items, true); usage(getUsedCorpusIds()) }
  }
  window.noeflareApp = appApi
  await call('ready')
  document.body.dataset.ready = 'true'
  notify()
}

export function showFatal(e) {
  fatal = true
  const elFatal = $('#fatal')
  if (elFatal) {
    elFatal.textContent = '无法启动本地工作台，原文件安全保留。\n' + (e?.message || String(e))
    elFatal.hidden = false
  }
  console.error(e)
}

export async function assignKind(x, nextKind) {
  if (!x || !WORK_KINDS.has(nextKind)) return false
  const label = kinds[nextKind] || '文章'
  if (x.unmaterialized) {
    x.kind = nextKind
    if (x === getCurrentWork()) studio?.updateStats?.()
    notify()
    toast(`已设为「${label}」`)
    return true
  }
  const sid = x.hlink?.spaceId || x.spaceId || x.hspace || noe.space?.id
  const wid = x.hlink?.id || (x.remote ? '' : x.id)
  if (!x.remote) {
    const cur = getCurrentWork()
    const item = x === cur
      ? cur
      : (db.works.find(w => w.id === x.id || (wid && w.hlink?.id === wid)) || (sid && wid ? noe.find?.(sid, wid) : null))
    if (item) {
      if (item.kind === nextKind) return true
      item.kind = nextKind
      if (item.hlink) item.hlink.kind = nextKind
      if (item === cur) studio?.updateStats?.()
      mark(item)
      dirty()
      const ok = await save()
      if (ok && noe.connected) await noe.refresh?.()
      notify()
      if (ok) toast(`已设为「${label}」`)
      return ok
    }
  }
  if (!noe.connected || !sid || !wid) return false
  if (!await flush()) return false
  try {
    const remoteWork = await noe.call('work.read', { workId: wid }, sid)
    if (remoteWork?.kind === nextKind) return true
    const updated = await noe.call('work.write', {
      workId: wid,
      expectVersion: remoteWork.version,
      meta: { kind: nextKind },
    }, sid)
    x.kind = nextKind
    if (x.hlink) x.hlink.kind = nextKind
    const local = noe.find?.(sid, wid)
    if (local && !local.hpending && !local.herror) {
      noe.localDoc?.(updated)
      local.kind = nextKind
      if (local.hlink) local.hlink.kind = nextKind
    }
    const cur = getCurrentWork()
    if (cur?.hlink?.id === wid) {
      cur.kind = nextKind
      if (cur.hlink) cur.hlink.kind = nextKind
      studio?.updateStats?.()
    }
    await noe.refresh?.()
    notify()
    toast(`已设为「${label}」`)
    return true
  } catch (e) {
    report(e)
    return false
  }
}

export const desk = {
  get prefs() { return prefs },
  get appInfo() { return appInfo },
  get hasWork() { return tracked() && writable(getCurrentWork()) },
  get folders() { return noe.connected ? noe.folders : [] },
  get usedIds() { return getUsedCorpusIds() },
  get corpusDrawerApi() { return corpusDrawerApi },
  set corpusDrawerApi(v) { corpusDrawerApi = v },
  onCorpusDrag(q) {
    draggingCorpus = q
    studio?.onDrag(q)
    const centerHost = $('#centerHost')
    if (!q && centerHost) centerHost.style.outline = ''
  },
  locateCorpusDrop(event, commit = false) {
    const centerHost = $('#centerHost')
    const hit = document.elementFromPoint(event.clientX, event.clientY)
    const chatVisible = centerHost && centerHost.offsetParent !== null && getComputedStyle(centerHost).display !== 'none'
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
    if (centerHost) centerHost.style.outline = ''
    studio?.locate(event, commit)
  },
  revealCitation(id, mode) {
    if (mode === 'click') signal('workbench-reveal-citation')
    requestAnimationFrame(() => studio?.reveal(id, mode))
  },
  insertCorpus: insert,
  exportCorpus,
  removeCorpusItem,
  batchRemoveCorpus,
  batchTagCorpus,
  batchMoveWorks,
  batchDeleteWorks,
  name,
  resolveCorpus,
  recent: () => recent().filter(x => writable(x) && (!noe.connected || x.hspace === noe.space?.id) && x.hlink?.rel !== 'AGENTS.md' && x.hlink?.rel !== 'NOEFLARE.md'),
  text: x => plainText(x.doc),
  native, call, origin: openOrigin, newClip, remember, updateQuote: updateCorpusItem, updateCorpusItem, openBound,
  openBlankDraft, discardDraft,
  findDraft(id) {
    const raw = String(id || '').replace(/^local:/, '')
    const cached = blankDrafts.get(raw)
    if (cached && !cached.unmaterialized) blankDrafts.delete(raw)
    return (cached?.unmaterialized ? cached : null) || db.works.find(w => w.id === raw || w.hlink?.id === id || w.hlink?.id === raw) || null
  },
  deleteWork, notify, theme, applyTypography,
  get layout() { return layout },
  dirty() { const cur = getCurrentWork(); if (!tracked() && cur.sessions) { db.works.unshift(cur); db.active = cur.id; mark(cur) } dirty() },
  async addFolder(folder, spaceId = noe.space?.id) {
    if (noe.connected && spaceId) {
      await noe.call('space.mkdir', { folder }, spaceId)
      await noe.refresh()
      return true
    }
    return false
  },
  async draft({ title = '', folder = '', kind = 'article', text = '', clips = [], body = '', cloneOf } = {}) {
    if (!await flush()) return false
    const x = empty(kind)
    Object.assign(x, { title, folder })
    if (body) { x.doc = fromMarkdown(body); studio.editor.schema.nodeFromJSON(x.doc).check() }
    if (cloneOf) {
      x.parent = cloneOf.id
      x.doc = copyValue(cloneOf.doc)
      x.sources = copyValue(cloneOf.sources)
      x.topic = cloneOf.topic
      x.hspace = cloneOf.hlink?.spaceId || cloneOf.hspace || 'workbench:default'
    }
    db.works.unshift(x)
    if (noe.connected) noe.mark(x)
    openWork(x, !title)
    if (noe.connected) { dirty(); if (!await save() || x.herror) return false; await noe.refresh() }
    signal('article-opened', {
      workId: x.hlink?.id || ('local:' + x.id),
      title: x.title || '未命名文稿',
      spaceId: x.hlink?.spaceId || x.hspace || 'workbench:default',
    })
    if (text || clips.length) setTimeout(() => signal('compose-request', { text, clips, workId: x.id, seed: true }), 75)
    return true
  },
  get db() { return db },
  get current() { return getCurrentWork() },
  get corpus() { return getCorpus() },
  get quotes() { return getCorpus() },
  get studio() { return studio },
  get updateState() { return updateState },
  async checkUpdate(force = true) {
    if (!native) return null
    const st = await call('updateCheck', { force })
    if (st && typeof st === 'object') {
      updateState = st
      notify()
    }
    return st
  },
  async downloadUpdate() {
    if (!native) return null
    const st = await call('updateDownload')
    if (st && typeof st === 'object') {
      updateState = st
      notify()
    }
    return st
  },
  async installUpdate() {
    if (!native) return null
    const st = await call('updateInstall')
    if (st && typeof st === 'object') {
      updateState = st
      notify()
    }
    return st
  },
  openUpdateRelease() {
    if (!native) return false
    return call('updateOpenRelease')
  },
  openWork, create, copy, workMenu, openWorkMenu: workMenu, exportsMenu, openExportsMenu: exportsMenu, flush,
  gallery() {
    if (!noe.connected) return db.works.filter(x => x.status !== 'trash' && !x.unmaterialized)
    const sourceRows = noe.allWorks?.length
      ? noe.allWorks
      : noe.rows.filter(w => w.rel !== 'AGENTS.md' && w.rel !== 'NOEFLARE.md').map(w => ({
          ...w,
          spaceId: noe.space?.id || '',
          spaceName: noe.space?.name || '',
          spacePath: noe.space?.path || '',
        }))
    const visible = sourceRows.map(w => {
      const sid = w.spaceId || noe.space?.id || ''
      const sName = w.spaceName || noe.spaces.find(s => s.id === sid)?.name || ''
      const sPath = w.spacePath || noe.spaces.find(s => s.id === sid)?.path || ''
      const x = noe.find(sid, w.id)
      if (x && (x.hpending || x.herror || x.hlink?.version === w.version)) {
        return Object.assign(x, {
          spaceId: sid,
          spaceName: sName,
          spacePath: sPath,
          rel: w.rel,
          status: x.hpending ? x.status : (w.status === 'final' ? 'final' : 'draft'),
          excerpt: w.excerpt || x.excerpt || '',
          taskStage: w.taskStage || (w.status === 'final' ? 'done' : 'active'),
          hasPendingProposal: !!w.hasPendingProposal,
        })
      }
      return {
        id: `remote:${sid}:${w.id}`,
        kind: normalizeWorkKind(w.kind),
        status: w.status === 'final' ? 'final' : 'draft',
        taskStage: w.taskStage || (w.status === 'final' ? 'done' : 'active'),
        hasPendingProposal: !!w.hasPendingProposal,
        excerpt: w.excerpt || '',
        topic: w.topic || '',
        folder: w.folder || '',
        title: w.title || '未命名',
        updatedAt: w.mtimeMs || Date.now(),
        rel: w.rel || '',
        spaceId: sid,
        spaceName: sName,
        spacePath: sPath,
        remote: true,
        hlink: { spaceId: sid, id: w.id, rel: w.rel || '' },
        doc: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: w.excerpt || ' ' }] }] }
      }
    })
    const localPending = db.works.filter(x =>
      x.status !== 'trash' &&
      !x.unmaterialized &&
      x.hspace &&
      (!x.hlink || (x.herror && !sourceRows.some(w => w.id === x.hlink.id && (w.spaceId || noe.space?.id) === x.hspace)))
    ).map(x => {
      const sp = noe.spaces.find(s => s.id === x.hspace)
      return Object.assign(x, { spaceId: x.hspace, spaceName: sp?.name || '', spacePath: sp?.path || '' })
    })
    return [...visible, ...localPending]
  },
  async assignTopic(x, topic) {
    if (!await flush()) return false
    const sid = x.hlink?.spaceId || x.spaceId || noe.space?.id
    const item = x.remote
      ? noe.localDoc(await noe.call('work.read', { workId: x.hlink.id }, sid))
      : x.doc ? db.works.find(w => w.id === x.id) : byId(x.id)
    if (!item) return false
    if (!x.doc) return updateCorpusItem({ ...item, topic })
    item.topic = topic
    mark(item)
    dirty()
    return await save()
  },
  assignKind,
  setForm(q, form) { return updateCorpusItem({ ...q, form }) },
  addMaterial(q) {
    signal('switch-to-editor', { openCorpus: false })
    requestAnimationFrame(() => studio.insert(q))
  },
  toChat(q) {
    signal('ensure-chat-open')
    requestAnimationFrame(() => setTimeout(() => signal('attach', q), 0))
  },
  async add(text, note, meta = {}) {
    const payload = {
      text: text ?? '',
      note: note ?? '',
      ...meta,
      ...(meta.mediaType !== undefined ? { mediaType: meta.mediaType } : {}),
      ...(meta.media !== undefined ? { media: meta.media } : {}),
    }
    if (noe.connected) {
      try {
        const added = await noe.request('corpus.add', payload)
        if (added?.id && !getCorpus().some(c => c.id === added.id)) {
          setCorpus([added, ...getCorpus()], true)
          usage(getUsedCorpusIds())
          window.dispatchEvent(new Event('nf-ignite'))
          return true
        }
        return false
      } catch {}
    }
    return call('storeSuggestion', payload)
  }
}
