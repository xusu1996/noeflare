/**
 * Pure, Modular Creative Desk State Model (`web/workbench/studio-desk.ts`).
 *
 * Replaces the legacy Jira-style 4-bucket task board (`待处理 / 进行中 / 稍后处理 / 已完成`)
 * with a creator-native 3-tier desk model:
 *   1. `polishing` (`正在打磨`) — merges `todo` + `active` + optimistic unmaterialized local draft
 *   2. `shelved`   (`暂时搁置`) — `later` drafts (collapsed by default)
 *   3. `delivered` (`最近交付`) — compact bottom footer receipts (never competes with active desk)
 *
 * Zero React or DOM dependencies so any view or future AI module can reuse and test it cleanly.
 */

export type DeskKindFilter = 'all' | 'new' | 'revision'

export interface DeskWorkItem {
  id: string
  title: string
  kind?: string
  excerpt?: string
  rel?: string
  version?: string
  parent?: string | null
  taskStage?: 'todo' | 'active' | 'later' | string
  stage?: 'todo' | 'active' | 'later' | string
  mtimeMs?: number
  checkoutRef?: any
  hasPendingProposal?: boolean
  /** True when this draft exists only in memory (`local:...`) before first disk write. */
  isDraftLocal?: boolean
}

/** Single source of truth for reading a workbench task's stage (`taskStage` from Hearth, fallback `stage`). */
export function resolveDeskStage(w?: Pick<DeskWorkItem, 'taskStage' | 'stage'> | null): 'todo' | 'active' | 'later' {
  const raw = w?.taskStage || w?.stage || 'active'
  if (raw === 'later') return 'later'
  if (raw === 'todo') return 'todo'
  return 'active'
}

/**
 * Strip redundant title echo from an excerpt so newly created drafts whose
 * excerpt is identical to their title do not repeat the same string twice.
 */
