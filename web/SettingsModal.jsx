import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  Search, Cpu, Palette, HardDrive, RefreshCw, Inbox, X, SlidersHorizontal, Info, Trash2,
  Folder, FolderOpen,
} from 'lucide-react'
import { IconSettings, IconNoeSpark } from './AppIcon.jsx'
import { desk as d } from './services/desk.js'
import { noe } from './hearth.js'
import { dialog, toast } from './ui.js'
import { getSplashPrefs } from './splash-themes.js'
import { notifyWorkbench, useWorkbenchVersion } from './workbench/store.js'
import { SettingsGeneralTab, SettingsAppearanceTab } from './SettingsGeneralTab.jsx'
import { SettingsAiTab } from './SettingsAiTab.jsx'
import { SettingsMemoryTab } from './SettingsSkillsMemoryTab.jsx'
import { SettingsInboxTab } from './SettingsInboxTab.jsx'
import { SettingsEnginesTab } from './SettingsEnginesTab.jsx'
import { SettingsAboutTab } from './components/SettingsAboutTab.tsx'
import {
  SettingsMountedFoldersTab,
  collectUserMountedFolders,
} from './components/SettingsMountedFoldersTab.tsx'

const TAB_GROUPS = [
  {
    label: '偏好设置',
    items: [
      ['general', '常规', IconSettings, '常规 账号 名称 简介 步骤 折叠 收起 快捷键 录屏 OCR 权限'],
      ['appearance', '外观', Palette, '外观 主题 浅色 深色 图标 字体 字号 行高 启动画面 排版 季节'],
      ['memory', '创作', IconNoeSpark, '创作 偏好 档案 约定 AGENTS.md 提示词 文风 profile 语速 口播'],
      ['inbox', '收件箱', Inbox, '收件箱 待处理 动态 通知 自动清理 归档 已读 巡检'],
    ],
  },
  {
    label: '智能体',
    items: [
      ['ai', '模型', SlidersHorizontal, '模型 供应商 DeepSeek Gemini Magpie 密钥 API 用量 上下文 1M 压缩 自定义'],
      ['engines', '引擎', Cpu, '引擎 执行 Codex Antigravity DeepSeek Harness Hearth CLI 检测 智能体'],
    ],
  },
  {
    label: '系统',
    items: [
      ['storage', '存储', HardDrive, '存储 空间 数据 目录 临时空间 缓存 快照 Obsidian 导出 副本'],
      ['about', '关于', Info, '关于 版本 通道 检查更新 更新公告 内核 数据目录 发布页'],
    ],
  },
]

const TABS = TAB_GROUPS.flatMap(g => g.items)

function resolveTabAlias(raw) {
  if (raw === 'capture') return 'storage'
  if (typeof raw === 'string' && raw.startsWith('mount:')) return raw
  if (TABS.some(t => t[0] === raw)) return raw
  return 'general'
}

