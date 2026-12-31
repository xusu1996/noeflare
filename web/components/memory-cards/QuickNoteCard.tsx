/**
 * MyMind-Inspired Slot #0 Quick Note Card with FLIP Spring Expansion
 * (web/components/memory-cards/QuickNoteCard.tsx)
 *
 * - Idle: pure elevated white card in Masonry Grid Slot #0 (`新的快速笔记` / `从这里开始输入…`).
 * - Expanded: smoothly morphs from the exact idle card bounds into an airy top-left writing
 *   surface while blurring all surrounding cards behind a frosted translucent veil.
 * - Clicking outside on the blurred veil auto-saves if text or media was entered, then
 *   reverse-morphs cleanly back into Slot #0 without causing any masonry column jump.
 */
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Film, Hash, Image as ImageIcon, Music, Paperclip, Send, X } from 'lucide-react'
import { noe } from '../../hearth.js'
import { fmtShortcut } from '../../platform.js'
import { toast } from '../../ui.js'
import {
  extractInlineTags,
  inferMediaType,
  type MemoryBlock,
} from '../MemoryCardPreviewModal.tsx'

export interface QuickNoteCardProps {
  stageRef: React.RefObject<HTMLElement | null>
  activeTag?: string
  onCreated: (created: MemoryBlock) => void
}

interface PendingUpload {
  id: string
  dataUrl: string
  fileName: string
  mime: string
  kind: 'image' | 'video' | 'audio' | 'other'
}

interface AnchorBox {
  top: number
  left: number
  width: number
  height: number
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result || ''))
    reader.onerror = () => reject(new Error(`无法读取文件：${file.name}`))
    reader.readAsDataURL(file)
  })
}

function classifyFileKind(file: File): 'image' | 'video' | 'audio' | 'other' {
  const mime = String(file.type || '').toLowerCase()
  if (mime.startsWith('image/')) return 'image'
  if (mime.startsWith('video/')) return 'video'
  if (mime.startsWith('audio/')) return 'audio'
  return inferMediaType({ fileName: file.name, mime })
}

