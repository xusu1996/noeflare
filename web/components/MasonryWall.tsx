import React from 'react'

export interface MasonryWallProps extends Omit<React.HTMLAttributes<HTMLDivElement>, 'children'> {
  className?: string
  /** Spacing between columns and stacked cards (number in px or CSS length). Defaults to 14px. */
  gap?: number | string
  /** Minimum column width before collapsing column count (number in px or CSS length). Defaults to 280px. */
  minColWidth?: number | string
  children?: React.ReactNode
}

function toCssLength(val?: number | string): string | undefined {
  if (val === undefined || val === null || val === '') return undefined
  return typeof val === 'number' ? `${val}px` : val
}

/**
 * Reusable business-agnostic CSS multi-column masonry layout container.
 * Uses `@container` responsive `column-count` + `column-width` + `break-inside: avoid`
 * on children so mixed-height cards (16:9, 9:16, text-only) pack cleanly with zero
 * vertical row-stretching holes.
 */
export function MasonryWall({
  className,
  gap,
  minColWidth,
  style,
  children,
  ...rest
}: MasonryWallProps) {
  const gapVal = toCssLength(gap)
  const minColVal = toCssLength(minColWidth)

  const cssVars: React.CSSProperties = {
    ...style,
    ...(gapVal ? ({ '--masonry-gap': gapVal } as React.CSSProperties) : {}),
    ...(minColVal ? ({ '--masonry-min-col': minColVal } as React.CSSProperties) : {}),
  }

  return (
    <div className={className ? `nf-masonry-shell ${className}` : 'nf-masonry-shell'} style={cssVars} {...rest}>
      <div className="nf-masonry-wall">{children}</div>
    </div>
  )
}
