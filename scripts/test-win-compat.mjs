#!/usr/bin/env node
/**
 * Cross-platform & Windows compatibility verification suite.
 * Runs cleanly on macOS, Linux, and Windows via Node 22+.
 */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync, existsSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  winOcrLinesToSentences,
  buildHitAreas,
  hitTestPoint,
  nearestCharIndex,
  segmentUnits,
  selectedByMask,
  composeSentences,
  classifySourceType
} from '../electron/capture-ocr-rules.mjs'
import { detectChannel } from '../electron/channel.mjs'
import { parseSha256Digest, pickReleaseAsset, resolveInstallMode } from '../electron/updater.mjs'

const __dirname = dirname(fileURLToPath(import.meta.url))
const ROOT = join(__dirname, '..')
const nodeBin = process.execPath

let passed = 0
function test(name, fn) {
  fn()
  passed++
  console.log(`PASS  ${name}`)
}

test('WinRT OCR CJK tokens join without artificial spaces and preserve boxes 1:1', () => {
  const res = winOcrLinesToSentences([
    {
      text: '写 作 时 ， 留 下 金 句 。',
      words: [
        { text: '写', x: 10, y: 10, w: 20, h: 24 },
        { text: '作', x: 32, y: 10, w: 20, h: 24 },
        { text: '时', x: 54, y: 10, w: 20, h: 24 },
        { text: '，', x: 76, y: 10, w: 12, h: 24 },
        { text: '留', x: 90, y: 10, w: 20, h: 24 },
        { text: '下', x: 112, y: 10, w: 20, h: 24 },
        { text: '金', x: 134, y: 10, w: 20, h: 24 },
        { text: '句', x: 156, y: 10, w: 20, h: 24 },
        { text: '。', x: 178, y: 10, w: 12, h: 24 }
      ]
    }
  ], 800, 600)
  assert.equal(res.length, 1)
  assert.equal(res[0].text, '写作时，留下金句。')
  assert.equal(Array.from(res[0].text).length, res[0].boxes.length)
})

test('WinRT OCR Latin words preserve single space and interpolate char boxes', () => {
  const res = winOcrLinesToSentences([
    {
      text: 'Hello world.',
      words: [
        { text: 'Hello', x: 10, y: 10, w: 50, h: 20 },
        { text: 'world.', x: 70, y: 10, w: 56, h: 20 }
      ]
    }
  ], 400, 200)
  assert.equal(res.length, 1)
  assert.equal(res[0].text, 'Hello world.')
  assert.equal(Array.from(res[0].text).length, res[0].boxes.length)
})

test('WinRT OCR merges soft-wrapped lines and keeps abbreviations intact', () => {
  const res = winOcrLinesToSentences([
    {
      text: 'Dr. Smith said something',
      words: [
        { text: 'Dr.', x: 20, y: 20, w: 30, h: 20 },
        { text: 'Smith', x: 56, y: 20, w: 50, h: 20 },
        { text: 'said', x: 112, y: 20, w: 40, h: 20 },
        { text: 'something', x: 158, y: 20, w: 90, h: 20 }
      ]
    },
    {
      text: 'very important today.',
      words: [
        { text: 'very', x: 20, y: 46, w: 40, h: 20 },
        { text: 'important', x: 66, y: 46, w: 80, h: 20 },
        { text: 'today.', x: 152, y: 46, w: 60, h: 20 }
      ]
    }
  ], 800, 600)
  assert.equal(res.length, 1)
  assert.equal(res[0].text, 'Dr. Smith said something very important today.')
})

test('HitArea hover hit-test and nearest character lookup work accurately', () => {
  const sentences = winOcrLinesToSentences([
    {
      text: '第一句。',
      words: [
        { text: '第', x: 10, y: 10, w: 20, h: 24 },
        { text: '一', x: 30, y: 10, w: 20, h: 24 },
        { text: '句', x: 50, y: 10, w: 20, h: 24 },
        { text: '。', x: 70, y: 10, w: 12, h: 24 }
      ]
    },
    {
      text: '第二句。',
      words: [
        { text: '第', x: 10, y: 80, w: 20, h: 24 },
        { text: '二', x: 30, y: 80, w: 20, h: 24 },
        { text: '句', x: 50, y: 80, w: 20, h: 24 },
        { text: '。', x: 70, y: 80, w: 12, h: 24 }
      ]
    }
  ], 200, 200)
  const areas = buildHitAreas(sentences, { x: 0, y: 0, w: 200, h: 200 }, { w: 200, h: 200 })
  assert.equal(hitTestPoint(areas, { x: 35, y: 20 }), 0)
  assert.equal(hitTestPoint(areas, { x: 35, y: 90 }), 1)
  assert.equal(hitTestPoint(areas, { x: 180, y: 180 }), -1)
  assert.equal(nearestCharIndex(areas[0], { x: 60, y: 20 }), 2)
})

