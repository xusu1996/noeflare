import { IconAtlas } from '../AppIcon.jsx'
import { AtlasView } from '../AtlasView.jsx'
import { registerUIPlugin } from '../workbench/registry.js'

registerUIPlugin({
  id: 'ui-plugin-system-atlas',
  name: '系统图鉴',
  description: '向主导航与全屏舞台注册实时代码扫描驱动的工程图鉴视图。',
  slots: ['sidebar.nav', 'full.view'],
  kernelPlugins: [],
  nav: [
    { id: 'atlas', label: '系统图鉴', order: 40, icon: IconAtlas, mode: 'atlas', matchModes: ['atlas'] },
  ],
  fullViews: [
    { mode: 'atlas', component: AtlasView },
  ],
})
