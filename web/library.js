import { appIconSvg } from './AppIcon.jsx'
import { fmtShortcut } from './platform.js'

// The native app and the standalone file share this pane. All content from
// captured windows, documents and user notes is rendered as text.
// Generalized source filters (no hardcoded brand names like ChatGPT).
const filters = {
  '全部': () => true,
  '有备注': q => !!q.note?.trim(),
  '屏幕捕捉': q => ['screen', 'image'].includes(q.sourceType),
  '网页': q => q.sourceType === 'web',
  'AI 对话': q => q.sourceType === 'ai',
  '手动': q => q.sourceType === 'manual'
}
const fields = ['text', 'context', 'source', 'sourceType', 'originApp', 'originBundleID', 'originTitle', 'originUrl', 'createdAt', 'form', 'topic']
const zeroPad = n => String(n).padStart(2, '0')
const asDate = q => new Date(Number(q.createdAt) || 0)
const asTime = q => zeroPad(asDate(q).getHours()) + ':' + zeroPad(asDate(q).getMinutes())
const classNames = (el, name, active) => el.classList.toggle(name, !!active)

function make(tag, cls, text) {
  const item = document.createElement(tag)
  if (cls) item.className = cls
  if (text != null) item.textContent = text
  return item
}
function button(cls, label, action, title) {
  const b = make('button', cls, label)
  b.type = 'button'
  if (title) b.title = title
  b.addEventListener('click', e => {
    e.stopPropagation()
    action(e)
  })
  return b
}
function dateName(date) {
  const today = new Date()
  const yesterday = new Date(today)
  yesterday.setDate(yesterday.getDate() - 1)
  const same = d => d.toDateString() === date.toDateString()
  const prefix = same(today) ? '今天 · ' : same(yesterday) ? '昨天 · ' :
    date.getFullYear() !== today.getFullYear() ? date.getFullYear() + '年' : ''
  return prefix + (date.getMonth() + 1) + '月' + date.getDate() + '日'
}
function highlight(el, value, term, context = false) {
  const content = String(value || '')
  el.replaceChildren()
  if (!term) {
    el.textContent = content
    return
  }
  const fragments = (context ? term.split(/\s*\[…\]\s*/) : [term]).filter(Boolean)
  let left = content
  for (const s of fragments) {
    const position = context ? left.indexOf(s) : left.toLowerCase().indexOf(s.toLowerCase())
    if (position < 0) continue
    el.append(left.slice(0, position), make('mark', context ? 'highlight-in-context' : '', left.slice(position, position + s.length)))
    left = left.slice(position + s.length)
  }
  el.append(left)
}
function dot(q) {
  const n = make('span', 'source-dot')
  n.dataset.type = q.sourceType || 'screen'
  return n
}
function originName(q) {
  const kindFallback = { screen: '屏幕捕捉', image: '图片识字', web: '网页', ai: 'AI 对话', manual: '手动录入' }[q.sourceType] || '本地语料'
  const rawSrc = q.source === '屏幕摘录' || q.source === '燃料捕捉' || q.source === '语料捕捉' ? kindFallback : (q.source?.trim() || q.originApp?.trim() || kindFallback)
  const title = q.originTitle?.trim() || ''
  if (!title || title.toLowerCase().startsWith(rawSrc.toLowerCase())) return title || rawSrc
  return `${rawSrc} · ${title}`
}

// Move only the nodes whose order actually changed. A store update during
// Chinese composition must not detach an active textarea from the document.
function reconcile(parent, children) {
  const retained = new Set(children)
  for (const child of [...parent.children]) if (!retained.has(child)) child.remove()
  children.forEach((node, index) => {
    const before = parent.children[index]
    if (node !== before) parent.insertBefore(node, before || null)
  })
}

