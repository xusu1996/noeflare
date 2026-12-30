import React, { useCallback, useEffect, useState } from 'react'
import {
  BookOpen, Globe, MessageCircle, PanelLeft, Plug, Plus, RefreshCw, Search, Wrench
} from 'lucide-react'
import { noe } from '../hearth.js'
import { toast } from '../ui.js'
import { AnimatedColumn } from '../motion.js'
import { SecondarySidebarShell } from './SecondarySidebarShell.tsx'
import { useWorkbenchVersion } from '../workbench/store.js'
import { ConnectorsPanel } from '../extensions/ConnectorsPanel.jsx'
import { SkillsListPanel } from '../extensions/SkillsListPanel.jsx'
import { ToolsRuntimePanel } from '../extensions/ToolsRuntimePanel.jsx'
import { ImBotsPanel } from '../extensions/ImBotsPanel.jsx'
import { PublishPluginPanel } from '../extensions/PublishPluginPanel.jsx'

export type ExtensionsCategory = 'connectors' | 'skills' | 'tools' | 'im' | 'publish'

export interface ExtensionsWorkspaceViewProps {
  sidebarOpen: boolean
  sidebarWidth?: number
  onToggleSidebar: () => void
  initialTarget?: string
}

const CATEGORIES: Array<{ id: ExtensionsCategory; label: string; sub: string; Icon: any }> = [
  { id: 'connectors', label: '连接器', sub: '外部服务与 MCP 接入', Icon: Plug },
  { id: 'skills', label: '技能库', sub: '可复用 SKILL.md 方法论', Icon: BookOpen },
  { id: 'tools', label: '工具与权限', sub: '内置能力、审批与并发', Icon: Wrench },
  { id: 'im', label: 'IM 机器人', sub: '微信 / 飞书 / 企微入口', Icon: MessageCircle },
  { id: 'publish', label: '多平台分发', sub: '8 大内容平台草稿适配', Icon: Globe },
]

function normalizeCategory(raw?: string): ExtensionsCategory {
  if (!raw) return 'connectors'
  if (raw === 'connectors' || raw === 'skills' || raw === 'tools' || raw === 'im' || raw === 'publish') return raw
  if (raw.startsWith('skill')) return 'skills'
  if (raw.startsWith('builtin')) return 'tools'
  if (raw.startsWith('im')) return 'im'
  if (raw === 'auto') return 'publish'
  return 'connectors'
}

