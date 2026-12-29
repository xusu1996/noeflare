import { build } from 'esbuild'
import { copyFileSync, cpSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = dirname(fileURLToPath(import.meta.url))
const ROOT = join(__dirname, '..')
const read = p => readFileSync(join(ROOT, p), 'utf8')

const bundle = await build({
  entryPoints: [join(ROOT, 'web/main.js')],
  bundle: true,
  jsx: 'automatic',
  loader: { '.js': 'jsx' },
  define: { 'process.env.NODE_ENV': '"production"' },
  minify: true,
  write: false,
  format: 'iife',
  target: ['chrome130'],
  charset: 'utf8',
  nodePaths: [join(ROOT, 'node_modules')]
})

const js = bundle.outputFiles[0].text
const assets = 'assets/NoefLare-Icons'
const art = (type, state) => read(`${assets}/svg/${type}/ember/noeflare-${type}-ember-${state}.svg`)
const productCss = [
  'theme', 'library', 'editor', 'noe', 'gallery',
  'components/reader', 'components/creation', 'components/shell-rails', 'components/data-workspace', 'app', 'sidebar', 'chat-trace', 'canvas-panes', 'settings', 'overlays'
]
  .map(n => read(`web/${n}.css`))
  .join('\n') + '\n' + read(`${assets}/css/noeflare-icon-states.css`)

const marks = ['core', 'match']
  .map(t => `<span class="mark" data-icon="${t}"${t === 'match' ? ' hidden' : ''}>${art(t, 'interactive')}</span>`)
  .join('')
const interactiveSvgs = {
  core: art('core', 'interactive').replace(/<circle[^>]*class="nf-halo"[^>]*\/>/g, ''),
  match: art('match', 'interactive').replace(/<circle[^>]*class="nf-halo"[^>]*\/>/g, '')
}
const staticArt = (type, state = 'rest') => {
  const clean = art(type, state)
    .replace(/<rect[^>]*fill="url\(#bg-[^"]+\)"[^>]*\/>/g, '')
    .replace(/<circle[^>]*class="nf-halo"[^>]*\/>/g, '')
  return 'data:image/svg+xml;base64,' + Buffer.from(clean).toString('base64')
}
const susieAvatarDataUrl = 'data:image/png;base64,' + readFileSync(join(ROOT, 'assets/Susie-Icons/avatar/avatar-256.png')).toString('base64')
const susieDockDataUrl = 'data:image/png;base64,' + readFileSync(join(ROOT, 'assets/Susie-Icons/dock/icon-128.png')).toString('base64')
const icons = `<link id="appLogo" rel="icon" href="${susieDockDataUrl}" data-core="${susieDockDataUrl}" data-match="${staticArt('match', 'rest')}">`
const iconBootScript = `<script>window.__NF_ICON_SVGS__=${JSON.stringify(interactiveSvgs).replace(/<\//g, '<\\/')};window.__SUSIE_BRAND_AVATAR__=${JSON.stringify(susieAvatarDataUrl)};window.__SUSIE_DOCK_ICON__=${JSON.stringify(susieDockDataUrl)};</script>`

const html = read('web/index.html')
  .replace('<!--MARK-->', () => marks)
  .replace('<!--CSS-->', () => `${icons}<style id="nf-product-css">${productCss}</style>`)
  .replace('<!--SCRIPT-->', () => `${iconBootScript}<script>${js.replace(/<\/script/gi, '<\\/script')}</script>`)

mkdirSync(join(ROOT, 'dist-web'), { recursive: true })
copyFileSync(join(ROOT, 'web/assets/creation-covers.webp'), join(ROOT, 'dist-web/creation-covers.webp'))
cpSync(join(ROOT, 'assets/Susie-Icons/characters'), join(ROOT, 'dist-web/characters'), { recursive: true })
cpSync(join(ROOT, 'assets/Susie-Icons/splash'), join(ROOT, 'dist-web/splash'), { recursive: true })
writeFileSync(join(ROOT, 'dist-web/index.html'), html, 'utf8')
console.log('Built Susie Electron web bundle:', html.length, 'bytes -> dist-web/index.html')

// Bundle Windows capture overlay as a single file (no file:// ES module CORS block in Chromium)
const overlayBundle = await build({
  entryPoints: [join(ROOT, 'electron/capture-overlay.js')],
  bundle: true,
  minify: true,
  write: false,
  format: 'iife',
  target: ['chrome130'],
  charset: 'utf8'
})
const overlayJs = overlayBundle.outputFiles[0].text
const overlayHtml = read('electron/capture-overlay.html')
  .replace('<script type="module" src="./capture-overlay.js"></script>', () => `<script>${overlayJs.replace(/<\/script/gi, '<\\/script')}</script>`)
writeFileSync(join(ROOT, 'dist-web/capture-overlay.html'), overlayHtml, 'utf8')
console.log('Built capture overlay bundle:', overlayHtml.length, 'bytes -> dist-web/capture-overlay.html')
