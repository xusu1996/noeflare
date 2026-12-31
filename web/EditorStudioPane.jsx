import React, { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { PanelLeft, Check, Send, Star, Sparkles, X } from 'lucide-react'
import { ErrorBoundary } from './Primitives.jsx'
import { ProposalCard } from './ChatWidgets.jsx'
import { desk as d } from './services/desk.js'
import { noe } from './hearth.js'
import { store, subscribe as subscribeNoe, readVersion as readNoeVersion, saveProposal, update as updateNoe } from './noe-store.js'
import { useWorkbenchSelector } from './workbench/store.js'
import { EditorFindBar } from './components/EditorFindBar.tsx'
import { EditorSelectionBubble } from './components/EditorSelectionBubble.tsx'
import { EditorMemoryMention } from './components/EditorMemoryMention.tsx'
import { fmtShortcut } from './platform.js'

const RECENT_ACCEPTED_WINDOW_MS = 10 * 60 * 1000

/**
 * In-place Diff Proposal Overlay inside `#studio`.
 * Subscribes to `noe-store` proposals for the active work so inline micro-edits
 * (`agent.micro`) and partner `work_propose` cards can be accepted, rejected, or
 * undone directly on the writing canvas with zero nested chat drawers.
 */
const StudioProposalOverlay = React.memo(function StudioProposalOverlay() {
  const noeVer = useSyncExternalStore(subscribeNoe, readNoeVersion, readNoeVersion)
  const activeWorkId = useWorkbenchSelector(() => d.current?.hlink?.id || noe.activeArticleId || '')
  const activeSpaceId = useWorkbenchSelector(() => d.current?.hlink?.spaceId || d.current?.hspace || 'workbench:default')
  const [dismissedIds, setDismissedIds] = useState(() => new Set())

  // Hydrate pending proposals from kernel when switching works or after reload
  useEffect(() => {
    if (!noe.connected || !activeWorkId || String(activeWorkId).startsWith('local:')) return
    let alive = true
    noe.request('proposal.list', {
      spaceId: activeSpaceId || 'workbench:default',
      workId: activeWorkId,
      status: 'pending',
    }).then(rows => {
      if (!alive || !Array.isArray(rows) || !rows.length) return
      for (const p of rows) saveProposal(p)
      updateNoe()
    }).catch(() => {})
    return () => { alive = false }
  }, [activeWorkId, activeSpaceId, noe.connected])

  const items = useMemo(() => {
    void noeVer
    if (!activeWorkId || !store.proposals?.size) return []
    const now = Date.now()
    const recentId = store.recent?.id
    const out = []
    for (const p of store.proposals.values()) {
      if (!p || p.target?.kind !== 'work') continue
      if (p.target.workId !== activeWorkId) continue
      if (p.status === 'pending') {
        out.push(p)
        continue
      }
      if (p.status === 'accepted' && !dismissedIds.has(p.id)) {
        const isRecent = recentId === p.id || (typeof p.resolvedAt === 'number' && now - p.resolvedAt < RECENT_ACCEPTED_WINDOW_MS)
        if (isRecent) out.push(p)
      }
    }
    out.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))
    return out
  }, [noeVer, activeWorkId, dismissedIds])

  if (!items.length) return null

  const pendingCount = items.filter(p => p.status === 'pending').length

  return (
    <aside
      className="nf-ed-proposal-float noe-ui"
      aria-label="原位改稿建议"
      style={{
        position: 'absolute',
        top: 56,
        right: 16,
        zIndex: 21,
        width: 'min(392px, calc(100% - 32px))',
        maxHeight: 'calc(100% - 76px)',
        overflowY: 'auto',
        display: 'flex',
        flexDirection: 'column',
        gap: 8,
        padding: 10,
        borderRadius: 14,
        background: 'color-mix(in srgb, var(--panel) 94%, transparent)',
        backdropFilter: 'blur(18px)',
        WebkitBackdropFilter: 'blur(18px)',
        border: '1px solid var(--line)',
        boxShadow: 'var(--shadow-pop)',
      }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 6,
          padding: '2px 4px',
          fontSize: 12,
          fontWeight: 500,
          color: 'var(--ink)',
        }}
      >
        <Sparkles size={13} style={{ color: 'var(--point)', flexShrink: 0 }} />
        <span>改稿建议</span>
        <span
          style={{
            fontSize: 11,
            color: 'var(--muted)',
            background: 'var(--pale)',
            borderRadius: 999,
            padding: '0 7px',
            fontVariantNumeric: 'tabular-nums',
          }}
        >
          {pendingCount > 0 ? `${pendingCount} 条待处理` : '可撤销'}
        </span>
      </div>

      {items.map(p => (
        <div key={p.id} style={{ position: 'relative' }}>
          {p.status === 'accepted' && (
            <button
              type="button"
              title="收起此卡片"
              aria-label="收起已采纳的建议卡片"
              onClick={() => setDismissedIds(prev => {
                const next = new Set(prev)
                next.add(p.id)
                return next
              })}
              style={{
                position: 'absolute',
                top: 8,
                right: 8,
                zIndex: 2,
                width: 22,
                height: 22,
                borderRadius: 6,
                display: 'grid',
                placeItems: 'center',
                color: 'var(--muted)',
              }}
            >
              <X size={12} />
            </button>
          )}
          <div style={{ margin: 0 }}>
            <ProposalCard data={p} />
          </div>
        </div>
      ))}
    </aside>
  )
})

