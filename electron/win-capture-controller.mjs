import { BrowserWindow, desktopCapturer, ipcMain, screen, nativeImage, clipboard } from 'electron'
import { spawn } from 'node:child_process'
import { existsSync, writeFileSync, unlinkSync, mkdtempSync, rmSync } from 'node:fs'
import { join, dirname, basename } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { createInterface } from 'node:readline'
import crypto from 'node:crypto'
import { winOcrLinesToSentences, classifySourceType } from './capture-ocr-rules.mjs'

const __dirname = dirname(fileURLToPath(import.meta.url))

/**
 * Windows native screen capture & continuous WinRT OCR controller.
 * Mirrors macOS FuelCaptureHelper (scan / pick / image / practice + WordPicker)
 * using Electron desktopCapturer + frameless HiDPI overlay + built-in Windows PowerShell 5.1 WinRT OCR.
 */
export class WinCaptureController {
  constructor({ rootDir, onClip, onUndo, onDone, onError }) {
    this.rootDir = rootDir
    this.onClip = onClip
    this.onUndo = onUndo
    this.onDone = onDone
    this.onError = onError

    this.worker = null
    this.workerReady = false
    this.workerSeq = 0
    this.workerPending = new Map()
    this.workerStarting = null
    this.workerStopping = false

    this.overlay = null
    this.tempDir = null
    this.activeSession = null
    this.ipcBound = false
    this._bindIpc()
  }

  get workerScriptPath() {
    return join(this.rootDir, 'native', 'win', 'ocr-worker.ps1')
  }

  get powershellExe() {
    return join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
  }

  get isWorkerAvailable() {
    return process.platform === 'win32' && existsSync(this.workerScriptPath)
  }

  _bindIpc() {
    if (this.ipcBound) return
    this.ipcBound = true

    ipcMain.handle('win-capture:ocr-region', async (_e, payload = {}) => {
      if (!payload.dataUrl) return { ok: false, error: '没有可识别的图片区域' }
      return this._runOcrFromDataUrl(payload.dataUrl)
    })

    ipcMain.handle('win-capture:pick-source', async (_e, sourceId) => {
      try {
        const display = this.activeSession?.display || screen.getPrimaryDisplay()
        const scale = display.scaleFactor || 1
        const isScreen = String(sourceId || '').startsWith('screen:')
        const thumbW = isScreen ? Math.round(display.bounds.width * scale) : 1920
        const thumbH = isScreen ? Math.round(display.bounds.height * scale) : 1200
        const sources = await desktopCapturer.getSources({
          types: ['screen', 'window'],
          thumbnailSize: { width: thumbW, height: thumbH }
        })
        const hit = sources.find(s => s.id === sourceId)
        if (!hit || hit.thumbnail.isEmpty()) return { ok: false, error: '未能截取所选窗口或屏幕' }
        const size = hit.thumbnail.getSize()
        const png = hit.thumbnail.toPNG()
        const dataUrl = `data:image/png;base64,${png.toString('base64')}`
        const origin = {
          appName: isScreen ? '燃料捕捉' : hit.name,
          title: hit.name || '',
          processName: '',
          sourceType: classifySourceType(isScreen ? '' : hit.name, '')
        }
        if (this.activeSession) this.activeSession.origin = origin
        const ocr = await this._runOcrFromBuffer(png, size.width, size.height)
        return {
          ok: true,
          dataUrl,
          width: size.width,
          height: size.height,
          source: origin.appName || '燃料捕捉',
          origin,
          ocr
        }
      } catch (e) {
        return { ok: false, error: e?.message || '截图失败' }
      }
    })

    ipcMain.handle('win-capture:clip', async (_e, payload = {}) => {
      const origin = this.activeSession?.origin || {}
      const text = String(payload.text || '').trim()
      if (!text) return { ok: false }
      const appName = origin.appName || ''
      const clip = {
        id: payload.id || crypto.randomUUID().toUpperCase(),
        text,
        note: String(payload.note || ''),
        context: String(payload.context || ''),
        source: appName || payload.source || '屏幕摘录',
        originApp: appName,
        originTitle: String(origin.title || '').trim(),
        originUrl: '',
        originBundleID: origin.processName || '',
        sourceType: origin.sourceType || classifySourceType(appName, ''),
        createdAt: Date.now()
      }
      await this.onClip?.(clip)
      return { ok: true, id: clip.id }
    })

    ipcMain.handle('win-capture:undo', async (_e, id) => {
      if (id) await this.onUndo?.(id)
      return { ok: true }
    })

    ipcMain.handle('win-capture:copy', (_e, text) => {
      if (typeof text === 'string') clipboard.writeText(text)
      return { ok: true }
    })

    ipcMain.handle('win-capture:done', (_e, message = '') => {
      this._closeOverlay()
      this.onDone?.(message)
      return { ok: true }
    })

    ipcMain.handle('win-capture:error', (_e, message = '') => {
      this._closeOverlay()
      this.onError?.(message || '燃料捕捉出错')
      return { ok: true }
    })
  }

