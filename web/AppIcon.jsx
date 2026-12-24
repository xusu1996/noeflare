import React from 'react'

/**
 * NoefLare Scheme A — Unified warm editorial icon set (Phosphor-inspired).
 * - Resting: rounded 1.55px linear stroke
 * - Active / Selected: automatic soft duotone fill via `.nf-duo` CSS rule
 * Does NOT touch BrandMark, Dock icons, or macOS menu bar Tray.
 */
function makeIcon(renderInner, defaultSw = 1.55) {
  return function AppIcon({
    size = 16,
    className = '',
    strokeWidth = defaultSw,
    active = false,
    style,
    ...rest
  }) {
    return (
      <svg
        className={'nf-ico' + (active ? ' is-active' : '') + (className ? ' ' + className : '')}
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth={strokeWidth}
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
        style={style}
        {...rest}
      >
        {renderInner()}
      </svg>
    )
  }
}

export const IconNewChat = makeIcon(() => (
  <>
    <path
      className="nf-duo"
      d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9"
    />
    <path d="M17.5 3.5v4.5M15.25 5.75h4.5" />
  </>
))

export const IconWorks = makeIcon(() => (
  <>
    <path
      className="nf-duo"
      d="M6 4h8.5L19 8.5V19a1.5 1.5 0 0 1-1.5 1.5H6A1.5 1.5 0 0 1 4.5 19V5.5A1.5 1.5 0 0 1 6 4Z"
    />
    <path d="M14.5 4v4.5H19M8 12h7M8 16h5" />
    <path d="M8 21h11a2 2 0 0 0 2-2V9.5" />
  </>
))

export const IconCorpus = makeIcon(() => (
  <>
    <rect className="nf-duo" x="3.5" y="4.5" width="17" height="15" rx="2.5" />
    <path d="M8.5 11.5c0-1.6 1-2.5 2.2-2.5v2.5c0 1.3-.7 2.3-2 2.8M13.5 11.5c0-1.6 1-2.5 2.2-2.5v2.5c0 1.3-.7 2.3-2 2.8" />
  </>
))

export const IconAtlas = makeIcon(() => (
  <>
    <path className="nf-duo" d="M3 6.5 9 4l6 2.5L21 4v13.5L15 20l-6-2.5L3 20Z" />
    <path d="M9 4v13.5M15 6.5V20" />
  </>
))

export const IconFilter = makeIcon(() => (
  <path d="M4 7h16M7 12h10M10 17h4" />
))

export const IconSettings = makeIcon(() => (
  <>
    <circle className="nf-duo" cx="12" cy="12" r="3" />
    <path d="M12 2.8l2 1.8 2.6-.2 1 2.4 2.4 1-.2 2.6 1.8 2-1.8 2 .2 2.6-2.4 1-1 2.4-2.6-.2-2 1.8-2-1.8-2.6.2-1-2.4-2.4-1 .2-2.6-1.8-2 1.8-2-.2-2.6 2.4-1 1-2.4 2.6.2Z" />
  </>
))

export const IconSubagent = makeIcon(() => (
  <>
    <circle className="nf-duo" cx="12" cy="12" r="3" />
    <circle cx="5" cy="6" r="2" />
    <circle cx="19" cy="6" r="2" />
    <circle cx="12" cy="20" r="2" />
    <path d="M6.6 7.5 10 10.4M17.4 7.5 14 10.4M12 15v3" />
  </>
))

export const IconNewTabHero = makeIcon(() => (
  <>
    <rect className="nf-duo" x="4" y="4" width="16" height="16" rx="4" />
    <path d="M12 8.5v7M8.5 12h7" />
  </>
))

export const IconNoeSpark = makeIcon(() => (
  <path
    className="nf-duo"
    d="M12 3c2 3.2 5.2 5.5 5.2 9.5A5.2 5.2 0 0 1 6.8 12.5c0-2 1-3.5 2-4.5.3 1.5 1.3 1.8 2 1C11.4 8 11.7 5.5 12 3Z"
  />
))

export const IconCapture = makeIcon(() => (
  <>
    <path d="M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3" />
    <rect className="nf-duo" x="8.5" y="8.5" width="7" height="7" rx="1.5" />
  </>
))

export const IconNotePen = makeIcon(() => (
  <>
    <path d="M12 20h9" />
    <path className="nf-duo" d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z" />
  </>
))

export const IconCodeSource = makeIcon(() => (
  <>
    <polyline points="8 7 3 12 8 17" />
    <polyline points="16 7 21 12 16 17" />
    <line x1="13.5" y1="5" x2="10.5" y2="19" />
  </>
))

export const IconMore = makeIcon(() => (
  <>
    <circle cx="5.5" cy="12" r="1.6" fill="currentColor" stroke="none" />
    <circle cx="12" cy="12" r="1.6" fill="currentColor" stroke="none" />
    <circle cx="18.5" cy="12" r="1.6" fill="currentColor" stroke="none" />
  </>
))

export const IconChevronDown = makeIcon(() => (
  <path d="m6 9 6 6 6-6" />
))

export const IconChatSingle = makeIcon(() => (
  <path
    className="nf-duo"
    d="M21 14.5a2.5 2.5 0 0 1-2.5 2.5H7.5L4 20.5V6.5A2.5 2.5 0 0 1 6.5 4h12A2.5 2.5 0 0 1 21 6.5Z"
  />
))

const SVG_STRINGS = {
  notePen: '<path d="M12 20h9"/><path class="nf-duo" d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/>',
}

/** Inline SVG string helper for non-React DOM modules (e.g. web/library.js). */
export function appIconSvg(name, size = 14, strokeWidth = 1.65) {
  const inner = SVG_STRINGS[name]
  if (!inner) return ''
  return `<svg class="nf-ico" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${strokeWidth}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${inner}</svg>`
}
