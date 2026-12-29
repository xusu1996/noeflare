import React, { useCallback, useEffect, useState } from 'react'
import { AlertCircle, ExternalLink, Globe, RefreshCw } from 'lucide-react'
import { noe } from '../hearth.js'
import { toast } from '../ui.js'
import { SegmentedControl } from '../Primitives.jsx'
import { Toggle } from '../SettingsExtensions.jsx'

export const PUBLISH_PLATFORMS = [
  { id: 'wechat_mp', name: '微信公众号', short: '公众号', desc: '创作者后台图文草稿与封面编辑页', color: '#07c160' },
  { id: 'zhihu', name: '知乎专栏', short: '知乎', desc: '专栏文章撰写与排版编辑页', color: '#0066ff' },
  { id: 'bilibili_article', name: 'B站专栏', short: 'B站', desc: 'B站创作中心专栏撰写与视频稿件页', color: '#fb7299' },
  { id: 'douyin', name: '抖音创作者', short: '抖音', desc: '创作者服务平台图文与短视频发布页', color: '#2b2b2e' },
  { id: 'xiaohongshu', name: '小红书图文', short: '小红书', desc: '创作者服务平台图文笔记编辑页', color: '#ff2442' },
  { id: 'weibo', name: '微博', short: '微博', desc: '微博网页端长文与短图文发布页', color: '#e6162d' },
  { id: 'x', name: 'X', short: 'X', desc: 'X / Twitter 网页端帖子撰写页', color: '#2b2b2e' },
  { id: 'jike', name: '即刻', short: '即刻', desc: '即刻网页版观点动态与图文短帖页', color: '#b89600' },
]

function normalizePublishStatus(raw) {
  const s = raw && typeof raw === 'object' ? raw : {}
  const target = ['auto', 'ego', 'builtin'].includes(s.target) ? s.target : 'auto'
  return {
    enabled: s.enabled !== false,
    target,
    taskSpaceName: s.taskSpaceName || 'noeflare-publish',
    egoAvailable: Boolean(s.egoAvailable),
    egoPath: typeof s.egoPath === 'string' ? s.egoPath : '',
    platforms: s.platforms || null,
  }
}

