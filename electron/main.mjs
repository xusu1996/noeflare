import { app, autoUpdater, BrowserWindow, webContents, ipcMain, globalShortcut, dialog, shell, clipboard, Menu, Tray, nativeImage, nativeTheme, safeStorage, protocol, session } from 'electron'
import { spawn } from 'node:child_process'
import { createServer } from 'node:http'
import { existsSync, mkdirSync, readFileSync, writeFileSync, renameSync, readdirSync, copyFileSync, unlinkSync, statSync, realpathSync, watch, createReadStream } from 'node:fs'
import { readdir as readdirAsync, lstat as lstatAsync, rm as rmAsync } from 'node:fs/promises'
import { Readable } from 'node:stream'
import { createRequire } from 'node:module'
import { join, dirname, basename, extname, resolve, relative, isAbsolute } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath, pathToFileURL } from 'node:url'
import crypto from 'node:crypto'
import { HearthHost } from './hearth-host.mjs'
import { FuelCaptureBridge } from './capture-bridge.mjs'
import { seedStarterData } from './starter-seed.mjs'
import { CHANNEL_INFO } from './channel.mjs'
import { buildDocxBuffer } from './docx-exporter.mjs'
import { createUpdater } from './updater.mjs'

const __dirname = dirname(fileURLToPath(import.meta.url))
const ROOT_DIR = join(__dirname, '..')

// CRITICAL: Set app identity & userData BEFORE computing DEFAULT_DATA_DIR or requesting single-instance lock
// so dev/test channel never shares lock or userData with installed formal `Susie.app`!
app.setName(CHANNEL_INFO.channel !== 'release' ? 'Susie Dev' : CHANNEL_INFO.appName)
if (process.platform === 'win32') {
  app.setAppUserModelId(CHANNEL_INFO.appId)
}

const DEFAULT_DATA_DIR = join(app.getPath('appData'), CHANNEL_INFO.appName)
const DATA_DIR = process.env.SUSIE_DATA_DIR || process.env.NOEFLARE_DATA_DIR || DEFAULT_DATA_DIR
const RELEASE_DATA_DIR = join(app.getPath('appData'), 'Susie')
const DESK_DIR = join(DATA_DIR, 'Desk06')
const CORPUS_FILE = join(DATA_DIR, 'corpus.json')
const LEGACY_CLIPS_FILE = join(DATA_DIR, 'clips.json')
const LEGACY_FUEL_FILE = join(DATA_DIR, 'hearth', 'fuel.json')
const DRAFTS_FILE = join(DESK_DIR, 'drafts.json')
const PREFS_FILE = join(DATA_DIR, 'prefs.json')
const LAYOUT_FILE = join(DATA_DIR, 'layout.json')
const SECRETS_FILE = join(DATA_DIR, 'secrets.json')

// Allow V3 splash stereo soundtrack to autoplay cleanly on app launch
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required')

// Register safe workspace-scoped preview scheme (`nf-local://file/...`) before app ready
protocol.registerSchemesAsPrivileged([
  {
    scheme: 'nf-local',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
    },
  },
])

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

// ---------------- Seed starter data & unify single corpus store ----------------
function seedIfNeeded() {
  if (!isSmokeMode) return
  seedStarterData({
    corpusFile: CORPUS_FILE,
    legacyClipsFile: LEGACY_CLIPS_FILE,
    draftsFile: DRAFTS_FILE,
    writeAtomic
  })
}

const WIN_RESERVED_NAME_RE = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i
function sanitizeFilename(raw, fallback = '未命名', maxLen = 60) {
  let s = String(raw || '')
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '-')
    .replace(/^\.+/, '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[. ]+$/, '')
    .slice(0, maxLen)
    .replace(/[. ]+$/, '')
  if (!s) return fallback
  if (WIN_RESERVED_NAME_RE.test(s)) s = '_' + s
  return s
}

function resolveAppIcon() {
  const candidates = process.platform === 'win32'
    ? [join(ROOT_DIR, 'assets', 'Susie.ico'), join(ROOT_DIR, 'assets', 'Susie-Icons', 'dock', 'icon-128.png')]
    : [join(ROOT_DIR, 'assets', 'Susie-Icons', 'dock', 'icon-128.png')]
  return candidates.find(p => existsSync(p))
}

function writeAtomic(filePath, obj) {
  mkdirSync(dirname(filePath), { recursive: true })
  const tmp = filePath + '.tmp.' + process.pid + '.' + Date.now()
  writeFileSync(tmp, JSON.stringify(obj, null, 2), 'utf8')
  const delays = [15, 30, 50, 80, 120]
  for (let i = 0; i <= delays.length; i++) {
    try {
      renameSync(tmp, filePath)
      return
    } catch (err) {
      if (i < delays.length && (err?.code === 'EPERM' || err?.code === 'EACCES' || err?.code === 'EBUSY')) {
        try { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, delays[i]) } catch {}
        continue
      }
      if (process.platform === 'win32') {
        try {
          copyFileSync(tmp, filePath)
          unlinkSync(tmp)
          return
        } catch {}
      }
      try { unlinkSync(tmp) } catch {}
      throw err
    }
  }
}

function readJson(filePath, fallback) {
  try {
    if (!existsSync(filePath)) return fallback
    return JSON.parse(readFileSync(filePath, 'utf8'))
  } catch {
    return fallback
  }
}

