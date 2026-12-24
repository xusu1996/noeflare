import {
  buildHitAreas,
  hitTestPoint,
  nearestCharIndex,
  joinGlyphRuns,
  segmentUnits,
  selectedByMask,
  composeSentences
} from './capture-ocr-rules.mjs'

const api = window.noeflareCapture
const canvas = document.getElementById('canvas')
const ctx = canvas.getContext('2d')
const hintEl = document.getElementById('hint')
const toolbarEl = document.getElementById('toolbar')
const pickerGridEl = document.getElementById('pickerGrid')
const srcGridEl = document.getElementById('srcGrid')
const wpEl = document.getElementById('wordPicker')

const ACCENT = '#a23f2b'

const state = {
  mode: 'many', // 'many' | 'word' | 'combine'
  frameMode: false,
  loading: true,
  top: false,
  source: '燃料捕捉',
  full: true,
  img: null,
  rawSize: { w: 1, h: 1 },
  display: { x: 0, y: 0, w: 1, h: 1 },
  sentences: [],
  areas: [],
  focused: -1,
  anchor: null, // { pt, row, letter, copy, annotate }
  span: null, // [start, endInclusive]
  regionOrigin: null,
  marquee: null,
  saved: new Map(), // row -> clipId
  undoIDs: [],
  chosen: new Set(),
  hintTimer: null,
  stopped: false,
  pickerOpen: false
}

function showHint(text, persistent = false) {
  clearTimeout(state.hintTimer)
  state.hintTimer = null
  if (!text) {
    hintEl.textContent = ''
    hintEl.classList.remove('show')
    return
  }
  hintEl.textContent = text
  hintEl.classList.add('show')
  hintEl.classList.toggle('top', state.top)
  if (!persistent) {
    state.hintTimer = setTimeout(() => {
      hintEl.classList.remove('show')
    }, 1800)
  }
}

function showInstruction() {
  if (state.frameMode) { showHint(''); return }
  if (state.mode === 'many') showHint('点句收下  ·  拖选片段  ·  右键拆词  ·  Shift 加备注')
  else if (state.mode === 'word') showHint('点一句，按词或按字选')
  else {
    const combined = composeSentences(state.sentences.map(s => s.text), state.chosen)
    showHint(state.chosen.size === 0 ? '点选多句，按原文顺序拼接' : combined.replace(/\n/g, '　'))
  }
}

function renderToolbar() {
  toolbarEl.classList.toggle('top', state.top)
  hintEl.classList.toggle('top', state.top)
  if (state.frameMode) {
    toolbarEl.innerHTML = `
      <span style="padding:0 8px;color:rgba(255,255,255,0.78)">拖动框选</span>
      <button data-op="frame">取消</button>
      <span class="sep"></span>
      <button class="ico" data-op="exit" title="退出摘录 Esc">✕</button>
    `
    return
  }
  const modes = [
    ['many', '连摘', '1'],
    ['word', '拆词', '2'],
    ['combine', '拼摘', '3']
  ]
  const dis = state.loading ? 'disabled' : ''
  const undoDis = state.undoIDs.length ? '' : 'disabled'
  const combineTools = state.mode === 'combine'
    ? `<button class="ico" data-op="copy" title="复制拼摘 Ctrl+C" ${state.chosen.size ? '' : 'disabled'}>⎘</button>
       <button data-op="save" title="收下拼摘 Enter" ${state.chosen.size ? '' : 'disabled'}>收下 ${state.chosen.size}</button>`
    : ''
  toolbarEl.innerHTML = `
    ${modes.map(([k, label, n]) => `
      <button class="${state.mode === k ? 'active' : ''}" data-op="${n}" ${dis} title="${label} ${n}">
        ${label}<span class="kbd">${n}</span>
      </button>
    `).join('')}
    <span class="sep"></span>
    ${combineTools}
    <button class="ico" data-op="undo" title="撤回上一条 Ctrl+Z" ${undoDis}>↶</button>
    <button class="ico" data-op="frame" title="框选识别 R" ${dis}>⬚</button>
    <button class="ico" data-op="move" title="移动工具条 T">⇅</button>
    <span class="sep"></span>
    <button class="ico" data-op="exit" title="退出摘录 Esc">✕</button>
  `
}

