import {sha} from '../core/util.ts'

/**
 * Lossless YAML front matter for the keys Hearth owns. Unknown or complex
 * entries (lists, nested maps from Obsidian etc.) are preserved byte-for-byte.
 */
export class FrontMatter {
  lines: string[]
  constructor(lines: string[] = []) { this.lines = lines }

  private find(key: string) {
    for (let i = 0; i < this.lines.length; i++) {
      const m = /^([A-Za-z_][\w-]*):(?:\s(.*)|\s*)$/.exec(this.lines[i])
      if (!m || m[1] !== key) continue
      const next = this.lines[i + 1]
      const complex = next !== undefined && /^(\s+|-\s)/.test(next)
      return {index: i, raw: (m[2] ?? '').trim(), complex}
    }
    return null
  }

  get(key: string): string | undefined {
    const hit = this.find(key)
    if (!hit || hit.complex || hit.raw === '' || hit.raw === 'null' || hit.raw === '~') return undefined
    const raw = hit.raw.replace(/\s+#.*$/, '')
    if (raw.startsWith('"')) { try { return JSON.parse(raw) } catch { return raw.slice(1, -1) } }
    if (raw.startsWith("'") && raw.endsWith("'")) return raw.slice(1, -1).replace(/''/g, "'")
    return raw
  }

  set(key: string, value: string | null | undefined) {
    const hit = this.find(key)
    if (hit?.complex) return // never clobber structures we did not write
    if (value === undefined || value === null) {
      if (hit) this.lines.splice(hit.index, 1)
      return
    }
    const line = `${key}: ${quote(value)}`
    if (hit) this.lines[hit.index] = line
    else this.lines.push(line)
  }

  toString() { return this.lines.length ? `---\n${this.lines.join('\n')}\n---\n` : '' }
}

const quote = (v: string) =>
  /^[\p{L}\p{N}_][\p{L}\p{N}_ .\-\/+]*$/u.test(v) && !/^(true|false|null|yes|no|~|\d[\d.:\-]*)$/i.test(v) && !/\s$/.test(v)
    ? v
    : JSON.stringify(v)

export function splitFrontMatter(text: string): {front: FrontMatter | null, body: string} {
  const t = text.replace(/^\uFEFF/, '')
  if (!t.startsWith('---\n') && !t.startsWith('---\r\n')) return {front: null, body: t}
  const norm = t.replace(/\r\n/g, '\n')
  const end = norm.indexOf('\n---', 3)
  if (end < 0) return {front: null, body: t}
  const after = norm.slice(end + 4)
  if (after && !after.startsWith('\n')) return {front: null, body: t}
  const lines = norm.slice(4, end).split('\n')
  return {front: new FrontMatter(lines), body: after.replace(/^\n/, '')}
}

export function joinFrontMatter(front: FrontMatter | null, body: string) {
  return (front ? front.toString() : '') + body
}

export type BlockKind = 'heading' | 'paragraph' | 'list' | 'quote' | 'code' | 'rule'

export interface Block {
  id: string       // positional handle shown to the model, e.g. "b3"
  hash: string     // content fingerprint used to re-anchor edits
  kind: BlockKind
  level?: number
  text: string
}

interface Segment { text: string, sep: string }

/** Split a Markdown body into blocks, keeping the exact separators for lossless rebuild. */
export function segment(body: string): {lead: string, segments: Segment[]} {
  const src = body.replace(/\r\n/g, '\n')
  const lead = /^\n*/.exec(src)![0]
  const lines = src.slice(lead.length).split('\n')
  const segments: Segment[] = []
  let cur: string[] = []
  let blank = 0
  let fence = false
  const flush = () => { if (cur.length) { segments.push({text: cur.join('\n'), sep: ''}); cur = [] } }
  for (const line of lines) {
    const isFence = /^\s*(```|~~~)/.test(line)
    if (!fence && !isFence && line.trim() === '') {
      flush()
      blank++
      continue
    }
    const heading = !fence && /^#{1,6}\s/.test(line)
    // Headings are always their own block even without blank lines around them.
    if (heading) flush()
    if (!cur.length && segments.length) segments[segments.length - 1].sep = '\n'.repeat(blank + 1)
    blank = 0
    cur.push(line)
    if (isFence) fence = !fence
    if (heading) flush()
  }
  flush()
  if (segments.length) segments[segments.length - 1].sep = '\n'.repeat(blank)
  return {lead, segments}
}

export function rebuild(lead: string, segments: Segment[]) {
  return lead + segments.map(s => s.text + s.sep).join('')
}

const kindOf = (text: string): {kind: BlockKind, level?: number} => {
  const h = /^(#{1,6})\s/.exec(text)
  if (h) return {kind: 'heading', level: h[1].length}
  if (/^\s*(```|~~~)/.test(text)) return {kind: 'code'}
  if (/^\s*>/.test(text)) return {kind: 'quote'}
  if (/^\s*([-*+]|\d+[.)])\s/.test(text)) return {kind: 'list'}
  if (/^\s*([-*_]\s*){3,}$/.test(text)) return {kind: 'rule'}
  return {kind: 'paragraph'}
}

