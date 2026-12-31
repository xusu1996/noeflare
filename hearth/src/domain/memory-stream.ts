import {Context, Service} from 'cordis'
import {existsSync, mkdirSync} from 'node:fs'
import {copyFile, mkdir, readFile, stat, unlink, writeFile} from 'node:fs/promises'
import {basename, extname, isAbsolute, join, relative, resolve} from 'node:path'
import {DatabaseSync} from 'node:sqlite'
import {fail} from '../core/errors.ts'
import {atomicWrite, KeyedMutex, now, sanitizeFileStem, sha, shortId, uuid} from '../core/util.ts'
import {plainText, splitFrontMatter} from './markdown.ts'
import {isIsolatedTempDir, type StorageSlots} from './storage-slots.ts'
import {WORKBENCH_SPACE_ID} from './spaces.ts'
import type {CorpusItem} from './corpus.ts'

declare module 'cordis' {
  interface Context {
    memoryStream: MemoryStore
  }
  interface Events {
    'memory/changed'(info: {action: string, id?: string, workId?: string, childId?: string, completed?: boolean}): void
  }
}

export type MemoryBlockKind = 'note' | 'media' | 'doc' | 'composite'

export interface MemoryMediaItem {
  relPath?: string
  absPath?: string
  externalUrl?: string
  mime?: string
  fileName?: string
  mediaType?: 'image' | 'video' | 'audio' | 'other'
  size?: number
  width?: number
  height?: number
  durationSec?: number
}

export interface MemoryMediaUpload {
  dataUrl?: string
  base64?: string
  srcPath?: string
  sourcePath?: string
  fileName?: string
  mime?: string
  mediaType?: 'image' | 'video' | 'audio' | 'other'
  width?: number
  height?: number
  durationSec?: number
}

export interface MemoryBlock {
  id: string
  blockKind: MemoryBlockKind
  title: string
  body: string
  bodyPreview: string
  relPath: string
  absPath: string
  media: MemoryMediaItem[]
  childrenIds: string[]
  children?: MemoryBlock[]
  parentId: string | null
  tags: string[]
  sourceMeta: Record<string, any>
  activeWorkId: string | null
  createdAt: number
  updatedAt: number
  archived: boolean
}

export interface MemoryListResult {
  items: MemoryBlock[]
  total: number
  tags: Array<{tag: string, count: number}>
}

export interface MemoryMergeResult {
  composite: MemoryBlock
  undoPayload: {
    mode: 'created_composite' | 'appended_to_composite'
    compositeId: string
    addedChildIds: string[]
  }
}

export interface MemoryExtractResult {
  extracted: MemoryBlock
  composite: MemoryBlock | null
  unwrappedLastChildId?: string
}

const IMAGE_EXT_MIMES: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.avif': 'image/avif',
  '.bmp': 'image/bmp',
}

const VIDEO_EXT_MIMES: Record<string, string> = {
  '.mp4': 'video/mp4',
  '.mov': 'video/quicktime',
  '.webm': 'video/webm',
  '.m4v': 'video/mp4',
  '.mkv': 'video/x-matroska',
}

const AUDIO_EXT_MIMES: Record<string, string> = {
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.m4a': 'audio/mp4',
  '.flac': 'audio/flac',
  '.aac': 'audio/aac',
  '.ogg': 'audio/ogg',
  '.opus': 'audio/opus',
}

const MIME_TO_EXT: Record<string, string> = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/webp': '.webp',
  'image/gif': '.gif',
  'image/svg+xml': '.svg',
  'image/avif': '.avif',
  'image/bmp': '.bmp',
  'video/mp4': '.mp4',
  'video/quicktime': '.mov',
  'video/webm': '.webm',
  'video/x-m4v': '.m4v',
  'video/x-matroska': '.mkv',
  'audio/mpeg': '.mp3',
  'audio/mp3': '.mp3',
  'audio/wav': '.wav',
  'audio/x-wav': '.wav',
  'audio/mp4': '.m4a',
  'audio/x-m4a': '.m4a',
  'audio/flac': '.flac',
  'audio/aac': '.aac',
  'audio/ogg': '.ogg',
  'audio/opus': '.opus',
  'application/pdf': '.pdf',
  'text/plain': '.txt',
  'text/markdown': '.md',
}

const SAFE_EXT_RE = /^\.[a-z0-9][a-z0-9._-]{0,15}$/i
const VALID_BLOCK_KINDS = new Set<MemoryBlockKind>(['note', 'media', 'doc', 'composite'])

function classifyMedia(extCandidate: string, mimeCandidate: string): {ext: string, mime: string, mediaType: 'image' | 'video' | 'audio' | 'other'} {
  const cleanMime = String(mimeCandidate || '').trim().toLowerCase()
  let ext = String(extCandidate || '').trim().toLowerCase()
  if (!ext && cleanMime) ext = MIME_TO_EXT[cleanMime] || ''
  if (!ext || !SAFE_EXT_RE.test(ext)) ext = '.bin'

  if (IMAGE_EXT_MIMES[ext]) return {ext, mime: IMAGE_EXT_MIMES[ext], mediaType: 'image'}
  if (VIDEO_EXT_MIMES[ext]) return {ext, mime: VIDEO_EXT_MIMES[ext], mediaType: 'video'}
  if (AUDIO_EXT_MIMES[ext]) return {ext, mime: AUDIO_EXT_MIMES[ext], mediaType: 'audio'}
  if (cleanMime.startsWith('image/')) return {ext, mime: cleanMime, mediaType: 'image'}
  if (cleanMime.startsWith('video/')) return {ext, mime: cleanMime, mediaType: 'video'}
  if (cleanMime.startsWith('audio/')) return {ext, mime: cleanMime, mediaType: 'audio'}
  return {ext, mime: cleanMime && cleanMime.includes('/') ? cleanMime : 'application/octet-stream', mediaType: 'other'}
}

