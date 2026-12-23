import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { createInterface } from 'node:readline'

/**
 * Cross-platform Fuel Capture Bridge.
 * - macOS: Uses compiled native Swift helper (ScreenCaptureKit + Apple Vision OCR + Overlay.swift continuous capture UX).
 * - Windows / Linux: Adapter hook for Electron desktopCapturer + frameless overlay BrowserWindow + WinRT/Tesseract OCR.
 */
export class FuelCaptureBridge {
  constructor({ rootDir, onClip, onUndo, onDone, onError }) {
    this.rootDir = rootDir
    this.onClip = onClip
    this.onUndo = onUndo
    this.onDone = onDone
    this.onError = onError
    this.activeChild = null
  }

  get macHelperPath() {
    return join(this.rootDir, 'native', 'mac', 'bin', 'NoefLareCaptureHelper')
  }

  get isNativeMacAvailable() {
    return process.platform === 'darwin' && existsSync(this.macHelperPath)
  }

  async status() {
    if (!this.isNativeMacAvailable) {
      return { granted: true, mode: 'electron-cross-platform', platform: process.platform }
    }
    const res = await this._runOneShot(['--status'])
    return { granted: !!res?.granted, mode: 'mac-native-vision', platform: 'darwin' }
  }

  async requestPermission() {
    if (!this.isNativeMacAvailable) return { granted: true }
    const res = await this._runOneShot(['--request'])
    return { granted: !!res?.granted }
  }

  cancel() {
    if (this.activeChild) {
      try { this.activeChild.kill('SIGTERM') } catch {}
      this.activeChild = null
    }
  }

  start({ mode = 'scan', imagePath = null, excludePid = null } = {}) {
    if (this.activeChild) {
      this.cancel()
      return false
    }
    if (!this.isNativeMacAvailable) {
      this.onError?.('当前平台尚未构建原生 Vision OCR 助手；可直接使用右侧内置浏览器划词摘录，或接入 WinRT/Tesseract OCR 适配器。')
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
