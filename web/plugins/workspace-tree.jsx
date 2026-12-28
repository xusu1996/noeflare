import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react'
import {
  Plus, Search, ChevronDown, ChevronRight, Ellipsis, Check,
  Star, FileText, Film, Image as ImageIcon, Feather, GitBranch
} from 'lucide-react'
import { useWorkbenchVersion } from '../workbench/store.js'
import { getPluginHost } from '../workbench/plugin-host.js'
import { $, openMenu, run, dialog, toast } from '../ui.js'
import { fmtShortcut } from '../platform.js'
import { registerUIPlugin } from '../workbench/registry.js'

function shortRelTime(ms) {
  if (!ms) return ''
  const sec = Math.max(0, Math.floor((Date.now() - ms) / 1000))
  if (sec < 60) return '刚刚'
  const min = Math.floor(sec / 60)
  if (min < 60) return `${min} 分钟`
  const hr = Math.floor(min / 60)
  if (hr < 24) return `${hr} 小时`
  const day = Math.floor(hr / 24)
  if (day < 30) return `${day} 天`
  return `${Math.floor(day / 30)} 月`
}

const BUCKETS = [
  { id: 'todo', label: '待处理' },
  { id: 'active', label: '进行中' },
  { id: 'later', label: '稍后处理' },
  { id: 'done', label: '已完成' },
]

const KIND_FILTERS = {
  all: '工作区',
  new: '工作区 · 新建',
  revision: '工作区 · 修订',
}

function childIconFor(kind) {
  if (kind === 'script' || kind === 'video') return Film
  if (kind === 'image_text') return ImageIcon
  if (kind === 'short_post') return Feather
  if (kind === 'article') return GitBranch
  return FileText
}

function childBadgeFor(kind) {
  if (kind === 'script') return '口播脚本'
  if (kind === 'video') return '视频脚本'
  if (kind === 'image_text') return '图文'
  if (kind === 'short_post') return '短文'
  if (kind === 'article') return '新视角'
  return '衍生'
}

function applyOrderByIds(list, orderedIds) {
  if (!Array.isArray(orderedIds) || !orderedIds.length) return list
  const pos = new Map(orderedIds.map((id, i) => [id, i]))
  return [...list].sort((a, b) => {
    const ia = pos.has(a.id) ? pos.get(a.id) : Number.MAX_SAFE_INTEGER
    const ib = pos.has(b.id) ? pos.get(b.id) : Number.MAX_SAFE_INTEGER
    return ia - ib
  })
}

