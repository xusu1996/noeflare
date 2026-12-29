import React, { useEffect, useMemo, useState } from 'react'
// @ts-expect-error markdown-it has no bundled declarations in this project
import MarkdownIt from 'markdown-it'
import { noe } from '../hearth.js'
import { ReaderDialog, type Reading } from './ReaderDialog.tsx'
import { WorkDetailSidebar, type WorkDetailMeta } from './WorkDetailSidebar.tsx'

export interface WorkPreviewPaneProps {
  spaceId: string
  workId: string
  title?: string
  spaceName?: string
  onClose: () => void
  onCheckoutRevision: (spaceId: string, workId: string, title: string) => Promise<void>
}

const md = new MarkdownIt('commonmark', { html: false, linkify: true }).enable(['strikethrough', 'table'])

function extractCitedQids(source: string): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const match of source.matchAll(/\[@(q-[a-z0-9]{4,32})\]/gi)) {
    const qid = match[1].toLowerCase()
    if (!seen.has(qid)) {
      seen.add(qid)
      out.push(qid)
    }
  }
  return out
}

function formatArticle(source: string, title: string): Reading & { status: 'ready' } {
  const body = source.replace(/\r\n/g, '\n')
    .replace(/^\s*# +([^\n]+)(?:\n+|$)/, (line, heading) => heading.trim() === title.trim() ? '' : line)
    .replace(/[ \t]*\[@q-[a-z0-9]{4,32}\]/gi, '').trim()
  const html = md.render(body)
  const fragment = document.createElement('template')
  fragment.innerHTML = html
  const count = Array.from((fragment.content.textContent || '').replace(/\s+/g, '')).length
  return { status: 'ready', title, html, count }
}

// One keyed instance per library item. Pure single-work preview + detail sidebar (never parent/child nesting).
export function WorkPreviewPane({
  spaceId,
  workId,
  title = '未命名作品',
  spaceName,
  onClose,
  onCheckoutRevision,
}: WorkPreviewPaneProps) {
  const [reading, setReading] = useState<Reading>({ status: 'loading' })
  const [workMeta, setWorkMeta] = useState<WorkDetailMeta | null>(null)
  const [attachments, setAttachments] = useState<string[]>([])
  const [focusedAttachment, setFocusedAttachment] = useState<string | undefined>(undefined)
  const [attempt, setAttempt] = useState(0)

  const resolvedSpaceId = useMemo(() => {
    if (spaceId) return spaceId
    const hit = ((noe as any).allWorks || []).find((w: any) => w?.id === workId)
    return hit?.spaceId || noe.space?.id || ''
  }, [spaceId, workId])

  const spaceObj = useMemo(
    () => (noe.spaces || []).find((s: { id: string; name?: string; path?: string }) => s.id === resolvedSpaceId) || null,
    [resolvedSpaceId]
  )

  const collectionName = spaceName || spaceObj?.name || '作品库'
  const spacePath = String((spaceObj as any)?.path || '')

  useEffect(() => {
    let active = true

    async function load() {
      if (!noe.connected) throw Error('尚未连接作品库')
      if (!resolvedSpaceId) throw Error('未找到作品所在文件夹')
      const work = await noe.call('work.read', { workId }, resolvedSpaceId)
      if (typeof work?.body !== 'string') throw Error('未读取到作品内容')

      const resolvedTitle = work.title || title
      const citedQids = extractCitedQids(work.body)
      const formatted = formatArticle(work.body, resolvedTitle)
      const catalogRow =
        ((noe as any).allWorks || []).find((r: any) => r?.id === work.id && (!resolvedSpaceId || r.spaceId === resolvedSpaceId)) ||
        ((noe as any).rows || []).find((r: any) => r?.id === work.id) ||
        null

      if (!active) return
      setReading(formatted)
      setWorkMeta({
        spaceId: resolvedSpaceId,
        spaceName: collectionName,
        spacePath,
        workId: work.id || workId,
        title: resolvedTitle,
        kind: work.kind || catalogRow?.kind || 'article',
        topic: work.topic || catalogRow?.topic || '',
        rel: work.rel || catalogRow?.rel || '',
        folder: work.folder || catalogRow?.folder || '',
        mtimeMs: Number(work.mtimeMs || catalogRow?.mtimeMs || 0),
        wordCount: formatted.count,
        rawBody: work.body,
        version: work.version || '',
        citedQids,
      })
    }

    load().catch(error => {
      if (active) setReading({ status: 'error', message: error?.message || '读取失败' })
    })

    // Non-blocking attachment load so Deliverable Media Stage works even if sidebar is toggled closed
    if (noe.connected && workId) {
      noe.request('media.binding.listForWork', { workId, spaceId: resolvedSpaceId })
        .catch(() => noe.request('media.work.getAttachments', { workId }).catch(() => null))
        .then((res: any) => {
          if (active && Array.isArray(res?.attachments)) {
            setAttachments(res.attachments.map((p: any) => String(p || '').trim()).filter(Boolean))
          }
        })
        .catch(() => {})
    }

    return () => { active = false }
  }, [resolvedSpaceId, workId, attempt, title, collectionName, spacePath])

  const displayTitle = reading.status === 'ready' ? reading.title : title
  const catalogFallbackKind = useMemo(() => {
    const hit = ((noe as any).allWorks || []).find((w: any) => w?.id === workId)
    return hit?.kind || 'article'
  }, [workId])

  return (
    <ReaderDialog
      title={displayTitle}
      collection={collectionName}
      folder={workMeta?.folder || ''}
      kind={workMeta?.kind || catalogFallbackKind}
      spacePath={spacePath}
      reading={reading}
      attachments={attachments}
      focusedAttachment={focusedAttachment}
      onClose={onClose}
      onRetry={() => { setReading({ status: 'loading' }); setAttempt(n => n + 1) }}
      onRevise={name => onCheckoutRevision(resolvedSpaceId, workId, name)}
      sidebar={workMeta ? (
        <WorkDetailSidebar
          work={workMeta}
          attachments={attachments}
          onAttachmentsChange={setAttachments}
          onTopicChange={nextTopic => setWorkMeta(prev => prev ? { ...prev, topic: nextTopic } : prev)}
          onSelectAttachment={p => setFocusedAttachment(p)}
          onClose={onClose}
        />
      ) : undefined}
    />
  )
}
