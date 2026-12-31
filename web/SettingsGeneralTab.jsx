import React, { useState } from 'react'
import { ChevronDown, ChevronRight } from 'lucide-react'
import { desk as d } from './services/desk.js'
import { isWin, fmtShortcut } from './platform.js'
import { SegmentedControl } from './Primitives.jsx'
import { MotionCollapse } from './motion.js'
import { getActiveAccount } from './OnboardingGate.jsx'
import { SplashGallery } from './SplashGallery.jsx'
import { getSplashPlugin } from './splash-themes.js'
import { Toggle } from './SettingsExtensions.jsx'
import { SEASON_META, resolveActiveSeason } from './components/SeasonalAccent.tsx'
import { ThemePreviewThumb, WeTypeVisualRadioGroup } from './components/CapabilityIllustrations.tsx'
import { useWorkbenchVersion } from './workbench/store.js'

const THEME_VISUAL_OPTS = [
  { value: 'auto', label: '跟随系统', renderPreview: () => <ThemePreviewThumb mode="auto" /> },
  { value: 'ink', label: '宣纸浅色', renderPreview: () => <ThemePreviewThumb mode="ink" /> },
  { value: 'night', label: '墨夜深色', renderPreview: () => <ThemePreviewThumb mode="night" /> },
]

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

  return (
    <>
      <h2 className="nf-sec-title">常规</h2>
      <p className="nf-sec-intro">配置你的创作者身份、对话展示偏好与系统快捷键权限。</p>

      {activeAcc && (
        <div className="nf-card">
          <div className="nf-card-row">
            <div className="nf-acc-settings-info">
              <span className="nf-onboard-avatar sm" style={{ background: activeAcc.avatarColor || '#c84b31' }}>
                {String(activeAcc.displayName || activeAcc.name || '用').slice(0, 1)}
              </span>
              <div className="nf-card-meta">
                <span className="nf-label">{activeAcc.displayName || activeAcc.name || '本地用户'}</span>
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
            <span className="nf-desc">在任意应用中快速呼出屏幕捕捉或检索记忆流</span>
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
    </>
  )
}

export function SettingsAppearanceTab({
  theme, updateTheme,
  splashPlugin, setSplashPlugin,
  splashEye, setSplashEye,
  splashTheme, setSplashTheme,
  serif, fontSize, lineHeight, updateTypography,
  updatePref,
}) {
  const [splashOpen, setSplashOpen] = useState(false)
  const seasonalEnabled = d.prefs?.seasonalAccent !== false
  const seasonalTheme = d.prefs?.seasonalTheme || 'auto'
  const currentSeasonMeta = SEASON_META[resolveActiveSeason(seasonalTheme)]

  const activeSplash = getSplashPlugin(splashPlugin)
  const splashName = activeSplash?.name || 'Susie · 入座'

  return (
    <>
      <h2 className="nf-sec-title">外观</h2>

      <div className="nf-card">
        <div className="nf-card-row col">
          <div className="nf-card-meta">
            <span className="nf-label">外观主题</span>
            <span className="nf-desc">跟随系统自动切换昼夜，也可固定为宣纸浅色或墨夜深色</span>
          </div>
          <div style={{ marginTop: 4 }}>
            <WeTypeVisualRadioGroup
              ariaLabel="主题切换"
              columns={3}
              value={theme}
              options={THEME_VISUAL_OPTS}
              onChange={updateTheme}
            />
          </div>
        </div>
        <div className="nf-card-row">
          <div className="nf-card-meta">
            <span className="nf-label">季节性点缀</span>
            <span className="nf-desc">当前：{currentSeasonMeta.label} · {currentSeasonMeta.desc}</span>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            {seasonalEnabled && (
              <select
                className="nf-pill-select"
                aria-label="季节氛围风格"
                value={seasonalTheme}
                onChange={e => updatePref({ seasonalTheme: e.target.value })}
              >
                <option value="auto">跟随季节</option>
                <option value="winter">冬日微雪</option>
                <option value="spring">春日落樱</option>
                <option value="summer">夏夜萤火</option>
                <option value="autumn">秋日银杏</option>
              </select>
            )}
            <Toggle
              checked={seasonalEnabled}
              label="季节性点缀"
              onChange={v => updatePref({ seasonalAccent: v })}
            />
          </div>
        </div>
      </div>

      <h3 className="nf-group-label">默认正文排版</h3>
      <div className="nf-card">
        <div className="nf-card-row col">
          <div
            className="nf-wt-typo-preview"
            style={{
              fontFamily: serif
                ? '"Songti SC", "Noto Serif SC", "STSong", Georgia, serif'
                : 'var(--font-sans)',
              fontSize: `${fontSize}px`,
              lineHeight: lineHeight,
            }}
          >
            思想在安静的留白里沉淀，文字于克制的节奏中成形。
          </div>
        </div>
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
            <span className="nf-label">启动加载动画</span>
            <span className="nf-desc">当前：{splashName}</span>
          </div>
          <span className="nf-collapse-meta">
            <span>{splashOpen ? '收起' : '切换样式'}</span>
            {splashOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
          </span>
        </button>
        <MotionCollapse open={splashOpen} className="nf-collapse-body">
          <SplashGallery
            pluginId={splashPlugin}
            eye={splashEye}
            onChange={({ pluginId, eye }) => {
              setSplashPlugin(pluginId)
              setSplashEye(eye)
              updatePref({ splashPlugin: pluginId, splashEye: eye, splashTheme: 'auto' })
            }}
          />
        </MotionCollapse>
      </div>
    </>
  )
}
