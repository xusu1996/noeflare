import React, { useEffect, useMemo, useState } from 'react'
// @ts-expect-error markdown-it ships without bundled declaration files
import MarkdownIt from 'markdown-it'
import { noe } from '../hearth.js'

const md = new MarkdownIt('commonmark', { html: false, linkify: true }).enable(['strikethrough', 'table'])

export interface WorkPreviewPaneProps {
  spaceId: string
  workId: string
  title?: string
  spaceName?: string
  onClose: () => void
  onCheckoutRevision: (spaceId: string, workId: string, title: string) => void
}

/**
 * Floating frosted-glass read-only preview modal for finished Works Library items.
 * Clean Xuan-paper reading sheet with vertical scrolling; bottom bar carries subtle
 * metadata (`字数` · `文件夹`) and only two actions: `返回作品` and `重新修改`.
 */
export function WorkPreviewPane({
  spaceId,
  workId,
  title = '未命名作品',
  spaceName = '',
  onClose,
  onCheckoutRevision,
}: WorkPreviewPaneProps) {
  const [doc, setDoc] = useState<any>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        onClose()
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [onClose])

  useEffect(() => {
    if (!spaceId || !workId || !noe.connected) {
      setDoc(null)
      setError('')
      return
    }
    let alive = true
    setLoading(true)
    setError('')
    noe.call('work.read', { workId }, spaceId)
      .then((res: any) => {
        if (!alive) return
        setDoc(res || null)
        setLoading(false)
      })
      .catch((err: any) => {
        if (!alive) return
        setDoc(null)
        setError(err?.message || '无法读取该作品内容')
        setLoading(false)
      })
    return () => { alive = false }
  }, [spaceId, workId])

  const displayTitle = doc?.title || title || '未命名作品'
  const resolvedSpaceName = spaceName || noe.spaces?.find((s: any) => s.id === spaceId)?.name || '作品库'
  const rawBody = String(doc?.body || '')
  const cleanBody = useMemo(
    () => rawBody
      .replace(/\r\n/g, '\n')
      .replace(/^\s*#\s+[^\n]+(?:\n+|$)/, '')
      .replace(/\s*\[@q-[a-f0-9]{4,32}\]/gi, '')
      .trim(),
    [rawBody]
  )
  const html = useMemo(() => (cleanBody ? md.render(cleanBody) : ''), [cleanBody])
  const charCount = useMemo(() => Array.from(cleanBody.replace(/\s+/g, '')).length, [cleanBody])

  return (
    <div
      className="nf-preview-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={displayTitle}
      data-nf-dialog-open="true"
      onMouseDown={e => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div className="nf-preview-modal">
        <div className="nf-preview-scroll">
          <article className="nf-preview-article">
            <h1>{displayTitle}</h1>
            {loading && <p className="nf-preview-state">正在读取成品…</p>}
            {!loading && error && <p className="nf-preview-state is-error">{error}</p>}
            {!loading && !error && html && (
              <div className="nf-preview-body" dangerouslySetInnerHTML={{ __html: html }} />
            )}
            {!loading && !error && !html && (
              <p className="nf-preview-state">这篇成品目前没有正文内容。</p>
            )}
          </article>
        </div>

        <footer className="nf-preview-foot">
          <div className="nf-preview-meta">
            <span>{charCount > 0 ? `${charCount} 字` : '0 字'}</span>
            <span>·</span>
            <span>{resolvedSpaceName}</span>
          </div>
          <div className="nf-preview-actions">
            <button type="button" className="nf-preview-back" onClick={onClose}>
              返回作品
            </button>
            <button
              type="button"
              className="nf-preview-revise-btn"
              disabled={!spaceId || !workId}
              onClick={() => onCheckoutRevision(spaceId, workId, displayTitle)}
            >
              重新修改
            </button>
          </div>
        </footer>
      </div>
    </div>
  )
}
