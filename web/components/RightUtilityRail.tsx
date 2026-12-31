import React, { useState, useSyncExternalStore } from 'react'
import * as Popover from '@radix-ui/react-popover'
import { RotateCcw } from 'lucide-react'
import {
  UtilInboxIcon, UtilBrowserIcon, UtilTasksIcon, UtilFilesIcon, UtilToolboxIcon, PinIcon,
  type SemanticIconProps,
} from './ui/icons.tsx'
import { desk as d } from '../services/desk.js'
import {
  subscribe as subscribeNoe,
  readVersion as readNoeVersion,
  getPartnerTasks,
  getRunningPartnerTasksCount,
} from '../noe-store.ts'

const useNoeHub = () => useSyncExternalStore(subscribeNoe, readNoeVersion)

export type RightInspectorTab = 'inbox' | 'browser' | 'timeline' | 'files'

export interface RightUtilityRailProps {
  open: boolean
  activeTab: RightInspectorTab
  inboxActionableCount: number
  browserTabCount: number
  timelineTaskCount?: number
  timelineRunning?: boolean
  onSelectTab: (tab: RightInspectorTab) => void
}

interface RightToolSpec {
  id: RightInspectorTab
  label: string
  title: string
  icon: React.ComponentType<SemanticIconProps>
  lockedPin?: boolean
}

const RIGHT_TOOL_SCHEMA = 1
const DEFAULT_PINNED_RIGHT: RightInspectorTab[] = ['inbox', 'browser']

const ALL_RIGHT_TOOLS: RightToolSpec[] = [
  { id: 'inbox', label: '收件箱', title: '收件箱（事项 / 消息）', icon: UtilInboxIcon, lockedPin: true },
  { id: 'browser', label: '浏览器', title: '内置浏览器与产物预览', icon: UtilBrowserIcon },
  { id: 'timeline', label: '后台任务', title: '跨引擎后台任务与实时进度', icon: UtilTasksIcon },
  { id: 'files', label: '文件', title: '当前会话工作目录与临时文件', icon: UtilFilesIcon },
]

// Toolbox popover order mirrors Mira Screenshot 1 (tools users toggle/pin most)
const TOOLBOX_MENU_ORDER: RightInspectorTab[] = ['timeline', 'files', 'browser']

