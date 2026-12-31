import React, { useEffect, useState, useSyncExternalStore } from 'react'
import {
  BarChart3, FileText, Globe, Layers, Search, ShieldCheck, StickyNote, Terminal
} from 'lucide-react'
import { desk as d } from '../services/desk.js'
import { noe } from '../hearth.js'
import { toast } from '../ui.js'
import { Toggle } from '../SettingsExtensions.jsx'
import {
  CapabilityIllustration,
  EffortPreviewThumb,
  WeTypeVisualRadioGroup,
} from '../components/CapabilityIllustrations.tsx'
import {
  BUILTIN_FEATURES_CATALOG,
  BUILTIN_FEATURE_SECTIONS,
} from '../workbench/capability-catalog.ts'
import {
  store, subscribe as subscribeNoe, readVersion as readNoeVersion,
  settings as refreshSettings
} from '../noe-store.js'

const useNoeHub = () => useSyncExternalStore(subscribeNoe, readNoeVersion)

const BUILTIN_TOOLS = [
  { key: 'workspaceCorpus', label: '记忆流与文稿读取', desc: '允许伙伴只读检索统一记忆流、浏览工作区文稿结构与历史上下文。', Icon: Layers },
  { key: 'allowWebPageContext', label: '内置浏览器', desc: '浏览网页、读取当前页面正文、截图与辅助填写平台草稿。', Icon: Globe },
  { key: 'allowWebSearch', label: '联网搜索', desc: '主动检索实时资讯并提取公开网页参考内容。', Icon: Search },
  { key: 'allowMediaCollection', label: '渠道数据采集', desc: '只读拍平自媒体主页、AI 语义抽取粉丝与首屏作品并本地缓存头像。', Icon: BarChart3 },
  { key: 'sendNotes', label: '记忆私人备注', desc: '关闭后伙伴仅读取摘录原文与出处，不读取你的私人备注。', Icon: StickyNote },
  { key: 'allowLocalFiles', label: '本机参考文件', desc: '查阅你指定的本地 Markdown 与文本参考资料。', Icon: FileText },
  { key: 'allowShellExec', label: '沙箱终端诊断命令', desc: '只读与诊断命令自动放行，修改类命令按审批策略弹窗确认。', Icon: Terminal },
]

const STUDIO_EFFORT_VISUAL_OPTS = [
  { value: 'off', label: '关闭', sub: '极速直出', renderPreview: () => <EffortPreviewThumb level="off" /> },
  { value: 'low', label: '轻度', sub: '推荐', renderPreview: () => <EffortPreviewThumb level="low" /> },
  { value: 'medium', label: '标准', sub: '兼顾细节', renderPreview: () => <EffortPreviewThumb level="medium" /> },
  { value: 'high', label: '深度', sub: '复杂重写', renderPreview: () => <EffortPreviewThumb level="high" /> },
]

