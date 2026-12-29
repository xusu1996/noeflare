import React, { useEffect, useId, useMemo, useRef, useState } from 'react'

/**
 * Curated partner avatar presets shared across BrandMark, Sidebar, NoeCenter & Settings.
 */
export const AVATAR_SHAPES = [
  { id: 'core', label: 'Susie' },
  { id: 'match', label: '火柴' },
  { id: 'spark', label: '星火' },
  { id: 'feather', label: '羽笔' },
  { id: 'compass', label: '罗盘' },
  { id: 'prism', label: '棱镜' },
  { id: 'orbit', label: '星轨' },
  { id: 'book', label: '书卷' },
]

export const AVATAR_COLORS = [
  '#c2410c',
  '#1f2937',
  '#0f766e',
  '#1d4ed8',
  '#6d28d9',
  '#be185d',
  '#b45309',
  '#3f6212',
  '#475569',
  '#991b1b',
]

export const AVATAR_EMOJIS = [
  '🦉', '🦊', '🧭', '🪶', '✨', '🔬',
  '📚', '🎯', '🧠', '🌿', '🔭', '🎨',
  '⚡', '🏛️', '💡', '🧩', '🌊', '🕯️',
]

const VALID_SHAPE_IDS = new Set(AVATAR_SHAPES.map(s => s.id))
const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/

export function parsePartnerAvatar(rawAvatar = 'core') {
  const raw = String(rawAvatar || 'core').trim()
  if (!raw || raw === 'core' || raw === 'match') {
    return { kind: 'brand', variant: raw || 'core', shapeId: raw || 'core', color: '#c2410c' }
  }
  if (/^data:image\/(png|jpe?g|webp|gif);base64,/i.test(raw)) {
    return { kind: 'image', src: raw }
  }
  if (raw.startsWith('emoji:')) {
    const char = raw.slice('emoji:'.length).trim()
    if (char) return { kind: 'emoji', emoji: char }
  }
  if (raw.startsWith('shape:')) {
    const rest = raw.slice('shape:'.length)
    const parts = rest.split(':')
    const shapeId = VALID_SHAPE_IDS.has(parts[0]) ? parts[0] : 'spark'
    const color = HEX_COLOR_RE.test(parts[1] || '') ? parts[1] : AVATAR_COLORS[0]
    return { kind: 'shape', shapeId, color }
  }
  const text = raw.startsWith('initials:') ? raw.slice('initials:'.length).trim() : raw
  return { kind: 'initials', text }
}

function ShapeGlyph({ shapeId, size }) {
  const s = Math.max(12, Math.round(size * 0.56))
  const common = {
    width: s,
    height: s,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.85,
    strokeLinecap: 'round',
    strokeLinejoin: 'round',
    'aria-hidden': 'true',
  }
  switch (shapeId) {
    case 'core':
      return (
        <svg {...common}>
          <path d="M12.6 3.2c.6 3.5 5.2 6.2 5.2 10.6a5.8 5.8 0 0 1-11.6 0c0-2.6 1.2-4.6 2.7-5.9.5 1.8 1.6 2.4 2.5 1.1.7-1 .6-3.7 1.2-5.8Z" />
        </svg>
      )
    case 'match':
      return (
        <svg {...common}>
          <path d="M12 3.5c2 2 3 3.7 3 5.4a3 3 0 1 1-6 0c0-1.7 1-3.4 3-5.4Z" />
          <path d="M12 12v8.5" />
        </svg>
      )
    case 'spark':
      return (
        <svg {...common}>
          <path d="M12 3l2.2 6.3L20.5 11.5l-6.3 2.2L12 20l-2.2-6.3-6.3-2.2 6.3-2.2L12 3Z" />
        </svg>
      )
    case 'feather':
      return (
        <svg {...common}>
          <path d="M20 4c-5.5 0-10.2 3.3-12.5 8.5L5 19l6.5-2.5C16.7 14.2 20 9.5 20 4Z" />
          <path d="M5 19l9.5-9.5" />
        </svg>
      )
    case 'compass':
      return (
        <svg {...common}>
          <circle cx="12" cy="12" r="8.5" />
          <polygon points="15.5,8.5 13.6,13.6 8.5,15.5 10.4,10.4" />
        </svg>
      )
    case 'prism':
      return (
        <svg {...common}>
          <polygon points="12,3.5 20.5,18.5 3.5,18.5" />
          <path d="M12 3.5v15" />
        </svg>
      )
    case 'orbit':
      return (
        <svg {...common}>
          <circle cx="12" cy="12" r="2.8" />
          <ellipse cx="12" cy="12" rx="9" ry="4" transform="rotate(-28 12 12)" />
          <circle cx="18.8" cy="8.4" r="1.3" fill="currentColor" stroke="none" />
        </svg>
      )
    case 'book':
      return (
        <svg {...common}>
          <path d="M4.5 6.5A2.5 2.5 0 0 1 7 4h4.5v15.5H7a2.5 2.5 0 0 0-2.5 2V6.5Z" />
          <path d="M19.5 6.5A2.5 2.5 0 0 0 17 4h-4.5v15.5H17a2.5 2.5 0 0 1 2.5 2V6.5Z" />
        </svg>
      )
    default:
      return (
        <svg {...common}>
          <path d="M12 3l2.2 6.3L20.5 11.5l-6.3 2.2L12 20l-2.2-6.3-6.3-2.2 6.3-2.2L12 3Z" />
        </svg>
      )
  }
}

