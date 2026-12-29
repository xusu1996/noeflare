import React, { useState } from 'react'
import {
  CheckCircle2, Download, ExternalLink, FileText, FolderOpen, RefreshCw
} from 'lucide-react'
import { desk as d } from '../services/desk.js'
import { noe } from '../hearth.js'
import { fileManagerName } from '../platform.js'
import { toast } from '../ui.js'
import { BrandMark } from '../BrandMark.jsx'
import { Toggle } from '../SettingsExtensions.jsx'
import { notifyWorkbench, useWorkbenchVersion } from '../workbench/store.js'
import { UpdateModal } from './UpdateModal.tsx'

export interface SettingsAboutTabProps {
  onOpenReleaseNotes?: () => void
  updatePref?: (patch: Record<string, any>) => void
}

/**
 * Modular About & Version Tab (`设置 -> 关于`).
 * Single source of truth for app version, channel, update check, release notes,
 * update preferences, and Hearth kernel metadata (CLI engines live in `引擎`).
 */
export function SettingsAboutTab({
  onOpenReleaseNotes,
  updatePref,
}: SettingsAboutTabProps) {
  useWorkbenchVersion()
  const [checking, setChecking] = useState(false)
  const [updateModalOpen, setUpdateModalOpen] = useState(false)
  const [autoDownload, setAutoDownload] = useState<boolean>(() => Boolean((d.prefs as any)?.autoDownloadUpdates))
  const [autoReleaseNotes, setAutoReleaseNotes] = useState<boolean>(() => (d.prefs as any)?.showReleaseNotesOnUpgrade !== false)

  const st = d.updateState
  const currentVersion = st?.currentVersion || d.appInfo?.version || '1.0.048'
  const channelLabel = d.appInfo?.channel === 'release' ? '正式版' : '测试通道'
  const hasUpdate = st?.status === 'available' && !!st?.latestVersion
  const isUpToDate = st?.status === 'up-to-date'
  const hearthVersion = (noe as any).version || (noe as any).hello?.version || '0.6.019'

  const handleCheckUpdate = async () => {
    if (checking) return
    setChecking(true)
    try {
      const res = await d.checkUpdate?.(true)
      if (res?.status === 'available' && res?.latestVersion) {
        setUpdateModalOpen(true)
      } else if (res?.status === 'up-to-date') {
        toast(`当前 v${res.currentVersion || currentVersion} 已是最新版本`)
      } else if (res?.error) {
        toast(res.error)
      } else {
        toast('已完成版本检查')
      }
    } catch (e: any) {
      toast(e?.message || '检查更新失败')
    } finally {
      setChecking(false)
    }
  }

  const handleOpenDataDir = async () => {
    try {
      const dir = d.appInfo?.dataDir || (await d.call('storageStats').catch(() => null))?.dataDir || ''
      if (dir) {
        await (window as any).noeflareElectron?.invoke('openLocalPath', { path: dir, reveal: false })
      } else {
        toast('未能获取本地数据目录路径')
      }
    } catch (e: any) {
      toast(e?.message || '无法打开本地数据目录')
    }
  }

  const togglePref = (key: string, nextVal: boolean, setter: (v: boolean) => void) => {
    setter(nextVal)
    if (updatePref) updatePref({ [key]: nextVal })
    else {
      Object.assign(d.prefs, { [key]: nextVal })
      d.call('preferences', { ...d.prefs }).catch(() => {})
      notifyWorkbench()
    }
  }

  return (
    <>
      <h2 className="nf-sec-title">关于</h2>
      <p className="nf-sec-intro">
        应用版本、更新通道与发布公告。
      </p>

      <section className="nf-about-brand-card">
        <div className="nf-about-brand-left">
          <div className="nf-about-brand-mark">
            <BrandMark size={44} variant="core" interactive={false} title="Susie" onClick={undefined} />
          </div>
          <div className="nf-about-brand-meta">
            <div className="nf-about-brand-name">
              <strong>Susie</strong>
              <span className="nf-about-ver-pill">v{currentVersion}</span>
              <span className="nf-about-ver-pill">{channelLabel}</span>
              {hasUpdate && (
                <span className="nf-about-status-pill is-avail">发现 v{st.latestVersion}</span>
              )}
              {isUpToDate && !hasUpdate && (
                <span className="nf-about-status-pill is-ok">
                  <CheckCircle2 size={11.5} />
                  <span>已最新</span>
                </span>
              )}
            </div>
            <p>本地优先的 AI 原生内容创作与语料工作台</p>
          </div>
        </div>

        <div className="nf-about-brand-acts">
          {hasUpdate && (
            <button
              type="button"
              className="primary"
              onClick={() => setUpdateModalOpen(true)}
            >
              <Download size={13.5} />
              <span>查看新版本</span>
            </button>
          )}
          <button
            type="button"
            className="soft"
            disabled={checking}
            onClick={handleCheckUpdate}
          >
            <RefreshCw size={13.5} className={checking ? 'nf-spin' : ''} />
            <span>{checking ? '检查中…' : '检查更新'}</span>
          </button>
        </div>
      </section>

      <h3 className="nf-group-label">更新与公告</h3>
      <div className="nf-card">
        <div className="nf-card-row">
          <div className="nf-card-meta">
            <span className="nf-label">更新公告</span>
            <span className="nf-desc">查看当前版本与历史迭代的功能亮点与问题修复</span>
          </div>
          <button type="button" className="soft" onClick={() => onOpenReleaseNotes?.()}>
            <FileText size={13.5} />
            <span>查看公告</span>
          </button>
        </div>

        <div className="nf-card-row">
          <div className="nf-card-meta">
            <span className="nf-label">检测到新版本时自动准备下载</span>
            <span className="nf-desc">下载过程在后台静默完成，安装与重启仍由你确认，不打断写作与会话</span>
          </div>
          <Toggle
            label="检测到新版本时自动准备下载"
            checked={autoDownload}
            onChange={(v: boolean) => togglePref('autoDownloadUpdates', v, setAutoDownload)}
          />
        </div>

        <div className="nf-card-row">
          <div className="nf-card-meta">
            <span className="nf-label">升级后自动展示更新公告</span>
            <span className="nf-desc">首次启动新版本时弹窗展示一次本版主要变化，方便快速上手新能力</span>
          </div>
          <Toggle
            label="升级后自动展示更新公告"
            checked={autoReleaseNotes}
            onChange={(v: boolean) => togglePref('showReleaseNotesOnUpgrade', v, setAutoReleaseNotes)}
          />
        </div>
      </div>

      <h3 className="nf-group-label">内核与发行信息</h3>
      <div className="nf-card">
        <div className="nf-card-row">
          <div className="nf-card-meta">
            <span className="nf-label">Hearth 内核</span>
            <span className="nf-desc">Cordis 本地优先智能体与语料引擎（外部 CLI 引擎请在「引擎」页管理）</span>
          </div>
          <span className="nf-about-mono">v{hearthVersion}</span>
        </div>

        <div className="nf-card-row">
          <div className="nf-card-meta">
            <span className="nf-label">本地数据与日志目录</span>
            <span className="nf-desc">所有文稿、语料库、会话与运行日志均保存在你的本机磁盘</span>
          </div>
          <button type="button" className="soft" onClick={handleOpenDataDir}>
            <FolderOpen size={13.5} />
            <span>在 {fileManagerName} 中打开</span>
          </button>
        </div>

        <div className="nf-card-row">
          <div className="nf-card-meta">
            <span className="nf-label">GitHub 发布页</span>
            <span className="nf-desc">查看全部历史安装包、SHA-256 校验与完整发行记录</span>
          </div>
          <button type="button" className="soft" onClick={() => d.openUpdateRelease?.()}>
            <ExternalLink size={13.5} />
            <span>打开发布页</span>
          </button>
        </div>
      </div>

      <UpdateModal
        open={updateModalOpen}
        onOpenChange={setUpdateModalOpen}
        state={st}
      />
    </>
  )
}