export function QuickNoteCard({ stageRef, activeTag = '', onCreated }: QuickNoteCardProps) {
  const [expanded, setExpanded] = useState(false)
  const [closing, setClosing] = useState(false)
  const [anchorBox, setAnchorBox] = useState<AnchorBox | null>(null)
  const [draftBody, setDraftBody] = useState('')
  const [uploads, setUploads] = useState<PendingUpload[]>([])
  const [submitting, setSubmitting] = useState(false)
  const [dropActive, setDropActive] = useState(false)

  const idleCardRef = useRef<HTMLDivElement | null>(null)
  const expandedRef = useRef<HTMLDivElement | null>(null)
  const textareaRef = useRef<HTMLTextAreaElement | null>(null)
  const fileInputRef = useRef<HTMLInputElement | null>(null)

  const liveTags = useMemo(() => extractInlineTags(draftBody), [draftBody])
  const hasDraft = Boolean(draftBody.trim() || uploads.length > 0)

  const measureIdleRelativeToStage = useCallback((): AnchorBox | null => {
    const stage = stageRef.current
    const idle = idleCardRef.current
    if (!stage || !idle) return null
    const sr = stage.getBoundingClientRect()
    const ir = idle.getBoundingClientRect()
    return {
      top: Math.max(16, ir.top - sr.top),
      left: Math.max(16, ir.left - sr.left),
      width: Math.max(220, ir.width),
      height: Math.max(140, ir.height),
    }
  }, [stageRef])

  const openExpanded = useCallback(() => {
    if (expanded) return
    const measured = measureIdleRelativeToStage()
    setAnchorBox(measured)
    setClosing(false)
    setExpanded(true)
  }, [expanded, measureIdleRelativeToStage])

  const addFilesToUploads = useCallback(async (files: FileList | File[]) => {
    const list = Array.from(files || [])
    if (!list.length) return
    const next: PendingUpload[] = []
    for (const file of list) {
      if (file.size > 60 * 1024 * 1024) {
        toast(`文件过大（超过 60MB）：${file.name}`)
        continue
      }
      try {
        const dataUrl = await readFileAsDataUrl(file)
        next.push({
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          dataUrl,
          fileName: file.name || `paste-${Date.now()}.png`,
          mime: file.type || 'application/octet-stream',
          kind: classifyFileKind(file),
        })
      } catch (err: any) {
        toast(err?.message || '读取附件失败')
      }
    }
    if (next.length) {
      setUploads(prev => [...prev, ...next])
    }
  }, [])

  const finishCloseWithMorph = useCallback(() => {
    const el = expandedRef.current
    const stage = stageRef.current
    const latestAnchor = measureIdleRelativeToStage() || anchorBox
    if (!el || !stage || !latestAnchor || typeof el.animate !== 'function') {
      setExpanded(false)
      setClosing(false)
      return
    }
    setClosing(true)
    const cur = el.getBoundingClientRect()
    const sr = stage.getBoundingClientRect()
    const curLeft = cur.left - sr.left
    const curTop = cur.top - sr.top
    const dx = latestAnchor.left - curLeft
    const dy = latestAnchor.top - curTop
    const sx = Math.max(0.25, latestAnchor.width / Math.max(1, cur.width))
    const sy = Math.max(0.25, latestAnchor.height / Math.max(1, cur.height))

    const anim = el.animate(
      [
        { transform: 'translate3d(0, 0, 0) scale(1, 1)', opacity: 1 },
        { transform: `translate3d(${dx}px, ${dy}px, 0) scale(${sx}, ${sy})`, opacity: 0.72 },
      ],
      {
        duration: 210,
        easing: 'cubic-bezier(0.32, 0, 0.2, 1)',
        fill: 'forwards',
      }
    )
    anim.onfinish = () => {
      setExpanded(false)
      setClosing(false)
    }
    anim.oncancel = () => {
      setExpanded(false)
      setClosing(false)
    }
  }, [anchorBox, measureIdleRelativeToStage, stageRef])

  const submitCapture = useCallback(async (closeAfter = true) => {
    const trimmed = draftBody.trim()
    if ((!trimmed && uploads.length === 0) || submitting) {
      if (closeAfter) finishCloseWithMorph()
      return
    }
    setSubmitting(true)
    try {
      const autoTags = extractInlineTags(trimmed)
      const mergedTags = activeTag && !autoTags.some(t => t.toLowerCase() === activeTag.toLowerCase())
        ? [activeTag, ...autoTags]
        : autoTags

      const created = await noe.request('memory.block.create', {
        body: trimmed,
        tags: mergedTags.length ? mergedTags : undefined,
        mediaUploads: uploads.length
          ? uploads.map(u => ({ dataUrl: u.dataUrl, fileName: u.fileName, mime: u.mime }))
          : undefined,
      }) as MemoryBlock

      setDraftBody('')
      setUploads([])
      if (created?.id) {
        onCreated(created)
      }
      if (closeAfter) {
        finishCloseWithMorph()
      }
    } catch (e: any) {
      toast(e?.message || '记录失败，请重试')
    } finally {
      setSubmitting(false)
    }
  }, [activeTag, draftBody, finishCloseWithMorph, onCreated, submitting, uploads])

  // FLIP spring entrance animation from exact idle card rect
  useLayoutEffect(() => {
    if (!expanded || closing) return
    const el = expandedRef.current
    const stage = stageRef.current
    if (!el || !stage) return

    if (anchorBox && typeof el.animate === 'function') {
      const cur = el.getBoundingClientRect()
      const sr = stage.getBoundingClientRect()
      const curLeft = cur.left - sr.left
      const curTop = cur.top - sr.top
      const dx = anchorBox.left - curLeft
      const dy = anchorBox.top - curTop
      const sx = Math.max(0.25, anchorBox.width / Math.max(1, cur.width))
      const sy = Math.max(0.25, anchorBox.height / Math.max(1, cur.height))

      el.animate(
        [
          { transform: `translate3d(${dx}px, ${dy}px, 0) scale(${sx}, ${sy})`, opacity: 0.92 },
          { transform: 'translate3d(0, 0, 0) scale(1, 1)', opacity: 1 },
        ],
        {
          duration: 290,
          easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
        }
      )
    }

    const raf = requestAnimationFrame(() => {
      textareaRef.current?.focus()
    })
    return () => cancelAnimationFrame(raf)
  }, [expanded, closing, anchorBox, stageRef])

  // Escape closes cleanly
  useEffect(() => {
    if (!expanded) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !submitting) {
        e.preventDefault()
        if (hasDraft) {
          void submitCapture(true)
        } else {
          finishCloseWithMorph()
        }
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [expanded, submitting, hasDraft, submitCapture, finishCloseWithMorph])

  const handlePaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const files: File[] = []
    if (e.clipboardData?.items) {
      for (const item of Array.from(e.clipboardData.items)) {
        if (item.kind === 'file') {
          const f = item.getAsFile()
          if (f) files.push(f)
        }
      }
    }
    if (files.length > 0) {
      e.preventDefault()
      void addFilesToUploads(files)
    }
  }

  const stageEl = stageRef.current
  const expandedPos = useMemo(() => {
    if (!stageEl) return { top: 88, left: 28, width: 560, maxHeight: 460 }
    const sr = stageEl.getBoundingClientRect()
    const width = Math.min(580, Math.max(320, sr.width - 56))
    const maxHeight = Math.min(520, Math.max(320, sr.height - 96))
    const rawLeft = anchorBox ? anchorBox.left : 28
    const rawTop = anchorBox ? anchorBox.top : 96
    const left = Math.max(24, Math.min(sr.width - width - 24, rawLeft))
    const top = Math.max(24, Math.min(sr.height - Math.min(410, maxHeight) - 24, rawTop))
    return { top, left, width, maxHeight }
  }, [stageEl, anchorBox, expanded])

  return (
    <>
      <div
        ref={idleCardRef}
        role="button"
        tabIndex={0}
        aria-label="新的快速笔记"
        className={
          'nf-mem-card nf-mem-quick-idle'
          + (expanded ? ' is-placeholder-hidden' : '')
          + (dropActive ? ' is-file-drop' : '')
        }
        onClick={openExpanded}
        onKeyDown={e => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault()
            openExpanded()
          }
        }}
        onDragOver={e => {
          if (e.dataTransfer?.types?.includes('Files')) {
            e.preventDefault()
            setDropActive(true)
          }
        }}
        onDragLeave={() => setDropActive(false)}
        onDrop={e => {
          e.preventDefault()
          setDropActive(false)
          if (e.dataTransfer?.files?.length) {
            void addFilesToUploads(e.dataTransfer.files)
            openExpanded()
          }
        }}
      >
        <div className="nf-mem-quick-eyebrow">新的快速笔记</div>
        <div className="nf-mem-quick-placeholder">
          {draftBody.trim() ? draftBody.trim() : '从这里开始输入…'}
        </div>
      </div>

      {expanded && stageEl && createPortal(
        <div
          className={'nf-mem-quick-overlay' + (closing ? ' is-closing' : '')}
          onDragOver={e => {
            if (e.dataTransfer?.types?.includes('Files')) {
              e.preventDefault()
              setDropActive(true)
            }
          }}
          onDragLeave={() => setDropActive(false)}
          onDrop={e => {
            e.preventDefault()
            setDropActive(false)
            if (e.dataTransfer?.files?.length) {
              void addFilesToUploads(e.dataTransfer.files)
            }
          }}
        >
          <div
            className="nf-mem-quick-backdrop"
            aria-hidden="true"
            onClick={() => {
              if (submitting) return
              if (hasDraft) void submitCapture(true)
              else finishCloseWithMorph()
            }}
          />

          <div
            ref={expandedRef}
            role="dialog"
            aria-modal="true"
            aria-label="新的快速笔记"
            className={'nf-mem-quick-expanded' + (dropActive ? ' is-file-drop' : '')}
            style={{
              top: `${expandedPos.top}px`,
              left: `${expandedPos.left}px`,
              width: `${expandedPos.width}px`,
              maxHeight: `${expandedPos.maxHeight}px`,
              transformOrigin: 'top left',
            }}
          >
            <header className="nf-mem-quick-exp-head">
              <span className="nf-mem-quick-eyebrow">新的快速笔记</span>
              <div className="nf-mem-quick-exp-right">
                <span className="nf-mem-quick-orb" aria-hidden="true" />
                <button
                  type="button"
                  className="nf-mem-quick-close"
                  title="收起 (Esc)"
                  aria-label="收起快速笔记"
                  disabled={submitting}
                  onClick={() => {
                    if (hasDraft) void submitCapture(true)
                    else finishCloseWithMorph()
                  }}
                >
                  <X size={14} />
                </button>
              </div>
            </header>

            <div className="nf-mem-quick-exp-body">
              <textarea
                ref={textareaRef}
                className="nf-mem-quick-textarea"
                placeholder="从这里开始输入… 支持 #标签 与直接粘贴图片"
                value={draftBody}
                onChange={e => setDraftBody(e.target.value)}
                onPaste={handlePaste}
                onKeyDown={e => {
                  if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                    e.preventDefault()
                    void submitCapture(true)
                  }
                }}
              />

              {uploads.length > 0 && (
                <div className="nf-mem-composer-uploads">
                  {uploads.map(u => (
                    <div key={u.id} className={'nf-mem-upload-chip is-' + u.kind}>
                      {u.kind === 'image' ? (
                        <img src={u.dataUrl} alt={u.fileName} className="nf-mem-upload-thumb" />
                      ) : u.kind === 'video' ? (
                        <Film size={13.5} aria-hidden />
                      ) : u.kind === 'audio' ? (
                        <Music size={13.5} aria-hidden />
                      ) : (
                        <Paperclip size={13.5} aria-hidden />
                      )}
                      {u.kind !== 'image' && (
                        <span className="nf-mem-upload-name">{u.fileName}</span>
                      )}
                      <button
                        type="button"
                        className="nf-mem-upload-rm"
                        aria-label={`移除 ${u.fileName}`}
                        onClick={() => setUploads(prev => prev.filter(x => x.id !== u.id))}
                      >
                        <X size={11} />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <footer className="nf-mem-quick-exp-foot">
              <div className="nf-mem-composer-tools">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*,video/*,audio/*"
                  multiple
                  hidden
                  onChange={e => {
                    if (e.target.files?.length) {
                      void addFilesToUploads(e.target.files)
                    }
                    e.target.value = ''
                  }}
                />
                <button
                  type="button"
                  className="nf-mem-tool-btn"
                  title="添加图片、视频或音频"
                  aria-label="添加媒体附件"
                  onClick={() => fileInputRef.current?.click()}
                >
                  <ImageIcon size={15} />
                </button>
                <button
                  type="button"
                  className="nf-mem-tool-btn"
                  title="插入 #标签"
                  aria-label="插入标签"
                  onClick={() => {
                    const el = textareaRef.current
                    const prefix = draftBody && !/\s$/.test(draftBody) ? ' #' : '#'
                    setDraftBody(prev => prev + prefix)
                    requestAnimationFrame(() => el?.focus())
                  }}
                >
                  <Hash size={15} />
                </button>

                {liveTags.length > 0 && (
                  <div className="nf-mem-composer-live-tags">
                    {liveTags.map(t => (
                      <span key={t} className="nf-mem-live-tag">#{t}</span>
                    ))}
                  </div>
                )}
              </div>

              <div className="nf-mem-composer-submit-wrap">
                <span className="nf-mem-composer-hint">
                  {hasDraft ? `点外部自动保存 · ${fmtShortcut('⌘↵')}` : fmtShortcut('⌘↵')}
                </span>
                <button
                  type="button"
                  className="nf-mem-send-btn"
                  disabled={submitting || !hasDraft}
                  onClick={() => { void submitCapture(true) }}
                >
                  <Send size={12.5} aria-hidden />
                  <span>{submitting ? '保存中…' : '保存'}</span>
                </button>
              </div>
            </footer>
          </div>
        </div>,
        stageEl
      )}
    </>
  )
}
