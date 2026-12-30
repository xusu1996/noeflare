import React, { useCallback, useEffect, useMemo, useState } from 'react'
import * as Popover from '@radix-ui/react-popover'
import { Check, ChevronRight, Filter, RotateCcw } from 'lucide-react'

export interface CascadingFilterOption {
  value: string
  label: string
  count?: number
  dotColor?: string
  disabled?: boolean
}

export interface CascadingFilterGroup {
  id: string
  label: string
  /** Active option value; empty string '' means unfiltered / default. */
  value: string
  options: CascadingFilterOption[]
  onChange: (value: string) => void
}

export interface CascadingFilterMenuProps {
  groups: CascadingFilterGroup[]
  onClearAll?: () => void
  label?: string
  align?: 'start' | 'center' | 'end'
  className?: string
}

/**
 * macOS / Antigravity-inspired cascading `[⧩ 筛选]` popover menu.
 *
 * Left rail lists orthogonal filter categories (`时间 >`, `来源 >`, `状态 >`, …).
 * Hovering or clicking any category switches the attached right-side submenu,
 * displaying selectable options with a `✓` checkmark on the active choice.
 * Includes a `清空筛选` footer action whenever >= 1 filter is active.
 */
export function CascadingFilterMenu({
  groups,
  onClearAll,
  label = '筛选',
  align = 'end',
  className = '',
}: CascadingFilterMenuProps) {
  const [open, setOpen] = useState(false)
  const [activeGroupId, setActiveGroupId] = useState<string>('')

  const activeCount = useMemo(
    () => groups.reduce((sum, g) => sum + (g.value ? 1 : 0), 0),
    [groups]
  )

  const activeSummary = useMemo(() => {
    const parts: string[] = []
    for (const g of groups) {
      if (!g.value) continue
      const opt = g.options.find(o => o.value === g.value)
      parts.push(`${g.label}: ${opt?.label || g.value}`)
    }
    return parts.join(' · ')
  }, [groups])

  // Ensure activeGroupId always points to a valid group when open
  useEffect(() => {
    if (!open) return
    if (groups.some(g => g.id === activeGroupId)) return
    const firstActive = groups.find(g => !!g.value)
    setActiveGroupId(firstActive?.id || groups[0]?.id || '')
  }, [open, groups, activeGroupId])

  const handleOpenChange = useCallback((nextOpen: boolean) => {
    setOpen(nextOpen)
    if (nextOpen) {
      const firstActive = groups.find(g => !!g.value)
      setActiveGroupId(firstActive?.id || groups[0]?.id || '')
    }
  }, [groups])

  const activeGroup = useMemo(
    () => groups.find(g => g.id === activeGroupId) || groups[0] || null,
    [groups, activeGroupId]
  )

  const handleClearAll = useCallback(() => {
    if (onClearAll) {
      onClearAll()
    } else {
      for (const g of groups) {
        if (g.value) g.onChange('')
      }
    }
  }, [groups, onClearAll])

  const handleCategoryKeyDown = useCallback((e: React.KeyboardEvent<HTMLButtonElement>, idx: number) => {
    if (!groups.length) return
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      const next = groups[(idx + 1) % groups.length]
      if (next) setActiveGroupId(next.id)
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      const prev = groups[(idx - 1 + groups.length) % groups.length]
      if (prev) setActiveGroupId(prev.id)
    }
  }, [groups])

  if (!groups.length) return null

  return (
    <Popover.Root open={open} onOpenChange={handleOpenChange}>
      <Popover.Trigger asChild>
        <button
          type="button"
          className={
            'nf-cfm-trigger' +
            (activeCount > 0 ? ' is-active' : '') +
            (open ? ' is-open' : '') +
            (className ? ` ${className}` : '')
          }
          aria-label={activeSummary ? `${label}（${activeSummary}）` : label}
          title={activeSummary || label}
        >
          <Filter size={13} />
          <span>{label}</span>
          {activeCount > 0 && (
            <span className="nf-cfm-count" aria-label={`已启用 ${activeCount} 项筛选`}>
              {activeCount}
            </span>
          )}
        </button>
      </Popover.Trigger>

      <Popover.Portal>
        <Popover.Content
          side="bottom"
          align={align}
          sideOffset={6}
          collisionPadding={12}
          className="nf-cfm-popover"
          onOpenAutoFocus={e => e.preventDefault()}
        >
          <div className="nf-cfm-shell">
            {/* Left category menu */}
            <div className="nf-cfm-cats" role="menu" aria-label="筛选维度">
              <div className="nf-cfm-cat-list">
                {groups.map((group, idx) => {
                  const isHovered = activeGroup?.id === group.id
                  const isFiltered = !!group.value
                  const selectedOpt = isFiltered
                    ? group.options.find(o => o.value === group.value)
                    : null
                  return (
                    <button
                      key={group.id}
                      type="button"
                      role="menuitem"
                      aria-haspopup="menu"
                      aria-expanded={isHovered}
                      className={
                        'nf-cfm-cat-row' +
                        (isHovered ? ' is-hovered' : '') +
                        (isFiltered ? ' is-filtered' : '')
                      }
                      onMouseEnter={() => setActiveGroupId(group.id)}
                      onFocus={() => setActiveGroupId(group.id)}
                      onClick={() => setActiveGroupId(group.id)}
                      onKeyDown={e => handleCategoryKeyDown(e, idx)}
                    >
                      <span className="nf-cfm-cat-label">{group.label}</span>
                      <span className="nf-cfm-cat-right">
                        {selectedOpt && (
                          <span className="nf-cfm-cat-val" title={selectedOpt.label}>
                            {selectedOpt.label}
                          </span>
                        )}
                        <ChevronRight size={13} className="nf-cfm-chevron" />
                      </span>
                    </button>
                  )
                })}
              </div>

              {activeCount > 0 && (
                <div className="nf-cfm-foot">
                  <button
                    type="button"
                    className="nf-cfm-clear"
                    onClick={handleClearAll}
                  >
                    <RotateCcw size={12} />
                    <span>清空筛选</span>
                  </button>
                </div>
              )}
            </div>

            {/* Attached right-side submenu */}
            {activeGroup && (
              <div
                className="nf-cfm-sub"
                role="menu"
                aria-label={`${activeGroup.label}选项`}
              >
                <div className="nf-cfm-sub-head">{activeGroup.label}</div>
                <div className="nf-cfm-sub-list">
                  {activeGroup.options.map(opt => {
                    const isSelected = activeGroup.value === opt.value
                    return (
                      <button
                        key={opt.value || '__all__'}
                        type="button"
                        role="menuitemradio"
                        aria-checked={isSelected}
                        disabled={opt.disabled}
                        className={
                          'nf-cfm-opt' +
                          (isSelected ? ' is-selected' : '') +
                          (opt.disabled ? ' is-disabled' : '')
                        }
                        onClick={() => {
                          if (opt.disabled) return
                          activeGroup.onChange(opt.value)
                        }}
                      >
                        <span className="nf-cfm-opt-check" aria-hidden="true">
                          {isSelected && <Check size={13} strokeWidth={2.4} />}
                        </span>
                        {opt.dotColor && (
                          <span
                            className="nf-cfm-opt-dot"
                            style={{ background: opt.dotColor }}
                            aria-hidden="true"
                          />
                        )}
                        <span className="nf-cfm-opt-label" title={opt.label}>
                          {opt.label}
                        </span>
                        {typeof opt.count === 'number' && (
                          <span className="nf-cfm-opt-count">{opt.count}</span>
                        )}
                      </button>
                    )
                  })}
                </div>
              </div>
            )}
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  )
}