export function cleanDeskExcerpt(excerpt?: string, title?: string): string {
  const raw = String(excerpt || '').replace(/&#32;|&nbsp;/gi, ' ').replace(/\s+/g, ' ').trim()
  if (!raw) return ''
  const norm = (s: string) => s.replace(/^#+\s*/, '').replace(/[\s·\-—:：,，.。!！?？]+/g, '').toLowerCase()
  const nt = norm(String(title || ''))
  const ne = norm(raw)
  if (!ne || (nt && ne === nt)) return ''
  const cleanTitle = String(title || '').trim()
  if (cleanTitle && raw.startsWith(cleanTitle)) {
    const rest = raw.slice(cleanTitle.length).replace(/^[\s·\-—:：,，.。]+/, '').trim()
    if (rest) return rest
  }
  return raw
}

/**
 * Format a derived child page title inside its parent group:
 * strips the repeated `<rootTitle> · ` prefix when present so the tree stays scannable.
 */
export function formatDerivedChildLabel(childTitle?: string, rootTitle?: string, fallbackBadge = '衍生页'): string {
  const child = String(childTitle || '').trim()
  if (!child) return fallbackBadge
  const root = String(rootTitle || '').trim()
  if (root && child.startsWith(root)) {
    const rest = child.slice(root.length).replace(/^[\s·\-—:：|/]+/, '').trim()
    if (rest) return rest
  }
  return child
}

export interface DeskDeliveredReceipt {
  id: string
  title: string
  excerpt?: string
  targetSpaceId: string
  targetWorkId: string
  targetSpaceName?: string
  completedAt?: number
}

export interface ActiveDraftHint {
  spaceId?: string
  workId?: string
  title?: string
  kind?: string
}

export interface CreativeDeskGroup {
  root: DeskWorkItem
  children: DeskWorkItem[]
  isRevision: boolean
  hasPendingProposal: boolean
}

export interface CreativeDeskModel {
  polishing: CreativeDeskGroup[]
  shelved: CreativeDeskGroup[]
  delivered: DeskDeliveredReceipt[]
  totalPolishing: number
  totalShelved: number
  totalRoots: number
  hasAnyRevisions: boolean
  parentOf: Map<string, string>
}

export function applyOrderByIds<T extends { id: string }>(list: T[], orderedIds?: string[]): T[] {
  if (!Array.isArray(orderedIds) || !orderedIds.length) return list
  const pos = new Map(orderedIds.map((id, i) => [id, i]))
  return [...list].sort((a, b) => {
    const ia = pos.has(a.id) ? pos.get(a.id)! : Number.MAX_SAFE_INTEGER
    const ib = pos.has(b.id) ? pos.get(b.id)! : Number.MAX_SAFE_INTEGER
    return ia - ib
  })
}

export function insertOrderedId(ids: string[], draggedId: string, targetId: string, pos: 'before' | 'after'): string[] {
  const next = ids.filter(id => id !== draggedId)
  if (!targetId) {
    next.unshift(draggedId)
    return next
  }
  const idx = next.indexOf(targetId)
  if (idx < 0) {
    next.push(draggedId)
    return next
  }
  next.splice(pos === 'after' ? idx + 1 : idx, 0, draggedId)
  return next
}

export function defaultDraftTitleForKind(kind?: string): string {
  if (kind === 'image_text') return '未命名图文'
  if (kind === 'video' || kind === 'script') return '未命名视频'
  if (kind === 'short_post') return '未命名短文'
  return '未命名文稿'
}

export function buildCreativeDeskModel(params: {
  tasks: DeskWorkItem[]
  completed: DeskDeliveredReceipt[]
  activeDraft?: ActiveDraftHint | null
  kindFilter?: DeskKindFilter
  query?: string
  optimistic?: {
    bucketOrders?: Record<string, string[]>
    childOrders?: Record<string, string[]>
    stageOverrides?: Record<string, 'active' | 'later'>
  } | null
}): CreativeDeskModel {
  const {
    tasks = [],
    completed = [],
    activeDraft = null,
    kindFilter = 'all',
    query = '',
    optimistic = null,
  } = params

  const safeTasks = Array.isArray(tasks) ? tasks.filter(Boolean) : []
  const safeCompleted = Array.isArray(completed) ? completed.filter(Boolean) : []

  const idSet = new Set(safeTasks.map(w => w.id))
  const childrenByParent = new Map<string, DeskWorkItem[]>()
  const parentOf = new Map<string, string>()
  const rawRoots: DeskWorkItem[] = []

  for (const w of safeTasks) {
    if (w.parent && idSet.has(w.parent) && w.parent !== w.id) {
      const list = childrenByParent.get(w.parent) || []
      list.push(w)
      childrenByParent.set(w.parent, list)
      parentOf.set(w.id, w.parent)
    } else {
      rawRoots.push(w)
    }
  }

  // Optimistic injection: ensure a freshly created unmaterialized local draft
  // (`local:...`) appears immediately at the top of `正在打磨` with live title updates.
  const activeId = String(activeDraft?.workId || '')
  const isUnmaterializedLocal = activeId.startsWith('local:') && !idSet.has(activeId)
  if (isUnmaterializedLocal) {
    rawRoots.unshift({
      id: activeId,
      title: String(activeDraft?.title || '').trim() || defaultDraftTitleForKind(activeDraft?.kind),
      kind: activeDraft?.kind || 'article',
      excerpt: '新草稿 · 正在编辑',
      stage: 'active',
      mtimeMs: Date.now(),
      isDraftLocal: true,
    })
  }

  // Apply optimistic child order if dragging
  if (optimistic?.childOrders) {
    for (const [pid, orderedIds] of Object.entries(optimistic.childOrders)) {
      const kids = childrenByParent.get(pid)
      if (kids?.length) childrenByParent.set(pid, applyOrderByIds(kids, orderedIds))
    }
  }

  const hasAnyRevisions = rawRoots.some(w => Boolean(w.checkoutRef))
  const qLower = String(query || '').trim().toLowerCase()

  const matchesRoot = (w: DeskWorkItem, kids: DeskWorkItem[]): boolean => {
    const isRev = Boolean(w.checkoutRef)
    if (kindFilter === 'new' && isRev) return false
    if (kindFilter === 'revision' && !isRev) return false
    if (!qLower) return true
    if (String(w.title || '').toLowerCase().includes(qLower)) return true
    if (String(w.excerpt || '').toLowerCase().includes(qLower)) return true
    return kids.some(k => String(k.title || '').toLowerCase().includes(qLower))
  }

  const polishingRoots: DeskWorkItem[] = []
  const shelvedRoots: DeskWorkItem[] = []

  for (const w of rawRoots) {
    const kids = childrenByParent.get(w.id) || []
    if (!matchesRoot(w, kids)) continue
    const stage = optimistic?.stageOverrides?.[w.id] || resolveDeskStage(w)
    if (stage === 'later') shelvedRoots.push(w)
    else polishingRoots.push(w)
  }

  const orderedPolishing = optimistic?.bucketOrders?.polishing
    ? applyOrderByIds(polishingRoots, optimistic.bucketOrders.polishing)
    : polishingRoots
  const orderedShelved = optimistic?.bucketOrders?.shelved
    ? applyOrderByIds(shelvedRoots, optimistic.bucketOrders.shelved)
    : shelvedRoots

  const toGroup = (root: DeskWorkItem): CreativeDeskGroup => {
    const children = childrenByParent.get(root.id) || []
    return {
      root,
      children,
      isRevision: Boolean(root.checkoutRef),
      hasPendingProposal: Boolean(root.hasPendingProposal) || children.some(k => Boolean(k.hasPendingProposal)),
    }
  }

  const delivered = safeCompleted.filter(r => {
    if (!qLower) return true
    return String(r.title || '').toLowerCase().includes(qLower)
      || String(r.excerpt || '').toLowerCase().includes(qLower)
  })

  return {
    polishing: orderedPolishing.map(toGroup),
    shelved: orderedShelved.map(toGroup),
    delivered,
    totalPolishing: orderedPolishing.length,
    totalShelved: orderedShelved.length,
    totalRoots: rawRoots.length,
    hasAnyRevisions,
    parentOf,
  }
}
