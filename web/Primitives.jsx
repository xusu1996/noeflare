import React, { useLayoutEffect, useRef } from 'react'
import { RotateCcw, TriangleAlert } from 'lucide-react'
import { M, prefersReducedMotion } from './motion.js'

/**
 * Resilient React Error Boundary so an exception inside one card or view
 * never tears down the entire NoefLare workspace into a blank screen.
 */
export class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props)
    this.state = { error: null }
  }

  static getDerivedStateFromError(error) {
    return { error }
  }

  componentDidCatch(error, info) {
    console.error(`[NoefLare UI Boundary · ${this.props.name || 'pane'}]`, error, info)
    if (typeof this.props.onError === 'function') {
      try { this.props.onError(error, info) } catch {}
    }
  }

  render() {
    if (this.state.error) {
      return (
        <div className="nf-error-boundary" role="alert">
          <div className="nf-eb-card">
            <TriangleAlert size={18} />
            <div>
              <strong>{this.props.name || '当前区域'}渲染遇到异常</strong>
              <p>{this.state.error?.message || String(this.state.error)}</p>
            </div>
            <button
              type="button"
              className="nf-btn-soft accent"
              onClick={() => this.setState({ error: null })}
            >
              <RotateCcw size={13} />
              <span>重试</span>
            </button>
          </div>
        </div>
      )
    }
    return this.props.children
  }
}

/**
 * Unified Segmented Control across NoefLare (Settings, Works/Corpus Gallery, Corpus Sidebar, Atlas).
 * Includes a Motion 12 FLIP sliding pill indicator for tactile Apple-grade tab switching.
 * Options shape: `[[value, label, IconComponent?], ...]` or `[{ value, label, icon, ariaLabel }]`.
 */
