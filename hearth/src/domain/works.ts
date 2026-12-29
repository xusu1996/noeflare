import {Context, Service} from 'cordis'
import {readFile, readdir, rename, rm, unlink, mkdir} from 'node:fs/promises'
import {join, dirname, basename} from 'node:path'
import {fail} from '../core/errors.ts'
import {atomicWrite, exists, sha, uuid, validName, sanitizeFileStem, KeyedMutex, withFileLock, now} from '../core/util.ts'
import {FrontMatter, splitFrontMatter, joinFrontMatter, toBlocks, titleOf, type Block} from './markdown.ts'
import {isDefaultHomeSpace, type StorageSlots} from './storage-slots.ts'

declare module 'cordis' {
  interface Context {
    works: Works
  }
  interface Events {
    'work/changed'(spaceId: string, workId: string, info: {version: string, reason: string, rel: string}): void
  }
}

export type WorkKind = 'article' | 'image_text' | 'video' | 'short_post' | 'script' | 'note'
export type WorkStatus = 'draft' | 'final' | 'archived'

const WORK_KINDS = new Set<WorkKind>(['article', 'image_text', 'video', 'short_post', 'script', 'note'])

export interface WorkMeta {
  id: string
  hasId: boolean
  rel: string
  folder: string
  fileName: string
  title: string
  kind: WorkKind
  status: WorkStatus
  topic?: string
  parent?: string
  version: string
}

export interface WorkDoc extends WorkMeta {
  spaceId: string
  body: string
  blocks: Block[]
  mtimeMs?: number
}

export const derivedId = (rel: string) => 'w-' + sha(rel, 12)
export const versionOf = (text: string) => sha(text, 16)

/** Parse a document file into catalog metadata. Pure function, shared with the catalog. */
export function parseWorkFile(rel: string, text: string): WorkMeta & {body: string, front: FrontMatter | null} {
  const {front, body} = splitFrontMatter(text)
  const fileName = rel.split('/').pop()!
  const folder = rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : ''
  const ownId = front?.get('id')
  const id = ownId && /^[\w-]{4,64}$/.test(ownId) ? ownId : derivedId(rel)
  const k = front?.get('kind')
  const kind: WorkKind = WORK_KINDS.has(k as WorkKind) ? (k as WorkKind) : /口播|脚本|script/i.test(fileName) ? 'script' : 'article'
  const s = front?.get('status')
  const status: WorkStatus = s === 'final' || s === 'archived' ? s : 'draft'
  return {
    id, hasId: !!ownId && id === ownId, rel, folder, fileName,
    title: titleOf(body, front, fileName), kind, status,
    topic: front?.get('topic'), parent: front?.get('parent'),
    version: versionOf(text), body, front,
  }
}

const sanitize = (title: string) => sanitizeFileStem(title, '未命名', 80)

function defaultHomeWorkFolder(kind: WorkKind, title: string): string {
  const cleanTitle = title.trim()
  if (/^(AGENTS|NOEFLARE)$/i.test(cleanTitle)) return ''
  if (kind === 'image_text') return '作品/图文'
  if (kind === 'video' || kind === 'script') return '作品/视频'
  if (kind === 'short_post') return '作品/短文'
  return '作品/文章'
}

/**
 * Works are Markdown files inside a Space. The file is the single source of
 * truth for the text; every kernel write is version-checked, atomic, and
 * preceded by a snapshot under `.noeflare/versions/<id>/`.
 */
export class Works extends Service {
  static inject = ['spaces', 'catalog']
  private mutex = new KeyedMutex()
  private keepVersions = 50

  constructor(ctx: Context) {
    super(ctx, 'works')
  }

  async readRel(spaceId: string, rel: string): Promise<WorkDoc> {
    const path = await this.ctx.spaces.resolve(spaceId, rel)
    let text: string
    try { text = await readFile(path, 'utf8') } catch { return fail('E_NOT_FOUND', '找不到文稿：' + rel) }
    const meta = parseWorkFile(rel, text)
    const {front, ...rest} = meta
    return {...rest, spaceId, blocks: toBlocks(meta.body)}
  }

