/**
 * NoefLare Motion 12 Unified Animation Helpers (web/motion.js)
 *
 * Wraps the already-bundled vanilla Motion 12.43.0 (`web/vendor/motion.js`)
 * with zero extra bundle overhead, full `prefers-reduced-motion` compliance,
 * clean interruption/cancellation, and React 19 primitives (`MotionCollapse`, `usePresence`).
 */
import React, { useEffect, useState } from 'react'
import * as Collapsible from '@radix-ui/react-collapsible'
import * as MotionMod from './vendor/motion.js'

export const M = MotionMod?.animate
  ? MotionMod
  : (typeof globalThis !== 'undefined' && globalThis.Motion?.animate ? globalThis.Motion : null)

export const prefersReducedMotion = () =>
  typeof window !== 'undefined' &&
  !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

const activeAnims = new WeakMap()
const colAnims = new Map()

export function cancelAnim(el) {
  if (!el) return
  const prev = activeAnims.get(el)
  if (prev) {
    activeAnims.delete(el)
    try { prev.stop?.() } catch {}
    try { prev.cancel?.() } catch {}
  }
}

export function animateEnter(el, keyframes, opts = {}) {
  if (!el || !M?.animate || prefersReducedMotion()) return null
  cancelAnim(el)
  const { clearProps = ['transform', 'opacity'], ...animOpts } = opts
  try {
    const anim = M.animate(el, keyframes, animOpts)
    activeAnims.set(el, anim)
    anim?.finished?.then(() => {
      if (activeAnims.get(el) === anim) {
        activeAnims.delete(el)
        // Cancel WAAPI fill:"both" layer so inline styles & subsequent animations are never locked
        try { anim.cancel?.() } catch {}
        if (clearProps?.includes('transform')) el.style.transform = ''
        if (clearProps?.includes('opacity')) el.style.opacity = ''
      }
    }).catch(() => {})
    return anim
  } catch {
    return null
  }
}

export function animateExit(el, keyframes, opts = {}) {
  if (!el || !M?.animate || prefersReducedMotion()) return Promise.resolve()
  cancelAnim(el)
  return new Promise(resolve => {
    let settled = false
    const done = () => {
      if (settled) return
      settled = true
      resolve()
    }
    try {
      const anim = M.animate(el, keyframes, opts)
      activeAnims.set(el, anim)
      const fallbackMs = Math.max(180, Math.round(((opts.visualDuration || opts.duration || 0.14) * 1000) + 90))
      const timer = setTimeout(done, fallbackMs)
      if (anim?.finished?.then) {
        anim.finished.then(() => {
          clearTimeout(timer)
          done()
        }).catch(() => {
          clearTimeout(timer)
          done()
        })
      } else {
        clearTimeout(timer)
        done()
      }
    } catch {
      done()
    }
  })
}

export function clearMotionStyles(el, props = ['transform', 'opacity', 'width', 'height', 'overflow']) {
  if (!el) return
  for (const p of props) el.style[p] = ''
}

/**
 * Stop any active column spring animation (called immediately when pointer drag begins).
 */
export function stopAllColumnSprings() {
  for (const [, entry] of colAnims) {
    try { entry.anim?.stop?.() } catch {}
    if (entry.paneEl) {
      entry.paneEl.removeAttribute('data-nf-animating')
      entry.paneEl.style.opacity = ''
      entry.paneEl.style.width = ''
      entry.paneEl.style.removeProperty('--nf-pane-target-w')
    }
  }
  colAnims.clear()
}

/**
 * Animate a workbench split column's CSS width variable & optional collapse/expand fade
 * using a damped Motion 12 numeric spring. Never runs during active pointer dragging.
 */
