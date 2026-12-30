import React, { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import {
  BarChart3, Cpu, FileText, Globe, Library, Search, ShieldCheck, StickyNote, Terminal
} from 'lucide-react'
import { desk as d } from '../services/desk.js'
import { noe } from '../hearth.js'
import { toast } from '../ui.js'
import { SegmentedControl } from '../Primitives.jsx'
import { Toggle } from '../SettingsExtensions.jsx'
import { shortModelLabel } from '../ChatWidgets.jsx'
import {
  store, subscribe as subscribeNoe, readVersion as readNoeVersion,
  settings as refreshSettings
} from '../noe-store.js'

const useNoeHub = () => useSyncExternalStore(subscribeNoe, readNoeVersion)

const BUILTIN_TOOLS = [
  { key: 'allowWebPageContext', label: '内置浏览器', desc: '浏览网页、读取当前页面正文、截图与操作网页。', Icon: Globe },
  { key: 'allowWebSearch', label: '联网搜索', desc: '主动检索实时资讯并提取公开网页参考内容。', Icon: Search },
  { key: 'allowMediaCollection', label: '渠道数据采集', desc: '只读拍平自媒体主页、AI 语义抽取粉丝与首屏作品并本地缓存头像。', Icon: BarChart3 },
  { key: 'workspaceCorpus', label: '作品库与原料库', desc: '浏览工作区文稿结构、历史对话与全部原料摘录。', Icon: Library },
  { key: 'sendNotes', label: '原料私人备注', desc: '关闭后伙伴仅读取摘录原文与出处，不读取你的私人备注。', Icon: StickyNote },
  { key: 'allowLocalFiles', label: '本机参考文件', desc: '查阅你指定的本地 Markdown 与文本参考资料。', Icon: FileText },
  { key: 'allowShellExec', label: '终端诊断命令', desc: '只读与诊断命令自动放行，修改类命令按审批策略弹窗确认。', Icon: Terminal },
]

const SPECIALIST_ROLES = [
  { id: 'researcher', name: '调研与采集', desc: '只读检索 · 临时目录隔离 · 禁改文稿' },
  { id: 'logic-critic', name: '逻辑与引文核查', desc: '严格只读核查与批注 · 禁代写正文' },
  { id: 'creator', name: '多形态衍生与视觉', desc: '衍生子页与视觉素材 · 禁篡改母本' },
  { id: 'publisher', name: '多平台界面分发', desc: '跨选题串行排队 · 禁自动点击发布' },
]

function encodeRoute(route) {
  if (!route || (!route.provider && !route.model)) return ''
  return `${route.provider || ''}::${route.model || ''}`
}

function decodeRoute(val) {
  const raw = String(val || '').trim()
  if (!raw) return null
  const sep = raw.indexOf('::')
  if (sep < 0) return { model: raw }
  const provider = raw.slice(0, sep).trim()
  const model = raw.slice(sep + 2).trim()
  if (!provider && !model) return null
  return { ...(provider ? { provider } : {}), ...(model ? { model } : {}) }
}

export function ToolsRuntimePanel({ query = '' }) {
  useNoeHub()
  const settings = store.settings || noe.settings || {}
  const providers = Array.isArray(store.providers) ? store.providers : []

  const [policy, setPolicy] = useState(settings.policy || 'draft')
  const [workMode, setWorkMode] = useState(settings.workMode || 'subagent')
  const [maxConcurrent, setMaxConcurrent] = useState(Number(settings.maxConcurrentLlm) || 6)
  const [routes, setRoutes] = useState(() => settings.subagentRoutes || {})
  const [perms, setPerms] = useState(() => ({
    sendNotes: true,
    allowWorkspaceRead: true,
    allowCorpusSearch: true,
    allowWebPageContext: true,
    allowWebSearch: true,
    allowMediaCollection: true,
    allowShellExec: true,
    allowLocalFiles: true,
    ...(settings.permissions || {}),
  }))
  const [captureInfo, setCaptureInfo] = useState({ granted: false })

  useEffect(() => {
    d.call('captureInfo').then(setCaptureInfo).catch(() => {})
    if (noe.connected) refreshSettings().catch(() => {})
  }, [noe.connected])

  useEffect(() => {
    setPolicy(settings.policy || 'draft')
    setWorkMode(settings.workMode || 'subagent')
    setMaxConcurrent(Number(settings.maxConcurrentLlm) || 6)
    setRoutes(settings.subagentRoutes || {})
    if (settings.permissions) setPerms(p => ({ ...p, ...settings.permissions }))
  }, [settings.policy, settings.workMode, settings.maxConcurrentLlm, JSON.stringify(settings.subagentRoutes || {}), JSON.stringify(settings.permissions || {})])

  const modelGroups = useMemo(() => {
    const disabledSet = new Set(Array.isArray(settings.disabledProviders) ? settings.disabledProviders : [])
    const hiddenSet = new Set(Array.isArray(settings.hiddenModels) ? settings.hiddenModels : [])
    const out = []
    for (const p of providers) {
      if (disabledSet.has(p.id)) continue
      const models = (p.models || []).filter(m => !hiddenSet.has(`${p.id}:${m}`))
      if (models.length) out.push({ id: p.id, label: p.label || p.id, models })
    }
    return out
  }, [providers, settings.disabledProviders, settings.hiddenModels])

  const patchKernel = async (patch, msg = '') => {
    if (!noe.connected) return toast('Hearth 内核未连接')
    try {
      const updated = await noe.request('settings.update', patch)
      noe.settings = updated
      window.dispatchEvent(new Event('noe-settings'))
      if (msg) toast(msg)
    } catch (e) {
      toast(e?.message || '保存失败')
    }
  }

  const q = query.trim().toLowerCase()
  const visibleTools = BUILTIN_TOOLS.filter(t => !q || `${t.label} ${t.desc}`.toLowerCase().includes(q))

  return (
    <div className="nf-cindy-wrap">
      {/* Section 1: Built-in Tools (Cindy Image 3 Grammar!) */}
      <div className="nf-cindy-sec">
        <div className="nf-cindy-sec-head">
          <div>
            <h3 className="nf-cindy-sec-title">内置工具</h3>
            <p className="nf-cindy-sec-sub">设置全局 Agent 会话默认工具边界；单个伙伴可在「伙伴」页中按需单独关闭。</p>
          </div>
          <select
            className="nf-pill-select"
            aria-label="全局审批策略"
            value={policy}
            onChange={e => {
              setPolicy(e.target.value)
              patchKernel({ policy: e.target.value }, '已切换全局审批策略')
            }}
          >
            <option value="suggest">仅建议（只读不改）</option>
            <option value="draft">工作区自主（当前目录放行，越界弹窗）</option>
            <option value="managed">完全权限（自主执行脚本）</option>
          </select>
        </div>

        <div className="nf-list-card">
          {visibleTools.map(({ key, label, desc, Icon }) => {
            const checked = key === 'workspaceCorpus'
              ? (perms.allowWorkspaceRead && perms.allowCorpusSearch !== false)
              : !!perms[key]
            const onChange = v => {
              const next = key === 'workspaceCorpus'
                ? { ...perms, allowWorkspaceRead: v, allowCorpusSearch: v }
                : { ...perms, [key]: v }
              setPerms(next)
              patchKernel({ permissions: next })
            }
            return (
              <div key={key} className="nf-list-row">
                <div className="nf-list-left">
                  <span className="nf-list-ico"><Icon size={16} /></span>
                  <div className="nf-list-body">
                    <div className="nf-list-title-line">
                      <span className="nf-list-title">{label}</span>
                      <span className="nf-list-badge">产品默认</span>
                    </div>
                    <span className="nf-list-desc">{desc}</span>
                  </div>
                </div>
                <Toggle checked={checked} label={label} onChange={onChange} />
              </div>
            )
          })}
        </div>

        <p className="nf-list-footnote">
          新建会话与运行中的会话会自动同步这里的内置工具设置；所有修改正文操作始终强制走对照审阅（work.propose），绝不静默覆写原稿。
        </p>
      </div>

      {/* Section 2: Subagent Concurrency & Routing */}
      <div className="nf-cindy-sec">
        <div className="nf-cindy-sec-head">
          <div>
            <h3 className="nf-cindy-sec-title">子智能体与系统权限</h3>
            <p className="nf-cindy-sec-sub">管理并发限流、专职子智能体模型路由以及本机录屏 OCR 授权状态。</p>
          </div>
        </div>

        <div className="nf-list-card">
          <div className="nf-list-row">
            <div className="nf-list-left">
              <span className="nf-list-ico"><Cpu size={16} /></span>
              <div className="nf-list-body">
                <span className="nf-list-title">默认协作模式</span>
                <span className="nf-list-desc">开启后允许主伙伴自动下派调研、引文核查等子任务</span>
              </div>
            </div>
            <SegmentedControl
              ariaLabel="默认协作模式"
              value={workMode === 'chat' ? 'chat' : 'subagent'}
              onChange={v => { setWorkMode(v); patchKernel({ workMode: v }, '已更新协作模式') }}
              options={[['subagent', '允许子智能体'], ['chat', '仅纯单聊']]}
            />
          </div>

          <div className="nf-list-row is-compact">
            <div className="nf-list-left">
              <div className="nf-list-body">
                <span className="nf-list-title">模型并行调用上限（1–16）</span>
                <span className="nf-list-desc">全局异步限流，避免多伙伴与子智能体并发触发 429 限速</span>
              </div>
            </div>
            <div className="nf-list-right">
              <input
                type="number"
                min={1}
                max={16}
                className="nf-row-input"
                style={{ width: 72, textAlign: 'center', border: '1px solid var(--line-soft)' }}
                value={maxConcurrent}
                onChange={e => setMaxConcurrent(Math.max(1, Math.min(16, Number(e.target.value) || 1)))}
                onBlur={() => patchKernel({ maxConcurrentLlm: maxConcurrent }, '已保存并发上限')}
              />
            </div>
          </div>

          {SPECIALIST_ROLES.map(role => (
            <div key={role.id} className="nf-list-row is-compact">
              <div className="nf-list-left">
                <div className="nf-list-body">
                  <span className="nf-list-title">{role.name}</span>
                  <span className="nf-list-desc">{role.desc}</span>
                </div>
              </div>
              <select
                className="nf-row-select"
                value={encodeRoute(routes?.[role.id])}
                onChange={e => {
                  const nextRoutes = { ...routes, [role.id]: decodeRoute(e.target.value) }
                  setRoutes(nextRoutes)
                  patchKernel({ subagentRoutes: nextRoutes }, `已更新「${role.name}」模型路由`)
                }}
              >
                <option value="">与父会话相同</option>
                {modelGroups.map(g => (
                  <optgroup key={g.id} label={g.label}>
                    {g.models.map(m => (
                      <option key={`${g.id}::${m}`} value={`${g.id}::${m}`}>
                        {shortModelLabel(g.id, m, false)}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </select>
            </div>
          ))}

          <div className="nf-list-row is-compact">
            <div className="nf-list-left">
              <span className="nf-list-ico"><ShieldCheck size={16} /></span>
              <div className="nf-list-body">
                <span className="nf-list-title">屏幕录制与离线 OCR 权限</span>
                <span className="nf-list-desc">用于截屏划词摘录原话入统一语料库</span>
              </div>
            </div>
            <span className={'nf-list-badge ' + (captureInfo.granted ? 'ok' : '')}>
              {captureInfo.granted ? '已授权' : '未授权'}
            </span>
          </div>
        </div>
      </div>
    </div>
  )
}
