import React from 'react'
import { PanelLeft, Search } from 'lucide-react'
import { fmtShortcut } from '../platform.js'

export interface SecondarySidebarAction {
  icon: React.ComponentType<{ size?: number }>
  title: string
  ariaLabel?: string
  onClick: () => void
}

export interface SecondarySidebarSearch {
  id?: string
  value: string
  onChange: (value: string) => void
  placeholder: string
}

export interface SecondarySidebarShellProps {
  title: string
  /** Optional exceptional offline badge (never shown as fake decoration when healthy). */
  offline?: boolean
  /** Single primary CTA in the top header (enforces One Primary CTA per surface). */
  primaryAction?: SecondarySidebarAction | null
  onToggleCollapse?: () => void
  collapseTitle?: string
  search?: SecondarySidebarSearch | null
  className?: string
  children: React.ReactNode
  footer?: React.ReactNode
}

/**
 * Canonical Secondary Sidebar Primitive shared across all left-drawer modules
 * (`对话` / `创作台` / `伙伴` / `插件`).
 *
 * Architectural guarantees:
 * 1. Crisp single-row header aligned horizontally on one baseline with action icons.
 * 2. Enforces a single primary `+` CTA in the top header (eliminates stacked duplicate `+` buttons).
 * 3. Paired with the unified `--sidebar-w` CSS token so switching narrow-rail views never shifts width.
 */
export function SecondarySidebarShell({
  title,
  offline = false,
  primaryAction = null,
  onToggleCollapse,
  collapseTitle,
  search = null,
  className = '',
  children,
  footer = null,
}: SecondarySidebarShellProps) {
  const PrimaryIcon = primaryAction?.icon
  return (
    <div className={'nf-sec-shell' + (className ? ` ${className}` : '')}>
      <div className="nf-dlg-head">
        <div className="nf-dlg-title-row">
          <h2 className="nf-dlg-title">{title}</h2>
          {offline && (
            <span className="nf-dlg-offline-pill" title="Hearth 内核离线">
              离线
            </span>
          )}
        </div>
        <div className="nf-dlg-head-acts">
          {primaryAction && PrimaryIcon && (
            <button
              type="button"
              className="nf-icon-btn"
              title={primaryAction.title}
              aria-label={primaryAction.ariaLabel || primaryAction.title}
              onClick={primaryAction.onClick}
            >
              <PrimaryIcon size={15} />
            </button>
          )}
          {onToggleCollapse && (
            <button
              type="button"
              className="nf-icon-btn"
              title={collapseTitle || `收起侧边栏 (${fmtShortcut('⌘\\')})`}
              aria-label="收起侧边栏"
              onClick={onToggleCollapse}
            >
              <PanelLeft size={15} />
            </button>
          )}
        </div>
      </div>

      {search && (
        <div className="nf-dlg-search">
          <Search size={13} />
          <input
            id={search.id}
            type="text"
            placeholder={search.placeholder}
            value={search.value}
            onChange={e => search.onChange(e.target.value)}
          />
        </div>
      )}

      <div className="nf-sec-shell-body">
        {children}
      </div>

      {footer && (
        <div className="nf-sec-shell-foot">
          {footer}
        </div>
      )}
    </div>
  )
}
