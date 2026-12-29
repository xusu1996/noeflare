import React from 'react'
import { noe } from './hearth.js'
import { toast } from './ui.js'
import { SAMPLE_PROFILE, SAMPLE_CONVENTION } from './SettingsExtensions.jsx'

export function SettingsMemoryTab({
  profileText, setProfileText,
  conventionText, setConventionText,
  speakingRate, updateSpeakingRate,
}) {
  return (
    <>
      <h2 className="nf-sec-title">创作</h2>
      <p className="nf-sec-intro">遵循行业通用的 AGENTS.md 规范：写下你的长期文风、工作区约定与口播节奏，每次对话 Susie 都会自动读取遵循。</p>

      <div className="nf-card">
        <div className="nf-card-row col">
          <div className="nf-card-row-head">
            <div className="nf-card-meta">
              <span className="nf-label">全局写作风格</span>
              <span className="nf-desc">对所有工作区都生效（PROFILE.md），例如你的语言习惯、口播节奏与禁忌用词</span>
            </div>
            <div style={{ display: 'flex', gap: 6 }}>
              {!profileText.trim() && (
                <button className="nf-btn-soft" type="button" onClick={() => setProfileText(SAMPLE_PROFILE)}>填入示例</button>
              )}
              <button
                className="nf-btn-soft accent"
                type="button"
                onClick={() => noe.request('memory.writeProfile', { text: profileText }).then(() => toast('已保存全局写作风格')).catch(e => toast(e.message))}
              >
                保存
              </button>
            </div>
          </div>
          <textarea rows={5} value={profileText} onChange={e => setProfileText(e.target.value)} placeholder="比如：少用排比和空话，多写具体的细节与动作…" />
        </div>
      </div>

      <div className="nf-card">
        <div className="nf-card-row col">
          <div className="nf-card-row-head">
            <div className="nf-card-meta">
              <span className="nf-label">「{noe.space?.name || '当前工作区'}」AGENTS.md</span>
              <span className="nf-desc">保存为工作区根目录的 AGENTS.md，与 Codex / DeepSeek Harness 生态完全通用</span>
            </div>
            <div style={{ display: 'flex', gap: 6 }}>
              {!conventionText.trim() && (
                <button className="nf-btn-soft" type="button" onClick={() => setConventionText(SAMPLE_CONVENTION)}>填入示例</button>
              )}
              <button
                className="nf-btn-soft accent"
                type="button"
                onClick={() => noe.request('memory.writeConvention', { spaceId: noe.space?.id, text: conventionText }).then(() => toast('已保存到 AGENTS.md')).catch(e => toast(e.message))}
              >
                保存
              </button>
            </div>
          </div>
          <textarea rows={7} value={conventionText} onChange={e => setConventionText(e.target.value)} placeholder="# AGENTS.md&#10;&#10;- 受众：&#10;- 口吻：&#10;- 引用纪律：" />
        </div>
      </div>

      <h3 className="nf-group-label">口播节奏</h3>
      <div className="nf-card">
        <div className="nf-card-row">
          <div className="nf-card-meta">
            <span className="nf-label">口播估算语速</span>
            <span className="nf-desc">{speakingRate} 字 / 分钟 · 用于估算稿件口播时长（范围 120~420 字/分钟）</span>
          </div>
          <input
            type="range"
            min={120}
            max={420}
            step={10}
            value={speakingRate}
            onChange={e => updateSpeakingRate(Number(e.target.value))}
          />
        </div>
      </div>
    </>
  )
}
