import React, { useEffect, useState } from 'react'
import { noe } from './hearth.js'
import { toast } from './ui.js'
import { SegmentedControl } from './Primitives.jsx'
import { Toggle } from './SettingsExtensions.jsx'
import { useWorkbenchVersion } from './workbench/store.js'

const DEFAULT_INBOX = {
  openBehavior: 'origin',
  aiGrouping: false,
  muteNotifications: false,
  notifyOnDecision: true,
  notifyOnErrorOrPlugin: true,
  autoFoldNormalRoutine: true,
  autoArchiveOnComplete: true,
  autoDismissReadFyi: true,
  autoTidyStale: true,
  autoTidyDays: 3,
}

export function SettingsInboxTab() {
  useWorkbenchVersion()
  const [cfg, setCfg] = useState(() => ({ ...DEFAULT_INBOX, ...(noe.settings?.inbox || {}) }))
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (noe.settings?.inbox) {
      setCfg({ ...DEFAULT_INBOX, ...noe.settings.inbox })
    }
  }, [noe.settings?.inbox])

  const patchInbox = async patch => {
    const next = { ...cfg, ...patch }
    setCfg(next)
    if (!noe.connected) return
    setSaving(true)
    try {
      const updated = await noe.request('settings.update', { inbox: patch })
      noe.settings = updated
      if (updated?.inbox) setCfg({ ...DEFAULT_INBOX, ...updated.inbox })
      await noe.refreshInbox?.().catch(() => {})
    } catch (e) {
      toast(e?.message || '保存收件箱设置失败')
    } finally {
      setSaving(false)
    }
  }

  return (
    <>
      <h2 className="nf-sec-title">收件箱</h2>
      <p className="nf-sec-intro">
        统一承接多伙伴的审批拍板、改稿建议、委派交付与巡检知会；待审改稿建议点击后直接前往创作台。
      </p>

      <h3 className="nf-group-label">整理方式</h3>
      <div className="nf-card">
        <div className="nf-card-row">
          <div className="nf-card-meta">
            <span className="nf-label">点开普通条目时</span>
            <span className="nf-desc">
              {cfg.openBehavior === 'origin'
                ? '在中央舞台直接打开原对话（改稿建议固定前往创作台）'
                : '在收件箱内展开精简详情，不打断当前对话'}
            </span>
          </div>
          <SegmentedControl
            ariaLabel="点开普通条目行为"
            value={cfg.openBehavior}
            onChange={v => patchInbox({ openBehavior: v })}
            options={[
              ['origin', '原对话'],
              ['compact', '精简详情'],
            ]}
          />
        </div>

        <div className="nf-card-row">
          <div className="nf-card-meta">
            <span className="nf-label">按状态确定性分组</span>
            <span className="nf-desc">仅按待拍板 / 待验收 / 已延后 / 知会自动归类，不消耗模型额度</span>
          </div>
          <Toggle
            checked={!cfg.aiGrouping}
            disabled={saving}
            onChange={v => patchInbox({ aiGrouping: !v })}
          />
        </div>
      </div>

      <h3 className="nf-group-label">系统通知</h3>
      <p className="nf-sec-intro" style={{ marginTop: -4, marginBottom: 10 }}>
        关闭后静默收入收件箱，不弹提示、不打扰专注流。
      </p>
      <div className="nf-card">
        <div className="nf-card-row">
          <div className="nf-card-meta">
            <span className="nf-label">隐藏全部通知（勿扰模式）</span>
            <span className="nf-desc">所有新事项与消息均静默进入右侧收件箱角标</span>
          </div>
          <Toggle
            checked={cfg.muteNotifications}
            disabled={saving}
            onChange={v => patchInbox({ muteNotifications: v })}
          />
        </div>

        <div className="nf-card-row">
          <div className="nf-card-meta">
            <span className="nf-label">任务等你拍板</span>
            <span className="nf-desc">伙伴任务需要你审批权限或回答关键问题时发出提醒</span>
          </div>
          <Toggle
            checked={cfg.notifyOnDecision}
            disabled={saving || cfg.muteNotifications}
            onChange={v => patchInbox({ notifyOnDecision: v })}
          />
        </div>

        <div className="nf-card-row">
          <div className="nf-card-meta">
            <span className="nf-label">自动化与扩展异常通知</span>
            <span className="nf-desc">定时巡检任务或插件运行出现异常时发出提醒</span>
          </div>
          <Toggle
            checked={cfg.notifyOnErrorOrPlugin}
            disabled={saving || cfg.muteNotifications}
            onChange={v => patchInbox({ notifyOnErrorOrPlugin: v })}
          />
        </div>
      </div>

      <h3 className="nf-group-label">自动清理</h3>
      <div className="nf-card">
        <div className="nf-card-row">
          <div className="nf-card-meta">
            <span className="nf-label">自动收起正常的例行汇报</span>
            <span className="nf-desc">无异常的定时巡检结果自动折叠收拢，避免刷屏收件箱</span>
          </div>
          <Toggle
            checked={cfg.autoFoldNormalRoutine}
            disabled={saving}
            onChange={v => patchInbox({ autoFoldNormalRoutine: v })}
          />
        </div>

        <div className="nf-card-row">
          <div className="nf-card-meta">
            <span className="nf-label">作品定稿交付后自动归档关联事项</span>
            <span className="nf-desc">文稿通过专注创作台定稿归入作品库后，自动归档对应收件箱事项</span>
          </div>
          <Toggle
            checked={cfg.autoArchiveOnComplete}
            disabled={saving}
            onChange={v => patchInbox({ autoArchiveOnComplete: v })}
          />
        </div>

        <div className="nf-card-row">
          <div className="nf-card-meta">
            <span className="nf-label">原处已读后自动收起</span>
            <span className="nf-desc">已在原对话看过的纯知会通知，自动移出待处理并归档</span>
          </div>
          <Toggle
            checked={cfg.autoDismissReadFyi}
            disabled={saving}
            onChange={v => patchInbox({ autoDismissReadFyi: v })}
          />
        </div>

        <div className="nf-card-row">
          <div className="nf-card-meta">
            <span className="nf-label">超期自动整理（{cfg.autoTidyDays || 3} 个工作日）</span>
            <span className="nf-desc">超过期限的普通知会消息自动归档（在写创作稿件绝不会被自动归档）</span>
          </div>
          <Toggle
            checked={cfg.autoTidyStale}
            disabled={saving}
            onChange={v => patchInbox({ autoTidyStale: v })}
          />
        </div>
      </div>
    </>
  )
}
