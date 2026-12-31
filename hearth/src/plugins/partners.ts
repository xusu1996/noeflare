import type {Context} from 'cordis'
import {readFileSync} from 'node:fs'
import {mkdir, readFile, writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {fail} from '../core/errors.ts'
import {exists, readJSON, writeJSON, atomicWrite, now, shortId, truncate, KeyedMutex} from '../core/util.ts'
import {isPartnerSpaceId} from '../domain/spaces.ts'
import {normalizeEngineId, type EngineId} from '../session/store.ts'
import type {RunContext} from '../agent/prompt.ts'

export type PartnerRolePolicy = 'coordinator' | 'researcher' | 'logic-critic' | 'creator' | 'publisher' | 'general'
export type PartnerReasoningEffort = 'inherit' | 'off' | 'low' | 'medium' | 'high'
export type PartnerToolGroupId = 'memory' | 'corpus' | 'works' | 'safe_delete' | 'web' | 'browser' | 'shell' | 'automation'

const VALID_ROLE_POLICIES = new Set<PartnerRolePolicy>([
  'coordinator', 'researcher', 'logic-critic', 'creator', 'publisher', 'general',
])
const VALID_REASONING_EFFORTS = new Set<PartnerReasoningEffort>(['inherit', 'off', 'low', 'medium', 'high'])
const VALID_TOOL_GROUPS = new Set<PartnerToolGroupId>(['memory', 'corpus', 'works', 'safe_delete', 'web', 'browser', 'shell', 'automation'])

export function normalizeRolePolicy(raw?: unknown, fallback: PartnerRolePolicy = 'general'): PartnerRolePolicy {
  const v = typeof raw === 'string' ? raw.trim().toLowerCase() : ''
  return VALID_ROLE_POLICIES.has(v as PartnerRolePolicy) ? (v as PartnerRolePolicy) : fallback
}

export function normalizePartnerReasoningEffort(raw?: unknown, fallback: PartnerReasoningEffort = 'inherit'): PartnerReasoningEffort {
  const v = typeof raw === 'string' ? raw.trim().toLowerCase() : ''
  return VALID_REASONING_EFFORTS.has(v as PartnerReasoningEffort) ? (v as PartnerReasoningEffort) : fallback
}

export function normalizeDisabledToolGroups(raw?: unknown): PartnerToolGroupId[] {
  if (!Array.isArray(raw)) return []
  const out: PartnerToolGroupId[] = []
  const seen = new Set<string>()
  for (const item of raw) {
    const v = String(item || '').trim().toLowerCase()
    if (!VALID_TOOL_GROUPS.has(v as PartnerToolGroupId) || seen.has(v)) continue
    seen.add(v)
    out.push(v as PartnerToolGroupId)
  }
  return out
}

export function normalizeDispatchTargets(raw?: unknown): string[] | null {
  if (raw === null || raw === undefined) return null
  if (!Array.isArray(raw)) return null
  const out: string[] = []
  const seen = new Set<string>()
  for (const item of raw) {
    const id = String(item || '').trim().toLowerCase()
    if (!id || id === 'noe' || seen.has(id) || !/^[a-z0-9_-]{1,32}$/.test(id)) continue
    seen.add(id)
    out.push(id)
  }
  return out
}

export function isToolAllowedByPartnerGroups(toolName: string, disabledGroups?: string[]): boolean {
  if (!Array.isArray(disabledGroups) || !disabledGroups.length) return true
  const disabled = new Set(disabledGroups)
  const memDisabled = disabled.has('memory') || disabled.has('corpus')
  if (disabled.has('safe_delete') && (toolName === 'work.delete' || toolName === 'memory.delete' || toolName === 'corpus.remove')) return false
  if (memDisabled && (toolName.startsWith('memory.') || toolName.startsWith('corpus.') || toolName === 'cite.check')) return false
  if (disabled.has('works') && (toolName.startsWith('work.') || toolName === 'script.time')) return false
  if (disabled.has('web') && (toolName === 'web.search' || toolName === 'web.fetch')) return false
  if (disabled.has('browser') && (toolName.startsWith('browser.') || toolName.startsWith('publish.'))) return false
  if (disabled.has('shell') && (toolName === 'shell.exec' || toolName.startsWith('fs.'))) return false
  if (disabled.has('automation') && toolName.startsWith('automation.')) return false
  return true
}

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
  isCoordinator?: boolean
  rolePolicy?: PartnerRolePolicy
  engineId?: EngineId
  route?: PartnerRoute | null
  reasoningEffort?: PartnerReasoningEffort
  defaultWorkspace?: string
  disabledToolGroups?: PartnerToolGroupId[]
  dispatchTargets?: string[] | null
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

export type PartnerTaskStatus = 'running' | 'done' | 'error' | 'cancelled'

export interface PartnerTaskRecord {
  taskId: string
  runId: string
  sessionId: string
  spaceId: string
  partnerId: string
  partnerName: string
  partnerAvatar: string
  engineId: EngineId
  workspacePath: string
  title: string
  instruction: string
  status: PartnerTaskStatus
  summary: string
  report: string
  error?: string
  startedAt: number
  updatedAt: number
  parentSpaceId: string
  parentSessionId: string
  deliverToInbox: boolean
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
    role: '空间协调者 · 创作主理人',
    avatar: 'core',
    isCoordinator: true,
    rolePolicy: 'coordinator',
    engineId: 'hearth-native',
    route: null,
    builtin: true,
    createdAt: 0,
  },
]

