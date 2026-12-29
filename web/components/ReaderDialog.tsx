import React, { useEffect, useMemo, useRef, useState } from 'react'
import * as Dialog from '@radix-ui/react-dialog'
import {
  BookOpen, ChevronLeft, ChevronRight, Film,
  Image as ImageIcon, PanelRight, PenLine, X
} from 'lucide-react'
import { buildLocalPreviewUrl } from '../ArtifactPane.jsx'
import { workCategoryLabel, workCategoryOf } from '../corpus-utils.js'

export type Reading =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; title: string; html: string; count: number }

interface Props {
  title: string
  collection: string
  folder?: string
  kind?: string
  spacePath?: string
  reading: Reading
  attachments?: string[]
  focusedAttachment?: string
  sidebar?: React.ReactNode
  onClose: () => void
  onRetry: () => void
  onRevise: (title: string) => Promise<void>
}

const VIDEO_EXT_RE = /\.(mp4|mov|webm|m4v)(\?|$)/i
const IMAGE_EXT_RE = /\.(png|jpe?g|webp|gif|svg|avif|bmp)(\?|$)/i

function toPreviewUrl(rawPath: string, spacePath = ''): string {
  const clean = String(rawPath || '').trim()
  if (!clean) return ''
  if (/^(nf-local|https?|data|blob):/i.test(clean)) return clean
  const isAbs = clean.startsWith('/') || /^[a-zA-Z]:[\\/]/.test(clean)
  const fullPath = (!isAbs && spacePath)
    ? `${spacePath.replace(/[\\/]+$/, '')}/${clean.replace(/^[\\/]+/, '')}`
    : clean
  return buildLocalPreviewUrl(fullPath)
}

function baseNameOf(rawPath: string): string {
  return String(rawPath || '').split(/[\\/]/).filter(Boolean).pop() || '预览媒体'
}

interface MediaStageProps {
  attachments: string[]
  spacePath?: string
  focusedAttachment?: string
}

