/**
 * React Selection Formatting Bubble Toolbar + Precision Character-Range Inline Edit
 * (web/components/EditorSelectionBubble.tsx)
 *
 * 3-phase modular state machine (`toolbar` -> `prompt` -> `preview`):
 * 1. `toolbar`: standard formatting buttons + `改写`.
 * 2. `prompt`: locks ProseMirror `Decoration.inline` on exact `{ from, to }` so the
 *    highlighted target words stay clearly visible even on editor blur, anchors cleanly
 *    BELOW `rectBottom + 12px` (never covering the selected words or preceding lines),
 *    and calls `agent.selectionEdit` with exact `selectedText` + surrounding context.
 * 3. `preview`: renders the proposed replacement right below the highlighted target
 *    with one-click `✓ 替换 (Enter)` / `↻ 重试` / `✕ 放弃 (Esc)` applying an atomic
 *    single-step ProseMirror replacement on `{ from, to }` (`⌘Z` undoable).
 */
import React, { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { ArrowUp, Check, Loader2, RotateCcw, Sparkles, X } from 'lucide-react'
import { noe } from '../hearth.js'
import { desk as d } from '../services/desk.js'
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
  beforeContext?: string
  afterContext?: string
  title?: string
  paragraphTexts?: string[]
  paragraphIndices?: number[]
  noHeading?: boolean
}

export interface EditorBubblePayload {
  top: number
  left: number
  rectTop?: number
  rectBottom?: number
  rectLeft?: number
  rectWidth?: number
  marks: EditorBubbleMarks
  connected: boolean
  onFormat: (key: string) => void
  onLink: () => void
  onAsk?: () => void
  snapshotSelection?: () => EditorSelectionSnapshot | null
  setSelectionLock?: (range: { from: number; to: number } | null) => void
  replaceSelectionRange?: (from: number, to: number, replacementText: string) => boolean
  onRefocusEditor?: () => void
}

type BubblePhase = 'toolbar' | 'prompt' | 'preview'

interface EditorBubbleState extends EditorBubblePayload {
  visible: boolean
  phase: BubblePhase
  submitting: boolean
  snapshot: EditorSelectionSnapshot | null
  replacement: string
  lastInstruction: string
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
  phase: 'toolbar',
  submitting: false,
  snapshot: null,
  replacement: '',
  lastInstruction: '',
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
  return state.visible && (state.phase !== 'toolbar' || state.submitting)
}

export function updateEditorBubble(payload: EditorBubblePayload): void {
  if (isEditorBubbleInteracting()) return
  state = {
    ...state,
    ...payload,
    visible: true,
    phase: 'toolbar',
    submitting: false,
    replacement: '',
  }
  emit()
}

