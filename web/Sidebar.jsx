/**
 * Telegram-Style Flat Partner Contact List (`web/Sidebar.jsx`)
 *
 * Replaces the legacy programmer-style "Partner Stage + Session History Tree" with a serene,
 * human-centric IM contact rail: one row per partner (avatar, live pulse, name, relative time,
 * 1-line latest message preview). Clicking any partner opens their forever-continuous stream.
 * Legacy multi-topic & archived sessions remain accessible via right-click context menu so
 * zero historical user data is ever lost.
 */
import React, { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { Plus, Sparkles } from 'lucide-react'
import { noe } from './hearth.js'
import { PartnerAvatar } from './BrandMark.jsx'
import { SecondarySidebarShell } from './components/SecondarySidebarShell.tsx'
import { useWorkbenchVersion } from './workbench/store.js'
import { dialog, openMenu, run, toast } from './ui.js'
import { fmtShortcut } from './platform.js'
import {
  store as noeStore,
  subscribe as subscribeNoe,
  readVersion as readNoeVersion,
  isSessionBusy,
  group as getSessionGroup,
  record as getSessionRecord,
  load as reloadSessionRecord,
} from './noe-store.js'

const useNoeVersion = () => useSyncExternalStore(subscribeNoe, readNoeVersion)

const ENGINE_SHORT_NAMES = {
  'hearth-native': 'Hearth',
  codex: 'Codex',
  antigravity: 'Antigravity',
  'deepseek-harness': 'DeepSeek Harness',
}

function partnerEngineLabel(p) {
  const id = p?.engineId || 'hearth-native'
  return ENGINE_SHORT_NAMES[id] || id
}

function shortRelTime(ms) {
  if (!ms) return ''
  const sec = Math.max(0, Math.floor((Date.now() - ms) / 1000))
  if (sec < 60) return '刚刚'
  const min = Math.floor(sec / 60)
  if (min < 60) return `${min}分`
  const hr = Math.floor(min / 60)
  if (hr < 24) return `${hr}时`
  const day = Math.floor(hr / 24)
  if (day < 30) return `${day}天`
  return `${Math.floor(day / 30)}月`
}

function cleanPreview(raw) {
  return String(raw || '')
    .replace(/\[@q-[0-9a-z]{4,32}\]/gi, '')
    .replace(/[#>*_`~]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

export function Sidebar({
  mode,
  onToggleSidebar,
  onOpenSettings,
  onOpenRoster,
  activePartnerId = 'noe',
  activePartnerSessionId = '',
  onSelectPartner,
  onOpenPartner,
  onSelectPartnerSession,
}) {
  useWorkbenchVersion()
  useNoeVersion()

  const partners = useMemo(() => {
    if (Array.isArray(noe.partners) && noe.partners.length > 0) return noe.partners
    return [{
      id: 'noe',
      spaceId: 'partner:noe',
      name: 'Susie',
      role: '空间协调者 · 创作主理人',
      avatar: 'core',
      isCoordinator: true,
      builtin: true,
      activeSessionId: '',
      lastPreview: '随时聊聊，或派我统筹调研与创作',
      updatedAt: 0,
      turns: 0,
      sessionCount: 0,
    }]
  }, [noe.partners])

  const [query, setQuery] = useState('')

  // Pre-load session list for active partner so previews and topic switching stay instant
  useEffect(() => {
    if (!noe.connected || !activePartnerId) return
    if (!Array.isArray(noe.partnerSessionsByPartner?.[activePartnerId])) {
      noe.listPartnerSessions?.(activePartnerId).catch(() => {})
    }
  }, [noe.connected, activePartnerId])

  const qLower = query.trim().toLowerCase()

  const isPartnerRunning = p => {
    const pSid = p.spaceId || `partner:${p.id}`
    const rows = noe.partnerSessionsByPartner?.[p.id] || []
    if (rows.some(s => isSessionBusy(pSid, s.id))) return true
    if (p.activeSessionId && isSessionBusy(pSid, p.activeSessionId)) return true
    if (noeStore.partnerTasks) {
      for (const task of noeStore.partnerTasks.values()) {
        if (task.partnerId === p.id && task.status === 'running') return true
      }
    }
    return false
  }

  const partnerRows = useMemo(() => {
    const mapped = partners.map(p => {
      const pSid = p.spaceId || `partner:${p.id}`
      const sessions = (noe.partnerSessionsByPartner?.[p.id] || noe.sessionsBySpace?.[pSid] || [])
        .filter(s => s && !s.archived && s.kind !== 'task_run')
        .sort((a, b) => (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0))
      const primarySession = sessions.find(s => s.id === p.activeSessionId) || sessions[0] || null
      const latestPreview = cleanPreview(
        primarySession?.preview || p.lastPreview || ''
      )
      const latestTs = Number(primarySession?.updatedAt || p.updatedAt || 0)
      const running = isPartnerRunning(p)
      return {
        partner: p,
        spaceId: pSid,
        sessions,
        primarySessionId: primarySession?.id || p.activeSessionId || '',
        latestPreview,
        latestTs,
        running,
      }
    })
    if (!qLower) return mapped
    return mapped.filter(row => {
      const p = row.partner
      return (
        String(p.name || '').toLowerCase().includes(qLower) ||
        String(p.role || '').toLowerCase().includes(qLower) ||
        row.latestPreview.toLowerCase().includes(qLower) ||
        partnerEngineLabel(p).toLowerCase().includes(qLower)
      )
    })
  }, [partners, noe.partnerSessionsByPartner, noe.sessionsBySpace, noeStore.partnerTasks, qLower])

  const openPartnerContact = row => {
    const p = row.partner
    onSelectPartner?.(p.id)
    if (row.primarySessionId && p.id !== activePartnerId) {
      onSelectPartnerSession?.(p.id, row.primarySessionId)
    } else if (onOpenPartner) {
      onOpenPartner(p.id)
    }
    requestAnimationFrame(() => {
      window.dispatchEvent(new CustomEvent('focus-composer', { detail: { pulse: false } }))
    })
  }

  const insertTopicBreakForPartner = row => {
    run(async () => {
      const sid = (row.partner.id === activePartnerId && activePartnerSessionId)
        ? activePartnerSessionId
        : row.primarySessionId
      if (!sid) {
        toast('当前对话还是全新空白，可直接发送消息')
        return
      }
      const res = await noe.request('session.topicBreak', {
        spaceId: row.spaceId,
        sessionId: sid,
      })
      const grp = getSessionGroup(row.spaceId, null)
      const rec = getSessionRecord(grp, sid)
      await reloadSessionRecord(rec)
      if (res?.added) {
        toast(`已为 ${row.partner.name} 新起话头，开启清爽上下文`)
      } else {
        toast('已在最新分段处，可以直接开启新话题')
      }
      openPartnerContact(row)
    })
  }

  const openContactMenu = (e, row) => {
    e.preventDefault()
    e.stopPropagation()
    const p = row.partner
    const extraSessions = row.sessions.slice(0, 6)
    const items = [
      {
        label: '新起话头（清爽分段）',
        icon: 'sparkles',
        onClick: () => insertTopicBreakForPartner(row),
      },
      {
        label: '编辑伙伴设定与工具权限…',
        icon: 'sliders',
        onClick: () => (onOpenRoster ? onOpenRoster() : onOpenSettings?.('partners')),
      },
    ]

    if (extraSessions.length > 1) {
      items.push(null, '切换历史话题记录')
      for (const s of extraSessions) {
        const isCur = p.id === activePartnerId && (activePartnerSessionId || row.primarySessionId) === s.id
        items.push({
          label: (isCur ? '✓ ' : '') + (s.title || '历史对话'),
          detail: shortRelTime(s.updatedAt || s.createdAt),
          onClick: () => onSelectPartnerSession?.(p.id, s.id),
        })
      }
    }

    if (row.primarySessionId && !row.running) {
      items.push(null, {
        label: '归档当前对话并开启空白流',
        icon: 'archive',
        onClick: () => {
          run(async () => {
            const ok = await dialog(
              `归档与 ${p.name} 的当前对话流？`,
              '归档后原记录仍会保留在本地归档区，同时为你开启一条全新的空白对话流。',
              '归档并重开'
            )
            if (!ok) return
            await noe.request('session.archive', { spaceId: row.spaceId, sessionId: row.primarySessionId })
            const created = await noe.newPartnerTopic?.(p.id)
            await Promise.all([
              noe.listPartnerSessions?.(p.id).catch(() => {}),
              noe.refreshPartners?.().catch(() => {}),
            ])
            const nextId = created?.session?.id || created?.activeSessionId || ''
            if (nextId) onSelectPartnerSession?.(p.id, nextId)
            toast(`已归档旧记录，与 ${p.name} 开启全新对话`)
          })
        },
      })
    }

    openMenu(e.currentTarget, items, true)
  }

  return (
    <SecondarySidebarShell
      title="对话"
      offline={!noe.connected}
      primaryAction={{
        icon: Plus,
        title: '新建或管理伙伴',
        ariaLabel: '新建或管理伙伴',
        onClick: () => (onOpenRoster ? onOpenRoster() : onOpenSettings?.('partners')),
      }}
      onToggleCollapse={onToggleSidebar}
      collapseTitle={`收起对话栏 (${fmtShortcut('⌘\\')})`}
      search={{
        id: 'nf-side-search',
        value: query,
        onChange: setQuery,
        placeholder: '搜索伙伴…',
      }}
    >
      <div className="nf-side-scroll nf-tg-contact-list" role="listbox" aria-label="伙伴通讯录">
        {partnerRows.length === 0 ? (
          <div className="nf-tg-empty">
            <Sparkles size={15} />
            <span>未找到匹配的伙伴</span>
          </div>
        ) : (
          partnerRows.map(row => {
            const p = row.partner
            const isSel = mode === 'partner' && p.id === activePartnerId
            const timeText = shortRelTime(row.latestTs)
            const subText = row.running
              ? '正在思考与执行任务…'
              : (row.latestPreview || p.role || `${partnerEngineLabel(p)} 伙伴`)
            return (
              <button
                key={p.id}
                type="button"
                role="option"
                aria-selected={isSel}
                className={'nf-tg-contact-row' + (isSel ? ' active' : '') + (row.running ? ' is-running' : '')}
                onClick={() => openPartnerContact(row)}
                onContextMenu={e => openContactMenu(e, row)}
              >
                <span className="nf-tg-avatar-wrap">
                  <PartnerAvatar avatar={p.avatar || 'core'} name={p.name} size={40} interactive={false} />
                  {row.running && <i className="nf-tg-live-dot" aria-label="正在执行" />}
                </span>
                <span className="nf-tg-body">
                  <span className="nf-tg-top">
                    <span className="nf-tg-name-group">
                      <span className="nf-tg-name">{p.name}</span>
                      {p.isCoordinator && <span className="nf-tg-tag">主理人</span>}
                    </span>
                    {timeText && <time className="nf-tg-time">{timeText}</time>}
                  </span>
                  <span className={'nf-tg-preview' + (row.running ? ' is-live' : '')}>
                    {subText}
                  </span>
                </span>
              </button>
            )
          })
        )}
      </div>
    </SecondarySidebarShell>
  )
}
