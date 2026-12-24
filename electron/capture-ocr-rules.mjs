/**
 * Cross-platform OCR line assembly, hit-testing & WordPicker segmentation rules.
 * Pure JS port of native/mac/{Recognition,Overlay,Picker,Store}.swift so Windows
 * (and automated tests on macOS/Linux) share the exact same sentence-picking UX.
 */

const CLOSERS = '”’」』）》】〉〕〗)"\']}'
const TERMINALS = '。！？.!?…⋯'
const ABBREVIATIONS = new Set([
  'mr', 'mrs', 'ms', 'dr', 'prof', 'sr', 'jr', 'st', 'vs', 'etc', 'e.g', 'i.e', 'no', 'fig', 'inc', 'co', 'ltd'
])
const NEW_ITEM_RE = /^(?:[•●○▪◦◆▶▸‣①-⑳]|[-+*]\s|[（(]?[0-9一二三四五六七八九十]{1,4}(?:[)）、]|[.．](?!\d))|[\p{L}\p{N}_-]{1,12}[：:](?!\/\/))/u
const CUSTOM_DICTIONARY = [
  '大爆炸', '一个', '拾句', '语境', '取舍', '原位', '截图', '接入', '跨会话',
  '个人表达', '表达能力', '人工智能', '文字审美', '掌握', '语言能力', '写作',
  '重新', '判断力', '收藏夹', '输入法', '收件箱', '快捷键', '这句话', '那句话',
  '独立', '打动', '留下', '自己的', '变成', 'Mac 版', 'Win 版', 'AI Native',
  'AI native', 'DeepSeek', 'Obsidian', 'NoefLare'
].sort((a, b) => b.length - a.length)

function isAscii(ch) {
  const code = ch.charCodeAt(0)
  return code < 128
}

function isAsciiWordChar(ch) {
  return /^[A-Za-z0-9]$/.test(ch)
}

function isCjkChar(ch) {
  return /[\u3000-\u303f\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uff00-\uffef]/.test(ch)
}

function isWhitespace(ch) {
  return /\s/.test(ch)
}

function charWidthWeight(ch) {
  if (isWhitespace(ch)) return 0.32
  if (!isAscii(ch)) return 1
  if ("ilI.,!':;|".includes(ch)) return 0.26
  if ('mwMW@'.includes(ch)) return 0.85
  return ch >= 'A' && ch <= 'Z' ? 0.67 : 0.55
}

/**
 * Interpolate per-character pixel boxes inside a word bounding rect.
 */
function boxesForWord(wordText, rect) {
  const chars = Array.from(wordText || '')
  if (!chars.length) return []
  const total = chars.reduce((s, c) => s + charWidthWeight(c), 0) || 1
  const out = []
  let x = rect.x
  for (let i = 0; i < chars.length; i++) {
    const next = i === chars.length - 1
      ? rect.x + rect.w
      : x + (rect.w * charWidthWeight(chars[i])) / total
    out.push({ x, y: rect.y, w: Math.max(0.5, next - x), h: Math.max(0.5, rect.h) })
    x = next
  }
  return out
}

function unionRect(a, b) {
  if (!a) return { ...b }
  if (!b) return { ...a }
  const x = Math.min(a.x, b.x)
  const y = Math.min(a.y, b.y)
  const r = Math.max(a.x + a.w, b.x + b.w)
  const bt = Math.max(a.y + a.h, b.y + b.h)
  return { x, y, w: r - x, h: bt - y }
}

/**
 * Decide whether an English space should be inserted between two consecutive WinRT words.
 * WinRT returns CJK characters as space-separated word tokens; we strip spurious spaces
 * between adjacent CJK tokens while keeping single spaces between Latin words.
 */