function normalizeCorpusTag(raw) {
  return String(raw ?? '').trim().replace(/^#+/, '').trim()
}

function normalizeCorpusTags(raw) {
  if (!Array.isArray(raw)) return []
  const seen = new Set()
  const out = []
  for (const item of raw) {
    const t = normalizeCorpusTag(item)
    if (!t || seen.has(t)) continue
    seen.add(t)
    out.push(t)
  }
  return out
}

function normalizeCorpusMediaRel(raw) {
  if (typeof raw !== 'string') return ''
  const posix = raw.trim().replace(/\\/g, '/').replace(/^\.\//, '')
  if (!posix || posix.includes('\0') || isAbsolute(posix) || /^[a-zA-Z]:/.test(posix)) return ''
  const parts = posix.split('/')
  if (parts.some(p => !p || p === '.' || p === '..')) return ''
  return parts.join('/')
}

function resolveSafeUnderRoot(rootDir, relPath) {
  try {
    const absRoot = resolve(rootDir)
    const candidateAbs = resolve(absRoot, relPath)
    const relCheck = relative(absRoot, candidateAbs)
    if (!relCheck || relCheck.startsWith('..') || isAbsolute(relCheck)) return ''
    return join(absRoot, ...relPath.split('/'))
  } catch {
    return ''
  }
}

function getStorageSlotsSnapshot() {
  const slotsCfg = readJson(join(DATA_DIR, 'hearth', 'storage-slots.json'), null)
  let defaultDocsSusie = ''
  try { defaultDocsSusie = join(app.getPath('documents'), 'Susie') } catch {}
  const homeRoot = (typeof slotsCfg?.homeRoot === 'string' && slotsCfg.homeRoot.trim() && isAbsolute(slotsCfg.homeRoot.trim()))
    ? resolve(slotsCfg.homeRoot.trim())
    : defaultDocsSusie
  const rawOverride = slotsCfg?.overrides?.corpus || slotsCfg?.overrides?.materials || ''
  const overrideRoot = (typeof rawOverride === 'string' && rawOverride.trim() && isAbsolute(rawOverride.trim()))
    ? resolve(rawOverride.trim())
    : ''
  const defaultRawRoot = homeRoot ? join(homeRoot, '原料') : ''
  return { slotsCfg, homeRoot, overrideRoot, defaultRawRoot }
}

function resolveCorpusMediaAbs(relPath) {
  if (!relPath) return ''
  if (relPath.startsWith('corpus-media/')) {
    return resolveSafeUnderRoot(DATA_DIR, relPath)
  }
  const { homeRoot, overrideRoot, defaultRawRoot } = getStorageSlotsSnapshot()
  const activeRawRoot = overrideRoot || (homeRoot && existsSync(homeRoot) ? defaultRawRoot : '')
  if (activeRawRoot) {
    const primary = resolveSafeUnderRoot(activeRawRoot, relPath)
    if (primary && existsSync(primary)) return primary
    if (defaultRawRoot && defaultRawRoot !== activeRawRoot) {
      const fallbackDef = resolveSafeUnderRoot(defaultRawRoot, relPath)
      if (fallbackDef && existsSync(fallbackDef)) return fallbackDef
    }
    const fallbackData = resolveSafeUnderRoot(DATA_DIR, relPath)
    if (fallbackData && existsSync(fallbackData)) return fallbackData
    if (primary) return primary
  }
  return resolveSafeUnderRoot(DATA_DIR, relPath)
}

function normalizeCorpusMedia(raw) {
  if (!raw || typeof raw !== 'object') return undefined
  const media = {}
  const relPath = normalizeCorpusMediaRel(raw.relPath)
  if (relPath) {
    const resolvedAbs = resolveCorpusMediaAbs(relPath)
    if (resolvedAbs) {
      media.relPath = relPath
      media.absPath = resolvedAbs
    }
  }
  if (typeof raw.externalUrl === 'string' && raw.externalUrl.trim()) media.externalUrl = raw.externalUrl.trim()
  if (typeof raw.mime === 'string' && raw.mime.trim()) media.mime = raw.mime.trim()
  if (typeof raw.fileName === 'string' && raw.fileName.trim()) media.fileName = raw.fileName.trim()
  if (Number.isFinite(Number(raw.size)) && Number(raw.size) >= 0 && raw.size !== undefined && raw.size !== '') media.size = Number(raw.size)
  if (Number.isFinite(Number(raw.width)) && Number(raw.width) > 0) media.width = Number(raw.width)
  if (Number.isFinite(Number(raw.height)) && Number(raw.height) > 0) media.height = Number(raw.height)
  if (Number.isFinite(Number(raw.durationSec)) && Number(raw.durationSec) >= 0 && raw.durationSec !== undefined && raw.durationSec !== '') media.durationSec = Number(raw.durationSec)
  if (!media.relPath && !media.externalUrl && !media.mime && !media.fileName) return undefined
  return media
}

function inferCorpusMediaType(rawType, media) {
  if (rawType === 'image' || rawType === 'video' || rawType === 'audio' || rawType === 'other' || rawType === 'text') return rawType
  const mime = String(media?.mime || '').toLowerCase()
  if (mime.startsWith('video/')) return 'video'
  if (mime.startsWith('image/')) return 'image'
  if (mime.startsWith('audio/')) return 'audio'
  const candidate = String(media?.relPath || media?.fileName || media?.externalUrl || '').split(/[?#]/)[0]
  if (candidate) {
    const ext = extname(candidate).toLowerCase()
    if (['.mp4', '.mov', '.webm', '.m4v', '.mkv'].includes(ext)) return 'video'
    if (['.png', '.jpg', '.jpeg', '.webp', '.gif', '.svg', '.avif', '.bmp'].includes(ext)) return 'image'
    if (['.mp3', '.wav', '.m4a', '.flac', '.aac', '.ogg', '.opus'].includes(ext)) return 'audio'
    if (ext && (media?.relPath || media?.fileName)) return 'other'
  }
  if (media?.relPath) return 'other'
  return 'text'
}

function hasCorpusContent(item) {
  return !!String(item?.text || '').trim() || !!item?.media?.relPath || !!item?.media?.externalUrl
}

function normalizeCorpusItem(c) {
  let createdAt = Number(c.createdAt)
  if (!createdAt && typeof c.date === 'number') {
    // Swift JSONEncoder default Date encoding is seconds since 2001-01-01 (978307200)
    createdAt = (c.date + 978307200) * 1000
  }
  if (!createdAt || Number.isNaN(createdAt)) createdAt = Date.now()
  let tags
  if (Array.isArray(c.tags)) {
    tags = normalizeCorpusTags(c.tags)
  } else if (c.tags === undefined && c.topic) {
    const single = normalizeCorpusTag(c.topic)
    tags = single ? [single] : []
  } else {
    tags = []
  }
  const media = normalizeCorpusMedia(c.media)
  const mediaType = inferCorpusMediaType(c.mediaType, media)
  return {
    id: String(c.id || crypto.randomUUID()),
    text: String(c.text || ''),
    source: String(c.source || '屏幕捕捉'),
    context: String(c.context || ''),
    note: String(c.note || ''),
    form: c.form || '',
    tags,
    topic: tags[0] || '',
    originTitle: String(c.originTitle || ''),
    originUrl: String(c.originUrl || ''),
    originApp: String(c.originApp || ''),
    originBundleID: String(c.originBundleID || ''),
    sourceType: String(c.sourceType || 'screen'),
    mediaType,
    ...(media ? { media } : {}),
    createdAt
  }
}

let corpusMigrated = false
function stripCorpusRuntimeFields(items) {
  return (Array.isArray(items) ? items : []).map(item => {
    if (!item || typeof item !== 'object') return item
    const { qid: _qid, media, ...rest } = item
    if (media && typeof media === 'object') {
      const { absPath: _absPath, ...cleanMedia } = media
      return { ...rest, media: cleanMedia }
    }
    return rest
  })
}

function ensureCorpusMigrated() {
  if (corpusMigrated) return
  corpusMigrated = true
  const hasCanonical = existsSync(CORPUS_FILE)
  const hasLegacyClips = existsSync(LEGACY_CLIPS_FILE)
  const hasLegacyFuel = existsSync(LEGACY_FUEL_FILE)
  if (hasCanonical && !hasLegacyFuel) return
  const byId = new Map()
  const collect = arr => {
    for (const raw of (Array.isArray(arr) ? arr : [])) {
      if (!raw) continue
      const item = normalizeCorpusItem(raw)
      if (!hasCorpusContent(item)) continue
      if (!byId.has(item.id)) byId.set(item.id, item)
    }
  }
  if (hasCanonical) collect(readJson(CORPUS_FILE, []))
  if (hasLegacyClips) {
    const raw = readJson(LEGACY_CLIPS_FILE, [])
    collect(Array.isArray(raw) ? raw : raw?.clips)
  }
  if (hasLegacyFuel) {
    const raw = readJson(LEGACY_FUEL_FILE, { items: [] })
    collect(raw?.items)
  }
  if (byId.size > 0 || !hasCanonical) {
    const merged = [...byId.values()].sort((a, b) => b.createdAt - a.createdAt)
    writeAtomic(CORPUS_FILE, stripCorpusRuntimeFields(merged))
  }
}

function loadClips() {
  ensureCorpusMigrated()
  const target = existsSync(CORPUS_FILE) ? CORPUS_FILE : LEGACY_CLIPS_FILE
  const raw = readJson(target, [])
  const arr = Array.isArray(raw) ? raw : (raw?.items || raw?.clips || [])
  return arr.map(normalizeCorpusItem)
}

function loadClipsStrict() {
  ensureCorpusMigrated()
  const target = existsSync(CORPUS_FILE) ? CORPUS_FILE : (existsSync(LEGACY_CLIPS_FILE) ? LEGACY_CLIPS_FILE : null)
  if (!target) return []
  const rawText = readFileSync(target, 'utf8')
  let parsed
  try {
    parsed = JSON.parse(rawText)
  } catch {
    const backup = `${target}.corrupt-${Date.now()}.json`
    try { copyFileSync(target, backup) } catch {}
    throw new Error(`语料库文件已损坏，已阻止覆盖并备份至 ${backup}`)
  }
  const arr = Array.isArray(parsed) ? parsed : (parsed?.items ?? parsed?.clips)
  if (!Array.isArray(arr)) {
    const backup = `${target}.corrupt-${Date.now()}.json`
    try { copyFileSync(target, backup) } catch {}
    throw new Error(`语料库文件格式异常，已阻止覆盖并备份至 ${backup}`)
  }
  return arr.map(normalizeCorpusItem)
}

let lastCorpusDigest = ''
let corpusWatchTimer = null
let corpusDirWatcher = null

function readCorpusRawSafe() {
  const target = existsSync(CORPUS_FILE) ? CORPUS_FILE : LEGACY_CLIPS_FILE
  if (!existsSync(target)) return { ok: true, items: [], digest: 'empty' }
  try {
    const rawText = readFileSync(target, 'utf8')
    const parsed = JSON.parse(rawText)
    const arr = Array.isArray(parsed) ? parsed : (parsed?.items || parsed?.clips || [])
    const items = arr.map(normalizeCorpusItem)
    const digest = crypto.createHash('sha1').update(rawText).digest('hex')
    return { ok: true, items, digest }
  } catch {
    // Mid-write or transiently torn JSON from external writer — skip safely without clearing UI state
    return { ok: false, items: [], digest: '' }
  }
}

function pushCorpusIfChanged(force = false) {
  if (!mainWindow || mainWindow.isDestroyed()) return
  const res = readCorpusRawSafe()
  if (!res.ok) return
  if (!force && res.digest === lastCorpusDigest) return
  lastCorpusDigest = res.digest
  mainWindow.webContents.send('corpus:updated', res.items)
}

function scheduleCorpusPush(delayMs = 90) {
  if (corpusWatchTimer) clearTimeout(corpusWatchTimer)
  if (delayMs <= 0) {
    corpusWatchTimer = null
    pushCorpusIfChanged(false)
    return
  }
  corpusWatchTimer = setTimeout(() => {
    corpusWatchTimer = null
    pushCorpusIfChanged(false)
  }, delayMs)
}

function ensureCorpusWatcher() {
  if (corpusDirWatcher) return corpusDirWatcher
  try {
    mkdirSync(DATA_DIR, { recursive: true })
    corpusDirWatcher = watch(DATA_DIR, (_ev, filename) => {
      if (!filename || filename === 'corpus.json' || filename === 'clips.json') {
        scheduleCorpusPush(90)
      }
    })
    corpusDirWatcher.on('error', () => {
      try { corpusDirWatcher?.close() } catch {}
      corpusDirWatcher = null
    })
  } catch {
    corpusDirWatcher = null
  }
  return corpusDirWatcher
}

function saveClips(clips) {
  const cleanClips = stripCorpusRuntimeFields(clips)
  const serialized = JSON.stringify(cleanClips, null, 2)
  writeAtomic(CORPUS_FILE, cleanClips)
  lastCorpusDigest = crypto.createHash('sha1').update(serialized).digest('hex')
  if (existsSync(LEGACY_CLIPS_FILE)) {
    try { writeAtomic(LEGACY_CLIPS_FILE, cleanClips) } catch {}
  }
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('corpus:updated', clips)
  }
}

function loadPrefs() {
  return {
    startup: 'split',
    icon: 'core',
    displayName: '本地用户',
    avatarColor: '#c84b31',
    splashEye: 'rest',
    splashTheme: 'auto',
    accounts: [],
    activeAccountId: null,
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
const sessionCapturedIds = new Set()
const captureClipToMemoryId = new Map()
let obsidianVault = readJson(PREFS_FILE, {}).obsidianVault || ''

function sendAppEvent(type, payload = {}) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('app:event', { type, ...payload })
  }
}

let dockIconResetTimer = null
function setDockIconState(_state = 'rest') {
  if (process.platform !== 'darwin' || !app.dock) return
  const p = join(ROOT_DIR, 'assets', 'Susie-Icons', 'dock', 'icon-512.png')
  if (existsSync(p)) app.dock.setIcon(nativeImage.createFromPath(p))
}

function igniteFeedback() {
  sendAppEvent('ignite')
  setDockIconState('open')
  clearTimeout(dockIconResetTimer)
  dockIconResetTimer = setTimeout(() => setDockIconState('rest'), 1850)
}

let _sqliteDbCtor = undefined
function getSqliteDbCtor() {
  if (_sqliteDbCtor !== undefined) return _sqliteDbCtor
  try {
    const req = createRequire(import.meta.url)
    _sqliteDbCtor = req('node:sqlite')?.DatabaseSync || null
  } catch {
    _sqliteDbCtor = null
  }
  return _sqliteDbCtor
}

function isLinkedWorkAttachment(realTarget) {
  const dbPath = join(DATA_DIR, 'hearth', 'media-os.sqlite')
  if (!existsSync(dbPath)) return false
  const DatabaseSync = getSqliteDbCtor()
  if (!DatabaseSync) return false
  let db = null
  try {
    db = new DatabaseSync(dbPath, { readOnly: true })
    const rows = db.prepare('SELECT attachments_json FROM work_attachments').all()
    for (const row of (rows || [])) {
      let arr
      try { arr = JSON.parse(String(row?.attachments_json || '[]')) } catch { continue }
      if (!Array.isArray(arr)) continue
      for (const p of arr) {
        if (typeof p !== 'string' || !p.trim()) continue
        let realItem = resolve(p.trim())
        try { realItem = realpathSync(realItem) } catch {}
        if (realItem === realTarget) return true
      }
    }
  } catch {
    return false
  } finally {
    try { db?.close() } catch {}
  }
  return false
}

function isAllowedLocalPath(targetPath) {
  if (!targetPath || typeof targetPath !== 'string') return false
  const abs = resolve(targetPath)
  let realTarget = abs
  try { realTarget = realpathSync(abs) } catch {}
  const baseName = realTarget.split(/[\\/]/).pop() || ''
  if (/^\.(env|ssh|aws|gnupg|npmrc|netrc)/i.test(baseName)) return false
  const roots = [DATA_DIR]
  try { roots.push(join(app.getPath('documents'), 'Susie')) } catch {}
  const { slotsCfg, homeRoot, overrideRoot } = getStorageSlotsSnapshot()
  if (homeRoot) roots.push(homeRoot)
  if (overrideRoot) roots.push(overrideRoot)
  if (slotsCfg?.overrides && typeof slotsCfg.overrides === 'object') {
    for (const v of Object.values(slotsCfg.overrides)) {
      if (typeof v === 'string' && v.trim() && isAbsolute(v.trim())) roots.push(v.trim())
    }
  }
  if (hearth?.authorizedRoots) {
    for (const r of hearth.authorizedRoots) roots.push(r)
  }
  const spacesReg = readJson(join(DATA_DIR, 'hearth', 'spaces.json'), null)
  if (Array.isArray(spacesReg?.spaces)) {
    for (const s of spacesReg.spaces) {
      if (s?.path) roots.push(s.path)
    }
  }
  const underRoot = roots.some(root => {
    let realRoot = resolve(root)
    try { realRoot = realpathSync(realRoot) } catch {}
    const rel = relative(realRoot, realTarget)
    return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))
  })
  if (underRoot) return true
  return isLinkedWorkAttachment(realTarget)
}

async function getFileSizeSafe(filePath) {
  try {
    const st = await lstatAsync(filePath)
    return st.isFile() ? st.size : 0
  } catch {
    return 0
  }
}

async function getDirSizeSafe(dirPath, seen = new Set()) {
  const key = resolve(dirPath)
  if (seen.has(key)) return 0
  seen.add(key)
  let total = 0
  let entries
  try {
    entries = await readdirAsync(dirPath, { withFileTypes: true })
  } catch {
    return 0
  }
  for (const ent of entries) {
    if (ent.isSymbolicLink()) continue
    const full = join(dirPath, ent.name)
    if (ent.isDirectory()) {
      total += await getDirSizeSafe(full, seen)
    } else if (ent.isFile()) {
      try {
        const st = await lstatAsync(full)
        if (st.isFile()) total += st.size
      } catch {}
    }
  }
  return total
}

async function listChildDirsSafe(parentDir) {
  try {
    const entries = await readdirAsync(parentDir, { withFileTypes: true })
    return entries
      .filter(ent => ent.isDirectory() && !ent.isSymbolicLink())
      .map(ent => join(parentDir, ent.name))
  } catch {
    return []
  }
}

async function emptyDirContentsSafe(dirPath) {
  let freed = 0
  let entries
  try {
    entries = await readdirAsync(dirPath, { withFileTypes: true })
  } catch {
    return 0
  }
  for (const ent of entries) {
    const full = join(dirPath, ent.name)
    const sizeBefore = ent.isSymbolicLink()
      ? 0
      : ent.isDirectory()
        ? await getDirSizeSafe(full)
        : await getFileSizeSafe(full)
    try {
      await rmAsync(full, { recursive: true, force: true })
      freed += sizeBefore
    } catch {}
  }
  return freed
}

async function collectStorageTargets() {
  const hearthDir = join(DATA_DIR, 'hearth')
  const hearthSpacesRoot = join(hearthDir, 'spaces')
  const managedSpacesRoot = join(DATA_DIR, 'Spaces')

  const hearthSpaceDirs = await listChildDirsSafe(hearthSpacesRoot)
  const managedSpaceDirs = await listChildDirsSafe(managedSpacesRoot)
  const mountedSpaceDirs = []
  const spacesReg = readJson(join(hearthDir, 'spaces.json'), null)
  if (Array.isArray(spacesReg?.spaces)) {
    for (const s of spacesReg.spaces) {
      if (s?.path && typeof s.path === 'string') mountedSpaceDirs.push(resolve(s.path))
    }
  }

  const dedupeDirs = list => {
    const seen = new Set()
    const out = []
    for (const p of list) {
      const key = resolve(p)
      if (!seen.has(key)) {
        seen.add(key)
        out.push(key)
      }
    }
    return out
  }

  const allSpaceDirs = dedupeDirs([...hearthSpaceDirs, ...managedSpaceDirs, ...mountedSpaceDirs])
  const internalSpaceDirs = dedupeDirs([...hearthSpaceDirs, ...managedSpaceDirs])

  const sessionAndAssetDirs = dedupeDirs([
    ...hearthSpaceDirs.flatMap(d => [join(d, 'sessions'), join(d, '.susie', 'sessions'), join(d, '.noeflare', 'sessions')]),
    ...internalSpaceDirs.flatMap(d => [join(d, '.susie', 'assets'), join(d, '.noeflare', 'assets')]),
    ...mountedSpaceDirs.flatMap(d => [join(d, '.susie', 'sessions'), join(d, '.susie', 'assets'), join(d, '.noeflare', 'sessions'), join(d, '.noeflare', 'assets')]),
    join(DATA_DIR, 'assets'),
  ])

  const snapshotDirs = dedupeDirs(
    allSpaceDirs.flatMap(d => [
      join(d, '.susie', 'versions'), join(d, '.susie', 'trash'),
      join(d, '.noeflare', 'versions'), join(d, '.noeflare', 'trash'),
    ])
  )
  const tempDir = join(tmpdir(), 'noeflare-tool-spill')

  const userDataDir = app.getPath('userData')
  const browserPartDir = join(userDataDir, 'Partitions', 'noeflare-browser')

  return { hearthDir, sessionAndAssetDirs, snapshotDirs, tempDir, browserPartDir }
}

async function computeBrowserCacheSize(browserPartDir) {
  let apiCacheSize = 0
  try {
    const browserSession = session.fromPartition('persist:noeflare-browser')
    apiCacheSize = Math.max(0, Number(await browserSession.getCacheSize()) || 0)
  } catch {}
  const httpCacheDir = await getDirSizeSafe(join(browserPartDir, 'Cache'))
  const codeCacheDir = await getDirSizeSafe(join(browserPartDir, 'Code Cache'))
  const gpuCacheDir = await getDirSizeSafe(join(browserPartDir, 'GPUCache'))
  return Math.max(apiCacheSize, httpCacheDir) + codeCacheDir + gpuCacheDir
}

async function computeStorageStats() {
  const { hearthDir, sessionAndAssetDirs, snapshotDirs, tempDir, browserPartDir } = await collectStorageTargets()

  // 1. corpusAndConfig
  const configCandidates = new Set([
    resolve(CORPUS_FILE),
    resolve(LEGACY_CLIPS_FILE),
    resolve(join(DATA_DIR, 'preferences.json')),
    resolve(PREFS_FILE),
    resolve(LAYOUT_FILE),
    resolve(join(DATA_DIR, 'drafts.json')),
    resolve(DRAFTS_FILE),
  ])
  try {
    const hearthEntries = await readdirAsync(hearthDir, { withFileTypes: true })
    for (const ent of hearthEntries) {
      if (ent.isFile() && (ent.name.endsWith('.json') || ent.name.endsWith('.sqlite') || ent.name.endsWith('.sqlite-wal') || ent.name.endsWith('.sqlite-shm'))) {
        configCandidates.add(resolve(join(hearthDir, ent.name)))
      }
    }
  } catch {}
  let corpusAndConfig = 0
  for (const fp of configCandidates) {
    corpusAndConfig += await getFileSizeSafe(fp)
  }
  corpusAndConfig += await getDirSizeSafe(join(DATA_DIR, 'corpus-media'))

  // 2. sessionsAndMedia
  let sessionsAndMedia = 0
  const mediaSeen = new Set()
  for (const dir of sessionAndAssetDirs) {
    sessionsAndMedia += await getDirSizeSafe(dir, mediaSeen)
  }

  // 3. snapshotsAndTrash (snapshots + temp spill)
  let snapshots = 0
  const snapSeen = new Set()
  for (const dir of snapshotDirs) {
    snapshots += await getDirSizeSafe(dir, snapSeen)
  }
  const temp = await getDirSizeSafe(tempDir)
  const snapshotsAndTrash = snapshots + temp

  // 4. browserCache
  const browserCache = await computeBrowserCacheSize(browserPartDir)

  const totalBytes = corpusAndConfig + sessionsAndMedia + snapshotsAndTrash + browserCache
  return {
    totalBytes,
    categories: {
      corpusAndConfig,
      sessionsAndMedia,
      snapshotsAndTrash,
      browserCache,
    },
    cleanable: {
      browserCache,
      snapshots,
      temp,
    },
  }
}

function mimeTypeForPreview(filePath) {
  const ext = extname(filePath).toLowerCase()
  const map = {
    '.svg': 'image/svg+xml; charset=utf-8',
    '.html': 'text/html; charset=utf-8',
    '.htm': 'text/html; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.mjs': 'text/javascript; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.csv': 'text/csv; charset=utf-8',
    '.xml': 'application/xml; charset=utf-8',
    '.yaml': 'text/yaml; charset=utf-8',
    '.yml': 'text/yaml; charset=utf-8',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.webp': 'image/webp',
    '.gif': 'image/gif',
    '.avif': 'image/avif',
    '.bmp': 'image/bmp',
    '.mp4': 'video/mp4',
    '.m4v': 'video/mp4',
    '.webm': 'video/webm',
    '.mov': 'video/quicktime',
    '.mkv': 'video/x-matroska',
    '.wav': 'audio/wav',
    '.mp3': 'audio/mpeg',
    '.m4a': 'audio/mp4',
    '.ogg': 'audio/ogg',
    '.opus': 'audio/opus',
    '.flac': 'audio/flac',
    '.aac': 'audio/aac',
    '.pdf': 'application/pdf',
    '.md': 'text/plain; charset=utf-8',
    '.txt': 'text/plain; charset=utf-8',
  }
  return map[ext] || 'text/plain; charset=utf-8'
}

function decodeNfLocalPath(reqUrl) {
  const u = new URL(reqUrl)
  let p = decodeURIComponent(u.pathname || '')
  if (process.platform === 'win32' && /^\/[a-zA-Z]:/.test(p)) {
    p = p.slice(1)
  }
  return resolve(p)
}

function parseByteRange(rangeHeader, totalSize) {
  if (!rangeHeader || typeof rangeHeader !== 'string') return null
  const match = rangeHeader.trim().match(/^bytes=(\d*)-(\d*)$/i)
  if (!match) return { invalid: true }
  const [, rawStart, rawEnd] = match
  if (rawStart === '' && rawEnd === '') return { invalid: true }
  let start
  let end
  if (rawStart === '') {
    const suffix = Number(rawEnd)
    if (!Number.isInteger(suffix) || suffix <= 0) return { invalid: true }
    start = Math.max(0, totalSize - suffix)
    end = Math.max(0, totalSize - 1)
  } else {
    start = Number(rawStart)
    if (!Number.isInteger(start) || start < 0) return { invalid: true }
    end = rawEnd === '' ? totalSize - 1 : Number(rawEnd)
    if (!Number.isInteger(end) || end < 0) return { invalid: true }
    if (end >= totalSize) end = totalSize - 1
  }
  if (totalSize === 0 || start >= totalSize || start > end) return { unsatisfiable: true }
  return { start, end }
}

function registerLocalPreviewProtocol() {
  const handler = (req) => {
    try {
      const localPath = decodeNfLocalPath(req.url)
      if (!isAllowedLocalPath(localPath)) {
        return new Response('Forbidden: path is outside allowed workspaces', { status: 403, headers: { 'content-type': 'text/plain; charset=utf-8' } })
      }
      if (!existsSync(localPath)) {
        return new Response('Not Found', { status: 404, headers: { 'content-type': 'text/plain; charset=utf-8' } })
      }
      const st = statSync(localPath)
      if (!st.isFile()) {
        return new Response('Not a regular file', { status: 400, headers: { 'content-type': 'text/plain; charset=utf-8' } })
      }
      const total = st.size
      const contentType = mimeTypeForPreview(localPath)
      const rangeHeader = req.headers.get('range') || req.headers.get('Range')
      const baseHeaders = {
        'content-type': contentType,
        'accept-ranges': 'bytes',
        'cache-control': 'no-store',
      }
      if (rangeHeader) {
        const parsed = parseByteRange(rangeHeader, total)
        if (parsed?.unsatisfiable) {
          return new Response(null, {
            status: 416,
            headers: { ...baseHeaders, 'content-range': `bytes */${total}` },
          })
        }
        if (parsed && !parsed.invalid) {
          const { start, end } = parsed
          const chunkSize = end - start + 1
          const headers = {
            ...baseHeaders,
            'content-range': `bytes ${start}-${end}/${total}`,
            'content-length': String(chunkSize),
          }
          if (req.method === 'HEAD') return new Response(null, { status: 206, headers })
          const stream = createReadStream(localPath, { start, end })
          if (req.signal) {
            req.signal.addEventListener('abort', () => { try { stream.destroy() } catch {} }, { once: true })
          }
          return new Response(Readable.toWeb(stream), { status: 206, headers })
        }
      }
      const headers = { ...baseHeaders, 'content-length': String(total) }
      if (req.method === 'HEAD' || total === 0) return new Response(null, { status: 200, headers })
      const stream = createReadStream(localPath)
      if (req.signal) {
        req.signal.addEventListener('abort', () => { try { stream.destroy() } catch {} }, { once: true })
      }
      return new Response(Readable.toWeb(stream), { status: 200, headers })
    } catch (e) {
      return new Response(String(e?.message || e), { status: 500, headers: { 'content-type': 'text/plain; charset=utf-8' } })
    }
  }
  protocol.handle('nf-local', handler)
  session.fromPartition('persist:noeflare-browser').protocol.handle('nf-local', handler)
}

async function addClipObject(input) {
  const clip = normalizeCorpusItem({
    id: input.id || crypto.randomUUID(),
    text: String(input.text || '').trim(),
    note: String(input.note || ''),
    source: input.source || (input.sourceType === 'web' ? '网页阅读' : input.sourceType === 'manual' ? '手动录入' : '屏幕捕捉'),
    context: String(input.context || ''),
    sourceType: input.sourceType || 'screen',
    originApp: String(input.originApp || ''),
    originTitle: String(input.originTitle || ''),
    originUrl: String(input.originUrl || ''),
    originBundleID: String(input.originBundleID || ''),
    form: input.form || '',
    tags: input.tags,
    topic: input.topic || '',
    mediaType: input.mediaType,
    media: input.media,
    createdAt: input.createdAt || Date.now()
  })
  if (!hasCorpusContent(clip)) return { ok: false, duplicate: false, clip: null }
  const hasMedia = !!clip.media?.relPath || !!clip.media?.externalUrl
  const existing = loadClipsStrict()
  const dup = existing.find(x => {
    if (hasMedia) {
      if (clip.media?.relPath && x.media?.relPath === clip.media.relPath) return true
      if (clip.media?.externalUrl && x.media?.externalUrl === clip.media.externalUrl && x.text === clip.text) return true
      return false
    }
    return x.text === clip.text && (!clip.originUrl || x.originUrl === clip.originUrl)
  })
  if (dup) return { ok: false, duplicate: true, clip: dup }
  if (hearth?.isReady()) {
    try {
      const memPayload = {
        body: clip.text,
        tags: clip.tags?.length ? clip.tags : (clip.topic ? [clip.topic] : []),
        dedupeByBody: !hasMedia,
        ...(hasMedia ? { media: [clip.media] } : {}),
        sourceMeta: {
          origin: 'capture',
          source: clip.source,
          sourceType: clip.sourceType,
          originApp: clip.originApp,
          originTitle: clip.originTitle,
          originUrl: clip.originUrl,
          originBundleID: clip.originBundleID,
          note: clip.note,
          context: clip.context,
        },
      }
      const created = await hearth.callKernel('memory.block.create', memPayload)
      if (created?.duplicate) {
        return { ok: false, duplicate: true, clip }
      }
      const memId = created?.id || clip.id
      if (input?.id) captureClipToMemoryId.set(String(input.id), memId)
      captureClipToMemoryId.set(clip.id, memId)
      undoCaptureIds.push(memId)
      sessionCapturedIds.add(clip.id)
      if (input?.id) sessionCapturedIds.add(String(input.id))
      sessionCapturedIds.add(memId)
      if (undoCaptureIds.length > 25) undoCaptureIds.shift()
      igniteFeedback()
      return { ok: true, duplicate: false, clip: { ...clip, id: memId } }
    } catch (e) {
      if (/已损坏|格式异常|E_CORRUPT/.test(e?.message || '')) throw e
      /* fallback to atomic write below */
    }
  }
  existing.unshift(clip)
  saveClips(existing)
  undoCaptureIds.push(clip.id)
  sessionCapturedIds.add(clip.id)
  if (undoCaptureIds.length > 25) undoCaptureIds.shift()
  igniteFeedback()
  return { ok: true, duplicate: false, clip }
}

async function waitForBrowserReady(targetUrl, timeoutMs = 6000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (!mainWindow || mainWindow.isDestroyed()) return { ok: true, url: targetUrl, loaded: false }
    const state = await mainWindow.webContents.executeJavaScript('window.__noeflareBrowserState ? window.__noeflareBrowserState() : null').catch(() => null)
    if (state?.type === 'web' && Number.isInteger(state.webContentsId)) {
      const wc = webContents.fromId(state.webContentsId)
      if (wc && !wc.isDestroyed()) {
        const curUrl = wc.getURL() || ''
        if (!wc.isLoading() && curUrl && curUrl !== 'about:blank') {
          await new Promise(r => setTimeout(r, 250))
          if (wc.isDestroyed()) return { ok: true, url: targetUrl, loaded: false }
          return { ok: true, url: wc.getURL() || targetUrl, title: wc.getTitle() || '', loaded: true }
        }
        const remain = Math.max(100, deadline - Date.now())
        await new Promise(res => {
          let settled = false
          const finish = () => {
            if (settled) return
            settled = true
            clearTimeout(timer)
            wc.removeListener('did-stop-loading', finish)
            wc.removeListener('did-fail-load', finish)
            wc.removeListener('destroyed', finish)
            res()
          }
          const timer = setTimeout(finish, remain)
          wc.once('did-stop-loading', finish)
          wc.once('did-fail-load', finish)
          wc.once('destroyed', finish)
        })
        if (!wc.isDestroyed() && !wc.isLoading()) {
          await new Promise(r => setTimeout(r, 250))
        }
        if (wc.isDestroyed()) return { ok: true, url: targetUrl, loaded: false }
        return { ok: true, url: wc.getURL() || targetUrl, title: wc.getTitle() || '', loaded: !wc.isLoading() }
      }
    }
    await new Promise(r => setTimeout(r, 150))
  }
  return { ok: true, url: targetUrl, loaded: false }
}

