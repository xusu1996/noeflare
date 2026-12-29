/**
 * Built-in Zero-Dependency Susie Host Bridge MCP Server (stdio, protocol 2025-03-26).
 * Bridges external execution engines (Codex / Antigravity / DeepSeek Harness) back into
 * the live Hearth kernel over loopback HTTP (`SUSIE_HOST_URL` + `SUSIE_HOST_TOKEN`),
 * granting external engines native access to Susie's corpus, reviewable proposals,
 * focused creation workbench, citation checks, and unified Inbox delivery.
 */
import {createInterface} from 'node:readline'

const PROTOCOL_VERSION = '2025-03-26'

interface HostToolDef {
  name: string
  description: string
  inputSchema: Record<string, any>
  annotations: {readOnlyHint: boolean}
}

const TOOLS: HostToolDef[] = [
  {
    name: 'corpus_search',
    description: '检索 Susie 统一语料库中的原话素材与 [@q-…] 引用编号。',
    annotations: {readOnlyHint: true},
    inputSchema: {
      type: 'object',
      properties: {
        query: {type: 'string', description: '检索关键词'},
        limit: {type: 'number', description: '返回条数上限（默认 12）'},
      },
    },
  },
  {
    name: 'corpus_read',
    description: '按 qid 或 id 读取指定语料原话与出处详情。',
    annotations: {readOnlyHint: true},
    inputSchema: {
      type: 'object',
      required: ['id'],
      properties: {
        id: {type: 'string', description: '语料 qid（如 q-7f3a2b1c）或 id'},
      },
    },
  },
  {
    name: 'corpus_add',
    description: '将高价值原话、金句或调研素材沉淀写入 Susie 统一语料库，返回分配的 [@q-…] 编号。',
    annotations: {readOnlyHint: false},
    inputSchema: {
      type: 'object',
      required: ['text'],
      properties: {
        text: {type: 'string', description: '原话正文'},
        note: {type: 'string', description: '作者备注或摘录说明'},
        source: {type: 'string', description: '出处来源'},
        originUrl: {type: 'string', description: '来源网页链接'},
        topic: {type: 'string', description: '主题标签'},
      },
    },
  },
  {
    name: 'work_list',
    description: '列出 Susie 创作工作台与作品库中的文稿及目录结构。',
    annotations: {readOnlyHint: true},
    inputSchema: {
      type: 'object',
      properties: {
        query: {type: 'string', description: '可选搜索关键词'},
        spaceId: {type: 'string', description: '可选空间 ID，不填则列出在途创作工作台与作品库'},
      },
    },
  },
  {
    name: 'work_read',
    description: '读取指定文稿的正文与带 blockId 的段落结构，便于精准审阅或提出修改建议。',
    annotations: {readOnlyHint: true},
    inputSchema: {
      type: 'object',
      required: ['workId'],
      properties: {
        workId: {type: 'string', description: '文稿编号'},
        spaceId: {type: 'string', description: '可选空间 ID（默认 workbench:default）'},
      },
    },
  },
  {
    name: 'work_create',
    description: '在 Susie 创作工作台立项新建一篇正式文稿/脚本（会自动进入右侧收件箱并支持推开专注创作工作台）。需要正式起草长文时请调用此工具，不要在聊天里倾倒整篇长稿。',
    annotations: {readOnlyHint: false},
    inputSchema: {
      type: 'object',
      required: ['title'],
      properties: {
        title: {type: 'string', description: '文稿标题'},
        kind: {type: 'string', enum: ['article', 'image_text', 'video', 'short_post', 'script', 'note'], description: '文稿类型'},
        body: {type: 'string', description: 'Markdown 正文（保留 [@q-…] 引用标注）'},
      },
    },
  },
  {
    name: 'work_derive',
    description: '基于母本主稿在创作工作台衍生子页面（口播脚本、图文、短视频脚本、短文或新视角文章），不篡改母本。',
    annotations: {readOnlyHint: false},
    inputSchema: {
      type: 'object',
      required: ['parentWorkId'],
      properties: {
        parentWorkId: {type: 'string', description: '母本主稿 workId'},
        kind: {type: 'string', enum: ['article', 'image_text', 'video', 'short_post', 'script']},
        title: {type: 'string', description: '衍生页面标题'},
        copyBody: {type: 'boolean', description: '是否复制母本正文作为起点'},
      },
    },
  },
  {
    name: 'work_propose',
    description: '向 Susie 专注创作工作台提交安全可审阅的对照改稿建议卡（Proposal），供作者逐段采纳或拒绝。',
    annotations: {readOnlyHint: false},
    inputSchema: {
      type: 'object',
      required: ['workId', 'edits'],
      properties: {
        workId: {type: 'string', description: '目标文稿编号'},
        spaceId: {type: 'string', description: '目标空间 ID（默认 workbench:default）'},
        rationale: {type: 'string', description: '修改理由摘要'},
        edits: {
          type: 'array',
          items: {
            type: 'object',
            required: ['blockId', 'after'],
            properties: {
              blockId: {type: 'string'},
              after: {type: 'string'},
              reason: {type: 'string'},
            },
          },
        },
      },
    },
  },
  {
    name: 'cite_check',
    description: '逐字核验文稿中所有 [@q-…] 原话引用是否与统一语料库一致。',
    annotations: {readOnlyHint: true},
    inputSchema: {
      type: 'object',
      required: ['workId'],
      properties: {
        workId: {type: 'string', description: '文稿编号'},
        spaceId: {type: 'string', description: '空间 ID（默认 workbench:default）'},
      },
    },
  },
  {
    name: 'inbox_deliver',
    description: '向 Susie 右侧「收件箱」主动投递一条事项交付物、待拍板提醒或知会摘要。',
    annotations: {readOnlyHint: false},
    inputSchema: {
      type: 'object',
      required: ['title', 'summary'],
      properties: {
        channel: {type: 'string', enum: ['item', 'message'], description: 'item 为事项交付，message 为异步消息'},
        title: {type: 'string', description: '卡片标题'},
        summary: {type: 'string', description: '简明摘要'},
        artifactPath: {type: 'string', description: '可选本地产物文件路径'},
        needsReply: {type: 'boolean', description: '是否需要用户回复拍板'},
      },
    },
  },
]

