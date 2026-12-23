import { connectHearth } from '../hearth/dist/hearth-web.js'
import { fromMarkdown, toMarkdown, plainText } from './markdown.js'
import { used, blank } from './editor.js'
import { report, toast, dialog, openMenu } from './ui.js'
import { desk as d } from './main.js'

let client, info, refreshTimer, selectionEpoch = 0, requestEpoch = 0
const emit = (name = 'workspace', detail) => window.dispatchEvent(new CustomEvent(name, { detail }))
const clone = o => JSON.parse(JSON.stringify(o))
const workCache = new WeakMap()
const tags = new Map(), fuels = new Map(), locked = new Set()
const errText = e => e?.message || String(e)
const find = (spaceId, id) => d.db.works.find(x => x.hlink?.spaceId === spaceId && x.hlink.id === id)
const safeName = s => String(s || '').replace(/\s+/g, ' ').trim() || '未命名'
const active = x => !['archived', 'trash'].includes(x.status)
const isOld = x => !x.hlink && !x.hspace
const selectionDoc = () => d.studio.editor.state.doc

const bounded = (promise, ms = 30000) => new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(Error('Hearth 响应超时，请稍后重试')), ms)
  promise.then(resolve, reject).finally(() => clearTimeout(timer))
})

async function request(method, params = {}) {
  if (!client) throw Error('Hearth 未连接')
  await bounded(client.ready, 12000)
  return bounded(client.request(method, params), method === 'agent.micro' ? 660000 : 60000)
}

const call = (method, params = {}, spaceId = noe.space?.id) => request(method, { ...params, spaceId })
const on = (name, handler) => client?.on(name, handler) || (() => {})

async function list(method, params = {}) {
  let items = [], data
  do {
    data = await request(method, { ...params, offset: items.length, limit: 500 })
    items.push(...data.items)
  } while (data.items.length && items.length < data.total)
  return items
}

async function loadFuel() {
  for (const q of await list('fuel.list')) {
    tags.set(q.id.toLowerCase(), q.qid)
    fuels.set(q.qid, q)
  }
}

function ref(id) {
  return tags.get(id.toLowerCase()) || 'q-' + id.replace(/-/g, '').slice(0, 8).toLowerCase()
}

export function manuscript(x) {
  const doc = clone(x.doc)
  function walk(n) {
    if (!n.content) return
    const kids = []
    for (let i = 0; i < n.content.length; i++) {
      const node = n.content[i], qid = a => a?.marks?.find(m => m.type === 'shijuMark')?.attrs?.qid
      const id = qid(node)
      if (!id) { walk(node); kids.push(node); continue }
      const span = [node]
      while (qid(n.content[i + 1]) === id || (n.content[i + 1]?.type === 'hardBreak' && qid(n.content[i + 2]) === id)) {
        span.push(n.content[++i])
      }
      const text = span.map(s => s.text || '\n').join('')
      const quoted = /^[「“"『][\s\S]+[」”"』]$/.test(text)
      if (!quoted) kids.push({ type: 'text', text: '「' })
      kids.push(...span, { type: 'text', text: (quoted ? '' : '」') + '[@' + ref(id) + ']' })
    }
    n.content = kids
  }
  walk(doc)
  const body = toMarkdown(doc).replace(/\\\[@(q-[0-9a-f]{4,32})\\\]/gi, '[@$1]')
  return (x.noHeading && x.originalTitle === x.title ? '' : '# ' + safeName(x.title) + '\n\n') + body.trimEnd() + '\n'
}

