import React, { useCallback, useEffect, useRef, useState } from 'react'
import * as Dialog from '@radix-ui/react-dialog'
import {
  ArrowLeft, Search, Cpu, Palette, Puzzle, Wrench, HardDrive, RefreshCw,
  Globe, Bot, ExternalLink, QrCode, MessageCircle, MessageSquare, Users,
  X, ChevronDown, ChevronRight, CheckCircle2, AlertCircle, Send, Unplug,
  SlidersHorizontal, RotateCw,
} from 'lucide-react'
import { IconSettings, IconNoeSpark } from './AppIcon.jsx'
import { desk as d } from './services/desk.js'
import { noe } from './hearth.js'
import { dialog, toast } from './ui.js'
import { getSplashPrefs } from './splash-themes.js'
import { notifyWorkbench } from './workbench/store.js'
import { SegmentedControl } from './Primitives.jsx'
import { SettingsGeneralTab, SettingsAppearanceTab } from './SettingsGeneralTab.jsx'
import { SettingsAiTab } from './SettingsAiTab.jsx'
import { SettingsMemoryTab, SettingsSkillsTab } from './SettingsSkillsMemoryTab.jsx'
import { SettingsPartnersTab } from './SettingsPartnersTab.jsx'
import { SettingsToolsTab, Toggle } from './SettingsExtensions.jsx'

const TABS = [
  ['general', '通用', IconSettings, '账号 名称 简介 步骤 折叠 收起 快捷键 录屏 OCR 权限'],
  ['appearance', '外观', Palette, '主题 浅色 深色 图标 字体 字号 行高 启动画面 排版'],
  ['memory', '创作偏好', IconNoeSpark, '档案 约定 AGENTS.md 提示词 文风 profile 语速 口播'],
  ['partners', '伙伴与模式', Users, '伙伴 模式 工作模式 单聊 子母 子智能体 蜂巢 swarm partner subagent Noe 灵魂 AGENTS 模型 路由'],
  ['ai', '模型供应商', Cpu, '模型 DeepSeek Gemini Magpie 密钥 API 用量 上下文 1M 压缩 自定义'],
  ['plugins', '插件', Puzzle, '插件 技能 skill SKILL.md 飞书 QQ 邮箱 开关 导入 自定义 共享'],
  ['tools', '工具', Wrench, '工具 MCP 外部 内置 浏览器 联网 搜索 命令 终端 文件 语料 备注 权限 自主 协作'],
  ['storage', '存储空间', HardDrive, '存储 数据 目录 Obsidian 导出 副本 通道 版本'],
  ['auto', '自动操作', Globe, '自动操作 浏览器 ego lite 分发 多平台 登录 公众号 知乎 B站 抖音 小红书 微博 X 即刻 publish'],
  ['im', 'IM 机器人', Bot, 'IM 机器人 微信 扫码 iLink 飞书 Lark 企业微信 Webhook 路由 双模 imbots'],
]

const PUBLISH_PLATFORMS = [
  { id: 'wechat_mp', name: '微信公众号', short: '公众号', desc: '创作者后台图文草稿与封面编辑页', color: '#07c160' },
  { id: 'zhihu', name: '知乎专栏', short: '知乎', desc: '专栏文章撰写与排版编辑页', color: '#0066ff' },
  { id: 'bilibili_article', name: 'B站专栏', short: 'B站', desc: 'B站创作中心专栏撰写与视频稿件页', color: '#fb7299' },
  { id: 'douyin', name: '抖音创作者', short: '抖音', desc: '创作者服务平台图文与短视频发布页', color: '#2b2b2e' },
  { id: 'xiaohongshu', name: '小红书图文', short: '小红书', desc: '创作者服务平台图文笔记编辑页', color: '#ff2442' },
  { id: 'weibo', name: '微博', short: '微博', desc: '微博网页端长文与短图文发布页', color: '#e6162d' },
  { id: 'x', name: 'X', short: 'X', desc: 'X / Twitter 网页端帖子撰写页', color: '#2b2b2e' },
  { id: 'jike', name: '即刻', short: '即刻', desc: '即刻网页版观点动态与图文短帖页', color: '#b89600' },
]

const FEISHU_DOMAINS = [
  { value: 'https://open.feishu.cn', label: '飞书（国内）' },
  { value: 'https://open.larksuite.com', label: 'Lark（国际）' },
]

function resolveTabAlias(raw) {
  if (raw === 'skills') return { tab: 'plugins', pluginsMode: 'skills' }
  if (raw === 'agents' || raw === 'subagents' || raw === 'modes' || raw === 'workmode') return { tab: 'partners' }
  if (raw === 'privacy') return { tab: 'tools' }
  if (raw === 'capture') return { tab: 'storage' }
  if (raw === 'publish') return { tab: 'auto' }
  if (raw === 'imbots') return { tab: 'im' }
  if (TABS.some(t => t[0] === raw)) return { tab: raw }
  return { tab: 'general' }
}

