import {Context, Service} from 'cordis'
import {existsSync, readFileSync, realpathSync, watch, type FSWatcher} from 'node:fs'
import {copyFile, lstat, mkdir, readdir, readFile, realpath, stat, unlink, writeFile} from 'node:fs/promises'
import {homedir} from 'node:os'
import {basename, dirname, extname, isAbsolute, join, parse, relative, resolve} from 'node:path'
import {fail} from '../core/errors.ts'
import {exists, readJSON, writeJSON, uuid, now, fromSwiftDate, KeyedMutex, withFileLock} from '../core/util.ts'
import {defaultSusieHomeRoot, isDefaultHomeSpace, isIsolatedTempDir, type StorageSlots} from './storage-slots.ts'

declare module 'cordis' {
  interface Context {
    corpus: CorpusStore
  }
  interface Events {
    'corpus/changed'(info: {action: 'add' | 'update' | 'remove' | 'external', id?: string, qid?: string}): void
  }
}

export type CorpusMediaType = 'text' | 'image' | 'video' | 'audio' | 'other'

export interface CorpusMedia {
  relPath?: string
  absPath?: string
  externalUrl?: string
  mime?: string
  fileName?: string
  size?: number
  width?: number
  height?: number
  durationSec?: number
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
  mediaType?: CorpusMediaType
  media?: CorpusMedia
  createdAt: number
}

