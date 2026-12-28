import React, { useState } from 'react'
import { Check, ChevronDown, ChevronRight } from 'lucide-react'
import { desk as d } from './services/desk.js'
import { keychainLabel } from './platform.js'
import { toast } from './ui.js'
import { SegmentedControl, UnderlineTabs } from './Primitives.jsx'
import { MotionCollapse } from './motion.js'
import { CustomProviderCard, formatCtxLabel } from './SettingsExtensions.jsx'

export function SettingsAiTab({
  magpieInfo,
  reasoningEffort, setReasoningEffort,
  activeProfile, setActiveProfile,
  autoCompactTokens, setAutoCompactTokens,
  providerCatalog, setProviderCatalog,
  provider, setProvider,
  model, setModel,
  keyStatuses, setKeyStatuses,
  keyTarget, setKeyTarget,
  keyInput, setKeyInput,
  saveCloudKey, testCloudKey,
  customProv, setCustomProv,
  patchKernel,
  usage, monthKey, monthUsage,
}) {
  const [subTab, setSubTab] = useState('channels')
  const [customOpen, setCustomOpen] = useState(false)
  const [compactOpen, setCompactOpen] = useState(false)

  const compactLabel = autoCompactTokens === 64000
    ? '64K'
    : autoCompactTokens === 128000
      ? '128K'
      : autoCompactTokens === 512000
        ? '512K'
        : '自适应 (75%)'

  const historyMonths = Object.entries(usage?.months || {})
    .filter(([k]) => k !== monthKey)
    .sort((a, b) => b[0].localeCompare(a[0]))

  const allMonths = [
    [monthKey, monthUsage || { calls: 0, totalTokens: 0, cachedTokens: 0, reasoningTokens: 0 }],
    ...historyMonths,
  ]

  return (
    <>
      <h2 className="nf-sec-title">模型供应商</h2>

      <UnderlineTabs
        ariaLabel="模型供应商视图切换"
        value={subTab}
        onChange={setSubTab}
        tabs={[
          { value: 'channels', label: '模型通道' },
          { value: 'usage', label: '用量统计' },
        ]}
      />

      {subTab === 'channels' && (
        <>
          <div className="nf-card">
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
                <option value="custom">自定义通道密钥 {keyStatuses.custom ? '· 已配置' : ''}</option>
              </select>
            </div>
            <div className="nf-card-row">
              <input
                type="password"
                className="nf-input-grow"
                placeholder={`粘贴 ${keyTarget === 'gemini' ? 'Gemini' : keyTarget === 'custom' ? '自定义通道' : 'DeepSeek'} API Key…`}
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

          <h3 className="nf-group-label">高级通道与上下文</h3>
          <div className="nf-card nf-collapse-card">
            <button
              type="button"
              className="nf-card-row clickable nf-collapse-trigger"
              aria-expanded={customOpen}
              onClick={() => setCustomOpen(v => !v)}
            >
              <div className="nf-card-meta">
                <span className="nf-label">自定义 OpenAI 兼容通道</span>
                <span className="nf-desc">
                  {customProv.enabled ? `已启用 · ${customProv.baseURL}` : '未启用 · 支持 Ollama / vLLM / OpenRouter'}
                </span>
              </div>
              <span className="nf-collapse-meta">
                <span>{customOpen ? '收起' : '配置'}</span>
                {customOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
              </span>
            </button>
            <MotionCollapse open={customOpen} className="nf-collapse-body">
              <CustomProviderCard
                embedded
                customProv={customProv}
                setCustomProv={setCustomProv}
                patchKernel={patchKernel}
                setProviderCatalog={setProviderCatalog}
              />
            </MotionCollapse>
          </div>

          <div className="nf-card nf-collapse-card">
            <button
              type="button"
              className="nf-card-row clickable nf-collapse-trigger"
              aria-expanded={compactOpen}
              onClick={() => setCompactOpen(v => !v)}
            >
              <div className="nf-card-meta">
                <span className="nf-label">上下文自动压缩策略</span>
                <span className="nf-desc">
                  当前窗口：{formatCtxLabel(activeProfile?.contextWindow)} · 压缩阈值：{compactLabel}
                </span>
              </div>
              <span className="nf-collapse-meta">
                <span>{compactOpen ? '收起' : '调整'}</span>
                {compactOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
              </span>
            </button>
            <MotionCollapse open={compactOpen} className="nf-collapse-body">
              <div className="nf-card-row">
                <div className="nf-card-meta">
                  <span className="nf-label">压缩触发阈值</span>
                  <span className="nf-desc">
                    模型总容量 {(activeProfile?.contextWindow || 1_048_576).toLocaleString()} tokens · 先无损折叠旧工具大输出，接近水位再保留引用编号结构化压缩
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
            </MotionCollapse>
          </div>
        </>
      )}

      {subTab === 'usage' && (
        <>
          <div className="nf-usage-summary">
            <div className="nf-usage-stat">
              <span className="nf-usage-label">本月调用次数</span>
              <strong>{(monthUsage?.calls || 0).toLocaleString()}</strong>
            </div>
            <div className="nf-usage-stat">
              <span className="nf-usage-label">本月总 Tokens</span>
              <strong>{(monthUsage?.totalTokens || 0).toLocaleString()}</strong>
            </div>
            <div className="nf-usage-stat">
              <span className="nf-usage-label">缓存命中 Tokens</span>
              <strong>{(monthUsage?.cachedTokens || 0).toLocaleString()}</strong>
            </div>
            <div className="nf-usage-stat">
              <span className="nf-usage-label">推理 Tokens</span>
              <strong>{(monthUsage?.reasoningTokens || 0).toLocaleString()}</strong>
            </div>
          </div>

          <h3 className="nf-group-label">月度明细（当月与历史记录）</h3>
          <div className="nf-card">
            <div className="nf-usage-table-head">
              <span>月份</span>
              <span>调用次数</span>
              <span>总 Tokens</span>
              <span>缓存命中</span>
              <span>推理 Tokens</span>
            </div>
            {allMonths.map(([key, row]) => (
              <div key={key} className="nf-usage-table-row">
                <span className="nf-usage-month">
                  {key}
                  {key === monthKey && <em className="nf-ctx-badge">本月</em>}
                </span>
                <span className="nf-mono">{(row?.calls || 0).toLocaleString()}</span>
                <span className="nf-mono">{(row?.totalTokens || 0).toLocaleString()}</span>
                <span className="nf-mono">{(row?.cachedTokens || 0).toLocaleString()}</span>
                <span className="nf-mono">{(row?.reasoningTokens || 0).toLocaleString()}</span>
              </div>
            ))}
          </div>
          {!historyMonths.length && (
            <p className="nf-sec-sub">暂无更早月份的历史用量记录。</p>
          )}
        </>
      )}
    </>
  )
}
