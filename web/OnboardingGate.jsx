import React, { useEffect, useState } from 'react'
import { FolderOpen, LogOut, Trash2, Check, Cloud, UserPlus } from 'lucide-react'
import { desk as d } from './main.js'
import { noe } from './hearth.js'
import { run, toast, dialog } from './ui.js'
import { BrandMark } from './BrandMark.jsx'
import { fileManagerName, fileManagerShort } from './platform.js'
import { SegmentedControl } from './Primitives.jsx'

export const AVATAR_PALETTE = [
  '#c84b31',
  '#d97706',
  '#2d7a5e',
  '#3b6ea5',
  '#4b4844'
]

export function getActiveAccount(prefs = d.prefs) {
  const accounts = Array.isArray(prefs?.accounts) ? prefs.accounts : []
  const activeId = prefs?.activeAccountId
  if (!activeId) return null
  return accounts.find(a => a.id === activeId) || null
}

/**
 * Local-first Account Sign-In & Guided Workspace Picker (Cindy / DeepSeek Harness inspired).
 * - Step 1: Create or choose a local creator account (extensible to cloud sync later).
 * - Step 2: Mandatory user-chosen workspace folder on disk (no silent hidden auto-creation).
 */
export function OnboardingGate({ step, account, onAccountChange, onWorkspaceMounted }) {
  const [authMode, setAuthMode] = useState('local') // 'local' | 'cloud'
  const [accounts, setAccounts] = useState(() => (Array.isArray(d.prefs?.accounts) ? d.prefs.accounts : []))
  const [showCreateForm, setShowCreateForm] = useState(() => !(Array.isArray(d.prefs?.accounts) && d.prefs.accounts.length > 0))
  const [displayName, setDisplayName] = useState('')
  const [handle, setHandle] = useState('')
  const [avatarColor, setAvatarColor] = useState(AVATAR_PALETTE[0])
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')

  useEffect(() => {
    const list = Array.isArray(d.prefs?.accounts) ? d.prefs.accounts : []
    setAccounts(list)
    if (!list.length) setShowCreateForm(true)
  }, [step])

  async function persistPrefs(patch) {
    Object.assign(d.prefs, patch)
    await d.call('preferences', { ...d.prefs })
    window.dispatchEvent(new Event('workspace'))
    onAccountChange?.()
  }

  async function signInLocal(acc) {
    if (busy) return
    setBusy(true); setErr('')
    try {
      await persistPrefs({
        activeAccountId: acc.id,
        displayName: acc.displayName,
        avatarColor: acc.avatarColor || AVATAR_PALETTE[0]
      })
    } catch (e) {
      setErr(e?.message || '登录失败')
    } finally {
      setBusy(false)
    }
  }

  async function createLocalAccount(e) {
    e?.preventDefault()
    const cleanName = displayName.trim()
    if (!cleanName) {
      setErr('请输入创作者名称')
      return
    }
    if (busy) return
    setBusy(true); setErr('')
    try {
      const acc = {
        id: 'acc-' + (crypto.randomUUID?.() || Math.random().toString(36).slice(2, 10)),
        displayName: cleanName.slice(0, 24),
        handle: handle.trim().slice(0, 48),
        avatarColor,
        mode: 'local',
        createdAt: Date.now()
      }
      const nextAccounts = [...accounts, acc]
      setAccounts(nextAccounts)
      await persistPrefs({
        accounts: nextAccounts,
        activeAccountId: acc.id,
        displayName: acc.displayName,
        avatarColor: acc.avatarColor
      })
      setDisplayName('')
      setHandle('')
    } catch (error) {
      setErr(error?.message || '创建账号失败')
    } finally {
      setBusy(false)
    }
  }

  async function removeLocalAccount(acc) {
    const ok = await dialog('移除本地账号？', `将从本机账号列表中移除「${acc.displayName}」，不会删除任何本地文件夹或文章。`, '移除')
    if (!ok) return
    const nextAccounts = accounts.filter(a => a.id !== acc.id)
    setAccounts(nextAccounts)
    await persistPrefs({
      accounts: nextAccounts,
      ...(d.prefs.activeAccountId === acc.id ? { activeAccountId: null } : {})
    })
    if (!nextAccounts.length) setShowCreateForm(true)
    toast('已移除账号')
  }

  async function switchAccount() {
    await persistPrefs({ activeAccountId: null })
  }

  async function pickWorkspace(create) {
    if (busy) return
    setBusy(true); setErr('')
    try {
      const mounted = await noe.mountSpace(create)
      if (mounted) onWorkspaceMounted?.(mounted)
    } catch (error) {
      setErr(error?.message || '未能挂载该文件夹')
    } finally {
      setBusy(false)
    }
  }

  if (step === 'workspace') {
    const color = account?.avatarColor || d.prefs?.avatarColor || AVATAR_PALETTE[0]
    const name = account?.displayName || d.prefs?.displayName || '创作者'
    return (
      <div className="nf-onboard-backdrop" role="dialog" aria-modal="true" aria-label="选择创作工作空间">
        <div className="nf-onboard-card">
          <div className="nf-onboard-top">
            <div className="nf-onboard-user">
              <span className="nf-onboard-avatar" style={{ background: color }}>{name.slice(0, 1)}</span>
              <div>
                <strong>你好，{name}</strong>
                <small>第 2 步 · 选择工作区文件夹</small>
              </div>
            </div>
            <button type="button" className="nf-onboard-link" onClick={() => run(switchAccount)}>
              <LogOut size={13} />
              <span>切换账号</span>
            </button>
          </div>

          <div className="nf-onboard-hero compact">
            <h2>选择一个本地工作区</h2>
            <p>你的文章与资料将直接保存在你选择的真实文件夹中，随时可用 {fileManagerName} 或其他编辑器打开，不再隐式写入应用缓存目录。</p>
          </div>

          {err && <div className="nf-onboard-err" role="alert">{err}</div>}

          <div className="nf-onboard-choices">
            <button
              type="button"
              className="nf-onboard-choice"
              disabled={busy}
              onClick={() => pickWorkspace(false)}
            >
              <span className="nf-onboard-choice-ico accent"><FolderOpen size={20} /></span>
              <span className="nf-onboard-choice-meta">
                <strong>选择或新建工作区文件夹…</strong>
                <small>在系统{fileManagerShort}中直接选取已有目录，或新建文件夹一步创建</small>
              </span>
            </button>
          </div>

          <div className="nf-onboard-foot">
            <span>{busy ? '正在等待文件夹选择…' : '数据仅存本地 · 随时可在侧边栏新增或切换多个工作区'}</span>
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className="nf-onboard-backdrop" role="dialog" aria-modal="true" aria-label="登录 NoefLare">
      <div className="nf-onboard-card">
        <div className="nf-onboard-hero">
          <BrandMark size={44} variant={d.prefs?.icon || 'core'} className="nf-onboard-logo" />
          <h1>欢迎来到 NoefLare</h1>
          <p>思维燃烧 · 本地优先的 AI 写作工作台</p>
        </div>

        <div className="nf-onboard-seg">
          <SegmentedControl
            ariaLabel="账号模式"
            value={authMode}
            onChange={v => { setAuthMode(v); setErr('') }}
            options={[['local', '本地账号'], ['cloud', '云端账号（即将开放）']]}
          />
        </div>

        {authMode === 'cloud' ? (
          <div className="nf-onboard-cloud">
            <Cloud size={26} />
            <strong>云端同步与多设备协作即将开放</strong>
            <p>目前你可以先用本地账号开始写作，所有文稿、语料与模型密钥均安全加密保存在你的电脑上；后续上线云端账号后可一键迁移。</p>
            <button type="button" className="primary" onClick={() => setAuthMode('local')}>
              返回本地账号
            </button>
          </div>
        ) : (
          <div className="nf-onboard-body">
            {accounts.length > 0 && !showCreateForm && (
              <>
                <div className="nf-onboard-accounts">
                  {accounts.map(acc => (
                    <div key={acc.id} className="nf-acc-row">
                      <button type="button" className="nf-acc-pick" disabled={busy} onClick={() => signInLocal(acc)}>
                        <span className="nf-onboard-avatar" style={{ background: acc.avatarColor || AVATAR_PALETTE[0] }}>
                          {acc.displayName.slice(0, 1)}
                        </span>
                        <span className="nf-acc-meta">
                          <strong>{acc.displayName}</strong>
                          <small>{acc.handle || '本地创作者账号'}</small>
                        </span>
                        <span className="nf-acc-enter">进入</span>
                      </button>
                      <button
                        type="button"
                        className="nf-acc-del"
                        title="移除账号"
                        aria-label={`移除 ${acc.displayName}`}
                        onClick={() => run(() => removeLocalAccount(acc))}
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  ))}
                </div>
                <button type="button" className="nf-onboard-add-acc" onClick={() => { setShowCreateForm(true); setErr('') }}>
                  <UserPlus size={14} />
                  <span>创建新账号</span>
                </button>
              </>
            )}

            {showCreateForm && (
              <form className="nf-onboard-form" onSubmit={createLocalAccount}>
                <label className="nf-onboard-field">
                  <span>创作者名称</span>
                  <input
                    type="text"
                    autoFocus
                    maxLength={24}
                    placeholder="例如：徐宿"
                    value={displayName}
                    onChange={e => { setDisplayName(e.target.value); setErr('') }}
                  />
                </label>

                <label className="nf-onboard-field">
                  <span>邮箱或标识（可选）</span>
                  <input
                    type="text"
                    maxLength={48}
                    placeholder="例如：hello@example.com"
                    value={handle}
                    onChange={e => setHandle(e.target.value)}
                  />
                </label>

                <div className="nf-onboard-field">
                  <span>头像颜色</span>
                  <div className="nf-onboard-swatches" role="radiogroup" aria-label="选择头像颜色">
                    {AVATAR_PALETTE.map(hex => (
                      <button
                        key={hex}
                        type="button"
                        role="radio"
                        aria-checked={avatarColor === hex}
                        className={'nf-swatch' + (avatarColor === hex ? ' on' : '')}
                        style={{ background: hex }}
                        onClick={() => setAvatarColor(hex)}
                      >
                        {avatarColor === hex && <Check size={12} />}
                      </button>
                    ))}
                  </div>
                </div>

                {err && <div className="nf-onboard-err" role="alert">{err}</div>}

                <div className="nf-onboard-submit-row">
                  {accounts.length > 0 && (
                    <button type="button" className="soft" onClick={() => { setShowCreateForm(false); setErr('') }}>
                      返回账号列表
                    </button>
                  )}
                  <button type="submit" className="primary nf-onboard-submit" disabled={busy || !displayName.trim()}>
                    进入 NoefLare
                  </button>
                </div>
              </form>
            )}
          </div>
        )}

        <div className="nf-onboard-foot">
          <span>支持多账号切换 · 下一步将由你亲手选择工作区文件夹</span>
        </div>
      </div>
    </div>
  )
}
