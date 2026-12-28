import {Context, Service} from 'cordis'

declare module 'cordis' {
  interface Context {
    cite: Cite
  }
}

export type CiteStatus = 'ok' | 'ok-context' | 'mismatch' | 'missing' | 'reference'

export interface CiteItem {
  qid: string
  quote: string | null
  status: CiteStatus
  index: number
  corpusText?: string
  hint?: string
}

// 「原话」[@q-xxxx] — paired quotes so inner quotes (e.g. 「…“…”…」) are preserved.
const QUOTED = /(?:「([^」\n]{1,600})」|『([^』\n]{1,600})』|“([^”\n]{1,600})”|"([^"\n]{1,600})")\s*\[@(q-[0-9a-z]{4,32})\]/gi
const MARKER = /\[@(q-[0-9a-z]{4,32})\]/gi

const norm = (s: string) => s.normalize('NFKC').replace(/\s+/g, '').replace(/[。．.！!？?…]+$/u, '')

/**
 * Verbatim citation checks. A quoted span tied to `[@q-…]` must appear exactly
 * (ignoring whitespace and trailing sentence punctuation) in the referenced corpus item.
 * This runs locally and is also the gate that keeps models from inventing quotes.
 */
export class Cite extends Service {
  static inject = ['corpus']
  constructor(ctx: Context) { super(ctx, 'cite') }

  async check(text: string): Promise<{ok: boolean, items: CiteItem[]}> {
    const items: CiteItem[] = []
    const covered = new Set<number>()
    for (const m of text.matchAll(QUOTED)) {
      const qid = m[5].toLowerCase()
      const quote = m[1] ?? m[2] ?? m[3] ?? m[4]
      const markerAt = m.index! + m[0].lastIndexOf('[@')
      covered.add(markerAt)
      const entry = await this.ctx.corpus.tryGet(qid)
      if (!entry) { items.push({qid, quote, status: 'missing', index: m.index!, hint: '引用的语料不存在'}); continue }
      const q = norm(quote)
      if (norm(entry.text).includes(q)) items.push({qid, quote, status: 'ok', index: m.index!, corpusText: entry.text})
      else if (entry.context && norm(entry.context).includes(q)) items.push({qid, quote, status: 'ok-context', index: m.index!, corpusText: entry.text, hint: '出自语料的所在原文'})
      else items.push({qid, quote, status: 'mismatch', index: m.index!, corpusText: entry.text, hint: '引号内文字与语料原文不一致'})
    }
    for (const m of text.matchAll(MARKER)) {
      if (covered.has(m.index!)) continue
      const qid = m[1].toLowerCase()
      const entry = await this.ctx.corpus.tryGet(qid)
      items.push(entry
        ? {qid, quote: null, status: 'reference', index: m.index!, corpusText: entry.text, hint: '未加引号的出处标注（转述）'}
        : {qid, quote: null, status: 'missing', index: m.index!, hint: '引用的语料不存在'})
    }
    items.sort((a, b) => a.index - b.index)
    return {ok: items.every(i => i.status === 'ok' || i.status === 'ok-context' || i.status === 'reference'), items}
  }

  /**
   * Gate for model-authored edits: every citation in `after` must verify, and
   * verified quotes present in `before` should survive (reported, not blocked).
   */
  async validateEdit(before: string, after: string) {
    const a = await this.check(after)
    const problems = a.items.filter(i => i.status === 'mismatch' || i.status === 'missing')
    const b = await this.check(before)
    const kept = new Set(a.items.filter(i => i.quote).map(i => i.qid + '|' + norm(i.quote!)))
    const dropped = b.items.filter(i => i.quote && (i.status === 'ok' || i.status === 'ok-context') && !kept.has(i.qid + '|' + norm(i.quote!)))
    return {ok: problems.length === 0, problems, dropped}
  }
}
