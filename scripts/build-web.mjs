import { build } from 'esbuild'
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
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
const css = ['theme', 'library', 'editor', 'noe', 'gallery', 'app']
  .map(n => read(`web/${n}.css`))
  .join('\n') + '\n' + read(`${assets}/css/noeflare-icon-states.css`)

const marks = ['core', 'match']
  .map(t => `<span class="mark" data-icon="${t}"${t === 'match' ? ' hidden' : ''}>${art(t, 'interactive')}</span>`)
  .join('')
const staticArt = type => {
  const clean = art(type, 'static')
    .replace(/<rect[^>]*width="120"[^>]*\/>/g, '')
    .replace(/<circle[^>]*class="nf-halo"[^>]*\/>/g, '')
  return 'data:image/svg+xml;base64,' + Buffer.from(clean).toString('base64')
}
const icons = `<link id="appLogo" rel="icon" href="${staticArt('core')}" data-core="${staticArt('core')}" data-match="${staticArt('match')}">`

const html = read('web/index.html')
  .replace('<!--MARK-->', () => marks)
  .replace('<!--CSS-->', () => `${icons}<style>${css}</style>`)
  .replace('<!--SCRIPT-->', () => `<script>${js.replace(/<\/script/gi, '<\\/script')}</script>`)

mkdirSync(join(ROOT, 'dist-web'), { recursive: true })
writeFileSync(join(ROOT, 'dist-web/index.html'), html, 'utf8')
console.log('Built NoefLare Electron web bundle:', html.length, 'bytes -> dist-web/index.html')
