/**
 * NoefLare Workbench Unified External Store & Typed Action Bus (web/workbench/store.ts)
 *
 * Single source of truth for reactive workbench state (currentWork, works, corpus,
 * usedCorpusIds, tabs, activeTabKey, activeWorkId) backed by React 19
 * `useSyncExternalStore`, plus typed action dispatchers and reader slots.
 */
import { useRef, useSyncExternalStore } from 'react'

export interface WorkbenchTab {
  key: string
  type: string
  title?: string
  workId?: string
  spaceId?: string
  url?: string
  localPath?: string
  [key: string]: unknown
}

export interface WorkbenchState {
  currentWork: any
  works: any[]
  corpus: any[]
  usedCorpusIds: Set<string>
  tabs: WorkbenchTab[]
  activeTabKey: string
  activeWorkId: string | null
}

export interface BrowserReader {
  getState?: () => any
  extractPage?: () => Promise<any>
}

export type ArtifactReader = () => any

declare global {
  interface Window {
    __noeflareBrowserState?: () => any
    __noeflareExtractBrowserPage?: () => Promise<any> | undefined
    __noeflareArtifactState?: () => any
  }
}

type Listener = () => void
type ActionHandler<T = any> = (detail: T) => void

const listeners = new Set<Listener>()
const actionHandlers = new Map<string, Set<ActionHandler>>()
let version = 0

const EMPTY_SET = new Set<string>()

// Single canonical state container shared by services, React shell, and plugins.
const workbenchState: WorkbenchState = {
  currentWork: null,
  works: [],
  corpus: [],
  usedCorpusIds: EMPTY_SET,
  tabs: [],
  activeTabKey: '',
  activeWorkId: null,
}

let browserReader: BrowserReader | null = null
let artifactReader: ArtifactReader | null = null

function bump(): void {
  version++
  for (const fn of listeners) {
    try { fn() } catch {}
  }
}

// Keep host `executeJavaScript("window.dispatchEvent(new Event('workspace'))")` working seamlessly.
if (typeof window !== 'undefined') {
  window.addEventListener('workspace', bump)
}

export function subscribeWorkbench(fn: Listener): () => void {
  listeners.add(fn)
  return () => { listeners.delete(fn) }
}

export function getWorkbenchState(): WorkbenchState {
  return workbenchState
}

export function getCurrentWork(): any {
  return workbenchState.currentWork
}

export function setCurrentWork(work: any, silent = false): void {
  const next = work ?? null
  if (workbenchState.currentWork === next) return
  workbenchState.currentWork = next
  if (!silent) bump()
}

export function getWorks(): any[] {
  return workbenchState.works
}

export function setWorks(list: any, silent = false): void {
  workbenchState.works = Array.isArray(list) ? list : []
  if (!silent) bump()
}

export function getCorpus(): any[] {
  return workbenchState.corpus
}

export function setCorpus(list: any, silent = false): void {
  workbenchState.corpus = Array.isArray(list) ? list : []
  if (!silent) bump()
}

export function getUsedCorpusIds(): Set<string> {
  return workbenchState.usedCorpusIds
}

export function setUsedCorpusIds(ids: unknown, silent = false): void {
  workbenchState.usedCorpusIds = ids instanceof Set ? (ids as Set<string>) : EMPTY_SET
  if (!silent) bump()
}

export function getWorkbenchTabs(): {
  tabs: WorkbenchTab[]
  activeTabKey: string
  activeWorkId: string | null
} {
  return {
    tabs: workbenchState.tabs,
    activeTabKey: workbenchState.activeTabKey,
    activeWorkId: workbenchState.activeWorkId,
  }
}

export function setWorkbenchTabs(
  tabs: WorkbenchTab[],
  activeTabKey = '',
  activeWorkId: string | null = null,
  silent = false
): void {
  const nextTabs = Array.isArray(tabs) ? tabs : []
  const nextKey = String(activeTabKey || '')
  const nextWorkId = activeWorkId || null
  const unchanged =
    workbenchState.tabs === nextTabs &&
    workbenchState.activeTabKey === nextKey &&
    workbenchState.activeWorkId === nextWorkId
  if (unchanged) return
  workbenchState.tabs = nextTabs
  workbenchState.activeTabKey = nextKey
  workbenchState.activeWorkId = nextWorkId
  if (!silent) bump()
}

