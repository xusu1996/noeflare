import React from 'react'
import { RotateCcw, TriangleAlert } from 'lucide-react'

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
  return (
    <div
      className={'nf-seg' + (iconOnly ? ' is-icon' : '') + (className ? ' ' + className : '')}
      role="group"
      aria-label={ariaLabel}
    >
      {options.map(opt => {
        const item = Array.isArray(opt)
          ? { value: opt[0], label: opt[1], icon: opt[2], ariaLabel: opt[1] }
          : opt
        const Icon = item.icon
        const active = value === item.value
        return (
          <button
            key={String(item.value)}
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
