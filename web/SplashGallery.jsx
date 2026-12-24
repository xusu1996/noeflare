import React from 'react'
import { Play } from 'lucide-react'
import { SegmentedControl } from './Primitives.jsx'
import { renderSplashThumbnail, resolveSplashDark, saveSplashPrefs } from './splash-themes.js'

/**
 * Single unified launch screen settings card (Version A · 焰尖轻曳 · 本体不动 · 克制火势).
 * Supports toggling eye expression (禅意闭目 / 唤醒睁眼) and backdrop theme (跟随外观 / 宣纸浅色 / 墨夜深色).
 */
export function SplashGallery({ eye, theme, onChange }) {
  const darkPreview = resolveSplashDark(theme)

  const update = patch => {
    const next = saveSplashPrefs(patch)
    onChange?.(next)
  }

  return (
    <div className="nf-card nf-splash-unified">
      <div className="nf-splash-unified-head">
        <div
          className={'nf-splash-unified-thumb' + (darkPreview ? ' is-dark' : '')}
          dangerouslySetInnerHTML={{ __html: renderSplashThumbnail(eye, darkPreview) }}
        />
        <div className="nf-splash-unified-info">
          <div className="nf-splash-unified-title">
            <strong>静谧燃焰 · 本体不动</strong>
            <span className="nf-splash-tag">克制火势</span>
          </div>
          <small>
            去芯一体火焰稳稳静止，背后柔光焰舌轻曳、星光与余烬徐徐升起，载入时显示「思维燃烧中...」。
          </small>
          <div className="nf-splash-unified-acts">
            <button
              type="button"
              className="soft"
              onClick={() => window.__replayNoefLareSplash?.({ eye, theme })}
            >
              <Play size={12} />
              <span>预览启动画面</span>
            </button>
          </div>
        </div>
      </div>

      <div className="nf-card-row">
        <div className="nf-card-meta">
          <span className="nf-label">启动表情</span>
          <span className="nf-desc">可选择平和闭目，或带自然轻眨的唤醒睁眼</span>
        </div>
        <SegmentedControl
          ariaLabel="启动表情"
          value={eye}
          onChange={v => update({ eye: v })}
          options={[['rest', '禅意闭目'], ['wake', '唤醒睁眼']]}
        />
      </div>

      <div className="nf-card-row">
        <div className="nf-card-meta">
          <span className="nf-label">启动底色</span>
          <span className="nf-desc">默认跟随当前外观主题，也可固定为宣纸浅色或墨夜深色</span>
        </div>
        <SegmentedControl
          ariaLabel="启动底色"
          value={theme}
          onChange={v => update({ theme: v })}
          options={[['auto', '跟随外观'], ['light', '宣纸浅色'], ['dark', '墨夜深色']]}
        />
      </div>
    </div>
  )
}