export function animateColumnSpring({
  key,
  appEl,
  paneEl,
  cssVar,
  fromPx,
  toPx,
  targetContentPx = 0,
  collapsing = false,
  expanding = false,
  onFinish,
}) {
  if (!appEl || !cssVar) return
  const prev = colAnims.get(key)
  if (prev) {
    colAnims.delete(key)
    try { prev.anim?.stop?.() } catch {}
    if (prev.paneEl && prev.paneEl !== paneEl) {
      prev.paneEl.removeAttribute('data-nf-animating')
      prev.paneEl.style.opacity = ''
      prev.paneEl.style.width = ''
      prev.paneEl.style.removeProperty('--nf-pane-target-w')
    }
  }

  const finishImmediate = () => {
    appEl.style.setProperty(cssVar, `${Math.round(toPx)}px`)
    if (paneEl) {
      paneEl.removeAttribute('data-nf-animating')
      paneEl.style.opacity = ''
      paneEl.style.width = ''
      paneEl.style.removeProperty('--nf-pane-target-w')
    }
    onFinish?.()
  }

  if (
    !M?.animate ||
    prefersReducedMotion() ||
    document.body.classList.contains('nf-resizing') ||
    Math.abs(toPx - fromPx) < 1
  ) {
    finishImmediate()
    return
  }

  if (paneEl && (collapsing || expanding)) {
    const contentW = Math.round(targetContentPx || Math.max(fromPx, toPx))
    paneEl.style.setProperty('--nf-pane-target-w', `${contentW}px`)
    paneEl.setAttribute('data-nf-animating', '1')
    paneEl.style.width = `${Math.round(fromPx)}px`
    paneEl.style.opacity = expanding ? '0' : '1'
  }

  const startOp = expanding ? 0 : (collapsing ? 1 : null)
  const endOp = expanding ? 1 : (collapsing ? 0 : null)
  const span = toPx - fromPx

  const entry = { anim: null, paneEl }
  colAnims.set(key, entry)

  let cleaned = false
  const cleanup = () => {
    if (cleaned) return
    cleaned = true
    if (colAnims.get(key) === entry) colAnims.delete(key)
    if (paneEl) {
      paneEl.removeAttribute('data-nf-animating')
      paneEl.style.opacity = ''
      paneEl.style.width = ''
      paneEl.style.removeProperty('--nf-pane-target-w')
    }
    if (!collapsing) {
      appEl.style.setProperty(cssVar, `${Math.round(toPx)}px`)
    }
    onFinish?.()
  }

  try {
    const anim = M.animate(fromPx, toPx, {
      type: M.spring || 'spring',
      bounce: 0.06,
      visualDuration: 0.22,
      onUpdate: latest => {
        if (document.body.classList.contains('nf-resizing')) {
          try { anim.stop?.() } catch {}
          cleanup()
          return
        }
        const w = Math.max(0, latest)
        if (paneEl && (collapsing || expanding)) {
          paneEl.style.width = `${w.toFixed(1)}px`
        } else {
          appEl.style.setProperty(cssVar, `${w.toFixed(1)}px`)
        }
        if (paneEl && startOp !== null && Math.abs(span) > 0.5) {
          const t = Math.max(0, Math.min(1, (latest - fromPx) / span))
          paneEl.style.opacity = String(startOp + (endOp - startOp) * t)
        }
      },
      onComplete: cleanup,
    })
    entry.anim = anim
    anim?.finished?.then(cleanup).catch(cleanup)
  } catch {
    cleanup()
  }
}

/**
 * Lightweight presence hook for modal/overlay exit animations without `motion/react`.
 */
export function usePresence(open) {
  const [rendered, setRendered] = useState(!!open)
  useEffect(() => {
    if (open) setRendered(true)
  }, [open])
  const doneExit = () => setRendered(false)
  return { rendered: open || rendered, exiting: rendered && !open, doneExit }
}

/**
 * Declarative zero-flash height + opacity accordion powered by Radix Collapsible.
 * Radix `<Presence>` keeps the closing animation locked at `height: 0; opacity: 0`
 * (via CSS `forwards`) until unmount completes, eliminating any snap-back frame.
 */
export function MotionCollapse({ open, className = '', children }) {
  return React.createElement(
    Collapsible.Root,
    { open: !!open, style: { display: 'contents' } },
    React.createElement(
      Collapsible.Content,
      { className: 'nf-collapse-shell' },
      React.createElement('div', { className: className || undefined }, children)
    )
  )
}
