import React, { useEffect, useState } from 'react'
import {
  ArrowLeft, Search, Cpu, ShieldCheck, Check, Zap, Plus, Upload, Trash2, X, Plug, RefreshCw
} from 'lucide-react'
import { IconSettings, IconNoeSpark, IconCapture } from './AppIcon.jsx'
import { desk as d } from './main.js'
import { noe } from './hearth.js'
import { isWin, keychainLabel, fmtShortcut } from './platform.js'
import { toast, dialog } from './ui.js'
import { SegmentedControl } from './Primitives.jsx'
import { getActiveAccount } from './OnboardingGate.jsx'
import { getSplashPrefs } from './splash-themes.js'
import { SplashGallery } from './SplashGallery.jsx'

const TABS = [
  ['general', '通用与外观', IconSettings, '名称 简介 主题 浅色 深色 字体 字号 行高 步骤 折叠 收起'],
  ['ai', '模型与服务', Cpu, '模型 DeepSeek Gemini Magpie 密钥 API 用量 上下文 1M 压缩'],
  ['memory', '写作偏好', IconNoeSpark, '档案 约定 AGENTS.md 提示词 文风 profile'],
  ['skills', '技能与插件', Zap, '技能 skill SKILL.md 开关 导入 自定义 共享 MCP 插件'],
  ['privacy', '能力与权限', ShieldCheck, '联网 搜索 命令 终端 文件 浏览器 语料 备注 自主 语速'],
  ['capture', '语料捕捉与存储', IconCapture, '捕捉 OCR 截图 录屏 权限 快捷键 Obsidian 目录 数据']
]

const SAMPLE_PROFILE = `- 我偏爱克制、口语化、有具体画面感的中文表达
- 少用空洞的形容词与排比，直接从动作或场景切入
- 口播稿每句尽量不超过 20 个字，方便自然换气`

const SAMPLE_CONVENTION = `- 受众：对 AI 和高效创作感兴趣的独立创作者
- 口吻：像朋友面对面复盘，不端着、不说教
- 引用纪律：带引号的原话必须与语料库逐字一致`

function formatCtxLabel(tokens) {
  if (!tokens) return '1M'
  return tokens >= 1_000_000 ? `${Math.round(tokens / 1_000_000)}M` : `${Math.round(tokens / 1024)}K`
}

function Toggle({ checked, onChange, label }) {
  return (
    <button
      type="button"
      role="switch"
      aria-label={label}
      aria-checked={!!checked}
      className="nf-switch-toggle"
      onClick={() => onChange(!checked)}
    />
  )
}

