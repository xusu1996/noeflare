import React, { useEffect, useMemo, useState } from 'react'
import { createRoot } from 'react-dom/client'
import * as Dialog from '@radix-ui/react-dialog'
import { Send, Sparkles, Image as ImageIcon, X, Check, CheckCircle2, AlertCircle, Globe, Loader2, RotateCcw } from 'lucide-react'
import { getPluginHost } from '../workbench/plugin-host.js'
import { noe } from '../hearth.js'
import { used } from '../editor.js'
import { plainText, exportMarkdown, fromMarkdown } from '../markdown.js'
import { toast, openMenu, run } from '../ui.js'
import { fileManagerName } from '../platform.js'
import { registerUIPlugin, getExporters } from '../workbench/registry.js'

const escHtml = s => String(s ?? '')
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;')

function renderInlineHtml(nodes = []) {
  return (nodes || []).map(n => {
    if (!n) return ''
    if (n.type === 'hardBreak') return '<br>'
    if (n.type !== 'text') return ''
    let txt = escHtml(n.text || '')
    for (const m of n.marks || []) {
      if (m.type === 'bold') txt = `<strong>${txt}</strong>`
      else if (m.type === 'italic') txt = `<em>${txt}</em>`
      else if (m.type === 'underline') txt = `<u>${txt}</u>`
      else if (m.type === 'strike') txt = `<s>${txt}</s>`
      else if (m.type === 'code') txt = `<code>${txt}</code>`
      else if (m.type === 'highlight') txt = `<mark>${txt}</mark>`
      else if (m.type === 'corpusMark' || m.type === 'shijuMark') txt = `<span class="cite-mark">${txt}</span>`
      else if (m.type === 'link' && /^https?:\/\//i.test(m.attrs?.href || '')) {
        txt = `<a href="${escHtml(m.attrs.href)}">${txt}</a>`
      }
    }
    return txt
  }).join('')
}

function renderBlocksHtml(nodes = []) {
  return (nodes || []).map(node => {
    if (!node) return ''
    switch (node.type) {
      case 'heading': {
        const lv = Math.max(1, Math.min(3, Number(node.attrs?.level) || 2))
        return `<h${lv}>${renderInlineHtml(node.content)}</h${lv}>`
      }
      case 'paragraph':
        return `<p>${renderInlineHtml(node.content) || '&nbsp;'}</p>`
      case 'blockquote':
        return `<blockquote>${renderBlocksHtml(node.content)}</blockquote>`
      case 'callout':
        return `<div class="callout">${renderBlocksHtml(node.content)}</div>`
      case 'bulletList':
        return `<ul>${(node.content || []).map(li => `<li>${renderBlocksHtml(li.content)}</li>`).join('')}</ul>`
      case 'orderedList':
        return `<ol>${(node.content || []).map(li => `<li>${renderBlocksHtml(li.content)}</li>`).join('')}</ol>`
      case 'taskList':
        return `<ul class="tasks">${(node.content || []).map(li => {
          const mark = li.attrs?.checked ? '☑' : '☐'
          return `<li><span class="chk">${mark}</span><div>${renderBlocksHtml(li.content)}</div></li>`
        }).join('')}</ul>`
      case 'codeBlock': {
        const code = escHtml((node.content || []).map(x => x.text || '').join(''))
        return `<pre><code>${code}</code></pre>`
      }
      case 'horizontalRule':
        return '<hr>'
      case 'image': {
        const src = escHtml(node.attrs?.src || '')
        const alt = escHtml(node.attrs?.alt || '')
        return src ? `<figure><img src="${src}" alt="${alt}">${alt ? `<figcaption>${alt}</figcaption>` : ''}</figure>` : ''
      }
      case 'table': {
        const rows = (node.content || []).map(row => {
          const cells = (row.content || []).map(cell => {
            const tag = cell.type === 'tableHeader' ? 'th' : 'td'
            return `<${tag}>${renderBlocksHtml(cell.content)}</${tag}>`
          }).join('')
          return `<tr>${cells}</tr>`
        }).join('')
        return `<div class="table-wrap"><table><tbody>${rows}</tbody></table></div>`
      }
      default:
        return Array.isArray(node.content) ? renderBlocksHtml(node.content) : ''
    }
  }).join('\n')
}

