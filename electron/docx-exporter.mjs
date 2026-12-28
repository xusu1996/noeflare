import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { join, extname, resolve, relative, isAbsolute } from 'node:path'
import { deflateRawSync } from 'node:zlib'

// Zero-dependency CRC32 table for valid PKZIP / OOXML archives
const CRC_TABLE = new Uint32Array(256)
for (let i = 0; i < 256; i++) {
  let c = i
  for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1)
  CRC_TABLE[i] = c >>> 0
}

function crc32(buf) {
  let crc = 0xffffffff
  for (let i = 0; i < buf.length; i++) {
    crc = CRC_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8)
  }
  return (crc ^ 0xffffffff) >>> 0
}

function buildZip(entries) {
  const localParts = []
  const centralParts = []
  let offset = 0
  for (const { name, data } of entries) {
    const nameBuf = Buffer.from(name, 'utf8')
    const raw = Buffer.isBuffer(data) ? data : Buffer.from(data, 'utf8')
    const crc = crc32(raw)
    const compressed = deflateRawSync(raw, { level: 6 })
    const useDeflate = compressed.length < raw.length
    const payload = useDeflate ? compressed : raw
    const method = useDeflate ? 8 : 0

    const local = Buffer.alloc(30 + nameBuf.length)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4)
    local.writeUInt16LE(0x0800, 6) // UTF-8 filename flag
    local.writeUInt16LE(method, 8)
    local.writeUInt16LE(0, 10)
    local.writeUInt16LE(0, 12)
    local.writeUInt32LE(crc, 14)
    local.writeUInt32LE(payload.length, 18)
    local.writeUInt32LE(raw.length, 22)
    local.writeUInt16LE(nameBuf.length, 26)
    local.writeUInt16LE(0, 28)
    nameBuf.copy(local, 30)
    localParts.push(local, payload)

    const central = Buffer.alloc(46 + nameBuf.length)
    central.writeUInt32LE(0x02014b50, 0)
    central.writeUInt16LE(20, 4)
    central.writeUInt16LE(20, 6)
    central.writeUInt16LE(0x0800, 8)
    central.writeUInt16LE(method, 10)
    central.writeUInt16LE(0, 12)
    central.writeUInt16LE(0, 14)
    central.writeUInt32LE(crc, 16)
    central.writeUInt32LE(payload.length, 20)
    central.writeUInt32LE(raw.length, 24)
    central.writeUInt16LE(nameBuf.length, 28)
    central.writeUInt16LE(0, 30)
    central.writeUInt16LE(0, 32)
    central.writeUInt16LE(0, 34)
    central.writeUInt16LE(0, 36)
    central.writeUInt32LE(0, 38)
    central.writeUInt32LE(offset, 42)
    nameBuf.copy(central, 46)
    centralParts.push(central)

    offset += local.length + payload.length
  }

  const centralSize = centralParts.reduce((s, b) => s + b.length, 0)
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054b50, 0)
  eocd.writeUInt16LE(0, 4)
  eocd.writeUInt16LE(0, 6)
  eocd.writeUInt16LE(entries.length, 8)
  eocd.writeUInt16LE(entries.length, 10)
  eocd.writeUInt32LE(centralSize, 12)
  eocd.writeUInt32LE(offset, 16)
  eocd.writeUInt16LE(0, 20)
  return Buffer.concat([...localParts, ...centralParts, eocd])
}

const xmlEsc = s => String(s ?? '')
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;')
  .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, '')

function getImageDimensions(buf, ext) {
  try {
    if (ext === 'png' && buf.length >= 24 && buf.readUInt32BE(0) === 0x89504e47) {
      return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) }
    }
    if ((ext === 'jpg' || ext === 'jpeg') && buf.length >= 4 && buf[0] === 0xff && buf[1] === 0xd8) {
      let i = 2
      while (i + 9 < buf.length) {
        if (buf[i] !== 0xff) break
        const marker = buf[i + 1]
        const len = buf.readUInt16BE(i + 2)
        if ((marker >= 0xc0 && marker <= 0xc3) || (marker >= 0xc5 && marker <= 0xc7)) {
          return { h: buf.readUInt16BE(i + 5), w: buf.readUInt16BE(i + 7) }
        }
        i += 2 + len
      }
    }
    if (ext === 'gif' && buf.length >= 10 && buf.toString('ascii', 0, 3) === 'GIF') {
      return { w: buf.readUInt16LE(6), h: buf.readUInt16LE(8) }
    }
  } catch {}
  return { w: 960, h: 540 }
}

