#!/usr/bin/env node
/**
 * Generate assets/NoefLare.ico (standard Vista+ PNG-in-ICO container) from existing core PNG icons.
 * Uses macOS `sips` if available to produce a crisp 256x256 frame from icon-512.png;
 * gracefully falls back to [16, 32, 48, 128] on platforms without `sips`.
 */
import { readFileSync, writeFileSync, existsSync, mkdtempSync, rmSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { join, dirname } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'

const __dirname = dirname(fileURLToPath(import.meta.url))
const ROOT = join(__dirname, '..')
const ICON_DIR = join(ROOT, 'assets', 'NoefLare-Icons', 'png', 'core', 'ember')
const OUT_ICO = join(ROOT, 'assets', 'NoefLare.ico')

const entries = []
for (const size of [16, 32, 48, 128]) {
  const p = join(ICON_DIR, `icon-${size}.png`)
  if (existsSync(p)) entries.push({ size, data: readFileSync(p) })
}

const p256 = join(ICON_DIR, 'icon-256.png')
const p512 = join(ICON_DIR, 'icon-512.png')
if (existsSync(p256)) {
  entries.push({ size: 256, data: readFileSync(p256) })
} else if (existsSync(p512) && process.platform === 'darwin') {
  const tmp = mkdtempSync(join(tmpdir(), 'noeflare-ico-'))
  try {
    const out256 = join(tmp, 'icon-256.png')
    execFileSync('/usr/bin/sips', ['-z', '256', '256', p512, '--out', out256], { stdio: 'ignore' })
    entries.push({ size: 256, data: readFileSync(out256) })
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }
}

if (!entries.length) {
  throw new Error(`No source PNG icons found in ${ICON_DIR}`)
}

// Sort ascending by size
entries.sort((a, b) => a.size - b.size)

// ICONDIR (6 bytes) + N * ICONDIRENTRY (16 bytes) + PNG payloads
const headerSize = 6 + entries.length * 16
let offset = headerSize
const header = Buffer.alloc(headerSize)
header.writeUInt16LE(0, 0) // reserved
header.writeUInt16LE(1, 2) // type: 1 = ICO
header.writeUInt16LE(entries.length, 4)

entries.forEach((entry, i) => {
  const pos = 6 + i * 16
  const dim = entry.size >= 256 ? 0 : entry.size
  header.writeUInt8(dim, pos + 0) // width
  header.writeUInt8(dim, pos + 1) // height
  header.writeUInt8(0, pos + 2) // color count
  header.writeUInt8(0, pos + 3) // reserved
  header.writeUInt16LE(1, pos + 4) // color planes
  header.writeUInt16LE(32, pos + 6) // bits per pixel
  header.writeUInt32LE(entry.data.length, pos + 8) // bytes in res
  header.writeUInt32LE(offset, pos + 12) // image offset
  offset += entry.data.length
})

const ico = Buffer.concat([header, ...entries.map(e => e.data)])
writeFileSync(OUT_ICO, ico)
console.log(`Built ${OUT_ICO} (${ico.length} bytes, sizes: ${entries.map(e => e.size).join(', ')})`)
