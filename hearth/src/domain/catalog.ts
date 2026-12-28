import {Context, Service} from 'cordis'
import {DatabaseSync} from 'node:sqlite'
import {readFile} from 'node:fs/promises'
import {join} from 'node:path'
import {parseWorkFile, derivedId} from './works.ts'
import {plainText} from './markdown.ts'
import {now} from '../core/util.ts'

declare module 'cordis' {
  interface Context {
    catalog: Catalog
  }
}

export interface CatalogRow {
  id: string
  rel: string
  folder: string
  fileName: string
  title: string
  kind: string
  status: string
  topic: string | null
  parent: string | null
  hasId: boolean
  size: number
  mtimeMs: number
  version: string
  excerpt: string
}

const SCHEMA = 1

/**
 * Rebuildable per-space index at `.noeflare/catalog.sqlite`: work metadata plus a
 * trigram FTS5 table for Chinese full-text search. Deleting it loses nothing.
 */
export class Catalog extends Service {
  static inject = ['spaces']
  private dbs = new Map<string, DatabaseSync>()
  private lastSync = new Map<string, number>()
  private dirty = new Set<string>()
  private syncing = new Map<string, Promise<void>>()

  constructor(ctx: Context) {
    super(ctx, 'catalog')
    ctx.on('space/changed', (id: string, paths?: string[]) => {
      if (!Array.isArray(paths) || paths.length === 0 || paths.some(p => /\.(md|markdown|txt)$/i.test(p) || !p.includes('.'))) {
        this.dirty.add(id)
      }
    })
    ctx.effect(() => () => { for (const db of this.dbs.values()) db.close(); this.dbs.clear() }, 'catalog:close')
  }

  private async db(spaceId: string) {
    let db = this.dbs.get(spaceId)
    if (db) return db
    const file = join(await this.ctx.spaces.privateDir(spaceId), 'catalog.sqlite')
    db = new DatabaseSync(file)
    db.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL;')
    db.exec('CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT)')
    const v = db.prepare("SELECT value FROM meta WHERE key='schema'").get() as any
    if (!v || Number(v.value) !== SCHEMA) {
      db.exec('DROP TABLE IF EXISTS works; DROP TABLE IF EXISTS fts;')
      db.exec(`CREATE TABLE works (
        id TEXT PRIMARY KEY, rel TEXT UNIQUE NOT NULL, folder TEXT, file_name TEXT, title TEXT,
        kind TEXT, status TEXT, topic TEXT, parent TEXT, has_id INTEGER, size INTEGER,
        mtime REAL, version TEXT, excerpt TEXT, indexed_at REAL)`)
      db.exec("CREATE VIRTUAL TABLE fts USING fts5(id UNINDEXED, title, body, tokenize='trigram')")
      db.prepare("INSERT OR REPLACE INTO meta(key, value) VALUES ('schema', ?)").run(String(SCHEMA))
    }
    this.dbs.set(spaceId, db)
    return db
  }

  /** Incremental sync against the folder. Cheap when nothing changed. */
  async sync(spaceId: string, force = false) {
    const last = this.lastSync.get(spaceId) || 0
    if (!force && !this.dirty.has(spaceId) && now() - last < 3000) return
    const running = this.syncing.get(spaceId)
    if (running) return running
    const task = this.doSync(spaceId).finally(() => this.syncing.delete(spaceId))
    this.syncing.set(spaceId, task)
    return task
  }

  private async doSync(spaceId: string) {
    this.dirty.delete(spaceId)
    const db = await this.db(spaceId)
    const files = await this.ctx.spaces.scan(spaceId)
    const rows = db.prepare('SELECT id, rel, size, mtime FROM works').all() as any[]
    const present = new Set(files.map(f => f.rel))
    // Drop vanished paths first so a renamed file keeps its front-matter id.
    for (const r of rows) if (!present.has(r.rel)) this.remove(db, r.id)
    const known = new Map(rows.filter(r => present.has(r.rel)).map(r => [r.rel, r]))
    for (const f of files) {
      const row = known.get(f.rel)
      if (row && row.size === f.size && row.mtime === f.mtimeMs) continue
      await this.index(spaceId, db, f.rel, f.size, f.mtimeMs)
    }
    this.lastSync.set(spaceId, now())
  }

  private remove(db: DatabaseSync, id: string) {
    db.prepare('DELETE FROM works WHERE id = ?').run(id)
    db.prepare('DELETE FROM fts WHERE id = ?').run(id)
  }

