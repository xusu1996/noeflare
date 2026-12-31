import {Context, Service} from 'cordis'
import {existsSync, realpathSync} from 'node:fs'
import {homedir} from 'node:os'
import {delimiter, dirname, join, resolve} from 'node:path'
import {fileURLToPath} from 'node:url'

declare module 'cordis' {
  interface Context {
    sandbox: Sandbox
  }
}

export type SandboxBackend = 'darwin-seatbelt' | 'win32-env' | 'posix-env'

export interface ConfineOptions {
  mode: 'readonly' | 'workspace-write'
  cwd: string
  extraWritePaths?: string[]
  allowNetwork?: boolean
}

export interface ConfinedCommand {
  file: string
  args: string[]
  backend: SandboxBackend
  mode: 'readonly' | 'workspace-write'
  confined: boolean
}

const SAFE_ENV_KEYS = new Set([
  'PATH', 'HOME', 'USER', 'LOGNAME', 'SHELL', 'LANG', 'LC_ALL', 'LC_CTYPE',
  'TMPDIR', 'TEMP', 'TMP', 'TERM', 'COLORTERM', 'NO_COLOR',
  'SystemRoot', 'SYSTEMROOT', 'SystemDrive', 'COMSPEC', 'PATHEXT', 'WINDIR', 'OS',
  'APPDATA', 'LOCALAPPDATA', 'USERPROFILE', 'PROGRAMDATA', 'ProgramFiles', 'ProgramFiles(x86)',
  'PROCESSOR_ARCHITECTURE', 'NUMBER_OF_PROCESSORS',
])
const SAFE_ENV_KEYS_UPPER = new Set(Array.from(SAFE_ENV_KEYS, k => k.toUpperCase()))

const SECRET_KEY_RE = /(API[_-]?KEY|SECRET|TOKEN|PASSWORD|PASSWD|CREDENTIAL|AUTH|PRIVATE[_-]?KEY|COOKIE|SESSION)/i

function escapeSeatbeltRegex(p: string): string {
  return p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function sbEscape(p: string): string {
  return p.replace(/\\/g, '\\\\').replace(/"/g, '\\"')
}

function realOrResolved(p: string): string {
  const abs = resolve(p)
  try { return typeof realpathSync.native === 'function' ? realpathSync.native(abs) : realpathSync(abs) } catch { return abs }
}

function uniqueRealPaths(paths: string[]): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const raw of paths) {
    if (!raw) continue
    const real = realOrResolved(raw)
    if (!seen.has(real)) {
      seen.add(real)
      out.push(real)
    }
    const abs = resolve(raw)
    if (abs !== real && !seen.has(abs)) {
      seen.add(abs)
      out.push(abs)
    }
  }
  return out
}

/**
 * Cordis Service: OS-Level Process Confinement & Environment Scrubbing (DeepSeek Harness pattern).
 * - On macOS, wraps child commands in `/usr/bin/sandbox-exec` (Seatbelt) enforcing
 *   read-denial on sensitive secret dirs (~/.ssh, ~/.aws, ~/.gnupg, Keychains) and
 *   strict write-boundary confinement (`readonly` vs `workspace-write`).
 * - Scrubs API keys / tokens / credentials from `process.env` before spawning shells or MCP servers.
 */
export class Sandbox extends Service {
  static inject = ['spaces']
  readonly backend: SandboxBackend

  constructor(ctx: Context) {
    super(ctx, 'sandbox')
    if (process.platform === 'darwin' && existsSync('/usr/bin/sandbox-exec')) {
      this.backend = 'darwin-seatbelt'
    } else if (process.platform === 'win32') {
      this.backend = 'win32-env'
    } else {
      this.backend = 'posix-env'
    }
  }

  status() {
    return {
      backend: this.backend,
      osConfinement: this.backend === 'darwin-seatbelt',
      envScrubbing: true,
      secretReadProtection: this.backend === 'darwin-seatbelt',
      platform: process.platform,
    }
  }

