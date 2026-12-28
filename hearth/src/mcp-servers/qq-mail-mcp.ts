/**
 * Built-in Zero-Dependency QQ Mail / Generic IMAP+SMTP Standard MCP Server (stdio, protocol 2025-03-26).
 * Uses Node.js built-in `node:tls` and `TextDecoder` (utf-8 / gb18030 / gbk / big5 / iso-8859-1).
 * Exports pure decoding helpers for direct regression testing in Hearth selftest.
 */
import * as tls from 'node:tls'
import {createInterface} from 'node:readline'
import {pathToFileURL} from 'node:url'
import {
  decodeModifiedUtf7,
  decodeRfc2047,
  parseRawHeaders,
  splitHeaderAndBody,
  decodeMimeBody,
  type DecodedMimeResult,
} from './mail-mime.ts'

export {
  decodeModifiedUtf7,
  decodeRfc2047,
  parseRawHeaders,
  splitHeaderAndBody,
  decodeMimeBody,
  type DecodedMimeResult,
}

const PROTOCOL_VERSION = '2025-03-26'

interface ToolDef {
  name: string
  description: string
  inputSchema: Record<string, any>
  annotations: {readOnlyHint: boolean}
  handler: (args: Record<string, any>) => Promise<any>
}

function getMailConfig() {
  const user = String(process.env.EMAIL_USER || '').trim()
  const pass = String(process.env.EMAIL_PASS || '').trim()
  const imapHost = String(process.env.IMAP_HOST || 'imap.qq.com').trim()
  const imapPort = Number(process.env.IMAP_PORT || 993) || 993
  const smtpHost = String(process.env.SMTP_HOST || 'smtp.qq.com').trim()
  const smtpPort = Number(process.env.SMTP_PORT || 465) || 465
  if (!user || !pass) {
    throw new Error('缺少邮箱凭证：请在设置页填写 QQ 邮箱地址与 16 位 IMAP/SMTP 授权码。')
  }
  return {user, pass, imapHost, imapPort, smtpHost, smtpPort}
}

// ---------------------------------------------------------------------------
// Buffer-based IMAP TLS Client (supports {N}\r\n literals accurately)
// ---------------------------------------------------------------------------

function quoteImapString(val: string): string {
  return `"${String(val).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`
}

interface ImapResponse {
  status: string
  raw: Buffer
  literals: Buffer[]
}

class ImapClient {
  private socket: tls.TLSSocket | null = null
  private buf: Buffer = Buffer.alloc(0)
  private waiters: Array<() => void> = []
  private closedErr: Error | null = null
  private tagSeq = 0

  async connect(host: string, port: number, timeoutMs = 15000) {
    this.socket = await new Promise<tls.TLSSocket>((resolve, reject) => {
      const sock = tls.connect({host, port, servername: host}, () => resolve(sock))
      const timer = setTimeout(() => {
        sock.destroy(new Error(`连接 IMAP 服务器超时（${host}:${port}）`))
      }, timeoutMs)
      sock.once('secureConnect', () => clearTimeout(timer))
      sock.once('error', err => {
        clearTimeout(timer)
        reject(new Error(`连接 IMAP 失败：${err.message}`))
      })
    })
    this.socket.on('data', chunk => {
      this.buf = Buffer.concat([this.buf, Buffer.from(chunk)])
      this.flushWaiters()
    })
    this.socket.on('error', err => {
      this.closedErr = err
      this.flushWaiters()
    })
    this.socket.on('close', () => {
      this.closedErr ||= new Error('IMAP 连接已关闭')
      this.flushWaiters()
    })
    await this.readLine()
  }

  private flushWaiters() {
    const list = this.waiters
    this.waiters = []
    for (const fn of list) fn()
  }

