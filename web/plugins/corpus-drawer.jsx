import React from 'react'
import { Layers } from 'lucide-react'
import { registerUIPlugin } from '../workbench/registry.js'

registerUIPlugin({
  id: 'ui-plugin-corpus-drawer',
  name: '记忆流对话轨迹',
  description: '注册记忆流收录的对话轨迹徽章渲染。',
  slots: ['chat.trace'],
  kernelPlugins: ['plugin-memory-stream', 'plugin-corpus-cite'],
  traceRenderers: [
    {
      id: 'trace-memory-capture',
      match: s => {
        const n = String(s.name || '').replace(/_/g, '.')
        return n === 'corpus.add' || n === 'memory.capture'
      },
      render: (s, idx) => (
        <div key={idx} className={'nf-trow' + (s.ok ? '' : ' is-soft-err')}>
          <span className="nf-trow-ico"><Layers size={13} /></span>
          <span className="nf-trow-main">
            <span className="nf-trow-kind">记忆流</span>
            <span className="nf-trow-sep">·</span>
            <span className="nf-trow-desc">{s.summary || '已收录至记忆流'}</span>
          </span>
        </div>
      ),
    },
  ],
})
