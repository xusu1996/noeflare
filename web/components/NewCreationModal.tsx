import React, { useEffect } from 'react'
import { ArrowUpRight, PenLine, Image as ImageIcon, Film } from 'lucide-react'

export interface NewCreationModalProps {
  open: boolean
  onClose: () => void
  onSelectArticle: () => void
}

/**
 * Plan A · 东方宣纸竖卡
 * Three frameless editorial folio cards floating directly over translucent frosted glass.
 * Clicking anywhere outside the cards or pressing `Esc` dismisses immediately.
 */
export function NewCreationModal({
  open,
  onClose,
  onSelectArticle,
}: NewCreationModalProps) {
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        onClose()
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [open, onClose])

  if (!open) return null

  return (
    <div
      className="nf-nc-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="新创作"
      data-nf-dialog-open="true"
      onMouseDown={e => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div className="nf-nc-stage">
        <div className="nf-nc-grid">
          <button
            type="button"
            className="nf-nc-card is-enabled"
            onClick={() => {
              onClose()
              onSelectArticle()
            }}
          >
            <span className="nf-nc-watermark" aria-hidden="true">文</span>
            <div className="nf-nc-top">
              <span className="nf-nc-ico is-accent">
                <PenLine size={18} />
              </span>
              <span className="nf-nc-arrow" aria-hidden="true">
                <ArrowUpRight size={14} />
              </span>
            </div>
            <div className="nf-nc-meta">
              <strong>文章</strong>
              <small>图文 · 长稿 · 口播</small>
            </div>
          </button>

          <button
            type="button"
            className="nf-nc-card is-disabled"
            disabled
            aria-disabled="true"
            title="暂未开放"
          >
            <span className="nf-nc-watermark" aria-hidden="true">画</span>
            <div className="nf-nc-top">
              <span className="nf-nc-ico">
                <ImageIcon size={18} />
              </span>
              <span className="nf-nc-soon">Soon</span>
            </div>
            <div className="nf-nc-meta">
              <strong>图画</strong>
              <small>视觉 · 封面</small>
            </div>
          </button>

          <button
            type="button"
            className="nf-nc-card is-disabled"
            disabled
            aria-disabled="true"
            title="暂未开放"
          >
            <span className="nf-nc-watermark" aria-hidden="true">影</span>
            <div className="nf-nc-top">
              <span className="nf-nc-ico">
                <Film size={18} />
              </span>
              <span className="nf-nc-soon">Soon</span>
            </div>
            <div className="nf-nc-meta">
              <strong>视频</strong>
              <small>分镜 · 成片</small>
            </div>
          </button>
        </div>
      </div>
    </div>
  )
}
