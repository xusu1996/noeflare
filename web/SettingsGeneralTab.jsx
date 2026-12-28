import React from 'react'
import { desk as d } from './services/desk.js'
import { SegmentedControl } from './Primitives.jsx'
import { getActiveAccount } from './OnboardingGate.jsx'
import { SplashGallery } from './SplashGallery.jsx'

export function SettingsGeneralTab({
  displayName, setDisplayName,
  bio, setBio,
  theme, updateTheme,
  iconStyle, setIconStyle,
  splashEye, setSplashEye,
  splashTheme, setSplashTheme,
  stepDisplay, setStepDisplay,
  stepCollapse, setStepCollapse,
  serif, fontSize, lineHeight, updateTypography,
  updatePref, patchKernel, onClose,
}) {
  const activeAcc = getActiveAccount(d.prefs)

  return (
    <>
      <h2 className="nf-sec-title">通用与外观</h2>
      {activeAcc && (
        <div className="nf-card" style={{ marginBottom: 14 }}>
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
              className="soft"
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

      <h3 className="nf-group-label">外观</h3>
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

      <h3 className="nf-group-label">启动画面</h3>
      <SplashGallery
        eye={splashEye}
        theme={splashTheme}
        onChange={({ eye, theme: spTheme }) => {
          setSplashEye(eye)
          setSplashTheme(spTheme)
          updatePref({ splashEye: eye, splashTheme: spTheme })
        }}
      />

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

      <h3 className="nf-group-label">正文排版</h3>
      <div className="nf-card">
        <div className="nf-card-row">
          <div className="nf-card-meta">
            <span className="nf-label">正文字体</span>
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
    </>
  )
}