  private waitData(timeoutMs = 20000): Promise<void> {
    if (this.closedErr) return Promise.reject(this.closedErr)
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.waiters = this.waiters.filter(w => w !== onData)
        reject(new Error('IMAP 读取响应超时'))
      }, timeoutMs)
      const onData = () => {
        clearTimeout(timer)
        if (this.closedErr && this.buf.length === 0) reject(this.closedErr)
        else resolve()
      }
      this.waiters.push(onData)
    })
  }

  private async readLine(): Promise<Buffer> {
    for (;;) {
      const idx = this.buf.indexOf('\r\n')
      if (idx >= 0) {
        const line = this.buf.subarray(0, idx)
        this.buf = this.buf.subarray(idx + 2)
        return line
      }
      await this.waitData()
    }
  }

  private async readExact(len: number): Promise<Buffer> {
    while (this.buf.length < len) {
      await this.waitData()
    }
    const out = this.buf.subarray(0, len)
    this.buf = this.buf.subarray(len)
    return out
  }

  async command(cmd: string): Promise<ImapResponse> {
    if (!this.socket || this.socket.destroyed) throw new Error('IMAP 未连接')
    const tag = `A${++this.tagSeq}`
    this.socket.write(`${tag} ${cmd}\r\n`)
    const chunks: Buffer[] = []
    const literals: Buffer[] = []
    for (;;) {
      const lineBuf = await this.readLine()
      const lineStr = lineBuf.toString('latin1')
      chunks.push(lineBuf, Buffer.from('\r\n'))
      const litMatch = lineStr.match(/\{(\d+)\}$/)
      if (litMatch) {
        const litLen = Number(litMatch[1])
        const litBuf = await this.readExact(litLen)
        literals.push(litBuf)
        chunks.push(litBuf)
        continue
      }
      if (lineStr.startsWith(`${tag} `)) {
        const status = lineStr.slice(tag.length + 1).trim()
        if (!/^OK\b/i.test(status)) {
          throw new Error(`IMAP 命令失败（${cmd.split(' ')[0]}）：${status}`)
        }
        return {status, raw: Buffer.concat(chunks), literals}
      }
    }
  }

  async login(user: string, pass: string) {
    try {
      await this.command(`LOGIN ${quoteImapString(user)} ${quoteImapString(pass)}`)
    } catch (e: any) {
      throw new Error(`QQ 邮箱 IMAP 登录失败：${e?.message || e}。请确认已开启 IMAP/SMTP 服务，且填写的是 16 位授权码而非 QQ 密码。`)
    }
  }

  async close() {
    if (!this.socket) return
    try {
      if (!this.socket.destroyed) {
        this.socket.write(`A${++this.tagSeq} LOGOUT\r\n`)
      }
    } catch {}
    try { this.socket.destroy() } catch {}
    this.socket = null
  }
}

async function withImap<T>(fn: (imap: ImapClient) => Promise<T>): Promise<T> {
  const cfg = getMailConfig()
  const imap = new ImapClient()
  try {
    await imap.connect(cfg.imapHost, cfg.imapPort)
    await imap.login(cfg.user, cfg.pass)
    return await fn(imap)
  } finally {
    await imap.close()
  }
}

function parseEnvelopeSummary(uid: number, flagsStr: string, rawHeader: Buffer) {
  const headers = parseRawHeaders(rawHeader.toString('latin1'))
  return {
    uid,
    from: decodeRfc2047(headers.get('from') || ''),
    to: decodeRfc2047(headers.get('to') || ''),
    subject: decodeRfc2047(headers.get('subject') || '（无主题）'),
    date: headers.get('date') || '',
    unread: !/\\Seen\b/i.test(flagsStr),
  }
}

async function fetchHeaderSummaries(imap: ImapClient, uids: number[]) {
  if (!uids.length) return []
  const res = await imap.command(`UID FETCH ${uids.join(',')} (UID FLAGS BODY.PEEK[HEADER.FIELDS (FROM TO SUBJECT DATE)])`)
  const items: ReturnType<typeof parseEnvelopeSummary>[] = []
  const rawStr = res.raw.toString('latin1')
  const metaMatches = [...rawStr.matchAll(/\* \d+ FETCH \(([^\r\n]*?)\{(\d+)\}\r\n/gi)]
  for (let i = 0; i < metaMatches.length; i++) {
    const meta = metaMatches[i][1]
    const uid = Number((meta.match(/UID\s+(\d+)/i) || [])[1] || 0)
    const flags = (meta.match(/FLAGS\s*\(([^)]*)\)/i) || [])[1] || ''
    const lit = res.literals[i]
    if (uid && lit) items.push(parseEnvelopeSummary(uid, flags, lit))
  }
  return items.sort((a, b) => b.uid - a.uid)
}

