import React, { useState } from 'react'
import * as Dialog from '@radix-ui/react-dialog'
import {
  ChevronRight, Mail, MessageSquare, Plug, Plus, Puzzle, RefreshCw, Trash2, X
} from 'lucide-react'
import { noe } from '../hearth.js'
import { dialog, toast } from '../ui.js'
import { SegmentedControl } from '../Primitives.jsx'
import {
  KeyValueEditor, PluginPresetModal, Toggle, buildPresetForm, mapToRows, rowsToMap
} from '../SettingsExtensions.jsx'

function statusBadgeOf(srv) {
  if (!srv) return { text: '未接入', cls: '' }
  if (srv.status === 'connected') return { text: `已连接 · ${srv.tools?.length || 0} 工具`, cls: 'ok' }
  if (srv.status === 'disabled') return { text: '已停用', cls: '' }
  return { text: '连接异常', cls: 'err' }
}

export function ConnectorsPanel({
  mcpServers = /** @type {any[]} */ ([]),
  extInfo = /** @type {{ dir: string; items: any[] }} */ ({ dir: '', items: [] }),
  query = '',
  onMcpUpdated,
  onExtUpdated,
  openNewTrigger = 0,
}) {
  const [presetForm, setPresetForm] = useState(null)
  const [customModal, setCustomModal] = useState(null)
  const [busy, setBusy] = useState('')

  React.useEffect(() => {
    if (openNewTrigger > 0) openNewCustom('stdio')
  }, [openNewTrigger])

  const feishuSrv = mcpServers.find(s => s.id === 'feishu' || s.preset === 'feishu')
  const qqMailSrv = mcpServers.find(s => s.id === 'qq-mail' || s.preset === 'qq-mail')
  const customServers = mcpServers.filter(s => !s.preset)
  const q = query.trim().toLowerCase()

  const builtins = [
    {
      id: 'feishu',
      name: '飞书 / Lark',
      desc: '读写飞书云文档、知识库、多维表格与群聊消息，凭证加密存本机钥匙串。',
      Icon: MessageSquare,
      srv: feishuSrv,
    },
    {
      id: 'qq-mail',
      name: 'QQ 邮箱',
      desc: '使用 16 位授权码检索与只读查看邮件（不改未读），发信前强制弹窗确认。',
      Icon: Mail,
      srv: qqMailSrv,
    },
  ].filter(it => !q || `${it.name} ${it.desc}`.toLowerCase().includes(q))

  const filteredCustom = customServers.filter(s =>
    !q || `${s.name || ''} ${s.command || ''} ${s.url || ''}`.toLowerCase().includes(q)
  )
  const filteredExt = (extInfo?.items || []).filter(e =>
    !q || `${e.name || ''} ${e.description || ''}`.toLowerCase().includes(q)
  )

  const openNewCustom = (mode = 'stdio') => {
    setCustomModal({
      isNew: true,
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
      srv: null,
    })
  }

  const openEditCustom = srv => {
    const isRemote = srv.transport === 'http' || srv.transport === 'sse'
    setCustomModal({
      isNew: false,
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
      srv,
    })
  }

  const saveCustom = async () => {
    if (!customModal) return
    setBusy('save')
    try {
      if (customModal.mode === 'json') {
        const res = await noe.request('mcp.importJson', { json: customModal.jsonText })
        onMcpUpdated?.(Array.isArray(res?.servers) ? res.servers : [])
        setCustomModal(null)
        toast(`已导入 ${res?.imported?.length || 0} 个 MCP 服务`)
        return
      }
      if (!customModal.name.trim()) return toast('请填写 MCP 服务名称')
      const payload = customModal.mode === 'remote'
        ? {
            ...(customModal.id ? { id: customModal.id } : {}),
            transport: customModal.remoteTransport || 'http',
            name: customModal.name.trim(),
            url: customModal.url.trim(),
            headers: rowsToMap(customModal.headerRows),
            enabled: true,
          }
        : {
            ...(customModal.id ? { id: customModal.id } : {}),
            transport: 'stdio',
            name: customModal.name.trim(),
            command: customModal.command.trim(),
            args: customModal.argsText.trim() ? customModal.argsText.trim().split(/\s+/) : [],
            env: rowsToMap(customModal.envRows),
            enabled: true,
          }
      const rows = await noe.request('mcp.save', payload)
      onMcpUpdated?.(rows)
      setCustomModal(null)
      toast(customModal.isNew ? '已添加外部 MCP 服务' : '已更新外部 MCP 服务')
    } catch (e) {
      toast(e?.message || '保存失败')
    } finally {
      setBusy('')
    }
  }

  const reconnectCustom = async id => {
    setBusy('reconnect')
    try {
      const rows = await noe.request('mcp.reconnect', { id })
      onMcpUpdated?.(rows)
      const hit = (rows || []).find(x => x.id === id)
      setCustomModal(m => (m ? { ...m, srv: hit || m.srv } : null))
      toast(hit?.status === 'connected' ? `${hit.name} 已重连` : '重连失败')
    } catch (e) {
      toast(e?.message || '重连失败')
    } finally {
      setBusy('')
    }
  }

  const removeCustom = async srv => {
    const ok = await dialog(`移除 MCP 服务「${srv.name}」？`, '将断开此 MCP 服务并清除关联的钥匙串凭证。', '确认移除')
    if (!ok) return
    setBusy('remove')
    try {
      const rows = await noe.request('mcp.remove', { id: srv.id })
      onMcpUpdated?.(rows)
      setCustomModal(null)
      toast(`已移除 MCP 服务「${srv.name}」`)
    } catch (e) {
      toast(e?.message || '移除失败')
    } finally {
      setBusy('')
    }
  }

  return (
    <div className="nf-cindy-wrap">
      <div className="nf-cindy-sec">
        <div className="nf-cindy-sec-head">
          <div>
            <h3 className="nf-cindy-sec-title">内置 MCP 服务</h3>
            <p className="nf-cindy-sec-sub">让所有伙伴与执行引擎直接读写你的外部工作资料，点击任意项进行配置。</p>
          </div>
        </div>

        <div className="nf-list-card">
          {builtins.map(item => {
            const Icon = item.Icon
            const badge = statusBadgeOf(item.srv)
            return (
              <div
                key={item.id}
                role="button"
                tabIndex={0}
                className="nf-list-row is-clickable"
                onClick={() => setPresetForm(buildPresetForm(item.id, mcpServers))}
                onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') setPresetForm(buildPresetForm(item.id, mcpServers)) }}
              >
                <div className="nf-list-left">
                  <span className="nf-list-ico"><Icon size={17} /></span>
                  <div className="nf-list-body">
                    <div className="nf-list-title-line">
                      <span className="nf-list-title">{item.name}</span>
                      <span className="nf-list-badge">内置</span>
                      <span className={'nf-list-badge ' + badge.cls}>{badge.text}</span>
                    </div>
                    <span className="nf-list-desc">{item.desc}</span>
                  </div>
                </div>
                <div className="nf-list-right">
                  {item.srv && (
                    <span onClick={e => e.stopPropagation()}>
                      <Toggle
                        checked={item.srv.enabled !== false}
                        label={`启用 ${item.name}`}
                        onChange={async v => {
                          const rows = await noe.request('mcp.toggle', { id: item.srv.id, enabled: v })
                          onMcpUpdated?.(rows)
                        }}
                      />
                    </span>
                  )}
                  <ChevronRight size={16} className="nf-list-chev" />
                </div>
              </div>
            )
          })}
        </div>
      </div>

      <div className="nf-cindy-sec">
        <div className="nf-cindy-sec-head">
          <div>
            <h3 className="nf-cindy-sec-title">外部 MCP 服务（{customServers.length}）</h3>
            <p className="nf-cindy-sec-sub">接入自定义 Stdio 本地服务或 Streamable HTTP / SSE 远程 MCP 服务器，也支持直接粘贴 JSON 批量导入。</p>
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" className="nf-partner-pill-btn" onClick={() => openNewCustom('json')}>
              从 JSON 导入
            </button>
          </div>
        </div>

        <div className="nf-list-card">
          {filteredCustom.length === 0 ? (
            <div className="nf-list-row is-compact">
              <span className="nf-list-desc">
                {q ? '没有找到匹配的外部 MCP 服务。' : '暂未接入自定义 MCP 服务，点击右上角「添加 MCP」或「从 JSON 导入」即可接入。'}
              </span>
            </div>
          ) : (
            filteredCustom.map(srv => {
              const badge = statusBadgeOf(srv)
              const cmdLine = (srv.transport === 'http' || srv.transport === 'sse')
                ? srv.url
                : [srv.command, ...(srv.args || [])].join(' ')
              return (
                <div
                  key={srv.id}
                  role="button"
                  tabIndex={0}
                  className="nf-list-row is-clickable"
                  onClick={() => openEditCustom(srv)}
                  onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') openEditCustom(srv) }}
                >
                  <div className="nf-list-left">
                    <span className="nf-list-ico"><Plug size={16} /></span>
                    <div className="nf-list-body">
                      <div className="nf-list-title-line">
                        <span className="nf-list-title">{srv.name}</span>
                        <span className="nf-list-badge">{String(srv.transport || 'stdio').toUpperCase()}</span>
                        <span className={'nf-list-badge ' + badge.cls}>{badge.text}</span>
                      </div>
                      <span className="nf-list-desc">{cmdLine || '点击查看已挂载工具与连接日志'}</span>
                    </div>
                  </div>
                  <div className="nf-list-right">
                    <span onClick={e => e.stopPropagation()}>
                      <Toggle
                        checked={srv.enabled !== false}
                        label={`启用 ${srv.name}`}
                        onChange={async v => {
                          const rows = await noe.request('mcp.toggle', { id: srv.id, enabled: v })
                          onMcpUpdated?.(rows)
                        }}
                      />
                    </span>
                    <ChevronRight size={16} className="nf-list-chev" />
                  </div>
                </div>
              )
            })
          )}
        </div>
      </div>

      {filteredExt.length > 0 && (
        <div className="nf-cindy-sec">
          <div className="nf-cindy-sec-head">
            <div>
              <h3 className="nf-cindy-sec-title">本地动态扩展（{filteredExt.length}）</h3>
              <p className="nf-cindy-sec-sub">来自本机扩展目录的插件模块。</p>
            </div>
          </div>
          <div className="nf-list-card">
            {filteredExt.map(ext => (
              <div key={ext.id} className="nf-list-row">
                <div className="nf-list-left">
                  <span className="nf-list-ico"><Puzzle size={16} /></span>
                  <div className="nf-list-body">
                    <div className="nf-list-title-line">
                      <span className="nf-list-title">{ext.name}</span>
                      {ext.version && <span className="nf-list-badge">v{ext.version}</span>}
                    </div>
                    <span className="nf-list-desc">{ext.status === 'error' ? ext.error : (ext.description || ext.dir)}</span>
                  </div>
                </div>
                <Toggle
                  checked={ext.enabled !== false}
                  label={`启用扩展 ${ext.name}`}
                  onChange={async v => {
                    const res = await noe.request('ext.toggle', { id: ext.id, enabled: v }).catch(() => null)
                    if (res) onExtUpdated?.(res)
                  }}
                />
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Builtin Feishu / QQ Mail Preset Modal (Reuses native Susie dialog!) */}
      <PluginPresetModal
        presetForm={presetForm}
        setPresetForm={setPresetForm}
        mcpServers={mcpServers}
        setMcpServers={onMcpUpdated}
      />

      {/* Custom MCP Create / Edit Radix Dialog */}
      <Dialog.Root open={!!customModal} onOpenChange={open => { if (!open) setCustomModal(null) }}>
        <Dialog.Portal>
          <Dialog.Overlay className="nf-radix-backdrop" />
          <Dialog.Content className="nf-radix-dialog nf-settings-dialog">
            <div className="nf-sd-head">
              <div className="nf-sd-title-wrap">
                <span className="nf-list-ico"><Plug size={16} /></span>
                <div>
                  <Dialog.Title className="nf-sd-title">
                    {customModal?.isNew ? '添加外部 MCP 服务' : `配置 MCP：${customModal?.name || ''}`}
                  </Dialog.Title>
                  <div className="nf-sd-sub">
                    {customModal?.srv ? statusBadgeOf(customModal.srv).text : '敏感环境变量与请求头自动加密存入系统钥匙串'}
                  </div>
                </div>
              </div>
              <Dialog.Close asChild>
                <button type="button" className="nf-sd-close" aria-label="关闭"><X size={16} /></button>
              </Dialog.Close>
            </div>

            {customModal && (
              <div className="nf-sd-body">
                {customModal.isNew && (
                  <div style={{ marginBottom: 6 }}>
                    <SegmentedControl
                      ariaLabel="MCP 传输类型"
                      value={customModal.mode}
                      onChange={v => setCustomModal(m => ({ ...m, mode: v }))}
                      options={[['stdio', 'Stdio 本地服务'], ['remote', 'HTTP / SSE'], ['json', 'JSON 导入']]}
                    />
                  </div>
                )}

                {customModal.srv && (customModal.srv.error || customModal.srv.stderrTail) && (
                  <div className="nf-mcp-stderr">
                    <strong>诊断日志：</strong>
                    <pre>{customModal.srv.error || customModal.srv.stderrTail}</pre>
                  </div>
                )}

                {customModal.mode === 'json' ? (
                  <label className="nf-skill-field">
                    <span>粘贴标准 mcpServers JSON</span>
                    <textarea
                      rows={9}
                      value={customModal.jsonText}
                      onChange={e => setCustomModal(m => ({ ...m, jsonText: e.target.value }))}
                      placeholder={'{\n  "mcpServers": {\n    "notion": {\n      "command": "npx",\n      "args": ["-y", "@notionhq/notion-mcp-server"]\n    }\n  }\n}'}
                    />
                  </label>
                ) : (
                  <>
                    <div className="nf-skill-form-grid">
                      <label>
                        <span>服务名称</span>
                        <input
                          value={customModal.name}
                          onChange={e => setCustomModal(m => ({ ...m, name: e.target.value }))}
                          placeholder="例如：Notion / GitHub"
                        />
                      </label>
                      {customModal.mode === 'remote' ? (
                        <label>
                          <span>传输协议</span>
                          <select
                            value={customModal.remoteTransport}
                            onChange={e => setCustomModal(m => ({ ...m, remoteTransport: e.target.value }))}
                          >
                            <option value="http">Streamable HTTP</option>
                            <option value="sse">SSE</option>
                          </select>
                        </label>
                      ) : (
                        <label>
                          <span>启动命令（Command）</span>
                          <input
                            value={customModal.command}
                            onChange={e => setCustomModal(m => ({ ...m, command: e.target.value }))}
                            placeholder="npx / uvx / node / python3"
                          />
                        </label>
                      )}
                    </div>

                    {customModal.mode === 'remote' ? (
                      <>
                        <label className="nf-skill-field">
                          <span>Endpoint URL</span>
                          <input
                            value={customModal.url}
                            onChange={e => setCustomModal(m => ({ ...m, url: e.target.value }))}
                            placeholder="https://mcp.example.com/mcp"
                          />
                        </label>
                        <KeyValueEditor
                          label="请求头（Authorization 等自动加密）"
                          rows={customModal.headerRows}
                          onChange={rows => setCustomModal(m => ({ ...m, headerRows: rows }))}
                          keyPlaceholder="Authorization"
                          valuePlaceholder="Bearer sk-..."
                        />
                      </>
                    ) : (
                      <>
                        <label className="nf-skill-field">
                          <span>命令参数（空格分隔）</span>
                          <input
                            value={customModal.argsText}
                            onChange={e => setCustomModal(m => ({ ...m, argsText: e.target.value }))}
                            placeholder="-y @modelcontextprotocol/server-filesystem /path"
                          />
                        </label>
                        <KeyValueEditor
                          label="环境变量（含 KEY / TOKEN / SECRET 字段自动加密）"
                          rows={customModal.envRows}
                          onChange={rows => setCustomModal(m => ({ ...m, envRows: rows }))}
                          keyPlaceholder="API_KEY"
                          valuePlaceholder="粘贴密钥或配置值"
                        />
                      </>
                    )}

                    {customModal.srv?.tools?.length > 0 && (
                      <div style={{ marginTop: 8 }}>
                        <div style={{ fontSize: 12, color: 'var(--muted)', marginBottom: 6 }}>
                          已挂载工具（{customModal.srv.tools.length}）
                        </div>
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                          {customModal.srv.tools.map(t => (
                            <span key={t} className="nf-list-badge" style={{ fontFamily: 'var(--font-mono, monospace)' }}>
                              {t}
                            </span>
                          ))}
                        </div>
                      </div>
                    )}
                  </>
                )}
              </div>
            )}

            <div className="nf-sd-foot">
              <div className="nf-sd-foot-left">
                {customModal?.srv && (
                  <>
                    <button type="button" className="nf-btn-soft danger" disabled={busy === 'remove'} onClick={() => removeCustom(customModal.srv)}>
                      <Trash2 size={12} />移除
                    </button>
                    <button type="button" className="nf-btn-soft" disabled={busy === 'reconnect'} onClick={() => reconnectCustom(customModal.srv.id)}>
                      <RefreshCw size={12} />重连
                    </button>
                  </>
                )}
              </div>
              <div className="nf-sd-foot-right">
                <button type="button" className="nf-btn-soft" onClick={() => setCustomModal(null)}>取消</button>
                <button type="button" className="nf-btn-pill-primary" disabled={busy === 'save'} onClick={saveCustom}>
                  {busy === 'save' ? '处理中…' : (customModal?.mode === 'json' ? '导入' : '保存并连接')}
                </button>
              </div>
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </div>
  )
}
