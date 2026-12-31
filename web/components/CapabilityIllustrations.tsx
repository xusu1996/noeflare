import React from 'react'
import { Check } from 'lucide-react'
import type { BuiltinFeatureVisualKind } from '../workbench/capability-catalog.ts'

/**
 * WeType-grade wordless miniature UI schematic illustrations for Susie's
 * native capabilities (`CapabilityIllustration`) and visual radio cards
 * (`WeTypeVisualRadioGroup`).
 *
 * Uses strictly semantic CSS tokens (`--wt-stage-bg`, `--wt-key-bg`, `--point`, etc.)
 * so light ("宣纸浅色") and dark ("墨夜深色") themes render with crisp porcelain contrast.
 */
export function CapabilityIllustration({ kind }: { kind: BuiltinFeatureVisualKind }) {
  if (kind === 'slash') {
    return (
      <div className="nf-wt-stage nf-wt-ill-slash" aria-hidden="true">
        <div className="nf-wt-doc-mini">
          <div className="nf-wt-line w60" />
          <div className="nf-wt-slash-row">
            <span className="nf-wt-slash-key">/</span>
            <span className="nf-wt-caret" />
          </div>
          <div className="nf-wt-pop-menu nf-wt-hover-lift">
            <div className="nf-wt-pop-row is-accent">
              <span className="nf-wt-dot-accent" />
              <span className="nf-wt-bar w52" />
            </div>
            <div className="nf-wt-pop-row">
              <span className="nf-wt-dot-muted" />
              <span className="nf-wt-bar w40" />
            </div>
            <div className="nf-wt-pop-row">
              <span className="nf-wt-dot-muted" />
              <span className="nf-wt-bar w46" />
            </div>
          </div>
        </div>
      </div>
    )
  }

  if (kind === 'mention') {
    return (
      <div className="nf-wt-stage nf-wt-ill-mention" aria-hidden="true">
        <div className="nf-wt-mention-scene">
          <div className="nf-wt-mention-line">
            <span className="nf-wt-slash-key">@</span>
            <span className="nf-wt-line w54" />
          </div>
          <div className="nf-wt-mention-cards nf-wt-hover-lift">
            <div className="nf-wt-mini-tile">
              <svg viewBox="0 0 36 24" width="36" height="24" fill="none">
                <rect x="1" y="1" width="34" height="22" rx="5" fill="var(--wt-stage-bg)" />
                <circle cx="11" cy="9" r="2.6" fill="var(--point)" opacity="0.72" />
                <path d="M5 20L13 12L19 17L24 13L31 20H5Z" fill="var(--muted)" opacity="0.34" />
              </svg>
            </div>
            <div className="nf-wt-mini-tile is-accent">
              <svg viewBox="0 0 36 24" width="36" height="24" fill="none">
                <rect x="1" y="1" width="34" height="22" rx="5" fill="var(--point-soft)" />
                <path d="M15 8.5L23 12L15 15.5V8.5Z" fill="var(--point)" />
              </svg>
            </div>
            <div className="nf-wt-mini-tile">
              <div className="nf-wt-tile-lines">
                <span className="nf-wt-bar w68" />
                <span className="nf-wt-bar w46" />
              </div>
            </div>
          </div>
        </div>
      </div>
    )
  }

  if (kind === 'selection') {
    return (
      <div className="nf-wt-stage nf-wt-ill-selection" aria-hidden="true">
        <div className="nf-wt-sel-scene">
          <div className="nf-wt-sel-toolbar nf-wt-hover-lift">
            <span className="nf-wt-sel-pip is-accent" />
            <span className="nf-wt-sel-sep" />
            <span className="nf-wt-sel-pip" />
            <span className="nf-wt-sel-pip" />
          </div>
          <div className="nf-wt-sel-paper">
            <div className="nf-wt-line w78" />
            <div className="nf-wt-sel-mid">
              <span className="nf-wt-line w24" />
              <span className="nf-wt-sel-mark" />
              <span className="nf-wt-line w22" />
            </div>
            <div className="nf-wt-line w60" />
          </div>
        </div>
      </div>
    )
  }

  if (kind === 'capture') {
    return (
      <div className="nf-wt-stage nf-wt-ill-capture" aria-hidden="true">
        <div className="nf-wt-cap-frame">
          <span className="nf-wt-corner tl" />
          <span className="nf-wt-corner tr" />
          <span className="nf-wt-corner bl" />
          <span className="nf-wt-corner br" />
          <div className="nf-wt-cap-inner nf-wt-hover-lift">
            <div className="nf-wt-line w68" />
            <div className="nf-wt-line w46" />
          </div>
          <div className="nf-wt-key-cluster">
            <span className="nf-wt-keycap">⌥</span>
            <span className="nf-wt-keycap">⇧</span>
            <span className="nf-wt-keycap is-accent">S</span>
          </div>
        </div>
      </div>
    )
  }

  if (kind === 'merge') {
    return (
      <div className="nf-wt-stage nf-wt-ill-merge" aria-hidden="true">
        <div className="nf-wt-merge-stack">
          <div className="nf-wt-stack-card back-a">
            <div className="nf-wt-line w64" />
            <div className="nf-wt-line w42" />
          </div>
          <div className="nf-wt-stack-card back-b nf-wt-hover-lift">
            <div className="nf-wt-line w58" />
            <div className="nf-wt-line w72" />
            <div className="nf-wt-line w38" />
            <span className="nf-wt-stack-plus">+</span>
          </div>
        </div>
      </div>
    )
  }

  if (kind === 'shield') {
    return (
      <div className="nf-wt-stage nf-wt-ill-shield" aria-hidden="true">
        <div className="nf-wt-guard-card nf-wt-hover-lift">
          <div className="nf-wt-guard-top">
            <span className="nf-wt-dot-accent" />
            <span className="nf-wt-line w64" />
          </div>
          <div className="nf-wt-guard-lines">
            <span className="nf-wt-line w82" />
          </div>
          <div className="nf-wt-guard-btns">
            <span className="nf-wt-guard-pill" />
            <span className="nf-wt-guard-pill is-accent" />
          </div>
        </div>
      </div>
    )
  }

  // publish
  return (
    <div className="nf-wt-stage nf-wt-ill-publish" aria-hidden="true">
      <div className="nf-wt-pub-scene">
        <div className="nf-wt-pub-doc">
          <div className="nf-wt-line w68" />
          <div className="nf-wt-line w52" />
          <div className="nf-wt-line w60" />
        </div>
        <div className="nf-wt-pub-flow">
          <span className="nf-wt-pub-dot" />
          <span className="nf-wt-pub-dot is-accent" />
          <span className="nf-wt-pub-dot" />
        </div>
        <div className="nf-wt-pub-targets nf-wt-hover-lift">
          <span className="nf-wt-pub-node is-accent" />
          <span className="nf-wt-pub-node" />
          <span className="nf-wt-pub-node" />
        </div>
      </div>
    </div>
  )
}

