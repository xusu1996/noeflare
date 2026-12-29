import React from 'react'
import { createPortal } from 'react-dom'
import { desk as d } from '../services/desk.js'
import { BrandMark } from '../BrandMark.jsx'
import { useWorkbenchVersion } from '../workbench/store.js'

/**
 * Global Full-Screen Installing Overlay (`正在安装新版本…`, Mira Screenshot 1 style).
 * Purely reactive to `d.updateState.staging` (zero duplicated state machine):
 * appears automatically when Squirrel.Mac / NSIS is verifying & staging a silent upgrade
 * right before restarting the app, reassuring the user that drafts & sessions are preserved.
 */
export function UpdateInstallingOverlay() {
  useWorkbenchVersion()
  const st = d.updateState
  if (!st || !st.staging) return null

  const curVer = String(st.currentVersion || '').replace(/^v/i, '')
  const nextVer = String(st.latestVersion || '').replace(/^v/i, '')
  const pct = Math.max(0, Math.min(100, Math.round(Number(st.progress) || 0)))
  const hasPct = pct > 0 && pct < 100

  return createPortal(
    <div className="nf-update-splash" role="status" aria-live="polite" aria-label="正在安装新版本">
      <div className="nf-update-splash-inner">
        <div className="nf-update-splash-logo">
          <BrandMark size={38} variant="core" interactive={false} title="Susie" onClick={undefined} />
        </div>
        <h2 className="nf-update-splash-title">正在安装新版本…</h2>
        {(curVer || nextVer) && (
          <div className="nf-update-splash-ver">
            {curVer ? `v${curVer}` : ''}
            {curVer && nextVer ? ' → ' : ''}
            {nextVer ? `v${nextVer}` : ''}
          </div>
        )}
        <div className="nf-update-splash-track" aria-hidden="true">
          <div
            className={'nf-update-splash-fill' + (hasPct ? '' : ' is-indeterminate')}
            style={hasPct ? { width: `${pct}%` } : undefined}
          />
        </div>
        {hasPct && <div className="nf-update-splash-pct">{pct}%</div>}
        <p className="nf-update-splash-tip">草稿与会话已安全保存，重启后自动恢复</p>
      </div>
    </div>,
    document.body
  )
}
