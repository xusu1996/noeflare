/**
 * React Selection Formatting Bubble Toolbar + In-Place Micro-Edit Prompt
 * (web/components/EditorSelectionBubble.tsx)
 *
 * Upgraded AI action: clicking `改写 / 指示 Susie` snapshots the active ProseMirror
 * selection immediately and expands a minimalist single-line input in place without
 * dismissing on editor blur. Submitting calls `agent.micro` and saves the returned
 * Proposal directly to `noe-store` so the in-place Diff ProposalCard pops up inside
 * `EditorStudioPane`.
 */
import React, { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { ArrowUp, Loader2, Sparkles, X } from 'lucide-react'
import { noe } from '../hearth.js'
import { prepare, saveProposal, update } from '../noe-store.js'
import { report, toast } from '../ui.js'

export interface EditorBubbleMarks {
  bold: boolean
  italic: boolean
  underline: boolean
  strike: boolean
  highlight: boolean
  heading: boolean
  link: boolean
}

export interface EditorSelectionSnapshot {
  text: string
  from: number
  to: number
  paragraphTexts: string[]
  paragraphIndices: number[]
  noHeading?: boolean
}

export interface EditorBubblePayload {
  top: number
  left: number
  marks: EditorBubbleMarks
  connected: boolean
  onFormat: (key: string) => void
  onLink: () => void
  onAsk?: () => void
  snapshotSelection?: () => EditorSelectionSnapshot | null
  onRefocusEditor?: () => void
}

interface EditorBubbleState extends EditorBubblePayload {
  visible: boolean
  promptOpen: boolean
  submitting: boolean
  snapshot: EditorSelectionSnapshot | null
}

const DEFAULT_MARKS: EditorBubbleMarks = {
  bold: false,
  italic: false,
  underline: false,
  strike: false,
  highlight: false,
  heading: false,
  link: false,
}

let state: EditorBubbleState = {
  visible: false,
  promptOpen: false,
  submitting: false,
  snapshot: null,
  top: 0,
  left: 0,
  marks: DEFAULT_MARKS,
  connected: false,
  onFormat: () => {},
  onLink: () => {},
}

const listeners = new Set<() => void>()
function emit(): void {
  for (const fn of listeners) {
    try { fn() } catch {}
  }
}

export function isEditorBubbleInteracting(): boolean {
  return state.visible && (state.promptOpen || state.submitting)
}

export function updateEditorBubble(payload: EditorBubblePayload): void {
  if (isEditorBubbleInteracting()) return
  state = {
    ...state,
    ...payload,
    visible: true,
    promptOpen: false,
    submitting: false,
  }
  emit()
}

export function hideEditorBubble(force = false): void {
  if (!state.visible) return
  if (!force && isEditorBubbleInteracting()) return
  state = {
    ...state,
    visible: false,
    promptOpen: false,
    submitting: false,
    snapshot: null,
  }
  emit()
}

function setPromptOpen(open: boolean, snapshot: EditorSelectionSnapshot | null = null): void {
  state = {
    ...state,
    promptOpen: open,
    submitting: open ? state.submitting : false,
    snapshot: open ? snapshot : null,
  }
  emit()
}

function setSubmitting(submitting: boolean): void {
  if (state.submitting === submitting) return
  state = { ...state, submitting }
  emit()
}

const subscribe = (fn: () => void): (() => void) => {
  listeners.add(fn)
  return () => { listeners.delete(fn) }
}
const getSnapshot = (): EditorBubbleState => state

const FORMAT_ITEMS: Array<{ key: string; label: string; tag?: keyof EditorBubbleMarks }> = [
  { key: 'bold', label: 'B', tag: 'bold' },
  { key: 'italic', label: 'I', tag: 'italic' },
  { key: 'underline', label: 'U', tag: 'underline' },
  { key: 'strike', label: 'S', tag: 'strike' },
  { key: 'highlight', label: '高亮', tag: 'highlight' },
  { key: 'heading', label: 'H2', tag: 'heading' },
  { key: 'link', label: '链接', tag: 'link' },
  { key: 'clear', label: '清格式' },
]

function normalizeForMatch(raw: string): string {
  return String(raw || '')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/[`*_~>]/g, '')
    .replace(/\s*\[@q-[0-9a-z]{4,32}\]/gi, '')
    .replace(/\s+/g, ' ')
    .trim()
}

function resolveMicroBlockIds(
  work: any,
  snapshot: EditorSelectionSnapshot | null,
  prepared: any,
): string[] {
  const blocks: Array<{ id: string; text?: string; kind?: string; level?: number }> = Array.isArray(work?.blocks)
    ? work.blocks
    : []
  if (!blocks.length) {
    const fallback = Array.isArray(prepared?.blockIds) && prepared.blockIds.length
      ? prepared.blockIds
      : ((noe as any).selection?.blockIds || [])
    return Array.isArray(fallback) ? [...new Set(fallback.filter(Boolean))].slice(0, 6) : []
  }

  const validIds = new Set(blocks.map(b => b.id))
  const hasLeadingTitle = !snapshot?.noHeading && blocks[0]?.kind === 'heading' && blocks[0]?.level === 1
  const headingOffset = hasLeadingTitle ? 1 : 0
  const matched: string[] = []
  const pushId = (id: string | undefined) => {
    if (id && validIds.has(id) && !matched.includes(id)) matched.push(id)
  }

  // 1. Match snapshotted paragraph texts against work.blocks, preferring closest block index
  const paraTexts = (snapshot?.paragraphTexts || []).map(normalizeForMatch).filter(Boolean)
  const paraIndices = snapshot?.paragraphIndices || []
  if (paraTexts.length > 0) {
    paraTexts.forEach((pNorm, i) => {
      const targetIdx = (paraIndices[i] ?? paraIndices[0] ?? i) + headingOffset
      let bestId: string | undefined
      let bestDist = Infinity
      for (let idx = 0; idx < blocks.length; idx++) {
        const bNorm = normalizeForMatch(blocks[idx]?.text || '')
        if (!bNorm) continue
        if (bNorm === pNorm || bNorm.includes(pNorm) || (pNorm.length >= 6 && pNorm.includes(bNorm))) {
          const dist = Math.abs(idx - targetIdx)
          if (dist < bestDist) {
            bestDist = dist
            bestId = blocks[idx].id
          }
        }
      }
      pushId(bestId)
    })
  }

  // 2. Match selected text lines directly against work.blocks
  if (!matched.length && snapshot?.text?.trim()) {
    const lines = snapshot.text
      .split(/\r?\n+/)
      .map(normalizeForMatch)
      .filter(s => s.length >= 2)
    const anchorIdx = (paraIndices[0] ?? 0) + headingOffset
    for (const line of lines) {
      let bestId: string | undefined
      let bestDist = Infinity
      for (let idx = 0; idx < blocks.length; idx++) {
        const bNorm = normalizeForMatch(blocks[idx]?.text || '')
        if (!bNorm) continue
        if (bNorm.includes(line) || (line.length >= 6 && line.includes(bNorm))) {
          const dist = Math.abs(idx - anchorIdx)
          if (dist < bestDist) {
            bestDist = dist
            bestId = blocks[idx].id
          }
        }
      }
      pushId(bestId)
    }
  }

  // 3. Position-based fallback from snapshotted paragraph indices
  if (!matched.length && paraIndices.length > 0) {
    for (const pIdx of paraIndices) {
      const b = blocks[pIdx + headingOffset] || blocks[pIdx]
      pushId(b?.id)
    }
  }

  // 4. Fallback to prepare().blockIds or noe.selection.blockIds
  if (!matched.length && Array.isArray(prepared?.blockIds)) {
    for (const id of prepared.blockIds) pushId(id)
  }
  if (!matched.length && Array.isArray((noe as any).selection?.blockIds)) {
    for (const id of (noe as any).selection.blockIds) pushId(id)
  }

  return matched.slice(0, 6)
}

export function EditorSelectionBubble() {
  const s = useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
  const [instruction, setInstruction] = useState('')
  const bubbleRef = useRef<HTMLDivElement | null>(null)
  const inputRef = useRef<HTMLInputElement | null>(null)

  useEffect(() => {
    if (!s.visible || !s.promptOpen) {
      setInstruction('')
      return
    }
    const raf = requestAnimationFrame(() => {
      inputRef.current?.focus()
    })
    return () => cancelAnimationFrame(raf)
  }, [s.visible, s.promptOpen])

  useEffect(() => {
    if (!s.visible || !s.promptOpen) return
    const onPointerDown = (e: MouseEvent) => {
      if (state.submitting) return
      if (bubbleRef.current && bubbleRef.current.contains(e.target as Node)) return
      hideEditorBubble(true)
    }
    document.addEventListener('mousedown', onPointerDown, true)
    return () => document.removeEventListener('mousedown', onPointerDown, true)
  }, [s.visible, s.promptOpen])

  if (!s.visible) return <div id="bubble" hidden />

  const handleOpenPrompt = () => {
    const snap = s.snapshotSelection ? s.snapshotSelection() : null
    setPromptOpen(true, snap)
  }

  const handleCancelPrompt = () => {
    if (s.submitting) return
    const refocus = s.onRefocusEditor
    hideEditorBubble(true)
    refocus?.()
  }

  const handleSubmit = async () => {
    const prompt = instruction.trim()
    if (!prompt || state.submitting) return
    if (!noe.connected) {
      toast('Hearth 内核尚未连接，请稍后再试')
      return
    }

    const snap = state.snapshot
    setSubmitting(true)
    try {
      const prepared = await prepare()
      const { spaceId, workId, work } = prepared || {}
      if (!spaceId || !workId) {
        throw new Error('当前文稿尚未准备就绪，请稍后再试')
      }
      const blockIds = resolveMicroBlockIds(work, snap, prepared)
      if (!blockIds.length) {
        throw new Error('找不到对应的段落，请重新选中正文后再试')
      }
      const prop = await noe.request('agent.micro', {
        spaceId,
        workId,
        blockIds,
        instruction: prompt,
      })
      if (prop) {
        saveProposal(prop)
        update()
      }
      setInstruction('')
      hideEditorBubble(true)
    } catch (err) {
      report(err)
      setSubmitting(false)
      requestAnimationFrame(() => inputRef.current?.focus())
    }
  }

  if (s.promptOpen) {
    const clampedLeft = typeof window !== 'undefined'
      ? Math.max(8, Math.min(window.innerWidth - 368, s.left))
      : s.left
    return (
      <div
        ref={bubbleRef}
        id="bubble"
        className="is-prompting"
        style={{
          top: `${s.top}px`,
          left: `${clampedLeft}px`,
          width: 'min(360px, calc(100vw - 16px))',
          padding: '5px 6px 5px 10px',
          gap: 6,
        }}
      >
        <Sparkles size={13} style={{ flexShrink: 0, opacity: 0.9 }} />
        <input
          ref={inputRef}
          type="text"
          value={instruction}
          disabled={s.submitting}
          placeholder="告诉 Susie 怎么改这段…"
          aria-label="告诉 Susie 怎么改这段"
          onChange={e => setInstruction(e.target.value)}
          onKeyDown={e => {
            e.stopPropagation()
            if (e.key === 'Escape') {
              e.preventDefault()
              handleCancelPrompt()
              return
            }
            if (e.key === 'Enter' && !e.nativeEvent.isComposing && e.keyCode !== 229) {
              e.preventDefault()
              void handleSubmit()
            }
          }}
          style={{
            flex: 1,
            minWidth: 0,
            border: 0,
            outline: 0,
            background: 'transparent',
            color: 'inherit',
            fontSize: 12.5,
            lineHeight: 1.4,
            padding: '2px 0',
          }}
        />
        <button
          type="button"
          className="askAI"
          disabled={s.submitting || !instruction.trim()}
          title="提交改写"
          aria-label="提交改写"
          onMouseDown={e => e.preventDefault()}
          onClick={() => void handleSubmit()}
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 4,
            padding: '4px 8px',
            opacity: s.submitting || !instruction.trim() ? 0.55 : 1,
          }}
        >
          {s.submitting ? <Loader2 size={13} style={{ animation: 'nf-storage-spin 0.9s linear infinite' }} /> : <ArrowUp size={13} />}
        </button>
        <button
          type="button"
          disabled={s.submitting}
          title="取消 (Esc)"
          aria-label="取消改写"
          onMouseDown={e => e.preventDefault()}
          onClick={handleCancelPrompt}
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '4px 5px',
          }}
        >
          <X size={13} />
        </button>
      </div>
    )
  }

  return (
    <div ref={bubbleRef} id="bubble" style={{ top: `${s.top}px`, left: `${s.left}px` }}>
      {FORMAT_ITEMS.map(item => {
        const selected = !!(item.tag && s.marks[item.tag])
        return (
          <button
            key={item.key}
            type="button"
            className={selected ? 'selected' : undefined}
            onMouseDown={e => e.preventDefault()}
            onClick={() => (item.key === 'link' ? s.onLink() : s.onFormat(item.key))}
          >
            {item.label}
          </button>
        )
      })}
      <button
        type="button"
        className="askAI"
        onMouseDown={e => e.preventDefault()}
        onClick={handleOpenPrompt}
        style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}
      >
        <Sparkles size={12} />
        <span>改写 / 指示 Susie</span>
      </button>
    </div>
  )
}