function formatBytes(bytes) {
  const n = Math.max(0, Number(bytes) || 0)
  if (n === 0) return '0 B'
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`
  if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`
  return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`
}

function deriveSusieHomePath(defaultSpacePath, corpusFolderPath) {
  const clean = raw => String(raw || '').trim().replace(/[\\/]+$/, '')
  const def = clean(defaultSpacePath)
  if (def) {
    return def.replace(/[\\/](作品|原料)$/i, '') || def
  }
  const corpus = clean(corpusFolderPath)
  if (corpus) {
    return corpus.replace(/[\\/]原料$/i, '') || corpus
  }
  return ''
}

function formatHomePathDisplay(rawPath) {
  const s = String(rawPath || '').trim()
  if (!s) return '~/Documents/Susie'
  const norm = s.replace(/\\/g, '/')
  const idx = norm.indexOf('/Documents/')
  if (idx >= 0) return '~' + norm.slice(idx)
  return s
}

const STORAGE_CATEGORIES = [
  ['corpusAndConfig', '原料与配置', 'corpus'],
  ['sessionsAndMedia', '会话与附图', 'sessions'],
  ['snapshotsAndTrash', '快照与恢复站', 'snapshots'],
  ['browserCache', '浏览器缓存', 'browser'],
]

export function SettingsView({ initialTab = 'general', onClose, onOpenReleaseNotes }) {
  const wbVer = useWorkbenchVersion()
  const [tab, setTab] = useState(() => resolveTabAlias(initialTab))
  const [builtInDefaultPath, setBuiltInDefaultPath] = useState('')
  const [corpusFolderPath, setCorpusFolderPath] = useState('')
  const [mountRev, setMountRev] = useState(0)
  const mainRef = useRef(null)

  useEffect(() => {
    if (!initialTab) return
    setTab(resolveTabAlias(initialTab))
  }, [initialTab])

  useLayoutEffect(() => {
    if (mainRef.current) mainRef.current.scrollTop = 0
  }, [tab])

  useEffect(() => {
    const onKeyDown = e => {
      if (e.key === 'Escape' && !e.defaultPrevented) {
        if (document.querySelector('[data-nf-dialog-open="true"], dialog[open]')) return
        e.preventDefault()
        onClose?.()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onClose])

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
  const [studioReasoningEffort, setStudioReasoningEffort] = useState(noe.settings?.studioReasoningEffort || 'low')
  const [stepDisplay, setStepDisplay] = useState(noe.settings?.stepDisplay || 'compact')
  const [stepCollapse, setStepCollapse] = useState(noe.settings?.stepCollapse || 'after_done')
  const [speakingRate, setSpeakingRate] = useState(noe.settings?.speakingRate || 240)
  const [autoCompactTokens, setAutoCompactTokens] = useState(noe.settings?.autoCompactTokens ?? 0)
  const [activeProfile, setActiveProfile] = useState(null)
  const [providerCatalog, setProviderCatalog] = useState([])
  const [customProv, setCustomProv] = useState({
    enabled: false,
    label: '自定义兼容通道 (Ollama / vLLM / OpenRouter)',
    baseURL: 'http://127.0.0.1:11434/v1',
    modelsText: 'qwen3:32b',
    contextWindow: 131072,
    requiresKey: false,
  })
  const [usage, setUsage] = useState(null)
  const [magpieInfo, setMagpieInfo] = useState({ available: false, message: '检查中…', registered: [] })

  const [keyStatuses, setKeyStatuses] = useState({ deepseek: false, gemini: false, custom: false })
  const [keyInput, setKeyInput] = useState('')
  const [keyTarget, setKeyTarget] = useState('deepseek')

  const [profileText, setProfileText] = useState('')
  const [conventionText, setConventionText] = useState('')
  const [captureInfo, setCaptureInfo] = useState({ granted: false, mode: 'checking', platform: '' })

  const [storageStats, setStorageStats] = useState(null)
  const [storageLoading, setStorageLoading] = useState(false)
  const [cleaningTarget, setCleaningTarget] = useState('')
  const [tempSandboxStats, setTempSandboxStats] = useState(null)
  const [pruningTempSandbox, setPruningTempSandbox] = useState(false)

  const refreshStorageStats = useCallback(async () => {
    setStorageLoading(true)
    try {
      const [res, sb, corpusInfo] = await Promise.all([
        d.call('storageStats').catch(() => null),
        noe.connected ? noe.request('sandbox.stats', {}).catch(() => null) : Promise.resolve(null),
        noe.connected ? noe.request('corpus.storageInfo', {}).catch(() => null) : Promise.resolve(null),
      ])
      if (res && typeof res === 'object') setStorageStats(res)
      if (sb && typeof sb === 'object') setTempSandboxStats(sb)
      if (corpusInfo?.folderPath) setCorpusFolderPath(String(corpusInfo.folderPath))
    } catch (e) {
      toast(e?.message || '读取存储统计失败')
    } finally {
      setStorageLoading(false)
    }
  }, [])

  const handlePruneTempSandbox = async () => {
    if (!noe.connected || pruningTempSandbox) return
    const ok = await dialog(
      '清理全部会话临时空间？',
      '将清理未挂载本地目录的会话所产生的临时脚本与缓存文件。原料库、作品库及你主动挂载的本机文件夹完全不受影响。',
      '一键清理'
    )
    if (!ok) return
    setPruningTempSandbox(true)
    try {
      const res = await noe.request('sandbox.prune', {})
      await refreshStorageStats()
      toast(res?.removed ? `已清理 ${res.removed} 个临时目录，释放 ${formatBytes(res.freedBytes)}` : '当前没有需要清理的临时文件')
    } catch (e) {
      toast(e?.message || '清理失败')
    } finally {
      setPruningTempSandbox(false)
    }
  }

  useEffect(() => {
    if (tab === 'storage') refreshStorageStats()
  }, [tab, refreshStorageStats])

  const handleCleanStorage = async (target, label) => {
    if (cleaningTarget) return
    if (target === 'snapshots') {
      const ok = await dialog(
        '清理历史快照与恢复站？',
        '将清空各作品库目录中残留的历史版本快照与回收站缓存。不会触碰任何正文 .md 文稿、原料库或活跃会话。',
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
      setStudioReasoningEffort(s.studioReasoningEffort || 'low')
      setStepDisplay(s.stepDisplay || 'compact')
      setStepCollapse(s.stepCollapse || 'after_done')
      setSpeakingRate(s.speakingRate || 240)
      setAutoCompactTokens(s.autoCompactTokens ?? 0)
      setActiveProfile(res.activeProfile || null)
      setProviderCatalog(Array.isArray(res.providers) ? res.providers : [])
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
    }).catch(() => {})
    noe.request('llm.usage').then(setUsage).catch(() => {})
    noe.request('llm.magpieStatus').then(setMagpieInfo).catch(() => setMagpieInfo({ available: false, message: '未能连接到本机 Magpie 网关（127.0.0.1:3425）', registered: [] }))
    noe.request('memory.read', { scope: 'profile' }).then(txt => setProfileText(typeof txt === 'string' ? txt : '')).catch(() => {})
    noe.request('memory.read', { scope: 'space', spaceId: noe.space?.id }).then(txt => setConventionText(typeof txt === 'string' ? txt : '')).catch(() => {})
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

  const updateStudioReasoningEffort = v => {
    setStudioReasoningEffort(v)
    patchKernel({ studioReasoningEffort: v }).then(() => toast('已更新创作台内联 AI 思考力度'))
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

  useEffect(() => {
    d.call('hearthDefaultSpace').then(g => {
      if (g?.path) setBuiltInDefaultPath(String(g.path))
    }).catch(() => {})
    if (noe.connected) {
      noe.request('corpus.storageInfo', {}).then(info => {
        if (info?.folderPath) setCorpusFolderPath(String(info.folderPath))
      }).catch(() => {})
    }
    const bumpMounts = () => setMountRev(v => v + 1)
    window.addEventListener('noe-settings', bumpMounts)
    window.addEventListener('space-mounted', bumpMounts)
    return () => {
      window.removeEventListener('noe-settings', bumpMounts)
      window.removeEventListener('space-mounted', bumpMounts)
    }
  }, [])

  const susieHomePath = useMemo(() => deriveSusieHomePath(
    builtInDefaultPath || noe.getDefaultSpace?.()?.path || '',
    corpusFolderPath,
  ), [builtInDefaultPath, corpusFolderPath, wbVer])

  const handleOpenSusieHome = useCallback(async () => {
    const targetPath = susieHomePath
    if (!targetPath) {
      toast('请在 Susie 桌面应用中打开本地总空间')
      return
    }
    try {
      await d.call('openLocalPath', { path: targetPath, reveal: false })
    } catch {
      const ok = await d.call('revealPath', { path: targetPath }).catch(() => false)
      if (!ok) toast('无法打开本地总空间目录')
    }
  }, [susieHomePath])

  const mountedFolders = useMemo(() => collectUserMountedFolders({
    spaces: noe.spaces,
    workspaces: noe.settings?.workspaces,
    dataDir: d.appInfo?.dataDir,
    builtInDefaultPath,
    defaultSpace: noe.getDefaultSpace?.(),
  }), [wbVer, mountRev, builtInDefaultPath, noe.spaces, noe.settings?.workspaces])

  const handleFolderUnmounted = useCallback((removedKey) => {
    setMountRev(v => v + 1)
    const remaining = mountedFolders.filter(f => f.key !== removedKey)
    if (remaining.length > 0) {
      setTab('mount:' + remaining[0].key)
    } else {
      setTab('storage')
    }
  }, [mountedFolders])

  const q = filterText.trim().toLowerCase()
  const visibleGroups = TAB_GROUPS
    .map(g => ({
      label: g.label,
      items: q ? g.items.filter(t => (t[1] + ' ' + t[3] + ' ' + g.label).toLowerCase().includes(q)) : g.items,
    }))
    .filter(g => g.items.length > 0)

  const mountGroupMatchesQuery = !q || '已挂载文件夹 挂载 项目 工作区 权限 约定 agents.md'.includes(q)
  const visibleMountedFolders = q
    ? mountedFolders.filter(f => `${f.name} ${f.path} 已挂载文件夹 项目 工作区 agents.md`.toLowerCase().includes(q))
    : mountedFolders
  const showMountedGroup = mountGroupMatchesQuery || visibleMountedFolders.length > 0

  const isMountTab = typeof tab === 'string' && tab.startsWith('mount:')
  const activeMountedFolder = isMountTab
    ? (mountedFolders.find(f => ('mount:' + f.key) === tab || (f.spaceId && ('mount:' + f.spaceId) === tab)) || null)
    : null

  const monthKey = new Date().toISOString().slice(0, 7)
  const monthUsage = usage?.months?.[monthKey]

  return (
    <div
      className="nf-settings-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="系统设置"
      onMouseDown={e => { if (e.target === e.currentTarget) onClose?.() }}
    >
      <div className="nf-settings-page">
        <button type="button" className="nf-settings-close-x" title="关闭设置 (Esc)" aria-label="关闭设置" onClick={onClose}>
          <X size={16} />
        </button>
        <aside className="nf-settings-sidebar">
          <div className="nf-settings-back" style={{ cursor: 'default' }}>
            <span>设置</span>
          </div>

          <label className="nf-settings-search">
            <Search size={13.5} />
            <input type="search" placeholder="搜索设置项…" value={filterText} onChange={e => setFilterText(e.target.value)} />
          </label>

          <nav className="nf-settings-nav" role="tablist">
            {visibleGroups.map(group => (
              <div key={group.label} className="nf-settings-nav-group">
                <div className="nf-settings-group-label">{group.label}</div>
                {group.items.map(([id, label, Icon]) => (
                  <button key={id} role="tab" aria-selected={tab === id} onClick={() => setTab(id)}>
                    <Icon size={15} /><span>{label}</span>
                  </button>
                ))}
              </div>
            ))}

            {showMountedGroup && (
              <div className="nf-settings-nav-group">
                <div className="nf-settings-group-label">已挂载文件夹</div>

                {mountedFolders.length === 0 ? (
                  <div
                    style={{
                      padding: '4px 10px 6px',
                      fontSize: 11.5,
                      color: 'var(--faint)',
                      lineHeight: 1.5,
                      whiteSpace: 'normal',
                    }}
                  >
                    在对话中挂载本机文件夹后，将集中显示于此管理权限与约定。
                  </div>
                ) : (
                  visibleMountedFolders.map(item => {
                    const tabId = 'mount:' + item.key
                    const selected = activeMountedFolder ? activeMountedFolder.key === item.key : tab === tabId
                    const FolderIcon = selected ? FolderOpen : Folder
                    return (
                      <button
                        key={item.key}
                        type="button"
                        role="tab"
                        aria-selected={selected}
                        title={item.path}
                        onClick={() => setTab(tabId)}
                      >
                        <FolderIcon size={15} />
                        <span
                          style={{
                            flex: 1,
                            minWidth: 0,
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                          }}
                        >
                          {item.name}
                        </span>
                        {!item.available && (
                          <span
                            title="目录不可用"
                            aria-label="目录不可用"
                            style={{ fontSize: 11, flexShrink: 0 }}
                          >
                            ⚠️
                          </span>
                        )}
                      </button>
                    )
                  })
                )}
              </div>
            )}
          </nav>

          <div className="nf-settings-ver">
            {d.appInfo?.channel === 'release' ? `Susie ${d.appInfo.version}` : (d.appInfo?.displayName || 'susietest')}
          </div>
        </aside>

        <main ref={mainRef} className="nf-settings-main">
          <div className="nf-settings-inner">
            {isMountTab && (
              <SettingsMountedFoldersTab
                folder={activeMountedFolder}
                onUnmounted={handleFolderUnmounted}
              />
            )}

            {tab === 'engines' && <SettingsEnginesTab />}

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
                studioReasoningEffort={studioReasoningEffort}
                updateStudioReasoningEffort={updateStudioReasoningEffort}
              />
            )}

            {tab === 'inbox' && <SettingsInboxTab />}

            {tab === 'about' && (
              <SettingsAboutTab
                onOpenReleaseNotes={onOpenReleaseNotes}
                updatePref={updatePref}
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

            {tab === 'storage' && (() => {
              const totalBytes = Math.max(0, Number(storageStats?.totalBytes) || 0)
              const cats = storageStats?.categories || {}
              const cleanable = storageStats?.cleanable || {}
              const browserCacheBytes = Number(cleanable.browserCache ?? cats.browserCache ?? 0)
              const snapshotsBytes = Number(cleanable.snapshots ?? 0)
              const tempBytes = Number(cleanable.temp ?? 0)

              return (
                <>
                  <h2 className="nf-sec-title">存储</h2>
                  <p className="nf-sec-intro">所有文稿、原料库与对话历史均以开放格式保存在你的本机，可随时备份或导出到 Obsidian。</p>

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

                  <h3 className="nf-group-label">缓存与临时空间清理</h3>
                  <div className="nf-card">
                    <div className="nf-card-row">
                      <div className="nf-card-meta">
                        <span className="nf-label">
                          会话临时空间
                          {tempSandboxStats ? ` · ${tempSandboxStats.count} 个目录` : ''}
                        </span>
                        <span className="nf-desc">未挂载本机文件夹时，伙伴生成的脚本与中间产物保存在独立临时空间；原料库、作品库与本机目录不受影响</span>
                      </div>
                      <div className="nf-storage-clean-right">
                        <span className="nf-storage-size">{tempSandboxStats ? formatBytes(tempSandboxStats.totalBytes) : '—'}</span>
                        <button
                          type="button"
                          className="nf-btn-soft"
                          disabled={pruningTempSandbox || !tempSandboxStats || tempSandboxStats.count === 0}
                          onClick={handlePruneTempSandbox}
                        >
                          <Trash2 size={12.5} />
                          <span>{pruningTempSandbox ? '清理中…' : '清理'}</span>
                        </button>
                      </div>
                    </div>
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
                        <span className="nf-label">Susie 本地总空间</span>
                        <span className="nf-desc">
                          <code>{formatHomePathDisplay(susieHomePath)}</code> · 统一存放 <code>原料/</code> 与 <code>作品/</code>（按需创建）
                        </span>
                      </div>
                      <button
                        className="nf-btn-soft"
                        type="button"
                        title={susieHomePath || '~/Documents/Susie'}
                        onClick={handleOpenSusieHome}
                      >
                        <FolderOpen size={13} />
                        <span>打开总空间</span>
                      </button>
                    </div>
                    <div className="nf-card-row">
                      <div className="nf-card-meta">
                        <span className="nf-label">本地数据目录{d.appInfo?.channel === 'test' ? '（隔离测试通道）' : ''}</span>
                        <span className="nf-desc">{d.appInfo?.dataDir ? <code>{d.appInfo.dataDir}</code> : '所有稿件、原料库与对话历史均以开放格式保存在本机'}</span>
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
                          <span className="nf-label">从正式版只读导入原料库副本</span>
                          <span className="nf-desc">仅读取正式版 Susie 原料库并追加缺失条目到当前测试通道，绝不修改正式版任何文件</span>
                        </div>
                        <button className="nf-btn-soft accent" type="button" onClick={async () => {
                          try {
                            const res = await d.call('importReleaseCorpus')
                            const parts = []
                            if (res?.imported) parts.push(`已导入 ${res.imported} 条`)
                            if (res?.skipped) parts.push(`跳过重复 ${res.skipped} 条`)
                            if (res?.failed) parts.push(`失败 ${res.failed} 条`)
                            toast(parts.length ? parts.join(' · ') : '没有需要导入的新原料')
                            refreshStorageStats()
                          } catch (e) { toast(e?.message || '导入失败') }
                        }}>导入副本</button>
                      </div>
                    )}
                  </div>
                </>
              )
            })()}
          </div>
        </main>
      </div>
    </div>
  )
}
