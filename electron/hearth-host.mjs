import { spawn } from 'node:child_process'
import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import { isAbsolute, join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import crypto from 'node:crypto'

// Restricted kernel control methods that the renderer must never invoke directly.
const BLOCKED_FROM_WEB = new Set(['kernel.shutdown'])
const METHOD_NAME_RE = /^[a-zA-Z][a-zA-Z0-9_.]*$/

export class HearthHost {
  constructor({ rootDir, dataDir, getCredential, setCredential, deliver, onHostRequest }) {
    this.rootDir = rootDir
    this.dataDir = dataDir
    this.getCredential = getCredential
    this.setCredential = setCredential
    this.deliver = deliver
    this.onHostRequest = onHostRequest
    this.child = null
    this.seq = 0
    this.pending = new Map()
    this.grants = new Map()
    this.authorizedRoots = new Set()
    this.allowedMethods = null // Dynamically populated from Cordis plugins on `initialize`
    this.stopping = false
    this.crashes = []
  }

  _nodeExecutable() {
    const bundled = join(this.rootDir, 'hearth', 'runtime', 'bin', process.platform === 'win32' ? 'node.exe' : 'node')
    if (existsSync(bundled)) return { cmd: bundled, env: {} }
    // Cross-platform fallback just like DeepSeek Harness: reuse Electron binary as Node
    return { cmd: process.execPath, env: { ELECTRON_RUN_AS_NODE: '1' } }
  }

  _syncStorageSlotRoots() {
    try {
      const defaultHome = resolve(join(homedir(), 'Documents', 'Susie'))
      this.authorizedRoots.add(defaultHome)
      for (const candidate of [join(this.dataDir, 'hearth', 'storage-slots.json'), join(this.dataDir, 'storage-slots.json')]) {
        if (!existsSync(candidate)) continue
        const raw = JSON.parse(readFileSync(candidate, 'utf8'))
        if (typeof raw?.homeRoot === 'string' && isAbsolute(raw.homeRoot.trim())) {
          this.authorizedRoots.add(resolve(raw.homeRoot.trim()))
        }
        if (raw?.overrides && typeof raw.overrides === 'object') {
          for (const val of Object.values(raw.overrides)) {
            if (typeof val === 'string' && isAbsolute(val.trim())) {
              this.authorizedRoots.add(resolve(val.trim()))
            }
          }
        }
      }
    } catch {}
  }

  start() {
    if (this.child || this.stopping) return
    const hearthData = join(this.dataDir, 'hearth')
    mkdirSync(hearthData, { recursive: true })
    this._syncStorageSlotRoots()
    const entry = join(this.rootDir, 'hearth', 'dist', 'hearth.mjs')
    const { cmd, env } = this._nodeExecutable()
    const child = spawn(cmd, [entry, 'serve', '--data-dir', hearthData, '--host-dir', this.dataDir], {
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
      env: {
        ...process.env,
        LANG: process.env.LANG || 'zh_CN.UTF-8',
        ...env
      }
    })
    this.child = child
    this.allowedMethods = null
    child.stdin?.on('error', () => {})
    child.on('error', () => {})

    const rl = createInterface({ input: child.stdout })
    rl.on('line', line => {
      if (!line.trim()) return
      let msg
      try { msg = JSON.parse(line) } catch { return }
      this._handleFromKernel(msg)
    })

    child.stderr.on('data', chunk => {
      const text = chunk.toString('utf8').trim()
      if (text) console.log('[Hearth]', text)
    })

    child.on('exit', (code, signal) => {
      if (this.child !== child) return
      this.child = null
      this.allowedMethods = null
      for (const [, entry] of this.pending) {
        if (entry.internal) {
          clearTimeout(entry.timer)
          entry.reject(new Error('Hearth 内核已退出，正在尝试恢复。'))
        } else {
          this.deliver({
            jsonrpc: '2.0',
            id: entry.pageId,
            error: { code: -32000, message: 'Hearth 内核已退出，正在尝试恢复。', data: { code: 'E_UNAVAILABLE' } }
          })
        }
      }
      this.pending.clear()
      if (this.stopping) return
      this.deliver({ jsonrpc: '2.0', method: 'kernel/unavailable', params: { code, signal } })
      const now = Date.now()
      this.crashes = this.crashes.filter(t => now - t < 60000)
      this.crashes.push(now)
      if (this.crashes.length <= 4) {
        setTimeout(() => {
          if (!this.stopping) {
            this.start()
            this.deliver({ jsonrpc: '2.0', method: 'kernel/restarted', params: {} })
          }
        }, 700)
      }
    })
  }

  stop() {
    this.stopping = true
    if (!this.child) return
    try {
      this._write({ jsonrpc: '2.0', id: ++this.seq, method: 'kernel.shutdown', params: {} })
    } catch {}
    const c = this.child
    this.child = null
    setTimeout(() => { try { process.platform === 'win32' ? c.kill() : c.kill('SIGTERM') } catch {} }, 400)
  }

  discardPage() {
    this.pending.clear()
    this.grants.clear()
  }

  home() {
    const parent = join(this.dataDir, 'Spaces')
    mkdirSync(parent, { recursive: true })
    const target = join(parent, '日常散稿')
    mkdirSync(target, { recursive: true })
    return this._grant(target, '日常散稿', false)
  }

  defaultSpace(documentsDir) {
    // Single top-level home root only; never pre-create empty `原料/` or `作品/` subfolders on boot.
    const target = join(documentsDir, 'Susie')
    mkdirSync(target, { recursive: true })
    return this._grant(target, '默认空间', false)
  }

  authorize(selectedPath, name) {
    const base = realpathSync(selectedPath)
    if (!existsSync(base) || !lstatSync(base).isDirectory()) {
      throw new Error('请选择有效的文件夹。')
    }
    const cleanName = String(name || '').trim()
    const fallbackName = base.split(/[\\/]/).filter(Boolean).pop() || '工作区'
    const label = cleanName || fallbackName
    const winReserved = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i
    if (!label || /[<>:"/\\|?*\0]/.test(label) || /[. ]$/.test(label) || winReserved.test(label)) {
      throw new Error('请填写有效的工作区名称，避免特殊字符（< > : " / \\ | ? *）或保留名。')
    }
    // Always mount the exact directory selected by the user (no nested double-folder creation).
    return this._grant(base, label, false)
  }

  _grant(targetPath, name, create) {
    const normalized = resolve(targetPath)
    const grant = { path: normalized, name, create, expires: Date.now() + 180000 }
    this.grants.set(normalized, grant)
    this.authorizedRoots.add(normalized)
    return { path: normalized, name, create }
  }

  isReady() {
    return !!(this.child && !this.stopping && this.allowedMethods)
  }

  callKernel(method, params = {}, timeoutMs = 4500) {
    if (!this.isReady() || !this.child?.stdin?.writable) {
      return Promise.reject(new Error('Hearth 内核尚未就绪'))
    }
    const kernelId = ++this.seq
    return new Promise((resolvePromise, rejectPromise) => {
      const timer = setTimeout(() => {
        this.pending.delete(kernelId)
        rejectPromise(new Error(`Hearth 调用超时: ${method}`))
      }, timeoutMs)
      this.pending.set(kernelId, { internal: true, method, resolve: resolvePromise, reject: rejectPromise, timer })
      try {
        this._write({ jsonrpc: '2.0', id: kernelId, method, params })
      } catch (e) {
        clearTimeout(timer)
        this.pending.delete(kernelId)
        rejectPromise(e)
      }
    })
  }

  _isMethodAllowed(method) {
    if (typeof method !== 'string' || !METHOD_NAME_RE.test(method)) return false
    if (BLOCKED_FROM_WEB.has(method)) return false
    if (method === 'initialize') return true
    if (this.allowedMethods) return this.allowedMethods.has(method)
    return true
  }

  sendFromWeb(msg) {
    if (!msg || msg.jsonrpc !== '2.0' || !this._isMethodAllowed(msg.method) || typeof msg.id !== 'number') {
      throw new Error(`无法识别此 Noe 请求：${msg?.method || 'unknown'}`)
    }
    if (!this.child || this.stopping) throw new Error('Noe 内核尚未就绪，请稍后再试。')
    let params = msg.params && typeof msg.params === 'object' ? { ...msg.params } : {}
    if (msg.method === 'space.mount') {
      const p = resolve(String(params.path || ''))
      const grant = this.grants.get(p)
      if (!grant || grant.expires < Date.now()) throw new Error('请重新选择具体的空间文件夹。')
      this.grants.delete(p)
      this.authorizedRoots.add(grant.path)
      params = { path: grant.path, name: grant.name, create: grant.create }
    } else if (msg.method === 'corpus.setFolder' && typeof params.folderPath === 'string' && params.folderPath.trim()) {
      const p = resolve(String(params.folderPath).trim())
      const grant = this.grants.get(p)
      if (!grant || grant.expires < Date.now()) throw new Error('请重新选择具体的原料库文件夹。')
      this.grants.delete(p)
      this.authorizedRoots.add(grant.path)
      params = { folderPath: grant.path }
    }
    const kernelId = ++this.seq
    this.pending.set(kernelId, { pageId: msg.id, method: msg.method })
    this._write({ jsonrpc: '2.0', id: kernelId, method: msg.method, params })
  }

  reject(id, err) {
    this.deliver({
      jsonrpc: '2.0',
      id,
      error: { code: -32000, message: err?.message || String(err), data: { code: 'E_UNAVAILABLE' } }
    })
  }

  _write(obj) {
    if (!this.child?.stdin || this.child.stdin.destroyed || !this.child.stdin.writable) {
      throw new Error('Hearth stdin 不可用')
    }
    this.child.stdin.write(JSON.stringify(obj) + '\n', () => {})
  }

  async _handleFromKernel(msg) {
    // Kernel -> Host request (host/credential, host/browserRead, host/browserOpen, host/getBrowserState)
    if (msg.method && msg.id !== undefined && msg.id !== null) {
      try {
        if (msg.method === 'host/credential') {
          const secret = await this.getCredential(msg.params?.provider)
          this._write({ jsonrpc: '2.0', id: msg.id, result: { apiKey: secret || null, secret: secret || null } })
        } else if (msg.method === 'host/setCredential') {
          if (!this.setCredential) throw new Error('宿主未提供密钥存储接口')
          await this.setCredential(String(msg.params?.provider || ''), String(msg.params?.value || ''))
          this._write({ jsonrpc: '2.0', id: msg.id, result: { ok: true } })
        } else if (this.onHostRequest) {
          const result = await this.onHostRequest(msg.method, msg.params || {})
          this._write({ jsonrpc: '2.0', id: msg.id, result: result ?? null })
        } else {
          this._write({ jsonrpc: '2.0', id: msg.id, error: { code: -32601, message: 'unsupported host method: ' + msg.method } })
        }
      } catch (e) {
        this._write({ jsonrpc: '2.0', id: msg.id, error: { code: -32000, message: e?.message || String(e) } })
      }
      return
    }
    // Kernel -> Web notification
    if (msg.method) {
      if (msg.method === 'rpc/methodsChanged' && Array.isArray(msg.params?.methods)) {
        this.allowedMethods = new Set(msg.params.methods.filter(m => !BLOCKED_FROM_WEB.has(m)))
      }
      this.deliver(msg)
      return
    }
    // Kernel -> Web / internal host RPC response
    if (typeof msg.id === 'number') {
      const entry = this.pending.get(msg.id)
      if (!entry) return
      this.pending.delete(msg.id)
      if (entry.internal) {
        clearTimeout(entry.timer)
        if (msg.error) entry.reject(new Error(msg.error.message || 'Hearth error'))
        else entry.resolve(msg.result)
        return
      }
      if (entry.method === 'initialize' && Array.isArray(msg.result?.methods)) {
        this.allowedMethods = new Set(msg.result.methods.filter(m => !BLOCKED_FROM_WEB.has(m)))
      }
      this.deliver({ ...msg, id: entry.pageId })
    }
  }
}

export function uid() {
  return crypto.randomUUID()
}