async function invokeHostTool(name: string, args: Record<string, any>) {
  const hostUrl = String(process.env.SUSIE_HOST_URL || '').trim().replace(/\/+$/, '')
  const token = String(process.env.SUSIE_HOST_TOKEN || '').trim()
  if (!hostUrl || !token) {
    throw new Error('缺少 SUSIE_HOST_URL 或 SUSIE_HOST_TOKEN 宿主桥接环境变量')
  }
  const resp = await fetch(`${hostUrl}/tool`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json; charset=utf-8',
      authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      tool: name,
      args: args || {},
      context: {
        spaceId: process.env.SUSIE_SPACE_ID || '',
        sessionId: process.env.SUSIE_SESSION_ID || '',
        partnerId: process.env.SUSIE_PARTNER_ID || 'noe',
      },
    }),
    signal: AbortSignal.timeout(30000),
  })
  const payload: any = await resp.json().catch(() => null)
  if (!resp.ok || !payload?.ok) {
    throw new Error(payload?.error || `宿主桥接调用失败 (HTTP ${resp.status})`)
  }
  return payload.result
}

function send(msg: Record<string, any>) {
  process.stdout.write(JSON.stringify(msg) + '\n')
}

async function handleRequest(msg: any) {
  const id = msg?.id
  const method = String(msg?.method || '')
  const params = msg?.params || {}

  if (method === 'initialize') {
    if (id !== undefined) {
      send({
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: PROTOCOL_VERSION,
          capabilities: {tools: {}},
          serverInfo: {name: 'susie-host-mcp', version: '1.0.0'},
        },
      })
    }
    return
  }

  if (method === 'notifications/initialized' || method === 'notifications/cancelled') {
    return
  }

  if (method === 'ping') {
    if (id !== undefined) send({jsonrpc: '2.0', id, result: {}})
    return
  }

  if (method === 'tools/list') {
    if (id !== undefined) {
      send({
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
    }
    return
  }

  if (method === 'tools/call') {
    const toolName = String(params?.name || '')
    const args = params?.arguments && typeof params.arguments === 'object' ? params.arguments : {}
    if (!TOOLS.some(t => t.name === toolName)) {
      if (id !== undefined) {
        send({
          jsonrpc: '2.0',
          id,
          result: {isError: true, content: [{type: 'text', text: `未知宿主工具：${toolName}`}]},
        })
      }
      return
    }
    try {
      const result = await invokeHostTool(toolName, args)
      const text = typeof result === 'string' ? result : JSON.stringify(result, null, 2)
      if (id !== undefined) {
        send({
          jsonrpc: '2.0',
          id,
          result: {content: [{type: 'text', text}]},
        })
      }
    } catch (e: any) {
      if (id !== undefined) {
        send({
          jsonrpc: '2.0',
          id,
          result: {isError: true, content: [{type: 'text', text: e?.message || String(e)}]},
        })
      }
    }
    return
  }

  if (id !== undefined) {
    send({jsonrpc: '2.0', id, error: {code: -32601, message: `Method not found: ${method}`}})
  }
}

const rl = createInterface({input: process.stdin, crlfDelay: Infinity})
rl.on('line', line => {
  const trimmed = line.trim()
  if (!trimmed) return
  let msg: any
  try { msg = JSON.parse(trimmed) } catch { return }
  void handleRequest(msg).catch(e => {
    if (msg?.id !== undefined) {
      send({jsonrpc: '2.0', id: msg.id, error: {code: -32000, message: e?.message || String(e)}})
    }
  })
})
