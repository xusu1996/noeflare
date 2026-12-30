import { connectHearth } from '../hearth/dist/hearth-web.js'
import { fromMarkdown, toMarkdown, plainText } from './markdown.js'
import { used, blank } from './editor.js'
import { report, toast, dialog, openMenu } from './ui.js'
import { desk as d } from './services/desk.js'
import { notifyWorkbench, getActiveWorkId, setActiveWorkId } from './workbench/store.js'
import { createHearthTaskActions, WORKBENCH_SPACE_ID } from './hearth-tasks.js'

let client, info, refreshTimer, offHearthMsg = null, sessionsListenerBound = false, selectionEpoch = 0, requestEpoch = 0
const emit = (name = 'workspace', detail) => {
  if (name === 'workspace') notifyWorkbench()
  else window.dispatchEvent(new CustomEvent(name, { detail }))
}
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
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('corpus-loaded'))
}

function ref(id) {
  const raw = String(id || '')
  const lower = raw.toLowerCase()
  if (/^q-[0-9a-z]{4,32}$/i.test(raw)) return tags.get(lower) || lower
  return tags.get(lower) || 'q-' + raw.replace(/-/g, '').slice(0, 8).toLowerCase()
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
  const body = toMarkdown(doc).replace(/\\\[@(q-[0-9a-z]{4,32})\\\]/gi, '[@$1]')
  return (x.noHeading && x.originalTitle === x.title ? '' : '# ' + safeName(x.title) + '\n\n') + body.trimEnd() + '\n'
}

const WORK_KINDS = new Set(['article', 'image_text', 'video', 'short_post', 'script', 'note'])
const normalizeWorkKind = k => WORK_KINDS.has(k) ? k : 'article'

