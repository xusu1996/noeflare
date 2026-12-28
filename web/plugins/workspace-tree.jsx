import React, { useState, useEffect, useMemo } from 'react'
import { Plus, Search, ChevronDown, ChevronRight, Ellipsis, Check } from 'lucide-react'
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
  all: '创作区',
  new: '创作区 · 新建',
  revision: '创作区 · 修订',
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

  const host = getPluginHost()
  const wbSpaceId = host.workbench.spaceId
  const wbTasks = host.workbench.tasks()
  const wbCompleted = host.workbench.completed()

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

  const grouped = useMemo(() => {
    const buckets = { todo: [], active: [], later: [], done: [] }
    for (const w of wbTasks) {
      if (kindFilter === 'new' && w.checkoutRef) continue
      if (kindFilter === 'revision' && !w.checkoutRef) continue
      if (qLower) {
        const hit = String(w.title || '').toLowerCase().includes(qLower) ||
          String(w.excerpt || '').toLowerCase().includes(qLower)
        if (!hit) continue
      }
      const st = w.taskStage || (w.hasPendingProposal ? 'todo' : 'active')
      if (buckets[st]) buckets[st].push(w)
      else buckets.active.push(w)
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
    return buckets
  }, [wbTasks, wbCompleted, kindFilter, qLower])

  const openFilterDropdown = e => {
    openMenu(e.currentTarget, [
      { label: '全部任务', icon: 'layers', checked: kindFilter === 'all', onClick: () => setKindFilter('all') },
      { label: '仅看新建任务', icon: 'file-text', checked: kindFilter === 'new', onClick: () => setKindFilter('new') },
      { label: '仅看修订任务', icon: 'pencil', checked: kindFilter === 'revision', onClick: () => setKindFilter('revision') },
      null,
      { label: '打开作品库管理文件夹…', icon: 'folder-open', onClick: () => onOpenWorksGallery?.('') },
    ], true)
  }

  const openTaskMenu = (e, w, bucketId) => {
    e.preventDefault()
    e.stopPropagation()
    const target = {
      id: w.id,
      title: w.title || '未命名文稿',
      kind: w.kind === 'script' ? 'script' : 'article',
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
      null,
      ...(bucketId !== 'todo' ? [{ label: '移至「待处理」', icon: 'clock', onClick: () => run(() => host.workbench.setStage(wbSpaceId, w.id, 'todo')) }] : []),
      ...(bucketId !== 'active' ? [{ label: '移至「进行中」', icon: 'play', onClick: () => run(() => host.workbench.setStage(wbSpaceId, w.id, 'active')) }] : []),
      ...(bucketId !== 'later' ? [{ label: '移至「稍后处理」', icon: 'archive', onClick: () => run(() => host.workbench.setStage(wbSpaceId, w.id, 'later')) }] : []),
      null,
      {
        label: '重命名…',
        icon: 'pencil',
        onClick: async () => {
          const next = await dialog('重命名任务', '将同时更新草稿标题。', '保存', target.title)
          if (next?.trim()) await host.works.rename(target, next.trim())
        },
      },
      null,
      {
        label: isRev ? '放弃修订（不影响原成品）' : '放弃并删除任务',
        icon: 'trash',
        cls: 'danger',
        onClick: async () => {
          const ok = await dialog(
            isRev ? '放弃此次修订？' : '放弃并删除任务？',
            isRev
              ? `将销毁《${target.title}》的临时修订副本与过程对话，作品库中的原成品完好保留。`
              : `将删除草稿《${target.title}》及全部过程对话，无法撤销。`,
            '确认放弃'
          )
          if (!ok) return
          await host.works.delete(target)
        },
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
          title="筛选创作区任务"
          onClick={openFilterDropdown}
        >
          <span>{KIND_FILTERS[kindFilter] || '创作区'}</span>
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
          const isOpen = b.id === 'todo'
            ? (bucketOpen.todo && (list.length > 0 || !!qLower))
            : !!bucketOpen[b.id]

          return (
            <section key={b.id} className={'nf-task-bucket' + (b.id === 'done' ? ' is-done-bucket' : '')}>
              <div className="nf-task-bucket-head-row">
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

              {isOpen && list.length > 0 && b.id !== 'done' && (
                <div className="nf-task-list">
                  {list.map(w => {
                    const isCurrent = mode === 'work' && activeWorkId === w.id
                    const rawExcerpt = String(w.excerpt || '').replace(/\s+/g, ' ').trim()
                    const sub = w.hasPendingProposal
                      ? '有待审阅的改稿建议'
                      : (rawExcerpt || '空白草稿，点击继续创作')
                    const dotKind = b.id === 'todo' ? 'todo' : b.id === 'active' ? 'active' : ''

                    return (
                      <div
                        key={w.id}
                        className={'nf-task-card' + (isCurrent ? ' active' : '')}
                        onContextMenu={e => openTaskMenu(e, w, b.id)}
                      >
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
                            <time>{shortRelTime(w.mtimeMs)}</time>
                          </div>
                          <div className="nf-task-card-sub">
                            <span>{sub}</span>
                            {dotKind && <i className={'nf-task-dot is-' + dotKind} aria-hidden="true" />}
                          </div>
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
                    )
                  })}
                </div>
              )}

              {isOpen && list.length > 0 && b.id === 'done' && (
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
  name: '创作区任务流',
  description: '基于内部托管创作区沙箱，以「待处理 / 进行中 / 稍后处理 / 已完成回执」管理闭环创作任务流。',
  slots: ['sidebar.body'],
  kernelPlugins: ['plugin-workspace-works', 'plugin-memory-skills'],
  sidebarWidgets: [
    { id: 'workspace-tree', order: 10, component: WorkspaceTreePanel },
  ],
  commands: [
    { id: 'workspace.searchSessions', label: '搜索创作任务', shortcut: fmtShortcut('⌘K'), onRun: wb => wb.searchSessions?.() },
  ],
})