test('SelectionRules segmentUnits, selectedByMask, composeSentences work cleanly', () => {
  const words = segmentUnits('NoefLare让AI Native写作更简单', false)
  assert.ok(words.some(w => w.text === 'NoefLare'))
  assert.ok(words.some(w => w.text === 'AI Native'))
  const chars = segmentUnits('写作。', true)
  assert.equal(chars.length, 3)

  const mask = new Set([0, 1, 4, 5])
  assert.equal(selectedByMask('你好世界再见', mask), '你好 […] 再见')

  assert.equal(composeSentences(['A', 'B', 'C'], new Set([0, 2])), 'A […] C')
  assert.equal(composeSentences(['A', 'B', 'C'], new Set([0, 1])), 'A\nB')
})

test('classifySourceType matches Mac rules', () => {
  assert.equal(classifySourceType('Microsoft Edge', 'https://sspai.com'), 'web')
  assert.equal(classifySourceType('Google Chrome', 'https://chat.deepseek.com'), 'ai')
  assert.equal(classifySourceType('NoefLare 练习', ''), 'image')
  assert.equal(classifySourceType('Notion', ''), 'screen')
})

test('assets/NoefLare.ico is a valid multi-size ICO binary', () => {
  const icoPath = join(ROOT, 'assets', 'NoefLare.ico')
  assert.ok(existsSync(icoPath), 'assets/NoefLare.ico missing')
  const buf = readFileSync(icoPath)
  assert.equal(buf.readUInt16LE(0), 0)
  assert.equal(buf.readUInt16LE(2), 1)
  const count = buf.readUInt16LE(4)
  assert.ok(count >= 4, `Expected >= 4 icon sizes, got ${count}`)
})

test('All Electron & capture JS/MJS/CJS files pass syntax check', () => {
  const files = [
    'electron/channel.mjs',
    'electron/updater.mjs',
    'electron/docx-exporter.mjs',
    'electron/main.mjs',
    'electron/hearth-host.mjs',
    'electron/capture-bridge.mjs',
    'electron/capture-ocr-rules.mjs',
    'electron/win-capture-controller.mjs',
    'electron/capture-overlay.js',
    'electron/capture-overlay-preload.cjs',
    'electron/browser-preload.cjs',
    'electron/preload.cjs',
    'web/platform.js',
    'scripts/build-win-icons.mjs'
  ]
  for (const rel of files) {
    execFileSync(nodeBin, ['--check', join(ROOT, rel)], { stdio: 'pipe' })
  }
})

