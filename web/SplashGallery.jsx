import React from 'react'
import { Check, Play } from 'lucide-react'
import { SegmentedControl } from './Primitives.jsx'
import {
  listSplashPlugins,
  getSplashPlugin,
  resolveSplashDark,
  saveSplashPrefs,
} from './splash-themes.js'

/**
 * Modular Launch Splash Plugin Selector.
 * Automatically discovers every registered splash plugin (`Susie · 入座`, `小火团`, and future 3–5+ animations).
 */
export function SplashGallery({ pluginId = 'susie-seat', eye = 'rest', theme = 'auto', onChange }) {
  const plugins = listSplashPlugins()
  const activePlugin = getSplashPlugin(pluginId)
  const darkPreview = resolveSplashDark(theme)

  const update = patch => {
    const next = saveSplashPrefs(patch)
    onChange?.(next)
  }

  return (
    <div className="nf-card nf-splash-unified">
      <div className="nf-splash-plugin-grid" role="radiogroup" aria-label="选择启动动画">
        {plugins.map(pl => {
          const active = pl.id === activePlugin?.id
          return (
            <div
              key={pl.id}
              role="radio"
              tabIndex={0}
              aria-checked={active}
              className={'nf-splash-plugin-card' + (active ? ' active' : '')}
              onClick={() => update({ pluginId: pl.id })}
              onKeyDown={e => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault()
                  update({ pluginId: pl.id })
                }
              }}
            >
              <div
                className={'nf-splash-plugin-thumb' + (darkPreview ? ' is-dark' : '')}
                dangerouslySetInnerHTML={{ __html: pl.renderThumbnail({ eye, dark: darkPreview }) }}
              />
              <div className="nf-splash-plugin-body">
                <div className="nf-splash-plugin-head">
                  <strong>{pl.name}</strong>
                  {pl.badge && <span className="nf-splash-tag">{pl.badge}</span>}
                  {active && (
                    <span className="nf-splash-active-check" aria-label="已选用">
                      <Check size={12} />
                    </span>
                  )}
                </div>
                <small>{pl.description}</small>
                <div className="nf-splash-plugin-foot">
                  <button
                    type="button"
                    className="soft"
                    onClick={e => {
                      e.stopPropagation()
                      window.__replayNoefLareSplash?.({ pluginId: pl.id, eye, theme })
                    }}
                  >
                    <Play size={11} />
                    <span>预览</span>
                  </button>
                </div>
              </div>
            </div>
          )
        })}
      </div>

      {activePlugin?.supportsEye && (
        <div className="nf-card-row">
          <div className="nf-card-meta">
            <span className="nf-label">小火团表情</span>
            <span className="nf-desc">可选择平和闭目，或带自然轻眨的唤醒睁眼</span>
          </div>
          <SegmentedControl
            ariaLabel="小火团表情"
            value={eye}
            onChange={v => update({ eye: v })}
            options={[['rest', '禅意闭目'], ['wake', '唤醒睁眼']]}
          />
        </div>
      )}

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