function ensureHearth() {
  if (hearth) return hearth
  hearth = new HearthHost({
    rootDir: ROOT_DIR,
    dataDir: DATA_DIR,
    getCredential: (provider) => getSecret(provider),
    setCredential: (provider, value) => setSecret(provider, value),
    onHostRequest: async (method, params) => {
      if (method === 'host/corpusUpdate' || method === 'host/fuelUpdate') {
        if (hearth?.isReady()) {
          const patch = { ref: params.id }
          if (params.topic !== undefined) patch.topic = String(params.topic).trim()
          if (params.note !== undefined) patch.note = String(params.note)
          const updated = await hearth.callKernel('corpus.update', patch)
          if (mainWindow && !mainWindow.isDestroyed()) {
            mainWindow.webContents.send('corpus:updated', loadClips())
          }
          return { ok: true, id: updated?.id || params.id }
        }
        const clips = loadClips()
        const idx = clips.findIndex(x => x.id === params.id)
        if (idx < 0) throw new Error('未找到该条语料')
        const patch = {}
        if (params.topic !== undefined) patch.topic = String(params.topic).trim()
        if (params.note !== undefined) patch.note = String(params.note)
        clips[idx] = normalizeCorpusItem({ ...clips[idx], ...patch })
        saveClips(clips)
        return { ok: true, id: clips[idx].id }
      }
      if (method === 'host/browserOpen') {
        if (params.workId) {
          sendAppEvent('open-article-tab', { workId: params.workId, spaceId: params.spaceId || '', title: params.title || '' })
          return { ok: true, workId: params.workId, openedIn: 'article-editor' }
        }
        if (params.localPath) {
          const absLocal = resolve(String(params.localPath))
          if (!isAllowedLocalPath(absLocal)) {
            throw new Error('不允许预览工作区之外的本地文件')
          }
          const slashPath = absLocal.replace(/\\/g, '/')
          const pathPart = slashPath.startsWith('/') ? slashPath : '/' + slashPath
          const encodedPath = pathPart.split('/').map(seg => encodeURIComponent(seg)).join('/').replace(/^%2F/i, '/')
          const rawUrl = 'nf-local://file' + encodedPath
          sendAppEvent('artifact-open-file', { localPath: absLocal, url: rawUrl, title: params.title || basename(absLocal), switchTab: true })
          return { ok: true, url: rawUrl, localPath: absLocal }
        }
        if (params.url) {
          sendAppEvent('browser-open-url', { url: params.url, title: params.title || '', switchTab: true })
          return await waitForBrowserReady(params.url, 6000)
        }
        return { ok: true }
      }
      if (method === 'host/getBrowserState') {
        if (!mainWindow || mainWindow.isDestroyed()) return null
        try {
          return await mainWindow.webContents.executeJavaScript('window.__noeflareBrowserState ? window.__noeflareBrowserState() : null')
        } catch {
          return null
        }
      }
      if (method === 'host/browserRead') {
        if (!mainWindow || mainWindow.isDestroyed()) throw new Error('主窗口不可用')
        return await mainWindow.webContents.executeJavaScript(
          'window.__noeflareExtractBrowserPage ? window.__noeflareExtractBrowserPage() : Promise.reject(new Error("右侧内置浏览器当前没有打开网页"))'
        )
      }
      if (method === 'host/browserPublishFill') {
        const cleanText = String(params.text || '')
        const cleanHtml = String(params.html || '')
        if (cleanText || cleanHtml) {
          if (cleanHtml) clipboard.write({ text: cleanText, html: cleanHtml })
          else clipboard.writeText(cleanText)
        }
        const targetUrl = String(params.url || '')
        let loadedInfo = null
        if (targetUrl) {
          sendAppEvent('browser-open-url', { url: targetUrl, title: String(params.platformId || ''), switchTab: true })
          loadedInfo = await waitForBrowserReady(targetUrl, 8000)
        }
        if (!mainWindow || mainWindow.isDestroyed()) {
          return {
            ok: true,
            url: targetUrl,
            filledTitle: false,
            filledBody: false,
            clipboardCopied: true,
            message: '主窗口不可用，正文已复制到系统剪贴板。',
          }
        }
        const payload = {
          platformId: String(params.platformId || ''),
          url: targetUrl,
          title: String(params.title || ''),
          html: cleanHtml,
          text: cleanText,
          supportsHtml: !!params.supportsHtml,
        }
        let fillRes = null
        try {
          fillRes = await mainWindow.webContents.executeJavaScript(
            `window.__noeflareFillBrowserPage ? window.__noeflareFillBrowserPage(${JSON.stringify(payload)}) : Promise.resolve({ ok: false, filledTitle: false, filledBody: false, message: "内置浏览器尚未就绪，正文已复制到剪贴板" })`
          )
        } catch (e) {
          fillRes = { ok: false, filledTitle: false, filledBody: false, message: e?.message || '页面填充失败，正文已复制到剪贴板' }
        }
        return {
          ok: true,
          url: loadedInfo?.url || targetUrl,
          filledTitle: !!fillRes?.filledTitle,
          filledBody: !!fillRes?.filledBody,
          needsLogin: !!fillRes?.needsLogin,
          clipboardCopied: true,
          message: fillRes?.message || '已打开目标页面并复制到剪贴板兜底（不会自动点击发布按钮）。',
        }
      }
      if (method === 'host/browserCapture') {
        if (!mainWindow || mainWindow.isDestroyed()) throw new Error('主窗口不可用')
        const activeState = await mainWindow.webContents.executeJavaScript('window.__noeflareBrowserState ? window.__noeflareBrowserState() : null').catch(() => null)
        if (activeState?.type !== 'web' || !Number.isInteger(activeState?.webContentsId)) {
          throw new Error('当前右侧面板未处于已加载的网页标签页，请先用 browser_open 打开或切换到目标网页后再截图')
        }
        const targetWc = webContents.fromId(activeState.webContentsId)
        if (!targetWc || targetWc.isDestroyed()) throw new Error('右侧内置浏览器当前没有打开网页')
        let capTimer = null
        let img
        try {
          img = await Promise.race([
            targetWc.capturePage(),
            new Promise((_, rej) => {
              capTimer = setTimeout(() => rej(new Error('网页截图超时：请确认右侧浏览器标签页处于可见状态')), 5000)
            }),
          ])
        } finally {
          if (capTimer) clearTimeout(capTimer)
        }
        if (img.isEmpty()) throw new Error('当前网页画面为空，请等待页面加载完成')
        const sz = img.getSize()
        if (sz.width > 1400) img = img.resize({ width: 1400 })
        const finalSize = img.getSize()
        const buf = img.toJPEG(85)
        return {
          dataUrl: 'data:image/jpeg;base64,' + buf.toString('base64'),
          title: targetWc.getTitle() || '',
          url: targetWc.getURL() || '',
          width: finalSize.width,
          height: finalSize.height,
        }
      }
      throw new Error('unsupported host method: ' + method)
    },
    deliver: (msg) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        if (msg?.method === 'corpus/changed') {
          scheduleCorpusPush(msg?.params?.action === 'external' ? 90 : 0)
        }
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
    onClip: async (clip) => {
      try {
        const { ok, duplicate, clip: saved } = await addClipObject(clip)
        if (ok && saved) {
          sendAppEvent('toast', { message: `🔥 已存入记忆流：${saved.text.slice(0, 22)}${saved.text.length > 22 ? '…' : ''}` })
        } else if (duplicate) {
          sendAppEvent('toast', { message: '记忆流中已存在相同内容，未重复收录' })
        }
      } catch (e) {
        sendAppEvent('toast', { message: e?.message || '记忆写入失败' })
      }
    },
    onUndo: async (id) => {
      const key = String(id || '')
      if (!sessionCapturedIds.has(key)) {
        sendAppEvent('toast', { message: '该记忆已存在，撤销已忽略' })
        return
      }
      const memId = captureClipToMemoryId.get(key) || key
      sessionCapturedIds.delete(key)
      sessionCapturedIds.delete(memId)
      captureClipToMemoryId.delete(key)
      if (hearth?.isReady()) {
        await hearth.callKernel('memory.block.delete', { id: memId })
          .catch(() => hearth.callKernel('corpus.remove', { ref: id }).catch(() => {}))
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('corpus:updated', loadClips())
        }
      } else {
        saveClips(loadClipsStrict().filter(x => x.id !== id))
      }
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
  if (!isMac) Menu.setApplicationMenu(null)
  const bootPrefs = loadPrefs()
  const bootTheme = readJson(DRAFTS_FILE, {}).theme || 'ink'
  const bootDark = bootPrefs.splashTheme === 'dark' || (bootPrefs.splashTheme !== 'light' && bootTheme === 'night')
  const bootBg = bootDark ? '#110f0d' : '#faf9f6'
  nativeTheme.themeSource = bootTheme === 'night' ? 'dark' : 'light'
  mainWindow = new BrowserWindow({
    width: 1360,
    height: 860,
    minWidth: 920,
    minHeight: 580,
    show: false,
    title: CHANNEL_INFO.displayName,
    icon: resolveAppIcon(),
    backgroundColor: bootBg,
    autoHideMenuBar: !isMac,
    titleBarStyle: isMac ? 'hiddenInset' : 'default',
    trafficLightPosition: isMac ? { x: 11, y: 14 } : undefined,
    webPreferences: {
      preload: join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      webviewTag: true,
      sandbox: false
    }
  })

  mainWindow.once('ready-to-show', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.show()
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
  const smokeIdx = process.argv.indexOf('--smoke-capture')
  mainWindow.loadFile(htmlFile, smokeIdx >= 0 ? { query: { smoke: '1', nosplash: '1' } } : undefined)

  // Optional visual & functional self-check when launched with --smoke-capture <dir>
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
        await wait(420)
        const img = await mainWindow.webContents.capturePage()
        writeFileSync(join(outDir, name), img.toPNG())
      }
      try {
        for (let i = 0; i < 60; i++) {
          const ready = await mainWindow.webContents.executeJavaScript('document.body.dataset.ready === "true" && !!window.__nfNoe?.connected')
          if (ready) break
          await wait(250)
        }
        mainWindow.setSize(1360, 860)
        await wait(450)

        if (process.argv.includes('--smoke-splashes')) {
          const cases = [
            { name: 'splash-01-light-rest.png', opts: { eye: 'rest', theme: 'light' } },
            { name: 'splash-02-dark-rest.png',  opts: { eye: 'rest', theme: 'dark' } },
            { name: 'splash-03-light-wake.png', opts: { eye: 'wake', theme: 'light' } },
            { name: 'splash-04-dark-wake.png',  opts: { eye: 'wake', theme: 'dark' } }
          ]
          for (const c of cases) {
            await mainWindow.webContents.executeJavaScript(`window.__replayNoefLareSplash && window.__replayNoefLareSplash(${JSON.stringify(c.opts)}); void 0`)
            await wait(650)
            const img = await mainWindow.webContents.capturePage()
            writeFileSync(join(outDir, c.name), img.toPNG())
            await mainWindow.webContents.executeJavaScript(`document.querySelector('.nf-splash-v2')?.click()`)
            await wait(450)
          }
          // Create quick account + capture Home screen + Settings -> 通用与外观 to verify new icon & unified card
          await mainWindow.webContents.executeJavaScript(`(() => {
            const input = document.querySelector('.nf-onboard-field input[type="text"]');
            if (input) {
              const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
              setter.call(input, '测试创作者');
              input.dispatchEvent(new Event('input', { bubbles: true }));
              document.querySelector('.nf-onboard-submit')?.click();
            }
          })()`)
          await wait(350)
          const grant = ensureHearth().home()
          await mainWindow.webContents.executeJavaScript(`(async () => {
            const s = await window.__nfNoe.request('space.mount', ${JSON.stringify(grant)});
            window.__nfNoe.spaces = await window.__nfNoe.request('space.list');
            await window.__nfNoe.selectSpace(s.id);
            window.dispatchEvent(new Event('workspace'));
          })()`)
          await wait(450)
          await snap('splash-05-home.png')
          await mainWindow.webContents.executeJavaScript(`window.dispatchEvent(new CustomEvent('open-settings', { detail: 'general' }))`)
          await wait(450)
          await mainWindow.webContents.executeJavaScript(`document.querySelector('.nf-splash-unified')?.scrollIntoView({ block: 'center' })`)
          await snap('splash-06-settings.png')
          console.log('SMOKE_SPLASHES=' + JSON.stringify({ ok: errors.length === 0, count: cases.length, errors }))
          return
        }

        // Check if this is a second cold-boot verification run (account & space already persisted)
        const isColdRebootCheck = process.argv.includes('--verify-cold-boot')
        if (isColdRebootCheck) {
          await wait(700)
          const coldBootMetrics = await mainWindow.webContents.executeJavaScript(`(() => {
            const homeStage = document.querySelector('.nf-home-stage');
            const rightArea = document.getElementById('rightArea');
            const rightVisible = rightArea && getComputedStyle(rightArea).display !== 'none';
            return {
              isHomeVisible: !!homeStage,
              isRightHidden: !rightVisible,
              bodyClasses: document.body.className
            };
          })()`)
          await snap('07-cold-reboot-home.png')
          console.log('SMOKE_COLD_BOOT=' + JSON.stringify({
            ok: errors.length === 0 && coldBootMetrics.isHomeVisible && coldBootMetrics.isRightHidden,
            coldBootMetrics, errors
          }))
          return
        }

        // 1. Fresh-user Account Sign-In Gate
        const signInMetrics = await mainWindow.webContents.executeJavaScript(`(() => {
          const dialog = document.querySelector('.nf-onboard-backdrop');
          return {
            shown: !!dialog,
            hasNoSpace: window.__nfNoe.spaces.length === 0,
            title: dialog?.querySelector('h1')?.innerText || ''
          };
        })()`)
        await snap('01-onboarding-signin.png')

        // Create a local account through the real form UI
        await mainWindow.webContents.executeJavaScript(`(() => {
          const input = document.querySelector('.nf-onboard-field input[type="text"]');
          if (!input) return;
          const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
          setter.call(input, '测试创作者');
          input.dispatchEvent(new Event('input', { bubbles: true }));
          const submit = document.querySelector('.nf-onboard-submit');
          if (submit) submit.click();
        })()`)
        await wait(500)

        // 2. Guided Workspace Folder Picker (single-step Finder card, no silent AGENTS.md)
        const workspaceStepMetrics = await mainWindow.webContents.executeJavaScript(`(() => {
          const dialog = document.querySelector('.nf-onboard-backdrop');
          const choiceCount = dialog?.querySelectorAll('.nf-onboard-choice').length || 0;
          return {
            shown: !!dialog,
            heading: dialog?.querySelector('h2')?.innerText || '',
            choiceCount,
            mentionsAgentsMd: (dialog?.innerText || '').includes('AGENTS.md'),
            noAutoSpace: window.__nfNoe.spaces.length === 0
          };
        })()`)
        await snap('02-onboarding-workspace.png')

        // Mount an isolated temp smoke workspace using Hearth host grant and verify NO AGENTS.md is auto-created!
        const smokeGrant = ensureHearth().home()
        const mountedInfo = await mainWindow.webContents.executeJavaScript(`(async () => {
          const grant = ${JSON.stringify(smokeGrant)};
          const s = await window.__nfNoe.request('space.mount', grant);
          window.__nfNoe.spaces = await window.__nfNoe.request('space.list');
          window.__nfDesk.db.lastSpace = s.id;
          await window.__nfNoe.selectSpace(s.id);
          window.dispatchEvent(new Event('workspace'));
          return { path: s.path };
        })()`)
        const autoAgentsCreated = existsSync(join(mountedInfo.path, 'AGENTS.md'))
        await wait(600)

        // 3. Default Centered Home + click 「新会话」 enters lazy new-session Home (0 empty junk rows) + focuses composer + shows WorkspacePicker!
        await mainWindow.webContents.executeJavaScript(`document.querySelector('.nf-new-chat-btn')?.click()`)
        await wait(450)
        const homeMetrics = await mainWindow.webContents.executeJavaScript(`(() => {
          const btn = document.querySelector('.nf-new-chat-btn');
          const kbd = btn?.querySelector('.nf-nav-kbd');
          const onboardGone = !document.querySelector('.nf-onboard-backdrop');
          const homeVisible = !!document.querySelector('.nf-home-stage');
          const hasWsChip = !!document.querySelector('.nf-home-stage .nf-ws-chip');
          const kbdOpacity = kbd ? parseFloat(getComputedStyle(kbd).opacity) : -1;
          const activeTag = document.activeElement?.tagName || '';
          const rowCount = document.querySelectorAll('.nf-side-row').length;
          return {
            onboardGone, homeVisible, hasWsChip,
            label: btn?.innerText?.trim() || '',
            kbdHiddenAtRest: kbdOpacity === 0,
            focusedTextareaOnClick: activeTag === 'TEXTAREA',
            rowCount
          };
        })()`)
        // Collapse workspace, then click row's 「+」 button -> verify auto-expand + lazy new session targeting that workspace!
        await mainWindow.webContents.executeJavaScript(`document.querySelector('.nf-ws-toggle')?.click()`)
        await wait(200)
        await mainWindow.webContents.executeJavaScript(`document.querySelector('.nf-ws-act[title*="新建会话"]')?.click()`)
        await wait(450)
        const plusMetrics = await mainWindow.webContents.executeJavaScript(`(() => {
          const wsChipText = document.querySelector('.nf-home-stage .nf-ws-chip')?.textContent?.trim() || '';
          const activeTag = document.activeElement?.tagName || '';
          const expanded = !!document.querySelector('.nf-ws-sessions');
          return { wsChipText, focused: activeTag === 'TEXTAREA', expanded };
        })()`)
        await snap('03-new-session-created.png')

        // 4. Open NewTabPanel -> verify ONE 「新建文稿」 card (no duplicate 新建口播脚本)
        await mainWindow.webContents.executeJavaScript(`document.querySelector('.nf-pane-toggle')?.click()`)
        await wait(400)
        const newTabMetrics = await mainWindow.webContents.executeJavaScript(`(() => {
          const text = document.getElementById('newTabSlot')?.innerText || '';
          return {
            hasUnifiedNewDoc: text.includes('新建文稿'),
            hasDuplicateScriptCard: text.includes('新建口播脚本')
          };
        })()`)
        await snap('04-newtab-deduped.png')

        // 5. Create doc, type 3 paragraphs, switch to 口播 mode & verify IME typing + [data-tc] attribute decorations + compact toolbar!
        await mainWindow.webContents.executeJavaScript(`document.querySelector('.nf-tool-item.is-primary')?.click()`)
        await wait(700)
        await mainWindow.webContents.executeJavaScript(`(() => {
          const ed = window.__nfDesk?.studio?.editor;
          if (ed) {
            ed.commands.setContent('<p>第一段开场：写不出好开头，往往是因为你太早讲道理了。先给读者一个具体的动作和画面。</p><p>第二段展开：我们把一个日常观察拆成三个短句，每句话控制在二十个字以内，口播念起来就会特别顺畅。</p><p>第三段收尾：如果你也想测试口播节奏，直接点右上角的口播按钮，每一段左边都会实时算出时间码。</p>');
          }
          window.__nfDesk?.studio?.toggleKind?.();
        })()`)
        await wait(350)
        // Simulate real Chinese IME composition typing into ProseMirror while in 口播 mode
        const imeMetrics = await mainWindow.webContents.executeJavaScript(`(() => {
          const ed = window.__nfDesk?.studio?.editor;
          const pm = document.querySelector('#body .ProseMirror');
          if (!ed || !pm) return { ok: false };
          ed.commands.focus('end');
          pm.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true, data: '' }));
          ed.commands.insertContent(' 中文输入测试');
          pm.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: '中文输入测试' }));
          const ps = Array.from(pm.querySelectorAll('p'));
          const widgetChildren = ps.filter(p => p.querySelector('.nf-para-tc, [contenteditable="false"]')).length;
          const titleRect = document.getElementById('title')?.getBoundingClientRect();
          const barRect = document.getElementById('mini')?.getBoundingClientRect();
          const rightTools = document.getElementById('editorRightTools');
          return {
            ok: ed.getText().includes('中文输入测试') && widgetChildren === 0,
            typedPresent: ed.getText().includes('中文输入测试'),
            widgetChildren,
            noTitleOverlap: !!(titleRect && barRect && titleRect.top >= barRect.bottom - 2),
            toolbarOverflow: rightTools ? (rightTools.scrollWidth > rightTools.clientWidth + 2) : false
          };
        })()`)
        await wait(350)
        const scriptModeMetrics = await mainWindow.webContents.executeJavaScript(`(() => {
          const studio = document.getElementById('studio');
          const timeBtn = document.getElementById('speakTime');
          const tcs = Array.from(document.querySelectorAll('#studio.is-script #body .ProseMirror > [data-tc]')).map(n => n.getAttribute('data-tc'));
          return {
            isScriptClass: !!studio?.classList.contains('is-script'),
            speakTimeVisible: !!(timeBtn && !timeBtn.hidden),
            speakTimeText: timeBtn?.textContent || '',
            timecodeCount: tcs.length,
            timecodes: tcs
          };
        })()`)
        await snap('05-editor-script-timecodes.png')

        // 6. Open Resource Space (资料空间), verify menu says 「删除文稿」 (NOT 「移到回收站」 or 「定稿」), then delete article & verify disk/index/tab cleanup!
        await mainWindow.webContents.executeJavaScript(`(() => {
          const btn = Array.from(document.querySelectorAll('#sidebarHost .nf-nav-item')).find(b => b.innerText.includes('资料空间'));
          if (btn) btn.click();
        })()`)
        await wait(500)
        const deleteMenuMetrics = await mainWindow.webContents.executeJavaScript(`(() => {
          const dot = document.querySelector('.dotMenu');
          if (dot) dot.click();
          const menuText = document.getElementById('menu')?.innerText || '';
          const galleryText = document.getElementById('gallerySlot')?.innerText || '';
          document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
          return {
            hasDeleteAction: menuText.includes('删除文稿') || menuText.includes('删除文章'),
            hasOldRecycleBin: menuText.includes('移到回收站'),
            hasDraftFinalTabs: galleryText.includes('已定稿') || menuText.includes('定稿并留存版本')
          };
        })()`)
        await wait(250)
        const deleteResult = await mainWindow.webContents.executeJavaScript(`(async () => {
          const noe = window.__nfNoe;
          const cur = window.__nfDesk?.current;
          const spacePath = noe.space.path;
          const rel = cur?.hlink?.rel || noe.rows[0]?.rel || '';
          const workId = cur?.hlink?.id || noe.rows[0]?.id || '';
          const target = cur?.hlink ? cur : { hlink: { spaceId: noe.space.id, id: workId, rel }, id: workId };
          await noe.deleteWork(target);
          window.dispatchEvent(new CustomEvent('article-deleted', { detail: { workId, localId: cur?.id || '' } }));
          return {
            spacePath,
            rel,
            rowsRemaining: noe.rows.filter(r => r.rel !== 'AGENTS.md').length
          };
        })()`)
        await wait(300)
        const fileGoneOnDisk = !deleteResult.rel || !existsSync(join(deleteResult.spacePath, deleteResult.rel))
        const openTabsAfterDel = await mainWindow.webContents.executeJavaScript(`document.querySelectorAll('#canvasHead .nf-tab').length`)
        await snap('06-gallery-after-delete.png')

        console.log('SMOKE_V101_REPORT=' + JSON.stringify({
          ok: errors.length === 0
            && homeMetrics.onboardGone && homeMetrics.homeVisible && homeMetrics.hasWsChip && homeMetrics.rowCount === 0 && homeMetrics.focusedTextareaOnClick
            && plusMetrics.focused && plusMetrics.expanded && !!plusMetrics.wsChipText
            && deleteMenuMetrics.hasDeleteAction && !deleteMenuMetrics.hasOldRecycleBin
            && fileGoneOnDisk && deleteResult.rowsRemaining === 0 && openTabsAfterDel === 0,
          homeMetrics, plusMetrics, deleteMenuMetrics, fileGoneOnDisk, rowsRemaining: deleteResult.rowsRemaining, openTabsAfterDel, errors
        }))
      } catch (e) {
        console.error('SMOKE_FAILED', e)
      } finally {
        app.quit()
      }
    })
  }

  mainWindow.webContents.on('did-start-navigation', (_ev, _url, _isInPlace, isMainFrame) => {
    if (isMainFrame) hearth?.discardPage()
  })

  mainWindow.on('closed', () => {
    hearth?.discardPage()
    mainWindow = null
  })
}

