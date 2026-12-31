import React from 'react'
import { Globe, Plus, X, Maximize2, Minimize2, FileText, ListTree, Folder } from 'lucide-react'
import { BrowserPane } from '../BrowserPane.jsx'
import { ArtifactPane } from '../ArtifactPane.jsx'
import { SwarmDockPane } from './SwarmDockPane.tsx'
import { SessionFilesPane } from './SessionFilesPane.tsx'
import { getCanvasTabType } from '../workbench/registry.js'
import { openMenu } from '../ui.js'

export type PartnerTabType = 'web' | 'artifact' | 'timeline' | 'files'

export interface PartnerDockTab {
  key: string
  type: PartnerTabType
  title: string
  url?: string
  loading?: boolean
  localPath?: string
  rev?: number
}

export interface PartnerRightDockProps {
  tabs: PartnerDockTab[]
  activeTabKey: string
  spaceId: string
  sessionId: string
  partnerName?: string
  expanded?: boolean
  onSelectTab: (key: string) => void
  onCloseTab: (key: string) => void
  onAddBrowserTab: (url?: string, title?: string) => void
  onOpenToolTab: (tool: 'timeline' | 'files' | 'browser') => void
  onUpdateTab: (key: string, patch: Partial<PartnerDockTab>) => void
  onToggleExpand: () => void
  onClosePanel: () => void
}

function TabIcon({ type }: { type: PartnerTabType }) {
  if (type === 'timeline') return <ListTree size={13} />
  if (type === 'files') return <Folder size={13} />
  if (type === 'artifact') return <FileText size={13} />
  return <Globe size={13} />
}

/**
 * Unified Multi-Tab Right Workbench Sheet:
 * Hosts Browser tabs, Artifact previews, Background Tasks (`后台任务`, internal id `'timeline'`), and Session Files (`文件`)
 * inside a single cohesive tab strip so users can switch freely without losing state.
 */
export function PartnerRightDock({
  tabs,
  activeTabKey,
  spaceId,
  sessionId,
  partnerName = 'Susie',
  expanded = false,
  onSelectTab,
  onCloseTab,
  onAddBrowserTab,
  onOpenToolTab,
  onUpdateTab,
  onToggleExpand,
  onClosePanel,
}: PartnerRightDockProps) {
  const webTabs = tabs.filter(t => t.type === 'web')
  const artifactTabs = tabs.filter(t => t.type === 'artifact')
  const activeTab = tabs.find(t => t.key === activeTabKey) || tabs[0] || null
  const activeType: PartnerTabType = activeTab?.type || 'web'
  const WebComp = (getCanvasTabType('web')?.component || BrowserPane) as React.ComponentType<any>
  const ArtifactComp = (getCanvasTabType('artifact')?.component || ArtifactPane) as React.ComponentType<any>

  const openAddTabMenu = (e: React.MouseEvent<HTMLButtonElement>) => {
    openMenu(e.currentTarget, [
      {
        label: '新建浏览器标签页',
        icon: 'globe',
        onClick: () => onAddBrowserTab('', '新标签页'),
      },
      null,
      {
        label: '打开「后台任务」',
        icon: 'list',
        onClick: () => onOpenToolTab('timeline'),
      },
      {
        label: '打开「文件」',
        icon: 'folder',
        onClick: () => onOpenToolTab('files'),
      },
    ], false)
  }

  return (
    <div className="nf-brw-sheet">
      <header className="nf-brw-tabstrip" aria-label="右侧工具标签栏">
        <div className="nf-brw-tabs">
          {tabs.map(t => {
            const isActive = activeTab?.key === t.key
            const displayTitle = t.type === 'timeline' && (!t.title || t.title === '时间线')
              ? '后台任务'
              : (t.title || '新标签页')
            return (
              <div key={t.key} className={'nf-brw-tab' + (isActive ? ' active' : '')}>
                <button
                  type="button"
                  style={{ display: 'inline-flex', alignItems: 'center', gap: 5, minWidth: 0, flex: 1 }}
                  title={displayTitle}
                  onClick={() => onSelectTab(t.key)}
                >
                  <TabIcon type={t.type} />
                  <span className="nf-brw-tab-label">{displayTitle}</span>
                </button>
                <button
                  type="button"
                  className="nf-icon-btn"
                  style={{ width: 18, height: 18 }}
                  aria-label="关闭标签"
                  onClick={() => onCloseTab(t.key)}
                >
                  <X size={11} />
                </button>
              </div>
            )
          })}
          <button
            type="button"
            className="nf-icon-btn"
            style={{ width: 26, height: 26 }}
            title="新建标签页或打开工具"
            aria-label="新建标签页或打开工具"
            onClick={openAddTabMenu}
          >
            <Plus size={14} />
          </button>
        </div>

        <div className="nf-inbox-head-acts">
          <button
            type="button"
            className="nf-icon-btn"
            title={expanded ? '退出全画布视图 (Esc)' : '全画布沉浸查看'}
            onClick={onToggleExpand}
          >
            {expanded ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
          </button>
          <button
            type="button"
            className="nf-icon-btn"
            title="收起右侧面板"
            onClick={onClosePanel}
          >
            <X size={15} />
          </button>
        </div>
      </header>

      <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
        {webTabs.length > 0 && (
          <div style={{ flex: 1, minHeight: 0, display: activeType === 'web' ? 'flex' : 'none', flexDirection: 'column' }}>
            <WebComp
              tabs={webTabs.map(t => ({ id: t.key, url: t.url || '', title: t.title || '新标签页', loading: t.loading }))}
              activeTabId={activeType === 'web' ? activeTab?.key || webTabs[0].key : webTabs[0].key}
              onUpdateTab={(id: string, patch: any) => onUpdateTab(id, patch)}
            />
          </div>
        )}

        {activeType === 'artifact' && artifactTabs.length > 0 && (
          <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
            <ArtifactComp
              tabs={artifactTabs.map(t => ({ key: t.key, localPath: t.localPath || '', url: t.url || '', title: t.title, rev: t.rev }))}
              activeTabId={activeTab?.key || artifactTabs[0].key}
              onBack={() => {
                if (webTabs[0]) onSelectTab(webTabs[0].key)
                else onClosePanel()
              }}
            />
          </div>
        )}

        {activeType === 'timeline' && (
          <SwarmDockPane
            embedded
            spaceId={spaceId}
            sessionId={sessionId}
            partnerName={partnerName}
          />
        )}

        {activeType === 'files' && (
          <SessionFilesPane
            embedded
            spaceId={spaceId}
            sessionId={sessionId}
          />
        )}
      </div>
    </div>
  )
}
