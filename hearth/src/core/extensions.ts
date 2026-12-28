import {Context, Service} from 'cordis'
import {mkdir, readdir, readFile} from 'node:fs/promises'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {fail} from './errors.ts'
import {KeyedMutex, writeJSON, readJSON, exists} from './util.ts'

declare module 'cordis' {
  interface Context {
    extensions: ExtensionHost
  }
}

export interface ExtensionManifest {
  id: string
  name: string
  version: string
  description: string
  entry?: string
  enabled?: boolean
  inject?: string[]
}

export interface ExtensionStatus extends ExtensionManifest {
  dir: string
  status: 'active' | 'disabled' | 'error'
  error?: string
}

interface LoadedExtension {
  manifest: ExtensionManifest
  dir: string
  fiber: {dispose: () => Promise<void>} | null
  status: ExtensionStatus['status']
  error?: string
}

/**
 * Lightweight Out-of-Tree Extension Loader (Cordis 4.2.1):
 * - Scans `<dataDir>/plugins/<slug>/manifest.json` + `plugin.mjs`
 * - Isolates each plugin load in try/catch so a broken plugin never crashes Hearth.
 * - Exposes only `list()`, `reload()`, and `toggle(id, enabled)`.
 */
export class ExtensionHost extends Service {
  static inject = ['rpc', 'tools', 'prompt']
  readonly pluginsDir: string
  private stateFile: string
  private lock = new KeyedMutex()
  private loaded = new Map<string, LoadedExtension>()

  constructor(ctx: Context, opts: {dataDir: string}) {
    super(ctx, 'extensions')
    this.pluginsDir = join(opts.dataDir, 'plugins')
    this.stateFile = join(opts.dataDir, 'extensions-state.json')
    ctx.effect(() => {
      void this.reload().catch(() => {})
      return () => { this.unloadAll() }
    }, 'extensions:lifecycle')
  }

  private async readDisabledSet(): Promise<Set<string>> {
    const data = await readJSON<{disabled?: string[]}>(this.stateFile, {disabled: []})
    return new Set(Array.isArray(data.disabled) ? data.disabled.map(String) : [])
  }

  private async writeDisabledSet(set: Set<string>) {
    await writeJSON(this.stateFile, {schema: 1, disabled: [...set].sort()})
  }

  private unloadOne(id: string) {
    const rec = this.loaded.get(id)
    if (!rec) return
    if (rec.fiber) {
      void rec.fiber.dispose().catch(() => {})
      rec.fiber = null
    }
    this.loaded.delete(id)
  }

  private unloadAll() {
    for (const id of [...this.loaded.keys()]) this.unloadOne(id)
  }

  private async notifyChanged() {
    const info = await this.list()
    this.ctx.rpc.notifyMethodsChanged?.()
    this.ctx.rpc.notify('ext/changed', info)
    return info
  }

  async list(): Promise<{dir: string, items: ExtensionStatus[]}> {
    return {
      dir: this.pluginsDir,
      items: [...this.loaded.values()].map(rec => ({
        ...rec.manifest,
        dir: rec.dir,
        status: rec.status,
        ...(rec.error ? {error: rec.error} : {}),
      })),
    }
  }

  async reload() {
    return this.lock.run('ext', async () => {
      this.unloadAll()
      await mkdir(this.pluginsDir, {recursive: true})
      const disabled = await this.readDisabledSet()
      let entries: any[] = []
      try { entries = await readdir(this.pluginsDir, {withFileTypes: true}) } catch { entries = [] }
      for (const ent of entries) {
        if (!ent.isDirectory()) continue
        const dir = join(this.pluginsDir, ent.name)
        const manifestPath = join(dir, 'manifest.json')
        if (!(await exists(manifestPath))) continue
        let manifest: ExtensionManifest
        try {
          const raw = JSON.parse(await readFile(manifestPath, 'utf8'))
          const id = String(raw.id || ent.name).trim()
          manifest = {
            id,
            name: String(raw.name || id),
            version: String(raw.version || '0.1.0'),
            description: String(raw.description || ''),
            entry: String(raw.entry || 'plugin.mjs'),
            enabled: !disabled.has(id) && raw.enabled !== false,
            inject: Array.isArray(raw.inject) ? raw.inject.map(String) : undefined,
          }
        } catch (err: any) {
          this.loaded.set(ent.name, {
            manifest: {id: ent.name, name: ent.name, version: '0.0.0', description: 'manifest.json 解析失败', enabled: false},
            dir,
            fiber: null,
            status: 'error',
            error: err?.message || String(err),
          })
          continue
        }

        if (!manifest.enabled) {
          this.loaded.set(manifest.id, {manifest, dir, fiber: null, status: 'disabled'})
          continue
        }

        const entryPath = join(dir, manifest.entry || 'plugin.mjs')
        if (!(await exists(entryPath))) {
          this.loaded.set(manifest.id, {manifest, dir, fiber: null, status: 'error', error: `找不到入口文件：${manifest.entry || 'plugin.mjs'}`})
          continue
        }

        try {
          const url = pathToFileURL(entryPath).href + `?v=${Date.now()}`
          const mod = await import(url)
          const pluginObj = mod.default || mod.plugin || (typeof mod.apply === 'function' ? {name: `ext:${manifest.id}`, inject: mod.inject || manifest.inject, apply: mod.apply} : null)
          if (!pluginObj || typeof (pluginObj.apply || pluginObj) !== 'function') {
            throw new Error('插件必须导出 apply(ctx) 或默认 Cordis 插件对象')
          }
          const injectList: string[] = Array.isArray(pluginObj.inject) ? pluginObj.inject : (manifest.inject || [])
          const missing = injectList.filter(dep => {
            try { return this.ctx.get(dep as any, true) === undefined } catch { return true }
          })
          if (missing.length) {
            throw new Error(`缺少依赖服务：${missing.join(', ')}`)
          }
          const fiber = await this.ctx.plugin(pluginObj)
          this.loaded.set(manifest.id, {manifest, dir, fiber: fiber as any, status: 'active'})
        } catch (err: any) {
          this.loaded.set(manifest.id, {
            manifest,
            dir,
            fiber: null,
            status: 'error',
            error: err?.message || String(err),
          })
        }
      }
      return this.notifyChanged()
    })
  }

  async toggle(id: string, enabled: boolean) {
    if (!id) fail('E_INVALID', '缺少插件 id')
    const disabled = await this.readDisabledSet()
    if (enabled) disabled.delete(id)
    else disabled.add(id)
    await this.writeDisabledSet(disabled)
    return this.reload()
  }
}
