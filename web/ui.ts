/**
 * NoefLare UI Helpers & Overlay State Bridge (web/ui.ts)
 *
 * Replaces ~340 lines of imperative #menu / #submenu / #dialog / #toast DOM
 * builders with a tiny typed store consumed by `<OverlayHost />` (Radix UI).
 * All existing exported function names stay 100% backwards-compatible.
 */
import type { ReactNode } from 'react'

export const $ = <T extends Element = Element>(s: string): T | null => document.querySelector<T>(s)
export const all = <T extends Element = Element>(s: string): T[] => [...document.querySelectorAll<T>(s)]

export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  text?: string | null,
  cls?: string
): HTMLElementTagNameMap[K] {
  const n = document.createElement(tag)
  if (text != null) n.textContent = text
  if (cls) n.className = cls
  return n
}

export function run(fn: () => unknown): void {
  try {
    Promise.resolve(fn()).catch(report)
  } catch (e) {
    report(e)
  }
}

export function action(node: HTMLElement, fn: (e: MouseEvent) => unknown): void {
  node.onclick = e => run(() => fn(e))
}

export function button(label: string | null | undefined, fn: (e: MouseEvent) => unknown, cls?: string): HTMLButtonElement {
  const b = el('button', label, cls)
  b.type = 'button'
  action(b, fn)
  return b
}

export function place(node: HTMLElement, rect: { left: number; top: number; right: number; bottom: number }, right = false): void {
  const pad = 9
  node.hidden = false
  const { width, height } = node.getBoundingClientRect()
  const x = right ? rect.right - width : rect.left
  const y = rect.bottom + 6 + height > innerHeight - pad && rect.top > innerHeight - rect.bottom
    ? rect.top - height - 6
    : rect.bottom + 6
  node.style.left = Math.max(pad, Math.min(innerWidth - width - pad, x)) + 'px'
  node.style.top = Math.max(pad, Math.min(innerHeight - height - pad, y)) + 'px'
}

/* ---------------- Overlay Reactive Store ---------------- */

export interface OverlayRect {
  left: number
  top: number
  right: number
  bottom: number
  width: number
  height: number
}

export interface NormalizedMenuItem {
  kind: 'item' | 'sep' | 'group'
  label?: string
  onClick?: (() => unknown) | null
  detail?: string
  cls?: string
  icon?: string
  checked?: boolean
  disabled?: boolean
  children?: RawMenuRow[] | (() => RawMenuRow[]) | null
}

export type RawMenuRow =
  | null
  | undefined
  | false
  | string
  | [string, (() => unknown) | null | undefined, string?, string?, string?]
  | {
      label?: string
      onClick?: (() => unknown) | null
      detail?: string
      cls?: string
      icon?: string
      checked?: boolean
      children?: RawMenuRow[] | (() => RawMenuRow[]) | null
    }

export interface MenuState {
  id: number
  rect: OverlayRect
  rows: NormalizedMenuItem[]
  right: boolean
  mode: string
  anchorEl: HTMLElement | null
  hotIndex: number
}

export interface DialogState {
  id: number
  title: string
  content: string | HTMLElement | ReactNode | null | undefined
  ok: string
  initial: string | null
  inputValue: string
}

export interface ToastState {
  msg: string
  visible: boolean
}

export interface OverlaySnapshot {
  toast: ToastState
  menu: MenuState | null
  dialog: DialogState | null
}

let toastState: ToastState = { msg: '', visible: false }
let toastTimer: ReturnType<typeof setTimeout> | null = null
let menuState: MenuState | null = null
let dialogState: DialogState | null = null
let dialogResolver: ((val: any) => void) | null = null
let seq = 0

let snapshot: OverlaySnapshot = { toast: toastState, menu: menuState, dialog: dialogState }
const listeners = new Set<() => void>()

function emit(): void {
  snapshot = { toast: toastState, menu: menuState, dialog: dialogState }
  for (const fn of listeners) {
    try { fn() } catch {}
  }
}

export function subscribeOverlays(fn: () => void): () => void {
  listeners.add(fn)
  return () => { listeners.delete(fn) }
}

export function getOverlaySnapshot(): OverlaySnapshot {
  return snapshot
}

export function toast(msg: unknown): void {
  if (!msg) return
  toastState = { msg: String(msg), visible: true }
  emit()
  if (toastTimer) clearTimeout(toastTimer)
  toastTimer = setTimeout(() => {
    toastState = { ...toastState, visible: false }
    emit()
  }, 2600)
}

export const report = (e: any): void => toast(e?.message || String(e))