function formatBytes(bytes) {
  const n = Math.max(0, Number(bytes) || 0)
  if (n === 0) return '0 B'
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`
  if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`
  return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`
}

const STORAGE_CATEGORIES = [
  ['corpusAndConfig', '语料与配置', 'corpus'],
  ['sessionsAndMedia', '会话与附图', 'sessions'],
  ['snapshotsAndTrash', '快照与恢复站', 'snapshots'],
  ['browserCache', '浏览器缓存', 'browser'],
]

export function SettingsView({ initialTab = 'general', onClose }) {
  const initialResolved = resolveTabAlias(initialTab)
  const [tab, setTab] = useState(initialResolved.tab)
  const [pluginsMode, setPluginsMode] = useState(initialResolved.pluginsMode || 'plugins')

  useEffect(() => {
    if (!initialTab) return
    const next = resolveTabAlias(initialTab)
    setTab(next.tab)
    if (next.pluginsMode) setPluginsMode(next.pluginsMode)
  }, [initialTab])

  const [filterText, setFilterText] = useState('')

  const [displayName, setDisplayName] = useState(d.prefs.displayName || '本地用户')
  const [bio, setBio] = useState(d.db.bio || '')
  const [theme, setTheme] = useState(d.db.theme || 'auto')
  const [splashPlugin, setSplashPlugin] = useState(() => d.prefs.splashPlugin || getSplashPrefs().pluginId)
  const [splashEye, setSplashEye] = useState(() => d.prefs.splashEye || getSplashPrefs().eye)
  const [splashTheme, setSplashTheme] = useState(() => d.prefs.splashTheme || getSplashPrefs().theme)
  const [serif, setSerif] = useState(d.db.typography?.serif !== false)
  const [fontSize, setFontSize] = useState(d.db.typography?.size || 17)
  const [lineHeight, setLineHeight] = useState(d.db.typography?.lineHeight || 1.9)

  const [provider, setProvider] = useState(noe.settings?.provider || 'magpie')
  const [model, setModel] = useState(noe.settings?.model || 'deepseek/deepseek-flash')
  const [reasoningEffort, setReasoningEffort] = useState(noe.settings?.reasoningEffort || 'medium')
  const [stepDisplay, setStepDisplay] = useState(noe.settings?.stepDisplay || 'compact')
  const [stepCollapse, setStepCollapse] = useState(noe.settings?.stepCollapse || 'after_done')
  const [policy, setPolicy] = useState(noe.settings?.policy || 'suggest')
  const [speakingRate, setSpeakingRate] = useState(noe.settings?.speakingRate || 240)
  const [autoCompactTokens, setAutoCompactTokens] = useState(noe.settings?.autoCompactTokens ?? 0)
  const [activeProfile, setActiveProfile] = useState(null)
  const [providerCatalog, setProviderCatalog] = useState([])
  const [mcpServers, setMcpServers] = useState([])
  const [extInfo, setExtInfo] = useState({ dir: '', items: [] })
  const [customProv, setCustomProv] = useState({
    enabled: false,
    label: '自定义兼容通道 (Ollama / vLLM / OpenRouter)',
    baseURL: 'http://127.0.0.1:11434/v1',
    modelsText: 'qwen3:32b',
    contextWindow: 131072,
    requiresKey: false,
  })
  const [perms, setPerms] = useState({
    sendNotes: true,
    allowWorkspaceRead: true,
    allowCorpusSearch: true,
    allowWebPageContext: true,
    allowWebSearch: true,
    allowShellExec: true,
    allowLocalFiles: true,
    ...(noe.settings?.permissions || {})
  })
  const [usage, setUsage] = useState(null)
  const [magpieInfo, setMagpieInfo] = useState({ available: false, message: '检查中…', registered: [] })

  const [keyStatuses, setKeyStatuses] = useState({ deepseek: false, gemini: false, custom: false })
  const [keyInput, setKeyInput] = useState('')
  const [keyTarget, setKeyTarget] = useState('deepseek')

  const [profileText, setProfileText] = useState('')
  const [conventionText, setConventionText] = useState('')
  const [skills, setSkills] = useState([])
  const [disabledSkills, setDisabledSkills] = useState(noe.settings?.disabledSkills || [])
  const [includeSharedSkills, setIncludeSharedSkills] = useState(Boolean(noe.settings?.includeSharedSkills))
  const [skillQuery, setSkillQuery] = useState('')
  const [editingSkill, setEditingSkill] = useState(null)
  const [captureInfo, setCaptureInfo] = useState({ granted: false, mode: 'checking', platform: '' })

  const [storageStats, setStorageStats] = useState(null)
  const [storageLoading, setStorageLoading] = useState(false)
  const [cleaningTarget, setCleaningTarget] = useState('')

  const refreshStorageStats = useCallback(async () => {
    setStorageLoading(true)
    try {
      const res = await d.call('storageStats')
      if (res && typeof res === 'object') setStorageStats(res)
    } catch (e) {
      toast(e?.message || '读取存储统计失败')
    } finally {
      setStorageLoading(false)
    }
  }, [])

  useEffect(() => {
    if (tab === 'storage') refreshStorageStats()
  }, [tab, refreshStorageStats])

  const handleCleanStorage = async (target, label) => {
    if (cleaningTarget) return
    if (target === 'snapshots') {
      const ok = await dialog(
        '清理历史快照与恢复站？',
        '将清空各工作区 .noeflare/versions 与 .noeflare/trash 中的历史副本。不会触碰任何正文 .md 文稿、语料库或活跃会话。',
        '确认清理'
      )
      if (!ok) return
    }
    setCleaningTarget(target)
    try {
      const res = await d.call('storageClean', { target })
      const freed = Number(res?.freedBytes) || 0
      toast(freed > 0 ? `已清理${label}，释放 ${formatBytes(freed)}` : `已清理${label}`)
      await refreshStorageStats()
    } catch (e) {
      toast(e?.message || '清理失败')
    } finally {
      setCleaningTarget('')
    }
  }

  const refreshSkills = () => {
    if (!noe.connected) return
    noe.request('skill.list', { spaceId: noe.space?.id }).then(list => {
      setSkills(Array.isArray(list) ? list : [])
      window.dispatchEvent(new Event('skills-changed'))
    }).catch(() => {})
  }

  const refreshMcp = () => {
    if (!noe.connected) return
    noe.request('mcp.list').then(rows => setMcpServers(Array.isArray(rows) ? rows : [])).catch(() => {})
    noe.request('ext.list').then(res => { if (res) setExtInfo(res) }).catch(() => {})
  }

  useEffect(() => {
    d.call('captureInfo').then(setCaptureInfo).catch(() => {})
    d.call('aiStatus', { provider: 'deepseek' }).then(st => {
      if (st?.statuses) setKeyStatuses({ deepseek: !!st.statuses.deepseek, gemini: !!st.statuses.gemini, custom: !!st.statuses.custom })
    }).catch(() => {})
    if (!noe.connected) return
    noe.request('llm.providers').then(res => {
      const s = res.settings || {}
      setProvider(s.provider || 'magpie')
      setModel(s.model || 'deepseek/deepseek-flash')
      setReasoningEffort(s.reasoningEffort || 'medium')
      setStepDisplay(s.stepDisplay || 'compact')
      setStepCollapse(s.stepCollapse || 'after_done')
      setPolicy(s.policy || 'suggest')
      setSpeakingRate(s.speakingRate || 240)
      setAutoCompactTokens(s.autoCompactTokens ?? 0)
      setActiveProfile(res.activeProfile || null)
      setProviderCatalog(Array.isArray(res.providers) ? res.providers : [])
      setDisabledSkills(Array.isArray(s.disabledSkills) ? s.disabledSkills : [])
      setIncludeSharedSkills(Boolean(s.includeSharedSkills))
      if (s.customProvider) {
        setCustomProv({
          enabled: !!s.customProvider.enabled,
          label: s.customProvider.label || '自定义兼容通道',
          baseURL: s.customProvider.baseURL || 'http://127.0.0.1:11434/v1',
          modelsText: Array.isArray(s.customProvider.models) ? s.customProvider.models.join(', ') : 'qwen3:32b',
          contextWindow: Number(s.customProvider.contextWindow) || 131072,
          requiresKey: !!s.customProvider.requiresKey,
        })
      }
      if (s.permissions) setPerms(p => ({ ...p, ...s.permissions }))
    }).catch(() => {})
    noe.request('llm.usage').then(setUsage).catch(() => {})
    noe.request('llm.magpieStatus').then(setMagpieInfo).catch(() => setMagpieInfo({ available: false, message: '未能连接到本机 Magpie 网关（127.0.0.1:3425）', registered: [] }))
    noe.request('memory.read', { scope: 'profile' }).then(txt => setProfileText(typeof txt === 'string' ? txt : '')).catch(() => {})
    noe.request('memory.read', { scope: 'space', spaceId: noe.space?.id }).then(txt => setConventionText(typeof txt === 'string' ? txt : '')).catch(() => {})
    refreshSkills()
    refreshMcp()
    const onExtChanged = e => {
      if (Array.isArray(e?.detail)) setMcpServers(e.detail)
      else refreshMcp()
    }
    window.addEventListener('nf-ext-changed', onExtChanged)
    return () => window.removeEventListener('nf-ext-changed', onExtChanged)
  }, [])

  const patchKernel = async patch => {
    if (!noe.connected) return
    try {
      noe.settings = await noe.request('settings.update', patch)
      window.dispatchEvent(new Event('noe-settings'))
    } catch (e) { toast(e?.message || '保存失败') }
  }

  const updatePref = async patch => {
    Object.assign(d.prefs, patch)
    await d.call('preferences', { ...d.prefs }).catch(() => {})
    notifyWorkbench()
  }

  const updateTheme = next => {
    setTheme(next); d.db.theme = next; d.theme(next); d.dirty()
  }

  const typoTimerRef = useRef(null)
  const rateTimerRef = useRef(null)
  useEffect(() => () => {
    clearTimeout(typoTimerRef.current)
    clearTimeout(rateTimerRef.current)
  }, [])

  const updateTypography = patch => {
    const next = { serif, size: Number(fontSize), lineHeight: Number(lineHeight), ...patch }
    if (patch.serif !== undefined) setSerif(patch.serif)
    if (patch.size !== undefined) setFontSize(patch.size)
    if (patch.lineHeight !== undefined) setLineHeight(patch.lineHeight)
    d.db.typography = next
    d.applyTypography()
    clearTimeout(typoTimerRef.current)
    typoTimerRef.current = setTimeout(() => d.dirty(), 200)
  }

  const updateSpeakingRate = v => {
    setSpeakingRate(v)
    clearTimeout(rateTimerRef.current)
    rateTimerRef.current = setTimeout(() => patchKernel({ speakingRate: v }), 220)
  }

  const updatePerm = (key, val) => {
    const next = { ...perms, [key]: val }
    setPerms(next); patchKernel({ permissions: next })
  }

  async function saveCloudKey() {
    if (!keyInput.trim()) return
    await d.call('aiSaveKey', { provider: keyTarget, key: keyInput.trim() })
    setKeyStatuses(s => ({ ...s, [keyTarget]: true }))
    setKeyInput('')
    toast(`已加密保存 ${keyTarget === 'gemini' ? 'Gemini' : keyTarget === 'custom' ? '自定义通道' : 'DeepSeek'} 密钥`)
  }

  async function testCloudKey() {
    try {
      await d.call('aiTest', { provider: keyTarget, ...(keyTarget === 'custom' ? { baseURL: customProv.baseURL } : {}) })
      toast(`${keyTarget === 'gemini' ? 'Gemini' : keyTarget === 'custom' ? '自定义通道' : 'DeepSeek'} 接口连通正常`)
    } catch (e) { toast(e?.message || '连接测试失败') }
  }

  const q = filterText.trim().toLowerCase()
  const visibleTabs = q ? TABS.filter(t => (t[1] + ' ' + t[3]).toLowerCase().includes(q)) : TABS
  const monthKey = new Date().toISOString().slice(0, 7)
  const monthUsage = usage?.months?.[monthKey]

  return (
    <div className="nf-settings-page" role="region" aria-label="设置">
      <aside className="nf-settings-sidebar">
        <button type="button" className="nf-settings-back" onClick={onClose}>
          <ArrowLeft size={16} /><span>设置</span>
        </button>

        <label className="nf-settings-search">
          <Search size={14} />
          <input type="search" placeholder="搜索设置" value={filterText} onChange={e => setFilterText(e.target.value)} />
        </label>

        <nav className="nf-settings-nav" role="tablist">
          {visibleTabs.map(([id, label, Icon]) => (
            <button key={id} role="tab" aria-selected={tab === id} onClick={() => setTab(id)}>
              <Icon size={15} /><span>{label}</span>
            </button>
          ))}
        </nav>

        <div className="nf-settings-ver">
          {d.appInfo?.channel === 'release' ? `Susie ${d.appInfo.version}` : (d.appInfo?.displayName || 'susietest')}
        </div>
      </aside>

      <main className="nf-settings-main">
        <div className="nf-settings-inner">
          {tab === 'general' && (
            <SettingsGeneralTab
              displayName={displayName} setDisplayName={setDisplayName}
              bio={bio} setBio={setBio}
              stepDisplay={stepDisplay} setStepDisplay={setStepDisplay}
              stepCollapse={stepCollapse} setStepCollapse={setStepCollapse}
              captureInfo={captureInfo}
              updatePref={updatePref} patchKernel={patchKernel} onClose={onClose}
            />
          )}

          {tab === 'appearance' && (
            <SettingsAppearanceTab
              theme={theme} updateTheme={updateTheme}
              splashPlugin={splashPlugin} setSplashPlugin={setSplashPlugin}
              splashEye={splashEye} setSplashEye={setSplashEye}
              splashTheme={splashTheme} setSplashTheme={setSplashTheme}
              serif={serif} fontSize={fontSize} lineHeight={lineHeight} updateTypography={updateTypography}
              updatePref={updatePref}
            />
          )}

          {tab === 'memory' && (
            <SettingsMemoryTab
              profileText={profileText} setProfileText={setProfileText}
              conventionText={conventionText} setConventionText={setConventionText}
              speakingRate={speakingRate} updateSpeakingRate={updateSpeakingRate}
            />
          )}

          {tab === 'partners' && (
            <SettingsPartnersTab providerCatalog={providerCatalog} />
          )}

          {tab === 'ai' && (
            <SettingsAiTab
              magpieInfo={magpieInfo}
              reasoningEffort={reasoningEffort} setReasoningEffort={setReasoningEffort}
              activeProfile={activeProfile} setActiveProfile={setActiveProfile}
              autoCompactTokens={autoCompactTokens} setAutoCompactTokens={setAutoCompactTokens}
              providerCatalog={providerCatalog} setProviderCatalog={setProviderCatalog}
              provider={provider} setProvider={setProvider}
              model={model} setModel={setModel}
              keyStatuses={keyStatuses} setKeyStatuses={setKeyStatuses}
              keyTarget={keyTarget} setKeyTarget={setKeyTarget}
              keyInput={keyInput} setKeyInput={setKeyInput}
              saveCloudKey={saveCloudKey} testCloudKey={testCloudKey}
              customProv={customProv} setCustomProv={setCustomProv}
              patchKernel={patchKernel}
              usage={usage} monthKey={monthKey} monthUsage={monthUsage}
            />
          )}

          {tab === 'plugins' && (
            <SettingsSkillsTab
              pluginsMode={pluginsMode} setPluginsMode={setPluginsMode}
              skills={skills} disabledSkills={disabledSkills} setDisabledSkills={setDisabledSkills}
              includeSharedSkills={includeSharedSkills} setIncludeSharedSkills={setIncludeSharedSkills}
              skillQuery={skillQuery} setSkillQuery={setSkillQuery}
              editingSkill={editingSkill} setEditingSkill={setEditingSkill}
              refreshSkills={refreshSkills} patchKernel={patchKernel}
              mcpServers={mcpServers} setMcpServers={setMcpServers}
              extInfo={extInfo} setExtInfo={setExtInfo}
              refreshMcp={refreshMcp}
              onGoTools={() => setTab('tools')}
              onClose={onClose}
            />
          )}

          {tab === 'tools' && (
            <SettingsToolsTab
              policy={policy} setPolicy={setPolicy}
              perms={perms} setPerms={setPerms} updatePerm={updatePerm}
              mcpServers={mcpServers} setMcpServers={setMcpServers}
              patchKernel={patchKernel}
            />
          )}

          {tab === 'storage' && (() => {
            const totalBytes = Math.max(0, Number(storageStats?.totalBytes) || 0)
            const cats = storageStats?.categories || {}
            const cleanable = storageStats?.cleanable || {}
            const browserCacheBytes = Number(cleanable.browserCache ?? cats.browserCache ?? 0)
            const snapshotsBytes = Number(cleanable.snapshots ?? 0)
            const tempBytes = Number(cleanable.temp ?? 0)

            return (
              <>
                <h2 className="nf-sec-title">存储空间</h2>
                <p className="nf-sec-intro">所有文稿、语料与对话历史均以开放格式保存在你的本机，可随时备份或导出到 Obsidian。</p>

                <div className="nf-card nf-storage-card">
                  <div className="nf-storage-head">
                    <div className="nf-card-meta">
                      <span className="nf-label">本地存储空间</span>
                      <span className="nf-desc">按类别实时统计磁盘占用</span>
                    </div>
                    <div className="nf-storage-total-wrap">
                      <strong className="nf-storage-total">
                        {storageStats ? formatBytes(totalBytes) : (storageLoading ? '计算中…' : '—')}
                      </strong>
                      <button
                        type="button"
                        className={'nf-storage-refresh' + (storageLoading ? ' is-spinning' : '')}
                        title="刷新存储统计"
                        aria-label="刷新存储统计"
                        disabled={storageLoading}
                        onClick={refreshStorageStats}
                      >
                        <RefreshCw size={14} />
                      </button>
                    </div>
                  </div>

                  <div className="nf-storage-bar" role="img" aria-label="本地存储占比条">
                    {totalBytes > 0 && STORAGE_CATEGORIES.map(([key, label, cls]) => {
                      const val = Math.max(0, Number(cats[key]) || 0)
                      if (val <= 0) return null
                      const pct = (val / totalBytes) * 100
                      return (
                        <span
                          key={key}
                          className={`nf-storage-seg is-${cls}`}
                          style={{ flexGrow: val, flexShrink: 1, flexBasis: '0%' }}
                          title={`${label}：${formatBytes(val)} (${pct.toFixed(1)}%)`}
                        />
                      )
                    })}
                  </div>

                  <div className="nf-storage-legend">
                    {STORAGE_CATEGORIES.map(([key, label, cls]) => {
                      const val = Math.max(0, Number(cats[key]) || 0)
                      return (
                        <div key={key} className="nf-storage-legend-item">
                          <span className={`nf-storage-dot is-${cls}`} aria-hidden="true" />
                          <span className="nf-storage-legend-name">{label}</span>
                          <span className="nf-storage-legend-val">
                            {storageStats ? formatBytes(val) : '—'}
                          </span>
                        </div>
                      )
                    })}
                  </div>
                </div>

                <h3 className="nf-group-label">缓存与历史快照清理</h3>
                <div className="nf-card">
                  {[
                    [
                      'browserCache',
                      '内置浏览器网页与图片缓存',
                      '保留所有网站登录态（不会清除 Cookie 与本地登录状态）',
                      browserCacheBytes,
                      '浏览器缓存',
                    ],
                    [
                      'snapshots',
                      '文稿历史快照与内部恢复站',
                      '清理各工作区历史版本与恢复站副本，绝不触碰正文文稿与活跃会话',
                      snapshotsBytes,
                      '历史快照与恢复站',
                    ],
                    [
                      'temp',
                      '工具长输出临时缓存',
                      '清理工具调用产生的临时溢出文件',
                      tempBytes,
                      '临时缓存',
                    ],
                  ].map(([target, title, desc, bytes, shortLabel]) => {
                    const busy = cleaningTarget === target
                    const disabled = !storageStats || bytes <= 0 || !!cleaningTarget || storageLoading
                    return (
                      <div key={target} className="nf-card-row">
                        <div className="nf-card-meta">
                          <span className="nf-label">{title}</span>
                          <span className="nf-desc">{desc}</span>
                        </div>
                        <div className="nf-storage-clean-right">
                          <span className="nf-storage-size">{storageStats ? formatBytes(bytes) : '—'}</span>
                          <button
                            type="button"
                            className="nf-btn-soft"
                            disabled={disabled}
                            onClick={() => handleCleanStorage(target, shortLabel)}
                          >
                            {busy ? '清理中…' : '清理'}
                          </button>
                        </div>
                      </div>
                    )
                  })}
                </div>

                <h3 className="nf-group-label">存储位置</h3>
                <div className="nf-card">
                  <div className="nf-card-row">
                    <div className="nf-card-meta">
                      <span className="nf-label">本地数据目录{d.appInfo?.channel === 'test' ? '（隔离测试通道）' : ''}</span>
                      <span className="nf-desc">{d.appInfo?.dataDir ? <code>{d.appInfo.dataDir}</code> : '所有稿件、语料与对话历史均以开放格式保存在本机'}</span>
                    </div>
                    <button className="nf-btn-soft" type="button" onClick={() => d.call('folder')}>打开文件夹</button>
                  </div>
                  <div className="nf-card-row">
                    <div className="nf-card-meta">
                      <span className="nf-label">Obsidian 导出仓库目录</span>
                      <span className="nf-desc">导出 Markdown 时可一键写入你的 Obsidian 仓库</span>
                    </div>
                    <button className="nf-btn-soft" type="button" onClick={() => d.call('vault')}>选择目录</button>
                  </div>
                  {d.appInfo?.channel === 'test' && d.appInfo?.hasReleaseCorpus && (
                    <div className="nf-card-row">
                      <div className="nf-card-meta">
                        <span className="nf-label">从正式版只读导入语料副本</span>
                        <span className="nf-desc">仅读取正式版 Susie 语料并追加缺失条目到当前测试通道，绝不修改正式版任何文件</span>
                      </div>
                      <button className="nf-btn-soft accent" type="button" onClick={async () => {
                        try {
                          const res = await d.call('importReleaseCorpus')
                          const parts = []
                          if (res?.imported) parts.push(`已导入 ${res.imported} 条`)
                          if (res?.skipped) parts.push(`跳过重复 ${res.skipped} 条`)
                          if (res?.failed) parts.push(`失败 ${res.failed} 条`)
                          toast(parts.length ? parts.join(' · ') : '没有需要导入的新语料')
                          refreshStorageStats()
                        } catch (e) { toast(e?.message || '导入失败') }
                      }}>导入副本</button>
                    </div>
                  )}
                </div>

                <h3 className="nf-group-label">应用通道与版本</h3>
                <div className="nf-card">
                  <div className="nf-card-row">
                    <div className="nf-card-meta">
                      <span className="nf-label">{d.appInfo?.displayName || 'Susie'}</span>
                      <span className="nf-desc">当前通道：{d.appInfo?.channel === 'release' ? '正式版' : '隔离测试通道'}</span>
                    </div>
                    <span className="nf-status-dot">
                      {d.appInfo?.version ? `v${d.appInfo.version}` : (d.appInfo?.channel || 'dev')}
                    </span>
                  </div>
                </div>
              </>
            )
          })()}
          {tab === 'auto' && <SettingsAutoTab />}

          {tab === 'im' && <SettingsImTab />}
        </div>
      </main>
    </div>
  )
}

function normalizePublishStatus(raw) {
  const s = raw && typeof raw === 'object' ? raw : {}
  const target = ['auto', 'ego', 'builtin'].includes(s.target) ? s.target : 'auto'
  return {
    enabled: s.enabled !== false,
    target,
    taskSpaceName: s.taskSpaceName || 'noeflare-publish',
    egoAvailable: Boolean(s.egoAvailable),
    egoPath: typeof s.egoPath === 'string' ? s.egoPath : '',
    platforms: s.platforms || null,
  }
}

function SettingsAutoTab() {
  const [status, setStatus] = useState(() => normalizePublishStatus(null))
  const [loading, setLoading] = useState(false)
  const [degraded, setDegraded] = useState('')
  const [saving, setSaving] = useState(false)
  const [openingId, setOpeningId] = useState('')

  const refresh = useCallback(async () => {
    if (!noe.connected) {
      setDegraded('当前尚未连接到 Hearth 内核，浏览器分发状态将在连接后自动同步。')
      return
    }
    setLoading(true)
    try {
      const res = await noe.request('publish.status')
      setStatus(normalizePublishStatus(res))
      setDegraded('')
    } catch (e) {
      setDegraded(e?.message || '浏览器分发服务暂不可用，请确认后端已启用。')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    refresh()
  }, [refresh])

  const updateConfig = async patch => {
    const prev = status
    setStatus(s => ({ ...s, ...patch }))
    if (!noe.connected) {
      toast('Hearth 未连接，暂时无法保存设置')
      setStatus(prev)
      return
    }
    setSaving(true)
    try {
      const res = await noe.request('publish.configure', patch)
      if (res && typeof res === 'object') setStatus(normalizePublishStatus(res))
      setDegraded('')
    } catch (e) {
      setStatus(prev)
      toast(e?.message || '保存浏览器分发配置失败')
    } finally {
      setSaving(false)
    }
  }

  const openPlatform = async (platformId, label, buttonKey = platformId) => {
    if (!noe.connected) {
      toast('Hearth 未连接，无法打开浏览器页面')
      return
    }
    setOpeningId(buttonKey)
    try {
      await noe.request('publish.openPlatform', { platformId })
      toast(`已打开${label}`)
    } catch (e) {
      toast(e?.message || `打开${label}失败`)
    } finally {
      setOpeningId('')
    }
  }

  const remoteList = Array.isArray(status.platforms) ? status.platforms : null
  const remoteMap = !remoteList && status.platforms && typeof status.platforms === 'object' ? status.platforms : null

  const platforms = PUBLISH_PLATFORMS.map(base => {
    const remote = remoteList
      ? remoteList.find(p => (p?.id || p?.platformId) === base.id)
      : remoteMap?.[base.id]
    return {
      ...base,
      name: remote?.name || base.name,
      url: remote?.loginUrl || remote?.url || '',
      disabled: remote?.enabled === false,
    }
  })

  return (
    <>
      <h2 className="nf-sec-title">自动操作</h2>
      <p className="nf-sec-intro">通过浏览器自动化协助多平台半自动分发与草稿填充，不接管你的系统鼠标或键盘。</p>

      {degraded && (
        <div className="nf-auto-notice" role="status">
          <AlertCircle size={14} />
          <span>{degraded}</span>
          <button type="button" className="nf-btn-soft" disabled={loading} onClick={refresh}>重试</button>
        </div>
      )}

      <div className="nf-card">
        <div className="nf-card-row">
          <div className="nf-card-meta">
            <span className="nf-label">启用半自动多平台分发</span>
            <span className="nf-desc">在写作工作台开启「分发」入口，清理引用标记后一键填充到各平台草稿页</span>
          </div>
          <Toggle
            checked={status.enabled}
            label="启用半自动多平台分发"
            onChange={v => updateConfig({ enabled: v })}
          />
        </div>
        <div className="nf-card-row">
          <div className="nf-card-meta">
            <span className="nf-label">浏览器引擎</span>
            <span className="nf-desc">优先复用 ego lite 登录态，不可用时自动回退到内置浏览器</span>
          </div>
          <SegmentedControl
            ariaLabel="浏览器引擎"
            value={status.target}
            onChange={v => { if (!saving) updateConfig({ target: v }) }}
            options={[
              ['auto', '自动优先'],
              ['ego', '仅 ego lite'],
              ['builtin', '仅内置浏览器'],
            ]}
          />
        </div>
      </div>

      <h3 className="nf-group-label">浏览器环境</h3>
      <div className="nf-card">
        <div className="nf-card-row">
          <div className="nf-auto-ego-wrap">
            <span className={'nf-auto-ego-ico' + (status.egoAvailable ? ' ok' : '')}>
              <Globe size={16} />
            </span>
            <div className="nf-card-meta">
              <div className="nf-auto-title-line">
                <span className="nf-label">ego lite 浏览器</span>
                <span className={'nf-status-dot' + (status.egoAvailable ? ' ok' : '')}>
                  {loading && !degraded ? '探测中…' : (status.egoAvailable ? '已检测到' : '未安装')}
                </span>
              </div>
              <span className="nf-desc">
                {status.egoAvailable
                  ? (status.egoPath ? <code>{status.egoPath}</code> : `已就绪 · 任务空间 ${status.taskSpaceName}`)
                  : '未在本机检测到 ego-browser；仍可使用内置浏览器完成草稿填充与剪贴板兜底'}
              </span>
            </div>
          </div>
          <div className="nf-auto-acts">
            <button
              type="button"
              className={'nf-storage-refresh' + (loading ? ' is-spinning' : '')}
              title="重新探测浏览器环境"
              aria-label="重新探测浏览器环境"
              disabled={loading}
              onClick={refresh}
            >
              <RefreshCw size={14} />
            </button>
            <button
              type="button"
              className="nf-btn-soft"
              disabled={!!openingId}
              onClick={() => openPlatform('wechat_mp', '创作者登录空间', 'space')}
            >
              <ExternalLink size={13} />
              <span>{openingId === 'space' ? '打开中…' : '打开创作者登录空间'}</span>
            </button>
          </div>
        </div>
      </div>

      <h3 className="nf-group-label">平台登录就绪</h3>
      <div className="nf-card">
        {platforms.map(p => (
          <div key={p.id} className="nf-card-row nf-auto-plat-row">
            <div className="nf-auto-plat-main">
              <span className="nf-auto-plat-badge" style={{ background: `color-mix(in srgb, ${p.color} 12%, transparent)`, color: p.color }}>
                {p.short.slice(0, 2)}
              </span>
              <div className="nf-card-meta">
                <div className="nf-auto-title-line">
                  <span className="nf-label">{p.name}</span>
                </div>
                <span className="nf-desc">{p.desc}</span>
              </div>
            </div>
            <button
              type="button"
              className="nf-btn-soft"
              disabled={!!openingId}
              onClick={() => openPlatform(p.id, `${p.name}登录页`)}
            >
              <ExternalLink size={13} />
              <span>{openingId === p.id ? '打开中…' : '打开登录 / 校验页'}</span>
            </button>
          </div>
        ))}
      </div>

      <p className="nf-auto-footnote">仅自动填充草稿，不会替你点击最终发布按钮</p>
    </>
  )
}

function normalizeImStatus(raw) {
  const s = raw && typeof raw === 'object' ? raw : {}
  const routing = s.routing && typeof s.routing === 'object' ? s.routing : {}
  const channels = s.channels && typeof s.channels === 'object' ? s.channels : {}
  const wx = s.wechat || channels.wechat || {}
  const fs = s.feishu || channels.feishu || {}
  const wc = s.wecom || channels.wecom || {}
  const mode = ['dual', 'corpus_only', 'chat_only'].includes(routing.mode || s.mode)
    ? (routing.mode || s.mode)
    : 'dual'
  return {
    routing: {
      mode,
      defaultTag: String(routing.defaultTag ?? s.defaultTag ?? ''),
    },
    wechat: {
      connected: Boolean(wx.configured || wx.accountId || wx.state === 'connected' || wx.state === 'connecting'),
      enabled: Boolean(wx.enabled),
      running: Boolean(wx.state === 'connected' || wx.state === 'connecting'),
      ownerUserId: String(wx.ownerUserId || wx.accountId || ''),
      expired: Boolean(wx.state === 'expired'),
      error: String(wx.error || wx.lastError || ''),
    },
    feishu: {
      connected: Boolean(fs.state === 'connected'),
      configured: Boolean(fs.configured || fs.appId || fs.hasSecret),
      enabled: Boolean(fs.enabled),
      appId: String(fs.appId || ''),
      domain: String(fs.domain || 'https://open.feishu.cn'),
      allowedOpenIds: Array.isArray(fs.allowedOpenIds)
        ? fs.allowedOpenIds
        : (typeof fs.allowedOpenIds === 'string' && fs.allowedOpenIds.trim()
            ? fs.allowedOpenIds.split(/[\s,;，；]+/).filter(Boolean)
            : []),
      hasSecret: Boolean(fs.hasSecret || fs.configured),
      reusedPluginSecret: Boolean(fs.reusedPluginSecret),
      error: String(fs.error || fs.lastError || ''),
    },
    wecom: {
      configured: Boolean(wc.configured || wc.enabled || wc.state === 'connected'),
      enabled: Boolean(wc.enabled),
      webhookHint: String(wc.webhookHint || ''),
      error: String(wc.error || wc.lastError || ''),
    },
    recentLogs: Array.isArray(s.recentLogs) ? s.recentLogs : [],
  }
}

function qrImageSrc(qr) {
  if (!qr) return ''
  if (typeof qr.qrDataUrl === 'string' && qr.qrDataUrl.trim()) return qr.qrDataUrl
  if (typeof qr.qrSvg === 'string' && qr.qrSvg.trim()) {
    return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(qr.qrSvg)}`
  }
  return ''
}

