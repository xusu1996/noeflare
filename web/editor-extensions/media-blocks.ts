/**
 * Modular TipTap v3 Media Block Extensions (web/editor-extensions/media-blocks.ts)
 *
 * Clean ProseMirror/TipTap block nodes that serialize to 100% pure Markdown:
 * - `ImageBlock`: `![caption](src)` with click-to-lightbox preview & inline caption
 * - `VideoBlock`: `![caption](src.mp4)` (Obsidian / GFM-compatible pure Markdown, zero HTML pollution)
 */
import { Node, mergeAttributes } from '@tiptap/core'
import { openImageLightbox } from '../ImageLightbox.jsx'

export const ImageBlock = Node.create({
  name: 'image',
  group: 'block',
  atom: true,
  draggable: true,
  selectable: true,
  addAttributes: () => ({
    src: { default: '' },
    alt: { default: '' },
  }),
  parseHTML: () => [{
    tag: 'img[src]',
    getAttrs: (el: HTMLElement) => ({
      src: el.getAttribute('src') || '',
      alt: el.getAttribute('alt') || '',
    }),
  }],
  renderHTML: ({ HTMLAttributes }) => [
    'figure',
    { class: 'nf-ed-img' },
    ['img', mergeAttributes({ loading: 'lazy' }, HTMLAttributes)],
  ],
  addNodeView() {
    return ({ node, getPos, editor }) => {
      let currentNode = node
      const fig = document.createElement('figure')
      fig.className = 'nf-ed-img'
      fig.contentEditable = 'false'

      const img = document.createElement('img')
      img.src = currentNode.attrs.src || ''
      img.alt = currentNode.attrs.alt || ''
      img.loading = 'lazy'
      img.style.cursor = 'zoom-in'
      img.title = '点击放大查看原图'
      img.addEventListener('click', e => {
        e.preventDefault()
        e.stopPropagation()
        if (currentNode.attrs.src) {
          openImageLightbox([{ url: currentNode.attrs.src, name: currentNode.attrs.alt || '文章插图' }], 0)
        }
      })

      const bar = document.createElement('div')
      bar.className = 'nf-ed-img-bar'

      const cap = document.createElement('input')
      cap.type = 'text'
      cap.placeholder = '添加图片说明…'
      cap.value = currentNode.attrs.alt || ''
      cap.className = 'nf-ed-img-cap'
      cap.addEventListener('change', () => {
        const pos = typeof getPos === 'function' ? getPos() : null
        if (pos == null) return
        editor.view.dispatch(editor.state.tr.setNodeMarkup(pos, undefined, { ...currentNode.attrs, alt: cap.value }))
      })
      cap.addEventListener('keydown', e => e.stopPropagation())

      const del = document.createElement('button')
      del.type = 'button'
      del.className = 'nf-ed-img-del'
      del.textContent = '删除'
      del.addEventListener('click', e => {
        e.preventDefault()
        e.stopPropagation()
        const pos = typeof getPos === 'function' ? getPos() : null
        if (pos == null) return
        editor.view.dispatch(editor.state.tr.delete(pos, pos + currentNode.nodeSize))
        editor.view.focus()
      })

      bar.append(cap, del)
      fig.append(img, bar)

      return {
        dom: fig,
        stopEvent: (e: Event) => e.target === cap || e.target === del || e.target === img,
        ignoreMutation: () => true,
        update: next => {
          if (next.type.name !== 'image') return false
          img.src = next.attrs.src || ''
          img.alt = next.attrs.alt || ''
          if (document.activeElement !== cap) cap.value = next.attrs.alt || ''
          currentNode = next
          return true
        },
      }
    }
  },
})

export const VideoBlock = Node.create({
  name: 'video',
  group: 'block',
  atom: true,
  draggable: true,
  selectable: true,
  addAttributes: () => ({
    src: { default: '' },
    alt: { default: '' },
  }),
  parseHTML: () => [{
    tag: 'video[src]',
    getAttrs: (el: HTMLElement) => ({
      src: el.getAttribute('src') || '',
      alt: el.getAttribute('title') || el.getAttribute('data-alt') || '',
    }),
  }],
  renderHTML: ({ HTMLAttributes }) => [
    'figure',
    { class: 'nf-ed-img nf-ed-video' },
    ['video', mergeAttributes({ controls: 'true', playsinline: 'true', preload: 'metadata' }, HTMLAttributes)],
  ],
  addNodeView() {
    return ({ node, getPos, editor }) => {
      let currentNode = node
      const fig = document.createElement('figure')
      fig.className = 'nf-ed-img nf-ed-video'
      fig.contentEditable = 'false'

      const video = document.createElement('video')
      video.src = currentNode.attrs.src || ''
      video.controls = true
      video.playsInline = true
      video.preload = 'metadata'
      if (currentNode.attrs.alt) video.title = currentNode.attrs.alt

      const bar = document.createElement('div')
      bar.className = 'nf-ed-img-bar'

      const cap = document.createElement('input')
      cap.type = 'text'
      cap.placeholder = '添加视频说明…'
      cap.value = currentNode.attrs.alt || ''
      cap.className = 'nf-ed-img-cap'
      cap.addEventListener('change', () => {
        const pos = typeof getPos === 'function' ? getPos() : null
        if (pos == null) return
        editor.view.dispatch(editor.state.tr.setNodeMarkup(pos, undefined, { ...currentNode.attrs, alt: cap.value }))
      })
      cap.addEventListener('keydown', e => e.stopPropagation())

      const del = document.createElement('button')
      del.type = 'button'
      del.className = 'nf-ed-img-del'
      del.textContent = '删除'
      del.addEventListener('click', e => {
        e.preventDefault()
        e.stopPropagation()
        const pos = typeof getPos === 'function' ? getPos() : null
        if (pos == null) return
        editor.view.dispatch(editor.state.tr.delete(pos, pos + currentNode.nodeSize))
        editor.view.focus()
      })

      bar.append(cap, del)
      fig.append(video, bar)

      return {
        dom: fig,
        stopEvent: (e: Event) => e.target === cap || e.target === del || e.target === video,
        ignoreMutation: () => true,
        update: next => {
          if (next.type.name !== 'video') return false
          if (video.src !== (next.attrs.src || '')) video.src = next.attrs.src || ''
          if (document.activeElement !== cap) cap.value = next.attrs.alt || ''
          currentNode = next
          return true
        },
      }
    }
  },
})
