import React, { useState } from 'react'
import * as Popover from '@radix-ui/react-popover'
import {
  Inbox, Compass, ListTree, FileText, PackageOpen, Pin, RotateCcw
} from 'lucide-react'
import { desk as d } from '../services/desk.js'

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
  icon: React.ComponentType<{ size?: number; style?: React.CSSProperties }>
  lockedPin?: boolean
}

const RIGHT_TOOL_SCHEMA = 1
const DEFAULT_PINNED_RIGHT: RightInspectorTab[] = ['inbox', 'browser']

const ALL_RIGHT_TOOLS: RightToolSpec[] = [
  { id: 'inbox', label: '收件箱', title: '收件箱（事项 / 消息）', icon: Inbox, lockedPin: true },
  { id: 'browser', label: '浏览器', title: '内置浏览器与产物预览', icon: Compass },
  { id: 'timeline', label: '时间线', title: '多伙伴协同任务树与动态', icon: ListTree },
  { id: 'files', label: '文件', title: '当前会话工作目录与临时文件', icon: FileText },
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
  const [toolboxOpen, setToolboxOpen] = useState(false)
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
    if (id === 'browser' && browserTabCount > 0) {
      return <span className="nf-rail-badge">{browserTabCount}</span>
    }
    if (id === 'timeline' && timelineRunning) {
      return <i className="nf-rail-dot is-point" aria-label="协同运行中" />
    }
    if (id === 'timeline' && timelineTaskCount > 0) {
      return <span className="nf-rail-badge is-subtle">{timelineTaskCount}</span>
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
              <Icon size={18} />
              {badgeFor(tool.id)}
            </button>
          )
        })}

        <Popover.Root open={toolboxOpen} onOpenChange={setToolboxOpen}>
          <Popover.Trigger asChild>
            <button
              type="button"
              className={'nf-rail-btn' + (toolboxOpen || isUnpinnedActive ? ' active' : '')}
              title="工具箱（打开或钉选时间线、文件、浏览器）"
              aria-label="工具箱"
            >
              <PackageOpen size={18} />
              {!pinnedIds.includes('timeline') && timelineRunning && (
                <i className="nf-rail-dot is-point" aria-label="协同运行中" />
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
                      <Icon size={15} style={{ color: isActive ? 'var(--point)' : 'var(--muted)' }} />
                      <span>{tool.label}</span>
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
                      <Pin size={13} />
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
