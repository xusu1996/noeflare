import React from 'react'
import { Zap, Plug, Globe } from 'lucide-react'
import { IconNewChat, IconSubagent } from '../AppIcon.jsx'
import { fmtShortcut } from '../platform.js'
import { registerUIPlugin } from '../workbench/registry.js'

registerUIPlugin({
  id: 'ui-plugin-chat-workbench',
  name: '对话协作工作台',
  description: '注册「新会话」主导航入口及可插拔工作轨迹卡片（技能徽章、研究子智能体、MCP 工具与网页调用）。',
  slots: ['sidebar.nav', 'chat.trace'],
  kernelPlugins: ['plugin-core-runtime', 'plugin-subagent-mcp'],
  nav: [
    { id: 'new-chat', label: '新会话', order: 10, icon: IconNewChat, shortcut: fmtShortcut('⌘N'), action: 'home' },
  ],
  traceRenderers: [
    {
      id: 'trace-skill',
      match: s => s.name === 'skill.load' || s.name === 'skill_load',
      render: (s, idx) => {
        const skillName = s.result?.name || s.args?.name || s.summary || '技能'
        return (
          <div key={idx} className={'nf-trace-item nf-trace-skill' + (s.ok ? '' : ' err')}>
            <Zap size={12} />
            <span>{s.ok ? `已加载技能：${skillName}` : `技能加载失败：${skillName}`}</span>
          </div>
        )
      },
    },
    {
      id: 'trace-subagent',
      match: s => s.name === 'subagent.research' || s.name === 'subagent_research',
      render: (s, idx) => (
        <div key={idx} className={'nf-trace-item nf-trace-skill' + (s.ok ? '' : ' err')}>
          <IconSubagent size={12} />
          <span>{s.summary || '研究子智能体已完成独立调研'}</span>
        </div>
      ),
    },
    {
      id: 'trace-mcp',
      match: s => String(s.name || '').startsWith('mcp.'),
      render: (s, idx) => (
        <div key={idx} className={'nf-trace-item nf-trace-skill' + (s.ok ? '' : ' err')}>
          <Plug size={12} />
          <span>{s.summary || s.name}</span>
        </div>
      ),
    },
    {
      id: 'trace-web',
      match: s => s.name === 'web.fetch' || s.name === 'web_fetch',
      render: (s, idx) => (
        <div key={idx} className={'nf-trace-item' + (s.ok ? '' : ' err')}>
          <Globe size={12} />
          <span className="nf-trace-sum">{s.summary || s.args?.url || '抓取网页'}</span>
        </div>
      ),
    },
  ],
  commands: [
    { id: 'chat.new', label: '新建会话', shortcut: fmtShortcut('⌘N') },
  ],
})