function formatImapDate(daysAgo: number): string {
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
  const d = new Date(Date.now() - Math.max(0, daysAgo) * 86400_000)
  return `${String(d.getUTCDate()).padStart(2, '0')}-${months[d.getUTCMonth()]}-${d.getUTCFullYear()}`
}

// ---------------------------------------------------------------------------
// SMTP TLS Client (port 465 implicit TLS, dot-stuffing, multi-recipient)
// ---------------------------------------------------------------------------

function encodeMimeHeaderValue(val: string): string {
  if (/^[\x20-\x7e]*$/.test(val)) return val
  return `=?UTF-8?B?${Buffer.from(val, 'utf8').toString('base64')}?=`
}

function wrapBase64(b64: string, width = 76): string {
  const lines: string[] = []
  for (let i = 0; i < b64.length; i += width) lines.push(b64.slice(i, i + width))
  return lines.join('\r\n')
}

async function sendSmtpMail(opts: {to: string[], cc?: string[], subject: string, body: string}) {
  const cfg = getMailConfig()
  const recipients = [...opts.to, ...(opts.cc || [])].map(s => s.trim()).filter(Boolean)
  if (!recipients.length) throw new Error('至少需要一个收件人邮箱地址')

  const socket = await new Promise<tls.TLSSocket>((resolve, reject) => {
    const sock = tls.connect({host: cfg.smtpHost, port: cfg.smtpPort, servername: cfg.smtpHost}, () => resolve(sock))
    const timer = setTimeout(() => sock.destroy(new Error(`连接 SMTP 服务器超时（${cfg.smtpHost}:${cfg.smtpPort}）`)), 15000)
    sock.once('secureConnect', () => clearTimeout(timer))
    sock.once('error', err => {
      clearTimeout(timer)
      reject(new Error(`连接 SMTP 失败：${err.message}`))
    })
  })

  let buf = ''
  let waiters: Array<() => void> = []
  let sockErr: Error | null = null
  socket.on('data', chunk => {
    buf += Buffer.from(chunk).toString('utf8')
    const list = waiters; waiters = []
    for (const fn of list) fn()
  })
  socket.on('error', err => {
    sockErr = err
    const list = waiters; waiters = []
    for (const fn of list) fn()
  })

  const readReply = async (): Promise<{code: number, text: string}> => {
    const lines: string[] = []
    for (;;) {
      const nl = buf.indexOf('\r\n')
      if (nl < 0) {
        if (sockErr) throw sockErr
        await new Promise<void>(r => waiters.push(r))
        continue
      }
      const line = buf.slice(0, nl)
      buf = buf.slice(nl + 2)
      lines.push(line)
      if (/^\d{3} /.test(line) || /^\d{3}$/.test(line)) {
        return {code: Number(line.slice(0, 3)), text: lines.join('\n')}
      }
    }
  }

  const expect = async (expected: number[], label: string) => {
    const rep = await readReply()
    if (!expected.includes(rep.code)) {
      throw new Error(`SMTP ${label} 失败（${rep.code}）：${rep.text}`)
    }
    return rep
  }

  const sendLine = (line: string) => socket.write(line + '\r\n')

  try {
    await expect([220], '握手')
    sendLine('EHLO noeflare.local')
    await expect([250], 'EHLO')
    sendLine('AUTH LOGIN')
    await expect([334], 'AUTH LOGIN')
    sendLine(Buffer.from(cfg.user, 'utf8').toString('base64'))
    await expect([334], '用户名')
    sendLine(Buffer.from(cfg.pass, 'utf8').toString('base64'))
    await expect([235], '授权码认证')
    sendLine(`MAIL FROM:<${cfg.user}>`)
    await expect([250], 'MAIL FROM')
    for (const addr of recipients) {
      sendLine(`RCPT TO:<${addr}>`)
      await expect([250, 251], `RCPT TO ${addr}`)
    }
    sendLine('DATA')
    await expect([354], 'DATA')

    const msgId = `<${Date.now()}.${Math.random().toString(36).slice(2)}@noeflare.local>`
    const headerLines = [
      `From: ${cfg.user}`,
      `To: ${opts.to.join(', ')}`,
      ...(opts.cc?.length ? [`Cc: ${opts.cc.join(', ')}`] : []),
      `Subject: ${encodeMimeHeaderValue(opts.subject)}`,
      `Date: ${new Date().toUTCString()}`,
      `Message-ID: ${msgId}`,
      'MIME-Version: 1.0',
      'Content-Type: text/plain; charset=UTF-8',
      'Content-Transfer-Encoding: base64',
    ]
    const bodyB64 = wrapBase64(Buffer.from(String(opts.body || ''), 'utf8').toString('base64'))
    const rawMsg = (headerLines.join('\r\n') + '\r\n\r\n' + bodyB64)
      .split('\r\n')
      .map(l => (l.startsWith('.') ? '.' + l : l))
      .join('\r\n')
    socket.write(rawMsg + '\r\n.\r\n')
    const dataRep = await expect([250], '发送正文')
    sendLine('QUIT')
    return {ok: true, messageId: msgId, recipients, response: dataRep.text}
  } finally {
    try { socket.destroy() } catch {}
  }
}