function needsSpaceBetween(prevText, nextText, prevRect, nextRect) {
  if (!prevText || !nextText) return false
  const a = Array.from(prevText).at(-1)
  const b = Array.from(nextText)[0]
  if (!a || !b) return false
  if (isCjkChar(a) || isCjkChar(b)) return false
  if (',.!?;:)]}'.includes(b)) return false
  if ('([{'.includes(a)) return false
  if (prevRect && nextRect) {
    const gap = nextRect.x - (prevRect.x + prevRect.w)
    if (gap < Math.min(prevRect.h, nextRect.h) * 0.08) return false
  }
  return isAscii(a) && isAscii(b)
}

const toArr = v => Array.isArray(v) ? v : (v ? [v] : [])

function convertWinLine(line, imgWidth, imgHeight) {
  const words = toArr(line?.words).filter(w => w?.text && w.w > 0 && w.h > 0)
  if (!words.length) return null
  const chars = []
  const boxes = []
  let frame = null
  for (let i = 0; i < words.length; i++) {
    const w = words[i]
    const rect = {
      x: Math.max(0, Number(w.x) || 0),
      y: Math.max(0, Number(w.y) || 0),
      w: Math.max(0.5, Number(w.w) || 0),
      h: Math.max(0.5, Number(w.h) || 0)
    }
    if (imgWidth > 0 && rect.x + rect.w > imgWidth) rect.w = Math.max(0.5, imgWidth - rect.x)
    if (imgHeight > 0 && rect.y + rect.h > imgHeight) rect.h = Math.max(0.5, imgHeight - rect.y)

    if (i > 0) {
      const prev = words[i - 1]
      const prevBox = boxes.at(-1)
      if (needsSpaceBetween(prev.text, w.text, prev, rect)) {
        const gapX = prevBox ? prevBox.x + prevBox.w : rect.x
        const gapW = Math.max(1, rect.x - gapX)
        chars.push(' ')
        boxes.push({ x: gapX, y: rect.y, w: gapW, h: rect.h })
      }
    }
    const wChars = Array.from(String(w.text).trim())
    if (!wChars.length) continue
    const wBoxes = boxesForWord(wChars.join(''), rect)
    for (let k = 0; k < wChars.length; k++) {
      chars.push(wChars[k])
      boxes.push(wBoxes[k])
    }
    frame = unionRect(frame, rect)
  }
  if (!chars.length || !frame) return null
  return { frame, chars, boxes }
}

function isAbbreviation(chars, i) {
  let scan = ''
  for (let j = i - 1; j >= Math.max(0, i - 14); j--) {
    const c = chars[j]
    if (isAscii(c) && (/[A-Za-z]/.test(c) || c === '.')) scan = c + scan
    else break
  }
  if (ABBREVIATIONS.has(scan.toLowerCase())) return true
  const pieces = scan.split('.')
  return (pieces.length > 1 || (scan[0] && scan[0] >= 'A' && scan[0] <= 'Z')) && pieces.every(p => p.length === 1)
}

function continuesLine(first, next) {
  const a = first.frame
  const b = next.frame
  const h = (a.h + b.h) / 2
  const aMidY = a.y + a.h / 2
  const bMidY = b.y + b.h / 2
  const dy = bMidY - aMidY
  const nextTail = next.chars.at(-1)
  const tiled = a.w > h * 20 && a.w > first.chars.length * h * 1.25 &&
    b.w > h * 8 && nextTail && TERMINALS.includes(nextTail)

  if (Math.abs(a.x - b.x) >= h * 0.55) return false
  if (Math.min(a.h, b.h) < Math.max(a.h, b.h) * 0.7) return false
  if (dy < h * 0.72 || dy > h * (tiled ? 2.15 : 1.55)) return false

  let end = first.chars.length - 1
  while (end >= 0 && CLOSERS.includes(first.chars[end])) end--
  if (end < 0) return false
  const last = first.chars[end]
  if ('。！？?!…⋯:：'.includes(last)) return false
  if (a.w < h * 8 && !'，,、；;'.includes(last)) return false
  if (last === '.' && !isAbbreviation(first.chars, end)) return false

  const prefix = next.chars.slice(0, 20).join('')
  return !NEW_ITEM_RE.test(prefix)
}