function resolveImageBytes(src, allowedRoots = []) {
  if (!src || typeof src !== 'string') return null
  if (src.startsWith('data:image/')) {
    const m = src.match(/^data:image\/(png|jpeg|jpg|gif);base64,(.+)$/i)
    if (!m) return null
    const ext = m[1].toLowerCase() === 'jpg' ? 'jpeg' : m[1].toLowerCase()
    return { buf: Buffer.from(m[2], 'base64'), ext: ext === 'jpeg' ? 'jpg' : ext, mime: `image/${ext}` }
  }
  let filePath = ''
  if (src.startsWith('file://')) {
    try { filePath = fileURLToPath(src) } catch { return null }
  } else if (src.startsWith('.noeflare/') && allowedRoots[0]) {
    filePath = join(allowedRoots[0], src)
  } else {
    return null
  }
  if (!existsSync(filePath)) return null
  const abs = resolve(filePath)
  const allowed = allowedRoots.some(r => {
    if (!r) return false
    const rel = relative(resolve(r), abs)
    return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))
  })
  if (!allowed) return null
  const rawExt = extname(abs).toLowerCase().slice(1)
  if (!['png', 'jpg', 'jpeg', 'gif'].includes(rawExt)) return null
  const ext = rawExt === 'jpeg' ? 'jpg' : rawExt
  const mime = ext === 'jpg' ? 'image/jpeg' : `image/${ext}`
  return { buf: readFileSync(abs), ext, mime }
}

/**
 * Pure-JS OOXML (.docx) generator ported conceptually from @xusu/space with zero extra dependencies.
 * Supports headings, paragraphs, marks (bold/italic/underline/strike/code/highlight/link/corpusMark),
 * blockquotes, callouts, bullet/ordered/task lists, tables, code blocks, horizontal rules,
 * embedded PNG/JPG/GIF images, and optional citation footnotes.
 */
