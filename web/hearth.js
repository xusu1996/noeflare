import { connectHearth } from '../hearth/dist/hearth-web.js'
import { fromMarkdown, toMarkdown, plainText } from './markdown.js'
import { used, blank } from './editor.js'
import { report, toast, dialog, openMenu } from './ui.js'
import { desk as d } from './main.js'

let client, info, refreshTimer, selectionEpoch = 0, requestEpoch = 0
const emit = (name = 'workspace', detail) => window.dispatchEvent(new CustomEvent(name, { detail }))
const clone = o => JSON.parse(JSON.stringify(o))
const workCache = new WeakMap()
const tags = new Map(), corpusByQid = new Map(), locked = new Set()
const errText = e => e?.message || String(e)
const find = (spaceId, id) => d.db.works.find(x => x.hlink?.spaceId === spaceId && x.hlink.id === id)
const safeName = s => String(s || '').replace(/\s+/g, ' ').trim() || '未命名'
const active = x => !['archived', 'trash'].includes(x.status)
const isOld = x => !x.hlink && !x.hspace
const selectionDoc = () => d.studio.editor.state.doc
const isCorpusMarkType = t => t === 'corpusMark' || t === 'shijuMark'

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

async function loadCorpus() {
  tags.clear()
  corpusByQid.clear()
  for (const q of await list('corpus.list')) {
    tags.set(q.id.toLowerCase(), q.qid)
    corpusByQid.set(q.qid, q)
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
      const node = n.content[i]
      const qid = a => a?.marks?.find(m => isCorpusMarkType(m.type))?.attrs?.qid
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
        const q = corpusByQid.get(m[4].toLowerCase()) || Object.values(sources).find(s => ref(s.id) === m[4].toLowerCase())
        if (!q) continue
        sources[q.id] = d.corpus.find(c => c.id === q.id) || q
        if (m.index > i) parts.push({ ...t, text: t.text.slice(i, m.index) })
        parts.push({ ...t, text: m[2], marks: [...(t.marks || []), { type: 'corpusMark', attrs: { qid: q.id } }] })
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
    status: w.status === 'final' ? 'final' : 'draft',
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
  const n = x.hpending, spaceId = x.hspace || x.hlink?.spaceId || noe.home?.id || noe.space?.id
  if (!spaceId) return false
  locked.add(x.id)
  try {
    const visible = active(x), status = !visible ? 'draft' : (x.status === 'draft' ? 'draft' : 'final')
    const previous = x.hlink
    if (used(x.doc).size) await loadCorpus()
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

const isConv = rel => rel === 'AGENTS.md' || rel === 'NOEFLARE.md'

async function refresh() {
  if (!noe.space) {
    Object.assign(noe, { rows: [], folders: [], ideas: [], desk: { items: [], pinned: [] } })
    emit()
    return
  }
  const epoch = ++requestEpoch, spaceId = noe.space.id
  const [spaces, rows, folders, desk, allSessions] = await Promise.all([
    request('space.list'),
    list('work.list', { spaceId }),
    call('space.folders'),
    call('desk.get'),
    call('session.list', { all: true })
  ])
  if (noe.space.id !== spaceId || epoch !== requestEpoch) return
  const space = spaces.find(s => s.id === spaceId) || noe.space
  const nextBySpace = { ...noe.sessionsBySpace, [spaceId]: Array.isArray(allSessions) ? allSessions : [] }
  for (const s of spaces) {
    if (s.id === spaceId || !s.available) continue
    if (!nextBySpace[s.id]) {
      request('session.list', { spaceId: s.id, all: true }).then(listS => {
        noe.sessionsBySpace = { ...noe.sessionsBySpace, [s.id]: Array.isArray(listS) ? listS : [] }
        emit()
      }).catch(() => {})
    }
  }
  Object.assign(noe, {
    spaces, space, rows, folders, desk,
    ideas: Array.isArray(allSessions) ? allSessions : [],
    sessionsBySpace: nextBySpace
  })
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
  d.openBound(x, focus)
  if (!isConv(w.rel) && w.status === 'draft') noe.desk = await call('desk.add', { workId: id }, spaceId)
  emit('article-opened', { workId: id, spaceId, title: x.title })
  emit()
  return x
}

async function deleteWork(x) {
  const spaceId = x?.hlink?.spaceId || x?.hspace || noe.space?.id
  const workId = x?.hlink?.id || (x?.remote ? '' : x?.id)
  if (!spaceId || !workId) return false
  let rel = x?.hlink?.rel || x?.rel || ''
  if (!rel && noe.connected && !String(workId).startsWith('local:')) {
    const w = await request('work.read', { spaceId, workId }).catch(() => null)
    rel = w?.rel || ''
  }
  const spacePath = noe.spaces.find(s => s.id === spaceId)?.path || noe.space?.path || ''
  if (spacePath && rel) {
    await d.call('trashLocalFile', { absPath: spacePath + '/' + rel }).catch(() => {})
  }
  if (noe.connected && !String(workId).startsWith('local:')) {
    await request('work.delete', { spaceId, workId }).catch(() => {})
  }
  await refresh()
  return true
}

async function selectSpace(id) {
  if (!await d.flush()) return
  await changeSpace(id)
  noe.idea = '__home__'
  emit()
}

async function openSpace(id) {
  if (!await d.flush()) return
  await changeSpace(id)
  const row = [...noe.desk.pinned, ...noe.desk.items, ...noe.rows].find(x => !isConv(x.rel))
  if (row) return openWork(row.id)
  emit()
}

async function mountSpace() {
  if (!await d.flush()) return null
  const choice = await d.call('hearthPick', { create: false })
  if (!choice) return null
  const s = await request('space.mount', choice)
  noe.spaces = await request('space.list')
  d.db.lastSpace = s.id; d.dirty()
  await selectSpace(s.id)
  return s
}

async function createWork(title, body = '', kind = 'article', folder = '', parent) {
  if (!noe.space?.id) {
    toast('请先选择一个创作工作区文件夹')
    return null
  }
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
  if (!noe.space?.id) {
    toast('请先选择一个创作工作区文件夹')
    return null
  }
  const title = defaultTitle || await dialog('新建对话', '自由调研、头脑风暴、聊选题，随时按需展开正文或生成草稿。', '新建', '新对话')
  if (!title?.trim()) return
  const h = await call('session.create', { kind: 'exploration', title: title.trim() })
  await refresh()
  return openIdea(h.id)
}

function goHome() {
  noe.idea = '__home__'
  emit()
}

async function deskChange(method, workId, pinned) {
  if (!noe.space?.id) return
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
  const blockIds = []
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

async function refreshSessions(spaceId = noe.space?.id) {
  if (!spaceId || !noe.connected) return []
  const listS = await request('session.list', { spaceId, all: true })
  const rows = Array.isArray(listS) ? listS : []
  noe.sessionsBySpace = { ...noe.sessionsBySpace, [spaceId]: rows }
  if (spaceId === noe.space?.id) noe.ideas = rows
  emit()
  return rows
}

async function start() {
  const bridge = window.webkit?.messageHandlers?.noeflare
  if (!bridge) return
  if (window.noeflareElectron) {
    window.noeflareElectron.onHearthMessage(msg => window.hearth?.receive(msg))
  }
  client = connectHearth({
    client: { name: 'NoefLare-Electron', version: '0.9.7' },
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
  const [spaces, config] = await Promise.all([request('space.list'), request('settings.get'), loadCorpus()])
  noe.spaces = Array.isArray(spaces) ? spaces : []
  const available = noe.spaces.filter(s => s.available)
  noe.space = available.find(s => s.id === (d.db.lastSpace || d.current?.hspace)) || available[0] || null
  noe.home = noe.space
  if (!d.db.hearthSetup) {
    noe.settings = await request('settings.update', { provider: 'magpie', model: 'deepseek/deepseek-flash', policy: 'suggest' })
    d.db.hearthSetup = true
  } else {
    noe.settings = config
  }
  noe.connected = true
  if (noe.space) {
    const migration = d.db.works.filter(x => isOld(x) && active(x))
    for (const x of migration) {
      x.hspace = noe.space.id; mark(x)
    }
    if (migration.length || d.db.works.some(x => x.hpending)) {
      d.dirty(); await d.flush()
    }
    await refresh()
  }
  noe.idea = '__home__'
  if (typeof window !== 'undefined' && location.search.includes('smoke=1')) {
    window.__nfNoe = noe
    window.__nfDesk = d
  }
  on('work/changed', ev => {
    if (ev.spaceId !== noe.space?.id) return
    later()
    if (ev.reason !== 'delete') refreshWork(ev.workId, ev.spaceId).catch(report)
  })
  on('corpus/changed', () => loadCorpus().catch(() => {}))
  on('space/changed', () => later())
  window.addEventListener('noe-sessions', e => {
    refreshSessions(e.detail?.spaceId).catch(() => {})
  })
  emit()
}

async function convention() {
  if (!noe.space?.id) {
    toast('请先选择一个创作工作区文件夹')
    return null
  }
  const row = noe.rows.find(x => x.rel === 'AGENTS.md') || noe.rows.find(x => x.rel === 'NOEFLARE.md')
  if (row) return openWork(row.id)
  toast('当前工作区暂无 AGENTS.md，已为你创建。')
  return createWork('AGENTS', '# AGENTS.md\n\n- 保留原话的准确性，引用必须可追溯。\n- 优先使用具体动作与细节开头。\n', 'note')
}

const CITE_STATUS_LABELS = {
  ok: '✓ 逐字一致',
  'ok-context': '✓ 语境一致',
  reference: '• 转述标注',
  mismatch: '✗ 原文不符',
  missing: '✗ 语料缺失'
}

async function checkCites(x) {
  if (!x.hlink) return toast('请先保存文稿')
  const res = await call('cite.check', { workId: x.hlink.id }, x.hspace)
  const items = res?.items || []
  if (!items.length) return dialog('引用核对', '本稿中尚未发现带 [@q-…] 标记的引用。', '知道了')
  const lines = items.map(it => {
    const badge = CITE_STATUS_LABELS[it.status] || it.status
    const snippet = it.quote ? `「${it.quote}」` : '（未加引号的出处标注）'
    return `${badge} [@${it.qid}] ${snippet}${it.hint ? `\n  说明：${it.hint}` : ''}`
  }).join('\n\n')
  await dialog('引用核对 · ' + items.length + ' 处', lines, '知道了')
}

async function move(w) {
  const next = await dialog('移动或重命名文稿', '输入新的相对路径（例如：专栏/新标题.md）', '保存', w.rel)
  if (!next?.trim() || next.trim() === w.rel) return
  const moved = await call('work.move', { workId: w.id, toRel: next.trim(), expectVersion: w.version }, w.spaceId)
  const local = find(w.spaceId, moved.id)
  if (local) link(local, moved)
  await refresh()
  toast('已移动 / 重命名至 ' + moved.rel)
}

async function versions(x, anchor) {
  if (!x.hlink) return
  const listV = await call('work.versions', { workId: x.hlink.id }, x.hspace)
  const rows = (listV || []).map(v => [
    new Date(v.savedAt || Date.now()).toLocaleString('zh-CN', { hour12: false }) + (v.version ? ` · ${v.version.slice(0, 7)}` : ''),
    async () => {
      const bodyText = await call('work.readVersion', { workId: x.hlink.id, snapshotId: v.snapshotId }, x.hspace)
      const preview = typeof bodyText === 'string' ? bodyText : (bodyText?.body || '')
      if (await dialog('磁盘历史版本', preview, '恢复到此版本')) {
        await call('work.restore', { workId: x.hlink.id, snapshotId: v.snapshotId, expectVersion: x.hlink.version }, x.hspace)
        await refreshWork(x.hlink.id, x.hspace, true)
        toast('已恢复到此磁盘快照')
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
  sessionsBySpace: {},
  idea: null,
  activeArticleId: null,
  settings: { speakingRate: 240, provider: 'magpie', policy: 'suggest', autoCompactTokens: 0, disabledSkills: [], includeSharedSkills: true },
  get work() { return d.current?.hlink || null },
  get linked() { return !!(noe.connected && d.current?.hlink) },
  start, request, call, on, refresh, refreshSessions, refreshWork, sync, mark, find, localDoc, conflict,
  openWork, deleteWork, openSpace, selectSpace, mountSpace, createWork, openIdea, newIdea, goHome, deskChange, prepare,
  convention, checkCites, move, versions, query, loadCorpus, loadFuel: loadCorpus
}
