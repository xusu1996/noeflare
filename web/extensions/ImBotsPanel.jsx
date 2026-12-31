import React, { useCallback, useEffect, useRef, useState } from 'react'
import * as Dialog from '@radix-ui/react-dialog'
import {
  CheckCircle2, ChevronDown, ChevronRight, MessageCircle, MessageSquare,
  RotateCw, Send, Unplug, Users, X
} from 'lucide-react'
import { noe } from '../hearth.js'
import { dialog, toast } from '../ui.js'
import { SegmentedControl } from '../Primitives.jsx'
import { Toggle } from '../SettingsExtensions.jsx'

const FEISHU_DOMAINS = [
  { value: 'https://open.feishu.cn', label: '飞书国内版（open.feishu.cn）' },
  { value: 'https://open.larksuite.com', label: 'Lark 国际版（open.larksuite.com）' },
]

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
      ownerUserId: String(wx.ownerUserId || wx.accountId || ''),
      expired: Boolean(wx.state === 'expired'),
    },
    feishu: {
      connected: Boolean(fs.state === 'connected'),
      configured: Boolean(fs.configured || fs.appId || fs.hasSecret),
      appId: String(fs.appId || ''),
      domain: String(fs.domain || 'https://open.feishu.cn'),
      allowedOpenIds: Array.isArray(fs.allowedOpenIds) ? fs.allowedOpenIds : [],
      hasSecret: Boolean(fs.hasSecret || fs.configured),
      error: String(fs.error || fs.lastError || ''),
    },
    wecom: {
      configured: Boolean(wc.configured || wc.enabled || wc.state === 'connected'),
      webhookHint: String(wc.webhookHint || ''),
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

export function ImBotsPanel({ imStatusRaw, query = '', onRefresh }) {
  const status = normalizeImStatus(imStatusRaw)
  const [defaultTag, setDefaultTag] = useState(status.routing.defaultTag)
  const [logsOpen, setLogsOpen] = useState(false)
  const [activeModal, setActiveModal] = useState(null) // 'wechat' | 'feishu' | 'wecom' | null
  const [busy, setBusy] = useState('')

  // WeChat QR state
  const [wxQr, setWxQr] = useState(null)
  const [wxQrState, setWxQrState] = useState('idle')
  const [wxQrMsg, setWxQrMsg] = useState('')
  const qrTimerRef = useRef(null)
  const qrEpochRef = useRef(0)

  // Feishu form
  const [feishuForm, setFeishuForm] = useState({
    appId: '', appSecret: '', domain: 'https://open.feishu.cn', allowedOpenIdsText: '',
  })

  // WeCom form
  const [wecomUrl, setWecomUrl] = useState('')

  useEffect(() => {
    setDefaultTag(status.routing.defaultTag)
  }, [status.routing.defaultTag])

  const stopQrPolling = useCallback(() => {
    qrEpochRef.current += 1
    if (qrTimerRef.current) {
      clearTimeout(qrTimerRef.current)
      qrTimerRef.current = null
    }
  }, [])

  useEffect(() => () => stopQrPolling(), [stopQrPolling])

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
          onRefresh?.()
          return
        }
        if (st === 'expired') {
          stopQrPolling()
          setWxQrState('expired')
          setWxQrMsg('二维码已过期，请点击重试')
          return
        }
        setWxQrState(st === 'scaned' || st === 'scanned' || st === 'confirming' ? 'scaned' : 'wait')
        setWxQrMsg(st === 'scaned' || st === 'scanned' ? '已在手机扫码，请确认登录' : '请使用微信扫描上方二维码')
        pollWechatQr(qrcode, epoch)
      } catch {
        if (epoch !== qrEpochRef.current) return
        pollWechatQr(qrcode, epoch)
      }
    }, 2000)
  }, [stopQrPolling, onRefresh])

  const startWechatQr = useCallback(async () => {
    stopQrPolling()
    const epoch = qrEpochRef.current
    if (!noe.connected) { setWxQrState('error'); setWxQrMsg('Hearth 未连接'); return }
    setWxQr(null); setWxQrState('loading'); setWxQrMsg('正在生成二维码…')
    try {
      const res = await noe.request('im.wechatStartQr')
      if (epoch !== qrEpochRef.current) return
      if (!res?.qrcode || !qrImageSrc(res)) { setWxQrState('error'); setWxQrMsg('获取二维码失败'); return }
      setWxQr(res); setWxQrState('wait'); setWxQrMsg('请使用微信扫描上方二维码')
      pollWechatQr(res.qrcode, epoch)
    } catch (e) {
      if (epoch !== qrEpochRef.current) return
      setWxQrState('error'); setWxQrMsg(e?.message || '获取二维码失败')
    }
  }, [stopQrPolling, pollWechatQr])

  const openModal = kind => {
    setActiveModal(kind)
    if (kind === 'wechat') startWechatQr()
    if (kind === 'feishu') {
      setFeishuForm({
        appId: status.feishu.appId || '',
        appSecret: '',
        domain: FEISHU_DOMAINS.some(d => d.value === status.feishu.domain) ? status.feishu.domain : 'https://open.feishu.cn',
        allowedOpenIdsText: (status.feishu.allowedOpenIds || []).join(', '),
      })
    }
    if (kind === 'wecom') setWecomUrl('')
  }

  const closeModal = () => {
    stopQrPolling()
    setActiveModal(null)
  }

  const updateRouting = async patch => {
    if (!noe.connected) return toast('Hearth 未连接')
    setBusy('routing')
    try {
      await noe.request('im.updateRouting', {
        mode: patch.mode ?? status.routing.mode,
        defaultTag: (patch.defaultTag ?? defaultTag).trim(),
      })
      await onRefresh?.()
      toast('已保存消息分流策略')
    } catch (e) {
      toast(e?.message || '保存失败')
    } finally {
      setBusy('')
    }
  }

  const wxConnected = status.wechat.connected && !status.wechat.expired
  const q = query.trim().toLowerCase()

  const apps = [
    {
      id: 'wechat',
      name: '微信',
      desc: status.wechat.expired
        ? '登录态已失效，点击重新扫码绑定'
        : (wxConnected ? (status.wechat.ownerUserId ? `已绑定账号 ${status.wechat.ownerUserId}` : '已绑定你的个人微信') : '扫码连接你的个人微信，零公网服务器直连本机'),
      Icon: MessageCircle,
      badge: status.wechat.expired ? { text: '已过期', cls: 'err' } : (wxConnected ? { text: status.wechat.enabled ? '已连接' : '已暂停', cls: status.wechat.enabled ? 'ok' : '' } : null),
    },
    {
      id: 'feishu',
      name: '飞书 / Lark',
      desc: status.feishu.error || (status.feishu.configured ? `App ID: ${status.feishu.appId} · WebSocket 长连接` : 'WebSocket 长连接机器人，留空密钥自动复用飞书 MCP 凭证'),
      Icon: MessageSquare,
      badge: status.feishu.connected ? { text: '已连接', cls: 'ok' } : (status.feishu.error ? { text: '异常', cls: 'err' } : (status.feishu.configured ? { text: '已配置', cls: '' } : null)),
    },
    {
      id: 'wecom',
      name: '企业微信',
      desc: status.wecom.configured ? (status.wecom.webhookHint || '已安全保存群机器人 Webhook') : '配置企业微信群机器人 Webhook，支持主动推送简报与草稿提醒',
      Icon: Users,
      badge: status.wecom.configured ? { text: '已配置', cls: 'ok' } : null,
    },
  ].filter(a => !q || `${a.name} ${a.desc}`.toLowerCase().includes(q))

  const wxImg = qrImageSrc(wxQr)

  return (
    <div className="nf-cindy-wrap">
      {/* Section 1: Select a Messaging App (Cindy Image 2 Grammar!) */}
      <div className="nf-cindy-sec">
        <div className="nf-cindy-sec-head">
          <div>
            <h3 className="nf-cindy-sec-title">选一个消息应用</h3>
            <p className="nf-cindy-sec-sub">在手机端随时给 Susie 发链接入记忆流或远程发起对话，凭证仅加密存于本机钥匙串。</p>
          </div>
        </div>

        <div className="nf-list-card">
          {apps.map(app => {
            const Icon = app.Icon
            return (
              <div
                key={app.id}
                role="button"
                tabIndex={0}
                className="nf-list-row is-clickable"
                onClick={() => openModal(app.id)}
                onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') openModal(app.id) }}
              >
                <div className="nf-list-left">
                  <span className="nf-list-ico"><Icon size={17} /></span>
                  <div className="nf-list-body">
                    <div className="nf-list-title-line">
                      <span className="nf-list-title">{app.name}</span>
                      {app.badge && <span className={'nf-list-badge ' + app.badge.cls}>{app.badge.text}</span>}
                    </div>
                    <span className="nf-list-desc">{app.desc}</span>
                  </div>
                </div>
                <div className="nf-list-right">
                  {app.id === 'wechat' && wxConnected && (
                    <span onClick={e => e.stopPropagation()}>
                      <Toggle
                        checked={status.wechat.enabled}
                        label="启用个人微信"
                        onChange={async v => {
                          await noe.request('im.wechatToggle', { enabled: v })
                          await onRefresh?.()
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

      {/* Section 2: General Routing Settings (Cindy Image 2 Bottom Section!) */}
      <div className="nf-cindy-sec">
        <div className="nf-cindy-sec-head">
          <h3 className="nf-cindy-sec-title">通用设置</h3>
        </div>

        <div className="nf-list-card">
          <div className="nf-list-row">
            <div className="nf-list-left">
              <div className="nf-list-body">
                <span className="nf-list-title">收到消息时</span>
                <span className="nf-list-desc">
                  {status.routing.mode === 'dual' && '以 #、摘：、语料：开头或纯链接自动入库，其余消息对话 Susie'}
                  {status.routing.mode === 'corpus_only' && '所有入站消息均直接存入统一记忆流'}
                  {status.routing.mode === 'chat_only' && '所有入站消息均转发给 Susie 当前会话'}
                </span>
              </div>
            </div>
            <SegmentedControl
              ariaLabel="消息分流策略"
              value={status.routing.mode}
              onChange={mode => updateRouting({ mode })}
              options={[['dual', '双模分流'], ['corpus_only', '仅收语料'], ['chat_only', '仅对话']]}
            />
          </div>

          <div className="nf-list-row is-compact">
            <div className="nf-list-left">
              <div className="nf-list-body">
                <span className="nf-list-title">默认语料标签</span>
                <span className="nf-list-desc">通过 IM 收入语料时自动附带，留空则不加默认标签</span>
              </div>
            </div>
            <div className="nf-list-right">
              <input
                type="text"
                className="nf-row-input"
                style={{ width: 150, border: '1px solid var(--line-soft)' }}
                placeholder="例如：灵感"
                value={defaultTag}
                onChange={e => setDefaultTag(e.target.value)}
                onBlur={() => {
                  if (defaultTag.trim() !== status.routing.defaultTag.trim()) updateRouting({ defaultTag })
                }}
                onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur() }}
              />
            </div>
          </div>

          {status.recentLogs.length > 0 && (
            <>
              <button
                type="button"
                className="nf-list-row is-clickable is-compact"
                onClick={() => setLogsOpen(v => !v)}
              >
                <div className="nf-list-left">
                  <div className="nf-list-body">
                    <span className="nf-list-title">最近消息记录（{status.recentLogs.length}）</span>
                    <span className="nf-list-desc">仅保留脱敏后的入站与推送摘要</span>
                  </div>
                </div>
                {logsOpen ? <ChevronDown size={15} className="nf-list-chev" /> : <ChevronRight size={15} className="nf-list-chev" />}
              </button>
              {logsOpen && (
                <div style={{ padding: '10px 18px 14px', borderTop: '1px solid var(--line-soft)' }} className="nf-im-logs">
                  {status.recentLogs.map((it, idx) => (
                    <div key={it?.id || idx} className="nf-im-log-row">
                      <span className="nf-im-log-time">{formatLogTime(it?.at || it?.time || it?.ts)}</span>
                      <span className="nf-im-log-ch">{it?.channel || '消息'}</span>
                      <span className="nf-im-log-text">{it?.summary || it?.text || it?.message || '—'}</span>
                    </div>
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      </div>

      {/* WeChat QR Dialog */}
      <Dialog.Root open={activeModal === 'wechat'} onOpenChange={open => { if (!open) closeModal() }}>
        <Dialog.Portal>
          <Dialog.Overlay className="nf-radix-backdrop" />
          <Dialog.Content className="nf-radix-dialog nf-settings-dialog nf-im-dialog-sm">
            <div className="nf-sd-head">
              <div className="nf-sd-title-wrap">
                <span className="nf-im-app-ico wechat sm"><MessageCircle size={15} /></span>
                <div>
                  <Dialog.Title className="nf-sd-title">扫码连接个人微信</Dialog.Title>
                  <div className="nf-sd-sub">Tencent iLink · 凭证仅存于本机钥匙串</div>
                </div>
              </div>
              <Dialog.Close asChild>
                <button type="button" className="nf-sd-close" aria-label="关闭"><X size={16} /></button>
              </Dialog.Close>
            </div>
            <div className="nf-sd-body nf-im-qr-body">
              <div className={'nf-im-qr-box' + (wxQrState === 'confirmed' ? ' is-done' : '')}>
                {wxQrState === 'loading' && <div className="nf-im-qr-placeholder">正在生成二维码…</div>}
                {wxQrState === 'confirmed' && <div className="nf-im-qr-done"><CheckCircle2 size={38} /><strong>已绑定</strong></div>}
                {wxQrState !== 'loading' && wxQrState !== 'confirmed' && wxImg && (
                  <img src={wxImg} alt="微信绑定二维码" className={wxQrState === 'expired' ? 'is-expired' : ''} />
                )}
                {(wxQrState === 'error' || (wxQrState === 'expired' && !wxImg)) && <div className="nf-im-qr-placeholder">二维码不可用</div>}
              </div>
              <div className={'nf-im-qr-status is-' + wxQrState}>{wxQrMsg || '等待扫码'}</div>
            </div>
            <div className="nf-sd-foot">
              <div className="nf-sd-foot-left">
                {(wxConnected || status.wechat.expired) && (
                  <button
                    type="button"
                    className="nf-btn-soft danger"
                    onClick={async () => {
                      if (!await dialog('断开个人微信？', '将清除钥匙串中的微信登录凭证。', '确认断开')) return
                      await noe.request('im.wechatDisconnect')
                      await onRefresh?.()
                      closeModal()
                      toast('已断开个人微信')
                    }}
                  >
                    <Unplug size={12} />断开
                  </button>
                )}
                {(wxQrState === 'expired' || wxQrState === 'error') && (
                  <button type="button" className="nf-btn-soft accent" onClick={startWechatQr}>
                    <RotateCw size={12} />重试
                  </button>
                )}
              </div>
              <div className="nf-sd-foot-right">
                <button type="button" className="nf-btn-soft" onClick={closeModal}>关闭</button>
              </div>
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>

      {/* Feishu IM Dialog */}
      <Dialog.Root open={activeModal === 'feishu'} onOpenChange={open => { if (!open) closeModal() }}>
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
                  <input value={feishuForm.appId} placeholder="cli_xxxxxxxxxx" onChange={e => setFeishuForm(f => ({ ...f, appId: e.target.value }))} />
                </label>
                <label>
                  <span>App Secret</span>
                  <input
                    type="password"
                    value={feishuForm.appSecret}
                    placeholder={status.feishu.hasSecret ? '已保存，留空保持不变' : '留空将复用飞书 MCP 密钥'}
                    onChange={e => setFeishuForm(f => ({ ...f, appSecret: e.target.value }))}
                  />
                </label>
              </div>
              <label className="nf-skill-field">
                <span>服务区域</span>
                <select value={feishuForm.domain} onChange={e => setFeishuForm(f => ({ ...f, domain: e.target.value }))}>
                  {FEISHU_DOMAINS.map(opt => <option key={opt.value} value={opt.value}>{opt.label}</option>)}
                </select>
              </label>
              <label className="nf-skill-field">
                <span>允许的 Open ID 白名单（可选）</span>
                <input
                  value={feishuForm.allowedOpenIdsText}
                  placeholder="多个 ID 用逗号分隔，留空允许应用可见成员"
                  onChange={e => setFeishuForm(f => ({ ...f, allowedOpenIdsText: e.target.value }))}
                />
              </label>
            </div>
            <div className="nf-sd-foot">
              <div className="nf-sd-foot-left">
                {status.feishu.configured && (
                  <button
                    type="button"
                    className="nf-btn-soft danger"
                    onClick={async () => {
                      if (!await dialog('断开飞书机器人？', '将断开 WebSocket 长连接并移除 IM 专用密钥。', '确认断开')) return
                      await noe.request('im.feishuDisconnect')
                      await onRefresh?.()
                      closeModal()
                      toast('已断开飞书机器人')
                    }}
                  >
                    断开
                  </button>
                )}
              </div>
              <div className="nf-sd-foot-right">
                <button type="button" className="nf-btn-soft" onClick={closeModal}>取消</button>
                <button
                  type="button"
                  className="nf-btn-pill-primary"
                  disabled={busy === 'feishu'}
                  onClick={async () => {
                    if (!feishuForm.appId.trim()) return toast('请填写 App ID')
                    setBusy('feishu')
                    try {
                      const payload = {
                        appId: feishuForm.appId.trim(),
                        domain: feishuForm.domain,
                        allowedOpenIds: feishuForm.allowedOpenIdsText.split(/[\s,;，；]+/).map(s => s.trim()).filter(Boolean),
                        enabled: true,
                      }
                      if (feishuForm.appSecret.trim()) payload.appSecret = feishuForm.appSecret.trim()
                      await noe.request('im.feishuSave', payload)
                      await onRefresh?.()
                      closeModal()
                      toast('已保存飞书机器人配置')
                    } catch (e) { toast(e?.message || '保存失败') } finally { setBusy('') }
                  }}
                >
                  保存并连接
                </button>
              </div>
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>

      {/* WeCom Dialog */}
      <Dialog.Root open={activeModal === 'wecom'} onOpenChange={open => { if (!open) closeModal() }}>
        <Dialog.Portal>
          <Dialog.Overlay className="nf-radix-backdrop" />
          <Dialog.Content className="nf-radix-dialog nf-settings-dialog">
            <div className="nf-sd-head">
              <div className="nf-sd-title-wrap">
                <span className="nf-im-app-ico wecom sm"><Users size={15} /></span>
                <div>
                  <Dialog.Title className="nf-sd-title">配置企业微信群机器人</Dialog.Title>
                  <div className="nf-sd-sub">Webhook 仅存本机钥匙串，不落明文</div>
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
                  placeholder={status.wecom.configured ? '已安全保存，输入新地址可覆盖' : 'https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=...'}
                  onChange={e => setWecomUrl(e.target.value)}
                />
              </label>
            </div>
            <div className="nf-sd-foot">
              <div className="nf-sd-foot-left">
                {status.wecom.configured && (
                  <button
                    type="button"
                    className="nf-btn-soft danger"
                    onClick={async () => {
                      if (!await dialog('断开企业微信？', '将清除钥匙串中的 Webhook 地址。', '确认断开')) return
                      await noe.request('im.wecomDisconnect')
                      await onRefresh?.()
                      closeModal()
                      toast('已断开企业微信')
                    }}
                  >
                    断开
                  </button>
                )}
              </div>
              <div className="nf-sd-foot-right">
                <button
                  type="button"
                  className="nf-btn-soft"
                  onClick={async () => {
                    try {
                      await noe.request('im.wecomTest', wecomUrl.trim() ? { webhookUrl: wecomUrl.trim() } : {})
                      toast('已发送测试消息到企业微信群')
                    } catch (e) { toast(e?.message || '发送失败') }
                  }}
                >
                  <Send size={12} />发送测试
                </button>
                <button type="button" className="nf-btn-soft" onClick={closeModal}>取消</button>
                <button
                  type="button"
                  className="nf-btn-pill-primary"
                  onClick={async () => {
                    if (!wecomUrl.trim()) return closeModal()
                    try {
                      await noe.request('im.wecomSave', { webhookUrl: wecomUrl.trim(), enabled: true })
                      await onRefresh?.()
                      closeModal()
                      toast('已保存企业微信 Webhook')
                    } catch (e) { toast(e?.message || '保存失败') }
                  }}
                >
                  保存
                </button>
              </div>
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </div>
  )
}