export function getActiveWorkId(): string | null {
  return workbenchState.activeWorkId
}

export function setActiveWorkId(id: string | null | undefined): void {
  const next = id || null
  if (workbenchState.activeWorkId === next) return
  workbenchState.activeWorkId = next
  bump()
}

export function useActiveWorkId(): string | null {
  return useSyncExternalStore(subscribeWorkbench, getActiveWorkId, getActiveWorkId)
}

export function getWorkbenchVersion(): number {
  return version
}

/**
 * Notify workbench subscribers of state changes.
 */
export function notifyWorkbench(): void {
  bump()
}

/**
 * Subscribe to any workbench state update (for views that read multiple fields from store / `d` / `noe`).
 */
export function useWorkbenchVersion(): number {
  return useSyncExternalStore(subscribeWorkbench, getWorkbenchVersion, getWorkbenchVersion)
}

/**
 * Sliced subscription hook: only re-renders the consuming component when the
 * selected value changes (by `Object.is` or custom `isEqual`).
 */
export function useWorkbenchSelector<T>(
  selector: () => T,
  isEqual: (a: T, b: T) => boolean = Object.is
): T {
  const cacheRef = useRef<{ initialized: boolean; value: T | undefined }>({
    initialized: false,
    value: undefined,
  })
  return useSyncExternalStore(
    subscribeWorkbench,
    () => {
      const next = selector()
      if (cacheRef.current.initialized && isEqual(cacheRef.current.value as T, next)) {
        return cacheRef.current.value as T
      }
      cacheRef.current.initialized = true
      cacheRef.current.value = next
      return next
    },
    () => selector()
  )
}

/**
 * Typed action bus for cross-module workbench intents (keeps DOM CustomEvent bridge
 * so existing callers and Electron main-process events continue to flow seamlessly).
 */
export function emitWorkbench<T = unknown>(action: string, detail?: T): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(action, { detail }))
    return
  }
  const set = actionHandlers.get(action)
  if (set && set.size) {
    for (const fn of set) {
      try { fn(detail) } catch {}
    }
  }
}

export function onWorkbench<T = any>(action: string, handler: ActionHandler<T>): () => void {
  if (typeof window !== 'undefined') {
    const domHandler = (e: Event) => handler((e as CustomEvent<T>)?.detail)
    window.addEventListener(action, domHandler)
    return () => {
      window.removeEventListener(action, domHandler)
    }
  }
  if (!actionHandlers.has(action)) actionHandlers.set(action, new Set())
  const set = actionHandlers.get(action)!
  set.add(handler as ActionHandler)
  return () => {
    set.delete(handler as ActionHandler)
  }
}

/**
 * Typed reader slots for built-in BrowserPane and ArtifactPane so NoeCenter
 * reads live state without touching `window.__noeflare*` globals, while mirroring
 * them onto `window` purely for Electron main-process `executeJavaScript` RPCs.
 */
export function registerActiveBrowserReader(reader: BrowserReader | null): void {
  browserReader = reader || null
  if (typeof window !== 'undefined') {
    if (reader) {
      window.__noeflareBrowserState = () => reader.getState?.() ?? null
      window.__noeflareExtractBrowserPage = () => reader.extractPage?.()
    } else {
      delete window.__noeflareBrowserState
      delete window.__noeflareExtractBrowserPage
    }
  }
}

export function registerActiveArtifactReader(getState: ArtifactReader | null): void {
  artifactReader = typeof getState === 'function' ? getState : null
  if (typeof window !== 'undefined') {
    if (artifactReader) {
      window.__noeflareArtifactState = () => artifactReader!()
    } else {
      delete window.__noeflareArtifactState
    }
  }
}

export function getWorkbenchBrowserState(): any {
  return browserReader?.getState?.() ?? null
}

export function getWorkbenchArtifactState(): any {
  return artifactReader?.() ?? null
}

export function extractWorkbenchBrowserPage(): Promise<any> {
  if (!browserReader?.extractPage) return Promise.resolve(null)
  return browserReader.extractPage()
}
