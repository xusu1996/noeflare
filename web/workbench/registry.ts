/**
 * NoefLare Workbench Module Registry (web/workbench/registry.ts)
 *
 * Lightweight registry for built-in frontend workbench modules (nav items,
 * sidebar widgets, canvas tabs, drawers, full views, trace renderers, menus,
 * exporters, editor tools, and commands). Every module callback runs inside
 * try/catch so a single bug never crashes menus, trace streams, or the shell.
 */
import type { ComponentType } from 'react'
import { getPluginHost, type PluginHost } from './plugin-host.js'

export interface WorkbenchMenuContext {
  host?: PluginHost
  onlyGroup?: 'file' | 'copy'
  [key: string]: any
}

export interface NavItem {
  id: string
  label: string
  mode?: string
  icon?: ComponentType<any>
  order?: number
  [key: string]: any
}

export interface SidebarWidget {
  id: string
  order?: number
  component: ComponentType<any>
  [key: string]: any
}

export interface CanvasTabType {
  type: string
  label?: string
  icon?: ComponentType<any>
  supportsCorpus?: boolean
  component?: ComponentType<any>
  [key: string]: any
}

export interface CanvasDrawer {
  id: string
  label?: string
  component: ComponentType<any>
  [key: string]: any
}

export interface FullViewDef {
  mode: string
  component: ComponentType<any>
  [key: string]: any
}

export interface TraceRendererDef {
  match: (step: any) => boolean
  render: (...args: any[]) => any
}

export interface DynamicMenuEntry {
  group?: string
  order?: number
  label?: string | ((ctx: WorkbenchMenuContext) => string)
  detail?: string | ((ctx: WorkbenchMenuContext) => string)
  when?: (ctx: WorkbenchMenuContext) => boolean
  onClick?: (ctx: WorkbenchMenuContext) => any
  children?: any[] | ((ctx: WorkbenchMenuContext) => any[])
  [key: string]: any
}

export type DynamicMenuEntryOrFactory =
  | DynamicMenuEntry
  | DynamicMenuEntry[]
  | ((ctx: WorkbenchMenuContext) => DynamicMenuEntry | DynamicMenuEntry[] | null | undefined)

export interface CommandItem {
  id: string
  label: string
  shortcut?: string
  onRun: (wb: any) => any
  [key: string]: any
}

export interface RightToolDef {
  id: string
  label: string
  description?: string
  icon?: any
  order?: number
  defaultPinned?: boolean
  component?: any
}

export interface UIPluginDef {
  id: string
  name?: string
  description?: string
  slots?: string[]
  kernelPlugins?: string[]
  nav?: NavItem[]
  sidebarWidgets?: SidebarWidget[]
  rightTools?: RightToolDef[]
  canvasTabs?: CanvasTabType[]
  canvasDrawers?: CanvasDrawer[]
  fullViews?: FullViewDef[]
  traceRenderers?: TraceRendererDef[]
  workMenus?: DynamicMenuEntryOrFactory[]
  exporters?: DynamicMenuEntryOrFactory[]
  editorTools?: DynamicMenuEntryOrFactory[]
  commands?: CommandItem[]
}

export type RegisteredUIPlugin = Required<
  Pick<
    UIPluginDef,
    | 'id'
    | 'slots'
    | 'kernelPlugins'
    | 'nav'
    | 'sidebarWidgets'
    | 'rightTools'
    | 'canvasTabs'
    | 'canvasDrawers'
    | 'fullViews'
    | 'traceRenderers'
    | 'workMenus'
    | 'exporters'
    | 'editorTools'
    | 'commands'
  >
> &
  UIPluginDef

export type ResolvedMenuEntry = Omit<DynamicMenuEntry, 'onClick' | 'label' | 'detail' | 'children'> & {
  label?: string
  detail?: string
  children?: any[] | (() => any[]) | ((ctx: WorkbenchMenuContext) => any[])
  pluginId: string
  onClick: (() => any) | null
}

export type MenuRow = string | null | ResolvedMenuEntry

const plugins = new Map<string, RegisteredUIPlugin>()

function safeCall<T = any>(label: string, fn: ((...args: any[]) => T) | undefined, ...args: any[]): T | undefined {
  if (typeof fn !== 'function') return undefined
  try {
    return fn(...args)
  } catch (err) {
    console.warn(`[workbench:${label}]`, err)
    return undefined
  }
}

