import {Context, Service} from 'cordis'
import {mkdir, readdir, stat, realpath, writeFile} from 'node:fs/promises'
import {watch, type FSWatcher} from 'node:fs'
import {basename, isAbsolute, join, parse, relative, resolve, sep} from 'node:path'
import {homedir} from 'node:os'
import {fail} from '../core/errors.ts'
import {exists, readJSON, writeJSON, shortId, now, safeResolve, KeyedMutex} from '../core/util.ts'

declare module 'cordis' {
  interface Context {
    spaces: Spaces
  }
  interface Events {
    'space/changed'(spaceId: string, paths: string[]): void
  }
}

export interface SpaceRecord {
  id: string
  name: string
  path: string
  mountedAt: number
  openedAt: number
}

export type TaskStage = 'todo' | 'active' | 'later'

export interface CheckoutRef {
  spaceId: string
  workId: string
  rel?: string
  baseVersion?: string
}

export interface CompletedReceipt {
  id: string
  title: string
  excerpt: string
  completedAt: number
  targetSpaceId: string
  targetSpaceName: string
  targetWorkId: string
  targetRel: string
}

export interface DeskState {
  schema: 1
  pinned: string[]
  items: {workId: string, addedAt: number}[]
  stages?: Record<string, TaskStage>
  order?: string[]
  checkouts?: Record<string, CheckoutRef>
  completed?: CompletedReceipt[]
}

export interface ScannedFile {
  rel: string
  folder: string
  fileName: string
  size: number
  mtimeMs: number
}

const TEXT_EXT = /\.(md|markdown|txt)$/i
const SKIP_DIRS = new Set(['node_modules', '.git', '.noeflare', '.obsidian', '.trash', 'Library'])
const SCAN_LIMIT = 20000
const DEFAULT_CONVENTION = (name: string) => `# AGENTS.md · ${name}

这份文件遵循通用的 AGENTS.md 约定，写给你自己，也写给 Noe。Noe 在这个工作区里工作时会先读它。

- 定位：
- 读者：
- 口吻：
- 原话纪律：带引号的原话必须来自语料并标注 [@q-…]，逐字一致。
- 口播语速：240 字/分钟
`

export const isPartnerSpaceId = (id?: string): boolean =>
  typeof id === 'string' && /^partner:[a-z0-9_-]{1,32}$/.test(id)

export const WORKBENCH_SPACE_ID = 'workbench:default'
export const isWorkbenchSpaceId = (id?: string): boolean => id === WORKBENCH_SPACE_ID

/**
 * A Space is a real folder on disk. The registry lives in the kernel data dir;
 * each space keeps its private, rebuildable state in `<root>/.noeflare/`.
 * Partner virtual spaces (`partner:<id>`) live under `<dataDir>/partners/<id>/`
 * and are excluded from `list()` so they never pollute user creation spaces.
 */
export class Spaces extends Service {
  private dataDir: string
  private records: SpaceRecord[] | null = null
  private lock = new KeyedMutex()
  private watchers = new Map<string, FSWatcher>()
  private pendingChanges = new Map<string, {timer: NodeJS.Timeout, paths: Set<string>}>()

  constructor(ctx: Context, config: {dataDir: string}) {
    super(ctx, 'spaces')
    this.dataDir = config.dataDir
    ctx.effect(() => () => {
      for (const w of this.watchers.values()) w.close()
      this.watchers.clear()
      for (const p of this.pendingChanges.values()) clearTimeout(p.timer)
    }, 'spaces:watchers')
  }

  private get registryPath() { return join(this.dataDir, 'spaces.json') }
  private partnerRoot(id: string) { return join(this.dataDir, 'partners', id.slice(8)) }
  private workbenchRoot() { return join(this.dataDir, 'workbench') }

  private async load() {
    if (!this.records) {
      const data = await readJSON<{schema: number, spaces: SpaceRecord[]}>(this.registryPath, {schema: 1, spaces: []})
      this.records = data.spaces || []
      for (const r of this.records) this.startWatch(r)
    }
    return this.records
  }

  private save() { return writeJSON(this.registryPath, {schema: 1, spaces: this.records}) }

  async list() {
    const records = await this.load()
    return Promise.all(records.map(async r => ({...r, available: await exists(r.path)})))
  }

  /** Synchronously return currently known mounted workspace root paths for sandbox policy checks. */
  mountedRoots(): string[] {
    return [...(this.records || []).map(r => r.path).filter(Boolean), join(this.dataDir, 'partners'), this.workbenchRoot()]
  }

