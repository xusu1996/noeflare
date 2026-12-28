import { createWriteStream, existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'

const CHECK_COOLDOWN_MS = 6 * 60 * 60 * 1000
const DEFAULT_REPO = 'xusu1996/noeflare'
const ALLOWED_DOWNLOAD_HOSTS = new Set([
  'github.com',
  'objects.githubusercontent.com',
  'release-assets.githubusercontent.com',
])

/**
 * Parse versions like `v1.0.041`, `1.0.040`, `0.3.0-rc.4` into comparable numeric tuples.
 */
export function parseVersion(raw) {
  const clean = String(raw || '').trim().replace(/^v/i, '')
  const m = clean.match(/^(\d+)\.(\d+)\.(\d+)(?:-([a-z0-9.-]+))?/i)
  if (!m) return null
  return {
    major: Number(m[1]),
    minor: Number(m[2]),
    patch: Number(m[3]),
    pre: m[4] || '',
    raw: clean,
  }
}

/**
 * Returns >0 if `a > b`, <0 if `a < b`, 0 if equal.
 * Stable release (`1.0.041`) > prerelease (`1.0.041-rc.1`).
 */
export function compareVersions(a, b) {
  const pa = parseVersion(a)
  const pb = parseVersion(b)
  if (!pa || !pb) return 0
  if (pa.major !== pb.major) return pa.major - pb.major
  if (pa.minor !== pb.minor) return pa.minor - pb.minor
  if (pa.patch !== pb.patch) return pa.patch - pb.patch
  if (!pa.pre && pb.pre) return 1
  if (pa.pre && !pb.pre) return -1
  if (pa.pre === pb.pre) return 0
  return pa.pre.localeCompare(pb.pre, undefined, { numeric: true })
}

/**
 * Select the most suitable installer asset from GitHub Release assets for the active OS/arch.
 */
export function pickReleaseAsset(assets = [], platform = process.platform, arch = process.arch) {
  const list = Array.isArray(assets) ? assets.filter(a => a && typeof a.name === 'string' && typeof a.browser_download_url === 'string') : []
  if (!list.length) return null

  const find = re => list.find(a => re.test(a.name))
  let hit = null
  if (platform === 'darwin') {
    if (arch === 'arm64') {
      hit = find(/mac.*arm64.*\.dmg$/i) || find(/arm64.*\.dmg$/i) || find(/\.dmg$/i) || find(/mac.*arm64.*\.zip$/i) || find(/mac.*\.zip$/i)
    } else {
      hit = find(/mac.*(x64|intel).*\.dmg$/i) || find(/\.dmg$/i) || find(/mac.*(x64|intel).*\.zip$/i) || find(/mac.*\.zip$/i)
    }
  } else if (platform === 'win32') {
    hit = find(/win.*portable.*\.zip$/i) || find(/win.*\.exe$/i) || find(/\.exe$/i) || find(/win.*\.zip$/i)
  } else {
    hit = find(/\.AppImage$/i) || find(/linux.*\.tar\.gz$/i)
  }
  if (!hit) return null
  return {
    name: hit.name,
    url: hit.browser_download_url,
    size: Number(hit.size) || 0,
  }
}

function isAllowedGithubUrl(rawUrl) {
  try {
    const u = new URL(String(rawUrl || ''))
    if (u.protocol !== 'https:') return false
    return ALLOWED_DOWNLOAD_HOSTS.has(u.hostname.toLowerCase()) || u.hostname.toLowerCase().endsWith('.githubusercontent.com')
  } catch {
    return false
  }
}

function sanitizeAssetName(name) {
  return String(name || 'NoefLare-update')
    .replace(/[^a-zA-Z0-9._-]+/g, '-')
    .replace(/^\.+/, '')
    .slice(0, 120) || 'NoefLare-update'
}

/**
 * Zero-dependency GitHub Releases update checker & installer downloader.
 */
export function createUpdater({
  currentVersion,
  dataDir,
  repo = DEFAULT_REPO,
  getDownloadsDir,
  openPath,
  showItemInFolder,
  openExternal,
  onStateChange,
}) {
  const cacheFile = join(dataDir, 'update-cache.json')
  let activeDownload = null

  let state = {
    status: 'idle', // 'idle' | 'checking' | 'available' | 'up-to-date' | 'error'
    currentVersion: String(currentVersion || '1.0.0'),
    latestVersion: '',
    releaseName: '',
    notes: '',
    publishedAt: '',
    releaseUrl: `https://github.com/${repo}/releases/latest`,
    asset: null,
    checkedAt: 0,
    downloading: false,
    progress: 0,
    downloadedBytes: 0,
    totalBytes: 0,
    downloadedPath: '',
    error: '',
  }

  // Hydrate last successful cache so UI can show update badge immediately if still newer
  try {
    if (existsSync(cacheFile)) {
      const saved = JSON.parse(readFileSync(cacheFile, 'utf8'))
      if (saved && typeof saved === 'object') {
        const isStillNewer = saved.latestVersion && compareVersions(saved.latestVersion, state.currentVersion) > 0
        state = {
          ...state,
          checkedAt: Number(saved.checkedAt) || 0,
          latestVersion: isStillNewer ? String(saved.latestVersion) : '',
          releaseName: isStillNewer ? String(saved.releaseName || '') : '',
          notes: isStillNewer ? String(saved.notes || '') : '',
          publishedAt: isStillNewer ? String(saved.publishedAt || '') : '',
          releaseUrl: isStillNewer && saved.releaseUrl ? String(saved.releaseUrl) : state.releaseUrl,
          asset: isStillNewer ? (saved.asset || null) : null,
          status: isStillNewer ? 'available' : 'up-to-date',
          downloadedPath: isStillNewer && saved.downloadedPath && existsSync(saved.downloadedPath) ? String(saved.downloadedPath) : '',
        }
      }
    }
  } catch { /* ignore unreadable cache */ }

  const emit = () => {
    try { onStateChange?.({ ...state }) } catch {}
  }

  const persistCache = () => {
    try {
      mkdirSync(dataDir, { recursive: true })
      writeFileSync(cacheFile, JSON.stringify({
        checkedAt: state.checkedAt,
        latestVersion: state.latestVersion,
        releaseName: state.releaseName,
        notes: state.notes,
        publishedAt: state.publishedAt,
        releaseUrl: state.releaseUrl,
        asset: state.asset,
        downloadedPath: state.downloadedPath,
      }, null, 2), 'utf8')
    } catch {}
  }

  const getState = () => ({ ...state })

  const check = async ({ force = false } = {}) => {
    const now = Date.now()
    if (!force && state.checkedAt && now - state.checkedAt < CHECK_COOLDOWN_MS) {
      if (state.status === 'available') emit()
      return getState()
    }
    if (state.status === 'checking') return getState()

    const prevStatus = state.status
    if (force) {
      state = { ...state, status: 'checking', error: '' }
      emit()
    }

    try {
      const resp = await fetch(`https://api.github.com/repos/${repo}/releases/latest`, {
        headers: {
          Accept: 'application/vnd.github+json',
          'User-Agent': `NoefLare/${state.currentVersion}`,
        },
        signal: AbortSignal.timeout(10000),
      })
      if (!resp.ok) {
        if (resp.status === 404) {
          state = { ...state, status: 'up-to-date', checkedAt: now, error: '' }
          persistCache()
          emit()
          return getState()
        }
        throw new Error(`HTTP ${resp.status}`)
      }
      const data = await resp.json()
      const tag = String(data?.tag_name || data?.name || '').trim()
      const parsed = parseVersion(tag)
      if (!parsed) {
        state = { ...state, status: 'up-to-date', checkedAt: now, error: '' }
        persistCache()
        emit()
        return getState()
      }
      const latestVersion = parsed.raw
      const hasNewer = compareVersions(latestVersion, state.currentVersion) > 0
      const asset = pickReleaseAsset(data?.assets)
      const releaseUrl = isAllowedGithubUrl(data?.html_url)
        ? String(data.html_url)
        : `https://github.com/${repo}/releases/latest`
      const keepDownloaded = hasNewer
        && state.latestVersion === latestVersion
        && state.downloadedPath
        && existsSync(state.downloadedPath)
        ? state.downloadedPath
        : ''

      state = {
        ...state,
        status: hasNewer ? 'available' : 'up-to-date',
        latestVersion,
        releaseName: String(data?.name || `NoefLare ${latestVersion}`),
        notes: String(data?.body || '').trim().slice(0, 8000),
        publishedAt: String(data?.published_at || ''),
        releaseUrl,
        asset: hasNewer ? asset : null,
        checkedAt: now,
        downloadedPath: keepDownloaded,
        error: '',
      }
      persistCache()
      emit()
      return getState()
    } catch (e) {
      if (force) {
        state = {
          ...state,
          status: prevStatus === 'available' ? 'available' : 'error',
          error: `暂时无法连接更新服务器（${e?.message || '网络异常'}）`,
        }
        emit()
      }
      return getState()
    }
  }

  const openDownloaded = async (filePath) => {
    if (!filePath || !existsSync(filePath)) return false
    if (/\.(dmg|exe|msi|pkg)$/i.test(filePath)) {
      await openPath?.(filePath)
    } else {
      showItemInFolder?.(filePath)
    }
    return true
  }

  const downloadAndOpen = async () => {
    if (activeDownload) return activeDownload
    if (state.downloadedPath && existsSync(state.downloadedPath)) {
      await openDownloaded(state.downloadedPath)
      return getState()
    }
    const asset = state.asset
    if (!asset?.url || !isAllowedGithubUrl(asset.url)) {
      if (isAllowedGithubUrl(state.releaseUrl)) openExternal?.(state.releaseUrl)
      return getState()
    }

    const runDownload = (async () => {
      const downloadsDir = getDownloadsDir?.() || dataDir
      mkdirSync(downloadsDir, { recursive: true })
      const safeName = sanitizeAssetName(asset.name)
      const destPath = join(downloadsDir, safeName)
      const partPath = `${destPath}.part`

      state = {
        ...state,
        downloading: true,
        progress: 0,
        downloadedBytes: 0,
        totalBytes: asset.size || 0,
        error: '',
      }
      emit()

      try {
        const resp = await fetch(asset.url, {
          headers: { 'User-Agent': `NoefLare/${state.currentVersion}` },
          redirect: 'follow',
          signal: AbortSignal.timeout(10 * 60 * 1000),
        })
        if (!resp.ok || !resp.body) throw new Error(`下载失败（HTTP ${resp.status}）`)
        const total = Number(resp.headers.get('content-length')) || asset.size || 0
        let received = 0
        let lastEmitAt = 0

        const ws = createWriteStream(partPath)
        const reader = resp.body.getReader()
        const nodeStream = new Readable({
          async read() {
            try {
              const { value, done } = await reader.read()
              if (done) {
                this.push(null)
                return
              }
              received += value.byteLength
              const now = Date.now()
              if (now - lastEmitAt >= 180) {
                lastEmitAt = now
                state = {
                  ...state,
                  downloadedBytes: received,
                  totalBytes: total,
                  progress: total > 0 ? Math.min(99, Math.round((received / total) * 100)) : 0,
                }
                emit()
              }
              this.push(Buffer.from(value))
            } catch (err) {
              this.destroy(err)
            }
          },
        })

        await pipeline(nodeStream, ws)
        try { if (existsSync(destPath)) unlinkSync(destPath) } catch {}
        renameSync(partPath, destPath)

        state = {
          ...state,
          downloading: false,
          progress: 100,
          downloadedBytes: received,
          totalBytes: total || received,
          downloadedPath: destPath,
          error: '',
        }
        persistCache()
        emit()
        await openDownloaded(destPath)
        return getState()
      } catch (e) {
        try { if (existsSync(partPath)) unlinkSync(partPath) } catch {}
        state = {
          ...state,
          downloading: false,
          progress: 0,
          error: e?.message || '下载安装包失败，可尝试前往发布页手动下载',
        }
        emit()
        return getState()
      } finally {
        activeDownload = null
      }
    })()

    activeDownload = runDownload
    return runDownload
  }

  const openReleasePage = () => {
    if (isAllowedGithubUrl(state.releaseUrl)) {
      openExternal?.(state.releaseUrl)
      return true
    }
    return false
  }

  return {
    getState,
    check,
    downloadAndOpen,
    openReleasePage,
  }
}
