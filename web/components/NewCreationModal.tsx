import React, { useRef } from 'react'
import * as Dialog from '@radix-ui/react-dialog'
import { ArrowUpRight, X } from 'lucide-react'

export type CreationKind = 'article' | 'image_text' | 'video' | 'short_post'

export interface NewCreationModalProps {
  open: boolean
  onClose: () => void
  onSelectKind: (kind: CreationKind) => void
}

export const CREATION_MEDIA = [
  { id: 'article', name: '文章', detail: '图文 · 长稿 · 口播' },
  { id: 'image', name: '图画', detail: '插画 · 海报 · 封面' },
  { id: 'video', name: '视频', detail: '分镜 · 短片 · 成片' },
] as const

export interface CreationGalleryCardsProps {
  onSelectArticle: () => void
  articleRef?: React.RefObject<HTMLButtonElement | null>
}

/**
 * Shared 3-card woodblock illustration gallery (`文章 / 图画 / 视频`).
 * Reused by both `NewCreationModal` (dialog) and `StudioEmptyDesk` (inline canvas)
 * so art, motion, and media availability stay 100% single-source-of-truth.
 */
export function CreationGalleryCards({ onSelectArticle, articleRef }: CreationGalleryCardsProps) {
  return (
    <div className="nf-nc-grid">
      {CREATION_MEDIA.map(m => {
        const available = m.id === 'article'
        return (
          <div
            className="nf-nc-leaf"
            data-media={m.id}
            key={m.id}
            onMouseDown={available ? undefined : event => event.preventDefault()}
          >
            <button
              className="nf-nc-card"
              type="button"
              ref={available ? articleRef : undefined}
              disabled={!available}
              onClick={available ? onSelectArticle : undefined}
            >
              <span className="nf-nc-print" aria-hidden="true" />
              <span className="nf-nc-caption">
                <strong>{m.name}</strong>
                {available
                  ? <span className="nf-nc-go"><ArrowUpRight aria-hidden size={19} /></span>
                  : <span className="nf-nc-next">即将开放</span>}
                <small>{m.detail}</small>
              </span>
            </button>
          </div>
        )
      })}
    </div>
  )
}

export function NewCreationModal({ open, onClose, onSelectKind }: NewCreationModalProps) {
  const opener = useRef<HTMLElement | null>(null)
  const article = useRef<HTMLButtonElement>(null)
  const intent = useRef<'write' | 'cancel' | null>(null)

  function dismiss(next: 'write' | 'cancel') {
    if (!open || intent.current) return
    intent.current = next
    onClose()
    if (next === 'write') onSelectKind('article')
  }

  return (
    <Dialog.Root open={open} onOpenChange={value => { if (!value) dismiss('cancel') }}>
      <Dialog.Portal>
        <Dialog.Overlay className="nf-nc-backdrop" />
        <Dialog.Content
          className="nf-nc-stage"
          aria-describedby={undefined}
          data-nf-dialog-open="true"
          data-pick={intent.current === 'write' ? 'article' : undefined}
          onOpenAutoFocus={e => {
            e.preventDefault()
            intent.current = null
            opener.current = document.activeElement as HTMLElement
            article.current?.focus({ preventScroll: true })
          }}
          onCloseAutoFocus={e => {
            e.preventDefault()
            const next = intent.current
            intent.current = null
            if (next === 'cancel' && opener.current?.isConnected) opener.current.focus({ preventScroll: true })
          }}
        >
          <header>
            <Dialog.Title>新创作</Dialog.Title>
            <Dialog.Close className="nf-nc-close" aria-label="关闭新创作" title="关闭 (Esc)">
              <X size={19} aria-hidden />
            </Dialog.Close>
          </header>
          <CreationGalleryCards
            articleRef={article}
            onSelectArticle={() => dismiss('write')}
          />
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