export function buildArticleExportHtml(work, citations = [], opts = {}) {
  const host = getPluginHost()
  const title = host.works.name(work)
  const bodyHtml = renderBlocksHtml(work?.doc?.content || [])
  const dateStr = new Date().toLocaleDateString('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit' })
  const citeHtml = (opts.includeCitations !== false && Array.isArray(citations) && citations.length)
    ? `<section class="citations"><h2>引用出处与备注</h2>${citations.map((q, i) => {
        const meta = [q.originTitle || q.source, q.originUrl].filter(Boolean).join(' · ')
        return `<div class="cite-item"><p><strong>[${i + 1}]</strong> ${escHtml(q.text || '')}</p>${q.note ? `<p class="cite-note">备注：${escHtml(q.note)}</p>` : ''}${meta ? `<p class="cite-meta">${escHtml(meta)}</p>` : ''}</div>`
      }).join('')}</section>`
    : ''
  const isLongImage = opts.format === 'png'
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<title>${escHtml(title)}</title>
<style>
  * { box-sizing: border-box; }
  html, body {
    margin: 0; padding: 0;
    background: ${isLongImage ? '#f6f3ed' : '#ffffff'};
    color: #201e1a;
    font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif;
    -webkit-font-smoothing: antialiased;
  }
  .sheet {
    max-width: ${isLongImage ? '760px' : '740px'};
    margin: ${isLongImage ? '28px auto' : '0 auto'};
    padding: ${isLongImage ? '44px 48px 52px' : '24px 28px 36px'};
    background: #ffffff;
    ${isLongImage ? 'border-radius: 16px; box-shadow: 0 10px 32px rgba(28, 25, 20, 0.08); border: 1px solid #ebe6dc;' : ''}
  }
  header.doc-head {
    margin: 0 0 28px;
    padding-bottom: 18px;
    border-bottom: 1px solid #ebe6dc;
  }
  header.doc-head h1 {
    margin: 0 0 10px;
    font-size: 28px;
    line-height: 1.35;
    letter-spacing: -0.02em;
    color: #1c1914;
    font-family: "Songti SC", "STSong", "Source Han Serif SC", "Noto Serif SC", Georgia, serif;
  }
  .doc-meta {
    font-size: 12px;
    color: #827c72;
    display: flex;
    gap: 12px;
  }
  article.doc-body {
    font-size: 16px;
    line-height: 1.9;
    font-family: "Songti SC", "STSong", "Source Han Serif SC", "Noto Serif SC", "PingFang SC", serif;
    color: #26231e;
  }
  article.doc-body h1 { font-size: 22px; margin: 1.6em 0 0.6em; line-height: 1.4; }
  article.doc-body h2 { font-size: 19px; margin: 1.5em 0 0.6em; line-height: 1.45; }
  article.doc-body h3 { font-size: 17px; margin: 1.3em 0 0.5em; line-height: 1.5; }
  article.doc-body p { margin: 0 0 1.05em; word-break: break-word; }
  article.doc-body blockquote, article.doc-body .callout {
    margin: 1.2em 0;
    padding: 12px 18px;
    background: #faf7f2;
    border-left: 3px solid #c84b31;
    border-radius: 0 8px 8px 0;
    color: #4b463e;
  }
  article.doc-body ul, article.doc-body ol { margin: 0.7em 0 1.1em; padding-left: 1.6em; }
  article.doc-body li { margin: 0.3em 0; }
  article.doc-body ul.tasks { list-style: none; padding-left: 0.2em; }
  article.doc-body ul.tasks li { display: flex; gap: 8px; align-items: flex-start; }
  article.doc-body ul.tasks li .chk { color: #c84b31; flex: none; }
  article.doc-body code { font-family: "SF Mono", Menlo, monospace; font-size: 0.88em; background: #f3f1ec; padding: 1px 5px; border-radius: 4px; }
  article.doc-body pre { background: #f5f3ee; padding: 14px 16px; border-radius: 8px; overflow-x: auto; font-size: 13px; line-height: 1.6; }
  article.doc-body pre code { background: none; padding: 0; }
  article.doc-body mark { background: #fff0b8; padding: 0 2px; border-radius: 2px; }
  article.doc-body .cite-mark { border-bottom: 1.5px dotted #c84b31; }
  article.doc-body hr { border: 0; border-top: 1px solid #e6e0d5; margin: 1.8em 0; }
  article.doc-body figure { margin: 1.3em 0; text-align: center; }
  article.doc-body figure img { max-width: 100%; height: auto; border-radius: 8px; }
  article.doc-body figcaption { margin-top: 6px; font-size: 12px; color: #827c72; }
  article.doc-body .table-wrap { margin: 1.2em 0; overflow-x: auto; }
  article.doc-body table { width: 100%; border-collapse: collapse; font-size: 14px; font-family: -apple-system, "PingFang SC", sans-serif; }
  article.doc-body th, article.doc-body td { border: 1px solid #e2ddd3; padding: 8px 12px; text-align: left; }
  article.doc-body th { background: #f5f2eb; font-weight: 600; }
  section.citations { margin-top: 32px; padding-top: 18px; border-top: 1px solid #e6e0d5; font-family: -apple-system, "PingFang SC", sans-serif; }
  section.citations h2 { font-size: 14px; margin: 0 0 12px; color: #4b463e; }
  .cite-item { margin-bottom: 12px; font-size: 13px; line-height: 1.65; color: #3f3b34; }
  .cite-item p { margin: 0 0 3px; }
  .cite-note { color: #8b6232; font-size: 12px; }
  .cite-meta { color: #827c72; font-size: 12px; }
  footer.doc-foot { margin-top: 28px; padding-top: 12px; border-top: 1px solid #f0ebe2; font-size: 11px; color: #9c968b; display: flex; justify-content: space-between; font-family: -apple-system, "PingFang SC", sans-serif; }
</style>
</head>
<body>
  <div class="sheet">
    <header class="doc-head">
      <h1>${escHtml(title)}</h1>
      <div class="doc-meta">
        <span>${dateStr}</span>
        ${work?.kind === 'script' ? '<span>口播脚本</span>' : '<span>文稿</span>'}
        ${work?.topic ? `<span>#${escHtml(work.topic)}</span>` : ''}
      </div>
    </header>
    <article class="doc-body">
      ${bodyHtml}
    </article>
    ${citeHtml}
    <footer class="doc-foot">
      <span>Generated by NoefLare</span>
      <span>${work?.spaceName ? escHtml(work.spaceName) : ''}</span>
    </footer>
  </div>
</body>
</html>`
}

async function resolveExportWork(work) {
  const host = getPluginHost()
  const cur = host.works.current()
  if (!work) return cur
  if (work === cur) {
    host.editor.flushRaw()
    return work
  }
  if (work.remote && host.isConnected() && work.hlink?.id) {
    const sid = work.hlink.spaceId || work.spaceId || host.spaces.current()?.id
    const remote = await host.works.read(work.hlink.id, sid)
    let raw = String(remote.body || '')
    const heading = raw.match(/^\s*#\s+([^\n]+)(?:\n+|$)/)
    const title = heading ? heading[1].trim() : remote.title
    if (heading) raw = raw.slice(heading[0].length)
    return {
      ...work,
      title,
      doc: fromMarkdown(raw),
      sources: {},
      hlink: { spaceId: sid, id: remote.id, rel: remote.rel, version: remote.version },
    }
  }
  return work
}

export async function runExportDocument(work, format, opts = {}) {
  const host = getPluginHost()
  const target = await resolveExportWork(work)
  if (!target) { toast('没有可导出的文稿'); return }
  const contentText = plainText(target.doc)
  if (!contentText.trim() && !target.title?.trim()) {
    toast('当前文稿是空的，先写点内容再导出吧')
    return
  }
  const corpus = host.corpus.list()
  const citations = [...used(target.doc)]
    .map(id => target.sources?.[id] || corpus.find(q => q.id === id))
    .filter(Boolean)
  const spId = target.hlink?.spaceId || target.spaceId || host.spaces.current()?.id
  const sp = host.spaces.list().find(s => s.id === spId) || host.spaces.current()
  const sourceAbsPath = sp?.path && target.hlink?.rel ? `${sp.path}/${target.hlink.rel}` : ''
  const title = host.works.name(target)
  const formatLabel = { pdf: 'PDF 文档', png: 'PNG 长图', docx: 'Word 文档', html: 'HTML 网页', md: 'Markdown' }[format] || format
  if (format === 'pdf' || format === 'png') toast(`正在生成 ${formatLabel}…`)

  const res = await host.system.call('exportDocument', {
    format,
    title,
    doc: target.doc,
    citations,
    markdown: exportMarkdown(target, citations, opts.refs !== undefined ? !!opts.refs : citations.length > 0),
    html: buildArticleExportHtml({ ...target, spaceName: sp?.name || '' }, citations, { format, includeCitations: true }),
    spaceRoot: sp?.path || '',
    sourceAbsPath,
    targetPath: opts.targetPath || '',
  })
  if (res?.sameAsSource) {
    toast('原稿已实时保存在该位置，无需重复覆盖导出')
    return res
  }
  if (res?.cancelled || !res?.ok) return res
  toast(`已导出 ${formatLabel}（点击可在 ${fileManagerName} 查看）`)
  if (res.filePath && !opts.silent) {
    openMenu(opts.anchor || document.getElementById('editOptions') || document.body, [
      { label: `已保存 ${title}.${format}`, detail: `${Math.max(1, Math.round((res.bytes || 0) / 1024))} KB`, onClick: null },
      null,
      { label: `在 ${fileManagerName} 中显示`, icon: 'folder-open', onClick: () => host.system.revealPath(res.filePath) },
    ], true)
  }
  return res
}

registerUIPlugin({
  id: 'ui-plugin-exporters',
  name: '多格式交付导出',
  description: '遵循「一切皆插件」原则，向导出插槽与文稿菜单动态贡献 PDF、PNG 长图、Word (.docx)、HTML、Markdown 与 Obsidian 导出能力。',
  slots: ['work.exporter', 'work.menu', 'editor.tool', 'commands'],
  exporters: [
    {
      id: 'copy-plain',
      group: 'copy',
      order: 10,
      label: '复制纯文本',
      icon: 'copy',
      onClick: async ctx => {
        const w = await resolveExportWork(ctx.work)
        await ctx.host.system.copy(plainText(w.doc))
      },
    },
    {
      id: 'copy-md',
      group: 'copy',
      order: 20,
      label: '复制 Markdown',
      icon: 'code',
      onClick: async ctx => {
        const w = await resolveExportWork(ctx.work)
        const cites = ctx.host.works.resolveCorpus(w)
        await ctx.host.system.copy(exportMarkdown(w, cites, cites.length > 0))
      },
    },
    {
      id: 'export-pdf',
      group: 'file',
      order: 10,
      label: 'PDF 文档',
      icon: 'file-pdf',
      detail: '.pdf',
      onClick: ctx => runExportDocument(ctx.work, 'pdf', { anchor: ctx.anchor }),
    },
    {
      id: 'export-png',
      group: 'file',
      order: 20,
      label: '高清长图',
      icon: 'image',
      detail: '.png',
      onClick: ctx => runExportDocument(ctx.work, 'png', { anchor: ctx.anchor }),
    },
    {
      id: 'export-docx',
      group: 'file',
      order: 30,
      label: 'Word 文档',
      icon: 'file-text',
      detail: '.docx',
      onClick: ctx => runExportDocument(ctx.work, 'docx', { anchor: ctx.anchor }),
    },
    {
      id: 'export-html',
      group: 'file',
      order: 40,
      label: 'HTML 网页',
      icon: 'globe',
      detail: '.html',
      onClick: ctx => runExportDocument(ctx.work, 'html', { anchor: ctx.anchor }),
    },
    {
      id: 'export-md',
      group: 'file',
      order: 50,
      label: 'Markdown 副本',
      icon: 'download',
      detail: '.md',
      onClick: ctx => runExportDocument(ctx.work, 'md', { anchor: ctx.anchor }),
    },
    {
      id: 'export-obsidian',
      group: 'file',
      order: 70,
      label: '发送到 Obsidian 目录',
      icon: 'folder-open',
      when: ctx => !!ctx.host.system.prefs()?.obsidianVault,
      onClick: async ctx => {
        const w = await resolveExportWork(ctx.work)
        const cites = ctx.host.works.resolveCorpus(w)
        const text = exportMarkdown(w, cites, cites.length > 0)
        if (!text.trim()) { toast('还没有正文'); return }
        if (await ctx.host.system.call('write', { text, title: ctx.host.works.name(w), vault: true })) toast('已发送到 Obsidian 目录')
      },
    },
  ],
  workMenus: [
    {
      id: 'work-export-submenu',
      group: 'export',
      order: 10,
      label: '导出为',
      icon: 'download',
      children: ctx => getExporters({ ...ctx, onlyGroup: 'file' }),
    },
    {
      id: 'work-publish-center',
      group: 'export',
      order: 20,
      label: '多平台分发…',
      icon: 'globe',
      onClick: ctx => openPublishModal({
        work: ctx.work,
        workId: ctx.work?.hlink?.id || '',
        spaceId: ctx.work?.hlink?.spaceId || ctx.work?.spaceId || '',
        title: ctx.host?.works?.name?.(ctx.work) || ctx.work?.title || '',
        kind: ctx.work?.kind || 'article',
      }),
    },
  ],
  editorTools: [
    {
      id: 'editor-export-submenu',
      group: '交付与导出',
      order: 10,
      label: '导出与复制',
      icon: 'download',
      children: ctx => getExporters(ctx),
    },
    {
      id: 'editor-publish-center',
      group: '交付与导出',
      order: 20,
      label: '多平台分发…',
      icon: 'globe',
      onClick: ctx => openPublishModal({
        work: ctx.work,
        workId: ctx.work?.hlink?.id || '',
        spaceId: ctx.work?.hlink?.spaceId || ctx.work?.spaceId || '',
        title: ctx.host?.works?.name?.(ctx.work) || ctx.work?.title || '',
        kind: ctx.work?.kind || 'article',
      }),
    },
  ],
  commands: [
    { id: 'export.pdf', label: '导出当前文稿为 PDF', shortcut: '', onRun: () => run(() => runExportDocument(getPluginHost().works.current(), 'pdf')) },
    { id: 'export.png', label: '导出当前文稿为 PNG 长图', shortcut: '', onRun: () => run(() => runExportDocument(getPluginHost().works.current(), 'png')) },
    { id: 'export.docx', label: '导出当前文稿为 Word (.docx)', shortcut: '', onRun: () => run(() => runExportDocument(getPluginHost().works.current(), 'docx')) },
    { id: 'publish.open', label: '多平台分发…', shortcut: '', onRun: () => openPublishModal({}) },
  ],
})

const CITE_MARKER_RE = /[ \t]*\[@q-[0-9a-z]{4,32}\]/gi

const FALLBACK_PUBLISH_PLATFORMS = [
  { id: 'wechat_mp', name: '微信公众号', shortName: '公众号', kind: 'longform', categories: ['article'], maxLength: 20000, supportsHtml: true, supportsImages: true, description: '登录公众号后台后新建图文，自动填充标题与富文本正文' },
  { id: 'zhihu', name: '知乎专栏', shortName: '知乎', kind: 'longform', categories: ['article'], maxLength: 50000, supportsHtml: true, supportsImages: true, description: '在知乎写文章编辑器填充标题与富文本正文' },
  { id: 'bilibili_article', name: 'B站专栏', shortName: 'B站', kind: 'longform', categories: ['article', 'video'], maxLength: 40000, supportsHtml: true, supportsImages: true, description: '在 B站专栏编辑器填充标题与富文本正文' },
  { id: 'douyin', name: '抖音创作者', shortName: '抖音', kind: 'short', categories: ['image_text', 'article', 'video'], maxLength: 1000, supportsHtml: false, supportsImages: true, description: '支持图文作品标题、正文描述与高清配图填充' },
  { id: 'xiaohongshu', name: '小红书图文', shortName: '小红书', kind: 'short', categories: ['image_text', 'video'], maxLength: 1000, supportsHtml: false, supportsImages: true, description: '标题建议 ≤20 字、正文 ≤1000 字，支持附带高清长图' },
  { id: 'weibo', name: '微博', shortName: '微博', kind: 'short', categories: ['short_post', 'image_text'], maxLength: 2000, supportsHtml: false, supportsImages: true, description: '适合提炼观点摘要与配图短帖' },
  { id: 'x', name: 'X / Twitter', shortName: 'X', kind: 'short', categories: ['short_post'], maxLength: 280, supportsHtml: false, supportsImages: true, description: '单条建议控制在 280 字符内，长文可先由 Noe 改写' },
  { id: 'jike', name: '即刻', shortName: '即刻', kind: 'short', categories: ['short_post', 'image_text'], maxLength: 2000, supportsHtml: false, supportsImages: true, description: '适合观点动态与图文短帖，自动填充动态内容与配图' },
]

const FALLBACK_PLATFORM_MAP = new Map(FALLBACK_PUBLISH_PLATFORMS.map(p => [p.id, p]))
const SHORT_PLATFORM_IDS = new Set(['xiaohongshu', 'weibo', 'x', 'jike', 'douyin'])
const WORK_CATEGORY_LABELS = {
  article: '文章',
  image_text: '图文',
  video: '视频',
  short_post: '短文',
}
const RECOMMENDED_PLATFORMS_BY_CATEGORY = {
  article: ['wechat_mp', 'zhihu'],
  image_text: ['xiaohongshu', 'douyin'],
  video: ['douyin', 'bilibili_article', 'xiaohongshu'],
  short_post: ['weibo', 'x', 'jike'],
}

function normalizeWorkCategory(kind) {
  if (kind === 'video' || kind === 'script') return 'video'
  if (kind === 'image_text') return 'image_text'
  if (kind === 'short_post') return 'short_post'
  return 'article'
}

function enrichPlatforms(list) {
  const src = Array.isArray(list) && list.length ? list : FALLBACK_PUBLISH_PLATFORMS
  return src.map(p => {
    const fb = FALLBACK_PLATFORM_MAP.get(p.id)
    return {
      ...fb,
      ...p,
      categories: Array.isArray(p.categories) && p.categories.length
        ? p.categories
        : (fb?.categories || ['article']),
      maxLength: Number(p.maxLength) || fb?.maxLength || 2000,
    }
  })
}

function isShortPlatform(p) {
  return !!(p && (p.kind === 'short' || SHORT_PLATFORM_IDS.has(p.id)))
}

function getRecommendedPlatformIds(platforms, category) {
  const valid = new Set(platforms.filter(p => p.enabled !== false).map(p => p.id))
  const preferred = (RECOMMENDED_PLATFORMS_BY_CATEGORY[category] || []).filter(id => valid.has(id))
  if (preferred.length) return preferred
  const matched = platforms.filter(p => p.enabled !== false && (p.categories || []).includes(category)).map(p => p.id)
  if (matched.length) return matched
  return platforms[0] ? [platforms[0].id] : []
}

function stripCiteMarkers(raw) {
  const s = String(raw ?? '')
  const matches = s.match(CITE_MARKER_RE) || []
  const cleaned = s
    .replace(CITE_MARKER_RE, '')
    .replace(/[ \t]+([，。！？；：、,.!?;:])/g, '$1')
    .replace(/^[ \t]+$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
  return { cleaned, removedCount: matches.length }
}

function openPublishModal(detail = {}) {
  if (typeof window === 'undefined') return
  window.dispatchEvent(new CustomEvent('open-publish-modal', { detail }))
}

export function PublishCenterModal({ open, detail, onClose }) {
  const [platforms, setPlatforms] = useState(FALLBACK_PUBLISH_PLATFORMS)
  const [workCategory, setWorkCategory] = useState('article')
  const [selectedIds, setSelectedIds] = useState(['wechat_mp', 'zhihu'])
  const [activeId, setActiveId] = useState('wechat_mp')
  const [engineInfo, setEngineInfo] = useState({ target: 'auto', egoAvailable: false, egoPath: null, taskSpaceName: 'noeflare-publish', connected: false })
  const [baseTitle, setBaseTitle] = useState('')
  const [baseBody, setBaseBody] = useState('')
  const [draftByPlatform, setDraftByPlatform] = useState({})
  const [removedMarkers, setRemovedMarkers] = useState(0)
  const [images, setImages] = useState([])
  const [targetWork, setTargetWork] = useState(null)
  const [busyAdapt, setBusyAdapt] = useState(false)
  const [adaptProgress, setAdaptProgress] = useState('')
  const [busyImage, setBusyImage] = useState(false)
  const [busyDispatch, setBusyDispatch] = useState(false)
  const [dispatchResults, setDispatchResults] = useState([])
  const [notice, setNotice] = useState(null)

  const activePlatform = useMemo(
    () => platforms.find(p => p.id === activeId) || platforms[0] || FALLBACK_PUBLISH_PLATFORMS[0],
    [platforms, activeId],
  )

  const activeOverride = draftByPlatform[activePlatform.id] || null
  const activeTitle = activeOverride ? activeOverride.title : baseTitle
  const activeBody = activeOverride ? activeOverride.body : baseBody

  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds])
  const sameCategoryIds = useMemo(
    () => platforms.filter(p => (p.categories || []).includes(workCategory)).map(p => p.id),
    [platforms, workCategory],
  )
  const adaptTargetIds = useMemo(() => {
    const shortSelected = selectedIds.filter(id => isShortPlatform(platforms.find(p => p.id === id)))
    if (shortSelected.length) return shortSelected
    return activePlatform?.id ? [activePlatform.id] : []
  }, [selectedIds, platforms, activePlatform?.id])

  useEffect(() => {
    if (!open) return
    let cancelled = false
    setNotice(null)
    setImages([])
    setDraftByPlatform({})
    setDispatchResults([])
    setBusyAdapt(false)
    setAdaptProgress('')
    setBusyImage(false)
    setBusyDispatch(false)

    const host = getPluginHost()
    const applyInitialSelection = (platList, cat) => {
      const rec = getRecommendedPlatformIds(platList, cat)
      setSelectedIds(rec)
      setActiveId(rec[0] || platList[0]?.id || 'wechat_mp')
    }

    ;(async () => {
      let resolvedCat = normalizeWorkCategory(detail?.kind)
      try {
        const w = await resolveExportWork(detail?.work || host.works.current())
        if (cancelled) return
        setTargetWork(w || null)
        resolvedCat = normalizeWorkCategory(detail?.kind || w?.kind)
        setWorkCategory(resolvedCat)
        applyInitialSelection(FALLBACK_PUBLISH_PLATFORMS, resolvedCat)

        const rawTitle = detail?.title ?? (w ? host.works.name(w) : '')
        let rawBody = ''
        if (typeof detail?.markdown === 'string') rawBody = detail.markdown
        else if (typeof detail?.content === 'string') rawBody = detail.content
        else if (w?.doc) rawBody = exportMarkdown(w, [], false)
        const t = stripCiteMarkers(rawTitle)
        const b = stripCiteMarkers(rawBody)
        setBaseTitle(t.cleaned)
        setBaseBody(b.cleaned)
        setRemovedMarkers(t.removedCount + b.removedCount)
      } catch (e) {
        if (!cancelled) {
          setNotice({ type: 'error', text: `读取文稿失败：${e?.message || String(e)}` })
        }
      }

      try {
        const st = await noe.request('publish.status', {})
        if (cancelled || !st) return
        const nextPlatforms = enrichPlatforms(st.platforms)
        setPlatforms(nextPlatforms)
        const validIds = new Set(nextPlatforms.map(p => p.id))
        setSelectedIds(prev => {
          const kept = prev.filter(id => validIds.has(id))
          return kept.length ? kept : getRecommendedPlatformIds(nextPlatforms, resolvedCat)
        })
        setActiveId(prev => (validIds.has(prev) ? prev : (nextPlatforms[0]?.id || 'wechat_mp')))
        setEngineInfo({
          target: st.target || 'auto',
          egoAvailable: !!st.egoAvailable,
          egoPath: st.egoPath || null,
          taskSpaceName: st.taskSpaceName || 'noeflare-publish',
          connected: true,
        })
      } catch {
        if (!cancelled) {
          setEngineInfo(prev => ({ ...prev, connected: false }))
        }
      }
    })()

    return () => { cancelled = true }
  }, [open, detail])

  const liveClean = useMemo(() => stripCiteMarkers(activeBody), [activeBody])

  function getEffectiveDraft(pid) {
    const ov = draftByPlatform[pid]
    if (ov) return { title: ov.title, body: ov.body, adapted: !!ov.adapted, customized: !!ov.customized }
    return { title: baseTitle, body: baseBody, adapted: false, customized: false }
  }

  function togglePlatformSelected(pid) {
    setNotice(null)
    setSelectedIds(prev => {
      if (prev.includes(pid)) {
        const next = prev.filter(id => id !== pid)
        if (activeId === pid && next.length) {
          setActiveId(next[0])
        }
        return next
      }
      setActiveId(pid)
      return [...prev, pid]
    })
  }

  function updateActiveDraft(patch) {
    const pid = activePlatform.id
    setDraftByPlatform(prev => {
      const cur = prev[pid] || { title: baseTitle, body: baseBody, adapted: false }
      return {
        ...prev,
        [pid]: {
          ...cur,
          ...patch,
          customized: true,
        },
      }
    })
  }

  function resetActiveDraft() {
    const pid = activePlatform.id
    setDraftByPlatform(prev => {
      if (!(pid in prev)) return prev
      const next = { ...prev }
      delete next[pid]
      return next
    })
    setNotice({ type: 'ok', text: `已恢复「${activePlatform.name}」为当前主稿内容。` })
  }

  async function handleAdaptSelected() {
    if (busyAdapt || busyDispatch) return
    const targets = adaptTargetIds.filter(Boolean)
    if (!targets.length) {
      setNotice({ type: 'error', text: '请先选择至少一个平台' })
      return
    }
    const cleanBaseTitle = stripCiteMarkers(baseTitle).cleaned
    const cleanBaseBody = stripCiteMarkers(baseBody).cleaned
    if (!cleanBaseTitle && !cleanBaseBody) {
      setNotice({ type: 'error', text: '当前主稿为空，请先写点内容再适配' })
      return
    }
    setBusyAdapt(true)
    setNotice(null)
    const okNames = []
    const failParts = []
    const updates = {}

    try {
      for (let i = 0; i < targets.length; i++) {
        const pid = targets[i]
        const pInfo = platforms.find(p => p.id === pid)
        const pName = pInfo?.name || pid
        setAdaptProgress(`适配中 ${i + 1}/${targets.length} · ${pInfo?.shortName || pName}`)
        try {
          const res = await noe.request('publish.adapt', {
            platformId: pid,
            workId: detail?.workId || targetWork?.hlink?.id || '',
            spaceId: detail?.spaceId || targetWork?.hlink?.spaceId || targetWork?.spaceId || '',
            title: cleanBaseTitle,
            content: cleanBaseBody,
          })
          const nextTitle = res?.title !== undefined ? String(res.title) : cleanBaseTitle
          const tagsLine = Array.isArray(res?.tags) && res.tags.length
            ? '\n\n' + res.tags.map(t => `#${String(t).replace(/^#+/, '')}`).join(' ')
            : ''
          const nextBody = res?.text ? (String(res.text).trim() + tagsLine) : cleanBaseBody
          updates[pid] = {
            title: nextTitle,
            body: nextBody,
            adapted: true,
            customized: false,
          }
          okNames.push(pInfo?.shortName || pName)
        } catch (e) {
          failParts.push(`${pInfo?.shortName || pName}（${e?.message || '适配失败'}）`)
        }
      }

      if (Object.keys(updates).length) {
        setDraftByPlatform(prev => ({ ...prev, ...updates }))
        if (!updates[activeId]) setActiveId(Object.keys(updates)[0])
      }

      if (okNames.length && !failParts.length) {
        setNotice({ type: 'ok', text: `Noe 已为「${okNames.join('、')}」生成专属草稿（未改动主稿）。` })
      } else if (okNames.length && failParts.length) {
        setNotice({ type: 'warn', text: `已适配：${okNames.join('、')}；部分失败：${failParts.join('；')}` })
      } else {
        setNotice({ type: 'error', text: `智能适配失败：${failParts.join('；')}` })
      }
    } finally {
      setAdaptProgress('')
      setBusyAdapt(false)
    }
  }

  async function handleGenerateLongImage() {
    if (busyImage) return
    const host = getPluginHost()
    const w = targetWork || host.works.current()
    if (!w) {
      setNotice({ type: 'error', text: '当前没有可生成长图的文稿' })
      return
    }
    setBusyImage(true)
    setNotice(null)
    try {
      const res = await runExportDocument(w, 'png', { silent: true })
      if (res?.cancelled) return
      if (!res?.ok || !res?.filePath) {
        setNotice({ type: 'error', text: '长图生成失败或已取消' })
        return
      }
      setImages(prev => (prev.includes(res.filePath) ? prev : [...prev, res.filePath]))
      setNotice({ type: 'ok', text: '已生成高清长图，将随所选平台一并传递。' })
    } catch (e) {
      setNotice({ type: 'error', text: e?.message || '生成长图失败' })
    } finally {
      setBusyImage(false)
    }
  }

  async function handleDispatchBatch() {
    if (busyDispatch || !selectedIds.length) return
    const orderedIds = platforms.map(p => p.id).filter(id => selectedSet.has(id))
    const items = orderedIds.map(pid => {
      const dft = getEffectiveDraft(pid)
      const t = stripCiteMarkers(dft.title)
      const b = stripCiteMarkers(dft.body)
      return {
        platformId: pid,
        title: t.cleaned,
        markdown: b.cleaned,
        text: b.cleaned,
        images,
      }
    })
    const nonEmpty = items.filter(it => it.title || it.text)
    if (!nonEmpty.length) {
      setNotice({ type: 'error', text: '所选平台的标题和正文都为空，请先填写内容' })
      return
    }
    setBusyDispatch(true)
    setDispatchResults([])
    setNotice(null)
    try {
      const res = await noe.request('publish.dispatchBatch', { items: nonEmpty })
      const rawResults = Array.isArray(res?.results) ? res.results : []
      if (!rawResults.length && res?.ok === false) {
        throw new Error(res?.message || '批量填充未返回有效结果')
      }
      setDispatchResults(rawResults)
      const engineLabel = res?.engine === 'ego' ? 'ego lite' : '内置浏览器'
      const filledCount = rawResults.filter(r => r?.ok && !r?.needsLogin).length
      const loginCount = rawResults.filter(r => r?.needsLogin).length
      const failCount = rawResults.filter(r => !r?.ok).length
      const parts = []
      if (filledCount) parts.push(`${filledCount} 个已填充`)
      if (loginCount) parts.push(`${loginCount} 个待登录`)
      if (failCount) parts.push(`${failCount} 个失败`)
      const summary = parts.length
        ? `已通过 ${engineLabel} 处理 ${rawResults.length} 个平台：${parts.join(' · ')}`
        : `已发送到 ${engineLabel} 处理 ${nonEmpty.length} 个平台（不会自动点击发布按钮）。`
      setNotice({
        type: failCount > 0 && filledCount === 0 ? 'error' : (loginCount > 0 || failCount > 0 ? 'warn' : 'ok'),
        text: summary,
      })
      toast(summary)
    } catch (e) {
      const rawMsg = e?.message || ''
      const isUnsupported = e?.code === 'E_METHOD' || /unknown\s+method|not\s+found|不支持.*method|publish\.dispatchBatch/i.test(rawMsg)
      setNotice({
        type: 'error',
        text: isUnsupported
          ? `当前 Hearth 内核暂不支持批量分发（publish.dispatchBatch）：${rawMsg || '请重启或更新内核后重试'}`
          : (rawMsg || '批量发送到浏览器失败，请确认发布服务已就绪'),
      })
    } finally {
      setBusyDispatch(false)
    }
  }

  const engineHint = engineInfo.target === 'builtin'
    ? '内置浏览器（剪贴板兜底）'
    : (engineInfo.egoAvailable ? `ego lite 优先（${engineInfo.taskSpaceName}）` : '内置浏览器兜底（未检测到 ego lite）')

  const isSelectedShortAny = selectedIds.some(id => isShortPlatform(platforms.find(p => p.id === id)))
  const adaptBtnLabel = busyAdapt
    ? (adaptProgress || '正在适配…')
    : (isSelectedShortAny ? 'Noe 智能适配已选短平台' : 'Noe 智能适配当前平台')

  return (
    <Dialog.Root open={open} onOpenChange={v => { if (!v) onClose() }}>
      <Dialog.Portal>
        <Dialog.Overlay className="nf-radix-backdrop" />
        <Dialog.Content className="nf-radix-dialog nf-settings-dialog" style={{ width: 'min(720px, 94vw)' }}>
          <div className="nf-sd-head">
            <div className="nf-sd-title-wrap">
              <Globe size={18} style={{ color: 'var(--point)', flex: 'none' }} />
              <div>
                <Dialog.Title className="nf-sd-title">多平台半自动分发</Dialog.Title>
                <div className="nf-sd-sub">通道：{engineHint} · 仅填充草稿，不会替你点击最终发布按钮</div>
              </div>
            </div>
            <Dialog.Close asChild>
              <button type="button" className="nf-sd-close" aria-label="关闭"><X size={16} /></button>
            </Dialog.Close>
          </div>

          <div className="nf-sd-body" style={{ gap: 12 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <span style={{ fontSize: 12, color: 'var(--muted)' }}>
                当前稿件类型：<strong style={{ color: 'var(--ink)', fontWeight: 600 }}>{WORK_CATEGORY_LABELS[workCategory] || '文章'}</strong>
                <span style={{ marginLeft: 8, color: 'var(--faint)' }}>点击平台按钮勾选或取消；多选时可在下方切换各平台预览</span>
              </span>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <button
                  type="button"
                  className="nf-btn-soft"
                  style={{ height: 26, padding: '0 9px', fontSize: 11.5 }}
                  onClick={() => {
                    const next = sameCategoryIds.length ? sameCategoryIds : getRecommendedPlatformIds(platforms, workCategory)
                    setSelectedIds(next)
                    if (next.length && !next.includes(activeId)) setActiveId(next[0])
                  }}
                >
                  全选同类
                </button>
                <button
                  type="button"
                  className="nf-btn-soft"
                  style={{ height: 26, padding: '0 9px', fontSize: 11.5 }}
                  onClick={() => setSelectedIds(platforms.map(p => p.id))}
                >
                  全选
                </button>
                <button
                  type="button"
                  className="nf-btn-soft"
                  style={{ height: 26, padding: '0 9px', fontSize: 11.5 }}
                  disabled={!selectedIds.length}
                  onClick={() => setSelectedIds([])}
                >
                  清空
                </button>
              </div>
            </div>

            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }} role="group" aria-label="目标平台">
              {platforms.map(p => {
                const isActive = p.id === activePlatform.id
                const isChecked = selectedSet.has(p.id)
                const ov = draftByPlatform[p.id]
                const isAdapted = !!ov?.adapted
                const isCustomized = !!ov?.customized
                return (
                  <button
                    key={p.id}
                    type="button"
                    role="checkbox"
                    aria-checked={isChecked}
                    aria-label={`${isChecked ? '取消勾选' : '勾选'}${p.name}`}
                    onClick={() => togglePlatformSelected(p.id)}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 6,
                      padding: '6px 11px 6px 8px',
                      borderRadius: 9,
                      fontSize: 12.5,
                      fontWeight: isChecked || isActive ? 600 : 500,
                      border: `1px solid ${isChecked ? (isActive ? 'var(--point-border)' : 'color-mix(in srgb, var(--point) 38%, var(--line))') : 'var(--line)'}`,
                      background: isChecked ? (isActive ? 'var(--point-soft)' : 'color-mix(in srgb, var(--point-soft) 52%, var(--paper))') : 'var(--paper)',
                      color: isChecked ? (isActive ? 'var(--point)' : 'var(--ink)') : 'var(--ink)',
                      cursor: 'pointer',
                      userSelect: 'none',
                      transition: 'border-color 140ms ease, background-color 140ms ease, color 140ms ease',
                    }}
                  >
                    <span
                      aria-hidden="true"
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        width: 14,
                        height: 14,
                        borderRadius: 4,
                        flex: 'none',
                        border: `1px solid ${isChecked ? 'var(--point)' : 'color-mix(in srgb, var(--ink) 28%, transparent)'}`,
                        background: isChecked ? 'var(--point)' : 'var(--panel)',
                        color: '#fff',
                      }}
                    >
                      {isChecked && <Check size={10} strokeWidth={3} />}
                    </span>
                    <span>{p.shortName || p.name}</span>
                    {(isAdapted || isCustomized) && (
                      <span
                        title={isAdapted && isCustomized ? '已 AI 适配并手动编辑' : (isAdapted ? '已 AI 适配' : '已自定义')}
                        aria-label={isAdapted ? '已 AI 适配' : '已自定义'}
                        style={{
                          width: 6,
                          height: 6,
                          borderRadius: '50%',
                          flex: 'none',
                          background: isAdapted ? 'var(--ok-fg)' : 'var(--point)',
                        }}
                      />
                    )}
                  </button>
                )
              })}
            </div>

            {selectedIds.length > 1 && (
              <div
                role="tablist"
                aria-label="预览草稿平台切换"
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  flexWrap: 'wrap',
                  gap: 6,
                  padding: '6px 8px',
                  borderRadius: 9,
                  background: 'var(--pale)',
                  border: '1px solid var(--line-soft)',
                }}
              >
                <span style={{ fontSize: 11.5, color: 'var(--muted)', marginRight: 2 }}>预览草稿</span>
                {platforms.filter(p => selectedSet.has(p.id)).map(p => {
                  const isPreview = p.id === activePlatform.id
                  const ov = draftByPlatform[p.id]
                  const isAdapted = !!ov?.adapted
                  const isCustomized = !!ov?.customized
                  return (
                    <button
                      key={p.id}
                      type="button"
                      role="tab"
                      aria-selected={isPreview}
                      onClick={() => { setActiveId(p.id); setNotice(null) }}
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 4,
                        padding: '3px 9px',
                        borderRadius: 999,
                        fontSize: 11.5,
                        fontWeight: isPreview ? 600 : 500,
                        border: `1px solid ${isPreview ? 'var(--point-border)' : 'transparent'}`,
                        background: isPreview ? 'var(--panel)' : 'transparent',
                        color: isPreview ? 'var(--point)' : 'var(--muted)',
                        cursor: 'pointer',
                      }}
                    >
                      <span>{p.shortName || p.name}</span>
                      {(isAdapted || isCustomized) && (
                        <span
                          aria-hidden="true"
                          style={{
                            width: 5,
                            height: 5,
                            borderRadius: '50%',
                            background: isAdapted ? 'var(--ok-fg)' : 'var(--point)',
                          }}
                        />
                      )}
                    </button>
                  )
                })}
              </div>
            )}

            <div style={{ fontSize: 12, color: 'var(--muted)', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <span>
                <strong style={{ color: 'var(--ink)', fontWeight: 500, marginRight: 6 }}>{activePlatform.name}</strong>
                {activePlatform.description}
              </span>
              <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flex: 'none' }}>
                {activeOverride && (
                  <>
                    <span style={{
                      fontSize: 11,
                      padding: '1.5px 7px',
                      borderRadius: 999,
                      background: activeOverride.adapted ? 'var(--ok-bg)' : 'var(--point-soft)',
                      color: activeOverride.adapted ? 'var(--ok-fg)' : 'var(--point)',
                    }}>
                      {activeOverride.adapted && activeOverride.customized
                        ? '已 AI 适配 · 已编辑'
                        : (activeOverride.adapted ? '已 AI 适配' : '已自定义')}
                    </span>
                    <button
                      type="button"
                      className="nf-btn-soft"
                      style={{ height: 22, padding: '0 7px', fontSize: 11 }}
                      onClick={resetActiveDraft}
                    >
                      <RotateCcw size={11} />
                      <span>恢复主稿</span>
                    </button>
                  </>
                )}
                {(removedMarkers > 0 || liveClean.removedCount > 0) && (
                  <span style={{ color: 'var(--ok-fg)', background: 'var(--ok-bg)', borderRadius: 999, padding: '2px 8px', fontSize: 11, flex: 'none' }}>
                    已剥离 {removedMarkers + liveClean.removedCount} 处引用标记
                  </span>
                )}
              </div>
            </div>

            <label style={{ display: 'flex', flexDirection: 'column', gap: 5, fontSize: 12, color: 'var(--muted)' }}>
              <span>标题{activePlatform.id === 'x' || activePlatform.id === 'weibo' || activePlatform.id === 'jike' ? '（该平台可选）' : ''}</span>
              <input
                value={activeTitle}
                onChange={e => updateActiveDraft({ title: e.target.value })}
                placeholder={`输入「${activePlatform.name}」分发标题…`}
              />
            </label>

            <label style={{ display: 'flex', flexDirection: 'column', gap: 5, fontSize: 12, color: 'var(--muted)' }}>
              <span style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span>「{activePlatform.shortName || activePlatform.name}」草稿预览与编辑（独立保存，不改主稿）</span>
                <span style={{ fontVariantNumeric: 'tabular-nums', color: liveClean.cleaned.length > activePlatform.maxLength ? 'var(--point)' : 'var(--faint)' }}>
                  {liveClean.cleaned.length} / {activePlatform.maxLength}
                </span>
              </span>
              <textarea
                rows={8}
                value={activeBody}
                onChange={e => updateActiveDraft({ body: e.target.value })}
                placeholder="正文内容…"
                style={{ fontFamily: 'inherit', fontSize: 13 }}
              />
            </label>

            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
              <button
                type="button"
                className="nf-btn-soft"
                onClick={handleAdaptSelected}
                disabled={busyAdapt || busyDispatch || !adaptTargetIds.length}
              >
                {busyAdapt ? <Loader2 size={13} className="nf-spin" /> : <Sparkles size={13} />}
                <span>{adaptBtnLabel}</span>
              </button>
              <button
                type="button"
                className="nf-btn-soft"
                onClick={handleGenerateLongImage}
                disabled={busyImage || busyDispatch}
              >
                {busyImage ? <Loader2 size={13} className="nf-spin" /> : <ImageIcon size={13} />}
                <span>生成文章长图作为配图</span>
              </button>
            </div>

            {images.length > 0 && (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                {images.map(imgPath => {
                  const name = String(imgPath).split(/[\\/]/).pop() || imgPath
                  return (
                    <span
                      key={imgPath}
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 6,
                        fontSize: 11.5,
                        padding: '3px 8px',
                        borderRadius: 999,
                        background: 'var(--pale)',
                        border: '1px solid var(--line-soft)',
                        color: 'var(--ink)',
                      }}
                    >
                      <ImageIcon size={11} />
                      <span>{name}</span>
                      <button
                        type="button"
                        aria-label="移除配图"
                        onClick={() => setImages(prev => prev.filter(x => x !== imgPath))}
                        style={{ display: 'inline-flex', color: 'var(--muted)', padding: 0, cursor: 'pointer' }}
                      >
                        <X size={11} />
                      </button>
                    </span>
                  )
                })}
              </div>
            )}

            {dispatchResults.length > 0 && (
              <div
                aria-label="各平台填充回执"
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 6,
                  padding: '9px 11px',
                  borderRadius: 10,
                  background: 'var(--pale)',
                  border: '1px solid var(--line-soft)',
                }}
              >
                <div style={{ fontSize: 11.5, fontWeight: 600, color: 'var(--muted)' }}>本次分发回执</div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                  {dispatchResults.map((r, idx) => {
                    const pInfo = platforms.find(p => p.id === r?.platformId) || FALLBACK_PLATFORM_MAP.get(r?.platformId)
                    const pLabel = pInfo?.shortName || pInfo?.name || r?.platformId || `平台${idx + 1}`
                    const isFail = !r?.ok
                    const needsLogin = !!r?.needsLogin
                    const copied = !!r?.clipboardCopied
                    const filled = r?.ok && !needsLogin && (r?.filledTitle || r?.filledBody || !copied)
                    const statusBg = isFail ? 'var(--point-soft)' : (needsLogin ? 'var(--paper)' : 'var(--ok-bg)')
                    const statusFg = isFail ? 'var(--point)' : (needsLogin ? 'var(--ink)' : 'var(--ok-fg)')
                    return (
                      <div
                        key={r?.platformId || idx}
                        title={r?.message || r?.error || ''}
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: 5,
                          padding: '3px 9px',
                          borderRadius: 999,
                          fontSize: 11.5,
                          background: statusBg,
                          color: statusFg,
                          border: `1px solid ${isFail ? 'var(--point-border)' : 'var(--line-soft)'}`,
                        }}
                      >
                        <strong>{pLabel}</strong>
                        {isFail && <span>✕ {r?.message || r?.error || '填充失败'}</span>}
                        {!isFail && needsLogin && <span>⚠ 待登录</span>}
                        {!isFail && !needsLogin && filled && <span>✓ 已填充</span>}
                        {copied && <span>{needsLogin || filled ? '· 已复制剪贴板' : '已复制剪贴板'}</span>}
                      </div>
                    )
                  })}
                </div>
              </div>
            )}

            {notice && (
              <div
                role="status"
                style={{
                  display: 'flex',
                  alignItems: 'flex-start',
                  gap: 8,
                  padding: '8px 11px',
                  borderRadius: 9,
                  fontSize: 12.5,
                  lineHeight: 1.5,
                  background: notice.type === 'error' ? 'var(--point-soft)' : (notice.type === 'warn' ? 'var(--pale)' : 'var(--ok-bg)'),
                  color: notice.type === 'error' ? 'var(--point)' : (notice.type === 'warn' ? 'var(--ink)' : 'var(--ok-fg)'),
                  border: `1px solid ${notice.type === 'error' ? 'var(--point-border)' : 'var(--line-soft)'}`,
                }}
              >
                {notice.type === 'error' ? <AlertCircle size={14} style={{ marginTop: 2, flex: 'none' }} /> : <CheckCircle2 size={14} style={{ marginTop: 2, flex: 'none' }} />}
                <span>{notice.text}</span>
              </div>
            )}
          </div>

          <div className="nf-sd-foot" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '12px 20px 16px', borderTop: '1px solid var(--line-soft)' }}>
            <span style={{ fontSize: 11.5, color: 'var(--muted)' }}>
              填充后请手动核对排版与配图，由你本人点击发布
            </span>
            <div style={{ display: 'flex', gap: 8 }}>
              <button type="button" className="nf-btn-soft" onClick={onClose}>取消</button>
              <button
                type="button"
                className="nf-btn-soft accent"
                onClick={handleDispatchBatch}
                disabled={busyDispatch || busyAdapt || selectedIds.length === 0}
              >
                {busyDispatch ? <Loader2 size={13} className="nf-spin" /> : <Send size={13} />}
                <span>发送到浏览器填充（已选 {selectedIds.length} 个平台）</span>
              </button>
            </div>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

function PublishCenterHost() {
  const [state, setState] = useState({ open: false, detail: null })

  useEffect(() => {
    const onOpen = e => setState({ open: true, detail: e?.detail || {} })
    window.addEventListener('open-publish-modal', onOpen)
    return () => window.removeEventListener('open-publish-modal', onOpen)
  }, [])

  return (
    <PublishCenterModal
      open={state.open}
      detail={state.detail}
      onClose={() => setState({ open: false, detail: null })}
    />
  )
}

if (typeof window !== 'undefined' && typeof document !== 'undefined' && !window.__nfPublishHostMounted) {
  window.__nfPublishHostMounted = true
  const mount = () => {
    if (document.getElementById('nf-publish-modal-root')) return
    const el = document.createElement('div')
    el.id = 'nf-publish-modal-root'
    document.body.appendChild(el)
    createRoot(el).render(<PublishCenterHost />)
  }
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', mount, { once: true })
  } else {
    mount()
  }
}
