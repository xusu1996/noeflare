import {Context, Service} from 'cordis'
import {join} from 'node:path'
import {fail} from '../core/errors.ts'
import {readJSON, writeJSON, KeyedMutex, shortId, now, truncate} from '../core/util.ts'

declare module 'cordis' {
  interface Context {
    automation: Automation
  }
}

export interface AutomationRoutine {
  id: string
  name: string
  spaceId: string
  scheduleMinutes: number
  prompt: string
  role: string
  autoDepositCorpus: boolean
  topic: string
  enabled: boolean
  createdAt: number
  nextRunAt: number
  lastRunAt: number
  lastStatus: 'never' | 'ok' | 'error'
  lastSummary: string
}

/**
 * Cordis Service: Background Heartbeat / Cron Automation Engine (Cindy pattern).
 * Periodically checks due routines and dispatches isolated read-only subagent runs,
 * optionally depositing distilled findings directly into the unified CorpusStore (`corpus.json`).
 */
export class Automation extends Service {
  static inject = ['agent', 'corpus', 'spaces', 'rpc']
  private file: string
  private lock = new KeyedMutex()
  private running = new Set<string>()
  private timer: NodeJS.Timeout | null = null

  constructor(ctx: Context, opts: {dataDir: string}) {
    super(ctx, 'automation')
    this.file = join(opts.dataDir, 'automations.json')
    ctx.effect(() => {
      // Lightweight 60s heartbeat check; unref() so CLI commands exit immediately.
      this.timer = setInterval(() => { void this.tick().catch(() => {}) }, 60_000)
      this.timer.unref?.()
      return () => {
        if (this.timer) { clearInterval(this.timer); this.timer = null }
      }
    }, 'automation:heartbeat')
  }

  async list(): Promise<AutomationRoutine[]> {
    const data = await readJSON<{schema: number, routines: AutomationRoutine[]}>(this.file, {schema: 1, routines: []})
    return Array.isArray(data.routines) ? data.routines : []
  }

  private async saveAll(routines: AutomationRoutine[]) {
    await writeJSON(this.file, {schema: 1, routines})
  }

  async save(input: Partial<AutomationRoutine> & {name: string, prompt: string}) {
    const name = String(input.name || '').trim().slice(0, 60)
    const prompt = String(input.prompt || '').trim().slice(0, 1000)
    if (!name || !prompt) fail('E_INVALID', '请填写任务名称与巡检指令')
    const minutes = Math.max(5, Math.min(Number(input.scheduleMinutes) || 720, 10080))
    const rawRole = String(input.role || '').trim()
    const role = (['researcher', 'fact-checker', 'script-adapter'].includes(rawRole) ? rawRole : 'researcher') as AutomationRoutine['role']

    return this.lock.run('auto', async () => {
      const routines = await this.list()
      const existing = input.id ? routines.find(r => r.id === input.id) : null
      const ts = now()
      const enabled = input.enabled !== false
      const createdAt = existing?.createdAt || ts
      const rearmed = !existing || existing.scheduleMinutes !== minutes || (!existing.enabled && enabled)
      const nextRunAt = rearmed
        ? ts + minutes * 60_000
        : (existing.nextRunAt || ((existing.lastRunAt || createdAt) + minutes * 60_000))
      const entry: AutomationRoutine = {
        id: existing?.id || shortId('auto'),
        name,
        spaceId: String(input.spaceId || existing?.spaceId || ''),
        scheduleMinutes: minutes,
        prompt,
        role,
        autoDepositCorpus: input.autoDepositCorpus !== false,
        topic: String(input.topic ?? existing?.topic ?? '').trim().slice(0, 48),
        enabled,
        createdAt,
        nextRunAt,
        lastRunAt: existing?.lastRunAt || 0,
        lastStatus: existing?.lastStatus || 'never',
        lastSummary: existing?.lastSummary || '',
      }
      const next = existing
        ? routines.map(r => (r.id === entry.id ? entry : r))
        : [entry, ...routines]
      await this.saveAll(next)
      return entry
    })
  }

  async remove(id: string) {
    return this.lock.run('auto', async () => {
      const next = (await this.list()).filter(r => r.id !== id)
      await this.saveAll(next)
      return {ok: true, routines: next}
    })
  }

  async tick() {
    const routines = await this.list()
    const ts = now()
    for (const r of routines) {
      if (!r.enabled || this.running.has(r.id)) continue
      const dueAt = r.nextRunAt || ((r.lastRunAt || r.createdAt || ts) + r.scheduleMinutes * 60_000)
      if (ts >= dueAt) {
        await this.trigger(r.id).catch(() => {})
      }
    }
  }

