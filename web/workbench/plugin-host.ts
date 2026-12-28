/**
 * NoefLare Frontend Plugin Host Contract (web/workbench/plugin-host.ts)
 *
 * Narrow capability boundary exposed to all `web/plugins/*.jsx` UI plugins so
 * plugins never reach directly into `services/desk.js`, `hearth.js`, or
 * `noe-store.js` global singletons. The top-level bootstrap (`web/main.js`)
 * binds the real implementation once at startup.
 */
import { notifyWorkbench } from './store.js'

export interface PluginHost {
  isConnected: () => boolean
  refresh: () => Promise<any> | any
  reconnect: () => Promise<any> | any
  assertSpace: (g: any) => void
  spaces: {
    list: () => any[]
    current: () => any
    defaultId: () => string
    setDefault: (id: string) => any
    mount: () => Promise<any> | any
    open: (id: string) => Promise<any> | any
    rename: (spaceId: string, name: string) => Promise<void>
    unmount: (spaceId: string) => Promise<any[]>
  }
  sessions: {
    activeId: () => string | null
    ideasCount: () => number
    listForSpace: (sp: any) => any[]
    listArchived: (spaceId: string) => Promise<any>
    archive: (spaceId: string, sessionId: string) => Promise<any>
    restore: (spaceId: string, sessionId: string) => Promise<any>
    deleteArchived: (spaceId: string, sessionId: string) => Promise<any>
    rename: (spaceId: string, sessionId: string, title: string) => Promise<any>
    fork: (spaceId: string, sessionId: string, title: string) => Promise<any>
  }
  works: {
    current: () => any
    knownInSpace: (isCurrent: boolean) => any[]
    listInSpace: (spaceId: string) => any[]
    listAll: () => any[]
    gallery: () => any[]
    name: (w: any) => string
    create: (kind?: string, src?: any) => Promise<any> | any
    delete: (w: any) => Promise<any> | any
    complete: (spaceId: string, workId: string, targetSpaceId?: string) => Promise<any>
    reopen: (spaceId: string, workId: string) => Promise<any>
    setStage: (spaceId: string, workId: string, stage: 'todo' | 'active' | 'later') => Promise<any>
    open: (workId: string, spaceId?: string) => Promise<any> | any
    read: (workId: string, spaceId?: string) => Promise<any> | any
    rename: (w: any, title: string) => Promise<any> | any
    versions: (w: any, anchor?: any) => Promise<any> | any
    saveSnapshot: (w: any) => Promise<any> | any
    checkCites: (w: any) => Promise<any> | any
    conflict: (w: any) => Promise<any> | any
    resolveCorpus: (w: any) => any[]
    assignTopic: (work: any, groups: any) => Promise<any> | any
    assignKind: (work: any, kind: string) => Promise<any> | any
    moveToSpace: (work: any) => Promise<any> | any
  }
  workbench: {
    spaceId: string
    tasks: () => any[]
    completed: () => any[]
    checkout: (spaceId: string, workId: string) => Promise<any>
    clearCompleted: () => Promise<any>
    complete: (spaceId: string, workId: string, targetSpaceId?: string, opts?: { keepIds?: string[] }) => Promise<any>
    derive: (parentWorkId: string, opts?: { kind?: string; title?: string; copyBody?: boolean }) => Promise<any>
    promoteChild: (childWorkId: string) => Promise<any>
    reorder: (orderedIds: string[], move?: { workId: string; stage: 'todo' | 'active' | 'later' }) => Promise<any>
    setStage: (spaceId: string, workId: string, stage: 'todo' | 'active' | 'later') => Promise<any>
  }
  corpus: {
    list: () => any[]
  }
  editor: {
    outline: () => void
    find: () => void
    toggleKind: () => void
    flushRaw: () => void
  }
  system: {
    call: (op: string, data?: Record<string, unknown>) => Promise<any> | any
    copy: (text: string) => any
    revealPath: (path: string) => Promise<any> | any
    prefs: () => Record<string, any>
  }
}

export interface PluginHostDeps {
  desk: any
  noe: any
  assertSpace?: (g: any) => void
  dialogs?: {
    assignTopic?: (work: any, groups: any) => Promise<any> | any
    moveToSpace?: (work: any) => Promise<any> | any
  }
}

let activeHost: PluginHost | null = null

const failUnbound = (): never => {
  throw new Error('插件宿主尚未初始化')
}