toolbarEl.addEventListener('click', (e) => {
  const btn = e.target.closest('button[data-op]')
  if (!btn || btn.disabled) return
  runCommand(btn.dataset.op)
})

function resizeCanvas() {
  const dpr = window.devicePixelRatio || 1
  const vw = window.innerWidth
  const vh = window.innerHeight
  canvas.width = Math.round(vw * dpr)
  canvas.height = Math.round(vh * dpr)
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)

  if (state.full) {
    state.display = { x: 0, y: 0, w: vw, h: vh }
  } else {
    const ratio = Math.min((vw - 66) / state.rawSize.w, (vh - 158) / state.rawSize.h, 1.5)
    const w = state.rawSize.w * ratio
    const h = state.rawSize.h * ratio
    state.display = { x: (vw - w) / 2, y: ((vh - 84) - h) / 2, w, h }
  }
  state.areas = buildHitAreas(state.sentences, state.display, state.rawSize)
  paint()
}

function drawRoundedRect(r, radius) {
  const x = r.x - 1.3
  const y = r.y - 0.8
  const w = r.w + 2.6
  const h = r.h + 1.6
  const rad = Math.min(radius, w / 2, h / 2)
  ctx.beginPath()
  ctx.moveTo(x + rad, y)
  ctx.arcTo(x + w, y, x + w, y + h, rad)
  ctx.arcTo(x + w, y + h, x, y + h, rad)
  ctx.arcTo(x, y + h, x, y, rad)
  ctx.arcTo(x, y, x + w, y, rad)
  ctx.closePath()
}

function paint() {
  const vw = window.innerWidth
  const vh = window.innerHeight
  ctx.fillStyle = '#212121'
  ctx.fillRect(0, 0, vw, vh)

  if (state.img) {
    ctx.drawImage(state.img, state.display.x, state.display.y, state.display.w, state.display.h)
  }

  const fillBoxes = (boxes, fillColor, selected = false) => {
    for (const b of boxes) {
      drawRoundedRect(b, 3)
      ctx.fillStyle = fillColor
      ctx.fill()
      ctx.fillStyle = selected ? ACCENT : 'rgba(162,63,43,0.82)'
      ctx.fillRect(b.x - 1.3, b.y + b.h - 0.7, b.w + 2.6, 1.5)
    }
  }

  if (state.frameMode) {
    ctx.fillStyle = 'rgba(0,0,0,0.28)'
    ctx.beginPath()
    ctx.rect(0, 0, vw, vh)
    if (state.marquee && state.marquee.w > 0 && state.marquee.h > 0) {
      ctx.rect(state.marquee.x, state.marquee.y, state.marquee.w, state.marquee.h)
    }
    ctx.fill('evenodd')
    if (state.marquee && state.marquee.w > 0 && state.marquee.h > 0) {
      ctx.strokeStyle = ACCENT
      ctx.lineWidth = 2
      ctx.strokeRect(state.marquee.x, state.marquee.y, state.marquee.w, state.marquee.h)
    }
    return
  }

  if (state.mode === 'combine' || state.mode === 'many') {
    const marked = state.mode === 'combine' ? state.chosen : new Set(state.saved.keys())
    for (const i of marked) {
      if (state.areas[i]) fillBoxes(state.areas[i].runs, 'rgba(162,63,43,0.20)', true)
    }
  }

  if (state.focused >= 0 && state.areas[state.focused]) {
    const area = state.areas[state.focused]
    const boxes = state.span
      ? joinGlyphRuns(area.glyphs.slice(state.span[0], state.span[1] + 1))
      : area.runs
    fillBoxes(boxes, 'rgba(162,63,43,0.15)', false)
  }
}