  async trigger(id: string) {
    const routines = await this.list()
    const routine = routines.find(r => r.id === id)
    if (!routine) fail('E_NOT_FOUND', '找不到定时任务：' + id)
    if (this.running.has(id)) fail('E_BUSY', '该定时任务正在执行中')
    this.running.add(id)
    try {
      let spaceId = routine!.spaceId
      if (!spaceId) {
        const spaces = await this.ctx.spaces.list()
        spaceId = spaces.find(s => s.available)?.id || ''
      }
      if (!spaceId) fail('E_INVALID', '没有可用的工作区用于执行定时任务')

      const res = await this.ctx.agent.runSubagent({
        spaceId,
        task: routine!.prompt,
        role: routine!.role,
        maxSteps: 5,
      })

      let depositedId: string | null = null
      if (routine!.autoDepositCorpus && res.report?.trim()) {
        // Do NOT swallow corpus deposit errors — fail the routine visibly instead of falsely reporting success.
        const added = await this.ctx.corpus.add({
          text: truncate(res.report.trim(), 1200),
          note: `定时任务「${routine!.name}」自动巡检摘要`,
          source: `定时巡检 · ${routine!.name}`,
          sourceType: 'ai',
          topic: routine!.topic || '',
        })
        if (!added?.id) fail('E_INTERNAL', '巡检摘要未能写入语料库')
        depositedId = added.id
      }

      const ranAt = now()
      const summary = truncate(res.report.replace(/\s+/g, ' ').trim(), 140) || '已完成'
      await this.lock.run('auto', async () => {
        const cur = await this.list()
        const idx = cur.findIndex(x => x.id === id)
        if (idx >= 0) {
          cur[idx] = {...cur[idx], lastRunAt: ranAt, nextRunAt: ranAt + cur[idx].scheduleMinutes * 60_000, lastStatus: 'ok', lastSummary: summary}
          await this.saveAll(cur)
        }
      })
      const evOk = {
        id,
        name: routine!.name,
        status: 'ok' as const,
        summary,
        depositedId,
        ranAt,
      }
      this.ctx.rpc.notify('automation/ran', evOk)
      this.ctx.emit('automation/ran' as any, evOk)
      return {id, status: 'ok', summary, report: res.report, depositedId}
    } catch (e: any) {
      const ranAt = now()
      const errMsg = truncate(e?.message || String(e), 140)
      await this.lock.run('auto', async () => {
        const cur = await this.list()
        const idx = cur.findIndex(x => x.id === id)
        if (idx >= 0) {
          cur[idx] = {...cur[idx], lastRunAt: ranAt, nextRunAt: ranAt + cur[idx].scheduleMinutes * 60_000, lastStatus: 'error', lastSummary: errMsg}
          await this.saveAll(cur)
        }
      })
      const evErr = {id, name: routine!.name, status: 'error' as const, summary: errMsg, ranAt}
      this.ctx.rpc.notify('automation/ran', evErr)
      this.ctx.emit('automation/ran' as any, evErr)
      throw e
    } finally {
      this.running.delete(id)
    }
  }
}

/**
 * Cordis Vertical Plugin: Background Automation / Heartbeat Routines RPCs & Agent Tool.
 */
export const automationPlugin = {
  name: 'plugin-automation',
  inject: ['rpc', 'automation', 'tools'],
  apply(ctx: Context) {
    const m = (name: string, handler: (p: any) => any, description?: string) =>
      ctx.rpc.method(name, handler, {description, plugin: 'plugin-automation'})

    m('automation.list', () => ctx.automation.list(), '列出全部后台定时巡检任务（Heartbeat）')
    m('automation.save', p => ctx.automation.save(p || {}), '创建或更新后台定时巡检任务')
    m('automation.remove', p => {
      if (!p?.id) fail('E_INVALID', '缺少任务 id')
      return ctx.automation.remove(String(p.id))
    }, '删除后台定时巡检任务')
    m('automation.trigger', p => {
      if (!p?.id) fail('E_INVALID', '缺少任务 id')
      return ctx.automation.trigger(String(p.id))
    }, '立即手动执行一次后台定时巡检任务')

    ctx.tools.register({
      name: 'automation.create',
      plugin: 'plugin-automation',
      risk: 'write',
      description: '创建一个后台定时巡检任务（Heartbeat），按设定间隔自动派出研究子智能体执行调研并将摘要沉淀入统一语料库。',
      parameters: {
        type: 'object',
        required: ['name', 'prompt'],
        properties: {
          name: {type: 'string', maxLength: 60},
          prompt: {type: 'string', maxLength: 800},
          scheduleMinutes: {type: 'integer', minimum: 5, maximum: 10080, description: '执行间隔（分钟），如 720 = 12 小时'},
          role: {type: 'string', description: '子智能体角色（默认 researcher，支持插件动态注册的角色）'},
          topic: {type: 'string', maxLength: 48},
          autoDepositCorpus: {type: 'boolean'},
        },
      },
      async run(args, t) {
        const entry = await ctx.automation.save({
          name: args.name,
          spaceId: t.spaceId,
          prompt: args.prompt,
          scheduleMinutes: args.scheduleMinutes || 720,
          role: args.role || 'researcher',
          topic: args.topic || '',
          autoDepositCorpus: args.autoDepositCorpus !== false,
          enabled: true,
        })
        return {id: entry.id, name: entry.name, scheduleMinutes: entry.scheduleMinutes}
      },
      summarize: a => `创建定时巡检「${truncate(String(a.name || ''), 24)}」`,
    })
  },
}
