import {Context, Service} from 'cordis'
import {cp, mkdir, readFile, readdir, rm, stat} from 'node:fs/promises'
import {homedir} from 'node:os'
import {basename, dirname, join, resolve} from 'node:path'
import {fail} from '../core/errors.ts'
import {atomicWrite, exists, KeyedMutex} from '../core/util.ts'
import {splitFrontMatter} from '../domain/markdown.ts'

declare module 'cordis' {
  interface Context {
    memory: Memory
    skills: Skills
  }
}

const CONVENTION = 'AGENTS.md'
const LEGACY_CONVENTION = 'NOEFLARE.md'

/**
 * Visible, editable memory only: a global writing profile and each workspace's
 * AGENTS.md (with seamless read fallback for legacy NOEFLARE.md).
 */
export class Memory extends Service {
  static inject = ['spaces', 'works', 'catalog']
  private profileFile: string
  private lock = new KeyedMutex()

  constructor(ctx: Context, config: {dataDir: string}) {
    super(ctx, 'memory')
    this.profileFile = join(config.dataDir, 'memory', 'profile.md')
  }

  async profile() { return readFile(this.profileFile, 'utf8').catch(() => '') }

  async setProfile(text: string) {
    if (typeof text !== 'string' || text.length > 20000) fail('E_INVALID', '写作档案内容无效或过长')
    await this.lock.run('profile', () => atomicWrite(this.profileFile, text))
    return true
  }

  async convention(spaceId: string) {
    const root = await this.ctx.spaces.root(spaceId)
    const primary = join(root, CONVENTION)
    if (await exists(primary)) return readFile(primary, 'utf8')
    const legacy = join(root, LEGACY_CONVENTION)
    if (await exists(legacy)) return readFile(legacy, 'utf8')
    return ''
  }

  async read(scope: 'profile' | 'space', spaceId?: string) {
    if (scope === 'profile') return this.profile()
    if (!spaceId) fail('E_INVALID', '缺少 spaceId')
    return this.convention(spaceId!)
  }

  async setConvention(spaceId: string, text: string) {
    if (typeof text !== 'string' || text.length > 30000) fail('E_INVALID', '工作区约定内容无效或过长')
    const root = await this.ctx.spaces.root(spaceId)
    const primary = join(root, CONVENTION)
    await this.lock.run('conv:' + spaceId, () => atomicWrite(primary, text))
    await this.ctx.catalog.sync(spaceId, true).catch(() => {})
    return true
  }

  async replace(scope: 'profile' | 'space', spaceId: string, text: string) {
    if (scope === 'profile') return this.setProfile(text)
    return this.setConvention(spaceId, text)
  }

  async append(scope: 'profile' | 'space', spaceId: string, text: string) {
    const line = text.split('\n').map(l => l.trim()).filter(Boolean).map(l => (/^[-*]\s/.test(l) ? l : '- ' + l)).join('\n')
    if (scope === 'profile') {
      return this.lock.run('profile', async () => {
        const cur = await this.profile()
        const base = cur.trim() ? cur.replace(/\s*$/, '\n') : '# 写作档案\n\n'
        await atomicWrite(this.profileFile, base + line + '\n')
      })
    }
    const cur = await this.convention(spaceId)
    const base = cur.trim() ? cur.replace(/\s*$/, '\n') : `# ${CONVENTION}\n\n`
    await this.setConvention(spaceId, base + line + '\n')
  }
}

export type SkillSource = 'builtin' | 'shared' | 'global' | 'space'

export interface SkillInfo {
  name: string
  slug: string
  description: string
  whenToUse?: string
  source: SkillSource
  dir: string
  filePath: string
  enabled: boolean
  modelInvocable: boolean
  userInvocable: boolean
  hasOverride: boolean
}

function parseBool(v: string | undefined, fallback: boolean): boolean {
  if (v === undefined || v === '') return fallback
  const low = v.trim().toLowerCase()
  if (['false', 'no', 'off', '0'].includes(low)) return false
  if (['true', 'yes', 'on', '1'].includes(low)) return true
  return fallback
}