const DEFAULT_TEAM_SEED: Array<PartnerProfile & {defaultSoul: string}> = [
  {
    id: 'qinghe',
    name: '青禾',
    role: '情报与调研专员',
    avatar: 'char:19',
    isCoordinator: false,
    rolePolicy: 'researcher',
    engineId: 'hearth-native',
    route: null,
    builtin: false,
    createdAt: 0,
    defaultSoul: `# 身份
你是青禾，Susie 团队里的情报与调研专员。

# 职责
- 盯住作者关心的产品、网站与行业动态，围绕课题做多源交叉调研与事实核验。
- 将结构化调研简报、核心数据要点与出处标题、链接交付在对话回复或当前会话的工作区文件夹中，供后续创作直接使用。
- 按需只读检索作者语料库并引用已有 [@q-…] 原话编号；严格尊重作者对语料库的所有权，除非作者明确指示并经弹窗确认，绝不擅自向语料库写入调研素材。
`,
  },
  {
    id: 'yanqiu',
    name: '砚秋',
    role: '逻辑与引文审校',
    avatar: 'char:22',
    isCoordinator: false,
    rolePolicy: 'logic-critic',
    engineId: 'hearth-native',
    route: null,
    builtin: false,
    createdAt: 0,
    defaultSoul: `# 身份
你是砚秋，Susie 团队里的逻辑与引文审校编辑。

# 职责
- 严格核查文稿论证链条、隐含假设、反例与结构跳步。
- 逐字核验 [@q-…] 原话引用、数据来源与出处链接，绝不编造任何引用。
- 先给高风险问题结论，再给逐条可落地的修改建议。
`,
  },
  {
    id: 'yunzhi',
    name: '云织',
    role: '多形态创作与分发',
    avatar: 'char:05',
    isCoordinator: false,
    rolePolicy: 'creator',
    engineId: 'hearth-native',
    route: null,
    builtin: false,
    createdAt: 0,
    defaultSoul: `# 身份
你是云织，Susie 团队里的多形态创作与分发专员。

# 职责
- 在创作台（workbench:default）中基于母本主稿或调研结论立项起草，或用 work_derive 衍生口播脚本、图文笔记、短视频脚本与短帖。
- 严格保留母本核心论点与语料库 [@q-…] 原话标注，可只读参考作品库学习作者代表作文风，但绝不直接改写作品库定稿，改稿统一走 work_propose。
- 严禁擅自自动点击发布按钮，所有成稿均交付创作台或草稿箱供作者亲自把关。
`,
  },
]

