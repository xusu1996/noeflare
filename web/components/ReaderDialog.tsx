import React, { useRef, useState } from 'react'
import * as Dialog from '@radix-ui/react-dialog'
import { BookOpen, PenLine, X } from 'lucide-react'

export type Reading =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; title: string; html: string; count: number }

interface Props {
  title: string
  collection: string
  reading: Reading
  onClose: () => void
  onRetry: () => void
  onRevise: (title: string) => Promise<void>
}

export function ReaderDialog({ title, collection, reading, onClose, onRetry, onRevise }: Props) {
  const opener = useRef<HTMLElement | null>(null)
  const scroll = useRef<HTMLElement>(null)
  const dismissed = useRef(false)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState('')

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
        <Dialog.Content className="nf-reader" aria-describedby={undefined} data-nf-dialog-open="true"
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
          onPointerDownOutside={event => { if (busy) event.preventDefault() }}>
          <header>
            <BookOpen size={16} aria-hidden />
            <span className="nf-reader-source">{collection}</span>
            {reading.status === 'ready' && <span>{reading.count} 字</span>}
            <button className="nf-reader-edit" type="button" disabled={busy || reading.status !== 'ready'} onClick={revise}>
              <PenLine size={14} aria-hidden />{busy ? '正在打开' : '修订'}
            </button>
            <Dialog.Close disabled={busy} aria-label="关闭预览" title="关闭预览 (Esc)"><X size={17} /></Dialog.Close>
          </header>
          {problem && <div role="alert">{problem}</div>}
          <section ref={scroll} tabIndex={0} aria-label="文章正文" aria-busy={reading.status === 'loading'}>
            <article>
              <Dialog.Title asChild><h1>{title}</h1></Dialog.Title>
              {reading.status === 'loading' && <p role="status">正在读取正文…</p>}
              {reading.status === 'error' && <div role="alert">
                {reading.message}<button type="button" onClick={() => { scroll.current?.focus(); onRetry() }}>重新读取</button>
              </div>}
              {reading.status === 'ready' && (reading.html
                ? <div className="nf-reader-prose" dangerouslySetInnerHTML={{ __html: reading.html }} />
                : <p role="status">这篇文章还没有正文。</p>)}
            </article>
          </section>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
