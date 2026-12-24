/**
 * NoefLare Workbench UI Plugin Registry
 *
 * Aligns the frontend shell with the Hearth Cordis "Everything is a Plugin" architecture:
 * - The Workbench shell (`AppShell`, `Sidebar`, `CanvasHeader`) owns only layout, slots,
 *   command dispatch, and generic UI primitives.
 * - Feature modules register their navigation entries, sidebar widgets, canvas tab types,
 *   right-side drawers, full-stage views, trace renderers, and commands via `registerUIPlugin()`.
 */

const plugins = new Map()

/**
 * Register (or idempotently replace) a frontend UI plugin definition.
 * @param {{
 *   id: string,
 *   name: string,
 *   description: string,
 *   slots?: string[],
 *   kernelPlugins?: string[],
 *   nav?: Array<{ id: string, label: string, order?: number, icon: any, shortcut?: string, action?: string, mode?: string, matchModes?: string[], countKey?: string }>,
 *   sidebarWidgets?: Array<{ id: string, order?: number, component: any }>,
 *   canvasTabs?: Array<{ type: string, label: string, icon?: any, supportsCorpusDrawer?: boolean, component?: any }>,
 *   canvasDrawers?: Array<{ id: string, label: string, icon?: any }>,
 *   fullViews?: Array<{ mode: string, component: any }>,
 *   traceRenderers?: Array<{ id: string, match: (step: any) => boolean, render: (step: any) => any }>,
 *   commands?: Array<{ id: string, label: string, shortcut?: string }>
 * }} def
 */
export function registerUIPlugin(def) {
  if (!def || !def.id) throw new Error('registerUIPlugin: missing plugin id')
  plugins.set(def.id, {
    slots: [],
    kernelPlugins: [],
    nav: [],
    sidebarWidgets: [],
    canvasTabs: [],
    canvasDrawers: [],
    fullViews: [],
    traceRenderers: [],
    commands: [],
    ...def,
  })
  return () => plugins.delete(def.id)
}

export function getUIPlugins() {
  return [...plugins.values()]
}

export function getNavItems() {
  return getUIPlugins()
    .flatMap(p => (p.nav || []).map(item => ({ ...item, pluginId: p.id })))
    .sort((a, b) => (a.order ?? 100) - (b.order ?? 100))
}

export function getSidebarWidgets() {
  return getUIPlugins()
    .flatMap(p => (p.sidebarWidgets || []).map(item => ({ ...item, pluginId: p.id })))
    .sort((a, b) => (a.order ?? 100) - (b.order ?? 100))
}

export function getCanvasTabTypes() {
  return getUIPlugins().flatMap(p => (p.canvasTabs || []).map(item => ({ ...item, pluginId: p.id })))
}

export function getCanvasTabType(type) {
  for (const p of plugins.values()) {
    const hit = (p.canvasTabs || []).find(t => t.type === type)
    if (hit) return { ...hit, pluginId: p.id }
  }
  return null
}

export function getCanvasDrawers() {
  return getUIPlugins().flatMap(p => (p.canvasDrawers || []).map(item => ({ ...item, pluginId: p.id })))
}

export function getFullView(mode) {
  for (const p of plugins.values()) {
    const hit = (p.fullViews || []).find(v => v.mode === mode)
    if (hit) return { ...hit, pluginId: p.id }
  }
  return null
}

export function getTraceRenderer(step) {
  if (!step) return null
  for (const p of plugins.values()) {
    for (const r of p.traceRenderers || []) {
      try {
        if (typeof r.match === 'function' && r.match(step)) return r.render
      } catch {}
    }
  }
  return null
}

export function getCommands() {
  return getUIPlugins().flatMap(p => (p.commands || []).map(item => ({ ...item, pluginId: p.id })))
}
