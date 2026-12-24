export const $ = s => document.querySelector(s)
export const all = s => [...document.querySelectorAll(s)]
export function el(tag, text, cls) {
  const n = document.createElement(tag)
  if (text != null) n.textContent = text
  if (cls) n.className = cls
  return n
}
let timer
export function toast(msg) {
  if (!msg) return
  const node = $('#toast')
  node.textContent = msg
  node.classList.add('show')
  clearTimeout(timer)
  timer = setTimeout(() => node.classList.remove('show'), 2600)
}
export const report = e => toast(e?.message || String(e))
export function run(fn) { try { Promise.resolve(fn()).catch(report) } catch (e) { report(e) } }
export function action(node, fn) { node.onclick = e => run(() => fn(e)) }
export function button(label, fn, cls) {
  const b = el('button', label, cls)
  b.type = 'button'
  action(b, fn)
  return b
}
export function place(node, rect, right = false) {
  const pad = 9
  node.hidden = false
  const { width, height } = node.getBoundingClientRect()
  const x = right ? rect.right - width : rect.left
  const y = rect.bottom + 6 + height > innerHeight - pad && rect.top > innerHeight - rect.bottom
    ? rect.top - height - 6
    : rect.bottom + 6
  node.style.left = Math.max(pad, Math.min(innerWidth - width - pad, x)) + 'px'
  node.style.top = Math.max(pad, Math.min(innerHeight - height - pad, y)) + 'px'
}

const MENU_ICONS = {
  folder: '<path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/>',
  'folder-open': '<path d="m6 14 1.5-2.9A2 2 0 0 1 9.24 10H20a2 2 0 0 1 1.94 2.5l-1.54 6a2 2 0 0 1-1.95 1.5H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h3.9a2 2 0 0 1 1.69.9l.81 1.2a2 2 0 0 0 1.67.9H18a2 2 0 0 1 2 2v2"/>',
  'folder-tree': '<path d="M20 10a1 1 0 0 0 1-1V6a1 1 0 0 0-1-1h-2.5a1 1 0 0 1-.8-.4l-.9-1.2A1 1 0 0 0 15 3h-2a1 1 0 0 0-1 1v5a1 1 0 0 0 1 1Z"/><path d="M20 21a1 1 0 0 0 1-1v-3a1 1 0 0 0-1-1h-2.9a1 1 0 0 1-.88-.55l-.42-.85a1 1 0 0 0-.92-.6H13a1 1 0 0 0-1 1v5a1 1 0 0 0 1 1Z"/><path d="M3 5a2 2 0 0 0 2 2h3"/><path d="M3 3v13a2 2 0 0 0 2 2h3"/>',
  list: '<path d="M3 12h.01"/><path d="M3 18h.01"/><path d="M3 6h.01"/><path d="M8 12h13"/><path d="M8 18h13"/><path d="M8 6h13"/>',
  'arrows-up-down': '<path d="m21 16-4 4-4-4"/><path d="M17 20V4"/><path d="m3 8 4-4 4 4"/><path d="M7 4v16"/>',
  clock: '<circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/>',
  'eye-off': '<path d="M10.733 5.076a10.744 10.744 0 0 1 11.205 6.575 1 1 0 0 1 0 .696 10.747 10.747 0 0 1-1.444 2.49"/><path d="M14.084 14.158a3 3 0 0 1-4.242-4.242"/><path d="M17.479 17.499a10.75 10.75 0 0 1-15.417-5.151 1 1 0 0 1 0-.696 10.75 10.75 0 0 1 4.446-5.143"/><path d="m2 2 20 20"/>',
  'message-circle': '<path d="M7.9 20A9 9 0 1 0 4 16.1L2 22Z"/>',
  archive: '<rect width="20" height="5" x="2" y="3" rx="1"/><path d="M4 8v11a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8"/><path d="M10 12h4"/>',
  pin: '<path d="M12 17v5"/><path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z"/>',
  'pin-off': '<path d="M12 17v5"/><path d="M15 9.34V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H7.89"/><path d="m2 2 20 20"/><path d="M9 9v1.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h11"/>',
  pencil: '<path d="M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z"/>',
  'git-fork': '<circle cx="12" cy="18" r="3"/><circle cx="6" cy="6" r="3"/><circle cx="18" cy="6" r="3"/><path d="M18 9v2c0 .6-.4 1-1 1H7c-.6 0-1-.4-1-1V9"/><path d="M12 12v3"/>',
  copy: '<rect width="14" height="14" x="8" y="8" rx="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/>',
  trash: '<path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/>',
  plus: '<path d="M5 12h14"/><path d="M12 5v14"/>',
  check: '<path d="M20 6 9 17l-5-5"/>',
  sparkles: '<path d="M11.017 2.814a1 1 0 0 1 1.966 0l1.051 5.558a2 2 0 0 0 1.594 1.594l5.558 1.051a1 1 0 0 1 0 1.966l-5.558 1.051a2 2 0 0 0-1.594 1.594l-1.051 5.558a1 1 0 0 1-1.966 0l-1.051-5.558a2 2 0 0 0-1.594-1.594l-5.558-1.051a1 1 0 0 1 0-1.966l5.558-1.051a2 2 0 0 0 1.594-1.594z"/>',
  'file-text': '<path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/><path d="M10 9H8"/><path d="M16 13H8"/><path d="M16 17H8"/>',
  globe: '<circle cx="12" cy="12" r="10"/><path d="M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20"/><path d="M2 12h20"/>',
  sliders: '<line x1="21" x2="14" y1="4" y2="4"/><line x1="10" x2="3" y1="4" y2="4"/><line x1="21" x2="12" y1="12" y2="12"/><line x1="8" x2="3" y1="12" y2="12"/><line x1="21" x2="16" y1="20" y2="20"/><line x1="12" x2="3" y1="20" y2="20"/>',
  restore: '<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/>',
}