  /** Synchronously look up a mounted workspace root by spaceId if already loaded. */
  rootSync(id?: string): string | undefined {
    if (!id) return undefined
    if (isPartnerSpaceId(id)) return this.partnerRoot(id)
    if (isWorkbenchSpaceId(id)) return this.workbenchRoot()
    if (!this.records) return undefined
    return this.records.find(r => r.id === id)?.path
  }

  async get(id: string) {
    if (isPartnerSpaceId(id)) {
      const p = this.partnerRoot(id)
      await mkdir(p, {recursive: true})
      const slug = id.slice(8)
      let displayName = slug === 'noe' ? 'Noe · 创作伙伴' : slug
      try {
        const reg = await readJSON<{partners?: {id?: string, name?: string, role?: string}[]}>(
          join(this.dataDir, 'partners', 'registry.json'),
          {},
        )
        const hit = Array.isArray(reg.partners)
          ? reg.partners.find(x => String(x?.id || '').trim().toLowerCase() === slug)
          : undefined
        if (hit?.name) {
          displayName = hit.role ? `${hit.name} · ${hit.role}` : hit.name
        }
      } catch {}
      return {
        id,
        name: displayName,
        path: p,
        mountedAt: 0,
        openedAt: now(),
      }
    }
    if (isWorkbenchSpaceId(id)) {
      const p = this.workbenchRoot()
      await mkdir(p, {recursive: true})
      return {
        id: WORKBENCH_SPACE_ID,
        name: '创作区',
        path: p,
        mountedAt: 0,
        openedAt: now(),
      }
    }
    const r = (await this.load()).find(s => s.id === id)
    if (!r) fail('E_NOT_FOUND', '找不到这个空间：' + id)
    return r!
  }

  async root(id: string) {
    if (isPartnerSpaceId(id)) {
      const dir = this.partnerRoot(id)
      await mkdir(dir, {recursive: true})
      return dir
    }
    if (isWorkbenchSpaceId(id)) {
      const dir = this.workbenchRoot()
      await mkdir(dir, {recursive: true})
      return dir
    }
    const r = await this.get(id)
    if (!(await exists(r.path))) fail('E_UNAVAILABLE', '空间文件夹不可用，可能已移动或断开：' + r.path)
    return r.path
  }

  async privateDir(id: string) {
    const dir = join(await this.root(id), '.noeflare')
    await mkdir(dir, {recursive: true})
    return dir
  }

  async resolve(id: string, rel: string) {
    return safeResolve(await this.root(id), rel)
  }

  /** Mount an existing folder, or create a new one, as a Space. */
  async mount(path: string, opts: {name?: string, create?: boolean} = {}) {
    return this.lock.run('registry', async () => {
      if (typeof path !== 'string' || !isAbsolute(path)) fail('E_INVALID', '请提供文件夹的绝对路径')
      const target = resolve(path)
      if (parse(target).root === target || target === homedir()) fail('E_INVALID', '请选择一个具体的文件夹，而不是整个磁盘或用户目录')
      if (opts.create) await mkdir(target, {recursive: true})
      const st = await stat(target).catch(() => null)
      if (!st?.isDirectory()) fail('E_NOT_FOUND', '文件夹不存在：' + target)
      const real = await realpath(target)
      const records = await this.load()
      const already = records.find(r => r.path === real)
      if (already) return { ...already, alreadyMounted: true }
      for (const r of records) {
        const a = relative(r.path, real), b = relative(real, r.path)
        if (!a.startsWith('..') && !isAbsolute(a)) fail('E_CONFLICT', `该文件夹位于已挂载空间「${r.name}」之内`)
        if (!b.startsWith('..') && !isAbsolute(b)) fail('E_CONFLICT', `该文件夹包含已挂载空间「${r.name}」`)
      }
      const priv = join(real, '.noeflare')
      await mkdir(priv, {recursive: true})
      const meta = await readJSON<{schema: number, id?: string, createdAt?: number}>(join(priv, 'space.json'), {schema: 1})
      const id = meta.id || shortId('sp')
      if (!meta.id) await writeJSON(join(priv, 'space.json'), {schema: 1, id, createdAt: now()})
      const name = (opts.name || basename(real)).trim().slice(0, 60)
      const record: SpaceRecord = {id, name, path: real, mountedAt: now(), openedAt: now()}
      records.push(record)
      await this.save()
      this.startWatch(record)
      return record
    })
  }

  /** Forget a space. Files on disk are never touched. */
  async unmount(id: string) {
    return this.lock.run('registry', async () => {
      const records = await this.load()
      const i = records.findIndex(r => r.id === id)
      if (i < 0) fail('E_NOT_FOUND', '找不到这个空间')
      records.splice(i, 1)
      this.watchers.get(id)?.close()
      this.watchers.delete(id)
      await this.save()
      return true
    })
  }

