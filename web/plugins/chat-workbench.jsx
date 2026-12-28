import React from 'react'
import { Zap, Plug, Globe } from 'lucide-react'
import { IconNewChat, IconSubagent } from '../AppIcon.jsx'
import { SubagentRoleBadge } from '../TraceWidgets.jsx'
import { fmtShortcut } from '../platform.js'
import { registerUIPlugin } from '../workbench/registry.js'

registerUIPlugin({
  id: 'ui-plugin-chat-workbench',
  name: '对话协作工作台',
  description: '注册「新会话」主导航入口及可插拔工作轨迹行（技能、研究子智能体、MCP 工具与网页调用）。',
  slots: ['sidebar.nav', 'chat.trace'],
  kernelPlugins: ['plugin-core-runtime', 'plugin-subagent-mcp'],
  nav: [
    { id: 'new-work', label: '新创作', order: 10, icon: IconNewChat, shortcut: fmtShortcut('⌘N'), action: 'new-work' },
  ],
  traceRenderers: [
    {
      id: 'trace-skill',
      match: s => s.name === 'skill.load' || s.name === 'skill_load',
      render: (s, idx) => {
        const skillName = s.result?.name || s.args?.name || s.summary || '技能'
        return (
          <div key={idx} className={'nf-trow' + (s.ok ? '' : ' is-soft-err')}>
            <span className="nf-trow-ico"><Zap size={13} /></span>
            <span className="nf-trow-main">
              <span className="nf-trow-kind">写作技能</span>
              <span className="nf-trow-sep">·</span>
              <span className="nf-trow-desc">{s.ok ? skillName : `${skillName}（加载失败）`}</span>
            </span>
          </div>
        )
      },
    },
    {
      id: 'trace-subagent',
      match: s => {
        const n = String(s.name || '').replace(/_/g, '.')
        return n === 'subagent.research' || n.startsWith('subagent.')
      },
      render: (s, idx) => {
        const clean = String(s.summary || '已完成独立协作').replace(/^(?:派发|续聊)子智能体[：:\s]*/, '')
        const role = s.args?.role || s.result?.role || s.role || ''
        const roleName = s.result?.roleName || s.args?.roleName || s.roleName || ''
        return (
          <div key={idx} className={'nf-trow' + (s.ok ? '' : ' is-soft-err')}>
            <span className="nf-trow-ico"><IconSubagent size={13} /></span>
            <span className="nf-trow-main">
              <SubagentRoleBadge role={role} roleName={roleName} toolName={s.name} />
              <span className="nf-trow-sep">·</span>
              <span className="nf-trow-desc">{clean}</span>
            </span>
          </div>
        )
      },
    },
    {
      id: 'trace-mcp',
      match: s => String(s.name || '').startsWith('mcp.'),
      render: (s, idx) => (
        <div key={idx} className={'nf-trow' + (s.ok ? '' : ' is-soft-err')}>
          <span className="nf-trow-ico"><Plug size={13} /></span>
          <span className="nf-trow-main">
            <span className="nf-trow-kind">扩展工具</span>
            <span className="nf-trow-sep">·</span>
            <span className="nf-trow-desc">{s.summary || s.name}</span>
          </span>
        </div>
      ),
    },
    {
      id: 'trace-web',
      match: s => s.name === 'web.fetch' || s.name === 'web_fetch',
      render: (s, idx) => (
        <div key={idx} className={'nf-trow' + (s.ok ? '' : ' is-soft-err')}>
          <span className="nf-trow-ico"><Globe size={13} /></span>
          <span className="nf-trow-main">
            <span className="nf-trow-kind">抓取网页</span>
            <span className="nf-trow-sep">·</span>
            <span className="nf-trow-desc">{String(s.summary || s.args?.url || '').replace(/^抓取网页\s*/, '')}</span>
          </span>
        </div>
      ),
    },
  ],
  commands: [
    { id: 'chat.new', label: '新建会话', shortcut: fmtShortcut('⌘N'), onRun: wb => wb.createNewSession?.() },
  ],
})
