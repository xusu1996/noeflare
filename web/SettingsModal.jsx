import React, { useEffect, useRef, useState } from 'react'
import { ArrowLeft, Search, Cpu, ShieldCheck, Zap } from 'lucide-react'
import { IconSettings, IconNoeSpark, IconCapture } from './AppIcon.jsx'
import { desk as d } from './services/desk.js'
import { noe } from './hearth.js'
import { isWin, fmtShortcut } from './platform.js'
import { toast } from './ui.js'
import { SegmentedControl } from './Primitives.jsx'
import { getSplashPrefs } from './splash-themes.js'
import { Toggle } from './SettingsExtensions.jsx'
import { notifyWorkbench } from './workbench/store.js'
import { SettingsGeneralTab } from './SettingsGeneralTab.jsx'
import { SettingsAiTab } from './SettingsAiTab.jsx'
import { SettingsMemoryTab, SettingsSkillsTab } from './SettingsSkillsMemoryTab.jsx'

const TABS = [
  ['general', '通用与外观', IconSettings, '名称 简介 主题 浅色 深色 字体 字号 行高 步骤 折叠 收起'],
  ['ai', '模型与服务', Cpu, '模型 DeepSeek Gemini Magpie 密钥 API 用量 上下文 1M 压缩'],
  ['memory', '写作偏好', IconNoeSpark, '档案 约定 AGENTS.md 提示词 文风 profile'],
  ['skills', '技能与插件', Zap, '技能 skill SKILL.md 开关 导入 自定义 共享 MCP 插件'],
  ['privacy', '能力与权限', ShieldCheck, '联网 搜索 命令 终端 文件 浏览器 语料 备注 自主 语速'],
  ['capture', '语料捕捉与存储', IconCapture, '捕捉 OCR 截图 录屏 权限 快捷键 Obsidian 目录 数据']
]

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
  const [automations, setAutomations] = useState([])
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
  const [includeSharedSkills, setIncludeSharedSkills] = useState(noe.settings?.includeSharedSkills !== false)
  const [skillFilter, setSkillFilter] = useState('all')
  const [skillQuery, setSkillQuery] = useState('')
  const [editingSkill, setEditingSkill] = useState(null)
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
    noe.request('automation.list').then(rows => setAutomations(Array.isArray(rows) ? rows : [])).catch(() => {})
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
      setIncludeSharedSkills(s.includeSharedSkills !== false)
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

        <div className="nf-settings-ver">{d.appInfo?.channel === 'release' ? `NoefLare ${d.appInfo.version}` : (d.appInfo?.displayName || 'noeflaretest')}</div>
      </aside>

      <main className="nf-settings-main">
        <div className="nf-settings-inner">
          {tab === 'general' && (
            <SettingsGeneralTab
              displayName={displayName} setDisplayName={setDisplayName}
              bio={bio} setBio={setBio}
              theme={theme} updateTheme={updateTheme}
              iconStyle={iconStyle} setIconStyle={setIconStyle}
              splashEye={splashEye} setSplashEye={setSplashEye}
              splashTheme={splashTheme} setSplashTheme={setSplashTheme}
              stepDisplay={stepDisplay} setStepDisplay={setStepDisplay}
              stepCollapse={stepCollapse} setStepCollapse={setStepCollapse}
              serif={serif} fontSize={fontSize} lineHeight={lineHeight} updateTypography={updateTypography}
              updatePref={updatePref} patchKernel={patchKernel} onClose={onClose}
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
              patchKernel={patchKernel} monthKey={monthKey} monthUsage={monthUsage}
            />
          )}

          {tab === 'memory' && (
            <SettingsMemoryTab
              profileText={profileText} setProfileText={setProfileText}
              conventionText={conventionText} setConventionText={setConventionText}
            />
          )}

          {tab === 'skills' && (
            <SettingsSkillsTab
              skills={skills} disabledSkills={disabledSkills} setDisabledSkills={setDisabledSkills}
              includeSharedSkills={includeSharedSkills} setIncludeSharedSkills={setIncludeSharedSkills}
              skillFilter={skillFilter} setSkillFilter={setSkillFilter}
              skillQuery={skillQuery} setSkillQuery={setSkillQuery}
              editingSkill={editingSkill} setEditingSkill={setEditingSkill}
              refreshSkills={refreshSkills} patchKernel={patchKernel}
              mcpServers={mcpServers} setMcpServers={setMcpServers}
              automations={automations} refreshMcp={refreshMcp} onClose={onClose}
            />
          )}

          {tab === 'privacy' && (
            <>
              <h2 className="nf-sec-title">能力与权限</h2>
              <div className="nf-card">
                <div className="nf-card-row">
                  <div className="nf-card-meta">
                    <span className="nf-label">协作权限</span>
                    <span className="nf-desc">控制 Noe 新建文件与执行变更操作时的确认策略；修改已有正文始终以建议卡呈现</span>
                  </div>
                  <SegmentedControl ariaLabel="协作权限" value={policy} onChange={k => { setPolicy(k); patchKernel({ policy: k }) }}
                    options={[['suggest', '建议'], ['draft', '协作'], ['managed', '自主']]} />
                </div>
                <div className="nf-card-row">
                  <div className="nf-card-meta">
                    <span className="nf-label">口播估算语速</span>
                    <span className="nf-desc">{speakingRate} 字 / 分钟</span>
                  </div>
                  <input type="range" min={120} max={420} step={10} value={speakingRate} onChange={e => updateSpeakingRate(Number(e.target.value))} />
                </div>
              </div>

              <h3 className="nf-group-label">工具能力开关</h3>
              <div className="nf-card">
                {[
                  ['allowWebSearch', '联网搜索与网页抓取', '允许 Noe 主动检索实时信息与读取网页正文'],
                  ['allowShellExec', '本机诊断与终端命令', '只读/诊断命令（如网络检测、查文件）自动放行，修改类命令弹窗确认'],
                  ['allowLocalFiles', '读取本机参考文件', '允许 Noe 查阅你指定的 Markdown / 文本资料'],
                  ['allowWebPageContext', '读取内置浏览器网页', '允许 Noe 在你打开网页时直接阅读当前页面'],
                ].map(([k, label, desc]) => (
                  <div key={k} className="nf-card-row">
                    <div className="nf-card-meta"><span className="nf-label">{label}</span><span className="nf-desc">{desc}</span></div>
                    <Toggle checked={perms[k]} label={label} onChange={v => updatePerm(k, v)} />
                  </div>
                ))}
                <div className="nf-card-row">
                  <div className="nf-card-meta"><span className="nf-label">检索空间文稿与语料库</span><span className="nf-desc">允许 Noe 浏览空间结构树、历史对话与全部语料</span></div>
                  <Toggle checked={perms.allowWorkspaceRead && perms.allowCorpusSearch !== false} label="检索空间文稿与语料库" onChange={v => {
                    const next = { ...perms, allowWorkspaceRead: v, allowCorpusSearch: v }
                    setPerms(next); patchKernel({ permissions: next })
                  }} />
                </div>
                <div className="nf-card-row">
                  <div className="nf-card-meta"><span className="nf-label">附带语料私人备注</span><span className="nf-desc">关闭后 Noe 只读取摘录原文与出处，不读取你的私人备注</span></div>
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
                  <div className="nf-card-meta"><span className="nf-label">立即捕捉</span><span className="nf-desc">全屏原生 OCR、选择窗口/屏幕捕捉，或导入本地图片识字</span></div>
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
                        ? (captureInfo.granted ? `已就绪 · WinRT OCR (${captureInfo.language || '系统语言'})，可随时使用 ${fmtShortcut('⌥⇧S')} 全屏连摘` : '未检测到中文 OCR 语言包。请在「系统设置 → 时间和语言 → 语言和区域」添加简体中文语言功能。')
                        : (captureInfo.granted ? `已授权，可随时使用 ${fmtShortcut('⌥⇧S')} 进行全屏原生 OCR 捕捉` : '未授权。授权后即可在任意应用快速连摘金句')}
                    </span>
                  </div>
                  <button className="nf-btn-soft" type="button" onClick={() => d.call('captureSettings')}>
                    {isWin ? '打开语言设置' : (captureInfo.granted ? '查看系统设置' : '前往授权')}
                  </button>
                </div>
                <div className="nf-card-row">
                  <div className="nf-card-meta"><span className="nf-label">全局快捷键</span><span className="nf-desc">随时随地呼出燃料捕捉或搜索语料</span></div>
                  <span className="nf-desc" style={{ fontFamily: 'var(--font-mono)' }}>{fmtShortcut('⌥⇧S')} 捕捉 · {fmtShortcut('⌥⇧L')} 搜索</span>
                </div>
              </div>

              <h3 className="nf-group-label">数据与导出</h3>
              <div className="nf-card">
                <div className="nf-card-row">
                  <div className="nf-card-meta">
                    <span className="nf-label">本地数据目录{d.appInfo?.channel === 'test' ? '（隔离测试通道）' : ''}</span>
                    <span className="nf-desc">{d.appInfo?.dataDir ? <code>{d.appInfo.dataDir}</code> : '所有稿件、语料与对话历史均以开放格式保存在本机'}</span>
                  </div>
                  <button className="nf-btn-soft" type="button" onClick={() => d.call('folder')}>打开文件夹</button>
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
                      } catch (e) { toast(e?.message || '导入失败') }
                    }}>导入副本</button>
                  </div>
                )}
                <div className="nf-card-row">
                  <div className="nf-card-meta"><span className="nf-label">Obsidian 导出目录</span><span className="nf-desc">导出 Markdown 时可一键写入你的 Obsidian 仓库</span></div>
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