  _ensureTempDir() {
    if (!this.tempDir) {
      this.tempDir = mkdtempSync(join(tmpdir(), 'noeflare-win-ocr-'))
    }
    return this.tempDir
  }

  _cleanTempDir() {
    if (!this.tempDir) return
    try { rmSync(this.tempDir, { recursive: true, force: true }) } catch {}
    this.tempDir = null
  }

  async _ensureWorker() {
    if (!this.isWorkerAvailable) return null
    if (this.worker && this.workerReady) return this.worker
    if (this.workerStarting) return this.workerStarting

    this.workerStarting = new Promise((resolve) => {
      const child = spawn(this.powershellExe, [
        '-NoProfile',
        '-NonInteractive',
        '-ExecutionPolicy', 'Bypass',
        '-WindowStyle', 'Hidden',
        '-File', this.workerScriptPath
      ], {
        stdio: ['pipe', 'pipe', 'pipe'],
        windowsHide: true
      })
      this.worker = child
      this.workerReady = false
      let resolved = false

      const finishStart = (ok) => {
        if (resolved) return
        resolved = true
        this.workerStarting = null
        resolve(ok ? child : null)
      }

      const startTimer = setTimeout(() => finishStart(false), 12000)

      const rl = createInterface({ input: child.stdout })
      rl.on('line', line => {
        const s = line.trim()
        if (!s || !s.startsWith('{')) return
        let msg
        try { msg = JSON.parse(s) } catch { return }
        if (msg.event === 'ready') {
          clearTimeout(startTimer)
          this.workerReady = true
          finishStart(true)
          return
        }
        if (msg.event === 'fatal') {
          clearTimeout(startTimer)
          finishStart(false)
          return
        }
        if (typeof msg.id === 'number' && this.workerPending.has(msg.id)) {
          const p = this.workerPending.get(msg.id)
          this.workerPending.delete(msg.id)
          clearTimeout(p.timer)
          p.resolve(msg)
        }
      })

      child.stderr.on('data', d => {
        const txt = d.toString('utf8').trim()
        if (txt) console.log('[WinOCR]', txt)
      })

      child.on('exit', () => {
        clearTimeout(startTimer)
        if (this.worker === child) {
          this.worker = null
          this.workerReady = false
        }
        for (const [, p] of this.workerPending) {
          clearTimeout(p.timer)
          p.resolve({ ok: false, error: 'OCR 服务已退出' })
        }
        this.workerPending.clear()
        finishStart(false)
      })

      child.on('error', () => {
        clearTimeout(startTimer)
        finishStart(false)
      })
    })
    return this.workerStarting
  }

  async _callWorker(payload, timeoutMs = 20000) {
    const child = await this._ensureWorker()
    if (!child || !child.stdin?.writable) {
      return { ok: false, code: 'NO_WORKER', error: 'Windows OCR 服务不可用' }
    }
    const id = ++this.workerSeq
    return new Promise(resolve => {
      const timer = setTimeout(() => {
        this.workerPending.delete(id)
        resolve({ ok: false, error: 'OCR 识别超时' })
      }, timeoutMs)
      this.workerPending.set(id, { resolve, timer })
      try {
        child.stdin.write(JSON.stringify({ ...payload, id }) + '\n', 'utf8')
      } catch (e) {
        clearTimeout(timer)
        this.workerPending.delete(id)
        resolve({ ok: false, error: e?.message || '写入 OCR 请求失败' })
      }
    })
  }

