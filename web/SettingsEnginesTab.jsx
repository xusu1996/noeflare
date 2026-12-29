import React, { useEffect, useState } from 'react'
import { Cpu, RefreshCw, Terminal, Sparkles, Layers } from 'lucide-react'
import { noe } from './hearth.js'
import { desk as d } from './services/desk.js'
import { toast } from './ui.js'
import { Toggle } from './SettingsExtensions.jsx'
import { useWorkbenchVersion } from './workbench/store.js'

const ENGINE_ICONS = {
  'hearth-native': Sparkles,
  codex: Terminal,
  antigravity: Layers,
  'deepseek-harness': Cpu,
}

export function SettingsEnginesTab() {
  useWorkbenchVersion()
  const [refreshing, setRefreshing] = useState(false)
  const [defaultEngine, setDefaultEngine] = useState(() => d.layout?.defaultEngineId || 'hearth-native')
  const [hiddenEngines, setHiddenEngines] = useState(() => (Array.isArray(d.layout?.hiddenEngines) ? d.layout.hiddenEngines : []))

  useEffect(() => {
    if (!noe.connected) return
    noe.refreshEngines?.(false).catch(() => {})
  }, [noe.connected])

  const engines = Array.isArray(noe.engines) && noe.engines.length
    ? noe.engines
    : [
        { id: 'hearth-native', label: 'Hearth 内置引擎', shortLabel: 'Hearth', available: true, version: 'Cordis 4.2', description: '零依赖内置多步引擎' },
        { id: 'codex', label: 'Codex 执行引擎', shortLabel: 'Codex', available: false, description: 'OpenAI Codex CLI' },
        { id: 'antigravity', label: 'Antigravity 执行引擎', shortLabel: 'Antigravity', available: false, description: 'Antigravity CLI (agy)' },
        { id: 'deepseek-harness', label: 'DeepSeek Harness 引擎', shortLabel: 'DeepSeek Harness', available: false, description: 'DeepSeek Harness (dsh)' },
      ]

  const handleRefresh = async () => {
    setRefreshing(true)
    try {
      await noe.refreshEngines?.(true)
      toast('已重新探测本机执行引擎')
    } finally {
      setRefreshing(false)
    }
  }

  const handleSelectDefault = async nextId => {
    setDefaultEngine(nextId)
    try { d.remember?.({ defaultEngineId: nextId }) } catch {}
    // Also update coordinator Susie's default engine when connected
    const noePartner = (noe.partners || []).find(p => p.id === 'noe')
    if (noe.connected && noePartner) {
      try {
        await noe.savePartner({ id: 'noe', name: noePartner.name, engineId: nextId })
      } catch {}
    }
    const label = engines.find(e => e.id === nextId)?.label || nextId
    toast(`已将「${label}」设为默认执行引擎`)
  }

  const toggleMenuVisible = (engineId, show) => {
    if (engineId === 'hearth-native') return
    const next = show
      ? hiddenEngines.filter(id => id !== engineId)
      : [...new Set([...hiddenEngines, engineId])]
    setHiddenEngines(next)
    try { d.remember?.({ hiddenEngines: next }) } catch {}
  }

  return (
    <>
      <h2 className="nf-sec-title">引擎</h2>
      <p className="nf-sec-intro">
        Susie 作为宿主层统一管理伙伴、语料、创作工作台与收件箱；实际执行可自由交给本机已安装的成熟引擎。
      </p>

      <div className="nf-card" style={{ marginBottom: 18 }}>
        <div className="nf-card-row">
          <div className="nf-card-meta">
            <span className="nf-label">默认执行引擎</span>
            <span className="nf-desc">新建对话与主协调者 Susie 默认采用的执行引擎</span>
          </div>
          <select
            className="nf-partner-route-select"
            style={{ width: 210 }}
            value={defaultEngine}
            onChange={e => handleSelectDefault(e.target.value)}
          >
            {engines.map(eng => (
              <option key={eng.id} value={eng.id} disabled={!eng.available}>
                {eng.shortLabel || eng.label}{eng.available ? '' : '（未检测到）'}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 }}>
        <h3 className="nf-group-label" style={{ margin: 0 }}>本机引擎 · {engines.length} 个</h3>
        <button type="button" className="nf-btn-soft" disabled={refreshing} onClick={handleRefresh}>
          <RefreshCw size={12.5} className={refreshing ? 'nf-spin' : ''} />
          <span>{refreshing ? '检测中…' : '重新检测'}</span>
        </button>
      </div>

      <div className="nf-eng-table">
        <div className="nf-eng-thead">
          <span>引擎</span>
          <span>本机状态与路径</span>
          <span style={{ textAlign: 'right' }}>菜单显示</span>
        </div>

        {engines.map(eng => {
          const Icon = ENGINE_ICONS[eng.id] || Cpu
          const isDefault = defaultEngine === eng.id
          const inMenu = !hiddenEngines.includes(eng.id)
          return (
            <div key={eng.id} className="nf-eng-row">
              <div className="nf-eng-brand">
                <span className="nf-eng-ico"><Icon size={16} /></span>
                <div style={{ minWidth: 0 }}>
                  <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap' }}>
                    <strong style={{ fontSize: 13.5, color: 'var(--ink)' }}>{eng.shortLabel || eng.label}</strong>
                    {isDefault && <span className="nf-eng-status-pill def">默认</span>}
                    <span className={'nf-eng-status-pill ' + (eng.available ? 'ok' : 'miss')}>
                      {eng.available ? (eng.version || '已就绪') : '未找到'}
                    </span>
                  </div>
                  <div style={{ fontSize: 11.5, color: 'var(--muted)', marginTop: 2, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {eng.description}
                  </div>
                </div>
              </div>

              <div style={{ minWidth: 0 }}>
                <div style={{ fontSize: 11.5, color: 'var(--muted)', fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={eng.binaryPath || eng.installHint || ''}>
                  {eng.available ? (eng.binaryPath || '内置于 Hearth 内核') : (eng.installHint || '未检测到可执行文件')}
                </div>
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                <Toggle
                  checked={inMenu}
                  disabled={eng.id === 'hearth-native'}
                  onChange={v => toggleMenuVisible(eng.id, v)}
                />
              </div>
            </div>
          )
        })}
      </div>
    </>
  )
}