export function bindPluginHost({ desk, noe, assertSpace, dialogs }: PluginHostDeps): PluginHost {
  activeHost = {
    isConnected: () => !!noe?.connected,
    refresh: () => noe?.refresh?.(),
    reconnect: () => noe?.reconnect?.(),
    assertSpace: (g: any) => assertSpace?.(g),

    spaces: {
      list: () => (noe?.connected ? (noe.spaces || []) : []),
      current: () => noe?.space || null,
      defaultId: () => noe?.getDefaultSpace?.()?.id || '',
      setDefault: (id: string) => noe?.setDefaultSpace?.(id),
      mount: () => noe?.mountSpace?.(),
      open: (id: string) => noe?.openSpace?.(id),
      rename: async (spaceId: string, name: string) => {
        await noe.request('space.rename', { spaceId, name })
        await noe.refresh()
      },
      unmount: async (spaceId: string) => {
        await noe.request('space.unmount', { spaceId })
        const remainingSpaces: any[] = await noe.request('space.list')
        noe.spaces = remainingSpaces
        if (remainingSpaces[0]) {
          await noe.openSpace(remainingSpaces[0].id)
        } else {
          noe.space = null
          noe.home = null
          noe.rows = []
          noe.folders = []
          noe.ideas = []
          noe.desk = { items: [], pinned: [] }
          desk.db.lastSpace = ''
          desk.dirty()
          notifyWorkbench()
        }
        await noe.refresh()
        return remainingSpaces
      },
    },

    sessions: {
      activeId: () => noe?.idea || null,
      ideasCount: () => noe?.ideas?.length || 0,
      listForSpace: (sp: any) => {
        if (!sp) return []
        return (noe?.sessionsBySpace?.[sp.id] || (sp.id === noe?.space?.id ? noe?.ideas : [])) || []
      },
      listArchived: (spaceId: string) => noe?.request?.('session.listArchived', { spaceId }),
      archive: (spaceId: string, sessionId: string) => noe?.request?.('session.archive', { spaceId, sessionId }),
      restore: (spaceId: string, sessionId: string) => noe?.request?.('session.restore', { spaceId, sessionId }),
      deleteArchived: (spaceId: string, sessionId: string) => noe?.request?.('session.deleteArchived', { spaceId, sessionId }),
      rename: (spaceId: string, sessionId: string, title: string) => noe?.request?.('session.rename', { spaceId, sessionId, title }),
      fork: (spaceId: string, sessionId: string, title: string) => noe?.request?.('session.fork', { spaceId, sessionId, title }),
    },

    works: {
      current: () => desk?.current || null,
      knownInSpace: (isCurrent: boolean) => (isCurrent ? (noe?.connected ? (noe.rows || []) : (desk?.db?.works || [])) : []),
      listInSpace: (spaceId: string) => {
        if (!spaceId) return []
        const all = noe?.allWorks || []
        const fromAll = all.filter((w: any) => w.spaceId === spaceId && w.rel !== 'AGENTS.md' && w.rel !== 'NOEFLARE.md')
        if (fromAll.length || !noe?.connected) return fromAll
        if (spaceId === noe?.space?.id) return (noe.rows || []).filter((w: any) => w.rel !== 'AGENTS.md' && w.rel !== 'NOEFLARE.md').map((w: any) => ({ ...w, spaceId }))
        return []
      },
      listAll: () => (noe?.allWorks || []).filter((w: any) => w.rel !== 'AGENTS.md' && w.rel !== 'NOEFLARE.md'),
      gallery: () => desk?.gallery?.() || [],
      name: (w: any) => desk?.name?.(w) || '未命名文稿',
      create: (kind?: string, src?: any) => desk?.create?.(kind, src),
      delete: (w: any) => desk?.deleteWork?.(w),
      complete: (spaceId: string, workId: string, targetSpaceId?: string) => noe?.completeWork?.(spaceId, workId, targetSpaceId),
      reopen: (spaceId: string, workId: string) => noe?.reopenWork?.(spaceId, workId),
      setStage: (spaceId: string, workId: string, stage: 'todo' | 'active' | 'later') => noe?.setTaskStage?.(spaceId, workId, stage),
      open: (workId: string, spaceId?: string) => (spaceId !== undefined ? noe?.openWork?.(workId, spaceId) : noe?.openWork?.(workId)),
      read: (workId: string, spaceId?: string) => noe?.call?.('work.read', { workId }, spaceId),
      rename: (w: any, title: string) => noe?.renameWork?.(w, title),
      versions: (w: any, anchor?: any) => noe?.versions?.(w, anchor),
      saveSnapshot: (w: any) => noe?.saveSnapshot?.(w),
      checkCites: (w: any) => noe?.checkCites?.(w),
      conflict: (w: any) => noe?.conflict?.(w),
      resolveCorpus: (w: any) => desk?.resolveCorpus?.(w) || [],
      assignTopic: (work: any, groups: any) => dialogs?.assignTopic?.(work, groups),
      assignKind: (work: any, kind: string) => desk?.assignKind?.(work, kind),
      moveToSpace: (work: any) => dialogs?.moveToSpace?.(work),
    },

    workbench: {
      spaceId: noe?.WORKBENCH_SPACE_ID || 'workbench:default',
      tasks: () => (Array.isArray(noe?.workbenchTasks) ? noe.workbenchTasks : []),
      completed: () => (Array.isArray(noe?.workbenchCompleted) ? noe.workbenchCompleted : []),
      checkout: (spaceId: string, workId: string) => noe?.checkoutWork?.(spaceId, workId),
      clearCompleted: () => noe?.clearCompletedReceipts?.(),
      complete: (spaceId: string, workId: string, targetSpaceId?: string, opts?: { keepIds?: string[] }) => noe?.completeWork?.(spaceId, workId, targetSpaceId, opts),
      derive: (parentWorkId: string, opts?: { kind?: string; title?: string; copyBody?: boolean }) => noe?.deriveWork?.(parentWorkId, opts),
      promoteChild: (childWorkId: string) => noe?.promoteChildWork?.(childWorkId),
      reorder: (orderedIds: string[], move?: { workId: string; stage: 'todo' | 'active' | 'later' }) => noe?.reorderWorkbenchTasks?.(orderedIds, move),
      setStage: (spaceId: string, workId: string, stage: 'todo' | 'active' | 'later') => noe?.setTaskStage?.(spaceId, workId, stage),
    },

    corpus: {
      list: () => desk?.corpus || [],
    },

    editor: {
      outline: () => desk?.studio?.outline?.(),
      find: () => desk?.studio?.find?.(),
      toggleKind: () => desk?.studio?.toggleKind?.(),
      flushRaw: () => desk?.studio?.flushRaw?.(),
    },

    system: {
      call: (op: string, data?: Record<string, unknown>) => desk?.call?.(op, data),
      copy: (text: string) => desk?.copy?.(text),
      revealPath: (path: string) => desk?.call?.('revealPath', { path }),
      prefs: () => desk?.prefs || {},
    },
  }
  return activeHost
}