function setupTrayAndShortcuts() {
  const isMac = process.platform === 'darwin'
  const isTest = CHANNEL_INFO.channel === 'test'
  const capKeyAccel = isTest ? 'CommandOrControl+Alt+Shift+S' : 'Alt+Shift+S'
  const searchKeyAccel = isTest ? 'CommandOrControl+Alt+Shift+L' : 'Alt+Shift+L'
  const capKeyLabel = isMac ? (isTest ? '⌃⌥⇧S' : '⌥⇧S') : (isTest ? 'Ctrl+Alt+Shift+S' : 'Alt+Shift+S')
  const searchKeyLabel = isMac ? (isTest ? '⌃⌥⇧L' : '⌥⇧L') : (isTest ? 'Ctrl+Alt+Shift+L' : 'Alt+Shift+L')
  try {
    const iconPath = isMac
      ? join(ROOT_DIR, 'assets', 'Susie-Icons', 'dock', 'icon-64.png')
      : (resolveAppIcon() || join(ROOT_DIR, 'assets', 'Susie-Icons', 'dock', 'icon-64.png'))
    if (existsSync(iconPath)) {
      const baseImg = nativeImage.createFromPath(iconPath)
      const img = isMac ? baseImg.resize({ width: 18, height: 18 }) : baseImg
      tray = new Tray(img)
      tray.setToolTip(`${CHANNEL_INFO.displayName}`)
      const showMain = () => {
        if (!mainWindow || mainWindow.isDestroyed()) createWindow()
        if (mainWindow.isMinimized()) mainWindow.restore()
        mainWindow.show()
        mainWindow.focus()
      }
      const menu = Menu.buildFromTemplate([
        { label: `打开 ${CHANNEL_INFO.displayName} 工作台`, click: showMain },
        { type: 'separator' },
        { label: `屏幕捕捉 (${capKeyLabel})`, click: () => triggerCapture('scan') },
        { label: '选择窗口/屏幕捕捉…', click: () => triggerCapture('pick') },
        { label: '试用连摘 (体验原生 OCR)', click: () => triggerCapture('practice') },
        { label: '打开图片识字…', click: () => pickImageForCapture() },
        { type: 'separator' },
        { label: `搜索记忆流 (${searchKeyLabel})`, click: () => { showMain(); sendAppEvent('focus-search') } },
        { type: 'separator' },
        { label: `退出 ${CHANNEL_INFO.displayName}`, click: () => app.quit() }
      ])
      tray.setContextMenu(menu)
      if (!isMac) tray.on('click', showMain)
    }
  } catch (e) {
    console.log('[Tray skipped]', e.message)
  }

  // Register channel-scoped shortcuts so test & release apps can run side by side without stealing hotkeys.
  try {
    const okS = globalShortcut.register(capKeyAccel, () => triggerCapture('scan'))
    if (!okS && !isTest) {
      globalShortcut.register('CommandOrControl+Shift+E', () => triggerCapture('scan'))
      console.log('[Shortcut] Alt+Shift+S occupied; bound Cmd/Ctrl+Shift+E fallback')
    }
    const okL = globalShortcut.register(searchKeyAccel, () => {
      if (!mainWindow) createWindow()
      mainWindow.show()
      mainWindow.focus()
      sendAppEvent('focus-search')
    })
    if (!okL && !isTest) {
      globalShortcut.register('CommandOrControl+Shift+L', () => {
        if (!mainWindow) createWindow()
        mainWindow.show()
        mainWindow.focus()
        sendAppEvent('focus-search')
      })
    }
  } catch (e) {
    console.log('[Shortcut error]', e.message)
  }
}

