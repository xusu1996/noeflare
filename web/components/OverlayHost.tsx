/**
 * NoefLare Unified Radix UI Overlay Host (web/components/OverlayHost.tsx)
 *
 * Replaces imperative #menu / #submenu / #dialog / #toast DOM manipulation
 * with accessible Radix UI DropdownMenu & Dialog primitives styled by the
 * existing design tokens in `web/overlays.css`.
 */
import React, { useEffect, useLayoutEffect, useRef, useSyncExternalStore } from 'react'
import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import * as Dialog from '@radix-ui/react-dialog'
import {
  subscribeOverlays,
  getOverlaySnapshot,
  normalizeMenuRows,
  closeMenu,
  closeDialog,
  setDialogInputValue,
  setSuggestHotIndex,
  run,
  type NormalizedMenuItem,
  type MenuState,
  type DialogState,
} from '../ui.js'

const MENU_ICONS: Record<string, string> = {
  folder: '<path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/>',
  'folder-open': '<path d="m6 14 1.5-2.9A2 2 0 0 1 9.24 10H20a2 2 0 0 1 1.94 2.5l-1.54 6a2 2 0 0 1-1.95 1.5H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h3.9a2 2 0 0 1 1.69.9l.81 1.2a2 2 0 0 0 1.67.9H18a2 2 0 0 1 2 2v2"/>',
  'folder-tree': '<path d="M20 10a1 1 0 0 0 1-1V6a1 1 0 0 0-1-1h-2.5a1 1 0 0 1-.8-.4l-.9-1.2A1 1 0 0 0 15 3h-2a1 1 0 0 0-1 1v5a1 1 0 0 0 1 1Z"/><path d="M20 21a1 1 0 0 0 1-1v-3a1 1 0 0 0-1-1h-2.9a1 1 0 0 1-.88-.55l-.42-.85a1 1 0 0 0-.92-.6H13a1 1 0 0 0-1 1v5a1 1 0 0 0 1 1Z"/><path d="M3 5a2 2 0 0 0 2 2h3"/><path d="M3 3v13a2 2 0 0 0 2 2h3"/>',
  list: '<path d="M3 12h.01"/><path d="M3 18h.01"/><path d="M3 6h.01"/><path d="M8 12h13"/><path d="M8 18h13"/><path d="M8 6h13"/>',
  'list-checks': '<path d="m3 17 2 2 4-4"/><path d="m3 7 2 2 4-4"/><path d="M13 6h8"/><path d="M13 12h8"/><path d="M13 18h8"/>',
  'arrows-up-down': '<path d="m21 16-4 4-4-4"/><path d="M17 20V4"/><path d="m3 8 4-4 4 4"/><path d="M7 4v16"/>',
  clock: '<circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/>',
  'eye-off': '<path d="M10.733 5.076a10.744 10.744 0 0 1 11.205 6.575 1 1 0 0 1 0 .696 10.747 10.747 0 0 1-1.444 2.49"/><path d="M14.084 14.158a3 3 0 0 1-4.242-4.242"/><path d="M17.479 17.499a10.75 10.75 0 0 1-15.417-5.151 1 1 0 0 1 0-.696 10.75 10.75 0 0 1 4.446-5.143"/><path d="m2 2 20 20"/>',
  'message-circle': '<path d="M7.9 20A9 9 0 1 0 4 16.1L2 22Z"/>',
  archive: '<rect width="20" height="5" x="2" y="3" rx="1"/><path d="M4 8v11a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8"/><path d="M10 12h4"/>',
  pin: '<path d="M12 17v5"/><path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z"/>',
  'pin-off': '<path d="M12 17v5"/><path d="M15 9.34V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H7.89"/><path d="m2 2 20 20"/><path d="M9 9v1.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h11"/>',
  pencil: '<path d="M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z"/>',
  'git-fork': '<circle cx="12" cy="18" r="3"/><circle cx="6" cy="6" r="3"/><circle cx="18" cy="6" r="3"/><path d="M18 9v2c0 .6-.4 1-1 1H7c-.6 0-1-.4-1-1V9"/><path d="M12 12v3"/>',
  copy: '<rect width="14" height="14" x="8" y="8" rx="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/>',
  trash: '<path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/>',
  plus: '<path d="M5 12h14"/><path d="M12 5v14"/>',
  check: '<path d="M20 6 9 17l-5-5"/>',
  sparkles: '<path d="M11.017 2.814a1 1 0 0 1 1.966 0l1.051 5.558a2 2 0 0 0 1.594 1.594l5.558 1.051a1 1 0 0 1 0 1.966l-5.558 1.051a2 2 0 0 0-1.594 1.594l-1.051 5.558a1 1 0 0 1-1.966 0l-1.051-5.558a2 2 0 0 0-1.594-1.594l-5.558-1.051a1 1 0 0 1 0-1.966l5.558-1.051a2 2 0 0 0 1.594-1.594z"/>',
  'file-text': '<path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/><path d="M10 9H8"/><path d="M16 13H8"/><path d="M16 17H8"/>',
  globe: '<circle cx="12" cy="12" r="10"/><path d="M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20"/><path d="M2 12h20"/>',
  sliders: '<line x1="21" x2="14" y1="4" y2="4"/><line x1="10" x2="3" y1="4" y2="4"/><line x1="21" x2="12" y1="12" y2="12"/><line x1="8" x2="3" y1="12" y2="12"/><line x1="21" x2="16" y1="20" y2="20"/><line x1="12" x2="3" y1="20" y2="20"/>',
  restore: '<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/>',
  download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" x2="12" y1="15" y2="3"/>',
  image: '<rect width="18" height="18" x="3" y="3" rx="2" ry="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21"/>',
  hash: '<line x1="4" x2="20" y1="9" y2="9"/><line x1="4" x2="20" y1="15" y2="15"/><line x1="10" x2="8" y1="3" y2="21"/><line x1="16" x2="14" y1="3" y2="21"/>',
  search: '<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>',
  history: '<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M12 7v5l4 2"/>',
  save: '<path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"/><polyline points="17 21 17 13 7 13 7 21"/><polyline points="7 3 7 8 15 8"/>',
  'file-pdf': '<path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/><path d="M10 13h2a1.5 1.5 0 0 1 0 3h-2v-3Zm0 3v2"/>',
  code: '<polyline points="16 18 22 12 16 6"/><polyline points="8 6 2 12 8 18"/>',
  mic: '<path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><line x1="12" x2="12" y1="19" y2="22"/>',
  'check-circle': '<path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/>',
  'chevron-right': '<path d="m9 18 6-6-6-6"/>',
}

