import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Plus, ChevronDown, ChevronRight, Ellipsis, Check,
  FileText, Film, Image as ImageIcon, Feather, GitBranch, Clock
} from 'lucide-react'
import { noe } from '../hearth.js'
import { fmtShortcut } from '../platform.js'
import { dialog, openMenu, run, toast } from '../ui.js'
import { getPluginHost } from '../workbench/plugin-host.js'
import { useWorkbenchVersion } from '../workbench/store.js'
import { SecondarySidebarShell } from './SecondarySidebarShell.tsx'
import {
  buildCreativeDeskModel,
  cleanDeskExcerpt,
  formatDerivedChildLabel,
  insertOrderedId,
  type ActiveDraftHint,
  type DeskKindFilter,
  type DeskWorkItem,
  type DeskDeliveredReceipt,
  type CreativeDeskGroup,
} from '../workbench/studio-desk.js'

export interface StudioSidebarProps {
  mode: string
  sidebarOpen: boolean
  onToggleSidebar: () => void
  activeWorkId?: string
  activeDraft?: ActiveDraftHint | null
  onOpenWork: (spaceId: string, workId: string, title?: string) => void
  onPreviewWork: (spaceId: string, workId: string, title?: string, spaceName?: string) => void
  onOpenWorksGallery: (spaceFilterId?: string) => void
  onOpenNewCreation: () => void
  onDiscardDraft?: (localWorkId: string) => void
  onCompleteWork: (spaceId?: string, workId?: string, title?: string) => void
  onCheckoutRevision: (spaceId: string, workId: string, title?: string) => void
  onOpenDerive: (parentWorkId: string, rootTitle?: string) => void
  onDeleteChildPage: (page: any) => void
  onPromoteChildPage: (childId: string, rootId: string, title?: string) => void
}

function shortRelTime(ms?: number): string {
  if (!ms) return ''
  const sec = Math.max(0, Math.floor((Date.now() - ms) / 1000))
  if (sec < 60) return '刚刚'
  const min = Math.floor(sec / 60)
  if (min < 60) return `${min}分`
  const hr = Math.floor(min / 60)
  if (hr < 24) return `${hr}时`
  const day = Math.floor(hr / 24)
  if (day < 30) return `${day}天`
  return `${Math.floor(day / 30)}月`
}

function childIconFor(kind?: string) {
  if (kind === 'script' || kind === 'video') return Film
  if (kind === 'image_text') return ImageIcon
  if (kind === 'short_post') return Feather
  if (kind === 'article') return GitBranch
  return FileText
}

function childBadgeFor(kind?: string): string {
  if (kind === 'script') return '口播脚本'
  if (kind === 'video') return '视频脚本'
  if (kind === 'image_text') return '图文'
  if (kind === 'short_post') return '短文'
  if (kind === 'article') return '新视角'
  return '衍生'
}

function sameDropTarget(a: any, b: any): boolean {
  if (a === b) return true
  if (!a || !b) return false
  return a.kind === b.kind && a.targetId === b.targetId && a.section === b.section && a.parentId === b.parentId && a.pos === b.pos
}

/**
 * Collapsible Creation Studio Desk Sidebar (`mode === 'work'`).
 * Built on `SecondarySidebarShell` (single primary `+`, unified search & width)
 * and `studio-desk.ts` (creator-native `正在打磨 / 暂时搁置 / 最近交付` model +
 * optimistic local draft rendering so newly created manuscripts appear instantly).
 */
