/**
 * Built-in Zero-Dependency Feishu / Lark Standard MCP Server (stdio, protocol 2025-03-26).
 * Reads APP_ID / LARK_APP_ID, APP_SECRET / LARK_APP_SECRET, LARK_DOMAIN (default https://open.feishu.cn).
 * Only talks to stdout with single-line JSON-RPC 2.0 messages; diagnostics go to stderr.
 */
import {createInterface} from 'node:readline'
import {pathToFileURL} from 'node:url'

const PROTOCOL_VERSION = '2025-03-26'

interface ToolDef {
  name: string
  description: string
  inputSchema: Record<string, any>
  annotations: {readOnlyHint: boolean}
  handler: (args: Record<string, any>) => Promise<any>
}

function getConfig() {
  const appId = String(process.env.APP_ID || process.env.LARK_APP_ID || '').trim()
  const appSecret = String(process.env.APP_SECRET || process.env.LARK_APP_SECRET || '').trim()
  const domain = String(process.env.LARK_DOMAIN || 'https://open.feishu.cn').trim().replace(/\/+$/, '')
  return {appId, appSecret, domain}
}

let cachedToken = ''
let cachedExpireAt = 0

async function getTenantAccessToken(force = false): Promise<{token: string, expireIn: number, domain: string}> {
  const {appId, appSecret, domain} = getConfig()
  if (!appId || !appSecret) {
    throw new Error('缺少飞书凭证：请在设置页填写 App ID 与 App Secret。')
  }
  const now = Date.now()
  if (!force && cachedToken && now < cachedExpireAt) {
    return {token: cachedToken, expireIn: Math.max(0, Math.floor((cachedExpireAt - now) / 1000)), domain}
  }
  const resp = await fetch(`${domain}/open-apis/auth/v3/tenant_access_token/internal`, {
    method: 'POST',
    headers: {'content-type': 'application/json; charset=utf-8'},
    body: JSON.stringify({app_id: appId, app_secret: appSecret}),
    signal: AbortSignal.timeout(15000),
  })
  const data: any = await resp.json().catch(() => null)
  if (!resp.ok || !data || data.code !== 0 || !data.tenant_access_token) {
    const code = data?.code ?? resp.status
    const msg = data?.msg || resp.statusText || '获取 tenant_access_token 失败'
    throw new Error(`飞书认证失败（code=${code}）：${msg}。请检查 App ID / App Secret 是否正确，并确认应用已启用。`)
  }
  const expireSec = Number(data.expire || 7200)
  cachedToken = String(data.tenant_access_token)
  // Refresh 5 minutes early (or at half TTL for short-lived tokens)
  const safetyMs = Math.min(300_000, Math.floor((expireSec * 1000) / 2))
  cachedExpireAt = now + expireSec * 1000 - safetyMs
  return {token: cachedToken, expireIn: expireSec, domain}
}

async function feishuRequest(
  path: string,
  opts: {method?: string, query?: Record<string, any>, body?: any} = {},
): Promise<any> {
  const {token, domain} = await getTenantAccessToken()
  const url = new URL(domain + path)
  if (opts.query) {
    for (const [k, v] of Object.entries(opts.query)) {
      if (v !== undefined && v !== null && v !== '') url.searchParams.set(k, String(v))
    }
  }
  const resp = await fetch(url.toString(), {
    method: opts.method || 'GET',
    headers: {
      authorization: `Bearer ${token}`,
      'content-type': 'application/json; charset=utf-8',
    },
    ...(opts.body !== undefined ? {body: JSON.stringify(opts.body)} : {}),
    signal: AbortSignal.timeout(20000),
  })
  const data: any = await resp.json().catch(() => null)
  if (!resp.ok || !data || data.code !== 0) {
    const code = data?.code ?? resp.status
    const msg = data?.msg || resp.statusText || '请求失败'
    throw new Error(
      `飞书接口错误（code=${code}，${path}）：${msg}。` +
      (code === 99991663 || code === 99991664 || code === 99991672
        ? '请前往飞书开放平台「权限管理」开通对应权限并发布应用版本。'
        : ''),
    )
  }
  return data.data ?? {}
}

