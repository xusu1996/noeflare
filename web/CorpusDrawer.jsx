import React, { useState, useEffect, useLayoutEffect, useMemo, useRef, useCallback } from 'react'
import { Search } from 'lucide-react'
import { desk as d } from './services/desk.js'
import { noe } from './hearth.js'
import { fmtShortcut } from './platform.js'
import { toast } from './ui.js'
import { useWorkbenchSelector } from './workbench/store.js'
import { M, animateEnter } from './motion.js'
import { buildLocalPreviewUrl } from './ArtifactPane.jsx'
import {
  CORPUS_FILTERS,
  CORPUS_FIELDS,
  formatCorpusDateGroup,
  getCorpusTags,
  normalizeCorpusTags,
  getCorpusMediaType,
  corpusMediaLabel,
  corpusFileExtBadge,
  formatDuration,
} from './corpus-utils.js'
import { HighlightText, OriginNode, CorpusEditDialog, CorpusDetailBody } from './CorpusDrawerDetail.jsx'

const EMPTY_SET = new Set()

const fieldEquals = (key, a, b) => {
  if (key === 'tags') {
    const ta = normalizeCorpusTags(a)
    const tb = normalizeCorpusTags(b)
    return ta.length === tb.length && ta.every((v, i) => v === tb[i])
  }
  if (key === 'media') {
    const ma = a || null
    const mb = b || null
    if (!ma && !mb) return true
    if (!ma || !mb) return false
    return ma.relPath === mb.relPath &&
      ma.externalUrl === mb.externalUrl &&
      ma.fileName === mb.fileName &&
      ma.mime === mb.mime &&
      ma.size === mb.size &&
      ma.durationSec === mb.durationSec
  }
  return a === b
}

function DrawerMediaThumb({ q }) {
  const mediaType = getCorpusMediaType(q)
  const [imgErr, setImgErr] = useState(false)
  const mediaUrl = q.media?.absPath ? buildLocalPreviewUrl(q.media.absPath) : (q.media?.externalUrl || '')
  useEffect(() => { setImgErr(false) }, [mediaUrl])
  if (mediaType === 'text') return null
  const duration = formatDuration(q.media?.durationSec)

  if (mediaType === 'image' && mediaUrl && !imgErr) {
    return (
      <div className="nf-drawer-thumb is-image">
        <img src={mediaUrl} alt={q.text || q.media?.fileName || '图料'} loading="lazy" onError={() => setImgErr(true)} />
      </div>
    )
  }

  const badgeLabel = mediaType === 'video'
    ? '▶ 视频'
    : mediaType === 'audio'
      ? '♪ 音频'
      : mediaType === 'other'
        ? corpusFileExtBadge(q)
        : '图料'

  return (
    <div className={'nf-drawer-media-badge is-' + mediaType}>
      <span>{badgeLabel}</span>
      {duration && <time>{duration}</time>}
    </div>
  )
}

