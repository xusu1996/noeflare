import {Context, Service} from 'cordis'
import {structuredPatch} from 'diff'
import {existsSync, realpathSync} from 'node:fs'
import {mkdir, readdir, readFile, rename, rm, stat} from 'node:fs/promises'
import {homedir, tmpdir} from 'node:os'
import {basename, dirname, isAbsolute, join, relative, resolve, sep} from 'node:path'
import {fail} from './errors.ts'
import {atomicWrite, sha, withFileLock} from './util.ts'

declare module 'cordis' {
  interface Context {
    fs: FsEngine
  }
}

export type FsObservation = {kind: 'present', version: string} | {kind: 'absent'}

export interface EditSpec {
  old_string: string
  new_string: string
  replace_all?: boolean
}

export interface FileDiffHunk {
  path: string
  oldText: string | null
  newText: string
}

const READ_DEFAULT_LIMIT = 2000
const READ_MAX_LINE_LENGTH = 2000
const READ_DEFAULT_MAX_BYTES = 51200
const MAX_FILE_SIZE_BYTES = 4 * 1024 * 1024
const MAX_DIFF_HUNKS = 20
const MANUSCRIPT_META_FILES = new Set(['agents.md', 'skill.md', 'readme.md'])

const fmtTime = (ms?: number) => {
  if (!ms) return ''
  return new Date(ms).toLocaleString('zh-CN', {
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hour12: false,
  })
}

const fileVersion = (content: string | Buffer) => sha(content, 24)

/** Walk up to the deepest existing ancestor, resolve symlinks, and re-append non-existent tail. */
export function canonicalizeTarget(absPath: string): string {
  const abs = resolve(absPath)
  const tail: string[] = []
  let probe = abs
  while (!existsSync(probe)) {
    const parent = dirname(probe)
    if (parent === probe) break
    tail.unshift(basename(probe))
    probe = parent
  }
  let base = probe
  try { base = typeof realpathSync.native === 'function' ? realpathSync.native(probe) : realpathSync(probe) } catch {}
  return tail.length ? join(base, ...tail) : base
}

/** Reject credential/secret files and internal .noeflare metadata directories. */
function isSecretPath(realTarget: string): boolean {
  const parts = realTarget.split(/[\\/]/)
  const base = parts[parts.length - 1] || ''
  if (/^\.(env(\..+)?|ssh|aws|gnupg|npmrc|netrc)$/i.test(base)) return true
  if (/^id_(rsa|ed25519|ecdsa)/i.test(base)) return true
  for (const part of parts) {
    if (part === '.susie' || part === '.noeflare') return true
    if (/^\.(ssh|aws|gnupg)$/i.test(part)) return true
  }
  if (/Library[\\/]Keychains(?:[\\/]|$)/i.test(realTarget)) return true
  return false
}

/** Compute compact unified hunk diffs using vendored jsdiff (ported from @deepseek-ai/dsh-tool-fs). */
export function computeHunkDiffs(displayPath: string, before: string, after: string): FileDiffHunk[] {
  if (before === after) return []
  const patch = structuredPatch('', '', before, after, undefined, undefined, {context: 3})
  const diffs: FileDiffHunk[] = []
  for (const hunk of patch.hunks) {
    if (diffs.length >= MAX_DIFF_HUNKS) break
    const oldLines: string[] = []
    const newLines: string[] = []
    for (const line of hunk.lines) {
      if (line.startsWith('\\')) continue
      const text = line.slice(1)
      if (line.startsWith('-')) oldLines.push(text)
      else if (line.startsWith('+')) newLines.push(text)
      else {
        oldLines.push(text)
        newLines.push(text)
      }
    }
    diffs.push({
      path: displayPath,
      oldText: oldLines.length > 0 ? oldLines.join('\n') : null,
      newText: newLines.join('\n'),
    })
  }
  return diffs
}

/** Ported from OpenAI Codex apply_patch syntax parser. */
type PatchOp =
  | {kind: 'add', path: string, content: string}
  | {kind: 'delete', path: string}
  | {kind: 'update', path: string, moveTo?: string, hunks: {lines: string[]}[]}