  async read(spaceId: string, workId: string): Promise<WorkDoc> {
    let row = await this.ctx.catalog.byId(spaceId, workId)
    if (!row) {
      await this.ctx.catalog.sync(spaceId, true)
      row = await this.ctx.catalog.byId(spaceId, workId)
    }
    if (!row) fail('E_NOT_FOUND', '找不到文稿：' + workId)
    const doc = await this.readRel(spaceId, row!.rel).catch(async e => {
      // File moved externally: resync once and retry by id.
      await this.ctx.catalog.sync(spaceId, true)
      const again = await this.ctx.catalog.byId(spaceId, workId)
      if (!again) throw e
      return this.readRel(spaceId, again.rel)
    })
    if (doc.id !== workId) {
      await this.ctx.catalog.sync(spaceId, true)
      const again = await this.ctx.catalog.byId(spaceId, workId)
      if (!again) fail('E_NOT_FOUND', '文稿已移动或改名：' + workId)
      return this.readRel(spaceId, again!.rel)
    }
    return doc
  }

  async create(spaceId: string, input: {title: string, kind?: WorkKind, folder?: string, body?: string, parent?: string, topic?: string, status?: WorkStatus}) {
    let folder = (input.folder || '').replace(/^\/+|\/+$/g, '')
    if (folder && !folder.split('/').every(validName)) fail('E_INVALID', '文件夹名称无效')
    const title = (input.title || '').trim() || '未命名'
    const resolvedKind: WorkKind = input.kind || 'article'
    if (!folder) {
      const spaceRoot = await this.ctx.spaces.root(spaceId)
      const slots = this.ctx.get('storageSlots') as StorageSlots | undefined
      const isHome = slots ? slots.isDefaultHomeSpace(spaceRoot) : isDefaultHomeSpace(spaceRoot)
      if (isHome) {
        folder = defaultHomeWorkFolder(resolvedKind, title)
      }
    }
    const base = sanitize(title)
    const id = 'w-' + uuid().replace(/-/g, '').slice(0, 12)
    const front = new FrontMatter()
    front.set('id', id)
    front.set('kind', resolvedKind)
    front.set('status', input.status || 'draft')
    if (input.topic) front.set('topic', input.topic)
    if (input.parent) front.set('parent', input.parent)
    front.set('created', new Date().toISOString())
    const rawBody = (input.body || '').trim()
    return this.mutex.run(spaceId + ':create', async () => {
      for (let n = 1; n < 500; n++) {
        const effectiveTitle = n === 1 ? title : `${title} ${n}`
        const fileName = (n === 1 ? base : `${base} ${n}`) + '.md'
        const rel = folder ? `${folder}/${fileName}` : fileName
        const path = await this.ctx.spaces.resolve(spaceId, rel)
        if (await exists(path)) continue
        const body = (/^#\s/.test(rawBody) ? rawBody : `# ${effectiveTitle}\n\n${rawBody}`).trimEnd() + '\n'
        const text = joinFrontMatter(front, body)
        await mkdir(dirname(path), {recursive: true})
        try { await atomicWrite(path, text, {exclusive: true}) } catch (e: any) { if (e?.code === 'EEXIST') continue; throw e }
        await this.ctx.catalog.upsert(spaceId, rel)
        const doc = await this.readRel(spaceId, rel)
        this.ctx.emit('work/changed', spaceId, doc.id, {version: doc.version, reason: 'create', rel})
        return doc
      }
      return fail('E_CONFLICT', '同名文件过多，请换一个标题')
    })
  }

  private async lockFile(spaceId: string, workId: string) {
    return join(await this.ctx.spaces.privateDir(spaceId), 'locks', workId.replace(/[^\w-]/g, '_') + '.lock')
  }

  /**
   * Replace the body (and optionally owned front-matter keys) of a work.
   * `expectVersion` must equal the current file version, otherwise E_CONFLICT.
   * Guarded by an OS-atomic cross-process lock so two app instances cannot silently overwrite each other.
   */
  async write(spaceId: string, workId: string, change: {body?: string, meta?: Partial<Record<'kind' | 'status' | 'topic' | 'parent', string | null>>}, opts: {expectVersion: string, reason: string}) {
    if (!opts?.expectVersion) fail('E_INVALID', '写入必须提供 expectVersion')
    return this.mutex.run(spaceId + ':' + workId, async () => withFileLock(await this.lockFile(spaceId, workId), async () => {
      const cur = await this.read(spaceId, workId)
      const path = await this.ctx.spaces.resolve(spaceId, cur.rel)
      const old = await readFile(path, 'utf8')
      const liveVersion = versionOf(old)
      if (liveVersion !== opts.expectVersion || cur.version !== opts.expectVersion) {
        fail('E_CONFLICT', '文稿在此期间被修改过，请重新读取', {current: liveVersion, expected: opts.expectVersion})
      }
      const parsed = splitFrontMatter(old)
      let front = parsed.front
      if (change.meta && Object.keys(change.meta).length) {
        front = front || new FrontMatter()
        if (!front.get('id')) front.set('id', cur.id)
        for (const [k, v] of Object.entries(change.meta)) front.set(k, v ?? null)
      }
      const body = change.body !== undefined ? change.body : parsed.body
      const next = joinFrontMatter(front, body)
      if (next === old) return cur
      await this.snapshot(spaceId, cur.id, old, liveVersion)
      await atomicWrite(path, next)
      await this.ctx.catalog.upsert(spaceId, cur.rel)
      const doc = await this.readRel(spaceId, cur.rel)
      this.ctx.emit('work/changed', spaceId, doc.id, {version: doc.version, reason: opts.reason, rel: cur.rel})
      return doc
    }))
  }

  /** Give a work a durable identity by writing `id` into its front matter (once). */
  async ensureId(spaceId: string, workId: string) {
    return this.mutex.run(spaceId + ':' + workId, async () => withFileLock(await this.lockFile(spaceId, workId), async () => {
      const cur = await this.read(spaceId, workId)
      if (cur.hasId) return cur
      const path = await this.ctx.spaces.resolve(spaceId, cur.rel)
      const old = await readFile(path, 'utf8')
      const {front, body} = splitFrontMatter(old)
      const f = front || new FrontMatter()
      f.set('id', cur.id)
      await this.snapshot(spaceId, cur.id, old, cur.version)
      await atomicWrite(path, joinFrontMatter(f, body))
      await this.ctx.catalog.upsert(spaceId, cur.rel)
      const doc = await this.readRel(spaceId, cur.rel)
      this.ctx.emit('work/changed', spaceId, doc.id, {version: doc.version, reason: 'bind-id', rel: cur.rel})
      return doc
    }))
  }

  async move(spaceId: string, workId: string, to: {folder?: string, fileName?: string}, opts: {expectVersion: string, dedupe?: boolean}) {
    return this.mutex.run(spaceId + ':' + workId, async () => withFileLock(await this.lockFile(spaceId, workId), async () => {
      const cur = await this.read(spaceId, workId)
      if (cur.version !== opts.expectVersion) fail('E_CONFLICT', '文稿在此期间被修改过')
      if (!cur.hasId) fail('E_INVALID', '请先绑定文稿身份（ensureId）再移动，以免丢失会话关联')
      const folder = to.folder !== undefined ? to.folder.replace(/^\/+|\/+$/g, '') : cur.folder
      const rawStem = to.fileName ? sanitize(to.fileName.replace(/\.md$/i, '')) : cur.fileName.replace(/\.md$/i, '')
      if (folder && !folder.split('/').every(validName)) fail('E_INVALID', '文件夹名称无效')
      const src = await this.ctx.spaces.resolve(spaceId, cur.rel)
      let rel = ''
      let dst = ''
      if (opts.dedupe) {
        for (let n = 1; n < 500; n++) {
          const candidateName = (n === 1 ? rawStem : `${rawStem} ${n}`) + '.md'
          const candidateRel = folder ? `${folder}/${candidateName}` : candidateName
          const candidateDst = await this.ctx.spaces.resolve(spaceId, candidateRel)
          if (candidateDst === src) return cur
          if (!(await exists(candidateDst))) {
            rel = candidateRel
            dst = candidateDst
            break
          }
        }
        if (!dst) fail('E_CONFLICT', '目标位置同名文件过多')
      } else {
        const fileName = rawStem + '.md'
        rel = folder ? `${folder}/${fileName}` : fileName
        dst = await this.ctx.spaces.resolve(spaceId, rel)
        if (dst === src) return cur
        if (await exists(dst)) fail('E_CONFLICT', '目标位置已有同名文件')
      }
      await mkdir(dirname(dst), {recursive: true})
      await rename(src, dst)
      await this.ctx.catalog.sync(spaceId, true)
      const doc = await this.readRel(spaceId, rel)
      this.ctx.emit('work/changed', spaceId, doc.id, {version: doc.version, reason: 'move', rel})
      return doc
    }))
  }

  private async versionsDir(spaceId: string, workId: string) {
    return join(await this.ctx.spaces.privateDir(spaceId), 'versions', workId.replace(/[^\w-]/g, '_'))
  }

  private async snapshot(spaceId: string, workId: string, text: string, version: string) {
    const dir = await this.versionsDir(spaceId, workId)
    await atomicWrite(join(dir, `${now()}-${version}.md`), text)
    const files = (await readdir(dir)).filter(f => f.endsWith('.md')).sort()
    for (const f of files.slice(0, Math.max(0, files.length - this.keepVersions))) await unlink(join(dir, f)).catch(() => {})
  }

  /** Save a manual checkpoint snapshot to `.noeflare/versions/<id>/` without mutating the file. */
  async saveManualSnapshot(spaceId: string, workId: string) {
    const cur = await this.read(spaceId, workId)
    const path = await this.ctx.spaces.resolve(spaceId, cur.rel)
    const raw = await readFile(path, 'utf8')
    await this.snapshot(spaceId, cur.id, raw, cur.version)
    return this.versions(spaceId, cur.id)
  }

  async purgeVersions(spaceId: string, workId: string) {
    if (!workId || typeof workId !== 'string') return
    const dir = await this.versionsDir(spaceId, workId)
    await rm(dir, {recursive: true, force: true}).catch(() => {})
  }

  async versions(spaceId: string, workId: string) {
    const dir = await this.versionsDir(spaceId, workId)
    const files = await readdir(dir).catch(() => [] as string[])
    return files.filter(f => f.endsWith('.md')).sort().reverse().map(f => {
      const [ts, version] = f.replace(/\.md$/, '').split('-')
      return {snapshotId: f, savedAt: Number(ts), version}
    })
  }

  async readVersion(spaceId: string, workId: string, snapshotId: string) {
    if (!/^\d+-[a-f0-9]+\.md$/.test(snapshotId)) fail('E_INVALID', '版本编号无效')
    const text = await readFile(join(await this.versionsDir(spaceId, workId), snapshotId), 'utf8').catch(() => fail('E_NOT_FOUND', '找不到该版本'))
    return splitFrontMatter(text as string).body
  }

  /** Restoring creates a new version; nothing is ever overwritten without a snapshot. */
  async restore(spaceId: string, workId: string, snapshotId: string, opts: {expectVersion: string}) {
    const body = await this.readVersion(spaceId, workId, snapshotId)
    return this.write(spaceId, workId, {body}, {expectVersion: opts.expectVersion, reason: 'restore'})
  }

  /**
   * Safely remove a work file from the workspace and clean catalog & desk entries.
   * Fail-closed:
   * - If `expectAlreadyTrashed` is true and the file still exists on disk, abort with E_DENIED (never unlink!).
   * - Otherwise (CLI/headless), move to recoverable `.noeflare/trash/` instead of permanent unlink.
   */
  async delete(spaceId: string, workId: string, opts: {expectAlreadyTrashed?: boolean} = {}) {
    return this.mutex.run(spaceId + ':' + workId, async () => withFileLock(await this.lockFile(spaceId, workId), async () => {
      const row = await this.ctx.catalog.byId(spaceId, workId).catch(() => null)
      const rel = row?.rel || ''
      let trashedTo = ''
      if (rel) {
        const path = await this.ctx.spaces.resolve(spaceId, rel).catch(() => '')
        if (path && await exists(path)) {
          if (opts.expectAlreadyTrashed) {
            fail('E_DENIED', '未能移入系统废纸篓，已中止删除以保护文稿')
          }
          const trashDir = join(await this.ctx.spaces.privateDir(spaceId), 'trash')
          await mkdir(trashDir, {recursive: true})
          const dest = join(trashDir, `${now()}-${workId.replace(/[^\w-]/g, '_')}-${basename(path)}`)
          try {
            await rename(path, dest)
            trashedTo = dest
          } catch {
            fail('E_DENIED', '无法将文稿移入恢复目录，已中止删除以保护文稿')
          }
        }
      }
      await this.ctx.spaces.deskUpdate(spaceId, d => {
        d.items = d.items.filter(x => x.workId !== workId)
        d.pinned = d.pinned.filter(x => x !== workId)
        if (d.stages) delete d.stages[workId]
      }).catch(() => {})
      await this.ctx.catalog.sync(spaceId, true)
      this.ctx.emit('work/changed', spaceId, workId, {version: '', reason: 'delete', rel})
      return {ok: true, id: workId, rel, ...(trashedTo ? {trashedTo} : {})}
    }))
  }
}