function makeIconNode(name, cls = 'nf-mi-ico', size = 14) {
  const path = MENU_ICONS[name]
  if (!path) return null
  const wrap = el('span', null, cls)
  wrap.setAttribute('aria-hidden', 'true')
  wrap.innerHTML = `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">${path}</svg>`
  return wrap
}

const menu = $('#menu')
let menuAnchorEl = null

function menuItems() {
  return menu ? [...menu.querySelectorAll('button[role="menuitem"]:not(:disabled)')] : []
}

function focusMenuItem(idx) {
  const items = menuItems()
  if (!items.length) return
  const normalized = ((idx % items.length) + items.length) % items.length
  items.forEach((it, i) => {
    it.tabIndex = i === normalized ? 0 : -1
    it.classList.toggle('hot', i === normalized)
  })
  items[normalized].focus({ preventScroll: false })
}

export function closeMenu(restoreFocus = false) {
  if (!menu) return
  const wasOpen = !menu.hidden
  menu.hidden = true
  menu.replaceChildren()
  menu.dataset.mode = ''
  const prevAnchor = menuAnchorEl
  menuAnchorEl = null
  if (restoreFocus && wasOpen && prevAnchor && typeof prevAnchor.focus === 'function' && prevAnchor.isConnected) {
    requestAnimationFrame(() => prevAnchor.focus({ preventScroll: true }))
  }
}

/**
 * Accessible icon-capable popup menu (WAI-ARIA Menu Button pattern):
 * Accepts legacy tuples `[label, fn, detail, cls, icon?]` OR objects
 * `{ label, onClick, detail, cls, icon, checked }`.
 * Supports ArrowUp / ArrowDown / Home / End keyboard navigation, Enter / Space activation,
 * Escape / Tab dismissal, and automatic focus restoration to the trigger button.
 */
