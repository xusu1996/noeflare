import React from 'react'
import { PanelLeft, Plus } from 'lucide-react'
import { IconSettings } from './AppIcon.jsx'
import { desk as d } from './services/desk.js'
import { noe } from './hearth.js'
import { BrandMark } from './BrandMark.jsx'
import { ErrorBoundary } from './Primitives.jsx'
import { getNavItems, getSidebarWidgets } from './workbench/registry.js'
import { useWorkbenchVersion } from './workbench/store.js'
import { getActiveAccount } from './OnboardingGate.jsx'
import { openMenu, run, toast } from './ui.js'
import { fmtShortcut } from './platform.js'

const visibleWorks = () => d.gallery().filter(x => x.status !== 'trash')

function shortRelTime(ms) {
  if (!ms) return ''
  const sec = Math.max(0, Math.floor((Date.now() - ms) / 1000))
  if (sec < 60) return '刚刚'
  const min = Math.floor(sec / 60)
  if (min < 60) return `${min}分`
  const hr = Math.floor(min / 60)
  if (hr < 24) return `${hr}小时`
  const day = Math.floor(hr / 24)
  if (day < 30) return `${day}天`
  return `${Math.floor(day / 30)}月`
}

export function Sidebar({
  mode,
  onSetMode,
  sidebarOpen,
  onToggleSidebar,
  onOpenSettings,
  onNewWork,
  activePartnerId = 'noe',
  onOpenPartner,
  activeWorkId = '',
  activeBoundSessionId = null,
  sessionSheetOpen = false,
  onOpenWork,
  onOpenWorkSession,
  onOpenWorksGallery,
  onNewWorkInSpace,
  onOpenNewCreation,
  onCompleteWork,
  onPreviewWork,
  onCheckoutRevision,
  onOpenDerive,
  onDeleteChildPage,
  onPromoteChildPage,
  pinnedKeys,
  onTogglePin,
}) {
  useWorkbenchVersion()
  const navItems = getNavItems()
  const primaryAction = navItems.find(item => item.id === 'new-work') || null
  const secondaryItems = navItems.filter(item => item.id !== 'new-work')
  const PrimaryIcon = primaryAction?.icon
  const widgets = getSidebarWidgets()

  const counts = {
    articles: visibleWorks().length,
    corpus: d.corpus.length,
    automations: (noe.automations || []).filter(a => a.enabled).length,
  }

  const partners = (noe.partners && noe.partners.length)
    ? noe.partners
    : [{
        id: 'noe',
        spaceId: 'partner:noe',
        name: 'Noe',
        role: '创作伙伴',
        avatar: 'core',
        activeSessionId: '',
        lastPreview: '随时聊聊选题、语料或安排自动化巡检',
        updatedAt: 0,
      }]

  const activeAccount = getActiveAccount(d.prefs)
  const appInfo = d.appInfo || { displayName: 'noeflaretest', brandLabel: 'noeflaretest', badge: '' }
  const userName = activeAccount?.displayName || d.prefs.displayName || '本地用户'
  const userSub = activeAccount?.handle || appInfo.displayName
  const avatarBg = activeAccount?.avatarColor || d.prefs.avatarColor || ''

  return (
    <>
      <div className="nf-side-top">
        <button
          type="button"
          className="nf-side-brand"
          title="回到伙伴 Noe"
          onClick={() => onOpenPartner?.('noe')}
        >
          <BrandMark size={19} variant={d.prefs.icon || 'core'} />
          <span>{appInfo.brandLabel}</span>
          {appInfo.badge && <em className="nf-test-badge">{appInfo.badge}</em>}
        </button>
        <button type="button" className="nf-icon-btn" title={`收起侧边栏 (${fmtShortcut('⌘\\')})`} onClick={onToggleSidebar}>
          <PanelLeft size={16} />
        </button>
      </div>

      {primaryAction && (
        <div className="nf-new-chat-wrap">
          <button
            type="button"
            className="nf-new-chat-btn"
            onClick={() => onNewWork?.()}
          >
            {PrimaryIcon ? <PrimaryIcon size={16} /> : <Plus size={16} />}
            <span>{primaryAction.label}</span>
            {primaryAction.shortcut && <span className="nf-nav-kbd">{primaryAction.shortcut}</span>}
          </button>
        </div>
      )}

      <nav className="nf-side-nav" aria-label="主导航">
        {secondaryItems.map(item => {
          const Icon = item.icon
          const active = item.matchModes ? item.matchModes.includes(mode) : false
          const count = item.countKey ? counts[item.countKey] : undefined
          return (
            <button
              key={item.id}
              type="button"
              className={'nf-nav-item' + (active ? ' active' : '')}
              onClick={() => {
                if (item.action === 'new-work') onNewWork?.()
                else if (item.mode) onSetMode(item.mode)
              }}
            >
              {Icon && <Icon size={16} />}
              <span>{item.label}</span>
              {item.shortcut && <span className="nf-nav-kbd">{item.shortcut}</span>}
              {count !== undefined && count > 0 && <span className="nf-nav-count">{count}</span>}
            </button>
          )
        })}
      </nav>

      {/* Cindy-style Partners Section */}
      <div className="nf-partners-sec" aria-label="伙伴">
        <div className="nf-partners-head">
          <span>伙伴</span>
        </div>
        <div className="nf-partners-list">
          {partners.map(p => {
            const active = mode === 'partner' && activePartnerId === p.id
            return (
              <button
                key={p.id}
                type="button"
                className={'nf-partner-row' + (active ? ' active' : '')}
                onClick={() => onOpenPartner?.(p.id)}
                onContextMenu={e => {
                  e.preventDefault()
                  openMenu(e.currentTarget, [
                    {
                      label: `与 ${p.name} 开启新话题`,
                      icon: 'plus',
                      onClick: () => run(async () => {
                        await noe.newPartnerTopic?.(p.id)
                        onOpenPartner?.(p.id)
                        toast(`已与 ${p.name} 开启新话题`)
                      }),
                    },
                  ], true)
                }}
              >
                <span className="nf-partner-avatar">
                  <BrandMark size={20} variant={p.avatar || 'core'} interactive={false} />
                </span>
                <span className="nf-partner-meta">
                  <span className="nf-partner-top">
                    <strong>{p.name}</strong>
                    {p.updatedAt > 0 && <time>{shortRelTime(p.updatedAt)}</time>}
                  </span>
                  <small>{p.lastPreview || '随时聊聊选题、语料或安排自动化巡检'}</small>
                </span>
              </button>
            )
          })}
        </div>
      </div>

      {/* Creation Spaces Column (Works -> Bound Derivative Sessions) */}
      {widgets.map(w => {
        const Widget = w.component
        return (
          <ErrorBoundary key={w.id} name={w.id}>
            <Widget
              mode={mode}
              sidebarOpen={sidebarOpen}
              onToggleSidebar={onToggleSidebar}
              spaceGalleryCount={counts.articles}
              activeWorkId={activeWorkId}
              activeBoundSessionId={activeBoundSessionId}
              sessionSheetOpen={sessionSheetOpen}
              onOpenWork={onOpenWork}
              onOpenWorkSession={onOpenWorkSession}
              onOpenWorksGallery={onOpenWorksGallery}
              onNewWorkInSpace={onNewWorkInSpace}
              onOpenNewCreation={onOpenNewCreation}
              onCompleteWork={onCompleteWork}
              onPreviewWork={onPreviewWork}
              onCheckoutRevision={onCheckoutRevision}
              onOpenDerive={onOpenDerive}
              onDeleteChildPage={onDeleteChildPage}
              onPromoteChildPage={onPromoteChildPage}
              pinnedKeys={pinnedKeys}
              onTogglePin={onTogglePin}
            />
          </ErrorBoundary>
        )
      })}

      <div className="nf-side-foot">
        <button type="button" className="nf-user-card" onClick={() => onOpenSettings('general')} title={`打开设置 (${fmtShortcut('⌘,')})`}>
          <span
            className="nf-avatar"
            style={avatarBg ? { background: avatarBg, color: '#ffffff', borderColor: 'transparent' } : undefined}
          >
            {userName.slice(0, 1)}
          </span>
          <span className="nf-user-info">
            <strong>{userName}</strong>
            <small>{userSub}</small>
          </span>
          <IconSettings size={15} className="nf-user-gear" />
        </button>
      </div>
    </>
  )
}
