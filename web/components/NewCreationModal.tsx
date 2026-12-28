import React, { useEffect } from 'react'
import { ArrowUpRight, PenLine, Image as ImageIcon, Film, Feather } from 'lucide-react'

export type CreationKind = 'article' | 'image_text' | 'video' | 'short_post'

export interface NewCreationModalProps {
  open: boolean
  onClose: () => void
  onSelectKind: (kind: CreationKind) => void
}

const CREATION_CARDS: Array<{
  kind: CreationKind
  watermark: string
  title: string
  subtitle: string
  Icon: React.ComponentType<{ size?: number }>
}> = [
  {
    kind: 'article',
    watermark: '文',
    title: '文章',
    subtitle: '公众号 · 知乎 · 长文',
    Icon: PenLine,
  },
  {
    kind: 'image_text',
    watermark: '图',
    title: '图文',
    subtitle: '小红书 · 抖音 · 多图',
    Icon: ImageIcon,
  },
  {
    kind: 'video',
    watermark: '影',
    title: '视频',
    subtitle: '抖音 · 视频号 · B站脚本',
    Icon: Film,
  },
  {
    kind: 'short_post',
    watermark: '短',
    title: '短文',
    subtitle: '微博 · X · 即刻',
    Icon: Feather,
  },
]

/**
 * Plan A · 东方宣纸竖卡
 * Four frameless editorial folio cards floating directly over translucent frosted glass.
 * Clicking anywhere outside the cards or pressing `Esc` dismisses immediately.
 */
export function NewCreationModal({
  open,
  onClose,
  onSelectKind,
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
          {CREATION_CARDS.map(({ kind, watermark, title, subtitle, Icon }) => (
            <button
              key={kind}
              type="button"
              className="nf-nc-card is-enabled"
              onClick={() => {
                onClose()
                onSelectKind(kind)
              }}
            >
              <span className="nf-nc-watermark" aria-hidden="true">{watermark}</span>
              <div className="nf-nc-top">
                <span className="nf-nc-ico is-accent">
                  <Icon size={18} />
                </span>
                <span className="nf-nc-arrow" aria-hidden="true">
                  <ArrowUpRight size={14} />
                </span>
              </div>
              <div className="nf-nc-meta">
                <strong>{title}</strong>
                <small>{subtitle}</small>
              </div>
            </button>
          ))}
        </div>
      </div>
    </div>
  )
}