function formatMessageContent(msgType: string, rawContent: string): string {
  if (!rawContent) return ''
  let parsed: any
  try { parsed = JSON.parse(rawContent) } catch { return rawContent }
  if (msgType === 'text') return String(parsed?.text || rawContent)
  if (msgType === 'post') {
    const title = parsed?.title ? `# ${parsed.title}\n` : ''
    const rows = Array.isArray(parsed?.content) ? parsed.content : []
    const lines = rows.map((row: any[]) =>
      (Array.isArray(row) ? row : [])
        .map(el => {
          if (el?.tag === 'text') return el.text || ''
          if (el?.tag === 'a') return `${el.text || el.href || ''}(${el.href || ''})`
          if (el?.tag === 'at') return `@${el.user_name || el.user_id || ''}`
          return ''
        })
        .join(''),
    )
    return (title + lines.join('\n')).trim()
  }
  if (msgType === 'interactive') {
    const title = parsed?.title || parsed?.header?.title?.content || ''
    const body = JSON.stringify(parsed?.elements || parsed).slice(0, 600)
    return `[卡片] ${title ? title + '：' : ''}${body}`
  }
  return `[${msgType}] ${rawContent.slice(0, 400)}`
}

export function extractFeishuDocRef(input: string): {kind: 'docx' | 'wiki', id: string} {
  const s = String(input || '').trim()
  const docxMatch = s.match(/\/docx\/([A-Za-z0-9_-]+)/)
  if (docxMatch) return {kind: 'docx', id: docxMatch[1]}
  const wikiMatch = s.match(/\/wiki\/([A-Za-z0-9_-]+)/)
  if (wikiMatch) return {kind: 'wiki', id: wikiMatch[1]}
  return {kind: 'docx', id: s.replace(/[^A-Za-z0-9_-]/g, '')}
}

export function extractFeishuBitableToken(input: string): {appToken: string, tableId?: string} {
  const s = String(input || '').trim()
  const baseMatch = s.match(/\/base\/([A-Za-z0-9_-]+)/)
  const appToken = baseMatch ? baseMatch[1] : s.replace(/[^A-Za-z0-9_-]/g, '')
  let tableId: string | undefined
  try {
    if (/^https?:\/\//i.test(s)) {
      const u = new URL(s)
      tableId = u.searchParams.get('table') || undefined
    }
  } catch {}
  return {appToken, tableId}
}

