import {Context, Service} from 'cordis'
import {watch, type FSWatcher} from 'node:fs'
import {copyFile, readFile, stat} from 'node:fs/promises'
import {dirname, join} from 'node:path'
import {fail} from '../core/errors.ts'
import {exists, readJSON, writeJSON, uuid, now, fromSwiftDate, KeyedMutex, withFileLock} from '../core/util.ts'

declare module 'cordis' {
  interface Context {
    corpus: CorpusStore
  }
  interface Events {
    'corpus/changed'(info: {action: 'add' | 'update' | 'remove' | 'external', id?: string, qid?: string}): void
  }
}

export interface CorpusItem {
  id: string
  qid: string
  text: string
  note: string
  context: string
  source: string
  sourceType: string
  originApp: string
  originBundleID?: string
  originTitle: string
  originUrl: string
  tags?: string[]
  topic?: string
  form?: string
  createdAt: number
}

export function normalizeCorpusTag(raw: unknown): string {
  return String(raw ?? '').trim().replace(/^#+/, '').trim()
}

export function normalizeCorpusTags(raw: unknown): string[] {
  if (!Array.isArray(raw)) return []
  const seen = new Set<string>()
  const out: string[] = []
  for (const item of raw) {
    const t = normalizeCorpusTag(item)
    if (!t || seen.has(t)) continue
    seen.add(t)
    out.push(t)
  }
  return out
}

const normalizeForSearch = (s: string) => s.normalize('NFKC').toLowerCase().replace(/\s+/g, '')
const bigrams = (s: string) => {
  const t = normalizeForSearch(s)
  const out = new Set<string>()
  for (let i = 0; i < t.length - 1; i++) out.add(t.slice(i, i + 2))
  if (t.length === 1) out.add(t)
  return out
}

export interface CorpusConfig {
  dataDir: string
  /** Shared host data directory holding `corpus.json` (and legacy `clips.json`). */
  hostDir?: string
}

/**
 * Single Source of Truth for the user's global Corpus ("语料库").
 * Unifies legacy `clips.json` and `hearth/fuel.json` into one canonical `corpus.json`
 * shared atomically between the native OCR/Web capture host and Hearth plugins.
 * Citations use stable short handles: `[@q-1a2b3c4d]`.
 */
export class CorpusStore extends Service {
  static inject = ['spaces', 'catalog', 'works']
  private corpusFile: string
  private legacyClipsFile: string | null
  private legacyFuelFile: string
  private migrated = false
  private cache: {mtime: number, items: CorpusItem[]} | null = null
  private qids = new Map<string, CorpusItem>()
  private lock = new KeyedMutex()
  private watcher: FSWatcher | null = null

  constructor(ctx: Context, config: CorpusConfig) {
    super(ctx, 'corpus')
    const baseDir = config.hostDir || config.dataDir
    this.corpusFile = join(baseDir, 'corpus.json')
    this.legacyClipsFile = join(baseDir, 'clips.json')
    this.legacyFuelFile = join(config.dataDir, 'fuel.json')

    // Reversible debounced file watcher via Cordis effect so external OCR / mobile-bridge captures notify immediately
    ctx.effect(() => {
      let timer: NodeJS.Timeout | null = null
      try {
        const dir = dirname(this.corpusFile)
        this.watcher = watch(dir, (_ev, filename) => {
          if (!filename || filename === 'corpus.json' || filename === 'clips.json') {
            if (timer) clearTimeout(timer)
            timer = setTimeout(() => {
              timer = null
              this.cache = null
              this.ctx.emit('corpus/changed', {action: 'external'})
            }, 80)
          }
        })
        this.watcher.on('error', () => { this.watcher?.close(); this.watcher = null })
      } catch { /* best-effort watch */ }
      return () => {
        if (timer) { clearTimeout(timer); timer = null }
        this.watcher?.close(); this.watcher = null
      }
    }, 'corpus:watcher')
  }

  get filePath() { return this.corpusFile }

  private normalizeItem(c: any): CorpusItem {
    let created = Number(c.createdAt) || 0
    if (!created && typeof c.date === 'number') created = fromSwiftDate(c.date)
    if (!created || Number.isNaN(created)) created = now()
    let tags: string[]
    if (Array.isArray(c.tags)) {
      tags = normalizeCorpusTags(c.tags)
    } else if (c.tags === undefined && c.topic) {
      const single = normalizeCorpusTag(c.topic)
      tags = single ? [single] : []
    } else {
      tags = []
    }
    const topic = tags[0] || undefined
    return {
      id: String(c.id || uuid().toUpperCase()),
      qid: '',
      text: String(c.text || '').trim(),
      note: String(c.note || ''),
      context: String(c.context || ''),
      source: String(c.source || '语料捕捉'),
      sourceType: String(c.sourceType || 'screen'),
      originApp: String(c.originApp || ''),
      ...(c.originBundleID ? {originBundleID: String(c.originBundleID)} : {}),
      originTitle: String(c.originTitle || ''),
      originUrl: String(c.originUrl || ''),
      tags,
      ...(topic ? {topic} : {}),
      ...(c.form ? {form: String(c.form).trim()} : {}),
      createdAt: created,
    }
  }

  private async ensureMigrated(locked = false) {
    if (this.migrated) return
    this.migrated = true
    const hasCanonical = await exists(this.corpusFile)
    const hasLegacyClips = this.legacyClipsFile ? await exists(this.legacyClipsFile) : false
    const hasLegacyFuel = await exists(this.legacyFuelFile)
    if (hasCanonical && !hasLegacyFuel) return

    const run = async () => {
      const byId = new Map<string, CorpusItem>()
      const addRawList = (arr: any[]) => {
        for (const raw of arr) {
          if (!raw || !String(raw.text || '').trim()) continue
          const item = this.normalizeItem(raw)
          if (!byId.has(item.id)) byId.set(item.id, item)
        }
      }
      if (await exists(this.corpusFile)) {
        const cur = await readJSON<any>(this.corpusFile, [])
        addRawList(Array.isArray(cur) ? cur : (cur?.items || cur?.clips || []))
      }
      if (hasLegacyClips && this.legacyClipsFile) {
        try {
          const raw = JSON.parse(await readFile(this.legacyClipsFile, 'utf8'))
          addRawList(Array.isArray(raw) ? raw : (raw?.clips || []))
        } catch {}
      }
      if (hasLegacyFuel) {
        try {
          const raw = await readJSON<{items?: any[]}>(this.legacyFuelFile, {items: []})
          addRawList(raw.items || [])
        } catch {}
      }
      if (byId.size > 0 || !hasCanonical) {
        const merged = [...byId.values()].sort((a, b) => b.createdAt - a.createdAt)
        await writeJSON(this.corpusFile, merged)
      }
    }
    if (locked) await run()
    else await this.lock.run('corpus', run)
  }

  private async readDisk(): Promise<CorpusItem[]> {
    await this.ensureMigrated()
    const target = (await exists(this.corpusFile))
      ? this.corpusFile
      : (this.legacyClipsFile && await exists(this.legacyClipsFile) ? this.legacyClipsFile : null)
    if (!target) {
      this.qids.clear()
      return []
    }
    const st = await stat(target).catch(() => null)
    if (st && this.cache?.mtime === st.mtimeMs) return this.cache.items
    let items: CorpusItem[] = []
    try {
      const raw = JSON.parse(await readFile(target, 'utf8'))
      const arr = Array.isArray(raw) ? raw : (raw?.items || raw?.clips || [])
      items = arr.map((c: any) => this.normalizeItem(c)).filter((c: CorpusItem) => c.text.length > 0)
    } catch {
      items = this.cache?.items || []
    }
    items.sort((a, b) => b.createdAt - a.createdAt)
    this.assignQids(items)
    if (st) this.cache = {mtime: st.mtimeMs, items}
    return items
  }

  /**
   * Strict reader for mutating operations (`add`, `update`, `remove`).
   * Never swallows parse errors: backs up corrupted `corpus.json` and throws `E_CORRUPT`
   * so existing user quotes can never be silently overwritten by an empty array.
   */
  private async readDiskStrict(): Promise<CorpusItem[]> {
    await this.ensureMigrated(true)
    const target = (await exists(this.corpusFile))
      ? this.corpusFile
      : (this.legacyClipsFile && await exists(this.legacyClipsFile) ? this.legacyClipsFile : null)
    if (!target) {
      this.qids.clear()
      return []
    }
    const rawText = await readFile(target, 'utf8')
    let parsed: any
    try {
      parsed = JSON.parse(rawText)
    } catch {
      const backup = `${target}.corrupt-${now()}.json`
      await copyFile(target, backup).catch(() => {})
      fail('E_CORRUPT', `语料库文件已损坏，已阻止覆盖并备份至 ${backup}`)
    }
    const arr = Array.isArray(parsed) ? parsed : (parsed?.items ?? parsed?.clips)
    if (!Array.isArray(arr)) {
      const backup = `${target}.corrupt-${now()}.json`
      await copyFile(target, backup).catch(() => {})
      fail('E_CORRUPT', `语料库文件格式异常，已阻止覆盖并备份至 ${backup}`)
    }
    const items = arr.map((c: any) => this.normalizeItem(c)).filter((c: CorpusItem) => c.text.length > 0)
    items.sort((a, b) => b.createdAt - a.createdAt)
    this.assignQids(items)
    return items
  }

  private async writeDisk(items: CorpusItem[]) {
    const clean = items.map(({qid: _q, ...rest}) => rest)
    await writeJSON(this.corpusFile, clean)
    // Keep legacy clips.json synced if it already exists so older external scripts/helpers remain compatible
    if (this.legacyClipsFile && await exists(this.legacyClipsFile)) {
      await writeJSON(this.legacyClipsFile, clean).catch(() => {})
    }
    this.cache = null
  }

  /** Shortest unique hex prefix (min 8) per item, so handles stay stable as the corpus grows. */
  private assignQids(items: CorpusItem[]) {
    this.qids.clear()
    const hex = (f: CorpusItem) => f.id.replace(/[^0-9a-fA-F]/g, '').toLowerCase() || f.id.toLowerCase()
    const groups = new Map<string, CorpusItem[]>()
    for (const f of items) {
      const k = hex(f).slice(0, 8)
      groups.set(k, [...(groups.get(k) || []), f])
    }
    for (const [k, list] of groups) {
      if (list.length === 1) { list[0].qid = 'q-' + k; continue }
      for (let len = 9; len <= 32; len++) {
        const keys = list.map(f => hex(f).slice(0, len))
        if (new Set(keys).size === keys.length) { list.forEach((f, i) => { f.qid = 'q-' + keys[i] }); break }
      }
    }
    for (const f of items) this.qids.set(f.qid, f)
  }

  async all(): Promise<CorpusItem[]> {
    return this.readDisk()
  }

  async get(ref: string): Promise<CorpusItem> {
    const items = await this.all()
    const r = String(ref || '').trim().replace(/^\[@|\]$/g, '')
    const hit = this.qids.get(r.toLowerCase()) || items.find(f => f.id === r || f.id.toLowerCase() === r.toLowerCase())
    if (!hit) fail('E_NOT_FOUND', '语料不存在：' + ref)
    return hit!
  }

  async tryGet(ref: string) { try { return await this.get(ref) } catch { return null } }

  async list(filter: {query?: string, source?: string, sourceType?: string, topic?: string, tag?: string, tags?: string[], hasNote?: boolean, limit?: number, offset?: number} = {}) {
    let items = await this.all()
    if (filter.source) items = items.filter(f => f.source === filter.source || f.sourceType === filter.source)
    if (filter.sourceType) items = items.filter(f => f.sourceType === filter.sourceType)
    if (filter.topic) {
      const want = normalizeCorpusTag(filter.topic).toLowerCase()
      if (want) {
        items = items.filter(f =>
          (f.tags || []).some(t => t.toLowerCase().includes(want)) ||
          (f.topic || '').toLowerCase().includes(want)
        )
      }
    }
    if (filter.tag) {
      const want = normalizeCorpusTag(filter.tag).toLowerCase()
      if (want) {
        items = items.filter(f => (f.tags || []).some(t => t.toLowerCase() === want))
      }
    }
    if (Array.isArray(filter.tags) && filter.tags.length) {
      const wants = new Set(normalizeCorpusTags(filter.tags).map(t => t.toLowerCase()))
      if (wants.size) {
        items = items.filter(f => (f.tags || []).some(t => wants.has(t.toLowerCase())))
      }
    }
    if (filter.hasNote) items = items.filter(f => !!f.note.trim())
    if (filter.query?.trim()) items = (await this.search(filter.query, 2000)).map(x => x.item)
    const offset = filter.offset ?? 0
    const limit = Math.min(filter.limit ?? 100, 1000)
    return {total: items.length, items: items.slice(offset, offset + limit)}
  }

  /** Lexical + CJK bigram ranking across text, notes, source, tags and topic metadata. */
  async search(query: string, limit = 8) {
    const q = normalizeForSearch(query || '')
    if (!q) return []
    const qNoHash = q.replace(/^#+/, '')
    const qb = bigrams(q)
    const terms = (query || '').split(/[\s,，、]+/).map(normalizeForSearch).filter(Boolean)
    const scored = (await this.all()).map(item => {
      const text = normalizeForSearch(item.text), note = normalizeForSearch(item.note)
      const itemTags = item.tags || (item.topic ? [item.topic] : [])
      const meta = normalizeForSearch([item.source, item.originTitle, item.topic || '', ...itemTags].join(' '))
      let score = 0
      if (text.includes(q)) score += 10
      if (note.includes(q)) score += 6
      if (meta.includes(q) || (qNoHash && qNoHash !== q && itemTags.some(t => normalizeForSearch(t).includes(qNoHash)))) score += 3
      for (const t of terms) {
        const tNoHash = t.replace(/^#+/, '')
        if (t.length > 1 && (text.includes(t) || note.includes(t) || (tNoHash && meta.includes(tNoHash)))) score += 2
      }
      const fb = bigrams(item.text + item.note)
      let overlap = 0
      for (const g of qb) if (fb.has(g)) overlap++
      score += qb.size ? (overlap / qb.size) * 5 : 0
      return {item, score}
    }).filter(x => x.score >= 1.5)
    scored.sort((a, b) => b.score - a.score || b.item.createdAt - a.item.createdAt)
    return scored.slice(0, limit)
  }

  async add(input: {
    id?: string
    text: string
    note?: string
    source?: string
    sourceType?: string
    context?: string
    originApp?: string
    originBundleID?: string
    originTitle?: string
    originUrl?: string
    tags?: string[]
    topic?: string
    form?: string
    createdAt?: number
    date?: number
  }): Promise<CorpusItem & {created: boolean, duplicate: boolean}> {
    if (!input?.text?.trim()) fail('E_INVALID', '语料内容不能为空')
    return this.lock.run('corpus', async () => withFileLock(this.corpusFile + '.lock', async () => {
      const items = [...(await this.readDiskStrict())]
      const cleanText = input.text.trim()
      const dup = items.find(x =>
        (input.id && x.id === input.id) ||
        (x.text === cleanText && (!input.originUrl || x.originUrl === input.originUrl))
      )
      if (dup) return {...dup, created: false, duplicate: true}
      const resolvedCreatedAt = Number(input.createdAt) || (typeof input.date === 'number' ? fromSwiftDate(input.date) : 0) || now()
      const resolvedOriginApp = input.originApp !== undefined
        ? String(input.originApp)
        : ((!input.sourceType || input.sourceType === 'ai') ? 'NoefLare' : '')
      const createdItem = this.normalizeItem({
        id: input.id || uuid().toUpperCase(),
        text: cleanText,
        note: input.note || '',
        source: input.source || 'Noe 提炼',
        sourceType: input.sourceType || 'ai',
        context: input.context || '',
        originApp: resolvedOriginApp,
        ...(input.originBundleID ? {originBundleID: String(input.originBundleID)} : {}),
        originTitle: input.originTitle || '',
        originUrl: input.originUrl || '',
        ...(input.tags !== undefined ? {tags: input.tags} : {}),
        topic: input.topic,
        form: input.form,
        createdAt: resolvedCreatedAt,
      })
      items.unshift(createdItem)
      await this.writeDisk(items)
      const fresh = await this.get(createdItem.id)
      this.ctx.emit('corpus/changed', {action: 'add', id: fresh.id, qid: fresh.qid})
      return {...fresh, created: true, duplicate: false}
    }))
  }

  async update(ref: string, patch: {text?: string, note?: string, tags?: string[], topic?: string, form?: string, source?: string, originTitle?: string, originUrl?: string, context?: string}): Promise<CorpusItem> {
    const target = await this.get(ref)
    return this.lock.run('corpus', async () => withFileLock(this.corpusFile + '.lock', async () => {
      const items = [...(await this.readDiskStrict())]
      const idx = items.findIndex(x => x.id === target.id)
      if (idx < 0) fail('E_NOT_FOUND', '未找到该条语料：' + ref)
      const cur = items[idx]
      const nextText = patch.text !== undefined ? String(patch.text).trim() : cur.text
      if (!nextText) fail('E_INVALID', '语料原文不能为空')
      let nextTagsPatch: {tags?: string[], topic?: string} = {}
      if (patch.tags !== undefined) {
        const normTags = normalizeCorpusTags(patch.tags)
        nextTagsPatch = {tags: normTags, topic: normTags[0] || undefined}
      } else if (patch.topic !== undefined) {
        const cleanTopic = normalizeCorpusTag(patch.topic)
        nextTagsPatch = {tags: cleanTopic ? [cleanTopic] : [], topic: cleanTopic || undefined}
      }
      items[idx] = this.normalizeItem({
        ...cur,
        text: nextText,
        ...(patch.note !== undefined ? {note: String(patch.note)} : {}),
        ...nextTagsPatch,
        ...(patch.form !== undefined ? {form: String(patch.form).trim() || undefined} : {}),
        ...(patch.source !== undefined ? {source: String(patch.source).trim() || cur.source} : {}),
        ...(patch.originTitle !== undefined ? {originTitle: String(patch.originTitle).trim()} : {}),
        ...(patch.originUrl !== undefined ? {originUrl: String(patch.originUrl).trim()} : {}),
        ...(patch.context !== undefined ? {context: String(patch.context)} : {}),
      })
      await this.writeDisk(items)
      const fresh = await this.get(target.id)
      this.ctx.emit('corpus/changed', {action: 'update', id: fresh.id, qid: fresh.qid})
      return fresh
    }))
  }

  async remove(ref: string): Promise<boolean> {
    const target = await this.tryGet(ref)
    if (!target) return false
    return this.lock.run('corpus', async () => withFileLock(this.corpusFile + '.lock', async () => {
      const items = (await this.readDiskStrict()).filter(x => x.id !== target.id)
      await this.writeDisk(items)
      this.ctx.emit('corpus/changed', {action: 'remove', id: target.id, qid: target.qid})
      return true
    }))
  }

  async batchRemove(ids: string[]): Promise<{removed: number, removedIds: string[]}> {
    if (!Array.isArray(ids)) fail('E_INVALID', 'ids 必须是数组')
    const refs = [...new Set(ids.map(r => String(r || '').trim().replace(/^\[@|\]$/g, '').toLowerCase()).filter(Boolean))]
    if (!refs.length) return {removed: 0, removedIds: []}
    const refSet = new Set(refs)
    return this.lock.run('corpus', async () => withFileLock(this.corpusFile + '.lock', async () => {
      const items = await this.readDiskStrict()
      const removedIds: string[] = []
      const kept: CorpusItem[] = []
      for (const item of items) {
        if (refSet.has(item.id.toLowerCase()) || refSet.has(item.qid.toLowerCase())) {
          removedIds.push(item.id)
        } else {
          kept.push(item)
        }
      }
      if (removedIds.length > 0) {
        await this.writeDisk(kept)
        this.ctx.emit('corpus/changed', {action: 'remove'})
      }
      return {removed: removedIds.length, removedIds}
    }))
  }

  async batchTag(input: {ids: string[], addTags?: string[], removeTags?: string[]}): Promise<{updated: number, items: CorpusItem[]}> {
    if (!Array.isArray(input?.ids)) fail('E_INVALID', 'ids 必须是数组')
    const refs = [...new Set(input.ids.map(r => String(r || '').trim().replace(/^\[@|\]$/g, '').toLowerCase()).filter(Boolean))]
    if (!refs.length) return {updated: 0, items: []}
    const refSet = new Set(refs)
    const toAdd = normalizeCorpusTags(input.addTags)
    const toRemoveLower = new Set(normalizeCorpusTags(input.removeTags).map(t => t.toLowerCase()))
    if (!toAdd.length && !toRemoveLower.size) return {updated: 0, items: []}
    return this.lock.run('corpus', async () => withFileLock(this.corpusFile + '.lock', async () => {
      const items = await this.readDiskStrict()
      const updatedIds: string[] = []
      const nextItems = items.map(item => {
        if (!refSet.has(item.id.toLowerCase()) && !refSet.has(item.qid.toLowerCase())) return item
        const curTags = normalizeCorpusTags(item.tags ?? (item.topic ? [item.topic] : []))
        const kept = curTags.filter(t => !toRemoveLower.has(t.toLowerCase()))
        const merged = normalizeCorpusTags([...kept, ...toAdd])
        const changed = merged.length !== curTags.length || merged.some((t, i) => t !== curTags[i])
        if (!changed) return item
        updatedIds.push(item.id)
        return this.normalizeItem({
          ...item,
          tags: merged,
          topic: merged[0] || undefined,
        })
      })
      if (updatedIds.length > 0) {
        await this.writeDisk(nextItems)
        this.assignQids(nextItems)
        this.ctx.emit('corpus/changed', {action: 'update'})
      }
      const updatedIdSet = new Set(updatedIds)
      return {
        updated: updatedIds.length,
        items: nextItems.filter(x => updatedIdSet.has(x.id)),
      }
    }))
  }

  /** Collect backlinks across all works in a space for a given corpus qid. */
  async backlinks(spaceId: string, refOrQid: string) {
    const item = await this.get(refOrQid)
    const {items} = await this.ctx.catalog.list(spaceId, {limit: 500})
    const ref = item.qid.replace(/^\[@|\]$/g, '').toLowerCase()
    const re = new RegExp(`\\[@${ref.replace(/[^a-z0-9-]/g, '')}\\]`, 'gi')
    const backlinks: {workId: string, title: string, rel: string, count: number, snippets: string[], updatedAt?: number}[] = []
    for (const row of items) {
      try {
        const doc = await this.ctx.works.read(spaceId, row.id)
        const matches = [...doc.body.matchAll(re)]
        if (!matches.length) continue
        const snippets = matches.slice(0, 3).map(m => {
          const start = Math.max(0, (m.index || 0) - 45)
          const end = Math.min(doc.body.length, (m.index || 0) + m[0].length + 25)
          return (start > 0 ? '…' : '') + doc.body.slice(start, end).replace(/\s+/g, ' ').trim() + (end < doc.body.length ? '…' : '')
        })
        backlinks.push({workId: doc.id, title: doc.title, rel: doc.rel, count: matches.length, snippets, updatedAt: doc.mtimeMs})
      } catch { /* skip unreadable */ }
    }
    return {qid: item.qid, id: item.id, totalWorks: backlinks.length, backlinks}
  }
}