export function RightUtilityRail({
  open,
  activeTab,
  inboxActionableCount,
  browserTabCount,
  timelineTaskCount = 0,
  timelineRunning = false,
  onSelectTab,
}: RightUtilityRailProps) {
  useNoeHub()
  const [toolboxOpen, setToolboxOpen] = useState(false)
  const runningPartnerCount = getRunningPartnerTasksCount()
  const totalPartnerCount = getPartnerTasks().length
  const effectiveRunning = timelineRunning || runningPartnerCount > 0
  const effectiveTaskCount = Math.max(timelineTaskCount, runningPartnerCount, totalPartnerCount)
  const [pinnedIds, setPinnedIds] = useState<RightInspectorTab[]>(() => {
    const saved = (d.layout as any)?.pinnedRightToolIds
    const schema = Number((d.layout as any)?.pinnedRightToolSchema || 0)
    if (schema >= RIGHT_TOOL_SCHEMA && Array.isArray(saved) && saved.length > 0) {
      const valid = saved.filter((id: any) => ALL_RIGHT_TOOLS.some(t => t.id === id)) as RightInspectorTab[]
      if (!valid.includes('inbox')) valid.unshift('inbox')
      return valid
    }
    return DEFAULT_PINNED_RIGHT
  })

  const savePinned = (next: RightInspectorTab[]) => {
    const normalized: RightInspectorTab[] = next.includes('inbox') ? next : ['inbox', ...next]
    setPinnedIds(normalized)
    try {
      (d as any).remember?.({ pinnedRightToolIds: normalized, pinnedRightToolSchema: RIGHT_TOOL_SCHEMA })
    } catch {}
  }

  const togglePin = (id: RightInspectorTab) => {
    if (id === 'inbox') return
    const next = pinnedIds.includes(id)
      ? pinnedIds.filter(x => x !== id)
      : [...pinnedIds, id]
    savePinned(next)
  }

  const pinnedTools = ALL_RIGHT_TOOLS.filter(t => pinnedIds.includes(t.id))
  const isUnpinnedActive = open && !pinnedIds.includes(activeTab)

  const badgeFor = (id: RightInspectorTab) => {
    if (id === 'inbox' && inboxActionableCount > 0) {
      return <span className="nf-rail-badge">{inboxActionableCount > 99 ? '99+' : inboxActionableCount}</span>
    }
    if (id === 'timeline' && runningPartnerCount > 0) {
      return (
        <span
          className="nf-rail-badge"
          style={{ background: '#16a34a', color: '#fff' }}
          aria-label={`${runningPartnerCount} 个后台任务运行中`}
        >
          {runningPartnerCount > 99 ? '99+' : runningPartnerCount}
        </span>
      )
    }
    if (id === 'timeline' && effectiveRunning) {
      return <i className="nf-rail-dot is-point" aria-label="后台任务运行中" />
    }
    if (id === 'timeline' && effectiveTaskCount > 0) {
      return <span className="nf-rail-badge is-subtle">{effectiveTaskCount > 99 ? '99+' : effectiveTaskCount}</span>
    }
    return null
  }

  return (
    <aside className="nf-right-rail" aria-label="右侧工具窄轨">
      <div className="nf-rail-group">
        {pinnedTools.map(tool => {
          const Icon = tool.icon
          const isActive = open && activeTab === tool.id
          return (
            <button
              key={tool.id}
              type="button"
              className={'nf-rail-btn' + (isActive ? ' active' : '')}
              title={isActive ? `收起${tool.label}` : `打开${tool.title}`}
              aria-label={tool.label}
              aria-pressed={isActive}
              onClick={() => onSelectTab(tool.id)}
            >
              <Icon size={19} active={isActive} />
              {badgeFor(tool.id)}
            </button>
          )
        })}

        <Popover.Root open={toolboxOpen} onOpenChange={setToolboxOpen}>
          <Popover.Trigger asChild>
            <button
              type="button"
              className={'nf-rail-btn' + (toolboxOpen || isUnpinnedActive ? ' active' : '')}
              title="工具箱（打开或钉选后台任务、文件、浏览器）"
              aria-label="工具箱"
            >
              <UtilToolboxIcon size={19} active={toolboxOpen || isUnpinnedActive} />
              {!pinnedIds.includes('timeline') && runningPartnerCount > 0 && (
                <span
                  className="nf-rail-badge"
                  style={{ background: '#16a34a', color: '#fff' }}
                  aria-label={`${runningPartnerCount} 个后台任务运行中`}
                >
                  {runningPartnerCount > 99 ? '99+' : runningPartnerCount}
                </span>
              )}
              {!pinnedIds.includes('timeline') && runningPartnerCount === 0 && effectiveRunning && (
                <i className="nf-rail-dot is-point" aria-label="后台任务运行中" />
              )}
            </button>
          </Popover.Trigger>
          <Popover.Portal>
            <Popover.Content side="left" align="start" sideOffset={8} className="nf-rail-more-pop nf-toolbox-pop">
              {TOOLBOX_MENU_ORDER.map(id => {
                const tool = ALL_RIGHT_TOOLS.find(t => t.id === id)!
                const Icon = tool.icon
                const isPinned = pinnedIds.includes(id)
                const isActive = open && activeTab === id
                return (
                  <div key={id} className={'nf-rail-more-row nf-toolbox-row' + (isActive ? ' is-active' : '')}>
                    <button
                      type="button"
                      className="nf-rail-more-main"
                      onClick={() => {
                        setToolboxOpen(false)
                        onSelectTab(id)
                      }}
                    >
                      <Icon size={16} active={isActive} style={{ color: isActive ? 'var(--point)' : 'var(--muted)' }} />
                      <span>{tool.label}</span>
                      {id === 'timeline' && effectiveRunning && (
                        <span
                          style={{
                            marginLeft: 'auto',
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: 4,
                            fontSize: 11,
                            color: '#15803d',
                            fontWeight: 500,
                          }}
                        >
                          <i className="nf-swarm-live-dot" aria-hidden="true" />
                          {runningPartnerCount > 0 ? runningPartnerCount : ''}
                        </span>
                      )}
                    </button>
                    <button
                      type="button"
                      className={'nf-rail-pin-btn nf-toolbox-pin' + (isPinned ? ' pinned' : '')}
                      title={isPinned ? '从右侧栏取消钉选' : '钉选到右侧栏'}
                      aria-label={isPinned ? `取消钉选${tool.label}` : `钉选${tool.label}`}
                      onClick={e => {
                        e.stopPropagation()
                        togglePin(id)
                      }}
                    >
                      <PinIcon size={13.5} active={isPinned} />
                    </button>
                  </div>
                )
              })}
              <div className="nf-rail-more-sep" />
              <div className="nf-rail-more-row">
                <button
                  type="button"
                  className="nf-rail-more-main"
                  style={{ color: 'var(--muted)' }}
                  onClick={() => {
                    savePinned(DEFAULT_PINNED_RIGHT)
                    setToolboxOpen(false)
                  }}
                >
                  <RotateCcw size={14} />
                  <span>恢复默认</span>
                </button>
              </div>
            </Popover.Content>
          </Popover.Portal>
        </Popover.Root>
      </div>
    </aside>
  )
}
