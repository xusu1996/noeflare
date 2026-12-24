import React from 'react'
import { FileText, Plus, ArrowUpRight } from 'lucide-react'
import { IconWorks } from '../AppIcon.jsx'
import { noe } from '../hearth.js'
import { assertSpace } from '../noe-store.js'
import { GalleryView } from '../GalleryView.jsx'
import { NewTabPanel } from '../NewTabPanel.jsx'
import { fmtShortcut } from '../platform.js'
import { registerUIPlugin } from '../workbench/registry.js'

registerUIPlugin({
  id: 'ui-plugin-writing-studio',
  name: '写作台与文章库',
  description: '注册「文章库」导航、文章标签页（启用右侧语料抽屉）、新标签启动器、新建文稿轨迹卡片与全屏作品库视图。',
  slots: ['sidebar.nav', 'canvas.tab', 'full.view', 'chat.trace'],
  kernelPlugins: ['plugin-workspace-works'],
  nav: [
    { id: 'works', label: '文章库', order: 20, icon: IconWorks, mode: 'works', matchModes: ['works'], countKey: 'articles' },
  ],
  canvasTabs: [
    { type: 'work', label: '未命名文章', icon: FileText, supportsCorpusDrawer: true },
    { type: 'newtab', label: '新标签页', icon: Plus, supportsCorpusDrawer: false, component: NewTabPanel },
  ],
  fullViews: [
    { mode: 'works', component: GalleryView },
  ],
  traceRenderers: [
    {
      id: 'trace-work-create',
      match: s => (s.name === 'work.create' || s.name === 'work_create') && s.ok && !!s.result?.workId,
      render: (s, idx, r) => (
        <div key={idx} className="nf-trace-item">
          <button type="button" className="nf-trace-link" onClick={() => { if (r?.g) assertSpace(r.g); return noe.openWork(s.result.workId) }}>
            <ArrowUpRight size={12} />已新建并打开《{s.result.title}》
          </button>
        </div>
      ),
    },
  ],
  commands: [
    { id: 'work.create', label: '新建文章标签页', shortcut: fmtShortcut('⇧⌘N') },
    { id: 'canvas.newTab', label: '打开新标签启动器', shortcut: fmtShortcut('⌘T') },
  ],
})
