import React, { useCallback, useEffect, useRef, useState } from 'react'
import { ArrowLeft, Search, Cpu, Palette, Puzzle, Wrench, HardDrive, RefreshCw } from 'lucide-react'
import { IconSettings, IconNoeSpark } from './AppIcon.jsx'
import { desk as d } from './services/desk.js'
import { noe } from './hearth.js'
import { dialog, toast } from './ui.js'
import { getSplashPrefs } from './splash-themes.js'
import { notifyWorkbench } from './workbench/store.js'
import { SettingsGeneralTab, SettingsAppearanceTab } from './SettingsGeneralTab.jsx'
import { SettingsAiTab } from './SettingsAiTab.jsx'
import { SettingsMemoryTab, SettingsSkillsTab } from './SettingsSkillsMemoryTab.jsx'
import { SettingsToolsTab } from './SettingsExtensions.jsx'

const TABS = [
  ['general', '通用', IconSettings, '账号 名称 简介 步骤 折叠 收起 快捷键 录屏 OCR 权限'],
  ['appearance', '外观', Palette, '主题 浅色 深色 图标 字体 字号 行高 启动画面 排版'],
  ['memory', '创作偏好', IconNoeSpark, '档案 约定 AGENTS.md 提示词 文风 profile 语速 口播'],
  ['ai', '模型供应商', Cpu, '模型 DeepSeek Gemini Magpie 密钥 API 用量 上下文 1M 压缩 自定义'],
  ['plugins', '插件', Puzzle, '插件 技能 skill SKILL.md 飞书 QQ 邮箱 开关 导入 自定义 共享'],
  ['tools', '工具', Wrench, '工具 MCP 外部 内置 浏览器 联网 搜索 命令 终端 文件 语料 备注 权限 自主 协作'],
  ['storage', '存储空间', HardDrive, '存储 数据 目录 Obsidian 导出 副本 通道 版本'],
]

function resolveTabAlias(raw) {
  if (raw === 'skills') return { tab: 'plugins', pluginsMode: 'skills' }
  if (raw === 'privacy') return { tab: 'tools' }
  if (raw === 'capture') return { tab: 'storage' }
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
  const [theme, setTheme] = useState(d.db.theme || 'ink')
  const [iconStyle, setIconStyle] = useState(d.prefs.icon || 'core')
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
          {d.appInfo?.channel === 'release' ? `NoefLare ${d.appInfo.version}` : (d.appInfo?.displayName || 'noeflaretest')}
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
              iconStyle={iconStyle} setIconStyle={setIconStyle}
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
                        <span className="nf-desc">仅读取正式版 NoefLare 语料并追加缺失条目到当前测试通道，绝不修改正式版任何文件</span>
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
                      <span className="nf-label">{d.appInfo?.displayName || 'NoefLare'}</span>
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
        </div>
      </main>
    </div>
  )
}
