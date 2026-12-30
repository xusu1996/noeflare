import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Search, Command } from 'lucide-react'
import { getCommands, getNavItems, getCanvasTabTypes, getCanvasDrawers } from './workbench/registry.js'
import { fmtShortcut } from './platform.js'
import { M, animateEnter, animateExit, usePresence } from './motion.js'

/**
 * Global Command Palette (⇧⌘P / ⌘P).
 * Dynamically aggregates registered UI plugin commands, navigation items,
 * canvas tab types, drawers, layout toggles, and theme actions.
 */
export function CommandPalette({ open, onClose, onExecute }) {
  const [query, setQuery] = useState('')
  const [idx, setIdx] = useState(0)
  const inputRef = useRef(null)
  const maskRef = useRef(null)
  const panelRef = useRef(null)
  const { rendered, exiting, doneExit } = usePresence(open)

  useEffect(() => {
    if (open) {
      setQuery('')
      setIdx(0)
      requestAnimationFrame(() => inputRef.current?.focus())
    }
  }, [open])

  useLayoutEffect(() => {
    if (!rendered) return
    const mask = maskRef.current
    const panel = panelRef.current
    if (open && !exiting) {
      animateEnter(mask, { opacity: [0, 1] }, { duration: 0.14 })
      animateEnter(panel, { opacity: [0, 1], scale: [0.96, 1], y: [-8, 0] }, {
        type: M?.spring || 'spring',
        bounce: 0.08,
        visualDuration: 0.18,
      })
    } else if (exiting) {
      let alive = true
      Promise.all([
        animateExit(mask, { opacity: 0 }, { duration: 0.12 }),
        animateExit(panel, { opacity: 0, scale: 0.97, y: -6 }, { duration: 0.12 }),
      ]).then(() => { if (alive) doneExit() })
      return () => { alive = false }
    }
  }, [rendered, open, exiting])

  const allCommands = useMemo(() => {
    const out = []
    const seen = new Set()
    const push = item => {
      if (!item || seen.has(item.id)) return
      seen.add(item.id)
      out.push(item)
    }

    const DEPRECATED_IDS = new Set([
      'mode.works',
      'corpus.search',
      'cite-check',
      'editor-cite-check',
      'nav:works',
      'nav:corpus',
      'drawer:corpus',
    ])

    for (const c of getCommands()) {
      if (DEPRECATED_IDS.has(c.id)) continue
      push({ id: c.id, group: '插件命令', label: c.label, shortcut: c.shortcut ? fmtShortcut(c.shortcut) : '', pluginId: c.pluginId, onRun: c.onRun })
    }
    push({
      id: 'nav:memory',
      group: '导航',
      label: '前往「记忆流」',
      shortcut: '',
      mode: 'memory',
    })
    for (const nav of getNavItems()) {
      if (nav.id === 'works' || nav.id === 'corpus' || nav.mode === 'works' || nav.mode === 'corpus') continue
      push({
        id: `nav:${nav.id}`,
        group: '导航',
        label: `前往「${nav.label}」`,
        shortcut: nav.shortcut ? fmtShortcut(nav.shortcut) : '',
        mode: nav.mode,
        action: nav.action,
      })
    }
    for (const tab of getCanvasTabTypes()) {
      push({
        id: `tab:${tab.type}`,
        group: '画布标签',
        label: `打开${tab.label}`,
        shortcut: tab.type === 'newtab' ? fmtShortcut('⌘T') : '',
      })
    }
    for (const dr of getCanvasDrawers()) {
      if (dr.id === 'corpus') continue
      push({
        id: `drawer:${dr.id}`,
        group: '右侧抽屉',
        label: `切换「${dr.label}」抽屉`,
        shortcut: '',
      })
    }

    push({ id: 'layout.toggleSidebar', group: '工作台布局', label: '展开 / 收起左侧边栏', shortcut: fmtShortcut('⌘\\') })
    push({ id: 'layout.toggleChat', group: '工作台布局', label: '显示 / 隐藏对话分栏', shortcut: fmtShortcut('⇧⌘F') })
    push({ id: 'layout.toggleRight', group: '工作台布局', label: '展开 / 收起右侧画布', shortcut: fmtShortcut('⇧⌘B') })
    push({ id: 'theme.toggle', group: '外观', label: '切换宣纸浅色 / 墨夜深色主题', shortcut: '' })
    push({ id: 'settings.open', group: '系统', label: '打开全页设置', shortcut: fmtShortcut('⌘,') })
    return out
  }, [open])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return allCommands
    return allCommands.filter(c =>
      [c.label, c.group, c.id, c.pluginId].filter(Boolean).join(' ').toLowerCase().includes(q)
    )
  }, [allCommands, query])

  useEffect(() => { setIdx(0) }, [query])

  if (!rendered) return null

  const runItem = item => {
    if (!item) return
    onClose?.()
    onExecute?.(item)
  }

  return (
    <div
      ref={maskRef}
      className="nf-cmdpal-mask"
      role="dialog"
      aria-modal="true"
      aria-label="全局命令面板"
      onClick={e => { if (e.target === e.currentTarget) onClose?.() }}
    >
      <div ref={panelRef} className="nf-cmdpal">
        <div className="nf-cmdpal-head">
          <Search size={14} />
          <input
            ref={inputRef}
            value={query}
            placeholder="输入命令、导航或插件动作…"
            autoComplete="off"
            spellCheck={false}
            onChange={e => setQuery(e.target.value)}
            onKeyDown={e => {
              if (e.key === 'Escape') { e.preventDefault(); onClose?.() }
              else if (e.key === 'ArrowDown') { e.preventDefault(); setIdx(i => Math.min(Math.max(0, filtered.length - 1), i + 1)) }
              else if (e.key === 'ArrowUp') { e.preventDefault(); setIdx(i => Math.max(0, i - 1)) }
              else if (e.key === 'Enter' && filtered[idx]) { e.preventDefault(); runItem(filtered[idx]) }
            }}
          />
          <kbd>Esc</kbd>
        </div>
        <div className="nf-cmdpal-list">
          {filtered.length ? filtered.map((item, i) => (
            <button
              key={item.id}
              type="button"
              className={'nf-cmdpal-item' + (i === idx ? ' on' : '')}
              onMouseEnter={() => setIdx(i)}
              onClick={() => runItem(item)}
            >
              <Command size={12} />
              <span className="nf-cmdpal-label">{item.label}</span>
              <small className="nf-cmdpal-group">{item.group}</small>
              {item.shortcut && <kbd>{item.shortcut}</kbd>}
            </button>
          )) : (
            <div className="nf-cmdpal-empty">没有匹配的命令</div>
          )}
        </div>
      </div>
    </div>
  )
}
