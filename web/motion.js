/**
 * NoefLare Motion 12 Unified Animation Helpers (web/motion.js)
 *
 * Wraps the already-bundled vanilla Motion 12.43.0 (`web/vendor/motion.js`)
 * with zero extra bundle overhead, full `prefers-reduced-motion` compliance,
 * clean interruption/cancellation, and React 19 primitives (`MotionCollapse`, `usePresence`).
 */
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react'
import * as Collapsible from '@radix-ui/react-collapsible'
import * as MotionMod from './vendor/motion.js'

export const M = MotionMod?.animate
  ? MotionMod
  : (typeof globalThis !== 'undefined' && globalThis.Motion?.animate ? globalThis.Motion : null)

export const prefersReducedMotion = () =>
  typeof window !== 'undefined' &&
  !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

const activeAnims = new WeakMap()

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

/**
 * Interruptible directional spring transition powered by bundled Motion 12 (`M.animate`).
 * Safe under rapid clicks: cancels any in-flight WAAPI animation before starting the next.
 */
export function animateDirectionalEnter(el, direction = 1, opts = {}) {
  if (!el || !M?.animate || prefersReducedMotion()) return null
  const dir = direction === 0 ? 0 : (direction > 0 ? 1 : -1)
  const distance = typeof opts.distance === 'number' ? opts.distance : 16
  const fromScale = typeof opts.scale === 'number' ? opts.scale : 0.94
  const fromOpacity = typeof opts.opacity === 'number' ? opts.opacity : 0
  const keyframes = {
    transform: [
      `translate3d(${dir * distance}px, 0, 0) scale(${fromScale})`,
      'translate3d(0px, 0, 0) scale(1)',
    ],
    opacity: [fromOpacity, 1],
  }
  const animOpts = opts.duration
    ? { duration: opts.duration, easing: opts.easing || [0.22, 1, 0.36, 1] }
    : { type: M.spring || 'spring', bounce: opts.bounce ?? 0.14, visualDuration: opts.visualDuration ?? 0.18 }
  return animateEnter(el, keyframes, animOpts)
}

/**
 * Reusable directional / cross-fade switch container powered by Motion 12 (`M.animate`).
 * - `variant="slide"`: directional spring slide + subtle scale (`x: dir*16 -> 0`, `scale: 0.94 -> 1`, ~180ms)
 * - `variant="micro-slide"`: crisp 150ms fade + subtle horizontal micro-slide for tab list panels
 * - `variant="fade"`: subtle 150ms opacity cross-transition with zero layout jump
 */
export function MotionSwitch({
  switchKey,
  direction = 1,
  variant = 'slide',
  className = '',
  style,
  children,
}) {
  const ref = useRef(null)
  const prevKeyRef = useRef(switchKey)

  useLayoutEffect(() => {
    if (prevKeyRef.current === switchKey) return
    prevKeyRef.current = switchKey
    const el = ref.current
    if (!el || !M?.animate || prefersReducedMotion()) return
    if (variant === 'fade') {
      animateEnter(el, { opacity: [0.32, 1] }, { duration: 0.15, easing: 'ease-out', clearProps: ['opacity'] })
      return
    }
    if (variant === 'micro-slide') {
      const dir = direction === 0 ? 0 : (direction > 0 ? 1 : -1)
      animateEnter(
        el,
        {
          transform: [`translate3d(${dir * 8}px, 0, 0)`, 'translate3d(0px, 0, 0)'],
          opacity: [0, 1],
        },
        { duration: 0.15, easing: [0.22, 1, 0.36, 1] }
      )
      return
    }
    animateDirectionalEnter(el, direction, { distance: 16, scale: 0.94, opacity: 0, visualDuration: 0.18, bounce: 0.14 })
  }, [switchKey])

  return React.createElement(
    'div',
    { ref, className: className || undefined, style },
    children
  )
}

/**
 * Unified critically-damped Motion 12 collapsible column primitive (`web/motion.js`).
 * Drives smooth enter & exit spring transitions for ALL left secondary sidebars
 * (`对话` / `伙伴` / `插件`) and right floating inspector sheets (`收件箱` / `浏览器`):
 * - Zero text reflow squash (locks inner pane width during open/close glide)
 * - Interruptible under rapid clicks (springs cleanly from current live pixel width)
 * - Immediately yields to pointer-drag resizers (`body.nf-resizing`)
 * - Respects `prefers-reduced-motion`
 *
 * @param {{
 *   open: boolean,
 *   width: number,
 *   side?: 'left' | 'right',
 *   id?: string,
 *   className?: string,
 *   ariaLabel?: string,
 *   unmountOnClose?: boolean,
 *   style?: any,
 *   onFinish?: () => void,
 *   children?: any,
 * }} props
 */
