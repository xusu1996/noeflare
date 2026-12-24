import React from 'react'
import { PanelLeft } from 'lucide-react'
import { IconSettings } from './AppIcon.jsx'
import { desk as d } from './main.js'
import { noe } from './hearth.js'
import { BrandMark } from './BrandMark.jsx'
import { ErrorBoundary } from './Primitives.jsx'
import { getNavItems, getSidebarWidgets } from './workbench/registry.js'
import { getActiveAccount } from './OnboardingGate.jsx'
import { fileManagerName, fmtShortcut } from './platform.js'

const visibleWorks = () => d.gallery().filter(x => x.status !== 'trash')

export function Sidebar({
  mode,
  onSetMode,
  sidebarOpen,
  onToggleSidebar,
  onOpenSettings,
  onGoHome,
  onNewSession,
  onOpenSession,
  onNewChatInSpace,
  pinnedKeys,
  onTogglePin
}) {
  const navItems = getNavItems()
  const primaryAction = navItems.find(item => item.id === 'new-chat') || null
  const secondaryItems = navItems.filter(item => item.id !== 'new-chat')
  const PrimaryIcon = primaryAction?.icon
  const widgets = getSidebarWidgets()
  const counts = {
    articles: visibleWorks().length,
    corpus: d.corpus.length,
  }
  const activeAccount = getActiveAccount(d.prefs)
  const userName = activeAccount?.displayName || d.prefs.displayName || '本地用户'
  const userSub = activeAccount?.handle || 'NoefLare 0.9.7'
  const avatarBg = activeAccount?.avatarColor || d.prefs.avatarColor || ''

  return (
    <>
      <div className="nf-side-top">
        <button
          type="button"
          className="nf-side-brand"
          title="返回新会话"
          onClick={onGoHome}
        >
          <BrandMark size={19} variant={d.prefs.icon || 'core'} />
          <span>NoefLare</span>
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
            onClick={() => {
              if (primaryAction.action === 'home') (onNewSession || onGoHome)()
              else if (primaryAction.mode) onSetMode(primaryAction.mode)
            }}
          >
            {PrimaryIcon && <PrimaryIcon size={16} />}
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
                if (item.action === 'home') onGoHome()
                else if (item.mode) onSetMode(item.mode)
              }}
            >
              {Icon && <Icon />}
              <span>{item.label}</span>
              {item.shortcut && <span className="nf-nav-kbd">{item.shortcut}</span>}
              {count !== undefined && <span className="nf-nav-count">{count}</span>}
            </button>
          )
        })}
      </nav>

      {widgets.map(w => {
        const Widget = w.component
        return (
          <ErrorBoundary key={w.id} name={w.id}>
            <Widget
              mode={mode}
              sidebarOpen={sidebarOpen}
              onToggleSidebar={onToggleSidebar}
              onGoHome={onGoHome}
              onOpenSession={onOpenSession}
              onNewChatInSpace={onNewChatInSpace}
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
