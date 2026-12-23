import { app, BrowserWindow, ipcMain, globalShortcut, dialog, shell, clipboard, Menu, Tray, nativeImage, safeStorage } from 'electron'
import { existsSync, mkdirSync, readFileSync, writeFileSync, renameSync, readdirSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import crypto from 'node:crypto'
import { HearthHost } from './hearth-host.mjs'
import { FuelCaptureBridge } from './capture-bridge.mjs'

const __dirname = dirname(fileURLToPath(import.meta.url))
const ROOT_DIR = join(__dirname, '..')
const DATA_DIR = process.env.NOEFLARE_DATA_DIR || join(app.getPath('appData'), 'ShijuLocal')
const DESK_DIR = join(DATA_DIR, 'Desk06')
const CLIPS_FILE = join(DATA_DIR, 'clips.json')
const DRAFTS_FILE = join(DESK_DIR, 'drafts.json')
const PREFS_FILE = join(DATA_DIR, 'prefs.json')
const LAYOUT_FILE = join(DATA_DIR, 'layout.json')
const SECRETS_FILE = join(DATA_DIR, 'secrets.json')
const LEGACY_SHIJULOCAL = join(app.getPath('appData'), 'ShijuLocal')

// Allow V3 splash stereo soundtrack to autoplay cleanly on app launch
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required')

const isSmokeMode = process.argv.includes('--smoke-capture')
if (!isSmokeMode && !app.requestSingleInstanceLock()) {
  app.quit()
  process.exit(0)
}
app.on('second-instance', () => {
  if (mainWindow && !mainWindow.isDestroyed()) {
    if (mainWindow.isMinimized()) mainWindow.restore()
    mainWindow.show()
    mainWindow.focus()
  }
})

mkdirSync(DESK_DIR, { recursive: true })

// ---------------- Seed realistic starter data (only on truly empty data dir) ----------------
function seedIfNeeded() {
  if (existsSync(CLIPS_FILE) || existsSync(DRAFTS_FILE)) return
  if (true) {
    const now = Date.now()
    const q1 = crypto.randomUUID()
    const q2 = crypto.randomUUID()
    const q3 = crypto.randomUUID()
    const q4 = crypto.randomUUID()
    const q5 = crypto.randomUUID()
    const starterClips = [
      {
        id: q1,
        text: '好的 AI 创作工具不是把聊天框塞进编辑器的侧边栏，而是让对话成为调度中枢，让文章、语料和网页在右侧工作台同频呼吸。',
        context: '在重新审视桌面端 AI 写作工具时，我们发现大多数产品犯了同一个错：把 AI 当作旧编辑器的挂件。好的 AI 创作工具不是把聊天框塞进编辑器的侧边栏，而是让对话成为调度中枢，让文章、语料和网页在右侧工作台同频呼吸。',
        note: '这篇稿子的核心论点，可以放在开头破题',
        source: '网页阅读',
        sourceType: 'web',
        originApp: 'NoefLare 内置浏览器',
        originTitle: 'AI-Native 创作工具的界面演进笔记',
        originUrl: 'https://example.com/ai-native-writing-ux',
        originBundleID: '',
        form: '小句',
        topic: 'AI-Native 产品',
        createdAt: now - 1000 * 60 * 12
      },
      {
        id: q2,
        text: '拖拽一句语料到正文两个字之间时，能实时看到竖向插入光标，松手后自动带上可回溯的引用下划线与「已用」徽章。',
        context: '写作最怕打断节奏。拖拽一句语料到正文两个字之间时，能实时看到竖向插入光标，松手后自动带上可回溯的引用下划线与「已用」徽章。这就是语料库与编辑器之间最迷人的物理手感。',
        note: '保留右栏左右分屏（语料 | 正文）的核心理由！',
        source: '燃料捕捉',
        sourceType: 'screen',
        originApp: 'NoefLare',
        originTitle: 'NoefLare 0.6 交互实测',
        originUrl: '',
        originBundleID: '',
        form: '小句',
        topic: 'AI-Native 产品',
        createdAt: now - 1000 * 60 * 35
      },
      {
        id: q3,
        text: '用 Electron 做跨平台外壳，同时在 macOS 下挂载原生 Swift Vision OCR 燃料捕捉助手，就能兼顾多平台与零延迟系统级手感。',
        context: '架构选型上不必二选一：用 Electron 做跨平台外壳，同时在 macOS 下挂载原生 Swift Vision OCR 燃料捕捉助手，就能兼顾多平台与零延迟系统级手感。这正是 Cindy 和 DeepSeek Harness 的成熟路线。',
        note: '对比 Native vs Electron 架构时用',
        source: 'ChatGPT',
        sourceType: 'ai',
        originApp: 'ChatGPT',
        originTitle: 'Electron 与原生能力混合架构讨论',
        originUrl: 'https://chatgpt.com/',
        originBundleID: '',
        form: '小句',
        topic: '架构设计',
        createdAt: now - 1000 * 60 * 90
      },
      {
        id: q4,
        text: '当阅读网页和写作都在同一个右侧工作台里发生，鼠标划选文字即可零错字提取原文、上下文与出处链接，不再被 OCR 截断困扰。',
        context: '以前跨应用截屏识字容易把行首字母截断。当阅读网页和写作都在同一个右侧工作台里发生，鼠标划选文字即可零错字提取原文、上下文与出处链接，不再被 OCR 截断困扰。',
        note: '',
        source: '网页阅读',
        sourceType: 'web',
        originApp: 'NoefLare 内置浏览器',
        originTitle: '从截屏 OCR 到内置浏览器 DOM 摘录',
        originUrl: 'https://developer.mozilla.org/',
        originBundleID: '',
        form: '小句',
        topic: 'AI-Native 产品',
        createdAt: now - 1000 * 60 * 60 * 22
      },
      {
        id: q5,
        text: '一个意图，全局只保留一个入口按钮——砍掉重复入口，界面才会有呼吸感。',
        context: '减法比加法难十倍。一个意图，全局只保留一个入口按钮——砍掉重复入口，界面才会有呼吸感。',
        note: 'UI 大瘦身原则',
        source: '燃料捕捉',
        sourceType: 'screen',
        originApp: 'Cindy',
        originTitle: '设计评审记录',
        originUrl: '',
        originBundleID: '',
        form: '小句',
        topic: '界面极简',
        createdAt: now - 1000 * 60 * 60 * 26
      }
    ]
    writeAtomic(CLIPS_FILE, starterClips)

    if (!existsSync(DRAFTS_FILE)) {
      const workId = crypto.randomUUID()
      const starterDrafts = {
        schema: 1,
        active: workId,
        works: [
          {
            id: workId,
            title: '为什么新一代 AI 写作工具需要「左对话 + 右双栏画布」',
            kind: 'article',
            status: 'draft',
            topic: 'AI-Native 产品',
            folder: '',
            updatedAt: now - 1000 * 60 * 5,
            openedAt: now - 1000 * 60 * 5,
            sources: {
              [q1]: starterClips[0],
              [q2]: starterClips[1]
            },
            versions: [],
            doc: {
              type: 'doc',
              content: [
                {
                  type: 'paragraph',
                  content: [
                    { type: 'text', text: '做完 0.6 版本之后，我一直在反复追问自己一个问题：为什么把编辑器、语料库和 AI 并排摆在桌面上，用起来反而既不像极致的纯写作软件，也不像真正的 AI-Native 产品？' }
                  ]
                },
                {
                  type: 'paragraph',
                  content: [
                    { type: 'text', text: '直到把主次关系反转过来才想明白：' },
                    {
                      type: 'text',
                      text: starterClips[0].text,
                      marks: [{ type: 'shijuMark', attrs: { qid: q1 } }]
                    }
                  ]
                },
                {
                  type: 'heading',
                  attrs: { level: 2 },
                  content: [{ type: 'text', text: '右栏可合可分：保留最有魔力的拖拽手感' }]
                },
                {
                  type: 'paragraph',
                  content: [
                    { type: 'text', text: '把文章、语料和内置浏览器收进右侧统一工作台后，平时一栏清爽切换；需要对照素材码字时，一键开启「左右分屏」：' },
                    {
                      type: 'text',
                      text: starterClips[1].text,
                      marks: [{ type: 'shijuMark', attrs: { qid: q2 } }]
                    },
                    { type: 'text', text: ' 你可以现在就试试：把右侧语料栏里的任意卡片直接拖到这句话中间，或者把鼠标悬停在「已用」徽章上看看正文联动高亮。' }
                  ]
                }
              ]
            }
          }
        ]
      }
      writeAtomic(DRAFTS_FILE, starterDrafts)
    }
  }
}

function writeAtomic(filePath, obj) {
  mkdirSync(dirname(filePath), { recursive: true })
  const tmp = filePath + '.tmp.' + process.pid + '.' + Date.now()
  writeFileSync(tmp, JSON.stringify(obj, null, 2), 'utf8')
  renameSync(tmp, filePath)
}

function readJson(filePath, fallback) {
  try {
    if (!existsSync(filePath)) return fallback
    return JSON.parse(readFileSync(filePath, 'utf8'))
  } catch {
    return fallback
  }
}

// Convert ShijuLocal Swift clips.json (Apple CoreData epoch or ISO/timestamp) safely to JS format
function normalizeClip(c) {
  let createdAt = Number(c.createdAt)
  if (!createdAt && typeof c.date === 'number') {
    // Swift JSONEncoder default Date encoding is seconds since 2001-01-01 (978307200)
    createdAt = (c.date + 978307200) * 1000
  }
  if (!createdAt || Number.isNaN(createdAt)) createdAt = Date.now()
  return {
    id: String(c.id || crypto.randomUUID()),
    text: String(c.text || ''),
    source: String(c.source || '燃料捕捉'),
    context: String(c.context || ''),
    note: String(c.note || ''),
    form: c.form || '',
    topic: c.topic || '',
    originTitle: String(c.originTitle || ''),
    originUrl: String(c.originUrl || ''),
    originApp: String(c.originApp || ''),
    originBundleID: String(c.originBundleID || ''),
    sourceType: String(c.sourceType || 'screen'),
    createdAt
  }
}

function loadClips() {
  const raw = readJson(CLIPS_FILE, [])
  return Array.isArray(raw) ? raw.map(normalizeClip) : []
}

function saveClips(clips) {
  writeAtomic(CLIPS_FILE, clips)
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('clips:updated', clips)
  }
}

