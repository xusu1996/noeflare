/**
 * Pure zero-dependency mail decoding utilities (Modified UTF-7, RFC 2047, MIME/QP/Multipart).
 * Safe to import from tests or kernel CLI without side effects or stdio listeners.
 */

/** Decode IMAP Modified UTF-7 mailbox names (e.g. "&XfJT0ZAB-" -> "已发送"). */
export function decodeModifiedUtf7(input: string): string {
  if (!input || !input.includes('&')) return input
  return input.replace(/&([^-]*)-/g, (_m, b64: string) => {
    if (!b64) return '&'
    const std = b64.replace(/,/g, '/')
    const padLen = (4 - (std.length % 4)) % 4
    const buf = Buffer.from(std + '='.repeat(padLen), 'base64')
    let out = ''
    for (let i = 0; i + 1 < buf.length; i += 2) {
      out += String.fromCharCode((buf[i] << 8) | buf[i + 1])
    }
    return out
  })
}

function normalizeCharset(raw?: string): string {
  const c = String(raw || 'utf-8').trim().toLowerCase().replace(/^["']|["']$/g, '')
  if (c === 'gb2312' || c === 'gbk' || c === 'cp936' || c === 'csgb2312') return 'gb18030'
  if (c === 'latin1' || c === 'us-ascii' || c === 'ascii') return 'iso-8859-1'
  return c || 'utf-8'
}

function decodeBytes(buf: Buffer, charset?: string): string {
  const enc = normalizeCharset(charset)
  try {
    return new TextDecoder(enc, {fatal: false}).decode(buf)
  } catch {
    return buf.toString('utf8')
  }
}

function decodeQuotedPrintableBytes(raw: string): Buffer {
  const cleaned = raw.replace(/=\r?\n/g, '')
  const bytes: number[] = []
  for (let i = 0; i < cleaned.length; i++) {
    const ch = cleaned[i]
    if (ch === '=' && i + 2 < cleaned.length && /^[0-9A-Fa-f]{2}$/.test(cleaned.slice(i + 1, i + 3))) {
      bytes.push(parseInt(cleaned.slice(i + 1, i + 3), 16))
      i += 2
    } else {
      bytes.push(cleaned.charCodeAt(i) & 0xff)
    }
  }
  return Buffer.from(bytes)
}

/** Decode RFC 2047 encoded words (`=?charset?B|Q?...?=`) including adjacent multi-chunk words. */
export function decodeRfc2047(input: string): string {
  if (!input || !input.includes('=?')) return input
  const collapsed = input.replace(/(\?=)\s+(=\?)/g, '$1$2')
  return collapsed.replace(/=\?([^?]+)\?([BbQq])\?([^?]*)\?=/g, (_m, charset: string, enc: string, text: string) => {
    try {
      if (enc.toUpperCase() === 'B') {
        return decodeBytes(Buffer.from(text, 'base64'), charset)
      }
      const q = text.replace(/_/g, ' ')
      return decodeBytes(decodeQuotedPrintableBytes(q), charset)
    } catch {
      return _m
    }
  })
}

export function parseRawHeaders(rawHeaderText: string): Map<string, string> {
  const map = new Map<string, string>()
  const unfolded = rawHeaderText.replace(/\r?\n[ \t]+/g, ' ')
  for (const line of unfolded.split(/\r?\n/)) {
    const idx = line.indexOf(':')
    if (idx <= 0) continue
    const key = line.slice(0, idx).trim().toLowerCase()
    const val = line.slice(idx + 1).trim()
    if (map.has(key)) map.set(key, `${map.get(key)}\n${val}`)
    else map.set(key, val)
  }
  return map
}

export function splitHeaderAndBody(rawBytes: Buffer): {headers: Map<string, string>, body: Buffer} {
  let idx = rawBytes.indexOf('\r\n\r\n')
  let sepLen = 4
  if (idx < 0) {
    idx = rawBytes.indexOf('\n\n')
    sepLen = 2
  }
  if (idx < 0) return {headers: new Map(), body: rawBytes}
  const headText = rawBytes.subarray(0, idx).toString('latin1')
  return {headers: parseRawHeaders(headText), body: rawBytes.subarray(idx + sepLen)}
}

function parseHeaderParams(headerVal: string): {value: string, params: Record<string, string>} {
  const parts = headerVal.split(';')
  const value = (parts[0] || '').trim().toLowerCase()
  const params: Record<string, string> = {}
  for (let i = 1; i < parts.length; i++) {
    const eq = parts[i].indexOf('=')
    if (eq <= 0) continue
    const k = parts[i].slice(0, eq).trim().toLowerCase()
    let v = parts[i].slice(eq + 1).trim()
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
      v = v.slice(1, -1)
    }
    params[k] = v
  }
  return {value, params}
}

function stripHtmlToText(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|tr|h[1-6])>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/[ \t]+/g, ' ')
    .replace(/\n\s*\n\s*\n+/g, '\n\n')
    .trim()
}

