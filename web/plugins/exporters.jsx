import { getPluginHost } from '../workbench/plugin-host.js'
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
  ],
  commands: [
    { id: 'export.pdf', label: '导出当前文稿为 PDF', shortcut: '', onRun: () => run(() => runExportDocument(getPluginHost().works.current(), 'pdf')) },
    { id: 'export.png', label: '导出当前文稿为 PNG 长图', shortcut: '', onRun: () => run(() => runExportDocument(getPluginHost().works.current(), 'png')) },
    { id: 'export.docx', label: '导出当前文稿为 Word (.docx)', shortcut: '', onRun: () => run(() => runExportDocument(getPluginHost().works.current(), 'docx')) },
  ],
})