export const blockHash = (text: string) => sha(text.trim(), 10)

export function toBlocks(body: string): Block[] {
  return segment(body).segments.map((s, i) => ({id: 'b' + i, hash: blockHash(s.text), text: s.text, ...kindOf(s.text)}))
}

export type EditOp = 'replace' | 'insert_after' | 'insert_before' | 'delete'

export interface BlockEditSpec {
  op?: EditOp
  hash: string
  hint?: number
  after: string
}

/**
 * Apply block-level edits identified by hash. Supports replace, insert_after,
 * insert_before and delete. Returns null if an anchor is missing or ambiguous.
 */
export function applyBlockEdits(body: string, edits: BlockEditSpec[]): string | null {
  const {lead, segments} = segment(body)
  const hashes = segments.map(s => blockHash(s.text))
  const opsByIndex = new Map<number, BlockEditSpec[]>()
  for (const edit of edits) {
    const matches = hashes.map((h, i) => h === edit.hash ? i : -1).filter(i => i >= 0)
    let index = -1
    if (matches.length === 1) index = matches[0]
    else if (matches.length > 1 && edit.hint !== undefined && matches.includes(edit.hint)) index = edit.hint
    if (index < 0) return null
    const list = opsByIndex.get(index) || []
    list.push(edit)
    opsByIndex.set(index, list)
  }
  const clean = (t: string) => t.replace(/\r\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim()
  const out: Segment[] = []
  segments.forEach((s, i) => {
    const list = opsByIndex.get(i)
    if (!list?.length) { out.push(s); return }
    const before = list.filter(e => e.op === 'insert_before').map(e => clean(e.after)).filter(Boolean)
    const afters = list.filter(e => e.op === 'insert_after').map(e => clean(e.after)).filter(Boolean)
    const rep = list.find(e => !e.op || e.op === 'replace')
    const del = list.find(e => e.op === 'delete')
    for (const b of before) out.push({text: b, sep: '\n\n'})
    if (del) {
      if (!before.length && !afters.length && i === segments.length - 1 && out.length) {
        out[out.length - 1].sep = s.sep
      }
    } else if (rep) {
      const txt = clean(rep.after)
      if (txt) out.push({text: txt, sep: afters.length ? '\n\n' : s.sep})
      else if (!before.length && !afters.length && i === segments.length - 1 && out.length) {
        out[out.length - 1].sep = s.sep
      }
    } else {
      out.push({text: s.text, sep: afters.length ? '\n\n' : s.sep})
    }
    afters.forEach((a, idx) => out.push({text: a, sep: idx === afters.length - 1 ? s.sep : '\n\n'}))
  })
  return rebuild(lead, out)
}

/** Replace block contents identified by hash. Returns null if an anchor is missing or ambiguous. */
export function replaceBlocks(body: string, edits: {hash: string, hint?: number, after: string}[]): string | null {
  return applyBlockEdits(body, edits.map(e => ({...e, op: 'replace'})))
}

export function titleOf(body: string, front: FrontMatter | null, fileName: string) {
  const h1 = /^#\s+(.+)$/m.exec(body)
  return (h1?.[1] || front?.get('title') || fileName.replace(/\.(md|markdown|txt)$/i, '')).trim()
}

export function plainText(body: string) {
  return body
    .replace(/```[\s\S]*?```/g, '')
    .replace(/\[@q-[\w-]+\]/g, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/&#32;|&nbsp;/gi, ' ')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/[*_`>~]/g, '')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .trim()
}
