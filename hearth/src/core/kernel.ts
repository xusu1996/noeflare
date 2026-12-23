import {Context} from 'cordis'
import {mkdir} from 'node:fs/promises'
import {readFileSync} from 'node:fs'
import {dirname, join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {Rpc, type Transport} from '../protocol/rpc.ts'
import {Host} from './host.ts'
import {Settings, type KernelSettings} from './settings.ts'
import {Spaces} from '../domain/spaces.ts'
import {Catalog} from '../domain/catalog.ts'
import {Works} from '../domain/works.ts'
import {FuelStore} from '../domain/fuel.ts'
import {Cite} from '../domain/cite.ts'
import {Sessions} from '../session/store.ts'
import {Llm, openaiCompatible, manualProvider, scriptedProvider, type Provider} from '../agent/llm.ts'
import {Tools} from '../agent/tools.ts'
import {Policy} from '../agent/policy.ts'
import {Proposals} from '../agent/proposals.ts'
import {Memory, Skills} from '../agent/memory.ts'
import {Prompt} from '../agent/prompt.ts'
import {magpieURL, flash, models, magpieModels, magpieFlash} from '../agent/deepseek.ts'
import {Agent} from '../agent/loop.ts'
import {builtinTools, builtinSections} from '../agent/builtin.ts'
import {apiMethods} from '../api/methods.ts'

export interface KernelOptions {
  /** Kernel-owned state: spaces registry, settings, usage, own fuel, global skills, profile. */
  dataDir: string
  /** Native app data dir holding `clips.json` (read-only to Hearth). */
  legacyDir?: string
  credentials?: 'host' | 'env'
  transport?: Transport
  builtinSkillsDir?: string
  interactionTimeoutMs?: number
  defaults?: Partial<KernelSettings>
  /** Extra providers (tests, plugins). The offline provider is always available. */
  providers?: ((ctx: Context) => Provider)[]
  ollamaURL?: string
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

/**
 * Composition root. Every capability is a Cordis service or plugin, so any of
 * them can be replaced, scoped per agent, or unloaded without touching the rest.
 */
export async function createKernel(opts: KernelOptions) {
  await mkdir(opts.dataDir, {recursive: true})
  const ctx = new Context()
  const version = kernelVersion()

  await ctx.plugin(Rpc)
  await ctx.plugin(Host, {credentials: opts.credentials || 'host', interactionTimeoutMs: opts.interactionTimeoutMs ?? 10 * 60 * 1000})
  await ctx.plugin(Settings, {dataDir: opts.dataDir, defaults: opts.defaults})
  await ctx.plugin(Spaces, {dataDir: opts.dataDir})
  await ctx.plugin(Catalog)
  await ctx.plugin(Works)
  await ctx.plugin(FuelStore, {dataDir: opts.dataDir, legacyDir: opts.legacyDir})
  await ctx.plugin(Cite)
  await ctx.plugin(Sessions)
  let settings = await ctx.settings.get()
  if (settings.provider === 'deepseek' && ['deepseek-chat','deepseek-reasoner'].includes(settings.model)) {
    settings = await ctx.settings.update({model:flash})
  }
  await ctx.plugin(Llm, {dataDir: opts.dataDir, provider: settings.provider, model: settings.model})
  await ctx.plugin(Policy)
  await ctx.plugin(Tools)
  await ctx.plugin(Memory, {dataDir: opts.dataDir})
  await ctx.plugin(Skills, {builtinDir: opts.builtinSkillsDir || defaultSkillsDir(), dataDir: opts.dataDir})
  await ctx.plugin(Proposals)
  await ctx.plugin(Prompt)
  await ctx.plugin(Agent)

  // Model providers are plain plugins: add a backend by registering another.
  await ctx.plugin({
    name: 'providers', inject: ['llm', 'host'],
    apply(c: Context) {
      c.llm.register(openaiCompatible(c, {
        id: 'magpie', label: 'DeepSeek · Magpie', baseURL: magpieURL,
        models: magpieModels, defaultModel: magpieFlash, remote: true,
      }))
      c.llm.register(openaiCompatible(c, {
        id: 'deepseek', label: 'DeepSeek 官方直连', baseURL: 'https://api.deepseek.com',
        models, defaultModel: flash, credential: 'deepseek',
      }))
      c.llm.register(openaiCompatible(c, {
        id: 'openai', label: 'OpenAI 官方直连', baseURL: 'https://api.openai.com/v1',
        models: ['gpt-4.1', 'gpt-4.1-mini', 'o4-mini'], defaultModel: 'gpt-4.1-mini', credential: 'openai',
      }))
      c.llm.register(openaiCompatible(c, {
        id: 'custom', label: '自定义云端 API (OpenAI 兼容)',
        baseURL: async () => (await c.settings.get()).customBaseUrl,
        models: [],
        defaultModel: async () => (await c.settings.get()).customModel,
        credential: 'custom',
      }))
      c.llm.register(openaiCompatible(c, {
        id: 'ollama', label: '本地 Ollama', baseURL: opts.ollamaURL || 'http://127.0.0.1:11434/v1',
        models: ['qwen3:14b', 'qwen2.5:7b'], defaultModel: 'qwen3:14b', remote: false, timeoutMs: 600000,
      }))
      c.llm.register(manualProvider(c))
      c.llm.register(scriptedProvider())
      for (const make of opts.providers || []) c.llm.register(make(c))
    },
  })
  await ctx.plugin({name: 'builtin-tools', inject: ['tools', 'works', 'catalog', 'proposals', 'fuel', 'cite', 'skills', 'memory', 'spaces', 'sessions', 'settings', 'host'], apply: builtinTools})
  await ctx.plugin({name: 'builtin-prompt', inject: ['prompt', 'skills', 'memory'], apply: builtinSections})
  await ctx.plugin({name: 'api', inject: ['rpc', 'spaces', 'catalog', 'works', 'fuel', 'cite', 'sessions', 'agent', 'proposals', 'host', 'llm', 'skills', 'memory', 'settings', 'tools'], apply: (c: Context) => apiMethods(c, {version})})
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
