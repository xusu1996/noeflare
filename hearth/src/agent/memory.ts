import {Context, Service} from 'cordis'
import {readFile, readdir} from 'node:fs/promises'
import {join} from 'node:path'
import {fail} from '../core/errors.ts'
import {atomicWrite, exists, KeyedMutex} from '../core/util.ts'
import {splitFrontMatter} from '../domain/markdown.ts'

declare module 'cordis' {
  interface Context {
    memory: Memory
    skills: Skills
  }
}

const CONVENTION = 'NOEFLARE.md'

/**
 * Visible, editable memory only: a global writing profile and each space's
 * NOEFLARE.md. Noe can propose additions; nothing is learned silently.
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
    const path = join(root, CONVENTION)
    return (await exists(path)) ? readFile(path, 'utf8') : ''
  }

  async read(scope: 'profile' | 'space', spaceId?: string) {
    if (scope === 'profile') return this.profile()
    if (!spaceId) fail('E_INVALID', '缺少 spaceId')
    return this.convention(spaceId!)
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
    const root = await this.ctx.spaces.root(spaceId)
    if (!(await exists(join(root, CONVENTION)))) {
      await this.ctx.works.create(spaceId, {title: 'NOEFLARE', kind: 'note', body: `# NOEFLARE.md\n\n${line}`})
      return
    }
    await this.ctx.catalog.sync(spaceId, true)
    const row = (await this.ctx.catalog.list(spaceId, {})).items.find(r => r.rel === CONVENTION)
    if (!row) fail('E_NOT_FOUND', '找不到 NOEFLARE.md')
    const doc = await this.ctx.works.read(spaceId, row!.id)
    await this.ctx.works.write(spaceId, doc.id, {body: doc.body.replace(/\s*$/, '\n') + line + '\n'}, {expectVersion: doc.version, reason: 'memory'})
  }
}

export interface SkillInfo { name: string, description: string, source: 'builtin' | 'global' | 'space', dir: string }

/**
 * Skills use the open SKILL.md convention: a folder with front matter
 * (`name`, `description`) and instructions. Nearest source wins: space > global > builtin.
 */
export class Skills extends Service {
  static inject = ['spaces']
  private builtinDir: string
  private globalDir: string

  constructor(ctx: Context, config: {builtinDir: string, dataDir: string}) {
    super(ctx, 'skills')
    this.builtinDir = config.builtinDir
    this.globalDir = join(config.dataDir, 'skills')
  }

  private async scan(dir: string, source: SkillInfo['source']): Promise<SkillInfo[]> {
    const out: SkillInfo[] = []
    for (const name of await readdir(dir).catch(() => [] as string[])) {
      const file = join(dir, name, 'SKILL.md')
      const text = await readFile(file, 'utf8').catch(() => null)
      if (!text) continue
      const {front} = splitFrontMatter(text)
      const skillName = front?.get('name') || name
      const description = front?.get('description') || ''
      out.push({name: skillName, description, source, dir: join(dir, name)})
    }
    return out
  }

  async list(spaceId?: string) {
    const layers = [await this.scan(this.builtinDir, 'builtin'), await this.scan(this.globalDir, 'global')]
    if (spaceId) layers.push(await this.scan(join(await this.ctx.spaces.privateDir(spaceId), 'skills'), 'space'))
    const byName = new Map<string, SkillInfo>()
    for (const layer of layers) for (const s of layer) byName.set(s.name, s)
    return [...byName.values()].sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'))
  }

  async load(name: string, spaceId?: string) {
    const hit = (await this.list(spaceId)).find(s => s.name === name)
    if (!hit) fail('E_NOT_FOUND', '没有这个技能：' + name)
    const text = await readFile(join(hit!.dir, 'SKILL.md'), 'utf8')
    return {name: hit!.name, description: hit!.description, source: hit!.source, body: splitFrontMatter(text).body.trim()}
  }
}
