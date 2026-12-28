import React, { useState } from 'react'
import * as Dialog from '@radix-ui/react-dialog'
import { Plus, Trash2, X, Search, ChevronDown, RefreshCw, Sparkles } from 'lucide-react'
import { desk as d } from './services/desk.js'
import { noe } from './hearth.js'
import { toast, dialog, openMenu } from './ui.js'
import { SegmentedControl, UnderlineTabs } from './Primitives.jsx'
import {
  Toggle, SAMPLE_PROFILE, SAMPLE_CONVENTION,
  PluginPresetModal, SettingsPluginsSection, buildPresetForm,
} from './SettingsExtensions.jsx'

export function SettingsMemoryTab({
  profileText, setProfileText,
  conventionText, setConventionText,
  speakingRate, updateSpeakingRate,
}) {
  return (
    <>
      <h2 className="nf-sec-title">创作偏好</h2>
      <p className="nf-sec-intro">遵循行业通用的 AGENTS.md 规范：写下你的长期文风、工作区约定与口播节奏，每次对话 Noe 都会自动读取遵循。</p>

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

export function SettingsSkillsTab({
  pluginsMode, setPluginsMode,
  skills, disabledSkills, setDisabledSkills,
  includeSharedSkills, setIncludeSharedSkills,
  skillQuery, setSkillQuery,
  editingSkill, setEditingSkill,
  refreshSkills, patchKernel,
  mcpServers, setMcpServers,
  extInfo, setExtInfo,
  refreshMcp, onGoTools, onClose,
}) {
  const [pluginSubTab, setPluginSubTab] = useState('installed')
  const [skillSubTab, setSkillSubTab] = useState('mine')
  const [skillScope, setSkillScope] = useState('all')
  const [pluginQuery, setPluginQuery] = useState('')
  const [presetForm, setPresetForm] = useState(null)

  const installedPluginCount =
    (mcpServers?.some(s => s.id === 'feishu' || s.preset === 'feishu') ? 1 : 0) +
    (mcpServers?.some(s => s.id === 'qq-mail' || s.preset === 'qq-mail') ? 1 : 0) +
    (extInfo?.items?.length || 0)

  const mySkills = skills.filter(s => s.source !== 'shared')
  const sharedSkills = skills.filter(s => s.source === 'shared')

  const sq = skillQuery.trim().toLowerCase()
  const filteredMySkills = mySkills.filter(s => {
    if (skillScope === 'global' && s.source !== 'global') return false
    if (skillScope === 'space' && s.source !== 'space') return false
    if (sq && ![s.name, s.description, s.whenToUse].join(' ').toLowerCase().includes(sq)) return false
    return true
  })
  const filteredSharedSkills = sharedSkills.filter(s => {
    if (sq && ![s.name, s.description, s.whenToUse].join(' ').toLowerCase().includes(sq)) return false
    return true
  })

  const sourceLabel = s => ({ builtin: '内置', shared: '本机共享', global: '全局自定义', space: '工作区' }[s] || s)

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
        body: detail.body || '',
      })
    } catch (e) { toast(e.message) }
  }

  const openNewSkill = () => {
    setEditingSkill({
      isNew: true,
      scope: skillScope === 'space' ? 'space' : 'global',
      source: 'global',
      hasOverride: false,
      name: '',
      description: '',
      whenToUse: '',
      body: '## 步骤\n1. \n2. \n',
    })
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

  const openAddPluginMenu = e => {
    openMenu(e.currentTarget, [
      { label: '配置飞书', icon: 'message-circle', onClick: () => setPresetForm(buildPresetForm('feishu', mcpServers)) },
      { label: '配置 QQ 邮箱', icon: 'file-text', onClick: () => setPresetForm(buildPresetForm('qq-mail', mcpServers)) },
      null,
      { label: '前往「工具」接入自定义 MCP', icon: 'sliders', onClick: () => onGoTools?.() },
    ], true)
  }

  const openAddSkillMenu = e => {
    openMenu(e.currentTarget, [
      { label: '新建技能…', icon: 'plus', onClick: openNewSkill },
      null,
      { label: '导入文件…', icon: 'file-text', onClick: () => importSkill('file') },
      { label: '导入目录…', icon: 'folder', onClick: () => importSkill('directory') },
    ], true)
  }

  const reloadPlugins = async () => {
    try {
      const [rows, ext] = await Promise.all([
        noe.request('mcp.reload').catch(() => null),
        noe.request('ext.reload').catch(() => null),
      ])
      if (Array.isArray(rows)) setMcpServers(rows)
      if (ext) setExtInfo(ext)
      refreshMcp?.()
      toast('已重载插件与扩展')
    } catch (e) {
      toast(e?.message || '重载失败')
    }
  }

  const askNoeCreateSkill = () => {
    onClose?.()
    setTimeout(() => window.dispatchEvent(new CustomEvent('compose-request', {
      detail: { text: '请帮我设计一个可复用的写作技能（SKILL.md 格式，包含 name、description 和分步指令），我想让它用来：', seed: true }
    })), 120)
  }

  const isPluginMode = pluginsMode !== 'skills'

  return (
    <>
      <h2 className="nf-sec-title">插件</h2>

      {/* Row 1: SegmentedControl [ 插件 | 技能 ] + Search + Secondary + Primary Pill */}
      <div className="nf-plugins-toolbar">
        <SegmentedControl
          ariaLabel="插件与技能切换"
          value={isPluginMode ? 'plugins' : 'skills'}
          onChange={v => setPluginsMode(v)}
          options={[['plugins', '插件'], ['skills', '技能']]}
        />

        <div className="nf-plugins-toolbar-right">
          <label className="nf-compact-search">
            <Search size={13} />
            <input
              type="search"
              placeholder={isPluginMode ? '搜索插件…' : '搜索技能…'}
              value={isPluginMode ? pluginQuery : skillQuery}
              onChange={e => (isPluginMode ? setPluginQuery(e.target.value) : setSkillQuery(e.target.value))}
            />
          </label>

          {isPluginMode ? (
            <>
              <button type="button" className="nf-btn-soft" onClick={reloadPlugins}>
                <RefreshCw size={12} />重载
              </button>
              <button type="button" className="nf-btn-pill-primary" onClick={openAddPluginMenu}>
                <Plus size={13} />
                <span>添加插件</span>
                <ChevronDown size={13} />
              </button>
            </>
          ) : (
            <>
              <button type="button" className="nf-btn-soft" onClick={askNoeCreateSkill}>
                <Sparkles size={12} />让 Noe 创建
              </button>
              <button type="button" className="nf-btn-pill-primary" onClick={openAddSkillMenu}>
                <Plus size={13} />
                <span>添加技能</span>
                <ChevronDown size={13} />
              </button>
            </>
          )}
        </div>
      </div>

      {/* Row 2: UnderlineTabs + rightSlot */}
      {isPluginMode ? (
        <>
          <UnderlineTabs
            ariaLabel="插件列表分类"
            value={pluginSubTab}
            onChange={setPluginSubTab}
            tabs={[
              { value: 'installed', label: '已安装', count: installedPluginCount },
              { value: 'featured', label: '内置精选', count: 2 },
            ]}
          />
          <SettingsPluginsSection
            subTab={pluginSubTab}
            onBrowseFeatured={() => setPluginSubTab('featured')}
            query={pluginQuery}
            mcpServers={mcpServers}
            extInfo={extInfo}
            setExtInfo={setExtInfo}
            onOpenPreset={id => setPresetForm(buildPresetForm(id, mcpServers))}
          />
        </>
      ) : (
        <>
          <UnderlineTabs
            ariaLabel="技能列表分类"
            value={skillSubTab}
            onChange={setSkillSubTab}
            tabs={[
              { value: 'mine', label: '我的技能', count: mySkills.length },
              { value: 'shared', label: '本机共享', count: sharedSkills.length },
            ]}
            rightSlot={
              skillSubTab === 'mine' ? (
                <select
                  className="nf-scope-select"
                  aria-label="筛选技能作用域"
                  value={skillScope}
                  onChange={e => setSkillScope(e.target.value)}
                >
                  <option value="all">全部作用域</option>
                  <option value="global">全局</option>
                  <option value="space">当前工作区</option>
                </select>
              ) : null
            }
          />

          {skillSubTab === 'mine' ? (
            <div className="nf-card">
              {filteredMySkills.map(s => (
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
              {!filteredMySkills.length && (
                <div className="nf-plugin-empty is-compact">
                  <strong>{sq || skillScope !== 'all' ? '没有找到匹配的技能' : '还没有自定义技能'}</strong>
                  <p>{sq || skillScope !== 'all' ? '可以切换作用域或清空搜索关键词。' : '点击右上角「+ 添加技能」新建或导入 SKILL.md，也可「让 Noe 创建」。'}</p>
                </div>
              )}
            </div>
          ) : (
            <>
              <div className="nf-card">
                <div className="nf-card-row">
                  <div className="nf-card-meta">
                    <span className="nf-label">加载本机共享技能 (~/.agents/skills)</span>
                    <span className="nf-desc">默认关闭；开启后将自动识别电脑上已安装的通用技能（如微信读书等）</span>
                  </div>
                  <Toggle
                    checked={includeSharedSkills}
                    label="加载本机共享技能"
                    onChange={async v => {
                      setIncludeSharedSkills(v)
                      await patchKernel({ includeSharedSkills: v })
                      refreshSkills()
                    }}
                  />
                </div>
              </div>

              <div className="nf-card">
                {filteredSharedSkills.map(s => (
                  <div key={s.name + ':' + s.source} className="nf-card-row nf-skill-row">
                    <button type="button" className="nf-skill-main" onClick={() => openSkillEditor(s)}>
                      <span className="nf-skill-title-line">
                        <span className="nf-label">{s.name}</span>
                        <span className="nf-skill-badge shared">本机共享{s.hasOverride ? ' · 覆盖' : ''}</span>
                      </span>
                      <span className="nf-desc">{s.description || '点击查看详细指令'}</span>
                    </button>
                    <Toggle checked={s.enabled} label={`启用技能 ${s.name}`} onChange={v => toggleSkill(s, v)} />
                  </div>
                ))}
                {!filteredSharedSkills.length && (
                  <div className="nf-card-row">
                    <span className="nf-desc">
                      {includeSharedSkills
                        ? (sq ? '没有找到匹配的本机共享技能。' : '未在 ~/.agents/skills 中检测到共享技能。')
                        : '已关闭加载本机共享技能。开启上方开关后即可识别并启用通用技能。'}
                    </span>
                  </div>
                )}
              </div>
            </>
          )}
        </>
      )}

      {/* Plugin Preset Modal (Feishu / QQ Mail) */}
      <PluginPresetModal
        presetForm={presetForm}
        setPresetForm={setPresetForm}
        mcpServers={mcpServers}
        setMcpServers={setMcpServers}
      />

      {/* Skill Create / Edit Modal */}
      <Dialog.Root open={!!editingSkill} onOpenChange={open => { if (!open) setEditingSkill(null) }}>
        <Dialog.Portal>
          <Dialog.Overlay className="nf-radix-backdrop" />
          <Dialog.Content className="nf-radix-dialog nf-settings-dialog">
            <div className="nf-sd-head">
              <div>
                <Dialog.Title className="nf-sd-title">
                  {editingSkill?.isNew ? '新建自定义技能' : `编辑技能：${editingSkill?.name || ''}`}
                </Dialog.Title>
                <div className="nf-sd-sub">遵循开放 SKILL.md 标准，保存后即时热生效</div>
              </div>
              <Dialog.Close asChild>
                <button type="button" className="nf-sd-close" aria-label="关闭"><X size={16} /></button>
              </Dialog.Close>
            </div>

            {editingSkill && (
              <div className="nf-sd-body">
                <div className="nf-skill-form-grid">
                  <label>
                    <span>技能名称</span>
                    <input
                      value={editingSkill.name}
                      readOnly={!editingSkill.isNew}
                      onChange={e => setEditingSkill({ ...editingSkill, name: e.target.value })}
                      placeholder="例如：公众号排版"
                    />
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
                  <input
                    value={editingSkill.description}
                    onChange={e => setEditingSkill({ ...editingSkill, description: e.target.value })}
                    placeholder="一句话说清这个技能解决什么问题"
                  />
                </label>
                <label className="nf-skill-field">
                  <span>SKILL.md 指令正文</span>
                  <textarea
                    rows={10}
                    value={editingSkill.body}
                    onChange={e => setEditingSkill({ ...editingSkill, body: e.target.value })}
                    placeholder="写出具体的操作步骤、输出规范与禁忌…"
                  />
                </label>
              </div>
            )}

            <div className="nf-sd-foot">
              <div className="nf-sd-foot-left">
                {editingSkill && !editingSkill.isNew && ['global', 'space'].includes(editingSkill.source) && (
                  <button
                    className="nf-btn-soft danger"
                    type="button"
                    onClick={async () => {
                      if (!await dialog(editingSkill.hasOverride ? '恢复默认内置技能？' : '删除此技能？', `将移除「${editingSkill.name}」的自定义副本。`, '确认')) return
                      try {
                        await noe.request('skill.delete', { name: editingSkill.name, scope: editingSkill.source, spaceId: noe.space?.id })
                        setEditingSkill(null)
                        refreshSkills()
                        toast(editingSkill.hasOverride ? '已恢复默认' : '已删除技能')
                      } catch (e) { toast(e.message) }
                    }}
                  >
                    <Trash2 size={12} />{editingSkill.hasOverride ? '恢复默认' : '删除'}
                  </button>
                )}
              </div>
              <div className="nf-sd-foot-right">
                <button className="nf-btn-soft" type="button" onClick={() => setEditingSkill(null)}>取消</button>
                <button
                  className="nf-btn-soft accent"
                  type="button"
                  onClick={async () => {
                    if (!editingSkill) return
                    try {
                      await noe.request('skill.save', {
                        scope: editingSkill.scope,
                        spaceId: noe.space?.id,
                        name: editingSkill.name,
                        description: editingSkill.description,
                        whenToUse: editingSkill.whenToUse,
                        body: editingSkill.body,
                      })
                      toast(editingSkill.source === 'builtin' ? '已保存覆盖副本' : '已保存技能')
                      setEditingSkill(null)
                      refreshSkills()
                    } catch (e) { toast(e.message) }
                  }}
                >
                  保存
                </button>
              </div>
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </>
  )
}