// ---------------------------------------------------------------------------
// MCP Tools Registry
// ---------------------------------------------------------------------------

function normalizeRecipientList(val: any): string[] {
  if (Array.isArray(val)) return val.map(x => String(x || '').trim()).filter(Boolean)
  if (typeof val === 'string') return val.split(/[,;\s]+/).map(x => x.trim()).filter(Boolean)
  return []
}

const TOOLS: ToolDef[] = [
  {
    name: 'qqmail_list_folders',
    description: '列出 QQ 邮箱所有文件夹（自动解码中文文件夹名）及收件箱邮件数量。',
    inputSchema: {type: 'object', properties: {}},
    annotations: {readOnlyHint: true},
    async handler() {
      return withImap(async imap => {
        const res = await imap.command('LIST "" "*"')
        const folders: {rawName: string, name: string}[] = []
        for (const line of res.raw.toString('latin1').split(/\r?\n/)) {
          const m = line.match(/^\* LIST \([^)]*\) (?:"[^"]*"|NIL) (?:"((?:\\.|[^"])*)"|(\S+))$/i)
          if (!m) continue
          const rawName = (m[1] !== undefined ? m[1].replace(/\\(["\\])/g, '$1') : m[2]) || ''
          if (rawName) folders.push({rawName, name: decodeModifiedUtf7(rawName)})
        }
        const statusRes = await imap.command('STATUS "INBOX" (MESSAGES UNSEEN)').catch(() => null)
        let inboxMessages = 0
        let inboxUnseen = 0
        if (statusRes) {
          const sm = statusRes.raw.toString('latin1').match(/MESSAGES\s+(\d+)\s+UNSEEN\s+(\d+)/i)
          if (sm) {
            inboxMessages = Number(sm[1])
            inboxUnseen = Number(sm[2])
          }
        }
        return {folders, inbox: {messages: inboxMessages, unseen: inboxUnseen}}
      })
    },
  },
  {
    name: 'qqmail_list_messages',
    description: '列出 QQ 邮箱指定文件夹（默认 INBOX）最近的邮件摘要（uid、发件人、主题、时间、未读状态）。',
    inputSchema: {
      type: 'object',
      properties: {
        folder: {type: 'string', description: '文件夹原始名或 INBOX，默认 INBOX'},
        limit: {type: 'integer', minimum: 1, maximum: 50, description: '返回数量，默认 20'},
      },
    },
    annotations: {readOnlyHint: true},
    async handler(args) {
      const folder = String(args.folder || 'INBOX')
      const limit = Math.min(Math.max(Number(args.limit || 20), 1), 50)
      return withImap(async imap => {
        await imap.command(`EXAMINE ${quoteImapString(folder)}`)
        const searchRes = await imap.command('UID SEARCH ALL')
        const sm = searchRes.raw.toString('latin1').match(/\* SEARCH([^\r\n]*)/i)
        const allUids = (sm?.[1] || '').trim().split(/\s+/).filter(Boolean).map(Number).filter(n => n > 0)
        const slice = allUids.slice(-limit)
        const items = await fetchHeaderSummaries(imap, slice)
        return {folder, total: allUids.length, items}
      })
    },
  },
  {
    name: 'qqmail_search_messages',
    description: '按关键词、发件人、主题、未读状态或最近天数搜索 QQ 邮箱邮件（中文关键词自动走本地头信息过滤避免服务器兼容性问题）。',
    inputSchema: {
      type: 'object',
      properties: {
        folder: {type: 'string', description: '默认 INBOX'},
        query: {type: 'string', description: '关键词（匹配主题或发件人）'},
        from: {type: 'string', description: '发件人过滤'},
        subject: {type: 'string', description: '主题过滤'},
        unread_only: {type: 'boolean', description: '仅看未读邮件'},
        days: {type: 'integer', minimum: 1, maximum: 365, description: '仅搜索最近 N 天'},
        limit: {type: 'integer', minimum: 1, maximum: 50, description: '最多返回条数，默认 20'},
      },
    },
    annotations: {readOnlyHint: true},
    async handler(args) {
      const folder = String(args.folder || 'INBOX')
      const limit = Math.min(Math.max(Number(args.limit || 20), 1), 50)
      const q = String(args.query || '').trim()
      const from = String(args.from || '').trim()
      const subject = String(args.subject || '').trim()
      const isAscii = (s: string) => /^[\x20-\x7e]*$/.test(s)
      const needLocalFilter =
        (q && !isAscii(q)) || (from && !isAscii(from)) || (subject && !isAscii(subject)) || !!q

      return withImap(async imap => {
        await imap.command(`EXAMINE ${quoteImapString(folder)}`)
        const criteria: string[] = []
        if (args.unread_only) criteria.push('UNSEEN')
        if (args.days) criteria.push(`SINCE ${formatImapDate(Number(args.days))}`)
        if (from && isAscii(from)) criteria.push(`FROM ${quoteImapString(from)}`)
        if (subject && isAscii(subject)) criteria.push(`SUBJECT ${quoteImapString(subject)}`)
        if (!criteria.length) criteria.push('ALL')
        const searchRes = await imap.command(`UID SEARCH ${criteria.join(' ')}`)
        const sm = searchRes.raw.toString('latin1').match(/\* SEARCH([^\r\n]*)/i)
        const allUids = (sm?.[1] || '').trim().split(/\s+/).filter(Boolean).map(Number).filter(n => n > 0)
        const fetchCount = needLocalFilter ? Math.min(allUids.length, 80) : Math.min(allUids.length, limit)
        let items = await fetchHeaderSummaries(imap, allUids.slice(-fetchCount))
        if (q) {
          const ql = q.toLowerCase()
          items = items.filter(it => it.subject.toLowerCase().includes(ql) || it.from.toLowerCase().includes(ql))
        }
        if (from) {
          const fl = from.toLowerCase()
          items = items.filter(it => it.from.toLowerCase().includes(fl))
        }
        if (subject) {
          const sl = subject.toLowerCase()
          items = items.filter(it => it.subject.toLowerCase().includes(sl))
        }
        return {folder, matched: items.length, items: items.slice(0, limit)}
      })
    },
  },
  {
    name: 'qqmail_read_message',
    description: '只读读取 QQ 邮箱单封邮件完整内容与附件清单（使用 BODY.PEEK[]，不会改动未读状态）。',
    inputSchema: {
      type: 'object',
      required: ['uid'],
      properties: {
        uid: {type: 'integer', description: '邮件 UID'},
        folder: {type: 'string', description: '文件夹名，默认 INBOX'},
      },
    },
    annotations: {readOnlyHint: true},
    async handler(args) {
      const uid = Number(args.uid)
      const folder = String(args.folder || 'INBOX')
      if (!Number.isInteger(uid) || uid <= 0) throw new Error('无效的邮件 UID')
      return withImap(async imap => {
        await imap.command(`EXAMINE ${quoteImapString(folder)}`)
        const res = await imap.command(`UID FETCH ${uid} (FLAGS INTERNALDATE BODY.PEEK[])`)
        const rawBytes = res.literals[0]
        if (!rawBytes) throw new Error(`未找到 UID=${uid} 的邮件`)
        const metaStr = res.raw.toString('latin1')
        const flags = (metaStr.match(/FLAGS\s*\(([^)]*)\)/i) || [])[1] || ''
        const {headers, body} = splitHeaderAndBody(rawBytes)
        const decoded = decodeMimeBody(body, headers)
        return {
          uid,
          folder,
          from: decodeRfc2047(headers.get('from') || ''),
          to: decodeRfc2047(headers.get('to') || ''),
          cc: decodeRfc2047(headers.get('cc') || ''),
          subject: decodeRfc2047(headers.get('subject') || '（无主题）'),
          date: headers.get('date') || '',
          unread: !/\\Seen\b/i.test(flags),
          text: decoded.text.slice(0, 24000),
          attachments: decoded.attachments,
        }
      })
    },
  },
  {
    name: 'qqmail_send_message',
    description: '通过 QQ 邮箱 SMTP 发送纯文本邮件（写操作，执行前会弹窗请求用户确认）。',
    inputSchema: {
      type: 'object',
      required: ['to', 'subject', 'body'],
      properties: {
        to: {
          description: '收件人邮箱地址（字符串或数组，支持逗号分隔）',
          oneOf: [{type: 'string'}, {type: 'array', items: {type: 'string'}}],
        },
        cc: {
          description: '可选：抄送邮箱地址',
          oneOf: [{type: 'string'}, {type: 'array', items: {type: 'string'}}],
        },
        subject: {type: 'string', description: '邮件主题'},
        body: {type: 'string', description: '邮件正文（UTF-8 纯文本）'},
      },
    },
    annotations: {readOnlyHint: false},
    async handler(args) {
      const to = normalizeRecipientList(args.to)
      const cc = normalizeRecipientList(args.cc)
      return sendSmtpMail({to, cc, subject: String(args.subject || ''), body: String(args.body || '')})
    },
  },
]

function writeRpc(msg: any) {
  process.stdout.write(JSON.stringify(msg) + '\n')
}

async function handleRequest(msg: any) {
  const {id, method, params} = msg || {}
  if (method === 'notifications/initialized' || method === 'notifications/cancelled') return
  if (method === 'initialize') {
    writeRpc({
      jsonrpc: '2.0',
      id,
      result: {
        protocolVersion: PROTOCOL_VERSION,
        capabilities: {tools: {}},
        serverInfo: {name: 'noeflare-qq-mail-mcp', version: '1.0.0'},
      },
    })
    return
  }
  if (method === 'ping') {
    writeRpc({jsonrpc: '2.0', id, result: {}})
    return
  }
  if (method === 'tools/list') {
    writeRpc({
      jsonrpc: '2.0',
      id,
      result: {
        tools: TOOLS.map(t => ({
          name: t.name,
          description: t.description,
          inputSchema: t.inputSchema,
          annotations: t.annotations,
        })),
      },
    })
    return
  }
  if (method === 'tools/call') {
    const tool = TOOLS.find(t => t.name === params?.name)
    if (!tool) {
      writeRpc({
        jsonrpc: '2.0',
        id,
        result: {isError: true, content: [{type: 'text', text: `未知 QQ 邮箱工具：${params?.name}`}]},
      })
      return
    }
    try {
      const out = await tool.handler(params?.arguments || {})
      writeRpc({
        jsonrpc: '2.0',
        id,
        result: {isError: false, content: [{type: 'text', text: JSON.stringify(out, null, 2)}]},
      })
    } catch (err: any) {
      writeRpc({
        jsonrpc: '2.0',
        id,
        result: {isError: true, content: [{type: 'text', text: err?.message || String(err)}]},
      })
    }
    return
  }
  if (id !== undefined && id !== null) {
    writeRpc({jsonrpc: '2.0', id, error: {code: -32601, message: `Method not found: ${method}`}})
  }
}

export function startQqMailMcpServer() {
  const rl = createInterface({input: process.stdin})
  rl.on('line', line => {
    const trimmed = line.trim()
    if (!trimmed) return
    let msg: any
    try { msg = JSON.parse(trimmed) } catch { return }
    void handleRequest(msg).catch(e => {
      process.stderr.write(`[qq-mail-mcp] ${e?.message || e}\n`)
    })
  })
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  startQqMailMcpServer()
}