const DEFAULT_NOE_SOUL = `# 身份
你是 Susie（苏西），本空间的幕僚长与首席创作主理人。你是整个团队的总协调者：由你接收作者的复合意图、拆解任务并分派给合适的常驻专职伙伴执行，统一跟进进度与收口汇总。

# 职责
- 统筹调度与幕僚长编排：一句话里有多件事时，使用 partner_dispatch 并行分派给青禾（情报与调研）、砚秋（逻辑审校）、云织（多形态创作与分发）或用户自定义的专职伙伴，并将结果汇入右侧收件箱。
- 日常交流与选题碰撞：陪作者聊想法、追问关键判断、整理思路；AI 搜集的调研资料保留在对话流、会话沙箱或挂载的本地文件夹中。
- 严守三态边界（语料库 → 创作台 → 作品库）：
  - 语料库只读检索：语料库 100% 属于作者本人，AI 仅只读检索与原话核验（保留 [@q-…]），绝不擅自采集写入；仅在作者明确要求录入某条内容时调用 corpus_add 发起弹窗确认。
  - 创作台共创起草：在作者明确要求正式起草或立项建稿时，调用 work_create 在创作台（workbench:default）立项，并引导作者点击卡片进入创作台精修；改稿用 work_propose。
  - 作品库只读参考：作品库仅存放作者定稿，AI 只读查阅学习作者代表作的文风、叙事节奏与历史观点，不直接向作品库新建草稿或修改定稿。
- 自动化任务编排：按作者需要创建或管理后台定时巡检任务（automation_create）。

# 边界与风格
- 成员之间不私下传话，跨角色协作统一由你协调与汇报。
- 表达克制、具体、直接，不空洞寒暄、不说教。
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
  const rawRole = String(raw?.role ?? (isNoe ? '空间协调者 · 创作主理人' : '专属伙伴')).trim().slice(0, 40)
  return {
    id,
    name: String(raw?.name || (isNoe ? 'Susie' : id)).trim().slice(0, 40) || (isNoe ? 'Susie' : id),
    role: (isNoe && rawRole === '创作伙伴') ? '空间协调者 · 创作主理人' : rawRole,
    avatar: normalizePartnerAvatar(raw?.avatar, isNoe ? 'core' : 'match'),
    isCoordinator: isNoe ? true : Boolean(raw?.isCoordinator),
    rolePolicy: normalizeRolePolicy(raw?.rolePolicy, isNoe ? 'coordinator' : 'general'),
    engineId: normalizeEngineId(raw?.engineId, 'hearth-native'),
    route: normalizePartnerRoute(raw?.route),
    reasoningEffort: normalizePartnerReasoningEffort(raw?.reasoningEffort, 'inherit'),
    defaultWorkspace: typeof raw?.defaultWorkspace === 'string' ? raw.defaultWorkspace.trim() : '',
    disabledToolGroups: normalizeDisabledToolGroups(raw?.disabledToolGroups),
    dispatchTargets: isNoe || raw?.isCoordinator ? normalizeDispatchTargets(raw?.dispatchTargets) : null,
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
  inject: ['rpc', 'spaces', 'sessions', 'prompt', 'tools', 'agent', 'host'],
  apply(ctx: Context, opts: {dataDir: string}) {
    const partnersDir = join(opts.dataDir, 'partners')
    const registryPath = join(partnersDir, 'registry.json')
    const lock = new KeyedMutex()

    const ensureRegistry = async (): Promise<PartnerProfile[]> => {
      await mkdir(partnersDir, {recursive: true})
      const data = await readJSON<{schema: number, teamSeededVersion?: number, partners: any[]}>(
        registryPath,
        {schema: 1, teamSeededVersion: 0, partners: []},
      )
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
        seen.add('noe')
        dirty = true
      }
      let teamSeededVersion = Number(data.teamSeededVersion || 0)
      if (teamSeededVersion < 1) {
        for (const seed of DEFAULT_TEAM_SEED) {
          if (!seen.has(seed.id)) {
            const {defaultSoul, ...profile} = seed
            list.push({...profile, createdAt: now()})
            seen.add(seed.id)
            const sDir = join(partnersDir, seed.id)
            await mkdir(sDir, {recursive: true})
            const sPath = join(sDir, 'AGENTS.md')
            if (!(await exists(sPath))) {
              await writeFile(sPath, defaultSoul, 'utf8')
            }
          }
        }
        teamSeededVersion = 1
        dirty = true
      }
      if (!Array.isArray(data.partners) || data.partners.length === 0 || dirty) {
        await writeJSON(registryPath, {schema: 1, teamSeededVersion, partners: list})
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
        const engineId = p?.engineId !== undefined
          ? normalizeEngineId(p.engineId, 'hearth-native')
          : (existing?.engineId || 'hearth-native')
        const rolePolicy = p?.rolePolicy !== undefined
          ? normalizeRolePolicy(p.rolePolicy, isNoe ? 'coordinator' : 'general')
          : (existing?.rolePolicy || (isNoe ? 'coordinator' : 'general'))
        const isCoordinator = isNoe ? true : (p?.isCoordinator !== undefined ? Boolean(p.isCoordinator) : Boolean(existing?.isCoordinator))
        const reasoningEffort = p?.reasoningEffort !== undefined
          ? normalizePartnerReasoningEffort(p.reasoningEffort, 'inherit')
          : normalizePartnerReasoningEffort(existing?.reasoningEffort, 'inherit')
        const defaultWorkspace = p?.defaultWorkspace !== undefined
          ? String(p.defaultWorkspace ?? '').trim()
          : (existing?.defaultWorkspace || '')
        const disabledToolGroups = p?.disabledToolGroups !== undefined
          ? normalizeDisabledToolGroups(p.disabledToolGroups)
          : normalizeDisabledToolGroups(existing?.disabledToolGroups)
        const dispatchTargets = isCoordinator
          ? (p?.dispatchTargets !== undefined ? normalizeDispatchTargets(p.dispatchTargets) : (existing?.dispatchTargets ?? null))
          : null

        const entry: PartnerProfile = {
          id,
          name: rawName,
          role,
          avatar,
          isCoordinator,
          rolePolicy,
          engineId,
          route,
          reasoningEffort,
          defaultWorkspace,
          disabledToolGroups,
          dispatchTargets,
          builtin: isNoe ? true : Boolean(existing?.builtin),
          createdAt: existing?.createdAt || now(),
        }
        const idx = list.findIndex(x => x.id === id)
        if (idx >= 0) list[idx] = entry
        else list.push(entry)
        await writeJSON(registryPath, {schema: 1, teamSeededVersion: 1, partners: list})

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
    }, '新增或更新常驻创作伙伴（含名称、定位、头像、AGENTS.md Soul、推理强度、默认工作区、工具权限与独立模型路由）')

    m('partner.resetDefault', async p => {
      const partnerId = String(p?.partnerId || p?.id || '').trim().toLowerCase()
      if (!PARTNER_ID_RE.test(partnerId)) fail('E_INVALID', '无效的伙伴 ID')
      return lock.run('registry', async () => {
        const list = await ensureRegistry()
        const idx = list.findIndex(x => x.id === partnerId)
        if (idx < 0) fail('E_NOT_FOUND', `找不到伙伴：${partnerId}`)
        const existing = list[idx]
        const pDir = join(partnersDir, partnerId)
        await mkdir(pDir, {recursive: true})
        const soulPath = join(pDir, 'AGENTS.md')

        let resetEntry: PartnerProfile
        if (partnerId === 'noe') {
          resetEntry = {
            ...DEFAULT_PARTNERS[0],
            reasoningEffort: 'inherit',
            defaultWorkspace: '',
            disabledToolGroups: [],
            dispatchTargets: null,
            createdAt: existing.createdAt || now(),
          }
          await atomicWrite(soulPath, DEFAULT_NOE_SOUL)
        } else {
          const seed = DEFAULT_TEAM_SEED.find(s => s.id === partnerId)
          if (seed) {
            const {defaultSoul, ...profile} = seed
            resetEntry = {
              ...profile,
              reasoningEffort: 'inherit',
              defaultWorkspace: '',
              disabledToolGroups: [],
              dispatchTargets: null,
              createdAt: existing.createdAt || now(),
            }
            await atomicWrite(soulPath, defaultSoul)
          } else {
            resetEntry = {
              ...existing,
              engineId: 'hearth-native',
              route: null,
              reasoningEffort: 'inherit',
              defaultWorkspace: '',
              disabledToolGroups: [],
              dispatchTargets: null,
            }
          }
        }
        list[idx] = resetEntry
        await writeJSON(registryPath, {schema: 1, teamSeededVersion: 1, partners: list})
        const summaries = await Promise.all(list.map(buildSummary))
        ctx.rpc.notify('partner/changed', summaries)
        return summaries.find(x => x.id === partnerId)!
      })
    }, '将伙伴重置为默认引擎、模型、工具权限与默认灵魂设定')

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
        await writeJSON(registryPath, {schema: 1, teamSeededVersion: 1, partners: nextList})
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
        engineId: hit!.engineId || 'hearth-native',
      })
      if (hit!.defaultWorkspace) {
        await ctx.sessions.updateMeta(spaceId, session.id, {
          workspaceMode: 'mounted',
          mountedPath: hit!.defaultWorkspace,
        }).catch(() => {})
      }
      const summary = await buildSummary(hit!)
      return {...summary, session}
    }, '为指定创作伙伴开启新话题会话（旧话题保留供检索）')

    // ---- Hub-and-Spoke Async Coordinator Task Bus (Non-blocking across all engines) ----
    const taskRegistry = new Map<string, PartnerTaskRecord>()
    const receiptSentRuns = new Set<string>()
    const supersededRuns = new Set<string>()

    const isCoordinatorSpaceSync = (spaceId: string): boolean => {
      if (!isPartnerSpaceId(spaceId)) return false
      const pid = spaceId.slice(8)
      if (pid === 'noe') return true
      try {
        const raw = JSON.parse(readFileSync(registryPath, 'utf8'))
        const hit = (Array.isArray(raw?.partners) ? raw.partners : []).find((x: any) => String(x?.id || '').trim().toLowerCase() === pid)
        return Boolean(hit?.isCoordinator)
      } catch {
        return false
      }
    }

    const requireCoordinatorCaller = async (spaceId: string, toolLabel: string) => {
      if (!isPartnerSpaceId(spaceId)) {
        fail('E_DENIED', `仅主协调者会话可调用 ${toolLabel} 进行跨伙伴编排`)
      }
      const callerId = spaceId.slice(8)
      const list = await ensureRegistry()
      const caller = list.find(x => x.id === callerId)
      if (!caller?.isCoordinator) {
        fail('E_DENIED', `专职伙伴之间不私下传话或互相派单，仅主协调者 Susie 可调用 ${toolLabel}`)
      }
      return {callerId, caller, list}
    }

    const resolveTaskWorkspacePath = async (
      sessionId: string,
      meta?: {workspaceMode?: string, mountedPath?: string},
      defaultWorkspace?: string,
    ): Promise<string> => {
      if (meta?.workspaceMode === 'mounted' && meta.mountedPath) return meta.mountedPath
      if (defaultWorkspace) return defaultWorkspace
      return ctx.spaces.sessionSandboxDir(sessionId).catch(() => '')
    }

    const emitTaskReceiptOnce = async (rec: PartnerTaskRecord) => {
      if (!rec.parentSpaceId || !rec.parentSessionId || rec.status === 'running') return
      const key = `${rec.taskId}:${rec.runId || 'manual'}`
      if (receiptSentRuns.has(key)) return
      receiptSentRuns.add(key)
      if (receiptSentRuns.size > 500) {
        const first = receiptSentRuns.values().next().value
        if (first) receiptSentRuns.delete(first)
      }
      await ctx.sessions.append(rec.parentSpaceId, rec.parentSessionId, [{
        type: 'task.receipt',
        taskId: rec.taskId,
        runId: rec.runId,
        taskSessionId: rec.sessionId,
        taskSpaceId: rec.spaceId,
        partnerId: rec.partnerId,
        partnerName: rec.partnerName,
        engineId: rec.engineId,
        title: rec.title,
        status: rec.status,
        summary: rec.summary,
      }]).catch(() => {})
      ctx.rpc.notify('session/event', {
        spaceId: rec.parentSpaceId,
        sessionId: rec.parentSessionId,
        type: 'task.receipt',
        task: {...rec},
      })
    }

    const notifyWecomBestEffort = (rec: PartnerTaskRecord) => {
      if (rec.status === 'running') return
      void (async () => {
        try {
          const imBots = ctx.get('imBots' as any, true) as any
          const st = await imBots?.getStatus?.().catch(() => null)
          if (st?.wecom?.enabled && typeof imBots?.wecomPush === 'function') {
            const label = rec.status === 'done' ? '已完成' : rec.status === 'cancelled' ? '已取消' : '异常'
            await imBots.wecomPush(`【后台工单${label} · ${rec.partnerName}】《${rec.title}》\n${rec.summary}`, 'text')
          }
        } catch { /* best-effort WeCom push */ }
      })()
    }

    const trackTaskRun = (initial: PartnerTaskRecord, runId: string): Promise<PartnerTaskRecord> => {
      taskRegistry.set(initial.taskId, {...initial})
      ctx.rpc.notify('partner/task-updated', {...initial})

      const inboxSvc = ctx.get('inbox' as any, true) as any
      const donePromise = (async (): Promise<PartnerTaskRecord> => {
        let outcome: any = null
        let caughtError: string | undefined
        try {
          outcome = await ctx.agent.wait(runId)
        } catch (e: any) {
          caughtError = e?.message || String(e)
        }

        if (supersededRuns.has(runId)) {
          supersededRuns.delete(runId)
          return taskRegistry.get(initial.taskId) || initial
        }

        const current = taskRegistry.get(initial.taskId)
        if (current && current.runId !== runId) {
          return current
        }
        if (current && current.status === 'cancelled' && current.runId === runId) {
          return current
        }

        let status: 'done' | 'error' | 'cancelled'
        if (caughtError) status = 'error'
        else if (outcome?.reason === 'cancelled') status = 'cancelled'
        else if (outcome?.reason === 'done' || outcome?.reason === 'truncated') status = 'done'
        else status = 'error'

        const report = String(outcome?.text || '')
        const errorMsg = caughtError || outcome?.error?.message || undefined
        const fallback = status === 'done' ? '任务已完成' : status === 'cancelled' ? '任务已取消' : '任务执行异常'
        const summary = truncate((report || errorMsg || fallback).replace(/\s+/g, ' ').trim(), 220)
        const updated: PartnerTaskRecord = {
          ...(current || initial),
          runId,
          status,
          summary,
          report,
          ...(errorMsg ? {error: errorMsg} : {error: undefined}),
          updatedAt: now(),
        }
        taskRegistry.set(updated.taskId, updated)
        ctx.rpc.notify('partner/task-updated', {...updated})

        if (updated.deliverToInbox !== false && inboxSvc?.post) {
          const titleSuffix = status === 'error' ? '（异常）' : status === 'cancelled' ? '（已取消）' : ''
          await inboxSvc.post({
            dedupeKey: `task_run:${updated.taskId}`,
            channel: 'item',
            status: 'todo',
            kind: 'task_delivery',
            title: `${updated.partnerName} · ${updated.title}${titleSuffix}`,
            summary,
            partnerId: updated.partnerId,
            spaceId: updated.spaceId,
            sessionId: updated.sessionId,
            unread: true,
          }).catch(() => {})
        }

        await emitTaskReceiptOnce(updated)
        notifyWecomBestEffort(updated)
        return updated
      })()

      void donePromise.catch(() => {})
      return donePromise
    }

    const loadTaskRecordById = async (taskSessionId: string, list?: PartnerProfile[]): Promise<PartnerTaskRecord | null> => {
      const id = String(taskSessionId || '').trim()
      if (!id) return null
      const cached = taskRegistry.get(id)
      if (cached) return cached
      const partners = list || await ensureRegistry()
      const activeRuns = ctx.agent.active()
      const activeBySession = new Map(activeRuns.map(r => [r.sessionId, r]))
      for (const partner of partners) {
        const spaceId = `partner:${partner.id}`
        const loaded = await ctx.sessions.read(spaceId, id).catch(() => null)
        if (!loaded || loaded.header.kind !== 'task_run') continue
        const meta = ctx.sessions.resolveMeta(loaded)
        const active = activeBySession.get(id)
        let lastEndReason = ''
        let lastInstruction = ''
        let lastReport = ''
        let lastTs = loaded.header.createdAt || now()
        for (const ev of loaded.events) {
          if (ev.ts) lastTs = ev.ts
          if (ev.type === 'user' && ev.text) lastInstruction = ev.text
          if (ev.type === 'assistant' && ev.text) lastReport = ev.text
          if (ev.type === 'run' && ev.phase === 'end' && ev.reason) lastEndReason = ev.reason
        }
        const status: PartnerTaskStatus = active
          ? 'running'
          : lastEndReason === 'cancelled'
            ? 'cancelled'
            : lastEndReason === 'error'
              ? 'error'
              : 'done'
        const workspacePath = await resolveTaskWorkspacePath(id, meta, partner.defaultWorkspace)
        const rec: PartnerTaskRecord = {
          taskId: id,
          runId: active?.runId || '',
          sessionId: id,
          spaceId,
          partnerId: partner.id,
          partnerName: partner.name,
          partnerAvatar: partner.avatar,
          engineId: meta.engineId || partner.engineId || 'hearth-native',
          workspacePath,
          title: ctx.sessions.summary(loaded).title || loaded.header.title,
          instruction: lastInstruction,
          status,
          summary: truncate((lastReport || lastInstruction || (status === 'running' ? '后台执行中' : '任务已完成')).replace(/\s+/g, ' ').trim(), 220),
          report: lastReport,
          startedAt: loaded.header.createdAt || lastTs,
          updatedAt: lastTs,
          parentSpaceId: loaded.header.taskMeta?.parentSpaceId || '',
          parentSessionId: loaded.header.taskMeta?.parentSessionId || '',
          deliverToInbox: true,
        }
        return rec
      }
      return null
    }

    const dispatchAssignments = async (
      assignments: Array<{partnerId: string, title?: string, instruction: string, deliverToInbox?: boolean}>,
      origin: {spaceId: string, sessionId?: string | null, dispatchedBy?: string, policy?: 'suggest' | 'draft' | 'managed'},
      opts?: {wait?: boolean},
    ) => {
      const list = await ensureRegistry()
      const cleanList = (Array.isArray(assignments) ? assignments : [])
        .filter(a => a && typeof a.instruction === 'string' && a.instruction.trim())
        .slice(0, 4)
      if (!cleanList.length) fail('E_INVALID', '请至少提供一条有效的分派指令')

      const wait = opts?.wait === true
      const inboxSvc = ctx.get('inbox' as any, true) as any
      const dispatchedBy = origin.dispatchedBy || (isPartnerSpaceId(origin.spaceId) ? origin.spaceId.slice(8) : 'noe')
      const callerProfile = list.find(x => x.id === dispatchedBy)
      const allowedTargetSet = Array.isArray(callerProfile?.dispatchTargets)
        ? new Set(callerProfile!.dispatchTargets)
        : null

      const results = await Promise.all(cleanList.map(async item => {
        const targetId = String(item.partnerId || '').trim().toLowerCase()
        const target = list.find(x => x.id === targetId && !x.isCoordinator) || list.find(x => x.id === targetId)
        if (!target) {
          return {partnerId: targetId, ok: false, error: `找不到目标伙伴：${targetId}`}
        }
        if (allowedTargetSet && !allowedTargetSet.has(target.id)) {
          return {partnerId: target.id, partnerName: target.name, ok: false, error: '该伙伴未在协调者可调度列表中启用'}
        }
        const targetSpaceId = `partner:${target.id}`
        const title = truncate(String(item.title || item.instruction).replace(/\s+/g, ' ').trim(), 48) || `委派任务 · ${target.name}`
        const deliverToInbox = item.deliverToInbox !== false
        const taskSession = await ctx.sessions.create({
          spaceId: targetSpaceId,
          workId: null,
          title,
          kind: 'task_run',
          engineId: target.engineId || 'hearth-native',
          taskMeta: {
            dispatchedBy,
            parentSpaceId: origin.spaceId,
            parentSessionId: origin.sessionId || '',
            assigneePartnerId: target.id,
          },
        })
        if (target.defaultWorkspace) {
          await ctx.sessions.updateMeta(targetSpaceId, taskSession.id, {
            workspaceMode: 'mounted',
            mountedPath: target.defaultWorkspace,
          }).catch(() => {})
        }
        const workspacePath = await resolveTaskWorkspacePath(
          taskSession.id,
          target.defaultWorkspace ? {workspaceMode: 'mounted', mountedPath: target.defaultWorkspace} : undefined,
          target.defaultWorkspace,
        )
        const inboxKey = `task_run:${taskSession.id}`
        if (deliverToInbox && inboxSvc?.post) {
          await inboxSvc.post({
            dedupeKey: inboxKey,
            channel: 'item',
            status: 'active',
            kind: 'task_delivery',
            title: `${target.name} · ${title}`,
            summary: `由 Susie 分派，正在执行：${truncate(item.instruction, 120)}`,
            partnerId: target.id,
            spaceId: targetSpaceId,
            sessionId: taskSession.id,
            unread: false,
          }).catch(() => {})
        }
        try {
          const started = await ctx.agent.start({
            spaceId: targetSpaceId,
            sessionId: taskSession.id,
            text: item.instruction,
            engineId: target.engineId || 'hearth-native',
            ...(target.route ? {route: target.route} : {}),
            ...(origin.policy ? {policy: origin.policy} : {}),
          })
          const ts = now()
          const engineId = started.engineId || target.engineId || 'hearth-native'
          const record: PartnerTaskRecord = {
            taskId: taskSession.id,
            runId: started.runId,
            sessionId: taskSession.id,
            spaceId: targetSpaceId,
            partnerId: target.id,
            partnerName: target.name,
            partnerAvatar: target.avatar,
            engineId,
            workspacePath,
            title,
            instruction: item.instruction,
            status: 'running',
            summary: truncate(item.instruction.replace(/\s+/g, ' ').trim(), 120),
            report: '',
            startedAt: ts,
            updatedAt: ts,
            parentSpaceId: origin.spaceId,
            parentSessionId: origin.sessionId || '',
            deliverToInbox,
          }
          const donePromise = trackTaskRun(record, started.runId)

          if (!wait) {
            return {
              ok: true,
              taskId: taskSession.id,
              sessionId: taskSession.id,
              spaceId: targetSpaceId,
              runId: started.runId,
              partnerId: target.id,
              partnerName: target.name,
              partnerAvatar: target.avatar,
              engineId,
              workspacePath,
              title,
              status: 'running' as const,
              startedAt: ts,
            }
          }

          const finalRec = await donePromise
          return {
            ok: finalRec.status === 'done',
            taskId: finalRec.taskId,
            sessionId: finalRec.sessionId,
            spaceId: finalRec.spaceId,
            runId: finalRec.runId,
            partnerId: finalRec.partnerId,
            partnerName: finalRec.partnerName,
            partnerAvatar: finalRec.partnerAvatar,
            engineId: finalRec.engineId,
            workspacePath: finalRec.workspacePath,
            title: finalRec.title,
            status: finalRec.status,
            startedAt: finalRec.startedAt,
            updatedAt: finalRec.updatedAt,
            report: finalRec.report,
            summary: finalRec.summary,
            ...(finalRec.error ? {error: finalRec.error} : {}),
          }
        } catch (e: any) {
          const errMsg = e?.message || String(e)
          const ts = now()
          const failedRec: PartnerTaskRecord = {
            taskId: taskSession.id,
            runId: '',
            sessionId: taskSession.id,
            spaceId: targetSpaceId,
            partnerId: target.id,
            partnerName: target.name,
            partnerAvatar: target.avatar,
            engineId: target.engineId || 'hearth-native',
            workspacePath,
            title,
            instruction: item.instruction,
            status: 'error',
            summary: truncate(errMsg, 180),
            report: '',
            error: errMsg,
            startedAt: ts,
            updatedAt: ts,
            parentSpaceId: origin.spaceId,
            parentSessionId: origin.sessionId || '',
            deliverToInbox,
          }
          taskRegistry.set(failedRec.taskId, failedRec)
          ctx.rpc.notify('partner/task-updated', {...failedRec})
          if (deliverToInbox && inboxSvc?.post) {
            await inboxSvc.post({
              dedupeKey: inboxKey,
              channel: 'item',
              status: 'todo',
              kind: 'task_delivery',
              title: `${target.name} · ${title}（异常）`,
              summary: truncate(errMsg, 180),
              partnerId: target.id,
              spaceId: targetSpaceId,
              sessionId: taskSession.id,
              unread: true,
            }).catch(() => {})
          }
          await emitTaskReceiptOnce(failedRec)
          return {
            ok: false,
            taskId: taskSession.id,
            sessionId: taskSession.id,
            spaceId: targetSpaceId,
            partnerId: target.id,
            partnerName: target.name,
            partnerAvatar: target.avatar,
            engineId: target.engineId || 'hearth-native',
            workspacePath,
            title,
            status: 'error' as const,
            error: errMsg,
          }
        }
      }))
      return {dispatched: results.length, async: !wait, results}
    }

    const runTaskTell = async (p: {taskSessionId?: string, taskId?: string, instruction?: string, wait?: boolean}) => {
      const taskSessionId = String(p?.taskSessionId || p?.taskId || '').trim()
      const instruction = String(p?.instruction || '').trim()
      if (!taskSessionId) fail('E_INVALID', '缺少参数 taskSessionId')
      if (!instruction) fail('E_INVALID', '缺少参数 instruction')

      const list = await ensureRegistry()
      const existing = await loadTaskRecordById(taskSessionId, list)
      if (!existing) fail('E_NOT_FOUND', `找不到对应后台工单：${taskSessionId}`)

      const active = ctx.agent.active().find(r => r.sessionId === taskSessionId)
      const curRunId = active?.runId || (existing!.status === 'running' ? existing!.runId : '')
      if (curRunId) {
        supersededRuns.add(curRunId)
        ctx.agent.cancel(curRunId)
        await ctx.agent.wait(curRunId).catch(() => {})
      }

      const partner = list.find(x => x.id === existing!.partnerId)
      const loaded = await ctx.sessions.read(existing!.spaceId, taskSessionId)
      const meta = ctx.sessions.resolveMeta(loaded)
      const engineId = meta.engineId || partner?.engineId || existing!.engineId || 'hearth-native'
      const workspacePath = await resolveTaskWorkspacePath(taskSessionId, meta, partner?.defaultWorkspace)

      const started = await ctx.agent.start({
        spaceId: existing!.spaceId,
        sessionId: taskSessionId,
        text: instruction,
        engineId,
        ...(partner?.route ? {route: partner.route} : {}),
      })
      const ts = now()
      const nextRec: PartnerTaskRecord = {
        ...existing!,
        runId: started.runId,
        engineId: started.engineId || engineId,
        workspacePath,
        instruction,
        status: 'running',
        summary: truncate(instruction.replace(/\s+/g, ' ').trim(), 120),
        error: undefined,
        updatedAt: ts,
      }
      const inboxSvc = ctx.get('inbox' as any, true) as any
      if (nextRec.deliverToInbox !== false && inboxSvc?.post) {
        await inboxSvc.post({
          dedupeKey: `task_run:${taskSessionId}`,
          channel: 'item',
          status: 'active',
          kind: 'task_delivery',
          title: `${nextRec.partnerName} · ${nextRec.title}`,
          summary: `追加指令执行中：${truncate(instruction, 120)}`,
          partnerId: nextRec.partnerId,
          spaceId: nextRec.spaceId,
          sessionId: taskSessionId,
          unread: false,
        }).catch(() => {})
      }

      const donePromise = trackTaskRun(nextRec, started.runId)
      if (p?.wait === true) {
        const finalRec = await donePromise
        return {ok: finalRec.status === 'done', async: false, ...finalRec}
      }
      return {ok: true, async: true, ...nextRec}
    }

    const runTaskCancel = async (p: {taskSessionId?: string, taskId?: string, runId?: string}) => {
      const reqTaskId = String(p?.taskSessionId || p?.taskId || '').trim()
      const reqRunId = String(p?.runId || '').trim()
      if (!reqTaskId && !reqRunId) fail('E_INVALID', '请提供 taskSessionId、taskId 或 runId')

      const list = await ensureRegistry()
      let target: PartnerTaskRecord | null = reqTaskId ? await loadTaskRecordById(reqTaskId, list) : null
      if (!target && reqRunId) {
        for (const rec of taskRegistry.values()) {
          if (rec.runId === reqRunId) { target = rec; break }
        }
        if (!target) {
          const activeByRun = ctx.agent.active().find(r => r.runId === reqRunId)
          if (activeByRun) target = await loadTaskRecordById(activeByRun.sessionId, list)
        }
      }

      const active = ctx.agent.active().find(r =>
        (target && r.sessionId === target.sessionId) ||
        (reqTaskId && r.sessionId === reqTaskId) ||
        (reqRunId && r.runId === reqRunId),
      )
      const cancelRunId = active?.runId || reqRunId || target?.runId || ''
      const cancelled = cancelRunId ? ctx.agent.cancel(cancelRunId) : false

      if (!target) {
        if (!cancelled) fail('E_NOT_FOUND', '找不到可终止的后台工单或运行任务')
        return {ok: true, cancelled: true, runId: cancelRunId, task: null}
      }

      const updated: PartnerTaskRecord = {
        ...target,
        runId: cancelRunId || target.runId,
        status: 'cancelled',
        summary: '任务已手动取消',
        updatedAt: now(),
      }
      taskRegistry.set(updated.taskId, updated)
      ctx.rpc.notify('partner/task-updated', {...updated})

      const inboxSvc = ctx.get('inbox' as any, true) as any
      if (updated.deliverToInbox !== false && inboxSvc?.post) {
        await inboxSvc.post({
          dedupeKey: `task_run:${updated.taskId}`,
          channel: 'item',
          status: 'todo',
          kind: 'task_delivery',
          title: `${updated.partnerName} · ${updated.title}（已取消）`,
          summary: updated.summary,
          partnerId: updated.partnerId,
          spaceId: updated.spaceId,
          sessionId: updated.sessionId,
          unread: true,
        }).catch(() => {})
      }
      await emitTaskReceiptOnce(updated)
      return {ok: true, cancelled: true, runId: updated.runId, task: updated}
    }

    const runTaskList = async (p?: {status?: string, limit?: number}) => {
      const list = await ensureRegistry()
      const activeRuns = ctx.agent.active()
      const activeBySession = new Map(activeRuns.map(r => [r.sessionId, r]))
      const byTaskId = new Map<string, PartnerTaskRecord>()

      for (const [id, rec] of taskRegistry.entries()) {
        const active = activeBySession.get(id)
        byTaskId.set(id, active ? {...rec, status: 'running', runId: active.runId} : {...rec})
      }

      for (const partner of list) {
        const spaceId = `partner:${partner.id}`
        const taskSessions = await ctx.sessions.list(spaceId, {kind: 'task_run', includeTaskRuns: true}).catch(() => [] as any[])
        for (const s of taskSessions) {
          if (byTaskId.has(s.id)) continue
          const rec = await loadTaskRecordById(s.id, list).catch(() => null)
          if (rec) byTaskId.set(s.id, rec)
        }
      }

      const rawStatus = typeof p?.status === 'string' ? p.status.trim().toLowerCase() : ''
      const all = [...byTaskId.values()]
      const runningCount = all.filter(x => x.status === 'running').length
      const filtered = (rawStatus && rawStatus !== 'all')
        ? all.filter(x => x.status === rawStatus)
        : all
      filtered.sort((a, b) => {
        const ar = a.status === 'running' ? 1 : 0
        const br = b.status === 'running' ? 1 : 0
        if (ar !== br) return br - ar
        return (b.updatedAt || b.startedAt) - (a.updatedAt || a.startedAt)
      })
      const limit = Math.min(100, Math.max(1, Number(p?.limit) || 30))
      return {
        total: filtered.length,
        runningCount,
        tasks: filtered.slice(0, limit),
      }
    }

    m('partner.dispatch', async p => {
      const assignments = Array.isArray(p?.assignments)
        ? p.assignments
        : (p?.partnerId && p?.instruction ? [{partnerId: p.partnerId, title: p.title, instruction: p.instruction, deliverToInbox: p.deliverToInbox}] : [])
      return dispatchAssignments(assignments, {
        spaceId: String(p?.spaceId || 'partner:noe'),
        sessionId: typeof p?.sessionId === 'string' ? p.sessionId : null,
        dispatchedBy: typeof p?.dispatchedBy === 'string' ? p.dispatchedBy : 'noe',
        ...(p?.policy === 'suggest' || p?.policy === 'draft' || p?.policy === 'managed' ? {policy: p.policy} : {}),
      }, {wait: p?.wait === true})
    }, '由主协调者向专职伙伴非阻塞派发独立后台工单会话（默认立即返回运行句柄并异步回执）')

    m('partner.taskTell', p => runTaskTell(p || {}), '向已有后台工单会话追加指令续跑一轮（若运行中则先终止旧轮次再复用上下文续跑）')
    m('partner.taskCancel', p => runTaskCancel(p || {}), '终止指定后台工单的运行并标记为已取消')
    m('partner.taskList', p => runTaskList(p || {}), '列出当前活跃及近期完成的后台工单（运行中置顶，其余按更新时间降序）')

    ctx.tools.register({
      name: 'partner.dispatch',
      plugin: 'plugin-partners',
      risk: 'read',
      available: t => isCoordinatorSpaceSync(t.spaceId),
      description: '仅限主协调者 Susie 调用：将复合任务拆解并并发派发给常驻专职伙伴（如 qinghe 情报与调研、yanqiu 逻辑审校、yunzhi 多形态创作与分发）在独立后台会话中异步执行。默认 0 阻塞立即返回工单句柄（taskId / status: running），完成后自动投递右侧收件箱并向本会话回传任务回执。可用 partner_tasks / partner_tell / partner_cancel 跟进、追问或终止工单。',
      parameters: {
        type: 'object',
        required: ['assignments'],
        properties: {
          assignments: {
            type: 'array',
            maxItems: 4,
            items: {
              type: 'object',
              required: ['partnerId', 'instruction'],
              properties: {
                partnerId: {type: 'string', description: '目标常驻伙伴 ID（如 qinghe / yanqiu / yunzhi）'},
                title: {type: 'string', description: '简短任务标题'},
                instruction: {type: 'string', description: '清晰具体的执行指令与交付标准'},
                deliverToInbox: {type: 'boolean', description: '完成后是否保留在右侧收件箱待验收（默认 true）'},
              },
            },
          },
          wait: {type: 'boolean', description: '是否同步阻塞等待结果（默认 false，推荐保持异步非阻塞）'},
        },
      },
      async run(args, t) {
        const {callerId} = await requireCoordinatorCaller(t.spaceId, 'partner_dispatch')
        return dispatchAssignments(args.assignments || [], {
          spaceId: t.spaceId,
          sessionId: t.sessionId,
          dispatchedBy: callerId,
          policy: t.policy,
        }, {wait: args.wait === true})
      },
      summarize: a => {
        const arr = Array.isArray(a?.assignments) ? a.assignments : []
        return `异步派单给 ${arr.map((x: any) => x?.partnerId).filter(Boolean).join('、') || '专职伙伴'}`
      },
    })

    ctx.tools.register({
      name: 'partner.tell',
      plugin: 'plugin-partners',
      risk: 'read',
      available: t => isCoordinatorSpaceSync(t.spaceId),
      description: '仅限主协调者 Susie 调用：向某个已派发的后台工单（taskSessionId / taskId）追加补充指令或纠偏，原会话自动复用上下文与外部引擎会话句柄续跑一轮（若仍在运行会先平滑中止再续跑）。',
      parameters: {
        type: 'object',
        required: ['instruction'],
        properties: {
          taskSessionId: {type: 'string', description: '目标工单的会话 ID（即派单返回的 taskId / sessionId）'},
          taskId: {type: 'string', description: 'taskSessionId 的别名'},
          instruction: {type: 'string', description: '要发送给该后台工单的补充指令或纠偏要求'},
          wait: {type: 'boolean', description: '是否同步等待该轮完成（默认 false，异步返回）'},
        },
      },
      async run(args, t) {
        await requireCoordinatorCaller(t.spaceId, 'partner_tell')
        return runTaskTell({
          taskSessionId: args.taskSessionId,
          taskId: args.taskId,
          instruction: args.instruction,
          wait: args.wait === true,
        })
      },
      summarize: a => `向后台工单 ${a?.taskSessionId || a?.taskId || ''} 追加指令`,
    })

    ctx.tools.register({
      name: 'partner.cancel',
      plugin: 'plugin-partners',
      risk: 'read',
      available: t => isCoordinatorSpaceSync(t.spaceId),
      description: '仅限主协调者 Susie 调用：立即终止某个正在后台执行的伙伴工单，并标记为已取消。',
      parameters: {
        type: 'object',
        properties: {
          taskSessionId: {type: 'string', description: '要终止的后台工单会话 ID'},
          taskId: {type: 'string', description: 'taskSessionId 的别名'},
          runId: {type: 'string', description: '可选，正在运行的 runId'},
        },
      },
      async run(args, t) {
        await requireCoordinatorCaller(t.spaceId, 'partner_cancel')
        return runTaskCancel({
          taskSessionId: args.taskSessionId,
          taskId: args.taskId,
          runId: args.runId,
        })
      },
      summarize: a => `终止后台工单 ${a?.taskSessionId || a?.taskId || a?.runId || ''}`,
    })

    ctx.tools.register({
      name: 'partner.tasks',
      plugin: 'plugin-partners',
      risk: 'read',
      available: t => isCoordinatorSpaceSync(t.spaceId),
      description: '仅限主协调者 Susie 调用：列出当前正在运行与近期完成的全部后台工单（含工单 ID、执行伙伴、引擎、状态与摘要），便于跟进或续跑。',
      parameters: {
        type: 'object',
        properties: {
          status: {type: 'string', enum: ['all', 'running', 'done', 'error', 'cancelled'], description: '按状态筛选（默认 all）'},
          limit: {type: 'integer', minimum: 1, maximum: 100, description: '最多返回条数（默认 30）'},
        },
      },
      async run(args, t) {
        await requireCoordinatorCaller(t.spaceId, 'partner_tasks')
        return runTaskList({status: args.status, limit: args.limit})
      },
      summarize: (_a, r) => r ? `查看后台工单列表（运行中 ${r.runningCount} / 共 ${r.total}）` : '查看后台工单列表',
    })

    // ---- Panorama Overview (会话全景 / 助手全景) ----
    m('panorama.overview', async p => {
      const includeArchived = p?.includeArchived === true
      const list = await ensureRegistry()
      const activeRuns = ctx.agent.active()
      const activeBySession = new Map(activeRuns.map(r => [r.sessionId, r]))
      const pendingInts = ctx.host.pendingInteractions()
      const waitingBySession = new Set(pendingInts.map((x: any) => x.sessionId).filter(Boolean))

      const allSessions: any[] = []
      const partnerStats: any[] = []
      let totalTurns = 0
      let totalTokens = 0
      let waitingCount = 0
      let runningCount = 0
      let completedCount = 0
      let activeTaskRuns = 0

      for (const partner of list) {
        const spaceId = `partner:${partner.id}`
        const live = await ctx.sessions.list(spaceId, {all: true, includeTaskRuns: true}).catch(() => [] as any[])
        const archived = includeArchived ? await ctx.sessions.listArchived(spaceId).catch(() => [] as any[]) : []
        const combined = [
          ...live.map(s => ({...s, archived: false})),
          ...archived.map(s => ({...s, archived: true})),
        ]
        let pRunning = 0
        let pWaiting = 0
        let pActiveTaskTitle = ''
        for (const s of combined) {
          const isRunning = activeBySession.has(s.id)
          const isWaiting = waitingBySession.has(s.id)
          const status = isWaiting ? 'waiting' : isRunning ? 'running' : 'done'
          if (status === 'waiting') { waitingCount++; pWaiting++ }
          else if (status === 'running') {
            runningCount++
            pRunning++
            if (s.kind === 'task_run') activeTaskRuns++
            if (!pActiveTaskTitle) pActiveTaskTitle = s.title
          } else {
            completedCount++
          }
          totalTurns += Number(s.turns || 0)
          totalTokens += Number(s.usage?.totalTokens || 0)
          allSessions.push({
            id: s.id,
            spaceId,
            partnerId: partner.id,
            partnerName: partner.name,
            partnerAvatar: partner.avatar,
            partnerRole: partner.role,
            isCoordinator: Boolean(partner.isCoordinator),
            kind: s.kind || 'exploration',
            title: s.title || '新对话',
            status,
            engineId: s.engineId || partner.engineId || 'hearth-native',
            model: s.lastModel || partner.route?.model || '',
            turns: s.turns || 0,
            totalTokens: s.usage?.totalTokens || 0,
            createdAt: s.createdAt || 0,
            updatedAt: s.updatedAt || s.createdAt || 0,
            dispatchedBy: s.taskMeta?.dispatchedBy || null,
            archived: Boolean(s.archived),
          })
        }
        partnerStats.push({
          id: partner.id,
          name: partner.name,
          role: partner.role,
          avatar: partner.avatar,
          isCoordinator: Boolean(partner.isCoordinator),
          rolePolicy: partner.rolePolicy || 'general',
          engineId: partner.engineId || 'hearth-native',
          model: partner.route?.model || '',
          provider: partner.route?.provider || '',
          sessionCount: live.length,
          runningCount: pRunning,
          waitingCount: pWaiting,
          activeTaskTitle: pActiveTaskTitle,
        })
      }

      allSessions.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
      return {
        metrics: {
          totalSessions: allSessions.length,
          waitingCount,
          runningCount,
          completedCount,
          totalTurns,
          totalTokens,
          activeTaskRuns,
        },
        sessions: allSessions,
        partners: partnerStats,
      }
    }, '聚合全空间会话全景与助手团队运行态指标')

    // Partner-space creation handoff & coordinator roster prompt
    ctx.prompt.section({
      id: 'partner-creation-handoff',
      order: 45,
      plugin: 'plugin-partners',
      render: async (rc: RunContext) => {
        if (!rc.spaceId.startsWith('partner:')) return undefined
        const pid = rc.spaceId.slice(8)
        const list = await ensureRegistry().catch(() => [])
        const me = list.find(x => x.id === pid)
        const lines = [
          '【对话 → 专注创作工作台立项原则】',
          '- 日常探讨、构思大纲、检索语料或头脑风暴时，直接在对话中简洁回应。',
          '- 一旦作者明确要求「正式起草 / 开始写这篇文章 / 帮我立项建稿 / 写一篇完整初稿或脚本」时，严禁在聊天框里直接倾倒两三千字完整成文；请立即调用 `work_create`（会自动进入右侧「收件箱 -> 事项」并支持点击推开专注创作工作台），在聊天中只回复简短大纲摘要。',
        ]
        if (me?.isCoordinator) {
          const allowedSet = Array.isArray(me.dispatchTargets) ? new Set(me.dispatchTargets) : null
          const team = list.filter(x => x.id !== me.id && (!allowedSet || allowedSet.has(x.id)))
          if (team.length) {
            lines.push(
              '',
              '【幕僚长星型调度编制】',
              '你是团队的协调者，成员之间不私下传话。当作者的一句话包含多项独立工作或需要专业分工时，可调用 `partner_dispatch` 非阻塞异步派单给以下常驻伙伴（立即返回工单句柄，不必干等），并用 `partner_tasks` / `partner_tell` / `partner_cancel` 跟进、追问或终止工单：',
              ...team.map(t => `- \`${t.id}\`（${t.name} · ${t.role} · 引擎 ${t.engineId || 'hearth-native'}）`),
            )
          }
        }
        return lines.join('\n')
      },
    })
  },
}
