import React, { useState } from 'react'
import { ChevronDown, ChevronRight, Download, RefreshCw } from 'lucide-react'
import { desk as d } from './services/desk.js'
import { isWin, fmtShortcut } from './platform.js'
import { SegmentedControl } from './Primitives.jsx'
import { MotionCollapse } from './motion.js'
import { getActiveAccount } from './OnboardingGate.jsx'
import { SplashGallery } from './SplashGallery.jsx'
import { UpdateModal } from './components/UpdateModal.tsx'
import { useWorkbenchVersion } from './workbench/store.js'
import { toast } from './ui.js'

export function SettingsGeneralTab({
  displayName, setDisplayName,
  bio, setBio,
  stepDisplay, setStepDisplay,
  stepCollapse, setStepCollapse,
  captureInfo,
  updatePref, patchKernel, onClose,
}) {
  useWorkbenchVersion()
  const activeAcc = getActiveAccount(d.prefs)
  const [checkingUpdate, setCheckingUpdate] = useState(false)
  const [updateModalOpen, setUpdateModalOpen] = useState(false)
  const appInfo = d.appInfo || { displayName: 'NoefLare', version: '' }
  const updateState = d.updateState
  const hasNewUpdate = updateState?.status === 'available' && !!updateState?.latestVersion

  const handleCheckUpdate = async () => {
    setCheckingUpdate(true)
    try {
      const st = await d.checkUpdate?.(true)
      if (st?.status === 'available') {
        setUpdateModalOpen(true)
      } else if (st?.status === 'up-to-date') {
        toast(`当前已是最新版本 v${st.currentVersion}`)
      } else if (st?.error) {
        toast(st.error)
      }
    } catch (e) {
      toast(e?.message || '检查更新失败')
    } finally {
      setCheckingUpdate(false)
    }
  }

  return (
    <>
      <h2 className="nf-sec-title">通用</h2>

      {activeAcc && (
        <div className="nf-card">
          <div className="nf-card-row">
            <div className="nf-acc-settings-info">
              <span className="nf-onboard-avatar sm" style={{ background: activeAcc.avatarColor || '#c84b31' }}>
                {activeAcc.displayName.slice(0, 1)}
              </span>
              <div className="nf-card-meta">
                <span className="nf-label">{activeAcc.displayName}</span>
                <span className="nf-desc">{activeAcc.handle || '本地创作者账号 · 数据仅存本机'}</span>
              </div>
            </div>
            <button
              type="button"
              className="nf-btn-soft"
              onClick={() => {
                updatePref({ activeAccountId: null })
                onClose?.()
              }}
            >
              切换账号
            </button>
          </div>
        </div>
      )}

      <div className="nf-card">
        <div className="nf-card-row">
          <div className="nf-card-meta">
            <span className="nf-label">显示名称</span>
            <span className="nf-desc">显示在左下角与首页问候语中，数据纯本地存储</span>
          </div>
          <input
            type="text"
            className="nf-input-sm"
            value={displayName}
            maxLength={24}
            onChange={e => setDisplayName(e.target.value)}
            onBlur={() => {
              const nextName = displayName.trim() || '本地用户'
              const accounts = Array.isArray(d.prefs.accounts) ? d.prefs.accounts : []
              const activeId = d.prefs.activeAccountId
              const nextAccounts = activeId
                ? accounts.map(a => a.id === activeId ? { ...a, displayName: nextName } : a)
                : accounts
              updatePref({ displayName: nextName, accounts: nextAccounts })
            }}
          />
        </div>
        <div className="nf-card-row col">
          <span className="nf-label">个人简介</span>
          <textarea
            rows={2}
            maxLength={80}
            value={bio}
            placeholder="简单记录你的创作方向…"
            onChange={e => setBio(e.target.value)}
            onBlur={() => { d.db.bio = bio; d.dirty() }}
          />
        </div>
      </div>

      <h3 className="nf-group-label">会话展示</h3>
      <div className="nf-card">
        <div className="nf-card-row">
          <div className="nf-card-meta">
            <span className="nf-label">工作步骤展示</span>
            <span className="nf-desc">控制对话中工具调用与思考过程显示多少细节，默认极简</span>
          </div>
          <SegmentedControl
            ariaLabel="工作步骤展示"
            value={stepDisplay}
            onChange={k => { setStepDisplay(k); patchKernel({ stepDisplay: k }) }}
            options={[['compact', '极简'], ['standard', '标准'], ['detailed', '详细']]}
          />
        </div>
        <div className="nf-card-row">
          <div className="nf-card-meta">
            <span className="nf-label">工作步骤收起时机</span>
            <span className="nf-desc">回答结束后自动折叠过程，对话界面更清爽</span>
          </div>
          <SegmentedControl
            ariaLabel="工作步骤收起时机"
            value={stepCollapse}
            onChange={k => { setStepCollapse(k); patchKernel({ stepCollapse: k }) }}
            options={[['after_done', '回答结束后'], ['always_collapse', '始终收起'], ['always_expand', '始终展开']]}
          />
        </div>
      </div>

      <h3 className="nf-group-label">全局快捷键与系统权限</h3>
      <div className="nf-card">
        <div className="nf-card-row">
          <div className="nf-card-meta">
            <span className="nf-label">全局快捷键</span>
            <span className="nf-desc">在任意应用中快速呼出语料捕捉或搜索语料库</span>
          </div>
          <span className="nf-shortcut-pill">
            {fmtShortcut('⌥⇧S')} 捕捉 · {fmtShortcut('⌥⇧L')} 搜索
          </span>
        </div>
        <div className="nf-card-row">
          <div className="nf-card-meta">
            <span className="nf-label">{isWin ? 'Windows 原生 OCR 引擎' : '屏幕录制权限'}</span>
            <span className="nf-desc">
              {isWin
                ? (captureInfo?.granted
                    ? `已就绪 · WinRT OCR (${captureInfo.language || '系统语言'})，可随时使用 ${fmtShortcut('⌥⇧S')} 全屏连摘`
                    : '未检测到中文 OCR 语言包。请在「系统设置 → 时间和语言 → 语言和区域」添加简体中文语言功能。')
                : (captureInfo?.granted
                    ? `已授权，可随时使用 ${fmtShortcut('⌥⇧S')} 进行全屏原生 OCR 捕捉`
                    : '未授权。授权后即可在任意应用快速连摘金句')}
            </span>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span className={'nf-status-dot' + (captureInfo?.granted ? ' ok' : '')}>
              {captureInfo?.granted ? '已就绪' : '待授权'}
            </span>
            <button className="nf-btn-soft" type="button" onClick={() => d.call('captureSettings')}>
              {isWin ? '打开语言设置' : (captureInfo?.granted ? '查看系统设置' : '前往授权')}
            </button>
          </div>
        </div>
      </div>

      <h3 className="nf-group-label">软件版本与更新</h3>
      <div className="nf-card">
        <div className="nf-card-row">
          <div className="nf-card-meta">
            <span className="nf-label">
              {appInfo.displayName || 'NoefLare'} {appInfo.version ? `v${appInfo.version}` : ''}
            </span>
            <span className="nf-desc">
              {hasNewUpdate
                ? `发现新版本 v${updateState.latestVersion}，点击即可下载安装`
                : updateState?.status === 'error' && updateState?.error
                  ? updateState.error
                  : updateState?.checkedAt
                    ? '当前已是最新版本（启动时自动静默检查更新）'
                    : '启动时自动静默检查 GitHub Releases 新版本'}
            </span>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            {hasNewUpdate ? (
              <button
                type="button"
                className="nf-btn-pill-primary"
                onClick={() => setUpdateModalOpen(true)}
              >
                <Download size={13} />
                <span>更新到 v{updateState.latestVersion}</span>
              </button>
            ) : (
              <button
                type="button"
                className="nf-btn-soft"
                disabled={checkingUpdate || updateState?.status === 'checking'}
                onClick={handleCheckUpdate}
              >
                <RefreshCw size={13} className={(checkingUpdate || updateState?.status === 'checking') ? 'nf-spin' : ''} />
                <span>{checkingUpdate ? '检查中…' : '检查更新'}</span>
              </button>
            )}
          </div>
        </div>
      </div>

      <UpdateModal
        open={updateModalOpen}
        onOpenChange={setUpdateModalOpen}
        state={updateState}
      />
    </>
  )
}