export function normalizeMemoryTag(raw: unknown): string {
  return String(raw ?? '').trim().replace(/^#+/, '').trim().slice(0, 48)
}

export function normalizeMemoryTags(raw: unknown): string[] {
  if (!Array.isArray(raw)) return []
  const seen = new Set<string>()
  const out: string[] = []
  for (const item of raw) {
    const t = normalizeMemoryTag(item)
    if (!t) continue
    const key = t.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    out.push(t)
  }
  return out
}

export function extractHashtagsFromBody(body: string): string[] {
  const text = String(body || '')
  if (!text.includes('#')) return []
  const out: string[] = []
  const seen = new Set<string>()
  // Match #tag preceded by start-of-line, whitespace, or CJK/opening punctuation; never matches Markdown headings (`# Title`) or URLs.
  const re = /(?:^|[\s\u3000(（\[【,，。;；!！?？：」》”’])#([^\s#.,，。;；:：!！?？)）\]】"'"'<>`]{1,40})/gu
  for (const m of text.matchAll(re)) {
    const tag = normalizeMemoryTag(m[1])
    if (!tag) continue
    // Ignore pure CSS hex colors like #fff / #ffffff
    if (/^[0-9a-f]{3}$|^[0-9a-f]{6}$/i.test(tag)) continue
    const key = tag.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    out.push(tag)
  }
  return out
}

function makeBodyPreview(body: string, maxLen = 280): string {
  const cleaned = plainText(String(body || ''))
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
  if (cleaned.length <= maxLen) return cleaned
  return cleaned.slice(0, maxLen).trimEnd() + '…'
}

function deriveTitle(explicitTitle: unknown, body: string, media: MemoryMediaItem[], blockKind: MemoryBlockKind): string {
  const t = typeof explicitTitle === 'string' ? explicitTitle.trim() : ''
  if (t) return t.slice(0, 120)
  const rawBody = String(body || '').trim()
  if (rawBody) {
    const h1 = /^#\s+(.+)$/m.exec(rawBody)
    if (h1?.[1]?.trim()) return h1[1].trim().slice(0, 120)
    const firstLine = rawBody
      .split(/\r?\n/)
      .map(l => l.replace(/^#{1,6}\s+/, '').replace(/^>\s*/, '').replace(/^[-*+]\s+/, '').trim())
      .find(Boolean)
    if (firstLine) {
      return firstLine.length > 48 ? firstLine.slice(0, 48).trimEnd() + '…' : firstLine
    }
  }
  if (media.length > 0) {
    const fn = String(media[0]?.fileName || '').trim()
    if (fn) {
      const stem = fn.replace(/\.[^.\/\\]+$/, '').trim()
      if (stem) return stem.slice(0, 80)
    }
    if (media[0]?.mediaType === 'image') return '[图片]'
    if (media[0]?.mediaType === 'video') return '[视频]'
    if (media[0]?.mediaType === 'audio') return '[音频]'
    return '[附件]'
  }
  return blockKind === 'composite' ? '组合记忆' : '未命名记忆'
}

function inferBlockKind(opts: {
  explicitKind?: unknown
  body: string
  media: MemoryMediaItem[]
  childrenIds: string[]
  sourceOrigin?: string
}): MemoryBlockKind {
  if (opts.childrenIds.length > 0) return 'composite'
  if (opts.explicitKind && VALID_BLOCK_KINDS.has(opts.explicitKind as MemoryBlockKind)) {
    return opts.explicitKind as MemoryBlockKind
  }
  if (opts.media.length > 0) return 'media'
  if (opts.sourceOrigin === 'work') return 'doc'
  if (opts.body.length >= 400 || /^#{1,2}\s+\S/m.test(opts.body)) return 'doc'
  return 'note'
}

function normalizeForSearch(s: string): string {
  return String(s || '').normalize('NFKC').toLowerCase().replace(/\s+/g, '')
}

function bigrams(s: string): Set<string> {
  const t = normalizeForSearch(s)
  const out = new Set<string>()
  for (let i = 0; i < t.length - 1; i++) out.add(t.slice(i, i + 2))
  if (t.length === 1) out.add(t)
  return out
}

function cosineSimilarityBlob(queryEmbedding: Float32Array | null | undefined, blob: unknown): number {
  if (!queryEmbedding || !queryEmbedding.length || !blob) return 0
  let bytes: Uint8Array | null = null
  if (blob instanceof Uint8Array) bytes = blob
  else if (Buffer.isBuffer(blob)) bytes = blob
  if (!bytes || bytes.byteLength < 4 || bytes.byteLength % 4 !== 0) return 0
  const dim = bytes.byteLength / 4
  if (dim !== queryEmbedding.length) return 0
  const vec = new Float32Array(bytes.buffer, bytes.byteOffset, dim)
  let dot = 0
  let normA = 0
  let normB = 0
  for (let i = 0; i < dim; i++) {
    const a = queryEmbedding[i]
    const b = vec[i]
    dot += a * b
    normA += a * a
    normB += b * b
  }
  if (normA <= 0 || normB <= 0) return 0
  return dot / (Math.sqrt(normA) * Math.sqrt(normB))
}

function yamlStr(v: string): string {
  return JSON.stringify(String(v ?? ''))
}

export function serializeMemoryMarkdown(meta: {
  id: string
  blockKind: MemoryBlockKind
  title: string
  createdAt: number
  updatedAt: number
  tags: string[]
  source?: string
  children: string[]
}, body: string): string {
  const lines = [
    `id: ${meta.id}`,
    `blockKind: ${meta.blockKind}`,
    `title: ${yamlStr(meta.title)}`,
    `createdAt: ${Math.round(meta.createdAt)}`,
    `updatedAt: ${Math.round(meta.updatedAt)}`,
    `tags: ${JSON.stringify(meta.tags || [])}`,
    `source: ${yamlStr(meta.source || 'memory')}`,
    `children: ${JSON.stringify(meta.children || [])}`,
  ]
  return `---\n${lines.join('\n')}\n---\n${body}`
}

export function parseMemoryMarkdownBody(rawText: string): string {
  const {body} = splitFrontMatter(String(rawText ?? ''))
  return body
}

function datePrefix(ms: number): string {
  const d = new Date(ms || Date.now())
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

function safeJsonParse<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== 'string' || !raw) return fallback
  try { return JSON.parse(raw) as T } catch { return fallback }
}

function isInsideDir(filePath: string, dirPath: string): boolean {
  if (!filePath || !dirPath) return false
  const rel = relative(resolve(dirPath), resolve(filePath))
  return Boolean(rel && !rel.startsWith('..') && !isAbsolute(rel))
}

interface MemoryRow {
  id: string
  block_kind: string
  title: string
  body_preview: string
  rel_path: string
  abs_path: string
  media_json: string
  children_ids_json: string
  parent_id: string | null
  tags_json: string
  source_meta_json: string
  embedding_blob: Uint8Array | null
  active_work_id: string | null
  created_at: number
  updated_at: number
  archived: number
}

export interface MemoryStoreConfig {
  dataDir: string
}

/**
 * Unified Local-First Memory Store (`ctx.memoryStream`):
 * - Real Markdown (`.md`) files with YAML FrontMatter in `storageSlots.resolveSlotDir('memory')`
 * - Native `node:sqlite` (`DatabaseSync`) index at `<dataDir>/memory.sqlite`
 * - Lossless idempotent unification of legacy `corpus` items & space `works`
 * - 100% pure physical Lego card assembly (`merge` / `reorderChildren` / `extractChild`)
 * - Bidirectional sync with `workbench:default` (`openOnDesk` + `work/changed` / `work/completed`)
 *
 * STRICT LAZY CREATION: never creates `~/Documents/Susie/记忆` on boot; directory creation
 * occurs ONLY when writing a native memory block or uploaded media.
 */
export class MemoryStore extends Service {
  static inject = ['storageSlots', 'spaces', 'catalog', 'works', 'corpus']
  private dataDir: string
  private dbPath: string
  private dbConn: DatabaseSync | null = null
  private lock = new KeyedMutex()
  private disposed = false
  private migrationPromise: Promise<void> | null = null
  private pendingSyncs = new Set<Promise<void>>()
  private migratedSpaces = new Set<string>()
  private corpusSyncedOnce = false

  constructor(ctx: Context, opts: MemoryStoreConfig) {
    super(ctx, 'memoryStream')
    this.dataDir = opts.dataDir
    this.dbPath = join(opts.dataDir, 'memory.sqlite')

    // Explicit DB close on Cordis fiber dispose -> zero EBUSY on Windows NTFS safeRm
    ctx.effect(() => {
      this.disposed = false
      return () => {
        this.disposed = true
        if (this.dbConn) {
          try { this.dbConn.close() } catch {}
          this.dbConn = null
        }
      }
    }, 'memoryStream:close')

    // Live bridges: corpus changes & workbench reverse sync
    ctx.effect(() => {
      const offCorpus = ctx.on('corpus/changed', (ev: any) => {
        if (this.disposed) return
        this.trackSync(this.handleCorpusEvent(ev))
      })
      const offWorkChanged = ctx.on('work/changed', (spaceId: string, workId: string, info: any) => {
        if (this.disposed) return
        this.trackSync(this.handleWorkChanged(spaceId, workId, info))
      })
      const offWorkCompleted = ctx.on('work/completed' as any, (ev: any) => {
        if (this.disposed) return
        this.trackSync(this.handleWorkCompleted(ev))
      })
      const offWorkDeleted = ctx.on('work/deleted' as any, (ev: any) => {
        if (this.disposed) return
        this.trackSync(this.handleWorkDeleted(ev))
      })
      return () => {
        offCorpus()
        offWorkChanged()
        offWorkCompleted()
        offWorkDeleted()
      }
    }, 'memoryStream:events')

    // Non-blocking idempotent boot migration (deferred cleanly to avoid racing with immediate CorpusStore boot migration, never creates ~/Documents/Susie/记忆)
    ctx.effect(() => {
      const bootTimer = setTimeout(() => {
        if (!this.disposed) {
          void this.migrateLegacy().catch(() => {})
        }
      }, 150)
      bootTimer.unref?.()
      return () => clearTimeout(bootTimer)
    }, 'memoryStream:boot-migrate')
  }

  get filePath(): string {
    return this.dbPath
  }

  private trackSync(p: Promise<void>) {
    const wrapped = p.catch(() => {}).finally(() => {
      this.pendingSyncs.delete(wrapped)
    })
    this.pendingSyncs.add(wrapped)
  }

  async flushPendingSyncs(): Promise<void> {
    while (this.pendingSyncs.size > 0) {
      await Promise.allSettled([...this.pendingSyncs])
    }
  }

  private db(): DatabaseSync {
    if (this.disposed) fail('E_UNAVAILABLE', '记忆存储已关闭')
    if (this.dbConn) return this.dbConn
    mkdirSync(this.dataDir, {recursive: true})
    const db = new DatabaseSync(this.dbPath)
    db.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL;')
    db.exec(`
      CREATE TABLE IF NOT EXISTS memory_blocks (
        id TEXT PRIMARY KEY,
        block_kind TEXT NOT NULL DEFAULT 'note',
        title TEXT NOT NULL DEFAULT '',
        body_preview TEXT NOT NULL DEFAULT '',
        rel_path TEXT NOT NULL DEFAULT '',
        abs_path TEXT NOT NULL DEFAULT '',
        media_json TEXT NOT NULL DEFAULT '[]',
        children_ids_json TEXT NOT NULL DEFAULT '[]',
        parent_id TEXT DEFAULT NULL,
        tags_json TEXT NOT NULL DEFAULT '[]',
        source_meta_json TEXT NOT NULL DEFAULT '{}',
        embedding_blob BLOB DEFAULT NULL,
        active_work_id TEXT DEFAULT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        archived INTEGER NOT NULL DEFAULT 0
      );
      CREATE INDEX IF NOT EXISTS idx_memory_blocks_top
        ON memory_blocks(parent_id, archived, updated_at DESC, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_memory_blocks_active_work
        ON memory_blocks(active_work_id);
      CREATE INDEX IF NOT EXISTS idx_memory_blocks_updated
        ON memory_blocks(updated_at DESC, created_at DESC);
    `)
    this.dbConn = db
    return db
  }

  private getStorageSlots(): StorageSlots | undefined {
    return this.ctx.get('storageSlots') as StorageSlots | undefined
  }

  /**
   * Resolve native Memory `.md` storage directory.
   * Respects `storageSlots` override / explicit `homeRoot`, while isolating headless temp
   * test runs (`isIsolatedTempDir`) so selftests never pollute real `~/Documents/Susie/记忆`.
   */
  resolveMemoryDirSync(subCategory?: string): string {
    const slots = this.getStorageSlots()
    const explicitOverride = slots?.getSlotOverride('memory')
    if (explicitOverride || slots?.hasExplicitHomeRoot() || !isIsolatedTempDir(this.dataDir)) {
      if (slots) return slots.resolveSlotDirSync('memory', subCategory)
    }
    const base = join(this.dataDir, 'memory-blocks')
    return subCategory ? join(base, ...subCategory.split('/')) : base
  }

  async resolveMemoryDir(subCategory?: string, opts?: {ensure?: boolean}): Promise<string> {
    const slots = this.getStorageSlots()
    const explicitOverride = slots?.getSlotOverride('memory')
    if (explicitOverride || slots?.hasExplicitHomeRoot() || !isIsolatedTempDir(this.dataDir)) {
      if (slots) return slots.resolveSlotDir('memory', subCategory, opts)
    }
    const dir = this.resolveMemoryDirSync(subCategory)
    if (opts?.ensure) await mkdir(dir, {recursive: true})
    return dir
  }

  // ── Stable Dedupe IDs ─────────────────────────────────────────────────────

  static corpusBlockId(corpusId: string): string {
    return 'mem_c_' + sha(String(corpusId || ''), 12)
  }

  static workBlockId(spaceId: string, workId: string): string {
    return 'mem_w_' + sha(`${spaceId}:${workId}`, 12)
  }

  // ── Row Hydration ─────────────────────────────────────────────────────────

  private rowToBlockBase(r: MemoryRow): MemoryBlock {
    const rawKind = String(r.block_kind || 'note') as MemoryBlockKind
    const blockKind: MemoryBlockKind = VALID_BLOCK_KINDS.has(rawKind) ? rawKind : 'note'
    const media = safeJsonParse<MemoryMediaItem[]>(r.media_json, [])
    const childrenIds = safeJsonParse<string[]>(r.children_ids_json, [])
    const tags = normalizeMemoryTags(safeJsonParse<string[]>(r.tags_json, []))
    const sourceMeta = safeJsonParse<Record<string, any>>(r.source_meta_json, {})
    const fallbackBody = typeof sourceMeta.fullBody === 'string' ? sourceMeta.fullBody : String(r.body_preview || '')
    return {
      id: String(r.id),
      blockKind,
      title: String(r.title || ''),
      body: fallbackBody,
      bodyPreview: String(r.body_preview || ''),
      relPath: String(r.rel_path || ''),
      absPath: String(r.abs_path || ''),
      media: Array.isArray(media) ? media : [],
      childrenIds: Array.isArray(childrenIds) ? childrenIds : [],
      parentId: r.parent_id ? String(r.parent_id) : null,
      tags,
      sourceMeta: sourceMeta && typeof sourceMeta === 'object' ? sourceMeta : {},
      activeWorkId: r.active_work_id ? String(r.active_work_id) : null,
      createdAt: Number(r.created_at) || 0,
      updatedAt: Number(r.updated_at) || 0,
      archived: Boolean(r.archived),
    }
  }

  private async readFullBodyForRow(r: MemoryRow, base?: MemoryBlock): Promise<string> {
    const b = base || this.rowToBlockBase(r)
    // 1. Read directly from disk `.md` when absPath points to a Markdown/text file
    if (b.absPath && /\.(md|markdown|txt)$/i.test(b.absPath) && existsSync(b.absPath)) {
      try {
        const raw = await readFile(b.absPath, 'utf8')
        return parseMemoryMarkdownBody(raw)
      } catch {}
    }
    // 2. Corpus-origin items keep verbatim fullBody in sourceMeta (or live corpus fallback)
    if (typeof b.sourceMeta?.fullBody === 'string') {
      return b.sourceMeta.fullBody
    }
    if (b.sourceMeta?.origin === 'corpus' && b.sourceMeta?.corpusId) {
      const item = await this.ctx.corpus.tryGet(String(b.sourceMeta.corpusId))
      if (item) return item.text || item.note || ''
    }
    return b.bodyPreview
  }

  private getRow(id: string): MemoryRow | null {
    const clean = String(id || '').trim()
    if (!clean) return null
    const row = this.db().prepare('SELECT * FROM memory_blocks WHERE id = ?').get(clean) as MemoryRow | undefined
    return row || null
  }

  private emitChanged(info: {action: string, id?: string, workId?: string, childId?: string, completed?: boolean}) {
    if (this.disposed) return
    this.ctx.emit('memory/changed', info)
  }

  // ── Idempotent Lossless Legacy Migration (corpus + works) ─────────────────

  async migrateLegacy(opts: {force?: boolean} = {}): Promise<void> {
    if (this.disposed) return
    if (this.migrationPromise && !opts.force) {
      await this.migrationPromise
      // Still catch any spaces mounted AFTER boot
      await this.migrateMountedSpaces(false)
      return
    }
    const task = (async () => {
      await this.migrateCorpusItems(opts.force === true)
      await this.migrateMountedSpaces(opts.force === true)
    })().finally(() => {
      if (this.migrationPromise === task) this.migrationPromise = null
    })
    this.migrationPromise = task
    await task
  }

  private async migrateCorpusItems(force: boolean): Promise<void> {
    if (this.disposed) return
    if (this.corpusSyncedOnce && !force) return
    this.corpusSyncedOnce = true
    try {
      // Avoid creating an empty corpus.json if none of corpus/clips/fuel exist yet
      const corpusFile = this.ctx.corpus.filePath
      const corpusDir = resolve(corpusFile, '..')
      const hasAnyCorpusFile =
        existsSync(corpusFile) ||
        existsSync(join(corpusDir, 'clips.json')) ||
        existsSync(join(this.dataDir, 'fuel.json'))
      if (!hasAnyCorpusFile) return
      const items = await this.ctx.corpus.all()
      for (const item of items) {
        if (this.disposed) return
        this.upsertFromCorpusItemSync(item, {fromMigration: true})
      }
    } catch {
      this.corpusSyncedOnce = false
    }
  }

  private async migrateMountedSpaces(force: boolean): Promise<void> {
    if (this.disposed) return
    try {
      const spaces = await this.ctx.spaces.list()
      const memDir = this.resolveMemoryDirSync()
      const db = this.db()
      for (const sp of spaces) {
        if (this.disposed) return
        if (!sp.available || !existsSync(sp.path)) continue
        if (sp.id === WORKBENCH_SPACE_ID || sp.id.startsWith('workbench:')) continue
        if (!force && this.migratedSpaces.has(sp.id)) continue
        this.migratedSpaces.add(sp.id)
        const listed = await this.ctx.catalog.list(sp.id, {limit: 1000}).catch(() => ({items: [] as any[]}))
        for (const row of listed.items || []) {
          if (this.disposed) return
          if (!row?.id || !row?.rel) continue
          if (row.rel === 'AGENTS.md' || row.rel === 'NOEFLARE.md') continue
          const absPath = resolve(sp.path, row.rel)
          if (isInsideDir(absPath, memDir)) continue
          if (String(row.id).startsWith('mem_')) continue
          const linkedByActiveDesk = db
            .prepare('SELECT id FROM memory_blocks WHERE active_work_id = ? AND archived = 0 LIMIT 1')
            .get(row.id)
          if (linkedByActiveDesk) continue
          await this.upsertFromWorkRow(sp.id, sp.name, sp.path, row, {fromMigration: true})
        }
      }
    } catch {}
  }

  private corpusItemToMedia(item: CorpusItem): MemoryMediaItem[] {
    if (!item.media) return []
    const m = item.media
    const mt = item.mediaType && item.mediaType !== 'text'
      ? item.mediaType
      : classifyMedia(extname(m.fileName || m.relPath || ''), m.mime || '').mediaType
    return [{
      ...(m.relPath ? {relPath: m.relPath} : {}),
      ...(m.absPath ? {absPath: m.absPath} : {}),
      ...(m.externalUrl ? {externalUrl: m.externalUrl} : {}),
      ...(m.mime ? {mime: m.mime} : {}),
      ...(m.fileName ? {fileName: m.fileName} : {}),
      mediaType: mt,
      ...(m.size !== undefined ? {size: m.size} : {}),
      ...(m.width !== undefined ? {width: m.width} : {}),
      ...(m.height !== undefined ? {height: m.height} : {}),
      ...(m.durationSec !== undefined ? {durationSec: m.durationSec} : {}),
    }]
  }

  private findBlockByCorpusId(corpusId: string): MemoryRow | null {
    const directId = MemoryStore.corpusBlockId(corpusId)
    const direct = this.getRow(directId)
    if (direct) return direct
    // Check if an inbox-created or linked block already tracks this corpusId
    const rows = this.db().prepare('SELECT * FROM memory_blocks WHERE source_meta_json LIKE ? LIMIT 10').all(`%${corpusId}%`) as MemoryRow[]
    for (const r of rows) {
      const meta = safeJsonParse<Record<string, any>>(r.source_meta_json, {})
      if (meta?.corpusId === corpusId) return r
    }
    return null
  }

  private findBlockByWorkRef(spaceId: string, workId: string): MemoryRow | null {
    const directId = MemoryStore.workBlockId(spaceId, workId)
    const direct = this.getRow(directId)
    if (direct) return direct
    const rows = this.db().prepare('SELECT * FROM memory_blocks WHERE source_meta_json LIKE ? LIMIT 10').all(`%${workId}%`) as MemoryRow[]
    for (const r of rows) {
      const meta = safeJsonParse<Record<string, any>>(r.source_meta_json, {})
      if (meta?.deliveredWorkId === workId && meta?.destSpaceId === spaceId) return r
      if (meta?.workId === workId && meta?.spaceId === spaceId) return r
    }
    return null
  }

  /** Idempotently index or update a CorpusItem into memory_blocks without touching its disk files. */
  private upsertFromCorpusItemSync(item: CorpusItem, opts: {fromMigration?: boolean} = {}): MemoryBlock | null {
    if (this.disposed || !item?.id) return null
    const db = this.db()
    const existing = this.findBlockByCorpusId(item.id)
    if (existing) {
      // Never resurrect a user-deleted migrated item, and don't clobber user-edited managedMd blocks
      if (existing.archived) return null
      const existingMeta = safeJsonParse<Record<string, any>>(existing.source_meta_json, {})
      if (opts.fromMigration) return this.rowToBlockBase(existing)
      if (existingMeta?.managedMd && existingMeta?.origin !== 'corpus') {
        return this.rowToBlockBase(existing)
      }
      const body = String(item.text || item.note || '')
      const media = this.corpusItemToMedia(item)
      const tags = normalizeMemoryTags([...(item.tags || (item.topic ? [item.topic] : [])), ...extractHashtagsFromBody(body)])
      const blockKind = inferBlockKind({body, media, childrenIds: [], sourceOrigin: 'corpus'})
      const title = deriveTitle(item.originTitle || undefined, body, media, blockKind)
      const bodyPreview = makeBodyPreview(body)
      const nextMeta = {
        ...existingMeta,
        origin: 'corpus',
        corpusId: item.id,
        qid: item.qid,
        source: item.source,
        sourceType: item.sourceType,
        originApp: item.originApp,
        originTitle: item.originTitle,
        originUrl: item.originUrl,
        note: item.note,
        context: item.context,
        fullBody: body,
        dedupeKey: `corpus:${item.id}`,
      }
      const ts = now()
      db.prepare(`
        UPDATE memory_blocks SET
          block_kind = ?, title = ?, body_preview = ?,
          rel_path = ?, abs_path = ?, media_json = ?,
          tags_json = ?, source_meta_json = ?, updated_at = ?
        WHERE id = ?
      `).run(
        blockKind,
        title,
        bodyPreview,
        media[0]?.relPath || existing.rel_path || '',
        media[0]?.absPath || existing.abs_path || '',
        JSON.stringify(media),
        JSON.stringify(tags),
        JSON.stringify(nextMeta),
        ts,
        existing.id,
      )
      return this.rowToBlockBase(this.getRow(existing.id)!)
    }

    const id = MemoryStore.corpusBlockId(item.id)
    const body = String(item.text || item.note || '')
    const media = this.corpusItemToMedia(item)
    const tags = normalizeMemoryTags([...(item.tags || (item.topic ? [item.topic] : [])), ...extractHashtagsFromBody(body)])
    const blockKind = inferBlockKind({body, media, childrenIds: [], sourceOrigin: 'corpus'})
    const title = deriveTitle(item.originTitle || undefined, body, media, blockKind)
    const bodyPreview = makeBodyPreview(body)
    const createdAt = Number(item.createdAt) || now()
    const sourceMeta = {
      origin: 'corpus',
      corpusId: item.id,
      qid: item.qid,
      source: item.source,
      sourceType: item.sourceType,
      originApp: item.originApp,
      originTitle: item.originTitle,
      originUrl: item.originUrl,
      note: item.note,
      context: item.context,
      fullBody: body,
      dedupeKey: `corpus:${item.id}`,
    }

    db.prepare(`
      INSERT OR IGNORE INTO memory_blocks (
        id, block_kind, title, body_preview, rel_path, abs_path,
        media_json, children_ids_json, parent_id, tags_json, source_meta_json,
        embedding_blob, active_work_id, created_at, updated_at, archived
      ) VALUES (?, ?, ?, ?, ?, ?, ?, '[]', NULL, ?, ?, NULL, NULL, ?, ?, 0)
    `).run(
      id,
      blockKind,
      title,
      bodyPreview,
      media[0]?.relPath || '',
      media[0]?.absPath || '',
      JSON.stringify(media),
      JSON.stringify(tags),
      JSON.stringify(sourceMeta),
      createdAt,
      createdAt,
    )
    const inserted = this.getRow(id)
    return inserted ? this.rowToBlockBase(inserted) : null
  }

  async syncFromCorpusItem(item: CorpusItem): Promise<MemoryBlock | null> {
    if (this.disposed || !item?.id) return null
    const block = this.upsertFromCorpusItemSync(item, {fromMigration: false})
    if (block) this.emitChanged({action: 'corpus_sync', id: block.id})
    return block
  }

  async syncCorpusRemoved(corpusIdOrQid: string): Promise<void> {
    if (this.disposed || !corpusIdOrQid) return
    const existing = this.findBlockByCorpusId(corpusIdOrQid)
    if (!existing || existing.archived) return
    const meta = safeJsonParse<Record<string, any>>(existing.source_meta_json, {})
    // Only auto-archive corpus-origin mirror rows (never destroy user-created native memory blocks)
    if (meta?.origin !== 'corpus') return
    await this.delete(existing.id)
  }

  linkCorpusId(blockId: string, corpusId: string, qid?: string): void {
    if (this.disposed) return
    const row = this.getRow(blockId)
    if (!row) return
    const meta = safeJsonParse<Record<string, any>>(row.source_meta_json, {})
    meta.corpusId = corpusId
    if (qid) meta.qid = qid
    this.db().prepare('UPDATE memory_blocks SET source_meta_json = ? WHERE id = ?').run(JSON.stringify(meta), blockId)
  }

  private async upsertFromWorkRow(
    spaceId: string,
    spaceName: string,
    spacePath: string,
    row: {id: string, rel: string, title: string, kind: string, status: string, topic?: string | null, excerpt?: string, mtimeMs?: number},
    opts: {fromMigration?: boolean} = {},
  ): Promise<MemoryBlock | null> {
    if (this.disposed) return null
    const db = this.db()
    const existing = this.findBlockByWorkRef(spaceId, row.id)
    const absPath = resolve(spacePath, row.rel)

    if (existing) {
      if (existing.archived) return null
      if (opts.fromMigration) return this.rowToBlockBase(existing)
      const existingMeta = safeJsonParse<Record<string, any>>(existing.source_meta_json, {})
      if (existingMeta?.managedMd) return this.rowToBlockBase(existing)
      const body = existsSync(absPath)
        ? parseMemoryMarkdownBody(await readFile(absPath, 'utf8').catch(() => ''))
        : String(row.excerpt || '')
      const tags = normalizeMemoryTags([
        ...safeJsonParse<string[]>(existing.tags_json, []),
        ...(row.topic ? [row.topic] : []),
        ...extractHashtagsFromBody(body),
      ])
      const title = String(row.title || existing.title || '未命名文稿').trim()
      const bodyPreview = makeBodyPreview(body || row.excerpt || '')
      const ts = Math.round(Number(row.mtimeMs) || now())
      db.prepare(`
        UPDATE memory_blocks SET
          title = ?, body_preview = ?, rel_path = ?, abs_path = ?,
          tags_json = ?, updated_at = ?
        WHERE id = ?
      `).run(title, bodyPreview, row.rel, absPath, JSON.stringify(tags), ts, existing.id)
      return this.rowToBlockBase(this.getRow(existing.id)!)
    }

    const id = MemoryStore.workBlockId(spaceId, row.id)
    const rawBody = existsSync(absPath)
      ? parseMemoryMarkdownBody(await readFile(absPath, 'utf8').catch(() => ''))
      : String(row.excerpt || '')
    const tags = normalizeMemoryTags([...(row.topic ? [row.topic] : []), ...extractHashtagsFromBody(rawBody)])
    const title = String(row.title || basename(row.rel, extname(row.rel)) || '未命名文稿').trim()
    const bodyPreview = makeBodyPreview(rawBody || row.excerpt || '')
    const mtime = Math.round(Number(row.mtimeMs) || now())
    const sourceMeta = {
      origin: 'work',
      spaceId,
      spaceName,
      workId: row.id,
      workKind: row.kind,
      workStatus: row.status,
      rel: row.rel,
      dedupeKey: `work:${spaceId}:${row.id}`,
    }

    db.prepare(`
      INSERT OR IGNORE INTO memory_blocks (
        id, block_kind, title, body_preview, rel_path, abs_path,
        media_json, children_ids_json, parent_id, tags_json, source_meta_json,
        embedding_blob, active_work_id, created_at, updated_at, archived
      ) VALUES (?, 'doc', ?, ?, ?, ?, '[]', '[]', NULL, ?, ?, NULL, NULL, ?, ?, 0)
    `).run(
      id,
      title,
      bodyPreview,
      row.rel,
      absPath,
      JSON.stringify(tags),
      JSON.stringify(sourceMeta),
      mtime,
      mtime,
    )
    const inserted = this.getRow(id)
    return inserted ? this.rowToBlockBase(inserted) : null
  }

  private async handleCorpusEvent(ev: {action?: string, id?: string, qid?: string}): Promise<void> {
    if (this.disposed) return
    if (ev?.action === 'remove' && ev?.id) {
      await this.syncCorpusRemoved(ev.id)
      return
    }
    if ((ev?.action === 'add' || ev?.action === 'update') && (ev.id || ev.qid)) {
      const item = await this.ctx.corpus.tryGet(ev.id || ev.qid || '')
      if (item) await this.syncFromCorpusItem(item)
      return
    }
    if (ev?.action === 'external') {
      const items = await this.ctx.corpus.all().catch(() => [] as CorpusItem[])
      let changed = false
      for (const item of items) {
        if (this.disposed) return
        const existing = this.findBlockByCorpusId(item.id)
        if (!existing) {
          this.upsertFromCorpusItemSync(item, {fromMigration: false})
          changed = true
        }
      }
      if (changed) this.emitChanged({action: 'corpus_sync'})
    }
  }

  private async handleWorkChanged(spaceId: string, workId: string, info: {reason?: string, rel?: string}): Promise<void> {
    if (this.disposed || !workId) return
    if (info?.reason === 'create') return
    if (info?.reason === 'delete') {
      if (spaceId === WORKBENCH_SPACE_ID) {
        this.db().prepare('UPDATE memory_blocks SET active_work_id = NULL WHERE active_work_id = ?').run(workId)
      }
      return
    }
    // Reverse sync when a workbench draft linked to a memory block is saved/edited
    if (spaceId === WORKBENCH_SPACE_ID) {
      const linked = this.db().prepare('SELECT * FROM memory_blocks WHERE active_work_id = ? AND archived = 0').all(workId) as MemoryRow[]
      if (!linked.length) return
      const doc = await this.ctx.works.read(spaceId, workId).catch(() => null)
      if (!doc) return
      for (const row of linked) {
        await this.syncDeskDocBackToBlock(row, doc, {completed: false})
      }
      return
    }
    // Keep mounted user-space work index updated if already tracked
    const existing = this.findBlockByWorkRef(spaceId, workId)
    if (existing && !existing.archived) {
      const sp = await this.ctx.spaces.get(spaceId).catch(() => null)
      const catRow = await this.ctx.catalog.byId(spaceId, workId).catch(() => null)
      if (sp && catRow) {
        await this.upsertFromWorkRow(spaceId, sp.name, sp.path, catRow, {fromMigration: false})
        this.emitChanged({action: 'work_sync', id: existing.id, workId})
      }
    }
  }

  private async handleWorkCompleted(ev: {spaceId?: string, workId?: string, deliveredWorkId?: string, destSpaceId?: string}): Promise<void> {
    if (this.disposed || !ev?.workId) return
    const linked = this.db().prepare('SELECT * FROM memory_blocks WHERE active_work_id = ? AND archived = 0').all(ev.workId) as MemoryRow[]
    if (!linked.length) return
    const doc = ev.destSpaceId && ev.deliveredWorkId
      ? await this.ctx.works.read(ev.destSpaceId, ev.deliveredWorkId).catch(() => null)
      : null
    for (const row of linked) {
      if (doc) {
        await this.syncDeskDocBackToBlock(row, doc, {
          completed: true,
          deliveredWorkId: ev.deliveredWorkId,
          destSpaceId: ev.destSpaceId,
        })
      } else {
        this.db().prepare('UPDATE memory_blocks SET active_work_id = NULL, updated_at = ? WHERE id = ?').run(now(), row.id)
        this.emitChanged({action: 'syncFromDesk', id: row.id, workId: ev.workId, completed: true})
      }
    }
  }

  private async handleWorkDeleted(ev: {spaceId?: string, workId?: string}): Promise<void> {
    if (this.disposed || !ev?.workId) return
    if (ev.spaceId === WORKBENCH_SPACE_ID) {
      this.db().prepare('UPDATE memory_blocks SET active_work_id = NULL WHERE active_work_id = ?').run(ev.workId)
    }
  }

  private async syncDeskDocBackToBlock(
    row: MemoryRow,
    doc: {id: string, title: string, body: string},
    opts: {completed: boolean, deliveredWorkId?: string, destSpaceId?: string},
  ): Promise<void> {
    await this.lock.run('block:' + row.id, async () => {
      const fresh = this.getRow(row.id)
      if (!fresh || fresh.archived) return
      const base = this.rowToBlockBase(fresh)
      const ts = now()
      const nextTitle = (doc.title || base.title || '未命名记忆').trim()
      const cleanDeskMarkdown = (raw: string): string => {
        return String(raw ?? '')
          .replace(/\r\n?/g, '\n')
          .replace(/&#32;|&nbsp;/gi, ' ')
          .replace(/^[ \t]*<br\s*\/?>[ \t]*$/gim, '')
          .replace(/\n{3,}/g, '\n\n')
          .trim()
      }
      const stripLeadingDocH1 = (raw: string, title: string): string => {
        const cleaned = cleanDeskMarkdown(raw)
        if (!cleaned) return ''
        const m = cleaned.match(/^#\s+([^\n]+)(?:\n+([\s\S]*))?$/)
        if (!m) return cleaned
        const h1 = m[1].trim()
        const rest = (m[2] ?? '').trim()
        if (!rest) return cleaned
        const norm = (s: string) => s.replace(/\s+/g, ' ').trim().toLowerCase()
        if (!title || norm(h1) === norm(title)) return rest
        return cleaned
      }

      // Composite card: split by `---` horizontal rules and reverse-sync EVERY child block in-place!
      if (base.blockKind === 'composite' && base.childrenIds.length > 0) {
        const stripped = stripLeadingDocH1(doc.body, nextTitle)
        const rawSegments = stripped
          ? stripped.split(/\n+[ \t]*(?:---|\*\*\*|___)[ \t]*(?:\n+|$)/).map(s => cleanDeskMarkdown(s)).filter(Boolean)
          : []
        const segments = rawSegments.length > 0 ? rawSegments : [stripped || nextTitle]
        const prevChildIds = [...base.childrenIds]
        const nextChildIds: string[] = []
        const db = this.db()

        for (let i = 0; i < segments.length; i++) {
          const segBody = segments[i]
          if (i < prevChildIds.length) {
            const cid = prevChildIds[i]
            const cRow = this.getRow(cid)
            if (cRow && !cRow.archived) {
              await this.syncSingleChildContent(cRow, segBody, ts)
              nextChildIds.push(cid)
              continue
            }
          }
          // User added an extra `---` section in Creation Studio -> create a new child block
          const newChildId = shortId('mem')
          const cTags = normalizeMemoryTags(extractHashtagsFromBody(segBody))
          const cKind = inferBlockKind({body: segBody, media: [], childrenIds: [], sourceOrigin: 'memory'})
          const cTitle = deriveTitle(undefined, segBody, [], cKind)
          const cPreview = makeBodyPreview(segBody)
          const written = await this.writeNewManagedMd({
            id: newChildId,
            blockKind: cKind,
            title: cTitle,
            createdAt: ts,
            updatedAt: ts,
            tags: cTags,
            source: 'memory',
            children: [],
          }, segBody)
          db.prepare(`
            INSERT INTO memory_blocks (
              id, block_kind, title, body_preview, rel_path, abs_path,
              media_json, children_ids_json, parent_id, tags_json, source_meta_json,
              embedding_blob, active_work_id, created_at, updated_at, archived
            ) VALUES (?, ?, ?, ?, ?, ?, '[]', '[]', ?, ?, ?, NULL, NULL, ?, ?, 0)
          `).run(
            newChildId,
            cKind,
            cTitle,
            cPreview,
            written.relPath,
            written.absPath,
            base.id,
            JSON.stringify(cTags),
            JSON.stringify({origin: 'memory', managedMd: true, lastDeskSyncAt: ts}),
            ts,
            ts,
          )
          nextChildIds.push(newChildId)
        }

        // Archive trailing children removed in Creation Studio
        for (let i = segments.length; i < prevChildIds.length; i++) {
          db.prepare('UPDATE memory_blocks SET archived = 1, parent_id = NULL, updated_at = ? WHERE id = ?').run(ts, prevChildIds[i])
        }

        const childBlocks = this.loadChildrenSummarySync(nextChildIds)
        const nextTags = normalizeMemoryTags([...base.tags, ...childBlocks.flatMap(c => c.tags)])
        const nextPreview = this.buildCompositeSummaryPreview(childBlocks)
        const nextMeta: Record<string, any> = {
          ...base.sourceMeta,
          lastDeskSyncAt: ts,
        }
        if (opts.completed && opts.deliveredWorkId) {
          nextMeta.deliveredWorkId = opts.deliveredWorkId
          nextMeta.destSpaceId = opts.destSpaceId || ''
        }

        db.prepare(`
          UPDATE memory_blocks SET
            title = ?, body_preview = ?, children_ids_json = ?, tags_json = ?,
            source_meta_json = ?, active_work_id = ?, updated_at = ?
          WHERE id = ?
        `).run(
          nextTitle,
          nextPreview,
          JSON.stringify(nextChildIds),
          JSON.stringify(nextTags),
          JSON.stringify(nextMeta),
          opts.completed ? null : fresh.active_work_id,
          ts,
          base.id,
        )
        await this.rewriteCompositeManifest(base.id, nextChildIds, nextTitle, base.createdAt, ts, nextTags)
        this.emitChanged({action: 'syncFromDesk', id: base.id, workId: doc.id, completed: opts.completed})
        return
      }

      const rawOriginalBody = await this.readFullBodyForRow(fresh, base).catch(() => '')
      const origHadH1 = /^#\s+/.test(rawOriginalBody.trim())
      const nextBody = origHadH1
        ? cleanDeskMarkdown(doc.body)
        : stripLeadingDocH1(doc.body, nextTitle)
      const nextPreview = makeBodyPreview(nextBody)
      const nextTags = normalizeMemoryTags([...base.tags, ...extractHashtagsFromBody(nextBody)])
      const nextMeta: Record<string, any> = {
        ...base.sourceMeta,
        lastDeskSyncAt: ts,
      }
      if (opts.completed && opts.deliveredWorkId) {
        nextMeta.deliveredWorkId = opts.deliveredWorkId
        nextMeta.destSpaceId = opts.destSpaceId || ''
      }

      let relPath = base.relPath
      let absPath = base.absPath

      if (absPath && /\.(md|markdown)$/i.test(absPath) && nextMeta.managedMd === true) {
        const mdText = serializeMemoryMarkdown({
          id: base.id,
          blockKind: base.blockKind,
          title: nextTitle,
          createdAt: base.createdAt,
          updatedAt: ts,
          tags: nextTags,
          source: String(nextMeta.source || nextMeta.origin || 'memory'),
          children: base.childrenIds,
        }, nextBody)
        await atomicWrite(absPath, mdText)
      } else if (nextMeta.origin === 'work' && absPath && existsSync(absPath)) {
        // Preserve original work's frontmatter while syncing updated body
        const raw = await readFile(absPath, 'utf8').catch(() => '')
        const parsed = splitFrontMatter(raw)
        const rebuilt = (parsed.front ? parsed.front.toString() : '') + (String(doc.body ?? '').trimEnd() + '\n')
        await atomicWrite(absPath, rebuilt)
      } else {
        // Materialize native `.md` inside memory slot directory so synced body is durably on disk
        const written = await this.writeNewManagedMd({
          id: base.id,
          blockKind: base.blockKind,
          title: nextTitle,
          createdAt: base.createdAt,
          updatedAt: ts,
          tags: nextTags,
          source: String(nextMeta.source || nextMeta.origin || 'memory'),
          children: base.childrenIds,
        }, nextBody)
        relPath = written.relPath
        absPath = written.absPath
        nextMeta.managedMd = true
        delete nextMeta.fullBody
      }

      if (nextMeta.corpusId && typeof (this.ctx.corpus as any)?.update === 'function') {
        await (this.ctx.corpus as any).update(String(nextMeta.corpusId), {text: nextBody}).catch(() => {})
      }

      this.db().prepare(`
        UPDATE memory_blocks SET
          title = ?, body_preview = ?, rel_path = ?, abs_path = ?,
          tags_json = ?, source_meta_json = ?, active_work_id = ?, updated_at = ?
        WHERE id = ?
      `).run(
        nextTitle,
        nextPreview,
        relPath,
        absPath,
        JSON.stringify(nextTags),
        JSON.stringify(nextMeta),
        opts.completed ? null : fresh.active_work_id,
        ts,
        base.id,
      )
      this.emitChanged({action: 'syncFromDesk', id: base.id, workId: doc.id, completed: opts.completed})
    })
  }

  private async syncSingleChildContent(cRow: MemoryRow, nextBody: string, ts: number): Promise<void> {
    const base = this.rowToBlockBase(cRow)
    const nextTags = normalizeMemoryTags([...base.tags, ...extractHashtagsFromBody(nextBody)])
    const nextTitle = deriveTitle(undefined, nextBody, base.media, base.blockKind) || base.title
    const nextPreview = makeBodyPreview(nextBody)
    const nextMeta: Record<string, any> = {
      ...base.sourceMeta,
      lastDeskSyncAt: ts,
    }
    let relPath = base.relPath
    let absPath = base.absPath

    if (absPath && /\.(md|markdown)$/i.test(absPath) && nextMeta.managedMd === true) {
      const mdText = serializeMemoryMarkdown({
        id: base.id,
        blockKind: base.blockKind,
        title: nextTitle,
        createdAt: base.createdAt,
        updatedAt: ts,
        tags: nextTags,
        source: String(nextMeta.source || nextMeta.origin || 'memory'),
        children: [],
      }, nextBody)
      await atomicWrite(absPath, mdText)
    } else if (nextMeta.origin === 'work' && absPath && existsSync(absPath)) {
      const raw = await readFile(absPath, 'utf8').catch(() => '')
      const parsed = splitFrontMatter(raw)
      const rebuilt = (parsed.front ? parsed.front.toString() : '') + (nextBody.trimEnd() + '\n')
      await atomicWrite(absPath, rebuilt)
    } else {
      const written = await this.writeNewManagedMd({
        id: base.id,
        blockKind: base.blockKind,
        title: nextTitle,
        createdAt: base.createdAt,
        updatedAt: ts,
        tags: nextTags,
        source: String(nextMeta.source || nextMeta.origin || 'memory'),
        children: [],
      }, nextBody)
      relPath = written.relPath
      absPath = written.absPath
      nextMeta.managedMd = true
      delete nextMeta.fullBody
    }

    if (nextMeta.corpusId && typeof (this.ctx.corpus as any)?.update === 'function') {
      await (this.ctx.corpus as any).update(String(nextMeta.corpusId), {text: nextBody}).catch(() => {})
    }

    this.db().prepare(`
      UPDATE memory_blocks SET
        title = ?, body_preview = ?, rel_path = ?, abs_path = ?,
        tags_json = ?, source_meta_json = ?, updated_at = ?
      WHERE id = ?
    `).run(
      nextTitle,
      nextPreview,
      relPath,
      absPath,
      JSON.stringify(nextTags),
      JSON.stringify(nextMeta),
      ts,
      base.id,
    )
  }

  getLinkedBlockIdByWorkId(workId: string): string | null {
    if (this.disposed || !workId) return null
    try {
      const row = this.db()
        .prepare('SELECT id FROM memory_blocks WHERE active_work_id = ? AND archived = 0 LIMIT 1')
        .get(workId) as {id: string} | undefined
      return row?.id || null
    } catch {
      return null
    }
  }

  hasActiveDeskLink(workId: string): boolean {
    return this.getLinkedBlockIdByWorkId(workId) !== null
  }

  async completeDeskWork(workId: string, doc: {id: string, title: string, body: string}): Promise<string | null> {
    if (this.disposed || !workId) return null
    const linked = this.db()
      .prepare('SELECT * FROM memory_blocks WHERE active_work_id = ? AND archived = 0')
      .all(workId) as MemoryRow[]
    if (!linked.length) return null
    for (const row of linked) {
      await this.syncDeskDocBackToBlock(row, doc, {completed: true})
    }
    return linked[0].id
  }

  async ingestCompletedWork(spaceId: string, workId: string): Promise<MemoryBlock | null> {
    if (this.disposed || !spaceId || !workId) return null
    const sp = await this.ctx.spaces.get(spaceId).catch(() => null)
    const catRow = await this.ctx.catalog.byId(spaceId, workId).catch(() => null)
    if (!sp || !catRow) return null
    const block = await this.upsertFromWorkRow(spaceId, sp.name, sp.path, catRow, {fromMigration: false})
    if (block) this.emitChanged({action: 'work_sync', id: block.id, workId})
    return block
  }

  // ── Disk Persistence Helpers ──────────────────────────────────────────────

  private async writeNewManagedMd(meta: {
    id: string
    blockKind: MemoryBlockKind
    title: string
    createdAt: number
    updatedAt: number
    tags: string[]
    source?: string
    children: string[]
  }, body: string): Promise<{relPath: string, absPath: string}> {
    const dir = await this.resolveMemoryDir(undefined, {ensure: true})
    const stem = sanitizeFileStem(meta.title, '记忆', 40)
    const idTail = meta.id.replace(/[^a-z0-9]/gi, '').slice(-8)
    const fileName = `${datePrefix(meta.createdAt)}-${stem}-${idTail}.md`
    const absPath = join(dir, fileName)
    const content = serializeMemoryMarkdown(meta, body)
    await atomicWrite(absPath, content)
    return {relPath: fileName, absPath}
  }

  private async saveMediaUploads(uploads: MemoryMediaUpload[]): Promise<MemoryMediaItem[]> {
    if (!Array.isArray(uploads) || !uploads.length) return []
    const mediaDir = await this.resolveMemoryDir('media', {ensure: true})
    const out: MemoryMediaItem[] = []
    for (const u of uploads) {
      if (!u || typeof u !== 'object') continue
      const srcPath = typeof u.srcPath === 'string' && u.srcPath.trim()
        ? u.srcPath.trim()
        : (typeof u.sourcePath === 'string' && u.sourcePath.trim() ? u.sourcePath.trim() : '')
      const rawDataUrl = typeof u.dataUrl === 'string' ? u.dataUrl.trim() : ''
      const rawBase64 = typeof u.base64 === 'string' ? u.base64.trim() : ''
      if (!srcPath && !rawDataUrl && !rawBase64) continue

      const incomingName = String(u.fileName || (srcPath ? basename(srcPath) : '')).trim()
      const incomingMime = String(u.mime || '').trim().toLowerCase()

      if (srcPath) {
        const st = await stat(srcPath).catch(() => null)
        if (!st || !st.isFile()) fail('E_NOT_FOUND', '找不到上传源文件：' + srcPath)
        const spec = classifyMedia(extname(incomingName || srcPath), incomingMime)
        const storedName = `mm-${uuid().replace(/-/g, '').slice(0, 12)}${spec.ext}`
        const absPath = join(mediaDir, storedName)
        await copyFile(srcPath, absPath)
        out.push({
          relPath: `media/${storedName}`,
          absPath,
          mime: spec.mime,
          fileName: incomingName || basename(srcPath) || storedName,
          mediaType: u.mediaType || spec.mediaType,
          size: st!.size,
          ...(u.width ? {width: Number(u.width)} : {}),
          ...(u.height ? {height: Number(u.height)} : {}),
          ...(u.durationSec !== undefined ? {durationSec: Number(u.durationSec)} : {}),
        })
        continue
      }

      let dataMime = incomingMime
      let b64 = rawBase64
      if (rawDataUrl) {
        const m = rawDataUrl.match(/^data:([^;,]+);base64,([\s\S]+)$/i)
        if (!m) fail('E_INVALID', '无效的 dataUrl（仅支持 base64 编码）')
        dataMime = dataMime || m![1].trim().toLowerCase()
        b64 = m![2]
      }
      const cleanB64 = b64.replace(/\s+/g, '')
      const buf = Buffer.from(cleanB64, 'base64')
      if (!buf.length) fail('E_INVALID', '上传的媒体数据为空')
      const spec = classifyMedia(extname(incomingName), dataMime)
      const storedName = `mm-${uuid().replace(/-/g, '').slice(0, 12)}${spec.ext}`
      const absPath = join(mediaDir, storedName)
      await writeFile(absPath, buf)
      out.push({
        relPath: `media/${storedName}`,
        absPath,
        mime: spec.mime,
        fileName: incomingName || storedName,
        mediaType: u.mediaType || spec.mediaType,
        size: buf.length,
        ...(u.width ? {width: Number(u.width)} : {}),
        ...(u.height ? {height: Number(u.height)} : {}),
        ...(u.durationSec !== undefined ? {durationSec: Number(u.durationSec)} : {}),
      })
    }
    return out
  }

  private normalizeDirectMedia(media: unknown): MemoryMediaItem[] {
    if (!Array.isArray(media)) return []
    const out: MemoryMediaItem[] = []
    for (const raw of media) {
      if (!raw || typeof raw !== 'object') continue
      const m: any = raw
      const spec = classifyMedia(extname(String(m.fileName || m.relPath || m.absPath || '')), String(m.mime || ''))
      const item: MemoryMediaItem = {
        ...(typeof m.relPath === 'string' && m.relPath.trim() ? {relPath: m.relPath.trim()} : {}),
        ...(typeof m.absPath === 'string' && m.absPath.trim() ? {absPath: m.absPath.trim()} : {}),
        ...(typeof m.externalUrl === 'string' && m.externalUrl.trim() ? {externalUrl: m.externalUrl.trim()} : {}),
        mime: typeof m.mime === 'string' && m.mime.trim() ? m.mime.trim() : spec.mime,
        ...(typeof m.fileName === 'string' && m.fileName.trim() ? {fileName: m.fileName.trim()} : {}),
        mediaType: (['image', 'video', 'audio', 'other'] as const).includes(m.mediaType) ? m.mediaType : spec.mediaType,
        ...(Number.isFinite(Number(m.size)) && m.size !== undefined && m.size !== '' ? {size: Number(m.size)} : {}),
        ...(Number.isFinite(Number(m.width)) && Number(m.width) > 0 ? {width: Number(m.width)} : {}),
        ...(Number.isFinite(Number(m.height)) && Number(m.height) > 0 ? {height: Number(m.height)} : {}),
        ...(Number.isFinite(Number(m.durationSec)) && m.durationSec !== undefined && m.durationSec !== '' ? {durationSec: Number(m.durationSec)} : {}),
      }
      if (item.relPath || item.absPath || item.externalUrl) out.push(item)
    }
    return out
  }

  private buildCompositeSummaryPreview(children: MemoryBlock[]): string {
    const parts = children
      .slice(0, 3)
      .map(c => (c.bodyPreview || c.title || '').replace(/\s+/g, ' ').trim())
      .filter(Boolean)
    return makeBodyPreview(parts.join(' · '), 280)
  }

  private loadChildrenSummarySync(childrenIds: string[]): MemoryBlock[] {
    if (!childrenIds.length) return []
    const db = this.db()
    const placeholders = childrenIds.map(() => '?').join(',')
    const rows = db.prepare(`SELECT * FROM memory_blocks WHERE id IN (${placeholders}) AND archived = 0`).all(...childrenIds) as MemoryRow[]
    const byId = new Map(rows.map(r => [r.id, this.rowToBlockBase(r)]))
    return childrenIds.map(cid => byId.get(cid)).filter((x): x is MemoryBlock => Boolean(x))
  }

  // ── Public Core APIs (backing the 10 RPCs) ────────────────────────────────

  async list(params: {tag?: string, query?: string, limit?: number, offset?: number} = {}): Promise<MemoryListResult> {
    await this.migrateLegacy()
    await this.flushPendingSyncs()
    const db = this.db()

    const topRows = db
      .prepare('SELECT * FROM memory_blocks WHERE parent_id IS NULL AND archived = 0 ORDER BY updated_at DESC, created_at DESC')
      .all() as MemoryRow[]

    // Aggregate tag counts across all top-level non-archived blocks
    const tagCounts = new Map<string, {tag: string, count: number}>()
    for (const r of topRows) {
      const tags = normalizeMemoryTags(safeJsonParse<string[]>(r.tags_json, []))
      for (const t of tags) {
        const key = t.toLowerCase()
        const prev = tagCounts.get(key)
        if (prev) prev.count++
        else tagCounts.set(key, {tag: t, count: 1})
      }
    }
    const tags = [...tagCounts.values()].sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag, 'zh-CN'))

    const wantTag = params.tag ? normalizeMemoryTag(params.tag).toLowerCase() : ''
    const query = typeof params.query === 'string' ? params.query.trim() : ''

    let blocks: MemoryBlock[]
    if (query) {
      const searched = await this.search({query, tag: params.tag, limit: 500})
      blocks = searched.items
    } else {
      let filtered = topRows.map(r => this.rowToBlockBase(r))
      if (wantTag) {
        filtered = filtered.filter(b => b.tags.some(t => t.toLowerCase() === wantTag))
      }
      blocks = filtered
    }

    const total = blocks.length
    const offset = Math.max(0, Number(params.offset) || 0)
    const limit = Math.min(200, Math.max(1, Number(params.limit) || 50))
    const page = blocks.slice(offset, offset + limit)

    // Attach ordered children summaries for composite blocks
    const hydrated = page.map(b => {
      if (b.blockKind === 'composite' && b.childrenIds.length > 0) {
        const children = this.loadChildrenSummarySync(b.childrenIds)
        return {...b, children}
      }
      return b
    })

    return {items: hydrated, total, tags}
  }

  async get(id: string): Promise<MemoryBlock> {
    await this.migrateLegacy()
    await this.flushPendingSyncs()
    const row = this.getRow(id)
    if (!row) fail('E_NOT_FOUND', '找不到记忆块：' + id)
    const base = this.rowToBlockBase(row!)
    const fullBody = await this.readFullBodyForRow(row!, base)

    let children: MemoryBlock[] | undefined
    if (base.blockKind === 'composite' || base.childrenIds.length > 0) {
      children = []
      for (const cid of base.childrenIds) {
        const cRow = this.getRow(cid)
        if (!cRow || cRow.archived) continue
        const cBase = this.rowToBlockBase(cRow)
        const cBody = await this.readFullBodyForRow(cRow, cBase)
        children.push({...cBase, body: cBody})
      }
    }

    return {
      ...base,
      body: fullBody,
      ...(children ? {children} : {}),
    }
  }

  async search(params: {query?: string, tag?: string, limit?: number, queryEmbedding?: Float32Array | null} = {}): Promise<{items: Array<MemoryBlock & {score: number}>}> {
    await this.migrateLegacy()
    await this.flushPendingSyncs()
    const db = this.db()
    const limit = Math.min(100, Math.max(1, Number(params.limit) || 20))
    const wantTag = params.tag ? normalizeMemoryTag(params.tag).toLowerCase() : ''
    const query = String(params.query || '').trim()

    const topRows = db
      .prepare('SELECT * FROM memory_blocks WHERE parent_id IS NULL AND archived = 0 ORDER BY updated_at DESC, created_at DESC')
      .all() as MemoryRow[]

    const candidateRows = wantTag
      ? topRows.filter(r => normalizeMemoryTags(safeJsonParse<string[]>(r.tags_json, [])).some(t => t.toLowerCase() === wantTag))
      : topRows

    if (!query) {
      const sliced = candidateRows.slice(0, limit)
      const items: Array<MemoryBlock & {score: number}> = []
      for (const r of sliced) {
        const base = this.rowToBlockBase(r)
        const body = await this.readFullBodyForRow(r, base)
        const children = base.blockKind === 'composite' && base.childrenIds.length > 0
          ? this.loadChildrenSummarySync(base.childrenIds)
          : undefined
        items.push({...base, body, ...(children ? {children} : {}), score: 1})
      }
      return {items}
    }

    const qNorm = normalizeForSearch(query)
    const qNoHash = qNorm.replace(/^#+/, '')
    const qb = bigrams(qNorm)
    const terms = query.split(/[\s,，、]+/).map(normalizeForSearch).filter(Boolean)

    const scored: Array<{row: MemoryRow, base: MemoryBlock, children?: MemoryBlock[], score: number}> = []
    for (const r of candidateRows) {
      const base = this.rowToBlockBase(r)
      const children = base.blockKind === 'composite' && base.childrenIds.length > 0
        ? this.loadChildrenSummarySync(base.childrenIds)
        : undefined
      const childText = children
        ? children.map(c => `${c.title} ${c.bodyPreview} ${c.tags.join(' ')}`).join(' ')
        : ''
      const titleNorm = normalizeForSearch(base.title)
      const bodyNorm = normalizeForSearch(`${base.body} ${base.bodyPreview} ${childText}`)
      const tagsNorm = base.tags.map(t => normalizeForSearch(t))
      const metaNorm = normalizeForSearch([
        ...base.tags,
        ...base.media.map(m => m.fileName || ''),
        String(base.sourceMeta?.source || ''),
        String(base.sourceMeta?.originTitle || ''),
      ].join(' '))

      let score = 0
      if (titleNorm.includes(qNorm)) score += 12
      if (bodyNorm.includes(qNorm)) score += 10
      if (metaNorm.includes(qNorm) || (qNoHash && tagsNorm.some(t => t.includes(qNoHash)))) score += 5
      for (const term of terms) {
        const tNoHash = term.replace(/^#+/, '')
        if (term.length > 1) {
          if (titleNorm.includes(term)) score += 3
          if (bodyNorm.includes(term)) score += 2
          if (tNoHash && metaNorm.includes(tNoHash)) score += 2
        }
      }
      const fb = bigrams(`${base.title} ${base.bodyPreview} ${childText} ${metaNorm}`)
      let overlap = 0
      for (const g of qb) if (fb.has(g)) overlap++
      score += qb.size ? (overlap / qb.size) * 5 : 0

      // Reserved semantic embedding ranking hook (active when queryEmbedding & embedding_blob exist)
      const semSim = cosineSimilarityBlob(params.queryEmbedding, r.embedding_blob)
      if (semSim > 0) score += semSim * 15

      if (score >= 1.2) {
        scored.push({row: r, base, children, score: Math.round(score * 1000) / 1000})
      }
    }

    scored.sort((a, b) => b.score - a.score || b.base.updatedAt - a.base.updatedAt || b.base.createdAt - a.base.createdAt)
    const top = scored.slice(0, limit)
    const items: Array<MemoryBlock & {score: number}> = []
    for (const entry of top) {
      const fullBody = await this.readFullBodyForRow(entry.row, entry.base)
      items.push({
        ...entry.base,
        body: fullBody,
        ...(entry.children ? {children: entry.children} : {}),
        score: entry.score,
      })
    }
    return {items}
  }

  async create(input: {
    body?: string
    title?: string
    tags?: string[]
    media?: MemoryMediaItem[]
    mediaUploads?: MemoryMediaUpload[]
    sourceMeta?: Record<string, any>
    dedupeByBody?: boolean
  }): Promise<MemoryBlock & {duplicate?: boolean}> {
    const rawBody = typeof input?.body === 'string' ? input.body : ''
    const uploadedMedia = await this.saveMediaUploads(input?.mediaUploads || [])
    const directMedia = this.normalizeDirectMedia(input?.media)
    const media = [...directMedia, ...uploadedMedia]
    const explicitTitle = typeof input?.title === 'string' ? input.title.trim() : ''

    if (!rawBody.trim() && !explicitTitle && media.length === 0) {
      fail('E_INVALID', '记忆内容不能为空（请填写文字或添加附件）')
    }

    if (input?.dedupeByBody && rawBody.trim() && media.length === 0) {
      const targetBody = rawBody.trim()
      const probePreview = makeBodyPreview(rawBody)
      const candidates = this.db().prepare(`
        SELECT * FROM memory_blocks
        WHERE parent_id IS NULL AND archived = 0 AND body_preview = ?
        ORDER BY updated_at DESC LIMIT 10
      `).all(probePreview) as MemoryRow[]
      for (const row of candidates) {
        const existingBody = (await this.readFullBodyForRow(row)).trim()
        if (existingBody === targetBody) {
          const existingBlock = await this.get(row.id)
          return {...existingBlock, duplicate: true}
        }
      }
    }

    const parsedTags = extractHashtagsFromBody(rawBody)
    const tags = normalizeMemoryTags([...(input?.tags || []), ...parsedTags])
    const id = shortId('mem')
    const ts = now()
    const sourceMeta: Record<string, any> = {
      ...(input?.sourceMeta && typeof input.sourceMeta === 'object' ? input.sourceMeta : {}),
      managedMd: true,
    }
    const blockKind = inferBlockKind({
      body: rawBody,
      media,
      childrenIds: [],
      sourceOrigin: typeof sourceMeta.origin === 'string' ? sourceMeta.origin : undefined,
    })
    const title = deriveTitle(explicitTitle, rawBody, media, blockKind)
    const bodyPreview = makeBodyPreview(rawBody || title)

    const {relPath, absPath} = await this.writeNewManagedMd({
      id,
      blockKind,
      title,
      createdAt: ts,
      updatedAt: ts,
      tags,
      source: String(sourceMeta.source || sourceMeta.origin || 'quick_capture'),
      children: [],
    }, rawBody)

    this.db().prepare(`
      INSERT INTO memory_blocks (
        id, block_kind, title, body_preview, rel_path, abs_path,
        media_json, children_ids_json, parent_id, tags_json, source_meta_json,
        embedding_blob, active_work_id, created_at, updated_at, archived
      ) VALUES (?, ?, ?, ?, ?, ?, ?, '[]', NULL, ?, ?, NULL, NULL, ?, ?, 0)
    `).run(
      id,
      blockKind,
      title,
      bodyPreview,
      relPath,
      absPath,
      JSON.stringify(media),
      JSON.stringify(tags),
      JSON.stringify(sourceMeta),
      ts,
      ts,
    )

    this.emitChanged({action: 'create', id})
    return this.get(id)
  }

  async update(input: {id: string, body?: string, title?: string, tags?: string[]}): Promise<MemoryBlock> {
    const id = String(input?.id || '').trim()
    if (!id) fail('E_INVALID', '缺少记忆块 id')
    return this.lock.run('block:' + id, async () => {
      const row = this.getRow(id)
      if (!row || row.archived) fail('E_NOT_FOUND', '找不到记忆块：' + id)
      const base = this.rowToBlockBase(row!)
      const prevBody = await this.readFullBodyForRow(row!, base)
      const nextBody = input.body !== undefined ? String(input.body) : prevBody

      let nextTags: string[]
      if (input.tags !== undefined && input.body === undefined) {
        nextTags = normalizeMemoryTags(input.tags)
      } else if (input.tags !== undefined && input.body !== undefined) {
        const prevInline = new Set(extractHashtagsFromBody(prevBody).map(t => t.toLowerCase()))
        const addedInline = extractHashtagsFromBody(nextBody).filter(t => !prevInline.has(t.toLowerCase()))
        nextTags = normalizeMemoryTags([...input.tags, ...addedInline])
      } else if (input.body !== undefined) {
        nextTags = normalizeMemoryTags([...base.tags, ...extractHashtagsFromBody(nextBody)])
      } else {
        nextTags = base.tags
      }

      const nextKind = base.blockKind === 'composite'
        ? 'composite'
        : inferBlockKind({body: nextBody, media: base.media, childrenIds: base.childrenIds, sourceOrigin: base.sourceMeta?.origin})
      const nextTitle = input.title !== undefined
        ? (String(input.title).trim() || deriveTitle('', nextBody, base.media, nextKind))
        : base.title
      const nextPreview = base.blockKind === 'composite'
        ? (nextBody.trim() ? makeBodyPreview(nextBody) : base.bodyPreview)
        : makeBodyPreview(nextBody || nextTitle)
      const ts = now()
      const nextMeta = {...base.sourceMeta}
      let relPath = base.relPath
      let absPath = base.absPath

      if (absPath && /\.(md|markdown)$/i.test(absPath) && nextMeta.managedMd === true) {
        const content = serializeMemoryMarkdown({
          id: base.id,
          blockKind: nextKind,
          title: nextTitle,
          createdAt: base.createdAt,
          updatedAt: ts,
          tags: nextTags,
          source: String(nextMeta.source || nextMeta.origin || 'memory'),
          children: base.childrenIds,
        }, nextBody)
        await atomicWrite(absPath, content)
      } else if (nextMeta.origin === 'work' && absPath && existsSync(absPath)) {
        const raw = await readFile(absPath, 'utf8').catch(() => '')
        const parsed = splitFrontMatter(raw)
        await atomicWrite(absPath, (parsed.front ? parsed.front.toString() : '') + nextBody)
      } else {
        const written = await this.writeNewManagedMd({
          id: base.id,
          blockKind: nextKind,
          title: nextTitle,
          createdAt: base.createdAt,
          updatedAt: ts,
          tags: nextTags,
          source: String(nextMeta.source || nextMeta.origin || 'memory'),
          children: base.childrenIds,
        }, nextBody)
        relPath = written.relPath
        absPath = written.absPath
        nextMeta.managedMd = true
        delete nextMeta.fullBody
      }

      this.db().prepare(`
        UPDATE memory_blocks SET
          block_kind = ?, title = ?, body_preview = ?, rel_path = ?, abs_path = ?,
          tags_json = ?, source_meta_json = ?, updated_at = ?
        WHERE id = ?
      `).run(
        nextKind,
        nextTitle,
        nextPreview,
        relPath,
        absPath,
        JSON.stringify(nextTags),
        JSON.stringify(nextMeta),
        ts,
        id,
      )

      this.emitChanged({action: 'update', id})
      return this.get(id)
    })
  }

  async delete(id: string): Promise<{ok: true, id: string}> {
    const cleanId = String(id || '').trim()
    if (!cleanId) fail('E_INVALID', '缺少记忆块 id')
    return this.lock.run('block:' + cleanId, async () => {
      const row = this.getRow(cleanId)
      if (!row) fail('E_NOT_FOUND', '找不到记忆块：' + cleanId)
      const base = this.rowToBlockBase(row!)
      const db = this.db()
      const ts = now()

      if (base.blockKind === 'composite') {
        // Never touch child blocks' disk files; safely release children back to top-level
        db.prepare('UPDATE memory_blocks SET parent_id = NULL, updated_at = ? WHERE parent_id = ?').run(ts, cleanId)
        db.prepare("UPDATE memory_blocks SET archived = 1, children_ids_json = '[]', updated_at = ? WHERE id = ?").run(ts, cleanId)
      } else {
        // If this block is currently inside a composite, detach it cleanly first
        if (base.parentId) {
          await this.detachChildFromParent(base.parentId, cleanId)
        }
        // Never delete legacy corpus or works files on disk; archive the index entry cleanly
        db.prepare('UPDATE memory_blocks SET archived = 1, parent_id = NULL, updated_at = ? WHERE id = ?').run(ts, cleanId)
      }

      this.emitChanged({action: 'delete', id: cleanId})
      return {ok: true, id: cleanId}
    })
  }

  private async detachChildFromParent(compositeId: string, childId: string): Promise<{remaining: string[], unwrappedLastChildId?: string}> {
    const db = this.db()
    const compRow = this.getRow(compositeId)
    if (!compRow || compRow.archived) return {remaining: []}
    const comp = this.rowToBlockBase(compRow)
    const remaining = comp.childrenIds.filter(cid => cid !== childId)
    const ts = now()

    if (remaining.length <= 1) {
      let unwrappedLastChildId: string | undefined
      if (remaining.length === 1) {
        unwrappedLastChildId = remaining[0]
        db.prepare('UPDATE memory_blocks SET parent_id = NULL, updated_at = ? WHERE id = ?').run(ts, unwrappedLastChildId)
      }
      db.prepare("UPDATE memory_blocks SET archived = 1, children_ids_json = '[]', updated_at = ? WHERE id = ?").run(ts, compositeId)
      // Remove empty auto-created composite shell manifest (never touches children!)
      if (comp.sourceMeta?.managedMd === true && comp.absPath && existsSync(comp.absPath)) {
        await unlink(comp.absPath).catch(() => {})
      }
      return {remaining, unwrappedLastChildId}
    }

    const childBlocks = this.loadChildrenSummarySync(remaining)
    const nextPreview = this.buildCompositeSummaryPreview(childBlocks)
    const nextTags = normalizeMemoryTags(childBlocks.flatMap(c => c.tags))
    db.prepare(`
      UPDATE memory_blocks SET
        children_ids_json = ?, body_preview = ?, tags_json = ?, updated_at = ?
      WHERE id = ?
    `).run(JSON.stringify(remaining), nextPreview, JSON.stringify(nextTags), ts, compositeId)
    await this.rewriteCompositeManifest(compositeId, remaining, comp.title, comp.createdAt, ts, nextTags)
    return {remaining}
  }

  private async rewriteCompositeManifest(
    compositeId: string,
    childrenIds: string[],
    title: string,
    createdAt: number,
    updatedAt: number,
    tags: string[],
  ): Promise<{relPath: string, absPath: string}> {
    const row = this.getRow(compositeId)
    const existingAbs = row?.abs_path || ''
    const existingRel = row?.rel_path || ''
    const manifestBody = childrenIds.map(cid => `- [[${cid}]]`).join('\n')
    const mdText = serializeMemoryMarkdown({
      id: compositeId,
      blockKind: 'composite',
      title,
      createdAt,
      updatedAt,
      tags,
      source: 'composite',
      children: childrenIds,
    }, manifestBody)

    if (existingAbs && /\.(md|markdown)$/i.test(existingAbs)) {
      await atomicWrite(existingAbs, mdText)
      return {relPath: existingRel, absPath: existingAbs}
    }
    const written = await this.writeNewManagedMd({
      id: compositeId,
      blockKind: 'composite',
      title,
      createdAt,
      updatedAt,
      tags,
      source: 'composite',
      children: childrenIds,
    }, manifestBody)
    this.db().prepare('UPDATE memory_blocks SET rel_path = ?, abs_path = ? WHERE id = ?').run(written.relPath, written.absPath, compositeId)
    return written
  }

  /**
   * 100% pure physical Lego merge: ZERO LLM calls, ZERO rewriting of a single character.
   */
  async merge(input: {sourceId: string, targetId: string}): Promise<MemoryMergeResult> {
    const sourceId = String(input?.sourceId || '').trim()
    const targetId = String(input?.targetId || '').trim()
    if (!sourceId || !targetId) fail('E_INVALID', '合并需要提供 sourceId 与 targetId')
    if (sourceId === targetId) fail('E_INVALID', '不能将记忆块与自身合并')

    return this.lock.run('merge', async () => {
      const srcRow = this.getRow(sourceId)
      const tgtRow = this.getRow(targetId)
      if (!srcRow || srcRow.archived) fail('E_NOT_FOUND', '找不到源记忆块：' + sourceId)
      if (!tgtRow || tgtRow.archived) fail('E_NOT_FOUND', '找不到目标记忆块：' + targetId)

      const src = this.rowToBlockBase(srcRow!)
      const tgt = this.rowToBlockBase(tgtRow!)
      if (src.parentId === tgt.id || tgt.parentId === src.id) {
        fail('E_INVALID', '该记忆块已在目标组合块中')
      }

      const db = this.db()
      const ts = now()

      // Expand source if source itself is a composite, and archive the empty source shell
      let addedChildIds: string[]
      if (src.blockKind === 'composite' && src.childrenIds.length > 0) {
        addedChildIds = src.childrenIds.filter(cid => cid !== tgt.id)
        db.prepare("UPDATE memory_blocks SET archived = 1, children_ids_json = '[]', updated_at = ? WHERE id = ?").run(ts, src.id)
        if (src.sourceMeta?.managedMd === true && src.absPath && existsSync(src.absPath)) {
          await unlink(src.absPath).catch(() => {})
        }
      } else {
        if (src.parentId) {
          await this.detachChildFromParent(src.parentId, src.id)
        }
        addedChildIds = [src.id]
      }

      if (tgt.blockKind === 'composite') {
        const existingSet = new Set(tgt.childrenIds)
        const newlyAdded = addedChildIds.filter(cid => !existingSet.has(cid))
        const nextChildrenIds = [...tgt.childrenIds, ...newlyAdded]
        for (const cid of newlyAdded) {
          db.prepare('UPDATE memory_blocks SET parent_id = ? WHERE id = ?').run(tgt.id, cid)
        }
        const childBlocks = this.loadChildrenSummarySync(nextChildrenIds)
        const nextTags = normalizeMemoryTags([...tgt.tags, ...childBlocks.flatMap(c => c.tags)])
        const nextPreview = this.buildCompositeSummaryPreview(childBlocks)
        db.prepare(`
          UPDATE memory_blocks SET
            children_ids_json = ?, body_preview = ?, tags_json = ?, updated_at = ?
          WHERE id = ?
        `).run(JSON.stringify(nextChildrenIds), nextPreview, JSON.stringify(nextTags), ts, tgt.id)

        await this.rewriteCompositeManifest(tgt.id, nextChildrenIds, tgt.title, tgt.createdAt, ts, nextTags)
        this.emitChanged({action: 'merge', id: tgt.id})
        const composite = await this.get(tgt.id)
        return {
          composite,
          undoPayload: {
            mode: 'appended_to_composite',
            compositeId: tgt.id,
            addedChildIds: newlyAdded,
          },
        }
      }

      // Target is a single card -> create a new composite block wrapping [targetId, ...addedChildIds]
      if (tgt.parentId) {
        await this.detachChildFromParent(tgt.parentId, tgt.id)
      }
      const compositeId = shortId('mem')
      const allChildrenIds = [tgt.id, ...addedChildIds.filter(cid => cid !== tgt.id)]
      const childBlocks = this.loadChildrenSummarySync(allChildrenIds)
      const compTitle = tgt.title || '组合记忆'
      const compTags = normalizeMemoryTags(childBlocks.flatMap(c => c.tags))
      const compPreview = this.buildCompositeSummaryPreview(childBlocks)
      const manifestBody = allChildrenIds.map(cid => `- [[${cid}]]`).join('\n')
      const {relPath, absPath} = await this.writeNewManagedMd({
        id: compositeId,
        blockKind: 'composite',
        title: compTitle,
        createdAt: ts,
        updatedAt: ts,
        tags: compTags,
        source: 'composite',
        children: allChildrenIds,
      }, manifestBody)

      const compMeta = {origin: 'composite', managedMd: true}
      db.prepare(`
        INSERT INTO memory_blocks (
          id, block_kind, title, body_preview, rel_path, abs_path,
          media_json, children_ids_json, parent_id, tags_json, source_meta_json,
          embedding_blob, active_work_id, created_at, updated_at, archived
        ) VALUES (?, 'composite', ?, ?, ?, ?, '[]', ?, NULL, ?, ?, NULL, NULL, ?, ?, 0)
      `).run(
        compositeId,
        compTitle,
        compPreview,
        relPath,
        absPath,
        JSON.stringify(allChildrenIds),
        JSON.stringify(compTags),
        JSON.stringify(compMeta),
        ts,
        ts,
      )

      for (const cid of allChildrenIds) {
        db.prepare('UPDATE memory_blocks SET parent_id = ? WHERE id = ?').run(compositeId, cid)
      }

      this.emitChanged({action: 'merge', id: compositeId})
      const composite = await this.get(compositeId)
      return {
        composite,
        undoPayload: {
          mode: 'created_composite',
          compositeId,
          addedChildIds: addedChildIds.filter(cid => cid !== tgt.id),
        },
      }
    })
  }

  async reorderChildren(input: {compositeId: string, childrenIds: string[]}): Promise<MemoryBlock> {
    const compositeId = String(input?.compositeId || '').trim()
    if (!compositeId) fail('E_INVALID', '缺少 compositeId')
    if (!Array.isArray(input?.childrenIds)) fail('E_INVALID', '缺少 childrenIds 数组')

    return this.lock.run('block:' + compositeId, async () => {
      const row = this.getRow(compositeId)
      if (!row || row.archived) fail('E_NOT_FOUND', '找不到组合记忆块：' + compositeId)
      const comp = this.rowToBlockBase(row!)
      if (comp.blockKind !== 'composite') fail('E_INVALID', '目标记忆块不是组合块')

      const nextIds = input.childrenIds.map(x => String(x || '').trim()).filter(Boolean)
      const curSet = new Set(comp.childrenIds)
      const nextSet = new Set(nextIds)
      if (nextIds.length !== comp.childrenIds.length || nextSet.size !== curSet.size || nextIds.some(id => !curSet.has(id))) {
        fail('E_INVALID', '子块排序列表必须与当前组合块子块集合完全一致')
      }

      const ts = now()
      const childBlocks = this.loadChildrenSummarySync(nextIds)
      const nextPreview = this.buildCompositeSummaryPreview(childBlocks)
      this.db().prepare(`
        UPDATE memory_blocks SET children_ids_json = ?, body_preview = ?, updated_at = ? WHERE id = ?
      `).run(JSON.stringify(nextIds), nextPreview, ts, compositeId)

      await this.rewriteCompositeManifest(compositeId, nextIds, comp.title, comp.createdAt, ts, comp.tags)
      this.emitChanged({action: 'reorder', id: compositeId})
      return this.get(compositeId)
    })
  }

  async extractChild(input: {compositeId: string, childId: string}): Promise<MemoryExtractResult> {
    const compositeId = String(input?.compositeId || '').trim()
    const childId = String(input?.childId || '').trim()
    if (!compositeId || !childId) fail('E_INVALID', '缺少 compositeId 或 childId')

    return this.lock.run('block:' + compositeId, async () => {
      const compRow = this.getRow(compositeId)
      if (!compRow || compRow.archived) fail('E_NOT_FOUND', '找不到组合记忆块：' + compositeId)
      const comp = this.rowToBlockBase(compRow!)
      if (comp.blockKind !== 'composite') fail('E_INVALID', '目标记忆块不是组合块')
      if (!comp.childrenIds.includes(childId)) fail('E_NOT_FOUND', '组合块中不包含该子块：' + childId)

      const ts = now()
      this.db().prepare('UPDATE memory_blocks SET parent_id = NULL, updated_at = ? WHERE id = ?').run(ts, childId)
      const {remaining, unwrappedLastChildId} = await this.detachChildFromParent(compositeId, childId)

      this.emitChanged({action: 'extract', id: compositeId, childId})
      const extracted = await this.get(childId)
      const composite = remaining.length >= 2 ? await this.get(compositeId) : null
      return {
        extracted,
        composite,
        ...(unwrappedLastChildId ? {unwrappedLastChildId} : {}),
      }
    })
  }

  /**
   * Mount/sync a single or composite memory block onto `workbench:default` with ZERO AI rewriting.
   * Composites join children verbatim in order using `\n\n---\n\n`.
   */
  async openOnDesk(input: {blockId: string}): Promise<{spaceId: string, workId: string, title: string}> {
    const blockId = String(input?.blockId || '').trim()
    if (!blockId) fail('E_INVALID', '缺少 blockId')

    return this.lock.run('desk:' + blockId, async () => {
      const block = await this.get(blockId)
      if (block.archived) fail('E_NOT_FOUND', '该记忆块已归档：' + blockId)

      // Reuse already-mounted workbench draft if still active
      if (block.activeWorkId) {
        const existing = await this.ctx.works.read(WORKBENCH_SPACE_ID, block.activeWorkId).catch(() => null)
        if (existing) {
          await this.ctx.spaces.deskUpdate(WORKBENCH_SPACE_ID, d => {
            d.items = [{workId: existing.id, addedAt: now()}, ...d.items.filter(x => x.workId !== existing.id)]
          }).catch(() => {})
          return {spaceId: WORKBENCH_SPACE_ID, workId: existing.id, title: existing.title}
        }
      }

      // Pure verbatim assembly (zero AI rewriting)
      const deskTitle = (block.title || '未命名文稿').trim()
      const stripRedundantH1 = (text: string): string => {
        const clean = String(text || '').replace(/\r\n?/g, '\n').trim()
        const m = clean.match(/^#\s+([^\n]+)(?:\n+([\s\S]*))?$/)
        if (!m) return clean
        const norm = (s: string) => s.replace(/\s+/g, ' ').trim().toLowerCase()
        if (norm(m[1]) === norm(deskTitle) && (m[2] ?? '').trim()) {
          return (m[2] ?? '').trim()
        }
        return clean
      }
      let assembledBody: string
      if (block.blockKind === 'composite' && Array.isArray(block.children) && block.children.length > 0) {
        const parts = block.children
          .map((ch, idx) => {
            const raw = (ch.body || ch.title || '').trim()
            return idx === 0 ? stripRedundantH1(raw) : raw
          })
          .filter(Boolean)
        assembledBody = `# ${deskTitle}\n\n` + parts.join('\n\n---\n\n')
      } else {
        const raw = (block.body || block.title || '').trim()
        assembledBody = /^#\s/.test(raw) ? raw : `# ${deskTitle}\n\n${raw}`
      }

      const doc = await this.ctx.works.create(WORKBENCH_SPACE_ID, {
        title: deskTitle,
        kind: 'article',
        body: assembledBody,
        topic: block.tags[0] || undefined,
        status: 'draft',
      })
      await this.ctx.spaces.deskUpdate(WORKBENCH_SPACE_ID, d => {
        d.items = [{workId: doc.id, addedAt: now()}, ...d.items.filter(x => x.workId !== doc.id)]
      }).catch(() => {})
      this.ctx.emit('work/workbench-changed' as any, {workId: doc.id})

      this.db().prepare('UPDATE memory_blocks SET active_work_id = ?, updated_at = ? WHERE id = ?').run(doc.id, now(), block.id)
      this.emitChanged({action: 'openOnDesk', id: block.id, workId: doc.id})
      return {spaceId: WORKBENCH_SPACE_ID, workId: doc.id, title: doc.title}
    })
  }
}
