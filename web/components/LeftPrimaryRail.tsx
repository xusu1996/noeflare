import React, { useEffect, useState } from 'react'
import * as Popover from '@radix-ui/react-popover'
import {
  RotateCcw, Download
} from 'lucide-react'
import {
  NavChatIcon, NavStudioIcon, NavMemoryIcon, NavDataIcon, NavPartnersIcon,
  NavExtensionsIcon, NavAutomationIcon, NavMoreIcon, PinIcon,
  type SemanticIconProps,
} from './ui/icons.tsx'
import { desk as d } from '../services/desk.js'
import { noe } from '../hearth.js'
import { getActiveAccount } from '../OnboardingGate.jsx'
import { UpdateModal } from './UpdateModal.tsx'
import { useWorkbenchVersion } from '../workbench/store.js'
import { resolveDeskStage } from '../workbench/studio-desk.js'

export interface LeftPrimaryRailProps {
  mode: string
  sidebarOpen: boolean
  onSelectMode: (mode: string) => void
  onToggleSidebar: () => void
  onOpenSettings: (tab?: string) => void
  onOpenReleaseNotes?: () => void
}

const RAIL_SCHEMA_VERSION = 4
const DEFAULT_PINNED = ['partner', 'work', 'memory', 'data', 'roster', 'extensions']

type RailGroupId = 'workspace' | 'assets' | 'system'

interface RailModuleSpec {
  id: string
  label: string
  group: RailGroupId
  icon: React.ComponentType<SemanticIconProps>
}

const ALL_MODULES: RailModuleSpec[] = [
  // Group 1: Dynamic Workspaces (Dialogue <-> Creation Studio)
  { id: 'partner', label: '对话', group: 'workspace', icon: NavChatIcon },
  { id: 'work', label: '创作台', group: 'workspace', icon: NavStudioIcon },
  // Group 2: Static Asset Vaults (Unified Memory Stream -> Channel Data)
  { id: 'memory', label: '记忆流', group: 'assets', icon: NavMemoryIcon },
  { id: 'data', label: '数据', group: 'assets', icon: NavDataIcon },
  // Group 3: Team & Capability Infrastructure
  { id: 'roster', label: '伙伴', group: 'system', icon: NavPartnersIcon },
  { id: 'extensions', label: '能力', group: 'system', icon: NavExtensionsIcon },
  { id: 'automation', label: '自动化', group: 'system', icon: NavAutomationIcon },
]

function migrateRailPins(saved: string[]): string[] {
  const validIds = new Set(ALL_MODULES.map(m => m.id))
  const assetIds = new Set(ALL_MODULES.filter(m => m.group === 'assets').map(m => m.id))
  const next: string[] = []
  for (const raw of saved) {
    const rawId = String(raw || '')
    const mappedId = (rawId === 'corpus' || rawId === 'works') ? 'memory' : rawId
    if (!validIds.has(mappedId) || next.includes(mappedId)) continue
    next.push(mappedId)
  }
  if (!next.includes('partner')) next.unshift('partner')
  if (!next.includes('work')) {
    const pIdx = next.indexOf('partner')
    next.splice(pIdx + 1, 0, 'work')
  }
  if (!next.includes('memory')) {
    const dataIdx = next.indexOf('data')
    if (dataIdx >= 0) {
      next.splice(dataIdx, 0, 'memory')
    } else {
      const workIdx = next.indexOf('work')
      next.splice((workIdx >= 0 ? workIdx : 1) + 1, 0, 'memory')
    }
  }
  if (!next.includes('data')) {
    const memIdx = next.indexOf('memory')
    if (memIdx >= 0) {
      next.splice(memIdx + 1, 0, 'data')
    } else {
      let lastAssetIdx = -1
      for (let i = 0; i < next.length; i++) {
        if (assetIds.has(next[i])) lastAssetIdx = i
      }
      if (lastAssetIdx >= 0) {
        next.splice(lastAssetIdx + 1, 0, 'data')
      } else {
        const workIdx = next.indexOf('work')
        next.splice((workIdx >= 0 ? workIdx : 1) + 1, 0, 'data')
      }
    }
  }
  return next
}

const GROUP_ORDER: RailGroupId[] = ['workspace', 'assets', 'system']

const SIDEBAR_MODULE_LABELS: Record<string, string> = {
  partner: '对话栏',
  work: '案头栏',
  memory: '记忆栏',
  data: '数据栏',
  roster: '伙伴栏',
  extensions: '能力栏',
}

