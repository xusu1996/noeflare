import {Context, Service} from 'cordis'
import {existsSync, readFileSync, realpathSync} from 'node:fs'
import {mkdir} from 'node:fs/promises'
import {homedir, tmpdir} from 'node:os'
import {isAbsolute, join, parse, relative, resolve} from 'node:path'
import {fail} from '../core/errors.ts'
import {writeJSON, KeyedMutex} from '../core/util.ts'

declare module 'cordis' {
  interface Context {
    storageSlots: StorageSlots
  }
  interface Events {
    'storageSlots/changed'(info: {slotId?: string, homeRoot: string}): void
  }
}

export interface StorageSlotDef {
  slotId: string
  defaultDirName: string
}

export interface StorageSlotResolvedInfo {
  slotId: string
  defaultDirName: string
  dir: string
  overridePath: string | null
  isDefault: boolean
}

export interface StorageSlotsInfo {
  homeRoot: string
  defaultHomeRoot: string
  isDefaultHomeRoot: boolean
  slots: Record<string, StorageSlotResolvedInfo>
}

interface StorageSlotsPersisted {
  schema: 1
  homeRoot?: string | null
  overrides?: Record<string, string>
}

export interface StorageSlotsConfig {
  dataDir: string
  hostDir?: string
  homeRoot?: string
}

export function defaultSusieHomeRoot(): string {
  return resolve(join(homedir(), 'Documents', 'Susie'))
}

function normalizeComparePath(p: string): string {
  const abs = resolve(p)
  let real = abs
  try {
    if (existsSync(abs)) {
      real = typeof realpathSync.native === 'function' ? realpathSync.native(abs) : realpathSync(abs)
    }
  } catch {}
  const trimmed = real.replace(/[\\/]+$/, '') || real
  return process.platform === 'win32' || process.platform === 'darwin'
    ? trimmed.toLowerCase()
    : trimmed
}

/**
 * Detect whether a directory lies inside OS temporary storage (e.g. headless `selftest` runs)
 * so desktop `~/Documents/Susie` resolution never leaks into isolated test directories.
 */
export function isIsolatedTempDir(dirPath: unknown): boolean {
  if (typeof dirPath !== 'string' || !dirPath.trim()) return false
  const target = normalizeComparePath(dirPath)
  const candidates = new Set<string>()
  const rawTmp = tmpdir()
  if (rawTmp) {
    candidates.add(normalizeComparePath(rawTmp))
    try {
      const nativeTmp = typeof realpathSync.native === 'function' ? realpathSync.native(rawTmp) : realpathSync(rawTmp)
      candidates.add(normalizeComparePath(nativeTmp))
    } catch {}
  }
  if (process.platform !== 'win32') {
    candidates.add('/tmp')
    candidates.add('/private/tmp')
    candidates.add('/var/folders')
    candidates.add('/private/var/folders')
  }
  for (const base of candidates) {
    if (!base) continue
    if (target === base || target.startsWith(base + '/') || target.startsWith(base + '\\')) {
      return true
    }
  }
  return false
}

/**
 * Returns true ONLY for Susie's built-in default `~/Documents/Susie` home space
 * (or an explicitly configured master homeRoot), FALSE for any user-mounted external folder.
 */
export function isDefaultHomeSpace(spacePath: unknown, customHomeRoot?: string): boolean {
  if (typeof spacePath !== 'string' || !spacePath.trim()) return false
  const expectedRoot = customHomeRoot && customHomeRoot.trim()
    ? customHomeRoot.trim()
    : defaultSusieHomeRoot()
  return normalizeComparePath(spacePath) === normalizeComparePath(expectedRoot)
}

function sanitizeSubCategory(subCategory?: string): string {
  if (!subCategory) return ''
  const posix = String(subCategory).trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, '')
  if (!posix) return ''
  if (posix.includes('\0') || isAbsolute(posix) || /^[a-zA-Z]:/.test(posix)) {
    fail('E_INVALID', '无效的子分类目录名称')
  }
  const parts = posix.split('/')
  if (parts.some(p => !p || p === '.' || p === '..')) {
    fail('E_INVALID', '无效的子分类目录名称')
  }
  return parts.join('/')
}

