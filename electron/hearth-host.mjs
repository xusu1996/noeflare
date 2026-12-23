import { spawn } from 'node:child_process'
import { existsSync, lstatSync, mkdirSync, realpathSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import crypto from 'node:crypto'

const ALLOWED_METHODS = new Set([
  'initialize', 'kernel.info', 'settings.get', 'settings.update',
  'space.list', 'space.mount', 'space.unmount', 'space.rename', 'space.open',
  'space.stats', 'space.folders', 'space.mkdir', 'space.refresh',
  'desk.get', 'desk.add', 'desk.remove', 'desk.pin',
  'work.list', 'work.read', 'work.create', 'work.write', 'work.bind', 'work.move',
  'work.versions', 'work.readVersion', 'work.restore',
  'fuel.list', 'fuel.search', 'fuel.get', 'fuel.add', 'cite.check',
  'session.list', 'session.create', 'session.read', 'session.fork', 'session.rename', 'session.archive',
  'session.stats', 'session.compact', 'session.search',
  'agent.run', 'agent.cancel', 'agent.active', 'agent.micro', 'agent.tools',
  'proposal.list', 'proposal.get', 'proposal.accept', 'proposal.reject', 'proposal.undo',
  'interaction.respond', 'interaction.pending',
  'llm.providers', 'llm.magpieStatus', 'llm.usage',
  'skill.list', 'skill.read', 'memory.read', 'memory.writeProfile'
])

export class HearthHost {
  constructor({ rootDir, dataDir, getCredential, deliver }) {
    this.rootDir = rootDir
    this.dataDir = dataDir
    this.getCredential = getCredential
    this.deliver = deliver
    this.child = null
    this.seq = 0
    this.pending = new Map()
    this.grants = new Map()
    this.stopping = false
    this.crashes = []
  }

  _nodeExecutable() {
    const bundled = join(this.rootDir, 'hearth', 'runtime', 'bin', process.platform === 'win32' ? 'node.exe' : 'node')
    if (existsSync(bundled)) return { cmd: bundled, env: {} }
    // Cross-platform fallback just like DeepSeek Harness: reuse Electron binary as Node
    return { cmd: process.execPath, env: { ELECTRON_RUN_AS_NODE: '1' } }
  }

  start() {
    if (this.child || this.stopping) return
    const hearthData = join(this.dataDir, 'hearth')
    mkdirSync(hearthData, { recursive: true })
    const entry = join(this.rootDir, 'hearth', 'dist', 'hearth.mjs')
    const { cmd, env } = this._nodeExecutable()
    const child = spawn(cmd, [entry, 'serve', '--data-dir', hearthData, '--legacy-dir', this.dataDir], {
      stdio: ['pipe', 'pipe', 'pipe'],
      env: {
        PATH: process.env.PATH || '/usr/bin:/bin:/usr/sbin:/sbin',
        HOME: process.env.HOME || '',
        TMPDIR: process.env.TMPDIR || '/tmp',
        LANG: 'zh_CN.UTF-8',
        ...env
      }
    })
    this.child = child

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
      for (const [, pageId] of this.pending) {
        this.deliver({
          jsonrpc: '2.0',
          id: pageId,
          error: { code: -32000, message: 'Hearth 内核已退出，正在尝试恢复。', data: { code: 'E_UNAVAILABLE' } }
        })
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
    setTimeout(() => { try { c.kill('SIGTERM') } catch {} }, 400)
  }

  discardPage() {
    this.pending.clear()
    this.grants.clear()
  }

  home() {
    const parent = join(this.dataDir, 'Spaces')
    mkdirSync(parent, { recursive: true })
    const target = join(parent, '日常散稿')
    return this._grant(target, '日常散稿', true)
  }

  authorize(selectedPath, name, create = false) {
    const cleanName = String(name || '').trim()
    const base = realpathSync(selectedPath)
    const label = create ? cleanName : (cleanName || base.split(/[\\/]/).pop() || '工作空间')
    if (!label || label.startsWith('.') || /[/:\\]/.test(label)) {
      throw new Error('请填写有效的空间名称，避免斜杠、冒号或隐藏文件夹。')
    }
    const target = create ? join(base, label) : base
    if (create && existsSync(target)) throw new Error('同名文件夹已经存在，请换一个名称或直接打开。')
    if (!create && (!existsSync(target) || !lstatSync(target).isDirectory())) throw new Error('请选择有效的文件夹。')
    return this._grant(target, label, create)
  }

  _grant(targetPath, name, create) {
    const normalized = resolve(targetPath)
    const grant = { path: normalized, name, create, expires: Date.now() + 180000 }
    this.grants.set(normalized, grant)
    return { path: normalized, name, create }
  }

  sendFromWeb(msg) {
    if (!msg || msg.jsonrpc !== '2.0' || !ALLOWED_METHODS.has(msg.method) || typeof msg.id !== 'number') {
      throw new Error('无法识别此 Noe 请求。')
    }
    if (!this.child || this.stopping) throw new Error('Noe 内核尚未就绪，请稍后再试。')
    let params = msg.params && typeof msg.params === 'object' ? { ...msg.params } : {}
    if (msg.method === 'space.mount') {
      const p = resolve(String(params.path || ''))
      const grant = this.grants.get(p)
      if (!grant || grant.expires < Date.now()) throw new Error('请重新选择具体的空间文件夹。')
      this.grants.delete(p)
      params = { path: grant.path, name: grant.name, create: grant.create }
    }
    const kernelId = ++this.seq
    this.pending.set(kernelId, msg.id)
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
    if (!this.child?.stdin?.writable) throw new Error('Hearth stdin 不可用')
    this.child.stdin.write(JSON.stringify(obj) + '\n')
  }

  async _handleFromKernel(msg) {
    // Kernel -> Host request (e.g., host/credential)
    if (msg.method && msg.id !== undefined && msg.id !== null) {
      try {
        if (msg.method === 'host/credential') {
          const secret = await this.getCredential(msg.params?.provider)
          this._write({ jsonrpc: '2.0', id: msg.id, result: { secret: secret || null } })
        } else {
          this._write({ jsonrpc: '2.0', id: msg.id, error: { code: -32601, message: 'unsupported host method' } })
        }
      } catch (e) {
        this._write({ jsonrpc: '2.0', id: msg.id, error: { code: -32000, message: e?.message || String(e) } })
      }
      return
    }
    // Kernel -> Web notification
    if (msg.method) {
      this.deliver(msg)
      return
    }
    // Kernel -> Web RPC response
    if (typeof msg.id === 'number') {
      const pageId = this.pending.get(msg.id)
      if (pageId === undefined) return
      this.pending.delete(msg.id)
      this.deliver({ ...msg, id: pageId })
    }
  }
}

export function uid() {
  return crypto.randomUUID()
}