function applyOcrResult(res, targetFrame = null) {
  state.loading = false
  if (!res?.ok) {
    showHint(res?.code === 'NO_OCR_LANG' ? res.error : '识别失败，按 R 框选重试', true)
    renderToolbar()
    paint()
    return
  }
  state.sentences = (res.sentences || []).filter(s => s.text && s.boxes && Array.from(s.text).length === s.boxes.length)
  if (targetFrame) {
    state.areas = buildHitAreas(state.sentences, targetFrame, { w: res.width || 1, h: res.height || 1 })
  } else {
    state.areas = buildHitAreas(state.sentences, state.display, state.rawSize)
  }
  state.focused = -1
  state.anchor = null
  state.span = null
  state.chosen.clear()
  state.saved.clear()
  renderToolbar()
  if (!state.sentences.length) showHint('未找到文字，按 R 框选重试', true)
  else showInstruction()
  paint()
}

function loadImageDataUrl(dataUrl, w, h, full, source) {
  state.source = source || '燃料捕捉'
  state.full = !!full
  state.loading = true
  state.sentences = []
  state.areas = []
  pickerGridEl.classList.remove('show')
  renderToolbar()
  showHint('正在识别…', true)
  const img = new Image()
  img.onload = () => {
    state.img = img
    state.rawSize = { w: w || img.naturalWidth || 1, h: h || img.naturalHeight || 1 }
    resizeCanvas()
  }
  img.src = dataUrl
}

/* ---------------- Practice Card Generator ---------------- */
function buildPracticeCard() {
  const w = 1770, h = 1040
  const off = document.createElement('canvas')
  off.width = w
  off.height = h
  const c = off.getContext('2d')
  c.fillStyle = '#fffef8'
  c.fillRect(0, 0, w, h)
  const drawLine = (text, y, size, color, bold = false) => {
    c.font = `${bold ? '600' : '400'} ${size}px "Segoe UI", "Microsoft YaHei", "PingFang SC", sans-serif`
    c.fillStyle = color
    c.textBaseline = 'top'
    c.fillText(text, 136, y)
    const totalW = c.measureText(text).width
    const chars = Array.from(text)
    let cx = 136
    const boxes = chars.map(ch => {
      const cw = c.measureText(ch).width
      const b = { x: cx, y, w: Math.max(2, cw), h: size * 1.15 }
      cx += cw
      return b
    })
    return { text, boxes, totalW }
  }
  drawLine('NoefLare Windows    /    原生燃料捕捉体验', 108, 32, ACCENT, true)
  c.fillStyle = 'rgba(162,63,43,0.26)'
  c.fillRect(136, 166, w - 272, 2)
  const fallback = [
    drawLine('阅读时，先留下打动你的那句话。', 290, 62, '#21211f'),
    drawLine('写作时，再把它变成自己的语言。', 392, 62, '#21211f'),
    drawLine('好的 AI 创作工具不是把对话框塞进侧边栏，而是让对话、语料与画布同频呼吸。', 550, 36, '#21211f'),
    drawLine('点一句即收藏，拖过几个字收短语，右键拆词，按住 Shift 点选加备注。', 650, 36, '#21211f'),
    drawLine('收下的每一条语料都会秒进右侧语料栏，并保留原始语境与可追溯引用。', 740, 36, '#21211f')
  ]
  c.fillStyle = 'rgba(162,63,43,0.26)'
  c.fillRect(136, 855, w - 272, 2)
  drawLine('按 Esc 结束连摘返回 NoefLare 主工作台', 920, 30, ACCENT)
  return { dataUrl: off.toDataURL('image/png'), width: w, height: h, fallbackSentences: fallback }
}

/* ---------------- Save / Undo ---------------- */
async function saveClip(text, row = -1, note = '') {
  const raw = row >= 0 && state.sentences[row] ? state.sentences[row].text : text
  const res = await api.clip({
    text,
    source: state.source,
    context: raw === text ? '' : raw,
    note
  })
  if (res?.ok && res.id) {
    state.undoIDs.push(res.id)
    if (row >= 0 && text === raw) state.saved.set(row, res.id)
    showHint(`${note ? '已连同备注收下' : '已收下'} · 本次 ${state.undoIDs.length} 条`)
    renderToolbar()
    paint()
    return null
  }
  showHint('已在句库')
  return null
}