  private async index(spaceId: string, db: DatabaseSync, rel: string, size: number, mtime: number) {
    let text: string
    try { text = await readFile(await this.ctx.spaces.resolve(spaceId, rel), 'utf8') } catch { return }
    const meta = parseWorkFile(rel, text)
    let id = meta.id
    // Copied files can carry a duplicate id; the second copy falls back to its path id.
    const clash = db.prepare('SELECT rel FROM works WHERE id = ?').get(id) as any
    if (clash && clash.rel !== rel) id = derivedId(rel)
    const old = db.prepare('SELECT id FROM works WHERE rel = ?').get(rel) as any
    if (old) this.remove(db, old.id)
    const body = plainText(meta.body)
    db.prepare(`INSERT OR REPLACE INTO works (id, rel, folder, file_name, title, kind, status, topic, parent, has_id, size, mtime, version, excerpt, indexed_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
      id, rel, meta.folder, meta.fileName, meta.title, meta.kind, meta.status, meta.topic ?? null, meta.parent ?? null,
      meta.hasId && id === meta.id ? 1 : 0, size, mtime, meta.version, body.slice(0, 240), now())
    db.prepare('INSERT INTO fts (id, title, body) VALUES (?, ?, ?)').run(id, meta.title, body)
  }

  /** Re-index one file right after the kernel wrote it. */
  async upsert(spaceId: string, rel: string) {
    const db = await this.db(spaceId)
    const {stat} = await import('node:fs/promises')
    const st = await stat(await this.ctx.spaces.resolve(spaceId, rel))
    await this.index(spaceId, db, rel, st.size, st.mtimeMs)
  }

  private toRow(r: any): CatalogRow {
    return {
      id: r.id, rel: r.rel, folder: r.folder, fileName: r.file_name, title: r.title, kind: r.kind, status: r.status,
      topic: r.topic, parent: r.parent, hasId: !!r.has_id, size: r.size, mtimeMs: r.mtime, version: r.version, excerpt: r.excerpt,
    }
  }

  async byId(spaceId: string, id: string): Promise<CatalogRow | null> {
    await this.sync(spaceId)
    const r = (await this.db(spaceId)).prepare('SELECT * FROM works WHERE id = ?').get(id)
    return r ? this.toRow(r) : null
  }

  async byRel(spaceId: string, rel: string): Promise<CatalogRow | null> {
    await this.sync(spaceId, true)
    const norm = rel.replace(/\\/g, '/').replace(/^\/+/, '')
    const r = (await this.db(spaceId)).prepare('SELECT * FROM works WHERE rel = ?').get(norm)
    return r ? this.toRow(r) : null
  }

  async list(spaceId: string, filter: {folder?: string, kind?: string, status?: string, query?: string, ids?: string[], limit?: number, offset?: number, sort?: 'mtime' | 'title'} = {}) {
    await this.sync(spaceId)
    const db = await this.db(spaceId)
    const where: string[] = []
    const args: any[] = []
    if (filter.folder !== undefined) {
      where.push('(w.folder = ? OR w.folder LIKE ?)')
      args.push(filter.folder, filter.folder + '/%')
    }
    if (filter.kind) { where.push('w.kind = ?'); args.push(filter.kind) }
    if (filter.status) { where.push('w.status = ?'); args.push(filter.status) }
    if (filter.ids?.length) { where.push(`w.id IN (${filter.ids.map(() => '?').join(',')})`); args.push(...filter.ids) }
    const q = (filter.query || '').trim()
    let from = 'works w'
    if (q) {
      if ([...q].length >= 3) {
        from = 'works w JOIN fts ON fts.id = w.id'
        where.push('fts MATCH ?')
        args.push('"' + q.replace(/"/g, '""') + '"')
      } else {
        from = 'works w JOIN fts ON fts.id = w.id'
        where.push('(fts.title LIKE ? OR fts.body LIKE ? OR w.rel LIKE ?)')
        args.push(`%${q}%`, `%${q}%`, `%${q}%`)
      }
    }
    const order = filter.sort === 'title' ? 'w.title COLLATE NOCASE' : 'w.mtime DESC'
    const limit = Math.min(Math.max(filter.limit ?? 200, 1), 2000)
    const offset = Math.max(filter.offset ?? 0, 0)
    const sql = `SELECT w.* FROM ${from} ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY ${order} LIMIT ? OFFSET ?`
    const total = (db.prepare(`SELECT COUNT(*) AS n FROM ${from} ${where.length ? 'WHERE ' + where.join(' AND ') : ''}`).get(...args) as any).n
    const items = (db.prepare(sql).all(...args, limit, offset) as any[]).map(r => this.toRow(r))
    return {total, items}
  }

  async stats(spaceId: string) {
    await this.sync(spaceId)
    const db = await this.db(spaceId)
    const rows = db.prepare('SELECT kind, status, COUNT(*) AS n FROM works GROUP BY kind, status').all() as any[]
    const out = {total: 0, article: 0, script: 0, note: 0, draft: 0, final: 0, archived: 0} as Record<string, number>
    for (const r of rows) { out.total += r.n; out[r.kind] = (out[r.kind] || 0) + r.n; out[r.status] = (out[r.status] || 0) + r.n }
    return out
  }
}
