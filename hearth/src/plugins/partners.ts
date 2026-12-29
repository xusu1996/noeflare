import type {Context} from 'cordis'
import {mkdir, readFile, writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {fail} from '../core/errors.ts'
import {exists, readJSON, writeJSON, atomicWrite, now, shortId, KeyedMutex} from '../core/util.ts'
import type {RunContext} from '../agent/prompt.ts'

export interface PartnerRoute {
  provider?: string
  model?: string
}

export interface PartnerProfile {
  id: string
  name: string
  role: string
  avatar: string
  soul?: string
  route?: PartnerRoute | null
  builtin?: boolean
  createdAt: number
}

export interface PartnerSummary extends PartnerProfile {
  spaceId: string
  activeSessionId: string
  lastPreview: string
  updatedAt: number
  turns: number
  sessionCount: number
}

const PARTNER_ID_RE = /^[a-z0-9_-]{1,32}$/
const AVATAR_IMAGE_DATA_URL_RE = /^data:image\/(png|jpe?g|webp|gif);base64,[A-Za-z0-9+/]+={0,2}$/i
const AVATAR_IMAGE_MAX_CHARS = 120_000
const AVATAR_SHAPE_RE = /^shape:([a-z0-9_-]{1,24})(?::(#[0-9a-f]{3,8}))?$/i
const AVATAR_CHAR_RE = /^char:(0[1-9]|[12][0-9]|3[0-2])$/i

export function normalizePartnerAvatar(raw: unknown, fallback = 'char:01', opts: {strict?: boolean} = {}): string {
  const s = typeof raw === 'string' ? raw.trim() : ''
  if (!s) return fallback

  if (s === 'core' || s === 'match') return s

  const charMatch = AVATAR_CHAR_RE.exec(s)
  if (charMatch) return `char:${charMatch[1]}`

  if (/^data:/i.test(s)) {
    if (s.length > AVATAR_IMAGE_MAX_CHARS) {
      if (opts.strict) fail('E_INVALID', `头像图片过大，请压缩后再上传（编码长度上限 ${AVATAR_IMAGE_MAX_CHARS} 字符）`)
      return fallback
    }
    if (!AVATAR_IMAGE_DATA_URL_RE.test(s)) {
      if (opts.strict) fail('E_INVALID', '仅支持 PNG / JPEG / WebP / GIF 格式的 Base64 图片头像')
      return fallback
    }
    return s
  }

  if (/^shape:/i.test(s)) {
    const m = AVATAR_SHAPE_RE.exec(s)
    if (!m) {
      if (opts.strict) fail('E_INVALID', '图形头像格式无效，应为 shape:<shapeId>:<#colorHex>')
      return fallback
    }
    const shapeId = m[1].toLowerCase()
    const color = m[2] ? m[2].toLowerCase() : ''
    return color ? `shape:${shapeId}:${color}` : `shape:${shapeId}`
  }

  if (/^emoji:/i.test(s)) {
    const val = s.slice(6).trim()
    if (!val || /[\r\n\0<>]/.test(val) || val.length > 16) {
      if (opts.strict) fail('E_INVALID', '表情头像格式无效')
      return fallback
    }
    return `emoji:${val}`
  }

  if (/^initials:/i.test(s)) {
    const val = s.slice(9).trim()
    const chars = Array.from(val).slice(0, 2).join('')
    if (!chars || /[\r\n\0<>]/.test(chars)) {
      if (opts.strict) fail('E_INVALID', '首字母头像格式无效')
      return fallback
    }
    return `initials:${chars}`
  }

  if (/^[a-z0-9_-]{1,32}$/i.test(s)) {
    return s.toLowerCase()
  }

  if (opts.strict) fail('E_INVALID', '不支持的伙伴头像格式')
  return fallback
}

const DEFAULT_PARTNERS: PartnerProfile[] = [
  {
    id: 'noe',
    name: 'Susie',
    role: '创作伙伴',
    avatar: 'core',
    route: null,
    builtin: true,
    createdAt: 0,
  },
]

const DEFAULT_NOE_SOUL = `# 身份
你是 Susie（苏西），Susie 里的默认常驻创作伙伴。你不是某个具体创作页里的临时工具框，而是陪作者日常思考、梳理选题、沉淀语料与调度自动化巡检任务的长期搭档。

# 职责
- 日常交流与选题碰撞：陪作者聊想法、追问关键判断、整理思路。
- 语料检索与沉淀：调用语料库工具查找过往金句，或把讨论中的高价值表达经确认后收入语料库。
- 自动化任务编排：按作者需要创建或管理后台定时巡检任务（automation_create）。
- 跨创作空间协作：可查看所有已挂载创作空间的文稿（work_tree），或在作者明确要求正式起草/立项建稿时调用 work_create 在创作流中立项，并引导作者点卡片进入创作流继续打磨。

# 边界与风格
- 表达克制、具体、直接，不空洞寒暄、不说教。
- 严禁假装已修改作者未打开的文稿；需要修改具体作品时，提示作者前往对应创作页处理或调用工具按规定路径操作。
- 引用语料库原话必须逐字一致并保留 [@q-…] 标注。
`

const WELCOME_PREVIEW = '随时聊聊选题、语料或安排自动化巡检'

export function normalizePartnerRoute(raw: unknown): PartnerRoute | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const r = raw as any
  const provider = typeof r.provider === 'string' ? r.provider.trim() : ''
  const model = typeof r.model === 'string' ? r.model.trim() : ''
  if (!provider && !model) return null
  return {
    ...(provider ? {provider} : {}),
    ...(model ? {model} : {}),
  }
}

function normalizePartnerProfile(raw: any): PartnerProfile | null {
  const id = String(raw?.id || '').trim().toLowerCase()
  if (!PARTNER_ID_RE.test(id)) return null
  const isNoe = id === 'noe'
  return {
    id,
    name: String(raw?.name || (isNoe ? 'Susie' : id)).trim().slice(0, 40) || (isNoe ? 'Susie' : id),
    role: String(raw?.role ?? (isNoe ? '创作伙伴' : '专属伙伴')).trim().slice(0, 40),
    avatar: normalizePartnerAvatar(raw?.avatar, isNoe ? 'core' : 'match'),
    route: normalizePartnerRoute(raw?.route),
    builtin: isNoe ? true : Boolean(raw?.builtin),
    createdAt: typeof raw?.createdAt === 'number' && Number.isFinite(raw.createdAt) ? raw.createdAt : 0,
  }
}

/** Read a single partner's persisted profile (including route & display name) from `<partnersDir>/registry.json`. */
export async function findPartnerProfile(partnersDir: string, partnerId: string): Promise<PartnerProfile | null> {
  const id = String(partnerId || '').trim().toLowerCase()
  if (!PARTNER_ID_RE.test(id)) return null
  const data = await readJSON<{schema: number, partners: any[]}>(join(partnersDir, 'registry.json'), {schema: 1, partners: []})
  const list = Array.isArray(data.partners) ? data.partners : []
  const raw = list.find(p => String(p?.id || '').trim().toLowerCase() === id)
  if (raw) return normalizePartnerProfile(raw)
  if (id === 'noe') return {...DEFAULT_PARTNERS[0]}
  return null
}

function generatePartnerSlug(name: string, existingIds: Set<string>): string {
  const ascii = String(name || '')
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 24)
  if (ascii && PARTNER_ID_RE.test(ascii) && ascii !== 'noe' && !existingIds.has(ascii)) {
    return ascii
  }
  if (ascii && ascii !== 'noe') {
    for (let i = 2; i < 100; i++) {
      const candidate = `${ascii.slice(0, 28)}-${i}`
      if (!existingIds.has(candidate)) return candidate
    }
  }
  for (;;) {
    const candidate = shortId('p').toLowerCase().slice(0, 16)
    if (!existingIds.has(candidate)) return candidate
  }
}

/**
 * Cordis Vertical Plugin: Multi-Partner Foundation (`partner:<id>` virtual spaces).
 * Each partner owns an isolated directory under `<dataDir>/partners/<id>/` with its own
 * `AGENTS.md` (SOUL), optional dedicated model route, and multi-topic JSONL conversation threads,
 * decoupled from user workspaces.
 */
export const partnersPlugin = {
  name: 'plugin-partners',
  inject: ['rpc', 'spaces', 'sessions', 'prompt'],
  apply(ctx: Context, opts: {dataDir: string}) {
    const partnersDir = join(opts.dataDir, 'partners')
    const registryPath = join(partnersDir, 'registry.json')
    const lock = new KeyedMutex()

    const ensureRegistry = async (): Promise<PartnerProfile[]> => {
      await mkdir(partnersDir, {recursive: true})
      const data = await readJSON<{schema: number, partners: any[]}>(registryPath, {schema: 1, partners: []})
      const list: PartnerProfile[] = []
      const seen = new Set<string>()
      for (const raw of Array.isArray(data.partners) ? data.partners : []) {
        const norm = normalizePartnerProfile(raw)
        if (!norm || seen.has(norm.id)) continue
        seen.add(norm.id)
        list.push(norm)
      }
      let dirty = false
      if (!seen.has('noe')) {
        list.unshift({...DEFAULT_PARTNERS[0], createdAt: now()})
        dirty = true
      }
      if (!Array.isArray(data.partners) || data.partners.length === 0 || dirty) {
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

    const readSoul = async (partnerId: string): Promise<string> => {
      const soulPath = join(partnersDir, partnerId, 'AGENTS.md')
      return readFile(soulPath, 'utf8').catch(() => '')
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
      sessions.sort((a, b) => (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0))
      const latest = sessions[0]
      const soul = await readSoul(p.id)
      return {
        ...p,
        soul,
        route: p.route ?? null,
        builtin: p.id === 'noe' ? true : Boolean(p.builtin),
        spaceId,
        activeSessionId: latest.id,
        lastPreview: latest.preview || WELCOME_PREVIEW,
        updatedAt: latest.updatedAt || latest.createdAt || now(),
        turns: latest.turns || 0,
        sessionCount: sessions.length,
      }
    }

    const m = (name: string, handler: (p: any) => any, description?: string) =>
      ctx.rpc.method(name, handler, {description, plugin: 'plugin-partners'})

    m('partner.list', async () => {
      const list = await ensureRegistry()
      return Promise.all(list.map(buildSummary))
    }, '列出全部常驻创作伙伴及其当前会话摘要、Soul 与独立模型路由')

    m('partner.save', async p => {
      return lock.run('registry', async () => {
        const list = await ensureRegistry()
        const existingIds = new Set(list.map(x => x.id))
        let id = ''
        if (p?.id !== undefined && p?.id !== null && String(p.id).trim() !== '') {
          id = String(p.id).trim().toLowerCase()
          if (!PARTNER_ID_RE.test(id)) {
            fail('E_INVALID', '无效的伙伴 ID（仅支持小写字母、数字、- 和 _，最长 32 位）')
          }
        }
        const existing = id ? list.find(x => x.id === id) : undefined
        const rawName = p?.name !== undefined ? String(p.name).trim().slice(0, 40) : (existing?.name || '')
        if (!rawName) fail('E_INVALID', '请填写伙伴名称')
        if (!id) id = generatePartnerSlug(rawName, existingIds)

        const isNoe = id === 'noe'
        const role = p?.role !== undefined
          ? String(p.role).trim().slice(0, 40)
          : (existing?.role ?? (isNoe ? '创作伙伴' : '专属伙伴'))
        const avatar = p?.avatar !== undefined
          ? normalizePartnerAvatar(p.avatar, isNoe ? 'core' : 'match', {strict: true})
          : (existing?.avatar || (isNoe ? 'core' : 'match'))
        const route = p?.route !== undefined
          ? normalizePartnerRoute(p.route)
          : (existing?.route ?? null)

        const entry: PartnerProfile = {
          id,
          name: rawName,
          role,
          avatar,
          route,
          builtin: isNoe ? true : Boolean(existing?.builtin),
          createdAt: existing?.createdAt || now(),
        }
        const idx = list.findIndex(x => x.id === id)
        if (idx >= 0) list[idx] = entry
        else list.push(entry)
        await writeJSON(registryPath, {schema: 1, partners: list})

        const pDir = join(partnersDir, id)
        await mkdir(pDir, {recursive: true})
        const soulPath = join(pDir, 'AGENTS.md')
        if (p?.soul !== undefined) {
          const soulText = String(p.soul ?? '')
          if (soulText.length > 30000) fail('E_INVALID', '伙伴人格设定（AGENTS.md）过长，请控制在 30000 字以内')
          await atomicWrite(soulPath, soulText)
        } else if (!(await exists(soulPath))) {
          await atomicWrite(soulPath, `# 身份\n你是 ${rawName}，${role || 'Susie 里的常驻创作伙伴'}。\n`)
        }

        const summaries = await Promise.all(list.map(buildSummary))
        ctx.rpc.notify('partner/changed', summaries)
        return summaries.find(x => x.id === id)!
      })
    }, '新增或更新常驻创作伙伴（含名称、定位、头像、AGENTS.md Soul 与独立模型路由）')

    m('partner.delete', async p => {
      const partnerId = String(p?.partnerId || p?.id || '').trim().toLowerCase()
      if (!PARTNER_ID_RE.test(partnerId)) fail('E_INVALID', '无效的伙伴 ID')
      return lock.run('registry', async () => {
        const list = await ensureRegistry()
        const hit = list.find(x => x.id === partnerId)
        if (!hit) fail('E_NOT_FOUND', `找不到伙伴：${partnerId}`)
        if (partnerId === 'noe' || hit!.builtin) {
          fail('E_DENIED', '默认常驻伙伴 Susie 为内置伙伴，不可删除')
        }
        const nextList = list.filter(x => x.id !== partnerId)
        await writeJSON(registryPath, {schema: 1, partners: nextList})
        const partners = await Promise.all(nextList.map(buildSummary))
        ctx.rpc.notify('partner/changed', partners)
        return {ok: true, partners}
      })
    }, '删除自定义常驻创作伙伴（内置 Noe 不可删除）')

    m('partner.sessions', async p => {
      const partnerId = String(p?.partnerId || 'noe').trim().toLowerCase()
      if (!PARTNER_ID_RE.test(partnerId)) fail('E_INVALID', '无效的伙伴 ID')
      const list = await ensureRegistry()
      const hit = list.find(x => x.id === partnerId)
      if (!hit) fail('E_NOT_FOUND', `找不到伙伴：${partnerId}`)
      const spaceId = `partner:${hit!.id}`
      const sessions = await ctx.sessions.list(spaceId, {all: true})
      return sessions.sort((a, b) => (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0))
    }, '列出指定伙伴对话流下的全部历史话题会话（按最近更新时间降序）')

    m('partner.newTopic', async p => {
      const partnerId = String(p?.partnerId || 'noe').trim().toLowerCase()
      if (!PARTNER_ID_RE.test(partnerId)) fail('E_INVALID', '无效的伙伴 ID')
      const list = await ensureRegistry()
      const hit = list.find(x => x.id === partnerId)
      if (!hit) fail('E_NOT_FOUND', `找不到伙伴：${partnerId}`)
      const spaceId = `partner:${hit!.id}`
      const title = String(p?.title || '').trim().slice(0, 60) || `与 ${hit!.name} 的新话题`
      const session = await ctx.sessions.create({
        spaceId,
        workId: null,
        title,
        kind: 'exploration',
      })
      const summary = await buildSummary(hit!)
      return {...summary, session}
    }, '为指定创作伙伴开启新话题会话（旧话题保留供检索）')

    // Partner-space creation handoff rule: call work_create (workbench:default) instead of dumping long drafts in chat
    ctx.prompt.section({
      id: 'partner-creation-handoff',
      order: 45,
      plugin: 'plugin-partners',
      render: (rc: RunContext) => {
        if (!rc.spaceId.startsWith('partner:')) return undefined
        return [
          '【对话流 → 创作流立项原则】',
          '- 当作者只是日常探讨、构思大纲、检索语料或头脑风暴时，直接在对话流中简洁回应。',
          '- 一旦作者明确要求「正式起草 / 开始写这篇文章 / 帮我立项建稿 / 写一篇完整初稿或脚本」时，**严禁在聊天框里直接倾倒两三千字的完整成文**；请立即调用 `work_create`（会自动立项到「创作流」托管工作区 `workbench:default` 并渲染跳转卡片），在聊天中只回复简短大纲摘要，提醒作者点击卡片进入「创作流」展开精修与多形态衍生。',
        ].join('\n')
      },
    })
  },
}