  async rename(id: string, name: string) {
    return this.lock.run('registry', async () => {
      const r = await this.get(id)
      if (!name?.trim()) fail('E_INVALID', '名称不能为空')
      r.name = name.trim().slice(0, 60)
      await this.save()
      return r
    })
  }

  async touch(id: string) {
    const r = await this.get(id)
    r.openedAt = now()
    await this.save()
  }

  /** Walk the space for text documents. Hidden folders and private state are skipped. */
  async scan(id: string): Promise<ScannedFile[]> {
    const root = await this.root(id)
    const out: ScannedFile[] = []
    const walk = async (dir: string, depth: number) => {
      if (depth > 8 || out.length >= SCAN_LIMIT) return
      let entries
      try { entries = await readdir(dir, {withFileTypes: true}) } catch { return }
      for (const e of entries) {
        if (e.name.startsWith('.')) continue
        const full = join(dir, e.name)
        if (e.isDirectory()) {
          if (!SKIP_DIRS.has(e.name)) await walk(full, depth + 1)
        } else if (e.isFile() && TEXT_EXT.test(e.name)) {
          const st = await stat(full).catch(() => null)
          if (!st) continue
          const rel = relative(root, full).split(sep).join('/')
          const folder = rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : ''
          out.push({rel, folder, fileName: e.name, size: st.size, mtimeMs: st.mtimeMs})
          if (out.length >= SCAN_LIMIT) return
        }
      }
    }
    await walk(root, 0)
    return out
  }

  async folders(id: string) {
    const root = await this.root(id)
    const out: string[] = []
    const walk = async (dir: string, depth: number) => {
      if (depth > 6) return
      const entries = await readdir(dir, {withFileTypes: true}).catch(() => [])
      for (const e of entries) {
        if (!e.isDirectory() || e.name.startsWith('.') || SKIP_DIRS.has(e.name)) continue
        const full = join(dir, e.name)
        out.push(relative(root, full).split(sep).join('/'))
        await walk(full, depth + 1)
      }
    }
    await walk(root, 0)
    return out.sort((a, b) => a.localeCompare(b, 'zh-CN'))
  }

  async mkdir(id: string, folder: string) {
    const target = await this.resolve(id, folder)
    await mkdir(target, {recursive: true})
    return folder
  }

  // ---- Desk (在案): the small working set shown in the sidebar. ----

  private async deskPath(id: string) { return join(await this.privateDir(id), 'desk.json') }

  async desk(id: string): Promise<DeskState> {
    const d = await readJSON<DeskState>(await this.deskPath(id), {schema: 1, pinned: [], items: [], stages: {}, checkouts: {}, completed: []})
    d.stages = d.stages && typeof d.stages === 'object' ? d.stages : {}
    d.checkouts = d.checkouts && typeof d.checkouts === 'object' ? d.checkouts : {}
    d.completed = Array.isArray(d.completed) ? d.completed : []
    return d
  }

  async deskUpdate(id: string, fn: (d: DeskState) => void) {
    return this.lock.run('desk:' + id, async () => {
      const d = await this.desk(id)
      d.stages = d.stages && typeof d.stages === 'object' ? d.stages : {}
      d.checkouts = d.checkouts && typeof d.checkouts === 'object' ? d.checkouts : {}
      d.completed = Array.isArray(d.completed) ? d.completed : []
      fn(d)
      d.items = d.items.filter((x, i, a) => a.findIndex(y => y.workId === x.workId) === i).slice(0, 40)
      d.pinned = [...new Set(d.pinned)]
      if (d.completed.length > 30) d.completed = d.completed.slice(0, 30)
      await writeJSON(await this.deskPath(id), d)
      return d
    })
  }

  // ---- External change detection (FSEvents via fs.watch recursive on macOS). ----

  private startWatch(r: SpaceRecord) {
    if (this.watchers.has(r.id) || process.env.HEARTH_NO_WATCH) return
    try {
      const w = watch(r.path, {recursive: true}, (_event, file) => {
        const rel = String(file || '')
        if (!rel) return
        const segs = rel.split(sep)
        if (segs.some(p => p.startsWith('.') || p === 'node_modules')) return
        const p = this.pendingChanges.get(r.id) || {timer: undefined as any, paths: new Set<string>()}
        p.paths.add(segs.join('/'))
        clearTimeout(p.timer)
        p.timer = setTimeout(() => {
          this.pendingChanges.delete(r.id)
          this.ctx.emit('space/changed', r.id, [...p.paths])
        }, 350)
        this.pendingChanges.set(r.id, p)
      })
      w.on('error', () => { w.close(); this.watchers.delete(r.id) })
      this.watchers.set(r.id, w)
    } catch { /* watching is best-effort */ }
  }
}