function MenuIcon({ name, cls = 'nf-mi-ico', size = 14 }: { name?: string; cls?: string; size?: number }) {
  if (!name || !MENU_ICONS[name]) return null
  return (
    <span className={cls} aria-hidden="true">
      <svg
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
        dangerouslySetInnerHTML={{ __html: MENU_ICONS[name] }}
      />
    </span>
  )
}

function renderRadixRows(rows: NormalizedMenuItem[]) {
  return rows.map((row, idx) => {
    if (row.kind === 'sep') {
      return <DropdownMenu.Separator key={`sep-${idx}`} className="nf-mi-sep" />
    }
    if (row.kind === 'group') {
      return (
        <DropdownMenu.Label key={`grp-${idx}`} className="group">
          {row.label}
        </DropdownMenu.Label>
      )
    }
    if (row.children) {
      const resolved = typeof row.children === 'function' ? row.children() : row.children
      const subItems = normalizeMenuRows(Array.isArray(resolved) ? resolved : [])
      return (
        <DropdownMenu.Sub key={`sub-${idx}`}>
          <DropdownMenu.SubTrigger className={row.cls || undefined} title={row.label}>
            <MenuIcon name={row.icon} />
            <span className="nf-mi-label">{row.label}</span>
            <MenuIcon name="chevron-right" cls="nf-mi-chev" size={13} />
          </DropdownMenu.SubTrigger>
          <DropdownMenu.Portal>
            <DropdownMenu.SubContent id="submenu" sideOffset={4} collisionPadding={9}>
              {renderRadixRows(subItems)}
            </DropdownMenu.SubContent>
          </DropdownMenu.Portal>
        </DropdownMenu.Sub>
      )
    }
    return (
      <DropdownMenu.Item
        key={`item-${idx}`}
        className={row.cls || undefined}
        disabled={row.disabled}
        data-checked={row.checked ? 'true' : undefined}
        title={row.label}
        onSelect={() => {
          closeMenu(false)
          if (row.onClick) run(() => row.onClick!())
        }}
      >
        <MenuIcon name={row.icon} />
        <span className="nf-mi-label">{row.label}</span>
        {row.checked ? (
          <MenuIcon name="check" cls="nf-mi-check" size={14} />
        ) : row.detail ? (
          <small className="nf-mi-detail">{row.detail}</small>
        ) : null}
      </DropdownMenu.Item>
    )
  })
}