function triggerCapture(mode = 'scan', imagePath = null) {
  const bridge = ensureCaptureBridge()
  bridge.start({ mode, imagePath })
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

ipcMain.handle('noeflare:op', async (_event, body = {}) => {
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

    case 'hearthDefaultSpace':
      return ensureHearth().defaultSpace(app.getPath('documents'))

    case 'hearthPick': {
      const res = await dialog.showOpenDialog(mainWindow, {
        title: '选择或新建工作区文件夹',
        buttonLabel: '选择为工作区',
        properties: ['openDirectory', 'createDirectory']
      })
      if (res.canceled || !res.filePaths[0]) return null
      return ensureHearth().authorize(res.filePaths[0], body.name)
    }

    case 'load':
      return {
        corpus: loadClips(),
        quotes: loadClips(),
        db: readJson(DRAFTS_FILE, { schema: 1, works: [], active: '' }),
        layout: loadLayout(),
        workspace: { root: '', files: [] },
        prefs: loadPrefs(),
        appInfo: {
          ...CHANNEL_INFO,
          dataDir: DATA_DIR,
          hasReleaseCorpus: CHANNEL_INFO.channel === 'test' && existsSync(join(RELEASE_DATA_DIR, 'corpus.json'))
        }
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
      setDockIconState('rest')
      return true
    }

    case 'storeSuggestion': {
      const { ok } = await addClipObject(body)
      return ok
    }

    case 'update': {
      if (hearth?.isReady()) {
        try {
          const updated = normalizeCorpusItem(await hearth.callKernel('corpus.update', { ...body, ref: body.id }))
          if (mainWindow && !mainWindow.isDestroyed()) {
            mainWindow.webContents.send('corpus:updated', loadClips())
          }
          return updated
        } catch (e) {
          if (/已损坏|格式异常|E_CORRUPT/.test(e?.message || '')) throw e
          /* fallback below */
        }
      }
      const clips = loadClipsStrict()
      const idx = clips.findIndex(x => x.id === body.id)
      if (idx < 0) throw new Error('未找到这条语料。')
      const updated = normalizeCorpusItem({ ...clips[idx], ...body })
      clips[idx] = updated
      saveClips(clips)
      return updated
    }

    case 'remove': {
      if (hearth?.isReady()) {
        try {
          await hearth.callKernel('corpus.remove', { ref: body.id })
          if (mainWindow && !mainWindow.isDestroyed()) {
            mainWindow.webContents.send('corpus:updated', loadClips())
          }
          return true
        } catch (e) {
          if (/已损坏|格式异常|E_CORRUPT/.test(e?.message || '')) throw e
          /* fallback below */
        }
      }
      const clips = loadClipsStrict().filter(x => x.id !== body.id)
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
      const safeTitle = sanitizeFilename(body.title, '未命名', 60) + '.md'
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
        defaultPath: 'Susie-语料摘录.md'
      })
      if (saved.canceled || !saved.filePath) return false
      writeFileSync(saved.filePath, md, 'utf8')
      return true
    }

    case 'importReleaseCorpus': {
      // Strictly READ-ONLY copy from formal NoefLare corpus.json into isolated test channel
      const releaseCorpus = join(RELEASE_DATA_DIR, 'corpus.json')
      if (!existsSync(releaseCorpus)) return { imported: 0, skipped: 0, failed: 0, total: loadClipsStrict().length, message: '未找到正式版语料库' }
      const raw = readJson(releaseCorpus, null)
      const arr = Array.isArray(raw) ? raw : (raw?.items ?? raw?.clips)
      if (!Array.isArray(arr)) return { imported: 0, skipped: 0, failed: 0, total: loadClipsStrict().length, message: '正式版语料格式不可解析' }
      const existing = loadClipsStrict()
      let imported = 0
      let skipped = 0
      let failed = 0
      for (const item of arr) {
        if (!item || !String(item.text || '').trim()) { skipped++; continue }
        const c = normalizeCorpusItem(item)
        if (existing.some(e => e.id === c.id || (e.text === c.text && (!c.originUrl || e.originUrl === c.originUrl)))) {
          skipped++
          continue
        }
        if (hearth?.isReady()) {
          try {
            const res = await hearth.callKernel('corpus.add', c)
            if (res?.created === true && !res?.duplicate) {
              existing.push(normalizeCorpusItem(res))
              imported++
            } else {
              skipped++
            }
          } catch (e) {
            if (/已损坏|格式异常|E_CORRUPT/.test(e?.message || '')) throw e
            failed++
          }
        } else {
          existing.push(c)
          imported++
        }
      }
      if (imported > 0) {
        existing.sort((a, b) => b.createdAt - a.createdAt)
        if (!hearth?.isReady()) saveClips(existing)
        else if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('corpus:updated', loadClips())
      }
      return { imported, skipped, failed, total: loadClips().length }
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
        const c = normalizeCorpusItem(item)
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

    case 'saveArticleAsset': {
      const metaDirName = body.spaceRoot && existsSync(join(body.spaceRoot, '.noeflare')) && !existsSync(join(body.spaceRoot, '.susie'))
        ? '.noeflare'
        : '.susie'
      const assetsBase = body.spaceRoot && existsSync(body.spaceRoot)
        ? join(body.spaceRoot, metaDirName, 'assets')
        : join(DATA_DIR, 'assets')
      mkdirSync(assetsBase, { recursive: true })
      let buf = null
      let ext = '.png'
      if (typeof body.dataUrl === 'string' && body.dataUrl.startsWith('data:image/')) {
        const m = body.dataUrl.match(/^data:image\/([a-z0-9+.-]+);base64,(.+)$/i)
        if (!m) throw new Error('图片格式无效')
        const rawExt = m[1].toLowerCase().replace('jpeg', 'jpg').replace('svg+xml', 'svg')
        ext = '.' + rawExt.replace(/[^a-z0-9]/g, '')
        buf = Buffer.from(m[2], 'base64')
      } else if (typeof body.filePath === 'string' && existsSync(body.filePath)) {
        buf = readFileSync(body.filePath)
        ext = extname(body.filePath).toLowerCase() || '.png'
      }
      if (!buf || !buf.length) throw new Error('没有可用的图片数据')
      const hash = crypto.createHash('sha1').update(buf).digest('hex').slice(0, 16)
      const fileName = `${hash}${ext}`
      const dest = join(assetsBase, fileName)
      if (!existsSync(dest)) writeFileSync(dest, buf)
      return {
        fileUrl: pathToFileURL(dest).href,
        relPath: body.spaceRoot && existsSync(body.spaceRoot) ? `${metaDirName}/assets/${fileName}` : fileName,
        name: String(body.name || fileName).replace(/\.[^.]+$/, '')
      }
    }

    case 'pickArticleImage': {
      const res = await dialog.showOpenDialog(mainWindow, {
        title: '插入图片',
        properties: ['openFile'],
        filters: [{ name: '图片文件', extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg'] }]
      })
      if (res.canceled || !res.filePaths[0]) return null
      const src = res.filePaths[0]
      const buf = readFileSync(src)
      const ext = extname(src).toLowerCase() || '.png'
      const metaDirName = body.spaceRoot && existsSync(join(body.spaceRoot, '.noeflare')) && !existsSync(join(body.spaceRoot, '.susie'))
        ? '.noeflare'
        : '.susie'
      const assetsBase = body.spaceRoot && existsSync(body.spaceRoot)
        ? join(body.spaceRoot, metaDirName, 'assets')
        : join(DATA_DIR, 'assets')
      mkdirSync(assetsBase, { recursive: true })
      const hash = crypto.createHash('sha1').update(buf).digest('hex').slice(0, 16)
      const fileName = `${hash}${ext}`
      const dest = join(assetsBase, fileName)
      if (!existsSync(dest)) copyFileSync(src, dest)
      return {
        fileUrl: pathToFileURL(dest).href,
        relPath: body.spaceRoot && existsSync(body.spaceRoot) ? `${metaDirName}/assets/${fileName}` : fileName,
        name: basename(src).replace(/\.[^.]+$/, '')
      }
    }

    case 'pickCorpusMedia': {
      const isVideo = body.mediaType === 'video'
      const res = await dialog.showOpenDialog(mainWindow, {
        title: isVideo ? '选择短视频语料' : '选择图片语料',
        properties: ['openFile'],
        filters: isVideo
          ? [{ name: '视频文件', extensions: ['mp4', 'mov', 'webm', 'm4v'] }]
          : [{ name: '图片文件', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif'] }],
      })
      if (res.canceled || !res.filePaths[0]) {
        return { cancelled: true, sourcePath: '', fileName: '', mime: '', size: 0 }
      }
      const sourcePath = res.filePaths[0]
      const st = statSync(sourcePath)
      const ext = extname(sourcePath).toLowerCase()
      const mimeMap = {
        '.png': 'image/png',
        '.jpg': 'image/jpeg',
        '.jpeg': 'image/jpeg',
        '.webp': 'image/webp',
        '.gif': 'image/gif',
        '.mp4': 'video/mp4',
        '.mov': 'video/quicktime',
        '.webm': 'video/webm',
        '.m4v': 'video/mp4',
      }
      return {
        cancelled: false,
        sourcePath,
        fileName: basename(sourcePath),
        mime: mimeMap[ext] || (isVideo ? 'video/mp4' : 'image/png'),
        size: st.size,
      }
    }

    case 'pickSkillSource': {
      const isWin = process.platform === 'win32'
      const pickDir = isWin && body.mode === 'directory'
      const opts = isWin
        ? (pickDir
            ? { title: '选择包含 SKILL.md 的技能文件夹', properties: ['openDirectory'] }
            : { title: '选择技能文件 (SKILL.md / .md)', properties: ['openFile'], filters: [{ name: '技能文件 (SKILL.md / .md)', extensions: ['md', 'markdown'] }] })
        : { title: '选择技能文件夹或 SKILL.md 文件', properties: ['openFile', 'openDirectory'], filters: [{ name: '技能文件 (SKILL.md / .md)', extensions: ['md', 'markdown'] }] }
      const res = await dialog.showOpenDialog(mainWindow, opts)
      if (res.canceled || !res.filePaths[0]) return null
      return res.filePaths[0]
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
      } else if (process.platform === 'win32') {
        shell.openExternal('ms-settings:regionlanguage')
      }
      return true
    case 'revealApp': {
      const target = app.isPackaged
        ? (process.platform === 'darwin' ? dirname(dirname(dirname(process.execPath))) : process.execPath)
        : ROOT_DIR
      shell.showItemInFolder(target)
      return true
    }
    case 'revealPath':
      if (typeof body.path === 'string' && existsSync(body.path)) {
        shell.showItemInFolder(body.path)
        return true
      }
      return false

    case 'listWorkspaceFiles': {
      const root = body.spaceRoot
      if (!root || !existsSync(root) || !isAllowedLocalPath(root)) return { root: root || '', entries: [] }
      const SKIP = new Set(['.git', 'node_modules', '.noeflare', '.obsidian', '.trash', '.DS_Store'])
      const IMG = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg', '.bmp', '.heic'])
      const PDF = new Set(['.pdf'])
      const MD = new Set(['.md', '.markdown'])
      const TXT = new Set(['.txt', '.csv', '.json', '.yaml', '.yml', '.xml', '.html', '.css', '.js', '.ts', '.py', '.srt', '.vtt'])
      const AUDIO = new Set(['.mp3', '.m4a', '.wav', '.aac', '.ogg', '.flac'])
      const VIDEO = new Set(['.mp4', '.mov', '.webm', '.m4v', '.mkv'])
      const entries = []
      const walk = (dir, relBase, depth) => {
        if (depth > 5 || entries.length >= 800) return
        let items = []
        try { items = readdirSync(dir) } catch { return }
        for (const name of items) {
          if (entries.length >= 800) break
          if (SKIP.has(name) || name.startsWith('._')) continue
          const abs = join(dir, name)
          let st
          try { st = statSync(abs) } catch { continue }
          const rel = relBase ? `${relBase}/${name}` : name
          if (st.isDirectory()) {
            entries.push({ name, rel, folder: relBase, absPath: abs, fileUrl: pathToFileURL(abs).href, isDir: true, ext: '', kind: 'dir', size: 0, mtimeMs: st.mtimeMs })
            walk(abs, rel, depth + 1)
          } else if (st.isFile()) {
            const ext = extname(name).toLowerCase()
            const kind = IMG.has(ext) ? 'image' : PDF.has(ext) ? 'pdf' : MD.has(ext) ? 'markdown' : TXT.has(ext) ? 'text' : AUDIO.has(ext) ? 'audio' : VIDEO.has(ext) ? 'video' : 'other'
            entries.push({ name, rel, folder: relBase, absPath: abs, fileUrl: pathToFileURL(abs).href, isDir: false, ext, kind, size: st.size, mtimeMs: st.mtimeMs })
          }
        }
      }
      walk(root, '', 0)
      return { root, entries }
    }

    case 'readLocalText': {
      const absPath = body.absPath
      if (!absPath || !existsSync(absPath)) throw new Error('找不到文件')
      if (!isAllowedLocalPath(absPath)) throw new Error('无权访问工作区之外的文件')
      const st = statSync(absPath)
      if (!st.isFile()) throw new Error('不是普通文件')
      if (st.size > 2 * 1024 * 1024) throw new Error('文件超过 2 MB，请用外部应用打开')
      const maxBytes = Math.min(Number(body.maxBytes) || 40000, 120000)
      const buf = readFileSync(absPath)
      const truncated = buf.length > maxBytes
      return { text: buf.subarray(0, maxBytes).toString('utf8'), truncated, size: st.size }
    }

    case 'trashLocalFile': {
      const absPath = body.absPath
      if (!absPath || !existsSync(absPath)) return { ok: true, missing: true }
      if (!isAllowedLocalPath(absPath)) throw new Error('无权删除工作区之外的文件')
      await shell.trashItem(absPath)
      return { ok: true }
    }

    case 'importWorkspaceFiles': {
      const root = body.spaceRoot
      if (!root || !existsSync(root)) throw new Error('工作区目录不可用')
      if (!isAllowedLocalPath(root)) throw new Error('无权写入未授权的目录')
      const IMPORT_DOC_EXTS = ['pdf', 'md', 'markdown', 'txt', 'html', 'htm', 'json', 'csv', 'tsv', 'yaml', 'yml', 'xml', 'srt', 'vtt']
      const IMPORT_IMG_EXTS = ['png', 'jpg', 'jpeg', 'webp', 'gif', 'svg']
      const IMPORT_MEDIA_EXTS = ['mp3', 'wav', 'm4a', 'ogg', 'flac', 'aac', 'mp4', 'mov', 'webm']
      const IMPORT_ALL_EXTS = [...IMPORT_DOC_EXTS, ...IMPORT_IMG_EXTS, ...IMPORT_MEDIA_EXTS]
      const IMPORT_EXT_SET = new Set(IMPORT_ALL_EXTS.map(e => '.' + e))
      const res = await dialog.showOpenDialog(mainWindow, {
        title: '导入资料到作品库',
        properties: ['openFile', 'multiSelections'],
        filters: [
          { name: '支持的资料（PDF / 图片 / 音视频 / 文本）', extensions: IMPORT_ALL_EXTS },
          { name: '文档与文本', extensions: IMPORT_DOC_EXTS },
          { name: '图片与矢量图', extensions: IMPORT_IMG_EXTS },
          { name: '音频与视频', extensions: IMPORT_MEDIA_EXTS },
        ]
      })
      if (res.canceled || !res.filePaths.length) return { count: 0, files: [], skipped: [] }
      const folder = String(body.folder || '').replace(/^[\\/]+|[\\/]+$/g, '')
      const targetDir = folder ? join(root, folder) : root
      mkdirSync(targetDir, { recursive: true })
      const imported = []
      const skipped = []
      for (const src of res.filePaths) {
        const base = basename(src)
        const ext = extname(base)
        if (!IMPORT_EXT_SET.has(ext.toLowerCase())) {
          skipped.push(base)
          continue
        }
        const stem = ext ? base.slice(0, -ext.length) : base
        let dest = join(targetDir, base)
        let n = 2
        while (existsSync(dest)) { dest = join(targetDir, `${stem}-${n}${ext}`); n++ }
        copyFileSync(src, dest)
        imported.push(dest)
      }
      return { count: imported.length, files: imported, skipped }
    }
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
      if (!id || !sessionCapturedIds.has(id)) return false
      sessionCapturedIds.delete(id)
      if (hearth?.isReady()) {
        await hearth.callKernel('corpus.remove', { ref: id }).catch(() => {})
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('corpus:updated', loadClips())
        }
      } else {
        saveClips(loadClipsStrict().filter(x => x.id !== id))
      }
      return true
    }
    case 'previewIgnition':
      igniteFeedback()
      return true
    case 'openLocalPath': {
      const target = String(body.path || '')
      if (!isAllowedLocalPath(target)) throw new Error('不允许打开工作区之外的本地路径')
      if (body.reveal) shell.showItemInFolder(target)
      else await shell.openPath(target)
      return true
    }
    case 'exportDocument': {
      const format = String(body.format || 'md').toLowerCase()
      const allowedFormats = new Set(['pdf', 'png', 'docx', 'html', 'md'])
      if (!allowedFormats.has(format)) throw new Error('不支持的导出格式：' + format)
      const extLabel = { pdf: 'PDF 文档', png: 'PNG 长图', docx: 'Word 文档', html: 'HTML 网页', md: 'Markdown 文件' }
      const safeStem = sanitizeFilename(body.title, '未命名文稿', 60)
      let destPath = body.targetPath ? resolve(String(body.targetPath)) : ''
      if (!destPath) {
        const downloadsDir = app.getPath('downloads')
        const picked = await dialog.showSaveDialog(mainWindow, {
          title: `导出 ${extLabel[format]}`,
          defaultPath: join(downloadsDir, `${safeStem}.${format}`),
          filters: [{ name: extLabel[format], extensions: [format] }]
        })
        if (picked.canceled || !picked.filePath) return { ok: false, cancelled: true }
        destPath = picked.filePath
      } else {
        mkdirSync(dirname(destPath), { recursive: true })
      }
      if (format === 'md' && body.sourceAbsPath) {
        let same = false
        try { same = resolve(destPath) === resolve(String(body.sourceAbsPath)) } catch {}
        if (same) return { ok: false, sameAsSource: true, filePath: destPath }
      }
      const allowedRoots = [DATA_DIR]
      if (body.spaceRoot) allowedRoots.push(String(body.spaceRoot))
      const spacesReg = readJson(join(DATA_DIR, 'hearth', 'spaces.json'), null)
      if (Array.isArray(spacesReg?.spaces)) {
        for (const s of spacesReg.spaces) if (s?.path) allowedRoots.push(s.path)
      }
      const inlineLocalImages = rawHtml => String(rawHtml || '').replace(/src=(["'])(file:\/\/[^"']+)\1/gi, (full, quote, fileUrl) => {
        try {
          const abs = fileURLToPath(fileUrl)
          if (!existsSync(abs) || !isAllowedLocalPath(abs)) return full
          const ext = extname(abs).toLowerCase().slice(1)
          const mime = ext === 'jpg' || ext === 'jpeg' ? 'image/jpeg'
            : ext === 'svg' ? 'image/svg+xml'
            : ext === 'webp' ? 'image/webp'
            : ext === 'gif' ? 'image/gif'
            : 'image/png'
          const b64 = readFileSync(abs).toString('base64')
          return `src=${quote}data:${mime};base64,${b64}${quote}`
        } catch {
          return full
        }
      })

      let outBuf
      if (format === 'md') {
        outBuf = Buffer.from(String(body.markdown || ''), 'utf8')
      } else if (format === 'docx') {
        outBuf = buildDocxBuffer({
          title: body.title || '未命名文稿',
          doc: body.doc || { type: 'doc', content: [] },
          citations: Array.isArray(body.citations) ? body.citations : [],
          allowedRoots,
        })
      } else if (format === 'html') {
        outBuf = Buffer.from(inlineLocalImages(body.html), 'utf8')
      } else {
        const tmpHtml = join(tmpdir(), `nf-export-${process.pid}-${Date.now()}.html`)
        const finalHtml = inlineLocalImages(body.html)
        writeFileSync(tmpHtml, finalHtml, 'utf8')
        const width = format === 'png' ? 820 : 860
        const win = new BrowserWindow({
          width,
          height: 1100,
          show: false,
          backgroundColor: '#ffffff',
          webPreferences: {
            sandbox: true,
            javascript: true,
            contextIsolation: true,
            nodeIntegration: false,
            offscreen: format === 'png',
          },
        })
        let lastPaintImage = null
        if (format === 'png') {
          win.webContents.on('paint', (_ev, _dirty, image) => {
            if (image && !image.isEmpty()) lastPaintImage = image
          })
        }
        try {
          await win.loadFile(tmpHtml)
          await win.webContents.executeJavaScript('document.fonts && document.fonts.ready ? document.fonts.ready.then(() => true) : true').catch(() => {})
          await new Promise(r => setTimeout(r, 180))
          if (format === 'pdf') {
            outBuf = await win.webContents.printToPDF({
              printBackground: true,
              pageSize: 'A4',
              margins: { top: 0.55, bottom: 0.55, left: 0.55, right: 0.55 },
            })
          } else {
            // Full-height offscreen paint capture (zero macOS WindowServer height clipping, 2x Retina up to 8000 CSS px)
            const dims = await win.webContents.executeJavaScript(`({
              height: Math.max(document.documentElement.scrollHeight, document.body.scrollHeight, 600)
            })`)
            let totalH = Math.ceil(dims.height)
            if (totalH > 8000) {
              const zoom = Math.max(0.5, 8000 / totalH)
              win.webContents.setZoomFactor(zoom)
              await new Promise(r => setTimeout(r, 120))
              totalH = Math.min(8000, Math.ceil(totalH * zoom) + 24)
            }
            lastPaintImage = null
            win.setContentSize(width, totalH)
            for (let i = 0; i < 16; i++) {
              await new Promise(r => setTimeout(r, 60))
              if (lastPaintImage && lastPaintImage.getSize().height >= Math.min(totalH, 1000)) break
            }
            await new Promise(r => setTimeout(r, 140))
            if (!lastPaintImage || lastPaintImage.isEmpty()) {
              lastPaintImage = await win.webContents.capturePage().catch(() => null)
            }
            if (!lastPaintImage || lastPaintImage.isEmpty()) {
              throw new Error('长图渲染为空，请重试或改用 PDF 导出')
            }
            outBuf = lastPaintImage.toPNG()
          }
        } finally {
          if (!win.isDestroyed()) win.destroy()
          try { unlinkSync(tmpHtml) } catch {}
        }
      }
      writeFileSync(destPath, outBuf)
      return { ok: true, filePath: destPath, bytes: outBuf.length, format }
    }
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
    case 'aiStatus': {
      const target = String(body.provider || 'deepseek')
      const statuses = {
        deepseek: !!getSecret('deepseek'),
        gemini: !!getSecret('gemini'),
        custom: !!getSecret('custom')
      }
      if (Array.isArray(body.providers)) {
        for (const rawId of body.providers) {
          const id = String(rawId || '').trim()
          if (id) statuses[id] = !!getSecret(id)
        }
      }
      return {
        configured: !!getSecret(target),
        provider: target,
        statuses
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
      const isCustom = target === 'custom' || target.startsWith('custom:')
      const key = getSecret(target)
      if (!key && (!isCustom || body.requiresKey)) {
        throw new Error(`尚未配置 ${target} API 密钥`)
      }
      const rawBase = isCustom
        ? String(body.baseURL || '').trim().replace(/\/+$/, '')
        : target === 'gemini'
          ? 'https://generativelanguage.googleapis.com/v1beta/openai'
          : 'https://api.deepseek.com'
      if (!rawBase) throw new Error('尚未填写自定义通道 Base URL')
      const resp = await fetch(`${rawBase}/models`, {
        headers: key ? { Authorization: 'Bearer ' + key } : {},
        signal: AbortSignal.timeout(10000)
      })
      if (!resp.ok) throw new Error(`${target} 鉴权或连接失败（HTTP ${resp.status}）`)
      return { ok: true }
    }
    case 'storageStats':
      return await computeStorageStats()
    case 'storageClean': {
      const target = String(body.target || '')
      const { snapshotDirs, tempDir, browserPartDir } = await collectStorageTargets()
      if (target === 'browserCache') {
        const before = await computeBrowserCacheSize(browserPartDir)
        const browserSession = session.fromPartition('persist:noeflare-browser')
        // Strictly clear caches only — NEVER clear cookies or localstorage so logins stay intact.
        await browserSession.clearCache()
        await browserSession.clearStorageData({ storages: ['cachestorage', 'shadercache'] })
        const after = await computeBrowserCacheSize(browserPartDir)
        return { ok: true, freedBytes: Math.max(0, before - after) }
      }
      if (target === 'snapshots') {
        let freedBytes = 0
        for (const dir of snapshotDirs) {
          const parentName = basename(dirname(dir))
          const leafName = basename(dir)
          if ((parentName !== '.susie' && parentName !== '.noeflare') || (leafName !== 'versions' && leafName !== 'trash')) continue
          freedBytes += await emptyDirContentsSafe(dir)
        }
        return { ok: true, freedBytes }
      }
      if (target === 'temp') {
        if (basename(tempDir) !== 'noeflare-tool-spill') return { ok: true, freedBytes: 0 }
        const freedBytes = await emptyDirContentsSafe(tempDir)
        return { ok: true, freedBytes }
      }
      throw new Error('不支持的清理目标：' + target)
    }
    case 'theme':
      nativeTheme.themeSource = body.mode === 'auto' ? 'system' : (body.night ? 'dark' : 'light')
      return true
    case 'updateState':
      return ensureUpdater().getState()
    case 'updateCheck':
      return await ensureUpdater().check({ force: body.force !== false })
    case 'updateDownload':
      return await ensureUpdater().downloadAndOpen()
    case 'updateInstall':
      return await ensureUpdater().installAndRestart()
    case 'updateOpenRelease':
      return ensureUpdater().openReleasePage()
    default:
      throw new Error('暂不支持此操作：' + op)
  }
})

// ---------------- App Lifecycle ----------------
const attachedBrowserWcs = new Set()
let updater = null
let updateCheckTimer = null
let macUpdateStaged = false

function isWindowsNsisInstall() {
  if (process.platform !== 'win32') return false
  const dir = dirname(process.execPath)
  return existsSync(join(dir, 'Uninstall Susie.exe')) || existsSync(join(dir, 'Uninstall NoefLare.exe'))
}

function canUseMacAutoUpdate() {
  return process.platform === 'darwin'
    && app.isPackaged
    && CHANNEL_INFO.channel === 'release'
    && /\/Applications\/(Susie|NoefLare)\.app\//.test(process.execPath)
}

function stageMacSquirrelUpdate(zipPath, { version = '', releaseName = '', notes = '' } = {}) {
  return new Promise((resolvePromise, rejectPromise) => {
    if (!canUseMacAutoUpdate()) {
      rejectPromise(new Error('仅已安装到「应用程序」的正式版支持 macOS 原生自动更新'))
      return
    }
    const token = crypto.randomBytes(16).toString('hex')
    const stat = statSync(zipPath)
    let settled = false
    let timer = null

    const server = createServer((req, res) => {
      try {
        const reqPath = String(req.url || '').split('?')[0]
        if (reqPath === `/${token}/feed.json`) {
          const addr = server.address()
          const port = typeof addr === 'object' && addr ? addr.port : 0
          const payload = JSON.stringify({
            url: `http://127.0.0.1:${port}/${token}/update.zip`,
            name: releaseName || version || 'Susie',
            notes: notes || '',
          })
          res.writeHead(200, {
            'content-type': 'application/json; charset=utf-8',
            'content-length': Buffer.byteLength(payload),
            'cache-control': 'no-store',
          })
          res.end(payload)
          return
        }
        if (reqPath === `/${token}/update.zip`) {
          res.writeHead(200, {
            'content-type': 'application/zip',
            'content-length': stat.size,
            'cache-control': 'no-store',
          })
          createReadStream(zipPath).pipe(res)
          return
        }
        res.writeHead(404)
        res.end()
      } catch {
        try { res.writeHead(500); res.end() } catch {}
      }
    })

    const cleanup = () => {
      if (timer) { clearTimeout(timer); timer = null }
      autoUpdater.removeListener('update-downloaded', onDownloaded)
      autoUpdater.removeListener('update-not-available', onNotAvailable)
      autoUpdater.removeListener('error', onError)
      try { server.close() } catch {}
    }

    const done = (err) => {
      if (settled) return
      settled = true
      cleanup()
      if (err) rejectPromise(err)
      else resolvePromise(true)
    }

    const onDownloaded = () => {
      macUpdateStaged = true
      done(null)
    }
    const onNotAvailable = () => {
      done(new Error('系统更新引擎判定当前已是相同版本'))
    }
    const onError = (err) => {
      done(err instanceof Error ? err : new Error(String(err || 'Squirrel.Mac 校验失败')))
    }

    server.on('error', err => done(err))
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address()
      const port = typeof addr === 'object' && addr ? addr.port : 0
      if (!port) {
        done(new Error('无法启动本地更新回环端口'))
        return
      }
      timer = setTimeout(() => done(new Error('准备自动更新超时')), 120000)
      timer.unref?.()
      autoUpdater.once('update-downloaded', onDownloaded)
      autoUpdater.once('update-not-available', onNotAvailable)
      autoUpdater.once('error', onError)
      try {
        autoUpdater.setFeedURL({
          url: `http://127.0.0.1:${port}/${token}/feed.json`,
          serverType: 'json',
        })
        autoUpdater.checkForUpdates()
      } catch (err) {
        done(err)
      }
    })
  })
}

async function applyVerifiedUpdate({ filePath, silentUpgrade }) {
  if (process.platform === 'darwin' && macUpdateStaged) {
    hearth?.stop()
    setTimeout(() => autoUpdater.quitAndInstall(), 150)
    return true
  }
  if (process.platform === 'win32' && /setup.*\.exe$/i.test(filePath)) {
    const args = silentUpgrade ? ['/S', '--updated', '--force-run'] : ['--updated']
    hearth?.stop()
    await new Promise(r => setTimeout(r, 180))
    const child = spawn(filePath, args, {
      detached: true,
      stdio: 'ignore',
      windowsHide: !!silentUpgrade,
    })
    child.unref()
    app.quit()
    return true
  }
  throw new Error('当前环境不支持自动静默安装')
}

function ensureUpdater() {
  if (!updater) {
    updater = createUpdater({
      currentVersion: CHANNEL_INFO.version,
      dataDir: DATA_DIR,
      repo: process.env.SUSIE_UPDATE_REPO || process.env.NOEFLARE_UPDATE_REPO || 'xusu1996/noeflare',
      supportsMacAutoUpdate: canUseMacAutoUpdate(),
      canSilentWindowsUpgrade: isWindowsNsisInstall,
      getDownloadsDir: () => app.getPath('downloads'),
      stageMacUpdate: stageMacSquirrelUpdate,
      applyUpdate: applyVerifiedUpdate,
      openPath: p => shell.openPath(p),
      showItemInFolder: p => shell.showItemInFolder(p),
      openExternal: u => shell.openExternal(u),
      onStateChange: st => sendAppEvent('update-state', st),
    })
  }
  return updater
}

app.whenReady().then(() => {
  seedIfNeeded()
  setDockIconState('rest')
  if (CHANNEL_INFO.channel !== 'release' && process.platform === 'darwin') {
    app.dock?.setBadge('DEV')
  }
  registerLocalPreviewProtocol()
  app.on('web-contents-created', (_event, wc) => {
    if (wc.getType() === 'webview') {
      attachedBrowserWcs.add(wc)
      wc.once('destroyed', () => attachedBrowserWcs.delete(wc))
      wc.setWindowOpenHandler(({ url }) => {
        if (/^https?:\/\//i.test(url)) {
          sendAppEvent('browser-open-url', { url, switchTab: true })
        }
        return { action: 'deny' }
      })
    }
  })
  ensureHearth()
  ensureCorpusWatcher()
  ensureCaptureBridge()
  ensureUpdater()
  createWindow()
  setupTrayAndShortcuts()

  if (!isSmokeMode) {
    updateCheckTimer = setTimeout(() => {
      ensureUpdater().check({ force: false }).catch(() => {})
    }, 5000)
    updateCheckTimer.unref?.()
  }

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('will-quit', () => {
  if (updateCheckTimer) { clearTimeout(updateCheckTimer); updateCheckTimer = null }
  if (corpusWatchTimer) { clearTimeout(corpusWatchTimer); corpusWatchTimer = null }
  try { corpusDirWatcher?.close() } catch {}
  corpusDirWatcher = null
  globalShortcut.unregisterAll()
  captureBridge?.dispose?.() || captureBridge?.cancel()
  hearth?.stop()
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