export function ExtensionsWorkspaceView({
  sidebarOpen,
  sidebarWidth = 240,
  onToggleSidebar,
  initialTarget = '',
}: ExtensionsWorkspaceViewProps) {
  useWorkbenchVersion()

  const [category, setCategory] = useState<ExtensionsCategory>(() => normalizeCategory(initialTarget))
  const [query, setQuery] = useState('')
  const [loading, setLoading] = useState(false)
  const [refreshKey, setRefreshKey] = useState(0)
  const [newConnTrigger, setNewConnTrigger] = useState(0)
  const [newSkillTrigger, setNewSkillTrigger] = useState(0)

  const [mcpServers, setMcpServers] = useState<any[]>([])
  const [extInfo, setExtInfo] = useState<{ dir: string; items: any[] }>({ dir: '', items: [] })
  const [skills, setSkills] = useState<any[]>([])
  const [disabledSkills, setDisabledSkills] = useState<string[]>(() =>
    Array.isArray(noe.settings?.disabledSkills) ? noe.settings.disabledSkills : []
  )
  const [includeSharedSkills, setIncludeSharedSkills] = useState<boolean>(() =>
    Boolean(noe.settings?.includeSharedSkills)
  )
  const [imStatusRaw, setImStatusRaw] = useState<any>(null)

  useEffect(() => {
    if (initialTarget) setCategory(normalizeCategory(initialTarget))
  }, [initialTarget])

  const refreshAll = useCallback(async (showToast = false) => {
    if (!noe.connected) return
    setLoading(true)
    try {
      const [mcps, exts, sks, im, prov] = await Promise.all([
        noe.request('mcp.list').catch(() => []),
        noe.request('ext.list').catch(() => ({ dir: '', items: [] })),
        noe.request('skill.list', { spaceId: noe.space?.id }).catch(() => []),
        noe.request('im.status').catch(() => null),
        noe.request('llm.providers').catch(() => null),
      ])
      if (Array.isArray(mcps)) setMcpServers(mcps)
      if (exts && typeof exts === 'object') setExtInfo({ dir: exts.dir || '', items: Array.isArray(exts.items) ? exts.items : [] })
      if (Array.isArray(sks)) setSkills(sks)
      if (im) setImStatusRaw(im)
      if (prov?.settings) {
        setDisabledSkills(Array.isArray(prov.settings.disabledSkills) ? prov.settings.disabledSkills : [])
        setIncludeSharedSkills(Boolean(prov.settings.includeSharedSkills))
      }
      setRefreshKey(k => k + 1)
      if (showToast) toast('已刷新扩展与连接状态')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    refreshAll(false)
    const onExtChanged = (e: any) => {
      if (Array.isArray(e?.detail)) setMcpServers(e.detail)
      else refreshAll(false)
    }
    const onImUpdated = (e: any) => {
      if (e?.detail && typeof e.detail === 'object') setImStatusRaw(e.detail)
      else noe.request('im.status').then(setImStatusRaw).catch(() => {})
    }
    window.addEventListener('nf-ext-changed', onExtChanged)
    window.addEventListener('nf-im-updated', onImUpdated)
    return () => {
      window.removeEventListener('nf-ext-changed', onExtChanged)
      window.removeEventListener('nf-im-updated', onImUpdated)
    }
  }, [refreshAll])

  const toggleSkill = async (skill: any, enabled: boolean) => {
    const sid = skill.name || skill.id
    const nextSet = new Set(disabledSkills)
    if (enabled) nextSet.delete(sid)
    else nextSet.add(sid)
    const arr = [...nextSet]
    setDisabledSkills(arr)
    try {
      noe.settings = await noe.request('settings.update', { disabledSkills: arr })
      const sks = await noe.request('skill.list', { spaceId: noe.space?.id }).catch(() => null)
      if (Array.isArray(sks)) setSkills(sks)
      window.dispatchEvent(new Event('skills-changed'))
    } catch (e: any) {
      toast(e?.message || '更新技能开关失败')
    }
  }

  const toggleSharedSkills = async (enabled: boolean) => {
    setIncludeSharedSkills(enabled)
    try {
      noe.settings = await noe.request('settings.update', { includeSharedSkills: enabled })
      const sks = await noe.request('skill.list', { spaceId: noe.space?.id }).catch(() => null)
      if (Array.isArray(sks)) setSkills(sks)
      window.dispatchEvent(new Event('skills-changed'))
      toast(enabled ? '已加载本机共享技能目录' : '已关闭本机共享技能')
    } catch (e: any) {
      toast(e?.message || '保存失败')
    }
  }

  const connectedMcpCount = mcpServers.filter(s => s.status === 'connected').length
  const enabledSkillsCount = skills.filter(s => s.enabled !== false).length
  const activeCatMeta = CATEGORIES.find(c => c.id === category) || CATEGORIES[0]

  return (
    <div className="nf-hub-layout">
      <AnimatedColumn
        open={sidebarOpen}
        width={sidebarWidth}
        side="left"
        className="nf-hub-nav"
        ariaLabel="插件与能力分类"
        style={{ '--sidebar-w': `${sidebarWidth}px` } as React.CSSProperties}
      >
        <SecondarySidebarShell
          title="插件"
          onToggleCollapse={onToggleSidebar}
          collapseTitle="收起插件栏"
          search={{
            value: query,
            onChange: setQuery,
            placeholder: '搜索连接器、技能或工具…',
          }}
        >
        <div className="nf-hub-nav-list">
          {CATEGORIES.map(cat => {
            const Icon = cat.Icon
            const count = cat.id === 'connectors'
              ? connectedMcpCount
              : cat.id === 'skills'
                ? enabledSkillsCount
                : 0
            return (
              <button
                key={cat.id}
                type="button"
                className={'nf-hub-nav-item' + (category === cat.id ? ' active' : '')}
                onClick={() => setCategory(cat.id)}
              >
                <Icon size={16} />
                <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minWidth: 0 }}>
                  <span>{cat.label}</span>
                  <small style={{ fontSize: 11, color: 'var(--muted)', fontWeight: 400 }}>{cat.sub}</small>
                </div>
                {count > 0 && <span className="nf-ext-nav-count">{count}</span>}
              </button>
            )
          })}
        </div>
        </SecondarySidebarShell>
      </AnimatedColumn>

      <section className="nf-hub-sheet" aria-label={activeCatMeta.label}>
        <header className="nf-insp-header">
          <div className="nf-insp-header-left">
            {!sidebarOpen && (
              <button type="button" className="nf-icon-btn" title="展开插件栏" aria-label="展开插件栏" onClick={onToggleSidebar}>
                <PanelLeft size={16} />
              </button>
            )}
            <h2 className="nf-insp-title">{activeCatMeta.label}</h2>
          </div>

          <div className="nf-insp-header-right">
            <button
              type="button"
              className="nf-partner-pill-btn"
              disabled={loading}
              onClick={() => refreshAll(true)}
            >
              <RefreshCw size={13} className={loading ? 'nf-spin' : ''} />
              <span>刷新</span>
            </button>

            {category === 'connectors' && (
              <button
                type="button"
                className="nf-partner-pill-btn solid"
                onClick={() => setNewConnTrigger(v => v + 1)}
              >
                <Plus size={13.5} />
                <span>添加连接器</span>
              </button>
            )}

            {category === 'skills' && (
              <button
                type="button"
                className="nf-partner-pill-btn solid"
                onClick={() => setNewSkillTrigger(v => v + 1)}
              >
                <Plus size={13.5} />
                <span>新建技能</span>
              </button>
            )}
          </div>
        </header>

        <div className="nf-insp-scroll">
          {category === 'connectors' && (
            <ConnectorsPanel
              mcpServers={mcpServers}
              extInfo={extInfo}
              query={query}
              onMcpUpdated={(rows: any) => { if (Array.isArray(rows)) setMcpServers(rows) }}
              onExtUpdated={(res: any) => { if (res) setExtInfo({ dir: res.dir || '', items: Array.isArray(res.items) ? res.items : [] }) }}
              openNewTrigger={newConnTrigger}
            />
          )}

          {category === 'skills' && (
            <SkillsListPanel
              skills={skills}
              includeSharedSkills={includeSharedSkills}
              query={query}
              onToggleSharedSkills={toggleSharedSkills}
              onToggleSkill={toggleSkill}
              onRefresh={() => refreshAll(false)}
              openNewTrigger={newSkillTrigger}
            />
          )}

          {category === 'tools' && <ToolsRuntimePanel query={query} />}

          {category === 'im' && (
            <ImBotsPanel
              imStatusRaw={imStatusRaw}
              query={query}
              onRefresh={() => refreshAll(false)}
            />
          )}

          {category === 'publish' && (
            <PublishPluginPanel refreshKey={refreshKey} query={query} />
          )}
        </div>
      </section>
    </div>
  )
}