  async status() {
    if (!this.isWorkerAvailable) {
      return {
        granted: false,
        mode: 'win-winrt-ocr',
        platform: process.platform,
        language: '',
        availableLanguages: [],
        needsLanguagePack: false
      }
    }
    const res = await this._callWorker({ cmd: 'status' }, 10000)
    return {
      granted: !!res?.granted,
      mode: 'win-winrt-ocr',
      platform: 'win32',
      language: res?.language || '',
      availableLanguages: Array.isArray(res?.availableLanguages) ? res.availableLanguages : [],
      needsLanguagePack: !res?.granted && res?.code === 'NO_OCR_LANG'
    }
  }

  async _runOcrFromBuffer(buf, fallbackW = 0, fallbackH = 0) {
    const tmpFile = join(this._ensureTempDir(), `shot-${Date.now()}-${crypto.randomUUID().slice(0, 6)}.png`)
    writeFileSync(tmpFile, buf)
    try {
      const res = await this._callWorker({ cmd: 'ocr', imagePath: tmpFile }, 25000)
      if (!res?.ok) {
        return { ok: false, code: res?.code, error: res?.error || '识别失败', sentences: [] }
      }
      const w = res.width || fallbackW
      const h = res.height || fallbackH
      const sentences = winOcrLinesToSentences(res.lines || [], w, h)
      return { ok: true, language: res.language || '', width: w, height: h, sentences }
    } finally {
      try { unlinkSync(tmpFile) } catch {}
    }
  }

  async _runOcrFromDataUrl(dataUrl) {
    const m = String(dataUrl).match(/^data:image\/[a-z0-9+.-]+;base64,(.+)$/i)
    if (!m) return { ok: false, error: '无效的图片数据', sentences: [] }
    const buf = Buffer.from(m[1], 'base64')
    return this._runOcrFromBuffer(buf)
  }

  _closeOverlay() {
    const win = this.overlay
    this.overlay = null
    this.activeSession = null
    if (win && !win.isDestroyed()) {
      try { win.close() } catch {}
    }
    this._cleanTempDir()
  }

  cancel() {
    this._closeOverlay()
  }

  dispose() {
    this.workerStopping = true
    this._closeOverlay()
    if (this.worker) {
      const w = this.worker
      this.worker = null
      this.workerReady = false
      try { w.stdin.write(JSON.stringify({ id: ++this.workerSeq, cmd: 'quit' }) + '\n') } catch {}
      setTimeout(() => { try { w.kill() } catch {} }, 250)
    }
  }