function endsSentence(chars, i, start) {
  const mark = chars[i]
  if (!TERMINALS.includes(mark)) return false
  if (i + 1 >= chars.length) return true
  const next = chars[i + 1]
  if (mark === '.') {
    if (isAscii(next) && (isAsciiWordChar(next) || next === '_')) return false
    if (isAbbreviation(chars, i)) return false
    const prefix = chars.slice(start, i)
    if (prefix.length > 0 && prefix.length <= 4 && prefix.every(c => c >= '0' && c <= '9') && isWhitespace(next)) return false
  } else if ((mark === '?' || mark === '!') && (/[A-Za-z0-9_%=&/]/.test(next))) {
    let token = ''
    for (let j = i - 1; j >= Math.max(start, i - 256); j--) {
      const c = chars[j]
      if (isWhitespace(c) || '，。！？、；'.includes(c) || CLOSERS.includes(c)) break
      token = c + token
    }
    if (token.includes('://') || (token.includes('.') && !token.endsWith('.'))) return false
  }
  return true
}

function sentenceRanges(chars) {
  const result = []
  let i = 0
  while (i < chars.length) {
    while (i < chars.length && isWhitespace(chars[i])) i++
    const start = i
    while (i < chars.length && chars[i] !== '\n' && chars[i] !== '\r') {
      if (endsSentence(chars, i, start)) {
        i++
        while (i < chars.length && (TERMINALS.includes(chars[i]) || CLOSERS.includes(chars[i]))) {
          const c = chars[i]
          if ((c === '"' || c === "'") && i + 1 < chars.length && !isWhitespace(chars[i + 1]) &&
            !chars.slice(start, i).includes(c)) {
            break
          }
          i++
        }
        break
      }
      i++
    }
    let end = i
    while (end > start && isWhitespace(chars[end - 1])) end--
    if (end > start) result.push([start, end])
    if (i < chars.length && (chars[i] === '\n' || chars[i] === '\r')) i++
  }
  return result
}

export function assembleLines(lines) {
  const valid = (lines || []).filter(l => l && l.chars?.length && l.boxes?.length === l.chars.length && l.frame)
  const ordered = valid.map((_, i) => i).sort((a, b) => (valid[a].frame.y + valid[a].frame.h / 2) - (valid[b].frame.y + valid[b].frame.h / 2))
  const successor = new Map()
  const joined = new Set()

  for (let pos = 0; pos < ordered.length; pos++) {
    const idx = ordered[pos]
    const line = valid[idx]
    const lineMidY = line.frame.y + line.frame.h / 2
    for (let p = pos - 1; p >= 0; p--) {
      const prevIdx = ordered[p]
      const prior = valid[prevIdx]
      const priorMidY = prior.frame.y + prior.frame.h / 2
      if (lineMidY - priorMidY > line.frame.h * 2.65) break
      if (successor.has(prevIdx) || !continuesLine(prior, line)) continue
      successor.set(prevIdx, idx)
      joined.add(idx)
      break
    }
  }

  const output = []
  for (let idx = 0; idx < valid.length; idx++) {
    if (joined.has(idx)) continue
    const chars = [...valid[idx].chars]
    const boxes = valid[idx].boxes.map(b => ({ ...b }))
    let cur = idx
    while (successor.has(cur)) {
      const nxtIdx = successor.get(cur)
      const next = valid[nxtIdx]
      const a = chars.at(-1)
      const b = next.chars[0]
      if (a && b && isAscii(a) && isAscii(b) && (isAsciiWordChar(a) || ',;'.includes(a)) && isAsciiWordChar(b) && boxes.length) {
        const lastBox = boxes.pop()
        const tail = lastBox.w * 0.15
        lastBox.w = Math.max(0.5, lastBox.w - tail)
        boxes.push(lastBox)
        boxes.push({ x: lastBox.x + lastBox.w, y: lastBox.y, w: Math.max(0.5, tail), h: lastBox.h })
        chars.push(' ')
      }
      chars.push(...next.chars)
      boxes.push(...next.boxes.map(bb => ({ ...bb })))
      cur = nxtIdx
    }
    for (const [s, e] of sentenceRanges(chars)) {
      output.push({ text: chars.slice(s, e).join(''), boxes: boxes.slice(s, e) })
    }
  }
  return output
}