async function undoLast(specificId = null) {
  const id = specificId || state.undoIDs.at(-1)
  if (!id) return
  await api.undo(id)
  state.undoIDs = state.undoIDs.filter(x => x !== id)
  for (const [row, cid] of state.saved.entries()) {
    if (cid === id) state.saved.delete(row)
  }
  showHint('已撤回一条')
  renderToolbar()
  paint()
}

/* ---------------- WordPicker (Big-Bang Word Selection) ---------------- */
function openWordPicker(pt, row, initialRange = null) {
  const sentence = state.sentences[row]?.text || ''
  if (!sentence) return
  state.pickerOpen = true
  state.focused = row
  state.anchor = null
  state.span = null
  paint()

  const charsArr = Array.from(sentence)
  let byChars = false
  let mask = new Set()
  if (initialRange) {
    for (let i = initialRange[0]; i <= initialRange[1]; i++) mask.add(i)
  }
  let note = ''
  let err = ''

  const renderWP = () => {
    const units = segmentUnits(sentence, byChars)
    const chosen = selectedByMask(sentence, mask)
    wpEl.innerHTML = `
      <div class="wp-head">
        <span class="wp-brand">NoefLare<span class="wp-dot"></span></span>
        <span class="wp-tag">大爆炸取词</span>
        <span class="wp-spacer"></span>
        <div class="wp-seg">
          <button data-seg="word" class="${!byChars ? 'on' : ''}">按词</button>
          <button data-seg="char" class="${byChars ? 'on' : ''}">按字</button>
        </div>
        <button class="wp-close" data-wp="close">关闭 Esc</button>
      </div>
      <div class="wp-line"></div>
      <div class="wp-grid">
        ${units.map((u, idx) => {
          let allOn = true
          for (let i = u.start; i < u.end; i++) if (!mask.has(i)) allOn = false
          return `<button class="wp-unit ${allOn ? 'on' : ''}" data-uidx="${idx}">${u.text.replace(/</g, '&lt;')}</button>`
        }).join('')}
      </div>
      <div class="wp-preview">
        <div class="wp-preview-head">
          <span>已选内容 · 摘取片段时保留原句</span>
          <button data-wp="clear" ${chosen ? '' : 'disabled'}>清空</button>
        </div>
        <div class="wp-preview-text ${chosen ? '' : 'empty'}">${chosen ? chosen.replace(/</g, '&lt;') : '点选词块，按字可以微调'}</div>
      </div>
      <div class="wp-note">
        <span>✎</span>
        <input id="wpNote" placeholder="顺手记一句备注或用途（选填）" value="${note.replace(/"/g, '&quot;')}" />
      </div>
      <div class="wp-foot">
        <span class="${err ? 'wp-err' : 'wp-src'}">${err || state.source}</span>
        <button class="wp-copy" data-wp="copy" ${chosen ? '' : 'disabled'}>复制</button>
        <button class="wp-save" data-wp="save" ${chosen ? '' : 'disabled'}>收入句库 ↵</button>
      </div>
    `
    const noteInput = wpEl.querySelector('#wpNote')
    noteInput?.addEventListener('input', e => { note = e.target.value })
    noteInput?.addEventListener('keydown', e => {
      if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); commitWP() }
      else if (e.key === 'Escape') { e.preventDefault(); closeWordPicker() }
    })

    wpEl.querySelectorAll('[data-seg]').forEach(b => b.onclick = () => {
      byChars = b.dataset.seg === 'char'
      renderWP()
    })
    wpEl.querySelectorAll('.wp-unit').forEach(b => b.onclick = () => {
      const u = units[Number(b.dataset.uidx)]
      let allOn = true
      for (let i = u.start; i < u.end; i++) if (!mask.has(i)) allOn = false
      for (let i = u.start; i < u.end; i++) {
        if (allOn) mask.delete(i)
        else mask.add(i)
      }
      err = ''
      renderWP()
    })
    wpEl.querySelector('[data-wp="close"]').onclick = closeWordPicker
    wpEl.querySelector('[data-wp="clear"]').onclick = () => { mask.clear(); renderWP() }
    wpEl.querySelector('[data-wp="copy"]').onclick = async () => {
      const txt = selectedByMask(sentence, mask)
      if (txt) await api.copy(txt)
      closeWordPicker()
    }
    wpEl.querySelector('[data-wp="save"]').onclick = commitWP
  }

  const commitWP = async () => {
    const txt = selectedByMask(sentence, mask)
    if (!txt) return
    await saveClip(txt, row, note.trim())
    state.mode = 'many'
    renderToolbar()
    closeWordPicker()
  }

  renderWP()
  wpEl.classList.add('show')
  const w = Math.min(520, window.innerWidth - 28)
  const h = Math.min(wpEl.offsetHeight || 390, window.innerHeight - 72)
  const left = Math.max(14, Math.min(pt.x - w * 0.38, window.innerWidth - w - 14))
  const top = pt.y + 24 + h <= window.innerHeight - 24
    ? pt.y + 24
    : Math.max(16, pt.y - h - 24)
  wpEl.style.left = `${Math.round(left)}px`
  wpEl.style.top = `${Math.round(top)}px`
  if (initialRange) setTimeout(() => wpEl.querySelector('#wpNote')?.focus(), 30)
}