export function AnimatedColumn({
  open,
  width = 240,
  side = 'left',
  id,
  className = '',
  ariaLabel,
  unmountOnClose = false,
  style,
  onFinish,
  children,
}) {
  const outerRef = useRef(null)
  const innerRef = useRef(null)
  const animRef = useRef(null)
  const mountedOnceRef = useRef(false)
  const prevOpenRef = useRef(!!open)
  const onFinishRef = useRef(onFinish)
  onFinishRef.current = onFinish

  const [rendered, setRendered] = useState(!!open)
  const [phase, setPhase] = useState(() => (open ? 'open' : 'closed')) // 'open' | 'opening' | 'closing' | 'closed'

  useLayoutEffect(() => {
    const wantOpen = !!open
    const prevOpen = prevOpenRef.current
    prevOpenRef.current = wantOpen

    if (!mountedOnceRef.current) {
      mountedOnceRef.current = true
      setRendered(wantOpen)
      setPhase(wantOpen ? 'open' : 'closed')
      return
    }
    if (wantOpen === prevOpen) return

    if (wantOpen) {
      setRendered(true)
      setPhase('opening')
    } else {
      setPhase('closing')
    }
  }, [open])

  useLayoutEffect(() => {
    if (phase !== 'opening' && phase !== 'closing') return
    const outer = outerRef.current
    const inner = innerRef.current
    if (!outer) {
      if (phase === 'closing') {
        setPhase('closed')
        if (unmountOnClose) setRendered(false)
      } else {
        setPhase('open')
      }
      return
    }

    if (animRef.current) {
      try { animRef.current.stop?.() } catch {}
      animRef.current = null
    }

    const isOpening = phase === 'opening'
    const liveW = Math.round(outer.getBoundingClientRect().width)
    const targetW = Math.max(120, Math.round(Number(width) || 240))
    const fromPx = isOpening ? (liveW > 1 && liveW < targetW ? liveW : 0) : (liveW > 1 ? liveW : targetW)
    const toPx = isOpening ? targetW : 0
    const lockInnerW = Math.max(fromPx, toPx, targetW)
    const shiftSign = side === 'right' ? 1 : -1

    const clearLocks = () => {
      outer.removeAttribute('data-nf-animating')
      outer.style.width = ''
      outer.style.minWidth = ''
      outer.style.maxWidth = ''
      outer.style.opacity = ''
      outer.style.pointerEvents = ''
      outer.style.display = ''
      if (inner) {
        inner.style.width = ''
        inner.style.minWidth = ''
        inner.style.transform = ''
        inner.style.opacity = ''
      }
    }

    const finish = () => {
      animRef.current = null
      if (isOpening) {
        clearLocks()
        setPhase('open')
      } else {
        // Lock collapsed visual state synchronously BEFORE React commits `phase === 'closed'`
        // so the browser NEVER paints a 1-frame snap-back flash at full width!
        outer.style.width = '0px'
        outer.style.minWidth = '0px'
        outer.style.opacity = '0'
        outer.style.display = 'none'
        outer.style.pointerEvents = 'none'
        outer.removeAttribute('data-nf-animating')
        if (inner) {
          inner.style.opacity = '0'
        }
        setPhase('closed')
        if (unmountOnClose) setRendered(false)
      }
      onFinishRef.current?.()
    }

    if (
      !M?.animate ||
      prefersReducedMotion() ||
      document.body.classList.contains('nf-resizing') ||
      Math.abs(toPx - fromPx) < 1
    ) {
      finish()
      return
    }

    // Lock inner column width so children NEVER squash/reflow during glide
    outer.style.display = ''
    outer.setAttribute('data-nf-animating', '1')
    outer.style.width = `${fromPx}px`
    outer.style.minWidth = '0px'
    outer.style.maxWidth = 'none'
    outer.style.opacity = isOpening ? '1' : ''
    outer.style.pointerEvents = isOpening ? '' : 'none'
    if (inner) {
      inner.style.width = `${lockInnerW}px`
      inner.style.minWidth = `${lockInnerW}px`
      inner.style.opacity = isOpening ? '0' : '1'
      inner.style.transform = isOpening ? `translate3d(${shiftSign * 10}px, 0, 0)` : 'translate3d(0px, 0, 0)'
    }

    const span = toPx - fromPx
    let settled = false
    const done = () => {
      if (settled) return
      settled = true
      finish()
    }

    try {
      const anim = M.animate(fromPx, toPx, {
        type: M.spring || 'spring',
        bounce: 0,
        visualDuration: isOpening ? 0.21 : 0.18,
        onUpdate: latest => {
          if (document.body.classList.contains('nf-resizing')) {
            try { anim.stop?.() } catch {}
            done()
            return
          }
          const w = Math.max(0, latest)
          outer.style.width = `${w.toFixed(1)}px`
          if (Math.abs(span) > 0.5) {
            const p = Math.max(0, Math.min(1, (latest - fromPx) / span))
            const op = isOpening ? Math.min(1, p * 1.25) : Math.max(0, 1 - p * 1.15)
            const dx = isOpening ? (1 - p) * 10 * shiftSign : p * 8 * shiftSign
            if (inner) {
              inner.style.opacity = op.toFixed(3)
              inner.style.transform = `translate3d(${dx.toFixed(1)}px, 0, 0)`
            }
            // Fade outer border smoothly at the very end of collapse so zero 2px border flash remains
            if (!isOpening && p > 0.72) {
              outer.style.opacity = Math.max(0, (1 - p) / 0.28).toFixed(3)
            } else {
              outer.style.opacity = ''
            }
          }
        },
        onComplete: done,
      })
      animRef.current = anim
      anim?.finished?.then(done).catch(done)
    } catch {
      done()
    }

    return () => {
      if (animRef.current) {
        try { animRef.current.stop?.() } catch {}
        animRef.current = null
      }
    }
  }, [phase, width, side, unmountOnClose])

  if (unmountOnClose && !rendered && phase === 'closed') {
    return null
  }

  const isHidden = !unmountOnClose && phase === 'closed'
  const mergedClass = [
    className,
    'nf-anim-col',
    phase === 'closed' ? 'is-collapsed' : '',
  ].filter(Boolean).join(' ')

  return React.createElement(
    'aside',
    {
      ref: outerRef,
      id: id || undefined,
      className: mergedClass,
      'aria-label': ariaLabel || undefined,
      'aria-hidden': isHidden ? true : undefined,
      style: isHidden ? { ...(style || {}), display: 'none' } : style,
    },
    React.createElement(
      'div',
      { ref: innerRef, className: 'nf-anim-col-inner' },
      children
    )
  )
}