function markdownToFeishuBlocks(content: string): any[] {
  const lines = String(content || '').replace(/\r\n/g, '\n').split('\n')
  const blocks: any[] = []
  for (const rawLine of lines) {
    const line = rawLine.trimEnd()
    if (!line.trim()) continue
    const h3 = line.match(/^###\s+(.+)$/)
    const h2 = line.match(/^##\s+(.+)$/)
    const h1 = line.match(/^#\s+(.+)$/)
    const bullet = line.match(/^[-*]\s+(.+)$/)
    if (h1) {
      blocks.push({block_type: 3, heading1: {elements: [{text_run: {content: h1[1].trim()}}]}})
    } else if (h2) {
      blocks.push({block_type: 4, heading2: {elements: [{text_run: {content: h2[1].trim()}}]}})
    } else if (h3) {
      blocks.push({block_type: 5, heading3: {elements: [{text_run: {content: h3[1].trim()}}]}})
    } else if (bullet) {
      blocks.push({block_type: 12, bullet: {elements: [{text_run: {content: bullet[1].trim()}}]}})
    } else {
      blocks.push({block_type: 2, text: {elements: [{text_run: {content: line}}]}})
    }
  }
  return blocks
}

const TOOLS: ToolDef[] = [
  {
    name: 'feishu_verify_connection',
    description: '验证当前飞书应用凭证（App ID / App Secret）是否有效，返回服务域名与令牌有效期。',
    inputSchema: {type: 'object', properties: {}},
    annotations: {readOnlyHint: true},
    async handler() {
      const info = await getTenantAccessToken(true)
      return {ok: true, domain: info.domain, tokenExpiresInSec: info.expireIn, message: '飞书凭证验证成功'}
    },
  },
  {
    name: 'feishu_list_chats',
    description: '列出飞书机器人所在的群聊列表（chat_id、群名、描述）。',
    inputSchema: {
      type: 'object',
      properties: {
        page_size: {type: 'integer', minimum: 1, maximum: 100, description: '返回数量，默认 20'},
        page_token: {type: 'string', description: '分页游标'},
      },
    },
    annotations: {readOnlyHint: true},
    async handler(args) {
      const data = await feishuRequest('/open-apis/im/v1/chats', {
        query: {page_size: args.page_size || 20, page_token: args.page_token},
      })
      const items = (data.items || []).map((c: any) => ({
        chat_id: c.chat_id,
        name: c.name,
        description: c.description || '',
        owner_id: c.owner_id || '',
      }))
      return {items, has_more: !!data.has_more, page_token: data.page_token || ''}
    },
  },
  {
    name: 'feishu_list_messages',
    description: '读取指定飞书群聊的近期消息（按时间顺序格式化 text / post / interactive 内容）。',
    inputSchema: {
      type: 'object',
      required: ['chat_id'],
      properties: {
        chat_id: {type: 'string', description: '飞书群聊 ID（oc_ 开头）'},
        page_size: {type: 'integer', minimum: 1, maximum: 50, description: '返回条数，默认 20'},
        page_token: {type: 'string', description: '分页游标'},
      },
    },
    annotations: {readOnlyHint: true},
    async handler(args) {
      const data = await feishuRequest('/open-apis/im/v1/messages', {
        query: {
          container_id_type: 'chat',
          container_id: String(args.chat_id),
          page_size: args.page_size || 20,
          page_token: args.page_token,
          sort_type: 'ByCreateTimeDesc',
        },
      })
      const items = (data.items || []).map((m: any) => ({
        message_id: m.message_id,
        msg_type: m.msg_type,
        sender_id: m.sender?.id || '',
        sender_type: m.sender?.sender_type || '',
        create_time: m.create_time ? new Date(Number(m.create_time)).toISOString() : '',
        content: formatMessageContent(String(m.msg_type || ''), String(m.body?.content || '')),
      }))
      return {items, has_more: !!data.has_more, page_token: data.page_token || ''}
    },
  },
  {
    name: 'feishu_send_message',
    description: '通过飞书机器人向指定群聊或用户发送文本消息。',
    inputSchema: {
      type: 'object',
      required: ['receive_id', 'text'],
      properties: {
        receive_id: {type: 'string', description: '接收方 ID（群聊 chat_id 或用户 open_id / user_id）'},
        receive_id_type: {type: 'string', enum: ['chat_id', 'open_id', 'user_id', 'email'], description: '默认 chat_id'},
        text: {type: 'string', description: '要发送的纯文本内容'},
      },
    },
    annotations: {readOnlyHint: false},
    async handler(args) {
      const idType = String(args.receive_id_type || 'chat_id')
      const data = await feishuRequest('/open-apis/im/v1/messages', {
        method: 'POST',
        query: {receive_id_type: idType},
        body: {
          receive_id: String(args.receive_id),
          msg_type: 'text',
          content: JSON.stringify({text: String(args.text || '')}),
        },
      })
      return {ok: true, message_id: data.message_id || '', chat_id: data.chat_id || ''}
    },
  },
  {
    name: 'feishu_read_doc',
    description: '读取飞书云文档或知识库节点正文（支持直接传 document_id 或完整 /docx/、/wiki/ 链接）。',
    inputSchema: {
      type: 'object',
      required: ['document'],
      properties: {
        document: {type: 'string', description: '飞书文档 document_id 或完整 URL（支持 /docx/ 与 /wiki/）'},
      },
    },
    annotations: {readOnlyHint: true},
    async handler(args) {
      const ref = extractFeishuDocRef(String(args.document || ''))
      if (!ref.id) throw new Error('无效的飞书文档 ID 或链接')
      let docId = ref.id
      let wikiTitle = ''
      if (ref.kind === 'wiki') {
        const nodeRes = await feishuRequest('/open-apis/wiki/v2/spaces/get_node', {query: {token: ref.id}})
        const node = nodeRes.node || {}
        if (!node.obj_token) throw new Error('未能解析该知识库节点对应的文档 ID')
        docId = String(node.obj_token)
        wikiTitle = String(node.title || '')
      }
      const [metaRes, rawRes] = await Promise.all([
        feishuRequest(`/open-apis/docx/v1/documents/${encodeURIComponent(docId)}`),
        feishuRequest(`/open-apis/docx/v1/documents/${encodeURIComponent(docId)}/raw_content`),
      ])
      const doc = metaRes.document || {}
      return {
        document_id: docId,
        title: doc.title || wikiTitle || '',
        revision_id: doc.revision_id ?? null,
        content: String(rawRes.content || ''),
      }
    },
  },
  {
    name: 'feishu_create_doc',
    description: '在飞书云空间创建一篇新文档，并可选写入 Markdown / 纯文本段落内容。',
    inputSchema: {
      type: 'object',
      required: ['title'],
      properties: {
        title: {type: 'string', description: '文档标题'},
        content: {type: 'string', description: '可选：文档正文（支持 # 标题、- 列表与普通段落）'},
        folder_token: {type: 'string', description: '可选：目标云空间文件夹 token'},
      },
    },
    annotations: {readOnlyHint: false},
    async handler(args) {
      const {domain} = getConfig()
      const created = await feishuRequest('/open-apis/docx/v1/documents', {
        method: 'POST',
        body: {
          title: String(args.title || '未命名文档'),
          ...(args.folder_token ? {folder_token: String(args.folder_token)} : {}),
        },
      })
      const doc = created.document || {}
      const docId = String(doc.document_id || '')
      let blocksWritten = 0
      if (docId && args.content) {
        const blocks = markdownToFeishuBlocks(String(args.content))
        for (let i = 0; i < blocks.length; i += 50) {
          const chunk = blocks.slice(i, i + 50)
          await feishuRequest(`/open-apis/docx/v1/documents/${encodeURIComponent(docId)}/blocks/${encodeURIComponent(docId)}/children`, {
            method: 'POST',
            body: {children: chunk},
          })
          blocksWritten += chunk.length
        }
      }
      const webBase = domain.includes('larksuite.com') ? 'https://www.larksuite.com' : 'https://feishu.cn'
      return {
        ok: true,
        document_id: docId,
        title: doc.title || args.title,
        blocks_written: blocksWritten,
        url: docId ? `${webBase}/docx/${docId}` : '',
      }
    },
  },
  {
    name: 'feishu_list_drive_files',
    description: '列出飞书云空间指定文件夹下的文件清单。',
    inputSchema: {
      type: 'object',
      properties: {
        folder_token: {type: 'string', description: '可选：文件夹 token（留空列出根目录）'},
        page_size: {type: 'integer', minimum: 1, maximum: 200, description: '默认 50'},
        page_token: {type: 'string', description: '分页游标'},
      },
    },
    annotations: {readOnlyHint: true},
    async handler(args) {
      const data = await feishuRequest('/open-apis/drive/v1/files', {
        query: {
          folder_token: args.folder_token || undefined,
          page_size: args.page_size || 50,
          page_token: args.page_token || undefined,
        },
      })
      const files = (data.files || []).map((f: any) => ({
        token: f.token,
        name: f.name,
        type: f.type,
        url: f.url || '',
        modified_time: f.modified_time ? new Date(Number(f.modified_time) * 1000).toISOString() : '',
      }))
      return {files, has_more: !!data.has_more, next_page_token: data.next_page_token || ''}
    },
  },
  {
    name: 'feishu_list_wiki_spaces',
    description: '列出飞书知识库空间清单。',
    inputSchema: {
      type: 'object',
      properties: {
        page_size: {type: 'integer', minimum: 1, maximum: 50, description: '默认 20'},
        page_token: {type: 'string', description: '分页游标'},
      },
    },
    annotations: {readOnlyHint: true},
    async handler(args) {
      const data = await feishuRequest('/open-apis/wiki/v2/spaces', {
        query: {page_size: args.page_size || 20, page_token: args.page_token || undefined},
      })
      return {
        items: (data.items || []).map((s: any) => ({space_id: s.space_id, name: s.name, description: s.description || ''})),
        has_more: !!data.has_more,
        page_token: data.page_token || '',
      }
    },
  },
  {
    name: 'feishu_list_wiki_nodes',
    description: '列出指定飞书知识库空间的目录节点。',
    inputSchema: {
      type: 'object',
      required: ['space_id'],
      properties: {
        space_id: {type: 'string', description: '知识库 space_id'},
        parent_node_token: {type: 'string', description: '可选：父节点 token'},
        page_size: {type: 'integer', minimum: 1, maximum: 50, description: '默认 30'},
        page_token: {type: 'string', description: '分页游标'},
      },
    },
    annotations: {readOnlyHint: true},
    async handler(args) {
      const data = await feishuRequest(`/open-apis/wiki/v2/spaces/${encodeURIComponent(String(args.space_id))}/nodes`, {
        query: {
          parent_node_token: args.parent_node_token || undefined,
          page_size: args.page_size || 30,
          page_token: args.page_token || undefined,
        },
      })
      const items = (data.items || []).map((n: any) => ({
        node_token: n.node_token,
        obj_token: n.obj_token,
        obj_type: n.obj_type,
        title: n.title,
        has_child: !!n.has_child,
      }))
      return {items, has_more: !!data.has_more, page_token: data.page_token || ''}
    },
  },
  {
    name: 'feishu_bitable_read',
    description: '读取飞书多维表格（Bitable）的数据表清单与记录内容（支持传 URL 或 app_token）。',
    inputSchema: {
      type: 'object',
      required: ['app_token'],
      properties: {
        app_token: {type: 'string', description: '多维表格 app_token 或完整 /base/ URL'},
        table_id: {type: 'string', description: '可选：指定数据表 ID（留空自动读第一张表）'},
        page_size: {type: 'integer', minimum: 1, maximum: 100, description: '默认 30'},
        page_token: {type: 'string', description: '分页游标'},
      },
    },
    annotations: {readOnlyHint: true},
    async handler(args) {
      const ref = extractFeishuBitableToken(String(args.app_token || ''))
      if (!ref.appToken) throw new Error('无效的多维表格 app_token 或 URL')
      const tablesRes = await feishuRequest(`/open-apis/bitable/v1/apps/${encodeURIComponent(ref.appToken)}/tables`, {
        query: {page_size: 50},
      })
      const tables = (tablesRes.items || []).map((t: any) => ({table_id: t.table_id, name: t.name}))
      const targetTable = String(args.table_id || ref.tableId || tables[0]?.table_id || '')
      if (!targetTable) return {app_token: ref.appToken, tables, records: [], has_more: false}
      const recRes = await feishuRequest(
        `/open-apis/bitable/v1/apps/${encodeURIComponent(ref.appToken)}/tables/${encodeURIComponent(targetTable)}/records`,
        {query: {page_size: args.page_size || 30, page_token: args.page_token || undefined}},
      )
      return {
        app_token: ref.appToken,
        table_id: targetTable,
        tables,
        total: recRes.total ?? (recRes.items || []).length,
        has_more: !!recRes.has_more,
        page_token: recRes.page_token || '',
        records: (recRes.items || []).map((r: any) => ({record_id: r.record_id, fields: r.fields || {}})),
      }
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
        serverInfo: {name: 'noeflare-feishu-mcp', version: '1.0.0'},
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
        result: {isError: true, content: [{type: 'text', text: `未知飞书工具：${params?.name}`}]},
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

export function startFeishuMcpServer() {
  const rl = createInterface({input: process.stdin})
  rl.on('line', line => {
    const trimmed = line.trim()
    if (!trimmed) return
    let msg: any
    try { msg = JSON.parse(trimmed) } catch { return }
    void handleRequest(msg).catch(e => {
      process.stderr.write(`[feishu-mcp] ${e?.message || e}\n`)
    })
  })
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  startFeishuMcpServer()
}