export interface WeTypeRadioOption<T extends string = string> {
  value: T
  label: string
  sub?: string
  renderPreview: (selected: boolean) => React.ReactNode
}

export function WeTypeVisualRadioGroup<T extends string = string>({
  options,
  value,
  onChange,
  ariaLabel,
  columns = 2,
}: {
  options: Array<WeTypeRadioOption<T>>
  value: T
  onChange: (next: T) => void
  ariaLabel?: string
  columns?: number
}) {
  return (
    <div
      role="radiogroup"
      aria-label={ariaLabel}
      className="nf-wt-radio-grid"
      style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}
    >
      {options.map(opt => {
        const selected = opt.value === value
        return (
          <button
            key={opt.value}
            type="button"
            role="radio"
            aria-checked={selected}
            className={'nf-wt-radio-item' + (selected ? ' is-selected' : '')}
            onClick={() => onChange(opt.value)}
          >
            <div className="nf-wt-radio-thumb">{opt.renderPreview(selected)}</div>
            <div className="nf-wt-radio-label">
              <span className={'nf-wt-radio-dot' + (selected ? ' is-selected' : '')}>
                {selected && <Check size={10} strokeWidth={3} />}
              </span>
              <span className="nf-wt-radio-text">{opt.label}</span>
            </div>
            {opt.sub && <span className="nf-wt-radio-sub">{opt.sub}</span>}
          </button>
        )
      })}
    </div>
  )
}

/** Miniature theme preview thumbnail for WeTypeVisualRadioGroup in Settings → 外观 */
export function ThemePreviewThumb({ mode }: { mode: 'auto' | 'ink' | 'night' }) {
  if (mode === 'auto') {
    return (
      <div className="nf-wt-theme-thumb is-auto" aria-hidden="true">
        <div className="nf-wt-theme-half is-light">
          <span className="nf-wt-th-bar" />
          <span className="nf-wt-th-line" />
        </div>
        <div className="nf-wt-theme-half is-dark">
          <span className="nf-wt-th-bar" />
          <span className="nf-wt-th-line" />
        </div>
      </div>
    )
  }
  const isDark = mode === 'night'
  return (
    <div className={'nf-wt-theme-thumb ' + (isDark ? 'is-dark' : 'is-light')} aria-hidden="true">
      <div className="nf-wt-th-rail" />
      <div className="nf-wt-th-canvas">
        <span className="nf-wt-th-bar" />
        <span className="nf-wt-th-line w72" />
        <span className="nf-wt-th-line w48" />
      </div>
    </div>
  )
}

/** Miniature thinking-effort bar preview for WeTypeVisualRadioGroup in 能力 → 内置能力 */
export function EffortPreviewThumb({ level }: { level: 'off' | 'low' | 'medium' | 'high' }) {
  const activeCount = level === 'off' ? 0 : level === 'low' ? 1 : level === 'medium' ? 2 : 3
  return (
    <div className="nf-wt-effort-thumb" aria-hidden="true">
      {[1, 2, 3].map(idx => (
        <span
          key={idx}
          className={'nf-wt-effort-bar' + (idx <= activeCount ? ' is-on' : '')}
          style={{ height: 6 + idx * 5 }}
        />
      ))}
    </div>
  )
}
