import React from 'react'
import { Plus, Upload, Trash2, X } from 'lucide-react'
import { desk as d } from './services/desk.js'
import { noe } from './hearth.js'
import { isWin } from './platform.js'
import { toast, dialog } from './ui.js'
import { SegmentedControl } from './Primitives.jsx'
import { SettingsExtensions, Toggle, SAMPLE_PROFILE, SAMPLE_CONVENTION } from './SettingsExtensions.jsx'

export function SettingsMemoryTab({ profileText, setProfileText, conventionText, setConventionText }) {
  return (
    <>
      <h2 className="nf-sec-title">写作偏好</h2>
      <p className="nf-sec-intro">遵循行业通用的 AGENTS.md 规范：写下你的长期文风与工作区规则，每次对话 Noe 都会自动读取遵循。</p>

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
    </>
  )
}

export function SettingsSkillsTab({
  skills, disabledSkills, setDisabledSkills,
  includeSharedSkills, setIncludeSharedSkills,
  skillFilter, setSkillFilter,
  skillQuery, setSkillQuery,
  editingSkill, setEditingSkill,
  refreshSkills, patchKernel,
  mcpServers, setMcpServers, automations, refreshMcp, onClose,
}) {
  const q = skillQuery.trim().toLowerCase()
  const sourceLabel = s => ({ builtin: '内置', shared: '本机共享', global: '全局自定义', space: '工作区' }[s] || s)
  const filtered = skills.filter(s => {
    if (skillFilter === 'builtin' && s.source !== 'builtin') return false
    if (skillFilter === 'shared' && s.source !== 'shared') return false
    if (skillFilter === 'custom' && !['global', 'space'].includes(s.source)) return false
    if (q && ![s.name, s.description, s.whenToUse].join(' ').toLowerCase().includes(q)) return false
    return true
  })
  const toggleSkill = async (s, nextEnabled) => {
    const nextSet = new Set(disabledSkills)
    if (nextEnabled) nextSet.delete(s.name)
    else nextSet.add(s.name)
    const arr = [...nextSet]
    setDisabledSkills(arr)
    await patchKernel({ disabledSkills: arr })
    refreshSkills()
  }
  const openSkillEditor = async s => {
    try {
      const detail = await noe.request('skill.read', { spaceId: noe.space?.id, name: s.name })
      setEditingSkill({
        isNew: false,
        scope: s.source === 'space' ? 'space' : 'global',
        source: detail.source,
        hasOverride: !!detail.hasOverride,
        name: detail.name,
        description: detail.description || '',
        whenToUse: detail.whenToUse || '',
        body: detail.body || ''
      })
    } catch (e) { toast(e.message) }
  }
  const importSkill = async mode => {
    const p = await d.call('pickSkillSource', mode ? { mode } : undefined)
    if (!p) return
    try {
      const imported = await noe.request('skill.import', { path: p, scope: 'global', spaceId: noe.space?.id })
      toast(`已导入技能：${imported.name}`)
      refreshSkills()
    } catch (e) { toast(e.message) }
  }

  return (
    <>
      <div className="nf-sec-head-row">
        <div>
          <h2 className="nf-sec-title">技能与 MCP 插件</h2>
          <p className="nf-sec-intro">兼容开放 SKILL.md 标准与 MCP (Model Context Protocol) 插件总线（与 DeepSeek Harness / Cindy / Codex 通用），热插拔即时生效。</p>
        </div>
      </div>

      <div className="nf-skill-toolbar">
        <SegmentedControl
          ariaLabel="筛选技能来源"
          value={skillFilter === 'builtin' && !skills.some(s => s.source === 'builtin') ? 'all' : skillFilter}
          onChange={setSkillFilter}
          options={[
            ['all', '全部'],
            ...(skills.some(s => s.source === 'builtin') ? [['builtin', '内置']] : []),
            ['custom', '我的'],
            ['shared', '本机共享'],
          ]}
        />
        <input className="nf-skill-search" type="search" placeholder="搜索技能…" value={skillQuery} onChange={e => setSkillQuery(e.target.value)} />
        {isWin ? (
          <>
            <button className="nf-btn-soft" type="button" onClick={() => importSkill('file')}><Upload size={13} />导入文件</button>
            <button className="nf-btn-soft" type="button" onClick={() => importSkill('directory')}><Upload size={13} />导入目录</button>
          </>
        ) : (
          <button className="nf-btn-soft" type="button" onClick={() => importSkill(null)}><Upload size={13} />导入</button>
        )}
        <button className="nf-btn-soft accent" type="button" onClick={() => setEditingSkill({
          isNew: true, scope: 'global', source: 'global', hasOverride: false,
          name: '', description: '', whenToUse: '', body: '## 步骤\n1. \n2. \n'
        })}><Plus size={13} />新建</button>
      </div>

      <div className="nf-card">
        <div className="nf-card-row">
          <div className="nf-card-meta">
            <span className="nf-label">加载本机共享技能 (~/.agents/skills)</span>
            <span className="nf-desc">自动识别你电脑上已安装的通用技能（如微信读书等），关闭后仅使用你的自定义技能</span>
          </div>
          <Toggle checked={includeSharedSkills} label="加载本机共享技能" onChange={async v => {
            setIncludeSharedSkills(v)
            await patchKernel({ includeSharedSkills: v })
            refreshSkills()
          }} />
        </div>
        <div className="nf-card-row">
          <div className="nf-card-meta">
            <span className="nf-label">让 Noe 帮你创建一个技能</span>
            <span className="nf-desc">把你常用的写作流程或提示词交给 Noe，自动整理成标准 SKILL.md</span>
          </div>
          <button className="nf-btn-soft" type="button" onClick={() => {
            onClose()
            setTimeout(() => window.dispatchEvent(new CustomEvent('compose-request', {
              detail: { text: '请帮我设计一个可复用的写作技能（SKILL.md 格式，包含 name、description 和分步指令），我想让它用来：', seed: true }
            })), 120)
          }}>去对话创建</button>
        </div>
      </div>

      {editingSkill && (
        <div className="nf-card nf-skill-editor">
          <div className="nf-card-row col">
            <div className="nf-card-row-head">
              <span className="nf-label">{editingSkill.isNew ? '新建自定义技能' : `编辑技能：${editingSkill.name}`}</span>
              <div style={{ display: 'flex', gap: 6 }}>
                {!editingSkill.isNew && ['global', 'space'].includes(editingSkill.source) && (
                  <button className="nf-btn-soft danger" type="button" onClick={async () => {
                    if (!await dialog(editingSkill.hasOverride ? '恢复默认内置技能？' : '删除此技能？', `将移除「${editingSkill.name}」的自定义副本。`, '确认')) return
                    try {
                      await noe.request('skill.delete', { name: editingSkill.name, scope: editingSkill.source, spaceId: noe.space?.id })
                      setEditingSkill(null); refreshSkills()
                      toast(editingSkill.hasOverride ? '已恢复默认' : '已删除技能')
                    } catch (e) { toast(e.message) }
                  }}><Trash2 size={13} />{editingSkill.hasOverride ? '恢复默认' : '删除'}</button>
                )}
                <button className="nf-btn-soft" type="button" onClick={() => setEditingSkill(null)}><X size={13} />关闭</button>
                <button className="nf-btn-soft accent" type="button" onClick={async () => {
                  try {
                    await noe.request('skill.save', {
                      scope: editingSkill.scope, spaceId: noe.space?.id, name: editingSkill.name,
                      description: editingSkill.description, whenToUse: editingSkill.whenToUse, body: editingSkill.body
                    })
                    toast(editingSkill.source === 'builtin' ? '已保存覆盖副本' : '已保存技能')
                    setEditingSkill(null); refreshSkills()
                  } catch (e) { toast(e.message) }
                }}>保存</button>
              </div>
            </div>
            <div className="nf-skill-form-grid">
              <label>
                <span>技能名称</span>
                <input value={editingSkill.name} readOnly={!editingSkill.isNew} onChange={e => setEditingSkill({ ...editingSkill, name: e.target.value })} placeholder="例如：公众号排版" />
              </label>
              <label>
                <span>生效范围</span>
                <select value={editingSkill.scope} onChange={e => setEditingSkill({ ...editingSkill, scope: e.target.value })}>
                  <option value="global">全局（所有工作区）</option>
                  <option value="space">仅当前工作区（{noe.space?.name || '当前'}）</option>
                </select>
              </label>
            </div>
            <label className="nf-skill-field">
              <span>触发说明（什么时候用它）</span>
              <input value={editingSkill.description} onChange={e => setEditingSkill({ ...editingSkill, description: e.target.value })} placeholder="一句话说清这个技能解决什么问题" />
            </label>
            <label className="nf-skill-field">
              <span>SKILL.md 指令正文</span>
              <textarea rows={8} value={editingSkill.body} onChange={e => setEditingSkill({ ...editingSkill, body: e.target.value })} placeholder="写出具体的操作步骤、输出规范与禁忌…" />
            </label>
          </div>
        </div>
      )}

      <h3 className="nf-group-label">技能列表（{filtered.length}）</h3>
      <div className="nf-card">
        {filtered.map(s => (
          <div key={s.name + ':' + s.source} className="nf-card-row nf-skill-row">
            <button type="button" className="nf-skill-main" onClick={() => openSkillEditor(s)}>
              <span className="nf-skill-title-line">
                <span className="nf-label">{s.name}</span>
                <span className={'nf-skill-badge ' + s.source}>{sourceLabel(s.source)}{s.hasOverride ? ' · 覆盖' : ''}</span>
              </span>
              <span className="nf-desc">{s.description || '点击查看详细指令'}</span>
            </button>
            <Toggle checked={s.enabled} label={`启用技能 ${s.name}`} onChange={v => toggleSkill(s, v)} />
          </div>
        ))}
        {!filtered.length && (
          <div className="nf-card-row">
            <span className="nf-desc">
              {q || skillFilter !== 'all'
                ? '没有找到匹配的技能。'
                : '暂无已安装技能。可点击上方「新建」或「导入」添加 SKILL.md，或启用本机共享技能。'}
            </span>
          </div>
        )}
      </div>

      <SettingsExtensions
        mcpServers={mcpServers}
        setMcpServers={setMcpServers}
        automations={automations}
        onRefresh={refreshMcp}
        onCloseSettings={onClose}
      />
    </>
  )
}
