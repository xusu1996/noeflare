import {Context, Service} from 'cordis'
import {readFile, stat} from 'node:fs/promises'
import {join} from 'node:path'
import {fail} from '../core/errors.ts'
import {readJSON, writeJSON, uuid, now, fromSwiftDate, KeyedMutex} from '../core/util.ts'

declare module 'cordis' {
  interface Context {
    fuel: FuelStore
  }
}

export interface Fuel {
  id: string
  qid: string
  text: string
  note: string
  context: string
  source: string
  sourceType: string
  originApp: string
  originTitle: string
  originUrl: string
  topic?: string
  form?: string
  createdAt: number
  owner: 'app' | 'hearth'
}

const normalizeForSearch = (s: string) => s.normalize('NFKC').toLowerCase().replace(/\s+/g, '')
const bigrams = (s: string) => {
  const t = normalizeForSearch(s)
  const out = new Set<string>()
  for (let i = 0; i < t.length - 1; i++) out.add(t.slice(i, i + 2))
  if (t.length === 1) out.add(t)
  return out
}

/**
 * The global corpus ("燃料"). The native app owns `clips.json` and remains its only
 * writer; Hearth reads it (reloading on change) and keeps its own additions in
 * `<dataDir>/fuel.json`. Citations use short, stable handles: `[@q-1a2b3c4d]`.
 */
export class FuelStore extends Service {
  private legacyFile: string | null
  private ownFile: string
  private cache: {mtime: number, items: Fuel[]} | null = null
  private ownCache: Fuel[] | null = null
  private qids = new Map<string, Fuel>()
  private lock = new KeyedMutex()

  constructor(ctx: Context, config: {dataDir: string, legacyDir?: string}) {
    super(ctx, 'fuel')
    this.legacyFile = config.legacyDir ? join(config.legacyDir, 'clips.json') : null
    this.ownFile = join(config.dataDir, 'fuel.json')
  }

  private fromClip(c: any, owner: 'app' | 'hearth'): Fuel {
    const created = typeof c.date === 'number' ? fromSwiftDate(c.date) : Number(c.createdAt) || 0
    return {
      id: String(c.id), qid: '', text: String(c.text || ''), note: String(c.note || ''), context: String(c.context || ''),
      source: String(c.source || ''), sourceType: String(c.sourceType || ''), originApp: String(c.originApp || ''),
      originTitle: String(c.originTitle || ''), originUrl: String(c.originUrl || ''),
      topic: c.topic || undefined, form: c.form || undefined, createdAt: created, owner,
    }
  }

  async all(): Promise<Fuel[]> {
    let appItems: Fuel[] = []
    if (this.legacyFile) {
      const st = await stat(this.legacyFile).catch(() => null)
      if (st && this.cache?.mtime === st.mtimeMs) appItems = this.cache.items
      else if (st) {
        try {
          const raw = JSON.parse(await readFile(this.legacyFile, 'utf8'))
          appItems = (Array.isArray(raw) ? raw : raw.clips || []).map((c: any) => this.fromClip(c, 'app'))
        } catch { appItems = this.cache?.items || [] }
        this.cache = {mtime: st.mtimeMs, items: appItems}
      }
    }
    if (!this.ownCache) {
      const data = await readJSON<{schema: number, items: any[]}>(this.ownFile, {schema: 1, items: []})
      this.ownCache = data.items.map(c => this.fromClip(c, 'hearth'))
    }
    const items = [...appItems, ...this.ownCache].sort((a, b) => b.createdAt - a.createdAt)
    this.assignQids(items)
    return items
  }

  /** Shortest unique hex prefix (min 8) per item, so handles stay stable as the corpus grows. */
  private assignQids(items: Fuel[]) {
    this.qids.clear()
    const hex = (f: Fuel) => f.id.replace(/[^0-9a-fA-F]/g, '').toLowerCase() || f.id.toLowerCase()
    const groups = new Map<string, Fuel[]>()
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

  async get(ref: string): Promise<Fuel> {
    const items = await this.all()
    const r = String(ref || '').trim().replace(/^\[@|\]$/g, '')
    const hit = this.qids.get(r.toLowerCase()) || items.find(f => f.id === r || f.id.toLowerCase() === r.toLowerCase())
    if (!hit) fail('E_NOT_FOUND', '语料不存在：' + ref)
    return hit!
  }

  async tryGet(ref: string) { try { return await this.get(ref) } catch { return null } }

  async list(filter: {query?: string, source?: string, hasNote?: boolean, limit?: number, offset?: number} = {}) {
    let items = await this.all()
    if (filter.source) items = items.filter(f => f.source === filter.source || f.sourceType === filter.source)
    if (filter.hasNote) items = items.filter(f => f.note.trim())
    if (filter.query?.trim()) items = (await this.search(filter.query, 2000)).map(x => x.fuel)
    const offset = filter.offset ?? 0, limit = Math.min(filter.limit ?? 100, 1000)
    return {total: items.length, items: items.slice(offset, offset + limit)}
  }

  /** Lightweight lexical ranking; good enough for personal corpora of a few thousand items. */
  async search(query: string, limit = 8) {
    const q = normalizeForSearch(query || '')
    if (!q) return []
    const qb = bigrams(q)
    const terms = (query || '').split(/[\s,，、]+/).map(normalizeForSearch).filter(Boolean)
    const scored = (await this.all()).map(fuel => {
      const text = normalizeForSearch(fuel.text), note = normalizeForSearch(fuel.note)
      const meta = normalizeForSearch([fuel.source, fuel.originTitle, fuel.topic || ''].join(' '))
      let score = 0
      if (text.includes(q)) score += 10
      if (note.includes(q)) score += 6
      if (meta.includes(q)) score += 3
      for (const t of terms) if (t.length > 1 && (text.includes(t) || note.includes(t))) score += 2
      const fb = bigrams(fuel.text + fuel.note)
      let overlap = 0
      for (const g of qb) if (fb.has(g)) overlap++
      score += qb.size ? (overlap / qb.size) * 5 : 0
      return {fuel, score}
    }).filter(x => x.score >= 1.5)
    scored.sort((a, b) => b.score - a.score || b.fuel.createdAt - a.fuel.createdAt)
    return scored.slice(0, limit)
  }

  /** Hearth-owned additions (e.g. "save this reply as fuel"). Never touches clips.json. */
  async add(input: {text: string, note?: string, source?: string, context?: string}) {
    if (!input.text?.trim()) fail('E_INVALID', '语料内容不能为空')
    return this.lock.run('own', async () => {
      const data = await readJSON<{schema: number, items: any[]}>(this.ownFile, {schema: 1, items: []})
      const raw = {id: uuid().toUpperCase(), text: input.text.trim(), note: input.note || '', source: input.source || 'Noe', context: input.context || '', sourceType: 'ai', createdAt: now()}
      data.items.unshift(raw)
      await writeJSON(this.ownFile, data)
      this.ownCache = null
      return this.get(raw.id)
    })
  }
}
