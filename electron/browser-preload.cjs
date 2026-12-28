const { ipcRenderer } = require('electron')

// Injected inside the Right-Pane Built-in Browser (<webview>).
// Provides zero-OCR, 100%-accurate DOM selection-to-fuel capture with full paragraph context!

function findContext(sel) {
  try {
    let node = sel.anchorNode
    while (node && node.nodeType !== 1) node = node.parentElement
    while (node && !['P', 'LI', 'BLOCKQUOTE', 'ARTICLE', 'SECTION', 'DIV', 'TD', 'H1', 'H2', 'H3'].includes(node.tagName)) {
      node = node.parentElement
    }
    const raw = (node?.innerText || sel.toString() || '').replace(/\s+\n/g, '\n').trim()
    if (raw.length > 900) {
      const text = sel.toString().trim()
      const idx = raw.indexOf(text)
      if (idx >= 0) {
        const start = Math.max(0, idx - 220)
        const end = Math.min(raw.length, idx + text.length + 220)
        return (start > 0 ? '…' : '') + raw.slice(start, end) + (end < raw.length ? '…' : '')
      }
      return raw.slice(0, 900) + '…'
    }
    return raw
  } catch {
    return sel.toString().trim()
  }
}

let hostEl = null
let pillEl = null
let currentSelection = null

function ensurePill() {
  if (hostEl && document.documentElement.contains(hostEl)) return pillEl
  hostEl = document.createElement('div')
  hostEl.id = '__noeflare_selection_host'
  hostEl.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:2147483647;'
  const shadow = hostEl.attachShadow({ mode: 'open' })
  shadow.innerHTML = `
    <style>
      .nf-pill {
        position: fixed;
        display: none;
        align-items: center;
        gap: 4px;
        padding: 4px 6px;
        border-radius: 999px;
        background: rgba(33, 33, 31, 0.94);
        color: #faf9f6;
        box-shadow: 0 10px 28px rgba(0,0,0,0.22), 0 1px 3px rgba(0,0,0,0.12);
        font: 500 12px/1 -apple-system, BlinkMacSystemFont, "Segoe UI", "Microsoft YaHei", "PingFang SC", sans-serif;
        pointer-events: auto;
        user-select: none;
        backdrop-filter: blur(10px);
        border: 1px solid rgba(255,255,255,0.12);
      }
      .nf-pill.show { display: inline-flex; }
      .nf-btn {
        border: 0;
        background: transparent;
        color: #faf9f6;
        padding: 6px 10px;
        border-radius: 999px;
        cursor: pointer;
        font: inherit;
        display: inline-flex;
        align-items: center;
        gap: 5px;
        transition: background .12s;
      }
      .nf-btn:hover { background: rgba(255,255,255,0.14); }
      .nf-btn.hot { background: #c44a31; color: #fff; }
      .nf-btn.hot:hover { background: #d6553a; }
      .nf-sep { width: 1px; height: 14px; background: rgba(255,255,255,0.18); }
    </style>
    <div class="nf-pill" part="pill">
      <button class="nf-btn hot" data-act="clip" type="button">🔥 收入语料</button>
      <span class="nf-sep"></span>
      <button class="nf-btn" data-act="ask" type="button">✦ 问 Noe</button>
      <span class="nf-sep"></span>
      <button class="nf-btn" data-act="insert" type="button">＋ 插入正文</button>
    </div>
  `
  pillEl = shadow.querySelector('.nf-pill')
  pillEl.addEventListener('mousedown', e => { e.preventDefault(); e.stopPropagation() })
  pillEl.addEventListener('click', e => {
    const btn = e.target.closest('button[data-act]')
    if (!btn || !currentSelection) return
    const act = btn.dataset.act
    ipcRenderer.sendToHost('nf-browser-selection', {
      action: act,
      ...currentSelection
    })
    pillEl.classList.remove('show')
    try { window.getSelection()?.removeAllRanges() } catch {}
  })
  document.documentElement.appendChild(hostEl)
  return pillEl
}

function hidePill() {
  if (pillEl) pillEl.classList.remove('show')
  currentSelection = null
}

function updatePill() {
  const sel = window.getSelection()
  if (!sel || sel.isCollapsed || !sel.rangeCount) {
    hidePill()
    return
  }
  const text = sel.toString().trim()
  if (text.length < 2) {
    hidePill()
    return
  }
  const range = sel.getRangeAt(0)
  const rect = range.getBoundingClientRect()
  if (!rect || (!rect.width && !rect.height)) {
    hidePill()
    return
  }
  currentSelection = {
    text,
    context: findContext(sel),
    originTitle: document.title || location.hostname,
    originUrl: location.href
  }
  const pill = ensurePill()
  pill.classList.add('show')
  const pw = pill.offsetWidth || 250
  const ph = pill.offsetHeight || 34
  const left = Math.max(8, Math.min(window.innerWidth - pw - 8, rect.left + rect.width / 2 - pw / 2))
  const top = rect.top > ph + 14 ? rect.top - ph - 10 : Math.min(window.innerHeight - ph - 8, rect.bottom + 10)
  pill.style.left = Math.round(left) + 'px'
  pill.style.top = Math.round(top) + 'px'
}

let timer = null
window.addEventListener('mouseup', () => {
  clearTimeout(timer)
  timer = setTimeout(updatePill, 40)
}, true)
window.addEventListener('keyup', e => {
  if (e.key === 'Escape') { hidePill(); return }
  clearTimeout(timer)
  timer = setTimeout(updatePill, 60)
}, true)
window.addEventListener('scroll', hidePill, true)
window.addEventListener('mousedown', e => {
  if (hostEl && e.target !== hostEl) hidePill()
}, true)

// Allow host (Noe AI) to extract clean text from the live mounted DOM (preserving SVG text nodes!)
ipcRenderer.on('nf-extract-page', (_event, reqId) => {
  const selHost = document.getElementById('__noeflare_selection_host')
  const prevDisplay = selHost ? selHost.style.display : ''
  if (selHost) selHost.style.display = 'none'
  let bodyText = ''
  try {
    bodyText = String(document.body?.innerText || '')
  } finally {
    if (selHost) selHost.style.display = prevDisplay
  }
  const seenLines = new Set(bodyText.split('\n').map(l => l.trim()).filter(Boolean))
  const svgLines = []
  for (const el of document.querySelectorAll('svg text, svg tspan')) {
    const t = String(el.textContent || '').replace(/\s+/g, ' ').trim()
    if (!t || seenLines.has(t)) continue
    seenLines.add(t)
    svgLines.push(t)
  }
  const merged = [bodyText.trim(), svgLines.length ? '\n[SVG / 图表文字]\n' + svgLines.join('\n') : '']
    .filter(Boolean)
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, 200000)
  ipcRenderer.sendToHost('nf-page-extracted', {
    reqId,
    title: document.title || location.hostname,
    url: location.href,
    text: merged
  })
})