export function registerUIPlugin(def: UIPluginDef): () => boolean {
  if (!def || !def.id) throw new Error('registerUIPlugin: missing plugin id')
  plugins.set(def.id, {
    slots: [],
    kernelPlugins: [],
    nav: [],
    sidebarWidgets: [],
    rightTools: [],
    canvasTabs: [],
    canvasDrawers: [],
    fullViews: [],
    traceRenderers: [],
    workMenus: [],
    exporters: [],
    editorTools: [],
    commands: [],
    ...def,
  })
  return () => plugins.delete(def.id)
}

export function getUIPlugins(): RegisteredUIPlugin[] {
  return [...plugins.values()]
}

export function getNavItems(): Array<NavItem & { pluginId: string }> {
  return getUIPlugins()
    .flatMap(p => (p.nav || []).map(item => ({ ...item, pluginId: p.id })))
    .sort((a, b) => (a.order ?? 100) - (b.order ?? 100))
}

export function getSidebarWidgets(): Array<SidebarWidget & { pluginId: string }> {
  return getUIPlugins()
    .flatMap(p => (p.sidebarWidgets || []).map(item => ({ ...item, pluginId: p.id })))
    .sort((a, b) => (a.order ?? 100) - (b.order ?? 100))
}

export function getRightTools(): Array<RightToolDef & { pluginId: string }> {
  return getUIPlugins()
    .flatMap(p => (p.rightTools || []).map(item => ({ ...item, pluginId: p.id })))
    .sort((a, b) => (a.order ?? 100) - (b.order ?? 100))
}

export function getCanvasTabTypes(): Array<CanvasTabType & { pluginId: string }> {
  return getUIPlugins().flatMap(p => (p.canvasTabs || []).map(item => ({ ...item, pluginId: p.id })))
}

export function getCanvasTabType(type: string): (CanvasTabType & { pluginId: string }) | null {
  for (const p of getUIPlugins()) {
    const hit = (p.canvasTabs || []).find(t => t.type === type)
    if (hit) return { ...hit, pluginId: p.id }
  }
  return null
}

export function getCanvasDrawers(): Array<CanvasDrawer & { pluginId: string }> {
  return getUIPlugins().flatMap(p => (p.canvasDrawers || []).map(item => ({ ...item, pluginId: p.id })))
}

export function getFullView(mode: string): (FullViewDef & { pluginId: string }) | null {
  for (const p of getUIPlugins()) {
    const hit = (p.fullViews || []).find(v => v.mode === mode)
    if (hit) return { ...hit, pluginId: p.id }
  }
  return null
}

export function getTraceRenderer(step: any): ((...args: any[]) => any) | null {
  if (!step) return null
  for (const p of getUIPlugins()) {
    for (const r of p.traceRenderers || []) {
      if (safeCall(`${p.id}:trace.match`, r.match, step)) {
        return (...args: any[]) => safeCall(`${p.id}:trace.render`, r.render, ...args) ?? null
      }
    }
  }
  return null
}

const WORK_MENU_GROUPS = ['organize', 'transform', 'export', 'system', 'danger'] as const

function wrapSafeHandler(
  pluginId: string,
  slot: string,
  fn: ((ctx: WorkbenchMenuContext) => any) | undefined,
  ctx: WorkbenchMenuContext
): (() => any) | null {
  if (typeof fn !== 'function') return null
  return () => {
    try {
      const out = fn(ctx)
      if (out && typeof out.catch === 'function') {
        out.catch((err: unknown) => console.warn(`[workbench:${pluginId}:${slot}]`, err))
      }
      return out
    } catch (err) {
      console.warn(`[workbench:${pluginId}:${slot}]`, err)
      return undefined
    }
  }
}