export function CorpusDrawer() {
  const corpus = useWorkbenchSelector(() => d.corpus)
  const usedIds = useWorkbenchSelector(() => d.usedIds || EMPTY_SET)
  const [, bumpNotes] = useState(0)

  const [filter, setFilter] = useState('全部')
  const [rawSearch, setRawSearch] = useState('')
  const [activeId, setActiveId] = useState(null)
  const [focusNote, setFocusNote] = useState(false)
  const [activeOffsetY, setActiveOffsetY] = useState(0)
  const [editState, setEditState] = useState(null) // { q, deleting }
  const [dayTick, setDayTick] = useState(() => new Date().toDateString())

  const frameRef = useRef(null)
  const stageRef = useRef(null)
  const searchRef = useRef(null)
  const ghostRef = useRef(null)
  const popoverRef = useRef(null)
  const cardRefs = useRef(new Map())
  const notesRef = useRef(new Map())
  const noteMetaRef = useRef(new Map()) // id -> { status, failed }
  const draggingRef = useRef(false)
  const highlightedRef = useRef(null)
  const term = rawSearch.trim()

  const currentItem = useCallback(q => {
    if (!q) return q
    const pending = notesRef.current.get(q.id)
    return pending ? { ...q, note: pending.value } : q
  }, [])

  const saveNote = useCallback(id => {
    const pending = notesRef.current.get(id)
    if (!pending) return Promise.resolve(true)
    clearTimeout(pending.timer)
    if (pending.saving) return pending.saving
    pending.saving = (async () => {
      while (notesRef.current.has(id)) {
        const base = d.corpus.find(x => x.id === id)
        if (!base) { notesRef.current.delete(id); return true }
        const val = notesRef.current.get(id)?.value ?? ''
        const item = { ...base, note: val }
        let ok = false
        try { ok = await d.updateCorpusItem(item) } catch {}
        if (!ok) {
          noteMetaRef.current.set(id, { status: '未保存', failed: true })
          bumpNotes(n => n + 1)
          toast('备注尚未保存，已保留本次输入，请重试。')
          return false
        }
        if (notesRef.current.get(id)?.value === val) {
          notesRef.current.delete(id)
          noteMetaRef.current.set(id, { status: '已保存', failed: false })
          bumpNotes(n => n + 1)
        }
      }
      return true
    })().finally(() => {
      if (notesRef.current.has(id)) notesRef.current.get(id).saving = null
    })
    return pending.saving
  }, [])

  const flushNotes = useCallback(() => {
    return Promise.all([...notesRef.current.keys()].map(saveNote)).then(res => res.every(Boolean))
  }, [saveNote])

  const handleNoteChange = useCallback((id, value, composing) => {
    const pending = notesRef.current.get(id) || {}
    pending.value = value
    notesRef.current.set(id, pending)
    noteMetaRef.current.set(id, { status: '保存中', failed: false })
    clearTimeout(pending.timer)
    if (!composing) pending.timer = setTimeout(() => saveNote(id), 320)
    bumpNotes(n => n + 1)
  }, [saveNote])

  const closeDetail = useCallback((refocus = false) => {
    const prevId = activeId
    setActiveId(null)
    setFocusNote(false)
    if (prevId) {
      saveNote(prevId)
      if (refocus) cardRefs.current.get(prevId)?.focus({ preventScroll: true })
    }
  }, [activeId, saveNote])

  useEffect(() => {
    const api = {
      flush: flushNotes,
      focusSearch: () => {
        if (editState) return
        setActiveId(null)
        searchRef.current?.focus()
        searchRef.current?.select()
      },
      close: () => closeDetail(false),
    }
    d.corpusDrawerApi = api
    return () => { if (d.corpusDrawerApi === api) d.corpusDrawerApi = null }
  }, [flushNotes, closeDetail, editState])

  useEffect(() => {
    const onBlur = () => flushNotes()
    const onFocus = () => {
      const today = new Date().toDateString()
      if (today !== dayTick) setDayTick(today)
    }
    const onPointerDown = e => {
      if (!activeId || editState) return
      const pop = popoverRef.current
      const card = cardRefs.current.get(activeId)
      if (pop?.contains(e.target) || card?.contains(e.target)) return
      if (e.target.closest?.('[role="separator"]') || (frameRef.current?.contains(e.target) && e.target.closest?.('.origin-link'))) return
      closeDetail(false)
    }
    const onKey = e => {
      if (e.key !== 'Escape' || e.isComposing || e.keyCode === 229 || !activeId || editState) return
      e.preventDefault()
      e.stopPropagation()
      closeDetail(true)
    }
    window.addEventListener('blur', onBlur)
    window.addEventListener('pagehide', onBlur)
    window.addEventListener('focus', onFocus)
    document.addEventListener('pointerdown', onPointerDown, true)
    document.addEventListener('keydown', onKey, true)
    return () => {
      window.removeEventListener('blur', onBlur)
      window.removeEventListener('pagehide', onBlur)
      window.removeEventListener('focus', onFocus)
      document.removeEventListener('pointerdown', onPointerDown, true)
      document.removeEventListener('keydown', onKey, true)
    }
  }, [activeId, editState, closeDetail, flushNotes, dayTick])

  const filtered = useMemo(() => {
    const key = term.toLowerCase()
    const fn = CORPUS_FILTERS[filter] || CORPUS_FILTERS['全部']
    const list = corpus.map(currentItem).filter(q => {
      if (q.id === activeId) return true
      if (!fn(q)) return false
      return !key || [
        q.text, q.note, q.source, q.context, q.originTitle, q.originApp, q.originUrl,
        getCorpusTags(q).join(' '),
        q.media?.fileName, q.media?.externalUrl,
      ].some(v => v?.toLowerCase().includes(key))
    })
    return list.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))
  }, [corpus, term, filter, activeId, currentItem, dayTick])

  const groups = useMemo(() => {
    const map = new Map()
    for (const q of filtered) {
      const label = formatCorpusDateGroup(q.createdAt)
      if (!map.has(label)) map.set(label, [])
      map.get(label).push(q)
    }
    return [...map.entries()]
  }, [filtered])

  const activeItem = activeId ? filtered.find(x => x.id === activeId) || null : null

  const positionPopover = useCallback(() => {
    if (!activeId) return
    const frame = frameRef.current
    const stage = stageRef.current
    const card = cardRefs.current.get(activeId)
    const detail = popoverRef.current
    if (!frame || !stage || !card || !detail || !frame.clientWidth) return
    const caret = detail.querySelector('.popover-caret')
    const inner = detail.querySelector('.popover-inner')
    if (!caret || !inner) return
    const bounds = frame.getBoundingClientRect()
    const target = card.getBoundingClientRect()
    const visible = stage.getBoundingClientRect()
    if (target.bottom <= visible.top || target.top >= visible.bottom) {
      closeDetail(false)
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
    if (Math.max(above, below) < 145) {
      const y = Math.max(visible.top, Math.min(visible.bottom, target.top + activeOffsetY))
      above = y - bounds.top - 18
      below = bounds.bottom - y - 18
    }
    const ctxEl = inner.querySelector('.popover-context')
    if (ctxEl) ctxEl.style.maxHeight = ''
    const flip = below < inner.scrollHeight + 2 && above > below
    if (ctxEl) {
      const deficit = Math.max(0, inner.scrollHeight + 3 - (flip ? above : below))
      if (deficit) ctxEl.style.maxHeight = Math.max(54, ctxEl.offsetHeight - deficit) + 'px'
    }
    detail.classList.toggle('above', flip)
    inner.style.maxHeight = Math.max(44, Math.floor((flip ? above : below) - 2)) + 'px'
    const top = flip ? above + 9 - detail.offsetHeight : bounds.height - below - 9
    detail.style.top = Math.max(8, top) + 'px'
  }, [activeId, activeOffsetY, closeDetail])

  useLayoutEffect(() => {
    if (!activeItem) return
    positionPopover()
    animateEnter(popoverRef.current, { opacity: [0, 1], scale: [0.97, 1], y: [-4, 0] }, {
      type: M?.spring || 'spring',
      bounce: 0.08,
      visualDuration: 0.16,
    })
  }, [activeItem?.id])

  useEffect(() => {
    if (!activeItem) return
    const frame = frameRef.current
    const stage = stageRef.current
    const ro = frame ? new ResizeObserver(positionPopover) : null
    if (ro && frame) ro.observe(frame)
    stage?.addEventListener('scroll', positionPopover, { passive: true })
    return () => {
      ro?.disconnect()
      stage?.removeEventListener('scroll', positionPopover)
    }
  }, [activeItem, positionPopover])

  const showUsed = (id, mode) => {
    highlightedRef.current = mode === 'hover' ? id : null
    d.revealCitation?.(id, mode)
  }
  const clearHighlight = id => {
    if (highlightedRef.current === id) showUsed(id, 'leave')
  }

  const insertQuote = q => {
    if (!q) return
    closeDetail(false)
    d.insertCorpus?.(q)
  }

  const handleCardPointerDown = (e, q) => {
    const cardEl = e.currentTarget
    cardEl.draggable = true
    if (e.button !== 0 || !e.isPrimary || e.target.closest?.('button,a,input,textarea') || e.altKey || e.pointerType === 'touch' || !d.locateCorpusDrop) return
    const pid = e.pointerId
    const source = e.target
    const value = currentItem(q)
    // Prevent native HTML5 dragstart from hijacking pointer tracking and snapping the card back!
    cardEl.draggable = false
    let pill = null, frameId = 0, last = null, done = false
    const step = () => {
      if (done || !last) return
      d.locateCorpusDrop(last, false)
      const canvasEl = document.getElementById('canvas')
      if (!canvasEl) return
      const bounds = canvasEl.getBoundingClientRect()
      if (
        last.clientX >= bounds.left && last.clientX <= bounds.right &&
        last.clientY >= bounds.top && last.clientY <= bounds.bottom &&
        (last.clientY < bounds.top + 38 || last.clientY > bounds.bottom - 42)
      ) {
        frameId = requestAnimationFrame(step)
      }
    }
    const onMove = ev => {
      if (done || ev.pointerId !== pid) return
      if (!pill) {
        if (Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) < 4) return
        draggingRef.current = true
        if (activeId !== q.id) setActiveId(null)
        d.onCorpusDrag?.(value)
        cardEl.classList.add('nf-carry')
        document.body.classList.add('nf-carrying')
        const ghost = ghostRef.current
        if (ghost) {
          pill = ghost.cloneNode(false)
          const chars = Array.from(value.text || '')
          pill.textContent = chars.slice(0, 16).join('') + (chars.length > 16 ? '…' : '')
          document.body.append(pill)
        }
      }
      ev.preventDefault()
      if (pill) {
        pill.style.left = Math.max(6, Math.min(innerWidth - pill.offsetWidth - 6, ev.clientX - 12)) + 'px'
        pill.style.top = Math.max(4, ev.clientY - pill.offsetHeight - 11) + 'px'
      }
      last = ev
      cancelAnimationFrame(frameId)
      step()
    }
    const finish = ev => {
      if (done || (ev.pointerId != null && ev.pointerId !== pid)) return
      done = true
      cancelAnimationFrame(frameId)
      window.removeEventListener('pointermove', onMove, true)
      window.removeEventListener('pointerup', finish, true)
      window.removeEventListener('pointercancel', finish, true)
      source.removeEventListener('lostpointercapture', finish)
      window.removeEventListener('blur', finish)
      window.removeEventListener('keydown', onEsc, true)
      try { if (source.hasPointerCapture?.(pid)) source.releasePointerCapture(pid) } catch {}
      cardEl.draggable = true
      const up = ev.type === 'pointerup'
      const tap = up && Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) < 4
      if (!tap) {
        cardEl.dataset.ignoreClick = '1'
        setTimeout(() => { delete cardEl.dataset.ignoreClick }, 250)
      }
      if (!pill && (tap || !up)) return
      pill?.remove()
      cardEl.classList.remove('nf-carry')
      document.body.classList.remove('nf-carrying')
      try {
        if (!tap && up) {
          setActiveId(null)
          if (!pill) { draggingRef.current = true; d.onCorpusDrag?.(value) }
          d.locateCorpusDrop(ev, true)
        }
      } finally {
        draggingRef.current = false
        d.onCorpusDrag?.(null)
      }
    }
    const onEsc = ev => { if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); finish(ev) } }
    try { source.setPointerCapture?.(pid) } catch {}
    window.addEventListener('pointermove', onMove, true)
    window.addEventListener('pointerup', finish, true)
    window.addEventListener('pointercancel', finish, true)
    source.addEventListener('lostpointercapture', finish)
    window.addEventListener('blur', finish)
    window.addEventListener('keydown', onEsc, true)
  }

  const toggleCard = (q, clientY, wantFocusNote = false) => {
    if (activeId === q.id) {
      closeDetail(false)
      return
    }
    if (activeId) saveNote(activeId)
    const el = cardRefs.current.get(q.id)
    const rect = el?.getBoundingClientRect()
    setActiveOffsetY(clientY == null || !rect ? (rect?.height || 40) / 2 : clientY - rect.top)
    setFocusNote(wantFocusNote)
    setActiveId(q.id)
  }

  const detailPropsFor = q => {
    const meta = noteMetaRef.current.get(q.id) || { status: '', failed: false }
    const noteVal = notesRef.current.has(q.id) ? notesRef.current.get(q.id).value : (q.note || '')
    return {
      q,
      noteValue: noteVal,
      noteStatus: meta.status,
      noteFailed: meta.failed,
      onNoteChange: handleNoteChange,
      onNoteCommit: id => saveNote(id),
      onRetryNote: id => saveNote(id),
      onOpenOrigin: item => d.origin?.(currentItem(item)),
      onRepairContext: async (item, ctxText) => {
        const ok = await d.updateCorpusItem({ ...currentItem(item), text: ctxText })
        if (ok) { toast('已补全完整原文'); closeDetail(false) }
      },
      onTagsChange: async (item, nextTags) => {
        const cleanTags = normalizeCorpusTags(nextTags)
        const ok = await d.updateCorpusItem({ ...currentItem(item), tags: cleanTags, topic: cleanTags[0] || '' })
        if (ok) toast(cleanTags.length ? `已更新标签（${cleanTags.length} 个）` : '已清除标签')
      },
      onAskNoe: item => { closeDetail(false); d.toChat?.(currentItem(item)) },
      onInsert: insertQuote,
      onCopy: txt => d.copy?.(txt),
      onOpenEdit: item => setEditState({ q: currentItem(item), deleting: false }),
      onOpenDelete: item => setEditState({ q: currentItem(item), deleting: true }),
      onExport: async item => { if (await saveNote(item.id)) d.exportCorpus?.([currentItem(item)]) },
      onOpenBacklink: bl => {
        closeDetail(false)
        if (bl?.work) d.openWork(bl.work)
        else if (bl?.workId && noe.connected) noe.openWork(bl.workId, bl.spaceId || noe.space?.id).catch(() => {})
      },
      onClose: closeDetail,
      autoFocusNote: focusNote,
    }
  }

  useEffect(() => {
    const syncFromKernel = () => {
      if (!noe.connected) return
      noe.request('corpus.list', { limit: 1000 })
        .then(res => {
          if (Array.isArray(res?.items)) window.noeflareApp?.corpus?.(res.items)
        })
        .catch(() => {})
    }
    window.addEventListener('corpus-loaded', syncFromKernel)
    return () => window.removeEventListener('corpus-loaded', syncFromKernel)
  }, [])

  return (
    <div className="nf-corpus-pane" style={{ width: '100%', height: '100%' }} aria-label="原料库">
      <div ref={frameRef} className="lib-frame">
      <div className="lib-controls">
        <div className="lib-row-1">
          <label className="search-box">
            <Search size={13} strokeWidth={1.65} />
            <input
              ref={searchRef}
              id="search-input"
              type="text"
              placeholder="搜索原料原文、文件名、备注或来源…"
              aria-label="搜索原料库"
              autoComplete="off"
              spellCheck={false}
              value={rawSearch}
              onChange={e => { setRawSearch(e.target.value); if (stageRef.current) stageRef.current.scrollTop = 0 }}
              onKeyDown={e => {
                if (e.nativeEvent.isComposing || e.keyCode === 229) return
                if (e.key === 'Escape') {
                  e.preventDefault(); e.stopPropagation()
                  if (rawSearch) setRawSearch('')
                  else e.currentTarget.blur()
                } else if (e.key === 'ArrowDown' || e.key === 'Enter') {
                  const first = stageRef.current?.querySelector('article')
                  if (!first) return
                  e.preventDefault()
                  first.focus()
                  if (e.key === 'Enter') {
                    const hit = filtered.find(x => x.id === first.dataset.id)
                    if (hit) toggleCard(hit, null, true)
                  }
                }
              }}
            />
            <button
              type="button"
              className="lib-clear"
              title="清除搜索"
              aria-label="清除搜索"
              hidden={!rawSearch}
              onClick={e => { e.preventDefault(); setRawSearch(''); searchRef.current?.focus() }}
            >
              ×
            </button>
          </label>
        </div>
        <div className="filter-row">
          <div className="filter-tabs" role="group" aria-label="筛选">
            {Object.keys(CORPUS_FILTERS).map(label => {
              const hidden = label !== '全部' && label !== filter && corpus.length > 0 && !corpus.some(CORPUS_FILTERS[label])
              return (
                <button
                  key={label}
                  type="button"
                  className="filter-tab"
                  aria-pressed={filter === label}
                  hidden={hidden}
                  onClick={() => { closeDetail(false); setFilter(label); if (stageRef.current) stageRef.current.scrollTop = 0 }}
                >
                  {label}
                </button>
              )
            })}
          </div>
          <span className="lib-count" role="status">{filtered.length} 条</span>
        </div>
      </div>

      <div ref={stageRef} className="lib-stage" aria-label="原料列表">
        {groups.length > 0 ? groups.map(([dateLabel, items]) => (
          <section key={dateLabel} className="lib-day">
            <h3 className="group-date">{dateLabel}</h3>
            <div className="capsule-flow nf-drawer-list">
              {items.map(q => {
                const isUsed = usedIds.has(q.id)
                const isActive = activeId === q.id
                const tags = getCorpusTags(q)
                return (
                  <article
                    key={q.id}
                    ref={el => { if (el) cardRefs.current.set(q.id, el); else cardRefs.current.delete(q.id) }}
                    className={'capsule-item nf-drawer-card' + (isActive ? ' is-active' : '')}
                    tabIndex={0}
                    draggable
                    data-id={q.id}
                    aria-expanded={isActive}
                    aria-label={q.text}
                    onClick={e => {
                      if (e.currentTarget.dataset.ignoreClick) { delete e.currentTarget.dataset.ignoreClick; e.preventDefault(); return }
                      if (e.target.closest?.('button')) return
                      toggleCard(q, e.clientY, false)
                    }}
                    onKeyDown={e => {
                      if (e.target !== e.currentTarget || e.nativeEvent.isComposing) return
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault()
                        if (e.metaKey || e.ctrlKey) insertQuote(q)
                        else toggleCard(q, null, true)
                      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'c') {
                        e.preventDefault(); d.copy?.(q.text)
                      } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                        e.preventDefault()
                        const list = [...(stageRef.current?.querySelectorAll('article') || [])]
                        list[list.indexOf(e.currentTarget) + (e.key === 'ArrowDown' ? 1 : -1)]?.focus()
                      }
                    }}
                    onPointerDown={e => handleCardPointerDown(e, q)}
                    onDragStart={e => {
                      if (!e.dataTransfer) { e.preventDefault(); return }
                      const val = currentItem(q)
                      const ghost = ghostRef.current
                      if (ghost) {
                        const letters = Array.from(val.text || '')
                        ghost.textContent = letters.slice(0, 16).join('') + (letters.length > 16 ? '…' : '')
                        e.dataTransfer.setDragImage(ghost, 12, ghost.offsetHeight + 10)
                      }
                      e.dataTransfer.effectAllowed = 'copy'
                      e.dataTransfer.setData('application/x-susie-memory-id', String(q.id))
                      e.dataTransfer.setData('application/x-noeflare-corpus-id', String(q.id))
                      e.dataTransfer.setData('application/x-noeflare-id', String(q.id))
                      e.dataTransfer.setData('text/plain', val.text || '')
                      draggingRef.current = true
                      d.onCorpusDrag?.(val)
                      setActiveId(null)
                    }}
                    onDragEnd={() => { draggingRef.current = false; d.onCorpusDrag?.(null) }}
                  >
                    <div className="capsule-top-row">
                      <div className="nf-drawer-content">
                        <DrawerMediaThumb q={q} />
                        <p className="capsule-text"><HighlightText value={q.text || q.media?.fileName || corpusMediaLabel(getCorpusMediaType(q))} term={term} /></p>
                      </div>
                      <button type="button" className="capsule-quick-add" title="追加到正文末尾" aria-label="追加到正文末尾" onClick={e => { e.stopPropagation(); insertQuote(q) }}>+</button>
                    </div>
                    <div className="capsule-origin-row">
                      <OriginNode q={q} term={term} withDot onOpen={item => d.origin?.(currentItem(item))} />
                      <div className="nf-drawer-card-meta">
                        {tags.slice(0, 2).map(tag => (
                          <span key={tag} className="nf-drawer-tag">#{tag}</span>
                        ))}
                        {tags.length > 2 && <span className="nf-drawer-tag">+{tags.length - 2}</span>}
                        <button
                          type="button"
                          className="used-badge"
                          hidden={!isUsed}
                          title="定位正文里的引用"
                          onClick={e => { e.stopPropagation(); showUsed(q.id, 'click') }}
                          onMouseEnter={() => showUsed(q.id, 'hover')}
                          onMouseLeave={() => clearHighlight(q.id)}
                          onFocus={() => showUsed(q.id, 'hover')}
                          onBlur={() => clearHighlight(q.id)}
                        >已用</button>
                      </div>
                    </div>
                  </article>
                )
              })}
            </div>
          </section>
        )) : (
          <div className="lib-empty">
            {corpus.length > 0 ? (
              <>
                <strong>没有匹配的摘录</strong>换个关键词，或清除当前筛选。
                <div>
                  <button type="button" className="mini-act" onClick={() => { setRawSearch(''); setFilter('全部') }}>查看全部</button>
                </div>
              </>
            ) : d.native ? (
              <>
                <strong>留下打动你的那句话</strong>按 {fmtShortcut('⌥⇧S')} 开始连摘。也可以打开图片，或先用示例练习。
                <div>
                  <button type="button" className="mini-act is-primary" onClick={() => d.call('practice')}>试用连摘</button>
                  <button type="button" className="mini-act" onClick={() => d.call('image')}>打开图片</button>
                </div>
              </>
            ) : (
              <>
                <strong>留下打动你的那句话</strong>导入一段文字，就能开始整理和写稿。
                <div>
                  <button type="button" className="mini-act is-primary" onClick={() => d.call('practice')}>导入文本</button>
                </div>
              </>
            )}
          </div>
        )}
      </div>

      {activeItem && (
        <div ref={popoverRef} className="anchored-popover" role="dialog" aria-label="摘录详情">
          <div className="popover-caret" />
          <div className="popover-inner">
            <CorpusDetailBody {...detailPropsFor(activeItem)} />
          </div>
        </div>
      )}

      <div ref={ghostRef} className="drag-ghost-pill" aria-hidden="true" />

      {editState && (
        <CorpusEditDialog
          item={editState.q}
          deleting={editState.deleting}
          onClose={() => setEditState(null)}
          onConfirm={async changes => {
            const orig = editState.q
            const cur = currentItem(d.corpus.find(x => x.id === orig.id))
            if (!cur) throw Error('这条摘录已移除。')
            if (CORPUS_FIELDS.some(k => !fieldEquals(k, cur[k], orig[k]))) {
              throw Error('摘录已更改，请复制需要的文字后重新打开。')
            }
            if (!await saveNote(orig.id)) throw Error('请先保存备注，再试一次。')
            const ok = editState.deleting
              ? await d.removeCorpusItem(currentItem(d.corpus.find(x => x.id === orig.id)))
              : await d.updateCorpusItem({ ...currentItem(d.corpus.find(x => x.id === orig.id)), ...changes })
            if (ok && activeId === orig.id) setActiveId(null)
            return ok
          }}
        />
      )}
      </div>
    </div>
  )
}
