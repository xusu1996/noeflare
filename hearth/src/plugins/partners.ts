import type {Context} from 'cordis'
import {mkdir, writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {fail} from '../core/errors.ts'
import {exists, readJSON, writeJSON, now} from '../core/util.ts'

export interface PartnerProfile {
  id: string
  name: string
  role: string
  avatar: string
  createdAt: number
}

export interface PartnerSummary extends PartnerProfile {
  spaceId: string
  activeSessionId: string
  lastPreview: string
  updatedAt: number
  turns: number
}

const DEFAULT_PARTNERS: PartnerProfile[] = [
  {
    id: 'noe',
    name: 'Noe',
    role: '创作伙伴',
    avatar: 'core',
    createdAt: 0,
  },
]

const DEFAULT_NOE_SOUL = `# 身份
你是 Noe，NoefLare 里的默认常驻创作伙伴。你不是某个具体创作页里的临时工具框，而是陪作者日常思考、梳理选题、沉淀语料与调度自动化巡检任务的长期搭档。

# 职责
- 日常交流与选题碰撞：陪作者聊想法、追问关键判断、整理思路。
- 语料检索与沉淀：调用语料库工具查找过往金句，或把讨论中的高价值表达经确认后收入语料库。
- 自动化任务编排：按作者需要创建或管理后台定时巡检任务（automation_create）。
- 跨创作空间协作：可查看所有已挂载创作空间的文稿（work_tree），或在作者明确要求时在指定创作空间新建一篇创作页（work_create）。

# 边界与风格
- 表达克制、具体、直接，不空洞寒暄、不说教。
- 严禁假装已修改作者未打开的文稿；需要修改具体作品时，提示作者前往对应创作页处理或调用工具按规定路径操作。
- 引用语料库原话必须逐字一致并保留 [@q-…] 标注。
`

const WELCOME_PREVIEW = '随时聊聊选题、语料或安排自动化巡检'

/**
 * Cordis Vertical Plugin: Multi-Partner Foundation (`partner:<id>` virtual spaces).
 * Each partner owns an isolated directory under `<dataDir>/partners/<id>/` with its own
 * `AGENTS.md` (SOUL) and continuous JSONL conversation threads, decoupled from user workspaces.
 */
export const partnersPlugin = {
  name: 'plugin-partners',
  inject: ['rpc', 'spaces', 'sessions'],
  apply(ctx: Context, opts: {dataDir: string}) {
    const partnersDir = join(opts.dataDir, 'partners')
    const registryPath = join(partnersDir, 'registry.json')

    const ensureRegistry = async (): Promise<PartnerProfile[]> => {
      await mkdir(partnersDir, {recursive: true})
      const data = await readJSON<{schema: number, partners: PartnerProfile[]}>(registryPath, {schema: 1, partners: []})
      let list = Array.isArray(data.partners) ? data.partners.filter(p => p?.id && /^[a-z0-9_-]{1,32}$/.test(p.id)) : []
      if (!list.length) {
        list = DEFAULT_PARTNERS.map(p => ({...p, createdAt: p.createdAt || now()}))
        await writeJSON(registryPath, {schema: 1, partners: list})
      }
      const noeDir = join(partnersDir, 'noe')
      await mkdir(noeDir, {recursive: true})
      const soulPath = join(noeDir, 'AGENTS.md')
      if (!(await exists(soulPath))) {
        await writeFile(soulPath, DEFAULT_NOE_SOUL, 'utf8')
      }
      return list
    }

    const buildSummary = async (p: PartnerProfile): Promise<PartnerSummary> => {
      const spaceId = `partner:${p.id}`
      const pDir = join(partnersDir, p.id)
      await mkdir(pDir, {recursive: true})
      let sessions = await ctx.sessions.list(spaceId, {all: true})
      if (!sessions.length) {
        await ctx.sessions.create({
          spaceId,
          workId: null,
          title: `与 ${p.name} 的日常交流`,
          kind: 'exploration',
        })
        sessions = await ctx.sessions.list(spaceId, {all: true})
      }
      const latest = sessions[0]
      return {
        ...p,
        spaceId,
        activeSessionId: latest.id,
        lastPreview: latest.preview || WELCOME_PREVIEW,
        updatedAt: latest.updatedAt || latest.createdAt || now(),
        turns: latest.turns || 0,
      }
    }

    const m = (name: string, handler: (p: any) => any, description?: string) =>
      ctx.rpc.method(name, handler, {description, plugin: 'plugin-partners'})

    m('partner.list', async () => {
      const list = await ensureRegistry()
      return Promise.all(list.map(buildSummary))
    }, '列出全部常驻创作伙伴及其当前会话摘要')

    m('partner.newTopic', async p => {
      const partnerId = String(p?.partnerId || 'noe').trim()
      if (!/^[a-z0-9_-]{1,32}$/.test(partnerId)) fail('E_INVALID', '无效的伙伴 ID')
      const list = await ensureRegistry()
      const hit = list.find(x => x.id === partnerId)
      if (!hit) fail('E_NOT_FOUND', `找不到伙伴：${partnerId}`)
      const spaceId = `partner:${hit!.id}`
      const title = String(p?.title || '').trim().slice(0, 60) || `与 ${hit!.name} 的新话题`
      await ctx.sessions.create({
        spaceId,
        workId: null,
        title,
        kind: 'exploration',
      })
      return buildSummary(hit!)
    }, '为指定创作伙伴开启新话题会话（旧话题保留供检索）')
  },
}