export function normalizeMenuRows(rows: RawMenuRow[] = []): NormalizedMenuItem[] {
  const out: NormalizedMenuItem[] = []
  for (const row of rows) {
    if (!row) {
      out.push({ kind: 'sep' })
      continue
    }
    if (typeof row === 'string') {
      out.push({ kind: 'group', label: row })
      continue
    }
    if (Array.isArray(row)) {
      const [label, fn, detail, cls, icon] = row
      out.push({
        kind: 'item',
        label,
        onClick: fn || null,
        detail,
        cls,
        icon,
        checked: detail === '✓',
        disabled: !fn,
        children: null,
      })
      continue
    }
    const hasChildren = !!row.children
    out.push({
      kind: 'item',
      label: row.label,
      onClick: row.onClick || null,
      detail: row.detail,
      cls: row.cls,
      icon: row.icon,
      checked: !!row.checked,
      disabled: !hasChildren && !row.onClick,
      children: row.children || null,
    })
  }
  return out
}

function toRect(anchor: any): OverlayRect {
  const r = anchor?.getBoundingClientRect?.() ?? anchor ?? { left: 16, top: 16, right: 16, bottom: 16, width: 0, height: 0 }
  const left = Number(r.left ?? 0)
  const top = Number(r.top ?? 0)
  const right = Number(r.right ?? left + Number(r.width ?? 0))
  const bottom = Number(r.bottom ?? top + Number(r.height ?? 0))
  return {
    left,
    top,
    right,
    bottom,
    width: Math.max(0, right - left),
    height: Math.max(0, bottom - top),
  }
}

export function getMenuMode(): string {
  return menuState?.mode || ''
}

export function setSuggestHotIndex(idx: number): void {
  if (!menuState || menuState.mode !== 'suggest') return
  menuState = { ...menuState, hotIndex: idx }
  emit()
}

export function handleSuggestKey(e: KeyboardEvent): boolean {
  if (!menuState || menuState.mode !== 'suggest') return false
  const actionables = menuState.rows.filter(r => r.kind === 'item' && !r.disabled)
  if (!actionables.length) return false
  if (e.key === 'Escape') {
    e.preventDefault()
    closeMenu(false)
    return true
  }
  if (!['ArrowDown', 'ArrowUp', 'Enter', 'Tab'].includes(e.key)) return false
  e.preventDefault()
  if (e.key === 'Enter' || e.key === 'Tab') {
    const idx = Math.max(0, Math.min(actionables.length - 1, menuState.hotIndex))
    const picked = actionables[idx]
    closeMenu(false)
    if (picked?.onClick) run(() => picked.onClick!())
    return true
  }
  const delta = e.key === 'ArrowDown' ? 1 : -1
  const next = (menuState.hotIndex + delta + actionables.length) % actionables.length
  menuState = { ...menuState, hotIndex: next }
  emit()
  return true
}

export function closeMenu(restoreFocus = false, _immediate = false): void {
  if (!menuState) return
  const prevAnchor = menuState.anchorEl
  menuState = null
  emit()
  if (restoreFocus && prevAnchor && typeof prevAnchor.focus === 'function' && prevAnchor.isConnected) {
    requestAnimationFrame(() => prevAnchor.focus({ preventScroll: true }))
  }
}

export function openMenu(anchor: any, rows: RawMenuRow[], right = false, mode = 'menu'): void {
  const norm = normalizeMenuRows(rows)
  const anchorEl = anchor?.nodeType === 1 ? (anchor as HTMLElement) : null
  const firstActionable = norm.findIndex(r => r.kind === 'item' && !r.disabled)
  menuState = {
    id: ++seq,
    rect: toRect(anchor),
    rows: norm,
    right,
    mode,
    anchorEl,
    hotIndex: firstActionable >= 0 ? 0 : -1,
  }
  emit()
}

if (typeof window !== 'undefined') {
  window.addEventListener('resize', () => closeMenu(false, true))
}

export function isDialogOpen(): boolean {
  return !!dialogState
}

export function setDialogInputValue(val: string): void {
  if (!dialogState) return
  dialogState = { ...dialogState, inputValue: val }
  emit()
}

export function closeDialog(code: 'ok' | 'cancel' = 'cancel'): void {
  if (!dialogState) return
  const cur = dialogState
  const resolve = dialogResolver
  dialogState = null
  dialogResolver = null
  emit()
  if (resolve) {
    resolve(code === 'ok' ? (cur.initial != null ? cur.inputValue : true) : null)
  }
}

export function dialog(
  title: string,
  content?: string | HTMLElement | ReactNode | null,
  ok = '确定',
  initial?: string | null
): Promise<any> {
  if (dialogResolver) {
    const prev = dialogResolver
    dialogResolver = null
    prev(null)
  }
  return new Promise(resolve => {
    dialogResolver = resolve
    dialogState = {
      id: ++seq,
      title,
      content: content ?? null,
      ok,
      initial: initial != null ? String(initial) : null,
      inputValue: initial != null ? String(initial) : '',
    }
    emit()
  })
}