function fromWork(w, x) {
  let raw = w.body.replace(/\r\n/g, '\n'), title = w.title
  const heading = raw.match(/^\s*#\s+([^\n]+)(?:\n+|$)/)
  if (heading) { title = heading[1].trim(); raw = raw.slice(heading[0].length) }
  if (x.hlink?.version === w.version && x.doc) return
  const sources = { ...x.sources }
  let doc = fromMarkdown(raw)
  const token = /([「“"『])([^」”"』\n]+)([」”"』])\s*\[@(q-[a-f0-9]{4,32})\]/gi
  function walk(n) {
    if (!n.content || n.type === 'codeBlock') return
    n.content = n.content.flatMap(t => {
      if (t.type !== 'text') { walk(t); return [t] }
      if (t.marks?.some(m => m.type === 'code')) return [t]
      const parts = []; let i = 0
      for (const m of t.text.matchAll(token)) {
        const q = fuels.get(m[4]) || Object.values(sources).find(s => ref(s.id) === m[4])
        if (!q) continue
        sources[q.id] = d.quotes.find(c => c.id === q.id) || q
        if (m.index > i) parts.push({ ...t, text: t.text.slice(i, m.index) })
        parts.push({ ...t, text: m[2], marks: [...(t.marks || []), { type: 'shijuMark', attrs: { qid: q.id } }] })
        i = m.index + m[0].length
      }
      if (i < t.text.length) parts.push({ ...t, text: t.text.slice(i) })
      return parts
    })
  }
  walk(doc)
  if (!doc.content?.length) doc = blank()
  d.studio.editor.schema.nodeFromJSON(doc).check()
  Object.assign(x, {
    title, originalTitle: title, noHeading: !heading, doc, sources,
    kind: w.kind === 'script' ? 'script' : 'article',
    folder: w.folder,
    status: w.status === 'archived' ? 'archived' : w.status === 'final' ? 'final' : 'draft',
    topic: w.topic || '',
    updatedAt: w.mtimeMs || Date.now()
  })
}

function link(x, w) {
  const { spaceId, id, version, rel, kind } = w
  x.hlink = { spaceId, id, version, rel, kind }
  x.hspace = spaceId; x.folder = w.folder
  workCache.set(x, w)
  if (noe.space?.id === spaceId) {
    const row = noe.rows.find(y => y.id === id)
    if (row) Object.assign(row, { title: x.title, rel: w.rel, fileName: w.fileName, folder: w.folder, status: w.status, version: w.version, excerpt: plainText(x.doc).slice(0, 240) })
  }
}

function localDoc(w) {
  const x = find(w.spaceId, w.id) || { id: crypto.randomUUID(), versions: [], sources: {} }
  if (x.hpending || x.herror) return x
  fromWork(w, x); link(x, w)
  if (!d.db.works.includes(x)) d.db.works.push(x)
  return x
}

async function syncOne(x) {
  if (!x.hpending || x.herror || locked.has(x.id)) return false
  const n = x.hpending, spaceId = x.hspace || x.hlink?.spaceId || noe.home.id
  locked.add(x.id)
  try {
    const visible = active(x), status = !visible ? 'archived' : x.status === 'draft' ? 'draft' : 'final'
    const previous = x.hlink
    if (used(x.doc).size) await loadFuel()
    const body = manuscript(x), title = safeName(x.title)
    const meta = { status, kind: previous?.kind === 'note' ? 'note' : x.kind }
    if (x.topic) meta.topic = x.topic
    let w
    if (!previous) {
      w = await call('work.create', { title, body, kind: x.kind, folder: x.folder || '', topic: x.topic || '', addToDesk: status === 'draft' }, spaceId)
      link(x, w)
      if (w.status !== status) w = await call('work.write', { workId: w.id, expectVersion: w.version, meta }, spaceId)
    } else {
      const current = workCache.get(x)
      const patch = current && meta.kind === current.kind && meta.status === current.status && !meta.topic ? {} : { meta }
      w = await call('work.write', { workId: previous.id, body, expectVersion: previous.version, ...patch }, spaceId)
    }
    link(x, w)
    if (x.hpending === n) delete x.hpending
    if (status !== 'draft') await call('desk.remove', { workId: w.id }, spaceId)
    later()
  } catch (e) {
    x.herror = e.code === 'E_CONFLICT' ? '文稿在其他地方改过，已保留两份内容。' : errText(e)
    toast('当前草稿已在本地保留。' + x.herror)
  } finally {
    locked.delete(x.id)
  }
  return true
}

async function sync() {
  if (!noe.connected) return false
  let touched = false
  for (const x of d.db.works) if (x.hpending && !x.herror) touched = (await syncOne(x)) || touched
  return touched
}

function mark(x) {
  if (!noe.connected) return
  x.hspace ??= x.hlink?.spaceId || noe.space.id
  x.hpending = (x.hpending || 0) + 1
}

async function conflict(x) {
  if (!x.herror) return
  const choice = await dialog('同步待处理', x.herror + '\n\n另存为新稿会保留本地编辑，原文件将从磁盘重新读取。取消则保持现状。', '另存为新稿')
  if (!choice) return
  const old = x.hlink
  const w = await call('work.create', { title: safeName(x.title) + ' · 本地副本', body: manuscript({ ...x, title: safeName(x.title) + ' · 本地副本' }), kind: x.kind }, x.hspace)
  const copy = localDoc(w)
  copy.sources = clone(x.sources)
  if (old) {
    const remote = await call('work.read', { workId: old.id }, old.spaceId).catch(() => null)
    if (remote) {
      x.versions.unshift({ at: Date.now(), title: x.title, doc: x.doc, sources: clone(x.sources), label: '同步前' })
      delete x.hpending; delete x.herror; delete x.hlink
      fromWork(remote, x); link(x, remote)
    }
  } else { delete x.herror; delete x.hpending; x.status = 'archived' }
  d.dirty(); await openWork(w.id, w.spaceId)
}

function later() {
  clearTimeout(refreshTimer)
  refreshTimer = setTimeout(() => refresh().catch(report), 220)
}

async function refresh() {
  if (!noe.space) return
  const epoch = ++requestEpoch, spaceId = noe.space.id
  const [spaces, rows, folders, desk, ideas] = await Promise.all([
    request('space.list'),
    list('work.list', { spaceId }),
    call('space.folders'),
    call('desk.get'),
    call('session.list', { kind: 'exploration' })
  ])
  if (noe.space.id !== spaceId || epoch !== requestEpoch) return
  const space = spaces.find(s => s.id === spaceId) || noe.space
  Object.assign(noe, { spaces, space, rows, folders, desk, ideas: ideas.filter(x => x.kind === 'exploration') })
  emit()
}

async function refreshWork(id, spaceId = noe.space?.id, force = false) {
  const x = find(spaceId, id)
  if (!x || x !== d.current || locked.has(x.id) || spaceId !== noe.space?.id) return
  d.studio.flushRaw()
  if (x.hpending || x.herror) return
  const version = x.hlink.version
  const w = await call('work.read', { workId: id }, spaceId)
  if (x !== d.current || x.hpending || x.herror || x.hlink.version !== version || locked.has(x.id)) return
  if (w.version === version && !force) { link(x, w); return }
  if (w.version !== version) {
    const top = document.getElementById('canvas').scrollTop
    const pos = d.studio.editor.state.selection.from
    x.versions.unshift({ at: Date.now(), title: x.title, doc: x.doc, sources: clone(x.sources), label: '更新前' })
    fromWork(w, x); link(x, w); d.studio.load()
    const at = Math.min(pos, d.studio.editor.state.doc.content.size - 1)
    if (at > 0) d.studio.editor.commands.setTextSelection(at)
    document.getElementById('canvas').scrollTop = top
    d.dirty()
  }
  emit()
}

async function changeSpace(id) {
  const target = noe.spaces.find(s => s.id === id)
  if (!target || target.available === false) throw Error('空间目录目前不可用，请检查目录位置。')
  await request('space.open', { spaceId: id })
  noe.space = target; noe.idea = null; noe.rows = []; noe.folders = []; noe.ideas = []; noe.desk = { items: [], pinned: [] }
  d.db.lastSpace = id; d.dirty()
  await refresh()
}

async function openWork(id, spaceId = noe.space.id, focus = false) {
  const epoch = ++selectionEpoch
  if (!await d.flush()) return
  if (noe.space.id !== spaceId) await changeSpace(spaceId)
  const w = await call('work.read', { workId: id }, spaceId)
  if (epoch !== selectionEpoch || spaceId !== noe.space.id) return
  const x = localDoc(w)
  if (!active(x)) { toast('这份稿件已归档'); return }
  noe.idea = null
  d.openBound(x, focus)
  if (w.rel !== 'NOEFLARE.md' && w.status === 'draft') noe.desk = await call('desk.add', { workId: id }, spaceId)
  emit()
  return x
}

async function openSpace(id) {
  if (!await d.flush()) return
  await changeSpace(id)
  const row = [...noe.desk.pinned, ...noe.desk.items, ...noe.rows].find(x => x.rel !== 'NOEFLARE.md' && x.status !== 'archived')
  if (row) return openWork(row.id)
  emit()
}

async function mountSpace(create = false) {
  if (!await d.flush()) return
  const name = create ? await dialog('新建创作空间', '接下来选择存放这个空间的上级文件夹。', '选择位置', '') : undefined
  if (create && (!name?.trim() || /[\/\\:]/.test(name) || ['.', '..'].includes(name.trim()))) return
  const choice = await d.call('hearthPick', { create, ...(name ? { name: name.trim() } : {}) })
  if (!choice) return
  const s = await request('space.mount', choice)
  noe.spaces = await request('space.list')
  await openSpace(s.id)
}

async function createWork(title, body = '', kind = 'article', folder = '', parent) {
  const sid = noe.space.id
  if (!await d.flush() || sid !== noe.space.id) return
  const w = await call('work.create', { title: safeName(title), body: body || '', kind, folder, ...(parent ? { parent } : {}) }, sid)
  await refresh()
  return openWork(w.id, sid, !title)
}

async function openIdea(id) {
  if (!await d.flush()) return
  noe.idea = id
  emit()
}

async function newIdea(defaultTitle = '') {
  const title = defaultTitle || await dialog('新建空间构思', '不绑定单篇稿件，自由头脑风暴、聊选题、研究网页，随时一键生成文章草稿。', '新建', '新构思')
  if (!title?.trim()) return
  const h = await call('session.create', { kind: 'exploration', title: title.trim() })
  await refresh()
  return openIdea(h.id)
}

async function deskChange(method, workId, pinned) {
  noe.desk = await call('desk.' + method, { workId, ...(pinned !== undefined ? { pinned } : {}) })
  emit()
}

async function prepare() {
  const x = d.current
  if (!await d.flush()) throw Error('请先完成保存')
  if (!x.hlink && !x.herror && active(x)) {
    if (!d.db.works.includes(x)) throw Error('请先写下标题或正文')
    mark(x); d.dirty(); await d.flush()
  }
  if (x.herror) throw Error(x.herror)
  if (!x.hlink || x !== d.current || x.hlink.spaceId !== noe.space.id) throw Error('请打开当前空间中的稿件')
  if (!x.hlink.id) throw Error('文稿尚未保存')
  const { from, to, empty } = d.studio.editor.state.selection
  const pm = selectionDoc(), selection = pm.textBetween(from, to, '\n')
  const workId = x.hlink.id, spaceId = x.hlink.spaceId
  let w = await call('work.read', { workId }, spaceId)
  if (x.hpending || x.hlink.version !== w.version || x !== d.current) throw Error('文稿已变化，请稍后重试')
  if (!w.hasId) {
    w = await call('work.bind', { workId }, spaceId)
    link(x, w); d.dirty()
  }
  let blockIds = []
  if (!empty) {
    let index = x.noHeading ? 0 : 1
    pm.forEach((node, pos) => {
      const chunk = toMarkdown({ type: 'doc', content: [node.toJSON()] }).trim()
      if (!chunk) return
      const count = ['bulletList', 'orderedList', 'taskList', 'blockquote', 'codeBlock'].includes(node.type.name) ? 1 : chunk.split(/\n{2,}/).length
      if (to > pos && from < pos + node.nodeSize) blockIds.push(...w.blocks.slice(index, index + count).map(b => b.id))
      index += count
    })
    if (!blockIds.length) throw Error('找不到对应的段落，请重新选中原文')
  }
  return { spaceId, workId, work: w, blockIds, selection }
}

async function start() {
  const bridge = window.webkit?.messageHandlers?.shiju
  if (!bridge) return
  if (window.noeflareElectron) {
    window.noeflareElectron.onHearthMessage(msg => window.hearth?.receive(msg))
  }
  client = connectHearth({
    client: { name: 'NoefLare-Electron', version: '0.7.0' },
    handler: {
      postMessage(body) {
        const payload = clone(body)
        return bridge.postMessage(payload).catch(e => window.hearth?.receive({
          jsonrpc: '2.0',
          id: body.message.id,
          error: { code: -32000, message: errText(e), data: { code: 'E_UNAVAILABLE' } }
        }))
      }
    }
  })
  info = await bounded(client.ready, 12000)
  if (info.protocolVersion !== 'noe/1') throw Error('工作空间协议不兼容')
  const home = await request('space.mount', await d.call('hearthHome'))
  noe.home = noe.space = home
  const [spaces, config] = await Promise.all([request('space.list'), request('settings.get'), loadFuel()])
  noe.spaces = spaces
  noe.space = spaces.find(s => s.id === (d.db.lastSpace || d.current.hspace) && s.available) || home
  if (!d.db.hearthSetup) {
    // Prefer Magpie if available, else offline/deepseek cleanly
    let provider = 'magpie'
    try {
      const st = await request('llm.magpieStatus')
      if (!st?.available) provider = 'offline'
    } catch { provider = 'offline' }
    noe.settings = await request('settings.update', { provider, model: '', policy: 'suggest' })
    d.db.hearthSetup = true
  } else {
    noe.settings = config
  }
  noe.connected = true
  const migration = d.db.works.filter(x => isOld(x) && active(x))
  for (const x of migration) {
    x.hspace = home.id; mark(x)
  }
  if (migration.length || d.db.works.some(x => x.hpending)) {
    d.dirty(); await d.flush()
  }
  await refresh()
  const current = d.current
  if (current.hlink && current.hspace === noe.space.id && !current.herror) {
    await refreshWork(current.hlink.id, current.hspace).catch(report)
  } else if (noe.rows.length) {
    const first = [...noe.desk.pinned, ...noe.desk.items, ...noe.rows].find(r => r.rel !== 'NOEFLARE.md' && r.status !== 'archived')
    if (first) await openWork(first.id).catch(report)
  }
  on('work/changed', ev => { if (ev.spaceId === noe.space?.id) { later(); refreshWork(ev.workId, ev.spaceId).catch(report) } })
  on('fuel/changed', () => loadFuel().catch(() => {}))
  on('space/changed', () => later())
  emit()
}

async function convention() {
  const row = noe.rows.find(x => x.rel === 'NOEFLARE.md')
  if (row) return openWork(row.id)
  toast('当前空间暂无 NOEFLARE.md，已为你创建空间约定。')
  return createWork('NOEFLARE', '# 空间创作约定\n\n- 保留原话的准确性，引用必须可追溯。\n- 优先使用具体动作与细节开头。\n', 'note')
}

async function checkCites(x) {
  if (!x.hlink) return toast('请先保存文稿')
  const res = await call('cite.check', { workId: x.hlink.id }, x.hspace)
  const items = res?.items || []
  if (!items.length) return dialog('引用核对', '本稿中尚未发现带 [@q-…] 标记的引用。', '知道了')
  const lines = items.map(it => `[${it.status === 'ok' ? '逐字一致' : it.status}] ${it.quoted}`).join('\n\n')
  await dialog('引用核对 · ' + items.length + ' 处', lines, '知道了')
}

async function move(w) {
  const next = await dialog('移动或重命名文稿', '输入新的相对路径（例如：专栏/新标题.md）', '保存', w.rel)
  if (!next?.trim() || next.trim() === w.rel) return
  await call('work.move', { workId: w.id, toRel: next.trim() }, w.spaceId)
  await refresh()
  toast('已重命名')
}

async function versions(x, anchor) {
  if (!x.hlink) return
  const listV = await call('work.versions', { workId: x.hlink.id }, x.hspace)
  const rows = (listV || []).map(v => [
    new Date(v.at).toLocaleString('zh-CN', { hour12: false }) + (v.label ? ' · ' + v.label : ''),
    async () => {
      const content = await call('work.readVersion', { workId: x.hlink.id, versionId: v.id }, x.hspace)
      if (await dialog('磁盘历史版本', content.body || '', '恢复到此版本')) {
        await call('work.restore', { workId: x.hlink.id, versionId: v.id }, x.hspace)
        await refreshWork(x.hlink.id, x.hspace, true)
        toast('已恢复版本')
      }
    }
  ])
  openMenu(anchor, rows.length ? rows : ['暂无磁盘历史版本'], true)
}

async function query(q) {
  const res = await call('work.list', { query: q, limit: 60 })
  return res.items || []
}

export const noe = {
  connected: false,
  failure: '',
  home: null,
  space: null,
  spaces: [],
  rows: [],
  folders: [],
  desk: { items: [], pinned: [] },
  ideas: [],
  idea: null,
  settings: { speakingRate: 240, provider: 'magpie', policy: 'suggest' },
  get work() { return d.current?.hlink || null },
  get linked() { return !!(noe.connected && d.current?.hlink) },
  start, request, call, on, refresh, refreshWork, sync, mark, find, localDoc, conflict,
  openWork, openSpace, mountSpace, createWork, openIdea, newIdea, deskChange, prepare,
  convention, checkCites, move, versions, query, loadFuel
}
