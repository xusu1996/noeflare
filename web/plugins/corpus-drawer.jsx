import React from 'react'
import { IconCorpus } from '../AppIcon.jsx'
import { CorpusDrawer } from '../CorpusDrawer.jsx'
import { GalleryView } from '../GalleryView.jsx'
import { fmtShortcut } from '../platform.js'
import { registerUIPlugin } from '../workbench/registry.js'

registerUIPlugin({
  id: 'ui-plugin-corpus-drawer',
  name: '统一语料库与抽屉',
  description: '注册「语料库」导航、写作台右侧语料抽屉插槽、全屏语料总库视图、引用核查工具与对话轨迹入库徽章。',
  slots: ['sidebar.nav', 'canvas.drawer', 'full.view', 'chat.trace', 'work.menu', 'editor.tool'],
  kernelPlugins: ['plugin-corpus-cite'],
  nav: [
    { id: 'corpus', label: '语料库', order: 20, icon: IconCorpus, mode: 'corpus', matchModes: ['corpus'], countKey: 'corpus' },
  ],
  canvasDrawers: [
    { id: 'corpus', label: '语料', icon: IconCorpus, component: CorpusDrawer },
  ],
  fullViews: [
    { mode: 'corpus', component: GalleryView },
  ],
  workMenus: [
    {
      id: 'cite-check',
      group: 'system',
      order: 20,
      label: '核对全文引用',
      icon: 'check-circle',
      when: ctx => !!(ctx.host.isConnected() && ctx.work?.hlink?.id && !ctx.work?.unmaterialized),
      onClick: ctx => ctx.host.works.checkCites(ctx.work),
    },
  ],
  editorTools: [
    {
      id: 'editor-cite-check',
      group: '版本与校对',
      order: 30,
      label: '核对全文引用',
      icon: 'check-circle',
      when: ctx => !!(ctx.host.isConnected() && ctx.work?.hlink?.id && !ctx.work?.unmaterialized),
      onClick: ctx => ctx.host.works.checkCites(ctx.work),
    },
  ],
  traceRenderers: [
    {
      id: 'trace-corpus-add',
      match: s => s.name === 'corpus.add' || s.name === 'corpus_add',
      render: (s, idx) => (
        <div key={idx} className={'nf-trow' + (s.ok ? '' : ' is-soft-err')}>
          <span className="nf-trow-ico"><IconCorpus size={13} /></span>
          <span className="nf-trow-main">
            <span className="nf-trow-kind">语料库</span>
            <span className="nf-trow-sep">·</span>
            <span className="nf-trow-desc">{s.summary || '已收录至语料库'}</span>
          </span>
        </div>
      ),
    },
  ],
  commands: [
    { id: 'corpus.search', label: '检索语料', shortcut: fmtShortcut('⌥⇧L'), onRun: wb => wb.focusCorpusSearch?.() },
  ],
})