function parseCodexPatch(raw: string): PatchOp[] {
  const text = String(raw || '').replace(/\r\n/g, '\n')
  const lines = text.split('\n')
  const beginIdx = lines.findIndex(l => l.trim() === '*** Begin Patch')
  const endIdx = lines.findIndex((l, i) => i > beginIdx && l.trim() === '*** End Patch')
  if (beginIdx < 0 || endIdx < 0) {
    fail('E_INVALID', '补丁格式无效：必须包含 "*** Begin Patch" 与 "*** End Patch"')
  }
  const ops: PatchOp[] = []
  let i = beginIdx + 1
  while (i < endIdx) {
    const line = lines[i]
    if (!line.trim()) { i++; continue }
    if (line.startsWith('*** Add File: ')) {
      const targetPath = line.slice('*** Add File: '.length).trim()
      if (!targetPath) fail('E_INVALID', 'Add File 缺少路径')
      i++
      const bodyLines: string[] = []
      while (i < endIdx && !lines[i].startsWith('*** ')) {
        if (!lines[i].startsWith('+')) {
          fail('E_INVALID', `Add File "${targetPath}" 的内容行必须以 "+" 开头（第 ${i + 1} 行）`)
        }
        bodyLines.push(lines[i].slice(1))
        i++
      }
      ops.push({kind: 'add', path: targetPath, content: bodyLines.join('\n') + (bodyLines.length ? '\n' : '')})
      continue
    }
    if (line.startsWith('*** Delete File: ')) {
      const targetPath = line.slice('*** Delete File: '.length).trim()
      if (!targetPath) fail('E_INVALID', 'Delete File 缺少路径')
      ops.push({kind: 'delete', path: targetPath})
      i++
      continue
    }
    if (line.startsWith('*** Update File: ')) {
      const targetPath = line.slice('*** Update File: '.length).trim()
      if (!targetPath) fail('E_INVALID', 'Update File 缺少路径')
      i++
      let moveTo: string | undefined
      if (i < endIdx && lines[i].startsWith('*** Move to: ')) {
        moveTo = lines[i].slice('*** Move to: '.length).trim()
        i++
      }
      const hunks: {lines: string[]}[] = []
      while (i < endIdx && !lines[i].startsWith('*** ')) {
        if (lines[i].startsWith('@@')) {
          i++
          const hLines: string[] = []
          while (i < endIdx && !lines[i].startsWith('@@') && !lines[i].startsWith('*** ')) {
            const hl = lines[i]
            if (hl.startsWith(' ') || hl.startsWith('-') || hl.startsWith('+')) {
              hLines.push(hl)
            } else if (hl.startsWith('*** End of File')) {
              // ignored marker
            } else {
              fail('E_INVALID', `Update File "${targetPath}" hunk 行必须以空格 / - / + 开头（第 ${i + 1} 行）`)
            }
            i++
          }
          if (hLines.length) hunks.push({lines: hLines})
          continue
        }
        if (lines[i].startsWith('*** End of File')) { i++; continue }
        fail('E_INVALID', `Update File "${targetPath}" 缺少 @@ hunk 头（第 ${i + 1} 行）`)
      }
      ops.push({kind: 'update', path: targetPath, moveTo, hunks})
      continue
    }
    fail('E_INVALID', `无法识别的补丁指令：${line}`)
  }
  if (!ops.length) fail('E_INVALID', '补丁不包含任何文件操作')
  return ops
}

function findHunkStart(fileLines: string[], pattern: string[], fromIdx: number): {index: number, count: number} {
  if (!pattern.length) return {index: fromIdx, count: 1}
  const exactHits: number[] = []
  for (let i = fromIdx; i <= fileLines.length - pattern.length; i++) {
    let ok = true
    for (let j = 0; j < pattern.length; j++) {
      if (fileLines[i + j] !== pattern[j]) { ok = false; break }
    }
    if (ok) exactHits.push(i)
  }
  if (exactHits.length > 0) return {index: exactHits[0], count: exactHits.length}

  const trimHits: number[] = []
  for (let i = fromIdx; i <= fileLines.length - pattern.length; i++) {
    let ok = true
    for (let j = 0; j < pattern.length; j++) {
      if (fileLines[i + j].trim() !== pattern[j].trim()) { ok = false; break }
    }
    if (ok) trimHits.push(i)
  }
  if (trimHits.length > 0) return {index: trimHits[0], count: trimHits.length}
  return {index: -1, count: 0}
}