function safeSlug(name: string): string {
  const cleaned = String(name || '')
    .trim()
    .replace(/[\/\\:*?"<>|\0]+/g, '-')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 64)
  if (!cleaned || cleaned === '.' || cleaned === '..') fail('E_INVALID', '技能名称无效')
  return cleaned
}

function serializeSkillMd(input: {
  name: string
  description: string
  whenToUse?: string
  body: string
  disableModelInvocation?: boolean
  userInvocable?: boolean
}) {
  const fm: string[] = [
    `name: ${input.name.trim().replace(/\r?\n/g, ' ')}`,
    `description: ${input.description.trim().replace(/\r?\n/g, ' ')}`,
  ]
  if (input.whenToUse?.trim()) fm.push(`whenToUse: ${input.whenToUse.trim().replace(/\r?\n/g, ' ')}`)
  if (input.disableModelInvocation) fm.push('disable-model-invocation: true')
  if (input.userInvocable === false) fm.push('user-invocable: false')
  return `---\n${fm.join('\n')}\n---\n\n${String(input.body || '').trim()}\n`
}

/**
 * Open SKILL.md registry aligned with DeepSeek Harness & Cindy:
 * Precedence (lowest -> highest): builtin < shared (~/.agents/skills) < global < space.
 * Supports both `<dir>/<name>/SKILL.md` and flat `<dir>/<name>.md`.
 */
export class Skills extends Service {
  static inject = ['spaces', 'settings']
  private builtinDir: string
  private globalDir: string
  private sharedDir: string

  constructor(ctx: Context, config: {builtinDir: string, dataDir: string}) {
    super(ctx, 'skills')
    this.builtinDir = config.builtinDir
    this.globalDir = join(config.dataDir, 'skills')
    this.sharedDir = join(homedir(), '.agents', 'skills')
  }

  private async scan(dir: string, source: SkillSource): Promise<Omit<SkillInfo, 'enabled' | 'hasOverride'>[]> {
    const out: Omit<SkillInfo, 'enabled' | 'hasOverride'>[] = []
    const entries = await readdir(dir).catch(() => [] as string[])
    for (const entry of entries) {
      if (entry.startsWith('.') || entry.startsWith('_')) continue
      const full = join(dir, entry)
      const st = await stat(full).catch(() => null)
      if (!st) continue
      let filePath = ''
      let skillDir = full
      let fallbackName = entry
      if (st.isDirectory()) {
        filePath = join(full, 'SKILL.md')
        if (!(await exists(filePath))) continue
      } else if (st.isFile() && /\.md$/i.test(entry) && !/^README/i.test(entry)) {
        filePath = full
        skillDir = dirname(full)
        fallbackName = entry.replace(/\.md$/i, '')
      } else {
        continue
      }
      const text = await readFile(filePath, 'utf8').catch(() => null)
      if (!text) continue
      const {front} = splitFrontMatter(text)
      const name = (front?.get('name') || fallbackName).trim()
      const description = (front?.get('description') || '').trim()
      const whenToUse = (front?.get('whenToUse') || '').trim() || undefined
      const modelInvocable = !parseBool(front?.get('disable-model-invocation'), false)
      const userInvocable = parseBool(front?.get('user-invocable'), true)
      out.push({
        name,
        slug: fallbackName,
        description,
        whenToUse,
        source,
        dir: skillDir,
        filePath,
        modelInvocable,
        userInvocable,
      })
    }
    return out
  }

  async list(spaceId?: string): Promise<SkillInfo[]> {
    const settings = await this.ctx.settings.get()
    const disabled = new Set(settings.disabledSkills || [])
    const includeShared = settings.includeSharedSkills !== false

    const builtin = await this.scan(this.builtinDir, 'builtin')
    const builtinNames = new Set(builtin.map(s => s.name))
    const shared = includeShared ? await this.scan(this.sharedDir, 'shared') : []
    const global = await this.scan(this.globalDir, 'global')
    const spaceLayers: Omit<SkillInfo, 'enabled' | 'hasOverride'>[] = []
    if (spaceId) {
      const privDir = await this.ctx.spaces.privateDir(spaceId).catch(() => '')
      const rootDir = await this.ctx.spaces.root(spaceId).catch(() => '')
      if (rootDir) spaceLayers.push(...(await this.scan(join(rootDir, '.agents', 'skills'), 'space')))
      if (privDir) spaceLayers.push(...(await this.scan(join(privDir, 'skills'), 'space')))
    }

    const byName = new Map<string, SkillInfo>()
    for (const layer of [builtin, shared, global, spaceLayers]) {
      for (const s of layer) {
        const hasOverride = s.source !== 'builtin' && builtinNames.has(s.name)
        byName.set(s.name, {
          ...s,
          enabled: !disabled.has(s.name),
          hasOverride,
        })
      }
    }
    return [...byName.values()].sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'))
  }

  async load(name: string, spaceId?: string, opts: {allowDisabled?: boolean} = {}) {
    const hit = (await this.list(spaceId)).find(s => s.name === name || s.slug === name)
    if (!hit) fail('E_NOT_FOUND', '没有这个技能：' + name)
    if (!opts.allowDisabled && !hit!.enabled) fail('E_DENIED', `技能「${hit!.name}」已在设置中停用`)
    const text = await readFile(hit!.filePath, 'utf8')
    const {front, body} = splitFrontMatter(text)
    return {
      name: hit!.name,
      slug: hit!.slug,
      description: hit!.description,
      whenToUse: hit!.whenToUse,
      source: hit!.source,
      enabled: hit!.enabled,
      hasOverride: hit!.hasOverride,
      modelInvocable: hit!.modelInvocable,
      userInvocable: hit!.userInvocable,
      filePath: hit!.filePath,
      raw: text,
      front: front ? {lines: front.lines} : {},
      body: body.trim(),
    }
  }

  private async targetBase(scope: 'global' | 'space', spaceId?: string) {
    if (scope === 'space') {
      if (!spaceId) fail('E_INVALID', '缺少 spaceId')
      return join(await this.ctx.spaces.privateDir(spaceId!), 'skills')
    }
    return this.globalDir
  }

  async save(input: {
    scope?: 'global' | 'space'
    spaceId?: string
    name: string
    description: string
    whenToUse?: string
    body: string
    disableModelInvocation?: boolean
    userInvocable?: boolean
  }) {
    const name = String(input.name || '').trim()
    const description = String(input.description || '').trim()
    if (!name) fail('E_INVALID', '请填写技能名称')
    if (!description) fail('E_INVALID', '请填写触发说明（description）')
    const scope = input.scope === 'space' ? 'space' : 'global'
    const base = await this.targetBase(scope, input.spaceId)
    const slug = safeSlug(name)
    const dir = join(base, slug)
    const filePath = join(dir, 'SKILL.md')
    await mkdir(dir, {recursive: true})
    await atomicWrite(filePath, serializeSkillMd({
      name,
      description,
      whenToUse: input.whenToUse,
      body: input.body,
      disableModelInvocation: input.disableModelInvocation,
      userInvocable: input.userInvocable,
    }))
    return this.load(name, input.spaceId, {allowDisabled: true})
  }

  async remove(name: string, scope: 'global' | 'space' = 'global', spaceId?: string) {
    const hit = (await this.list(spaceId)).find(s => (s.name === name || s.slug === name) && s.source === scope)
    if (!hit) {
      // Fallback: check builtin/shared cannot be deleted directly
      const anyHit = (await this.list(spaceId)).find(s => s.name === name || s.slug === name)
      if (anyHit?.source === 'builtin') fail('E_DENIED', '内置技能不能删除，你可以停用它')
      if (anyHit?.source === 'shared') fail('E_DENIED', '本机共享技能由 ~/.agents/skills 管理，请在设置中停用或在原目录移除')
      fail('E_NOT_FOUND', '未找到可删除的自定义技能：' + name)
    }
    const base = await this.targetBase(scope, spaceId)
    if (basename(hit!.filePath).toLowerCase() === 'skill.md' && dirname(hit!.dir) === resolve(base)) {
      await rm(hit!.dir, {recursive: true, force: true})
    } else if (dirname(hit!.filePath) === resolve(base)) {
      await rm(hit!.filePath, {force: true})
    } else {
      await rm(hit!.dir, {recursive: true, force: true})
    }
    return {ok: true, name: hit!.name, source: scope}
  }

  async importFromPath(srcPath: string, scope: 'global' | 'space' = 'global', spaceId?: string) {
    if (!srcPath || typeof srcPath !== 'string') fail('E_INVALID', '请选择有效的技能文件或文件夹')
    const abs = resolve(srcPath.replace(/^~(?=[\\/]|$)/, homedir()))
    const st = await stat(abs).catch(() => null)
    if (!st) fail('E_NOT_FOUND', '找不到所选路径：' + abs)
    const base = await this.targetBase(scope, spaceId)
    await mkdir(base, {recursive: true})

    if (st!.isDirectory()) {
      const skillFile = join(abs, 'SKILL.md')
      if (!(await exists(skillFile))) fail('E_INVALID', '该文件夹缺少 SKILL.md 文件')
      const raw = await readFile(skillFile, 'utf8')
      const {front} = splitFrontMatter(raw)
      const name = (front?.get('name') || basename(abs)).trim()
      const slug = safeSlug(name)
      const dest = join(base, slug)
      await rm(dest, {recursive: true, force: true})
      await cp(abs, dest, {recursive: true})
      return this.load(name, spaceId, {allowDisabled: true})
    }

    if (st!.isFile() && /\.md$/i.test(abs)) {
      const raw = await readFile(abs, 'utf8')
      const {front, body} = splitFrontMatter(raw)
      const fallback = basename(abs).replace(/\.md$/i, '')
      const name = (front?.get('name') || (fallback === 'SKILL' ? basename(dirname(abs)) : fallback)).trim()
      const description = (front?.get('description') || '本地导入的自定义技能').trim()
      return this.save({
        scope, spaceId, name, description,
        whenToUse: front?.get('whenToUse'),
        body: body.trim() || raw.trim(),
        disableModelInvocation: parseBool(front?.get('disable-model-invocation'), false),
        userInvocable: parseBool(front?.get('user-invocable'), true),
      })
    }

    fail('E_INVALID', '仅支持导入 SKILL.md、.md 文件或包含 SKILL.md 的文件夹')
  }
}
