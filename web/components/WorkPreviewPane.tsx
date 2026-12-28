import React, { useEffect, useState } from 'react'
// @ts-expect-error markdown-it has no bundled declarations in this project
import MarkdownIt from 'markdown-it'
import { noe } from '../hearth.js'
import { ReaderDialog, type Reading } from './ReaderDialog.tsx'

export interface WorkPreviewPaneProps {
  spaceId: string
  workId: string
  title?: string
  spaceName?: string
  onClose: () => void
  onCheckoutRevision: (spaceId: string, workId: string, title: string) => Promise<void>
}

const md = new MarkdownIt('commonmark', { html: false, linkify: true }).enable(['strikethrough', 'table'])

function formatArticle(source: string, title: string): Reading {
  const body = source.replace(/\r\n/g, '\n')
    .replace(/^\s*# +([^\n]+)(?:\n+|$)/, (line, heading) => heading.trim() === title.trim() ? '' : line)
    .replace(/[ \t]*\[@q-[a-z0-9]{4,32}\]/gi, '').trim()
  const html = md.render(body)
  const fragment = document.createElement('template')
  fragment.innerHTML = html
  const count = Array.from((fragment.content.textContent || '').replace(/\s+/g, '')).length
  return { status: 'ready', title, html, count }
}

// One keyed instance per library item. Only this adapter knows the workspace API.
export function WorkPreviewPane({ spaceId, workId, title = '未命名作品', spaceName, onClose, onCheckoutRevision }: WorkPreviewPaneProps) {
  const [reading, setReading] = useState<Reading>({ status: 'loading' })
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    let active = true
    async function load() {
      if (!noe.connected) throw Error('尚未连接作品库')
      const work = await noe.call('work.read', { workId }, spaceId)
      if (typeof work?.body !== 'string') throw Error('未读取到文章')
      if (active) setReading(formatArticle(work.body, work.title || title))
    }
    load().catch(error => {
      if (active) setReading({ status: 'error', message: error?.message || '读取失败' })
    })
    return () => { active = false }
  }, [spaceId, workId, attempt, title])

  return <ReaderDialog
    title={reading.status === 'ready' ? reading.title : title}
    collection={spaceName || noe.spaces?.find((s: { id: string }) => s.id === spaceId)?.name || '作品库'}
    reading={reading}
    onClose={onClose}
    onRetry={() => { setReading({ status: 'loading' }); setAttempt(n => n + 1) }}
    onRevise={name => onCheckoutRevision(spaceId, workId, name)}
  />
}
