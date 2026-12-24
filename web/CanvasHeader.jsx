import React from 'react'
import {
  PanelLeft, PanelRight, Plus, FileText, ChevronDown, ChevronRight,
  X, Maximize2, Minimize2, ArrowLeft
} from 'lucide-react'
import { IconChatSingle, IconCorpus } from './AppIcon.jsx'
import { desk as d } from './main.js'
import { noe } from './hearth.js'
import { fmtShortcut } from './platform.js'
import { getCanvasTabType } from './workbench/registry.js'

export function CanvasHeader({
  sidebarOpen,
  onOpenSidebar,
  onBackToWorks,
  chatOpen,
  onToggleChatOpen,
  activeThreadTitle,
  activeTabs,
  activeTabKey,
  onSelectTab,
  onCloseTab,
  onOpenArticleTabMenu,
  onOpenNewTab,
  isWorkActive,
  corpusVisible,
  onToggleCorpus,
  onCollapseRightPane,
  currentSpaceId
}) {
  const activeTabObj = activeTabs.find(t => t.key === activeTabKey)
  const activeTabMeta = activeTabObj ? getCanvasTabType(activeTabObj.type) : null
  const showCorpusBtn = isWorkActive && (activeTabMeta ? activeTabMeta.supportsCorpusDrawer !== false : true)

  return (
    <>
      {!sidebarOpen && !chatOpen && (
        <button type="button" className="nf-icon-btn" title={`展开侧边栏 (${fmtShortcut('⌘\\')})`} onClick={onOpenSidebar}>
          <PanelLeft size={16} />
        </button>
      )}

      {!chatOpen && (
        <>
          <button
            type="button"
            className="nf-breadcrumb-chat"
            title={`展开对话分栏 (${fmtShortcut('⇧⌘F')})`}
            onClick={() => onToggleChatOpen(true)}
          >
            <IconChatSingle size={14} />
            <span className="nf-tab-label">{activeThreadTitle}</span>
            <ChevronRight size={13} className="nf-crumb-chev" />
          </button>
          <button type="button" className="nf-back-btn" onClick={onBackToWorks} title="浏览文章库">
            <ArrowLeft size={13} /><span>文章库</span>
          </button>
        </>
      )}

      <div className="nf-tabs-scroll">
        {activeTabs.map(t => {
          const isActive = activeTabKey === t.key
          const meta = getCanvasTabType(t.type)
          const TabIcon = meta?.icon || FileText
          return (
            <div key={t.key} className={'nf-tab' + (isActive ? ' active' : '')}>
              <button
                type="button"
                className="nf-tab-main"
                onClick={() => {
                  onSelectTab(t.key)
                  if (t.type === 'work' && noe.connected && t.workId && !String(t.workId).startsWith('local:')) {
                    noe.openWork(t.workId, t.spaceId || currentSpaceId).catch(() => {})
                  }
                }}
              >
                <TabIcon size={13} />
                <span className="nf-tab-label">{t.title || meta?.label || '未命名文章'}</span>
              </button>
              {t.type === 'work' && isActive && (
                <button
                  type="button"
                  className="nf-tab-caret"
                  title="文章菜单"
                  aria-label="文章菜单"
                  onClick={e => onOpenArticleTabMenu(e, t)}
                >
                  <ChevronDown size={12} />
                </button>
              )}
              <button type="button" className="nf-tab-x" aria-label="关闭标签" onClick={() => onCloseTab(t.key)}>
                <X size={12} />
              </button>
            </div>
          )
        })}

        <button
          type="button"
          className="nf-tab-add"
          title={`新建文章、打开最近稿件、资料或浏览器 (${fmtShortcut('⌘T')})`}
          aria-label="新标签页"
          onClick={() => onOpenNewTab('')}
        >
          <Plus size={15} />
        </button>
      </div>

      <span className="nf-spacer" />

      <div className="nf-canvas-tools">
        {showCorpusBtn && (
          <button
            type="button"
            className={'nf-corpus-toggle' + (corpusVisible ? ' on' : '')}
            title="在当前文章右侧展开/收起语料抽屉（支持直接拖拽入正文）"
            onClick={onToggleCorpus}
          >
            <IconCorpus size={13} />
            <span>语料</span>
            <span className="nf-anchor-num">{d.corpus.length}</span>
          </button>
        )}

        <button
          type="button"
          className={'nf-icon-btn' + (!chatOpen ? ' on nf-full-pill' : '')}
          title={!chatOpen ? `展开对话分栏 (${fmtShortcut('⇧⌘F')})` : `隐藏对话·专注画布 (${fmtShortcut('⇧⌘F')})`}
          aria-label={!chatOpen ? '展开对话分栏' : '隐藏对话·专注画布'}
          onClick={() => onToggleChatOpen(v => !v)}
        >
          {!chatOpen ? <><Minimize2 size={14} /><span>显示对话</span></> : <Maximize2 size={15} />}
        </button>

        {chatOpen && (
          <button
            type="button"
            className="nf-icon-btn"
            title={`收起标签页 (${fmtShortcut('⇧⌘B')})`}
            aria-label="收起标签页"
            onClick={onCollapseRightPane}
          >
            <PanelRight size={16} />
          </button>
        )}
      </div>
    </>
  )
}
