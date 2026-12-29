import { BarChart3 } from 'lucide-react'
import { DataWorkspaceView } from '../components/DataWorkspaceView.tsx'
import { registerUIPlugin } from '../workbench/registry.js'

registerUIPlugin({
  id: 'ui-plugin-media-data',
  name: '渠道与数据资产',
  description: '注册「数据」一级模块页：自媒体多平台渠道账号管理、每日 AI 自动搜集与作品分发表现明细。',
  slots: ['sidebar.nav', 'full.view'],
  kernelPlugins: ['plugin-channels-analytics'],
  nav: [
    { id: 'data', label: '数据', order: 25, icon: BarChart3, mode: 'data', matchModes: ['data'] },
  ],
  fullViews: [
    { mode: 'data', component: DataWorkspaceView },
  ],
  commands: [
    { id: 'mode.data', label: '打开渠道与作品数据', onRun: wb => wb.setMode?.('data') },
  ],
})
