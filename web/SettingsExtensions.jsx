import React, { useState } from 'react'
import * as Dialog from '@radix-ui/react-dialog'
import {
  Plus, Trash2, RefreshCw, ChevronDown, ChevronRight,
  Mail, MessageSquare, X,
} from 'lucide-react'
import { noe } from './hearth.js'
import { toast } from './ui.js'

export const SAMPLE_PROFILE = `- 我偏爱克制、口语化、有具体画面感的中文表达
- 少用空洞的形容词与排比，直接从动作或场景切入
- 口播稿每句尽量不超过 20 个字，方便自然换气`

export const SAMPLE_CONVENTION = `- 受众：对 AI 和高效创作感兴趣的独立创作者
- 口吻：像朋友面对面复盘，不端着、不说教
- 引用纪律：带引号的原话必须与语料库逐字一致`

export const KEEP_SECRET = '__KEEP_SECRET__'
const SECRET_KEY_RE = /(SECRET|PASS|PASSWORD|TOKEN|KEY|AUTH|COOKIE|CREDENTIAL)/i

export function formatCtxLabel(tokens) {
  if (!tokens) return '1M'
  return tokens >= 1_000_000 ? `${Math.round(tokens / 1_000_000)}M` : `${Math.round(tokens / 1024)}K`
}

export function Toggle({ checked, onChange, label }) {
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

export function mapToRows(obj = {}, secretKeys = [], scope = 'env') {
  const secSet = new Set(secretKeys || [])
  const keys = new Set([
    ...Object.keys(obj || {}),
    ...[...secSet].filter(s => s.startsWith(`${scope}:`)).map(s => s.slice(scope.length + 1)),
  ])
  if (!keys.size) return []
  return [...keys].map(key => {
    const isSavedSecret = secSet.has(`${scope}:${key}`)
    return { key, value: isSavedSecret ? '' : String(obj?.[key] ?? ''), hasSaved: isSavedSecret }
  })
}

export function rowsToMap(rows = []) {
  const out = {}
  for (const r of rows) {
    const k = String(r.key || '').trim()
    if (!k) continue
    if (r.hasSaved && !r.value) out[k] = KEEP_SECRET
    else out[k] = String(r.value ?? '')
  }
  return out
}

export function KeyValueEditor({ label, rows, onChange, keyPlaceholder, valuePlaceholder }) {
  const updateRow = (idx, patch) => onChange(rows.map((r, i) => (i === idx ? { ...r, ...patch } : r)))
  const removeRow = idx => onChange(rows.filter((_, i) => i !== idx))
  const addRow = () => onChange([...rows, { key: '', value: '', hasSaved: false }])
  return (
    <div className="nf-kv-editor">
      <div className="nf-kv-head">
        <span>{label}</span>
        <button type="button" className="nf-btn-soft" onClick={addRow}><Plus size={11} />添加项</button>
      </div>
      {rows.map((r, idx) => {
        const isSecret = r.hasSaved || SECRET_KEY_RE.test(r.key)
        return (
          <div key={idx} className="nf-kv-row">
            <input
              value={r.key}
              onChange={e => updateRow(idx, { key: e.target.value })}
              placeholder={keyPlaceholder}
            />
            <input
              type={isSecret ? 'password' : 'text'}
              value={r.value}
              onChange={e => updateRow(idx, { value: e.target.value })}
              placeholder={r.hasSaved ? '已安全保存，留空保持不变' : valuePlaceholder}
            />
            <button type="button" className="nf-btn-soft" title="移除" onClick={() => removeRow(idx)}>
              <Trash2 size={12} />
            </button>
          </div>
        )
      })}
    </div>
  )
}

export function CustomProviderCard({ customProv, setCustomProv, patchKernel, setProviderCatalog, embedded = false }) {
  const content = (
    <>
      <div className="nf-card-row">
        <div className="nf-card-meta">
          <span className="nf-label">启用自定义模型通道</span>
          <span className="nf-desc">动态热注册到 Hearth ctx.llm，不重启即可切换本地或第三方兼容端点</span>
        </div>
        <Toggle checked={customProv.enabled} label="启用自定义模型通道" onChange={async v => {
          const next = { ...customProv, enabled: v }
          setCustomProv(next)
          await patchKernel({ customProvider: { enabled: v, label: next.label, baseURL: next.baseURL, models: next.modelsText, contextWindow: next.contextWindow, requiresKey: next.requiresKey } })
          const res = await noe.request('llm.providers').catch(() => null)
          if (res?.providers) setProviderCatalog(res.providers)
        }} />
      </div>
      <div className="nf-card-row col">
        <div className="nf-skill-form-grid">
          <label>
            <span>Base URL（含 /v1）</span>
            <input value={customProv.baseURL} onChange={e => setCustomProv({ ...customProv, baseURL: e.target.value })} placeholder="http://127.0.0.1:11434/v1" />
          </label>
          <label>
            <span>模型名（逗号分隔）</span>
            <input value={customProv.modelsText} onChange={e => setCustomProv({ ...customProv, modelsText: e.target.value })} placeholder="qwen3:32b, llama3.3" />
          </label>
        </div>
        <label className="nf-skill-field" style={{ maxWidth: 220 }}>
          <span>上下文窗口大小</span>
          <select
            value={Number(customProv.contextWindow) || 131072}
            onChange={e => setCustomProv({ ...customProv, contextWindow: Number(e.target.value) })}
          >
            <option value={32768}>32K (32,768)</option>
            <option value={65536}>64K (65,536)</option>
            <option value={131072}>128K (131,072)</option>
            <option value={262144}>256K (262,144)</option>
            <option value={1048576}>1M (1,048,576)</option>
          </select>
        </label>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 6, gap: 8 }}>
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, color: 'var(--muted)' }}>
            <input type="checkbox" checked={customProv.requiresKey} onChange={e => setCustomProv({ ...customProv, requiresKey: e.target.checked })} />
            <span>需要 API 密钥（上方「自定义通道密钥」配置）</span>
          </label>
          <button className="nf-btn-soft accent" type="button" onClick={async () => {
            await patchKernel({ customProvider: { enabled: customProv.enabled, label: customProv.label, baseURL: customProv.baseURL, models: customProv.modelsText, contextWindow: customProv.contextWindow, requiresKey: customProv.requiresKey } })
            const res = await noe.request('llm.providers').catch(() => null)
            if (res?.providers) setProviderCatalog(res.providers)
            toast('已保存自定义模型通道')
          }}>保存通道配置</button>
        </div>
      </div>
    </>
  )
  if (embedded) return content
  return (
    <>
      <h3 className="nf-group-label">自定义 OpenAI 兼容通道（Ollama / vLLM / OpenRouter）</h3>
      <div className="nf-card">{content}</div>
    </>
  )
}