function applyHunksToText(displayPath: string, before: string, hunks: {lines: string[]}[]): string {
  const eol = before.includes('\r\n') ? '\r\n' : '\n'
  const norm = before.replace(/\r\n/g, '\n')
  const trailingNewline = norm.endsWith('\n')
  let fileLines = norm.split('\n')
  if (trailingNewline) fileLines.pop()

  let cursor = 0
  for (let hi = 0; hi < hunks.length; hi++) {
    const h = hunks[hi]
    const oldPart = h.lines.filter(l => l.startsWith(' ') || l.startsWith('-')).map(l => l.slice(1))
    const newPart = h.lines.filter(l => l.startsWith(' ') || l.startsWith('+')).map(l => l.slice(1))
    const found = findHunkStart(fileLines, oldPart, cursor)
    const fallback = found.index < 0 ? findHunkStart(fileLines, oldPart, 0) : found
    if (fallback.index < 0) {
      fail('E_CONFLICT', `补丁无法匹配 "${displayPath}" 的第 ${hi + 1} 个 hunk — 请先用 fs_read 读取最新内容`)
    }
    if (fallback.count > 1 && fallback.index !== cursor) {
      fail('E_CONFLICT', `补丁在 "${displayPath}" 的第 ${hi + 1} 个 hunk 匹配到 ${fallback.count} 处，请提供更多上下文行以唯一匹配`)
    }
    fileLines.splice(fallback.index, oldPart.length, ...newPart)
    cursor = fallback.index + newPart.length
  }
  const joined = fileLines.join('\n') + (trailingNewline || fileLines.length ? '\n' : '')
  return eol === '\r\n' ? joined.replace(/\n/g, '\r\n') : joined
}

/**
 * Cordis Service: Unified Filesystem & Observation-Policy Engine (`ctx.fs`).
 * Transplants mature contracts from:
 * - DeepSeek Harness `@deepseek-ai/dsh-tool-fs` (windowed line-numbered reads, structuredPatch hunks, remediation errors)
 * - DeepSeek Harness `@deepseek-ai/dsh-fs-observation-policy` (read-before-edit version tracking via `fs/observed`)
 * - OpenAI Codex `apply_patch` (atomic multi-file Add / Update / Move / Delete patch engine)
 * - Antigravity `edit_file` (pre-edit non-overlapping batch `edits` array)
 */
export class FsEngine extends Service {
  static inject = ['spaces']
  private observed = new Map<string, Map<string, FsObservation>>()

  constructor(ctx: Context) {
    super(ctx, 'fs')
    ctx.on('fs/observed' as any, (sessionKey: string, targetKey: string, obs: FsObservation) => {
      let byTarget = this.observed.get(sessionKey)
      if (!byTarget) {
        byTarget = new Map()
        this.observed.set(sessionKey, byTarget)
      }
      byTarget.set(targetKey, obs)
    })
    ctx.effect(() => () => { this.observed.clear() }, 'fs:observed-cleanup')
  }

  private obsKey(sessionId?: string | null): string {
    return sessionId || '__direct__'
  }

  private getObservation(sessionId: string | null | undefined, targetKey: string): FsObservation | undefined {
    return this.observed.get(this.obsKey(sessionId))?.get(targetKey)
  }

  recordObservation(sessionId: string | null | undefined, targetKey: string, obs: FsObservation) {
    ;(this.ctx as any).emit('fs/observed', this.obsKey(sessionId), targetKey, obs)
  }

  async resolvePath(rawPath: string, spaceId?: string): Promise<string> {
    const trimmed = String(rawPath || '').trim()
    if (!trimmed || trimmed.includes('\0')) fail('E_INVALID', '文件路径无效或为空')
    const expanded = trimmed.replace(/^~(?=[\\/]|$)/, homedir())
    if (isAbsolute(expanded)) return resolve(expanded)
    if (spaceId) {
      const root = await this.ctx.spaces.root(spaceId).catch(() => '')
      if (root) return resolve(root, expanded)
    }
    return resolve(expanded)
  }