function validateDirectoryOverride(absPath: string): string {
  if (typeof absPath !== 'string' || !isAbsolute(absPath)) {
    fail('E_INVALID', '请提供文件夹的绝对路径')
  }
  const target = resolve(absPath)
  if (parse(target).root === target || normalizeComparePath(target) === normalizeComparePath(homedir())) {
    fail('E_INVALID', '请选择一个具体的文件夹，而不是整个磁盘或用户主目录')
  }
  return target
}

/**
 * Pluggable Storage Slots manager (`ctx.storageSlots`).
 * Manages Susie's master home root (`~/Documents/Susie` on desktop) and per-module
 * directory slots (`原料`, `作品`, and future pluggable slots).
 *
 * STRICT LAZY CREATION: never creates `原料/`, `作品/`, or any category directory on boot;
 * `mkdir` is invoked ONLY when `resolveSlotDir(..., { ensure: true })` is called at write time.
 */
export class StorageSlots extends Service {
  private dataDir: string
  private configHomeRoot: string | null
  private slots = new Map<string, StorageSlotDef>()
  private persisted: StorageSlotsPersisted = {schema: 1, overrides: {}}
  private lock = new KeyedMutex()

  constructor(ctx: Context, config: StorageSlotsConfig) {
    super(ctx, 'storageSlots')
    this.dataDir = config.dataDir
    this.configHomeRoot = config.homeRoot ? resolve(config.homeRoot) : null
    this.loadSync()

    // Register built-in default slots purely in memory (zero disk mkdir on boot)
    this.registerSlot('corpus', '原料')
    this.registerSlot('materials', '原料')
    this.registerSlot('works', '作品')
    this.registerSlot('memory', '记忆')
  }

  get configFilePath(): string {
    return join(this.dataDir, 'storage-slots.json')
  }

  private loadSync() {
    try {
      if (!existsSync(this.configFilePath)) return
      const raw = JSON.parse(readFileSync(this.configFilePath, 'utf8'))
      if (raw && typeof raw === 'object') {
        const overrides: Record<string, string> = {}
        if (raw.overrides && typeof raw.overrides === 'object') {
          for (const [k, v] of Object.entries(raw.overrides)) {
            if (typeof v === 'string' && v.trim() && isAbsolute(v.trim())) {
              overrides[k] = resolve(v.trim())
            }
          }
        }
        // Keep 'corpus' and 'materials' aliases aligned
        if (overrides.corpus && !overrides.materials) overrides.materials = overrides.corpus
        if (overrides.materials && !overrides.corpus) overrides.corpus = overrides.materials
        this.persisted = {
          schema: 1,
          homeRoot: typeof raw.homeRoot === 'string' && raw.homeRoot.trim() && isAbsolute(raw.homeRoot.trim())
            ? resolve(raw.homeRoot.trim())
            : null,
          overrides,
        }
      }
    } catch {
      this.persisted = {schema: 1, overrides: {}}
    }
  }

  private async savePersisted() {
    await writeJSON(this.configFilePath, this.persisted)
  }

  registerSlot(slotId: string, defaultDirName: string): void {
    const id = String(slotId || '').trim()
    const dirName = sanitizeSubCategory(defaultDirName)
    if (!id || !dirName) fail('E_INVALID', '无效的存储槽位定义')
    this.slots.set(id, {slotId: id, defaultDirName: dirName})
  }

  hasExplicitHomeRoot(): boolean {
    return Boolean(this.configHomeRoot || this.persisted.homeRoot)
  }

  getHomeRoot(): string {
    if (this.persisted.homeRoot) return resolve(this.persisted.homeRoot)
    if (this.configHomeRoot) return this.configHomeRoot
    return defaultSusieHomeRoot()
  }

