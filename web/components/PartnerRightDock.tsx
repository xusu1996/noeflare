import React from 'react'
import { Globe, Plus, X, Maximize2, Minimize2, FileText, Network } from 'lucide-react'
import { BrowserPane } from '../BrowserPane.jsx'
import { ArtifactPane } from '../ArtifactPane.jsx'
import { SwarmDockPane } from './SwarmDockPane.tsx'
import { openMenu } from '../ui.js'
import { getCanvasTabType } from '../workbench/registry.js'

export type PartnerTabType = 'web' | 'artifact' | 'swarm'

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
  expanded?: boolean
  activePartnerSpaceId?: string
  activePartnerSessionId?: string
  activePartnerName?: string
  swarmRunning?: boolean
  onSelectTab: (key: string) => void
  onCloseTab: (key: string) => void
  onAddBrowserTab: (url?: string, title?: string) => void
  onOpenSwarmTab?: () => void
  onUpdateTab: (key: string, patch: Partial<PartnerDockTab>) => void
  onToggleExpand: () => void
  onClosePanel: () => void
}

function tabIcon(type: PartnerTabType) {
  if (type === 'artifact') return <FileText size={13} />
  if (type === 'swarm') return <Network size={13} />
  return <Globe size={13} />
}

/**
 * Clean Partner Right Multi-Tab Dock.
 * Supports live multi-tab Browser (`<webview>` kept mounted), Artifact previews,
 * and the real-time Swarm Collaboration Board (`协同看板`) in Dialogue mode.
 */
export function PartnerRightDock({
  tabs,
  activeTabKey,
  expanded = false,
  activePartnerSpaceId = 'partner:noe',
  activePartnerSessionId = '',
  activePartnerName = 'Noe',
  swarmRunning = false,
  onSelectTab,
  onCloseTab,
  onAddBrowserTab,
  onOpenSwarmTab,
  onUpdateTab,
  onToggleExpand,
  onClosePanel,
}: PartnerRightDockProps) {
  const webTabs = tabs.filter(t => t.type === 'web')
  const artifactTabs = tabs.filter(t => t.type === 'artifact')
  const activeTab = tabs.find(t => t.key === activeTabKey) || tabs[0] || null
  const activeType = activeTab?.type || 'web'
  const WebComp = (getCanvasTabType('web')?.component || BrowserPane) as React.ComponentType<any>
  const ArtifactComp = (getCanvasTabType('artifact')?.component || ArtifactPane) as React.ComponentType<any>

  const openAddMenu = (e: React.MouseEvent<HTMLButtonElement>) => {
    const items: any[] = [
      '添加标签',
      {
        label: '浏览器',
        icon: 'globe',
        onClick: () => onAddBrowserTab('https://www.bing.com', '新网页'),
      },
    ]
    if (onOpenSwarmTab) {
      items.push({
        label: '协同看板',
        icon: 'layers',
        onClick: () => onOpenSwarmTab(),
      })
    }
    openMenu(e.currentTarget, items, true)
  }

  return (
    <div className="nf-prd-root">
      <header className="nf-pane-head nf-prd-head" aria-label="伙伴右侧多标签面板">
        <div className="nf-prd-tabs">
          {tabs.map(t => {
            const isActive = activeTab?.key === t.key
            const showSwarmDot = t.type === 'swarm' && swarmRunning
            return (
              <div key={t.key} className={'nf-prd-tab' + (isActive ? ' active' : '') + (t.type === 'swarm' ? ' is-swarm' : '')}>
                <button
                  type="button"
                  className="nf-prd-tab-main"
                  title={t.title}
                  onClick={() => onSelectTab(t.key)}
                >
                  {showSwarmDot
                    ? <i className="nf-swarm-tab-dot" aria-label="协同运行中" />
                    : tabIcon(t.type)
                  }
                  <span>{t.title || (t.type === 'swarm' ? '协同看板' : '网页')}</span>
                </button>
                <button
                  type="button"
                  className="nf-prd-tab-x"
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
            className="nf-prd-add"
            title="添加浏览器或协同看板标签"
            aria-label="添加标签"
            onClick={openAddMenu}
          >
            <Plus size={14} />
          </button>
        </div>

        <div className="nf-prd-tools">
          <button
            type="button"
            className="nf-icon-btn"
            title={expanded ? '恢复三栏分屏' : '展开全屏'}
            aria-label={expanded ? '恢复三栏分屏' : '展开全屏'}
            onClick={onToggleExpand}
          >
            {expanded ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
          </button>
          <button
            type="button"
            className="nf-icon-btn"
            title="收起右侧面板"
            aria-label="收起右侧面板"
            onClick={onClosePanel}
          >
            <X size={15} />
          </button>
        </div>
      </header>

      <div className="nf-prd-body">
        {webTabs.length > 0 && (
          <div className="nf-prd-layer" hidden={activeType !== 'web'}>
            <WebComp
              tabs={webTabs.map(t => ({ id: t.key, url: t.url || 'https://www.bing.com', title: t.title, loading: t.loading }))}
              activeTabId={activeType === 'web' ? activeTab?.key || webTabs[0].key : webTabs[0].key}
              onUpdateTab={(id: string, patch: any) => onUpdateTab(id, patch)}
            />
          </div>
        )}

        {activeType === 'swarm' && (
          <div className="nf-prd-layer">
            <SwarmDockPane
              spaceId={activePartnerSpaceId}
              sessionId={activePartnerSessionId}
              partnerName={activePartnerName}
            />
          </div>
        )}

        {activeType === 'artifact' && artifactTabs.length > 0 && (
          <div className="nf-prd-layer">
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
      </div>
    </div>
  )
}
