/**
 * React Selection Formatting Bubble Toolbar (web/components/EditorSelectionBubble.tsx)
 *
 * Replaces imperative DOM creation (`bubble.replaceChildren()`) in `web/editor.js`
 * with a clean declarative React 19 component rendered inside `EditorStudioPane`.
 */
import React, { useSyncExternalStore } from 'react'

export interface EditorBubbleMarks {
  bold: boolean
  italic: boolean
  underline: boolean
  strike: boolean
  highlight: boolean
  heading: boolean
  link: boolean
}

export interface EditorBubblePayload {
  top: number
  left: number
  marks: EditorBubbleMarks
  connected: boolean
  onFormat: (key: string) => void
  onLink: () => void
  onAsk: () => void
}

interface EditorBubbleState extends EditorBubblePayload {
  visible: boolean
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
  top: 0,
  left: 0,
  marks: DEFAULT_MARKS,
  connected: false,
  onFormat: () => {},
  onLink: () => {},
  onAsk: () => {},
}

const listeners = new Set<() => void>()
function emit(): void {
  for (const fn of listeners) fn()
}

export function updateEditorBubble(payload: EditorBubblePayload): void {
  state = { ...payload, visible: true }
  emit()
}

export function hideEditorBubble(): void {
  if (!state.visible) return
  state = { ...state, visible: false }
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

export function EditorSelectionBubble() {
  const s = useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
  if (!s.visible) return <div id="bubble" hidden />
  return (
    <div id="bubble" style={{ top: `${s.top}px`, left: `${s.left}px` }}>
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
        onClick={() => s.onAsk()}
      >
        {s.connected ? '问 Noe' : '问 AI'}
      </button>
    </div>
  )
}