  /**
   * Build a scrubbed environment for child processes: keeps standard OS runtime keys,
   * drops any key matching secret/token/password patterns, then merges explicit `extraEnv`.
   */
  scrubEnv(extraEnv?: Record<string, string>): Record<string, string> {
    const out: Record<string, string> = {}
    const isWin = process.platform === 'win32'
    for (const [k, v] of Object.entries(process.env)) {
      if (v === undefined) continue
      if (SECRET_KEY_RE.test(k)) continue
      const upper = k.toUpperCase()
      if ((isWin ? SAFE_ENV_KEYS_UPPER.has(upper) : SAFE_ENV_KEYS.has(k)) || k.startsWith('XDG_')) {
        if (isWin && upper === 'PATH') {
          out.PATH = out.PATH ? `${out.PATH}${delimiter}${v}` : v
        } else {
          out[k] = v
        }
      }
    }
    const nodeBinName = process.platform === 'win32' ? 'node.exe' : 'node'
    const here = dirname(fileURLToPath(import.meta.url))
    const bundledBinDir = [
      dirname(process.execPath),
      join(here, '../runtime/bin'),
      join(here, '../../runtime/bin'),
    ].find(dir => existsSync(join(dir, nodeBinName))) || ''
    if (process.platform !== 'win32') {
      const parts = [
        bundledBinDir,
        '/opt/homebrew/bin',
        join(homedir(), '.local', 'bin'),
        '/usr/local/bin',
        '/usr/bin',
        '/bin',
        '/usr/sbin',
        '/sbin',
        ...(out.PATH ? out.PATH.split(':') : []),
      ]
      const seen = new Set<string>()
      out.PATH = parts.filter(p => p && !seen.has(p) && (seen.add(p), true)).join(':')
    } else if (bundledBinDir) {
      const parts = [bundledBinDir, ...(out.PATH ? out.PATH.split(delimiter) : [])]
      const seen = new Set<string>()
      out.PATH = parts.filter(p => {
        if (!p) return false
        const key = p.toLowerCase()
        if (seen.has(key)) return false
        seen.add(key)
        return true
      }).join(delimiter)
    }
    if (extraEnv && typeof extraEnv === 'object') {
      for (const [k, v] of Object.entries(extraEnv)) {
        if (v !== undefined && v !== null) out[k] = String(v)
      }
    }
    return out
  }

  buildSeatbeltProfile(opts: ConfineOptions): string {
    const home = homedir()
    const deniedSecretReads = uniqueRealPaths([
      `${home}/.ssh`,
      `${home}/.aws`,
      `${home}/.gnupg`,
      `${home}/Library/Keychains`,
    ])
    const tmpWrites = uniqueRealPaths(['/tmp', '/private/tmp', '/private/var/folders'])
    const workspaceWrites = opts.mode === 'workspace-write'
      ? uniqueRealPaths([
          ...this.ctx.spaces.mountedRoots(),
          ...(opts.extraWritePaths || []),
        ])
      : []
    const allAllowedWrites = [...tmpWrites, ...workspaceWrites]

    const rules: string[] = [
      '(version 1)',
      '(allow default)',
      // Protect sensitive local secret stores from accidental reads/exfiltration
      ...deniedSecretReads.map(p => `(deny file-read* (subpath "${sbEscape(p)}"))`),
      // Enforce strict write confinement
      '(deny file-write*)',
      '(allow file-write* (literal "/dev/null") (literal "/dev/tty") (literal "/dev/dtracehelper") (literal "/dev/zero"))',
      ...allAllowedWrites.map(p => `(allow file-write* (subpath "${sbEscape(p)}"))`),
      // Hard-protect existing Markdown manuscripts and .noeflare internals from shell writes (last-match-wins)
      ...(opts.mode === 'workspace-write'
        ? uniqueRealPaths(this.ctx.spaces.mountedRoots()).flatMap(p => {
            const reRoot = sbEscape(escapeSeatbeltRegex(p))
            return [
              `(deny file-write* (subpath "${sbEscape(p)}/.susie"))`,
              `(deny file-write* (subpath "${sbEscape(p)}/.noeflare"))`,
              `(deny file-write* (regex #"^${reRoot}/.*\\.[mM][dD]$"))`,
              `(deny file-write* (regex #"^${reRoot}/.*\\.[mM][aA][rR][kK][dD][oO][wW][nN]$"))`,
            ]
          })
        : []),
      // In readonly mode, explicitly keep mounted workspaces non-writable even if located under /var/folders or /tmp
      ...(opts.mode === 'readonly'
        ? uniqueRealPaths(this.ctx.spaces.mountedRoots()).map(p => `(deny file-write* (subpath "${sbEscape(p)}"))`)
        : []),
    ]
    if (opts.allowNetwork === false) {
      rules.push('(deny network*)')
    }
    return rules.join('\n')
  }

  confine(command: string, args: string[], opts: ConfineOptions): ConfinedCommand {
    if (this.backend === 'darwin-seatbelt') {
      const profile = this.buildSeatbeltProfile(opts)
      return {
        file: '/usr/bin/sandbox-exec',
        args: ['-p', profile, command, ...args],
        backend: this.backend,
        mode: opts.mode,
        confined: true,
      }
    }
    return {
      file: command,
      args: [...args],
      backend: this.backend,
      mode: opts.mode,
      confined: false,
    }
  }
}