function DeliverableMediaStage({ attachments, spacePath = '', focusedAttachment }: MediaStageProps) {
  const videos = useMemo(
    () => attachments.filter(p => VIDEO_EXT_RE.test(String(p || ''))),
    [attachments]
  )
  const images = useMemo(
    () => attachments.filter(p => IMAGE_EXT_RE.test(String(p || ''))),
    [attachments]
  )

  const [stageMode, setStageMode] = useState<'video' | 'image'>(() => (videos.length > 0 ? 'video' : 'image'))
  const [videoIdx, setVideoIdx] = useState(0)
  const [imageIdx, setImageIdx] = useState(0)

  useEffect(() => {
    if (videos.length > 0 && images.length === 0) setStageMode('video')
    else if (images.length > 0 && videos.length === 0) setStageMode('image')
    else if (videos.length > 0 && stageMode !== 'video' && stageMode !== 'image') setStageMode('video')
  }, [videos.length, images.length, stageMode])

  useEffect(() => {
    if (videoIdx >= videos.length) setVideoIdx(Math.max(0, videos.length - 1))
  }, [videos.length, videoIdx])

  useEffect(() => {
    if (imageIdx >= images.length) setImageIdx(Math.max(0, images.length - 1))
  }, [images.length, imageIdx])

  useEffect(() => {
    if (!focusedAttachment) return
    const vPos = videos.indexOf(focusedAttachment)
    if (vPos >= 0) {
      setStageMode('video')
      setVideoIdx(vPos)
      return
    }
    const iPos = images.indexOf(focusedAttachment)
    if (iPos >= 0) {
      setStageMode('image')
      setImageIdx(iPos)
    }
  }, [focusedAttachment, videos, images])

  if (videos.length === 0 && images.length === 0) return null

  const activeMode = stageMode === 'video' && videos.length > 0
    ? 'video'
    : (images.length > 0 ? 'image' : 'video')

  const safeVideoIdx = Math.min(videoIdx, Math.max(0, videos.length - 1))
  const safeImageIdx = Math.min(imageIdx, Math.max(0, images.length - 1))
  const activeVideoPath = videos[safeVideoIdx] || ''
  const activeVideoUrl = activeVideoPath ? toPreviewUrl(activeVideoPath, spacePath) : ''
  const posterUrl = images[0] ? toPreviewUrl(images[0], spacePath) : undefined
  const activeImagePath = images[safeImageIdx] || ''
  const activeImageUrl = activeImagePath ? toPreviewUrl(activeImagePath, spacePath) : ''

  return (
    <div className="nf-reader-media" aria-label="成片与配图预览">
      {videos.length > 0 && images.length > 0 && (
        <div className="nf-reader-media-tabs" role="tablist" aria-label="切换成片或配图">
          <button
            type="button"
            role="tab"
            aria-selected={activeMode === 'video'}
            className={'nf-reader-media-tab' + (activeMode === 'video' ? ' is-active' : '')}
            onClick={() => setStageMode('video')}
          >
            <Film size={12.5} aria-hidden />
            <span>成片视频{videos.length > 1 ? ` (${videos.length})` : ''}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeMode === 'image'}
            className={'nf-reader-media-tab' + (activeMode === 'image' ? ' is-active' : '')}
            onClick={() => setStageMode('image')}
          >
            <ImageIcon size={12.5} aria-hidden />
            <span>封面与配图 ({images.length})</span>
          </button>
        </div>
      )}

      {activeMode === 'video' && activeVideoUrl && (
        <div className="nf-reader-video-wrap">
          <video
            key={activeVideoUrl}
            className="nf-reader-video"
            src={activeVideoUrl}
            poster={posterUrl}
            controls
            playsInline
            preload="metadata"
          />
          {videos.length > 1 && (
            <div className="nf-reader-video-strip" role="group" aria-label="切换视频文件">
              {videos.map((vp, idx) => (
                <button
                  key={vp}
                  type="button"
                  className={'nf-reader-video-pill' + (idx === safeVideoIdx ? ' is-active' : '')}
                  onClick={() => setVideoIdx(idx)}
                  title={vp}
                >
                  <Film size={11.5} aria-hidden />
                  <span>{baseNameOf(vp)}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {activeMode === 'image' && activeImageUrl && (
        <div className="nf-reader-carousel">
          <div className="nf-reader-carousel-stage">
            <img
              key={activeImageUrl}
              src={activeImageUrl}
              alt={baseNameOf(activeImagePath)}
              className="nf-reader-carousel-img"
            />
            {images.length > 1 && (
              <>
                <button
                  type="button"
                  className="nf-reader-carousel-nav is-prev"
                  aria-label="上一张配图"
                  onClick={() => setImageIdx(i => (i - 1 + images.length) % images.length)}
                >
                  <ChevronLeft size={17} />
                </button>
                <button
                  type="button"
                  className="nf-reader-carousel-nav is-next"
                  aria-label="下一张配图"
                  onClick={() => setImageIdx(i => (i + 1) % images.length)}
                >
                  <ChevronRight size={17} />
                </button>
                <span className="nf-reader-carousel-badge" aria-live="polite">
                  {safeImageIdx + 1} / {images.length}
                </span>
              </>
            )}
          </div>

          {images.length > 1 && (
            <div className="nf-reader-thumbs" role="tablist" aria-label="配图缩略图">
              {images.map((imgPath, idx) => {
                const thumbUrl = toPreviewUrl(imgPath, spacePath)
                return (
                  <button
                    key={imgPath}
                    type="button"
                    role="tab"
                    aria-selected={idx === safeImageIdx}
                    aria-label={`配图 ${idx + 1}: ${baseNameOf(imgPath)}`}
                    title={baseNameOf(imgPath)}
                    className={'nf-reader-thumb' + (idx === safeImageIdx ? ' is-active' : '')}
                    onClick={() => setImageIdx(idx)}
                  >
                    <img src={thumbUrl} alt="" loading="lazy" />
                  </button>
                )
              })}
            </div>
          )}
        </div>
      )}
    </div>
  )
}

export function ReaderDialog({
  title,
  collection,
  folder = '',
  kind = 'article',
  spacePath = '',
  reading,
  attachments = [],
  focusedAttachment,
  sidebar,
  onClose,
  onRetry,
  onRevise,
}: Props) {
  const opener = useRef<HTMLElement | null>(null)
  const scroll = useRef<HTMLElement>(null)
  const dismissed = useRef(false)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState('')
  const [sidebarOpen, setSidebarOpen] = useState(true)

  const hasSidebar = Boolean(sidebar)
  const showSidebar = hasSidebar && sidebarOpen
  const catKey = workCategoryOf(kind)
  const catLabel = workCategoryLabel(kind)
  const sourceLabel = folder ? `${collection} / ${folder}` : collection

  async function revise() {
    if (busy || reading.status !== 'ready') return
    setBusy(true)
    setProblem('')
    try { await onRevise(title) }
    catch (error) { setProblem(error instanceof Error ? error.message : '暂时无法修订，请重试') }
    finally { setBusy(false) }
  }

  return (
    <Dialog.Root defaultOpen onOpenChange={open => { dismissed.current = !open }}>
      <Dialog.Portal>
        <Dialog.Overlay className="nf-reader-shade" />
        <Dialog.Content
          className="nf-reader"
          data-sidebar={showSidebar ? 'open' : 'closed'}
          aria-describedby={undefined}
          data-nf-dialog-open="true"
          onOpenAutoFocus={event => {
            event.preventDefault()
            opener.current = document.activeElement as HTMLElement
            scroll.current?.focus({ preventScroll: true })
          }}
          onCloseAutoFocus={event => {
            event.preventDefault()
            if (!dismissed.current) return
            if (opener.current?.isConnected) opener.current.focus({ preventScroll: true })
            onClose()
          }}
          onEscapeKeyDown={event => { if (busy) event.preventDefault() }}
          onPointerDownOutside={event => { if (busy) event.preventDefault() }}
        >
          <header className="nf-reader-head">
            <BookOpen size={15} aria-hidden className="nf-reader-book-ico" />
            <span className="nf-reader-source" title={sourceLabel}>{sourceLabel}</span>
            <span className={`nf-reader-cat is-${catKey}`}>{catLabel}</span>
            {reading.status === 'ready' && (
              <span className="nf-reader-wordcount">{reading.count.toLocaleString('zh-CN')} 字</span>
            )}

            <div className="nf-reader-head-actions">
              <button
                className="nf-reader-edit"
                type="button"
                disabled={busy || reading.status !== 'ready'}
                onClick={revise}
              >
                <PenLine size={14} aria-hidden />
                <span>{busy ? '正在打开' : '修订'}</span>
              </button>

              {hasSidebar && (
                <button
                  type="button"
                  className={'nf-reader-panel-toggle' + (sidebarOpen ? ' is-active' : '')}
                  aria-pressed={sidebarOpen}
                  aria-label={sidebarOpen ? '收起详情侧栏' : '展开详情侧栏'}
                  title={sidebarOpen ? '收起右侧详情栏（纯享阅读）' : '展开作品详情与发布去向'}
                  onClick={() => setSidebarOpen(v => !v)}
                >
                  <PanelRight size={16} />
                </button>
              )}

              <Dialog.Close
                className="nf-reader-close"
                disabled={busy}
                aria-label="关闭预览"
                title="关闭预览 (Esc)"
              >
                <X size={17} />
              </Dialog.Close>
            </div>
          </header>

          {problem && <div className="nf-reader-alert" role="alert">{problem}</div>}

          <div className="nf-reader-body">
            <section
              ref={scroll}
              className="nf-reader-main"
              tabIndex={0}
              aria-label="作品正文预览"
              aria-busy={reading.status === 'loading'}
            >
              <article>
                {attachments.length > 0 && (
                  <DeliverableMediaStage
                    attachments={attachments}
                    spacePath={spacePath}
                    focusedAttachment={focusedAttachment}
                  />
                )}
                <Dialog.Title asChild><h1>{title}</h1></Dialog.Title>
                {reading.status === 'loading' && <p role="status">正在读取正文…</p>}
                {reading.status === 'error' && (
                  <div className="nf-reader-alert" role="alert">
                    {reading.message}
                    <button type="button" onClick={() => { scroll.current?.focus(); onRetry() }}>重新读取</button>
                  </div>
                )}
                {reading.status === 'ready' && (
                  reading.html
                    ? <div className="nf-reader-prose" dangerouslySetInnerHTML={{ __html: reading.html }} />
                    : <p role="status">{attachments.length > 0 ? '本篇作品以成片/配图为主，暂无文字正文。' : '这篇作品还没有正文。'}</p>
                )}
              </article>
            </section>

            {showSidebar && (
              <aside className="nf-reader-aside" aria-label="发布去向与作品详情">
                {sidebar}
              </aside>
            )}
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