export function SettingsView({ initialTab = 'general', onClose }) {
  const [tab, setTab] = useState(TABS.some(t => t[0] === initialTab) ? initialTab : 'general')
  useEffect(() => {
    if (initialTab && TABS.some(t => t[0] === initialTab)) setTab(initialTab)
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
  const [addingMcp, setAddingMcp] = useState(null) // null | { name, command, argsText }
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

  const [keyStatuses, setKeyStatuses] = useState({ deepseek: false, gemini: false })
  const [keyInput, setKeyInput] = useState('')
  const [keyTarget, setKeyTarget] = useState('deepseek')

  const [profileText, setProfileText] = useState('')
  const [conventionText, setConventionText] = useState('')
  const [skills, setSkills] = useState([])
  const [disabledSkills, setDisabledSkills] = useState(noe.settings?.disabledSkills || [])
  const [includeSharedSkills, setIncludeSharedSkills] = useState(noe.settings?.includeSharedSkills !== false)
  const [skillFilter, setSkillFilter] = useState('all') // 'all' | 'builtin' | 'custom' | 'shared'
  const [skillQuery, setSkillQuery] = useState('')
  const [editingSkill, setEditingSkill] = useState(null) // null | { isNew, scope, name, description, whenToUse, body, source, hasOverride }
  const [captureInfo, setCaptureInfo] = useState({ granted: false, mode: 'checking', platform: '' })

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
  }

  useEffect(() => {
    d.call('captureInfo').then(setCaptureInfo).catch(() => {})
    d.call('aiStatus', { provider: 'deepseek' }).then(st => {
      if (st?.statuses) setKeyStatuses({ deepseek: !!st.statuses.deepseek, gemini: !!st.statuses.gemini })
    }).catch(() => {})
    if (noe.connected) {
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
        setIncludeSharedSkills(s.includeSharedSkills !== false)
        if (s.permissions) setPerms(p => ({ ...p, ...s.permissions }))
      }).catch(() => {})
      noe.request('llm.usage').then(setUsage).catch(() => {})
      noe.request('llm.magpieStatus').then(setMagpieInfo).catch(() => setMagpieInfo({ available: false, message: '未能连接到本机 Magpie 网关（127.0.0.1:3425）', registered: [] }))
      noe.request('memory.read', { scope: 'profile' }).then(txt => setProfileText(typeof txt === 'string' ? txt : '')).catch(() => {})
      noe.request('memory.read', { scope: 'space', spaceId: noe.space?.id }).then(txt => setConventionText(typeof txt === 'string' ? txt : '')).catch(() => {})
      refreshSkills()
      refreshMcp()
    }
  }, [])

  const patchKernel = async (patch) => {
    if (!noe.connected) return
    try {
      noe.settings = await noe.request('settings.update', patch)
      window.dispatchEvent(new Event('noe-settings'))
    } catch (e) {
      toast(e?.message || '保存失败')
    }
  }

  const updatePref = async (patch) => {
    Object.assign(d.prefs, patch)
    await d.call('preferences', { ...d.prefs }).catch(() => {})
    window.dispatchEvent(new Event('workspace'))
  }

  const updateTheme = (next) => {
    setTheme(next)
    d.db.theme = next
    d.theme(next)
    d.dirty()
  }

  const updateTypography = (patch) => {
    const next = { serif, size: Number(fontSize), lineHeight: Number(lineHeight), ...patch }
    if (patch.serif !== undefined) setSerif(patch.serif)
    if (patch.size !== undefined) setFontSize(patch.size)
    if (patch.lineHeight !== undefined) setLineHeight(patch.lineHeight)
    d.db.typography = next
    d.applyTypography()
    d.dirty()
  }

  const updatePerm = (key, val) => {
    const next = { ...perms, [key]: val }
    setPerms(next)
    patchKernel({ permissions: next })
  }

  async function saveCloudKey() {
    if (!keyInput.trim()) return
    await d.call('aiSaveKey', { provider: keyTarget, key: keyInput.trim() })
    setKeyStatuses(s => ({ ...s, [keyTarget]: true }))
    setKeyInput('')
    toast(`已加密保存 ${keyTarget === 'gemini' ? 'Gemini' : 'DeepSeek'} 密钥`)
  }

  async function testCloudKey() {
    try {
      await d.call('aiTest', { provider: keyTarget })
      toast(`${keyTarget === 'gemini' ? 'Gemini' : 'DeepSeek'} 接口连通正常`)
    } catch (e) {
      toast(e?.message || '连接测试失败')
    }
  }

  const q = filterText.trim().toLowerCase()
  const visibleTabs = q ? TABS.filter(t => (t[1] + ' ' + t[3]).toLowerCase().includes(q)) : TABS
  const monthKey = new Date().toISOString().slice(0, 7)
  const monthUsage = usage?.months?.[monthKey]

  return (
    <div className="nf-settings-page" role="region" aria-label="设置">
      <aside className="nf-settings-sidebar">
        <button type="button" className="nf-settings-back" onClick={onClose}>
          <ArrowLeft size={16} />
          <span>设置</span>
        </button>

        <label className="nf-settings-search">
          <Search size={14} />
          <input
            type="search"
            placeholder="搜索设置"
            value={filterText}
            onChange={e => setFilterText(e.target.value)}
          />
        </label>

        <nav className="nf-settings-nav" role="tablist">
          {visibleTabs.map(([id, label, Icon]) => (
            <button key={id} role="tab" aria-selected={tab === id} onClick={() => setTab(id)}>
              <Icon size={15} />
              <span>{label}</span>
            </button>
          ))}
        </nav>

        <div className="nf-settings-ver">NoefLare 0.9.7</div>
      </aside>

      <main className="nf-settings-main">
        <div className="nf-settings-inner">
          {tab === 'general' && (
            <>
              <h2 className="nf-sec-title">通用与外观</h2>
              {(() => {
                const activeAcc = getActiveAccount(d.prefs)
                if (!activeAcc) return null
                return (
                  <div className="nf-card" style={{ marginBottom: 14 }}>
                    <div className="nf-card-row">
                      <div className="nf-acc-settings-info">
                        <span className="nf-onboard-avatar sm" style={{ background: activeAcc.avatarColor || '#c84b31' }}>
                          {activeAcc.displayName.slice(0, 1)}
                        </span>
                        <div className="nf-card-meta">
                          <span className="nf-label">{activeAcc.displayName}</span>
                          <span className="nf-desc">{activeAcc.handle || '本地创作者账号 · 数据仅存本机'}</span>
                        </div>
                      </div>
                      <button
                        type="button"
                        className="soft"
                        onClick={() => {
                          updatePref({ activeAccountId: null })
                          onClose?.()
                        }}
                      >
                        切换账号
                      </button>
                    </div>
                  </div>
                )
              })()}
              <div className="nf-card">
                <div className="nf-card-row">
                  <div className="nf-card-meta">
                    <span className="nf-label">显示名称</span>
                    <span className="nf-desc">显示在左下角与首页问候语中，数据纯本地存储</span>
                  </div>
                  <input
                    type="text"
                    className="nf-input-sm"
                    value={displayName}
                    maxLength={24}
                    onChange={e => setDisplayName(e.target.value)}
                    onBlur={() => {
                      const nextName = displayName.trim() || '本地用户'
                      const accounts = Array.isArray(d.prefs.accounts) ? d.prefs.accounts : []
                      const activeId = d.prefs.activeAccountId
                      const nextAccounts = activeId
                        ? accounts.map(a => a.id === activeId ? { ...a, displayName: nextName } : a)
                        : accounts
                      updatePref({ displayName: nextName, accounts: nextAccounts })
                    }}
                  />
                </div>
                <div className="nf-card-row col">
                  <span className="nf-label">个人简介</span>
                  <textarea
                    rows={2}
                    maxLength={80}
                    value={bio}
                    placeholder="简单记录你的创作方向…"
                    onChange={e => setBio(e.target.value)}
                    onBlur={() => { d.db.bio = bio; d.dirty() }}
                  />
                </div>
              </div>

              <h3 className="nf-group-label">外观</h3>
              <div className="nf-card">
                <div className="nf-card-row">
                  <div className="nf-card-meta">
                    <span className="nf-label">主题</span>
                    <span className="nf-desc">宣纸浅色适合白天写作，墨夜深色适合夜间阅读</span>
                  </div>
                  <SegmentedControl
                    ariaLabel="主题切换"
                    value={theme}
                    onChange={updateTheme}
                    options={[['ink', '宣纸浅色'], ['night', '墨夜深色']]}
                  />
                </div>
                <div className="nf-card-row">
                  <div className="nf-card-meta">
                    <span className="nf-label">图标形态</span>
                    <span className="nf-desc">平时保持闭眼待机，悬停或捕捉成功时睁眼互动</span>
                  </div>
                  <SegmentedControl
                    ariaLabel="图标形态"
                    value={iconStyle}
                    onChange={v => { setIconStyle(v); updatePref({ icon: v }) }}
                    options={[['core', '焰心'], ['match', '火柴']]}
                  />
                </div>
              </div>

              <h3 className="nf-group-label">启动画面</h3>
              <SplashGallery
                eye={splashEye}
                theme={splashTheme}
                onChange={({ eye, theme: spTheme }) => {
                  setSplashEye(eye)
                  setSplashTheme(spTheme)
                  updatePref({ splashEye: eye, splashTheme: spTheme })
                }}
              />

              <h3 className="nf-group-label">会话展示</h3>
              <div className="nf-card">
                <div className="nf-card-row">
                  <div className="nf-card-meta">
                    <span className="nf-label">工作步骤展示</span>
                    <span className="nf-desc">控制对话中工具调用与思考过程显示多少细节，默认极简</span>
                  </div>
                  <SegmentedControl
                    ariaLabel="工作步骤展示"
                    value={stepDisplay}
                    onChange={k => { setStepDisplay(k); patchKernel({ stepDisplay: k }) }}
                    options={[['compact', '极简'], ['standard', '标准'], ['detailed', '详细']]}
                  />
                </div>
                <div className="nf-card-row">
                  <div className="nf-card-meta">
                    <span className="nf-label">工作步骤收起时机</span>
                    <span className="nf-desc">回答结束后自动折叠过程，对话界面更清爽</span>
                  </div>
                  <SegmentedControl
                    ariaLabel="工作步骤收起时机"
                    value={stepCollapse}
                    onChange={k => { setStepCollapse(k); patchKernel({ stepCollapse: k }) }}
                    options={[['after_done', '回答结束后'], ['always_collapse', '始终收起'], ['always_expand', '始终展开']]}
                  />
                </div>
              </div>

              <h3 className="nf-group-label">正文排版</h3>
              <div className="nf-card">
                <div className="nf-card-row">
                  <div className="nf-card-meta">
                    <span className="nf-label">正文字体</span>
                  </div>
                  <SegmentedControl
                    ariaLabel="正文字体"
                    value={serif ? 'serif' : 'sans'}
                    onChange={v => updateTypography({ serif: v === 'serif' })}
                    options={[['serif', '宋体'], ['sans', '无衬线']]}
                  />
                </div>
                <div className="nf-card-row">
                  <div className="nf-card-meta">
                    <span className="nf-label">字号</span>
                    <span className="nf-desc">{fontSize} px</span>
                  </div>
                  <input type="range" min={15} max={22} step={1} value={fontSize} onChange={e => updateTypography({ size: Number(e.target.value) })} />
                </div>
                <div className="nf-card-row">
                  <div className="nf-card-meta">
                    <span className="nf-label">行高</span>
                    <span className="nf-desc">{lineHeight} 倍</span>
                  </div>
                  <input type="range" min={1.6} max={2.3} step={0.05} value={lineHeight} onChange={e => updateTypography({ lineHeight: Number(e.target.value) })} />
                </div>
              </div>
            </>
          )}

          {tab === 'ai' && (
            <>
              <h2 className="nf-sec-title">模型与服务</h2>
              <div className="nf-card">
                <div className="nf-card-row">
                  <div className="nf-card-meta">
                    <span className="nf-label">本机网关（Magpie · 127.0.0.1:3425）</span>
                    <span className="nf-desc">
                      {magpieInfo.available
                        ? `已连接 · 自动同步 DeepSeek 与 Google Gemini 共 ${magpieInfo.registered?.length || 0} 个可用模型`
                        : magpieInfo.message}
                    </span>
                  </div>
                  <span className={'nf-status-dot' + (magpieInfo.available ? ' ok' : '')}>
                    {magpieInfo.available ? '已连接' : '未连接'}
                  </span>
                </div>

                <div className="nf-card-row">
                  <div className="nf-card-meta">
                    <span className="nf-label">默认思考深度</span>
                    <span className="nf-desc">控制 DeepSeek 与 Gemini 的推理投入，也可在输入框随时切换</span>
                  </div>
                  <SegmentedControl
                    ariaLabel="默认思考深度"
                    value={reasoningEffort}
                    onChange={k => { setReasoningEffort(k); patchKernel({ reasoningEffort: k }) }}
                    options={[['off', '关闭'], ['low', '轻度'], ['medium', '标准'], ['high', '深度']]}
                  />
                </div>

                <div className="nf-card-row">
                  <div className="nf-card-meta">
                    <span className="nf-label">上下文窗口与自动压缩策略</span>
                    <span className="nf-desc">
                      当前默认模型容量：{formatCtxLabel(activeProfile?.contextWindow)} ({(activeProfile?.contextWindow || 1_048_576).toLocaleString()} tokens) · 先无损折叠旧工具大输出，接近水位再保留引用编号结构化压缩
                    </span>
                  </div>
                  <SegmentedControl
                    ariaLabel="上下文自动压缩阈值"
                    value={autoCompactTokens}
                    onChange={val => { setAutoCompactTokens(val); patchKernel({ autoCompactTokens: val }) }}
                    options={[
                      [0, '自适应 (75%)'],
                      [64000, '64K'],
                      [128000, '128K'],
                      [512000, '512K']
                    ]}
                  />
                </div>
              </div>

              <h3 className="nf-group-label">默认可用模型（网关与官方直连均可设为默认）</h3>
              <div className="nf-card">
                {providerCatalog.flatMap(prov => {
                  const profiles = Array.isArray(prov.modelProfiles) && prov.modelProfiles.length
                    ? prov.modelProfiles
                    : (prov.models || []).map(id => ({ id, label: id, contextWindow: 1_048_576, note: prov.label }))
                  const directKeyNeeded = (prov.id === 'deepseek' && !keyStatuses.deepseek) || (prov.id === 'gemini' && !keyStatuses.gemini)
                  return profiles.map(m => {
                    const selected = provider === prov.id && model === m.id
                    const winBadge = formatCtxLabel(m.contextWindow)
                    return (
                      <button
                        key={`${prov.id}:${m.id}`}
                        type="button"
                        className={'nf-card-row clickable' + (selected ? ' is-selected' : '')}
                        onClick={() => {
                          setProvider(prov.id)
                          setModel(m.id)
                          setActiveProfile({ contextWindow: m.contextWindow || 1_048_576 })
                          patchKernel({ provider: prov.id, model: m.id })
                          toast(`默认模型已切换为 ${m.label || m.id} (${winBadge} 上下文)${directKeyNeeded ? ' · 请在下方配置 API 密钥' : ''}`)
                        }}
                      >
                        <div className="nf-card-meta">
                          <span className="nf-label">{m.label || m.id} <em className="nf-ctx-badge">{winBadge}</em></span>
                          <span className="nf-desc">{m.note || prov.label}{directKeyNeeded ? ' · 尚未配置直连密钥' : ''}</span>
                        </div>
                        {selected ? <Check size={16} className="nf-check" /> : <span className="nf-pick-hint">设为默认</span>}
                      </button>
                    )
                  })
                })}
                {!providerCatalog.length && (
                  <div className="nf-card-row">
                    <span className="nf-desc">正在读取 Hearth 模型通道清单…</span>
                  </div>
                )}
              </div>

              <h3 className="nf-group-label">官方直连备用密钥（{keychainLabel}）</h3>
              <div className="nf-card">
                <div className="nf-card-row">
                  <div className="nf-card-meta">
                    <span className="nf-label">服务商</span>
                    <span className="nf-desc">未启动本机网关时可直连 DeepSeek 或 Google Gemini 官方接口</span>
                  </div>
                  <select value={keyTarget} onChange={e => setKeyTarget(e.target.value)}>
                    <option value="deepseek">DeepSeek 官方 {keyStatuses.deepseek ? '· 已配置' : ''}</option>
                    <option value="gemini">Google Gemini 官方 {keyStatuses.gemini ? '· 已配置' : ''}</option>
                  </select>
                </div>
                <div className="nf-card-row">
                  <input
                    type="password"
                    className="nf-input-grow"
                    placeholder={`粘贴 ${keyTarget === 'gemini' ? 'Gemini' : 'DeepSeek'} API Key…`}
                    value={keyInput}
                    onChange={e => setKeyInput(e.target.value)}
                  />
                  <button className="nf-btn-soft accent" type="button" disabled={!keyInput.trim()} onClick={saveCloudKey}>保存密钥</button>
                  {keyStatuses[keyTarget] && (
                    <>
                      <button className="nf-btn-soft" type="button" onClick={testCloudKey}>测试</button>
                      <button className="nf-btn-soft" type="button" onClick={async () => {
                        await d.call('aiRemove', { provider: keyTarget })
                        setKeyStatuses(s => ({ ...s, [keyTarget]: false }))
                        toast('已移除密钥')
                      }}>移除</button>
                    </>
                  )}
                </div>
              </div>

              <h3 className="nf-group-label">本月用量</h3>
              <div className="nf-card">
                <div className="nf-card-row">
                  <span className="nf-label">{monthKey}</span>
                  <span className="nf-desc" style={{ fontFamily: 'var(--font-mono)' }}>
                    {(monthUsage?.calls || 0).toLocaleString()} 次调用 · {(monthUsage?.totalTokens || 0).toLocaleString()} tokens
                  </span>
                </div>
              </div>
            </>
          )}

          {tab === 'memory' && (
            <>
              <h2 className="nf-sec-title">写作偏好</h2>
              <p className="nf-sec-intro">遵循行业通用的 AGENTS.md 规范：写下你的长期文风与工作区规则，每次对话 Noe 都会自动读取遵循。</p>

              <div className="nf-card">
                <div className="nf-card-row col">
                  <div className="nf-card-row-head">
                    <div className="nf-card-meta">
                      <span className="nf-label">全局写作风格</span>
                      <span className="nf-desc">对所有工作区都生效（PROFILE.md），例如你的语言习惯、口播节奏与禁忌用词</span>
                    </div>
                    <div style={{ display: 'flex', gap: 6 }}>
                      {!profileText.trim() && (
                        <button className="nf-btn-soft" type="button" onClick={() => setProfileText(SAMPLE_PROFILE)}>填入示例</button>
                      )}
                      <button
                        className="nf-btn-soft accent"
                        type="button"
                        onClick={() => noe.request('memory.writeProfile', { text: profileText }).then(() => toast('已保存全局写作风格')).catch(e => toast(e.message))}
                      >
                        保存
                      </button>
                    </div>
                  </div>
                  <textarea rows={5} value={profileText} onChange={e => setProfileText(e.target.value)} placeholder="比如：少用排比和空话，多写具体的细节与动作…" />
                </div>
              </div>

              <div className="nf-card">
                <div className="nf-card-row col">
                  <div className="nf-card-row-head">
                    <div className="nf-card-meta">
                      <span className="nf-label">「{noe.space?.name || '当前工作区'}」AGENTS.md</span>
                      <span className="nf-desc">保存为工作区根目录的 AGENTS.md，与 Codex / DeepSeek Harness 生态完全通用</span>
                    </div>
                    <div style={{ display: 'flex', gap: 6 }}>
                      {!conventionText.trim() && (
                        <button className="nf-btn-soft" type="button" onClick={() => setConventionText(SAMPLE_CONVENTION)}>填入示例</button>
                      )}
                      <button
                        className="nf-btn-soft accent"
                        type="button"
                        onClick={() => noe.request('memory.writeConvention', { spaceId: noe.space?.id, text: conventionText }).then(() => toast('已保存到 AGENTS.md')).catch(e => toast(e.message))}
                      >
                        保存
                      </button>
                    </div>
                  </div>
                  <textarea rows={7} value={conventionText} onChange={e => setConventionText(e.target.value)} placeholder="# AGENTS.md&#10;&#10;- 受众：&#10;- 口吻：&#10;- 引用纪律：" />
                </div>
              </div>
            </>
          )}

          {tab === 'skills' && (() => {
            const q = skillQuery.trim().toLowerCase()
            const sourceLabel = s => ({ builtin: '内置', shared: '本机共享', global: '全局自定义', space: '工作区' }[s] || s)
            const filtered = skills.filter(s => {
              if (skillFilter === 'builtin' && s.source !== 'builtin') return false
              if (skillFilter === 'shared' && s.source !== 'shared') return false
              if (skillFilter === 'custom' && !['global', 'space'].includes(s.source)) return false
              if (q && ![s.name, s.description, s.whenToUse].join(' ').toLowerCase().includes(q)) return false
              return true
            })
            const toggleSkill = async (s, nextEnabled) => {
              const nextSet = new Set(disabledSkills)
              if (nextEnabled) nextSet.delete(s.name)
              else nextSet.add(s.name)
              const arr = [...nextSet]
              setDisabledSkills(arr)
              await patchKernel({ disabledSkills: arr })
              refreshSkills()
            }
            const openSkillEditor = async s => {
              try {
                const detail = await noe.request('skill.read', { spaceId: noe.space?.id, name: s.name })
                setEditingSkill({
                  isNew: false,
                  scope: s.source === 'space' ? 'space' : 'global',
                  source: detail.source,
                  hasOverride: !!detail.hasOverride,
                  name: detail.name,
                  description: detail.description || '',
                  whenToUse: detail.whenToUse || '',
                  body: detail.body || ''
                })
              } catch (e) { toast(e.message) }
            }
            return (
              <>
                <div className="nf-sec-head-row">
                  <div>
                    <h2 className="nf-sec-title">技能与 MCP 插件</h2>
                    <p className="nf-sec-intro">兼容开放 SKILL.md 标准与 MCP (Model Context Protocol) 插件总线（与 DeepSeek Harness / Cindy / Codex 通用），热插拔即时生效。</p>
                  </div>
                </div>

                <div className="nf-skill-toolbar">
                  <SegmentedControl
                    ariaLabel="筛选技能来源"
                    value={skillFilter}
                    onChange={setSkillFilter}
                    options={[['all', '全部'], ['builtin', '内置'], ['custom', '我的'], ['shared', '本机共享']]}
                  />
                  <input
                    className="nf-skill-search"
                    type="search"
                    placeholder="搜索技能…"
                    value={skillQuery}
                    onChange={e => setSkillQuery(e.target.value)}
                  />
                  {isWin ? (
                    <>
                      <button className="nf-btn-soft" type="button" onClick={async () => {
                        const p = await d.call('pickSkillSource', { mode: 'file' })
                        if (!p) return
                        try {
                          const imported = await noe.request('skill.import', { path: p, scope: 'global', spaceId: noe.space?.id })
                          toast(`已导入技能：${imported.name}`)
                          refreshSkills()
                        } catch (e) { toast(e.message) }
                      }}><Upload size={13} />导入文件</button>
                      <button className="nf-btn-soft" type="button" onClick={async () => {
                        const p = await d.call('pickSkillSource', { mode: 'directory' })
                        if (!p) return
                        try {
                          const imported = await noe.request('skill.import', { path: p, scope: 'global', spaceId: noe.space?.id })
                          toast(`已导入技能：${imported.name}`)
                          refreshSkills()
                        } catch (e) { toast(e.message) }
                      }}><Upload size={13} />导入目录</button>
                    </>
                  ) : (
                    <button className="nf-btn-soft" type="button" onClick={async () => {
                      const p = await d.call('pickSkillSource')
                      if (!p) return
                      try {
                        const imported = await noe.request('skill.import', { path: p, scope: 'global', spaceId: noe.space?.id })
                        toast(`已导入技能：${imported.name}`)
                        refreshSkills()
                      } catch (e) { toast(e.message) }
                    }}><Upload size={13} />导入</button>
                  )}
                  <button className="nf-btn-soft accent" type="button" onClick={() => setEditingSkill({
                    isNew: true, scope: 'global', source: 'global', hasOverride: false,
                    name: '', description: '', whenToUse: '', body: '## 步骤\n1. \n2. \n'
                  })}><Plus size={13} />新建</button>
                </div>

                <div className="nf-card">
                  <div className="nf-card-row">
                    <div className="nf-card-meta">
                      <span className="nf-label">加载本机共享技能 (~/.agents/skills)</span>
                      <span className="nf-desc">自动识别你电脑上已安装的通用技能（如微信读书等），关闭后仅使用 NoefLare 内置与自定义技能</span>
                    </div>
                    <Toggle checked={includeSharedSkills} label="加载本机共享技能" onChange={async v => {
                      setIncludeSharedSkills(v)
                      await patchKernel({ includeSharedSkills: v })
                      refreshSkills()
                    }} />
                  </div>
                  <div className="nf-card-row">
                    <div className="nf-card-meta">
                      <span className="nf-label">让 Noe 帮你创建一个技能</span>
                      <span className="nf-desc">把你常用的写作流程或提示词交给 Noe，自动整理成标准 SKILL.md</span>
                    </div>
                    <button className="nf-btn-soft" type="button" onClick={() => {
                      onClose()
                      setTimeout(() => window.dispatchEvent(new CustomEvent('compose-request', {
                        detail: { text: '请帮我设计一个可复用的写作技能（SKILL.md 格式，包含 name、description 和分步指令），我想让它用来：', seed: true }
                      })), 120)
                    }}>去对话创建</button>
                  </div>
                </div>

                {editingSkill && (
                  <div className="nf-card nf-skill-editor">
                    <div className="nf-card-row col">
                      <div className="nf-card-row-head">
                        <span className="nf-label">{editingSkill.isNew ? '新建自定义技能' : `编辑技能：${editingSkill.name}`}</span>
                        <div style={{ display: 'flex', gap: 6 }}>
                          {!editingSkill.isNew && ['global', 'space'].includes(editingSkill.source) && (
                            <button className="nf-btn-soft danger" type="button" onClick={async () => {
                              if (!await dialog(editingSkill.hasOverride ? '恢复默认内置技能？' : '删除此技能？', `将移除「${editingSkill.name}」的自定义副本。`, '确认')) return
                              try {
                                await noe.request('skill.delete', { name: editingSkill.name, scope: editingSkill.source, spaceId: noe.space?.id })
                                setEditingSkill(null)
                                refreshSkills()
                                toast(editingSkill.hasOverride ? '已恢复默认' : '已删除技能')
                              } catch (e) { toast(e.message) }
                            }}><Trash2 size={13} />{editingSkill.hasOverride ? '恢复默认' : '删除'}</button>
                          )}
                          <button className="nf-btn-soft" type="button" onClick={() => setEditingSkill(null)}><X size={13} />关闭</button>
                          <button className="nf-btn-soft accent" type="button" onClick={async () => {
                            try {
                              await noe.request('skill.save', {
                                scope: editingSkill.scope,
                                spaceId: noe.space?.id,
                                name: editingSkill.name,
                                description: editingSkill.description,
                                whenToUse: editingSkill.whenToUse,
                                body: editingSkill.body
                              })
                              toast(editingSkill.source === 'builtin' ? '已保存覆盖副本' : '已保存技能')
                              setEditingSkill(null)
                              refreshSkills()
                            } catch (e) { toast(e.message) }
                          }}>保存</button>
                        </div>
                      </div>
                      <div className="nf-skill-form-grid">
                        <label>
                          <span>技能名称</span>
                          <input value={editingSkill.name} readOnly={!editingSkill.isNew} onChange={e => setEditingSkill({ ...editingSkill, name: e.target.value })} placeholder="例如：公众号排版" />
                        </label>
                        <label>
                          <span>生效范围</span>
                          <select value={editingSkill.scope} onChange={e => setEditingSkill({ ...editingSkill, scope: e.target.value })}>
                            <option value="global">全局（所有工作区）</option>
                            <option value="space">仅当前工作区（{noe.space?.name || '当前'}）</option>
                          </select>
                        </label>
                      </div>
                      <label className="nf-skill-field">
                        <span>触发说明（什么时候用它）</span>
                        <input value={editingSkill.description} onChange={e => setEditingSkill({ ...editingSkill, description: e.target.value })} placeholder="一句话说清这个技能解决什么问题" />
                      </label>
                      <label className="nf-skill-field">
                        <span>SKILL.md 指令正文</span>
                        <textarea rows={8} value={editingSkill.body} onChange={e => setEditingSkill({ ...editingSkill, body: e.target.value })} placeholder="写出具体的操作步骤、输出规范与禁忌…" />
                      </label>
                    </div>
                  </div>
                )}

                <h3 className="nf-group-label">技能列表（{filtered.length}）</h3>
                <div className="nf-card">
                  {filtered.map(s => (
                    <div key={s.name + ':' + s.source} className="nf-card-row nf-skill-row">
                      <button type="button" className="nf-skill-main" onClick={() => openSkillEditor(s)}>
                        <span className="nf-skill-title-line">
                          <span className="nf-label">{s.name}</span>
                          <span className={'nf-skill-badge ' + s.source}>{sourceLabel(s.source)}{s.hasOverride ? ' · 覆盖' : ''}</span>
                        </span>
                        <span className="nf-desc">{s.description || '点击查看详细指令'}</span>
                      </button>
                      <Toggle checked={s.enabled} label={`启用技能 ${s.name}`} onChange={v => toggleSkill(s, v)} />
                    </div>
                  ))}
                  {!filtered.length && (
                    <div className="nf-card-row"><span className="nf-desc">没有找到匹配的技能。</span></div>
                  )}
                </div>

                <div className="nf-sec-head-row" style={{ marginTop: 22 }}>
                  <h3 className="nf-group-label" style={{ margin: 0 }}>MCP 扩展插件（Cordis 动态挂载）</h3>
                  <div style={{ display: 'flex', gap: 6 }}>
                    <button className="nf-btn-soft" type="button" onClick={() => noe.request('mcp.reload').then(rows => { setMcpServers(rows || []); toast('已重新加载 MCP 服务') }).catch(e => toast(e.message))}>
                      <RefreshCw size={12} />重载
                    </button>
                    <button className="nf-btn-soft accent" type="button" onClick={() => setAddingMcp({ name: '', command: 'npx', argsText: '' })}>
                      <Plus size={13} />接入 MCP
                    </button>
                  </div>
                </div>

                {addingMcp && (
                  <div className="nf-card nf-skill-editor">
                    <div className="nf-card-row col">
                      <div className="nf-card-row-head">
                        <span className="nf-label">接入本地 Stdio MCP 服务</span>
                        <div style={{ display: 'flex', gap: 6 }}>
                          <button className="nf-btn-soft" type="button" onClick={() => setAddingMcp(null)}>取消</button>
                          <button className="nf-btn-soft accent" type="button" onClick={async () => {
                            try {
                              const args = addingMcp.argsText.trim() ? addingMcp.argsText.trim().split(/\s+/) : []
                              const rows = await noe.request('mcp.save', { name: addingMcp.name, command: addingMcp.command, args, enabled: true })
                              setMcpServers(Array.isArray(rows) ? rows : [])
                              setAddingMcp(null)
                              toast('已挂载 MCP 插件')
                            } catch (e) { toast(e.message) }
                          }}>保存并连接</button>
                        </div>
                      </div>
                      <div className="nf-skill-form-grid">
                        <label>
                          <span>插件名称</span>
                          <input value={addingMcp.name} onChange={e => setAddingMcp({ ...addingMcp, name: e.target.value })} placeholder="例如：Filesystem / Obsidian" />
                        </label>
                        <label>
                          <span>启动命令</span>
                          <input value={addingMcp.command} onChange={e => setAddingMcp({ ...addingMcp, command: e.target.value })} placeholder="npx / uvx / node" />
                        </label>
                      </div>
                      <label className="nf-skill-field">
                        <span>命令参数（空格分隔）</span>
                        <input value={addingMcp.argsText} onChange={e => setAddingMcp({ ...addingMcp, argsText: e.target.value })} placeholder="例如：-y @modelcontextprotocol/server-memory" />
                      </label>
                    </div>
                  </div>
                )}

                <div className="nf-card">
                  {mcpServers.map(srv => (
                    <div key={srv.id} className="nf-card-row">
                      <div className="nf-card-meta">
                        <span className="nf-label"><Plug size={13} style={{ verticalAlign: -2, marginRight: 5 }} />{srv.name}</span>
                        <span className="nf-desc">
                          <code>{[srv.command, ...(srv.args || [])].join(' ')}</code>
                          {' · '}
                          {srv.status === 'connected' ? `已挂载 ${srv.tools?.length || 0} 个工具` : srv.status === 'disabled' ? '已停用' : (srv.error || '未连接')}
                        </span>
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <Toggle checked={srv.enabled} label={`启用 MCP ${srv.name}`} onChange={async v => {
                          const rows = await noe.request('mcp.save', { ...srv, enabled: v }).catch(() => null)
                          if (rows) setMcpServers(rows)
                        }} />
                        <button className="nf-btn-soft" type="button" onClick={async () => {
                          const rows = await noe.request('mcp.remove', { id: srv.id }).catch(() => null)
                          if (rows) { setMcpServers(rows); toast('已移除 MCP 插件') }
                        }}><Trash2 size={13} /></button>
                      </div>
                    </div>
                  ))}
                  {!mcpServers.length && (
                    <div className="nf-card-row">
                      <span className="nf-desc">尚未接入外部 MCP 服务。点击右上角「接入 MCP」可将任意 MCP 工具热挂载进 Noe 的 Cordis 工具总线。</span>
                    </div>
                  )}
                </div>
              </>
            )
          })()}

          {tab === 'privacy' && (
            <>
              <h2 className="nf-sec-title">能力与权限</h2>
              <div className="nf-card">
                <div className="nf-card-row">
                  <div className="nf-card-meta">
                    <span className="nf-label">协作权限</span>
                    <span className="nf-desc">控制 Noe 新建文件与执行变更操作时的确认策略；修改已有正文始终以建议卡呈现</span>
                  </div>
                  <SegmentedControl
                    ariaLabel="协作权限"
                    value={policy}
                    onChange={k => { setPolicy(k); patchKernel({ policy: k }) }}
                    options={[['suggest', '建议'], ['draft', '协作'], ['managed', '自主']]}
                  />
                </div>
                <div className="nf-card-row">
                  <div className="nf-card-meta">
                    <span className="nf-label">口播估算语速</span>
                    <span className="nf-desc">{speakingRate} 字 / 分钟</span>
                  </div>
                  <input type="range" min={120} max={420} step={10} value={speakingRate} onChange={e => { const v = Number(e.target.value); setSpeakingRate(v); patchKernel({ speakingRate: v }) }} />
                </div>
              </div>

              <h3 className="nf-group-label">工具能力开关</h3>
              <div className="nf-card">
                <div className="nf-card-row">
                  <div className="nf-card-meta">
                    <span className="nf-label">联网搜索与网页抓取</span>
                    <span className="nf-desc">允许 Noe 主动检索实时信息与读取网页正文</span>
                  </div>
                  <Toggle checked={perms.allowWebSearch} label="联网搜索与网页抓取" onChange={v => updatePerm('allowWebSearch', v)} />
                </div>
                <div className="nf-card-row">
                  <div className="nf-card-meta">
                    <span className="nf-label">本机诊断与终端命令</span>
                    <span className="nf-desc">只读/诊断命令（如网络检测、查文件）自动放行，修改类命令弹窗确认</span>
                  </div>
                  <Toggle checked={perms.allowShellExec} label="本机诊断与终端命令" onChange={v => updatePerm('allowShellExec', v)} />
                </div>
                <div className="nf-card-row">
                  <div className="nf-card-meta">
                    <span className="nf-label">读取本机参考文件</span>
                    <span className="nf-desc">允许 Noe 查阅你指定的 Markdown / 文本资料</span>
                  </div>
                  <Toggle checked={perms.allowLocalFiles} label="读取本机参考文件" onChange={v => updatePerm('allowLocalFiles', v)} />
                </div>
                <div className="nf-card-row">
                  <div className="nf-card-meta">
                    <span className="nf-label">读取内置浏览器网页</span>
                    <span className="nf-desc">允许 Noe 在你打开网页时直接阅读当前页面</span>
                  </div>
                  <Toggle checked={perms.allowWebPageContext} label="读取内置浏览器网页" onChange={v => updatePerm('allowWebPageContext', v)} />
                </div>
                <div className="nf-card-row">
                  <div className="nf-card-meta">
                    <span className="nf-label">检索空间文稿与语料库</span>
                    <span className="nf-desc">允许 Noe 浏览空间结构树、历史对话与全部语料</span>
                  </div>
                  <Toggle checked={perms.allowWorkspaceRead && perms.allowCorpusSearch !== false} label="检索空间文稿与语料库" onChange={v => {
                    const next = { ...perms, allowWorkspaceRead: v, allowCorpusSearch: v }
                    setPerms(next)
                    patchKernel({ permissions: next })
                  }} />
                </div>
                <div className="nf-card-row">
                  <div className="nf-card-meta">
                    <span className="nf-label">附带语料私人备注</span>
                    <span className="nf-desc">关闭后 Noe 只读取摘录原文与出处，不读取你的私人备注</span>
                  </div>
                  <Toggle checked={perms.sendNotes} label="附带语料私人备注" onChange={v => updatePerm('sendNotes', v)} />
                </div>
              </div>
            </>
          )}

          {tab === 'capture' && (
            <>
              <h2 className="nf-sec-title">语料捕捉与存储</h2>
              <p className="nf-sec-intro">语料捕捉是一项全局系统级能力，不占日常侧边栏位置：随时按快捷键、从菜单栏或下方按钮即可启动。</p>

              <div className="nf-card">
                <div className="nf-card-row">
                  <div className="nf-card-meta">
                    <span className="nf-label">立即捕捉</span>
                    <span className="nf-desc">全屏原生 OCR、选择窗口/屏幕捕捉，或导入本地图片识字</span>
                  </div>
                  <div style={{ display: 'flex', gap: 6 }}>
                    <button className="nf-btn-soft accent" type="button" onClick={() => d.call('scan')}>全屏捕捉</button>
                    <button className="nf-btn-soft" type="button" onClick={() => d.call('pickScreen')}>选窗口</button>
                    <button className="nf-btn-soft" type="button" onClick={() => d.call('image')}>图片识字</button>
                  </div>
                </div>
                <div className="nf-card-row">
                  <div className="nf-card-meta">
                    <span className="nf-label">{isWin ? 'Windows 原生 OCR 引擎' : '屏幕录制权限'}</span>
                    <span className="nf-desc">
                      {isWin
                        ? (captureInfo.granted
                            ? `已就绪 · WinRT OCR (${captureInfo.language || '系统语言'})，可随时使用 ${fmtShortcut('⌥⇧S')} 全屏连摘`
                            : '未检测到中文 OCR 语言包。请在「系统设置 → 时间和语言 → 语言和区域」添加简体中文语言功能。')
                        : (captureInfo.granted
                            ? `已授权，可随时使用 ${fmtShortcut('⌥⇧S')} 进行全屏原生 OCR 捕捉`
                            : '未授权。授权后即可在任意应用快速连摘金句')}
                    </span>
                  </div>
                  <button className="nf-btn-soft" type="button" onClick={() => d.call('captureSettings')}>
                    {isWin ? '打开语言设置' : (captureInfo.granted ? '查看系统设置' : '前往授权')}
                  </button>
                </div>
                <div className="nf-card-row">
                  <div className="nf-card-meta">
                    <span className="nf-label">全局快捷键</span>
                    <span className="nf-desc">随时随地呼出燃料捕捉或搜索语料</span>
                  </div>
                  <span className="nf-desc" style={{ fontFamily: 'var(--font-mono)' }}>{fmtShortcut('⌥⇧S')} 捕捉 · {fmtShortcut('⌥⇧L')} 搜索</span>
                </div>
              </div>

              <h3 className="nf-group-label">数据与导出</h3>
              <div className="nf-card">
                <div className="nf-card-row">
                  <div className="nf-card-meta">
                    <span className="nf-label">本地数据目录</span>
                    <span className="nf-desc">所有稿件、语料与对话历史均以开放格式保存在本机</span>
                  </div>
                  <button className="nf-btn-soft" type="button" onClick={() => d.call('folder')}>打开文件夹</button>
                </div>
                <div className="nf-card-row">
                  <div className="nf-card-meta">
                    <span className="nf-label">Obsidian 导出目录</span>
                    <span className="nf-desc">导出 Markdown 时可一键写入你的 Obsidian 仓库</span>
                  </div>
                  <button className="nf-btn-soft" type="button" onClick={() => d.call('vault')}>选择目录</button>
                </div>
              </div>
            </>
          )}
        </div>
      </main>
    </div>
  )
}