export function getWorkMenuItems(ctx: WorkbenchMenuContext = {}): MenuRow[] {
  const hostCtx: WorkbenchMenuContext = ctx.host ? ctx : { ...ctx, host: getPluginHost() }
  const buckets = new Map<string, ResolvedMenuEntry[]>(
    WORK_MENU_GROUPS.map(g => [g, []])
  )
  for (const p of getUIPlugins()) {
    for (const entry of p.workMenus || []) {
      try {
        const resolved = typeof entry === 'function' ? entry(hostCtx) : entry
        if (!resolved) continue
        const list = Array.isArray(resolved) ? resolved : [resolved]
        for (const item of list) {
          if (!item) continue
          if (typeof item.when === 'function' && !item.when(hostCtx)) continue
          const grp = (WORK_MENU_GROUPS as readonly string[]).includes(item.group || '')
            ? item.group!
            : 'organize'
          buckets.get(grp)!.push({
            ...item,
            label: typeof item.label === 'function' ? item.label(hostCtx) : item.label,
            detail: typeof item.detail === 'function' ? item.detail(hostCtx) : item.detail,
            onClick: wrapSafeHandler(p.id, 'work.menu', item.onClick, hostCtx),
            children: typeof item.children === 'function' ? () => (item.children as Function)(hostCtx) : item.children,
            pluginId: p.id,
          })
        }
      } catch (err) {
        console.warn(`[workbench:${p.id}:work.menu]`, err)
      }
    }
  }
  const rows: MenuRow[] = []
  for (const grp of WORK_MENU_GROUPS) {
    const items = buckets.get(grp)!.sort((a, b) => (a.order ?? 100) - (b.order ?? 100))
    if (!items.length) continue
    if (rows.length) rows.push(null)
    rows.push(...items)
  }
  return rows
}

export function getExporters(ctx: WorkbenchMenuContext = {}): MenuRow[] {
  const hostCtx: WorkbenchMenuContext = ctx.host ? ctx : { ...ctx, host: getPluginHost() }
  const copyItems: ResolvedMenuEntry[] = []
  const fileItems: ResolvedMenuEntry[] = []
  for (const p of getUIPlugins()) {
    for (const entry of p.exporters || []) {
      try {
        const resolved = typeof entry === 'function' ? entry(hostCtx) : entry
        if (!resolved || Array.isArray(resolved)) continue
        const item = resolved
        if (typeof item.when === 'function' && !item.when(hostCtx)) continue
        const norm = {
          ...item,
          label: typeof item.label === 'function' ? item.label(hostCtx) : item.label,
          detail: typeof item.detail === 'function' ? item.detail(hostCtx) : item.detail,
          onClick: wrapSafeHandler(p.id, 'work.exporter', item.onClick, hostCtx),
          pluginId: p.id,
        }
        if (item.group === 'copy') copyItems.push(norm)
        else fileItems.push(norm)
      } catch (err) {
        console.warn(`[workbench:${p.id}:work.exporter]`, err)
      }
    }
  }
  copyItems.sort((a, b) => (a.order ?? 100) - (b.order ?? 100))
  fileItems.sort((a, b) => (a.order ?? 100) - (b.order ?? 100))
  if (hostCtx.onlyGroup === 'file') return fileItems
  if (hostCtx.onlyGroup === 'copy') return copyItems
  const rows: MenuRow[] = []
  if (copyItems.length) rows.push('快捷复制', ...copyItems)
  if (fileItems.length) {
    if (rows.length) rows.push(null)
    rows.push('导出为文件', ...fileItems)
  }
  return rows
}

export function getEditorTools(ctx: WorkbenchMenuContext = {}): MenuRow[] {
  const hostCtx: WorkbenchMenuContext = ctx.host ? ctx : { ...ctx, host: getPluginHost() }
  const groups = new Map<string, ResolvedMenuEntry[]>()
  for (const p of getUIPlugins()) {
    for (const entry of p.editorTools || []) {
      try {
        const resolved = typeof entry === 'function' ? entry(hostCtx) : entry
        if (!resolved || Array.isArray(resolved)) continue
        const item = resolved
        if (typeof item.when === 'function' && !item.when(hostCtx)) continue
        const g = item.group || '编辑工具'
        if (!groups.has(g)) groups.set(g, [])
        groups.get(g)!.push({
          ...item,
          label: typeof item.label === 'function' ? item.label(hostCtx) : item.label,
          detail: typeof item.detail === 'function' ? item.detail(hostCtx) : item.detail,
          onClick: wrapSafeHandler(p.id, 'editor.tool', item.onClick, hostCtx),
          pluginId: p.id,
        })
      } catch (err) {
        console.warn(`[workbench:${p.id}:editor.tool]`, err)
      }
    }
  }
  const rows: MenuRow[] = []
  for (const [title, items] of groups.entries()) {
    if (!items.length) continue
    if (rows.length) rows.push(null)
    rows.push(title, ...items.sort((a, b) => (a.order ?? 100) - (b.order ?? 100)))
  }
  return rows
}

export function getCommands(): Array<CommandItem & { pluginId: string }> {
  return getUIPlugins()
    .flatMap(p => (p.commands || []).map(item => ({ ...item, pluginId: p.id })))
}
