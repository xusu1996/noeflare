import React from 'react'
import { MessageSquare, PanelLeft, X, Check, Send, Star } from 'lucide-react'
import { IconCorpus } from './AppIcon.jsx'
import { ErrorBoundary } from './Primitives.jsx'
import { desk as d } from './services/desk.js'
import { useWorkbenchSelector } from './workbench/store.js'
import { EditorFindBar } from './components/EditorFindBar.tsx'
import { EditorSelectionBubble } from './components/EditorSelectionBubble.tsx'
import { fmtShortcut } from './platform.js'

const CorpusSheetCount = React.memo(function CorpusSheetCount() {
  const count = useWorkbenchSelector(() => d.corpus.length)
  return <span className="nf-ed-corpus-count">{count} 条</span>
})

/**
 * Memoized React host for the TipTap editor studio pane (`#studio`).
 * Preserves every existing DOM id, toolbar button, find/replace bar, grip handle,
 * symmetrical left `对话匣` sheet + right `语料匣` sheet, and uncontrolled ProseMirror mount (`#body`)
 * so React re-renders never overwrite live editing state or IME composition.
 */
export const EditorStudioPane = React.memo(function EditorStudioPane({
  sidebarOpen = true,
  hideSidebarToggle = false,
  onOpenSidebar,
  sessionOpen = false,
  sessionCount = 0,
  sessionRunning = false,
  onToggleSession,
  SessionSheetComp = null,
  corpusOpen = false,
  onToggleCorpus,
  onCloseCorpus,
  CorpusDrawerComp = null,
  isRevisionTask = false,
  isDerivedPerspective = false,
  onPromoteToMain,
  onCompleteWork,
}) {
  return (
    <section id="studio" aria-label="文章编辑区">
      <div id="mini" className="nf-ed-floatbar">
        <div className="nf-ed-capsule" id="editorLeftTools" role="toolbar" aria-label="对话匣与插入排版">
          {!sidebarOpen && !hideSidebarToggle && (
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
          <button
            id="sessionBoxBtn"
            type="button"
            className={'nf-ed-corpus-btn nf-ed-session-btn' + (sessionOpen ? ' on' : '') + (sessionRunning ? ' is-running' : '')}
            title={`展开或收起当前创作页的对话匣 (${fmtShortcut('⌘L')})`}
            aria-expanded={!!sessionOpen}
            onClick={onToggleSession}
          >
            <MessageSquare size={13} />
            <span>对话匣</span>
            {sessionRunning
              ? <i className="nf-ed-session-dot" aria-label="生成中" />
              : (sessionCount > 0 && <em className="nf-ed-session-cnt">{sessionCount}</em>)}
          </button>
          <span className="nf-ed-sep" aria-hidden="true" />
          <button id="switch" hidden title="切换文章"><span>未命名</span></button>
          <button id="edFmt" title="文本格式 (T)" aria-label="文本格式">
            <span className="nf-ed-t">T</span>
          </button>
          <button id="edAdd" title="插入图片、表格、提示框、代码块、语料或 AI 内容块 (/)" aria-label="插入内容">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M12 5v14M5 12h14" />
            </svg>
          </button>
        </div>

        <div className="nf-ed-capsule nf-ed-right" id="editorRightTools" role="toolbar" aria-label="文章工具">
          <button id="stats" title="查看字数与预计时长">0 字</button>
          <button id="speakTime" hidden title="预计口播时长（点击调整语速）">00:00</button>
          <button id="saved" aria-label="保存状态" title="本地保存状态">已保存</button>
          <button id="refs" hidden title="查看并核对文章中的引用">引用 0</button>
          <button id="undo" title="撤销 ⌘Z" aria-label="撤销">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M9 4 3 10l6 6M3 10h11a7 7 0 0 1 7 7v2" />
            </svg>
          </button>
          <button id="redo" title="重做 ⇧⌘Z" aria-label="重做">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path transform="translate(24,0) scale(-1,1)" d="M9 4 3 10l6 6M3 10h11a7 7 0 0 1 7 7v2" />
            </svg>
          </button>
          <button id="md" title="Markdown 源码" aria-label="Markdown 源码">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <polyline points="8 7 3 12 8 17" />
              <polyline points="16 7 21 12 16 17" />
              <line x1="13.5" y1="5" x2="10.5" y2="19" />
            </svg>
          </button>
          <button id="editOptions" title="更多操作：导出、大纲、查找、版本与文稿管理" aria-label="文稿与编辑工具">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
              <circle cx="5.5" cy="12" r="1.7" />
              <circle cx="12" cy="12" r="1.7" />
              <circle cx="18.5" cy="12" r="1.7" />
            </svg>
          </button>
          <button
            id="corpusBoxBtn"
            type="button"
            className={'nf-ed-corpus-btn' + (corpusOpen ? ' on' : '')}
            title="展开或收起当前文稿的悬浮语料匣（支持直接拖拽入正文）"
            aria-expanded={!!corpusOpen}
            onClick={onToggleCorpus}
          >
            <IconCorpus size={13} />
            <span>语料匣</span>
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
              ? '完成修订：覆盖更新作品库中的原成品，并销毁本次过程对话'
              : '完成创作：定稿交付至作品库，并销毁过程对话与改稿建议'}
            onClick={onCompleteWork}
          >
            <Check size={13} />
            <span>{isRevisionTask ? '完成修订' : '完成创作'}</span>
          </button>
        </div>
      </div>

      <EditorFindBar />

      {sessionOpen && SessionSheetComp && (
        <ErrorBoundary name="对话匣">
          {SessionSheetComp}
        </ErrorBoundary>
      )}

      {corpusOpen && CorpusDrawerComp && (
        <aside
          id="library"
          className="nf-ed-corpus-sheet"
          aria-label="语料匣"
          onKeyDown={e => {
            if (e.key === 'Escape') {
              e.stopPropagation()
              onCloseCorpus?.()
            }
          }}
        >
          <div className="nf-ed-corpus-sheet-head">
            <IconCorpus size={14} />
            <span>语料匣</span>
            <CorpusSheetCount />
            <button
              type="button"
              className="nf-ed-corpus-close"
              title="收起语料匣 (Esc)"
              aria-label="收起语料匣"
              onClick={onCloseCorpus}
            >
              <X size={14} />
            </button>
          </div>
          <div className="nf-ed-corpus-sheet-body">
            <ErrorBoundary name="语料匣">
              <CorpusDrawerComp />
            </ErrorBoundary>
          </div>
        </aside>
      )}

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
      <div id="caret" hidden />
    </section>
  )
})
