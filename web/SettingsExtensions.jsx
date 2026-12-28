import React, { useState } from 'react'
import * as Dialog from '@radix-ui/react-dialog'
import {
  Plus, Trash2, Plug, RefreshCw, ChevronDown, ChevronRight, Pencil,
  CheckCircle2, AlertCircle, Mail, MessageSquare, Globe, Search,
  Library, StickyNote, FileText, Terminal, X, Puzzle,
} from 'lucide-react'
import { noe } from './hearth.js'
import { toast, openMenu } from './ui.js'
import { SegmentedControl } from './Primitives.jsx'

export const SAMPLE_PROFILE = `- 我偏爱克制、口语化、有具体画面感的中文表达
- 少用空洞的形容词与排比，直接从动作或场景切入
- 口播稿每句尽量不超过 20 个字，方便自然换气`

export const SAMPLE_CONVENTION = `- 受众：对 AI 和高效创作感兴趣的独立创作者
- 口吻：像朋友面对面复盘，不端着、不说教
- 引用纪律：带引号的原话必须与语料库逐字一致`

const KEEP_SECRET = '__KEEP_SECRET__'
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

function mapToRows(obj = {}, secretKeys = [], scope = 'env') {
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

function rowsToMap(rows = []) {
  const out = {}
  for (const r of rows) {
    const k = String(r.key || '').trim()
    if (!k) continue
    if (r.hasSaved && !r.value) out[k] = KEEP_SECRET
    else out[k] = String(r.value ?? '')
  }
  return out
}

function KeyValueEditor({ label, rows, onChange, keyPlaceholder, valuePlaceholder }) {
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
      toast(`已移除 ${isFeishu ? '飞书' : 'QQ 邮箱'} 连接器`)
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
                  {isFeishu ? '配置飞书连接器' : '配置 QQ 邮箱连接器'}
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

export function SettingsPluginsSection({
  subTab,
  onBrowseFeatured,
  query = '',
  mcpServers,
  extInfo,
  setExtInfo,
  onOpenPreset,
}) {
  const q = query.trim().toLowerCase()
  const feishuSrv = (mcpServers || []).find(s => s.id === 'feishu' || s.preset === 'feishu')
  const qqMailSrv = (mcpServers || []).find(s => s.id === 'qq-mail' || s.preset === 'qq-mail')

  const featuredItems = [
    {
      id: 'feishu',
      name: '飞书',
      badge: '内置',
      desc: '读写云文档、知识库、多维表格与群聊消息，凭证加密存本机钥匙串。',
      iconCls: 'feishu',
      Icon: MessageSquare,
      srv: feishuSrv,
    },
    {
      id: 'qq-mail',
      name: 'QQ 邮箱',
      badge: '内置',
      desc: '检索与只读查看邮件（不改未读状态），发信前强制弹窗确认。',
      iconCls: 'qqmail',
      Icon: Mail,
      srv: qqMailSrv,
    },
  ].filter(item => !q || `${item.name} ${item.desc}`.toLowerCase().includes(q))

  const installedPresets = [
    feishuSrv && {
      id: 'feishu',
      kind: 'preset',
      name: '飞书',
      badge: '内置',
      desc: '读写云文档、知识库、多维表格与群聊消息，凭证加密存本机钥匙串。',
      iconCls: 'feishu',
      Icon: MessageSquare,
      srv: feishuSrv,
    },
    qqMailSrv && {
      id: 'qq-mail',
      kind: 'preset',
      name: 'QQ 邮箱',
      badge: '内置',
      desc: '检索与只读查看邮件（不改未读状态），发信前强制弹窗确认。',
      iconCls: 'qqmail',
      Icon: Mail,
      srv: qqMailSrv,
    },
  ].filter(Boolean)

  const extItems = (extInfo?.items || []).map(ext => ({
    id: `ext:${ext.id}`,
    extId: ext.id,
    kind: 'ext',
    name: ext.name,
    badge: `扩展 ${ext.version || ''}`.trim(),
    desc: ext.status === 'error' ? ext.error : (ext.description || ext.dir),
    iconCls: 'ext',
    Icon: Puzzle,
    enabled: ext.enabled !== false,
    status: ext.status,
  }))

  const installedItems = [...installedPresets, ...extItems]
    .filter(item => !q || `${item.name} ${item.desc}`.toLowerCase().includes(q))

  if (subTab === 'installed') {
    if (!installedItems.length) {
      return (
        <div className="nf-plugin-empty">
          <span className="nf-plugin-empty-ico"><Puzzle size={22} /></span>
          <strong>{q ? '没有找到匹配的已安装插件' : '还没有已安装的插件'}</strong>
          <p>{q ? '试试清空搜索词，或前往「内置精选」发现可用连接器。' : '接入飞书或 QQ 邮箱等内置连接器，让 Noe 直接读写你的外部工作资料。'}</p>
          {!q && (
            <button type="button" className="nf-btn-soft accent" onClick={onBrowseFeatured}>
              浏览内置精选
            </button>
          )}
        </div>
      )
    }

    return (
      <div className="nf-plugin-grid">
        {installedItems.map(item => {
          const Icon = item.Icon
          return (
            <div key={item.id} className="nf-plugin-card">
              <div className="nf-plugin-card-head">
                <span className={'nf-preset-icon ' + item.iconCls}><Icon size={16} /></span>
                <div className="nf-plugin-card-title">
                  <span className="nf-plugin-name-line">
                    <strong>{item.name}</strong>
                    <span className="nf-plugin-badge">{item.badge}</span>
                  </span>
                  {item.kind === 'preset' ? (
                    renderStatusPill(item.srv)
                  ) : (
                    <span className={'nf-preset-status ' + (item.status === 'error' ? 'is-err' : item.enabled ? 'is-ok' : 'is-idle')}>
                      {item.status === 'error' ? '加载异常' : item.enabled ? '已启用' : '已停用'}
                    </span>
                  )}
                </div>
              </div>
              <p className="nf-preset-desc">{item.desc}</p>
              <div className="nf-plugin-card-foot">
                {item.kind === 'preset' ? (
                  <button type="button" className="nf-btn-soft" onClick={() => onOpenPreset(item.id)}>
                    管理
                  </button>
                ) : (
                  <Toggle
                    checked={item.enabled}
                    label={`启用扩展 ${item.name}`}
                    onChange={async v => {
                      const res = await noe.request('ext.toggle', { id: item.extId, enabled: v }).catch(() => null)
                      if (res) setExtInfo(res)
                    }}
                  />
                )}
              </div>
            </div>
          )
        })}
      </div>
    )
  }

  return (
    <div className="nf-plugin-grid">
      {featuredItems.map(item => {
        const Icon = item.Icon
        return (
          <div key={item.id} className="nf-plugin-card">
            <div className="nf-plugin-card-head">
              <span className={'nf-preset-icon ' + item.iconCls}><Icon size={16} /></span>
              <div className="nf-plugin-card-title">
                <span className="nf-plugin-name-line">
                  <strong>{item.name}</strong>
                  <span className="nf-plugin-badge">{item.badge}</span>
                </span>
                {renderStatusPill(item.srv)}
              </div>
            </div>
            <p className="nf-preset-desc">{item.desc}</p>
            <div className="nf-plugin-card-foot">
              <button
                type="button"
                className={'nf-btn-soft' + (item.srv ? '' : ' accent')}
                onClick={() => onOpenPreset(item.id)}
              >
                {item.srv ? '管理' : '接入'}
              </button>
            </div>
          </div>
        )
      })}
      {!featuredItems.length && (
        <div className="nf-plugin-empty" style={{ gridColumn: '1 / -1' }}>
          <strong>没有找到匹配的内置精选插件</strong>
        </div>
      )}
    </div>
  )
}

const BUILTIN_TOOLS = [
  { key: 'allowWebPageContext', label: '内置浏览器', desc: '允许 Noe 在你打开内置浏览器时直接阅读当前网页正文', Icon: Globe },
  { key: 'allowWebSearch', label: '联网搜索', desc: '允许 Noe 主动检索实时信息与抓取网页参考内容', Icon: Search },
  { key: 'workspaceCorpus', label: '作品库与语料检索', desc: '允许 Noe 浏览工作区文稿结构、历史对话与全部语料', Icon: Library },
  { key: 'sendNotes', label: '语料私人备注', desc: '关闭后 Noe 只读取摘录原文与出处，不读取你的私人备注', Icon: StickyNote },
  { key: 'allowLocalFiles', label: '本机参考文件', desc: '允许 Noe 查阅你指定的本地 Markdown 与文本参考资料', Icon: FileText },
  { key: 'allowShellExec', label: '终端诊断命令', desc: '只读与诊断命令自动放行，修改类命令执行前弹窗确认', Icon: Terminal },
]

export function SettingsToolsTab({
  policy, setPolicy,
  perms, setPerms, updatePerm,
  mcpServers, setMcpServers,
  patchKernel,
}) {
  const [customForm, setCustomForm] = useState(null)
  const [expandedId, setExpandedId] = useState('')
  const [busyId, setBusyId] = useState('')

  const customServers = (mcpServers || []).filter(s => !s.preset)

  const openNewCustom = (mode = 'stdio') => {
    setCustomForm({
      isEdit: false,
      id: '',
      mode,
      remoteTransport: 'http',
      name: '',
      command: 'npx',
      argsText: '',
      url: '',
      envRows: [],
      headerRows: [],
      jsonText: '',
    })
  }

  const openEditServer = srv => {
    const isRemote = srv.transport === 'http' || srv.transport === 'sse'
    setCustomForm({
      isEdit: true,
      id: srv.id,
      mode: isRemote ? 'remote' : 'stdio',
      remoteTransport: srv.transport === 'sse' ? 'sse' : 'http',
      name: srv.name || '',
      command: srv.command || 'npx',
      argsText: Array.isArray(srv.args) ? srv.args.join(' ') : '',
      url: srv.url || '',
      envRows: mapToRows(srv.env, srv.secretKeys, 'env'),
      headerRows: mapToRows(srv.headers, srv.secretKeys, 'headers'),
      jsonText: '',
    })
  }

  const saveCustom = async () => {
    if (!customForm) return
    setBusyId('custom')
    try {
      if (customForm.mode === 'json') {
        const res = await noe.request('mcp.importJson', { json: customForm.jsonText })
        setMcpServers(Array.isArray(res?.servers) ? res.servers : [])
        setCustomForm(null)
        toast(`已导入 ${res?.imported?.length || 0} 个外部工具服务`)
        return
      }
      const payload = customForm.mode === 'remote'
        ? {
            ...(customForm.id ? { id: customForm.id } : {}),
            transport: customForm.remoteTransport || 'http',
            name: customForm.name,
            url: customForm.url,
            headers: rowsToMap(customForm.headerRows),
            enabled: true,
          }
        : {
            ...(customForm.id ? { id: customForm.id } : {}),
            transport: 'stdio',
            name: customForm.name,
            command: customForm.command,
            args: customForm.argsText.trim() ? customForm.argsText.trim().split(/\s+/) : [],
            env: rowsToMap(customForm.envRows),
            enabled: true,
          }
      const rows = await noe.request('mcp.save', payload)
      setMcpServers(Array.isArray(rows) ? rows : [])
      setCustomForm(null)
      toast(customForm.isEdit ? '已更新外部工具服务' : '已添加外部工具服务')
    } catch (e) {
      toast(e?.message || '保存外部工具服务失败')
    } finally {
      setBusyId('')
    }
  }

  const reconnectOne = async id => {
    setBusyId(id)
    try {
      const rows = await noe.request('mcp.reconnect', { id })
      setMcpServers(Array.isArray(rows) ? rows : [])
      const srv = (rows || []).find(x => x.id === id)
      toast(srv?.status === 'connected' ? `${srv.name} 已重连` : `${srv?.name || id} 连接失败`)
    } catch (e) { toast(e?.message || '重连失败') } finally { setBusyId('') }
  }

  const openAddMenu = e => {
    openMenu(e.currentTarget, [
      { label: 'Stdio 本地服务…', icon: 'code', onClick: () => openNewCustom('stdio') },
      { label: 'HTTP / SSE 远程服务…', icon: 'globe', onClick: () => openNewCustom('remote') },
      null,
      { label: '粘贴 mcpServers JSON…', icon: 'file-text', onClick: () => openNewCustom('json') },
    ], true)
  }

  return (
    <>
      <h2 className="nf-sec-title">工具</h2>

      <div className="nf-sec-head-row">
        <h3 className="nf-group-label" style={{ margin: 0 }}>内置工具</h3>
        <SegmentedControl
          ariaLabel="协作确认策略"
          value={policy}
          onChange={k => { setPolicy(k); patchKernel({ policy: k }) }}
          options={[['suggest', '建议'], ['draft', '协作'], ['managed', '自主']]}
        />
      </div>

      <div className="nf-card">
        {BUILTIN_TOOLS.map(({ key, label, desc, Icon }) => {
          const isChecked = key === 'workspaceCorpus'
            ? (perms.allowWorkspaceRead && perms.allowCorpusSearch !== false)
            : !!perms[key]
          const handleChange = v => {
            if (key === 'workspaceCorpus') {
              const next = { ...perms, allowWorkspaceRead: v, allowCorpusSearch: v }
              setPerms(next)
              patchKernel({ permissions: next })
            } else {
              updatePerm(key, v)
            }
          }
          return (
            <div key={key} className="nf-card-row nf-tool-row">
              <span className="nf-tool-ico" aria-hidden="true"><Icon size={16} /></span>
              <div className="nf-card-meta">
                <span className="nf-tool-title-line">
                  <span className="nf-label">{label}</span>
                  <span className="nf-tool-default-badge">产品默认</span>
                </span>
                <span className="nf-desc">{desc}</span>
              </div>
              <Toggle checked={isChecked} label={label} onChange={handleChange} />
            </div>
          )
        })}
      </div>

      <div className="nf-sec-head-row" style={{ marginTop: 18 }}>
        <h3 className="nf-group-label" style={{ margin: 0 }}>外部工具（{customServers.length}）</h3>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <button
            className="nf-btn-soft"
            type="button"
            onClick={() => noe.request('mcp.reload').then(rows => { setMcpServers(rows || []); toast('已重新加载全部外部工具') }).catch(e => toast(e.message))}
          >
            <RefreshCw size={12} />全部重载
          </button>
          <button type="button" className="nf-btn-pill-primary" onClick={openAddMenu}>
            <Plus size={13} />
            <span>添加外部工具</span>
            <ChevronDown size={13} />
          </button>
        </div>
      </div>

      <div className="nf-card">
        {customServers.map(srv => {
          const isExpanded = expandedId === srv.id
          const toolsDetailed = Array.isArray(srv.toolsDetailed) ? srv.toolsDetailed : []
          const summaryCmd = srv.transport === 'http' || srv.transport === 'sse'
            ? srv.url
            : [srv.command, ...(srv.args || [])].join(' ')
          return (
            <div key={srv.id} className="nf-mcp-item">
              <div className="nf-card-row">
                <div className="nf-card-meta">
                  <span className="nf-label">
                    <Plug size={13} style={{ verticalAlign: -2, marginRight: 5 }} />
                    {srv.name}
                    <em className="nf-ctx-badge">{String(srv.transport || 'stdio').toUpperCase()}</em>
                    {srv.status === 'connected' && <em className="nf-ctx-badge ok">已连接</em>}
                    {srv.status === 'error' && <em className="nf-ctx-badge err">异常</em>}
                  </span>
                  <span className="nf-desc">
                    <code>{summaryCmd}</code>
                    {' · '}
                    {srv.status === 'connected'
                      ? `已挂载 ${srv.tools?.length || 0} 工具${srv.resourcesCount ? ` · ${srv.resourcesCount} 资源` : ''}${srv.promptsCount ? ` · ${srv.promptsCount} 提示模板` : ''}`
                      : srv.status === 'disabled' ? '已停用' : '点击右侧展开查看错误诊断'}
                  </span>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <button
                    type="button"
                    className="nf-btn-soft"
                    title="展开工具明细与日志"
                    onClick={() => setExpandedId(isExpanded ? '' : srv.id)}
                  >
                    {isExpanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                  </button>
                  <button type="button" className="nf-btn-soft" title="编辑" onClick={() => openEditServer(srv)}>
                    <Pencil size={12} />
                  </button>
                  <button type="button" className="nf-btn-soft" title="重连" disabled={busyId === srv.id} onClick={() => reconnectOne(srv.id)}>
                    <RefreshCw size={12} />
                  </button>
                  <Toggle checked={srv.enabled} label={`启用外部工具 ${srv.name}`} onChange={async v => {
                    const rows = await noe.request('mcp.save', { id: srv.id, name: srv.name, transport: srv.transport, command: srv.command, args: srv.args, url: srv.url, enabled: v }).catch(() => null)
                    if (rows) setMcpServers(rows)
                  }} />
                  <button type="button" className="nf-btn-soft" title="移除" onClick={async () => {
                    const rows = await noe.request('mcp.remove', { id: srv.id }).catch(() => null)
                    if (rows) { setMcpServers(rows); toast('已移除外部工具并清除对应密钥') }
                  }}><Trash2 size={13} /></button>
                </div>
              </div>
              {isExpanded && (
                <div className="nf-mcp-detail">
                  {(srv.error || srv.stderrTail) && (
                    <div className="nf-mcp-stderr">
                      <strong>诊断日志：</strong>
                      <pre>{srv.error || srv.stderrTail}</pre>
                    </div>
                  )}
                  {toolsDetailed.length > 0 ? (
                    <div className="nf-mcp-tools">
                      {toolsDetailed.map(t => (
                        <div key={t.name} className="nf-mcp-tool-row">
                          <code>{t.rawName}</code>
                          <span className={'nf-ctx-badge ' + (t.readOnly ? 'ok' : 'warn')}>
                            {t.readOnly ? '只读' : '需审批'}
                          </span>
                          <span className="nf-desc">{t.description}</span>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <span className="nf-desc">暂无已挂载工具。</span>
                  )}
                </div>
              )}
            </div>
          )
        })}
        {!customServers.length && (
          <div className="nf-card-row">
            <span className="nf-desc">尚未添加自定义 MCP 外部工具。点击右上角「+ 添加外部工具」接入 Stdio、HTTP / SSE 或粘贴 JSON 配置。</span>
          </div>
        )}
      </div>

      <Dialog.Root open={!!customForm} onOpenChange={open => { if (!open) setCustomForm(null) }}>
        <Dialog.Portal>
          <Dialog.Overlay className="nf-radix-backdrop" />
          <Dialog.Content className="nf-radix-dialog nf-settings-dialog">
            <div className="nf-sd-head">
              <div className="nf-sd-title-wrap">
                <span className="nf-tool-ico"><Plug size={15} /></span>
                <div>
                  <Dialog.Title className="nf-sd-title">
                    {customForm?.isEdit ? `编辑外部工具：${customForm.name}` : '添加外部工具（MCP）'}
                  </Dialog.Title>
                  <div className="nf-sd-sub">支持本地 Stdio、Streamable HTTP / SSE 与标准 mcpServers JSON</div>
                </div>
              </div>
              <Dialog.Close asChild>
                <button type="button" className="nf-sd-close" aria-label="关闭"><X size={16} /></button>
              </Dialog.Close>
            </div>

            {customForm && (
              <div className="nf-sd-body">
                {!customForm.isEdit && (
                  <div style={{ marginBottom: 4 }}>
                    <SegmentedControl
                      ariaLabel="MCP 接入方式"
                      value={customForm.mode}
                      onChange={mode => setCustomForm({ ...customForm, mode })}
                      options={[['stdio', 'Stdio 本地'], ['remote', 'HTTP / SSE'], ['json', '粘贴 JSON']]}
                    />
                  </div>
                )}

                {customForm.mode === 'json' ? (
                  <label className="nf-skill-field">
                    <span>粘贴标准 mcpServers JSON（兼容 Claude Desktop / Cursor / Cindy）</span>
                    <textarea
                      rows={9}
                      value={customForm.jsonText}
                      onChange={e => setCustomForm({ ...customForm, jsonText: e.target.value })}
                      placeholder={'{\n  "mcpServers": {\n    "my-server": {\n      "command": "node",\n      "args": ["/path/to/server.js"],\n      "env": { "API_TOKEN": "xxx" }\n    }\n  }\n}'}
                    />
                  </label>
                ) : customForm.mode === 'remote' ? (
                  <>
                    <div className="nf-skill-form-grid">
                      <label>
                        <span>服务名称</span>
                        <input value={customForm.name} onChange={e => setCustomForm({ ...customForm, name: e.target.value })} placeholder="例如：自建知识库 MCP" />
                      </label>
                      <label>
                        <span>协议模式</span>
                        <select value={customForm.remoteTransport} onChange={e => setCustomForm({ ...customForm, remoteTransport: e.target.value })}>
                          <option value="http">Streamable HTTP（推荐）</option>
                          <option value="sse">Legacy HTTP + SSE</option>
                        </select>
                      </label>
                    </div>
                    <label className="nf-skill-field">
                      <span>远程 MCP URL</span>
                      <input value={customForm.url} onChange={e => setCustomForm({ ...customForm, url: e.target.value })} placeholder="https://example.com/mcp" />
                    </label>
                    <KeyValueEditor
                      label="HTTP Headers（敏感 Authorization/Token 自动加密保存）"
                      rows={customForm.headerRows}
                      onChange={headerRows => setCustomForm({ ...customForm, headerRows })}
                      keyPlaceholder="Authorization"
                      valuePlaceholder="Bearer sk-..."
                    />
                  </>
                ) : (
                  <>
                    <div className="nf-skill-form-grid">
                      <label>
                        <span>服务名称</span>
                        <input value={customForm.name} onChange={e => setCustomForm({ ...customForm, name: e.target.value })} placeholder="例如：Filesystem / Memory" />
                      </label>
                      <label>
                        <span>启动命令</span>
                        <input value={customForm.command} onChange={e => setCustomForm({ ...customForm, command: e.target.value })} placeholder="node / npx / uvx" />
                      </label>
                    </div>
                    <label className="nf-skill-field">
                      <span>命令参数（空格分隔）</span>
                      <input value={customForm.argsText} onChange={e => setCustomForm({ ...customForm, argsText: e.target.value })} placeholder="例如：-y @modelcontextprotocol/server-memory" />
                    </label>
                    <KeyValueEditor
                      label="环境变量 Env（敏感 Secret/Token/Pass 自动加密保存）"
                      rows={customForm.envRows}
                      onChange={envRows => setCustomForm({ ...customForm, envRows })}
                      keyPlaceholder="API_KEY"
                      valuePlaceholder="值"
                    />
                  </>
                )}
              </div>
            )}

            <div className="nf-sd-foot">
              <div className="nf-sd-foot-left" />
              <div className="nf-sd-foot-right">
                <button type="button" className="nf-btn-soft" onClick={() => setCustomForm(null)}>取消</button>
                <button type="button" className="nf-btn-soft accent" disabled={busyId === 'custom'} onClick={saveCustom}>
                  {customForm?.mode === 'json' ? '解析并导入' : (busyId === 'custom' ? '连接中…' : '保存并连接')}
                </button>
              </div>
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </>
  )
}
