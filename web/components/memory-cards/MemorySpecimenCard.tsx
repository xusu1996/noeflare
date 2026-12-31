/**
 * Modular MyMind-Inspired Specimen Card Renderer
 * (web/components/memory-cards/MemorySpecimenCard.tsx)
 *
 * Every card shares one unified, pure elevated surface (`var(--bg-overlay)`) with zero
 * mismatched gray-vs-white surfaces, zero duplicated title/first-line printing, and
 * full-bleed rounded media presentation.
 */
import React, { useMemo } from 'react'
import { Layers, MoreHorizontal, Music, Play } from 'lucide-react'
import {
  formatRelativeTime,
  inferMediaType,
  mediaDisplayName,
  resolveMemoryMediaUrl,
  stripMarkdownPreview,
  type MemoryBlock,
} from '../MemoryCardPreviewModal.tsx'
import {
  detectSpecimenVariant,
  splitDisplayTitleAndExcerpt,
} from './card-utils.ts'

export interface MemorySpecimenCardProps {
  block: MemoryBlock
  isDraggingSource: boolean
  isMergeHover: boolean
  isMergeArmed: boolean
  onPointerDown: (e: React.PointerEvent, block: MemoryBlock) => void
  onClick: (block: MemoryBlock) => void
  onContextMenu: (e: React.MouseEvent, block: MemoryBlock) => void
  onMoreClick: (e: React.MouseEvent, block: MemoryBlock) => void
  onTagClick: (tag: string) => void
}

