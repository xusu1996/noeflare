import MarkdownIt from 'markdown-it'
import { diffChars, diffLines } from 'diff'

// Read tokens, never render Markdown as HTML. Only this small, attribute-free
// subset can become formatting; arbitrary tags remain literal editable text.
const md = new MarkdownIt('commonmark', { html: false, linkify: false }).enable(['strikethrough', 'table'])
const inlineTags = { u: 'underline', mark: 'highlight', strong: 'bold', em: 'italic', s: 'strike' }
md.inline.ruler.before('autolink', 'ink_format', (state, silent) => {
  if (state.src[state.pos] !== '<') return false
  const match = /^<(\/?)(u|mark|strong|em|s|br)(\s*\/?)>/i.exec(state.src.slice(state.pos, state.pos + 18))
  if (!match) return false
  const [, closing, rawName, end] = match
  const tag = rawName.toLowerCase()
  if ((tag === 'br' && closing) || (tag !== 'br' && end)) return false
  if (!silent) {
    const token = state.push(tag === 'br' ? 'hardbreak' : 'format', tag, 0)
    token.content = match[0]
    token.meta = { closing: Boolean(closing) }
  }
  state.pos += match[0].length
  return true
})

function allowedURL(value) {
  if (typeof value !== 'string' || !/^https?:\/\//i.test(value) || /[\u0000-\u001f\u007f]/.test(value)) return ''
  try {
    const u = new URL(value)
    if (!u.hostname || u.username || u.password) return ''
    return u.href.replace(/\(/g, '%28').replace(/\)/g, '%29')
  } catch { return '' }
}

function textEscape(value) {
  return String(value ?? '').replace(/&(?=[a-zA-Z0-9#]+;)/g, '&amp;')
    .replace(/[\\`*_~\[\]]/g, '\\$&').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}
function literalLine(s) {
  return s.replace(/^( *)(#{1,6}|[-+])(?=\s|$)/gm, '$1\\$2')
    .replace(/^( *\d{1,9})([.)])(?=\s|$)/gm, '$1\\$2')
    .replace(/^( *)([-=])(?=[- =]*$)/gm, '$1\\$2')
    .replace(/^ +/gm, v => '&#32;'.repeat(v.length))
}
function oneLine(value) { return textEscape(String(value || '').replace(/\s+/g, ' ').trim()) }
function codeFence(text, min) {
  let size = min
  for (const match of text.matchAll(/`+/g)) size = Math.max(size, match[0].length + 1)
  return '`'.repeat(size)
}

function publicStyle(node) {
  // Source boundaries must never introduce visible Markdown delimiters.
  return (node.marks || []).filter(m => m.type !== 'corpusMark' && m.type !== 'shijuMark')
}
function renderInline(children) {
  const runs = []
  for (const n of children) {
    const marks = publicStyle(n)
    const prev = runs.at(-1)
    if (n.type === 'text' && prev?.type === 'text' && JSON.stringify(marks) === JSON.stringify(prev.marks)) {
      prev.text += n.text
    } else {
      runs.push({ type: n.type, text: n.text || '', marks })
    }
  }
  const line = runs.map(({ type, text, marks }, index) => {
    if (type === 'hardBreak') return index && runs[index+1]?.type === 'text' ? '  \n' : '<br>'
    if (marks.some(m => m.type === 'code')) {
      const fence = codeFence(text, 1)
      const padding = /^`|`$|^ .* $/.test(text) && /[^ ]/.test(text) ? ' ' : ''
      return fence + padding + text + padding + fence
    }
    const styles = new Set(marks.map(m => m.type))
    let s = textEscape(text)
    // Adjacent runs of emphasis and punctuation can make invalid delimiter
    // sequences. Use public inline tags for these exceptional boundaries.
    const prev = runs[index-1], next = runs[index+1]
    const ambiguous = Boolean(prev?.marks.length || next?.marks.length || /^\s|\s$/u.test(text) ||
      (/^[\p{P}\p{S}]/u.test(text) && /[\p{L}\p{N}]$/u.test(prev?.text || '')) ||
      (/[\p{P}\p{S}]$/u.test(text) && /^[\p{L}\p{N}]/u.test(next?.text || '')))
    if (styles.has('bold')) s = ambiguous ? '<strong>' + s + '</strong>' : '**' + s + '**'
    if (styles.has('italic')) s = ambiguous ? '<em>' + s + '</em>' : '*' + s + '*'
    if (styles.has('strike')) s = ambiguous ? '<s>' + s + '</s>' : '~~' + s + '~~'
    if (styles.has('underline')) s = '<u>' + s + '</u>'
    if (styles.has('highlight')) s = '<mark>' + s + '</mark>'
    const link = marks.find(m => m.type === 'link')?.attrs
    const href = allowedURL(link?.href)
    if (href) {
      const title = link.title ? ' "' + String(link.title).replace(/[\\"]/g, '\\$&').replace(/[\r\n]/g, ' ') + '"' : ''
      s = '[' + s + '](' + href + title + ')'
    }
    if (next?.marks.some(m => m.type === 'link')) s = s.replace(/!$/, '\\!')
    if (!next || next.type === 'hardBreak') s = s.replace(/ +$/, v => '&#32;'.repeat(v.length))
    return s
  }).join('')
  return literalLine(line)
}

const VIDEO_ASSET_EXT_RE = /\.(mp4|mov|webm|m4v)(?:[?#]|$)/i

export function isVideoAssetURL(value) {
  return typeof value === 'string' && VIDEO_ASSET_EXT_RE.test(value.trim())
}

export function allowedMediaURL(value) {
  if (typeof value !== 'string' || !value.trim() || /[\u0000-\u001f\u007f]/.test(value)) return ''
  const v = value.trim()
  if (/^nf-local:\/\/file\/[^\s]+$/i.test(v)) return v
  if (/^data:image\/[a-z0-9+.-]+;base64,/i.test(v)) return v
  if (/^file:\/\//i.test(v)) return v
  if (/^\.(?:noeflare|susie)\/assets\/[^?#\\]+$/i.test(v)) return v
  return allowedURL(v)
}

function allowedImageURL(value) {
  return allowedMediaURL(value)
}

function escapeCell(text) {
  return String(text ?? '').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ').trim()
}

function renderBlock(n) {
  const children = n.content || []
  switch (n.type) {
    case 'paragraph': return renderInline(children) || '<br>'
    case 'heading': return '#'.repeat(Math.max(1, Math.min(n.attrs?.level || 1, 3))) + ' ' +
      renderInline(children).replace(/(^|\s)(#+)$/, '$1\\$2').replace(/  \n/g, '<br>')
    case 'horizontalRule': return '---'
    case 'hardBreak': return '\n'
    case 'text': return textEscape(n.text)
    case 'image': {
      const src = allowedImageURL(n.attrs?.src)
      if (!src) return ''
      const alt = String(n.attrs?.alt || '').replace(/[\]\r\n]/g, ' ').trim()
      return `![${alt}](${src})`
    }
    case 'video': {
      const src = allowedMediaURL(n.attrs?.src)
      if (!src) return ''
      const alt = String(n.attrs?.alt || n.attrs?.title || '').replace(/[\]\r\n]/g, ' ').trim()
      return `![${alt}](${src})`
    }
    case 'callout': {
      const inner = children.map(renderBlock).join('\n\n').split('\n').map(line => '> ' + line).join('\n')
      return `> [!NOTE]\n${inner}`
    }
    case 'table': {
      const rows = children.filter(r => r.type === 'tableRow')
      if (!rows.length) return ''
      const toLine = row => '| ' + (row.content || []).map(cell => {
        const inner = (cell.content || []).map(p => renderInline(p.content || [])).join(' ')
        return escapeCell(inner)
      }).join(' | ') + ' |'
      const colCount = Math.max(1, ...rows.map(r => (r.content || []).length))
      const sep = '| ' + Array.from({ length: colCount }, () => '---').join(' | ') + ' |'
      const out = [toLine(rows[0]), sep]
      for (const r of rows.slice(1)) out.push(toLine(r))
      return out.join('\n')
    }
    case 'blockquote': return children.map(renderBlock).join('\n\n').split('\n').map(line => '> ' + line).join('\n')
    case 'codeBlock': {
      const body = children.map(c => c.text || '').join('')
      const fence = codeFence(body, 3)
      const lang = String(n.attrs?.language || '').replace(/[^A-Za-z0-9+#_.-]/g, '')
      return fence + lang + '\n' + body + '\n' + fence
    }
    case 'taskList':
    case 'orderedList':
    case 'bulletList': return children.map((item, i) => {
      const marker = n.type === 'orderedList' ? ((n.attrs?.start ?? 1) + i) + '. ' : '- '
      const task = n.type === 'taskList' ? (item.attrs?.checked ? '[x] ' : '[ ] ') : ''
      const body = (item.content || []).map(renderBlock).join('\n\n')
      return marker + task + body.replace(/\n(?!\n)/g, '\n' + ' '.repeat(marker.length))
    }).join('\n')
    default: return children.map(renderBlock).join('\n\n')
  }
}

export function toMarkdown(doc) {
  if (!doc || (doc.content?.length === 1 && doc.content[0].type === 'paragraph' && !doc.content[0].content?.length)) return ''
  return renderBlock(doc)
}

// Apply formats only after matching both ends of the tag. Otherwise e.g.
// "I wrote <u> here" should not lose text or style the rest of the line.
const markdownMarks = { strong: 'bold', em: 'italic', s: 'strike', link: 'link' }
function parseInline(tokens) {
  const inline = []
  const tags = []
  const paired = new Set()
  for (const t of tokens) {
    if (t.type !== 'format') continue
    if (!t.meta.closing) tags.push(t)
    else if (tags.at(-1)?.tag === t.tag) { paired.add(tags.pop()); paired.add(t) }
  }
  // Markdown permits repeated emphases, but ProseMirror only accepts one
  // mark per style. Keep a depth stack per type for overlapping delimiters.
  const active = new Map()
  function open(mark) {
    const stack = active.get(mark.type) || []
    stack.push(mark)
    active.set(mark.type, stack)
  }
  function close(type) {
    const stack = active.get(type)
    stack?.pop()
    if (!stack?.length) active.delete(type)
  }
  function write(text, marks = Array.from(active.values(), stack => stack.at(-1)).filter(m => m.type !== 'link' || m.attrs)) {
    if (!text) return
    const prev = inline.at(-1)
    if (prev?.type === 'text' && JSON.stringify(prev.marks || []) === JSON.stringify(marks)) prev.text += text
    else inline.push({type: 'text', text, ...(marks.length ? {marks} : {})})
  }
  for (const t of tokens) {
    if (t.type === 'text') write(t.content)
    else if (t.type === 'code_inline') write(t.content, [{ type:'code' }])
    else if (t.type === 'hardbreak' || t.type === 'softbreak') inline.push({ type:'hardBreak' })
    else if (t.type === 'image') write(t.content || '图片')
    else if (t.type === 'format') {
      if (!paired.has(t)) write(t.content)
      else if (t.meta.closing) close(inlineTags[t.tag])
      else open({ type:inlineTags[t.tag] })
    } else if (/_open$/.test(t.type)) {
      const type = markdownMarks[t.type.slice(0, -5)]
      if (type === 'link') {
        const href = allowedURL(t.attrGet('href'))
        open(href ? { type, attrs: { href, title: t.attrGet('title') } } : {type})
      } else if (type) open({type})
    } else if (/_close$/.test(t.type)) close(markdownMarks[t.type.slice(0, -6)])
    else if (t.content) write(t.content)
  }
  return inline
}

function normalizeList(n) {
  // A single Markdown list may mix checkboxes and regular bullets. ProseMirror
  // requires contiguous items of one type, so split into consecutive lists.
  const lists = []
  for (const item of n.content) {
    if (item.content[0]?.type !== 'paragraph') item.content.unshift({ type: 'paragraph' })
    const first = item.content[0].content?.[0]
    let type = n.type
    if (type === 'bulletList' && item.task !== undefined) {
      type = 'taskList'
      item.type = 'taskItem'
      item.attrs = { checked: item.task }
      delete item.task
      if (first?.type === 'text') {
        first.text = first.text.replace(/^\[[xX ]\](?:\s+|$)/, '')
        if (!first.text) item.content[0].content.shift()
      }
    }
    if (lists.at(-1)?.type !== type) lists.push({ ...n, type, content: [] })
    lists.at(-1).content.push(item)
  }
  return lists
}

const blocks = { paragraph:'paragraph', heading:'heading', blockquote:'blockquote',
  bullet_list:'bulletList', ordered_list:'orderedList', list_item:'listItem',
  table:'table', thead:'thead', tbody:'tbody', tr:'tableRow', th:'tableHeader', td:'tableCell' }
function parseBlocks(source) {
  const root = { type:'doc', content:[] }
  const stack = [root]
  for (const t of md.parse(source, {})) {
    const node = stack.at(-1)
    if (t.type === 'inline') {
      const parent = stack.at(-2)
      if (parent?.type === 'listItem' && parent.content.length === 0 && node.type === 'paragraph' &&
          stack.at(-3)?.type === 'bulletList' && /^\[[ xX]\](?:\s|$)/.test(t.content)) {
        parent.task = t.content[1] !== ' '
      }
      // Standalone markdown media line -> block image or video node!
      const kids = t.children || []
      if (node.type === 'paragraph' && parent?.type === 'doc' && kids.length === 1 && kids[0].type === 'image') {
        const src = allowedMediaURL(kids[0].attrGet('src'))
        if (src) {
          node.type = isVideoAssetURL(src) ? 'video' : 'image'
          node.attrs = { src, alt: kids[0].content || '' }
          delete node.content
          continue
        }
      }
      if (node.type === 'tableHeader' || node.type === 'tableCell') {
        node.content = [{ type: 'paragraph', ...(t.content ? { content: parseInline(kids) } : {}) }]
        continue
      }
      if (t.content !== '<br>') node.content = parseInline(kids)
    } else if (t.type === 'hr') node.content.push({ type:'horizontalRule' })
    else if (t.type === 'fence' || t.type === 'code_block') {
      const text = t.content.replace(/\n$/, '')
      const lang = t.info.trim().split(/\s+/)[0]
      node.content.push({ type:'codeBlock', attrs:{language:/^[\w+#.-]{1,64}$/.test(lang) ? lang : null},
        ...(text ? { content:[{type:'text',text}] } : {}) })
    } else if (t.type.endsWith('_open')) {
      const raw = t.type.slice(0, -5)
      if (raw === 'thead' || raw === 'tbody') { stack.push({ type: '__skip__', content: [] }); continue }
      const type = blocks[raw]
      if (!type) { stack.push({ type: '__skip__', content: [] }); continue }
      const open = { type, content:[] }
      if (type === 'heading') open.attrs = { level: Math.min(Number(t.tag.slice(1)), 3) }
      if (type === 'orderedList') open.attrs = { start: Number(t.attrGet('start') ?? 1) }
      stack.push(open)
    } else if (t.type.endsWith('_close')) {
      const popped = stack.pop()
      const parent = stack.at(-1)
      if (popped.type === '__skip__') {
        if (parent) parent.content.push(...popped.content)
        continue
      }
      if (popped.type === 'bulletList' || popped.type === 'orderedList') {
        parent.content.push(...normalizeList(popped))
      } else if (popped.type === 'blockquote') {
        if (!popped.content.length) popped.content.push({type:'paragraph'})
        const firstP = popped.content[0]
        const firstTxt = firstP?.type === 'paragraph' && firstP.content?.[0]?.type === 'text' ? firstP.content[0].text : ''
        if (/^\[!NOTE\]\s*$/i.test(firstTxt)) {
          popped.type = 'callout'
          popped.content.shift()
          if (!popped.content.length) popped.content.push({type:'paragraph'})
        } else if (/^\[!NOTE\]\s+/i.test(firstTxt)) {
          popped.type = 'callout'
          firstP.content[0].text = firstTxt.replace(/^\[!NOTE\]\s+/i, '')
        }
        parent.content.push(popped)
      } else {
        if ((popped.type === 'tableHeader' || popped.type === 'tableCell') && !popped.content.length) {
          popped.content.push({ type: 'paragraph' })
        }
        if (popped.type === 'table' && !popped.content.length) continue
        parent.content.push(popped)
      }
    }
  }
  if (!root.content.length) root.content.push({ type:'paragraph' })
  return root
}

// The flat text and range offsets use the same UTF-16 coordinates as PM.
// UTF-16 boundaries below come from entire strings in jsdiff's code-point
// alignment, never a split inside a surrogate pair.
function flatten(doc) {
  const parts = [], runs = []
  let length = 0
  function push(value) { parts.push(value); length += value.length }
  function walk(node, parent) {
    if (node.type === 'text') {
      const {text, marks} = node
      const qid = marks?.find(m => m.type === 'corpusMark' || m.type === 'shijuMark')?.attrs?.qid
      runs.push({ from:length, to:length+text.length, qid, node, parent })
      push(text)
    } else if (node.type === 'hardBreak') push('\n')
    else {
      node.content?.forEach((child, i) => {
        if (i && !['heading','paragraph','codeBlock'].includes(node.type)) push('\n')
        walk(child, node)
      })
    }
  }
  if (doc) walk(doc, null)
  return { text:parts.join(''), runs }
}

export function plainText(doc) { return flatten(doc).text }

// On large replacements keep text common to both edges, without splitting
// astral Unicode characters. In the middle there is no reliable alignment.
function sharedEdges(a, b) {
  const old = Array.from(a), fresh = Array.from(b)
  const min = Math.min(old.length, fresh.length)
  let head = 0, tail = 0
  while (head < min && old[head] === fresh[head]) head++
  while (tail < min-head && old.at(-1-tail) === fresh.at(-1-tail)) tail++
  return [
    {value: old.slice(0,head).join('')},
    {removed:true, value: old.slice(head, old.length-tail).join('')},
    {added:true, value: fresh.slice(head, fresh.length-tail).join('')},
    {value: old.slice(old.length-tail).join('')}
  ]
}
function reinstateSources(previousDoc, nextDoc) {
  const old = flatten(previousDoc)
  const sources = old.runs.filter(r => r.qid)
  if (!sources.length) return
  const fresh = flatten(nextDoc)
  const keep = []
  // Bound the worst case for full-document replacements. An unmatched quote
  // must not be assigned just because another occurrence has identical text.
  // Anchor unchanged paragraphs first. A character-level diff across unrelated
  // paragraphs can steal a common Chinese character from a later quotation.
  // The sentinel newline lets a final paragraph match even after appending text.
  const lines = diffLines(old.text+'\n',fresh.text+'\n',{maxEditLength:1000,timeout:40})
  const deadline = Date.now()+65
  const changes = []
  let left = '', right = ''
  const align = () => {
    if (!left && !right) return
    const timeout = deadline-Date.now()
    let parts
    if (!left || !right) parts = [{value:left,removed:true},{value:right,added:true}]
    else if (timeout>0) parts = diffChars(left,right,{maxEditLength:1600,timeout})
    for (const h of parts || sharedEdges(left,right)) changes.push(h)
    left = right = ''
  }
  if (lines) {
    for (const h of lines) {
      if (h.removed) left += h.value
      else if (h.added) right += h.value
      else { align(); changes.push(h) }
    }
  } else { left=old.text; right=fresh.text }
  align()
  let before = 0, after = 0, cursor = 0
  for (const hunk of changes) {
    const size = hunk.value.length
    if (hunk.added) { after += size; continue }
    if (hunk.removed) { before += size; continue }
    while (cursor < sources.length && sources[cursor].to <= before) cursor++
    for (let i = cursor; i < sources.length && sources[i].from < before + size; i++) {
      const oldRun = sources[i], offset = after - before
      keep.push({ from: Math.max(before, oldRun.from) + offset,
        to: Math.min(before + size, oldRun.to) + offset, qid:oldRun.qid })
    }
    before += size
    after += size
  }
  const splits = new Map()
  cursor = 0
  for (const run of fresh.runs) {
    if (run.parent.type === 'codeBlock' || run.node.marks?.some(m => m.type === 'code')) continue
    while (cursor < keep.length && keep[cursor].to <= run.from) cursor++
    const pieces = []
    let start = run.from
    function splitAt(end, qid) {
      if (end <= start) return
      const item = { ...run.node, text: run.node.text.slice(start - run.from, end - run.from) }
      if (qid) item.marks = [...(item.marks || []), { type:'corpusMark', attrs:{qid} }]
      pieces.push(item)
      start = end
    }
    for (let i = cursor; i < keep.length && keep[i].from < run.to; i++) {
      splitAt(keep[i].from)
      splitAt(Math.min(keep[i].to, run.to), keep[i].qid)
    }
    if (pieces.length) {
      splitAt(run.to)
      if (!splits.has(run.parent)) splits.set(run.parent, new Map())
      splits.get(run.parent).set(run.node, pieces)
    }
  }
  for (const [parent, pieces] of splits) {
    parent.content = parent.content.flatMap(item => pieces.get(item) || item)
  }
}

export function fromMarkdown(markdown, previousDoc) {
  const source = String(markdown ?? '').replace(/\r\n?/g, '\n')
  if (previousDoc && source === toMarkdown(previousDoc)) return previousDoc
  const result = parseBlocks(source)
  if (previousDoc) reinstateSources(previousDoc, result)
  return result
}

export function exportMarkdown(draft, quotes = [], withSources = false) {
  const sections = []
  const title = oneLine(draft.title)
  if (title) sections.push('# ' + title)
  const body = toMarkdown(draft.doc)
  if (body) sections.push(body)
  if (withSources) {
    const ids = new Set(flatten(draft.doc).runs.map(run => run.qid).filter(Boolean))
    const byId = new Map(quotes.map(q => [q.id, q]))
    const cited = [...ids].map(id => byId.get(id)).filter(Boolean)
    if (cited.length) sections.push('---', '## 出处与备注')
    cited.forEach((q, index) => {
      const label = oneLine(q.originTitle || q.source || q.originApp) || '未注明出处'
      const href = allowedURL(q.originUrl)
      const source = href ? '[' + label + '](' + href + ')' : label
      sections.push('### ' + (index+1) + '. ' + source)
      for (const [heading, value] of [['原句',q.text], ['语境',q.context], ['备注',q.note]]) {
        if (!value?.trim() || (heading === '语境' && value === q.text)) continue
        const text = literalLine(textEscape(value.trim().replace(/\r\n?/g,'\n'))).split('\n').join('\n> ')
        sections.push('**' + heading + '**\n\n> ' + text)
      }
    })
  }
  return sections.join('\n\n')
}