  async setHomeRoot(absPath: string | null): Promise<{homeRoot: string, isDefault: boolean}> {
    return this.lock.run('slots', async () => {
      if (absPath === null || (typeof absPath === 'string' && !absPath.trim())) {
        this.persisted.homeRoot = null
      } else {
        this.persisted.homeRoot = validateDirectoryOverride(absPath)
      }
      await this.savePersisted()
      const homeRoot = this.getHomeRoot()
      const isDefault = normalizeComparePath(homeRoot) === normalizeComparePath(defaultSusieHomeRoot())
      this.ctx.emit('storageSlots/changed', {homeRoot})
      return {homeRoot, isDefault}
    })
  }

  isDefaultHomeSpace(spacePath: unknown): boolean {
    return isDefaultHomeSpace(spacePath, this.getHomeRoot())
  }

  getSlotOverride(slotId: string): string | null {
    const id = String(slotId || '').trim()
    const overrides = this.persisted.overrides || {}
    if (overrides[id]) return overrides[id]
    if ((id === 'corpus' || id === 'materials') && (overrides.corpus || overrides.materials)) {
      return overrides.corpus || overrides.materials || null
    }
    return null
  }

  resolveSlotDirSync(slotId: string, subCategory?: string): string {
    const id = String(slotId || '').trim()
    if (!id) fail('E_INVALID', '缺少 slotId')
    const def = this.slots.get(id)
    const override = this.getSlotOverride(id)
    const baseDir = override
      ? resolve(override)
      : join(this.getHomeRoot(), def ? def.defaultDirName : sanitizeSubCategory(id))
    const sub = sanitizeSubCategory(subCategory)
    return sub ? join(baseDir, ...sub.split('/')) : baseDir
  }

  async resolveSlotDir(slotId: string, subCategory?: string, opts?: {ensure?: boolean}): Promise<string> {
    const dir = this.resolveSlotDirSync(slotId, subCategory)
    if (opts?.ensure) {
      await mkdir(dir, {recursive: true})
    }
    return dir
  }

  async setSlotOverride(slotId: string, absPath: string | null): Promise<{slotId: string, dir: string, isDefault: boolean}> {
    const id = String(slotId || '').trim()
    if (!id) fail('E_INVALID', '缺少 slotId')
    return this.lock.run('slots', async () => {
      const overrides = {...(this.persisted.overrides || {})}
      const syncAlias = id === 'corpus' || id === 'materials'
      if (absPath === null || (typeof absPath === 'string' && !absPath.trim())) {
        delete overrides[id]
        if (syncAlias) {
          delete overrides.corpus
          delete overrides.materials
        }
      } else {
        const validated = validateDirectoryOverride(absPath)
        overrides[id] = validated
        if (syncAlias) {
          overrides.corpus = validated
          overrides.materials = validated
        }
      }
      this.persisted.overrides = overrides
      await this.savePersisted()
      const dir = this.resolveSlotDirSync(id)
      const isDefault = !this.getSlotOverride(id)
      this.ctx.emit('storageSlots/changed', {slotId: id, homeRoot: this.getHomeRoot()})
      return {slotId: id, dir, isDefault}
    })
  }

  getInfo(): StorageSlotsInfo {
    const homeRoot = this.getHomeRoot()
    const defaultHomeRoot = defaultSusieHomeRoot()
    const isDefaultHomeRoot = normalizeComparePath(homeRoot) === normalizeComparePath(defaultHomeRoot)
    const slots: Record<string, StorageSlotResolvedInfo> = {}
    for (const [id, def] of this.slots.entries()) {
      const overridePath = this.getSlotOverride(id)
      slots[id] = {
        slotId: id,
        defaultDirName: def.defaultDirName,
        dir: this.resolveSlotDirSync(id),
        overridePath,
        isDefault: !overridePath,
      }
    }
    return {
      homeRoot,
      defaultHomeRoot,
      isDefaultHomeRoot,
      slots,
    }
  }
}