function RadixMenuLayer({ menu }: { menu: MenuState }) {
  const { rect, right, rows, mode } = menu
  return (
    <DropdownMenu.Root
      key={menu.id}
      open={true}
      modal={false}
      onOpenChange={open => {
        if (!open) closeMenu(true)
      }}
    >
      <DropdownMenu.Trigger asChild>
        <span
          aria-hidden="true"
          style={{
            position: 'fixed',
            top: rect.top,
            left: rect.left,
            width: Math.max(1, rect.width),
            height: Math.max(1, rect.height),
            pointerEvents: 'none',
            opacity: 0,
            zIndex: -1,
          }}
        />
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          id="menu"
          data-mode={mode || 'menu'}
          side="bottom"
          align={right ? 'end' : 'start'}
          sideOffset={6}
          collisionPadding={9}
          onCloseAutoFocus={e => e.preventDefault()}
        >
          {renderRadixRows(rows)}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  )
}

function SuggestMenuLayer({ menu }: { menu: MenuState }) {
  const ref = useRef<HTMLDivElement | null>(null)
  const actionItems = menu.rows.filter(r => r.kind === 'item' && !r.disabled)

  useLayoutEffect(() => {
    const node = ref.current
    if (!node) return
    const pad = 9
    const { width, height } = node.getBoundingClientRect()
    const x = menu.right ? menu.rect.right - width : menu.rect.left
    const y = menu.rect.bottom + 6 + height > innerHeight - pad && menu.rect.top > innerHeight - menu.rect.bottom
      ? menu.rect.top - height - 6
      : menu.rect.bottom + 6
    node.style.left = Math.max(pad, Math.min(innerWidth - width - pad, x)) + 'px'
    node.style.top = Math.max(pad, Math.min(innerHeight - height - pad, y)) + 'px'
  }, [menu.id, menu.rect, menu.right, menu.rows.length])

  useEffect(() => {
    const node = ref.current
    const hot = node?.querySelector('button.hot')
    hot?.scrollIntoView({ block: 'nearest' })
  }, [menu.hotIndex])

  useEffect(() => {
    const onPointerDown = (e: PointerEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) closeMenu(false)
    }
    document.addEventListener('pointerdown', onPointerDown, true)
    return () => document.removeEventListener('pointerdown', onPointerDown, true)
  }, [])

  let actionIdx = -1
  return (
    <div
      ref={ref}
      id="menu"
      className="nf-suggest-menu"
      role="menu"
      data-mode="suggest"
      style={{ position: 'fixed', zIndex: 850 }}
      onMouseDown={e => e.preventDefault()}
    >
      {menu.rows.map((row, idx) => {
        if (row.kind === 'sep') return <hr key={`sep-${idx}`} role="separator" />
        if (row.kind === 'group') return <div key={`grp-${idx}`} className="group">{row.label}</div>
        const curActionIdx = row.disabled ? -1 : ++actionIdx
        const isHot = !row.disabled && curActionIdx === menu.hotIndex && actionItems.length > 0
        return (
          <button
            key={`item-${idx}`}
            type="button"
            role="menuitem"
            className={(row.cls || '') + (isHot ? ' hot' : '')}
            disabled={row.disabled}
            title={row.label}
            onMouseDown={e => e.preventDefault()}
            onMouseEnter={() => {
              if (!row.disabled && curActionIdx >= 0) setSuggestHotIndex(curActionIdx)
            }}
            onClick={() => {
              closeMenu(false)
              if (row.onClick) run(() => row.onClick!())
            }}
          >
            <MenuIcon name={row.icon} />
            <span className="nf-mi-label">{row.label}</span>
            {row.detail && <small className="nf-mi-detail">{row.detail}</small>}
          </button>
        )
      })}
    </div>
  )
}