function loadPrefs() {
  return {
    startup: 'split',
    icon: 'core',
    displayName: '本地用户',
    engine: 'magpie',
    ...readJson(PREFS_FILE, {})
  }
}

function loadLayout() {
  return readJson(LAYOUT_FILE, {})
}

function getSecret(provider) {
  const secrets = readJson(SECRETS_FILE, {})
  const enc = secrets[provider]
  if (!enc) return null
  try {
    if (safeStorage.isEncryptionAvailable()) {
      return safeStorage.decryptString(Buffer.from(enc, 'base64'))
    }
    return enc
  } catch {
    return null
  }
}

function setSecret(provider, value) {
  const secrets = readJson(SECRETS_FILE, {})
  if (!value) delete secrets[provider]
  else secrets[provider] = safeStorage.isEncryptionAvailable()
    ? safeStorage.encryptString(value).toString('base64')
    : value
  writeAtomic(SECRETS_FILE, secrets)
}

// ---------------- App State ----------------
let mainWindow = null
let tray = null
let hearth = null
let captureBridge = null
let undoCaptureIds = []
let obsidianVault = readJson(PREFS_FILE, {}).obsidianVault || ''

function sendAppEvent(type, payload = {}) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('app:event', { type, ...payload })
  }
}

function igniteFeedback() {
  sendAppEvent('ignite')
}