/**
 * Interactive closed-eye flame spirit mark.
 * - Default: `rest` (闭眼轻缓呼吸蓄力)
 * - Hover: `ambient` (睁眼微动眨眼)
 * - Click / `ignite` app event: `ignite` (睁眼上跃 + 双火花迸发, 1.85s 后回落闭眼)
 */
export function BrandMark({ size = 22, variant = 'core', className = '', title, onClick, interactive = true }) {
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, '')
  const [mode, setMode] = useState('rest')
  const timerRef = useRef(null)
  const hoveringRef = useRef(false)
  const wrapRef = useRef(null)
  const susieImg = typeof window !== 'undefined' ? (window.__SUSIE_BRAND_AVATAR__ || window.__SUSIE_DOCK_ICON__ || '') : ''
  const useSusiePortrait = (variant === 'core' || variant === 'susie') && !!susieImg

  const svgMarkup = useMemo(() => {
    if (useSusiePortrait) return ''
    const raw = window.__NF_ICON_SVGS__?.[variant] || window.__NF_ICON_SVGS__?.core || ''
    if (!raw) return ''
    const cropBox = variant === 'match' ? '22 10 76 112' : '18 10 84 100'
    let s = raw
      .replace(/<rect[^>]*fill="url\(#bg-[^"]+\)"[^>]*\/>/g, '')
      .replace(/\sclip-path="url\(#clip-[^"]+\)"/g, '')
      .replace(/viewBox="0 0 120 120"/, `viewBox="${cropBox}"`)
      .replace(/data-mode="[^"]*"/g, '')
      .replace(/<svg\b/, `<svg width="${size}" height="${size}" data-mode="rest" focusable="false" aria-hidden="true"`)
    const ids = [...new Set([...s.matchAll(/\bid="([^"]+)"/g)].map(m => m[1]))]
    for (const id of ids) {
      const next = `${id}-${uid}`
      s = s.replaceAll(`id="${id}"`, `id="${next}"`).replaceAll(`url(#${id})`, `url(#${next})`)
    }
    return s
  }, [variant, uid, size])

  const triggerIgnite = () => {
    const svg = wrapRef.current?.querySelector('svg.nf-svg')
    if (svg) {
      svg.setAttribute('data-mode', 'static')
      void svg.getBoundingClientRect()
      svg.setAttribute('data-mode', 'ignite')
    }
    setMode('ignite')
    clearTimeout(timerRef.current)
    timerRef.current = setTimeout(() => {
      setMode(hoveringRef.current ? 'ambient' : 'rest')
    }, 1880)
  }

  useEffect(() => {
    const svg = wrapRef.current?.querySelector('svg.nf-svg')
    if (svg && mode !== 'ignite') {
      svg.setAttribute('data-mode', mode)
    }
  }, [mode, svgMarkup])

  useEffect(() => {
    if (!interactive) return
    const onIgnite = () => triggerIgnite()
    window.addEventListener('nf-ignite', onIgnite)
    return () => {
      window.removeEventListener('nf-ignite', onIgnite)
      clearTimeout(timerRef.current)
    }
  }, [interactive])

  if (useSusiePortrait) {
    const isBrandTile = className.includes('nf-brand-tile') || className.includes('nf-side-logo')
    return (
      <span
        ref={wrapRef}
        className={'nf-brand-mark nf-susie-mark ' + className}
        style={{
          width: size,
          height: size,
          borderRadius: isBrandTile ? '24%' : '50%',
          overflow: 'hidden',
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
          flex: 'none',
          background: '#f53013',
        }}
        title={title}
        onClick={onClick}
      >
        <img
          src={susieImg}
          alt="Susie"
          draggable={false}
          style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
        />
      </span>
    )
  }

  return (
    <span
      ref={wrapRef}
      className={'nf-brand-mark ' + className}
      style={{ width: size, height: size, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', flex: 'none' }}
      title={title}
      data-mode={mode}
      onMouseEnter={interactive ? () => {
        hoveringRef.current = true
        if (mode !== 'ignite') setMode('ambient')
      } : undefined}
      onMouseLeave={interactive ? () => {
        hoveringRef.current = false
        if (mode !== 'ignite') setMode('rest')
      } : undefined}
      onClick={e => {
        if (interactive) triggerIgnite()
        onClick?.(e)
      }}
      dangerouslySetInnerHTML={{ __html: svgMarkup }}
    />
  )
}

/**
 * Renders a partner's avatar consistently across Sidebar, NoeCenter, and Settings.
 * Supports:
 * - BrandMark presets: `core`, `match`
 * - Minimalist vector shapes + curated palette: `shape:<id>:<color>`
 * - Emoji badges: `emoji:<char>`
 * - Uploaded local image data URL: `data:image/...`
 * - Backward-compatible initials: `initials:XX` or short text
 */
export function PartnerAvatar({ avatar = 'core', name = 'Susie', size = 24, interactive = false, className = '' }) {
  const parsed = parsePartnerAvatar(avatar)

  if (parsed.kind === 'brand') {
    return <BrandMark size={size} variant={parsed.variant} interactive={interactive} className={className} />
  }

  if (parsed.kind === 'image') {
    return (
      <span
        className={'nf-partner-av-img-wrap ' + className}
        style={{
          width: size,
          height: size,
          borderRadius: '50%',
          overflow: 'hidden',
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
          flex: 'none',
          background: 'var(--pale)',
        }}
        aria-hidden="true"
      >
        <img
          src={parsed.src}
          alt={name || 'partner'}
          style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
        />
      </span>
    )
  }

  if (parsed.kind === 'shape') {
    const color = parsed.color
    return (
      <span
        className={'nf-partner-av-shape ' + className}
        style={{
          width: size,
          height: size,
          borderRadius: '50%',
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
          flex: 'none',
          color,
          background: `color-mix(in srgb, ${color} 14%, var(--panel))`,
          border: `1px solid color-mix(in srgb, ${color} 26%, transparent)`,
          userSelect: 'none',
        }}
        aria-hidden="true"
      >
        <ShapeGlyph shapeId={parsed.shapeId} size={size} />
      </span>
    )
  }

  if (parsed.kind === 'emoji') {
    const fontSize = Math.max(12, Math.round(size * 0.58))
    return (
      <span
        className={'nf-partner-av-emoji ' + className}
        style={{
          width: size,
          height: size,
          borderRadius: '50%',
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
          flex: 'none',
          fontSize,
          lineHeight: 1,
          background: 'color-mix(in srgb, var(--pale) 82%, var(--panel))',
          userSelect: 'none',
        }}
        aria-hidden="true"
      >
        {parsed.emoji}
      </span>
    )
  }

  const glyph = (parsed.text || String(name || 'N').trim() || 'N').slice(0, 2)
  const fontSize = Math.max(11, Math.round(size * 0.46))
  return (
    <span
      className={'nf-partner-initials ' + className}
      style={{
        width: size,
        height: size,
        borderRadius: '50%',
        fontSize,
        lineHeight: 1,
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        fontWeight: 600,
        letterSpacing: '-0.02em',
        color: 'var(--point)',
        userSelect: 'none',
        flex: 'none',
      }}
      aria-hidden="true"
    >
      {glyph}
    </span>
  )
}