export function createLibrary(root, api) {
  root.classList.add('nf-corpus-pane')
  root.setAttribute('aria-label', '语料库')
  const frame = make('div', 'lib-frame')
  frame.innerHTML = [
    '<div class="lib-controls"><div class="lib-row-1">',
    '<label class="search-box">' + appIconSvg('search', 13, 1.65),
    '<input id="search-input" type="text" placeholder="搜索语料原文、备注或来源…" aria-label="搜索语料库" autocomplete="off" spellcheck="false">',
    '<button type="button" class="lib-clear" title="清除搜索" aria-label="清除搜索" hidden>×</button></label>',
    '<div class="nf-seg" role="group" aria-label="语料视图切换"></div></div>',
    '<div class="filter-row"><div class="filter-tabs" role="group" aria-label="筛选"></div>',
    '<span class="lib-count" role="status"></span></div></div>',
    '<div class="lib-stage" aria-label="语料列表"></div>',
    '<div class="drag-ghost-pill" aria-hidden="true"></div>'
  ].join('')
  root.replaceChildren(frame)
  const find = s => frame.querySelector(s)
  const stage = find('.lib-stage')
  const search = find('#search-input')
  const clear = find('.lib-clear')
  const ghost = find('.drag-ghost-pill')
  const count = find('.lib-count')
  const views = find('.nf-seg')
  const tabs = find('.filter-tabs')

  let view = 'capsules'
  let filter = '全部'
  let term = ''
  let active = null
  let dialog = null
  let dragging = false
  let highlighted = null
  let day = ''
  let records = new Map()
  let used = new Set()
  const cards = new Map()
  const groups = new Map()
  const notes = new Map()
  const current = id => {
    const q = records.get(id)
    return q && notes.has(id) ? { ...q, note: notes.get(id).value } : q
  }

  function getFilteredQuotes() {
    const key = term.toLowerCase()
    return [...records.keys()].map(current).filter(q => {
      if (!filters[filter](q)) return false
      return !key || [q.text, q.note, q.source, q.context, q.originTitle, q.originApp, q.originUrl]
        .some(v => v?.toLowerCase().includes(key))
    }).sort((a, b) => b.createdAt - a.createdAt)
  }

  function origin(q, withDot = true) {
    const app = q.originBundleID || q.originApp || (q.sourceType !== 'image' &&
      !['燃料捕捉','屏幕摘录','手动录入','AI 对话', '网页阅读', '本地摘录'].includes(q.source) && q.source)
    const canJump = !!(q.originUrl || (api.native && app))
    const link = canJump ? button('origin-link', '', () => api.openOrigin(current(q.id))) : make('span', 'origin-link')
    if (withDot) link.append(dot(q))
    const title = originName(q)
    const label = make('span', 'origin-link-label')
    highlight(label, title, term)
    link.title = title + (q.originUrl ? '\n' + q.originUrl : '')
    link.append(label)
    if (canJump) {
      link.setAttribute('aria-label', '打开出处 ' + title)
      link.append(make('span', 'origin-arrow', '↗'))
    }
    return link
  }

  function showUsed(id, mode) {
    highlighted = mode === 'hover' ? id : null
    api.reveal(id, mode)
  }
  function clearHighlight(id) {
    if (highlighted === id) showUsed(id, 'leave')
  }
  function updateUsed(card) {
    const id = card.id
    const hidden = !used.has(id)
    if (card.badge.hidden !== hidden) card.badge.hidden = hidden
    if (card.badge.hidden) clearHighlight(id)
  }
  function updateNoteActions(card, q) {
    if (active?.card === card) {
      active.copyBoth.hidden = !q.note?.trim()
      if (view === 'capsules') position()
    }
  }

  function noteStatus(id, message = '', failed = false) {
    if (active?.id !== id) return
    active.status.textContent = message
    classNames(active.status, 'error', failed)
    active.retry.hidden = !failed
  }
  // One request per quote may be in flight. Later edits win over earlier
  // replies, even if the user has moved on to a different card.
  function saveNote(id) {
    const pending = notes.get(id)
    if (!pending) return Promise.resolve(true)
    clearTimeout(pending.timer)
    if (pending.saving) return pending.saving
    pending.saving = (async () => {
      while (notes.has(id)) {
        const item = current(id)
        let ok = false
        try { ok = item && await api.update(item) } catch { /* Keep the retryable draft. */ }
        if (!ok) {
          pending.failed = true
          noteStatus(id, '未保存', true)
          api.toast('备注尚未保存，已保留本次输入，请重试。')
          return false
        }
        if (records.has(id)) records.set(id, { ...records.get(id), note: item.note })
        if (pending.value === item.note) {
          notes.delete(id)
          noteStatus(id, '已保存')
        }
      }
      if (!active || active.id !== id) reconcileList()
      return true
    })().finally(() => { pending.saving = null })
    return pending.saving
  }
  function editNote(id, input, composing) {
    if (!records.has(id)) return
    const pending = notes.get(id) || {}
    pending.value = input.value
    pending.failed = false
    notes.set(id, pending)
    clearTimeout(pending.timer)
    if (!composing) pending.timer = setTimeout(() => saveNote(id), 320)
    noteStatus(id, '保存中')
    fitInput(input)
    if (cards.has(id)) updateNoteActions(cards.get(id), current(id))
  }
  function flush() {
    return Promise.all([...notes.keys()].map(saveNote)).then(answers => answers.every(Boolean))
  }
  function fitInput(input) {
    input.style.height = 'auto'
    input.style.height = Math.min(input.scrollHeight, 106) + 'px'
  }

  function insert(id) {
    const q = current(id)
    if (!q) return
    close()
    api.insert(q)
  }
  function makeCard(q) {
    const id = q.id
    const capsule = view === 'capsules'
    const el = make('article', capsule ? 'capsule-item' : 'ledger-row')
    el.tabIndex = 0
    el.draggable = true
    el.dataset.id = id
    el.setAttribute('aria-expanded', 'false')
    el.setAttribute('aria-label', q.text)
    const title = make('p', capsule ? 'capsule-text' : 'ledger-text')
    highlight(title, q.text, term)
    const add = button('capsule-quick-add', '+', () => insert(id), '追加到正文末尾')
    add.setAttribute('aria-label', '追加到正文末尾')
    const row = make('div', capsule ? 'capsule-origin-row' : 'ledger-origin-line')
    const badge = button('used-badge', '已用', () => showUsed(id, 'click'), '定位正文里的引用')
    badge.addEventListener('mouseenter', () => showUsed(id, 'hover'))
    badge.addEventListener('mouseleave', () => clearHighlight(id))
    badge.addEventListener('focus', () => showUsed(id, 'hover'))
    badge.addEventListener('blur', () => clearHighlight(id))
    row.append(origin(q, capsule), badge)
    if (capsule) {
      const heading = make('div', 'capsule-top-row')
      heading.append(title, add)
      el.append(heading, row)
    } else {
      const rail = make('div', 'ledger-rail')
      rail.append(dot(q), make('time', '', asTime(q)))
      const body = make('div', 'ledger-body')
      body.append(title, row)
      el.append(rail, body, add)
    }
    const card = { id, el, badge, q, term }
    updateUsed(card)
    let ignoreClick=false
    el.addEventListener('click', e => {
      if(ignoreClick){ignoreClick=false;e.preventDefault();return}
      if (e.target.closest('button,.ledger-inline-drawer')) return
      toggle(card, e.clientY)
    })
    el.addEventListener('keydown', e => {
      if (e.target !== el || e.isComposing) return
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault()
        if (e.metaKey || e.ctrlKey) insert(id)
        else toggle(card, null, true)
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'c') {
        e.preventDefault()
        api.copy(current(id).text)
      } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault()
        const list = [...stage.querySelectorAll('article')]
        list[list.indexOf(el) + (e.key === 'ArrowDown' ? 1 : -1)]?.focus()
      }
    })
    // Track local drags directly. A WKWebView native drag session can leave the
    // window without ever delivering a drop. Option-drag keeps native text export.
    el.addEventListener('pointerdown', e => {
      ignoreClick=false
      const drawer=e.target.closest('.ledger-inline-drawer')
      el.draggable=!drawer
      if(drawer || e.button!==0 || !e.isPrimary || e.target.closest('button,a,input,textarea') ||
        e.altKey || e.pointerType==='touch' || !api.locate) return
      const value=current(id)
      if(!value)return
      const pid=e.pointerId, source=e.target
      el.draggable=false
      let pill=null, frameId, last, done=false
      const step=()=>{
        if(done||!last)return
        api.locate(last,false)
        const bounds=document.getElementById('canvas').getBoundingClientRect()
        if(last.clientX>=bounds.left&&last.clientX<=bounds.right&&last.clientY>=bounds.top&&last.clientY<=bounds.bottom&&
           (last.clientY<bounds.top+38||last.clientY>bounds.bottom-42))frameId=requestAnimationFrame(step)
      }
      function motion(ev){
        if(done||ev.pointerId!==pid)return
        if(!pill){
          if(Math.hypot(ev.clientX-e.clientX,ev.clientY-e.clientY)<4)return
          dragging=true
          if(view==='capsules'&&active?.card!==card)close(false,false)
          api.drag(value)
          el.draggable=false
          el.classList.add('nf-carry')
          document.body.classList.add('nf-carrying')
          pill=ghost.cloneNode(false)
          const chars=Array.from(value.text)
          pill.textContent=chars.slice(0,16).join('')+(chars.length>16?'…':'')
          document.body.append(pill)
        }
        ev.preventDefault()
        pill.style.left=Math.max(6,Math.min(innerWidth-pill.offsetWidth-6,ev.clientX-12))+'px'
        pill.style.top=Math.max(4,ev.clientY-pill.offsetHeight-11)+'px'
        last=ev
        cancelAnimationFrame(frameId)
        step()
      }
      function finish(ev){
        if(done||(ev.pointerId!=null&&ev.pointerId!==pid))return
        done=true
        cancelAnimationFrame(frameId)
        window.removeEventListener('pointermove',motion,true)
        window.removeEventListener('pointerup',finish,true)
        window.removeEventListener('pointercancel',finish,true)
        source.removeEventListener('lostpointercapture',finish)
        window.removeEventListener('blur',finish)
        window.removeEventListener('keydown',esc,true)
        if(source.hasPointerCapture(pid))source.releasePointerCapture(pid)
        el.draggable=true
        const up=ev.type==='pointerup'
        const tap=up&&Math.hypot(ev.clientX-e.clientX,ev.clientY-e.clientY)<4
        // Coalesced moves can include a stale hover point, or skip the whole
        // trajectory. Decide the result by the actual press and release points.
        if(!tap){
          ignoreClick=true
          setTimeout(()=>{ignoreClick=false},250)
        }
        if(!pill&&(tap||!up))return
        pill?.remove()
        el.classList.remove('nf-carry')
        document.body.classList.remove('nf-carrying')
        try{
          if(!tap&&up&&current(id)){
            if(view==='capsules')close(false,false)
            if(!pill){dragging=true;api.drag(value)}
            api.locate(ev,true)
          }
        }finally{dragging=false;api.drag(null);if(!tap)reconcileList()}
      }
      function esc(ev){if(ev.key==='Escape'){ev.preventDefault();ev.stopPropagation();finish(ev)}}
      source.setPointerCapture(pid)
      window.addEventListener('pointermove',motion,true)
      window.addEventListener('pointerup',finish,true)
      window.addEventListener('pointercancel',finish,true)
      source.addEventListener('lostpointercapture',finish)
      window.addEventListener('blur',finish)
      window.addEventListener('keydown',esc,true)
    })
    el.addEventListener('dragstart', e => {
      if (!e.dataTransfer || e.target.closest('.ledger-inline-drawer') || !current(id)) {
        e.preventDefault()
        return
      }
      const value = current(id)
      const letters = Array.from(value.text)
      ghost.textContent = letters.slice(0, 16).join('') + (letters.length > 16 ? '…' : '')
      e.dataTransfer.effectAllowed = 'copy'
      e.dataTransfer.setData('application/x-noeflare-corpus-id', String(id))
      e.dataTransfer.setData('application/x-noeflare-id', String(id))
      e.dataTransfer.setData('text/plain', value.text)
      e.dataTransfer.setDragImage(ghost, 12, ghost.offsetHeight + 10)
      dragging = true
      api.drag(value)
      if (view === 'capsules') close(false, false)
    })
    el.addEventListener('dragend', () => {
      dragging = false
      api.drag(null)
      reconcileList()
    })
    return card
  }

  const observe = new ResizeObserver(() => position())
  observe.observe(frame)
  function position() {
    if (!active || view !== 'capsules' || !frame.clientWidth) return
    const { card, detail, inner, caret } = active
    const bounds = frame.getBoundingClientRect()
    const target = card.el.getBoundingClientRect()
    const visible = stage.getBoundingClientRect()
    if (target.bottom <= visible.top || target.top >= visible.bottom) {
      close()
      return
    }
    const popWidth = detail.offsetWidth
    const x = target.left - bounds.left
    const left = Math.max(8, Math.min(x, bounds.width - popWidth - 8))
    const tip = x + Math.min(target.width / 2, 62) - left - 5
    detail.style.left = left + 'px'
    caret.style.left = Math.max(18, Math.min(popWidth - 28, tip)) + 'px'
    let above = target.top - bounds.top - 18
    let below = bounds.bottom - target.bottom - 18
    // For a selection taller than the viewport, anchor to the tapped line.
    if (Math.max(above, below) < 145) {
      const y = Math.max(visible.top, Math.min(visible.bottom, target.top + active.offset))
      above = y - bounds.top - 18
      below = bounds.bottom - y - 18
    }
    const context = inner.querySelector('.popover-context')
    if (context) context.style.maxHeight = ''
    const flip = below < inner.scrollHeight + 2 && above > below
    if (context) {
      // Let long context scroll within the card before clipping any actions.
      const deficit = Math.max(0, inner.scrollHeight + 3 - (flip ? above : below))
      if (deficit) context.style.maxHeight = Math.max(54, context.offsetHeight - deficit) + 'px'
    }
    classNames(detail, 'above', flip)
    inner.style.maxHeight = Math.max(44, Math.floor((flip ? above : below) - 2)) + 'px'
    const top = flip ? above + 9 - detail.offsetHeight : bounds.height - below - 9
    detail.style.top = Math.max(8, top) + 'px'
  }
  stage.addEventListener('scroll', position, { passive: true })

  function close(refocus = false, refresh = true) {
    if (!active) return
    const { id, card, detail } = active
    active = null
    observe.unobserve(card.el)
    detail.remove()
    card.el.classList.remove('is-active')
    card.el.setAttribute('aria-expanded', 'false')
    card.el.draggable = true
    saveNote(id)
    if (refresh && !dragging) reconcileList()
    if (refocus) cards.get(id)?.el.focus({ preventScroll: true })
  }
  function toggle(card, clientY, focusNote = false) {
    const same = active?.card === card
    close(false, same)
    if (same) return
    const q = current(card.id)
    if (!q) return
    if (filter === '有备注' || term) reconcileList()
    if (!card.el.isConnected) return
    const id = q.id
    const capsule = view === 'capsules'
    const detail = make('div', capsule ? 'anchored-popover' : 'ledger-inline-drawer')
    const inner = make('div', capsule ? 'popover-inner' : 'ledger-inner')
    const caret = make('div', 'popover-caret')
    // Clean single-line provenance header (no duplicate 3-layer labels)
    const label = make('div', 'popover-origin-box')
    label.append(origin(q), make('time', '', `${dateName(asDate(q)).replace(/ · .*$/, '')} ${asTime(q)}`))
    inner.append(label)
    if (capsule) {
      detail.append(caret)
      detail.setAttribute('role', 'dialog')
      detail.setAttribute('aria-label', '摘录详情')
    }
    if (q.originUrl) {
      const urlRow = make('div', 'popover-url-line', q.originUrl)
      urlRow.title = q.originUrl
      inner.append(urlRow)
    }

    // Show context block when it adds value; detect OCR truncation and offer one-click repair!
    const ctxText = (q.context || '').trim()
    const cleanText = (q.text || '').trim()
    const hasExtraContext = !!ctxText && ctxText !== cleanText
    if (hasExtraContext) {
      const contextWrap = make('div', 'popover-context-wrap')
      const context = make('div', 'popover-context')
      highlight(context, ctxText, cleanText, true)
      contextWrap.append(context)
      const isTruncated = ctxText.includes(cleanText) && ctxText.length > cleanText.length && ctxText.length <= 420
      if (isTruncated) {
        const repairBtn = button('nf-repair-btn', '补全为完整上下文', async () => {
          repairBtn.disabled = true
          const ok = await api.update({ ...current(id), text: ctxText })
          if (ok) {
            records.set(id, { ...records.get(id), text: ctxText })
            api.toast('已补全完整原文')
            close()
            reconcileList()
          } else {
            repairBtn.disabled = false
          }
        }, '检测到 OCR 片段可能被截断，点击用完整上下文替换原句')
        contextWrap.append(repairBtn)
      }
      inner.append(contextWrap)
    }

    // Inline Topic tag editor
    const topicRow = make('div', 'popover-topic-row')
    const topicLabel = make('span', 'popover-topic-label', '#')
    const topicInput = make('input', 'popover-topic-input')
    topicInput.type = 'text'
    topicInput.maxLength = 32
    topicInput.placeholder = '添加主题标签…'
    topicInput.value = q.topic || ''
    topicInput.addEventListener('keydown', e => {
      if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); topicInput.blur() }
    })
    topicInput.addEventListener('blur', async () => {
      const next = topicInput.value.trim()
      if (next === (records.get(id)?.topic || '')) return
      const ok = await api.update({ ...current(id), topic: next })
      if (ok && records.has(id)) {
        records.set(id, { ...records.get(id), topic: next })
        api.toast(next ? `已标记 #${next}` : '已清除标签')
      }
    })
    topicRow.append(topicLabel, topicInput)
    inner.append(topicRow)

    // Backlinks: show which manuscripts cite this fuel quote
    const backlinks = api.getBacklinks?.(id) || []
    if (backlinks.length) {
      const blWrap = make('div', 'popover-backlinks')
      blWrap.append(make('span', 'bl-label', `被 ${backlinks.length} 篇引用`))
      for (const bl of backlinks.slice(0, 4)) {
        const chip = button('bl-chip', bl.title, () => {
          close()
          api.openBacklink?.(bl)
        }, '跳转到稿件')
        blWrap.append(chip)
      }
      inner.append(blWrap)
    }

    const box = make('label', 'note-editor-box')
    const input = make('textarea', capsule ? 'pop-note-input' : 'ledger-note-input')
    input.rows = 1
    input.value = q.note || ''
    input.setAttribute('aria-label', '备注')
    input.placeholder = '添加备注或稿件用途…'
    input.addEventListener('input', e => editNote(id, input, e.isComposing))
    input.addEventListener('compositionend', () => editNote(id, input, false))
    input.addEventListener('blur', () => saveNote(id))
    input.addEventListener('keydown', e => {
      if (e.isComposing || e.keyCode === 229) return
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault()
        if (e.metaKey || e.ctrlKey) insert(id)
        else close(true)
      }
    })
    const noteIco = make('span', 'nf-note-ico')
    noteIco.innerHTML = appIconSvg('notePen', 13)
    box.append(noteIco, input)

    const actions = make('div', 'popover-actions')
    const copyBoth = button('mini-act', '连同备注复制', () => {
      const value = current(id)
      api.copy(value.text + '\n\n备注　' + value.note)
    })
    copyBoth.hidden = !q.note?.trim()
    actions.append(
      button('mini-act is-accent', '问 Noe', () => {
        const val = current(id)
        if (!val) return
        close()
        api.askNoe?.(val)
      }),
      button('mini-act', '+ 插入正文', () => insert(id)),
      button('mini-act', '复制', () => api.copy(current(id).text)),
      copyBoth
    )
    const footer = make('div', 'lib-extra')
    const status = make('span', 'lib-status')
    status.setAttribute('role', 'status')
    const retry = button('retry-note', '重试', () => saveNote(id))
    retry.hidden = true
    footer.append(button('', '校对', () => editDialog(id, false), '校对原文、来源和语境'),
      button('', '导出', async () => {
        if (await saveNote(id) && current(id)) api.exportQuotes([current(id)])
      }, '单条导出 Markdown'),
      button('lib-delete', '删除', () => editDialog(id, true)), status, retry)
    inner.append(box, actions, footer)
    detail.append(inner)
    card.el.classList.add('is-active')
    card.el.setAttribute('aria-expanded', 'true')
    const rect = card.el.getBoundingClientRect()
    const offset = clientY == null ? rect.height / 2 : clientY - rect.top
    active = { id, card, detail, inner, caret, offset, input, status, retry, copyBoth }
    if (capsule) {
      frame.append(detail)
      observe.observe(card.el)
    } else {
      card.el.append(detail)
    }
    fitInput(input)
    if (notes.get(id)?.failed) noteStatus(id, '未保存', true)
    const match = inner.querySelector('.highlight-in-context')
    if (match) {
      const ctx = match.parentElement
      ctx.scrollTop = match.getBoundingClientRect().top - ctx.getBoundingClientRect().top - ctx.clientHeight / 3
    }
    if (capsule) position()
    else detail.scrollIntoView({ block: 'nearest' })
    if (focusNote) input.focus({ preventScroll: true })
  }

  function editDialog(id, deleting) {
    if (dialog || !current(id)) return
    const original = current(id)
    const pop = make('dialog', 'lib-dialog')
    dialog = pop
    const title = deleting ? '删除这条摘录？' : '校对摘录'
    pop.setAttribute('aria-label', title)
    pop.append(make('h3', '', title))
    const controls = {}
    function field(name, caption, rows) {
      const label = make('label', '', caption)
      const input = make(rows ? 'textarea' : 'input')
      controls[name] = input
      if (rows) input.rows = rows
      input.value = original[name] || ''
      label.append(input)
      pop.append(label)
    }
    if (deleting) {
      const text = Array.from(original.text)
      pop.append(make('p', '', text.slice(0, 100).join('') + (text.length > 100 ? '…' : '')),
        make('p', '', '将从语料库移除原文和备注。已插入的正文会保留。'))
    } else {
      field('text', '原文', 3)
      field('source', '来源')
      field('originTitle', '会话或窗口标题')
      field('originUrl', '原文链接')
      field('context', '语境', 2)
    }
    const warning = make('div', 'lib-warning')
    warning.setAttribute('role', 'alert')
    const actions = make('div', 'popover-actions')
    const cancel = button('mini-act', '取消', () => pop.close())
    const submit = button('mini-act ' + (deleting ? 'danger' : 'is-primary'), deleting ? '确认删除' : '保存', async () => {
      if (submit.disabled) return
      warning.textContent = ''
      if (!current(id)) { warning.textContent = '这条摘录已移除。'; return }
      if (fields.some(k => current(id)[k] !== original[k])) {
        warning.textContent = '摘录已更改，请复制需要的文字后重新打开。'
        return
      }
      let changes = {}
      if (!deleting) {
        for (const [key, control] of Object.entries(controls)) changes[key] = control.value.trim()
        if (!changes.text) { warning.textContent = '请保留至少一个字。'; controls.text.focus(); return }
        if (changes.originUrl && changes.originUrl !== original.originUrl) {
          let url
          try { url = new URL(changes.originUrl) } catch { /* validation below */ }
          if (!url || !/^https?:$/.test(url.protocol) || !url.hostname || url.username || url.password) {
            warning.textContent = '请填写不含账号和密码的 http 或 https 链接。'
            controls.originUrl.focus()
            return
          }
          changes.originUrl = url.href
        }
      }
      submit.disabled = cancel.disabled = true
      let success = false
      try {
        if (!await saveNote(id) || !current(id)) {
          warning.textContent = '请先保存备注，再试一次。'
          return
        }
        success = deleting ? await api.remove(current(id)) : await api.update({ ...current(id), ...changes })
      } catch (err) {
        warning.textContent = err.message
      } finally { submit.disabled = cancel.disabled = false }
      if (!success) { warning.textContent ||= '没有保存，请检查后重试。'; return }
      if (active?.id === id) close()
      pop.close()
    })
    actions.append(cancel, submit)
    pop.append(warning, actions)
    pop.addEventListener('cancel', e => { if (submit.disabled) e.preventDefault() })
    pop.addEventListener('close', () => { dialog = null; pop.remove() }, { once: true })
    pop.addEventListener('keydown', e => {
      if (!deleting && e.key === 'Enter' && !e.isComposing && (e.metaKey || e.ctrlKey)) {
        e.preventDefault()
        submit.click()
      }
    })
    root.append(pop)
    pop.showModal()
    if (deleting) cancel.focus()
    else controls.text.focus()
  }

  function emptyState() {
    const empty = make('div', 'lib-empty')
    const actions = make('div')
    if (records.size) {
      empty.append(make('strong', '', '没有匹配的摘录'), '换个关键词，或清除当前筛选。')
      actions.append(button('mini-act', '查看全部', () => {
        search.value = ''
        filter = '全部'
        change()
      }))
    } else if (api.native) {
      empty.append(make('strong', '', '留下打动你的那句话'), `按 ${fmtShortcut('⌥⇧S')} 开始连摘。也可以打开图片，或先用示例练习。`)
      actions.append(button('mini-act is-primary', '试用连摘', () => api.practice()),
        button('mini-act', '打开图片', () => api.openImage()))
    } else {
      empty.append(make('strong', '', '留下打动你的那句话'), '导入一段文字，就能开始整理和写稿。')
      actions.append(button('mini-act is-primary', '导入文本', () => api.practice()))
    }
    empty.append(actions)
    return empty
  }

  function reconcileList() {
    const list = getFilteredQuotes()
    if (active && !records.has(active.id)) close(false, false)
    // Removing the last matching word from a note must not close its editor.
    if (active && !list.some(q => q.id === active.id)) {
      list.push(current(active.id))
      list.sort((a, b) => b.createdAt - a.createdAt)
    }
    count.textContent = list.length + ' 条'
    const days = new Map()
    const ids = new Set()
    for (const q of list) {
      ids.add(q.id)
      const date = dateName(asDate(q))
      if (!days.has(date)) days.set(date, [])
      let card = cards.get(q.id)
      if (card && card !== active?.card && (card.term !== term || fields.some(k => card.q[k] !== q[k]))) {
        cards.delete(q.id)
        card = null
      }
      if (!card) {
        card = makeCard(q)
        cards.set(q.id, card)
      } else {
        if (card.q.note !== q.note) {
          updateNoteActions(card, q)
          card.q = { ...card.q, note: q.note }
        }
        updateUsed(card)
      }
      days.get(date).push(card.el)
    }
    for (const id of cards.keys()) if (!ids.has(id)) { clearHighlight(id); cards.delete(id) }
    for (const name of groups.keys()) if (!days.has(name)) groups.delete(name)
    const sections = []
    for (const [name, children] of days) {
      let group = groups.get(name)
      if (!group) {
        group = make('section', 'lib-day')
        group.append(make('h3', 'group-date', name), make('div', view === 'capsules' ? 'capsule-flow' : 'ledger-flow'))
        groups.set(name, group)
      }
      reconcile(group.lastElementChild, children)
      sections.push(group)
    }
    reconcile(stage, sections.length ? sections : [emptyState()])
    position()
  }
  function refreshFilterVisibility() {
    const items = [...records.values()]
    for (const b of tabs.children) {
      const name = b.dataset.filter
      if (name === '全部' || name === filter) {
        b.hidden = false
      } else {
        b.hidden = items.length > 0 && !items.some(filters[name])
      }
    }
  }
  function change() {
    close(false, false)
    term = search.value.trim()
    clear.hidden = !search.value
    for (const b of views.children) b.setAttribute('aria-pressed', String(b.dataset.view === view))
    for (const b of tabs.children) b.setAttribute('aria-pressed', String(b.dataset.filter === filter))
    refreshFilterVisibility()
    stage.scrollTop = 0
    reconcileList()
  }
  function update(quotes, usedIds = new Set()) {
    const now = new Date().toDateString()
    let changed = now !== day || quotes.length !== records.size
    day = now
    const next = new Map()
    for (const q of quotes) {
      const prev = records.get(q.id)
      if (!prev || prev.note !== q.note || fields.some(k => prev[k] !== q[k])) changed = true
      next.set(q.id, { ...q })
    }
    records = next
    used = new Set(usedIds)
    refreshFilterVisibility()
    if (dragging) return
    if (changed) reconcileList()
    else for (const card of cards.values()) updateUsed(card)
  }
  function focusSearch() {
    if (dialog) return
    close()
    search.focus()
    search.select()
  }

  for (const [key, label] of [['capsules', '温润胶囊'], ['ledger', '极简清单']]) {
    const b = button('', label, () => {
      if (view === key) return
      if (highlighted != null) clearHighlight(highlighted)
      close(false, false)
      view = key
      cards.clear()
      groups.clear()
      change()
    })
    b.dataset.view = key
    views.append(b)
  }
  for (const label of Object.keys(filters)) {
    const b = button('filter-tab', label, () => { filter = label; change() })
    b.dataset.filter = label
    tabs.append(b)
  }
  search.addEventListener('input', change)
  search.addEventListener('keydown', e => {
    if (e.isComposing || e.keyCode === 229) return
    if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      if (search.value) { search.value = ''; change() }
      else search.blur()
    } else if (e.key === 'ArrowDown' || e.key === 'Enter') {
      const first = stage.querySelector('article')
      if (!first) return
      e.preventDefault()
      first.focus()
      if (e.key === 'Enter') {
        const card = [...cards.values()].find(c => c.el === first)
        if (card) toggle(card, null, true)
      }
    }
  })
  clear.addEventListener('click', e => {
    e.preventDefault()
    search.value = ''
    change()
    focusSearch()
  })
  document.addEventListener('pointerdown', e => {
    if (!active || dialog || active.detail.contains(e.target) || active.card.el.contains(e.target)) return
    if (e.target.closest('[role="separator"]') || root.contains(e.target) && e.target.closest('.origin-link')) return
    if (view === 'capsules') close(false, !e.target.closest('article'))
  }, true)
  document.addEventListener('keydown', e => {
    if (e.key !== 'Escape' || e.isComposing || e.keyCode === 229 || !active || dialog) return
    if (view === 'ledger' && !root.contains(e.target)) return
    e.preventDefault()
    e.stopPropagation()
    close(true)
  }, true)
  window.addEventListener('blur', flush)
  window.addEventListener('pagehide', flush)
  window.addEventListener('focus', () => {
    const today = new Date().toDateString()
    if (today !== day) { day = today; reconcileList() }
  })
  change()
  return { update, focusSearch, close: () => close(), flush, getFilteredQuotes }
}
