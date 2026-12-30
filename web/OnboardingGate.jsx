import React, { useEffect, useState } from 'react'
import { FolderOpen, Trash2, Check, Cloud, UserPlus, RotateCw } from 'lucide-react'
import { desk as d } from './services/desk.js'
import { notifyWorkbench } from './workbench/store.js'
import { noe } from './hearth.js'
import { run, toast, dialog } from './ui.js'
import { BrandMark } from './BrandMark.jsx'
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
 * Local-first Account Sign-In & Default Workspace Auto-Initialization.
 * - Single-step account sign-in/creation automatically readies `~/Documents/Susie` via `noe.ensureDefaultSpace()`.
 * - Only renders a minimal fallback error recovery prompt (`step === 'workspace-error'`) if disk initialization fails.
 */
export function OnboardingGate({ step, account, workspaceError = '', onAccountChange, onWorkspaceMounted }) {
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
    notifyWorkbench()
    onAccountChange?.()
  }

  async function prepareDefaultSpace() {
    const isSmoke = typeof location !== 'undefined' && location.search.includes('smoke=1')
    if (!isSmoke && noe.connected && (noe.spaces?.length || 0) === 0) {
      try {
        const def = await noe.ensureDefaultSpace?.()
        if (def?.id) await noe.selectSpace?.(def.id)
      } catch {
        // Persistent filesystem errors are surfaced by AppShell's minimal fallback prompt
      }
    }
  }

  async function signInLocal(acc) {
    if (busy) return
    setBusy(true); setErr('')
    try {
      await prepareDefaultSpace()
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
      await prepareDefaultSpace()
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

  async function pickWorkspace() {
    if (busy) return
    setBusy(true); setErr('')
    try {
      const mounted = await noe.mountSpace()
      if (mounted) onWorkspaceMounted?.(mounted)
    } catch (error) {
      setErr(error?.message || '未能挂载该文件夹')
    } finally {
      setBusy(false)
    }
  }

  async function retryDefaultSpace() {
    if (busy) return
    setBusy(true); setErr('')
    try {
      const def = await noe.ensureDefaultSpace?.()
      if (def?.id) {
        await noe.selectSpace?.(def.id)
        onWorkspaceMounted?.(def)
      } else {
        setErr('仍无法访问默认作品库目录（文稿/Susie），请检查系统权限或手动选择文件夹')
      }
    } catch (error) {
      setErr(error?.message || '未能初始化默认作品库目录')
    } finally {
      setBusy(false)
    }
  }

  if (step === 'workspace-error') {
    const color = account?.avatarColor || d.prefs?.avatarColor || AVATAR_PALETTE[0]
    const name = account?.displayName || d.prefs?.displayName || '创作者'
    return (
      <div className="nf-onboard-backdrop" role="dialog" aria-modal="true" aria-label="默认作品库初始化失败">
        <div className="nf-onboard-card">
          <div className="nf-onboard-top">
            <div className="nf-onboard-user">
              <span className="nf-onboard-avatar" style={{ background: color }}>{name.slice(0, 1)}</span>
              <div>
                <strong>{name}</strong>
                <small>默认作品库需要磁盘权限</small>
              </div>
            </div>
          </div>

          <div className="nf-onboard-hero compact">
            <h2>无法自动初始化默认作品库</h2>
            <p>Susie 在准备默认目录（文稿/Susie）时遇到磁盘权限或路径错误。你可以重试初始化，或手动指定一个已有文件夹。</p>
          </div>

          {(err || workspaceError) && (
            <div className="nf-onboard-err" role="alert">{err || workspaceError}</div>
          )}

          <div className="nf-onboard-submit-row">
            <button
              type="button"
              className="primary nf-onboard-submit"
              disabled={busy}
              onClick={retryDefaultSpace}
            >
              <RotateCw size={14} />
              <span>{busy ? '正在重试…' : '重试默认目录'}</span>
            </button>
            <button
              type="button"
              className="soft"
              disabled={busy}
              onClick={pickWorkspace}
            >
              <FolderOpen size={14} />
              <span>手动选择文件夹…</span>
            </button>
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className="nf-onboard-backdrop" role="dialog" aria-modal="true" aria-label={`登录 ${d.appInfo?.displayName || 'Susie'}`}>
      <div className="nf-onboard-card">
        <div className="nf-onboard-hero">
          <BrandMark size={44} variant={d.prefs?.icon || 'core'} className="nf-onboard-logo" />
          <h1>欢迎来到 {d.appInfo?.displayName || 'Susie'}</h1>
          <p>本地优先的 AI 写作工作台{d.appInfo?.channel === 'test' ? '（隔离测试版）' : ''}</p>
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
                    进入 {d.appInfo?.brandLabel || 'Susie'}
                  </button>
                </div>
              </form>
            )}
          </div>
        )}

        <div className="nf-onboard-foot">
          <span>数据仅存本地 · 支持多账号切换，登录后自动就绪默认作品库</span>
        </div>
      </div>
    </div>
  )
}
