/**
 * React Find & Replace Bar (web/components/EditorFindBar.tsx)
 *
 * Replaces imperative `#findbar` DOM listeners inside `web/editor.js` while
 * preserving exact DOM ids (`#findbar`, `#needle`, `#found`, `#prevHit`,
 * `#nextHit`, `#hideFind`, `#replacement`, `#replace`, `#allHits`) for CSS
 * and keyboard compatibility.
 */
import React, { useEffect, useRef, useSyncExternalStore } from 'react'
import { closeHistory } from '@tiptap/pm/history'

interface Hit {
  from: number
  to: number
}

interface FindState {
  open: boolean
  needle: string
  replacement: string
  matches: Hit[]
  hitIndex: number
  focusToken: number
}

let activeEditor: any = null
let state: FindState = {
  open: false,
  needle: '',
  replacement: '',
  matches: [],
  hitIndex: 0,
  focusToken: 0,
}

const listeners = new Set<() => void>()
function emit(): void {
  for (const fn of listeners) fn()
}

function collectMatches(editor: any, q: string): Hit[] {
  const out: Hit[] = []
  if (!editor || editor.isDestroyed || !q) return out
  editor.state.doc.descendants((n: any, p: number) => {
    if (!n.isTextblock) return
    const s = n.textBetween(0, n.content.size, '', '\ufffc')
    for (let i = 0; (i = s.indexOf(q, i)) >= 0; i += q.length) {
      out.push({ from: p + 1 + i, to: p + 1 + i + q.length })
    }
  })
  return out
}

function locateHit(delta = 0, qOverride?: string): void {
  const q = qOverride !== undefined ? qOverride : state.needle
  const matches = collectMatches(activeEditor, q)
  let nextIdx = matches.length ? (state.hitIndex + delta + matches.length) % matches.length : 0
  if (delta === 0 && matches.length && state.hitIndex < matches.length) {
    nextIdx = state.hitIndex
  }
  state = { ...state, needle: q, matches, hitIndex: nextIdx }
  emit()
  if (matches.length && activeEditor && !activeEditor.isDestroyed) {
    const hit = matches[nextIdx]
    activeEditor.commands.setTextSelection(hit)
    activeEditor.view.domAtPos(hit.from).node.parentElement?.scrollIntoView({ block: 'nearest' })
    activeEditor.commands.scrollIntoView()
  }
}

function replaceHits(every: boolean): void {
  if (!activeEditor || activeEditor.isDestroyed) return
  const matches = collectMatches(activeEditor, state.needle)
  if (!matches.length) {
    state = { ...state, matches: [], hitIndex: 0 }
    emit()
    return
  }
  const idx = state.hitIndex < matches.length ? state.hitIndex : 0
  const targets = every ? [...matches].reverse() : [matches[idx]]
  const tr = activeEditor.state.tr
  for (const m of targets) {
    tr.insertText(state.replacement, m.from, m.to)
  }
  activeEditor.view.dispatch(closeHistory(tr))
  locateHit(0)
}

export function openEditorFindBar(editor: any): void {
  activeEditor = editor
  const matches = collectMatches(editor, state.needle)
  const hitIndex = matches.length ? Math.min(state.hitIndex, matches.length - 1) : 0
  state = { ...state, open: true, matches, hitIndex, focusToken: state.focusToken + 1 }
  emit()
  if (matches.length && editor && !editor.isDestroyed) {
    const hit = matches[hitIndex]
    editor.commands.setTextSelection(hit)
    editor.view.domAtPos(hit.from).node.parentElement?.scrollIntoView({ block: 'nearest' })
    editor.commands.scrollIntoView()
  }
}

export function closeEditorFindBar(refocus = false): void {
  if (!state.open) return
  state = { ...state, open: false }
  emit()
  if (refocus && activeEditor && !activeEditor.isDestroyed) {
    activeEditor.commands.focus()
  }
}

export function isEditorFindBarOpen(): boolean {
  return state.open
}

export function rescanEditorFindBar(editor?: any): void {
  if (editor) activeEditor = editor
  if (!state.open) return
  const matches = collectMatches(activeEditor, state.needle)
  const hitIndex = matches.length ? Math.min(state.hitIndex, matches.length - 1) : 0
  if (matches.length === state.matches.length && hitIndex === state.hitIndex) return
  state = { ...state, matches, hitIndex }
  emit()
}

const subscribe = (fn: () => void): (() => void) => {
  listeners.add(fn)
  return () => { listeners.delete(fn) }
}
const getSnapshot = (): FindState => state

export function EditorFindBar() {
  const s = useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
  const needleRef = useRef<HTMLInputElement | null>(null)

  useEffect(() => {
    if (s.open) {
      needleRef.current?.focus()
      needleRef.current?.select()
    }
  }, [s.open, s.focusToken])

  return (
    <div
      id="findbar"
      hidden={!s.open}
      role="search"
      aria-label="查找与替换"
      onKeyDown={e => {
        if (e.key === 'Escape') {
          e.preventDefault()
          closeEditorFindBar(true)
        } else if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
          e.preventDefault()
          locateHit(e.shiftKey ? -1 : 1)
        }
      }}
    >
      <div className="nf-find-row">
        <input
          ref={needleRef}
          id="needle"
          placeholder="查找正文…"
          aria-label="查找正文"
          value={s.needle}
          onChange={e => {
            state = { ...state, hitIndex: 0 }
            locateHit(0, e.target.value)
          }}
        />
        <span id="found">{(s.matches.length ? s.hitIndex + 1 : 0)}/{s.matches.length}</span>
        <button id="prevHit" type="button" title="上一个 (⇧↩)" aria-label="上一个" onClick={() => locateHit(-1)}>↑</button>
        <button id="nextHit" type="button" title="下一个 (↩)" aria-label="下一个" onClick={() => locateHit(1)}>↓</button>
        <button id="hideFind" type="button" title="收起 (Esc)" aria-label="收起" onClick={() => closeEditorFindBar(false)}>×</button>
      </div>
      <div className="nf-find-row">
        <input
          id="replacement"
          aria-label="替换内容"
          placeholder="替换为…"
          value={s.replacement}
          onChange={e => {
            state = { ...state, replacement: e.target.value }
            emit()
          }}
        />
        <button id="replace" type="button" onClick={() => replaceHits(false)}>替换</button>
        <button id="allHits" type="button" onClick={() => replaceHits(true)}>全部</button>
      </div>
    </div>
  )
}