function closeWordPicker() {
  state.pickerOpen = false
  wpEl.classList.remove('show')
  wpEl.innerHTML = ''
}

/* ---------------- Commands & Events ---------------- */
function finishSession() {
  if (state.stopped) return
  state.stopped = true
  const msg = state.undoIDs.length ? `已收下 ${state.undoIDs.length} 条` : ''
  api.done(msg)
}

function runCommand(op) {
  if (op === 'exit') { finishSession(); return }
  if (state.pickerOpen) closeWordPicker()
  if (op === 'move') { state.top = !state.top; renderToolbar(); return }
  if (op === 'frame') {
    state.frameMode = !state.frameMode
    state.marquee = null
    state.regionOrigin = null
    state.anchor = null
    state.span = null
    state.focused = -1
    canvas.style.cursor = state.frameMode ? 'crosshair' : 'default'
    showInstruction()
    renderToolbar()
    paint()
    return
  }
  if (op === 'undo') { undoLast(); return }
  if (op === 'copy') {
    if (state.mode === 'combine' && state.chosen.size) {
      api.copy(composeSentences(state.sentences.map(s => s.text), state.chosen))
      showHint('已复制拼摘')
    } else if (state.focused >= 0) {
      const orig = state.sentences[state.focused].text
      const txt = state.span ? Array.from(orig).slice(state.span[0], state.span[1] + 1).join('') : orig
      api.copy(txt)
      showHint('已复制')
    }
    return
  }
  if (op === 'save') {
    if (state.mode === 'combine' && state.chosen.size) {
      const text = composeSentences(state.sentences.map(s => s.text), state.chosen)
      saveClip(text, state.chosen.size === 1 ? [...state.chosen][0] : -1).then(() => {
        state.chosen.clear()
        renderToolbar()
        paint()
      })
    }
    return
  }
  if (op === '1' || op === '2' || op === '3') {
    state.mode = op === '1' ? 'many' : op === '2' ? 'word' : 'combine'
    state.frameMode = false
    state.anchor = null
    state.span = null
    canvas.style.cursor = 'default'
    showInstruction()
    renderToolbar()
    paint()
  }
}