function renderStatusPill(srv) {
  if (!srv) return <span className="nf-preset-status is-idle">未接入</span>
  if (srv.status === 'connected') return <span className="nf-preset-status is-ok"><CheckCircle2 size={11} />已连接 · {srv.tools?.length || 0} 工具</span>
  if (srv.status === 'disabled') return <span className="nf-preset-status is-idle">已停用</span>
  return <span className="nf-preset-status is-err"><AlertCircle size={11} />连接异常</span>
}

export function buildPresetForm(presetId, mcpServers) {
  if (presetId === 'feishu') {
    const feishuSrv = (mcpServers || []).find(s => s.id === 'feishu' || s.preset === 'feishu')
    const hasSecret = (feishuSrv?.secretKeys || []).includes('env:APP_SECRET')
    return {
      id: 'feishu',
      APP_ID: feishuSrv?.env?.APP_ID || '',
      APP_SECRET: '',
      hasSecret,
      LARK_DOMAIN: feishuSrv?.env?.LARK_DOMAIN || 'https://open.feishu.cn',
    }
  }
  const qqMailSrv = (mcpServers || []).find(s => s.id === 'qq-mail' || s.preset === 'qq-mail')
  const hasSecret = (qqMailSrv?.secretKeys || []).includes('env:EMAIL_PASS')
  return {
    id: 'qq-mail',
    EMAIL_USER: qqMailSrv?.env?.EMAIL_USER || '',
    EMAIL_PASS: '',
    hasSecret,
    IMAP_HOST: qqMailSrv?.env?.IMAP_HOST || 'imap.qq.com',
    IMAP_PORT: qqMailSrv?.env?.IMAP_PORT || '993',
    SMTP_HOST: qqMailSrv?.env?.SMTP_HOST || 'smtp.qq.com',
    SMTP_PORT: qqMailSrv?.env?.SMTP_PORT || '465',
  }
}

