import {createHash, randomUUID} from 'node:crypto'
import {mkdir, readFile, rename, writeFile, open, realpath, stat, rm} from 'node:fs/promises'
import {dirname, isAbsolute, join, relative, resolve, sep} from 'node:path'
import {fail} from './errors.ts'

export const uuid = () => randomUUID()
export const shortId = (prefix: string) => prefix + '_' + randomUUID().replace(/-/g, '').slice(0, 12)
export const now = () => Date.now()

export const sha = (text: string | Buffer, len = 12) => createHash('sha256').update(text).digest('hex').slice(0, len)

export async function exists(path: string) {
  try { await stat(path); return true } catch { return false }
}

export async function readJSON<T>(path: string, fallback: T): Promise<T> {
  try { return JSON.parse(await readFile(path, 'utf8')) as T } catch (e: any) {
    if (e?.code === 'ENOENT') return fallback
    throw e
  }
}

/** Write via temp file + fsync + rename so readers never observe a torn file. */
export async function atomicWrite(path: string, data: string | Buffer, opts: {exclusive?: boolean} = {}) {
  await mkdir(dirname(path), {recursive: true})
  if (opts.exclusive) {
    const fh = await open(path, 'wx')
    try { await fh.writeFile(data); await fh.sync() } finally { await fh.close() }
    return
  }
  const tmp = join(dirname(path), '.' + Math.random().toString(36).slice(2) + '.hearth-tmp')
  const fh = await open(tmp, 'w')
  try { await fh.writeFile(data); await fh.sync() } finally { await fh.close() }
  try { await rename(tmp, path) } catch (e) { await rm(tmp, {force: true}); throw e }
}

export const writeJSON = (path: string, value: unknown) => atomicWrite(path, JSON.stringify(value, null, 2) + '\n')

/** Serialize async work per key (e.g. one writer per file). */
export class KeyedMutex {
  private tails = new Map<string, Promise<unknown>>()
  run<T>(key: string, task: () => Promise<T>): Promise<T> {
    const prev = this.tails.get(key) || Promise.resolve()
    const next = prev.then(task, task)
    const tail = next.catch(() => {})
    this.tails.set(key, tail)
    tail.then(() => { if (this.tails.get(key) === tail) this.tails.delete(key) })
    return next
  }
}

/**
 * Resolve a user-supplied relative path inside `root`, rejecting traversal,
 * absolute paths, hidden private dirs and symlinks that escape the root.
 */
export async function safeResolve(root: string, rel: string, opts: {allowPrivate?: boolean} = {}) {
  if (typeof rel !== 'string' || rel.includes('\0')) fail('E_INVALID', '路径无效')
  if (isAbsolute(rel)) fail('E_INVALID', '只接受空间内的相对路径')
  const target = resolve(root, rel)
  const inside = relative(root, target)
  if (inside.startsWith('..') || isAbsolute(inside)) fail('E_DENIED', '路径超出空间范围')
  if (!opts.allowPrivate && inside.split(sep).some(p => p === '.noeflare')) fail('E_DENIED', '不能直接访问 .noeflare 私有目录')
  // Symlink escape check on the deepest existing ancestor.
  let probe = target
  while (!(await exists(probe))) {
    const up = dirname(probe)
    if (up === probe) break
    probe = up
  }
  const realRoot = await realpath(root)
  const realProbe = await realpath(probe)
  const r = relative(realRoot, realProbe)
  if (r.startsWith('..') || isAbsolute(r)) fail('E_DENIED', '路径通过链接指向空间之外')
  return target
}

export const validName = (name: string) =>
  typeof name === 'string' && name.length > 0 && name.length <= 120 && !/[\/\\:\0]/.test(name) && !name.startsWith('.')

export function truncate(text: string, max: number) {
  return text.length <= max ? text : text.slice(0, max) + `\n…（已截断，共 ${text.length} 字）`
}

/** Swift `Date` encodes seconds since 2001-01-01. */
export const fromSwiftDate = (seconds: number) => Math.round((seconds + 978307200) * 1000)
