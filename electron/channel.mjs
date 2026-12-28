import { readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = dirname(fileURLToPath(import.meta.url))
const ROOT_DIR = join(__dirname, '..')

function readPackageVersion() {
  try {
    const pkg = JSON.parse(readFileSync(join(ROOT_DIR, 'package.json'), 'utf8'))
    return String(pkg.version || '1.0.0').trim()
  } catch {
    return '1.0.0'
  }
}

export function formatShortVersion(version) {
  return String(version || '1.0.0').trim()
}

export function detectChannel(
  platform = process.platform,
  execPath = process.execPath,
  envChannel = process.env.NOEFLARE_CHANNEL,
) {
  if (envChannel === 'release') return 'release'
  if (envChannel === 'test') return 'test'
  if (platform === 'darwin' && /\/NoefLare\.app\//.test(execPath)) return 'release'
  if (platform === 'win32' && /(?:^|[\\/])NoefLare\.exe$/i.test(execPath)) return 'release'
  return 'test'
}

const version = readPackageVersion()
const shortVersion = formatShortVersion(version)
const channel = detectChannel()

export const CHANNEL_INFO = channel === 'release'
  ? {
      channel: 'release',
      appId: 'com.xusulabs.noeflare',
      appName: 'NoefLare',
      displayName: 'NoefLare',
      brandLabel: 'NoefLare',
      badge: '',
      version,
      shortVersion,
    }
  : {
      channel: 'test',
      appId: 'com.xusulabs.noeflaretest',
      appName: 'noeflaretest',
      displayName: `noeflaretest ${shortVersion}`,
      brandLabel: 'noeflaretest',
      badge: shortVersion,
      version,
      shortVersion,
    }
