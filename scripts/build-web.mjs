import { copyFileSync, cpSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { join, dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = dirname(fileURLToPath(import.meta.url))
const ROOT = join(__dirname, '..')
const read = p => readFileSync(join(ROOT, p), 'utf8')

const CORE_SURFACE_TOKEN_RE = /(?:^|[;{\s])(--(?:bg-rail|bg-shell|bg-canvas|rail-bg|shell-bg|sheet-bg|paper))\s*:/g
const SHEET_SELECTOR_RE = /(?:\.nf-hub-sheet|\.[a-zA-Z0-9_-]+-sheet)(?![a-zA-Z0-9_-])/
const FORBIDDEN_SHEET_BG_RE = /var\(\s*--paper\b|#[0-9a-f]{3,8}\b|\brgba?\s*\(/i

export function validateDesignTokens(cssFiles) {
  const errors = []
  const lineOf = (src, idx) => src.slice(0, idx).split('\n').length
  for (const { file, css } of cssFiles) {
    if (/(?:^|\/)theme\.css$/.test(file) || /(?:^|\/)(?:vendor|assets|node_modules)\//.test(file)) continue
    const clean = css.replace(/\/\*[\s\S]*?\*\//g, m => m.replace(/[^\n]/g, ' '))
    for (const m of clean.matchAll(CORE_SURFACE_TOKEN_RE)) {
      const line = lineOf(clean, m.index + m[0].indexOf(m[1]))
      errors.push(`${file}:${line} — re-declares core surface token "${m[1]}" outside web/theme.css (define surface tokens only in web/theme.css; see DESIGN.md)`)
    }
    for (const m of clean.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      const selectors = m[1].split(',').map(s => s.trim()).filter(Boolean)
      const isSheet = selectors.some(sel => SHEET_SELECTOR_RE.test(sel.split(/[\s>+~]+/).pop() || ''))
      if (!isSheet) continue
      const bodyStart = m.index + m[1].length + 1
      for (const bm of m[2].matchAll(/(?:^|;)\s*(background(?:-color)?)\s*:\s*([^;]+)/gi)) {
        const val = bm[2].trim()
        if (FORBIDDEN_SHEET_BG_RE.test(val)) {
          const line = lineOf(clean, bodyStart + bm.index + bm[0].indexOf(bm[1]))
          errors.push(`${file}:${line} — sheet container "${selectors.join(', ')}" sets "${bm[1]}: ${val}" (inherit --bg-canvas; never use var(--paper) or hardcoded colors; see DESIGN.md)`)
        }
      }
    }
  }
  if (errors.length) {
    throw new Error(`Design token drift detected (${errors.length} violation${errors.length > 1 ? 's' : ''}):\n  - ${errors.join('\n  - ')}`)
  }
}

async function runBuild() {
  const assets = 'assets/NoefLare-Icons'
  const art = (type, state) => read(`${assets}/svg/${type}/ember/noeflare-${type}-ember-${state}.svg`)
  const productCssFiles = [
    'theme', 'library', 'editor', 'noe', 'gallery',
    'components/reader', 'components/creation', 'components/shell-rails', 'components/data-workspace', 'components/memory-stream', 'app', 'sidebar', 'chat-trace', 'canvas-panes', 'settings', 'overlays'
  ].map(n => ({ file: `web/${n}.css`, css: read(`web/${n}.css`) }))

  validateDesignTokens(productCssFiles)

  const productCss = productCssFiles.map(f => f.css).join('\n') + '\n' + read(`${assets}/css/noeflare-icon-states.css`)

  const { build } = await import('esbuild')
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
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await runBuild()
}