test('Windows channel detection & release asset selection work for formal NoefLare.exe', () => {
  assert.equal(detectChannel('win32', 'C:\\Program Files\\NoefLare\\NoefLare.exe', ''), 'release')
  assert.equal(detectChannel('win32', 'D:\\Downloads\\NoefLare-1.0.041-win-x64\\NoefLare.exe', ''), 'release')
  assert.equal(detectChannel('win32', 'C:\\dev\\noeflare\\electron.exe', ''), 'test')
  assert.equal(detectChannel('win32', 'C:\\dev\\noeflare\\noeflaretest.exe', ''), 'test')
  assert.equal(detectChannel('win32', 'C:\\dev\\noeflare\\electron.exe', 'release'), 'release')

  const pickedPortable = pickReleaseAsset([
    { name: 'NoefLare-1.0.041-mac-arm64.dmg', browser_download_url: 'https://github.com/xusu1996/noeflare/releases/download/v1.0.041/NoefLare-1.0.041-mac-arm64.dmg', size: 160000000 },
    { name: 'NoefLare-1.0.041-win-x64-portable.zip.sha256', browser_download_url: 'https://github.com/xusu1996/noeflare/releases/download/v1.0.041/NoefLare-1.0.041-win-x64-portable.zip.sha256', size: 102 },
    { name: 'NoefLare-1.0.041-win-x64-portable.zip', browser_download_url: 'https://github.com/xusu1996/noeflare/releases/download/v1.0.041/NoefLare-1.0.041-win-x64-portable.zip', size: 120000000 },
  ], 'win32', 'x64')
  assert.ok(pickedPortable)
  assert.equal(pickedPortable.name, 'NoefLare-1.0.041-win-x64-portable.zip')
  assert.ok(pickedPortable.sha256Url.endsWith('.zip.sha256'))
  assert.equal(resolveInstallMode(pickedPortable, 'win32'), 'manual')

  const pickedNsis = pickReleaseAsset([
    { name: 'NoefLare-1.0.042-win-x64-portable.zip', browser_download_url: 'https://github.com/xusu1996/noeflare/releases/download/v1.0.042/NoefLare-1.0.042-win-x64-portable.zip', size: 120000000 },
    { name: 'NoefLare-Setup-1.0.042-x64.exe', browser_download_url: 'https://github.com/xusu1996/noeflare/releases/download/v1.0.042/NoefLare-Setup-1.0.042-x64.exe', size: 95000000 },
    { name: 'NoefLare-Setup-1.0.042-x64.exe.sha256', browser_download_url: 'https://github.com/xusu1996/noeflare/releases/download/v1.0.042/NoefLare-Setup-1.0.042-x64.exe.sha256', size: 98 },
  ], 'win32', 'x64')
  assert.ok(pickedNsis)
  assert.equal(pickedNsis.name, 'NoefLare-Setup-1.0.042-x64.exe')
  assert.ok(pickedNsis.sha256Url.endsWith('Setup-1.0.042-x64.exe.sha256'))
  assert.equal(resolveInstallMode(pickedNsis, 'win32'), 'auto')

  const pickedMacAuto = pickReleaseAsset([
    { name: 'NoefLare-1.0.042-mac-arm64.dmg', browser_download_url: 'https://github.com/xusu1996/noeflare/releases/download/v1.0.042/NoefLare-1.0.042-mac-arm64.dmg', size: 160000000 },
    { name: 'NoefLare-1.0.042-mac-arm64.zip', browser_download_url: 'https://github.com/xusu1996/noeflare/releases/download/v1.0.042/NoefLare-1.0.042-mac-arm64.zip', size: 152000000 },
    { name: 'NoefLare-1.0.042-mac-arm64.zip.sha256', browser_download_url: 'https://github.com/xusu1996/noeflare/releases/download/v1.0.042/NoefLare-1.0.042-mac-arm64.zip.sha256', size: 98 },
  ], 'darwin', 'arm64', { preferAutoInstall: true })
  assert.ok(pickedMacAuto)
  assert.equal(pickedMacAuto.name, 'NoefLare-1.0.042-mac-arm64.zip')
  assert.equal(resolveInstallMode(pickedMacAuto, 'darwin', { supportsMacAutoUpdate: true }), 'auto')
  assert.equal(resolveInstallMode(pickedMacAuto, 'darwin', { supportsMacAutoUpdate: false }), 'manual')

  assert.equal(
    parseSha256Digest('78ECD120119FB483B31B782371243AF84FED704A09D1DD1C141C94577D5BDF6A  NoefLare.zip\n'),
    '78ecd120119fb483b31b782371243af84fed704a09d1dd1c141c94577d5bdf6a'
  )
  assert.equal(parseSha256Digest('not-a-hash'), '')
})

test('ocr-worker.ps1 has UTF-8 BOM and required WinRT type preloads', () => {
  const psPath = join(ROOT, 'native', 'win', 'ocr-worker.ps1')
  const raw = readFileSync(psPath)
  assert.equal(raw[0], 0xef, 'Missing UTF-8 BOM byte 0')
  assert.equal(raw[1], 0xbb, 'Missing UTF-8 BOM byte 1')
  assert.equal(raw[2], 0xbf, 'Missing UTF-8 BOM byte 2')
  const txt = raw.toString('utf8')
  assert.ok(txt.includes('Windows.Storage.Streams.IRandomAccessStream'), 'Missing IRandomAccessStream preload')
  assert.ok(txt.includes('Windows.Media.Ocr.OcrResult'), 'Missing OcrResult preload')
  assert.ok(txt.includes('System.Collections.ArrayList'), 'Missing ArrayList serialization guard')
})

test('dist-web/capture-overlay.html is bundled without file:// ES module script', () => {
  const overlayPath = join(ROOT, 'dist-web', 'capture-overlay.html')
  assert.ok(existsSync(overlayPath), 'dist-web/capture-overlay.html missing')
  const html = readFileSync(overlayPath, 'utf8')
  assert.ok(!html.includes('type="module"'), 'Bundled overlay must not use type="module"')
  assert.ok(html.includes('noeflareCapture'), 'Bundled overlay missing bridge reference')
})

test('Atlas data has zero unowned files', () => {
  const atlasPath = join(ROOT, 'atlas', 'atlas-data.js')
  if (!existsSync(atlasPath)) return
  const raw = readFileSync(atlasPath, 'utf8')
  const m = raw.match(/export const ATLAS = (\{.*\});?\s*$/s)
  assert.ok(m, 'Failed to parse ATLAS export')
  const atlas = JSON.parse(m[1])
  const unowned = atlas.files.filter(f => !f.owners || f.owners.length === 0)
  assert.equal(unowned.length, 0, `Unowned files in Atlas: ${unowned.map(u => u.path).join(', ')}`)
})

console.log(`\nAll ${passed} Windows compatibility checks passed.`)