function formatLogTime(val) {
  if (!val) return ''
  const dObj = typeof val === 'number' ? new Date(val) : new Date(String(val))
  if (Number.isNaN(dObj.getTime())) return String(val)
  return dObj.toLocaleTimeString('zh-CN', { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' })
}

function channelLabel(ch) {
  if (ch === 'wechat') return '个人微信'
  if (ch === 'feishu') return '飞书'
  if (ch === 'wecom') return '企业微信'
  return String(ch || '消息')
}

function SettingsImTab() {
  const [status, setStatus] = useState(() => normalizeImStatus(null))
  const [defaultTag, setDefaultTag] = useState('')
  const [loading, setLoading] = useState(false)
  const [degraded, setDegraded] = useState('')
  const [busyAction, setBusyAction] = useState('')
  const [logsOpen, setLogsOpen] = useState(false)

  // WeChat QR modal state
  const [wxModalOpen, setWxModalOpen] = useState(false)
  const [wxQr, setWxQr] = useState(null)
  const [wxQrState, setWxQrState] = useState('idle') // idle | loading | wait | scaned | confirmed | expired | error
  const [wxQrMsg, setWxQrMsg] = useState('')
  const qrTimerRef = useRef(null)
  const qrEpochRef = useRef(0)

  // Feishu modal state
  const [feishuOpen, setFeishuOpen] = useState(false)
  const [feishuForm, setFeishuForm] = useState({
    appId: '',
    appSecret: '',
    domain: 'https://open.feishu.cn',
    allowedOpenIdsText: '',
  })

  // WeCom modal state
  const [wecomOpen, setWecomOpen] = useState(false)
  const [wecomUrl, setWecomUrl] = useState('')

  const applyStatus = useCallback(raw => {
    const next = normalizeImStatus(raw)
    setStatus(next)
    setDefaultTag(next.routing.defaultTag)
    setDegraded('')
  }, [])

  const refresh = useCallback(async () => {
    if (!noe.connected) {
      setDegraded('当前尚未连接到 Hearth 内核，IM 机器人状态将在连接后自动同步。')
      return
    }
    setLoading(true)
    try {
      const res = await noe.request('im.status')
      applyStatus(res)
    } catch (e) {
      setDegraded(e?.message || 'IM 机器人服务暂不可用，请确认后端已启用。')
    } finally {
      setLoading(false)
    }
  }, [applyStatus])

  const stopQrPolling = useCallback(() => {
    qrEpochRef.current += 1
    if (qrTimerRef.current) {
      clearTimeout(qrTimerRef.current)
      qrTimerRef.current = null
    }
  }, [])

  useEffect(() => {
    refresh()
    const onImUpdated = e => {
      const detail = e?.detail
      if (detail && typeof detail === 'object' && (detail.wechat || detail.feishu || detail.wecom || detail.routing)) {
        applyStatus(detail)
      } else {
        refresh()
      }
    }
    window.addEventListener('nf-im-updated', onImUpdated)
    return () => {
      window.removeEventListener('nf-im-updated', onImUpdated)
      stopQrPolling()
    }
  }, [refresh, applyStatus, stopQrPolling])

  const pollWechatQr = useCallback((qrcode, epoch) => {
    qrTimerRef.current = setTimeout(async () => {
      if (epoch !== qrEpochRef.current) return
      try {
        const res = await noe.request('im.wechatPollQr', { qrcode })
        if (epoch !== qrEpochRef.current) return
        const st = String(res?.status || 'wait').toLowerCase()
        if (st === 'confirmed' || st === 'bound' || st === 'ok') {
          stopQrPolling()
          setWxQrState('confirmed')
          setWxQrMsg('已绑定，后台长轮询已启动')
          toast('个人微信已成功绑定')
          refresh()
          return
        }
        if (st === 'expired') {
          stopQrPolling()
          setWxQrState('expired')
          setWxQrMsg('二维码已过期，请点击重试重新获取')
          return
        }
        if (st === 'scaned' || st === 'scanned' || st === 'confirming') {
          setWxQrState('scaned')
          setWxQrMsg('已在手机扫码，请在手机上点击确认登录')
        } else {
          setWxQrState('wait')
          setWxQrMsg('请使用微信扫描上方二维码')
        }
        pollWechatQr(qrcode, epoch)
      } catch (e) {
        if (epoch !== qrEpochRef.current) return
        setWxQrState('wait')
        setWxQrMsg(e?.message ? `等待响应：${e.message}` : '等待扫码中…')
        pollWechatQr(qrcode, epoch)
      }
    }, 2000)
  }, [stopQrPolling, refresh])

  const startWechatQr = useCallback(async () => {
    stopQrPolling()
    const epoch = qrEpochRef.current
    if (!noe.connected) {
      setWxQrState('error')
      setWxQrMsg('Hearth 未连接，暂时无法获取二维码')
      return
    }
    setWxQr(null)
    setWxQrState('loading')
    setWxQrMsg('正在获取登录二维码…')
    try {
      const res = await noe.request('im.wechatStartQr')
      if (epoch !== qrEpochRef.current) return
      const qrcode = res?.qrcode || ''
      const src = qrImageSrc(res)
      if (!qrcode || !src) {
        setWxQrState('error')
        setWxQrMsg('未返回有效二维码，请稍后重试')
        return
      }
      setWxQr(res)
      setWxQrState('wait')
      setWxQrMsg('请使用微信扫描上方二维码')
      pollWechatQr(qrcode, epoch)
    } catch (e) {
      if (epoch !== qrEpochRef.current) return
      setWxQrState('error')
      setWxQrMsg(e?.message || '获取二维码失败，请重试')
    }
  }, [stopQrPolling, pollWechatQr])

  const openWechatModal = () => {
    setWxModalOpen(true)
    startWechatQr()
  }

  const closeWechatModal = () => {
    stopQrPolling()
    setWxModalOpen(false)
  }

  const updateRouting = async patch => {
    if (!noe.connected) {
      toast('Hearth 未连接，无法保存路由策略')
      return
    }
    const next = {
      mode: patch.mode ?? status.routing.mode,
      defaultTag: (patch.defaultTag ?? defaultTag).trim(),
    }
    setBusyAction('routing')
    try {
      const res = await noe.request('im.updateRouting', next)
      if (res && typeof res === 'object' && (res.routing || res.wechat || res.feishu || res.wecom)) {
        applyStatus(res)
      } else {
        setStatus(s => ({ ...s, routing: next }))
        setDefaultTag(next.defaultTag)
      }
      toast('已保存消息路由策略')
    } catch (e) {
      toast(e?.message || '保存路由策略失败')
    } finally {
      setBusyAction('')
    }
  }

  const toggleWechat = async enabled => {
    if (!noe.connected) return toast('Hearth 未连接')
    setBusyAction('wx-toggle')
    try {
      const res = await noe.request('im.wechatToggle', { enabled })
      if (res && typeof res === 'object' && res.wechat) applyStatus(res)
      else await refresh()
      toast(enabled ? '已启用个人微信机器人' : '已暂停个人微信机器人')
    } catch (e) {
      toast(e?.message || '切换微信状态失败')
    } finally {
      setBusyAction('')
    }
  }

  const disconnectWechat = async () => {
    const ok = await dialog('断开个人微信？', '将清除本机钥匙串中的微信登录凭证并停止后台长轮询，之后需要重新扫码绑定。', '确认断开')
    if (!ok) return
    setBusyAction('wx-disconnect')
    try {
      await noe.request('im.wechatDisconnect')
      await refresh()
      toast('已断开个人微信')
    } catch (e) {
      toast(e?.message || '断开失败')
    } finally {
      setBusyAction('')
    }
  }

  const openFeishuModal = () => {
    setFeishuForm({
      appId: status.feishu.appId || '',
      appSecret: '',
      domain: FEISHU_DOMAINS.some(x => x.value === status.feishu.domain)
        ? status.feishu.domain
        : 'https://open.feishu.cn',
      allowedOpenIdsText: (status.feishu.allowedOpenIds || []).join(', '),
    })
    setFeishuOpen(true)
  }

  const saveFeishu = async () => {
    const appId = feishuForm.appId.trim()
    if (!appId) return toast('请填写飞书 App ID')
    const allowedOpenIds = feishuForm.allowedOpenIdsText
      .split(/[\s,;，；]+/)
      .map(s => s.trim())
      .filter(Boolean)
    const payload = {
      appId,
      domain: feishuForm.domain,
      allowedOpenIds,
      enabled: true,
    }
    if (feishuForm.appSecret.trim()) payload.appSecret = feishuForm.appSecret.trim()
    setBusyAction('feishu-save')
    try {
      await noe.request('im.feishuSave', payload)
      setFeishuOpen(false)
      await refresh()
      toast('已保存飞书 / Lark 机器人配置')
    } catch (e) {
      toast(e?.message || '保存飞书配置失败')
    } finally {
      setBusyAction('')
    }
  }

  const disconnectFeishu = async () => {
    const ok = await dialog('断开飞书 / Lark？', '将断开长连接并移除 IM 专用密钥（不影响已安装的飞书插件）。', '确认断开')
    if (!ok) return
    setBusyAction('feishu-disconnect')
    try {
      await noe.request('im.feishuDisconnect')
      setFeishuOpen(false)
      await refresh()
      toast('已断开飞书 / Lark 机器人')
    } catch (e) {
      toast(e?.message || '断开失败')
    } finally {
      setBusyAction('')
    }
  }

  const openWecomModal = () => {
    setWecomUrl('')
    setWecomOpen(true)
  }

  const saveWecom = async () => {
    const webhookUrl = wecomUrl.trim()
    if (!webhookUrl && !status.wecom.configured) return toast('请填写企业微信群机器人 Webhook URL')
    if (!webhookUrl) {
      setWecomOpen(false)
      return
    }
    setBusyAction('wecom-save')
    try {
      await noe.request('im.wecomSave', { webhookUrl, enabled: true })
      setWecomOpen(false)
      setWecomUrl('')
      await refresh()
      toast('已安全保存企业微信 Webhook')
    } catch (e) {
      toast(e?.message || '保存企业微信配置失败')
    } finally {
      setBusyAction('')
    }
  }

  const testWecom = async () => {
    const webhookUrl = wecomUrl.trim()
    if (!webhookUrl && !status.wecom.configured) return toast('请先填写 Webhook URL')
    setBusyAction('wecom-test')
    try {
      await noe.request('im.wecomTest', webhookUrl ? { webhookUrl } : {})
      toast('已发送测试消息到企业微信群')
    } catch (e) {
      toast(e?.message || '测试消息发送失败')
    } finally {
      setBusyAction('')
    }
  }

  const disconnectWecom = async () => {
    const ok = await dialog('断开企业微信？', '将清除钥匙串中的群机器人 Webhook 地址。', '确认断开')
    if (!ok) return
    setBusyAction('wecom-disconnect')
    try {
      await noe.request('im.wecomDisconnect')
      setWecomOpen(false)
      await refresh()
      toast('已断开企业微信群机器人')
    } catch (e) {
      toast(e?.message || '断开失败')
    } finally {
      setBusyAction('')
    }
  }

  const wxImg = qrImageSrc(wxQr)
  const wxConnected = status.wechat.connected && !status.wechat.expired
  const fsConnected = status.feishu.connected
  const fsConfigured = status.feishu.configured
  const wcConfigured = status.wecom.configured
  const logs = status.recentLogs

  return (
    <>
      <div className="nf-sec-head-row">
        <h2 className="nf-sec-title" style={{ margin: 0 }}>IM 机器人</h2>
        <button
          type="button"
          className={'nf-storage-refresh' + (loading ? ' is-spinning' : '')}
          title="刷新连接状态"
          aria-label="刷新连接状态"
          disabled={loading}
          onClick={refresh}
        >
          <RefreshCw size={14} />
        </button>
      </div>
      <p className="nf-sec-intro">零服务器直连手机微信、飞书与企业微信群，随时摘录语料或与 Noe 对话。所有凭证仅存于本机系统钥匙串。</p>

      {degraded && (
        <div className="nf-auto-notice" role="status">
          <AlertCircle size={14} />
          <span>{degraded}</span>
          <button type="button" className="nf-btn-soft" disabled={loading} onClick={refresh}>重试</button>
        </div>
      )}

      <h3 className="nf-group-label">消息路由策略</h3>
      <div className="nf-card">
        <div className="nf-card-row">
          <div className="nf-card-meta">
            <span className="nf-label">收到消息时</span>
            <span className="nf-desc">
              {status.routing.mode === 'dual' && '以 #、摘：、语料：开头或纯链接自动入库，其余消息对话 Noe'}
              {status.routing.mode === 'corpus_only' && '所有入站消息均直接收入语料库'}
              {status.routing.mode === 'chat_only' && '所有入站消息均转发给 Noe 当前会话'}
            </span>
          </div>
          <SegmentedControl
            ariaLabel="消息路由策略"
            value={status.routing.mode}
            onChange={mode => updateRouting({ mode })}
            options={[
              ['dual', '双模自动分流'],
              ['corpus_only', '仅收语料'],
              ['chat_only', '仅对话 Noe'],
            ]}
          />
        </div>
        <div className="nf-card-row">
          <div className="nf-card-meta">
            <span className="nf-label">默认语料标签</span>
            <span className="nf-desc">通过 IM 收入语料时自动附带，留空则不加默认标签</span>
          </div>
          <div className="nf-im-tag-wrap">
            <input
              type="text"
              className="nf-input-sm"
              placeholder="例如：灵感"
              value={defaultTag}
              onChange={e => setDefaultTag(e.target.value)}
              onBlur={() => {
                if (defaultTag.trim() !== status.routing.defaultTag.trim()) {
                  updateRouting({ defaultTag })
                }
              }}
              onKeyDown={e => {
                if (e.key === 'Enter') e.currentTarget.blur()
              }}
            />
            <button
              type="button"
              className="nf-btn-soft"
              disabled={busyAction === 'routing' || defaultTag.trim() === status.routing.defaultTag.trim()}
              onClick={() => updateRouting({ defaultTag })}
            >
              保存
            </button>
          </div>
        </div>
      </div>

      <h3 className="nf-group-label">消息应用</h3>
      <div className="nf-card">
        {/* 个人微信 */}
        <div className="nf-card-row nf-im-app-row">
          <div className="nf-im-app-main">
            <span className="nf-im-app-ico wechat"><MessageCircle size={17} /></span>
            <div className="nf-card-meta">
              <div className="nf-auto-title-line">
                <span className="nf-label">个人微信</span>
                <span className="nf-plugin-badge">iLink 扫码</span>
                <span className={'nf-status-dot' + (wxConnected && status.wechat.enabled ? ' ok' : (status.wechat.expired ? ' warn' : ''))}>
                  {status.wechat.expired
                    ? '会话过期'
                    : (wxConnected ? (status.wechat.enabled ? '已连接' : '已暂停') : '未绑定')}
                </span>
              </div>
              <span className="nf-desc">
                {status.wechat.expired
                  ? '登录态已失效，请重新扫码绑定'
                  : (wxConnected
                      ? (status.wechat.ownerUserId ? `已绑定账号 ${status.wechat.ownerUserId}` : '仅接收绑定本人的私聊消息')
                      : '扫码即可绑定个人微信，无需公网服务器')}
              </span>
            </div>
          </div>
          <div className="nf-im-app-acts">
            {wxConnected && (
              <Toggle
                checked={status.wechat.enabled}
                label="启用个人微信"
                onChange={toggleWechat}
              />
            )}
            <button type="button" className="nf-btn-soft" onClick={openWechatModal}>
              <QrCode size={13} />
              <span>{wxConnected ? '重新扫码' : '扫码绑定'}</span>
            </button>
            {(wxConnected || status.wechat.expired) && (
              <button
                type="button"
                className="nf-btn-soft danger"
                disabled={busyAction === 'wx-disconnect'}
                onClick={disconnectWechat}
              >
                <Unplug size={13} />
                <span>断开</span>
              </button>
            )}
          </div>
        </div>

        {/* 飞书 / Lark */}
        <div className="nf-card-row nf-im-app-row">
          <div className="nf-im-app-main">
            <span className="nf-im-app-ico feishu"><MessageSquare size={17} /></span>
            <div className="nf-card-meta">
              <div className="nf-auto-title-line">
                <span className="nf-label">飞书 / Lark</span>
                <span className="nf-plugin-badge">长连接</span>
                <span className={'nf-status-dot' + (fsConnected ? ' ok' : (status.feishu.error ? ' err' : ''))}>
                  {fsConnected ? '已连接' : (status.feishu.error ? '连接异常' : (fsConfigured ? '已配置' : '未配置'))}
                </span>
              </div>
              <span className="nf-desc">
                {status.feishu.error
                  ? status.feishu.error
                  : (fsConfigured
                      ? `App ID: ${status.feishu.appId}${status.feishu.domain.includes('larksuite') ? ' · Lark 国际版' : ' · 飞书国内版'}`
                      : 'WebSocket 长连接收发消息，支持复用已安装飞书插件密钥')}
              </span>
            </div>
          </div>
          <div className="nf-im-app-acts">
            <button type="button" className="nf-btn-soft" onClick={openFeishuModal}>
              <SlidersHorizontal size={13} />
              <span>{fsConfigured ? '管理' : '配置'}</span>
            </button>
            {fsConfigured && (
              <button
                type="button"
                className="nf-btn-soft danger"
                disabled={busyAction === 'feishu-disconnect'}
                onClick={disconnectFeishu}
              >
                <Unplug size={13} />
                <span>断开</span>
              </button>
            )}
          </div>
        </div>

        {/* 企业微信 */}
        <div className="nf-card-row nf-im-app-row">
          <div className="nf-im-app-main">
            <span className="nf-im-app-ico wecom"><Users size={17} /></span>
            <div className="nf-card-meta">
              <div className="nf-auto-title-line">
                <span className="nf-label">企业微信</span>
                <span className="nf-plugin-badge">Webhook</span>
                <span className={'nf-status-dot' + (wcConfigured ? ' ok' : '')}>
                  {wcConfigured ? '已配置' : '未配置'}
                </span>
              </div>
              <span className="nf-desc">
                {wcConfigured
                  ? (status.wecom.webhookHint ? `已绑定 ${status.wecom.webhookHint}` : '已安全保存群机器人 Webhook，Noe 可主动推送消息')
                  : '配置群机器人 Webhook，支持测试发送与 Noe 主动推送'}
              </span>
            </div>
          </div>
          <div className="nf-im-app-acts">
            <button type="button" className="nf-btn-soft" onClick={openWecomModal}>
              <SlidersHorizontal size={13} />
              <span>{wcConfigured ? '管理' : '配置'}</span>
            </button>
            {wcConfigured && (
              <button
                type="button"
                className="nf-btn-soft danger"
                disabled={busyAction === 'wecom-disconnect'}
                onClick={disconnectWecom}
              >
                <Unplug size={13} />
                <span>断开</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {logs.length > 0 && (
        <div className="nf-card nf-collapse-card">
          <button
            type="button"
            className="nf-card-row clickable nf-collapse-trigger"
            onClick={() => setLogsOpen(v => !v)}
          >
            <div className="nf-card-meta">
              <span className="nf-label">最近消息记录</span>
              <span className="nf-desc">保留最近 {logs.length} 条入站与推送摘要（不含任何密钥）</span>
            </div>
            <span className="nf-collapse-meta">
              <span>{logsOpen ? '收起' : '展开'}</span>
              {logsOpen ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
            </span>
          </button>
          {logsOpen && (
            <div className="nf-collapse-body nf-im-logs">
              {logs.map((item, idx) => (
                <div key={item?.id || idx} className="nf-im-log-row">
                  <span className="nf-im-log-time">{formatLogTime(item?.at || item?.time || item?.ts)}</span>
                  <span className="nf-im-log-ch">{channelLabel(item?.channel)}</span>
                  <span className="nf-im-log-text">{item?.summary || item?.text || item?.message || '—'}</span>
                  {item?.action && <span className="nf-plugin-badge">{item.action}</span>}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* 个人微信扫码绑定 Radix Dialog */}
      <Dialog.Root open={wxModalOpen} onOpenChange={open => { if (!open) closeWechatModal() }}>
        <Dialog.Portal>
          <Dialog.Overlay className="nf-radix-backdrop" />
          <Dialog.Content className="nf-radix-dialog nf-settings-dialog nf-im-dialog-sm">
            <div className="nf-sd-head">
              <div className="nf-sd-title-wrap">
                <span className="nf-im-app-ico wechat sm"><MessageCircle size={15} /></span>
                <div>
                  <Dialog.Title className="nf-sd-title">扫码绑定个人微信</Dialog.Title>
                  <div className="nf-sd-sub">Tencent iLink · 凭证加密存本机钥匙串</div>
                </div>
              </div>
              <Dialog.Close asChild>
                <button type="button" className="nf-sd-close" aria-label="关闭"><X size={16} /></button>
              </Dialog.Close>
            </div>
            <div className="nf-sd-body nf-im-qr-body">
              <div className={'nf-im-qr-box' + (wxQrState === 'confirmed' ? ' is-done' : '')}>
                {wxQrState === 'loading' && <div className="nf-im-qr-placeholder">正在生成二维码…</div>}
                {wxQrState === 'confirmed' && (
                  <div className="nf-im-qr-done">
                    <CheckCircle2 size={38} />
                    <strong>已绑定</strong>
                  </div>
                )}
                {wxQrState !== 'loading' && wxQrState !== 'confirmed' && wxImg && (
                  <img
                    src={wxImg}
                    alt="微信绑定二维码"
                    className={wxQrState === 'expired' ? 'is-expired' : ''}
                  />
                )}
                {(wxQrState === 'error' || (wxQrState === 'expired' && !wxImg)) && (
                  <div className="nf-im-qr-placeholder">二维码不可用</div>
                )}
              </div>

              <div className={'nf-im-qr-status is-' + wxQrState}>
                {wxQrState === 'wait' && '等待扫码'}
                {wxQrState === 'scaned' && '请在手机确认'}
                {wxQrState === 'confirmed' && '已绑定'}
                {wxQrState === 'expired' && '二维码已过期（点重试）'}
                {wxQrState === 'loading' && '准备中…'}
                {wxQrState === 'error' && '获取失败'}
              </div>
              {wxQrMsg && <p className="nf-im-qr-msg">{wxQrMsg}</p>}
            </div>
            <div className="nf-sd-foot">
              <div className="nf-sd-foot-left">
                {(wxQrState === 'expired' || wxQrState === 'error') && (
                  <button type="button" className="nf-btn-soft accent" onClick={startWechatQr}>
                    <RotateCw size={13} />
                    <span>重试</span>
                  </button>
                )}
              </div>
              <div className="nf-sd-foot-right">
                <button type="button" className="nf-btn-soft" onClick={closeWechatModal}>
                  {wxQrState === 'confirmed' ? '完成' : '关闭'}
                </button>
              </div>
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>

      {/* 飞书 / Lark 配置 Radix Dialog */}
      <Dialog.Root open={feishuOpen} onOpenChange={setFeishuOpen}>
        <Dialog.Portal>
          <Dialog.Overlay className="nf-radix-backdrop" />
          <Dialog.Content className="nf-radix-dialog nf-settings-dialog">
            <div className="nf-sd-head">
              <div className="nf-sd-title-wrap">
                <span className="nf-im-app-ico feishu sm"><MessageSquare size={15} /></span>
                <div>
                  <Dialog.Title className="nf-sd-title">配置飞书 / Lark 机器人</Dialog.Title>
                  <div className="nf-sd-sub">WebSocket 长连接模式 · 无需公网回调地址</div>
                </div>
              </div>
              <Dialog.Close asChild>
                <button type="button" className="nf-sd-close" aria-label="关闭"><X size={16} /></button>
              </Dialog.Close>
            </div>
            <div className="nf-sd-body">
              <div className="nf-skill-form-grid">
                <label>
                  <span>App ID</span>
                  <input
                    type="text"
                    value={feishuForm.appId}
                    placeholder="cli_xxxxxxxxxx"
                    onChange={e => setFeishuForm(f => ({ ...f, appId: e.target.value }))}
                  />
                </label>
                <label>
                  <span>App Secret</span>
                  <input
                    type="password"
                    value={feishuForm.appSecret}
                    placeholder={status.feishu.hasSecret ? '已保存，留空保持不变' : '留空将复用飞书插件密钥'}
                    onChange={e => setFeishuForm(f => ({ ...f, appSecret: e.target.value }))}
                  />
                </label>
              </div>
              <label className="nf-skill-field">
                <span>服务区域</span>
                <select
                  value={feishuForm.domain}
                  onChange={e => setFeishuForm(f => ({ ...f, domain: e.target.value }))}
                >
                  {FEISHU_DOMAINS.map(opt => (
                    <option key={opt.value} value={opt.value}>{opt.label} · {opt.value}</option>
                  ))}
                </select>
              </label>
              <label className="nf-skill-field">
                <span>允许的 Open ID 白名单（可选）</span>
                <input
                  type="text"
                  value={feishuForm.allowedOpenIdsText}
                  placeholder="多个 ID 用逗号分隔，留空则允许应用可见成员"
                  onChange={e => setFeishuForm(f => ({ ...f, allowedOpenIdsText: e.target.value }))}
                />
              </label>
              <p className="nf-im-dialog-hint">
                留空 App Secret 时自动尝试复用已安装飞书插件密钥（<code>mcp:feishu:env:APP_SECRET</code>）。请在飞书开放平台开启「使用长连接接收事件」并订阅 <code>im.message.receive_v1</code>。
              </p>
            </div>
            <div className="nf-sd-foot">
              <div className="nf-sd-foot-left">
                {fsConfigured && (
                  <button
                    type="button"
                    className="nf-btn-soft danger"
                    disabled={busyAction === 'feishu-disconnect'}
                    onClick={disconnectFeishu}
                  >
                    断开
                  </button>
                )}
              </div>
              <div className="nf-sd-foot-right">
                <button type="button" className="nf-btn-soft" onClick={() => setFeishuOpen(false)}>取消</button>
                <button
                  type="button"
                  className="nf-btn-pill-primary"
                  disabled={busyAction === 'feishu-save'}
                  onClick={saveFeishu}
                >
                  {busyAction === 'feishu-save' ? '保存中…' : '保存并连接'}
                </button>
              </div>
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>

      {/* 企业微信 Webhook Radix Dialog */}
      <Dialog.Root open={wecomOpen} onOpenChange={setWecomOpen}>
        <Dialog.Portal>
          <Dialog.Overlay className="nf-radix-backdrop" />
          <Dialog.Content className="nf-radix-dialog nf-settings-dialog">
            <div className="nf-sd-head">
              <div className="nf-sd-title-wrap">
                <span className="nf-im-app-ico wecom sm"><Users size={15} /></span>
                <div>
                  <Dialog.Title className="nf-sd-title">配置企业微信群机器人</Dialog.Title>
                  <div className="nf-sd-sub">Webhook 仅存本机钥匙串，不落明文配置</div>
                </div>
              </div>
              <Dialog.Close asChild>
                <button type="button" className="nf-sd-close" aria-label="关闭"><X size={16} /></button>
              </Dialog.Close>
            </div>
            <div className="nf-sd-body">
              <label className="nf-skill-field">
                <span>群机器人 Webhook URL</span>
                <input
                  type="password"
                  value={wecomUrl}
                  placeholder={wcConfigured ? '已安全保存，输入新地址可覆盖' : 'https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=...'}
                  onChange={e => setWecomUrl(e.target.value)}
                />
              </label>
              <p className="nf-im-dialog-hint">
                在企业微信群聊中「添加群机器人」即可获得 Webhook 地址。保存后可让 Noe 通过工具主动向群内推送草稿或提醒。
              </p>
            </div>
            <div className="nf-sd-foot">
              <div className="nf-sd-foot-left">
                {wcConfigured && (
                  <button
                    type="button"
                    className="nf-btn-soft danger"
                    disabled={busyAction === 'wecom-disconnect'}
                    onClick={disconnectWecom}
                  >
                    断开
                  </button>
                )}
              </div>
              <div className="nf-sd-foot-right">
                <button
                  type="button"
                  className="nf-btn-soft"
                  disabled={busyAction === 'wecom-test'}
                  onClick={testWecom}
                >
                  <Send size={13} />
                  <span>{busyAction === 'wecom-test' ? '发送中…' : '发送测试'}</span>
                </button>
                <button type="button" className="nf-btn-soft" onClick={() => setWecomOpen(false)}>取消</button>
                <button
                  type="button"
                  className="nf-btn-pill-primary"
                  disabled={busyAction === 'wecom-save'}
                  onClick={saveWecom}
                >
                  {busyAction === 'wecom-save' ? '保存中…' : '保存'}
                </button>
              </div>
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </>
  )
}
