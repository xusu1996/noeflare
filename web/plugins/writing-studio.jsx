import React from 'react'
import { FileText } from 'lucide-react'
import { IconWorks } from '../AppIcon.jsx'
import { GalleryView } from '../GalleryView.jsx'
import { dialog } from '../ui.js'
import { fileManagerName, fmtShortcut } from '../platform.js'
import { workCategoryOf } from '../corpus-utils.js'
import { registerUIPlugin } from '../workbench/registry.js'
import { getPluginHost } from '../workbench/plugin-host.js'

registerUIPlugin({
  id: 'ui-plugin-writing-studio',
  name: '作品库与写作台',
  description: '注册作品库导航与总览、文稿标签策略、统一文稿上下文菜单与编辑器辅助工具。',
  slots: ['sidebar.nav', 'canvas.tab', 'full.view', 'chat.trace', 'work.menu', 'editor.tool'],
  kernelPlugins: ['plugin-workspace-works'],
  nav: [
    { id: 'works', label: '作品库', order: 15, icon: IconWorks, mode: 'works', matchModes: ['works'], countKey: 'articles' },
  ],
  canvasTabs: [
    { type: 'work', label: '未命名文稿', icon: FileText, supportsCorpusDrawer: true },
  ],
  fullViews: [
    { mode: 'works', component: GalleryView },
  ],
  workMenus: [
    {
      id: 'work-rename',
      group: 'organize',
      order: 10,
      label: '重命名…',
      icon: 'pencil',
      onClick: async ctx => {
        const w = ctx.work
        if (!w) return
        const next = await dialog('重命名文稿', '将同时更新正文标题与本地磁盘文件名。', '保存', w.title || '')
        if (!next?.trim()) return
        await ctx.host.works.rename(w, next.trim())
      },
    },
    {
      id: 'work-move-space',
      group: 'organize',
      order: 20,
      label: '移动到文件夹…',
      icon: 'folder',
      when: ctx => !!(ctx.host.isConnected() && ctx.host.spaces.list().filter(s => s.available !== false).length > 1),
      onClick: ctx => ctx.host.works.moveToSpace(ctx.work),
    },
    {
      id: 'work-category',
      group: 'organize',
      order: 25,
      label: '作品分类',
      icon: 'sliders',
      children: ctx => {
        const curCat = workCategoryOf(ctx.work?.kind)
        return [
          { label: '文章', icon: 'file-text', checked: curCat === 'article', onClick: () => ctx.host.works.assignKind(ctx.work, 'article') },
          { label: '图文', icon: 'image', checked: curCat === 'image_text', onClick: () => ctx.host.works.assignKind(ctx.work, 'image_text') },
          { label: '视频', icon: 'mic', checked: curCat === 'video', onClick: () => ctx.host.works.assignKind(ctx.work, 'video') },
          { label: '短文', icon: 'message-circle', checked: curCat === 'short_post', onClick: () => ctx.host.works.assignKind(ctx.work, 'short_post') },
        ]
      },
    },
    {
      id: 'work-topic',
      group: 'organize',
      order: 30,
      label: '打标签',
      icon: 'hash',
      onClick: ctx => {
        const groups = ctx.groups || [...new Set([...ctx.host.works.gallery(), ...ctx.host.corpus.list()].map(x => x.topic).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'zh-CN'))
        return ctx.host.works.assignTopic(ctx.work, groups)
      },
    },
    {
      id: 'work-duplicate',
      group: 'transform',
      order: 10,
      label: '复制为新稿',
      icon: 'copy',
      onClick: ctx => ctx.host.works.create(ctx.work?.kind || 'article', ctx.work),
    },
    {
      id: 'work-history',
      group: 'system',
      order: 10,
      label: '历史版本…',
      icon: 'history',
      when: ctx => !!(ctx.host.isConnected() && ctx.work?.hlink?.id && !ctx.work?.unmaterialized),
      onClick: ctx => ctx.host.works.versions(ctx.work, ctx.anchor),
    },
    {
      id: 'work-reveal',
      group: 'system',
      order: 30,
      label: `在 ${fileManagerName} 中显示`,
      icon: 'folder-open',
      when: ctx => !!(ctx.work?.hlink?.rel && !ctx.work?.unmaterialized),
      onClick: ctx => {
        const sid = ctx.work.hlink.spaceId || ctx.work.spaceId || ctx.host.spaces.current()?.id
        const sp = ctx.host.spaces.list().find(s => s.id === sid)
        if (sp?.path) ctx.host.system.revealPath(`${sp.path}/${ctx.work.hlink.rel}`)
      },
    },
    {
      id: 'work-conflict',
      group: 'system',
      order: 40,
      label: '处理同步冲突…',
      icon: 'restore',
      when: ctx => !!ctx.work?.herror,
      onClick: ctx => ctx.host.works.conflict(ctx.work),
    },
    {
      id: 'work-delete',
      group: 'danger',
      order: 90,
      label: '删除文稿',
      icon: 'trash',
      cls: 'danger',
      onClick: async ctx => {
        if (await ctx.host.works.delete(ctx.work) && ctx.onAfterDelete) ctx.onAfterDelete()
      },
    },
  ],
  editorTools: [
    {
      id: 'editor-outline',
      group: '编辑辅助',
      order: 10,
      label: '文章大纲',
      icon: 'list',
      onClick: ctx => ctx.host.editor.outline(),
    },
    {
      id: 'editor-find',
      group: '编辑辅助',
      order: 20,
      label: '查找与替换',
      icon: 'search',
      detail: fmtShortcut('⌘F'),
      onClick: ctx => ctx.host.editor.find(),
    },
    {
      id: 'editor-toggle-kind',
      group: '编辑辅助',
      order: 30,
      label: ctx => (ctx.work?.kind === 'script' || ctx.work?.kind === 'video') ? '切回文章模式' : '切换为口播计时模式',
      icon: 'mic',
      onClick: ctx => ctx.host.editor.toggleKind(),
    },
    {
      id: 'editor-snapshot',
      group: '版本与校对',
      order: 10,
      label: '留存当前版本快照',
      icon: 'save',
      detail: fmtShortcut('⇧⌘S'),
      when: ctx => !!(ctx.host.isConnected() && ctx.work?.hlink?.id && !ctx.work?.unmaterialized),
      onClick: ctx => ctx.host.works.saveSnapshot(ctx.work),
    },
    {
      id: 'editor-history',
      group: '版本与校对',
      order: 20,
      label: '历史版本…',
      icon: 'history',
      when: ctx => !!(ctx.host.isConnected() && ctx.work?.hlink?.id && !ctx.work?.unmaterialized),
      onClick: ctx => ctx.host.works.versions(ctx.work, ctx.anchor),
    },
    {
      id: 'editor-rename',
      group: '文稿管理',
      order: 10,
      label: '重命名…',
      icon: 'pencil',
      onClick: async ctx => {
        const w = ctx.work
        if (!w) return
        const next = await dialog('重命名文稿', '将同时更新正文标题与本地磁盘文件名。', '保存', w.title || '')
        if (!next?.trim()) return
        await ctx.host.works.rename(w, next.trim())
      },
    },
    {
      id: 'editor-move-space',
      group: '文稿管理',
      order: 20,
      label: '移动到文件夹…',
      icon: 'folder',
      when: ctx => !!(ctx.host.isConnected() && ctx.host.spaces.list().filter(s => s.available !== false).length > 1),
      onClick: ctx => ctx.host.works.moveToSpace(ctx.work),
    },
    {
      id: 'editor-topic',
      group: '文稿管理',
      order: 30,
      label: '打标签',
      icon: 'hash',
      onClick: ctx => {
        const groups = [...new Set([...ctx.host.works.gallery(), ...ctx.host.corpus.list()].map(x => x.topic).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'zh-CN'))
        return ctx.host.works.assignTopic(ctx.work, groups)
      },
    },
    {
      id: 'editor-reveal',
      group: '文稿管理',
      order: 50,
      label: `在 ${fileManagerName} 中显示`,
      icon: 'folder-open',
      when: ctx => !!(ctx.work?.hlink?.rel && !ctx.work?.unmaterialized),
      onClick: ctx => {
        const sid = ctx.work.hlink.spaceId || ctx.work.spaceId || ctx.host.spaces.current()?.id
        const sp = ctx.host.spaces.list().find(s => s.id === sid)
        if (sp?.path) ctx.host.system.revealPath(`${sp.path}/${ctx.work.hlink.rel}`)
      },
    },
    {
      id: 'editor-delete',
      group: '文稿管理',
      order: 90,
      label: '删除文稿',
      icon: 'trash',
      cls: 'danger',
      onClick: async ctx => {
        if (await ctx.host.works.delete(ctx.work) && ctx.onAfterDelete) ctx.onAfterDelete()
      },
    },
  ],
  traceRenderers: [
    {
      id: 'trace-work-create',
      match: s => (s.name === 'work.create' || s.name === 'work_create') && s.ok && !!(s.result?.workId || s.result?.id),
      render: (s, idx, r) => {
        const workId = s.result.workId || s.result.id
        const title = s.result.title || '新文稿'
        const isPartner = String(r?.g?.spaceId || '').startsWith('partner:')
        return (
          <button
            key={idx}
            type="button"
            className="nf-trow"
            onClick={() => {
              const host = getPluginHost()
              const spaceId = s.result.spaceId || (isPartner ? host.workbench.spaceId : undefined)
              window.dispatchEvent(new CustomEvent('open-article-tab', {
                detail: { workId, spaceId, title },
              }))
            }}
          >
            <span className="nf-trow-ico"><FileText size={13} /></span>
            <span className="nf-trow-main">
              <span className="nf-trow-kind">新建文稿</span>
              <span className="nf-trow-sep">·</span>
              <span className="nf-trow-desc nf-trow-link">《{title}》</span>
            </span>
          </button>
        )
      },
    },
  ],
  commands: [
    { id: 'work.create', label: '新创作（选择媒介）', shortcut: fmtShortcut('⌘N'), onRun: wb => wb.openNewCreation?.() },
    { id: 'mode.works', label: '打开作品库', onRun: wb => wb.setMode?.('works') },
  ],
})