export function SegmentedControl({
  options = [],
  value,
  onChange,
  ariaLabel,
  className = '',
  iconOnly = false
}) {
  const groupRef = useRef(null)
  const pillRef = useRef(null)
  const btnRefs = useRef(new Map())
  const valueRef = useRef(String(value))
  valueRef.current = String(value)
  const pillAnimRef = useRef(null)
  const liveGeomRef = useRef(null) // { left, width, value }
  const groupSizeRef = useRef({ w: 0, h: 0 })

  const applyPillGeom = (left, top, width, height) => {
    const pill = pillRef.current
    if (!pill) return
    pill.style.opacity = '1'
    pill.style.top = `${top}px`
    pill.style.height = `${height}px`
    pill.style.transform = `translate3d(${left}px, 0, 0)`
    pill.style.width = `${width}px`
  }

  const syncPill = (animate) => {
    const pill = pillRef.current
    const group = groupRef.current
    const key = valueRef.current
    const activeBtn = btnRefs.current.get(key)
    if (!pill || !group || !activeBtn) {
      if (pill) pill.style.opacity = '0'
      return
    }
    const nextLeft = activeBtn.offsetLeft
    const nextTop = activeBtn.offsetTop
    const nextW = activeBtn.offsetWidth
    const nextH = activeBtn.offsetHeight
    if (!nextW || !nextH) return

    groupSizeRef.current = { w: group.offsetWidth, h: group.offsetHeight }
    const prev = liveGeomRef.current
    const changedValue = !!(prev && prev.value !== key)
    const shouldAnimate = animate && changedValue && M?.animate && !prefersReducedMotion()

    if (pillAnimRef.current) {
      try { pillAnimRef.current.stop?.() } catch {}
      pillAnimRef.current = null
    }

    if (!shouldAnimate) {
      liveGeomRef.current = { left: nextLeft, width: nextW, value: key }
      applyPillGeom(nextLeft, nextTop, nextW, nextH)
      return
    }

    const fromLeft = prev.left
    const fromW = prev.width
    try {
      const anim = M.animate(0, 1, {
        type: M.spring || 'spring',
        bounce: 0.12,
        visualDuration: 0.22,
        onUpdate: p => {
          const curL = fromLeft + (nextLeft - fromLeft) * p
          const curW = fromW + (nextW - fromW) * p
          liveGeomRef.current = { left: curL, width: curW, value: key }
          applyPillGeom(curL, nextTop, curW, nextH)
        },
        onComplete: () => {
          if (pillAnimRef.current === anim) pillAnimRef.current = null
          liveGeomRef.current = { left: nextLeft, width: nextW, value: key }
          applyPillGeom(nextLeft, nextTop, nextW, nextH)
        },
      })
      pillAnimRef.current = anim
    } catch {
      liveGeomRef.current = { left: nextLeft, width: nextW, value: key }
      applyPillGeom(nextLeft, nextTop, nextW, nextH)
    }
  }

  useLayoutEffect(() => {
    syncPill(true)
  }, [value, options.length, iconOnly])

  useLayoutEffect(() => {
    const group = groupRef.current
    if (!group || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(() => {
      const w = group.offsetWidth
      const h = group.offsetHeight
      if (w === groupSizeRef.current.w && h === groupSizeRef.current.h) return
      groupSizeRef.current = { w, h }
      syncPill(false)
    })
    ro.observe(group)
    return () => {
      ro.disconnect()
      if (pillAnimRef.current) {
        try { pillAnimRef.current.stop?.() } catch {}
        pillAnimRef.current = null
      }
    }
  }, [])

  return (
    <div
      ref={groupRef}
      className={'nf-seg has-pill' + (iconOnly ? ' is-icon' : '') + (className ? ' ' + className : '')}
      role="group"
      aria-label={ariaLabel}
    >
      <span ref={pillRef} className="nf-seg-pill" aria-hidden="true" style={{ opacity: 0 }} />
      {options.map(opt => {
        const item = Array.isArray(opt)
          ? { value: opt[0], label: opt[1], icon: opt[2], ariaLabel: opt[1] }
          : opt
        const Icon = item.icon
        const active = value === item.value
        const k = String(item.value)
        return (
          <button
            key={k}
            ref={el => { if (el) btnRefs.current.set(k, el); else btnRefs.current.delete(k) }}
            type="button"
            aria-pressed={active}
            aria-label={iconOnly ? (item.ariaLabel || item.label) : undefined}
            title={iconOnly ? (item.ariaLabel || item.label) : undefined}
            onClick={() => onChange?.(item.value)}
          >
            {Icon && <Icon size={14} />}
            {!iconOnly && item.label && <span>{item.label}</span>}
          </button>
        )
      })}
    </div>
  )
}

/**
 * Cindy-style underline secondary navigation tabs.
 * Left-aligned tabs with optional count badges, thin bottom divider,
 * sliding dark active underline indicator, and optional rightSlot.
 * @param {{ tabs?: any[], value: string, onChange?: (val: any) => void, rightSlot?: any, ariaLabel?: string, className?: string }} props
 */
export function UnderlineTabs({
  tabs = /** @type {any[]} */ ([]),
  value,
  onChange,
  rightSlot = null,
  ariaLabel,
  className = '',
}) {
  const listRef = useRef(null)
  const barRef = useRef(null)
  const btnRefs = useRef(new Map())
  const valueRef = useRef(String(value))
  valueRef.current = String(value)
  const animRef = useRef(null)
  const liveGeomRef = useRef(null)
  const sizeRef = useRef({ w: 0, h: 0 })

  const applyBar = (left, width) => {
    const bar = barRef.current
    if (!bar) return
    bar.style.opacity = '1'
    bar.style.transform = `translate3d(${left}px, 0, 0)`
    bar.style.width = `${width}px`
  }

  const syncBar = animate => {
    const bar = barRef.current
    const list = listRef.current
    const key = valueRef.current
    const activeBtn = btnRefs.current.get(key)
    if (!bar || !list || !activeBtn) {
      if (bar) bar.style.opacity = '0'
      return
    }
    const nextLeft = activeBtn.offsetLeft
    const nextW = activeBtn.offsetWidth
    if (!nextW) return
    sizeRef.current = { w: list.offsetWidth, h: list.offsetHeight }
    const prev = liveGeomRef.current
    const changed = !!(prev && prev.value !== key)
    const shouldAnimate = animate && changed && M?.animate && !prefersReducedMotion()

    if (animRef.current) {
      try { animRef.current.stop?.() } catch {}
      animRef.current = null
    }
    if (!shouldAnimate) {
      liveGeomRef.current = { left: nextLeft, width: nextW, value: key }
      applyBar(nextLeft, nextW)
      return
    }
    const fromLeft = prev.left
    const fromW = prev.width
    try {
      const anim = M.animate(0, 1, {
        type: M.spring || 'spring',
        bounce: 0.08,
        visualDuration: 0.2,
        onUpdate: p => {
          const curL = fromLeft + (nextLeft - fromLeft) * p
          const curW = fromW + (nextW - fromW) * p
          liveGeomRef.current = { left: curL, width: curW, value: key }
          applyBar(curL, curW)
        },
        onComplete: () => {
          if (animRef.current === anim) animRef.current = null
          liveGeomRef.current = { left: nextLeft, width: nextW, value: key }
          applyBar(nextLeft, nextW)
        },
      })
      animRef.current = anim
    } catch {
      liveGeomRef.current = { left: nextLeft, width: nextW, value: key }
      applyBar(nextLeft, nextW)
    }
  }

  useLayoutEffect(() => {
    syncBar(true)
  }, [value, tabs.length])

  useLayoutEffect(() => {
    const list = listRef.current
    if (!list || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(() => {
      const w = list.offsetWidth
      const h = list.offsetHeight
      if (w === sizeRef.current.w && h === sizeRef.current.h) return
      sizeRef.current = { w, h }
      syncBar(false)
    })
    ro.observe(list)
    return () => {
      ro.disconnect()
      if (animRef.current) {
        try { animRef.current.stop?.() } catch {}
        animRef.current = null
      }
    }
  }, [])

  const normalized = tabs.map(t => Array.isArray(t)
    ? { value: t[0], label: t[1], count: t[2] }
    : t
  )

  return (
    <div className={'nf-utabs-bar' + (className ? ' ' + className : '')}>
      <div
        ref={listRef}
        className="nf-utabs-list"
        role="tablist"
        aria-label={ariaLabel}
      >
        {normalized.map(item => {
          const k = String(item.value)
          const active = value === item.value
          const Icon = item.icon
          return (
            <button
              key={k}
              ref={el => { if (el) btnRefs.current.set(k, el); else btnRefs.current.delete(k) }}
              type="button"
              role="tab"
              aria-selected={active}
              title={item.title}
              className={'nf-utab' + (active ? ' is-active' : '')}
              onClick={() => onChange?.(item.value)}
            >
              {Icon && <Icon size={13} />}
              <span>{item.label}</span>
              {item.badge}
              {item.count !== undefined && item.count !== null && (
                <span className="nf-utab-count">{item.count}</span>
              )}
            </button>
          )
        })}
        <span ref={barRef} className="nf-utab-indicator" aria-hidden="true" style={{ opacity: 0 }} />
      </div>
      {rightSlot && <div className="nf-utabs-right">{rightSlot}</div>}
    </div>
  )
}
