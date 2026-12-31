#!/usr/bin/env node
/**
 * scripts/build-atlas-app.mjs
 * 构建脱离主应用的独立单页系统图鉴：dist-atlas/index.html
 * 直接复用本仓库真实产品 CSS 与品牌图标，活组件标本 100% 保真。
 * 用法：
 *   npm run build:atlas   # 仅构建 dist-atlas/index.html
 *   npm run atlas         # 构建并在默认浏览器中打开
 */
import { build } from 'esbuild'
import { spawn } from 'node:child_process'
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { buildAtlas } from './build-atlas.mjs'

const __dirname = dirname(fileURLToPath(import.meta.url))
const ROOT = join(__dirname, '..')
const read = p => readFileSync(join(ROOT, p), 'utf8')

buildAtlas()

const bundle = await build({
  entryPoints: [join(ROOT, 'atlas/main.jsx')],
  bundle: true,
  jsx: 'automatic',
  loader: { '.js': 'jsx' },
  define: { 'process.env.NODE_ENV': '"production"' },
  minify: true,
  write: false,
  format: 'iife',
  target: ['chrome130'],
  charset: 'utf8',
  nodePaths: [join(ROOT, 'node_modules')],
})

const js = bundle.outputFiles[0].text
const assets = 'assets/NoefLare-Icons'
const art = (type, state) => read(`${assets}/svg/${type}/ember/noeflare-${type}-ember-${state}.svg`)
const productCss = [
  'theme', 'editor', 'noe',
  'components/reader', 'components/creation', 'components/shell-rails', 'components/data-workspace', 'components/memory-stream',
  'app', 'sidebar', 'chat-trace', 'canvas-panes', 'settings', 'overlays',
]
  .map(n => read(`web/${n}.css`))
  .join('\n') + '\n' + read(`${assets}/css/noeflare-icon-states.css`)
const atlasCss = read('atlas/atlas.css')

const interactiveSvgs = {
  core: art('core', 'interactive').replace(/<circle[^>]*class="nf-halo"[^>]*\/>/g, ''),
  match: art('match', 'interactive').replace(/<circle[^>]*class="nf-halo"[^>]*\/>/g, ''),
}
const staticArt = (type, state = 'rest') => {
  const clean = art(type, state)
    .replace(/<rect[^>]*fill="url\(#bg-[^"]+\)"[^>]*\/>/g, '')
    .replace(/<circle[^>]*class="nf-halo"[^>]*\/>/g, '')
  return 'data:image/svg+xml;base64,' + Buffer.from(clean).toString('base64')
}
const icons = `<link id="appLogo" rel="icon" href="${staticArt('core', 'rest')}" data-core="${staticArt('core', 'rest')}" data-match="${staticArt('match', 'rest')}">`
const iconBootScript = `<script>window.__NF_ICON_SVGS__=${JSON.stringify(interactiveSvgs).replace(/<\//g, '<\\/')};</script>`

const html = read('atlas/index.html')
  .replace('<!--CSS-->', () => `${icons}<style id="nf-product-css">${productCss}</style><style id="nf-atlas-css">${atlasCss}</style>`)
  .replace('<!--SCRIPT-->', () => `${iconBootScript}<script>${js.replace(/<\/script/gi, '<\\/script')}</script>`)

const outDir = join(ROOT, 'dist-atlas')
const outFile = join(outDir, 'index.html')
mkdirSync(outDir, { recursive: true })
writeFileSync(outFile, html, 'utf8')
console.log(`Built standalone System Atlas: ${html.length} bytes -> dist-atlas/index.html`)

if (process.argv.includes('--open')) {
  if (process.platform === 'darwin') {
    spawn('open', [outFile], { detached: true, stdio: 'ignore' }).unref()
  } else if (process.platform === 'win32') {
    spawn('cmd', ['/c', 'start', '', outFile], { detached: true, stdio: 'ignore' }).unref()
  } else {
    spawn('xdg-open', [outFile], { detached: true, stdio: 'ignore' }).unref()
  }
  console.log(`Opened ${outFile} in default browser.`)
}