export interface DecodedMimeResult {
  text: string
  attachments: {filename: string, contentType: string, sizeBytes: number}[]
}

/** Recursively decode MIME message bodies (base64, quoted-printable, multipart/*). */
export function decodeMimeBody(rawBytes: Buffer, headersMap?: Map<string, string>): DecodedMimeResult {
  let headers = headersMap
  let body = rawBytes
  if (!headers) {
    const split = splitHeaderAndBody(rawBytes)
    headers = split.headers
    body = split.body
  }
  const ctRaw = headers.get('content-type') || 'text/plain; charset=utf-8'
  const ct = parseHeaderParams(ctRaw)
  const cte = String(headers.get('content-transfer-encoding') || '').trim().toLowerCase()
  const cdRaw = headers.get('content-disposition') || ''
  const cd = cdRaw ? parseHeaderParams(cdRaw) : {value: '', params: {} as Record<string, string>}

  if (ct.value.startsWith('multipart/') && ct.params.boundary) {
    const boundaryStr = `--${ct.params.boundary}`
    const boundaryBuf = Buffer.from(boundaryStr, 'latin1')
    const plainTexts: string[] = []
    const htmlTexts: string[] = []
    const attachments: DecodedMimeResult['attachments'] = []
    let pos = body.indexOf(boundaryBuf)
    while (pos >= 0) {
      let start = pos + boundaryBuf.length
      if (body.subarray(start, start + 2).toString('latin1') === '--') break
      if (body.subarray(start, start + 2).toString('latin1') === '\r\n') start += 2
      else if (body[start] === 10) start += 1
      const next = body.indexOf(boundaryBuf, start)
      if (next < 0) break
      let end = next
      if (end >= 2 && body.subarray(end - 2, end).toString('latin1') === '\r\n') end -= 2
      else if (end >= 1 && body[end - 1] === 10) end -= 1
      const partBuf = body.subarray(start, end)
      const splitPart = splitHeaderAndBody(partBuf)
      const pCt = parseHeaderParams(splitPart.headers.get('content-type') || 'text/plain; charset=utf-8')
      const pCd = parseHeaderParams(splitPart.headers.get('content-disposition') || '')
      const rawFilename = pCd.params.filename || pCt.params.name || ''
      if (rawFilename || pCd.value === 'attachment') {
        const pCte = String(splitPart.headers.get('content-transfer-encoding') || '').trim().toLowerCase()
        const estBytes = pCte === 'base64'
          ? Math.floor(splitPart.body.toString('latin1').replace(/\s+/g, '').length * 0.75)
          : splitPart.body.length
        attachments.push({
          filename: decodeRfc2047(rawFilename) || 'attachment',
          contentType: pCt.value || 'application/octet-stream',
          sizeBytes: estBytes,
        })
      } else if (pCt.value.startsWith('multipart/')) {
        const sub = decodeMimeBody(splitPart.body, splitPart.headers)
        if (sub.text) plainTexts.push(sub.text)
        attachments.push(...sub.attachments)
      } else {
        const sub = decodeMimeBody(splitPart.body, splitPart.headers)
        if (pCt.value === 'text/plain') {
          if (sub.text) plainTexts.push(sub.text)
        } else if (pCt.value === 'text/html') {
          if (sub.text) htmlTexts.push(sub.text)
        }
        attachments.push(...sub.attachments)
      }
      pos = next
    }
    const chosen = plainTexts.filter(Boolean).join('\n\n') || htmlTexts.filter(Boolean).join('\n\n')
    return {text: chosen.trim(), attachments}
  }

  let decodedBuf: Buffer
  if (cte === 'base64') {
    decodedBuf = Buffer.from(body.toString('latin1').replace(/\s+/g, ''), 'base64')
  } else if (cte === 'quoted-printable') {
    decodedBuf = decodeQuotedPrintableBytes(body.toString('latin1'))
  } else {
    decodedBuf = body
  }
  const str = decodeBytes(decodedBuf, ct.params.charset || 'utf-8')
  const text = ct.value === 'text/html' ? stripHtmlToText(str) : str.trim()
  const rawFilename = cd.params.filename || ct.params.name || ''
  const attachments = rawFilename
    ? [{filename: decodeRfc2047(rawFilename), contentType: ct.value || 'application/octet-stream', sizeBytes: decodedBuf.length}]
    : []
  return {text, attachments}
}