function addClipObject(input) {
  const clip = normalizeClip({
    id: input.id || crypto.randomUUID(),
    text: String(input.text || '').trim(),
    note: String(input.note || ''),
    source: input.source || (input.sourceType === 'web' ? '网页阅读' : input.sourceType === 'manual' ? '手动录入' : '燃料捕捉'),
    context: String(input.context || ''),
    sourceType: input.sourceType || 'screen',
    originApp: String(input.originApp || ''),
    originTitle: String(input.originTitle || ''),
    originUrl: String(input.originUrl || ''),
    originBundleID: String(input.originBundleID || ''),
    form: input.form || '',
    topic: input.topic || '',
    createdAt: input.createdAt || Date.now()
  })
  if (!clip.text) return { ok: false, clip: null }
  const clips = loadClips()
  const dup = clips.find(x => x.text === clip.text && x.source === clip.source && x.originUrl === clip.originUrl)
  if (dup) return { ok: false, clip: dup }
  clips.unshift(clip)
  saveClips(clips)
  undoCaptureIds.push(clip.id)
  if (undoCaptureIds.length > 25) undoCaptureIds.shift()
  igniteFeedback()
  return { ok: true, clip }
}

function ensureHearth() {
  if (hearth) return hearth
  hearth = new HearthHost({
    rootDir: ROOT_DIR,
    dataDir: DATA_DIR,
    getCredential: (provider) => getSecret(provider),
    deliver: (msg) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('hearth:message', msg)
      }
    }
  })
  hearth.start()
  return hearth
}