export interface CorpusStorageInfo {
  folderPath: string
  isDefault: boolean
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

const OTHER_EXT_MIMES: Record<string, string> = {
  '.pdf': 'application/pdf',
  '.html': 'text/html',
  '.htm': 'text/html',
  '.txt': 'text/plain',
  '.md': 'text/markdown',
  '.markdown': 'text/markdown',
  '.doc': 'application/msword',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xls': 'application/vnd.ms-excel',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.ppt': 'application/vnd.ms-powerpoint',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  '.csv': 'text/csv',
  '.tsv': 'text/tab-separated-values',
  '.json': 'application/json',
  '.yaml': 'application/yaml',
  '.yml': 'application/yaml',
  '.xml': 'application/xml',
  '.zip': 'application/zip',
  '.epub': 'application/epub+zip',
  '.rtf': 'application/rtf',
  '.srt': 'text/plain',
  '.vtt': 'text/vtt',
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
  'audio/wave': '.wav',
  'audio/mp4': '.m4a',
  'audio/x-m4a': '.m4a',
  'audio/m4a': '.m4a',
  'audio/flac': '.flac',
  'audio/x-flac': '.flac',
  'audio/aac': '.aac',
  'audio/ogg': '.ogg',
  'audio/opus': '.opus',
  'application/pdf': '.pdf',
  'text/html': '.html',
  'text/plain': '.txt',
  'text/markdown': '.md',
  'text/csv': '.csv',
  'application/json': '.json',
  'application/zip': '.zip',
  'application/msword': '.doc',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': '.docx',
  'application/vnd.ms-excel': '.xls',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': '.xlsx',
  'application/vnd.ms-powerpoint': '.ppt',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': '.pptx',
}

const RAW_SUBDIR_BY_TYPE: Record<'image' | 'video' | 'audio' | 'other', string> = {
  image: '图料',
  video: '视频',
  audio: '音频',
  other: '其他',
}

const SAFE_FILE_EXT_RE = /^\.[a-z0-9][a-z0-9._-]{0,15}$/i
const MANAGED_MEDIA_NAME_RE = /^cm-[0-9a-f]{12}\./i
const TEMP_DROP_FILE_RE = /(\.tmp|\.part|\.crdownload|\.download|~)$/i
const RAW_SKIP_DIRS = new Set(['node_modules', '.git', '.susie', '.noeflare', '.obsidian', '.trash', 'Library', '作品', 'corpus-media'])

function classifyExtAndMime(extCandidate: string, mimeCandidate: string): {ext: string, mime: string, mediaType: 'image' | 'video' | 'audio' | 'other'} | null {
  const cleanMime = String(mimeCandidate || '').trim().toLowerCase()
  let ext = String(extCandidate || '').trim().toLowerCase()
  if (!ext && cleanMime) {
    ext = MIME_TO_EXT[cleanMime] || ''
  }
  if (!ext || !SAFE_FILE_EXT_RE.test(ext)) return null

  if (IMAGE_EXT_MIMES[ext]) {
    return {ext, mime: IMAGE_EXT_MIMES[ext], mediaType: 'image'}
  }
  if (VIDEO_EXT_MIMES[ext]) {
    return {ext, mime: VIDEO_EXT_MIMES[ext], mediaType: 'video'}
  }
  if (AUDIO_EXT_MIMES[ext]) {
    return {ext, mime: AUDIO_EXT_MIMES[ext], mediaType: 'audio'}
  }
  const resolvedMime = OTHER_EXT_MIMES[ext] || (cleanMime && cleanMime.includes('/') ? cleanMime : 'application/octet-stream')
  return {ext, mime: resolvedMime, mediaType: 'other'}
}

function normalizeMediaRel(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined
  const posix = raw.trim().replace(/\\/g, '/').replace(/^\.\//, '')
  if (!posix || posix.includes('\0') || isAbsolute(posix) || /^[a-zA-Z]:/.test(posix)) return undefined
  const parts = posix.split('/')
  if (parts.some(p => !p || p === '.' || p === '..')) return undefined
  return parts.join('/')
}

function inferMediaType(rawType: unknown, media?: CorpusMedia): CorpusMediaType {
  if (rawType === 'image' || rawType === 'video' || rawType === 'audio' || rawType === 'other' || rawType === 'text') {
    return rawType
  }
  const mime = String(media?.mime || '').toLowerCase()
  if (mime.startsWith('video/')) return 'video'
  if (mime.startsWith('image/')) return 'image'
  if (mime.startsWith('audio/')) return 'audio'
  const candidate = media?.relPath || media?.fileName || media?.externalUrl || ''
  if (candidate) {
    const clean = candidate.split(/[?#]/)[0]
    const ext = extname(clean).toLowerCase()
    const info = classifyExtAndMime(ext, mime)
    if (info) {
      if (info.mediaType !== 'other' || media?.relPath || media?.fileName) {
        return info.mediaType
      }
    }
  }
  if (media?.relPath) return 'other'
  return 'text'
}

function defaultMediaSummary(media: CorpusMedia | undefined, mediaType: CorpusMediaType): string {
  const fileName = String(media?.fileName || '').trim()
  if (fileName) {
    const stem = fileName.replace(/\.[^.\/\\]+$/, '').trim()
    if (stem) return stem
  }
  if (mediaType === 'video') return '[视频]'
  if (mediaType === 'image') return '[图料]'
  if (mediaType === 'audio') return '[音频]'
  if (mediaType === 'other') return '[文件]'
  return ''
}

function defaultSourceLabelForMedia(mediaType: CorpusMediaType): string {
  if (mediaType === 'video') return '视频原料'
  if (mediaType === 'image') return '图料素材'
  if (mediaType === 'audio') return '音频原料'
  if (mediaType === 'other') return '文件原料'
  return 'Susie 提炼'
}

function defaultSourceTypeForMedia(mediaType: CorpusMediaType): string {
  if (mediaType === 'video') return 'video'
  if (mediaType === 'image') return 'image'
  if (mediaType === 'audio') return 'audio'
  if (mediaType === 'other') return 'file'
  return 'ai'
}

function hasCorpusPayload(item: {text?: string, media?: CorpusMedia}): boolean {
  return !!String(item.text || '').trim() || !!item.media?.relPath || !!item.media?.externalUrl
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
 * Single Source of Truth for the user's global Raw Materials Library ("原料库").
 * Unifies legacy `clips.json` and `hearth/fuel.json` into one canonical `corpus.json`
 * shared atomically between the native OCR/Web capture host and Hearth plugins.
 * Citations use stable short handles: `[@q-1a2b3c4d]`.
 */
export class CorpusStore extends Service {
  static inject = ['spaces', 'catalog', 'works']
  private dataDir: string
  private baseDir: string
  private mediaDir: string
  private corpusFile: string
  private slotsFallbackFile: string
  private legacyClipsFile: string | null
  private legacyFuelFile: string
  private localFolderOverride: string | null = null
  private localHomeRootOverride: string | null = null
  private migrated = false
  private cache: {mtime: number, items: CorpusItem[]} | null = null
  private qids = new Map<string, CorpusItem>()
  private lock = new KeyedMutex()
  private watcher: FSWatcher | null = null
  private rawWatcher: FSWatcher | null = null
  private rawParentWatcher: FSWatcher | null = null
  private rawWatchedPath = ''
  private rawScanTimer: NodeJS.Timeout | null = null
  private rawIngesting = false
  private rawIngestPending = false
  private savingRels = new Map<string, number>()
  private dismissedAutoRels = new Set<string>()
  private disposed = false

  constructor(ctx: Context, config: CorpusConfig) {
    super(ctx, 'corpus')
    this.dataDir = config.dataDir
    this.baseDir = config.hostDir || config.dataDir
    this.mediaDir = join(this.baseDir, 'corpus-media')
    this.corpusFile = join(this.baseDir, 'corpus.json')
    this.slotsFallbackFile = join(this.dataDir, 'storage-slots.json')
    this.legacyClipsFile = join(this.baseDir, 'clips.json')
    this.legacyFuelFile = join(config.dataDir, 'fuel.json')
    this.loadLocalSlotFallbackSync()

    // Reversible debounced file watcher on corpus.json via Cordis effect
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

    // Reversible FSWatcher on the active raw-materials folder (`原料`) for dropped-file auto-ingest
    ctx.effect(() => {
      this.disposed = false
      const slots = this.getStorageSlots()
      try { slots?.registerSlot('corpus', '原料') } catch {}
      this.refreshRawWatcher()
      const offSlots = ctx.on('storageSlots/changed', () => {
        this.cache = null
        this.refreshRawWatcher()
      })
      return () => {
        this.disposed = true
        offSlots()
        this.closeRawWatchers()
      }
    }, 'corpus:raw-watcher')
  }

  get filePath() { return this.corpusFile }

  private getStorageSlots(): StorageSlots | undefined {
    return this.ctx.get('storageSlots') as StorageSlots | undefined
  }

  private loadLocalSlotFallbackSync() {
    try {
      if (!existsSync(this.slotsFallbackFile)) return
      const raw = JSON.parse(readFileSync(this.slotsFallbackFile, 'utf8'))
      const ov = raw?.overrides?.corpus || raw?.overrides?.materials
      if (typeof ov === 'string' && ov.trim() && isAbsolute(ov.trim())) {
        this.localFolderOverride = resolve(ov.trim())
      }
      if (typeof raw?.homeRoot === 'string' && raw.homeRoot.trim() && isAbsolute(raw.homeRoot.trim())) {
        this.localHomeRootOverride = resolve(raw.homeRoot.trim())
      }
    } catch {}
  }

  /**
   * Resolve active raw-materials storage mode without creating directories on disk.
   * - Custom override (`corpus.setFolder` / `storageSlots` override) -> `raw-slot` (`isDefault: false`)
   * - Explicit `storageSlots` `homeRoot` -> `raw-slot` (`<homeRoot>/原料`, `isDefault: true`)
   * - Desktop app support (`!isIsolatedTempDir` and `~/Documents/Susie` exists or mounted) -> `raw-slot` (`~/Documents/Susie/原料`, `isDefault: true`)
   * - Isolated headless `selftest` temp dirs -> `legacy-media` (`<baseDir>/corpus-media`) so `11f/11y/11z` stay 100% unmodified.
   */
  private resolveStorageTargetSync(): {mode: 'raw-slot' | 'legacy-media', rawRoot: string, isDefault: boolean, defaultRawRoot: string} {
    const slots = this.getStorageSlots()
    const explicitOverride = slots ? slots.getSlotOverride('corpus') : this.localFolderOverride
    const homeRoot = slots ? slots.getHomeRoot() : (this.localHomeRootOverride || defaultSusieHomeRoot())
    const defaultRawRoot = join(homeRoot, '原料')

    if (explicitOverride) {
      return {mode: 'raw-slot', rawRoot: resolve(explicitOverride), isDefault: false, defaultRawRoot}
    }

    const hasExplicitHome = slots ? slots.hasExplicitHomeRoot() : Boolean(this.localHomeRootOverride)
    if (hasExplicitHome) {
      return {mode: 'raw-slot', rawRoot: defaultRawRoot, isDefault: true, defaultRawRoot}
    }

    const isolatedTemp = isIsolatedTempDir(this.dataDir) || isIsolatedTempDir(this.baseDir)
    if (!isolatedTemp) {
      const mounted = this.ctx.spaces?.mountedRoots?.() || []
      const homeActive = existsSync(homeRoot) || mounted.some(p => isDefaultHomeSpace(p, homeRoot))
      if (homeActive) {
        return {mode: 'raw-slot', rawRoot: defaultRawRoot, isDefault: true, defaultRawRoot}
      }
    }

    return {
      mode: 'legacy-media',
      rawRoot: this.mediaDir,
      isDefault: true,
      defaultRawRoot: isolatedTemp ? this.mediaDir : defaultRawRoot,
    }
  }

  storageInfo(): CorpusStorageInfo {
    const target = this.resolveStorageTargetSync()
    return {
      folderPath: target.mode === 'raw-slot' ? target.rawRoot : target.defaultRawRoot,
      isDefault: target.isDefault,
    }
  }

  async setFolder(folderPath: string | null): Promise<CorpusStorageInfo> {
    let normalized: string | null = null
    if (folderPath !== null && folderPath !== undefined && String(folderPath).trim() !== '') {
      const raw = String(folderPath).trim()
      if (!isAbsolute(raw)) fail('E_INVALID', '请提供原料库文件夹的绝对路径')
      const resolved = resolve(raw)
      if (parse(resolved).root === resolved || resolved.toLowerCase() === homedir().toLowerCase()) {
        fail('E_INVALID', '请选择一个具体的文件夹，而不是整个磁盘或用户主目录')
      }
      normalized = resolved
    }

    const slots = this.getStorageSlots()
    if (slots) {
      await slots.setSlotOverride('corpus', normalized)
      this.localFolderOverride = normalized
    } else {
      const cur = await readJSON<any>(this.slotsFallbackFile, {schema: 1, overrides: {}})
      const overrides = {...(cur?.overrides || {})}
      if (normalized) {
        overrides.corpus = normalized
        overrides.materials = normalized
      } else {
        delete overrides.corpus
        delete overrides.materials
      }
      await writeJSON(this.slotsFallbackFile, {...cur, schema: 1, overrides})
      this.localFolderOverride = normalized
    }

    this.cache = null
    this.dismissedAutoRels.clear()
    this.refreshRawWatcher()
    this.scheduleRawFolderIngest(40)
    this.ctx.emit('corpus/changed', {action: 'external'})
    return this.storageInfo()
  }

  private closeRawWatchers() {
    if (this.rawScanTimer) {
      clearTimeout(this.rawScanTimer)
      this.rawScanTimer = null
    }
    if (this.rawWatcher) {
      try { this.rawWatcher.close() } catch {}
      this.rawWatcher = null
    }
    if (this.rawParentWatcher) {
      try { this.rawParentWatcher.close() } catch {}
      this.rawParentWatcher = null
    }
    this.rawWatchedPath = ''
  }

  private refreshRawWatcher() {
    if (this.disposed || process.env.HEARTH_NO_WATCH) return
    const target = this.resolveStorageTargetSync()
    if (target.mode !== 'raw-slot') {
      this.closeRawWatchers()
      return
    }
    const rawRoot = target.rawRoot
    const rawExists = existsSync(rawRoot)
    if (rawExists && this.rawWatcher && this.rawWatchedPath === rawRoot) {
      return
    }

    this.closeRawWatchers()

    if (rawExists) {
      try {
        this.rawWatcher = watch(rawRoot, {recursive: true}, (_ev, filename) => {
          const rel = String(filename || '').replace(/\\/g, '/')
          if (rel) {
            const parts = rel.split('/')
            if (parts.some(p => p.startsWith('.') || RAW_SKIP_DIRS.has(p) || TEMP_DROP_FILE_RE.test(p))) return
          }
          this.scheduleRawFolderIngest(160)
        })
        this.rawWatchedPath = rawRoot
        this.rawWatcher.on('error', () => {
          this.rawWatcher?.close()
          this.rawWatcher = null
          this.rawWatchedPath = ''
        })
        this.scheduleRawFolderIngest(120)
      } catch { /* best-effort recursive watch */ }
      return
    }

    // `rawRoot` does not exist yet (lazy creation!): lightly watch its existing parent directory
    // so if the user manually creates `原料/` in Finder/Explorer and drops files, we attach immediately.
    const parentDir = dirname(rawRoot)
    const targetBase = basename(rawRoot)
    if (parentDir && parentDir !== rawRoot && existsSync(parentDir)) {
      try {
        this.rawParentWatcher = watch(parentDir, (_ev, filename) => {
          if (!filename || String(filename) === targetBase) {
            if (existsSync(rawRoot)) {
              this.refreshRawWatcher()
            }
          }
        })
        this.rawParentWatcher.on('error', () => {
          this.rawParentWatcher?.close()
          this.rawParentWatcher = null
        })
      } catch { /* best-effort parent watch */ }
    }
  }

  private markSavingRel(relPath: string) {
    const clean = normalizeMediaRel(relPath)
    if (!clean) return
    const cutoff = now() - 60_000
    for (const [k, ts] of this.savingRels.entries()) {
      if (ts < cutoff) this.savingRels.delete(k)
    }
    this.savingRels.set(clean, now())
  }

  private isRecentlySavedRel(relPath: string): boolean {
    const ts = this.savingRels.get(relPath)
    if (!ts) return false
    if (now() - ts > 60_000) {
      this.savingRels.delete(relPath)
      return false
    }
    return true
  }

  private scheduleRawFolderIngest(delayMs = 160) {
    if (this.disposed) return
    if (this.rawScanTimer) clearTimeout(this.rawScanTimer)
    this.rawScanTimer = setTimeout(() => {
      this.rawScanTimer = null
      this.scanAndIngestRawFolder().catch(() => {})
    }, delayMs)
  }

  private async scanAndIngestRawFolder(): Promise<number> {
    if (this.disposed) return 0
    if (this.rawIngesting) {
      this.rawIngestPending = true
      return 0
    }
    const target = this.resolveStorageTargetSync()
    if (target.mode !== 'raw-slot' || !existsSync(target.rawRoot)) return 0

    this.rawIngesting = true
    try {
      const rawRoot = target.rawRoot
      const candidates: Array<{relPath: string, fileName: string, mime: string, size: number, mtimeMs: number, mediaType: CorpusMediaType}> = []

      const walk = async (dir: string, relPrefix: string, depth: number) => {
        if (depth > 2 || candidates.length >= 200) return
        const entries = await readdir(dir, {withFileTypes: true}).catch(() => [])
        for (const ent of entries) {
          if (candidates.length >= 200) break
          const name = ent.name
          if (!name || name.startsWith('.') || name.startsWith('~$') || TEMP_DROP_FILE_RE.test(name)) continue
          if (name === 'corpus.json' || name === 'clips.json' || name.endsWith('.lock')) continue
          const full = join(dir, name)
          const relPath = relPrefix ? `${relPrefix}/${name}` : name
          if (ent.isDirectory()) {
            if (RAW_SKIP_DIRS.has(name)) continue
            await walk(full, relPath, depth + 1)
          } else if (ent.isFile()) {
            if (this.isRecentlySavedRel(relPath) || this.dismissedAutoRels.has(relPath)) continue
            const ext = extname(name).toLowerCase()
            const spec = classifyExtAndMime(ext, '')
            if (!spec) continue
            const st = await stat(full).catch(() => null)
            if (!st || !st.isFile() || st.size <= 0) continue
            candidates.push({
              relPath,
              fileName: name,
              mime: spec.mime,
              size: st.size,
              mtimeMs: Math.round(st.mtimeMs) || now(),
              mediaType: spec.mediaType,
            })
          }
        }
      }

      await walk(rawRoot, '', 0)
      if (!candidates.length) return 0

      return await this.lock.run('corpus', async () => withFileLock(this.corpusFile + '.lock', async () => {
        const items = [...(await this.readDiskStrict())]
        const existingRels = new Set(
          items.map(x => normalizeMediaRel(x.media?.relPath)).filter((x): x is string => !!x),
        )
        let addedCount = 0
        for (const cand of candidates) {
          if (existingRels.has(cand.relPath) || this.isRecentlySavedRel(cand.relPath)) continue
          existingRels.add(cand.relPath)
          const media: CorpusMedia = {
            relPath: cand.relPath,
            mime: cand.mime,
            fileName: cand.fileName,
            size: cand.size,
          }
          const created = this.normalizeItem({
            id: uuid().toUpperCase(),
            text: defaultMediaSummary(media, cand.mediaType),
            note: '',
            source: '文件夹自动收录',
            sourceType: defaultSourceTypeForMedia(cand.mediaType),
            originApp: '',
            originTitle: cand.fileName,
            originUrl: '',
            mediaType: cand.mediaType,
            media,
            createdAt: cand.mtimeMs,
          })
          items.unshift(created)
          addedCount++
        }
        if (addedCount > 0) {
          items.sort((a, b) => b.createdAt - a.createdAt)
          await this.writeDisk(items)
          this.ctx.emit('corpus/changed', {action: 'add'})
        }
        return addedCount
      }))
    } catch {
      return 0
    } finally {
      this.rawIngesting = false
      if (this.rawIngestPending && !this.disposed) {
        this.rawIngestPending = false
        this.scheduleRawFolderIngest(200)
      }
    }
  }

  private resolveSafeUnder(rootDir: string, relPath: string): string | null {
    const absRoot = resolve(rootDir)
    const candidateAbs = resolve(absRoot, relPath)
    const relCheck = relative(absRoot, candidateAbs)
    if (!relCheck || relCheck.startsWith('..') || isAbsolute(relCheck)) return null
    return join(absRoot, ...relPath.split('/'))
  }

  private resolveMediaAbsSync(relPath: string): string | undefined {
    if (relPath.startsWith('corpus-media/')) {
      return this.resolveSafeUnder(this.baseDir, relPath) || undefined
    }
    const target = this.resolveStorageTargetSync()
    if (target.mode === 'raw-slot') {
      const primary = this.resolveSafeUnder(target.rawRoot, relPath)
      if (primary && existsSync(primary)) return primary
      if (target.defaultRawRoot !== target.rawRoot) {
        const fallbackDef = this.resolveSafeUnder(target.defaultRawRoot, relPath)
        if (fallbackDef && existsSync(fallbackDef)) return fallbackDef
      }
      const fallbackBase = this.resolveSafeUnder(this.baseDir, relPath)
      if (fallbackBase && existsSync(fallbackBase)) return fallbackBase
      return primary || undefined
    }
    return this.resolveSafeUnder(this.baseDir, relPath) || undefined
  }

  private normalizeMedia(raw: any): CorpusMedia | undefined {
    if (!raw || typeof raw !== 'object') return undefined
    const media: CorpusMedia = {}
    const relPath = normalizeMediaRel(raw.relPath)
    if (relPath) {
      const resolvedAbs = this.resolveMediaAbsSync(relPath)
      if (resolvedAbs) {
        media.relPath = relPath
        media.absPath = resolvedAbs
      }
    }
    if (typeof raw.externalUrl === 'string' && raw.externalUrl.trim()) media.externalUrl = raw.externalUrl.trim()
    if (typeof raw.mime === 'string' && raw.mime.trim()) media.mime = raw.mime.trim()
    if (typeof raw.fileName === 'string' && raw.fileName.trim()) media.fileName = raw.fileName.trim()
    if (Number.isFinite(Number(raw.size)) && Number(raw.size) >= 0 && raw.size !== undefined && raw.size !== '') media.size = Number(raw.size)
    if (Number.isFinite(Number(raw.width)) && Number(raw.width) > 0) media.width = Number(raw.width)
    if (Number.isFinite(Number(raw.height)) && Number(raw.height) > 0) media.height = Number(raw.height)
    if (Number.isFinite(Number(raw.durationSec)) && Number(raw.durationSec) >= 0 && raw.durationSec !== undefined && raw.durationSec !== '') media.durationSec = Number(raw.durationSec)
    if (!media.relPath && !media.externalUrl && !media.mime && !media.fileName) return undefined
    return media
  }

  private resolveDeletableMediaTarget(relPath: string): {abs: string, guardRoot: string} | null {
    const norm = normalizeMediaRel(relPath)
    if (!norm) return null
    if (norm.startsWith('corpus-media/')) {
      const abs = resolve(this.baseDir, norm)
      const relToMedia = relative(resolve(this.mediaDir), abs)
      if (!relToMedia || relToMedia.startsWith('..') || isAbsolute(relToMedia)) return null
      return {abs, guardRoot: this.mediaDir}
    }
    const target = this.resolveStorageTargetSync()
    if (target.mode === 'raw-slot') {
      const fileBase = norm.split('/').pop() || ''
      if (!MANAGED_MEDIA_NAME_RE.test(fileBase)) {
        // User-dropped original file: remember dismissal so FSWatcher doesn't re-add it, never unlink user's file
        this.dismissedAutoRels.add(norm)
        return null
      }
      const abs = this.resolveSafeUnder(target.rawRoot, norm)
      if (!abs) return null
      return {abs, guardRoot: target.rawRoot}
    }
    return null
  }

  private async cleanupUnreferencedMedia(removedRelPaths: string[], keptItems: CorpusItem[]) {
    if (!removedRelPaths.length) return
    const activeRels = new Set(
      keptItems
        .map(x => normalizeMediaRel(x.media?.relPath))
        .filter((x): x is string => !!x),
    )
    const uniqueRemoved = [...new Set(removedRelPaths.map(r => normalizeMediaRel(r)).filter((x): x is string => !!x))]
    for (const relPath of uniqueRemoved) {
      if (activeRels.has(relPath)) continue
      const target = this.resolveDeletableMediaTarget(relPath)
      if (!target) continue
      try {
        const st = await lstat(target.abs)
        if (!st.isFile() || st.isSymbolicLink()) continue
        const realGuard = await realpath(target.guardRoot).catch(() => null)
        if (realGuard) {
          const realFile = await realpath(target.abs).catch(() => null)
          if (!realFile) continue
          const relCheck = relative(realGuard, realFile)
          if (!relCheck || relCheck.startsWith('..') || isAbsolute(relCheck)) continue
        }
        await unlink(target.abs)
      } catch { /* ignore ENOENT or cleanup error */ }
    }
  }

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
    const media = this.normalizeMedia(c.media)
    const mediaType = inferMediaType(c.mediaType, media)
    return {
      id: String(c.id || uuid().toUpperCase()),
      qid: '',
      text: String(c.text || '').trim(),
      note: String(c.note || ''),
      context: String(c.context || ''),
      source: String(c.source || '原料捕捉'),
      sourceType: String(c.sourceType || 'screen'),
      originApp: String(c.originApp || ''),
      ...(c.originBundleID ? {originBundleID: String(c.originBundleID)} : {}),
      originTitle: String(c.originTitle || ''),
      originUrl: String(c.originUrl || ''),
      tags,
      ...(topic ? {topic} : {}),
      ...(c.form ? {form: String(c.form).trim()} : {}),
      mediaType,
      ...(media ? {media} : {}),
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
          if (!raw) continue
          const item = this.normalizeItem(raw)
          if (!hasCorpusPayload(item)) continue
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
      items = arr.map((c: any) => this.normalizeItem(c)).filter((c: CorpusItem) => hasCorpusPayload(c))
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
      fail('E_CORRUPT', `原料库文件已损坏，已阻止覆盖并备份至 ${backup}`)
    }
    const arr = Array.isArray(parsed) ? parsed : (parsed?.items ?? parsed?.clips)
    if (!Array.isArray(arr)) {
      const backup = `${target}.corrupt-${now()}.json`
      await copyFile(target, backup).catch(() => {})
      fail('E_CORRUPT', `原料库文件格式异常，已阻止覆盖并备份至 ${backup}`)
    }
    const items = arr.map((c: any) => this.normalizeItem(c)).filter((c: CorpusItem) => hasCorpusPayload(c))
    items.sort((a, b) => b.createdAt - a.createdAt)
    this.assignQids(items)
    return items
  }

  private async writeDisk(items: CorpusItem[]) {
    const clean = items.map(({qid: _q, media, ...rest}) => {
      if (!media) return rest
      const {absPath: _abs, ...cleanMedia} = media
      return {...rest, media: cleanMedia}
    })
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
    if (!hit) fail('E_NOT_FOUND', '原料不存在：' + ref)
    return hit!
  }

  async tryGet(ref: string) { try { return await this.get(ref) } catch { return null } }

  async saveMedia(input: {dataUrl?: string, sourcePath?: string, fileName?: string, mime?: string}): Promise<{relPath: string, absPath: string, mime: string, fileName: string, size: number, mediaType: 'image' | 'video' | 'audio' | 'other'}> {
    const rawDataUrl = typeof input?.dataUrl === 'string' ? input.dataUrl.trim() : ''
    const rawSourcePath = typeof input?.sourcePath === 'string' ? input.sourcePath.trim() : ''
    if (!rawDataUrl && !rawSourcePath) fail('E_INVALID', '缺少媒体文件（需提供 dataUrl 或 sourcePath）')

    const incomingName = String(input?.fileName || (rawSourcePath ? basename(rawSourcePath) : '')).trim()
    const incomingMime = String(input?.mime || '').trim().toLowerCase()

    const resolveSpec = (nameCandidate: string, mimeCandidate: string) => {
      const extFromName = extname(nameCandidate).toLowerCase()
      return classifyExtAndMime(extFromName, mimeCandidate)
    }

    const storageTarget = this.resolveStorageTargetSync()
    const prepareDest = async (mediaType: 'image' | 'video' | 'audio' | 'other', ext: string) => {
      const storedName = `cm-${uuid().replace(/-/g, '').slice(0, 12)}${ext}`
      if (storageTarget.mode === 'raw-slot') {
        const subDir = RAW_SUBDIR_BY_TYPE[mediaType]
        const relPath = `${subDir}/${storedName}`
        this.markSavingRel(relPath)
        const slots = this.getStorageSlots()
        const targetDir = slots && storageTarget.isDefault && slots.hasExplicitHomeRoot()
          ? await slots.resolveSlotDir('corpus', subDir, {ensure: true})
          : join(storageTarget.rawRoot, subDir)
        await mkdir(targetDir, {recursive: true})
        return {relPath, absPath: join(targetDir, storedName), storedName, isRawSlot: true}
      }
      await mkdir(this.mediaDir, {recursive: true})
      const relPath = `corpus-media/${storedName}`
      return {relPath, absPath: join(this.mediaDir, storedName), storedName, isRawSlot: false}
    }

    if (rawSourcePath) {
      let st
      try {
        st = await stat(rawSourcePath)
      } catch {
        fail('E_NOT_FOUND', '找不到源文件：' + rawSourcePath)
      }
      if (!st!.isFile()) fail('E_INVALID', '源路径不是普通文件')
      if (st!.size <= 0) fail('E_INVALID', '文件为空')
      const resolved = resolveSpec(incomingName || basename(rawSourcePath), incomingMime)
      if (!resolved) fail('E_INVALID', '无法识别文件扩展名（请为文件保留有效扩展名）')
      const dest = await prepareDest(resolved!.mediaType, resolved!.ext)
      await copyFile(rawSourcePath, dest.absPath)
      if (dest.isRawSlot) this.refreshRawWatcher()
      return {
        relPath: dest.relPath,
        absPath: dest.absPath,
        mime: resolved!.mime,
        fileName: incomingName || basename(rawSourcePath) || dest.storedName,
        size: st!.size,
        mediaType: resolved!.mediaType,
      }
    }

    const match = rawDataUrl.match(/^data:([^;,]+);base64,([\s\S]+)$/i)
    if (!match) fail('E_INVALID', '无效的 dataUrl（仅支持 base64 编码的数据）')
    const dataMime = match![1].trim().toLowerCase()
    const b64 = match![2].replace(/\s+/g, '')
    const resolved = resolveSpec(incomingName, incomingMime || dataMime)
    if (!resolved) fail('E_INVALID', '不支持的文件格式或缺少文件扩展名')
    const buf = Buffer.from(b64, 'base64')
    if (!buf.length) fail('E_INVALID', '文件数据为空')
    const dest = await prepareDest(resolved!.mediaType, resolved!.ext)
    await writeFile(dest.absPath, buf)
    if (dest.isRawSlot) this.refreshRawWatcher()
    return {
      relPath: dest.relPath,
      absPath: dest.absPath,
      mime: resolved!.mime,
      fileName: incomingName || dest.storedName,
      size: buf.length,
      mediaType: resolved!.mediaType,
    }
  }

  async list(filter: {query?: string, source?: string, sourceType?: string, topic?: string, tag?: string, tags?: string[], mediaType?: CorpusMediaType, hasNote?: boolean, limit?: number, offset?: number} = {}) {
    let items = await this.all()
    if (filter.query?.trim()) items = (await this.search(filter.query, 2000)).map(x => x.item)
    if (filter.source) items = items.filter(f => f.source === filter.source || f.sourceType === filter.source)
    if (filter.sourceType) items = items.filter(f => f.sourceType === filter.sourceType)
    if (filter.mediaType) {
      if (filter.mediaType === 'text') {
        items = items.filter(f => !f.mediaType || f.mediaType === 'text')
      } else {
        items = items.filter(f => f.mediaType === filter.mediaType)
      }
    }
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
    const offset = filter.offset ?? 0
    const limit = Math.min(filter.limit ?? 100, 1000)
    return {total: items.length, items: items.slice(offset, offset + limit)}
  }

  /** Lexical + CJK bigram ranking across text, notes, source, tags, fileName and topic metadata. */
  async search(query: string, limit = 8) {
    const q = normalizeForSearch(query || '')
    if (!q) return []
    const qNoHash = q.replace(/^#+/, '')
    const qb = bigrams(q)
    const terms = (query || '').split(/[\s,，、]+/).map(normalizeForSearch).filter(Boolean)
    const scored = (await this.all()).map(item => {
      const text = normalizeForSearch(item.text), note = normalizeForSearch(item.note)
      const itemTags = item.tags || (item.topic ? [item.topic] : [])
      const meta = normalizeForSearch([item.source, item.originTitle, item.media?.fileName || '', item.topic || '', ...itemTags].join(' '))
      let score = 0
      if (text.includes(q)) score += 10
      if (note.includes(q)) score += 6
      if (meta.includes(q) || (qNoHash && qNoHash !== q && itemTags.some(t => normalizeForSearch(t).includes(qNoHash)))) score += 3
      for (const t of terms) {
        const tNoHash = t.replace(/^#+/, '')
        if (t.length > 1 && (text.includes(t) || note.includes(t) || (tNoHash && meta.includes(tNoHash)))) score += 2
      }
      const fb = bigrams(item.text + item.note + (item.media?.fileName || ''))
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
    text?: string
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
    mediaType?: CorpusMediaType
    media?: CorpusMedia
    createdAt?: number
    date?: number
  }): Promise<CorpusItem & {created: boolean, duplicate: boolean}> {
    const cleanMedia = this.normalizeMedia(input?.media)
    const hasMedia = !!cleanMedia?.relPath || !!cleanMedia?.externalUrl
    const resolvedMediaType = inferMediaType(input?.mediaType, cleanMedia)
    let cleanText = String(input?.text ?? '').trim()
    if (!cleanText && hasMedia) {
      cleanText = defaultMediaSummary(cleanMedia, resolvedMediaType)
    }
    if (!cleanText && !hasMedia) fail('E_INVALID', '原料内容不能为空')
    return this.lock.run('corpus', async () => withFileLock(this.corpusFile + '.lock', async () => {
      const items = [...(await this.readDiskStrict())]
      const dup = items.find(x => {
        if (input.id && x.id === input.id) return true
        if (hasMedia) {
          if (cleanMedia?.relPath && x.media?.relPath === cleanMedia.relPath) return true
          if (cleanMedia?.externalUrl && x.media?.externalUrl === cleanMedia.externalUrl && x.text === cleanText) return true
          return false
        }
        return x.text === cleanText && (!input.originUrl || x.originUrl === input.originUrl)
      })
      if (dup) return {...dup, created: false, duplicate: true}
      const resolvedCreatedAt = Number(input.createdAt) || (typeof input.date === 'number' ? fromSwiftDate(input.date) : 0) || now()
      const resolvedOriginApp = input.originApp !== undefined
        ? String(input.originApp)
        : ((!input.sourceType || input.sourceType === 'ai') ? 'NoefLare' : '')
      const createdItem = this.normalizeItem({
        id: input.id || uuid().toUpperCase(),
        text: cleanText,
        note: input.note || '',
        source: input.source || (hasMedia ? defaultSourceLabelForMedia(resolvedMediaType) : 'Noe 提炼'),
        sourceType: input.sourceType || (hasMedia ? defaultSourceTypeForMedia(resolvedMediaType) : 'ai'),
        context: input.context || '',
        originApp: resolvedOriginApp,
        ...(input.originBundleID ? {originBundleID: String(input.originBundleID)} : {}),
        originTitle: input.originTitle || '',
        originUrl: input.originUrl || '',
        ...(input.tags !== undefined ? {tags: input.tags} : {}),
        topic: input.topic,
        form: input.form,
        mediaType: resolvedMediaType,
        ...(cleanMedia ? {media: cleanMedia} : {}),
        createdAt: resolvedCreatedAt,
      })
      if (cleanMedia?.relPath) this.savingRels.delete(cleanMedia.relPath)
      items.unshift(createdItem)
      await this.writeDisk(items)
      const fresh = await this.get(createdItem.id)
      this.ctx.emit('corpus/changed', {action: 'add', id: fresh.id, qid: fresh.qid})
      return {...fresh, created: true, duplicate: false}
    }))
  }

  async update(ref: string, patch: {text?: string, note?: string, tags?: string[], topic?: string, form?: string, source?: string, originTitle?: string, originUrl?: string, context?: string, mediaType?: CorpusMediaType, media?: CorpusMedia | null}): Promise<CorpusItem> {
    const target = await this.get(ref)
    return this.lock.run('corpus', async () => withFileLock(this.corpusFile + '.lock', async () => {
      const items = [...(await this.readDiskStrict())]
      const idx = items.findIndex(x => x.id === target.id)
      if (idx < 0) fail('E_NOT_FOUND', '未找到该条原料：' + ref)
      const cur = items[idx]
      const nextMedia = patch.media === null ? undefined : (patch.media !== undefined ? this.normalizeMedia(patch.media) : cur.media)
      const nextMediaType = patch.mediaType !== undefined ? patch.mediaType : inferMediaType(cur.mediaType, nextMedia)
      let nextText = patch.text !== undefined ? String(patch.text).trim() : cur.text
      const hasMedia = !!nextMedia?.relPath || !!nextMedia?.externalUrl
      if (!nextText && hasMedia) {
        nextText = defaultMediaSummary(nextMedia, nextMediaType)
      }
      if (!nextText && !hasMedia) fail('E_INVALID', '原料原文不能为空')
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
        mediaType: nextMediaType,
        media: nextMedia,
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
      const existing = await this.readDiskStrict()
      const removed = existing.filter(x => x.id === target.id)
      if (!removed.length) return false
      const items = existing.filter(x => x.id !== target.id)
      await this.writeDisk(items)
      const removedRels = removed.map(x => x.media?.relPath).filter((x): x is string => !!x)
      await this.cleanupUnreferencedMedia(removedRels, items)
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
      const removedRels: string[] = []
      const kept: CorpusItem[] = []
      for (const item of items) {
        if (refSet.has(item.id.toLowerCase()) || refSet.has(item.qid.toLowerCase())) {
          removedIds.push(item.id)
          if (item.media?.relPath) removedRels.push(item.media.relPath)
        } else {
          kept.push(item)
        }
      }
      if (removedIds.length > 0) {
        await this.writeDisk(kept)
        await this.cleanupUnreferencedMedia(removedRels, kept)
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