  _createOverlayWindow(display) {
    const { bounds } = display
    const win = new BrowserWindow({
      x: bounds.x,
      y: bounds.y,
      width: bounds.width,
      height: bounds.height,
      frame: false,
      transparent: false,
      backgroundColor: '#212121',
      alwaysOnTop: true,
      skipTaskbar: true,
      resizable: false,
      movable: false,
      fullscreenable: false,
      show: false,
      webPreferences: {
        preload: join(__dirname, 'capture-overlay-preload.cjs'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: false
      }
    })
    win.setAlwaysOnTop(true, 'screen-saver')
    win.on('closed', () => {
      if (this.overlay === win) {
        this.overlay = null
        this.activeSession = null
        this._cleanTempDir()
      }
    })
    this.overlay = win
    return win
  }

  async _openOverlayWithPayload(display, payload, ocrPromise) {
    const win = this._createOverlayWindow(display)
    const bundledOverlay = join(this.rootDir, 'dist-web', 'capture-overlay.html')
    const htmlFile = existsSync(bundledOverlay) ? bundledOverlay : join(__dirname, 'capture-overlay.html')
    await win.loadFile(htmlFile)
    if (win.isDestroyed() || this.overlay !== win) return
    win.webContents.send('win-capture:init', payload)
    win.show()
    win.focus()

    if (ocrPromise) {
      const ocr = await ocrPromise
      if (!win.isDestroyed() && this.overlay === win) {
        win.webContents.send('win-capture:ocr-result', ocr)
      }
    }
  }

  async start({ mode = 'scan', imagePath = null, excludePid = null } = {}) {
    if (this.overlay) {
      this.cancel()
      return false
    }
    const cursor = screen.getCursorScreenPoint()
    const display = screen.getDisplayNearestPoint(cursor) || screen.getPrimaryDisplay()
    const scale = display.scaleFactor || 1

    try {
      if (mode === 'practice') {
        const origin = { appName: 'NoefLare 练习', title: 'NoefLare 练习', processName: '', sourceType: 'image' }
        this.activeSession = { display, origin }
        await this._openOverlayWithPayload(display, {
          mode: 'practice',
          full: false,
          source: 'NoefLare 练习',
          origin,
          ocrAvailable: this.isWorkerAvailable
        }, null)
        return true
      }

      if (mode === 'image' && imagePath) {
        const img = nativeImage.createFromPath(imagePath)
        if (img.isEmpty()) {
          this.onError?.('无法读取所选图片')
          return false
        }
        const size = img.getSize()
        const png = img.toPNG()
        const name = basename(imagePath)
        const origin = { appName: name, title: name, processName: '', sourceType: 'image' }
        this.activeSession = { display, origin }
        const ocrPromise = this._runOcrFromBuffer(png, size.width, size.height)
        await this._openOverlayWithPayload(display, {
          mode: 'image',
          full: false,
          dataUrl: `data:image/png;base64,${png.toString('base64')}`,
          width: size.width,
          height: size.height,
          source: name,
          origin
        }, ocrPromise)
        return true
      }

      if (mode === 'pick') {
        const sources = await desktopCapturer.getSources({
          types: ['screen', 'window'],
          thumbnailSize: { width: 480, height: 300 },
          fetchWindowIcons: true
        })
        const items = sources
          .filter(s => !s.thumbnail.isEmpty() && !/^(Susie|NoefLare)/i.test(s.name))
          .map(s => ({
            id: s.id,
            name: s.name || (s.id.startsWith('screen:') ? '屏幕' : '窗口'),
            isScreen: s.id.startsWith('screen:'),
            thumb: s.thumbnail.toDataURL()
          }))
        this.activeSession = { display, origin: { appName: '燃料捕捉', title: '', processName: '', sourceType: 'screen' } }
        await this._openOverlayWithPayload(display, {
          mode: 'pick',
          full: false,
          sources: items
        }, null)
        return true
      }

      // Default: 'scan' — capture foreground window origin BEFORE covering screen
      let origin = { appName: '', title: '', processName: '', sourceType: 'screen' }
      if (this.isWorkerAvailable) {
        const origRes = await this._callWorker({ cmd: 'origin', excludePid: excludePid || process.pid }, 1500)
        if (origRes?.ok) {
          origin = {
            appName: origRes.appName || '',
            title: origRes.title || '',
            processName: origRes.processName || '',
            sourceType: classifySourceType(origRes.appName || '', '')
          }
        }
      }
      // Give the host window a moment to finish hiding
      await new Promise(r => setTimeout(r, 150))

      const sources = await desktopCapturer.getSources({
        types: ['screen'],
        thumbnailSize: {
          width: Math.round(display.bounds.width * scale),
          height: Math.round(display.bounds.height * scale)
        }
      })
      const match = sources.find(s => String(s.display_id) === String(display.id)) || sources[0]
      if (!match || match.thumbnail.isEmpty()) {
        this.onError?.('无法截取当前屏幕画面')
        return false
      }
      const size = match.thumbnail.getSize()
      const png = match.thumbnail.toPNG()
      this.activeSession = { display, origin }
      const ocrPromise = this._runOcrFromBuffer(png, size.width, size.height)
      await this._openOverlayWithPayload(display, {
        mode: 'scan',
        full: true,
        dataUrl: `data:image/png;base64,${png.toString('base64')}`,
        width: size.width,
        height: size.height,
        source: origin.appName || '燃料捕捉',
        origin
      }, ocrPromise)
      return true
    } catch (e) {
      this._closeOverlay()
      this.onError?.(e?.message || '启动燃料捕捉失败')
      return false
    }
  }
}