function ensureCaptureBridge() {
  if (captureBridge) return captureBridge
  captureBridge = new FuelCaptureBridge({
    rootDir: ROOT_DIR,
    onClip: (clip) => {
      const { ok, clip: saved } = addClipObject(clip)
      if (ok) {
        sendAppEvent('toast', { message: `🔥 已收录燃料：${saved.text.slice(0, 22)}${saved.text.length > 22 ? '…' : ''}` })
      }
    },
    onUndo: (id) => {
      const clips = loadClips().filter(x => x.id !== id)
      saveClips(clips)
      sendAppEvent('toast', { message: '已撤销上一条捕捉' })
    },
    onDone: (message) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        if (mainWindow.isMinimized()) mainWindow.restore()
        mainWindow.show()
        mainWindow.focus()
      }
      if (message) sendAppEvent('toast', { message })
    },
    onError: (message) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.show()
        mainWindow.focus()
      }
      sendAppEvent('toast', { message })
    }
  })
  return captureBridge
}

function createWindow() {
  const isMac = process.platform === 'darwin'
  mainWindow = new BrowserWindow({
    width: 1420,
    height: 880,
    minWidth: 960,
    minHeight: 600,
    title: 'NoefLare',
    backgroundColor: '#070812',
    titleBarStyle: isMac ? 'hiddenInset' : 'default',
    trafficLightPosition: isMac ? { x: 14, y: 14 } : undefined,
    webPreferences: {
      preload: join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      webviewTag: true,
      sandbox: false
    }
  })

  // Keep <webview> popups inside our app instead of opening stray Electron windows
  mainWindow.webContents.on('did-attach-webview', (_event, wc) => {
    wc.setWindowOpenHandler(({ url }) => {
      if (/^https?:\/\//i.test(url)) {
        sendAppEvent('browser-open-url', { url })
      }
      return { action: 'deny' }
    })
  })

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) shell.openExternal(url)
    return { action: 'deny' }
  })

  const htmlFile = join(ROOT_DIR, 'dist-web', 'index.html')
  mainWindow.loadFile(htmlFile)

  // Optional visual & functional self-check when launched with --smoke-capture <dir>
  const smokeIdx = process.argv.indexOf('--smoke-capture')
  if (smokeIdx >= 0 && process.argv[smokeIdx + 1]) {
    const outDir = process.argv[smokeIdx + 1]
    mkdirSync(outDir, { recursive: true })
    const errors = []
    mainWindow.webContents.on('console-message', (_e, level, msg) => {
      if (level >= 2) {
        errors.push(msg)
        console.log('[RENDERER_ERR]', msg)
      }
    })
    mainWindow.webContents.once('did-finish-load', async () => {
      const wait = ms => new Promise(r => setTimeout(r, ms))
      const snap = async name => {
        await wait(450)
        const img = await mainWindow.webContents.capturePage()
        writeFileSync(join(outDir, name), img.toPNG())
      }
      try {
        // 0. Capture V3 splash screen while open-eyed flame spirit & environment check are visible (~2.6s)
        await wait(2600)
        await snap('v3-00-splash.png')

        // Wait for ready + Hearth connect AND splash fadeout completion
        for (let i = 0; i < 60; i++) {
          const done = await mainWindow.webContents.executeJavaScript('document.body.dataset.ready === "true" && !document.querySelector(\'canvas[role="status"]\')')
          if (done) break
          await wait(250)
        }
        await wait(500)
        mainWindow.setSize(1280, 800)
        await wait(400)

        const metrics = await mainWindow.webContents.executeJavaScript(`(() => {
          const vw = window.innerWidth;
          const outBtn = document.getElementById('output')?.getBoundingClientRect();
          const studio = document.getElementById('studio')?.getBoundingClientRect();
          const lib = document.getElementById('library')?.getBoundingClientRect();
          const sideBrandImg = document.querySelector('.nf-side-brand img');
          const emptyLogoImg = document.querySelector('.nf-empty-logo');
          return {
            vw,
            outputRight: outBtn ? Math.round(outBtn.right) : 0,
            outputNotClipped: outBtn ? outBtn.right <= vw + 1 : false,
            studioLeft: studio ? Math.round(studio.left) : 0,
            libLeft: lib ? Math.round(lib.left) : 0,
            editorIsLeftOfCorpus: studio && lib ? studio.left < lib.left : false,
            hasSideBrandIcon: !!sideBrandImg,
            hasEmptyLogoIcon: !!emptyLogoImg,
            splashStillOpen: !!document.querySelector('canvas[role="status"]'),
            refs: document.getElementById('refs')?.textContent || '',
            quotesCount: document.querySelectorAll('#library article').length,
            usedBadges: document.querySelectorAll('#library .used-badge:not([hidden])').length,
            shijuMarks: document.querySelectorAll('#body .shiju-mark').length
          };
        })()`)
        await snap('v3-01-workspace-icons.png')

        // 2. Collapse AI chat into Codex nav pill
        await mainWindow.webContents.executeJavaScript(`(() => {
          const btn = document.querySelector('.nf-center-head button[title*="收缩为顶栏"]');
          btn?.click();
        })()`)
        await wait(400)
        const pillVisible = await mainWindow.webContents.executeJavaScript(`!!document.querySelector('.nf-pill-chat')`)
        await snap('v3-02-chat-collapsed.png')

        console.log('SMOKE_V3_REPORT=' + JSON.stringify({
          ok: errors.length === 0 && metrics.outputNotClipped && metrics.editorIsLeftOfCorpus && metrics.hasSideBrandIcon && !metrics.splashStillOpen && pillVisible,
          metrics, pillVisible, errors
        }))
      } catch (e) {
        console.error('SMOKE_FAILED', e)
      } finally {
        app.quit()
      }
    })
  }

  mainWindow.on('closed', () => {
    mainWindow = null
  })
}

