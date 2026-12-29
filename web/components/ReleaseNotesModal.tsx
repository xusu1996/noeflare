import React, { useEffect, useMemo, useState } from 'react'
import * as Dialog from '@radix-ui/react-dialog'
import { ChevronDown, Flame } from 'lucide-react'
import { desk as d } from '../services/desk.js'
import { notifyWorkbench, useWorkbenchVersion } from '../workbench/store.js'
import { buildChangelogList, normalizeVersionTag } from '../workbench/changelog.js'

export interface ReleaseNotesModalProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  initialVersion?: string
}

/**
 * Clean Cindy-style Release Notes modal (`更新公告`).
 * Backed by the single-source `changelog.ts` registry + live GitHub release notes.
 */
export function ReleaseNotesModal({
  open,
  onOpenChange,
  initialVersion = '',
}: ReleaseNotesModalProps) {
  useWorkbenchVersion()
  const releases = useMemo(() => buildChangelogList(d.updateState), [d.updateState])
  const [selectedVer, setSelectedVer] = useState(() => {
    const target = normalizeVersionTag(initialVersion || d.updateState?.currentVersion)
    const hit = releases.find(r => normalizeVersionTag(r.version) === target)
    return hit ? hit.version : (releases[0]?.version || '')
  })

  useEffect(() => {
    if (!open) return
    const target = normalizeVersionTag(initialVersion || d.updateState?.currentVersion)
    const hit = releases.find(r => normalizeVersionTag(r.version) === target)
    setSelectedVer(hit ? hit.version : (releases[0]?.version || ''))
  }, [open, initialVersion, releases])

  const active = releases.find(r => r.version === selectedVer) || releases[0]
  if (!active) return null

  const handleAcknowledge = () => {
    const curVer = normalizeVersionTag(d.updateState?.currentVersion || d.appInfo?.version || active.version)
    if (curVer) {
      Object.assign(d.prefs, { lastSeenReleaseVersion: curVer })
      d.call('preferences', { ...d.prefs }).catch(() => {})
      notifyWorkbench()
    }
    onOpenChange(false)
  }

  return (
    <Dialog.Root open={open} onOpenChange={next => { if (!next) handleAcknowledge(); else onOpenChange(true) }}>
      <Dialog.Portal>
        <Dialog.Overlay className="nf-radix-backdrop" />
        <Dialog.Content
          className="nf-radix-dialog nf-rn-dialog"
          data-nf-dialog-open="true"
          aria-describedby={undefined}
          onOpenAutoFocus={e => e.preventDefault()}
        >
          <header className="nf-rn-head">
            <div className="nf-rn-head-spacer" />
            <Dialog.Title className="nf-rn-title">更新公告</Dialog.Title>
            <div className="nf-rn-ver-wrap">
              <label className="nf-rn-ver-select">
                <span>v{active.version}</span>
                <ChevronDown size={13} />
                <select
                  aria-label="选择版本查看更新公告"
                  value={active.version}
                  onChange={e => setSelectedVer(e.target.value)}
                >
                  {releases.map(r => (
                    <option key={r.version} value={r.version}>v{r.version}</option>
                  ))}
                </select>
              </label>
            </div>
          </header>

          <div className="nf-rn-body">
            <div className="nf-rn-meta">
              <span className="nf-rn-ver-badge">
                <Flame size={12.5} />
                <span>v{active.version}</span>
              </span>
              <time className="nf-rn-date">{active.date}</time>
            </div>

            {active.summary && (
              <p className="nf-rn-summary">{active.summary}</p>
            )}

            <div className="nf-rn-sections">
              {active.sections.map(sec => (
                <section key={sec.id} className="nf-rn-sec">
                  <h3>
                    <span className="nf-rn-emoji" aria-hidden="true">{sec.emoji}</span>
                    <span>{sec.title}</span>
                  </h3>
                  <p>{sec.body}</p>
                </section>
              ))}
            </div>
          </div>

          <footer className="nf-rn-foot">
            <button type="button" className="nf-rn-ack-btn" onClick={handleAcknowledge}>
              我知道了
            </button>
          </footer>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
