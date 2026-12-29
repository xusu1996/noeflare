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

const WIN_RETRYABLE_CODES = new Set(['EPERM', 'EACCES', 'EBUSY'])
const WIN_RENAME_BACKOFF_MS = [25, 50, 80, 120, 180]
const WIN_RESERVED_RE = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i
const sleep = (ms: number) => new Promise(res => setTimeout(res, ms))

/** Write via temp file + fsync + rename (with transient Windows lock retries) so readers never observe a torn file. */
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
  let lastErr: any
  for (let attempt = 0; attempt <= WIN_RENAME_BACKOFF_MS.length; attempt++) {
    try {
      await rename(tmp, path)
      return
    } catch (e: any) {
      lastErr = e
      if (attempt < WIN_RENAME_BACKOFF_MS.length && WIN_RETRYABLE_CODES.has(e?.code)) {
        await sleep(WIN_RENAME_BACKOFF_MS[attempt])
        continue
      }
      break
    }
  }
  await rm(tmp, {force: true}).catch(() => {})
  throw lastErr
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

function isProcessDead(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0 || pid === process.pid) return false
  try {
    process.kill(pid, 0)
    return false
  } catch (e: any) {
    return e?.code === 'ESRCH'
  }
}

/**
 * OS-atomic cross-process exclusive file lock (`open(..., 'wx')`).
 * Recovers stale locks whose owner PID exited or exceeded `staleMs`.
 */
export async function withFileLock<T>(
  lockPath: string,
  task: () => Promise<T>,
  opts: {timeoutMs?: number, staleMs?: number} = {},
): Promise<T> {
  const timeoutMs = opts.timeoutMs ?? 8000
  const staleMs = opts.staleMs ?? 15000
  const deadline = Date.now() + timeoutMs
  await mkdir(dirname(lockPath), {recursive: true})

  let acquired = false
  while (!acquired) {
    try {
      const fh = await open(lockPath, 'wx')
      try {
        await fh.writeFile(JSON.stringify({pid: process.pid, ts: Date.now()}))
      } finally {
        await fh.close()
      }
      acquired = true
    } catch (e: any) {
      if (e?.code !== 'EEXIST') throw e
      // Reclaim stale lock if expired or owning process is dead
      try {
        const st = await stat(lockPath)
        let shouldBreak = Date.now() - st.mtimeMs > staleMs
        if (!shouldBreak) {
          const meta = JSON.parse(await readFile(lockPath, 'utf8').catch(() => '{}'))
          if (meta?.pid && isProcessDead(Number(meta.pid))) shouldBreak = true
        }
        if (shouldBreak) {
          await rm(lockPath, {force: true}).catch(() => {})
          continue
        }
      } catch {
        continue
      }
      if (Date.now() >= deadline) fail('E_BUSY', '文件正被另一窗口写入，请稍后重试')
      await sleep(5 + Math.floor(Math.random() * 20))
    }
  }

  try {
    return await task()
  } finally {
    await rm(lockPath, {force: true}).catch(() => {})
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
  if (!opts.allowPrivate && inside.split(sep).some(p => p === '.susie' || p === '.noeflare')) fail('E_DENIED', '不能直接访问 Susie 私有目录')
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
  typeof name === 'string' &&
  name.length > 0 &&
  name.length <= 120 &&
  !/[<>:"/\\|?*\0]/.test(name) &&
  !/[. ]$/.test(name) &&
  !name.startsWith('.') &&
  !WIN_RESERVED_RE.test(name)

/** Sanitize a file stem for macOS, Windows and Linux (forbidden chars, trailing dots/spaces, reserved names). */
export function sanitizeFileStem(raw: string, fallback = '未命名', maxLen = 80): string {
  let s = String(raw || '')
    .replace(/[<>:"/\\|?*\0-\x1f]/g, ' ')
    .replace(/^\.+/, '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[. ]+$/, '')
    .slice(0, maxLen)
    .replace(/[. ]+$/, '')
  if (!s) return fallback
  if (WIN_RESERVED_RE.test(s)) s = '_' + s
  return s
}

export function truncate(text: string, max: number) {
  return text.length <= max ? text : text.slice(0, max) + `\n…（已截断，共 ${text.length} 字）`
}

/** Swift `Date` encodes seconds since 2001-01-01. */
export const fromSwiftDate = (seconds: number) => Math.round((seconds + 978307200) * 1000)