function RadixDialogLayer({ dlg }: { dlg: DialogState }) {
  const domSlotRef = useRef<HTMLDivElement | null>(null)
  const inputRef = useRef<HTMLInputElement | null>(null)
  const isDomNode = typeof HTMLElement !== 'undefined' && dlg.content instanceof HTMLElement

  useLayoutEffect(() => {
    const slot = domSlotRef.current
    if (!slot || !isDomNode) return
    slot.replaceChildren(dlg.content as HTMLElement)
  }, [dlg.id, dlg.content, isDomNode])

  useEffect(() => {
    if (dlg.initial != null) {
      requestAnimationFrame(() => inputRef.current?.select())
    }
  }, [dlg.id, dlg.initial])

  return (
    <Dialog.Root
      key={dlg.id}
      open={true}
      onOpenChange={open => {
        if (!open) closeDialog('cancel')
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="nf-radix-backdrop" />
        <Dialog.Content
          id="dialog"
          className="nf-radix-dialog"
          data-nf-dialog-open="true"
          aria-describedby={undefined}
          onOpenAutoFocus={e => {
            if (dlg.initial != null) {
              e.preventDefault()
              requestAnimationFrame(() => {
                inputRef.current?.focus()
                inputRef.current?.select()
              })
            }
          }}
        >
          <Dialog.Title asChild>
            <h2>{dlg.title}</h2>
          </Dialog.Title>
          {dlg.content ? (
            typeof dlg.content === 'string' ? (
              <p>{dlg.content}</p>
            ) : dlg.content instanceof HTMLElement ? (
              <div ref={domSlotRef} />
            ) : (
              dlg.content
            )
          ) : null}
          {dlg.initial != null && (
            <input
              ref={inputRef}
              value={dlg.inputValue}
              onChange={e => setDialogInputValue(e.target.value)}
              onKeyDown={e => {
                if (!e.nativeEvent.isComposing && e.key === 'Enter') {
                  e.preventDefault()
                  closeDialog('ok')
                }
              }}
            />
          )}
          <div className="actions">
            <button type="button" className="soft" onClick={() => closeDialog('cancel')}>
              取消
            </button>
            <button type="button" className="primary" onClick={() => closeDialog('ok')}>
              {dlg.ok}
            </button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

export function OverlayHost() {
  const snap = useSyncExternalStore(subscribeOverlays, getOverlaySnapshot, getOverlaySnapshot)
  return (
    <>
      {snap.menu && (
        snap.menu.mode === 'suggest'
          ? <SuggestMenuLayer menu={snap.menu} />
          : <RadixMenuLayer menu={snap.menu} />
      )}
      {snap.dialog && <RadixDialogLayer dlg={snap.dialog} />}
      <div id="toast" role="status" className={snap.toast.visible ? 'show' : ''}>
        {snap.toast.msg}
      </div>
    </>
  )
}