function setupTrayAndShortcuts() {
  try {
    const iconPath = join(ROOT_DIR, 'assets', 'NoefLare-Icons', 'png', 'core', 'ember', 'icon-48.png')
    if (existsSync(iconPath)) {
      const img = nativeImage.createFromPath(iconPath).resize({ width: 18, height: 18 })
      tray = new Tray(img)
      tray.setToolTip('NoefLare · 思维燃烧')
      const menu = Menu.buildFromTemplate([
        { label: '打开 NoefLare 工作台', click: () => { mainWindow?.show(); mainWindow?.focus() } },
        { type: 'separator' },
        { label: '燃料捕捉 (⌥⇧S)', click: () => triggerCapture('scan') },
        { label: '选择窗口/屏幕捕捉…', click: () => triggerCapture('pick') },
        { label: '试用连摘 (体验原生 OCR)', click: () => triggerCapture('practice') },
        { label: '打开图片识字…', click: () => pickImageForCapture() },
        { type: 'separator' },
        { label: '搜索语料 (⌥⇧L)', click: () => { mainWindow?.show(); mainWindow?.focus(); sendAppEvent('focus-search') } },
        { type: 'separator' },
        { label: '退出 NoefLare', click: () => app.quit() }
      ])
      tray.setContextMenu(menu)
    }
  } catch (e) {
    console.log('[Tray skipped]', e.message)
  }

  // Register prototype shortcuts (avoid clashing if production NoefLare already owns ⌥⇧S — try primary, fallback gracefully)
  try {
    const okS = globalShortcut.register('Alt+Shift+S', () => triggerCapture('scan'))
    if (!okS) {
      globalShortcut.register('CommandOrControl+Shift+E', () => triggerCapture('scan'))
      console.log('[Shortcut] Alt+Shift+S occupied by existing app; bound Cmd/Ctrl+Shift+E for prototype capture')
    }
    globalShortcut.register('Alt+Shift+L', () => {
      if (!mainWindow) createWindow()
      mainWindow.show()
      mainWindow.focus()
      sendAppEvent('focus-search')
    })
  } catch (e) {
    console.log('[Shortcut error]', e.message)
  }
}