export function hideEditorBubble(force = false): void {
  if (!state.visible) return
  if (!force && isEditorBubbleInteracting()) return
  try { state.setSelectionLock?.(null) } catch {}
  state = {
    ...state,
    visible: false,
    phase: 'toolbar',
    submitting: false,
    snapshot: null,
    replacement: '',
    lastInstruction: '',
  }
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

function computeSafeFloatingCoords(
  s: EditorBubbleState,
  boxWidth: number,
  estHeight: number,
): { top: number; left: number } {
  const vw = typeof window !== 'undefined' ? window.innerWidth : 1280
  const vh = typeof window !== 'undefined' ? window.innerHeight : 800
  const pad = 12
  const anchorLeft = typeof s.rectLeft === 'number'
    ? s.rectLeft + (s.rectWidth || 0) / 2 - boxWidth / 2
    : s.left
  const left = Math.max(pad, Math.min(vw - boxWidth - pad, anchorLeft))

  const rectBottom = typeof s.rectBottom === 'number' ? s.rectBottom : s.top + 38
  const rectTop = typeof s.rectTop === 'number' ? s.rectTop : s.top
  // Prefer anchoring BELOW the highlighted phrase so target text and preceding lines stay 100% readable
  const belowTop = rectBottom + 12
  if (belowTop + estHeight <= vh - pad) {
    return { top: Math.max(pad, belowTop), left }
  }
  const aboveTop = rectTop - estHeight - 12
  return { top: Math.max(pad, aboveTop), left }
}

export function EditorSelectionBubble() {
  const s = useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
  const [instruction, setInstruction] = useState('')
  const bubbleRef = useRef<HTMLDivElement | null>(null)
  const inputRef = useRef<HTMLInputElement | null>(null)

  useEffect(() => {
    if (!s.visible || s.phase === 'toolbar') {
      setInstruction('')
      return
    }
    if (s.phase === 'prompt') {
      const raf = requestAnimationFrame(() => {
        inputRef.current?.focus()
      })
      return () => cancelAnimationFrame(raf)
    }
  }, [s.visible, s.phase])

  // Close when clicking outside prompt/preview
  useEffect(() => {
    if (!s.visible || s.phase === 'toolbar') return
    const onPointerDown = (e: MouseEvent) => {
      if (state.submitting) return
      if (bubbleRef.current && bubbleRef.current.contains(e.target as Node)) return
      hideEditorBubble(true)
    }
    document.addEventListener('mousedown', onPointerDown, true)
    return () => document.removeEventListener('mousedown', onPointerDown, true)
  }, [s.visible, s.phase])

  // Keyboard shortcuts in preview phase: Enter accepts replacement, Esc discards
  useEffect(() => {
    if (!s.visible || s.phase !== 'preview') return
    const onKeyDown = (e: KeyboardEvent) => {
      if (state.submitting) return
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        const refocus = state.onRefocusEditor
        hideEditorBubble(true)
        refocus?.()
      } else if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
        e.preventDefault()
        e.stopPropagation()
        applyReplacement()
      }
    }
    document.addEventListener('keydown', onKeyDown, true)
    return () => document.removeEventListener('keydown', onKeyDown, true)
  }, [s.visible, s.phase])

  if (!s.visible) return <div id="bubble" hidden />

  const handleOpenPrompt = () => {
    const snap = s.snapshotSelection ? s.snapshotSelection() : null
    if (!snap || !snap.text.trim()) {
      toast('请先选中需要改写的文字')
      return
    }
    s.setSelectionLock?.({ from: snap.from, to: snap.to })
    state = {
      ...state,
      phase: 'prompt',
      submitting: false,
      snapshot: snap,
      replacement: '',
    }
    emit()
  }

  const handleCancel = () => {
    if (state.submitting) return
    const refocus = state.onRefocusEditor
    hideEditorBubble(true)
    refocus?.()
  }

  const runSelectionEdit = async (rawInstruction: string) => {
    const prompt = rawInstruction.trim()
    const snap = state.snapshot
    if (!prompt || !snap || state.submitting) return
    if (!noe.connected) {
      toast('Hearth 内核尚未连接，请稍后再试')
      return
    }

    state = { ...state, submitting: true, lastInstruction: prompt }
    emit()

    try {
      const activeWork = d.current
      const spaceId = activeWork?.hlink?.spaceId || activeWork?.hspace || noe.space?.id || undefined
      const workId = activeWork?.hlink?.id || undefined
      const res = await noe.request('agent.selectionEdit', {
        spaceId,
        workId,
        title: snap.title || activeWork?.title || '',
        selectedText: snap.text,
        beforeContext: snap.beforeContext || '',
        afterContext: snap.afterContext || '',
        instruction: prompt,
      }) as { replacement?: string; truncated?: boolean }

      const replacement = String(res?.replacement || '').trim()
      if (!replacement) {
        throw new Error('没有生成可用内容，请换个说法再试')
      }
      if (!state.visible || state.snapshot !== snap) return

      state = {
        ...state,
        submitting: false,
        phase: 'preview',
        replacement,
      }
      emit()
    } catch (err) {
      report(err)
      state = { ...state, submitting: false, phase: 'prompt' }
      emit()
      requestAnimationFrame(() => inputRef.current?.focus())
    }
  }

  const applyReplacement = () => {
    const snap = state.snapshot
    const rep = state.replacement
    if (!snap || !rep) return
    const ok = state.replaceSelectionRange?.(snap.from, snap.to, rep)
    hideEditorBubble(true)
    if (ok) {
      toast('已替换选区（可按 ⌘Z 撤销）')
    }
  }

  const snippetLabel = s.snapshot?.text
    ? (s.snapshot.text.replace(/\s+/g, ' ').trim().length > 16
      ? s.snapshot.text.replace(/\s+/g, ' ').trim().slice(0, 16) + '…'
      : s.snapshot.text.replace(/\s+/g, ' ').trim())
    : ''

  if (s.phase === 'prompt') {
    const boxW = Math.min(410, (typeof window !== 'undefined' ? window.innerWidth : 1280) - 24)
    const { top, left } = computeSafeFloatingCoords(s, boxW, 92)
    return (
      <div
        ref={bubbleRef}
        id="bubble"
        className="is-prompting"
        style={{ top: `${top}px`, left: `${left}px`, width: `${boxW}px` }}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 6,
            fontSize: 11.5,
            color: 'var(--muted)',
            minWidth: 0,
          }}
        >
          <Sparkles size={12.5} style={{ color: 'var(--point)', flexShrink: 0 }} />
          <span style={{ whiteSpace: 'nowrap', flexShrink: 0 }}>已选</span>
          <span
            style={{
              padding: '1px 7px',
              borderRadius: 6,
              background: 'var(--point-soft)',
              color: 'var(--point)',
              fontWeight: 500,
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
              minWidth: 0,
            }}
            title={s.snapshot?.text || ''}
          >
            「{snippetLabel}」
          </span>
          <button
            type="button"
            disabled={s.submitting}
            title="取消 (Esc)"
            aria-label="取消改写"
            onMouseDown={e => e.preventDefault()}
            onClick={handleCancel}
            style={{
              marginLeft: 'auto',
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              width: 22,
              height: 22,
              padding: 0,
              borderRadius: 6,
              color: 'var(--muted)',
              flexShrink: 0,
            }}
          >
            <X size={13} />
          </button>
        </div>

        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 6,
            padding: '4px 4px 4px 10px',
            borderRadius: 10,
            background: 'var(--bg-subtle)',
            border: '1px solid var(--line-soft)',
          }}
        >
          <input
            ref={inputRef}
            type="text"
            value={instruction}
            disabled={s.submitting}
            placeholder="告诉 Susie 怎么改写或扩写这段…"
            aria-label="告诉 Susie 怎么改写或扩写"
            onChange={e => setInstruction(e.target.value)}
            onKeyDown={e => {
              e.stopPropagation()
              if (e.key === 'Escape') {
                e.preventDefault()
                handleCancel()
                return
              }
              if (e.key === 'Enter' && !e.nativeEvent.isComposing && e.keyCode !== 229) {
                e.preventDefault()
                void runSelectionEdit(instruction)
              }
            }}
            style={{
              flex: 1,
              minWidth: 0,
              border: 0,
              outline: 0,
              background: 'transparent',
              color: 'var(--ink)',
              fontSize: 13,
              lineHeight: 1.45,
              padding: '3px 0',
            }}
          />
          <button
            type="button"
            disabled={s.submitting || !instruction.trim()}
            title="提交 (Enter)"
            aria-label="提交改写"
            onMouseDown={e => e.preventDefault()}
            onClick={() => void runSelectionEdit(instruction)}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              width: 28,
              height: 28,
              padding: 0,
              borderRadius: 8,
              background: 'var(--point)',
              color: '#fff',
              flexShrink: 0,
              opacity: s.submitting || !instruction.trim() ? 0.45 : 1,
            }}
          >
            {s.submitting
              ? <Loader2 size={13.5} style={{ animation: 'nf-storage-spin 0.9s linear infinite' }} />
              : <ArrowUp size={14} />}
          </button>
        </div>
      </div>
    )
  }

  if (s.phase === 'preview') {
    const boxW = Math.min(440, (typeof window !== 'undefined' ? window.innerWidth : 1280) - 24)
    const { top, left } = computeSafeFloatingCoords(s, boxW, 210)
    return (
      <div
        ref={bubbleRef}
        id="bubble"
        className="is-previewing"
        style={{ top: `${top}px`, left: `${left}px`, width: `${boxW}px` }}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 6,
            fontSize: 11.5,
            color: 'var(--muted)',
          }}
        >
          <Sparkles size={12.5} style={{ color: 'var(--point)', flexShrink: 0 }} />
          <span style={{ fontWeight: 500, color: 'var(--ink)' }}>替换为</span>
          <span
            style={{
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
              color: 'var(--faint)',
              minWidth: 0,
              flex: 1,
            }}
            title={s.lastInstruction}
          >
            · {s.lastInstruction}
          </span>
        </div>

        <div
          style={{
            maxHeight: 196,
            overflowY: 'auto',
            overflowX: 'hidden',
            padding: '9px 11px',
            borderRadius: 10,
            background: 'var(--bg-subtle)',
            border: '1px solid var(--line-soft)',
            fontSize: 13.5,
            lineHeight: 1.68,
            color: 'var(--ink)',
            whiteSpace: 'pre-wrap',
            wordBreak: 'break-word',
          }}
        >
          {s.replacement}
        </div>

        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'flex-end',
            gap: 6,
          }}
        >
          <button
            type="button"
            disabled={s.submitting}
            onMouseDown={e => e.preventDefault()}
            onClick={() => {
              setInstruction(s.lastInstruction)
              state = { ...state, phase: 'prompt' }
              emit()
            }}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 4,
              padding: '5px 10px',
              borderRadius: 8,
              fontSize: 12,
              color: 'var(--muted)',
              background: 'var(--bg-subtle)',
              border: '1px solid var(--line-soft)',
            }}
          >
            <span>改指令</span>
          </button>
          <button
            type="button"
            disabled={s.submitting}
            onMouseDown={e => e.preventDefault()}
            onClick={() => void runSelectionEdit(s.lastInstruction)}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 4,
              padding: '5px 10px',
              borderRadius: 8,
              fontSize: 12,
              color: 'var(--muted)',
              background: 'var(--bg-subtle)',
              border: '1px solid var(--line-soft)',
            }}
          >
            <RotateCcw size={12} />
            <span>重试</span>
          </button>
          <button
            type="button"
            disabled={s.submitting}
            onMouseDown={e => e.preventDefault()}
            onClick={handleCancel}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 4,
              padding: '5px 10px',
              borderRadius: 8,
              fontSize: 12,
              color: 'var(--muted)',
            }}
          >
            <span>放弃</span>
          </button>
          <button
            type="button"
            disabled={s.submitting}
            onMouseDown={e => e.preventDefault()}
            onClick={applyReplacement}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 4,
              padding: '5px 12px',
              borderRadius: 8,
              fontSize: 12,
              fontWeight: 500,
              background: 'var(--point)',
              color: '#fff',
            }}
          >
            <Check size={13} />
            <span>替换</span>
          </button>
        </div>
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
        <span>改写</span>
      </button>
    </div>
  )
}
