import {Context} from 'cordis'
import {mkdir} from 'node:fs/promises'
import {readFileSync} from 'node:fs'
import {dirname, join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {Rpc, type Transport} from '../protocol/rpc.ts'
import {Host} from './host.ts'
import {Settings, type KernelSettings} from './settings.ts'
import {StorageSlots} from '../domain/storage-slots.ts'
import {Spaces} from '../domain/spaces.ts'
import {Catalog} from '../domain/catalog.ts'
import {Works} from '../domain/works.ts'
import {CorpusStore} from '../domain/corpus.ts'
import {MemoryStore} from '../domain/memory-stream.ts'
import {MediaLedger} from '../domain/media-ledger.ts'
import {Cite} from '../domain/cite.ts'
import {Sessions} from '../session/store.ts'
import {Llm, openaiCompatible, scriptedProvider, type Provider} from '../agent/llm.ts'
import {Tools} from '../agent/tools.ts'
import {Policy} from '../agent/policy.ts'
import {Proposals} from '../agent/proposals.ts'
import {Memory, Skills} from '../agent/memory.ts'
import {Prompt} from '../agent/prompt.ts'
import {magpieURL, flash, models, geminiModels, magpieModels, magpieFlash, setProviderContextWindow, clearProviderContextWindows} from '../agent/deepseek.ts'
import {Agent} from '../agent/loop.ts'
import {Sandbox} from './sandbox.ts'
import {FsEngine} from './fs-engine.ts'
import {ExtensionHost} from './extensions.ts'
import {McpHub, subagentMcpPlugin} from '../plugins/subagent-mcp.ts'
import {EnginesHub, enginesPlugin} from '../engines/hub.ts'
import {InboxStore} from '../domain/inbox.ts'
import {inboxPlugin} from '../plugins/inbox.ts'
import {Automation, automationPlugin} from '../plugins/automation.ts'
import {partnersPlugin} from '../plugins/partners.ts'
import {PublishService, publishPlugin} from '../plugins/publish.ts'
import {channelsAnalyticsPlugin} from '../plugins/channels-analytics.ts'
import {ImBotsService, imBotsPlugin} from '../plugins/im-bots.ts'
import {coreRuntimePlugin} from '../plugins/core-runtime.ts'
import {workspaceWorksPlugin} from '../plugins/workspace-works.ts'
import {corpusCitePlugin} from '../plugins/corpus-cite.ts'
import {memorySkillsPlugin} from '../plugins/memory-skills.ts'
import {memoryStreamPlugin} from '../plugins/memory-stream.ts'
import {researchEnvPlugin} from '../plugins/research-env.ts'

export interface KernelOptions {
  /** Kernel-owned state: spaces registry, settings, usage, mcp config, global skills, profile. */
  dataDir: string
  /** Shared host data dir holding canonical `corpus.json` (and legacy `clips.json`). */
  hostDir?: string
  /** Deprecated alias for `hostDir`. */
  legacyDir?: string
  credentials?: 'host' | 'env'
  transport?: Transport
  builtinSkillsDir?: string
  interactionTimeoutMs?: number
  defaults?: Partial<KernelSettings>
  /** Extra providers (tests, custom plugins). */
  providers?: ((ctx: Context) => Provider)[]
}

const here = dirname(fileURLToPath(import.meta.url))

export function kernelVersion() {
  for (const p of [join(here, 'package.json'), join(here, '../package.json'), join(here, '../../package.json')]) {
    try { return JSON.parse(readFileSync(p, 'utf8')).version as string } catch {}
  }
  return '0.0.0'
}

export function defaultSkillsDir() {
  for (const p of [join(here, 'skills'), join(here, '../skills'), join(here, '../../skills')]) {
    try { readFileSync(join(p, 'README.md')); return p } catch {}
  }
  return join(here, '../../skills')
}

const FIBER_STATE_NAMES: Record<number, string> = {
  0: 'pending',
  1: 'loading',
  2: 'active',
  3: 'failed',
  4: 'disposed',
  5: 'unloading',
}

export interface FiberSnapshot {
  uid: number | null
  name: string
  state: number
  stateName: string
  effects: {label: string, childCount: number}[]
  effectCount: number
}

function countEffects(nodes: any[]): number {
  let n = 0
  for (const node of nodes || []) {
    n += 1 + countEffects(node?.children || [])
  }
  return n
}

/**
 * Introspect live Cordis 4.2 plugin fibers and their reversible EffectMeta trees.
 */
export function inspectKernelFibers(ctx: Context): {
  cordisVersion: string
  totalFibers: number
  activeFibers: number
  activeEffects: number
  fibers: FiberSnapshot[]
} {
  const fibers: FiberSnapshot[] = []
  const seen = new Set<any>()
  const visit = (fiber: any) => {
    if (!fiber || seen.has(fiber)) return
    seen.add(fiber)
    let rawEffects: any[] = []
    try { rawEffects = typeof fiber.getEffects === 'function' ? fiber.getEffects() : [] } catch {}
    const st = typeof fiber.state === 'number' ? fiber.state : 2
    fibers.push({
      uid: fiber.uid ?? null,
      name: String(fiber.name || 'anonymous'),
      state: st,
      stateName: FIBER_STATE_NAMES[st] || 'unknown',
      effects: rawEffects.map(e => ({label: String(e?.label || ''), childCount: Array.isArray(e?.children) ? e.children.length : 0})),
      effectCount: countEffects(rawEffects),
    })
  }
  try { visit((ctx as any).fiber) } catch {}
  try {
    for (const runtime of (ctx as any).registry?.values?.() || []) {
      for (const f of runtime?.fibers || []) visit(f)
    }
  } catch {}
  fibers.sort((a, b) => (a.uid ?? 9999) - (b.uid ?? 9999))
  return {
    cordisVersion: '4.2.1',
    totalFibers: fibers.length,
    activeFibers: fibers.filter(f => f.state === 2).length,
    activeEffects: fibers.reduce((sum, f) => sum + f.effectCount, 0),
    fibers,
  }
}

/**
 * Cordis Composition Root ("Everything is a Plugin"):
 * 1. Thin infrastructure & domain services mounted on `ctx` with reversible `ctx.effect()` lifecycles.
 * 2. Self-contained vertical feature plugins (`core-runtime`, `workspace-works`, `corpus-cite`,
 *    `memory-skills`, `research-env`, `subagent-mcp`) that each own their RPCs, Agent Tools, and Prompt Sections.
 */
export async function createKernel(opts: KernelOptions) {
  await mkdir(opts.dataDir, {recursive: true})
  const ctx = new Context()
  const version = kernelVersion()
  const sharedHostDir = opts.hostDir || opts.legacyDir

  // 1. Foundation & Domain Service Plugins
  await ctx.plugin(Rpc)
  await ctx.plugin(Host, {credentials: opts.credentials || 'host', interactionTimeoutMs: opts.interactionTimeoutMs ?? 10 * 60 * 1000})
  await ctx.plugin(Settings, {dataDir: opts.dataDir, defaults: opts.defaults})
  await ctx.plugin(StorageSlots, {dataDir: opts.dataDir, hostDir: sharedHostDir})
  await ctx.plugin(Spaces, {dataDir: opts.dataDir})
  await ctx.plugin(Sandbox)
  await ctx.plugin(FsEngine)
  await ctx.plugin(Catalog)
  await ctx.plugin(Works)
  await ctx.plugin(CorpusStore, {dataDir: opts.dataDir, hostDir: sharedHostDir})
  await ctx.plugin(MemoryStore, {dataDir: opts.dataDir})
  await ctx.plugin(Cite)
  await ctx.plugin(Sessions)

  const allowOfflineTest = opts.defaults?.provider === 'offline'
  let settings = await ctx.settings.get()
  const enabledCustomIds = (settings.customProviders || [])
    .filter(cp => cp?.enabled && cp.baseURL && cp.models?.length)
    .map(cp => cp.id)
  const validProviders = new Set([
    'magpie',
    'deepseek',
    'gemini',
    ...enabledCustomIds,
    ...(settings.customProvider?.enabled ? ['custom'] : []),
    ...(allowOfflineTest ? ['offline'] : []),
  ])
  if (!validProviders.has(settings.provider)) {
    settings = await ctx.settings.update({provider: 'magpie', model: magpieFlash})
  } else if (settings.provider === 'deepseek' && ['deepseek-chat', 'deepseek-reasoner'].includes(settings.model)) {
    settings = await ctx.settings.update({model: flash})
  } else if (settings.provider === 'magpie' && !magpieModels.includes(settings.model)) {
    settings = await ctx.settings.update({model: magpieFlash})
  }

  await ctx.plugin(Llm, {dataDir: opts.dataDir, provider: settings.provider, model: settings.model})
  await ctx.plugin(Policy)
  await ctx.plugin(Tools)
  await ctx.plugin(Memory, {dataDir: opts.dataDir})
  await ctx.plugin(Skills, {builtinDir: opts.builtinSkillsDir || defaultSkillsDir(), dataDir: opts.dataDir})
  await ctx.plugin(Proposals)
  await ctx.plugin(Prompt)
  await ctx.plugin(Agent)
  await ctx.plugin(ExtensionHost, {dataDir: opts.dataDir})
  await ctx.plugin(McpHub, {dataDir: opts.dataDir, version})
  await ctx.plugin(InboxStore, {dataDir: opts.dataDir})
  await ctx.plugin(EnginesHub)
  await ctx.plugin(Automation, {dataDir: opts.dataDir})
  await ctx.plugin(PublishService, {dataDir: opts.dataDir})
  await ctx.plugin(MediaLedger, {dataDir: opts.dataDir})
  await ctx.plugin(ImBotsService, {dataDir: opts.dataDir})

  // 2. Model Provider Plugin (Magpie 1M + DeepSeek Direct + Gemini Direct + Dynamic Custom OpenAI-compatible)
  const modelProvidersPlugin = {
    name: 'plugin-model-providers',
    inject: ['llm', 'host', 'settings'],
    apply(c: Context) {
      c.llm.register(openaiCompatible(c, {
        id: 'magpie', label: '本机网关（DeepSeek · Gemini）', baseURL: magpieURL,
        models: magpieModels, defaultModel: magpieFlash, remote: true,
      }))
      c.llm.register(openaiCompatible(c, {
        id: 'deepseek', label: 'DeepSeek 官方直连', baseURL: 'https://api.deepseek.com',
        models, defaultModel: flash, credential: 'deepseek',
      }))
      c.llm.register(openaiCompatible(c, {
        id: 'gemini', label: 'Google Gemini 官方直连', baseURL: 'https://generativelanguage.googleapis.com/v1beta/openai',
        models: geminiModels, defaultModel: geminiModels[0], credential: 'gemini',
      }))

      const customDisposers = new Map<string, () => void>()
      const reservedIds = new Set(['magpie', 'deepseek', 'gemini', 'offline'])
      const disposeAllCustom = () => {
        for (const [id, dispose] of customDisposers.entries()) {
          try { dispose() } catch {}
          clearProviderContextWindows(id)
        }
        customDisposers.clear()
        clearProviderContextWindows('custom')
      }
      const syncCustomProviders = (s: KernelSettings) => {
        disposeAllCustom()
        const list = Array.isArray(s?.customProviders)
          ? s.customProviders
          : (s?.customProvider ? [{id: 'custom', ...s.customProvider}] : [])
        for (const cp of list) {
          const id = String(cp?.id || '').trim()
          if (!id || reservedIds.has(id) || customDisposers.has(id)) continue
          if (!cp?.enabled || !cp.baseURL || !cp.models?.length) continue
          setProviderContextWindow(id, cp.models, cp.contextWindow)
          const dispose = c.llm.register(openaiCompatible(c, {
            id,
            label: cp.label || '自定义兼容通道',
            baseURL: cp.baseURL,
            models: cp.models,
            defaultModel: cp.models[0],
            credential: cp.requiresKey ? id : undefined,
            remote: !/^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])/i.test(cp.baseURL),
          }))
          customDisposers.set(id, dispose)
        }
      }
      syncCustomProviders(settings)
      c.on('settings/updated' as any, syncCustomProviders)
      c.effect(() => () => disposeAllCustom(), 'llm:custom-cleanup')

      if (allowOfflineTest) c.llm.register(scriptedProvider())
      for (const make of opts.providers || []) c.llm.register(make(c))
    },
  }

  // 3. Domain Modules mounted directly on Cordis Context
  await ctx.plugin(modelProvidersPlugin)
  await ctx.plugin(workspaceWorksPlugin)
  await ctx.plugin(corpusCitePlugin)
  await ctx.plugin(memorySkillsPlugin)
  await ctx.plugin(memoryStreamPlugin)
  await ctx.plugin(researchEnvPlugin)
  await ctx.plugin(subagentMcpPlugin)
  await ctx.plugin(enginesPlugin)
  await ctx.plugin(inboxPlugin)
  await ctx.plugin(automationPlugin)
  await ctx.plugin(partnersPlugin, {dataDir: opts.dataDir})
  await ctx.plugin(publishPlugin, {dataDir: opts.dataDir})
  await ctx.plugin(channelsAnalyticsPlugin)
  await ctx.plugin(imBotsPlugin)
  await ctx.plugin(coreRuntimePlugin, {version})

  if (opts.transport) ctx.rpc.attach(opts.transport)

  return {
    ctx,
    version,
    /** Call a noe/1 method in-process. */
    call: (method: string, params?: any) => ctx.rpc.call(method, params),
    async dispose() {
      for (const r of ctx.agent.active()) ctx.agent.cancel(r.runId)
      await ctx.fiber.dispose?.()
    },
  }
}

export type Kernel = Awaited<ReturnType<typeof createKernel>>
