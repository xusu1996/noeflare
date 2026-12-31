import crypto from 'node:crypto'
import { createReadStream, createWriteStream, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'

const CHECK_COOLDOWN_MS = 6 * 60 * 60 * 1000
const DOWNLOAD_STALL_TIMEOUT_MS = 75 * 1000
const DOWNLOAD_MAX_ATTEMPTS = 2
const DEFAULT_REPO = 'xusu1996/noeflare'
const ALLOWED_DOWNLOAD_HOSTS = new Set([
  'github.com',
  'objects.githubusercontent.com',
  'release-assets.githubusercontent.com',
])

/**
 * Parse versions like `v1.0.042`, `1.0.041`, `0.3.0-rc.4` into comparable numeric tuples.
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
 * Stable release (`1.0.042`) > prerelease (`1.0.042-rc.1`).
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

export function isAllowedGithubUrl(rawUrl) {
  try {
    const u = new URL(String(rawUrl || ''))
    if (u.protocol !== 'https:') return false
    return ALLOWED_DOWNLOAD_HOSTS.has(u.hostname.toLowerCase()) || u.hostname.toLowerCase().endsWith('.githubusercontent.com')
  } catch {
    return false
  }
}

function attachSha256Asset(hit, list) {
  if (!hit) return null
  const shaName = `${hit.name.toLowerCase()}.sha256`
  const shaEntry = list.find(a => a.name.toLowerCase() === shaName)
  return {
    name: hit.name,
    url: hit.browser_download_url,
    size: Number(hit.size) || 0,
    sha256Url: shaEntry && isAllowedGithubUrl(shaEntry.browser_download_url) ? shaEntry.browser_download_url : '',
  }
}

/**
 * Select the most suitable installer/update asset from GitHub Release assets for the active OS/arch.
 *
 * When `preferAutoInstall` is true:
 * - macOS prefers Squirrel.Mac `.zip` (falls back to `.dmg` if zip is absent)
 * - Windows prefers NSIS `Setup*.exe` (falls back to portable `.zip` / `.exe`)
 */
export function pickReleaseAsset(
  assets = [],
  platform = process.platform,
  arch = process.arch,
  { preferAutoInstall = true } = {},
) {
  const list = Array.isArray(assets)
    ? assets.filter(a => a && typeof a.name === 'string' && typeof a.browser_download_url === 'string' && !/\.sha256$/i.test(a.name))
    : []
  if (!list.length) return null

  const find = re => list.find(a => re.test(a.name))
  let hit = null
  if (platform === 'darwin') {
    if (arch === 'arm64') {
      const zip = find(/mac.*arm64.*\.zip$/i) || find(/arm64.*\.zip$/i) || find(/mac.*\.zip$/i)
      const dmg = find(/mac.*arm64.*\.dmg$/i) || find(/arm64.*\.dmg$/i) || find(/\.dmg$/i)
      hit = preferAutoInstall ? (zip || dmg) : (dmg || zip)
    } else {
      const zip = find(/mac.*(x64|intel).*\.zip$/i) || find(/mac.*\.zip$/i)
      const dmg = find(/mac.*(x64|intel).*\.dmg$/i) || find(/\.dmg$/i)
      hit = preferAutoInstall ? (zip || dmg) : (dmg || zip)
    }
  } else if (platform === 'win32') {
    const setupExe = find(/setup.*x64.*\.exe$/i) || find(/setup.*\.exe$/i)
    const portableZip = find(/win.*portable.*\.zip$/i)
    const otherExe = find(/win.*\.exe$/i) || find(/\.exe$/i)
    const otherZip = find(/win.*\.zip$/i)
    hit = preferAutoInstall
      ? (setupExe || portableZip || otherExe || otherZip)
      : (portableZip || setupExe || otherExe || otherZip)
  } else {
    hit = find(/\.AppImage$/i) || find(/linux.*\.tar\.gz$/i)
  }
  return attachSha256Asset(hit, Array.isArray(assets) ? assets : [])
}

export function resolveInstallMode(asset, platform = process.platform, { supportsMacAutoUpdate = false } = {}) {
  const name = String(asset?.name || '')
  if (!name) return 'manual'
  if (platform === 'darwin') {
    return supportsMacAutoUpdate && /\.zip$/i.test(name) ? 'auto' : 'manual'
  }
  if (platform === 'win32') {
    return /setup.*\.exe$/i.test(name) ? 'auto' : 'manual'
  }
  return 'manual'
}

function sanitizeAssetName(name) {
  return String(name || 'Susie-update')
    .replace(/[^a-zA-Z0-9._-]+/g, '-')
    .replace(/^\.+/, '')
    .slice(0, 120) || 'Susie-update'
}

export function parseSha256Digest(rawText) {
  const m = String(rawText || '').trim().match(/^([a-f0-9]{64})(?:\s|$)/i)
  return m ? m[1].toLowerCase() : ''
}

function humanizeUpdateError(err, hasPartial = false) {
  const raw = String(err?.message || err || '').trim()
  const isTimeout = err?.name === 'TimeoutError'
    || err?.name === 'AbortError'
    || /timeout|aborted|timed out|ETIMEDOUT/i.test(raw)
  const isNetwork = /fetch failed|ECONNRESET|ECONNREFUSED|ENOTFOUND|EPIPE|socket|network|terminated/i.test(raw)
  if (isTimeout) {
    return hasPartial
      ? '下载连接超时（已保留已完成进度，点击「继续下载」可断点续传，或点左下角「发布页」用浏览器下载）'
      : '下载连接超时，请点击重试或点左下角「发布页」通过浏览器下载'
  }
  if (isNetwork) {
    return hasPartial
      ? '下载连接中断（已保留已完成进度，点击「继续下载」可断点续传，或点左下角「发布页」下载）'
      : '网络连接异常，暂时无法完成下载，可重试或前往「发布页」下载'
  }
  return raw || '下载安装包失败，可尝试前往发布页手动下载'
}

async function hashFilePrefix(filePath, hasher) {
  await new Promise((resolveHash, rejectHash) => {
    const rs = createReadStream(filePath)
    rs.on('data', chunk => hasher.update(chunk))
    rs.on('end', resolveHash)
    rs.on('error', rejectHash)
  })
}

/**
 * Zero-dependency GitHub Releases updater supporting:
 * - macOS: native Squirrel.Mac (`autoUpdater`) one-click silent replace & relaunch via `.zip`
 * - Windows: NSIS `Setup.exe` one-click silent in-place upgrade (`/S --updated --force-run`) & relaunch
 * - Graceful fallback: manual `.dmg` open or `.zip` reveal when auto-install is unavailable
 */
export function createUpdater({
  currentVersion,
  dataDir,
  repo = DEFAULT_REPO,
  platform = process.platform,
  arch = process.arch,
  supportsMacAutoUpdate = false,
  canSilentWindowsUpgrade = () => false,
  getDownloadsDir,
  stageMacUpdate,
  applyUpdate,
  openPath,
  showItemInFolder,
  openExternal,
  onStateChange,
}) {
  const cacheFile = join(dataDir, 'update-cache.json')
  const updatesDir = join(dataDir, 'updates')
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
    installMode: 'manual', // 'auto' | 'manual'
    silentUpgrade: false,
    checkedAt: 0,
    downloading: false,
    staging: false,
    readyToInstall: false,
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
        const cachedAsset = isStillNewer ? (saved.asset || null) : null
        const mode = resolveInstallMode(cachedAsset, platform, { supportsMacAutoUpdate })
        const hasCachedFile = isStillNewer && saved.downloadedPath && existsSync(saved.downloadedPath)
        // Note: macOS Squirrel staging lives in memory per session, so on cold restart we re-stage from cached zip on click;
        // Windows Setup.exe on disk is directly ready to install after SHA-256 verification.
        const winReadyOnDisk = platform === 'win32' && mode === 'auto' && hasCachedFile
        state = {
          ...state,
          checkedAt: Number(saved.checkedAt) || 0,
          latestVersion: isStillNewer ? String(saved.latestVersion) : '',
          releaseName: isStillNewer ? String(saved.releaseName || '') : '',
          notes: isStillNewer ? String(saved.notes || '') : '',
          publishedAt: isStillNewer ? String(saved.publishedAt || '') : '',
          releaseUrl: isStillNewer && saved.releaseUrl ? String(saved.releaseUrl) : state.releaseUrl,
          asset: cachedAsset,
          installMode: mode,
          silentUpgrade: mode === 'auto' && (platform === 'darwin' || !!canSilentWindowsUpgrade()),
          status: isStillNewer ? 'available' : 'up-to-date',
          downloadedPath: hasCachedFile ? String(saved.downloadedPath) : '',
          readyToInstall: winReadyOnDisk,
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

  const pruneStaleUpdates = (keepFile) => {
    try {
      if (!existsSync(updatesDir)) return
      for (const name of readdirSync(updatesDir)) {
        const full = join(updatesDir, name)
        if (full !== keepFile) {
          try { unlinkSync(full) } catch {}
        }
      }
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
          'User-Agent': `Susie/${state.currentVersion}`,
        },
        signal: AbortSignal.timeout(20000),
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
      const preferAutoInstall = platform === 'win32' || (platform === 'darwin' && supportsMacAutoUpdate)
      const asset = hasNewer ? pickReleaseAsset(data?.assets, platform, arch, { preferAutoInstall }) : null
      const installMode = resolveInstallMode(asset, platform, { supportsMacAutoUpdate })
      const silentUpgrade = installMode === 'auto' && (platform === 'darwin' || !!canSilentWindowsUpgrade())
      const releaseUrl = isAllowedGithubUrl(data?.html_url)
        ? String(data.html_url)
        : `https://github.com/${repo}/releases/latest`
      const keepDownloaded = hasNewer
        && state.latestVersion === latestVersion
        && state.asset?.name === asset?.name
        && state.downloadedPath
        && existsSync(state.downloadedPath)
        ? state.downloadedPath
        : ''

      state = {
        ...state,
        status: hasNewer ? 'available' : 'up-to-date',
        latestVersion,
        releaseName: String(data?.name || `Susie ${latestVersion}`),
        notes: String(data?.body || '').trim().slice(0, 8000),
        publishedAt: String(data?.published_at || ''),
        releaseUrl,
        asset,
        installMode,
        silentUpgrade,
        checkedAt: now,
        downloadedPath: keepDownloaded,
        readyToInstall: keepDownloaded ? (state.readyToInstall || (platform === 'win32' && installMode === 'auto')) : false,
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

  const fetchExpectedSha256 = async (sha256Url) => {
    if (!sha256Url || !isAllowedGithubUrl(sha256Url)) return ''
    try {
      const resp = await fetch(sha256Url, {
        headers: { 'User-Agent': `Susie/${state.currentVersion}` },
        redirect: 'follow',
        signal: AbortSignal.timeout(15000),
      })
      if (!resp.ok) return ''
      return parseSha256Digest(await resp.text())
    } catch {
      return ''
    }
  }

  const stageDownloadedIfNeeded = async (destPath) => {
    if (state.installMode !== 'auto') {
      await openDownloaded(destPath)
      return getState()
    }

    if (platform === 'darwin' && typeof stageMacUpdate === 'function') {
      state = { ...state, staging: true, readyToInstall: false, error: '' }
      emit()
      try {
        await stageMacUpdate(destPath, {
          version: state.latestVersion,
          releaseName: state.releaseName,
          notes: state.notes,
        })
        state = {
          ...state,
          staging: false,
          readyToInstall: true,
          silentUpgrade: true,
          error: '',
        }
        emit()
        return getState()
      } catch (err) {
        // Graceful fallback if Squirrel.Mac rejects (e.g. running from read-only DMG or unsigned build)
        state = {
          ...state,
          staging: false,
          readyToInstall: false,
          installMode: 'manual',
          silentUpgrade: false,
          error: `自动热更新校验未通过（${err?.message || '请确认应用位于「应用程序」目录'}），可前往发布页下载 DMG 手动覆盖。`,
        }
        emit()
        return getState()
      }
    }

    if (platform === 'win32' && /setup.*\.exe$/i.test(destPath)) {
      state = {
        ...state,
        staging: false,
        readyToInstall: true,
        silentUpgrade: !!canSilentWindowsUpgrade(),
        error: '',
      }
      emit()
      return getState()
    }

    await openDownloaded(destPath)
    return getState()
  }

  const downloadAndOpen = async () => {
    if (activeDownload) return activeDownload
    if (state.readyToInstall && state.downloadedPath && existsSync(state.downloadedPath)) {
      return installAndRestart()
    }
    if (state.downloadedPath && existsSync(state.downloadedPath)) {
      return stageDownloadedIfNeeded(state.downloadedPath)
    }

    const asset = state.asset
    if (!asset?.url || !isAllowedGithubUrl(asset.url)) {
      if (isAllowedGithubUrl(state.releaseUrl)) openExternal?.(state.releaseUrl)
      return getState()
    }

    const runDownload = (async () => {
      const targetDir = state.installMode === 'auto' ? updatesDir : (getDownloadsDir?.() || dataDir)
      mkdirSync(targetDir, { recursive: true })
      const safeName = sanitizeAssetName(asset.name)
      const destPath = join(targetDir, safeName)
      const partPath = `${destPath}.part`

      const existingPartSize = () => {
        try {
          return existsSync(partPath) ? (statSync(partPath).size || 0) : 0
        } catch {
          return 0
        }
      }

      const initBytes = existingPartSize()
      const initTotal = asset.size || 0
      state = {
        ...state,
        downloading: true,
        staging: false,
        readyToInstall: false,
        progress: initTotal > 0 && initBytes > 0 ? Math.min(99, Math.round((initBytes / initTotal) * 100)) : 0,
        downloadedBytes: initBytes,
        totalBytes: initTotal,
        error: '',
      }
      emit()

      try {
        const expectedSha = await fetchExpectedSha256(asset.sha256Url)
        let received = 0
        let total = asset.size || 0
        let lastErr = null

        for (let attempt = 1; attempt <= DOWNLOAD_MAX_ATTEMPTS; attempt++) {
          let offset = existingPartSize()
          if (asset.size && offset > asset.size) {
            try { unlinkSync(partPath) } catch {}
            offset = 0
          }

          const ac = new AbortController()
          let stallTimer = null
          const clearStall = () => {
            if (stallTimer) {
              clearTimeout(stallTimer)
              stallTimer = null
            }
          }
          const resetStall = () => {
            clearStall()
            stallTimer = setTimeout(() => {
              const err = new Error('Download stalled due to timeout')
              err.name = 'TimeoutError'
              ac.abort(err)
            }, DOWNLOAD_STALL_TIMEOUT_MS)
          }
          resetStall()

          try {
            const headers = { 'User-Agent': `Susie/${state.currentVersion}` }
            if (offset > 0) headers.Range = `bytes=${offset}-`

            const resp = await fetch(asset.url, {
              headers,
              redirect: 'follow',
              signal: ac.signal,
            })
            resetStall()

            if (resp.status === 416 && offset > 0) {
              // Existing .part is either complete or invalid range; verify size or restart clean
              clearStall()
              if (asset.size && offset === asset.size) {
                received = offset
                total = asset.size
                lastErr = null
                break
              }
              try { unlinkSync(partPath) } catch {}
              continue
            }

            if ((!resp.ok && resp.status !== 206) || !resp.body) {
              throw new Error(`下载失败（HTTP ${resp.status}）`)
            }

            const resumed = resp.status === 206 && offset > 0
            if (!resumed && offset > 0) {
              try { unlinkSync(partPath) } catch {}
              offset = 0
            }

            const contentLen = Number(resp.headers.get('content-length')) || 0
            total = resumed
              ? (contentLen > 0 ? offset + contentLen : (asset.size || 0))
              : (contentLen || asset.size || 0)
            received = offset
            let lastEmitAt = 0

            const ws = createWriteStream(partPath, { flags: resumed ? 'a' : 'w' })
            const reader = resp.body.getReader()
            const nodeStream = new Readable({
              async read() {
                try {
                  const { value, done } = await reader.read()
                  resetStall()
                  if (done) {
                    this.push(null)
                    return
                  }
                  const chunk = Buffer.from(value)
                  received += chunk.byteLength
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
                  this.push(chunk)
                } catch (err) {
                  this.destroy(err)
                }
              },
            })

            await pipeline(nodeStream, ws)
            clearStall()
            lastErr = null
            break
          } catch (err) {
            clearStall()
            lastErr = ac.signal.aborted && ac.signal.reason ? ac.signal.reason : err
            if (attempt < DOWNLOAD_MAX_ATTEMPTS) {
              await new Promise(r => setTimeout(r, 1200))
              continue
            }
          }
        }

        if (lastErr) throw lastErr

        if (expectedSha) {
          const hasher = crypto.createHash('sha256')
          await hashFilePrefix(partPath, hasher)
          const actualSha = hasher.digest('hex')
          if (actualSha !== expectedSha) {
            try { if (existsSync(partPath)) unlinkSync(partPath) } catch {}
            throw new Error('安装包完整性校验失败（SHA-256 不匹配），请重试或前往发布页下载')
          }
        }

        try { if (existsSync(destPath)) unlinkSync(destPath) } catch {}
        renameSync(partPath, destPath)
        if (targetDir === updatesDir) pruneStaleUpdates(destPath)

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
        return await stageDownloadedIfNeeded(destPath)
      } catch (e) {
        const partialSize = existingPartSize()
        const hasPartial = partialSize > 0
        state = {
          ...state,
          downloading: false,
          staging: false,
          readyToInstall: false,
          downloadedBytes: partialSize,
          progress: hasPartial && (asset.size || 0) > 0
            ? Math.min(99, Math.round((partialSize / asset.size) * 100))
            : 0,
          error: humanizeUpdateError(e, hasPartial),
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

  const installAndRestart = async () => {
    if (!state.downloadedPath || !existsSync(state.downloadedPath)) {
      return downloadAndOpen()
    }
    if (state.installMode === 'auto' && state.readyToInstall && typeof applyUpdate === 'function') {
      try {
        await applyUpdate({
          filePath: state.downloadedPath,
          installMode: state.installMode,
          silentUpgrade: state.silentUpgrade,
          version: state.latestVersion,
        })
        return getState()
      } catch (err) {
        state = {
          ...state,
          error: `启动更新安装失败（${err?.message || '未知错误'}），已改为打开安装包所在位置`,
        }
        emit()
        await openDownloaded(state.downloadedPath)
        return getState()
      }
    }
    await openDownloaded(state.downloadedPath)
    return getState()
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
    installAndRestart,
    openReleasePage,
  }
}
