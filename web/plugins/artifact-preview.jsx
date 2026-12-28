import { FileImage } from 'lucide-react'
import { ArtifactPane } from '../ArtifactPane.jsx'
import { registerUIPlugin } from '../workbench/registry.js'

registerUIPlugin({
  id: 'ui-plugin-artifact-preview',
  name: '文件与产物预览',
  description: '向画布标签栏注册主窗口同进程文件与 AI 产物预览插件（SVG、图片、视频、HTML、PDF 与代码），零跨进程闪烁。',
  slots: ['canvas.tab'],
  kernelPlugins: ['plugin-research-env'],
  canvasTabs: [
    { type: 'artifact', label: '文件预览', icon: FileImage, supportsCorpusDrawer: false, component: ArtifactPane },
  ],
})
