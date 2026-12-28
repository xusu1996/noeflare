import React, { useEffect, useId, useMemo, useRef, useState } from 'react'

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

  const svgMarkup = useMemo(() => {
    const raw = window.__NF_ICON_SVGS__?.[variant] || window.__NF_ICON_SVGS__?.core || ''
    if (!raw) return ''
    // Strip dark square background and tight-crop viewBox so the flame aligns harmoniously with text.
    // Scope all SVG ids per instance so clip-path/gradients never collide.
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
 * Supports built-in BrandMark presets (`core`, `match`) or custom initials (`initials:XX` or text).
 */
export function PartnerAvatar({ avatar = 'core', name = 'Noe', size = 24, interactive = false, className = '' }) {
  const raw = String(avatar || 'core').trim()
  if (!raw || raw === 'core' || raw === 'match') {
    return <BrandMark size={size} variant={raw || 'core'} interactive={interactive} className={className} />
  }
  const text = raw.startsWith('initials:') ? raw.slice('initials:'.length).trim() : raw
  const glyph = (text || String(name || 'N').trim() || 'N').slice(0, 2)
  const fontSize = Math.max(11, Math.round(size * 0.48))
  return (
    <span
      className={'nf-partner-initials ' + className}
      style={{
        width: size,
        height: size,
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