canvas.addEventListener('mousemove', (e) => {
  if (state.loading || state.pickerOpen) return
  const pt = { x: e.clientX, y: e.clientY }
  if (state.regionOrigin) {
    const a = state.regionOrigin
    const x = Math.max(state.display.x, Math.min(a.x, pt.x))
    const y = Math.max(state.display.y, Math.min(a.y, pt.y))
    const r = Math.min(state.display.x + state.display.w, Math.max(a.x, pt.x))
    const b = Math.min(state.display.y + state.display.h, Math.max(a.y, pt.y))
    state.marquee = { x, y, w: Math.max(0, r - x), h: Math.max(0, b - y) }
    paint()
    return
  }
  if (state.anchor && state.mode !== 'combine') {
    if (Math.hypot(pt.x - state.anchor.pt.x, pt.y - state.anchor.pt.y) > 3 || state.span) {
      const b = nearestCharIndex(state.areas[state.anchor.row], pt)
      state.span = [Math.min(state.anchor.letter, b), Math.max(state.anchor.letter, b)]
      const slice = Array.from(state.sentences[state.anchor.row].text).slice(state.span[0], state.span[1] + 1).join('')
      const verb = state.anchor.copy ? '松开复制' : state.anchor.annotate ? '松开写备注' : '松开收下'
      showHint(`${verb}  ·  ${slice}`, true)
      paint()
    }
    return
  }
  if (state.frameMode) { canvas.style.cursor = 'crosshair'; return }
  const idx = hitTestPoint(state.areas, pt)
  canvas.style.cursor = idx >= 0 ? 'pointer' : 'default'
  if (idx !== state.focused) {
    state.focused = idx
    paint()
  }
})

canvas.addEventListener('mousedown', (e) => {
  if (e.button === 2) return
  if (state.loading) return
  if (state.pickerOpen) { closeWordPicker(); return }
  const pt = { x: e.clientX, y: e.clientY }
  if (state.frameMode) {
    state.regionOrigin = pt
    state.marquee = null
    return
  }
  const idx = hitTestPoint(state.areas, pt)
  if (idx < 0) {
    showHint('这里没有文字，按 R 框选')
    return
  }
  if (state.mode === 'word' && !e.altKey) {
    openWordPicker(pt, idx, null)
    return
  }
  state.focused = idx
  state.span = null
  state.anchor = {
    pt,
    row: idx,
    letter: nearestCharIndex(state.areas[idx], pt),
    copy: e.altKey,
    annotate: e.shiftKey
  }
  paint()
})

canvas.addEventListener('mouseup', async (e) => {
  const pt = { x: e.clientX, y: e.clientY }
  if (state.regionOrigin) {
    const m = state.marquee
    state.regionOrigin = null
    if (!m || m.w < 14 || m.h < 9 || !state.img) {
      state.marquee = null
      paint()
      showHint('框选范围太小')
      return
    }
    const sx = state.rawSize.w / state.display.w
    const sy = state.rawSize.h / state.display.h
    const cropX = Math.max(0, Math.round((m.x - state.display.x) * sx))
    const cropY = Math.max(0, Math.round((m.y - state.display.y) * sy))
    const cropW = Math.min(state.rawSize.w - cropX, Math.round(m.w * sx))
    const cropH = Math.min(state.rawSize.h - cropY, Math.round(m.h * sy))
    const off = document.createElement('canvas')
    off.width = Math.max(1, cropW)
    off.height = Math.max(1, cropH)
    off.getContext('2d').drawImage(state.img, cropX, cropY, cropW, cropH, 0, 0, cropW, cropH)
    state.frameMode = false
    state.marquee = null
    state.loading = true
    renderToolbar()
    showHint('正在识别框选区域…', true)
    paint()
    const res = await api.ocrRegion(off.toDataURL('image/png'))
    applyOcrResult(res, m)
    return
  }

  if (!state.anchor) return
  const a = state.anchor
  const orig = state.sentences[a.row].text
  const span = state.span
  state.anchor = null
  state.span = null
  const text = span ? Array.from(orig).slice(span[0], span[1] + 1).join('').trim() : orig
  paint()
  if (!text) { showInstruction(); return }
  if (a.copy) {
    await api.copy(text)
    showHint('已复制')
    return
  }
  if (state.mode === 'combine') {
    if (state.chosen.has(a.row)) state.chosen.delete(a.row)
    else state.chosen.add(a.row)
    renderToolbar()
    showInstruction()
    paint()
    return
  }
  if (a.annotate) {
    showHint('')
    openWordPicker(pt, a.row, span || [0, Array.from(orig).length - 1])
    return
  }
  if (state.mode === 'many' && state.saved.has(a.row) && text === orig) {
    await undoLast(state.saved.get(a.row))
    return
  }
  await saveClip(text, a.row)
})