export function LeftPrimaryRail({
  mode,
  sidebarOpen,
  onSelectMode,
  onToggleSidebar,
  onOpenSettings,
}: LeftPrimaryRailProps) {
  useWorkbenchVersion()
  const [updateModalOpen, setUpdateModalOpen] = useState(false)
  const [moreOpen, setMoreOpen] = useState(false)
  const [memoryPulsing, setMemoryPulsing] = useState(false)
  const [pinnedIds, setPinnedIds] = useState<string[]>(() => {
    const saved = (d.layout as any)?.pinnedRailIds
    const schema = Number((d.layout as any)?.pinnedRailSchema || 0)
    if (schema >= RAIL_SCHEMA_VERSION && Array.isArray(saved) && saved.length > 0) {
      return saved
    }
    if (schema < RAIL_SCHEMA_VERSION && Array.isArray(saved) && saved.length > 0) {
      return migrateRailPins(saved)
    }
    return DEFAULT_PINNED
  })

  useEffect(() => {
    const saved = (d.layout as any)?.pinnedRailIds
    const schema = Number((d.layout as any)?.pinnedRailSchema || 0)
    if (schema < RAIL_SCHEMA_VERSION) {
      const migrated = Array.isArray(saved) && saved.length > 0
        ? migrateRailPins(saved)
        : DEFAULT_PINNED
      setPinnedIds(migrated)
      try {
        (d as any).remember?.({ pinnedRailIds: migrated, pinnedRailSchema: RAIL_SCHEMA_VERSION })
      } catch {}
    }
  }, [])

  useEffect(() => {
    let timer = 0
    const onWorkCompleted = () => {
      setMemoryPulsing(true)
      window.clearTimeout(timer)
      timer = window.setTimeout(() => setMemoryPulsing(false), 1200)
    }
    window.addEventListener('work-completed', onWorkCompleted)
    return () => {
      window.removeEventListener('work-completed', onWorkCompleted)
      window.clearTimeout(timer)
    }
  }, [])

  const activeAccount = getActiveAccount(d.prefs)
  const userName = activeAccount?.displayName || d.prefs.displayName || '本地用户'
  const avatarBg = activeAccount?.avatarColor || (d.prefs as any)?.avatarColor || ''
  const updateState = d.updateState
  const hasNewUpdate = updateState?.status === 'available' && !!updateState?.latestVersion
  const enabledAutomations = (noe.automations || []).filter((a: any) => a.enabled).length
  const actionableCount = noe.inbox?.counts?.totalActionable || 0

  const wbTasks: any[] = Array.isArray(noe.workbenchTasks) ? noe.workbenchTasks : []
  const rootWbTasks = wbTasks.filter(w => !w?.parent)
  const activeDeskCount = rootWbTasks.filter(w => resolveDeskStage(w) !== 'later').length
  const hasPendingWorkProposal = wbTasks.some(w => !!w?.hasPendingProposal)

  const savePinned = (next: string[]) => {
    setPinnedIds(next)
    try { (d as any).remember?.({ pinnedRailIds: next, pinnedRailSchema: RAIL_SCHEMA_VERSION }) } catch {}
  }

  const togglePin = (id: string) => {
    if (id === 'partner' || id === 'work') return // Always keep Dialogue & Creation Studio pinned
    const next = pinnedIds.includes(id)
      ? pinnedIds.filter(x => x !== id)
      : [...pinnedIds, id]
    savePinned(next)
  }

  const handleModuleClick = (id: string) => {
    setMoreOpen(false)
    if (mode === id && id in SIDEBAR_MODULE_LABELS) {
      onToggleSidebar()
      return
    }
    onSelectMode(id)
  }

  const pinnedGroups = GROUP_ORDER
    .map(g => ({
      group: g,
      items: ALL_MODULES.filter(m => m.group === g && pinnedIds.includes(m.id)),
    }))
    .filter(sec => sec.items.length > 0)

  return (
    <nav className="nf-left-rail" aria-label="一级空间导航">
      <div className="nf-rail-group">
        {pinnedGroups.map((sec, idx) => (
          <React.Fragment key={sec.group}>
            {idx > 0 && <div className="nf-rail-sep" role="separator" aria-hidden="true" />}
            {sec.items.map(mod => {
              const Icon = mod.icon
              const isActive = mode === mod.id
              const sidebarLabel = SIDEBAR_MODULE_LABELS[mod.id]
              const toggleTitle = (isActive && sidebarLabel)
                ? (sidebarOpen ? `收起${sidebarLabel}` : `展开${sidebarLabel}`)
                : mod.label
              return (
                <button
                  key={mod.id}
                  type="button"
                  className={
                    'nf-rail-btn'
                    + (isActive ? ' active' : '')
                    + (mod.id === 'memory' && memoryPulsing ? ' is-pulse' : '')
                  }
                  title={toggleTitle}
                  aria-label={mod.label}
                  onClick={() => handleModuleClick(mod.id)}
                >
                  <Icon size={20} active={isActive} />
                  {mod.id === 'work' && hasPendingWorkProposal && (
                    <i className="nf-rail-dot is-point" aria-label="有待审改稿建议" />
                  )}
                  {mod.id === 'work' && !hasPendingWorkProposal && activeDeskCount > 0 && (
                    <span className="nf-rail-badge is-subtle">{activeDeskCount > 99 ? '99+' : activeDeskCount}</span>
                  )}
                  {mod.id === 'automation' && enabledAutomations > 0 && (
                    <i className="nf-rail-dot" aria-hidden="true" />
                  )}
                </button>
              )
            })}
          </React.Fragment>
        ))}

        <Popover.Root open={moreOpen} onOpenChange={setMoreOpen}>
          <Popover.Trigger asChild>
            <button
              type="button"
              className={'nf-rail-btn' + (moreOpen || (!pinnedIds.includes(mode) && ALL_MODULES.some(m => m.id === mode)) ? ' active' : '')}
              title="更多功能与钉选管理"
              aria-label="更多功能"
            >
              <NavMoreIcon size={20} active={moreOpen || (!pinnedIds.includes(mode) && ALL_MODULES.some(m => m.id === mode))} />
            </button>
          </Popover.Trigger>
          <Popover.Portal>
            <Popover.Content side="right" align="start" sideOffset={8} className="nf-rail-more-pop">
              {ALL_MODULES.map(mod => {
                const Icon = mod.icon
                const isPinned = pinnedIds.includes(mod.id)
                const isCoreLocked = mod.id === 'partner' || mod.id === 'work'
                return (
                  <div key={mod.id} className="nf-rail-more-row">
                    <button
                      type="button"
                      className="nf-rail-more-main"
                      onClick={() => handleModuleClick(mod.id)}
                    >
                      <Icon size={16} active={mode === mod.id} style={{ color: mode === mod.id ? 'var(--point)' : 'var(--muted)' }} />
                      <span>{mod.label}</span>
                    </button>
                    {!isCoreLocked && (
                      <button
                        type="button"
                        className={'nf-rail-pin-btn' + (isPinned ? ' pinned' : '')}
                        title={isPinned ? '从侧边栏取消固定' : '固定到侧边栏'}
                        onClick={() => togglePin(mod.id)}
                      >
                        <PinIcon size={13.5} active={isPinned} />
                      </button>
                    )}
                  </div>
                )
              })}
              <div className="nf-rail-more-sep" />
              <div className="nf-rail-more-row">
                <button
                  type="button"
                  className="nf-rail-more-main"
                  style={{ color: 'var(--muted)' }}
                  onClick={() => savePinned(DEFAULT_PINNED)}
                >
                  <RotateCcw size={14} />
                  <span>恢复默认</span>
                </button>
              </div>
            </Popover.Content>
          </Popover.Portal>
        </Popover.Root>
      </div>

      <div className="nf-rail-spacer" />

      <div className="nf-rail-group">
        {hasNewUpdate && (() => {
          const isReady = !!(updateState.readyToInstall || updateState.downloadedPath)
          const isDownloading = !!updateState.downloading
          const isStaging = !!updateState.staging
          const badgeLabel = isDownloading
            ? `${Math.min(99, Math.max(0, Math.round(updateState.progress || 0)))}%`
            : isStaging
              ? '安装中'
              : updateState.readyToInstall
                ? '重启'
                : updateState.downloadedPath
                  ? '安装'
                  : '新版本'
          const tooltipText = isDownloading
            ? `正在下载新版本 ${updateState.latestVersion}（${updateState.progress || 0}%）`
            : isReady
              ? `新版本 ${updateState.latestVersion} 已就绪，点击安装或重启`
              : `发现新版本 ${updateState.latestVersion}，点击查看更新`
          return (
            <button
              type="button"
              className={
                'nf-rail-update-btn'
                + (isDownloading ? ' is-downloading' : '')
                + (isReady ? ' is-ready' : '')
              }
              title={tooltipText}
              aria-label={tooltipText}
              onClick={() => setUpdateModalOpen(true)}
            >
              <Download size={14} />
              <span>{badgeLabel}</span>
            </button>
          )
        })()}

        <button
          type="button"
          className="nf-rail-avatar-btn"
          style={avatarBg ? { background: avatarBg } : undefined}
          title={`${userName} · 系统设置 (⌘,)`}
          aria-label={`${userName} 系统设置`}
          onClick={() => onOpenSettings('general')}
        >
          {userName.slice(0, 1)}
        </button>
      </div>

      <UpdateModal
        open={updateModalOpen}
        onOpenChange={setUpdateModalOpen}
        state={updateState}
      />
    </nav>
  )
}