export function buildDocxBuffer({ title = '未命名文稿', doc, citations = [], allowedRoots = [] }) {
  const mediaEntries = []
  const rels = [
    { id: 'rId1', type: 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles', target: 'styles.xml' },
  ]
  const contentExtSet = new Set()
  let nextRelId = 2
  let imgCounter = 0

  function addMedia(src) {
    const info = resolveImageBytes(src, allowedRoots)
    if (!info) return null
    imgCounter++
    const fileName = `image${imgCounter}.${info.ext}`
    const rId = `rId${nextRelId++}`
    mediaEntries.push({ name: `word/media/${fileName}`, data: info.buf })
    rels.push({
      id: rId,
      type: 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/image',
      target: `media/${fileName}`,
    })
    contentExtSet.add(`${info.ext}:${info.mime}`)
    const dims = getImageDimensions(info.buf, info.ext)
    const maxWidthEmu = 5715000 // ~15.8cm A4 content width
    const pxToEmu = 9525
    let cx = Math.max(1, dims.w) * pxToEmu
    let cy = Math.max(1, dims.h) * pxToEmu
    if (cx > maxWidthEmu) {
      const ratio = maxWidthEmu / cx
      cx = Math.round(cx * ratio)
      cy = Math.round(cy * ratio)
    }
    return { rId, cx, cy, id: imgCounter }
  }

  function addLinkRel(href) {
    if (!/^https?:\/\//i.test(String(href || ''))) return null
    const rId = `rId${nextRelId++}`
    rels.push({
      id: rId,
      type: 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink',
      target: href,
      targetMode: 'External',
    })
    return rId
  }

  function renderRunProps(marks = [], extra = {}) {
    const props = ['<w:rFonts w:ascii="PingFang SC" w:hAnsi="PingFang SC" w:eastAsia="PingFang SC"/>']
    const has = t => marks.some(m => m?.type === t)
    if (has('bold') || extra.bold) props.push('<w:b/>')
    if (has('italic') || extra.italic) props.push('<w:i/>')
    if (has('underline')) props.push('<w:u w:val="single"/>')
    if (has('strike')) props.push('<w:strike/>')
    if (has('code') || extra.mono) {
      props[0] = '<w:rFonts w:ascii="Menlo" w:hAnsi="Menlo" w:eastAsia="PingFang SC"/>'
      props.push('<w:shd w:val="clear" w:fill="F3F1EC"/>')
    }
    if (has('highlight')) props.push('<w:highlight w:val="yellow"/>')
    if (has('corpusMark') || has('shijuMark')) props.push('<w:u w:val="dotted" w:color="C84B31"/>')
    if (has('link') || extra.color) props.push(`<w:color w:val="${extra.color || '2B5C8F'}"/>`)
    if (extra.sizePt) props.push(`<w:sz w:val="${Math.round(extra.sizePt * 2)}"/><w:szCs w:val="${Math.round(extra.sizePt * 2)}"/>`)
    return `<w:rPr>${props.join('')}</w:rPr>`
  }

  function renderInlines(nodes = [], extra = {}) {
    const out = []
    for (const n of nodes) {
      if (!n) continue
      if (n.type === 'hardBreak') {
        out.push('<w:r><w:br/></w:r>')
        continue
      }
      if (n.type === 'text') {
        const text = String(n.text || '')
        const marks = n.marks || []
        const link = marks.find(m => m?.type === 'link')
        const rXml = `<w:r>${renderRunProps(marks, extra)}<w:t xml:space="preserve">${xmlEsc(text)}</w:t></w:r>`
        const linkRel = link?.attrs?.href ? addLinkRel(link.attrs.href) : null
        if (linkRel) out.push(`<w:hyperlink r:id="${linkRel}">${rXml}</w:hyperlink>`)
        else out.push(rXml)
      }
    }
    return out.join('')
  }

  function paragraphXml(innerXml, pProps = '') {
    return `<w:p>${pProps ? `<w:pPr>${pProps}</w:pPr>` : ''}${innerXml}</w:p>`
  }

  function renderBlocks(nodes = [], ctxOpts = {}) {
    const parts = []
    for (const node of nodes) {
      if (!node) continue
      switch (node.type) {
        case 'heading': {
          const level = Math.max(1, Math.min(3, Number(node.attrs?.level) || 2))
          const sz = level === 1 ? 18 : level === 2 ? 15 : 13
          parts.push(paragraphXml(
            renderInlines(node.content, { bold: true, sizePt: sz }),
            `<w:pStyle w:val="Heading${level}"/><w:spacing w:before="${level === 1 ? 280 : 220}" w:after="100"/><w:keepNext/>`
          ))
          break
        }
        case 'paragraph': {
          const indent = ctxOpts.indent ? `<w:ind w:left="${ctxOpts.indent}"/>` : ''
          const prefix = ctxOpts.prefix ? `<w:r>${renderRunProps([], { color: '555555' })}<w:t xml:space="preserve">${xmlEsc(ctxOpts.prefix)}</w:t></w:r>` : ''
          const quoteBorder = ctxOpts.quote
            ? '<w:pBdr><w:left w:val="single" w:sz="16" w:space="10" w:color="C84B31"/></w:pBdr><w:shd w:val="clear" w:fill="FAF7F4"/>'
            : ''
          parts.push(paragraphXml(
            prefix + renderInlines(node.content, ctxOpts.quote ? { color: '4A4640' } : {}),
            `<w:spacing w:after="120" w:line="360" w:lineRule="auto"/>${indent}${quoteBorder}`
          ))
          break
        }
        case 'blockquote':
        case 'callout': {
          parts.push(...renderBlocks(node.content || [], { quote: true, indent: 360 }))
          break
        }
        case 'bulletList': {
          for (const item of node.content || []) {
            const first = item.content?.[0]
            if (first) parts.push(...renderBlocks([first], { prefix: '•  ', indent: (ctxOpts.indent || 0) + 360 }))
            if ((item.content?.length || 0) > 1) parts.push(...renderBlocks(item.content.slice(1), { indent: (ctxOpts.indent || 0) + 540 }))
          }
          break
        }
        case 'orderedList': {
          let idx = Number(node.attrs?.start) || 1
          for (const item of node.content || []) {
            const first = item.content?.[0]
            if (first) parts.push(...renderBlocks([first], { prefix: `${idx}.  `, indent: (ctxOpts.indent || 0) + 360 }))
            if ((item.content?.length || 0) > 1) parts.push(...renderBlocks(item.content.slice(1), { indent: (ctxOpts.indent || 0) + 540 }))
            idx++
          }
          break
        }
        case 'taskList': {
          for (const item of node.content || []) {
            const mark = item.attrs?.checked ? '☑  ' : '☐  '
            const first = item.content?.[0]
            if (first) parts.push(...renderBlocks([first], { prefix: mark, indent: (ctxOpts.indent || 0) + 360 }))
          }
          break
        }
        case 'codeBlock': {
          const codeText = (node.content || []).map(x => x.text || '').join('')
          const lines = codeText.split(/\r?\n/)
          for (const line of lines) {
            parts.push(paragraphXml(
              `<w:r>${renderRunProps([], { mono: true, sizePt: 10, color: '2F2D29' })}<w:t xml:space="preserve">${xmlEsc(line)}</w:t></w:r>`,
              '<w:spacing w:after="40" w:line="280" w:lineRule="auto"/><w:shd w:val="clear" w:fill="F3F1EC"/><w:ind w:left="200" w:right="200"/>'
            ))
          }
          break
        }
        case 'horizontalRule': {
          parts.push(paragraphXml('', '<w:pBdr><w:bottom w:val="single" w:sz="6" w:space="6" w:color="DDD8CF"/></w:pBdr><w:spacing w:before="120" w:after="160"/>'))
          break
        }
        case 'image': {
          const img = addMedia(node.attrs?.src)
          if (img) {
            const alt = xmlEsc(node.attrs?.alt || `Image ${img.id}`)
            parts.push(paragraphXml(
              `<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${img.cx}" cy="${img.cy}"/><wp:docPr id="${img.id}" name="Image ${img.id}" descr="${alt}"/><a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:nvPicPr><pic:cNvPr id="${img.id}" name="img${img.id}"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${img.rId}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${img.cx}" cy="${img.cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`,
              '<w:jc w:val="center"/><w:spacing w:before="120" w:after="60"/>'
            ))
            if (node.attrs?.alt) {
              parts.push(paragraphXml(
                `<w:r>${renderRunProps([], { sizePt: 9.5, color: '7A756D' })}<w:t>${alt}</w:t></w:r>`,
                '<w:jc w:val="center"/><w:spacing w:after="140"/>'
              ))
            }
          }
          break
        }
        case 'table': {
          const rowsXml = (node.content || []).map((row, rIdx) => {
            const cellsXml = (row.content || []).map(cell => {
              const isHeader = cell.type === 'tableHeader' || rIdx === 0
              const shade = isHeader ? '<w:shd w:val="clear" w:fill="F3F1EC"/>' : ''
              const cellBlocks = (cell.content || []).map(b =>
                paragraphXml(renderInlines(b.content, isHeader ? { bold: true, sizePt: 10.5 } : { sizePt: 10.5 }), '<w:spacing w:after="40"/>')
              ).join('') || '<w:p/>'
              return `<w:tc><w:tcPr><w:tcMar><w:top w:w="90" w:type="dxa"/><w:left w:w="130" w:type="dxa"/><w:bottom w:w="90" w:type="dxa"/><w:right w:w="130" w:type="dxa"/></w:tcMar>${shade}</w:tcPr>${cellBlocks}</w:tc>`
            }).join('')
            return `<w:tr>${cellsXml}</w:tr>`
          }).join('')
          parts.push(`<w:tbl><w:tblPr><w:tblW w:w="5000" w:type="pct"/><w:tblBorders><w:top w:val="single" w:sz="6" w:color="D8D3C9"/><w:left w:val="single" w:sz="6" w:color="D8D3C9"/><w:bottom w:val="single" w:sz="6" w:color="D8D3C9"/><w:right w:val="single" w:sz="6" w:color="D8D3C9"/><w:insideH w:val="single" w:sz="4" w:color="E5E0D7"/><w:insideV w:val="single" w:sz="4" w:color="E5E0D7"/></w:tblBorders></w:tblPr>${rowsXml}</w:tbl>`)
          break
        }
        default: {
          if (Array.isArray(node.content)) parts.push(...renderBlocks(node.content, ctxOpts))
        }
      }
    }
    return parts
  }

  const bodyParts = []
  const cleanTitle = String(title || '').trim() || '未命名文稿'
  bodyParts.push(paragraphXml(
    `<w:r>${renderRunProps([], { bold: true, sizePt: 22, color: '1F1D1A' })}<w:t>${xmlEsc(cleanTitle)}</w:t></w:r>`,
    '<w:spacing w:before="60" w:after="220"/>'
  ))

  if (doc?.content?.length) {
    bodyParts.push(...renderBlocks(doc.content))
  }

  if (Array.isArray(citations) && citations.length) {
    bodyParts.push(paragraphXml('', '<w:pBdr><w:bottom w:val="single" w:sz="6" w:space="6" w:color="DDD8CF"/></w:pBdr><w:spacing w:before="280" w:after="160"/>'))
    bodyParts.push(paragraphXml(
      `<w:r>${renderRunProps([], { bold: true, sizePt: 13, color: '3D3934' })}<w:t>引用出处与备注</w:t></w:r>`,
      '<w:spacing w:after="100"/>'
    ))
    for (let i = 0; i < citations.length; i++) {
      const q = citations[i]
      const meta = [q.originTitle || q.source, q.originUrl].filter(Boolean).join(' · ')
      bodyParts.push(paragraphXml(
        `<w:r>${renderRunProps([], { sizePt: 10.5, color: '3D3934' })}<w:t xml:space="preserve">${xmlEsc(`[${i + 1}] ${q.text || ''}`)}</w:t></w:r>`,
        '<w:spacing w:after="40" w:line="300" w:lineRule="auto"/>'
      ))
      if (q.note) {
        bodyParts.push(paragraphXml(
          `<w:r>${renderRunProps([], { sizePt: 9.5, color: '8B6232' })}<w:t xml:space="preserve">${xmlEsc(`备注：${q.note}`)}</w:t></w:r>`,
          '<w:ind w:left="260"/><w:spacing w:after="30"/>'
        ))
      }
      if (meta) {
        bodyParts.push(paragraphXml(
          `<w:r>${renderRunProps([], { sizePt: 9, color: '7A756D' })}<w:t xml:space="preserve">${xmlEsc(meta)}</w:t></w:r>`,
          '<w:ind w:left="260"/><w:spacing w:after="90"/>'
        ))
      }
    }
  }

  const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing">
  <w:body>
    ${bodyParts.join('\n    ')}
    <w:sectPr>
      <w:pgSz w:w="11906" w:h="16838"/>
      <w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="720" w:footer="720"/>
    </w:sectPr>
  </w:body>
</w:document>`

  const stylesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:docDefaults>
    <w:rPrDefault><w:rPr><w:rFonts w:ascii="PingFang SC" w:hAnsi="PingFang SC" w:eastAsia="PingFang SC"/><w:sz w:val="22"/><w:szCs w:val="22"/><w:color w:val="1F1D1A"/></w:rPr></w:rPrDefault>
    <w:pPrDefault><w:pPr><w:spacing w:after="120" w:line="360" w:lineRule="auto"/></w:pPr></w:pPrDefault>
  </w:docDefaults>
  <w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>
  <w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:rPr><w:b/><w:sz w:val="36"/><w:szCs w:val="36"/></w:rPr></w:style>
  <w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/><w:basedOn w:val="Normal"/><w:rPr><w:b/><w:sz w:val="30"/><w:szCs w:val="30"/></w:rPr></w:style>
  <w:style w:type="paragraph" w:styleId="Heading3"><w:name w:val="heading 3"/><w:basedOn w:val="Normal"/><w:rPr><w:b/><w:sz w:val="26"/><w:szCs w:val="26"/></w:rPr></w:style>
</w:styles>`

  const docRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  ${rels.map(r => `<Relationship Id="${r.id}" Type="${r.type}" Target="${xmlEsc(r.target)}"${r.targetMode ? ` TargetMode="${r.targetMode}"` : ''}/>`).join('\n  ')}
</Relationships>`

  const rootRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`

  const extraDefaults = [...contentExtSet].map(pair => {
    const [ext, mime] = pair.split(':')
    return `<Default Extension="${ext}" ContentType="${mime}"/>`
  }).join('\n  ')

  const contentTypesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  ${extraDefaults}
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
  <Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
</Types>`

  return buildZip([
    { name: '[Content_Types].xml', data: contentTypesXml },
    { name: '_rels/.rels', data: rootRelsXml },
    { name: 'word/document.xml', data: documentXml },
    { name: 'word/styles.xml', data: stylesXml },
    { name: 'word/_rels/document.xml.rels', data: docRelsXml },
    ...mediaEntries,
  ])
}