function insertOrderedId(ids, draggedId, targetId, pos) {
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

function sameDropTarget(a, b) {
  if (a === b) return true
  if (!a || !b) return false
  return a.kind === b.kind && a.targetId === b.targetId && a.bucketId === b.bucketId && a.parentId === b.parentId && a.pos === b.pos
}

export function WorkspaceTreePanel({
  mode,
  sidebarOpen,
  onToggleSidebar,
  activeWorkId = '',
  onOpenWork,
  onPreviewWork,
  onOpenWorksGallery,
  onOpenNewCreation,
  onCompleteWork,
  onCheckoutRevision,
  onOpenDerive,
  onDeleteChildPage,
  onPromoteChildPage,
}) {
  useWorkbenchVersion()
  const [searching, setSearching] = useState(false)
  const [query, setQuery] = useState('')
  const [kindFilter, setKindFilter] = useState('all') // 'all' | 'new' | 'revision'
  const [bucketOpen, setBucketOpen] = useState({
    todo: true,
    active: true,
    later: false,
    done: false,
  })
  const [expandedTasks, setExpandedTasks] = useState({})
  const dragRef = useRef(null)
  const [dragInfo, setDragInfo] = useState(null)
  const [dropTarget, setDropTarget] = useState(null)
  const [optimistic, setOptimistic] = useState(null)

  const clearDrag = useCallback(() => {
    dragRef.current = null
    setDragInfo(null)
    setDropTarget(null)
  }, [])

  const updateDropTarget = useCallback(next => {
    setDropTarget(prev => (sameDropTarget(prev, next) ? prev : next))
  }, [])

  const host = getPluginHost()
  const wbSpaceId = host.workbench.spaceId
  const wbTasks = host.workbench.tasks()
  const wbCompleted = host.workbench.completed()

  // Organize flat workbench tasks into root tasks + flat 1-level derived children
  const { rootTasks, childrenByParent, parentOf } = useMemo(() => {
    const idSet = new Set(wbTasks.map(w => w.id))
    const byParent = new Map()
    const pOf = new Map()
    const roots = []
    for (const w of wbTasks) {
      if (w.parent && idSet.has(w.parent) && w.parent !== w.id) {
        if (!byParent.has(w.parent)) byParent.set(w.parent, [])
        byParent.get(w.parent).push(w)
        pOf.set(w.id, w.parent)
      } else {
        roots.push(w)
      }
    }
    if (optimistic?.childOrders) {
      for (const [pid, orderedIds] of Object.entries(optimistic.childOrders)) {
        const kids = byParent.get(pid)
        if (kids?.length) byParent.set(pid, applyOrderByIds(kids, orderedIds))
      }
    }
    return { rootTasks: roots, childrenByParent: byParent, parentOf: pOf }
  }, [wbTasks, optimistic])

  // Auto-expand the active group when opening a page or deriving a new child page
  useEffect(() => {
    const activeRoot = parentOf.get(activeWorkId) || activeWorkId
    if (activeRoot && childrenByParent.get(activeRoot)?.length) {
      setExpandedTasks(prev => (prev[activeRoot] ? prev : { ...prev, [activeRoot]: true }))
    }
  }, [activeWorkId, parentOf, childrenByParent])

  useEffect(() => {
    const onDerived = e => {
      const rootId = e?.detail?.rootId
      if (rootId) setExpandedTasks(prev => ({ ...prev, [rootId]: true }))
    }
    window.addEventListener('work-derived', onDerived)
    return () => window.removeEventListener('work-derived', onDerived)
  }, [])

  useEffect(() => {
    const onKey = e => {
      if (e.isComposing || document.querySelector('[data-nf-dialog-open="true"], dialog[open]')) return
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k' && !e.target.closest?.('.ProseMirror')) {
        e.preventDefault()
        if (!sidebarOpen) onToggleSidebar()
        setSearching(true)
        requestAnimationFrame(() => $('#nf-side-search')?.focus())
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [sidebarOpen, onToggleSidebar])

  const qLower = query.trim().toLowerCase()

  const { grouped, allByBucket } = useMemo(() => {
    const all = { todo: [], active: [], later: [] }
    const buckets = { todo: [], active: [], later: [], done: [] }
    for (const w of rootTasks) {
      const kids = childrenByParent.get(w.id) || []
      const anyKidPending = kids.some(k => k.hasPendingProposal)
      const baseStage = w.taskStage || ((w.hasPendingProposal || anyKidPending) ? 'todo' : 'active')
      const overrideStage = optimistic?.stageOverrides?.[w.id]
      const st = all[overrideStage] ? overrideStage : (all[baseStage] ? baseStage : 'active')
      all[st].push(w)
    }
    for (const bid of ['todo', 'active', 'later']) {
      if (optimistic?.rootOrders?.[bid]) {
        all[bid] = applyOrderByIds(all[bid], optimistic.rootOrders[bid])
      }
      for (const w of all[bid]) {
        const kids = childrenByParent.get(w.id) || []
        if (kindFilter === 'new' && w.checkoutRef) continue
        if (kindFilter === 'revision' && !w.checkoutRef) continue
        if (qLower) {
          const hitRoot = String(w.title || '').toLowerCase().includes(qLower) ||
            String(w.excerpt || '').toLowerCase().includes(qLower)
          const hitKid = kids.some(k => String(k.title || '').toLowerCase().includes(qLower))
          if (!hitRoot && !hitKid) continue
        }
        buckets[bid].push(w)
      }
    }
    for (const r of wbCompleted) {
      if (kindFilter === 'revision') continue
      if (qLower) {
        const hit = String(r.title || '').toLowerCase().includes(qLower) ||
          String(r.excerpt || '').toLowerCase().includes(qLower) ||
          String(r.targetSpaceName || '').toLowerCase().includes(qLower)
        if (!hit) continue
      }
      buckets.done.push(r)
    }
    return { grouped: buckets, allByBucket: all }
  }, [rootTasks, childrenByParent, wbCompleted, kindFilter, qLower, optimistic])

  const commitRootDrop = useCallback(async (targetBucketId, targetRootId = '', pos = 'before') => {
    const info = dragRef.current
    clearDrag()
    if (!info || info.kind !== 'root' || targetBucketId === 'done') return
    if (info.fromBucket !== targetBucketId && info.hasPendingProposal && targetBucketId !== 'todo') {
      toast('该任务有待审阅的改稿建议，请先处理后再移出「待处理」')
      return
    }
    const baseIds = (allByBucket[targetBucketId] || []).map(x => x.id)
    const nextIds = insertOrderedId(baseIds, info.id, targetRootId, pos)
    const unchangedStage = info.fromBucket === targetBucketId
    const unchangedOrder = unchangedStage &&
      baseIds.length === nextIds.length &&
      baseIds.every((id, i) => id === nextIds[i])
    if (unchangedOrder) return

    setBucketOpen(prev => (prev[targetBucketId] ? prev : { ...prev, [targetBucketId]: true }))
    setOptimistic({
      stageOverrides: unchangedStage ? undefined : { [info.id]: targetBucketId },
      rootOrders: { [targetBucketId]: nextIds },
    })
    try {
      await host.workbench.reorder(
        nextIds,
        unchangedStage ? undefined : { workId: info.id, stage: targetBucketId }
      )
    } catch (err) {
      toast(err?.message || '调整任务顺序失败')
    } finally {
      setOptimistic(null)
    }
  }, [allByBucket, clearDrag, host])

  const commitChildDrop = useCallback(async (parentId, targetChildId = '', pos = 'before') => {
    const info = dragRef.current
    clearDrag()
    if (!info || info.kind !== 'child' || info.parentId !== parentId) return
    const kids = childrenByParent.get(parentId) || []
    const baseIds = kids.map(k => k.id)
    const nextIds = insertOrderedId(baseIds, info.id, targetChildId, pos)
    const unchanged = baseIds.length === nextIds.length && baseIds.every((id, i) => id === nextIds[i])
    if (unchanged) return

    setOptimistic({ childOrders: { [parentId]: nextIds } })
    try {
      await host.workbench.reorder(nextIds)
    } catch (err) {
      toast(err?.message || '调整衍生页顺序失败')
    } finally {
      setOptimistic(null)
    }
  }, [childrenByParent, clearDrag, host])

  const openFilterDropdown = e => {
    openMenu(e.currentTarget, [
      { label: '全部任务', icon: 'layers', checked: kindFilter === 'all', onClick: () => setKindFilter('all') },
      { label: '仅看新建任务', icon: 'file-text', checked: kindFilter === 'new', onClick: () => setKindFilter('new') },
      { label: '仅看修订任务', icon: 'pencil', checked: kindFilter === 'revision', onClick: () => setKindFilter('revision') },
      null,
      { label: '打开作品库管理文件夹…', icon: 'folder-open', onClick: () => onOpenWorksGallery?.('') },
    ], true)
  }

  // Strictly scoped task lifecycle menu — NO export/publish/tag/history/cite/reveal on unfinished drafts
  const openTaskMenu = (e, w, bucketId) => {
    e.preventDefault()
    e.stopPropagation()
    const kids = childrenByParent.get(w.id) || []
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
    const isRev = !!w.checkoutRef
    openMenu(e.currentTarget, [
      {
        label: isRev ? '✓ 完成修订（更新成品并销毁对话）' : '✓ 完成创作（归入作品库并销毁对话）',
        icon: 'check',
        onClick: () => onCompleteWork?.(wbSpaceId, w.id, target.title),
      },
      {
        label: '＋ 衍生新页面…',
        icon: 'plus',
        onClick: () => onOpenDerive?.(w.id, target.title),
      },
      null,
      ...(bucketId !== 'todo' ? [{ label: '移至「待处理」', icon: 'clock', onClick: () => run(() => host.workbench.setStage(wbSpaceId, w.id, 'todo')) }] : []),
      ...(bucketId !== 'active' ? [{ label: '移至「进行中」', icon: 'play', onClick: () => run(() => host.workbench.setStage(wbSpaceId, w.id, 'active')) }] : []),
      ...(bucketId !== 'later' ? [{ label: '移至「稍后处理」', icon: 'archive', onClick: () => run(() => host.workbench.setStage(wbSpaceId, w.id, 'later')) }] : []),
      null,
      {
        label: '重命名…',
        icon: 'pencil',
        onClick: async () => {
          const next = await dialog('重命名任务', '将同时更新主稿标题。', '保存', target.title)
          if (next?.trim()) await host.works.rename(target, next.trim())
        },
      },
      null,
      {
        label: isRev ? '放弃修订（不影响原成品）' : '放弃并删除任务',
        icon: 'trash',
        cls: 'danger',
        onClick: async () => {
          const extra = kids.length > 0 ? `（含其下 ${kids.length} 个衍生页面）` : ''
          const ok = await dialog(
            isRev ? '放弃此次修订？' : '放弃并删除任务？',
            isRev
              ? `将销毁《${target.title}》的临时修订副本${extra}与过程对话，作品库中的原成品完好保留。`
              : `将删除草稿《${target.title}》${extra}及全部过程对话，无法撤销。`,
            '确认放弃'
          )
          if (!ok) return
          await host.works.delete(target)
        },
      },
    ], true)
  }

  // Minimal child sub-page menu — strictly scoped to sub-page management
  const openChildMenu = (e, rootW, child) => {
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

  const openReceiptMenu = (e, r) => {
    e.preventDefault()
    e.stopPropagation()
    openMenu(e.currentTarget, [
      {
        label: '预览成品',
        icon: 'file-text',
        onClick: () => onPreviewWork?.(r.targetSpaceId, r.targetWorkId, r.title, r.targetSpaceName),
      },
      {
        label: '✎ 重新修订（移入进行中）',
        icon: 'pencil',
        onClick: () => onCheckoutRevision?.(r.targetSpaceId, r.targetWorkId, r.title),
      },
      {
        label: '在作品库中查看',
        icon: 'folder-open',
        onClick: () => onOpenWorksGallery?.(r.targetSpaceId),
      },
    ], true)
  }

  const handleClearCompleted = e => {
    e.stopPropagation()
    run(async () => {
      await host.workbench.clearCompleted()
      toast('已清空已完成回执（作品库成品不受影响）')
    })
  }

  return (
    <>
      <div className="nf-space-col-head nf-task-col-head">
        <button
          type="button"
          className="nf-task-filter-btn"
          title="筛选工作区任务"
          onClick={openFilterDropdown}
        >
          <span>{KIND_FILTERS[kindFilter] || '工作区'}</span>
          <ChevronDown size={13} />
        </button>
        <div className="nf-space-col-tools">
          <button
            type="button"
            className={'nf-mini-ico' + (searching ? ' on' : '')}
            title={`搜索创作任务 (${fmtShortcut('⌘K')})`}
            onClick={() => {
              setSearching(v => !v)
              if (!searching) requestAnimationFrame(() => $('#nf-side-search')?.focus())
              else setQuery('')
            }}
          >
            <Search size={13} />
          </button>
          <button
            type="button"
            className="nf-mini-ico"
            title="开启新的创作任务"
            onClick={() => onOpenNewCreation?.()}
          >
            <Plus size={14} />
          </button>
        </div>
      </div>

      {searching && (
        <div className="nf-side-search-wrap">
          <Search size={13} />
          <input
            id="nf-side-search"
            type="search"
            placeholder="搜索任务标题或摘要…"
            value={query}
            onChange={e => setQuery(e.target.value)}
            onKeyDown={e => { if (e.key === 'Escape') { setSearching(false); setQuery('') } }}
          />
        </div>
      )}

      <div className="nf-side-scroll nf-task-scroll">
        {BUCKETS.map(b => {
          const list = grouped[b.id] || []
          const isDoneBucket = b.id === 'done'
          const isOpen = b.id === 'todo'
            ? (bucketOpen.todo && (list.length > 0 || !!qLower || dragInfo?.kind === 'root'))
            : !!bucketOpen[b.id]
          const isDropBucket = !isDoneBucket && dropTarget?.kind === 'bucket' && dropTarget.bucketId === b.id

          return (
            <section
              key={b.id}
              className={'nf-task-bucket' + (isDoneBucket ? ' is-done-bucket' : '') + (isDropBucket ? ' is-drop-bucket' : '')}
              onDragOver={isDoneBucket ? undefined : e => {
                if (dragRef.current?.kind !== 'root') return
                e.preventDefault()
                e.dataTransfer.dropEffect = 'move'
                updateDropTarget({ kind: 'bucket', bucketId: b.id })
              }}
              onDragLeave={isDoneBucket ? undefined : e => {
                if (!e.currentTarget.contains(e.relatedTarget)) {
                  setDropTarget(prev => (prev?.kind === 'bucket' && prev.bucketId === b.id ? null : prev))
                }
              }}
              onDrop={isDoneBucket ? undefined : e => {
                if (dragRef.current?.kind !== 'root') return
                e.preventDefault()
                e.stopPropagation()
                commitRootDrop(b.id, '', 'before')
              }}
            >
              <div
                className="nf-task-bucket-head-row"
                onDragOver={isDoneBucket ? undefined : e => {
                  if (dragRef.current?.kind !== 'root') return
                  e.preventDefault()
                  e.stopPropagation()
                  e.dataTransfer.dropEffect = 'move'
                  updateDropTarget({ kind: 'bucket', bucketId: b.id })
                }}
                onDrop={isDoneBucket ? undefined : e => {
                  if (dragRef.current?.kind !== 'root') return
                  e.preventDefault()
                  e.stopPropagation()
                  commitRootDrop(b.id, '', 'before')
                }}
              >
                <button
                  type="button"
                  className="nf-task-bucket-head"
                  aria-expanded={isOpen}
                  onClick={() => setBucketOpen(prev => ({ ...prev, [b.id]: !prev[b.id] }))}
                >
                  <span className="nf-task-bucket-label">{b.label}</span>
                  {isOpen ? <ChevronDown size={12} className="nf-task-chev" /> : <ChevronRight size={12} className="nf-task-chev" />}
                  <em className="nf-task-count">{list.length}</em>
                </button>
                {b.id === 'done' && wbCompleted.length > 0 && (
                  <button
                    type="button"
                    className="nf-task-clear-done"
                    title="清空已完成回执（不会删除作品库成品）"
                    onClick={handleClearCompleted}
                  >
                    清空
                  </button>
                )}
              </div>

              {isOpen && list.length > 0 && !isDoneBucket && (
                <div className="nf-task-list">
                  {list.map(w => {
                    const kids = childrenByParent.get(w.id) || []
                    const hasKids = kids.length > 0
                    const isExpanded = hasKids && !!expandedTasks[w.id]
                    const isRootActive = mode === 'work' && activeWorkId === w.id
                    const isGroupActive = mode === 'work' && (activeWorkId === w.id || kids.some(k => k.id === activeWorkId))
                    const rawExcerpt = String(w.excerpt || '').replace(/\s+/g, ' ').trim()
                    const sub = w.hasPendingProposal
                      ? '有待审阅的改稿建议'
                      : (rawExcerpt || '空白草稿，点击继续创作')
                    const dotKind = b.id === 'todo' ? 'todo' : b.id === 'active' ? 'active' : ''
                    const hasAnyPendingProposal = !!(w.hasPendingProposal || kids.some(k => k.hasPendingProposal))
                    const isRootDragging = dragInfo?.kind === 'root' && dragInfo.id === w.id
                    const isChildScope = dragInfo?.kind === 'child' && dragInfo.parentId === w.id
                    const isRootDropBefore = dropTarget?.kind === 'root' && dropTarget.targetId === w.id && dropTarget.pos === 'before'
                    const isRootDropAfter = dropTarget?.kind === 'root' && dropTarget.targetId === w.id && dropTarget.pos === 'after'
                    const isChildTopDrop = dropTarget?.kind === 'child-top' && dropTarget.parentId === w.id

                    return (
                      <div
                        key={w.id}
                        className={
                          'nf-task-group' +
                          (isGroupActive && hasKids ? ' is-group-active' : '') +
                          (isRootDragging ? ' is-dragging' : '') +
                          (isChildScope ? ' is-child-drag-scope' : '') +
                          (isRootDropBefore ? ' is-drop-before' : '') +
                          (isRootDropAfter ? ' is-drop-after' : '')
                        }
                        onDragOver={e => {
                          const info = dragRef.current
                          if (!info || info.kind !== 'root' || info.id === w.id) return
                          e.preventDefault()
                          e.stopPropagation()
                          e.dataTransfer.dropEffect = 'move'
                          const rect = e.currentTarget.getBoundingClientRect()
                          const pos = e.clientY < rect.top + rect.height / 2 ? 'before' : 'after'
                          updateDropTarget({ kind: 'root', targetId: w.id, bucketId: b.id, pos })
                        }}
                        onDrop={e => {
                          const info = dragRef.current
                          if (!info || info.kind !== 'root' || info.id === w.id) return
                          e.preventDefault()
                          e.stopPropagation()
                          const rect = e.currentTarget.getBoundingClientRect()
                          const pos = e.clientY < rect.top + rect.height / 2 ? 'before' : 'after'
                          commitRootDrop(b.id, w.id, pos)
                        }}
                      >
                        <div
                          draggable={true}
                          className={'nf-task-card' + (isRootActive && !hasKids ? ' active' : '') + (hasKids ? ' has-children' : '')}
                          onDragStart={e => {
                            e.stopPropagation()
                            const info = { kind: 'root', id: w.id, fromBucket: b.id, hasPendingProposal: hasAnyPendingProposal }
                            dragRef.current = info
                            e.dataTransfer.effectAllowed = 'move'
                            try { e.dataTransfer.setData('text/plain', 'root:' + w.id) } catch {}
                            setDragInfo(info)
                          }}
                          onDragEnd={clearDrag}
                          onContextMenu={e => openTaskMenu(e, w, b.id)}
                        >
                          {hasKids && (
                            <button
                              type="button"
                              className="nf-task-expand-btn"
                              aria-label={isExpanded ? '收起衍生页面' : '展开衍生页面'}
                              title={isExpanded ? '收起衍生页面' : '展开衍生页面'}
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
                            onClick={() => onOpenWork?.(wbSpaceId, w.id, w.title || '未命名文稿')}
                          >
                            <div className="nf-task-card-top">
                              <span className="nf-task-title-wrap">
                                <strong>{w.title || '未命名文稿'}</strong>
                                {w.checkoutRef && <em className="nf-task-rev-pill">修订</em>}
                              </span>
                              <time>{hasKids && !isExpanded ? `${1 + kids.length} 页` : shortRelTime(w.mtimeMs)}</time>
                            </div>
                            {!hasKids && (
                              <div className="nf-task-card-sub">
                                <span>{sub}</span>
                                {dotKind && <i className={'nf-task-dot is-' + dotKind} aria-hidden="true" />}
                              </div>
                            )}
                          </button>
                          <button
                            type="button"
                            className="nf-task-card-more"
                            aria-label="任务操作"
                            title="任务操作"
                            onClick={e => openTaskMenu(e, w, b.id)}
                          >
                            <Ellipsis size={13} />
                          </button>
                        </div>

                        {hasKids && (
                          <div className={'nf-task-sub-collapse' + (isExpanded ? ' is-open' : '')}>
                            <div className="nf-task-sub-inner">
                              <div className="nf-task-sub-list">
                                <div
                                  className={'nf-task-sub-row' + (isRootActive ? ' active' : '') + (isChildTopDrop ? ' is-drop-after' : '')}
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
                                  onContextMenu={e => openTaskMenu(e, w, b.id)}
                                >
                                  <button
                                    type="button"
                                    className="nf-task-sub-btn"
                                    onClick={() => onOpenWork?.(wbSpaceId, w.id, w.title || '未命名文稿')}
                                  >
                                    <Star size={11} className="nf-task-sub-star" />
                                    <span className="nf-task-sub-title">{w.title || '未命名文稿'}</span>
                                    <em className="nf-task-sub-badge">主稿</em>
                                  </button>
                                </div>

                                {kids.map(k => {
                                  const Icon = childIconFor(k.kind)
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
                                        onClick={() => onOpenWork?.(wbSpaceId, k.id, k.title || '未命名衍生页')}
                                      >
                                        <Icon size={12} className="nf-task-sub-ico" />
                                        <span className="nf-task-sub-title">{k.title || '未命名衍生页'}</span>
                                        <em className="nf-task-sub-badge">{childBadgeFor(k.kind)}</em>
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
                  })}
                </div>
              )}

              {isOpen && list.length > 0 && isDoneBucket && (
                <div className="nf-task-list">
                  {list.map(r => (
                    <div
                      key={r.id}
                      className="nf-task-card is-done"
                      onContextMenu={e => openReceiptMenu(e, r)}
                    >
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
                        <div className="nf-task-card-sub">
                          <span>{r.excerpt || `已入库 · ${r.targetSpaceName || '作品库'}`}</span>
                        </div>
                      </button>
                      <button
                        type="button"
                        className="nf-task-card-more"
                        aria-label="成品操作"
                        title="成品操作"
                        onClick={e => openReceiptMenu(e, r)}
                      >
                        <Ellipsis size={13} />
                      </button>
                    </div>
                  ))}
                </div>
              )}

              {isOpen && list.length === 0 && (b.id === 'active' || qLower) && (
                <div className="nf-task-empty">{qLower ? '无匹配任务' : '暂无进行中的创作任务，点 + 开启'}</div>
              )}
            </section>
          )
        })}
      </div>
    </>
  )
}

registerUIPlugin({
  id: 'ui-plugin-workspace-tree',
  name: '工作区任务流',
  description: '基于内部托管工作区沙箱，以「待处理 / 进行中 / 稍后处理 / 已完成回执」管理闭环创作任务流与衍生页面下拉树。',
  slots: ['sidebar.body'],
  kernelPlugins: ['plugin-workspace-works', 'plugin-memory-skills'],
  sidebarWidgets: [
    { id: 'workspace-tree', order: 10, component: WorkspaceTreePanel },
  ],
  commands: [
    { id: 'workspace.searchSessions', label: '搜索创作任务', shortcut: fmtShortcut('⌘K'), onRun: wb => wb.searchSessions?.() },
  ],
})
