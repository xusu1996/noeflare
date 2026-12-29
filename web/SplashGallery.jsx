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
 * Automatically discovers every registered splash plugin (`Susie · 入座`, `捧火映光`, `小火团`, and future plugins).
 * Launch backdrop automatically follows the active app appearance theme.
 */
export function SplashGallery({ pluginId = 'susie-seat', eye = 'rest', onChange }) {
  const plugins = listSplashPlugins()
  const activePlugin = getSplashPlugin(pluginId)
  const darkPreview = resolveSplashDark('auto')

  const update = patch => {
    const next = saveSplashPrefs({ ...patch, theme: 'auto' })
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
                      window.__replayNoefLareSplash?.({ pluginId: pl.id, eye })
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
    </div>
  )
}
