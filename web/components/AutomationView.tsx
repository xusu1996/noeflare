import React, { useEffect, useState } from 'react'
import { Clock, PanelLeft, Play, Plus, Trash2 } from 'lucide-react'
import { noe } from '../hearth.js'
import { toast } from '../ui.js'
import { fmtShortcut } from '../platform.js'
import { Toggle } from '../SettingsExtensions.jsx'

export interface AutomationViewProps {
  sidebarOpen?: boolean
  onToggleSidebar?: () => void
}

const PRESET_INTERVALS = [
  { label: '每 1 小时', minutes: 60 },
  { label: '每 6 小时', minutes: 360 },
  { label: '每 12 小时', minutes: 720 },
  { label: '每天', minutes: 1440 },
]

/**
 * Top-level Automation component view (promoted from SettingsExtensions).
 * Reuses Hearth's existing `automation.*` heartbeat scheduler & corpus auto-deposit.
 */
export function AutomationView({ sidebarOpen = true, onToggleSidebar }: AutomationViewProps) {
  const [items, setItems] = useState<any[]>([])
  const [loading, setLoading] = useState(false)
  const [runningId, setRunningId] = useState('')
  const [adding, setAdding] = useState<{
    name: string
    prompt: string
    scheduleMinutes: number
    spaceId: string
    topic: string
    autoDepositCorpus: boolean
  } | null>(null)

  const spaces: any[] = noe.connected ? (noe.spaces || []).filter((s: any) => s.available !== false) : []

  const reload = async () => {
    if (!noe.connected) return
    setLoading(true)
    try {
      const rows = await noe.request('automation.list')
      const list = Array.isArray(rows) ? rows : []
      setItems(list)
      noe.automations = list
      window.dispatchEvent(new Event('workspace'))
    } catch {}
    finally { setLoading(false) }
  }

  useEffect(() => {
    reload()
    const onAutoRan = () => { reload() }
    window.addEventListener('nf-automation-ran', onAutoRan)
    return () => window.removeEventListener('nf-automation-ran', onAutoRan)
  }, [noe.connected])

  const openCreator = () => setAdding({
    name: '',
    prompt: '',
    scheduleMinutes: 720,
    spaceId: noe.space?.id || spaces[0]?.id || '',
    topic: '',
    autoDepositCorpus: true,
  })

  return (
    <div className="gWrap">
      {!sidebarOpen && (
        <header className="nf-pane-head nf-gallery-head" aria-label="自动化顶栏">
          <button type="button" className="nf-icon-btn" title={`展开侧边栏 (${fmtShortcut('⌘\\')})`} onClick={onToggleSidebar}>
            <PanelLeft size={16} />
          </button>
          <span className="nf-gallery-head-title">自动化</span>
        </header>
      )}
      <div className="gMain">
        <div className="max" style={{ maxWidth: 860 }}>
          <header className="gh">
            <h1>自动化</h1>
            <em>{items.length} 项</em>
            <span style={{ flex: 1 }} />
            <button type="button" className="soft add" onClick={openCreator}>
              <Plus size={15} />新建定时任务
            </button>
          </header>

          <p className="nf-sec-intro" style={{ marginTop: -8, marginBottom: 18 }}>
            后台按周期派出独立只读研究子智能体执行巡检调研，并可将提纯结论自动沉淀入统一语料库。
          </p>

          {adding && (
            <div className="nf-card nf-skill-editor" style={{ marginBottom: 16 }}>
              <div className="nf-card-row col">
                <div className="nf-card-row-head">
                  <span className="nf-label">新建后台巡检任务</span>
                  <div style={{ display: 'flex', gap: 6 }}>
                    <button className="nf-btn-soft" type="button" onClick={() => setAdding(null)}>取消</button>
                    <button className="nf-btn-soft accent" type="button" onClick={async () => {
                      try {
                        await noe.request('automation.save', { ...adding, enabled: true })
                        setAdding(null)
                        await reload()
                        toast('已创建自动化巡检任务')
                      } catch (e: any) { toast(e?.message || '保存失败') }
                    }}>保存任务</button>
                  </div>
                </div>

                <div className="nf-skill-form-grid">
                  <label>
                    <span>任务名称</span>
                    <input value={adding.name} onChange={e => setAdding({ ...adding, name: e.target.value })} placeholder="例如：每日 AI 写作热点" />
                  </label>
                  <label>
                    <span>执行间隔（分钟）</span>
                    <input
                      type="number"
                      min={5}
                      max={10080}
                      value={adding.scheduleMinutes}
                      onChange={e => setAdding({ ...adding, scheduleMinutes: Number(e.target.value) || 720 })}
                    />
                  </label>
                </div>

                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, margin: '4px 0 8px' }}>
                  {PRESET_INTERVALS.map(p => (
                    <button
                      key={p.minutes}
                      type="button"
                      className={'nf-btn-soft' + (adding.scheduleMinutes === p.minutes ? ' accent' : '')}
                      onClick={() => setAdding({ ...adding, scheduleMinutes: p.minutes })}
                    >
                      {p.label}
                    </button>
                  ))}
                </div>

                <div className="nf-skill-form-grid">
                  <label>
                    <span>目标创作空间</span>
                    <select value={adding.spaceId} onChange={e => setAdding({ ...adding, spaceId: e.target.value })}>
                      {spaces.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
                    </select>
                  </label>
                  <label>
                    <span>语料选题标签（选填）</span>
                    <input value={adding.topic} onChange={e => setAdding({ ...adding, topic: e.target.value })} placeholder="例如：行业观察" />
                  </label>
                </div>

                <label className="nf-skill-field">
                  <span>巡检指令</span>
                  <textarea
                    rows={3}
                    value={adding.prompt}
                    onChange={e => setAdding({ ...adding, prompt: e.target.value })}
                    placeholder="搜索近期值得写的 3 个选题角度，附原始链接与核心判断…"
                  />
                </label>

                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginTop: 6 }}>
                  <span className="nf-desc">巡检完成后自动沉淀摘要至统一语料库</span>
                  <Toggle
                    checked={adding.autoDepositCorpus}
                    label="自动沉淀入语料库"
                    onChange={(v: boolean) => setAdding({ ...adding, autoDepositCorpus: v })}
                  />
                </div>
              </div>
            </div>
          )}

          <div className="nf-card">
            {items.map(a => (
              <div key={a.id} className="nf-card-row">
                <div className="nf-card-meta">
                  <span className="nf-label">
                    <Clock size={13} style={{ verticalAlign: -2, marginRight: 6, color: a.enabled ? 'var(--point)' : 'var(--faint)' }} />
                    {a.name}
                    <em className="nf-ctx-badge" style={{ marginLeft: 6 }}>
                      {a.scheduleMinutes >= 1440 && a.scheduleMinutes % 1440 === 0
                        ? `每 ${a.scheduleMinutes / 1440} 天`
                        : a.scheduleMinutes >= 60 && a.scheduleMinutes % 60 === 0
                          ? `每 ${a.scheduleMinutes / 60} 小时`
                          : `每 ${a.scheduleMinutes} 分`}
                    </em>
                  </span>
                  <span className="nf-desc">
                    {a.lastStatus === 'never'
                      ? '尚未运行'
                      : `${a.lastStatus === 'ok' ? '上次成功' : '上次失败'}：${a.lastSummary}`}
                  </span>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <button
                    className="nf-btn-soft"
                    type="button"
                    disabled={runningId === a.id}
                    onClick={async () => {
                      setRunningId(a.id)
                      try {
                        await noe.request('automation.trigger', { id: a.id })
                        await reload()
                        toast(`已执行「${a.name}」`)
                      } catch (e: any) { toast(e?.message || '执行失败') }
                      finally { setRunningId('') }
                    }}
                  >
                    <Play size={12} />{runningId === a.id ? '执行中…' : '立即运行'}
                  </button>
                  <Toggle
                    checked={a.enabled}
                    label={`启用任务 ${a.name}`}
                    onChange={async (v: boolean) => {
                      await noe.request('automation.save', { ...a, enabled: v }).catch(() => null)
                      await reload()
                    }}
                  />
                  <button
                    className="nf-btn-soft"
                    type="button"
                    title="删除任务"
                    onClick={async () => {
                      await noe.request('automation.remove', { id: a.id }).catch(() => null)
                      await reload()
                      toast('已删除巡检任务')
                    }}
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              </div>
            ))}
            {!items.length && !loading && (
              <div className="nf-card-row">
                <span className="nf-desc">暂无自动化巡检任务。点击右上角「新建定时任务」，或直接在「伙伴 · Noe」聊天界面口头安排。</span>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
