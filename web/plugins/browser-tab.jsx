import { Globe } from 'lucide-react'
import { BrowserPane } from '../BrowserPane.jsx'
import { registerUIPlugin } from '../workbench/registry.js'

registerUIPlugin({
  id: 'ui-plugin-browser-tab',
  name: '内置浏览器',
  description: '向画布标签栏注册常驻多标签 WebView 浏览器插件，支持网页划选一键收入统一语料库。',
  slots: ['canvas.tab'],
  kernelPlugins: ['plugin-research-env'],
  canvasTabs: [
    { type: 'web', label: '网页', icon: Globe, supportsCorpusDrawer: false, component: BrowserPane },
  ],
})
