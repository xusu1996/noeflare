import React from 'react'

export interface MasonryWallProps extends Omit<React.HTMLAttributes<HTMLDivElement>, 'children'> {
  className?: string
  /** Spacing between columns and stacked cards (number in px or CSS length). Defaults to 12px. */
  gap?: number | string
  /** Minimum column width before collapsing column count (number in px or CSS length). Defaults to 220px. */
  minColWidth?: number | string
  /** Optional upper bound on column count; omit to auto-fit columns by minColWidth. */
  maxCols?: number
  children?: React.ReactNode
}

function toCssLength(val?: number | string): string | undefined {
  if (val === undefined || val === null || val === '') return undefined
  return typeof val === 'number' ? `${val}px` : val
}

/**
 * Reusable business-agnostic CSS multi-column masonry layout container.
 * Uses responsive `column-width` + `break-inside: avoid` on children so mixed-height cards
 * (3:4 portrait, 16:10 landscape, text-only) pack cleanly with zero vertical row-stretching holes.
 */
export function MasonryWall({
  className,
  gap,
  minColWidth,
  maxCols,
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
    ...(maxCols && maxCols > 0 ? ({ '--masonry-max-cols': String(maxCols) } as React.CSSProperties) : {}),
  }

  return (
    <div className={className ? `nf-masonry-shell ${className}` : 'nf-masonry-shell'} style={cssVars} {...rest}>
      <div className="nf-masonry-wall">{children}</div>
    </div>
  )
}