export function getPluginHost(): PluginHost {
  if (!activeHost) {
    return {
      isConnected: () => false,
      refresh: failUnbound,
      reconnect: failUnbound,
      assertSpace: () => {},
      spaces: { list: () => [], current: () => null, defaultId: () => '', setDefault: () => {}, mount: failUnbound, open: failUnbound, rename: failUnbound, unmount: failUnbound },
      sessions: { activeId: () => null, ideasCount: () => 0, listForSpace: () => [], listArchived: async () => [], archive: failUnbound, restore: failUnbound, deleteArchived: failUnbound, rename: failUnbound, fork: failUnbound },
      works: { current: () => null, knownInSpace: () => [], listInSpace: () => [], listAll: () => [], gallery: () => [], name: () => '未命名文稿', create: failUnbound, delete: failUnbound, complete: failUnbound, reopen: failUnbound, setStage: failUnbound, open: failUnbound, read: failUnbound, rename: failUnbound, versions: failUnbound, saveSnapshot: failUnbound, checkCites: failUnbound, conflict: failUnbound, resolveCorpus: () => [], assignTopic: failUnbound, assignKind: failUnbound, moveToSpace: failUnbound },
      workbench: { spaceId: 'workbench:default', tasks: () => [], completed: () => [], checkout: failUnbound, clearCompleted: failUnbound, complete: failUnbound, derive: failUnbound, promoteChild: failUnbound, reorder: failUnbound, setStage: failUnbound },
      corpus: { list: () => [] },
      editor: { outline: () => {}, find: () => {}, toggleKind: () => {}, flushRaw: () => {} },
      system: { call: failUnbound, copy: failUnbound, revealPath: () => {}, prefs: () => ({}) },
    }
  }
  return activeHost
}