export function ToolsRuntimePanel({ query = '' }) {
  useNoeHub()
  const settings = store.settings || noe.settings || {}

  const [studioEffort, setStudioEffort] = useState(settings.studioReasoningEffort || 'low')
  const [perms, setPerms] = useState(() => ({
    sendNotes: true,
    allowWorkspaceRead: true,
    allowCorpusSearch: true,
    allowWebPageContext: true,
    allowWebSearch: true,
    allowMediaCollection: true,
    allowShellExec: true,
    allowLocalFiles: true,
    ...(settings.permissions || {}),
  }))
  const [captureInfo, setCaptureInfo] = useState({ granted: false })

  useEffect(() => {
    d.call('captureInfo').then(setCaptureInfo).catch(() => {})
    if (noe.connected) refreshSettings().catch(() => {})
  }, [noe.connected])

  useEffect(() => {
    setStudioEffort(settings.studioReasoningEffort || 'low')
    if (settings.permissions) setPerms(p => ({ ...p, ...settings.permissions }))
  }, [
    settings.studioReasoningEffort,
    JSON.stringify(settings.permissions || {}),
  ])

  const patchKernel = async (patch, msg = '') => {
    if (!noe.connected) return toast('Hearth 内核未连接')
    try {
      const updated = await noe.request('settings.update', patch)
      noe.settings = updated
      window.dispatchEvent(new Event('noe-settings'))
      if (msg) toast(msg)
    } catch (e) {
      toast(e?.message || '保存失败')
    }
  }

  const q = query.trim().toLowerCase()
  const visibleFeatures = BUILTIN_FEATURES_CATALOG.filter(
    f => !q || `${f.title} ${f.desc} ${f.trigger} ${f.section}`.toLowerCase().includes(q)
  )
  const visibleTools = BUILTIN_TOOLS.filter(t => !q || `${t.label} ${t.desc}`.toLowerCase().includes(q))

  return (
    <div className="nf-cindy-wrap">
      {/* Section 1: WeType-Grade Porcelain Capability Cards */}
      {visibleFeatures.length > 0 && (
        <div className="nf-cindy-sec">
          {BUILTIN_FEATURE_SECTIONS.map(secName => {
            const secItems = visibleFeatures.filter(f => f.section === secName)
            if (!secItems.length) return null
            return (
              <div key={secName} className="nf-wt-section">
                <div className="nf-wt-section-label">{secName}</div>
                <div className="nf-wt-grid">
                  {secItems.map(feat => {
                    const isWide = feat.controlKind === 'studio_effort'
                    return (
                      <div key={feat.id} className={'nf-wt-card' + (isWide ? ' is-wide' : '')}>
                        <div className="nf-wt-card-head">
                          <div className="nf-wt-card-copy">
                            <h4 className="nf-wt-card-title">{feat.title}</h4>
                            <p className="nf-wt-card-desc">{feat.desc}</p>
                          </div>

                          <div className="nf-wt-card-ctrl">
                            {feat.permissionKey ? (
                              <Toggle
                                checked={perms[feat.permissionKey] !== false}
                                label={feat.title}
                                onChange={v => {
                                  const next = feat.permissionKey === 'allowCorpusSearch'
                                    ? { ...perms, allowCorpusSearch: v, allowWorkspaceRead: v }
                                    : { ...perms, [feat.permissionKey]: v }
                                  setPerms(next)
                                  patchKernel({ permissions: next })
                                }}
                              />
                            ) : feat.controlKind === 'screen_capture' ? (
                              captureInfo.granted ? (
                                <span className="nf-list-badge ok">已就绪</span>
                              ) : (
                                <button
                                  type="button"
                                  className="nf-btn-soft"
                                  onClick={() => d.call('captureSettings')}
                                >
                                  前往授权
                                </button>
                              )
                            ) : (
                              <span className="nf-wt-trigger-hint">{feat.trigger}</span>
                            )}
                          </div>
                        </div>

                        <CapabilityIllustration kind={feat.visual} />

                        {feat.controlKind === 'studio_effort' && (
                          <div className="nf-wt-card-radio-wrap">
                            <div className="nf-wt-radio-caption">内联改写思考档位</div>
                            <WeTypeVisualRadioGroup
                              ariaLabel="划词改写思考档位"
                              columns={4}
                              value={studioEffort}
                              options={STUDIO_EFFORT_VISUAL_OPTS}
                              onChange={v => {
                                setStudioEffort(v)
                                patchKernel({ studioReasoningEffort: v }, '已更新创作台内联 AI 思考力度')
                              }}
                            />
                          </div>
                        )}
                      </div>
                    )
                  })}
                </div>
              </div>
            )
          })}
        </div>
      )}

      {/* Section 2: Global Agent Tool Master Switches */}
      <div className="nf-cindy-sec">
        <div className="nf-cindy-sec-head">
          <div>
            <h3 className="nf-cindy-sec-title">伙伴全局权限总闸</h3>
            <p className="nf-cindy-sec-sub">控制所有伙伴可触达的系统能力边界；个体差异化权限可在「伙伴」页单独装配。</p>
          </div>
        </div>

        <div className="nf-list-card">
          {visibleTools.map(({ key, label, desc, Icon }) => {
            const checked = key === 'workspaceCorpus'
              ? (perms.allowWorkspaceRead && perms.allowCorpusSearch !== false)
              : !!perms[key]
            const onChange = v => {
              const next = key === 'workspaceCorpus'
                ? { ...perms, allowWorkspaceRead: v, allowCorpusSearch: v }
                : { ...perms, [key]: v }
              setPerms(next)
              patchKernel({ permissions: next })
            }
            return (
              <div key={key} className="nf-list-row">
                <div className="nf-list-left">
                  <span className="nf-list-ico"><Icon size={16} /></span>
                  <div className="nf-list-body">
                    <div className="nf-list-title-line">
                      <span className="nf-list-title">{label}</span>
                    </div>
                    <span className="nf-list-desc">{desc}</span>
                  </div>
                </div>
                <Toggle checked={checked} label={label} onChange={onChange} />
              </div>
            )
          })}
          <div className="nf-list-row is-compact">
            <div className="nf-list-left">
              <span className="nf-list-ico"><ShieldCheck size={16} /></span>
              <div className="nf-list-body">
                <span className="nf-list-title">屏幕录制与离线 OCR 权限</span>
                <span className="nf-list-desc">用于截屏划词摘录原话直入统一记忆流</span>
              </div>
            </div>
            {captureInfo.granted ? (
              <span className="nf-list-badge ok">已授权</span>
            ) : (
              <button type="button" className="nf-btn-soft" onClick={() => d.call('captureSettings')}>
                前往系统授权
              </button>
            )}
          </div>
        </div>

        <p className="nf-list-footnote">
          修改正文强制走对照审阅（work.propose），删稿与删记忆强制在对话中逐条一键确认。并发上限、全局审批策略与专职子智能体模型路由已归入「设置 → 模型 → 高级调度」。
        </p>
      </div>
    </div>
  )
}
