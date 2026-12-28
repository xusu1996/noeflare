import { Clock, Globe } from 'lucide-react'
import { BrowserPane } from '../BrowserPane.jsx'
import { AutomationView } from '../components/AutomationView.tsx'
import { registerUIPlugin } from '../workbench/registry.js'

registerUIPlugin({
  id: 'ui-plugin-browser-tab',
  name: '内置浏览器与自动化',
  description: '向顶部导航注册独立的「自动化」巡检模块，并为伙伴右侧多标签面板提供内置浏览器组件。',
  slots: ['sidebar.nav', 'canvas.tab', 'full.view'],
  kernelPlugins: ['plugin-research-env', 'plugin-automation'],
  nav: [
    { id: 'automation', label: '自动化', order: 30, icon: Clock, mode: 'automation', matchModes: ['automation'], countKey: 'automations' },
  ],
  canvasTabs: [
    { type: 'web', label: '网页', icon: Globe, supportsCorpusDrawer: false, component: BrowserPane },
  ],
  fullViews: [
    { mode: 'automation', component: AutomationView },
  ],
})