/**
 * Convert raw WinRT OCR lines ({ text, words: [{ text, x, y, w, h }] }) into PickSentence[].
 */
export function winOcrLinesToSentences(ocrLines, imgWidth = 0, imgHeight = 0) {
  const lines = toArr(ocrLines)
    .map(l => convertWinLine(l, imgWidth, imgHeight))
    .filter(Boolean)
  return assembleLines(lines)
}

/* ---------------- HitArea (port of Overlay.swift) ---------------- */

export function joinGlyphRuns(glyphs) {
  const runs = []
  for (const b of glyphs) {
    if (!b || b.w <= 0 || b.h <= 0) continue
    const r = runs.at(-1)
    if (r) {
      const rMidY = r.y + r.h / 2
      const bMidY = b.y + b.h / 2
      if (Math.abs(bMidY - rMidY) < Math.max(r.h, b.h) * 0.48 && b.x < r.x + r.w + Math.max(16, r.h * 2.5)) {
        const x = Math.min(r.x, b.x)
        const y = Math.min(r.y, b.y)
        const right = Math.max(r.x + r.w, b.x + b.w)
        const bottom = Math.max(r.y + r.h, b.y + b.h)
        runs[runs.length - 1] = { x, y, w: right - x, h: bottom - y }
        continue
      }
    }
    runs.push({ ...b })
  }
  return runs
}

export function buildHitAreas(sentences, displayRect, rawSize) {
  const sx = displayRect.w / Math.max(1, rawSize.w)
  const sy = displayRect.h / Math.max(1, rawSize.h)
  return (sentences || []).map(s => {
    const glyphs = (s.boxes || []).map(b => ({
      x: displayRect.x + b.x * sx,
      y: displayRect.y + b.y * sy,
      w: Math.max(0.5, b.w * sx),
      h: Math.max(0.5, b.h * sy)
    }))
    const runs = joinGlyphRuns(glyphs)
    let body = null
    for (const r of runs) body = unionRect(body, r)
    return { glyphs, runs, body }
  })
}

function rectContains(r, p, padX = 0, padY = 0) {
  return !!r && p.x >= r.x - padX && p.x <= r.x + r.w + padX && p.y >= r.y - padY && p.y <= r.y + r.h + padY
}

export function hitTestPoint(areas, pt) {
  let best = Infinity
  let found = -1
  for (let i = 0; i < areas.length; i++) {
    const a = areas[i]
    if (!rectContains(a.body, pt, 4, 3)) continue
    let minScore = Infinity
    for (const r of a.runs) {
      if (!rectContains(r, pt, 4, 3)) continue
      const score = Math.abs(pt.y - (r.y + r.h / 2)) + (rectContains(r, pt, 0, 0) ? 0 : 10)
      if (score < minScore) minScore = score
    }
    if (minScore < best) {
      best = minScore
      found = i
    }
  }
  return found
}

export function nearestCharIndex(area, pt) {
  let best = Infinity
  let found = 0
  for (let i = 0; i < area.glyphs.length; i++) {
    const b = area.glyphs[i]
    const midX = b.x + b.w / 2
    const midY = b.y + b.h / 2
    const d = Math.abs(pt.x - midX) + 32 * Math.max(0, Math.abs(pt.y - midY) - b.h * 0.45)
    if (d < best) {
      best = d
      found = i
    }
  }
  return found
}

/* ---------------- SelectionRules (port of Picker.swift) ---------------- */