export function openMenu(anchor, rows, right = false, mode = 'menu') {
  closeMenu(false)
  menuAnchorEl = anchor?.nodeType === 1 ? anchor : null
  menu.setAttribute('role', 'menu')
  menu.dataset.mode = mode
  for (const row of rows) {
    if (!row) {
      const sep = el('hr')
      sep.setAttribute('role', 'separator')
      menu.append(sep)
      continue
    }
    if (typeof row === 'string') {
      const grp = el('div', row, 'group')
      grp.setAttribute('role', 'presentation')
      menu.append(grp)
      continue
    }
    const isArr = Array.isArray(row)
    const label = isArr ? row[0] : row.label
    const fn = isArr ? row[1] : row.onClick
    const detail = isArr ? row[2] : row.detail
    const cls = isArr ? row[3] : row.cls
    const icon = isArr ? row[4] : row.icon
    const checked = isArr ? detail === '✓' : !!row.checked

    const b = button(null, () => { closeMenu(false); return fn?.() }, cls)
    b.setAttribute('role', 'menuitem')
    if (checked) b.dataset.checked = 'true'
    b.tabIndex = -1
    if (icon) {
      const ico = makeIconNode(icon)
      if (ico) b.append(ico)
    }
    b.append(el('span', label, 'nf-mi-label'))
    if (checked) {
      const chk = makeIconNode('check', 'nf-mi-check', 14)
      if (chk) b.append(chk)
    } else if (detail) {
      b.append(el('small', detail, 'nf-mi-detail'))
    }
    b.title = label
    b.disabled = !fn
    b.onmouseenter = () => {
      for (const x of menuItems()) x.classList.toggle('hot', x === b)
    }
    b.onmousedown = e => e.preventDefault()
    menu.append(b)
  }
  place(menu, anchor.getBoundingClientRect?.() ?? anchor, right)
  const items = menuItems()
  if (items.length) {
    const checkedIdx = items.findIndex(it => it.dataset.checked === 'true')
    const targetIdx = checkedIdx >= 0 ? checkedIdx : 0
    if (mode === 'suggest') {
      items[targetIdx].classList.add('hot')
    } else {
      requestAnimationFrame(() => focusMenuItem(targetIdx))
    }
  }
}

document.addEventListener('pointerdown', e => {
  if (menu && !menu.hidden && !menu.contains(e.target)) closeMenu(false)
}, true)

document.addEventListener('keydown', e => {
  if (!menu || menu.hidden || menu.dataset.mode === 'suggest') return
  const items = menuItems()
  const curIdx = items.indexOf(document.activeElement)
  if (e.key === 'Escape') {
    closeMenu(true)
    e.preventDefault()
    e.stopPropagation()
  } else if (e.key === 'Tab') {
    closeMenu(true)
  } else if (e.key === 'ArrowDown') {
    e.preventDefault()
    e.stopPropagation()
    focusMenuItem(curIdx < 0 ? 0 : curIdx + 1)
  } else if (e.key === 'ArrowUp') {
    e.preventDefault()
    e.stopPropagation()
    focusMenuItem(curIdx <= 0 ? items.length - 1 : curIdx - 1)
  } else if (e.key === 'Home') {
    e.preventDefault()
    e.stopPropagation()
    focusMenuItem(0)
  } else if (e.key === 'End') {
    e.preventDefault()
    e.stopPropagation()
    focusMenuItem(items.length - 1)
  } else if ((e.key === 'Enter' || e.key === ' ') && curIdx >= 0) {
    e.preventDefault()
    e.stopPropagation()
    items[curIdx].click()
  }
}, true)

window.addEventListener('resize', () => closeMenu(false))

export function dialog(title, content, ok = '确定', initial) {
  return new Promise(resolve => {
    const d = $('#dialog')
    d.replaceChildren(el('h2', title))
    const field = initial != null ? el('input') : null
    if (content) d.append(typeof content === 'string' ? el('p', content) : content)
    if (field) { field.value = initial; d.append(field) }
    const bar = el('div', null, 'actions')
    bar.append(button('取消', () => d.close('cancel'), 'soft'), button(ok, () => d.close('ok'), 'primary'))
    d.append(bar)
    d.returnValue = ''
    d.onclose = () => resolve(d.returnValue === 'ok' ? (field ? field.value : true) : null)
    d.showModal()
    if (field) { field.onkeydown = e => { if (!e.isComposing && e.key === 'Enter') d.close('ok') }; field.select() }
  })
}