function fromWork(w, x) {
  let raw = w.body.replace(/\r\n/g, '\n'), title = w.title
  const heading = raw.match(/^\s*#\s+([^\n]+)(?:\n+|$)/)
  if (heading) { title = heading[1].trim(); raw = raw.slice(heading[0].length) }
  if (x.hlink?.version === w.version && x.doc) return
  const sources = { ...x.sources }
  let doc = fromMarkdown(raw)
  const token = /(?:「([^」\n]{1,600})」|『([^』\n]{1,600})』|“([^”\n]{1,600})”|"([^"\n]{1,600})")\s*\[@(q-[0-9a-z]{4,32})\]/gi
  function walk(n) {
    if (!n.content || n.type === 'codeBlock') return
    n.content = n.content.flatMap(t => {
      if (t.type !== 'text') { walk(t); return [t] }
      if (t.marks?.some(m => m.type === 'code')) return [t]
      const parts = []; let i = 0
      for (const m of t.text.matchAll(token)) {
        const quote = m[1] ?? m[2] ?? m[3] ?? m[4]
        const rawQid = m[5].toLowerCase()
        const q = corpusByQid.get(rawQid) || Object.values(sources).find(s => ref(s.id) === rawQid)
        if (q) sources[q.id] = d.corpus.find(c => c.id === q.id) || q
        if (m.index > i) parts.push({ ...t, text: t.text.slice(i, m.index) })
        parts.push({ ...t, text: quote, marks: [...(t.marks || []), { type: 'corpusMark', attrs: { qid: q ? q.id : rawQid } }] })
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
    kind: normalizeWorkKind(w.kind),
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
  if (x.unmaterialized || !x.hpending || x.herror || locked.has(x.id)) return false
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
      emit('work-materialized', { localId: x.id, workId: w.id, spaceId: w.spaceId, title: x.title || w.title })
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

async function materializeWork(x) {
  if (!x || !noe.connected) return x?.hlink || null
  if (x.hlink?.id && !x.unmaterialized) return x.hlink
  const spaceId = x.hspace || noe.space?.id
  if (!spaceId) throw Error('请先选择一个工作区文件夹')
  delete x.unmaterialized
  x.hspace = spaceId
  x.hpending = (x.hpending || 0) + 1
  if (!d.db.works.includes(x)) d.db.works.unshift(x)
  await syncOne(x)
  if (x.herror) throw Error(x.herror)
  if (x.hlink?.id) {
    d.db.active = x.id
    d.dirty()
    await refresh()
  }
  return x.hlink || null
}

async function syncTitleFileName(x) {
  if (!noe.connected || !x?.hlink?.id || x.unmaterialized) return false
  const cleanTitle = safeName(x.title)
  if (!cleanTitle || UNNAMED_STEM_RE.test(cleanTitle)) return false
  const rel = x.hlink.rel || ''
  const fileName = rel.split('/').pop() || ''
  const stem = fileName.replace(/\.(md|markdown|txt)$/i, '')
  if (!UNNAMED_STEM_RE.test(stem)) return false
  if (locked.has(x.id)) return false
  if (!await d.flush()) return false
  if (!x.hlink?.id || x.hpending || x.herror) return false
  try {
    const moved = await call('work.move', {
      spaceId: x.hlink.spaceId,
      workId: x.hlink.id,
      folder: x.folder || '',
      fileName: cleanTitle,
      dedupe: true,
      expectVersion: x.hlink.version,
    }, x.hlink.spaceId)
    link(x, moved)
    d.dirty()
    later()
    return true
  } catch {
    return false
  }
}

async function renameWork(x, nextTitle) {
  const clean = String(nextTitle || '').trim()
  if (!clean) return false
  if (x?.unmaterialized || !x?.hlink?.id) {
    if (x) {
      x.title = clean
      const titleEl = document.getElementById('title')
      if (x === d.current && titleEl) titleEl.value = clean
      d.dirty()
      emit('article-title-changed', { workId: x.id, localId: x.id, title: clean })
    }
    return true
  }
  const spaceId = x.hlink.spaceId || x.hspace || noe.space?.id
  const workId = x.hlink.id
  if (x === d.current || d.current?.hlink?.id === workId) {
    const target = d.current
    target.title = clean
    const titleEl = document.getElementById('title')
    if (titleEl) titleEl.value = clean
    mark(target)
    d.dirty()
    await d.flush()
    if (target.herror) return false
    const moved = await call('work.move', {
      spaceId,
      workId,
      folder: target.folder || '',
      fileName: clean,
      dedupe: true,
      expectVersion: target.hlink.version,
    }, spaceId)
    link(target, moved)
    emit('article-title-changed', { workId, localId: target.id, title: clean })
    await refresh()
    toast('已重命名为《' + clean + '》')
    return true
  }
  // Remote work not currently open in editor
  const remote = await call('work.read', { workId }, spaceId)
  const rawBody = String(remote.body || '')
  const nextBody = /^\s*#\s+[^\n]+/.test(rawBody)
    ? rawBody.replace(/^\s*#\s+[^\n]+/, '# ' + clean)
    : `# ${clean}\n\n${rawBody.trimStart()}`
  const written = await call('work.write', { workId, body: nextBody, expectVersion: remote.version }, spaceId)
  const moved = await call('work.move', {
    spaceId,
    workId,
    folder: written.folder || '',
    fileName: clean,
    dedupe: true,
    expectVersion: written.version,
  }, spaceId)
  const local = find(spaceId, workId)
  if (local) {
    local.title = clean
    link(local, moved)
  }
  emit('article-title-changed', { workId, localId: local?.id || '', title: clean })
  await refresh()
  toast('已重命名为《' + clean + '》')
  return true
}

const DEFAULT_SPACE_KEY = 'noeflare.defaultSpaceId.v1'
let builtInDefaultPath = ''

async function ensureDefaultSpace() {
  if (typeof location !== 'undefined' && location.search.includes('smoke=1')) return null
  if (!d?.call) return null
  let grant
  try {
    grant = await d.call('hearthDefaultSpace')
  } catch {
    return null
  }
  if (!grant?.path) return null
  builtInDefaultPath = grant.path
  let match = (noe.spaces || []).find(s => s.available !== false && s.path === grant.path)
  if (!match) {
    const mounted = await request('space.mount', grant)
    noe.spaces = await request('space.list')
    match = (noe.spaces || []).find(s => s.id === mounted?.id) || mounted
  }
  if (match?.id) {
    let savedId = ''
    try { savedId = localStorage.getItem(DEFAULT_SPACE_KEY) || '' } catch {}
    if (!savedId && !d.db?.defaultSpace) {
      try { localStorage.setItem(DEFAULT_SPACE_KEY, match.id) } catch {}
      if (d.db) {
        d.db.defaultSpace = match.id
        d.dirty()
      }
    }
  }
  return match || null
}

function getDefaultSpace() {
  const available = (noe.spaces || []).filter(s => s.available !== false)
  if (!available.length) return noe.space || null
  let savedId = ''
  try { savedId = localStorage.getItem(DEFAULT_SPACE_KEY) || '' } catch {}
  if (!savedId && d.db?.defaultSpace) savedId = d.db.defaultSpace
  const hit = savedId ? available.find(s => s.id === savedId) : null
  if (hit) return hit
  const builtIn = (builtInDefaultPath && available.find(s => s.path === builtInDefaultPath))
    || available.find(s => s.name === '默认空间' || s.name === '默认资料空间' || s.name === 'Susie' || s.name === 'NoefLare')
  return builtIn || available[0] || noe.space || null
}

function setDefaultSpace(spaceId) {
  const sp = (noe.spaces || []).find(s => s.id === spaceId && s.available !== false)
  if (!sp) return false
  try { localStorage.setItem(DEFAULT_SPACE_KEY, sp.id) } catch {}
  if (d.db) {
    d.db.defaultSpace = sp.id
    d.dirty()
  }
  emit()
  toast(`已将「${sp.name}」设为默认工作区`)
  return true
}

async function moveWorkToSpace(x, targetSpaceId) {
  if (!x || !targetSpaceId) return false
  const targetSp = (noe.spaces || []).find(s => s.id === targetSpaceId && s.available !== false)
  if (!targetSp) { toast('未找到目标工作区'); return false }
  if (x.unmaterialized || !x.hlink?.id) {
    x.hspace = targetSpaceId
    x.folder = ''
    emit()
    toast(`已指定保存到「${targetSp.name}」`)
    return true
  }
  const srcSpaceId = x.hlink.spaceId || x.spaceId || x.hspace || noe.space?.id
  const workId = x.hlink.id
  if (srcSpaceId === targetSpaceId) return true
  if (d.current?.hlink?.id === workId) await d.flush()
  const remote = await call('work.read', { workId }, srcSpaceId)
  const rawBody = String(remote.body || '')
  const headingMatch = rawBody.match(/^\s*#\s+([^\n]+)/)
  const title = (headingMatch ? headingMatch[1].trim() : '') || remote.title || x.title || '未命名文稿'
  const created = await call('work.create', {
    title: safeName(title),
    body: rawBody,
    kind: remote.kind || x.kind || 'article',
    folder: '',
    topic: remote.topic || x.topic || '',
    addToDesk: true,
  }, targetSpaceId)
  await call('work.delete', { workId }, srcSpaceId)
  const local = find(srcSpaceId, workId)
  if (local) {
    local.folder = ''
    local.hspace = targetSpaceId
    link(local, created)
  }
  emit('article-moved-space', {
    oldWorkId: workId,
    oldSpaceId: srcSpaceId,
    newWorkId: created.id,
    newSpaceId: targetSpaceId,
    title,
    localId: local?.id || x.id || '',
  })
  await refresh()
  toast(`已移动到「${targetSp.name}」`)
  return true
}

async function moveWorkToFolder(x, targetFolder) {
  const cleanFolder = String(targetFolder || '').trim().replace(/^\/+|\/+$/g, '')
  if (x?.unmaterialized || !x?.hlink?.id) {
    if (x) {
      x.folder = cleanFolder
      emit()
      toast(cleanFolder ? `已归入「${cleanFolder}」` : '已移至工作区根目录')
    }
    return true
  }
  const spaceId = x.hlink.spaceId || x.hspace || noe.space?.id
  const workId = x.hlink.id
  if (d.current?.hlink?.id === workId) await d.flush()
  const ensured = await call('work.bind', { workId }, spaceId)
  const moved = await call('work.move', {
    spaceId,
    workId: ensured.id,
    folder: cleanFolder,
    dedupe: true,
    expectVersion: ensured.version,
  }, spaceId)
  const local = find(spaceId, moved.id)
  if (local) link(local, moved)
  await refresh()
  toast(cleanFolder ? `已移动到「${cleanFolder}」` : '已移至工作区根目录')
  return true
}

async function saveSnapshot(x) {
  if (!x) return false
  if (x.unmaterialized || !x.hlink?.id) {
    toast('请先写下内容后再留存快照')
    return false
  }
  if (!await d.flush()) return false
  const listV = await call('work.snapshot', { workId: x.hlink.id }, x.hlink.spaceId || x.hspace || noe.space?.id)
  toast(`已留存历史版本快照（共 ${(listV || []).length} 个）`)
  return listV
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
const UNNAMED_STEM_RE = /^未命名(?:\s+\d+)?$/

let materialsEpoch = 0
async function refreshAllMaterials(spaces) {
  const gen = ++materialsEpoch
  const available = (spaces || []).filter(s => s.available && s.path)
  if (!available.length) {
    noe.allMaterials = []
    emit()
    return
  }
  const perSpace = await Promise.all(available.map(async s => {
    try {
      const res = await d.call('listWorkspaceFiles', { spaceRoot: s.path })
      const entries = Array.isArray(res?.entries) ? res.entries : []
      return entries
        .filter(e => !e.isDir && e.kind !== 'markdown')
        .map(e => ({
          ...e,
          spaceId: s.id,
          spaceName: s.name,
          spacePath: s.path,
        }))
    } catch {
      return []
    }
  }))
  if (gen !== materialsEpoch) return
  noe.allMaterials = perSpace.flat().sort((a, b) => (b.mtimeMs || 0) - (a.mtimeMs || 0))
  emit()
}

async function refreshPartners() {
  if (!client) return []
  try {
    const listP = await request('partner.list')
    noe.partners = Array.isArray(listP) ? listP : []
    emit()
    // Pre-warm each partner's session list in background so switching partners never flickers
    Promise.allSettled(
      noe.partners.map(p => (p?.id ? listPartnerSessions(p.id).catch(() => []) : Promise.resolve([])))
    ).then(() => {
      emit('partners-synced', noe.partners)
    }).catch(() => {})
    return noe.partners
  } catch {
    return noe.partners || []
  }
}

async function listPartnerSessions(partnerId = 'noe') {
  if (!client || !partnerId) return noe.partnerSessionsByPartner?.[partnerId] || []
  const spaceId = `partner:${partnerId}`
  let rows = []
  try {
    const res = await request('partner.sessions', { partnerId })
    rows = Array.isArray(res) ? res : (Array.isArray(res?.items) ? res.items : [])
  } catch {
    try {
      const fallback = await request('session.list', { spaceId, all: true })
      rows = Array.isArray(fallback) ? fallback : []
    } catch {
      return noe.partnerSessionsByPartner?.[partnerId] || []
    }
  }
  noe.partnerSessionsByPartner = { ...noe.partnerSessionsByPartner, [partnerId]: rows }
  noe.sessionsBySpace = { ...noe.sessionsBySpace, [spaceId]: rows }
  emit()
  return rows
}

async function savePartner(payload = {}) {
  if (!client) throw Error('Hearth 未连接')
  const saved = await request('partner.save', payload)
  const listP = await refreshPartners()
  if (saved?.id && !listP.some(p => p.id === saved.id)) {
    noe.partners = [...listP, saved]
    emit()
  }
  emit('partner-changed', { action: 'save', partner: saved })
  return saved
}

async function deletePartner(partnerId) {
  if (!client) throw Error('Hearth 未连接')
  if (!partnerId || partnerId === 'noe') throw Error('内置主伙伴 Noe 不可删除')
  const res = await request('partner.delete', { partnerId })
  if (Array.isArray(res?.partners)) {
    noe.partners = res.partners
  } else {
    await refreshPartners()
  }
  const nextMap = { ...noe.partnerSessionsByPartner }
  delete nextMap[partnerId]
  noe.partnerSessionsByPartner = nextMap
  emit()
  emit('partner-changed', { action: 'delete', partnerId })
  return res
}

async function subagentRoles() {
  if (!client) return null
  try {
    const res = await request('subagent.roles')
    return Array.isArray(res) ? res : (Array.isArray(res?.roles) ? res.roles : null)
  } catch {
    return null
  }
}

async function refreshAutomations() {
  if (!client) return []
  try {
    const listA = await request('automation.list')
    noe.automations = Array.isArray(listA) ? listA : []
    emit()
    return noe.automations
  } catch {
    return noe.automations || []
  }
}

async function newPartnerTopic(partnerId = 'noe', title = '') {
  const updated = await request('partner.newTopic', { partnerId, ...(title ? { title } : {}) })
  await Promise.all([
    refreshPartners().catch(() => {}),
    listPartnerSessions(partnerId).catch(() => {}),
  ])
  return updated
}

async function refresh() {
  const wbReq = request('workbench.list').catch(() => ({ tasks: [], completed: [] }))
  const wbSessReq = request('session.list', { spaceId: WORKBENCH_SPACE_ID, all: true }).catch(() => [])
  if (!noe.space) {
    const [spaces, wb, wbSess] = await Promise.all([request('space.list').catch(() => []), wbReq, wbSessReq, refreshPartners().catch(() => []), refreshAutomations().catch(() => [])])
    Object.assign(noe, { spaces, rows: [], folders: [], ideas: [], allWorks: [], allSpacesMeta: [], allMaterials: [], desk: { items: [], pinned: [] }, workbenchTasks: wb?.tasks || [], workbenchCompleted: wb?.completed || [], sessionsBySpace: { ...noe.sessionsBySpace, [WORKBENCH_SPACE_ID]: Array.isArray(wbSess) ? wbSess : [] } })
    emit(); return
  }
  const epoch = ++requestEpoch, spaceId = noe.space.id
  const [spaces, rows, folders, desk, allSessions, listAllRes, partnersList, autoList, wb, wbSess] = await Promise.all([
    request('space.list'), list('work.list', { spaceId }), call('space.folders'), call('desk.get'),
    call('session.list', { all: true }), request('work.listAll', { limit: 500 }).catch(() => ({ spaces: [], items: [] })),
    request('partner.list').catch(() => noe.partners || []), request('automation.list').catch(() => noe.automations || []),
    wbReq, wbSessReq,
  ])
  if (noe.space.id !== spaceId || epoch !== requestEpoch) return
  const space = spaces.find(s => s.id === spaceId) || noe.space
  const nextBySpace = { ...noe.sessionsBySpace, [spaceId]: Array.isArray(allSessions) ? allSessions : [], [WORKBENCH_SPACE_ID]: Array.isArray(wbSess) ? wbSess : [] }
  for (const s of spaces) {
    if (s.id === spaceId || !s.available || nextBySpace[s.id]) continue
    request('session.list', { spaceId: s.id, all: true }).then(listS => { noe.sessionsBySpace = { ...noe.sessionsBySpace, [s.id]: Array.isArray(listS) ? listS : [] }; emit() }).catch(() => {})
  }
  Object.assign(noe, {
    spaces, space, rows, folders, desk,
    allWorks: Array.isArray(listAllRes?.items) ? listAllRes.items : [], allSpacesMeta: Array.isArray(listAllRes?.spaces) ? listAllRes.spaces : [],
    workbenchTasks: Array.isArray(wb?.tasks) ? wb.tasks : [], workbenchCompleted: Array.isArray(wb?.completed) ? wb.completed : [],
    ideas: Array.isArray(allSessions) ? allSessions : [], sessionsBySpace: nextBySpace,
    partners: Array.isArray(partnersList) ? partnersList : [], automations: Array.isArray(autoList) ? autoList : [],
  })
  emit(); refreshAllMaterials(spaces).catch(() => {})
  const missingPartners = (noe.partners || []).filter(p => p?.id && !Array.isArray(noe.partnerSessionsByPartner?.[p.id]))
  if (missingPartners.length) {
    Promise.allSettled(missingPartners.map(p => listPartnerSessions(p.id).catch(() => [])))
      .then(() => emit('partners-synced', noe.partners))
      .catch(() => {})
  } else if (noe.partners?.length) {
    emit('partners-synced', noe.partners)
  }
}

async function refreshWork(id, spaceId = noe.space?.id, force = false) {
  const x = find(spaceId, id)
  if (!x || x !== d.current || locked.has(x.id) || (spaceId !== WORKBENCH_SPACE_ID && spaceId !== noe.space?.id)) return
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

async function changeSpace(id, targetIdea = null) {
  const target = noe.spaces.find(s => s.id === id)
  if (!target || target.available === false) throw Error('空间目录目前不可用，请检查目录位置。')
  await request('space.open', { spaceId: id })
  noe.space = target; noe.idea = targetIdea; noe.rows = []; noe.folders = []; noe.ideas = []; noe.desk = { items: [], pinned: [] }
  d.db.lastSpace = id; d.dirty()
  await refresh()
}

async function openWork(id, spaceId = noe.space?.id || WORKBENCH_SPACE_ID, focus = false) {
  const epoch = ++selectionEpoch
  if (!await d.flush()) return
  const isWb = spaceId === WORKBENCH_SPACE_ID
  if (!isWb && noe.space?.id !== spaceId) await changeSpace(spaceId)
  const w = await call('work.read', { workId: id }, spaceId)
  if (epoch !== selectionEpoch || (!isWb && spaceId !== noe.space?.id)) return
  const x = localDoc(w)
  d.openBound(x, focus)
  if (!isWb && !isConv(w.rel) && w.status === 'draft') noe.desk = await call('desk.add', { workId: id }, spaceId)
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
  const isManagedWorkbench = spaceId === WORKBENCH_SPACE_ID
  // Only external user-mounted spaces use OS Trash (never fall back to a different space's path!).
  // Managed workbench drafts delegate directly to Hearth `work.delete` for atomic cascade & recoverable cleanup.
  const spacePath = isManagedWorkbench ? '' : (noe.spaces.find(s => s.id === spaceId)?.path || '')
  const needsTrash = !isManagedWorkbench && !!(spacePath && rel)
  if (needsTrash) {
    // Fail closed: if OS Trash fails, propagate error and abort deletion so the article is never lost.
    await d.call('trashLocalFile', { absPath: spacePath + '/' + rel })
  }
  if (noe.connected && !String(workId).startsWith('local:')) {
    await request('work.delete', { spaceId, workId, expectAlreadyTrashed: needsTrash })
  }
  await refresh()
  return true
}

async function selectSpace(id) {
  if (!await d.flush()) return
  await changeSpace(id, '__home__')
}

async function openSpace(id) {
  if (!await d.flush()) return
  await changeSpace(id)
  const row = [...noe.desk.pinned, ...noe.desk.items, ...noe.rows].find(x => !isConv(x.rel))
  if (row) return openWork(row.id)
  emit()
}

async function mountSpace() {
  await d.flush().catch(() => {})
  const choice = await d.call('hearthPick')
  if (!choice) return null
  const prevSpaceId = noe.space?.id
  const prevIds = new Set((noe.spaces || []).map(x => x.id))
  const s = await request('space.mount', choice)
  const alreadyExisted = !!(s?.alreadyMounted || prevIds.has(s?.id))
  noe.spaces = await request('space.list')
  if (s.id !== prevSpaceId) {
    await changeSpace(s.id, '__home__')
  } else {
    noe.space = noe.spaces.find(x => x.id === s.id) || s
    await request('space.open', { spaceId: s.id })
    await refresh()
  }
  window.dispatchEvent(new CustomEvent('space-mounted', { detail: { spaceId: s.id, name: s.name, alreadyExisted } }))
  return s
}

async function mountDefaultSpace() {
  if (!await d.flush()) return null
  const grant = await d.call('hearthDefaultSpace')
  const s = await request('space.mount', grant)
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

async function openIdea(id, spaceId = null) {
  if (!await d.flush()) return
  if (spaceId && noe.space?.id !== spaceId) {
    await changeSpace(spaceId, id)
    return
  }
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
  if (x.unmaterialized) {
    await materializeWork(x)
  }
  if (!await d.flush()) throw Error('请先完成保存')
  if (!x.hlink && !x.herror && active(x)) {
    if (!d.db.works.includes(x)) throw Error('请先写下标题或正文')
    mark(x); d.dirty(); await d.flush()
  }
  if (x.herror) throw Error(x.herror)
  if (!x.hlink || x !== d.current || (x.hlink.spaceId !== WORKBENCH_SPACE_ID && x.hlink.spaceId !== noe.space?.id)) {
    throw Error('请打开当前空间中的稿件')
  }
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
  if (offHearthMsg) { offHearthMsg(); offHearthMsg = null }
  if (window.noeflareElectron) {
    offHearthMsg = window.noeflareElectron.onHearthMessage(msg => window.hearth?.receive(msg))
  }
  client = connectHearth({
    client: { name: 'Susie-Electron', version: d.appInfo?.version || '1.0.0' },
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
  const [spaces, config] = await Promise.all([request('space.list'), request('settings.get'), loadCorpus(), refreshPartners(), refreshAutomations()])
  noe.spaces = Array.isArray(spaces) ? spaces : []
  await ensureDefaultSpace()
  const available = noe.spaces.filter(s => s.available !== false)
  const defSpace = getDefaultSpace()
  noe.space = available.find(s => s.id === (d.db.lastSpace || d.current?.hspace)) || defSpace || available[0] || null
  noe.home = defSpace || noe.space
  if (!d.db.hearthSetup) {
    noe.settings = await request('settings.update', { provider: 'magpie', model: 'deepseek/deepseek-flash', policy: 'draft' })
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
  Promise.all([
    refreshEngines().catch(() => {}),
    refreshInbox().catch(() => {}),
  ]).catch(() => {})
  on('work/changed', ev => {
    if (ev.spaceId !== WORKBENCH_SPACE_ID && ev.spaceId !== noe.space?.id) return
    if (ev.spaceId === WORKBENCH_SPACE_ID) {
      refreshWorkbench().catch(() => {})
    } else {
      later()
    }
    if (ev.reason !== 'delete') refreshWork(ev.workId, ev.spaceId).catch(report)
  })
  on('corpus/changed', () => loadCorpus().catch(() => {}))
  on('inbox/changed', () => {
    refreshInbox().catch(() => {})
  })
  on('inbox/notify', ev => {
    if (ev?.title) toast(`${ev.title}${ev.body ? ' · ' + ev.body : ''}`)
  })
  on('automation/ran', () => {
    refreshAutomations().catch(() => {})
    refreshInbox().catch(() => {})
  })
  on('proposal/created', () => { refreshInbox().catch(() => {}) })
  on('proposal/resolved', () => { refreshInbox().catch(() => {}) })
  on('run/finished', () => { refreshInbox().catch(() => {}) })
  on('ext/changed', infoExt => {
    emit('nf-ext-changed', infoExt)
  })
  on('mcp/changed', rows => {
    emit('nf-ext-changed', rows)
  })
  on('im/updated', params => {
    window.dispatchEvent(new CustomEvent('nf-im-updated', { detail: params }))
  })
  on('partner/changed', ev => {
    refreshPartners().catch(() => {})
    if (ev?.partnerId) listPartnerSessions(ev.partnerId).catch(() => {})
    emit('partner-changed', ev)
  })
  on('space/changed', ev => {
    window.dispatchEvent(new CustomEvent('nf-space-files-changed', { detail: ev }))
    const paths = ev?.paths
    if (!Array.isArray(paths) || !paths.length || paths.some(p => /\.(md|markdown|txt)$/i.test(p) || !p.includes('.'))) {
      later()
    }
  })
  if (!sessionsListenerBound) {
    sessionsListenerBound = true
    window.addEventListener('noe-sessions', e => {
      const sid = e.detail?.spaceId
      if (sid && String(sid).startsWith('partner:')) {
        const pid = String(sid).slice('partner:'.length)
        refreshPartners().catch(() => {})
        if (pid) listPartnerSessions(pid).catch(() => {})
      } else {
        refreshSessions(sid).catch(() => {})
      }
    })
  }
  emit()
}

async function reconnect() {
  noe.connected = false
  noe.failure = ''
  if (offHearthMsg) { offHearthMsg(); offHearthMsg = null }
  emit()
  try {
    await start()
    toast('已重新连接 Hearth 内核')
    return true
  } catch (e) {
    noe.failure = errText(e)
    toast('连接内核失败：' + noe.failure)
    emit()
    return false
  }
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
  if (!x?.hlink) return toast('请先写入内容后再查看历史版本')
  const spaceId = x.hlink.spaceId || x.hspace || noe.space?.id
  const workId = x.hlink.id
  const listV = await call('work.versions', { workId }, spaceId)
  const rows = [
    {
      label: '留存当前版本快照',
      icon: 'save',
      detail: '⇧⌘S',
      onClick: () => saveSnapshot(x)
    },
    null,
    ...(listV || []).map(v => ({
      label: new Date(v.savedAt || Date.now()).toLocaleString('zh-CN', { hour12: false }),
      icon: 'history',
      detail: v.version ? v.version.slice(0, 7) : '',
      onClick: async () => {
        const bodyText = await call('work.readVersion', { workId, snapshotId: v.snapshotId }, spaceId)
        const preview = typeof bodyText === 'string' ? bodyText : (bodyText?.body || '')
        if (await dialog('磁盘历史版本', preview, '恢复到此版本')) {
          const curVer = (await call('work.read', { workId }, spaceId)).version
          await call('work.restore', { workId, snapshotId: v.snapshotId, expectVersion: curVer }, spaceId)
          await refreshWork(workId, spaceId, true)
          toast('已恢复到此历史版本')
        }
      }
    }))
  ]
  if (!(listV || []).length) rows.push('暂无历史快照（每次修改自动留存）')
  openMenu(anchor, rows, true)
}

const { completeWork, checkoutWork, clearCompletedReceipts, reopenWork, setTaskStage, deriveWork, promoteChildWork, reorderWorkbenchTasks } = createHearthTaskActions({
  getSpaceId: () => noe.space?.id, getDefaultSpaceId: () => getDefaultSpace()?.id || noe.space?.id,
  call, find, link, emit, refresh,
})

async function query(q) {
  const res = await call('work.list', { query: q, limit: 60 })
  return res.items || []
}

async function refreshEngines(force = false) {
  if (!noe.connected) return noe.engines
  try {
    const listE = await request(force ? 'engine.refresh' : 'engine.list', {})
    noe.engines = Array.isArray(listE) ? listE : []
    emit()
    return noe.engines
  } catch {
    return noe.engines
  }
}

async function refreshInbox() {
  if (!noe.connected) return noe.inbox
  try {
    const res = await request('inbox.list', { includeArchived: true })
    const all = Array.isArray(res?.entries) ? res.entries : []
    noe.inbox = {
      entries: all,
      counts: res?.counts || {
        itemAll: 0, itemTodo: 0, itemActive: 0, itemLater: 0, itemArchived: 0,
        msgAll: 0, msgReply: 0, msgFyi: 0, msgLater: 0, msgArchived: 0,
        totalActionable: 0,
      },
    }
    emit()
    return noe.inbox
  } catch {
    return noe.inbox
  }
}

async function updateInboxStatus(id, status) {
  const res = await request('inbox.updateStatus', { id, status })
  await refreshInbox()
  return res
}

async function markInboxRead(id) {
  const res = await request('inbox.markRead', { id })
  await refreshInbox()
  return res
}

async function markOriginRead(spaceId, sessionId) {
  if (!noe.connected || !spaceId || !sessionId) return { dismissed: 0 }
  try {
    const res = await request('inbox.markOriginRead', { spaceId, sessionId })
    if (res?.dismissed > 0) await refreshInbox()
    return res
  } catch {
    return { dismissed: 0 }
  }
}

async function archiveAllInboxFyi(channel) {
  const res = await request('inbox.archiveAllDone', channel ? { channel } : {})
  await refreshInbox()
  return res
}

async function removeInboxEntry(id) {
  const res = await request('inbox.remove', { id })
  await refreshInbox()
  return res
}

async function resetPartnerDefault(partnerId) {
  const res = await request('partner.resetDefault', { partnerId })
  await refreshPartners()
  return res
}

async function fetchPanorama(includeArchived = false) {
  if (!noe.connected) return noe.panorama
  const res = await request('panorama.overview', { includeArchived })
  noe.panorama = res
  emit()
  return res
}

async function setSessionEngine(spaceId, sessionId, engineId) {
  const res = await request('session.setEngine', { spaceId, sessionId, engineId })
  if (spaceId?.startsWith('partner:')) {
    await listPartnerSessions(spaceId.slice('partner:'.length)).catch(() => {})
  }
  emit()
  return res
}

async function setSessionWorkspace(spaceId, sessionId, opts = {}) {
  const res = await request('session.setWorkspace', { spaceId, sessionId, ...opts })
  if (spaceId?.startsWith('partner:')) {
    await listPartnerSessions(spaceId.slice('partner:'.length)).catch(() => {})
  }
  emit()
  return res
}

async function addWorkspace(dirPath, name = '') {
  const cleanPath = String(dirPath || '').trim().replace(/[\\/]+$/, '')
  if (!cleanPath) return noe.settings?.workspaces || []
  const fallbackName = cleanPath.split(/[\\/]/).filter(Boolean).pop() || cleanPath
  const cleanName = String(name || fallbackName).trim() || fallbackName
  const cur = Array.isArray(noe.settings?.workspaces) ? noe.settings.workspaces : []
  const key = cleanPath.toLowerCase()
  const next = cur.some(w => String(w.path || '').toLowerCase() === key)
    ? cur.map(w => (String(w.path || '').toLowerCase() === key ? { ...w, name: cleanName } : w))
    : [{ path: cleanPath, name: cleanName, addedAt: Date.now() }, ...cur]
  const updated = await request('settings.update', { workspaces: next })
  noe.settings = updated
  notifyWorkbench()
  return updated?.workspaces || next
}

async function removeWorkspace(dirPath) {
  const key = String(dirPath || '').trim().replace(/[\\/]+$/, '').toLowerCase()
  const cur = Array.isArray(noe.settings?.workspaces) ? noe.settings.workspaces : []
  const next = cur.filter(w => String(w.path || '').replace(/[\\/]+$/, '').toLowerCase() !== key)
  const updated = await request('settings.update', { workspaces: next })
  noe.settings = updated
  notifyWorkbench()
  return updated?.workspaces || next
}

export const noe = {
  connected: false,
  failure: '',
  home: null,
  space: null,
  spaces: [],
  rows: [],
  allWorks: [],
  allSpacesMeta: [],
  allMaterials: [],
  workbenchTasks: [],
  workbenchCompleted: [],
  WORKBENCH_SPACE_ID,
  folders: [],
  desk: { items: [], pinned: [] },
  ideas: [],
  sessionsBySpace: {},
  partnerSessionsByPartner: {},
  partners: [],
  engines: [],
  inbox: {
    entries: [],
    counts: {
      itemAll: 0, itemTodo: 0, itemActive: 0, itemLater: 0, itemArchived: 0,
      msgAll: 0, msgReply: 0, msgFyi: 0, msgLater: 0, msgArchived: 0,
      totalActionable: 0,
    },
  },
  panorama: null,
  automations: [],
  idea: null,
  get activeArticleId() { return getActiveWorkId() },
  set activeArticleId(v) { setActiveWorkId(v) },
  settings: { speakingRate: 240, provider: 'magpie', policy: 'draft', autoCompactTokens: 0, disabledSkills: [], includeSharedSkills: false, workspaces: [] },
  get work() { return d.current?.hlink || null },
  get linked() { return !!(noe.connected && d.current?.hlink) },
  start, reconnect, request, call, on, refresh, refreshSessions, refreshPartners, refreshAutomations, newPartnerTopic,
  savePartner, deletePartner, resetPartnerDefault, listPartnerSessions, subagentRoles,
  refreshEngines, refreshInbox, updateInboxStatus, markInboxRead, markOriginRead, archiveAllInboxFyi, removeInboxEntry,
  fetchPanorama, setSessionEngine, setSessionWorkspace, addWorkspace, removeWorkspace,
  refreshWork, sync, mark, find, localDoc, conflict,
  openWork, deleteWork, openSpace, selectSpace, mountSpace, mountDefaultSpace, createWork,
  completeWork, checkoutWork, clearCompletedReceipts, reopenWork, setTaskStage, deriveWork, promoteChildWork, reorderWorkbenchTasks,
  materializeWork, syncTitleFileName, renameWork, moveWorkToFolder, saveSnapshot,
  getDefaultSpace, setDefaultSpace, moveWorkToSpace, ensureDefaultSpace,
  openIdea, newIdea, goHome, deskChange, prepare,
  convention, checkCites, move, versions, query, loadCorpus, loadFuel: loadCorpus
}
