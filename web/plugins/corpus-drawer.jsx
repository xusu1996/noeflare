import React from 'react'
import { IconCorpus } from '../AppIcon.jsx'
import { GalleryView } from '../GalleryView.jsx'
import { fmtShortcut } from '../platform.js'
import { registerUIPlugin } from '../workbench/registry.js'

registerUIPlugin({
  id: 'ui-plugin-corpus-drawer',
  name: '统一语料库与抽屉',
  description: '注册「语料库」导航、写作台右侧语料抽屉插槽、全屏语料总库视图与对话轨迹入库徽章。',
  slots: ['sidebar.nav', 'canvas.drawer', 'full.view', 'chat.trace'],
  kernelPlugins: ['plugin-corpus-cite'],
  nav: [
    { id: 'corpus', label: '语料库', order: 30, icon: IconCorpus, mode: 'corpus', matchModes: ['corpus'], countKey: 'corpus' },
  ],
  canvasDrawers: [
    { id: 'corpus', label: '语料', icon: IconCorpus },
  ],
  fullViews: [
    { mode: 'corpus', component: GalleryView },
  ],
  traceRenderers: [
    {
      id: 'trace-corpus-add',
      match: s => s.name === 'corpus.add' || s.name === 'corpus_add',
      render: (s, idx) => (
        <div key={idx} className={'nf-trace-item nf-trace-skill' + (s.ok ? '' : ' err')}>
          <IconCorpus size={12} />
          <span>{s.summary || '已收录至语料库'}</span>
        </div>
      ),
    },
  ],
  commands: [
    { id: 'corpus.search', label: '检索语料', shortcut: fmtShortcut('⌥⇧L') },
  ],
})
