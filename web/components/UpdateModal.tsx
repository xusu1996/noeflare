import React, { useMemo } from 'react'
import * as Dialog from '@radix-ui/react-dialog'
// @ts-ignore -- markdown-it ships without bundled .d.ts types
import MarkdownIt from 'markdown-it'
import { Download, ExternalLink, FolderOpen, RefreshCw, RotateCw, X } from 'lucide-react'
import { BrandMark } from '../BrandMark.jsx'
import { isWin } from '../platform.js'
import { desk as d } from '../services/desk.js'

const notesMd = new MarkdownIt({ html: false, breaks: true, linkify: true }).disable(['image'])

export interface UpdateState {
  status: 'idle' | 'checking' | 'available' | 'up-to-date' | 'error'
  currentVersion: string
  latestVersion: string
  releaseName?: string
  notes?: string
  publishedAt?: string
  releaseUrl?: string
  asset?: { name: string; url: string; size?: number; sha256Url?: string } | null
  installMode?: 'auto' | 'manual'
  silentUpgrade?: boolean
  checkedAt?: number
  downloading?: boolean
  staging?: boolean
  readyToInstall?: boolean
  progress?: number
  downloadedBytes?: number
  totalBytes?: number
  downloadedPath?: string
  error?: string
}

function formatSize(bytes?: number) {
  const n = Number(bytes) || 0
  if (n <= 0) return ''
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`
  return `${(n / (1024 * 1024)).toFixed(1)} MB`
}

function formatDate(iso?: string) {
  if (!iso) return ''
  const dt = new Date(iso)
  if (Number.isNaN(dt.getTime())) return ''
  return dt.toLocaleDateString('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit' })
}

export function UpdateModal({
  open,
  onOpenChange,
  state,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  state: UpdateState | null
}) {
  if (!state) return null
  const downloading = !!state.downloading
  const staging = !!state.staging
  const readyToInstall = !!state.readyToInstall
  const isAuto = state.installMode === 'auto'
  const silentUpgrade = !!state.silentUpgrade
  const downloaded = !!state.downloadedPath
  const hasPartialResume = !downloaded && !readyToInstall && !!state.error && Number(state.downloadedBytes) > 0
  const pct = Math.max(0, Math.min(100, Number(state.progress) || 0))
  const sizeLabel = formatSize(state.asset?.size || state.totalBytes)
  const dateLabel = formatDate(state.publishedAt)
  const isZipAsset = /\.zip$/i.test(state.downloadedPath || state.asset?.name || '')
  const notesHtml = useMemo(
    () => (state.notes ? notesMd.render(state.notes) : ''),
    [state.notes]
  )
  const readyTip = readyToInstall
    ? (silentUpgrade
        ? '新版本已校验就绪，点击「重启并安装」将自动完成替换并重新启动 Susie（文稿、记忆流与设置不受影响）。'
        : '新版安装程序已校验就绪，点击「启动安装向导」完成一次性安装后，后续版本均可一键静默升级重启（文稿、记忆流与设置不受影响）。')
    : isWin
      ? (isZipAsset
          ? '新版便携压缩包已下载完成，点击下方按钮在文件夹中查看，完整解压后覆盖原程序目录即可（文稿、记忆流与设置均保存在系统数据目录，不会丢失）。'
          : '安装包已下载完成，点击下方按钮运行安装程序覆盖升级即可（本地文稿与记忆流不受影响）。')
      : '安装包已下载完成，点击下方按钮打开后按提示拖入「应用程序」覆盖即可（本地文稿与记忆流不受影响）。'

  const handleNotesClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const a = (e.target as HTMLElement | null)?.closest?.('a[href]') as HTMLAnchorElement | null
    if (!a) return
    const href = a.getAttribute('href') || ''
    if (/^https?:\/\//i.test(href)) {
      e.preventDefault()
      ;(window as any).noeflareElectron?.invoke?.('openExternal', href).catch(() => {})
    }
  }

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="nf-radix-backdrop" />
        <Dialog.Content className="nf-radix-dialog nf-settings-dialog nf-update-dialog">
          <div className="nf-sd-head">
            <div className="nf-sd-title-wrap">
              <span className="nf-update-head-ico" aria-hidden="true">
                <BrandMark size={20} variant="core" interactive={false} title="Susie" onClick={undefined} />
              </span>
              <div>
                <Dialog.Title className="nf-sd-title">
                  发现新版本 {state.latestVersion ? `v${state.latestVersion}` : ''}
                </Dialog.Title>
                <div className="nf-sd-sub">
                  当前 v{state.currentVersion}
                  {dateLabel ? ` · 发布于 ${dateLabel}` : ''}
                  {sizeLabel ? ` · ${sizeLabel}` : ''}
                </div>
              </div>
            </div>
            <Dialog.Close asChild>
              <button type="button" className="nf-sd-close" aria-label="关闭">
                <X size={16} />
              </button>
            </Dialog.Close>
          </div>

          <div className="nf-sd-body nf-update-body">
            {state.releaseName && state.releaseName !== state.latestVersion && (
              <div className="nf-update-release-name">{state.releaseName}</div>
            )}

            {notesHtml ? (
              <div
                className="nf-update-notes nf-update-md"
                onClick={handleNotesClick}
                dangerouslySetInnerHTML={{ __html: notesHtml }}
              />
            ) : (
              <div className="nf-update-notes">
                包含最新功能优化与稳定性修复，建议更新至最新版本。
              </div>
            )}

            {downloading && (
              <div className="nf-update-progress-wrap" role="status">
                <div className="nf-update-progress-head">
                  <span>正在下载安装包…</span>
                  <span>
                    {pct}%
                    {state.totalBytes ? ` (${formatSize(state.downloadedBytes)} / ${formatSize(state.totalBytes)})` : ''}
                  </span>
                </div>
                <div className="nf-update-progress-bar">
                  <div className="nf-update-progress-fill" style={{ width: `${pct}%` }} />
                </div>
              </div>
            )}

            {staging && !downloading && (
              <div className="nf-update-progress-wrap" role="status">
                <div className="nf-update-progress-head">
                  <span>正在校验签名并准备自动安装…</span>
                </div>
              </div>
            )}

            {(readyToInstall || downloaded) && !downloading && !staging && !state.error && (
              <div className="nf-update-ready-tip">
                {readyTip}
              </div>
            )}

            {state.error && (
              <div className="nf-update-error" role="alert">
                {state.error}
              </div>
            )}
          </div>

          <div className="nf-sd-foot">
            <div className="nf-sd-foot-left">
              <button
                type="button"
                className="nf-btn-soft"
                onClick={() => d.openUpdateRelease?.()}
              >
                <ExternalLink size={13} />
                <span>发布页</span>
              </button>
            </div>
            <div className="nf-sd-foot-right">
              <button
                type="button"
                className="nf-btn-soft"
                onClick={() => onOpenChange(false)}
              >
                稍后
              </button>
              {state.error && !readyToInstall && !isAuto ? (
                <button
                  type="button"
                  className="nf-btn-pill-primary"
                  onClick={() => d.openUpdateRelease?.()}
                >
                  <ExternalLink size={13} />
                  <span>前往发布页下载</span>
                </button>
              ) : state.asset?.url ? (
                <button
                  type="button"
                  className="nf-btn-pill-primary"
                  disabled={downloading || staging}
                  onClick={() => (readyToInstall ? d.installUpdate?.() : d.downloadUpdate?.())}
                >
                  {downloading ? (
                    <>
                      <RefreshCw size={13} className="nf-spin" />
                      <span>下载中 {pct}%</span>
                    </>
                  ) : staging ? (
                    <>
                      <RefreshCw size={13} className="nf-spin" />
                      <span>准备安装…</span>
                    </>
                  ) : readyToInstall ? (
                    <>
                      <RotateCw size={13} />
                      <span>{silentUpgrade ? '重启并安装' : '启动安装向导'}</span>
                    </>
                  ) : downloaded ? (
                    <>
                      <FolderOpen size={13} />
                      <span>{isWin && isZipAsset ? '在文件夹中查看' : '打开安装包'}</span>
                    </>
                  ) : (
                    <>
                      <Download size={13} />
                      <span>
                        {hasPartialResume
                          ? `继续下载${pct > 0 ? ` (${pct}%)` : ''}`
                          : (isAuto ? '下载并更新' : '下载安装包')}
                      </span>
                    </>
                  )}
                </button>
              ) : (
                <button
                  type="button"
                  className="nf-btn-pill-primary"
                  onClick={() => d.openUpdateRelease?.()}
                >
                  <ExternalLink size={13} />
                  <span>前往下载</span>
                </button>
              )}
            </div>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
