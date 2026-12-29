import React, { useState, useEffect, useLayoutEffect, useMemo, useRef } from 'react'
import { IconNotePen } from './AppIcon.jsx'
import { desk as d } from './services/desk.js'
import { noe } from './hearth.js'
import { used } from './editor.js'
import { M, animateEnter, animateExit, cancelAnim } from './motion.js'
import { fileManagerName } from './platform.js'
import { buildLocalPreviewUrl } from './ArtifactPane.jsx'
import {
  formatCorpusTime,
  formatCorpusDateGroup,
  formatCorpusOriginFull,
  canJumpCorpusOrigin,
  splitHighlightSegments,
  getCorpusTags,
  normalizeCorpusTags,
  getCorpusMediaType,
  corpusFileExtBadge,
  formatDuration,
} from './corpus-utils.js'

function formatFileBytes(bytes) {
  if (!bytes) return ''
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

export function HighlightText({ value, term, context = false }) {
  const segs = splitHighlightSegments(value, term, context)
  return segs.map((s, i) =>
    s.match
      ? <mark key={i} className={context ? 'highlight-in-context' : undefined}>{s.text}</mark>
      : <React.Fragment key={i}>{s.text}</React.Fragment>
  )
}

export function OriginNode({ q, term, withDot = true, onOpen }) {
  const canJump = canJumpCorpusOrigin(q, d.native)
  const title = formatCorpusOriginFull(q)
  const inner = (
    <>
      {withDot && <span className="source-dot" data-type={q.sourceType || 'screen'} />}
      <span className="origin-link-label"><HighlightText value={title} term={term} /></span>
      {canJump && <span className="origin-arrow">↗</span>}
    </>
  )
  if (canJump) {
    return (
      <button
        type="button"
        className="origin-link"
        title={title + (q.originUrl ? '\n' + q.originUrl : '')}
        aria-label={'打开出处 ' + title}
        onClick={e => { e.stopPropagation(); onOpen?.(q) }}
      >
        {inner}
      </button>
    )
  }
  return (
    <span className="origin-link" title={title + (q.originUrl ? '\n' + q.originUrl : '')}>
      {inner}
    </span>
  )
}

export function CorpusEditDialog({ item, deleting, onClose, onConfirm }) {
  const dialogRef = useRef(null)
  const inputRef = useRef(null)
  const [form, setForm] = useState({
    text: item.text || '',
    source: item.source || '',
    originTitle: item.originTitle || '',
    originUrl: item.originUrl || '',
    context: item.context || '',
    tagsInput: getCorpusTags(item).join(', '),
  })
  const [warning, setWarning] = useState('')
  const [busy, setBusy] = useState(false)

  useLayoutEffect(() => {
    const dlg = dialogRef.current
    if (!dlg) return
    dlg.showModal()
    animateEnter(dlg, { opacity: [0, 1], scale: [0.96, 1], y: [8, 0] }, {
      type: M?.spring || 'spring',
      bounce: 0.08,
      visualDuration: 0.18,
    })
    if (!deleting) requestAnimationFrame(() => inputRef.current?.focus())
    return () => { if (dlg.open) dlg.close() }
  }, [])

  const closeWithMotion = async () => {
    if (busy) return
    const dlg = dialogRef.current
    if (dlg) {
      await animateExit(dlg, { opacity: 0, scale: 0.97, y: 4 }, { duration: 0.11 })
      cancelAnim(dlg)
      dlg.style.opacity = ''
      dlg.style.transform = ''
    }
    onClose?.()
  }

  const handleSubmit = async () => {
    if (busy) return
    setWarning('')
    const changes = {}
    if (!deleting) {
      for (const k of ['text', 'source', 'originTitle', 'originUrl', 'context']) {
        changes[k] = String(form[k] || '').trim()
      }
      const hasMedia = !!(item.media?.relPath || item.media?.absPath || item.media?.externalUrl)
      if (!changes.text && !hasMedia) {
        setWarning('请保留至少一个字。')
        inputRef.current?.focus()
        return
      }
      if (changes.originUrl && changes.originUrl !== (item.originUrl || '')) {
        let u = null
        try { u = new URL(changes.originUrl) } catch {}
        if (!u || !/^https?:$/.test(u.protocol) || !u.hostname || u.username || u.password) {
          setWarning('请填写不含账号和密码的 http 或 https 链接。')
          return
        }
        changes.originUrl = u.href
      }
      const nextTags = normalizeCorpusTags(form.tagsInput)
      changes.tags = nextTags
      changes.topic = nextTags[0] || ''
    }
    setBusy(true)
    try {
      const ok = await onConfirm(changes)
      if (!ok) {
        setWarning('没有保存，请检查后重试。')
        setBusy(false)
        return
      }
      const dlg = dialogRef.current
      if (dlg) {
        await animateExit(dlg, { opacity: 0, scale: 0.97, y: 4 }, { duration: 0.11 })
        cancelAnim(dlg)
      }
      onClose?.()
    } catch (err) {
      setWarning(err?.message || String(err))
      setBusy(false)
    }
  }

  const previewText = deleting
    ? (() => { const ch = Array.from(item.text || ''); return ch.slice(0, 100).join('') + (ch.length > 100 ? '…' : '') })()
    : ''

  return (
    <dialog
      ref={dialogRef}
      className="lib-dialog"
      aria-label={deleting ? '删除这条摘录？' : '校对摘录'}
      onCancel={e => { e.preventDefault(); closeWithMotion() }}
      onKeyDown={e => {
        if (!deleting && e.key === 'Enter' && !e.nativeEvent.isComposing && (e.metaKey || e.ctrlKey)) {
          e.preventDefault()
          handleSubmit()
        }
      }}
    >
      <h3>{deleting ? '删除这条摘录？' : '校对摘录'}</h3>
      {deleting ? (
        <>
          <p>{previewText}</p>
          <p>将从原料库移除原文和备注。已插入的正文会保留。</p>
        </>
      ) : (
        <>
          <label>原文<textarea ref={inputRef} rows={3} value={form.text} onChange={e => setForm(f => ({ ...f, text: e.target.value }))} /></label>
          <label>来源<input value={form.source} onChange={e => setForm(f => ({ ...f, source: e.target.value }))} /></label>
          <label>会话或窗口标题<input value={form.originTitle} onChange={e => setForm(f => ({ ...f, originTitle: e.target.value }))} /></label>
          <label>原文链接<input value={form.originUrl} onChange={e => setForm(f => ({ ...f, originUrl: e.target.value }))} /></label>
          <label>标签（逗号或空格分隔）<input placeholder="例如：AI 产品 口播素材" value={form.tagsInput} onChange={e => setForm(f => ({ ...f, tagsInput: e.target.value }))} /></label>
          <label>语境<textarea rows={2} value={form.context} onChange={e => setForm(f => ({ ...f, context: e.target.value }))} /></label>
        </>
      )}
      <div className="lib-warning" role="alert">{warning}</div>
      <div className="popover-actions">
        <button type="button" className="mini-act" disabled={busy} onClick={closeWithMotion}>取消</button>
        <button
          type="button"
          className={'mini-act ' + (deleting ? 'danger' : 'is-primary')}
          disabled={busy}
          onClick={handleSubmit}
        >
          {deleting ? '确认删除' : '保存'}
        </button>
      </div>
    </dialog>
  )
}

export function CorpusDetailBody({
  q,
  noteValue,
  noteStatus,
  noteFailed,
  onNoteChange,
  onNoteCommit,
  onRetryNote,
  onOpenOrigin,
  onRepairContext,
  onTagsChange,
  onAskNoe,
  onInsert,
  onCopy,
  onOpenEdit,
  onExport,
  onOpenDelete,
  onOpenBacklink,
  onClose,
  autoFocusNote,
}) {
  const [tagInput, setTagInput] = useState('')
  const tags = useMemo(() => getCorpusTags(q), [q.id, q.tags, q.topic])
  const inputRef = useRef(null)
  const ctxRef = useRef(null)

  useEffect(() => { setTagInput('') }, [q.id])

  const commitAddTags = raw => {
    const added = normalizeCorpusTags(raw)
    if (!added.length) { setTagInput(''); return }
    const next = normalizeCorpusTags([...tags, ...added])
    setTagInput('')
    if (next.length !== tags.length || next.some((t, i) => t !== tags[i])) {
      onTagsChange?.(q, next)
    }
  }

  const removeTag = tag => {
    const next = tags.filter(t => t !== tag)
    onTagsChange?.(q, next)
  }
  useLayoutEffect(() => {
    const el = inputRef.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = Math.min(el.scrollHeight, 106) + 'px'
  }, [noteValue])
  useEffect(() => {
    if (autoFocusNote) inputRef.current?.focus({ preventScroll: true })
  }, [q.id, autoFocusNote])
  useEffect(() => {
    const ctx = ctxRef.current
    const match = ctx?.querySelector('.highlight-in-context')
    if (ctx && match) {
      ctx.scrollTop = match.getBoundingClientRect().top - ctx.getBoundingClientRect().top - ctx.clientHeight / 3
    }
  }, [q.id])

  const ctxText = (q.context || '').trim()
  const cleanText = (q.text || '').trim()
  const hasExtraContext = !!ctxText && ctxText !== cleanText
  const isTruncated = hasExtraContext && ctxText.includes(cleanText) && ctxText.length > cleanText.length && ctxText.length <= 420
  const [remoteBacklinks, setRemoteBacklinks] = useState([])

  useEffect(() => {
    let alive = true
    setRemoteBacklinks([])
    if (!noe.connected || !noe.space?.id || !q?.id) return
    const sid = noe.space.id
    noe.request('corpus.backlinks', { spaceId: sid, ref: q.id })
      .then(res => {
        if (!alive) return
        const rows = Array.isArray(res?.backlinks) ? res.backlinks : []
        setRemoteBacklinks(rows.map(b => ({ id: b.workId, workId: b.workId, spaceId: sid, title: b.title || '未命名稿件' })))
      })
      .catch(() => {})
    return () => { alive = false }
  }, [q.id, noe.connected, noe.space?.id])

  const backlinks = useMemo(() => {
    const localWorks = (d.db?.works || []).filter(w => !['archived', 'trash'].includes(w.status))
    const merged = new Map()
    for (const w of localWorks) {
      if (w.doc && used(w.doc).has(q.id)) {
        const key = w.hlink?.id || w.id
        merged.set(key, { id: key, workId: w.hlink?.id || '', spaceId: w.hlink?.spaceId || noe.space?.id || '', title: w.title || '未命名稿件', work: w })
      }
    }
    for (const rb of remoteBacklinks) {
      if (!merged.has(rb.workId)) merged.set(rb.workId, rb)
    }
    return [...merged.values()]
  }, [q.id, d.db?.works?.length, remoteBacklinks])

  const mediaType = getCorpusMediaType(q)
  const mediaUrl = q.media?.absPath ? buildLocalPreviewUrl(q.media.absPath) : (q.media?.externalUrl || '')
  const duration = formatDuration(q.media?.durationSec)
  const [mediaBroken, setMediaBroken] = useState(false)
  useEffect(() => { setMediaBroken(false) }, [q.id, mediaUrl])

  return (
    <>
      <div className="popover-origin-box">
        <OriginNode q={q} term="" onOpen={onOpenOrigin} />
        <time>{`${formatCorpusDateGroup(q.createdAt).replace(/ · .*$/, '')} ${formatCorpusTime(q)}`}</time>
      </div>
      {q.originUrl && <div className="popover-url-line" title={q.originUrl}>{q.originUrl}</div>}
      {mediaType === 'image' && mediaUrl && !mediaBroken && (
        <div className="nf-drawer-detail-media is-image">
          <img
            src={mediaUrl}
            alt={q.text || q.media?.fileName || '图料'}
            loading="lazy"
            onError={() => setMediaBroken(true)}
          />
          {q.media?.fileName && <span className="nf-drawer-detail-cap">{q.media.fileName}</span>}
        </div>
      )}
      {mediaType === 'video' && (
        <div className="nf-drawer-detail-media is-video">
          {q.media?.absPath && !mediaBroken ? (
            <div className="nf-drawer-video-wrap">
              <video
                src={mediaUrl}
                preload="metadata"
                controls
                onError={() => setMediaBroken(true)}
              />
              {duration && <span className="nf-cc-duration">{duration}</span>}
            </div>
          ) : (q.media?.externalUrl || q.originUrl) ? (
            <button
              type="button"
              className="nf-drawer-video-link"
              onClick={() => onOpenOrigin?.({ ...q, originUrl: q.originUrl || q.media?.externalUrl })}
            >
              <span>▶ {q.media?.fileName || '打开外部视频'}</span>
              {duration && <time>{duration}</time>}
              <span className="origin-arrow">↗</span>
            </button>
          ) : (
            <div className="nf-drawer-media-badge is-video">
              <span>▶ 视频</span>
              {duration && <time>{duration}</time>}
            </div>
          )}
        </div>
      )}
      {mediaType === 'audio' && (
        <div className="nf-drawer-detail-media is-audio">
          {mediaUrl && !mediaBroken ? (
            <div className="nf-drawer-audio-wrap">
              <div className="nf-drawer-audio-head">
                <span>♪ {q.media?.fileName || '音频原料'}</span>
                {duration && <time>{duration}</time>}
              </div>
              <audio
                src={mediaUrl}
                preload="metadata"
                controls
                onError={() => setMediaBroken(true)}
              />
            </div>
          ) : (
            <div className="nf-drawer-media-badge is-audio">
              <span>♪ {q.media?.fileName || '音频原料'}</span>
              {duration && <time>{duration}</time>}
            </div>
          )}
        </div>
      )}
      {mediaType === 'other' && (
        <div className="nf-drawer-detail-media is-other">
          <div className="nf-drawer-file-box">
            <span className="nf-file-ext-pill">{corpusFileExtBadge(q)}</span>
            <div className="nf-drawer-file-meta">
              <strong>{q.media?.fileName || q.originTitle || '本地文件'}</strong>
              {q.media?.size > 0 && <small>{formatFileBytes(q.media.size)}</small>}
            </div>
            {d.native && q.media?.absPath && (
              <div className="nf-drawer-file-acts">
                <button
                  type="button"
                  className="mini-act"
                  onClick={() => d.call('openLocalPath', { path: q.media.absPath }).catch(() => {})}
                >
                  打开
                </button>
                <button
                  type="button"
                  className="mini-act"
                  onClick={() => d.call('revealPath', { path: q.media.absPath }).catch(() => {})}
                >
                  {fileManagerName}
                </button>
              </div>
            )}
          </div>
        </div>
      )}
      {hasExtraContext && (
        <div className="popover-context-wrap">
          <div ref={ctxRef} className="popover-context">
            <HighlightText value={ctxText} term={cleanText} context />
          </div>
          {isTruncated && (
            <button
              type="button"
              className="nf-repair-btn"
              title="检测到 OCR 片段可能被截断，点击用完整上下文替换原句"
              onClick={() => onRepairContext(q, ctxText)}
            >
              补全为完整上下文
            </button>
          )}
        </div>
      )}
      <div className="nf-drawer-tags-box">
        <div className="nf-tag-pills">
          {tags.map(tag => (
            <span key={tag} className="nf-tag-pill">
              <span>#{tag}</span>
              <button
                type="button"
                aria-label={`移除标签 ${tag}`}
                onClick={e => { e.stopPropagation(); removeTag(tag) }}
              >
                ×
              </button>
            </span>
          ))}
          <input
            type="text"
            className="nf-tag-inline-input"
            maxLength={48}
            placeholder={tags.length ? '继续添加标签…' : '添加标签（回车或逗号）…'}
            value={tagInput}
            onChange={e => {
              const val = e.target.value
              if (/[,，]/.test(val)) {
                commitAddTags(val)
              } else {
                setTagInput(val)
              }
            }}
            onKeyDown={e => {
              if (e.nativeEvent.isComposing || e.keyCode === 229) return
              if (e.key === 'Enter') {
                e.preventDefault()
                if (tagInput.trim()) commitAddTags(tagInput)
              } else if (e.key === 'Backspace' && !tagInput && tags.length) {
                removeTag(tags[tags.length - 1])
              }
            }}
            onBlur={() => {
              if (tagInput.trim()) commitAddTags(tagInput)
            }}
          />
        </div>
      </div>
      {backlinks.length > 0 && (
        <div className="popover-backlinks">
          <span className="bl-label">被 {backlinks.length} 篇引用</span>
          {backlinks.slice(0, 4).map(bl => (
            <button key={bl.id} type="button" className="bl-chip" title="跳转到稿件" onClick={() => onOpenBacklink(bl)}>
              {bl.title}
            </button>
          ))}
        </div>
      )}
      <label className="note-editor-box">
        <span className="nf-note-ico"><IconNotePen size={13} /></span>
        <textarea
          ref={inputRef}
          rows={1}
          aria-label="备注"
          placeholder="添加备注或稿件用途…"
          value={noteValue}
          onChange={e => onNoteChange(q.id, e.target.value, e.nativeEvent?.isComposing)}
          onCompositionEnd={e => onNoteChange(q.id, e.currentTarget.value, false)}
          onBlur={() => onNoteCommit(q.id)}
          onKeyDown={e => {
            if (e.nativeEvent.isComposing || e.keyCode === 229) return
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault()
              if (e.metaKey || e.ctrlKey) onInsert(q)
              else onClose(true)
            }
          }}
        />
      </label>
      <div className="popover-actions">
        <button type="button" className="mini-act is-accent" onClick={() => onAskNoe(q)}>问 Noe</button>
        <button type="button" className="mini-act" onClick={() => onInsert(q)}>+ 插入正文</button>
        <button type="button" className="mini-act" onClick={() => onCopy(q.text)}>复制</button>
        {!!noteValue.trim() && (
          <button type="button" className="mini-act" onClick={() => onCopy(`${q.text}\n\n备注　${noteValue}`)}>连同备注复制</button>
        )}
      </div>
      <div className="lib-extra">
        <button type="button" title="校对原文、来源和语境" onClick={() => onOpenEdit(q)}>校对</button>
        <button type="button" title="单条导出 Markdown" onClick={() => onExport(q)}>导出</button>
        <button type="button" className="lib-delete" onClick={() => onOpenDelete(q)}>删除</button>
        <span className={'lib-status' + (noteFailed ? ' error' : '')} role="status">{noteStatus}</span>
        {noteFailed && <button type="button" className="retry-note" onClick={() => onRetryNote(q.id)}>重试</button>}
      </div>
    </>
  )
}