export function PublishPluginPanel({ refreshKey = 0, query = '' }) {
  const [status, setStatus] = useState(() => normalizePublishStatus(null))
  const [loading, setLoading] = useState(false)
  const [degraded, setDegraded] = useState('')
  const [saving, setSaving] = useState(false)
  const [openingId, setOpeningId] = useState('')

  const refresh = useCallback(async () => {
    if (!noe.connected) {
      setDegraded('当前尚未连接到 Hearth 内核，浏览器分发状态将在连接后自动同步。')
      return
    }
    setLoading(true)
    try {
      const res = await noe.request('publish.status')
      setStatus(normalizePublishStatus(res))
      setDegraded('')
    } catch (e) {
      setDegraded(e?.message || '浏览器分发服务暂不可用。')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    refresh()
  }, [refresh, refreshKey])

  const updateConfig = async patch => {
    const prev = status
    setStatus(s => ({ ...s, ...patch }))
    if (!noe.connected) { toast('Hearth 未连接'); setStatus(prev); return }
    setSaving(true)
    try {
      const res = await noe.request('publish.configure', patch)
      if (res && typeof res === 'object') setStatus(normalizePublishStatus(res))
    } catch (e) {
      setStatus(prev)
      toast(e?.message || '保存失败')
    } finally {
      setSaving(false)
    }
  }

  const openPlatform = async (platformId, label, key = platformId) => {
    if (!noe.connected) return toast('Hearth 未连接')
    setOpeningId(key)
    try {
      await noe.request('publish.openPlatform', { platformId })
      toast(`已打开${label}`)
    } catch (e) {
      toast(e?.message || `打开${label}失败`)
    } finally {
      setOpeningId('')
    }
  }

  const q = query.trim().toLowerCase()
  const platforms = PUBLISH_PLATFORMS.filter(p => !q || `${p.name} ${p.desc}`.toLowerCase().includes(q))

  return (
    <div className="nf-cindy-wrap">
      {degraded && (
        <div className="nf-auto-notice" role="status">
          <AlertCircle size={14} />
          <span>{degraded}</span>
          <button type="button" className="nf-btn-soft" disabled={loading} onClick={refresh}>重试</button>
        </div>
      )}

      <div className="nf-cindy-sec">
        <div className="nf-cindy-sec-head">
          <div>
            <h3 className="nf-cindy-sec-title">分发引擎与浏览器环境</h3>
            <p className="nf-cindy-sec-sub">定稿后自动剥离 [@q-…] 引用并填入平台草稿箱，绝不替你点击最终发布按钮。</p>
          </div>
        </div>

        <div className="nf-list-card">
          <div className="nf-list-row">
            <div className="nf-list-left">
              <div className="nf-list-body">
                <span className="nf-list-title">启用半自动多平台分发</span>
                <span className="nf-list-desc">在写作工作台与专职伙伴中开启多平台草稿填充入口</span>
              </div>
            </div>
            <Toggle checked={status.enabled} label="启用半自动多平台分发" onChange={v => updateConfig({ enabled: v })} />
          </div>

          <div className="nf-list-row">
            <div className="nf-list-left">
              <div className="nf-list-body">
                <span className="nf-list-title">浏览器执行引擎</span>
                <span className="nf-list-desc">优先复用本机 ego lite 登录态，不可用时自动回退内置浏览器</span>
              </div>
            </div>
            <SegmentedControl
              ariaLabel="浏览器引擎"
              value={status.target}
              onChange={v => { if (!saving) updateConfig({ target: v }) }}
              options={[['auto', '自动优先'], ['ego', '仅 ego lite'], ['builtin', '内置浏览器']]}
            />
          </div>

          <div className="nf-list-row">
            <div className="nf-list-left">
              <span className="nf-list-ico"><Globe size={16} /></span>
              <div className="nf-list-body">
                <div className="nf-list-title-line">
                  <span className="nf-list-title">ego lite 浏览器</span>
                  <span className={'nf-list-badge ' + (status.egoAvailable ? 'ok' : '')}>
                    {loading && !degraded ? '探测中…' : (status.egoAvailable ? '已检测到' : '未安装')}
                  </span>
                </div>
                <span className="nf-list-desc">
                  {status.egoAvailable
                    ? (status.egoPath || `已就绪 · 任务空间 ${status.taskSpaceName}`)
                    : '未检测到 ego-browser，仍可使用内置浏览器完成草稿填充'}
                </span>
              </div>
            </div>
            <div className="nf-list-right">
              <button type="button" className="nf-icon-btn" title="重新探测" disabled={loading} onClick={refresh}>
                <RefreshCw size={14} className={loading ? 'nf-spin' : ''} />
              </button>
              <button
                type="button"
                className="nf-partner-pill-btn"
                disabled={!!openingId}
                onClick={() => openPlatform('wechat_mp', '创作者登录空间', 'space')}
              >
                <ExternalLink size={13} />
                <span>打开登录空间</span>
              </button>
            </div>
          </div>
        </div>
      </div>

      <div className="nf-cindy-sec">
        <div className="nf-cindy-sec-head">
          <div>
            <h3 className="nf-cindy-sec-title">平台登录态校验（{platforms.length} 大内容平台）</h3>
            <p className="nf-cindy-sec-sub">预先在浏览器中登录各平台创作者后台，分发时即可一键填入草稿。</p>
          </div>
        </div>

        <div className="nf-list-card">
          {platforms.map(p => (
            <div key={p.id} className="nf-list-row">
              <div className="nf-list-left">
                <span
                  className="nf-auto-plat-badge"
                  style={{ background: `color-mix(in srgb, ${p.color} 12%, transparent)`, color: p.color }}
                >
                  {p.short.slice(0, 2)}
                </span>
                <div className="nf-list-body">
                  <span className="nf-list-title">{p.name}</span>
                  <span className="nf-list-desc">{p.desc}</span>
                </div>
              </div>
              <button
                type="button"
                className="nf-partner-pill-btn"
                disabled={!!openingId}
                onClick={() => openPlatform(p.id, `${p.name}登录页`)}
              >
                <ExternalLink size={13} />
                <span>{openingId === p.id ? '打开中…' : '打开登录页'}</span>
              </button>
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}