canvas.addEventListener('contextmenu', (e) => {
  e.preventDefault()
  if (state.loading || state.frameMode || state.pickerOpen) return
  const pt = { x: e.clientX, y: e.clientY }
  const idx = hitTestPoint(state.areas, pt)
  if (idx >= 0) openWordPicker(pt, idx, null)
})

window.addEventListener('keydown', (e) => {
  if (state.pickerOpen) {
    if (e.key === 'Escape') closeWordPicker()
    return
  }
  if (e.key === 'Escape') {
    if (state.frameMode) runCommand('frame')
    else if (state.anchor) { state.anchor = null; state.span = null; paint() }
    else finishSession()
    return
  }
  if (state.loading) return
  if (e.ctrlKey || e.metaKey) {
    const k = e.key.toLowerCase()
    if (k === 'c') { e.preventDefault(); runCommand('copy') }
    else if (k === 'z') { e.preventDefault(); runCommand('undo') }
    return
  }
  const k = e.key.toLowerCase()
  if (k === 'r') runCommand('frame')
  else if (k === 't') runCommand('move')
  else if (k === '1' || k === '2' || k === '3') runCommand(k)
  else if (e.key === 'ArrowDown' || e.key === 'ArrowRight') {
    if (state.areas.length) { state.focused = Math.min(state.areas.length - 1, state.focused + 1); paint() }
  } else if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') {
    if (state.areas.length) { state.focused = Math.max(0, (state.focused < 0 ? state.areas.length : state.focused) - 1); paint() }
  } else if (e.key === 'Enter' || e.key === ' ') {
    if (state.mode === 'combine' && e.key === 'Enter' && state.chosen.size) { runCommand('save'); return }
    if (state.focused >= 0) {
      const text = state.sentences[state.focused].text
      if (state.mode === 'combine') {
        if (state.chosen.has(state.focused)) state.chosen.delete(state.focused)
        else state.chosen.add(state.focused)
        renderToolbar(); showInstruction(); paint()
      } else {
        saveClip(text, state.focused)
      }
    }
  }
})

window.addEventListener('resize', resizeCanvas)

/* ---------------- Host IPC Init ---------------- */
api.onInit(async (payload) => {
  if (payload.mode === 'pick') {
    state.loading = false
    renderToolbar()
    srcGridEl.innerHTML = ''
    for (const s of (payload.sources || [])) {
      const card = document.createElement('button')
      card.className = 'src-card'
      card.innerHTML = `<img src="${s.thumb}" alt=""><div><span class="src-badge">${s.isScreen ? '屏幕' : '窗口'}</span>${String(s.name || '').replace(/</g, '&lt;')}</div>`
      card.onclick = async () => {
        pickerGridEl.classList.remove('show')
        state.loading = true
        renderToolbar()
        showHint('正在截取并识别…', true)
        const res = await api.pickSource(s.id)
        if (!res?.ok) { api.error(res?.error || '截图失败'); return }
        loadImageDataUrl(res.dataUrl, res.width, res.height, false, res.source)
        applyOcrResult(res.ocr)
      }
      srcGridEl.appendChild(card)
    }
    pickerGridEl.classList.add('show')
    return
  }

  if (payload.mode === 'practice') {
    const card = buildPracticeCard()
    loadImageDataUrl(card.dataUrl, card.width, card.height, false, 'NoefLare 练习')
    if (payload.ocrAvailable) {
      const res = await api.ocrRegion(card.dataUrl)
      if (res?.ok && res.sentences?.length) {
        applyOcrResult(res)
        return
      }
    }
    applyOcrResult({ ok: true, width: card.width, height: card.height, sentences: card.fallbackSentences })
    return
  }

  loadImageDataUrl(payload.dataUrl, payload.width, payload.height, payload.full, payload.source)
})

api.onOcrResult((res) => {
  applyOcrResult(res)
})

renderToolbar()
