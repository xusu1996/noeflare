import React, { useEffect, useState } from 'react'
import * as Dialog from '@radix-ui/react-dialog'
import { BookOpen, ChevronRight, FolderOpen, Plus, Trash2, X } from 'lucide-react'
import { desk as d } from '../services/desk.js'
import { noe } from '../hearth.js'
import { dialog, toast } from '../ui.js'
import { SegmentedControl } from '../Primitives.jsx'
import { Toggle } from '../SettingsExtensions.jsx'

function sourceLabel(s) {
  return ({ builtin: '内置', shared: '本机共享', global: '全局自定义', space: '工作区' }[s] || s)
}

export function SkillsListPanel({
  skills = /** @type {any[]} */ ([]),
  includeSharedSkills = false,
  query = '',
  onToggleSharedSkills,
  onToggleSkill,
  onRefresh,
  openNewTrigger = 0,
}) {
  const [scopeFilter, setScopeFilter] = useState('all')
  const [editing, setEditing] = useState(null)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (openNewTrigger > 0) openNew()
  }, [openNewTrigger])

  const openNew = () => {
    setEditing({
      isNew: true,
      scope: 'global',
      source: 'global',
      hasOverride: false,
      name: '',
      description: '',
      whenToUse: '',
      body: '## 执行步骤\n1. \n2. \n',
    })
  }

  const openEdit = async s => {
    try {
      const detail = await noe.request('skill.read', { spaceId: noe.space?.id, name: s.name })
      setEditing({
        isNew: false,
        scope: detail.source === 'space' ? 'space' : 'global',
        source: detail.source || s.source,
        hasOverride: !!detail.hasOverride,
        name: detail.name || s.name,
        description: detail.description || '',
        whenToUse: detail.whenToUse || '',
        body: detail.body || '',
      })
    } catch (e) {
      toast(e?.message || '读取技能详情失败')
    }
  }

  const importSkill = async mode => {
    const p = await d.call('pickSkillSource', { mode }).catch(() => null)
    if (!p) return
    try {
      const imported = await noe.request('skill.import', { path: p, scope: 'global', spaceId: noe.space?.id })
      toast(`已导入技能：${imported.name}`)
      await onRefresh?.()
    } catch (e) {
      toast(e?.message || '导入失败')
    }
  }

  const saveSkill = async () => {
    if (!editing) return
    if (!editing.name.trim()) return toast('请填写技能名称')
    setSaving(true)
    try {
      await noe.request('skill.save', {
        scope: editing.scope,
        spaceId: noe.space?.id,
        name: editing.name.trim(),
        description: editing.description,
        whenToUse: editing.whenToUse,
        body: editing.body,
      })
      toast(editing.source === 'builtin' ? '已保存覆盖副本' : '已保存技能')
      setEditing(null)
      await onRefresh?.()
    } catch (e) {
      toast(e?.message || '保存技能失败')
    } finally {
      setSaving(false)
    }
  }

  const deleteSkill = async () => {
    if (!editing) return
    const ok = await dialog(
      editing.hasOverride ? '恢复默认内置技能？' : '删除此技能？',
      `将移除「${editing.name}」的自定义副本。`,
      '确认'
    )
    if (!ok) return
    try {
      await noe.request('skill.delete', { name: editing.name, scope: editing.source, spaceId: noe.space?.id })
      setEditing(null)
      await onRefresh?.()
      toast(editing.hasOverride ? '已恢复默认' : '已删除技能')
    } catch (e) {
      toast(e?.message || '删除失败')
    }
  }

  const q = query.trim().toLowerCase()
  const filtered = skills.filter(s => {
    if (scopeFilter === 'mine' && s.source === 'shared') return false
    if (scopeFilter === 'shared' && s.source !== 'shared') return false
    if (q && !`${s.name || ''} ${s.description || ''}`.toLowerCase().includes(q)) return false
    return true
  })

  return (
    <div className="nf-cindy-wrap">
      <div className="nf-cindy-sec">
        <div className="nf-cindy-sec-head">
          <div>
            <h3 className="nf-cindy-sec-title">本机共享技能</h3>
            <p className="nf-cindy-sec-sub">遵循开放 SKILL.md 规范，与电脑上其它 Agent 工具共享方法论技能包。</p>
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" className="nf-partner-pill-btn" onClick={() => importSkill('file')}>
              <FolderOpen size={13} />
              <span>导入文件</span>
            </button>
            <button type="button" className="nf-partner-pill-btn" onClick={() => importSkill('directory')}>
              <FolderOpen size={13} />
              <span>导入目录</span>
            </button>
          </div>
        </div>

        <div className="nf-list-card">
          <div className="nf-list-row">
            <div className="nf-list-left">
              <span className="nf-list-ico"><FolderOpen size={16} /></span>
              <div className="nf-list-body">
                <span className="nf-list-title">加载本机共享技能目录（~/.agents/skills）</span>
                <span className="nf-list-desc">开启后自动识别电脑上已安装的通用技能（如微信读书、ego-browser 等）</span>
              </div>
            </div>
            <Toggle
              checked={includeSharedSkills}
              label="加载本机共享技能"
              onChange={onToggleSharedSkills}
            />
          </div>
        </div>
      </div>

      <div className="nf-cindy-sec">
        <div className="nf-cindy-sec-head">
          <h3 className="nf-cindy-sec-title">已安装技能（{filtered.length}）</h3>
          <SegmentedControl
            ariaLabel="筛选技能"
            value={scopeFilter}
            onChange={setScopeFilter}
            options={[
              ['all', `全部 (${skills.length})`],
              ['mine', `我的与内置 (${skills.filter(s => s.source !== 'shared').length})`],
              ['shared', `本机共享 (${skills.filter(s => s.source === 'shared').length})`],
            ]}
          />
        </div>

        <div className="nf-list-card">
          {filtered.length === 0 ? (
            <div className="nf-list-row is-compact">
              <span className="nf-list-desc">
                {scopeFilter === 'shared' && !includeSharedSkills
                  ? '尚未开启加载本机共享技能目录，打开上方开关即可识别。'
                  : '暂无匹配的技能，点击右上角「新建技能」或「导入文件」添加。'}
              </span>
            </div>
          ) : (
            filtered.map(s => (
              <div
                key={`${s.name}:${s.source}`}
                role="button"
                tabIndex={0}
                className="nf-list-row is-clickable"
                onClick={() => openEdit(s)}
                onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') openEdit(s) }}
              >
                <div className="nf-list-left">
                  <span className="nf-list-ico"><BookOpen size={16} /></span>
                  <div className="nf-list-body">
                    <div className="nf-list-title-line">
                      <span className="nf-list-title">{s.name}</span>
                      <span className="nf-list-badge">{sourceLabel(s.source)}{s.hasOverride ? ' · 覆盖' : ''}</span>
                    </div>
                    <span className="nf-list-desc">{s.description || '点击查看与编辑 SKILL.md 指令'}</span>
                  </div>
                </div>
                <div className="nf-list-right">
                  <span onClick={e => e.stopPropagation()}>
                    <Toggle
                      checked={s.enabled !== false}
                      label={`启用技能 ${s.name}`}
                      onChange={v => onToggleSkill?.(s, v)}
                    />
                  </span>
                  <ChevronRight size={16} className="nf-list-chev" />
                </div>
              </div>
            ))
          )}
        </div>
      </div>

      {/* Focused Skill Editor Radix Dialog */}
      <Dialog.Root open={!!editing} onOpenChange={open => { if (!open) setEditing(null) }}>
        <Dialog.Portal>
          <Dialog.Overlay className="nf-radix-backdrop" />
          <Dialog.Content className="nf-radix-dialog nf-settings-dialog">
            <div className="nf-sd-head">
              <div>
                <Dialog.Title className="nf-sd-title">
                  {editing?.isNew ? '新建技能（SKILL.md）' : `编辑技能：${editing?.name || ''}`}
                </Dialog.Title>
                <div className="nf-sd-sub">保存后即时热生效，所有伙伴与对话均可自动按需触发</div>
              </div>
              <Dialog.Close asChild>
                <button type="button" className="nf-sd-close" aria-label="关闭"><X size={16} /></button>
              </Dialog.Close>
            </div>

            {editing && (
              <div className="nf-sd-body">
                <div className="nf-skill-form-grid">
                  <label>
                    <span>技能名称</span>
                    <input
                      value={editing.name}
                      readOnly={!editing.isNew}
                      onChange={e => setEditing(f => ({ ...f, name: e.target.value }))}
                      placeholder="例如：公众号排版"
                    />
                  </label>
                  <label>
                    <span>生效范围</span>
                    <select value={editing.scope} onChange={e => setEditing(f => ({ ...f, scope: e.target.value }))}>
                      <option value="global">全局（所有工作区）</option>
                      <option value="space">仅当前工作区（{noe.space?.name || '当前'}）</option>
                    </select>
                  </label>
                </div>
                <label className="nf-skill-field">
                  <span>触发说明（什么时候启用此技能）</span>
                  <input
                    value={editing.description}
                    onChange={e => setEditing(f => ({ ...f, description: e.target.value }))}
                    placeholder="一句话说明该技能解决什么问题"
                  />
                </label>
                <label className="nf-skill-field">
                  <span>SKILL.md 指令正文</span>
                  <textarea
                    rows={10}
                    value={editing.body}
                    onChange={e => setEditing(f => ({ ...f, body: e.target.value }))}
                    placeholder="写出具体的操作步骤、输出规范与禁忌…"
                  />
                </label>
              </div>
            )}

            <div className="nf-sd-foot">
              <div className="nf-sd-foot-left">
                {editing && !editing.isNew && ['global', 'space'].includes(editing.source) && (
                  <button type="button" className="nf-btn-soft danger" onClick={deleteSkill}>
                    <Trash2 size={12} />{editing.hasOverride ? '恢复默认' : '删除'}
                  </button>
                )}
              </div>
              <div className="nf-sd-foot-right">
                <button type="button" className="nf-btn-soft" onClick={() => setEditing(null)}>取消</button>
                <button type="button" className="nf-btn-pill-primary" disabled={saving} onClick={saveSkill}>
                  {saving ? '保存中…' : '保存'}
                </button>
              </div>
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </div>
  )
}
