import React, { useEffect, useState } from 'react'
import { Settings2, Globe, Sparkles, ShieldCheck, Flame, X, Check, Download } from 'lucide-react'
import { desk as d } from './main.js'
import { noe } from './hearth.js'
import { toast } from './ui.js'

const TABS = [
  ['general', '通用与外观', Settings2],
  ['ai', '模型与云端直连', Globe],
  ['memory', '记忆与技能', Sparkles],
  ['privacy', '隐私与权限', ShieldCheck],
  ['capture', '燃料捕捉与数据', Flame]
]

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

export function SettingsModal({ initialTab = 'general', onClose }) {
  const [tab, setTab] = useState(TABS.some(t => t[0] === initialTab) ? initialTab : 'general')
  const [displayName, setDisplayName] = useState(d.prefs.displayName || '本地用户')
  const [bio, setBio] = useState(d.db.bio || '')
  const [theme, setTheme] = useState(d.db.theme || 'ink')
  const [serif, setSerif] = useState(d.db.typography?.serif !== false)
  const [fontSize, setFontSize] = useState(d.db.typography?.size || 17)
  const [lineHeight, setLineHeight] = useState(d.db.typography?.lineHeight || 1.9)

  const [providers, setProviders] = useState([])
  const [provider, setProvider] = useState(noe.settings?.provider || 'magpie')
  const [model, setModel] = useState(noe.settings?.model || '')
  const [customBaseUrl, setCustomBaseUrl] = useState(noe.settings?.customBaseUrl || '')
  const [customModel, setCustomModel] = useState(noe.settings?.customModel || '')
  const [autoCompactTokens, setAutoCompactTokens] = useState(noe.settings?.autoCompactTokens || 24000)
  const [policy, setPolicy] = useState(noe.settings?.policy || 'suggest')
  const [speakingRate, setSpeakingRate] = useState(noe.settings?.speakingRate || 240)
  const [perms, setPerms] = useState({
    sendNotes: false,
    allowWorkspaceRead: true,
    allowFuelSearch: true,
    allowWebPageContext: true,
    ...(noe.settings?.permissions || {})
  })
  const [usage, setUsage] = useState(null)
  const [magpieMsg, setMagpieMsg] = useState('')

  const [keyStatuses, setKeyStatuses] = useState({ deepseek: false, openai: false, custom: false })
  const [keyInput, setKeyInput] = useState('')
  const [keyTarget, setKeyTarget] = useState('deepseek')

  const [profileText, setProfileText] = useState('')
  const [conventionText, setConventionText] = useState('')
  const [skills, setSkills] = useState([])
  const [captureInfo, setCaptureInfo] = useState({ granted: false, mode: 'checking', platform: '' })
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    const onEsc = e => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onEsc)
    return () => window.removeEventListener('keydown', onEsc)
  }, [onClose])

  useEffect(() => {
    d.call('captureInfo').then(setCaptureInfo).catch(() => {})
    d.call('aiStatus', { provider: 'deepseek' }).then(st => {
      if (st?.statuses) setKeyStatuses(st.statuses)
    }).catch(() => {})
    if (noe.connected) {
      noe.request('llm.providers').then(res => {
        setProviders(res.providers || [])
        const s = res.settings || {}
        setProvider(s.provider || 'magpie')
        setModel(s.model || '')
        setCustomBaseUrl(s.customBaseUrl || '')
        setCustomModel(s.customModel || '')
        setAutoCompactTokens(s.autoCompactTokens || 24000)
        setPolicy(s.policy || 'suggest')
        setSpeakingRate(s.speakingRate || 240)
        if (s.permissions) setPerms(p => ({ ...p, ...s.permissions }))
      }).catch(() => {})
      noe.request('llm.usage').then(setUsage).catch(() => {})
      noe.request('llm.magpieStatus').then(st => {
        setMagpieMsg(st.available ? '已连接 127.0.0.1:3425' : (st.message || '未检测到 Magpie 网关'))
      }).catch(() => setMagpieMsg('未检测到 Magpie 网关'))
      noe.request('memory.read', { scope: 'profile' }).then(txt => setProfileText(typeof txt === 'string' ? txt : '')).catch(() => {})
      noe.request('memory.read', { scope: 'space', spaceId: noe.space?.id }).then(txt => setConventionText(typeof txt === 'string' ? txt : '')).catch(() => {})
      noe.request('skill.list', { spaceId: noe.space?.id }).then(list => setSkills(list || [])).catch(() => {})
    }
  }, [])

  const applyThemePreview = next => {
    setTheme(next)
    document.documentElement.dataset.theme = next
  }

  async function saveAll() {
    setSaving(true)
    try {
      await d.call('preferences', {
        ...d.prefs,
        displayName: displayName.trim() || '本地用户',
        engine: provider
      })
      d.prefs.displayName = displayName.trim() || '本地用户'
      d.db.bio = bio
      d.db.theme = theme
      d.db.typography = { serif, size: Number(fontSize), lineHeight: Number(lineHeight) }
      d.theme(theme)
      d.applyTypography()
      d.dirty()
      await d.flush()

      if (noe.connected) {
        noe.settings = await noe.request('settings.update', {
          provider,
          model,
          customBaseUrl: customBaseUrl.trim(),
          customModel: customModel.trim(),
          autoCompactTokens: Number(autoCompactTokens),
          policy,
          speakingRate: Number(speakingRate),
          permissions: perms
        })
        await noe.request('memory.writeProfile', { text: profileText }).catch(() => {})
        window.dispatchEvent(new Event('noe-settings'))
      }
      window.dispatchEvent(new Event('workspace'))
      toast('设置已保存')
      onClose()
    } catch (e) {
      toast(e?.message || '保存设置失败')
    } finally {
      setSaving(false)
    }
  }

  async function saveCloudKey() {
    if (!keyInput.trim()) return
    await d.call('aiSaveKey', { provider: keyTarget, key: keyInput.trim() })
    setKeyStatuses(s => ({ ...s, [keyTarget]: true }))
    setKeyInput('')
    toast(`已加密保存 ${keyTarget.toUpperCase()} API 密钥`)
  }

  async function testCloudKey() {
    try {
      await d.call('aiTest', { provider: keyTarget, baseUrl: customBaseUrl })
      toast(`✓ ${keyTarget.toUpperCase()} 接口连通正常`)
    } catch (e) {
      toast(e?.message || '连接测试失败')
    }
  }

  const activeProvider = providers.find(p => p.id === provider)
  const modelChoices = [...new Set([activeProvider?.defaultModel, ...(activeProvider?.models || []), model].filter(Boolean))]
  const monthKey = new Date().toISOString().slice(0, 7)
  const monthUsage = usage?.months?.[monthKey]

  return (
    <div className="nf-modal-backdrop" onMouseDown={e => { if (e.target === e.currentTarget) onClose() }}>
      <div className="nf-settings-dialog" role="dialog" aria-label="设置">
        <div className="nf-settings-head">
          <h2>设置</h2>
          <button className="nf-icon-btn" onClick={onClose} aria-label="关闭设置"><X size={16} /></button>
        </div>
        <div className="nf-settings-body">
          <nav className="nf-settings-nav" role="tablist">
            {TABS.map(([id, label, Icon]) => (
              <button key={id} role="tab" aria-selected={tab === id} onClick={() => setTab(id)}>
                <Icon size={15} />
                <span>{label}</span>
              </button>
            ))}
            <small>NoefLare 0.7 · Hearth 0.2</small>
          </nav>

          <div className="nf-settings-content">
            {tab === 'general' && (
              <>
                <div className="nf-setting-card">
                  <div className="nf-setting-row">
                    <div><strong>显示名称</strong><small>显示在左下角个人栏，数据纯本地存储</small></div>
                    <input type="text" value={displayName} maxLength={24} onChange={e => setDisplayName(e.target.value)} />
                  </div>
                  <div>
                    <strong style={{ fontSize: 13 }}>个人简介</strong>
                    <textarea rows={2} maxLength={80} style={{ marginTop: 6 }} value={bio} onChange={e => setBio(e.target.value)} placeholder="例如：记录城市里早起和晚归的人…" />
                  </div>
                </div>
                <div className="nf-setting-card">
                  <div className="nf-setting-row">
                    <div><strong>主题外观</strong><small>宣纸浅色 / 墨夜深色</small></div>
                    <div className="nf-seg">
                      <button type="button" aria-pressed={theme === 'ink'} onClick={() => applyThemePreview('ink')}>宣纸浅色</button>
                      <button type="button" aria-pressed={theme === 'night'} onClick={() => applyThemePreview('night')}>墨夜深色</button>
                    </div>
                  </div>
                  <div className="nf-setting-row">
                    <div><strong>正文字体</strong><small>正文编辑区排版字体</small></div>
                    <div className="nf-seg">
                      <button type="button" aria-pressed={serif} onClick={() => setSerif(true)}>宋体</button>
                      <button type="button" aria-pressed={!serif} onClick={() => setSerif(false)}>系统无衬线</button>
                    </div>
                  </div>
                  <div className="nf-setting-row">
                    <div><strong>正文字号</strong><small>{fontSize} px</small></div>
                    <input type="range" min={15} max={22} step={1} value={fontSize} onChange={e => setFontSize(Number(e.target.value))} />
                  </div>
                  <div className="nf-setting-row">
                    <div><strong>正文行高</strong><small>{lineHeight} 倍</small></div>
                    <input type="range" min={1.6} max={2.3} step={0.05} value={lineHeight} onChange={e => setLineHeight(Number(e.target.value))} />
                  </div>
                </div>
              </>
            )}

            {tab === 'ai' && (
              <>
                <div className="nf-setting-card">
                  <div className="nf-setting-row">
                    <div><strong>默认模型服务</strong><small>Hearth 0.2 已支持云端直连与任意 OpenAI 兼容网关</small></div>
                    <select value={provider} onChange={e => {
                      const next = e.target.value
                      setProvider(next)
                      const match = providers.find(p => p.id === next)
                      setModel(match?.defaultModel || '')
                      if (['deepseek', 'openai', 'custom'].includes(next)) setKeyTarget(next)
                    }}>
                      {providers.map(p => <option key={p.id} value={p.id}>{p.label}</option>)}
                    </select>
                  </div>
                  {provider === 'custom' ? (
                    <>
                      <div className="nf-setting-row">
                        <div><strong>Base URL</strong><small>例如 https://openrouter.ai/api/v1</small></div>
                        <input type="text" style={{ width: 290 }} value={customBaseUrl} onChange={e => setCustomBaseUrl(e.target.value)} placeholder="https://api.xxx.com/v1" />
                      </div>
                      <div className="nf-setting-row">
                        <div><strong>模型名称</strong><small>例如 claude-3.7-sonnet / qwen-plus</small></div>
                        <input type="text" style={{ width: 290 }} value={customModel} onChange={e => setCustomModel(e.target.value)} placeholder="model-name" />
                      </div>
                    </>
                  ) : modelChoices.length > 0 && (
                    <div className="nf-setting-row">
                      <div><strong>默认模型</strong></div>
                      <select value={model} onChange={e => setModel(e.target.value)}>
                        {modelChoices.map(m => <option key={m} value={m}>{m}</option>)}
                      </select>
                    </div>
                  )}
                  {provider === 'magpie' && (
                    <small style={{ color: 'var(--muted)' }}>本机 Magpie 网关（127.0.0.1:3425）：{magpieMsg || '检查中…'}</small>
                  )}
                  <small style={{ color: 'var(--muted)' }}>
                    本月用量（{monthKey}）：{(monthUsage?.calls || 0).toLocaleString()} 次 · {(monthUsage?.totalTokens || 0).toLocaleString()} tokens
                  </small>
                </div>

                <div className="nf-setting-card">
                  <div className="nf-setting-row">
                    <div>
                      <strong>云端直连 API 密钥（系统钥匙串加密）</strong>
                      <small>通过 Electron safeStorage 加密保存，绝不写入明文配置</small>
                    </div>
                    <select value={keyTarget} onChange={e => setKeyTarget(e.target.value)}>
                      <option value="deepseek">DeepSeek {keyStatuses.deepseek ? '✓' : ''}</option>
                      <option value="openai">OpenAI {keyStatuses.openai ? '✓' : ''}</option>
                      <option value="custom">自定义 API {keyStatuses.custom ? '✓' : ''}</option>
                    </select>
                  </div>
                  <div className="nf-setting-actions">
                    <input type="password" style={{ flex: 1 }} placeholder={`粘贴 ${keyTarget} API Key…`} value={keyInput} onChange={e => setKeyInput(e.target.value)} />
                    <button className="primary" type="button" disabled={!keyInput.trim()} onClick={saveCloudKey}>加密保存</button>
                    {keyStatuses[keyTarget] && (
                      <>
                        <button className="soft" type="button" onClick={testCloudKey}>测试连接</button>
                        <button className="soft" type="button" onClick={async () => {
                          await d.call('aiRemove', { provider: keyTarget })
                          setKeyStatuses(s => ({ ...s, [keyTarget]: false }))
                          toast('已移除密钥')
                        }}>移除</button>
                      </>
                    )}
                  </div>
                </div>
              </>
            )}

            {tab === 'memory' && (
              <>
                <div className="nf-setting-card">
                  <strong style={{ fontSize: 13 }}>全局写作档案（所有空间共享 · profile.md）</strong>
                  <textarea rows={4} value={profileText} onChange={e => setProfileText(e.target.value)} placeholder="记录你的文风偏好、口播习惯与禁忌用词，所有空间的 Noe 都会自动遵循…" />
                </div>
                <div className="nf-setting-card">
                  <div className="nf-setting-row">
                    <div>
                      <strong>当前空间约定（{noe.space?.name || '日常散稿'} · NOEFLARE.md）</strong>
                      <small>只对本空间生效的栏目规则、受众画像与语气</small>
                    </div>
                    <button className="soft" type="button" onClick={() => { onClose(); noe.convention() }}>在正文区编辑</button>
                  </div>
                  <textarea rows={3} readOnly value={conventionText || '（暂无 NOEFLARE.md，点右上按钮可立即创建）'} />
                </div>
                <div className="nf-setting-card">
                  <strong style={{ fontSize: 13 }}>Hearth 已挂载的写作技能（{skills.length} 项）</strong>
                  <div className="nf-skill-grid">
                    {skills.map(s => (
                      <div key={s.name} className="nf-skill-chip">
                        <strong>{s.name}</strong>
                        <small>{s.description}</small>
                      </div>
                    ))}
                  </div>
                </div>
              </>
            )}

            {tab === 'privacy' && (
              <>
                <div className="nf-setting-card">
                  <div className="nf-setting-row">
                    <div><strong>Agent 自主程度</strong><small>修改已有正文始终经由 Diff 建议卡供你采纳或撤销</small></div>
                    <div className="nf-seg">
                      {[['suggest', '只建议'], ['draft', '草稿自治'], ['managed', '托管']].map(([k, lbl]) => (
                        <button key={k} type="button" aria-pressed={policy === k} onClick={() => setPolicy(k)}>{lbl}</button>
                      ))}
                    </div>
                  </div>
                  <div className="nf-setting-row">
                    <div><strong>上下文自动压缩阈值</strong><small>超过 {Math.round(autoCompactTokens / 1000)}k tokens 自动摘要早前对话</small></div>
                    <input type="range" min={8000} max={80000} step={4000} value={autoCompactTokens} onChange={e => setAutoCompactTokens(Number(e.target.value))} />
                  </div>
                  <div className="nf-setting-row">
                    <div><strong>口播估算语速</strong><small>{speakingRate} 字/分钟</small></div>
                    <input type="range" min={120} max={420} step={10} value={speakingRate} onChange={e => setSpeakingRate(Number(e.target.value))} />
                  </div>
                </div>

                <div className="nf-setting-card">
                  <strong style={{ fontSize: 13 }}>资料发送权限（落地 Cindy 内核建议）</strong>
                  <div className="nf-setting-row">
                    <div><strong>允许自动发送语料备注</strong><small>关闭时，Noe 主动检索语料仅读取原文与来源，不读取你的私人备注</small></div>
                    <Toggle checked={perms.sendNotes} label="允许发送语料备注" onChange={v => setPerms(p => ({ ...p, sendNotes: v }))} />
                  </div>
                  <div className="nf-setting-row">
                    <div><strong>允许跨稿读取空间文稿</strong><small>控制 Noe 是否可调用 workspace.list 与读取其他草稿</small></div>
                    <Toggle checked={perms.allowWorkspaceRead} label="允许跨稿读取" onChange={v => setPerms(p => ({ ...p, allowWorkspaceRead: v }))} />
                  </div>
                  <div className="nf-setting-row">
                    <div><strong>允许自动检索全局语料库</strong><small>控制 Noe 是否可调用 fuel.search / fuel.read</small></div>
                    <Toggle checked={perms.allowFuelSearch} label="允许自动检索语料" onChange={v => setPerms(p => ({ ...p, allowFuelSearch: v }))} />
                  </div>
                  <div className="nf-setting-row">
                    <div><strong>允许附带内置浏览器网页原文</strong><small>关闭后禁用「读本页」自动提取网页正文发送给模型</small></div>
                    <Toggle checked={perms.allowWebPageContext} label="允许读取网页" onChange={v => setPerms(p => ({ ...p, allowWebPageContext: v }))} />
                  </div>
                </div>
              </>
            )}

            {tab === 'capture' && (
              <>
                <div className="nf-setting-card">
                  <div className="nf-setting-row">
                    <div>
                      <strong>原生燃料捕捉引擎</strong>
                      <small>
                        {captureInfo.mode === 'mac-native-vision'
                          ? `macOS 原生 Swift ScreenCaptureKit + Apple Vision OCR（录屏权限：${captureInfo.granted ? '已授权' : '未授权 · 可用窗口选择/试用连摘'}）`
                          : `跨平台 Electron 捕捉适配器（${captureInfo.platform || 'desktop'}）`}
                      </small>
                    </div>
                  </div>
                  <div className="nf-setting-actions">
                    <button className="primary" type="button" onClick={() => { onClose(); d.call('scan') }}>立即全屏捕捉 (⌥⇧S)</button>
                    <button className="soft" type="button" onClick={() => { onClose(); d.call('pickScreen') }}>选择窗口/屏幕</button>
                    <button className="soft" type="button" onClick={() => { onClose(); d.call('practice') }}>试用原生连摘</button>
                    <button className="soft" type="button" onClick={() => { onClose(); d.call('image') }}>图片识字 (⌘O)</button>
                    {!captureInfo.granted && captureInfo.platform === 'darwin' && (
                      <button className="soft" type="button" onClick={() => d.call('captureSettings')}>打开录屏权限设置</button>
                    )}
                  </div>
                </div>
                <div className="nf-setting-card">
                  <div className="nf-setting-row">
                    <div>
                      <strong>原型数据隔离与迁移</strong>
                      <small>数据位于独立目录，绝不修改你原有的 ShijuLocal 生产数据。</small>
                    </div>
                  </div>
                  <div className="nf-setting-actions">
                    <button className="soft" type="button" onClick={async () => {
                      const res = await d.call('importLegacyClips')
                      toast(res?.imported > 0 ? `✓ 已只读导入 ${res.imported} 条原有语料` : (res?.message || '暂无新增语料'))
                    }}><Download size={14} />从原有 NoefLare 只读导入语料</button>
                    <button className="soft" type="button" onClick={() => d.call('folder')}>打开原型数据目录</button>
                    <button className="soft" type="button" onClick={() => d.call('vault')}>设置 Obsidian 目录…</button>
                  </div>
                </div>
              </>
            )}

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 'auto', paddingTop: 8 }}>
              <button className="soft" type="button" onClick={onClose}>取消</button>
              <button className="primary" type="button" disabled={saving} onClick={saveAll}>
                <Check size={14} />{saving ? '保存中…' : '保存设置'}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