function triggerCapture(mode = 'scan', imagePath = null) {
  const bridge = ensureCaptureBridge()
  if ((mode === 'scan' || mode === 'pick') && mainWindow && mainWindow.isFocused()) {
    mainWindow.hide()
  }
  bridge.start({ mode, imagePath, excludePid: process.pid })
}

async function pickImageForCapture() {
  const res = await dialog.showOpenDialog(mainWindow, {
    title: '选择一张包含文字的图片进行识字摘录',
    properties: ['openFile'],
    filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp', 'heic', 'bmp', 'gif', 'tiff'] }]
  })
  if (res.canceled || !res.filePaths[0]) return false
  triggerCapture('image', res.filePaths[0])
  return true
}

// ---------------- IPC Handlers (Full compatibility with NoefLare 0.6 + Electron extensions) ----------------
ipcMain.handle('window:control', (_e, action) => {
  if (!mainWindow) return false
  if (action === 'minimize') mainWindow.minimize()
  else if (action === 'maximize') mainWindow.isMaximized() ? mainWindow.unmaximize() : mainWindow.maximize()
  else if (action === 'close') mainWindow.close()
  return true
})

ipcMain.handle('shiju:op', async (_event, body = {}) => {
  const op = body.op
  switch (op) {
    case 'hearth': {
      const h = ensureHearth()
      try {
        h.sendFromWeb(body.message)
        return true
      } catch (err) {
        if (body.message?.id) h.reject(body.message.id, err)
        return false
      }
    }
    case 'hearthHome':
      return ensureHearth().home()

    case 'hearthPick': {
      const create = !!body.create
      const res = await dialog.showOpenDialog(mainWindow, {
        title: create ? '选择新创作空间的存放位置' : '打开已有文件夹作为创作空间',
        properties: ['openDirectory', 'createDirectory']
      })
      if (res.canceled || !res.filePaths[0]) return null
      return ensureHearth().authorize(res.filePaths[0], body.name, create)
    }

    case 'load':
      return {
        quotes: loadClips(),
        db: readJson(DRAFTS_FILE, { schema: 1, works: [], active: '' }),
        layout: loadLayout(),
        workspace: { root: join(DATA_DIR, 'Spaces', '日常散稿'), files: [] },
        prefs: loadPrefs()
      }

    case 'ready':
      return true

    case 'save':
      if (!body.db || !Array.isArray(body.db.works)) throw new Error('作品数据不完整。')
      writeAtomic(DRAFTS_FILE, body.db)
      return true

    case 'layout': {
      const next = { ...loadLayout(), ...(body.layout || {}) }
      writeAtomic(LAYOUT_FILE, next)
      return true
    }

    case 'preferences': {
      const prev = loadPrefs()
      const next = { ...prev, ...body }
      delete next.op
      writeAtomic(PREFS_FILE, next)
      if (process.platform === 'darwin' && app.dock) {
        const iconName = next.icon === 'match' ? 'match' : 'core'
        const p = join(ROOT_DIR, 'assets', 'NoefLare-Icons', 'png', iconName, 'ember', 'icon-512.png')
        if (existsSync(p)) app.dock.setIcon(nativeImage.createFromPath(p))
      }
      return true
    }

    case 'storeSuggestion': {
      const { ok } = addClipObject(body)
      return ok
    }

    case 'update': {
      const clips = loadClips()
      const idx = clips.findIndex(x => x.id === body.id)
      if (idx < 0) throw new Error('未找到这条摘录。')
      const updated = normalizeClip({ ...clips[idx], ...body })
      clips[idx] = updated
      saveClips(clips)
      return updated
    }

    case 'remove': {
      const clips = loadClips().filter(x => x.id !== body.id)
      saveClips(clips)
      return true
    }

    case 'origin': {
      const clips = loadClips()
      const clip = clips.find(x => x.id === body.id)
      if (!clip) return false
      if (/^https?:\/\//i.test(clip.originUrl)) {
        // Open directly inside our right-pane built-in browser!
        sendAppEvent('browser-open-url', { url: clip.originUrl, switchTab: true })
        return true
      }
      return false
    }

    case 'copy':
      if (typeof body.text !== 'string') return false
      clipboard.writeText(body.text)
      return true

    case 'write': {
      const text = String(body.text || '')
      if (!text) return false
      const safeTitle = String(body.title || '未命名').replace(/[/:\\]/g, '-').slice(0, 60) + '.md'
      if (body.vault) {
        let dir = obsidianVault
        if (!dir || !existsSync(dir)) {
          const picked = await dialog.showOpenDialog(mainWindow, {
            title: '选择 Obsidian 导出文件夹',
            properties: ['openDirectory', 'createDirectory']
          })
          if (picked.canceled || !picked.filePaths[0]) return false
          dir = picked.filePaths[0]
          obsidianVault = dir
          writeAtomic(PREFS_FILE, { ...loadPrefs(), obsidianVault: dir })
        }
        const unique = safeTitle.replace(/\.md$/, '') + '-' + crypto.randomUUID().slice(0, 6) + '.md'
        writeFileSync(join(dir, unique), text, 'utf8')
        return true
      }
      const saved = await dialog.showSaveDialog(mainWindow, {
        title: '导出 Markdown',
        defaultPath: safeTitle
      })
      if (saved.canceled || !saved.filePath) return false
      writeFileSync(saved.filePath, text, 'utf8')
      return true
    }

    case 'export': {
      const ids = new Set(Array.isArray(body.ids) ? body.ids : [])
      const clips = loadClips().filter(x => ids.has(x.id))
      if (!clips.length) return false
      const md = clips.map(q => [
        '> ' + q.text.replaceAll('\n', '\n> '),
        q.note ? '备注　' + q.note : '',
        [q.originTitle || q.source, q.originUrl].filter(Boolean).join(' · ')
      ].filter(Boolean).join('\n\n')).join('\n\n---\n\n')
      const saved = await dialog.showSaveDialog(mainWindow, {
        title: '导出语料为 Markdown',
        defaultPath: 'NoefLare-语料摘录.md'
      })
      if (saved.canceled || !saved.filePath) return false
      writeFileSync(saved.filePath, md, 'utf8')
      return true
    }

    case 'importLegacyClips': {
      // Safe READ-ONLY copy from production ShijuLocal/clips.json into isolated prototype
      const legacyFile = join(LEGACY_SHIJULOCAL, 'clips.json')
      if (!existsSync(legacyFile)) return { imported: 0, message: '未找到本机原有 ShijuLocal 语料库' }
      const raw = readJson(legacyFile, [])
      if (!Array.isArray(raw)) return { imported: 0, message: '原有语料格式不可解析' }
      const existing = loadClips()
      let imported = 0
      for (const item of raw) {
        const c = normalizeClip(item)
        if (!c.text) continue
        if (!existing.some(e => e.id === c.id || (e.text === c.text && e.source === c.source))) {
          existing.push(c)
          imported++
        }
      }
      existing.sort((a, b) => b.createdAt - a.createdAt)
      saveClips(existing)
      return { imported, total: existing.length }
    }

    case 'captureStatus': {
      const st = await ensureCaptureBridge().status()
      return st.granted
    }
    case 'captureInfo':
      return await ensureCaptureBridge().status()
    case 'captureRequest':
      await ensureCaptureBridge().requestPermission()
      return true
    case 'captureSettings':
      if (process.platform === 'darwin') {
        shell.openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture')
      }
      return true
    case 'revealApp':
      shell.showItemInFolder(app.isPackaged ? dirname(dirname(dirname(process.execPath))) : ROOT_DIR)
      return true
    case 'scan':
      triggerCapture('scan')
      return true
    case 'pickScreen':
      triggerCapture('pick')
      return true
    case 'practice':
      triggerCapture('practice')
      return true
    case 'image':
      return await pickImageForCapture()
    case 'undoCapture': {
      const id = undoCaptureIds.pop()
      if (!id) return false
      saveClips(loadClips().filter(x => x.id !== id))
      return true
    }
    case 'previewIgnition':
      igniteFeedback()
      return true
    case 'folder':
      shell.openPath(DATA_DIR)
      return true
    case 'vault': {
      const picked = await dialog.showOpenDialog(mainWindow, {
        title: '选择 Obsidian 目录',
        properties: ['openDirectory', 'createDirectory']
      })
      if (!picked.canceled && picked.filePaths[0]) {
        obsidianVault = picked.filePaths[0]
        writeAtomic(PREFS_FILE, { ...loadPrefs(), obsidianVault })
      }
      return true
    }
    case 'workspaceState':
      return { root: join(DATA_DIR, 'Spaces', '日常散稿'), files: [] }
    case 'workspaceReveal':
      shell.openPath(join(DATA_DIR, 'Spaces'))
      return true
    case 'workspaceChoose':
      return { root: join(DATA_DIR, 'Spaces', '日常散稿'), files: [] }
    case 'workspaceOpen': {
      const pick = await dialog.showOpenDialog(mainWindow, {
        title: body.directory ? '导入文件夹副本' : '导入文稿副本',
        properties: body.directory ? ['openDirectory'] : ['openFile'],
        filters: body.directory ? undefined : [{ name: 'Markdown / Text', extensions: ['md', 'markdown', 'txt'] }]
      })
      if (pick.canceled || !pick.filePaths[0]) return []
      const target = pick.filePaths[0]
      if (!body.directory) {
        return [{ folder: '', fileName: target.split(/[\\/]/).pop(), text: readFileSync(target, 'utf8') }]
      }
      const files = readdirSync(target).filter(f => /\.(md|markdown|txt)$/i.test(f)).slice(0, 50)
      return files.map(f => ({ folder: target.split(/[\\/]/).pop(), fileName: f, text: readFileSync(join(target, f), 'utf8') }))
    }
    case 'aiStatus': {
      const target = String(body.provider || 'deepseek')
      return {
        configured: !!getSecret(target),
        provider: target,
        statuses: {
          deepseek: !!getSecret('deepseek'),
          openai: !!getSecret('openai'),
          custom: !!getSecret('custom')
        }
      }
    }
    case 'aiSaveKey': {
      const target = String(body.provider || 'deepseek')
      setSecret(target, String(body.key || '').trim())
      return { configured: !!getSecret(target), provider: target }
    }
    case 'aiRemove': {
      const target = String(body.provider || 'deepseek')
      setSecret(target, '')
      return { configured: false, provider: target }
    }
    case 'aiTest': {
      const target = String(body.provider || 'deepseek')
      const key = getSecret(target)
      if (!key) throw new Error(`尚未配置 ${target} API 密钥`)
      let base = 'https://api.deepseek.com'
      if (target === 'openai') base = 'https://api.openai.com/v1'
      else if (target === 'custom') base = String(body.baseUrl || '').trim().replace(/\/+$/, '')
      if (!base) throw new Error('请先填写自定义 API 地址 (Base URL)')
      const resp = await fetch(`${base}/models`, {
        headers: { Authorization: 'Bearer ' + key }
      })
      if (!resp.ok) throw new Error(`${target} 鉴权失败（HTTP ${resp.status}）`)
      return { ok: true }
    }
    case 'theme':
      return true
    default:
      throw new Error('暂不支持此操作：' + op)
  }
})

// ---------------- App Lifecycle ----------------
app.setName('NoefLare')
app.whenReady().then(() => {
  seedIfNeeded()
  if (process.platform === 'darwin' && app.dock) {
    const iconPath = join(ROOT_DIR, 'assets', 'NoefLare-Icons', 'png', 'core', 'ember', 'icon-512.png')
    if (existsSync(iconPath)) app.dock.setIcon(nativeImage.createFromPath(iconPath))
  }
  ensureHearth()
  ensureCaptureBridge()
  createWindow()
  setupTrayAndShortcuts()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('will-quit', () => {
  globalShortcut.unregisterAll()
  captureBridge?.cancel()
  hearth?.stop()
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