/**
 * Memoized React host for the TipTap editor studio pane (`#studio`).
 * Pure distraction-free canvas preserving every core editor DOM id, toolbar button,
 * find/replace bar, grip handle, in-place proposal overlay, `@` memory mention popover,
 * inline selection micro-edit bubble, and uncontrolled ProseMirror mount (`#body`).
 */
export const EditorStudioPane = React.memo(function EditorStudioPane({
  sidebarOpen = true,
  hideSidebarToggle = false,
  onOpenSidebar,
  isRevisionTask = false,
  isDerivedPerspective = false,
  onPromoteToMain,
  onCompleteWork,
}) {
  const showSidebarToggle = !sidebarOpen && !hideSidebarToggle

  return (
    <section id="studio" aria-label="文章编辑区">
      <div id="mini" className="nf-ed-floatbar">
        <div
          className="nf-ed-capsule"
          id="editorLeftTools"
          role="toolbar"
          aria-label="插入与排版"
          style={!showSidebarToggle ? { display: 'none' } : undefined}
        >
          {showSidebarToggle && (
            <button
              type="button"
              className="nf-ed-side-toggle"
              title={`展开侧边栏 (${fmtShortcut('⌘\\')})`}
              aria-label="展开侧边栏"
              onClick={onOpenSidebar}
            >
              <PanelLeft size={14} />
            </button>
          )}
          <button id="switch" hidden title="切换文章"><span>未命名</span></button>
          <button id="edFmt" className="nf-ed-tucked" title="文本格式 (T)" aria-label="文本格式">
            <span className="nf-ed-t">T</span>
          </button>
          <button id="edAdd" className="nf-ed-tucked" title="插入图片、视频、表格、提示框、代码块、记忆或 AI 内容块 (/)" aria-label="插入内容">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M12 5v14M5 12h14" />
            </svg>
          </button>
        </div>

        <div className="nf-ed-capsule nf-ed-right" id="editorRightTools" role="toolbar" aria-label="文章工具">
          <button id="stats" title="查看字数与预计时长">0 字</button>
          <button id="speakTime" hidden title="预计口播时长（点击调整语速）">00:00</button>
          <button id="saved" className="nf-ed-tucked" aria-label="保存状态" title="本地保存状态">已保存</button>
          <button id="refs" hidden title="查看并核对文章中的引用">引用 0</button>
          <button id="undo" className="nf-ed-tucked" title="撤销 ⌘Z" aria-label="撤销">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M9 4 3 10l6 6M3 10h11a7 7 0 0 1 7 7v2" />
            </svg>
          </button>
          <button id="redo" className="nf-ed-tucked" title="重做 ⇧⌘Z" aria-label="重做">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path transform="translate(24,0) scale(-1,1)" d="M9 4 3 10l6 6M3 10h11a7 7 0 0 1 7 7v2" />
            </svg>
          </button>
          <button id="md" className="nf-ed-tucked" title="Markdown 源码" aria-label="Markdown 源码">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <polyline points="8 7 3 12 8 17" />
              <polyline points="16 7 21 12 16 17" />
              <line x1="13.5" y1="5" x2="10.5" y2="19" />
            </svg>
          </button>
          <button id="editOptions" title="更多操作：撤销、重做、源码视图、大纲、查找、导出与文稿管理" aria-label="文稿与编辑工具">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
              <circle cx="5.5" cy="12" r="1.7" />
              <circle cx="12" cy="12" r="1.7" />
              <circle cx="18.5" cy="12" r="1.7" />
            </svg>
          </button>
          <button
            id="publishWorkBtn"
            type="button"
            className="nf-ed-publish-btn"
            title="多平台半自动分发（自动剥离引用标记，绝不自动点击发布）"
            onClick={() => {
              const cur = d.current
              window.dispatchEvent(new CustomEvent('open-publish-modal', {
                detail: {
                  workId: cur?.hlink?.id || '',
                  spaceId: cur?.hlink?.spaceId || cur?.spaceId || '',
                  title: cur?.title || '',
                },
              }))
            }}
          >
            <Send size={13} />
            <span>分发</span>
          </button>
          <span className="nf-ed-sep" aria-hidden="true" />
          {isDerivedPerspective && onPromoteToMain && (
            <button
              type="button"
              className="nf-ed-promote-btn"
              title="将此新视角页面设为主稿（原主稿自动保留为备份）"
              onClick={onPromoteToMain}
            >
              <Star size={12} />
              <span>设为主稿</span>
            </button>
          )}
          <button
            id="completeWorkBtn"
            type="button"
            className="nf-ed-complete-btn"
            title={isRevisionTask
              ? '完成精修：将最新修改同步回「记忆流」原卡片，并从创作台收起'
              : '完成创作：将当前稿件收入「记忆流」，并从创作台收起'}
            onClick={onCompleteWork}
          >
            <Check size={13} />
            <span>{isRevisionTask ? '完成精修' : '完成创作'}</span>
          </button>
        </div>
      </div>

      <EditorFindBar />

      <ErrorBoundary name="改稿建议">
        <StudioProposalOverlay />
      </ErrorBoundary>

      <div id="canvas">
        <article>
          <textarea id="title" rows={1} aria-label="标题" placeholder="文章标题" />
          <div id="body" />
          <textarea id="raw" hidden spellCheck={false} aria-label="Markdown 正文" placeholder="输入 Markdown…" />
          <button id="grip" draggable="true" hidden aria-label="段落操作" title="拖动排序，点击编辑段落">⠿</button>
          <div id="tail" />
        </article>
      </div>
      <EditorSelectionBubble />
      <EditorMemoryMention />
      <div id="caret" hidden />
    </section>
  )
})