export const MemorySpecimenCard = React.memo(function MemorySpecimenCard({
  block,
  isDraggingSource,
  isMergeHover,
  isMergeArmed,
  onPointerDown,
  onClick,
  onContextMenu,
  onMoreClick,
  onTagClick,
}: MemorySpecimenCardProps) {
  const variant = useMemo(() => detectSpecimenVariant(block), [block])
  const { displayTitle, displayBody, isQuoteNote } = useMemo(
    () => splitDisplayTitleAndExcerpt(block),
    [block]
  )

  const media = block.media || []
  const images = useMemo(() => media.filter(m => inferMediaType(m) === 'image'), [media])
  const videos = useMemo(() => media.filter(m => inferMediaType(m) === 'video'), [media])
  const audios = useMemo(() => media.filter(m => inferMediaType(m) === 'audio'), [media])

  const childList = block.children || []
  const childCount = variant === 'composite'
    ? Math.max(childList.length, block.childrenIds?.length || 0)
    : 0
  const previewChildren = childList.slice(0, 2)
  const extraChildCount = Math.max(0, childCount - previewChildren.length)

  const cardClass = [
    'nf-mem-card',
    `is-${variant}`,
    isQuoteNote ? 'is-quote-large' : '',
    isDraggingSource ? 'is-drag-source' : '',
    isMergeHover ? 'is-merge-hover' : '',
    isMergeArmed ? 'is-merge-armed' : '',
  ].filter(Boolean).join(' ')

  const isPureBleed = variant === 'media-bleed'

  return (
    <article
      data-memory-card-id={block.id}
      className={cardClass}
      tabIndex={0}
      role="button"
      aria-label={displayTitle || displayBody.slice(0, 48) || '记忆卡片'}
      onPointerDown={e => onPointerDown(e, block)}
      onClick={() => onClick(block)}
      onContextMenu={e => onContextMenu(e, block)}
      onKeyDown={e => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault()
          onClick(block)
        }
      }}
    >
      {isMergeArmed && (
        <div className="nf-mem-merge-pill" aria-live="polite">
          <Layers size={12.5} aria-hidden />
          <span>松手合拢为组合卡片</span>
        </div>
      )}

      <button
        type="button"
        className="nf-mem-card-more"
        data-no-drag="true"
        aria-label="更多操作"
        title="更多操作"
        onPointerDown={e => e.stopPropagation()}
        onClick={e => {
          e.stopPropagation()
          onMoreClick(e, block)
        }}
      >
        <MoreHorizontal size={14} />
      </button>

      {variant === 'composite' && (
        <div className="nf-mem-comp-inner">
          <div className="nf-mem-comp-head">
            <h3 className="nf-mem-card-title">{block.title || '组合记忆'}</h3>
            <span className="nf-mem-comp-badge">
              <Layers size={10.5} aria-hidden />
              <span>含 {childCount} 块</span>
            </span>
          </div>

          <div className="nf-mem-comp-slices">
            {previewChildren.map(child => {
              const cThumb = (child.media || []).find(m => inferMediaType(m) === 'image')
              const cThumbUrl = cThumb ? resolveMemoryMediaUrl(cThumb) : ''
              const cHasVideo = (child.media || []).some(m => inferMediaType(m) === 'video')
              const cHasAudio = (child.media || []).some(m => inferMediaType(m) === 'audio')
              const cText = stripMarkdownPreview(child.title || child.bodyPreview || child.body || '')
              return (
                <div key={child.id} className="nf-mem-comp-slice">
                  {cThumbUrl && (
                    <img
                      src={cThumbUrl}
                      alt=""
                      className="nf-mem-comp-slice-thumb"
                      loading="lazy"
                      draggable={false}
                    />
                  )}
                  <div className="nf-mem-comp-slice-text">
                    {cText ? (
                      <p>{cText}</p>
                    ) : (
                      <p className="is-muted">
                        {cHasVideo ? '视频片段' : cHasAudio ? '音频片段' : cThumbUrl ? '图片片段' : '记忆片段'}
                      </p>
                    )}
                  </div>
                </div>
              )
            })}
            {previewChildren.length === 0 && displayBody && (
              <p className="nf-mem-card-excerpt">{displayBody}</p>
            )}
          </div>

          {extraChildCount > 0 && (
            <div className="nf-mem-comp-more-hint">另有 {extraChildCount} 块内容</div>
          )}
        </div>
      )}

      {(variant === 'media-bleed' || variant === 'media-note') && (
        <div className="nf-mem-media-inner">
          {images.length === 1 && (
            <div className={'nf-mem-media-hero' + (isPureBleed ? ' is-full-bleed' : '')}>
              <img
                src={resolveMemoryMediaUrl(images[0])}
                alt={mediaDisplayName(images[0])}
                loading="lazy"
                draggable={false}
              />
            </div>
          )}

          {images.length > 1 && (
            <div className={'nf-mem-media-grid ' + (images.length === 2 ? 'is-two' : 'is-multi')}>
              {images.slice(0, 3).map((img, i) => (
                <div key={`${img.absPath || img.relPath || i}`} className="nf-mem-media-cell">
                  <img
                    src={resolveMemoryMediaUrl(img)}
                    alt={mediaDisplayName(img)}
                    loading="lazy"
                    draggable={false}
                  />
                  {i === 2 && images.length > 3 && (
                    <span className="nf-mem-media-more-count">+{images.length - 3}</span>
                  )}
                </div>
              ))}
            </div>
          )}

          {videos.length > 0 && (
            <div className="nf-mem-media-video-tile">
              <video
                src={resolveMemoryMediaUrl(videos[0])}
                preload="metadata"
                muted
                playsInline
              />
              <span className="nf-mem-video-play-center" aria-hidden>
                <Play size={18} fill="currentColor" />
              </span>
            </div>
          )}

          {audios.length > 0 && (
            <div className="nf-mem-media-audio-pill">
              <Music size={14} aria-hidden />
              <span>{mediaDisplayName(audios[0])}</span>
              {audios.length > 1 && <small>+{audios.length - 1}</small>}
            </div>
          )}

          {!isPureBleed && (displayTitle || displayBody) && (
            <div className="nf-mem-media-caption">
              {displayTitle && <h3 className="nf-mem-card-title">{displayTitle}</h3>}
              {displayBody && <p className="nf-mem-card-excerpt">{displayBody}</p>}
            </div>
          )}
        </div>
      )}

      {variant === 'paper' && (
        <div className="nf-mem-doc-inner">
          {displayTitle && <h3 className="nf-mem-doc-title">{displayTitle}</h3>}
          {displayBody && <p className="nf-mem-doc-excerpt">{displayBody}</p>}
        </div>
      )}

      {variant === 'quote' && (
        <div className="nf-mem-short-inner">
          <p className="nf-mem-short-text">{displayBody || displayTitle}</p>
        </div>
      )}

      {!isPureBleed && (
        <footer className="nf-mem-card-foot">
          <div className="nf-mem-card-tags">
            {(block.tags || []).slice(0, 3).map(tag => (
              <button
                key={tag}
                type="button"
                className="nf-mem-card-tag"
                data-no-drag="true"
                onPointerDown={e => e.stopPropagation()}
                onClick={e => {
                  e.stopPropagation()
                  onTagClick(tag)
                }}
              >
                #{tag}
              </button>
            ))}
          </div>
          <div className="nf-mem-card-meta">
            <span>{formatRelativeTime(block.updatedAt || block.createdAt)}</span>
          </div>
        </footer>
      )}
    </article>
  )
})