  private mountedRootFor(realTarget: string): string | null {
    for (const root of this.ctx.spaces.mountedRoots()) {
      let realRoot = resolve(root)
      try { realRoot = typeof realpathSync.native === 'function' ? realpathSync.native(root) : realpathSync(root) } catch {}
      const rel = relative(realRoot, realTarget)
      if (rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))) return realRoot
    }
    return null
  }

  isInsideMountedWorkspaces(rawPath: string, spaceId?: string): boolean {
    const trimmed = String(rawPath || '').trim()
    if (!trimmed || trimmed.includes('\0')) return false
    const roots = this.ctx.spaces.mountedRoots()
    if (!roots.length) return false
    const expanded = trimmed.replace(/^~(?=[\\/]|$)/, homedir())
    let abs = resolve(expanded)
    if (!isAbsolute(expanded)) {
      const spaceRoot = this.ctx.spaces.rootSync(spaceId)
      if (!spaceRoot) return false
      abs = resolve(spaceRoot, expanded)
    }
    const realTarget = canonicalizeTarget(abs)
    if (isSecretPath(realTarget)) return false
    return this.mountedRootFor(realTarget) !== null
  }

  private tempRoots(): string[] {
    const out: string[] = []
    for (const raw of ['/tmp', '/private/tmp', tmpdir()]) {
      if (!raw) continue
      const c = canonicalizeTarget(raw)
      if (c && dirname(c) !== c && !out.includes(c)) out.push(c)
    }
    return out
  }

  isTempSandboxPath(rawPath: string, spaceId?: string): boolean {
    const trimmed = String(rawPath || '').trim()
    if (!trimmed || trimmed.includes('\0')) return false
    const expanded = trimmed.replace(/^~(?=[\\/]|$)/, homedir())
    let abs = resolve(expanded)
    if (!isAbsolute(expanded)) {
      const spaceRoot = this.ctx.spaces.rootSync(spaceId)
      if (!spaceRoot) return false
      abs = resolve(spaceRoot, expanded)
    }
    const realTarget = canonicalizeTarget(abs)
    if (isSecretPath(realTarget)) return false
    // Mirror Seatbelt readonly rule: mounted workspaces are never temp-only scratch targets even if located under /tmp or /var/folders.
    if (this.mountedRootFor(realTarget) !== null) return false
    return this.tempRoots().some(root => {
      const rel = relative(root, realTarget)
      return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))
    })
  }

  isSandboxSafePath(rawPath: string, spaceId?: string): boolean {
    return this.isInsideMountedWorkspaces(rawPath, spaceId) || this.isTempSandboxPath(rawPath, spaceId)
  }

  /** Allow read-only access to installed agent skill docs and ego-browser resources without prompting. */
  isReadableSkillPath(rawPath: string): boolean {
    const trimmed = String(rawPath || '').trim()
    if (!trimmed || trimmed.includes('\0')) return false
    const expanded = trimmed.replace(/^~(?=[\\/]|$)/, homedir())
    if (!isAbsolute(expanded)) return false
    const realTarget = canonicalizeTarget(expanded)
    if (isSecretPath(realTarget)) return false
    const home = homedir()
    const roots = [
      join(home, '.agents', 'skills'),
      join(home, '.gemini', 'config', 'skills'),
      join(home, '.claude', 'skills'),
      join(home, '.local', 'share', 'ego'),
    ]
    return roots.some(r => {
      const rr = canonicalizeTarget(r)
      const rel = relative(rr, realTarget)
      return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))
    })
  }

  isReadSafePath(rawPath: string, spaceId?: string): boolean {
    return this.isSandboxSafePath(rawPath, spaceId) || this.isReadableSkillPath(rawPath)
  }

  private displayPathFor(realTarget: string): string {
    const root = this.mountedRootFor(realTarget)
    if (root) {
      const rel = relative(root, realTarget)
      if (rel && !rel.startsWith('..')) return rel.split(sep).join('/')
    }
    return realTarget
  }

  private assertSafeWriteTarget(realTarget: string) {
    if (isSecretPath(realTarget)) {
      fail('E_DENIED', '禁止访问敏感凭证文件或 .susie 内部目录')
    }
  }

  private assertNotExistingManuscript(realTarget: string, existsOnDisk: boolean) {
    if (!existsOnDisk) return
    if (!/\.(md|markdown)$/i.test(realTarget)) return
    if (!this.mountedRootFor(realTarget)) return
    const base = basename(realTarget).toLowerCase()
    if (MANUSCRIPT_META_FILES.has(base)) return
    fail('E_DENIED', '已有 Markdown 稿件受正文保护：请使用 work_propose 提交对照修改建议（新建稿件请用 work_create），不要用 fs_write / fs_edit / fs_patch 直接覆写。')
  }

  private lockPathFor(realTarget: string): string {
    return join(tmpdir(), 'noeflare-fs-locks', sha(realTarget, 24) + '.lock')
  }

  async listDir(opts: {rawPath?: string, spaceId?: string, depth?: number, limit?: number}) {
    const baseRaw = opts.rawPath?.trim()
      ? opts.rawPath
      : (opts.spaceId ? await this.ctx.spaces.root(opts.spaceId) : '')
    if (!baseRaw) fail('E_INVALID', '缺少目录路径或当前未挂载工作区')
    const abs = await this.resolvePath(baseRaw, opts.spaceId)
    const realBase = canonicalizeTarget(abs)
    this.assertSafeWriteTarget(realBase)
    const st = await stat(realBase).catch(() => null)
    if (!st || !st.isDirectory()) fail('E_NOT_FOUND', `找不到目录 "${this.displayPathFor(realBase)}"`)
    const maxDepth = Math.min(Math.max(Math.floor(opts.depth ?? 2), 1), 4)
    const maxEntries = Math.min(Math.max(Math.floor(opts.limit ?? 120), 1), 300)
    const entries: {rel: string, name: string, type: 'dir' | 'file', size: number, updatedAtText: string}[] = []
    let truncated = false

    const walk = async (dir: string, depth: number) => {
      if (entries.length >= maxEntries) { truncated = true; return }
      const list = await readdir(dir, {withFileTypes: true}).catch(() => [])
      list.sort((a, b) => {
        if (a.isDirectory() !== b.isDirectory()) return a.isDirectory() ? -1 : 1
        return a.name.localeCompare(b.name, 'zh-CN')
      })
      for (const ent of list) {
        if (entries.length >= maxEntries) { truncated = true; return }
        if (ent.name.startsWith('.') || ent.name === 'node_modules') continue
        const full = join(dir, ent.name)
        const rel = relative(realBase, full).split(sep).join('/')
        if (ent.isDirectory()) {
          entries.push({rel, name: ent.name, type: 'dir', size: 0, updatedAtText: ''})
          if (depth < maxDepth) await walk(full, depth + 1)
        } else if (ent.isFile()) {
          const fst = await stat(full).catch(() => null)
          entries.push({rel, name: ent.name, type: 'file', size: fst?.size || 0, updatedAtText: fmtTime(fst?.mtimeMs)})
        }
      }
    }
    await walk(realBase, 1)
    return {
      dir: realBase,
      displayPath: this.displayPathFor(realBase),
      total: entries.length,
      truncated,
      entries,
    }
  }

  async readWindow(opts: {
    rawPath: string
    spaceId?: string
    sessionId?: string | null
    offset?: number
    limit?: number
    maxChars?: number
  }) {
    const abs = await this.resolvePath(opts.rawPath, opts.spaceId)
    const realTarget = canonicalizeTarget(abs)
    this.assertSafeWriteTarget(realTarget)
    const displayPath = this.displayPathFor(realTarget)
    let st
    try {
      st = await stat(realTarget)
    } catch (e: any) {
      if (e?.code === 'ENOENT') {
        this.recordObservation(opts.sessionId, realTarget, {kind: 'absent'})
        fail('E_NOT_FOUND', `找不到文件 "${displayPath}"`)
      }
      throw e
    }
    if (!st.isFile()) fail('E_INVALID', `"${displayPath}" 不是普通文件`)
    if (st.size > MAX_FILE_SIZE_BYTES) fail('E_LIMIT', '文件过大（上限 4MB）')

    const raw = await readFile(realTarget, 'utf8')
    this.recordObservation(opts.sessionId, realTarget, {kind: 'present', version: fileVersion(raw)})

    const offset = opts.offset && opts.offset >= 1 ? Math.floor(opts.offset) : 1
    const limit = Math.min(opts.limit && opts.limit >= 1 ? Math.floor(opts.limit) : READ_DEFAULT_LIMIT, READ_DEFAULT_LIMIT)
    const maxBytes = opts.maxChars ? Math.min(Math.max(Math.floor(opts.maxChars), 1000), 120000) : READ_DEFAULT_MAX_BYTES

    const allLines = raw.replace(/\r\n/g, '\n').split('\n')
    if (raw.endsWith('\n') && allLines.length > 0 && allLines[allLines.length - 1] === '') {
      allLines.pop()
    }
    const totalLines = raw.length === 0 ? 0 : allLines.length
    if (offset > totalLines && !(totalLines === 0 && offset === 1)) {
      fail('E_NOT_FOUND', `offset ${offset} 超出 "${displayPath}" 总行数（共 ${totalLines} 行）`)
    }

    const outLines: string[] = []
    let outputBytes = 0
    let truncatedByBytes = false
    for (let idx = offset - 1; idx < totalLines && outLines.length < limit; idx++) {
      const lineNo = idx + 1
      const rawLine = allLines[idx]
      const text = rawLine.length > READ_MAX_LINE_LENGTH
        ? `${rawLine.slice(0, READ_MAX_LINE_LENGTH)}... (line truncated to ${READ_MAX_LINE_LENGTH} chars)`
        : rawLine
      const rendered = `${lineNo}: ${text}`
      const bytes = Buffer.byteLength(rendered, 'utf8') + (outLines.length > 0 ? 1 : 0)
      if (outputBytes + bytes > maxBytes && outLines.length > 0) {
        truncatedByBytes = true
        break
      }
      outputBytes += bytes
      outLines.push(rendered)
    }

    const endLine = outLines.length > 0 ? offset + outLines.length - 1 : Math.max(0, offset - 1)
    let footer: string
    if (truncatedByBytes) {
      footer = `(Output capped. Showing lines ${offset}-${endLine}. Use offset=${endLine + 1} to continue.)`
    } else if (endLine < totalLines) {
      footer = `(Showing lines ${offset}-${endLine} of ${totalLines}. Use offset=${endLine + 1} to continue.)`
    } else {
      footer = `(End of file - total ${totalLines} lines)`
    }
    const body = outLines.length > 0 ? `${outLines.join('\n')}\n\n${footer}` : footer
    const content = `<path>${displayPath}</path>\n<type>file</type>\n<content>\n${body}\n</content>`
    return {
      path: realTarget,
      displayPath,
      size: st.size,
      updatedAtText: fmtTime(st.mtimeMs),
      offset,
      totalLines,
      truncated: truncatedByBytes || endLine < totalLines,
      content,
    }
  }

  async writeText(opts: {
    rawPath: string
    content: string
    spaceId?: string
    sessionId?: string | null
    overwrite?: boolean
    append?: boolean
  }) {
    const abs = await this.resolvePath(opts.rawPath, opts.spaceId)
    const realTarget = canonicalizeTarget(abs)
    this.assertSafeWriteTarget(realTarget)
    const displayPath = this.displayPathFor(realTarget)

    return withFileLock(this.lockPathFor(realTarget), async () => {
      let before: string | null = null
      try {
        const st = await stat(realTarget)
        if (!st.isFile()) fail('E_INVALID', `"${displayPath}" 不是普通文件`)
        before = await readFile(realTarget, 'utf8')
      } catch (e: any) {
        if (e?.code !== 'ENOENT') throw e
      }

      const fileExists = before !== null
      this.assertNotExistingManuscript(realTarget, fileExists)

      if (fileExists && !opts.append && !opts.overwrite) {
        const prior = this.getObservation(opts.sessionId, realTarget)
        if (!prior || prior.kind !== 'present') {
          fail('E_CONFLICT', `覆盖已有文件 "${displayPath}" 前需先读取或传入 overwrite: true — 请先用 fs_read 读取该文件后再重试`)
        }
        if (prior.version !== fileVersion(before!)) {
          fail('E_CONFLICT', `文件 "${displayPath}" 自上次读取后已被修改 — 请重新用 fs_read 读取后再重试`)
        }
      }

      const nextContent = opts.append ? (before ?? '') + String(opts.content) : String(opts.content)
      await atomicWrite(realTarget, nextContent)
      this.recordObservation(opts.sessionId, realTarget, {kind: 'present', version: fileVersion(nextContent)})
      const diffs = before === null ? [] : computeHunkDiffs(displayPath, before, nextContent)
      return {
        path: realTarget,
        displayPath,
        operation: before === null ? 'create' : 'update',
        bytes: Buffer.byteLength(nextContent, 'utf8'),
        lines: nextContent.length === 0 ? 0 : nextContent.split('\n').length,
        diffs,
      }
    })
  }

  async editText(opts: {
    rawPath: string
    edits: EditSpec[]
    spaceId?: string
    sessionId?: string | null
  }) {
    if (!Array.isArray(opts.edits) || !opts.edits.length) {
      fail('E_INVALID', '缺少编辑内容（需提供 old_string/new_string 或 edits 数组）')
    }
    for (let i = 0; i < opts.edits.length; i++) {
      const ed = opts.edits[i]
      if (!ed || typeof ed.old_string !== 'string' || ed.old_string.length === 0) {
        fail('E_INVALID', `edits[${i}].old_string 不能为空`)
      }
      if (typeof ed.new_string !== 'string') {
        fail('E_INVALID', `edits[${i}].new_string 必须为字符串`)
      }
      if (ed.old_string === ed.new_string) {
        fail('E_INVALID', `edits[${i}] 的 old_string 与 new_string 不能相同`)
      }
    }

    const abs = await this.resolvePath(opts.rawPath, opts.spaceId)
    const realTarget = canonicalizeTarget(abs)
    this.assertSafeWriteTarget(realTarget)
    const displayPath = this.displayPathFor(realTarget)

    return withFileLock(this.lockPathFor(realTarget), async () => {
      const prior = this.getObservation(opts.sessionId, realTarget)
      if (prior === undefined) {
        fail('E_CONFLICT', `编辑 "${displayPath}" 前必须先读取 — 请先用 fs_read 读取该文件后再重试`)
      }
      if (prior.kind === 'absent') {
        fail('E_NOT_FOUND', `无法编辑 "${displayPath}"：文件不存在`)
      }
      let before: string
      try {
        const st = await stat(realTarget)
        if (!st.isFile()) fail('E_INVALID', `"${displayPath}" 不是普通文件`)
        before = await readFile(realTarget, 'utf8')
      } catch (e: any) {
        if (e?.code === 'ENOENT') {
          this.recordObservation(opts.sessionId, realTarget, {kind: 'absent'})
          fail('E_NOT_FOUND', `无法编辑 "${displayPath}"：文件不存在`)
        }
        throw e
      }
      this.assertNotExistingManuscript(realTarget, true)
      if (prior.version !== fileVersion(before)) {
        fail('E_CONFLICT', `文件 "${displayPath}" 自上次读取后已被外部修改 — 请重新用 fs_read 读取后再重试`)
      }

      // Locate ALL edits against pre-edit `before` (Antigravity non-overlapping batch contract)
      const ranges: {start: number, end: number, replacement: string, editIdx: number}[] = []
      const errors: string[] = []
      for (let i = 0; i < opts.edits.length; i++) {
        const ed = opts.edits[i]
        const positions: number[] = []
        let pos = 0
        while (pos <= before.length) {
          const hit = before.indexOf(ed.old_string, pos)
          if (hit < 0) break
          positions.push(hit)
          pos = hit + ed.old_string.length
        }
        if (positions.length === 0) {
          errors.push(`edits[${i}]: 未找到匹配的 old_string`)
          continue
        }
        if (!ed.replace_all && positions.length > 1) {
          errors.push(`edits[${i}]: old_string 匹配到 ${positions.length} 处（请提供更精确上下文或设 replace_all: true）`)
          continue
        }
        for (const start of positions) {
          ranges.push({start, end: start + ed.old_string.length, replacement: ed.new_string, editIdx: i})
        }
      }
      if (errors.length) {
        fail('E_CONFLICT', `编辑 "${displayPath}" 失败：\n${errors.join('\n')}`)
      }

      ranges.sort((a, b) => a.start - b.start)
      for (let i = 1; i < ranges.length; i++) {
        if (ranges[i].start < ranges[i - 1].end) {
          fail('E_CONFLICT', `编辑 "${displayPath}" 失败：edits[${ranges[i - 1].editIdx}] 与 edits[${ranges[i].editIdx}] 存在重叠区域`)
        }
      }

      let after = before
      for (let i = ranges.length - 1; i >= 0; i--) {
        const r = ranges[i]
        after = after.slice(0, r.start) + r.replacement + after.slice(r.end)
      }

      await atomicWrite(realTarget, after)
      this.recordObservation(opts.sessionId, realTarget, {kind: 'present', version: fileVersion(after)})
      return {
        path: realTarget,
        displayPath,
        replacements: ranges.length,
        diffs: computeHunkDiffs(displayPath, before, after),
      }
    })
  }

  async applyPatch(rawPatch: string, opts: {spaceId?: string, sessionId?: string | null}) {
    const ops = parseCodexPatch(rawPatch)
    const prepared: Array<
      | {kind: 'add', realTarget: string, displayPath: string, content: string, before: string | null}
      | {kind: 'delete', realTarget: string, displayPath: string, trashRoot: string}
      | {kind: 'update', realTarget: string, destTarget: string, displayPath: string, before: string, after: string}
    > = []

    // Pre-validate every operation strictly inside mounted workspaces before mutating anything
    for (const op of ops) {
      const abs = await this.resolvePath(op.path, opts.spaceId)
      const realTarget = canonicalizeTarget(abs)
      this.assertSafeWriteTarget(realTarget)
      const root = this.mountedRootFor(realTarget)
      if (!root) {
        fail('E_DENIED', `fs_patch 仅允许操作已挂载工作区内的文件（越界路径：${op.path}）`)
      }
      const displayPath = this.displayPathFor(realTarget)

      if (op.kind === 'add') {
        const fileExists = existsSync(realTarget)
        this.assertNotExistingManuscript(realTarget, fileExists)
        const before = fileExists ? await readFile(realTarget, 'utf8') : null
        prepared.push({kind: 'add', realTarget, displayPath, content: op.content, before})
      } else if (op.kind === 'delete') {
        if (!existsSync(realTarget)) fail('E_NOT_FOUND', `待删除文件不存在："${displayPath}"`)
        this.assertNotExistingManuscript(realTarget, true)
        prepared.push({kind: 'delete', realTarget, displayPath, trashRoot: root})
      } else {
        if (!existsSync(realTarget)) fail('E_NOT_FOUND', `待更新文件不存在："${displayPath}"`)
        this.assertNotExistingManuscript(realTarget, true)
        const destAbs = op.moveTo ? await this.resolvePath(op.moveTo, opts.spaceId) : abs
        const destTarget = canonicalizeTarget(destAbs)
        this.assertSafeWriteTarget(destTarget)
        if (!this.mountedRootFor(destTarget)) {
          fail('E_DENIED', `fs_patch 目标路径超出已挂载工作区：${op.moveTo}`)
        }
        if (destTarget !== realTarget) this.assertNotExistingManuscript(destTarget, existsSync(destTarget))
        const before = await readFile(realTarget, 'utf8')
        const after = applyHunksToText(displayPath, before, op.hunks)
        prepared.push({kind: 'update', realTarget, destTarget, displayPath, before, after})
      }
    }

    const files: {path: string, displayPath: string, action: string, diffs: FileDiffHunk[]}[] = []
    for (const p of prepared) {
      if (p.kind === 'add') {
        await withFileLock(this.lockPathFor(p.realTarget), async () => {
          await atomicWrite(p.realTarget, p.content)
        })
        this.recordObservation(opts.sessionId, p.realTarget, {kind: 'present', version: fileVersion(p.content)})
        files.push({
          path: p.realTarget,
          displayPath: p.displayPath,
          action: p.before === null ? 'add' : 'update',
          diffs: p.before === null ? [] : computeHunkDiffs(p.displayPath, p.before, p.content),
        })
      } else if (p.kind === 'delete') {
        await withFileLock(this.lockPathFor(p.realTarget), async () => {
          const metaDir = (await exists(join(p.trashRoot, '.noeflare'))) && !(await exists(join(p.trashRoot, '.susie')))
            ? '.noeflare'
            : '.susie'
          const trashDir = join(p.trashRoot, metaDir, 'trash')
          await mkdir(trashDir, {recursive: true})
          const trashDest = join(trashDir, `${Date.now()}-${basename(p.realTarget)}`)
          await rename(p.realTarget, trashDest).catch(async () => {
            await atomicWrite(trashDest, await readFile(p.realTarget))
            await rm(p.realTarget, {force: true})
          })
        })
        this.recordObservation(opts.sessionId, p.realTarget, {kind: 'absent'})
        files.push({path: p.realTarget, displayPath: p.displayPath, action: 'delete', diffs: []})
      } else {
        await withFileLock(this.lockPathFor(p.destTarget), async () => {
          await atomicWrite(p.destTarget, p.after)
          if (p.destTarget !== p.realTarget) {
            await rm(p.realTarget, {force: true})
            this.recordObservation(opts.sessionId, p.realTarget, {kind: 'absent'})
          }
        })
        this.recordObservation(opts.sessionId, p.destTarget, {kind: 'present', version: fileVersion(p.after)})
        files.push({
          path: p.destTarget,
          displayPath: this.displayPathFor(p.destTarget),
          action: p.destTarget !== p.realTarget ? 'move' : 'update',
          diffs: computeHunkDiffs(p.displayPath, p.before, p.after),
        })
      }
    }
    return {ok: true, files}
  }
}