export function SettingsAppearanceTab({
  theme, updateTheme,
  iconStyle, setIconStyle,
  splashEye, setSplashEye,
  splashTheme, setSplashTheme,
  serif, fontSize, lineHeight, updateTypography,
  updatePref,
}) {
  const [splashOpen, setSplashOpen] = useState(false)

  const eyeLabel = splashEye === 'wake' ? '唤醒睁眼' : '禅意闭目'
  const spThemeLabel = splashTheme === 'dark' ? '墨夜深色' : splashTheme === 'light' ? '宣纸浅色' : '跟随外观'

  return (
    <>
      <h2 className="nf-sec-title">外观</h2>

      <div className="nf-card">
        <div className="nf-card-row">
          <div className="nf-card-meta">
            <span className="nf-label">主题</span>
            <span className="nf-desc">宣纸浅色适合白天写作，墨夜深色适合夜间阅读</span>
          </div>
          <SegmentedControl
            ariaLabel="主题切换"
            value={theme}
            onChange={updateTheme}
            options={[['ink', '宣纸浅色'], ['night', '墨夜深色']]}
          />
        </div>
        <div className="nf-card-row">
          <div className="nf-card-meta">
            <span className="nf-label">图标形态</span>
            <span className="nf-desc">平时保持闭眼待机，悬停或捕捉成功时睁眼互动</span>
          </div>
          <SegmentedControl
            ariaLabel="图标形态"
            value={iconStyle}
            onChange={v => { setIconStyle(v); updatePref({ icon: v }) }}
            options={[['core', '焰心'], ['match', '火柴']]}
          />
        </div>
      </div>

      <h3 className="nf-group-label">默认正文排版</h3>
      <div className="nf-card">
        <div className="nf-card-row">
          <div className="nf-card-meta">
            <span className="nf-label">正文字体</span>
            <span className="nf-desc">新建与阅读文稿时采用的默认字形</span>
          </div>
          <SegmentedControl
            ariaLabel="正文字体"
            value={serif ? 'serif' : 'sans'}
            onChange={v => updateTypography({ serif: v === 'serif' })}
            options={[['serif', '宋体'], ['sans', '无衬线']]}
          />
        </div>
        <div className="nf-card-row">
          <div className="nf-card-meta">
            <span className="nf-label">字号</span>
            <span className="nf-desc">{fontSize} px</span>
          </div>
          <input type="range" min={15} max={22} step={1} value={fontSize} onChange={e => updateTypography({ size: Number(e.target.value) })} />
        </div>
        <div className="nf-card-row">
          <div className="nf-card-meta">
            <span className="nf-label">行高</span>
            <span className="nf-desc">{lineHeight} 倍</span>
          </div>
          <input type="range" min={1.6} max={2.3} step={0.05} value={lineHeight} onChange={e => updateTypography({ lineHeight: Number(e.target.value) })} />
        </div>
      </div>

      <h3 className="nf-group-label">启动画面</h3>
      <div className="nf-card nf-collapse-card">
        <button
          type="button"
          className="nf-card-row clickable nf-collapse-trigger"
          aria-expanded={splashOpen}
          onClick={() => setSplashOpen(v => !v)}
        >
          <div className="nf-card-meta">
            <span className="nf-label">静谧燃焰 · 启动画面样式</span>
            <span className="nf-desc">当前：{eyeLabel} · {spThemeLabel}</span>
          </div>
          <span className="nf-collapse-meta">
            <span>{splashOpen ? '收起' : '自定义'}</span>
            {splashOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
          </span>
        </button>
        <MotionCollapse open={splashOpen} className="nf-collapse-body">
          <SplashGallery
            eye={splashEye}
            theme={splashTheme}
            onChange={({ eye, theme: spTheme }) => {
              setSplashEye(eye)
              setSplashTheme(spTheme)
              updatePref({ splashEye: eye, splashTheme: spTheme })
            }}
          />
        </MotionCollapse>
      </div>
    </>
  )
}
