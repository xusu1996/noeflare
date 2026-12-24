import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { WinCaptureController } from './win-capture-controller.mjs'

/**
 * Cross-platform Fuel Capture Bridge.
 * - macOS: Uses compiled native Swift helper (ScreenCaptureKit + Apple Vision OCR + Overlay.swift continuous capture UX).
 * - Windows: Uses WinCaptureController (Electron desktopCapturer + frameless HiDPI overlay + built-in WinRT OCR).
 */
export class FuelCaptureBridge {
  constructor({ rootDir, onClip, onUndo, onDone, onError }) {
    this.rootDir = rootDir
    this.onClip = onClip
    this.onUndo = onUndo
    this.onDone = onDone
    this.onError = onError
    this.activeChild = null
    this.winController = null
  }

  get macHelperPath() {
    return join(this.rootDir, 'native', 'mac', 'bin', 'NoefLareCaptureHelper')
  }

  get isNativeMacAvailable() {
    return process.platform === 'darwin' && existsSync(this.macHelperPath) && process.env.NOEFLARE_FORCE_WIN_CAPTURE !== '1'
  }

  get isWinCaptureAvailable() {
    return process.platform === 'win32' || process.env.NOEFLARE_FORCE_WIN_CAPTURE === '1'
  }

  _ensureWinController() {
    if (!this.winController) {
      this.winController = new WinCaptureController({
        rootDir: this.rootDir,
        onClip: this.onClip,
        onUndo: this.onUndo,
        onDone: this.onDone,
        onError: this.onError
      })
    }
    return this.winController
  }

  async status() {
    if (this.isNativeMacAvailable) {
      const res = await this._runOneShot(['--status'])
      return { granted: !!res?.granted, mode: 'mac-native-vision', platform: 'darwin' }
    }
    if (this.isWinCaptureAvailable) {
      return this._ensureWinController().status()
    }
    return { granted: false, mode: 'unsupported', platform: process.platform }
  }

  async requestPermission() {
    if (this.isNativeMacAvailable) {
      const res = await this._runOneShot(['--request'])
      return { granted: !!res?.granted }
    }
    if (this.isWinCaptureAvailable) {
      const st = await this._ensureWinController().status()
      return { granted: !!st?.granted }
    }
    return { granted: false }
  }

  cancel() {
    if (this.activeChild) {
      try { this.activeChild.kill('SIGTERM') } catch {}
      this.activeChild = null
    }
    this.winController?.cancel()
  }

  dispose() {
    this.cancel()
    this.winController?.dispose()
    this.winController = null
  }

  start({ mode = 'scan', imagePath = null, excludePid = null } = {}) {
    if (this.isWinCaptureAvailable) {
      this._ensureWinController().start({ mode, imagePath, excludePid })
      return true
    }
    if (this.activeChild) {
      this.cancel()
      return false
    }
    if (!this.isNativeMacAvailable) {
      this.onError?.('当前平台尚未接入原生 OCR 助手；可直接使用右侧内置浏览器划词摘录。')
      return false
    }

    const args = []
    if (mode === 'practice') args.push('--practice')
    else if (mode === 'pick') args.push('--pick')
    else if (mode === 'image' && imagePath) args.push('--image', imagePath)
    else args.push('--scan')
    if (excludePid) args.push('--exclude-pid', String(excludePid))

    const child = spawn(this.macHelperPath, args, {
      stdio: ['ignore', 'pipe', 'pipe']
    })
    this.activeChild = child

    const rl = createInterface({ input: child.stdout })
    rl.on('line', line => {
      if (!line.trim()) return
      let evt
      try { evt = JSON.parse(line) } catch { return }
      if (evt.event === 'clip' && evt.clip) this.onClip?.(evt.clip)
      else if (evt.event === 'undo' && evt.id) this.onUndo?.(evt.id)
      else if (evt.event === 'done') this.onDone?.(evt.message || '')
      else if (evt.event === 'error') this.onError?.(evt.message || '燃料捕捉出错')
    })

    child.stderr.on('data', d => {
      const s = d.toString('utf8').trim()
      if (s) console.log('[FuelCapture]', s)
    })

    child.on('exit', () => {
      if (this.activeChild === child) this.activeChild = null
    })
    return true
  }

  _runOneShot(args) {
    return new Promise(resolve => {
      const child = spawn(this.macHelperPath, args, { stdio: ['ignore', 'pipe', 'ignore'] })
      let out = ''
      child.stdout.on('data', d => { out += d.toString('utf8') })
      child.on('exit', () => {
        try {
          const last = out.trim().split('\n').filter(Boolean).pop()
          resolve(last ? JSON.parse(last) : null)
        } catch {
          resolve(null)
        }
      })
      child.on('error', () => resolve(null))
    })
  }
}