export function PluginPresetModal({ presetForm, setPresetForm, mcpServers, setMcpServers }) {
  const [showMailAdvanced, setShowMailAdvanced] = useState(false)
  const [busy, setBusy] = useState(false)

  if (!presetForm) return null
  const isFeishu = presetForm.id === 'feishu'
  const existingSrv = (mcpServers || []).find(s => s.id === presetForm.id || s.preset === presetForm.id)

  const savePreset = async () => {
    if (isFeishu) {
      if (!presetForm.APP_ID.trim()) return toast('请填写飞书 App ID')
      if (!presetForm.APP_SECRET.trim() && !presetForm.hasSecret) return toast('请填写飞书 App Secret')
      setBusy(true)
      try {
        const rows = await noe.request('mcp.save', {
          id: 'feishu',
          name: '飞书',
          preset: 'feishu',
          transport: 'stdio',
          enabled: true,
          env: {
            APP_ID: presetForm.APP_ID.trim(),
            APP_SECRET: presetForm.APP_SECRET.trim() || KEEP_SECRET,
            LARK_DOMAIN: presetForm.LARK_DOMAIN || 'https://open.feishu.cn',
          },
        })
        setMcpServers(Array.isArray(rows) ? rows : [])
        setPresetForm(null)
        const updated = (rows || []).find(x => x.id === 'feishu')
        toast(updated?.status === 'connected' ? `飞书已连接（${updated.tools?.length || 0} 个工具）` : '已保存飞书配置')
      } catch (e) { toast(e?.message || '保存飞书配置失败') } finally { setBusy(false) }
    } else {
      if (!presetForm.EMAIL_USER.trim()) return toast('请填写 QQ 邮箱地址')
      if (!presetForm.EMAIL_PASS.trim() && !presetForm.hasSecret) return toast('请填写 16 位 IMAP/SMTP 授权码')
      setBusy(true)
      try {
        const rows = await noe.request('mcp.save', {
          id: 'qq-mail',
          name: 'QQ 邮箱',
          preset: 'qq-mail',
          transport: 'stdio',
          enabled: true,
          env: {
            EMAIL_USER: presetForm.EMAIL_USER.trim(),
            EMAIL_PASS: presetForm.EMAIL_PASS.trim() || KEEP_SECRET,
            IMAP_HOST: presetForm.IMAP_HOST.trim() || 'imap.qq.com',
            IMAP_PORT: String(presetForm.IMAP_PORT || '993').trim(),
            SMTP_HOST: presetForm.SMTP_HOST.trim() || 'smtp.qq.com',
            SMTP_PORT: String(presetForm.SMTP_PORT || '465').trim(),
          },
        })
        setMcpServers(Array.isArray(rows) ? rows : [])
        setPresetForm(null)
        const updated = (rows || []).find(x => x.id === 'qq-mail')
        toast(updated?.status === 'connected' ? `QQ 邮箱已连接（${updated.tools?.length || 0} 个工具）` : '已保存 QQ 邮箱配置')
      } catch (e) { toast(e?.message || '保存 QQ 邮箱配置失败') } finally { setBusy(false) }
    }
  }

  const reconnect = async () => {
    setBusy(true)
    try {
      const rows = await noe.request('mcp.reconnect', { id: presetForm.id })
      setMcpServers(Array.isArray(rows) ? rows : [])
      const srv = (rows || []).find(x => x.id === presetForm.id)
      toast(srv?.status === 'connected' ? `${srv.name} 已重连` : `${srv?.name || presetForm.id} 连接失败`)
    } catch (e) { toast(e?.message || '重连失败') } finally { setBusy(false) }
  }

  const remove = async () => {
    setBusy(true)
    try {
      const rows = await noe.request('mcp.remove', { id: presetForm.id })
      setMcpServers(Array.isArray(rows) ? rows : [])
      setPresetForm(null)
      toast(`已移除 ${isFeishu ? '飞书' : 'QQ 邮箱'} MCP 服务`)
    } catch (e) { toast(e?.message || '移除失败') } finally { setBusy(false) }
  }

  return (
    <Dialog.Root open={!!presetForm} onOpenChange={open => { if (!open) setPresetForm(null) }}>
      <Dialog.Portal>
        <Dialog.Overlay className="nf-radix-backdrop" />
        <Dialog.Content className="nf-radix-dialog nf-settings-dialog">
          <div className="nf-sd-head">
            <div className="nf-sd-title-wrap">
              <span className={'nf-preset-icon ' + (isFeishu ? 'feishu' : 'qqmail')}>
                {isFeishu ? <MessageSquare size={15} /> : <Mail size={15} />}
              </span>
              <div>
                <Dialog.Title className="nf-sd-title">
                  {isFeishu ? '配置飞书 MCP 服务' : '配置 QQ 邮箱 MCP 服务'}
                </Dialog.Title>
                <div className="nf-sd-sub">{renderStatusPill(existingSrv)}</div>
              </div>
            </div>
            <Dialog.Close asChild>
              <button type="button" className="nf-sd-close" aria-label="关闭"><X size={16} /></button>
            </Dialog.Close>
          </div>

          <div className="nf-sd-body">
            {existingSrv && (existingSrv.error || existingSrv.stderrTail) && (
              <div className="nf-mcp-stderr">
                <strong>诊断日志：</strong>
                <pre>{existingSrv.error || existingSrv.stderrTail}</pre>
              </div>
            )}

            {isFeishu ? (
              <>
                <div className="nf-skill-form-grid">
                  <label>
                    <span>App ID</span>
                    <input value={presetForm.APP_ID} onChange={e => setPresetForm({ ...presetForm, APP_ID: e.target.value })} placeholder="cli_xxxxxxxx" />
                  </label>
                  <label>
                    <span>App Secret</span>
                    <input
                      type="password"
                      value={presetForm.APP_SECRET}
                      onChange={e => setPresetForm({ ...presetForm, APP_SECRET: e.target.value })}
                      placeholder={presetForm.hasSecret ? '已安全保存，留空保持不变' : '粘贴应用 App Secret'}
                    />
                  </label>
                </div>
                <label className="nf-skill-field" style={{ maxWidth: 280 }}>
                  <span>服务区域</span>
                  <select value={presetForm.LARK_DOMAIN} onChange={e => setPresetForm({ ...presetForm, LARK_DOMAIN: e.target.value })}>
                    <option value="https://open.feishu.cn">飞书国内版（open.feishu.cn）</option>
                    <option value="https://open.larksuite.com">Lark 国际版（open.larksuite.com）</option>
                  </select>
                </label>
                <div className="nf-preset-guide">
                  <strong>配置指引：</strong>
                  1. 登录飞书开放平台创建企业自建应用，在「凭证与基础信息」复制 App ID / App Secret；
                  2. 在「权限管理」开通所需权限（如 <code>docx:document:readonly</code>、<code>wiki:wiki:readonly</code>、<code>im:chat:readonly</code>、<code>im:message</code>）并发布版本。
                </div>
              </>
            ) : (
              <>
                <div className="nf-skill-form-grid">
                  <label>
                    <span>QQ 邮箱地址</span>
                    <input value={presetForm.EMAIL_USER} onChange={e => setPresetForm({ ...presetForm, EMAIL_USER: e.target.value })} placeholder="123456@qq.com" />
                  </label>
                  <label>
                    <span>IMAP/SMTP 授权码（16 位）</span>
                    <input
                      type="password"
                      value={presetForm.EMAIL_PASS}
                      onChange={e => setPresetForm({ ...presetForm, EMAIL_PASS: e.target.value })}
                      placeholder={presetForm.hasSecret ? '已安全保存，留空保持不变' : '填写 16 位授权码（非 QQ 密码）'}
                    />
                  </label>
                </div>
                <button type="button" className="nf-inline-link" onClick={() => setShowMailAdvanced(v => !v)}>
                  {showMailAdvanced ? <ChevronDown size={12} /> : <ChevronRight size={12} />}服务器高级设置（默认 QQ 邮箱）
                </button>
                {showMailAdvanced && (
                  <div className="nf-skill-form-grid">
                    <label>
                      <span>IMAP 主机</span>
                      <input value={presetForm.IMAP_HOST} onChange={e => setPresetForm({ ...presetForm, IMAP_HOST: e.target.value })} />
                    </label>
                    <label>
                      <span>IMAP 端口</span>
                      <input value={presetForm.IMAP_PORT} onChange={e => setPresetForm({ ...presetForm, IMAP_PORT: e.target.value })} />
                    </label>
                    <label>
                      <span>SMTP 主机</span>
                      <input value={presetForm.SMTP_HOST} onChange={e => setPresetForm({ ...presetForm, SMTP_HOST: e.target.value })} />
                    </label>
                    <label>
                      <span>SMTP 端口</span>
                      <input value={presetForm.SMTP_PORT} onChange={e => setPresetForm({ ...presetForm, SMTP_PORT: e.target.value })} />
                    </label>
                  </div>
                )}
                <div className="nf-preset-guide">
                  <strong>配置指引：</strong>
                  1. 登录 QQ 邮箱网页版 →「设置」→「账号」；
                  2. 找到「POP3/IMAP/SMTP/Exchange/CardDAV/CalDAV 服务」，开启 IMAP/SMTP 并生成 16 位授权码填入上方。
                </div>
              </>
            )}
          </div>

          <div className="nf-sd-foot">
            <div className="nf-sd-foot-left">
              {existingSrv && (
                <button type="button" className="nf-btn-soft danger" disabled={busy} onClick={remove}>
                  <Trash2 size={12} />移除
                </button>
              )}
              {existingSrv && (
                <button type="button" className="nf-btn-soft" disabled={busy} onClick={reconnect}>
                  <RefreshCw size={12} />重连
                </button>
              )}
            </div>
            <div className="nf-sd-foot-right">
              <button type="button" className="nf-btn-soft" onClick={() => setPresetForm(null)}>取消</button>
              <button type="button" className="nf-btn-soft accent" disabled={busy} onClick={savePreset}>
                {busy ? '连接中…' : '保存并连接'}
              </button>
            </div>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