export function StudioSidebar({
  mode,
  onToggleSidebar,
  activeWorkId = '',
  activeDraft = null,
  onOpenWork,
  onPreviewWork,
  onOpenWorksGallery,
  onOpenNewCreation,
  onDiscardDraft,
  onCompleteWork,
  onCheckoutRevision,
  onOpenDerive,
  onDeleteChildPage,
  onPromoteChildPage,
}: StudioSidebarProps) {
  useWorkbenchVersion()

  const [query, setQuery] = useState('')
  const [kindFilter, setKindFilter] = useState<DeskKindFilter>('all')
  const [shelvedOpen, setShelvedOpen] = useState(false)
  const [deliveredOpen, setDeliveredOpen] = useState(false)
  const [expandedTasks, setExpandedTasks] = useState<Record<string, boolean>>({})
  const dragRef = useRef<any>(null)
  const [dragInfo, setDragInfo] = useState<any>(null)
  const [dropTarget, setDropTarget] = useState<any>(null)
  const [optimistic, setOptimistic] = useState<any>(null)

  const clearDrag = useCallback(() => {
    dragRef.current = null
    setDragInfo(null)
    setDropTarget(null)
  }, [])

  const updateDropTarget = useCallback((next: any) => {
    setDropTarget((prev: any) => (sameDropTarget(prev, next) ? prev : next))
  }, [])

  const host = getPluginHost()
  const wbSpaceId = host.workbench.spaceId
  const wbTasks = host.workbench.tasks() as DeskWorkItem[]
  const wbCompleted = host.workbench.completed() as DeskDeliveredReceipt[]

  const desk = useMemo(
    () => buildCreativeDeskModel({
      tasks: wbTasks,
      completed: wbCompleted,
      activeDraft: mode === 'work' ? activeDraft : null,
      kindFilter,
      query,
      optimistic,
    }),
    [wbTasks, wbCompleted, mode, activeDraft?.workId, activeDraft?.title, activeDraft?.kind, kindFilter, query, optimistic]
  )

  // Auto-expand active root group when opening or deriving a child page
  useEffect(() => {
    const activeRoot = desk.parentOf.get(activeWorkId) || activeWorkId
    if (!activeRoot) return
    const hit = [...desk.polishing, ...desk.shelved].find(g => g.root.id === activeRoot)
    if (hit && hit.children.length > 0) {
      setExpandedTasks(prev => (prev[activeRoot] ? prev : { ...prev, [activeRoot]: true }))
    }
  }, [activeWorkId, desk.parentOf, desk.polishing, desk.shelved])

  const commitRootDrop = useCallback((targetSection: 'polishing' | 'shelved', targetId: string, pos: 'before' | 'after') => {
    const info = dragRef.current
    if (!info || info.kind !== 'root' || !info.id) return
    clearDrag()
    const targetStage = targetSection === 'shelved' ? 'later' : 'active'
    const currentGroups = targetSection === 'shelved' ? desk.shelved : desk.polishing
    const targetIds = currentGroups.map(g => g.root.id).filter(id => !id.startsWith('local:'))
    const nextIds = insertOrderedId(targetIds, info.id, targetId, pos)

    const allOrdered: string[] = []
    for (const sec of ['polishing', 'shelved'] as const) {
      if (sec === targetSection) {
        allOrdered.push(...nextIds)
      } else {
        const list = (sec === 'shelved' ? desk.shelved : desk.polishing)
          .map(g => g.root.id)
          .filter(id => id !== info.id && !id.startsWith('local:'))
        allOrdered.push(...list)
      }
    }

    const stageChanged = info.section !== targetSection
    setOptimistic({
      bucketOrders: { [targetSection]: nextIds },
      stageOverrides: stageChanged ? { [info.id]: targetStage } : undefined,
    })
    run(async () => {
      try {
        await host.workbench.reorder(
          allOrdered,
          stageChanged ? { workId: info.id, stage: targetStage } : undefined
        )
      } finally {
        setOptimistic(null)
      }
    })
  }, [desk.polishing, desk.shelved, clearDrag, host])

  const commitChildDrop = useCallback((parentId: string, targetChildId: string, pos: 'before' | 'after') => {
    const info = dragRef.current
    if (!info || info.kind !== 'child' || info.parentId !== parentId || !info.id) return
    clearDrag()
    const grp = [...desk.polishing, ...desk.shelved].find(g => g.root.id === parentId)
    const kidIds = (grp?.children || []).map(k => k.id)
    const nextKidIds = insertOrderedId(kidIds, info.id, targetChildId, pos)
    if (nextKidIds.join(',') === kidIds.join(',')) return
    setOptimistic({ childOrders: { [parentId]: nextKidIds } })
    run(async () => {
      try {
        await host.workbench.reorder(nextKidIds)
      } finally {
        setOptimistic(null)
      }
    })
  }, [desk.polishing, desk.shelved, clearDrag, host])

  const openTaskMenu = (e: React.MouseEvent, grp: CreativeDeskGroup, section: 'polishing' | 'shelved') => {
    e.preventDefault()
    e.stopPropagation()
    const w = grp.root
    if (w.isDraftLocal) {
      openMenu(e.currentTarget, [
        {
          label: '完成创作',
          icon: 'check',
          onClick: () => onCompleteWork?.(wbSpaceId, w.id, w.title || '未命名文稿'),
        },
        null,
        {
          label: '删除草稿',
          icon: 'trash',
          cls: 'danger',
          onClick: () => onDiscardDraft?.(w.id),
        },
      ], true)
      return
    }
    const target = {
      id: w.id,
      title: w.title || '未命名文稿',
      kind: w.kind || 'article',
      folder: '',
      spaceId: wbSpaceId,
      status: 'draft',
      remote: true,
      hlink: { spaceId: wbSpaceId, id: w.id, rel: w.rel || '', version: w.version },
    }
    const isRev = grp.isRevision
    const kids = grp.children
    openMenu(e.currentTarget, [
      {
        label: isRev ? '完成修订' : '完成创作',
        icon: 'check',
        onClick: () => onCompleteWork?.(wbSpaceId, w.id, w.title || '未命名文稿'),
      },
      {
        label: '衍生新页面…',
        icon: 'plus',
        onClick: () => onOpenDerive?.(w.id, w.title || '未命名文稿'),
      },
      null,
      ...(section === 'polishing'
        ? [{
            label: '暂时搁置',
            icon: 'clock',
            onClick: () => run(async () => {
              await host.workbench.setStage(wbSpaceId, w.id, 'later')
              setShelvedOpen(true)
              toast(`已将《${target.title}》移至暂时搁置`)
            }),
          }]
        : [{
            label: '移回正在打磨',
            icon: 'sparkles',
            onClick: () => run(async () => {
              await host.workbench.setStage(wbSpaceId, w.id, 'active')
              toast(`已将《${target.title}》移回正在打磨`)
            }),
          }]),
      null,
      {
        label: '重命名…',
        icon: 'pencil',
        onClick: async () => {
          const next = await dialog('重命名草稿', '仅更新当前创作台中的标题。', '保存', target.title)
          if (next?.trim()) await host.works.rename(target, next.trim())
        },
      },
      {
        label: isRev ? '放弃修订' : '删除草稿',
        icon: 'trash',
        cls: 'danger',
        onClick: async () => {
          const extra = kids.length > 0 ? `以及旗下的 ${kids.length} 份衍生页面` : ''
          const ok = await dialog(
            isRev ? '放弃此次精修？' : '删除这份草稿？',
            isRev
              ? `将从创作台移除《${target.title}》的临时副本${extra}，「记忆流」原卡片不受影响。`
              : `将从创作台移除草稿《${target.title}》${extra}及未处理的改稿建议。`,
            isRev ? '放弃精修' : '确认删除'
          )
          if (!ok) return
          await host.works.delete(target)
        },
      },
    ], true)
  }

  const openChildMenu = (e: React.MouseEvent, rootW: DeskWorkItem, child: DeskWorkItem) => {
    e.preventDefault()
    e.stopPropagation()
    const isPerspective = child.kind === 'article'
    const target = {
      id: child.id,
      title: child.title || '未命名衍生页',
      kind: child.kind || 'article',
      folder: '',
      spaceId: wbSpaceId,
      status: 'draft',
      remote: true,
      hlink: { spaceId: wbSpaceId, id: child.id, rel: child.rel || '', version: child.version },
    }
    openMenu(e.currentTarget, [
      ...(isPerspective ? [
        {
          label: '★ 设为主稿（原主稿留作备份）',
          icon: 'star',
          onClick: () => onPromoteChildPage?.(child.id, rootW.id, child.title || '未命名'),
        },
        null,
      ] : []),
      {
        label: '重命名页面…',
        icon: 'pencil',
        onClick: async () => {
          const next = await dialog('重命名页面', '仅更新当前衍生页面标题。', '保存', target.title)
          if (next?.trim()) await host.works.rename(target, next.trim())
        },
      },
      null,
      {
        label: '删除此衍生页面',
        icon: 'trash',
        cls: 'danger',
        onClick: () => onDeleteChildPage?.(child),
      },
    ], true)
  }

  const openReceiptMenu = (e: React.MouseEvent, r: DeskDeliveredReceipt) => {
    e.preventDefault()
    e.stopPropagation()
    openMenu(e.currentTarget, [
      {
        label: '预览成品',
        icon: 'file-text',
        onClick: () => onPreviewWork?.(r.targetSpaceId, r.targetWorkId, r.title, r.targetSpaceName),
      },
      {
        label: '✎ 重新修订（移回正在打磨）',
        icon: 'pencil',
        onClick: () => onCheckoutRevision?.(r.targetSpaceId, r.targetWorkId, r.title),
      },
      {
        label: '在记忆流中查看',
        icon: 'folder-open',
        onClick: () => onOpenWorksGallery?.(r.targetSpaceId),
      },
    ], true)
  }

  const handleClearCompleted = (e: React.MouseEvent) => {
    e.stopPropagation()
    run(async () => {
      await host.workbench.clearCompleted()
      toast('已清空最近收口记录（记忆流内容不受影响）')
    })
  }

  const renderGroupCard = (grp: CreativeDeskGroup, section: 'polishing' | 'shelved') => {
    const w = grp.root
    const kids = grp.children
    const hasKids = kids.length > 0
    const isRootActive = mode === 'work' && activeWorkId === w.id
    const isChildActive = mode === 'work' && kids.some(k => k.id === activeWorkId)
    const isGroupActive = isRootActive || isChildActive
    const isExpanded = !!expandedTasks[w.id]
    const isDragging = dragInfo?.kind === 'root' && dragInfo.id === w.id
    const isDropBefore = dropTarget?.kind === 'root' && dropTarget.targetId === w.id && dropTarget.pos === 'before'
    const isDropAfter = dropTarget?.kind === 'root' && dropTarget.targetId === w.id && dropTarget.pos === 'after'
    const isChildTopDrop = dropTarget?.kind === 'child-top' && dropTarget.parentId === w.id

    const cleanExcerpt = cleanDeskExcerpt(w.excerpt, w.title)
    const showSubRow = grp.isRevision || grp.hasPendingProposal || (!isExpanded && Boolean(cleanExcerpt))

    return (
      <div
        key={w.id}
        className={
          'nf-task-group' +
          (hasKids ? ' has-children' : '') +
          (isExpanded ? ' is-expanded' : '') +
          (isGroupActive ? ' is-group-active' : '') +
          (isDragging ? ' is-dragging' : '') +
          (isDropBefore ? ' is-drop-before' : '') +
          (isDropAfter ? ' is-drop-after' : '')
        }
        onDragOver={e => {
          const info = dragRef.current
          if (!info || info.kind !== 'root' || info.id === w.id || w.isDraftLocal) return
          e.preventDefault()
          e.dataTransfer.dropEffect = 'move'
          const rect = e.currentTarget.getBoundingClientRect()
          const pos = e.clientY < rect.top + rect.height / 2 ? 'before' : 'after'
          updateDropTarget({ kind: 'root', targetId: w.id, section, pos })
        }}
        onDrop={e => {
          const info = dragRef.current
          if (!info || info.kind !== 'root' || info.id === w.id || w.isDraftLocal) return
          e.preventDefault()
          e.stopPropagation()
          const rect = e.currentTarget.getBoundingClientRect()
          const pos = e.clientY < rect.top + rect.height / 2 ? 'before' : 'after'
          commitRootDrop(section, w.id, pos)
        }}
      >
        <div
          draggable={!w.isDraftLocal}
          className={'nf-task-card' + (!w.isDraftLocal ? ' is-draggable' : '') + (isRootActive ? ' active' : '') + (isChildActive && !isRootActive ? ' child-active' : '')}
          onDragStart={e => {
            if (w.isDraftLocal) return
            const info = { kind: 'root', id: w.id, section }
            dragRef.current = info
            e.dataTransfer.effectAllowed = 'move'
            try { e.dataTransfer.setData('text/plain', w.id) } catch {}
            setDragInfo(info)
          }}
          onDragEnd={clearDrag}
          onContextMenu={e => openTaskMenu(e, grp, section)}
        >
          {hasKids && (
            <button
              type="button"
              className="nf-task-expand-btn"
              aria-label={isExpanded ? '收起衍生页面' : '展开衍生页面'}
              title={isExpanded ? '收起衍生页面' : `展开 ${kids.length} 份衍生页`}
              onClick={e => {
                e.stopPropagation()
                setExpandedTasks(prev => ({ ...prev, [w.id]: !prev[w.id] }))
              }}
            >
              {isExpanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
            </button>
          )}
          <button
            type="button"
            className="nf-task-card-main"
            title={hasKids ? `主稿：《${w.title || '未命名文稿'}》（含 ${kids.length} 份衍生页）` : (w.title || '未命名文稿')}
            onClick={() => onOpenWork?.(wbSpaceId, w.id, w.title || '未命名文稿')}
          >
            <div className="nf-task-card-top">
              <span className="nf-task-title-wrap">
                {grp.hasPendingProposal && <i className="nf-task-prop-dot" title="有待审阅的改稿建议" />}
                <strong>{w.title || '未命名文稿'}</strong>
              </span>
              {hasKids ? (
                <span className="nf-task-kids-pill">{kids.length + 1} 页</span>
              ) : (
                <time>{w.isDraftLocal ? '草稿' : shortRelTime(w.mtimeMs)}</time>
              )}
            </div>
            {showSubRow && (
              <div className="nf-task-card-sub">
                {grp.isRevision && <span className="nf-task-rev-tag">修订</span>}
                {grp.hasPendingProposal && <span className="nf-task-prop-tag">有建议</span>}
                {!isExpanded && cleanExcerpt && <span>{cleanExcerpt}</span>}
              </div>
            )}
          </button>
          <button
            type="button"
            className="nf-task-card-more"
            aria-label="草稿操作"
            title="草稿操作"
            onClick={e => openTaskMenu(e, grp, section)}
          >
            <Ellipsis size={13} />
          </button>
        </div>

        {hasKids && (
          <div className={'nf-task-sub-collapse' + (isExpanded ? ' is-open' : '')}>
            <div className="nf-task-sub-inner">
              <div
                className={'nf-task-sub-list' + (isChildTopDrop ? ' is-drop-top' : '')}
                onDragOver={e => {
                  const info = dragRef.current
                  if (!info || info.kind !== 'child' || info.parentId !== w.id) return
                  e.preventDefault()
                  e.stopPropagation()
                  e.dataTransfer.dropEffect = 'move'
                  updateDropTarget({ kind: 'child-top', parentId: w.id })
                }}
                onDrop={e => {
                  const info = dragRef.current
                  if (!info || info.kind !== 'child' || info.parentId !== w.id) return
                  e.preventDefault()
                  e.stopPropagation()
                  commitChildDrop(w.id, '', 'before')
                }}
              >
                {kids.map(k => {
                  const Icon = childIconFor(k.kind)
                  const badge = childBadgeFor(k.kind)
                  const shortLabel = formatDerivedChildLabel(k.title, w.title, badge)
                  const showBadge = shortLabel !== badge
                  const isKidActive = mode === 'work' && activeWorkId === k.id
                  const isKidDragging = dragInfo?.kind === 'child' && dragInfo.id === k.id
                  const isKidDropBefore = dropTarget?.kind === 'child' && dropTarget.parentId === w.id && dropTarget.targetId === k.id && dropTarget.pos === 'before'
                  const isKidDropAfter = dropTarget?.kind === 'child' && dropTarget.parentId === w.id && dropTarget.targetId === k.id && dropTarget.pos === 'after'
                  return (
                    <div
                      key={k.id}
                      draggable={true}
                      className={
                        'nf-task-sub-row is-draggable' +
                        (isKidActive ? ' active' : '') +
                        (isKidDragging ? ' is-dragging' : '') +
                        (isKidDropBefore ? ' is-drop-before' : '') +
                        (isKidDropAfter ? ' is-drop-after' : '')
                      }
                      onDragStart={e => {
                        e.stopPropagation()
                        const info = { kind: 'child', id: k.id, parentId: w.id }
                        dragRef.current = info
                        e.dataTransfer.effectAllowed = 'move'
                        try { e.dataTransfer.setData('text/plain', 'child:' + k.id) } catch {}
                        setDragInfo(info)
                      }}
                      onDragEnd={clearDrag}
                      onDragOver={e => {
                        const info = dragRef.current
                        if (!info || info.kind !== 'child' || info.parentId !== w.id || info.id === k.id) return
                        e.preventDefault()
                        e.stopPropagation()
                        e.dataTransfer.dropEffect = 'move'
                        const rect = e.currentTarget.getBoundingClientRect()
                        const pos = e.clientY < rect.top + rect.height / 2 ? 'before' : 'after'
                        updateDropTarget({ kind: 'child', targetId: k.id, parentId: w.id, pos })
                      }}
                      onDrop={e => {
                        const info = dragRef.current
                        if (!info || info.kind !== 'child' || info.parentId !== w.id || info.id === k.id) return
                        e.preventDefault()
                        e.stopPropagation()
                        const rect = e.currentTarget.getBoundingClientRect()
                        const pos = e.clientY < rect.top + rect.height / 2 ? 'before' : 'after'
                        commitChildDrop(w.id, k.id, pos)
                      }}
                      onContextMenu={e => openChildMenu(e, w, k)}
                    >
                      <button
                        type="button"
                        className="nf-task-sub-btn"
                        title={k.title || badge}
                        onClick={() => onOpenWork?.(wbSpaceId, k.id, k.title || '未命名衍生页')}
                      >
                        <Icon size={12} className="nf-task-sub-ico" />
                        <span className="nf-task-sub-title">{shortLabel}</span>
                        {showBadge && <span className="nf-task-sub-badge">{badge}</span>}
                      </button>
                      <button
                        type="button"
                        className="nf-task-sub-more"
                        aria-label="页面操作"
                        title="页面操作"
                        onClick={e => openChildMenu(e, w, k)}
                      >
                        <Ellipsis size={12} />
                      </button>
                    </div>
                  )
                })}
              </div>
            </div>
          </div>
        )}
      </div>
    )
  }

  const deliveredFooter = desk.delivered.length > 0 ? (
    <div className="nf-desk-delivered-foot">
      <div className="nf-desk-delivered-head">
        <button
          type="button"
          className={'nf-archived-toggle' + (deliveredOpen ? ' open' : '')}
          aria-expanded={deliveredOpen}
          onClick={() => setDeliveredOpen(v => !v)}
        >
          {deliveredOpen ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
          <Clock size={12} />
          <span>最近交付</span>
          <em>{desk.delivered.length}</em>
        </button>
        {deliveredOpen && (
          <button
            type="button"
            className="nf-bucket-clear"
            title="清空最近交付回执（不影响作品库成品）"
            onClick={handleClearCompleted}
          >
            清空
          </button>
        )}
      </div>
      {deliveredOpen && (
        <div className="nf-desk-delivered-list">
          {desk.delivered.slice(0, 8).map(r => (
            <div key={r.id} className="nf-task-card is-done" onContextMenu={e => openReceiptMenu(e, r)}>
              <button
                type="button"
                className="nf-task-card-main"
                title={`已交付至「${r.targetSpaceName || '作品库'}」，点击预览成品`}
                onClick={() => onPreviewWork?.(r.targetSpaceId, r.targetWorkId, r.title, r.targetSpaceName)}
              >
                <div className="nf-task-card-top">
                  <span className="nf-task-title-wrap">
                    <Check size={11} className="nf-task-done-check" aria-hidden="true" />
                    <strong>{r.title || '未命名作品'}</strong>
                  </span>
                  <time>{shortRelTime(r.completedAt)}</time>
                </div>
              </button>
              <button
                type="button"
                className="nf-task-card-more"
                aria-label="成品操作"
                onClick={e => openReceiptMenu(e, r)}
              >
                <Ellipsis size={13} />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  ) : null

  return (
    <SecondarySidebarShell
      title="创作台"
      offline={!noe.connected}
      primaryAction={{
        icon: Plus,
        title: `新建创作 (${fmtShortcut('⌘N')})`,
        ariaLabel: '新建创作',
        onClick: onOpenNewCreation,
      }}
      onToggleCollapse={onToggleSidebar}
      collapseTitle={`收起案头栏 (${fmtShortcut('⌘\\')})`}
      search={{
        id: 'nf-side-search',
        value: query,
        onChange: setQuery,
        placeholder: '搜索草稿或选题…',
      }}
      footer={deliveredFooter}
    >
      {desk.hasAnyRevisions && (
        <div className="nf-desk-filter-row" role="tablist" aria-label="筛选草稿来源">
          {([
            ['all', '全部'],
            ['new', '新建'],
            ['revision', '修订'],
          ] as Array<[DeskKindFilter, string]>).map(([id, label]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={kindFilter === id}
              className={'nf-desk-filter-pill' + (kindFilter === id ? ' active' : '')}
              onClick={() => setKindFilter(id)}
            >
              {label}
            </button>
          ))}
        </div>
      )}

      <div className="nf-side-scroll nf-task-scroll" role="region" aria-label="创作台案头列表">
        <section
          className={'nf-task-bucket' + (dropTarget?.kind === 'section' && dropTarget.section === 'polishing' ? ' is-drop-bucket' : '')}
          onDragOver={e => {
            const info = dragRef.current
            if (!info || info.kind !== 'root') return
            e.preventDefault()
            e.dataTransfer.dropEffect = 'move'
            updateDropTarget({ kind: 'section', section: 'polishing' })
          }}
          onDrop={e => {
            const info = dragRef.current
            if (!info || info.kind !== 'root') return
            e.preventDefault()
            e.stopPropagation()
            commitRootDrop('polishing', '', 'before')
          }}
        >
          <div className="nf-desk-sec-head">
            <span>正在打磨</span>
            <em>{desk.totalPolishing}</em>
          </div>
          {desk.polishing.length > 0 ? (
            <div className="nf-task-list">
              {desk.polishing.map(grp => renderGroupCard(grp, 'polishing'))}
            </div>
          ) : (
            <div className="nf-task-empty">
              {query.trim() ? '无匹配草稿' : '案头空闲，点右上角 + 开始创作'}
            </div>
          )}
        </section>

        {(desk.shelved.length > 0 || dragInfo?.kind === 'root') && (
          <section
            className={'nf-task-bucket nf-desk-shelved' + (dropTarget?.kind === 'section' && dropTarget.section === 'shelved' ? ' is-drop-bucket' : '')}
            onDragOver={e => {
              const info = dragRef.current
              if (!info || info.kind !== 'root') return
              e.preventDefault()
              e.dataTransfer.dropEffect = 'move'
              updateDropTarget({ kind: 'section', section: 'shelved' })
            }}
            onDrop={e => {
              const info = dragRef.current
              if (!info || info.kind !== 'root') return
              e.preventDefault()
              e.stopPropagation()
              setShelvedOpen(true)
              commitRootDrop('shelved', '', 'before')
            }}
          >
            <div className="nf-task-bucket-head">
              <button
                type="button"
                className="nf-task-bucket-toggle"
                aria-expanded={shelvedOpen}
                onClick={() => setShelvedOpen(v => !v)}
              >
                {shelvedOpen ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                <span>暂时搁置</span>
                <em>{desk.totalShelved}</em>
              </button>
            </div>
            {shelvedOpen && desk.shelved.length > 0 && (
              <div className="nf-task-list">
                {desk.shelved.map(grp => renderGroupCard(grp, 'shelved'))}
              </div>
            )}
          </section>
        )}
      </div>
    </SecondarySidebarShell>
  )
}