export function segmentUnits(text, byChars = false) {
  const letters = Array.from(String(text || ''))
  if (!letters.length) return []
  const boundaries = new Map()
  if (!byChars) {
    if (typeof Intl !== 'undefined' && Intl.Segmenter) {
      const seg = new Intl.Segmenter('zh-Hans', { granularity: 'word' })
      let pos = 0
      for (const part of seg.segment(letters.join(''))) {
        const len = Array.from(part.segment).length
        boundaries.set(pos, pos + len)
        pos += len
      }
    }
    const full = letters.join('')
    const urlIdRe = /https?:\/\/[^\s，。！？；、）「」【】]+|[A-Za-z0-9]+(?:[._/-][A-Za-z0-9]+)*/gi
    for (const m of full.matchAll(urlIdRe)) {
      const start = Array.from(full.slice(0, m.index)).length
      const len = Array.from(m[0]).length
      boundaries.set(start, start + len)
    }
  }

  const terms = CUSTOM_DICTIONARY.map(t => Array.from(t))
  const matchDict = (idx) => {
    if (byChars) return 0
    for (const t of terms) {
      if (idx + t.length > letters.length) continue
      let ok = true
      for (let k = 0; k < t.length; k++) {
        if (letters[idx + k] !== t[k]) { ok = false; break }
      }
      if (ok) return t.length
    }
    return 0
  }

  const list = []
  let i = 0
  while (i < letters.length) {
    if (isWhitespace(letters[i])) { i++; continue }
    let end = Math.min(letters.length, Math.max(i + 1, boundaries.get(i) || i + 1))
    const dLen = matchDict(i)
    if (dLen) {
      end = i + dLen
    } else if (end > i + 1) {
      for (let cut = i + 1; cut < end; cut++) {
        if (matchDict(cut)) { end = cut; break }
      }
    }
    list.push({ id: i, text: letters.slice(i, end).join(''), start: i, end })
    i = end
  }
  return list
}

export function selectedByMask(text, maskSet) {
  const c = Array.from(String(text || ''))
  let out = ''
  let last = -1
  for (let i = 0; i < c.length; i++) {
    if (!maskSet.has(i) || isWhitespace(c[i])) continue
    if (last >= 0 && i > last + 1) {
      const between = c.slice(last + 1, i)
      out += between.every(isWhitespace) ? between.join('') : ' […] '
    }
    out += c[i]
    last = i
  }
  return out
}

export function composeSentences(sentences, indexSet) {
  let last = -1
  let text = ''
  for (let i = 0; i < sentences.length; i++) {
    if (!indexSet.has(i)) continue
    if (last >= 0) text += i > last + 1 ? ' […] ' : '\n'
    text += sentences[i]
    last = i
  }
  return text
}

/* ---------------- Source Classification (port of Store.swift) ---------------- */

export function classifySourceType(appName = '', url = '') {
  const label = String(appName || '').toLowerCase()
  let host = ''
  let scheme = ''
  try {
    const u = new URL(url)
    host = u.hostname.toLowerCase()
    scheme = u.protocol.replace(':', '').toLowerCase()
  } catch {}
  if (['chatgpt.com', 'chat.openai.com', 'claude.ai', 'gemini.google.com', 'chat.deepseek.com'].includes(host) ||
      ['chatgpt', 'claude', 'deepseek', 'gemini', '豆包', 'kimi', '通义千问'].some(k => label.includes(k))) {
    return 'ai'
  }
  if ((host && (scheme === 'http' || scheme === 'https')) ||
      ['safari', 'google chrome', 'firefox', 'arc', 'microsoft edge', 'edge', 'chrome', 'brave', 'vivaldi', 'opera', '网页阅读', '浏览器'].some(k => label.includes(k)) ||
      label.startsWith('https://') || label.startsWith('http://')) {
    return 'web'
  }
  if (label === '拾句练习' || label === 'noeflare 练习' || /\.(png|jpe?g|heic|heif|tiff?|webp|bmp|gif)$/i.test(label)) {
    return 'image'
  }
  return 'screen'
}
