/**
 * NoefLare Unified Launch Transition — Version A (静谧燃焰 · 本体不动 · 克制火势)
 * Single approved splash across the entire product:
 *  - Core-less 01 · 负形一体 monolith flame (rock-steady, zero body movement)
 *  - Opaque theme-matched eye fill (0% bleed-through from behind-logo glow/tongues)
 *  - Two eye states: 'rest' (禅意闭目) & 'wake' (唤醒睁眼 with gentle natural blink)
 *  - Dual themes: 'auto' (follow app theme), 'light' (宣纸浅色 #faf9f6), 'dark' (墨夜深色 #110f0d)
 *  - Soft Canvas 2D living flame tongues, breathing aura & twinkling 4-point starlight (mult = 0.68)
 *  - Loading indicator: 「思维燃烧中...」 animated wave dots + minimalist cinnabar hairline shimmer bar
 */

const STORAGE_KEY = 'susie.splashPrefs.v2'
const LEGACY_STORAGE_KEY = 'noeflare.splashPrefs.v2'
const APP_THEME_KEY = 'susie.appTheme.v1'
const LEGACY_APP_THEME_KEY = 'noeflare.appTheme.v1'
const STYLE_EL_ID = 'nf-splash-style'
const DEFAULT_SPLASH_PLUGIN_ID = 'susie-seat'

const FLAME_PATH =
  'M 63.2,14.5 C 65.8,13.6 68.4,15.8 68.9,19.8 C 71.4,37.8 95.5,50.8 95.5,73.8 C 95.5,93.2 80.2,106.5 60,106.5 C 39.8,106.5 24.5,93.2 24.5,73.8 C 24.5,57.2 32.0,45.8 38.4,41.6 C 41.0,39.9 44.0,41.2 44.5,44.1 C 45.0,47.0 47.4,48.2 49.8,46.1 C 54.4,41.9 55.5,26.4 60.4,17.4 C 61.3,15.6 62.2,14.9 63.2,14.5 Z'

const INTENSITY_MULT = 0.68 // 用户选定：克制火势

const VALID_EYES = new Set(['rest', 'wake'])
const VALID_THEMES = new Set(['auto', 'light', 'dark'])

/** Modular Launch Splash Plugin Registry (extensible for future 3–5+ launch animations). */
const SPLASH_REGISTRY = new Map()

export function registerSplashPlugin(plugin) {
  if (!plugin || !plugin.id) return
  SPLASH_REGISTRY.set(plugin.id, plugin)
}

export function listSplashPlugins() {
  return Array.from(SPLASH_REGISTRY.values())
}

export function getSplashPlugin(pluginId) {
  if (pluginId && SPLASH_REGISTRY.has(pluginId)) return SPLASH_REGISTRY.get(pluginId)
  return SPLASH_REGISTRY.get(DEFAULT_SPLASH_PLUGIN_ID) || listSplashPlugins()[0] || null
}

export function getSplashPrefs() {
  let stored = {}
  try {
    stored = JSON.parse(localStorage.getItem(STORAGE_KEY) || localStorage.getItem(LEGACY_STORAGE_KEY) || '{}') || {}
  } catch {}
  const pluginId = stored.pluginId && SPLASH_REGISTRY.has(stored.pluginId)
    ? stored.pluginId
    : DEFAULT_SPLASH_PLUGIN_ID
  return {
    pluginId,
    eye: VALID_EYES.has(stored.eye) ? stored.eye : 'rest',
    theme: VALID_THEMES.has(stored.theme) ? stored.theme : 'auto'
  }
}

export function saveSplashPrefs(patch = {}) {
  const cur = getSplashPrefs()
  const next = {
    pluginId: patch.pluginId && SPLASH_REGISTRY.has(patch.pluginId) ? patch.pluginId : cur.pluginId,
    eye: VALID_EYES.has(patch.eye) ? patch.eye : cur.eye,
    theme: VALID_THEMES.has(patch.theme) ? patch.theme : cur.theme
  }
  try {
    const json = JSON.stringify(next)
    localStorage.setItem(STORAGE_KEY, json)
    localStorage.setItem(LEGACY_STORAGE_KEY, json)
  } catch {}
  return next
}

export function syncAppThemeCache(themeName) {
  try {
    if (themeName === 'night' || themeName === 'ink' || themeName === 'auto') {
      localStorage.setItem(APP_THEME_KEY, themeName)
      localStorage.setItem(LEGACY_APP_THEME_KEY, themeName)
    }
  } catch {}
}

export function resolveSplashDark(prefTheme) {
  const t = VALID_THEMES.has(prefTheme) ? prefTheme : 'auto'
  if (t === 'dark') return true
  if (t === 'light') return false
  const domTheme = document.documentElement?.dataset?.theme
  if (domTheme === 'night') return true
  if (domTheme === 'ink') return false
  try {
    const cached = localStorage.getItem(APP_THEME_KEY) || localStorage.getItem(LEGACY_APP_THEME_KEY)
    if (cached === 'night') return true
    if (cached === 'ink') return false
  } catch {}
  return !!(typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: dark)')?.matches)
}

function solidMonolithSvg(uid, eye = 'rest', eyeFill = '#faf9f6', allowBlink = false) {
  const eyes = eye === 'wake'
    ? `<rect class="nf-sp-eye-open" x="44.7" y="65.2" width="7.6" height="14.4" rx="3.8" fill="${eyeFill}"/>
       <rect class="nf-sp-eye-open" x="67.7" y="65.2" width="7.6" height="14.4" rx="3.8" fill="${eyeFill}"/>`
    : `<path d="M 42.8,72.0 Q 48.5,77.8 54.2,72.0" fill="none" stroke="${eyeFill}" stroke-width="4.8" stroke-linecap="round"/>
       <path d="M 65.8,72.0 Q 71.5,77.8 77.2,72.0" fill="none" stroke="${eyeFill}" stroke-width="4.8" stroke-linecap="round"/>`
  return `<svg data-blink="${allowBlink && eye === 'wake' ? 'true' : 'false'}" viewBox="16 8 88 104" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
    <defs>
      <linearGradient id="nfsp-g-${uid}" x1="30%" y1="8%" x2="70%" y2="96%">
        <stop offset="0%" stop-color="#FF7840"/>
        <stop offset="52%" stop-color="#F04E24"/>
        <stop offset="100%" stop-color="#C82D12"/>
      </linearGradient>
    </defs>
    <path d="${FLAME_PATH}" fill="url(#nfsp-g-${uid})"/>
    ${eyes}
  </svg>`
}

/** Thumbnail for B-Susie 「Susie · 入座」 launch plugin */
export function renderSusieSeatThumbnail(dark = false) {
  const bg = dark ? '#110f0d' : '#faf9f6'
  const textCol = dark ? '#f4efe7' : '#292421'
  const red = dark ? '#e06444' : '#b43921'
  const imgSrc = typeof window !== 'undefined' ? (window.__SUSIE_BRAND_AVATAR__ || './characters/01.png') : './characters/01.png'
  return `<div style="width:100%;height:100%;background:${bg};display:flex;flex-direction:column;align-items:center;justify-content:center;gap:6px;user-select:none;">
    <img src="${imgSrc}" alt="Susie" style="width:44px;height:44px;border-radius:22.5%;object-fit:cover;display:block;box-shadow:0 5px 14px rgba(68,36,22,0.18);" />
    <span style="font:600 11.5px/1 -apple-system,BlinkMacSystemFont,Helvetica,sans-serif;letter-spacing:-0.01em;color:${textCol};">Susie</span>
    <span style="display:inline-flex;gap:4px;align-items:center;">
      <i style="width:3.5px;height:3.5px;border-radius:50%;background:${red};opacity:0.95;display:block;"></i>
      <i style="width:3.5px;height:3.5px;border-radius:50%;background:${red};opacity:0.55;display:block;"></i>
      <i style="width:3.5px;height:3.5px;border-radius:50%;background:${red};opacity:0.32;display:block;"></i>
    </span>
  </div>`
}

/** Static crisp SVG thumbnail for 「小火团」 plugin */
export function renderSplashThumbnail(eye = 'rest', dark = false) {
  const bg = dark ? '#110f0d' : '#faf9f6'
  const tongue1 = dark ? 'rgba(255,146,66,0.34)' : 'rgba(232,96,36,0.22)'
  const tongue2 = dark ? 'rgba(255,204,106,0.24)' : 'rgba(240,152,40,0.18)'
  const glow = dark ? 'rgba(255,126,54,0.28)' : 'rgba(236,98,36,0.14)'
  const textCol = dark ? '#f4efe7' : '#1e1a17'
  const subCol = dark ? '#9a8f84' : '#766c62'
  const starCol = dark ? '#ffe6a6' : '#e88e20'
  const eyes = eye === 'wake'
    ? `<rect x="44.7" y="65.2" width="7.6" height="14.4" rx="3.8" fill="${bg}"/>
       <rect x="67.7" y="65.2" width="7.6" height="14.4" rx="3.8" fill="${bg}"/>`
    : `<path d="M 42.8,72.0 Q 48.5,77.8 54.2,72.0" fill="none" stroke="${bg}" stroke-width="4.8" stroke-linecap="round"/>
       <path d="M 65.8,72.0 Q 71.5,77.8 77.2,72.0" fill="none" stroke="${bg}" stroke-width="4.8" stroke-linecap="round"/>`
  return `<svg viewBox="0 0 220 132" width="100%" height="100%" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
    <defs>
      <radialGradient id="nfsp-th-aura" cx="50%" cy="46%" r="36%">
        <stop offset="0%" stop-color="${glow}"/>
        <stop offset="100%" stop-color="rgba(0,0,0,0)"/>
      </radialGradient>
      <linearGradient id="nfsp-th-fl" x1="30%" y1="8%" x2="70%" y2="96%">
        <stop offset="0%" stop-color="#FF7840"/>
        <stop offset="52%" stop-color="#F04E24"/>
        <stop offset="100%" stop-color="#C82D12"/>
      </linearGradient>
    </defs>
    <rect width="220" height="132" fill="${bg}"/>
    <circle cx="110" cy="56" r="52" fill="url(#nfsp-th-aura)"/>
    <path d="M 92,66 C 88,44 102,22 110,12 C 118,22 132,44 128,66 Z" fill="${tongue1}"/>
    <path d="M 100,62 C 98,42 108,28 114,20 C 120,30 124,44 122,62 Z" fill="${tongue2}"/>
    <circle cx="96" cy="24" r="1.5" fill="${starCol}" opacity="0.8"/>
    <circle cx="126" cy="20" r="1.8" fill="${starCol}" opacity="0.72"/>
    <circle cx="119" cy="10" r="1.1" fill="${starCol}" opacity="0.6"/>
    <g transform="translate(80, 14) scale(0.5)">
      <path d="${FLAME_PATH}" fill="url(#nfsp-th-fl)"/>
      ${eyes}
    </g>
    <text x="110" y="90" text-anchor="middle" font-family="-apple-system, BlinkMacSystemFont, sans-serif" font-size="11.5" font-weight="600" fill="${textCol}">Susie</text>
    <text x="110" y="104" text-anchor="middle" font-family="-apple-system, PingFang SC, sans-serif" font-size="8.2" letter-spacing="1.2" fill="${subCol}">思维燃烧中...</text>
    <rect x="86" y="112" width="48" height="1.6" rx="1" fill="${dark ? 'rgba(255,255,255,0.12)' : 'rgba(31,27,24,0.10)'}"/>
    <rect x="94" y="112" width="18" height="1.6" rx="1" fill="#E85A30"/>
  </svg>`
}

function ensureStyles() {
  if (document.getElementById(STYLE_EL_ID)) return
  const style = document.createElement('style')
  style.id = STYLE_EL_ID
  style.textContent = `
    .nf-splash-v2 {
      position: fixed;
      inset: 0;
      z-index: 99999;
      display: flex;
      align-items: center;
      justify-content: center;
      overflow: hidden;
      background: #faf9f6;
      color: #1e1a17;
      transition: opacity 0.38s cubic-bezier(0.16, 1, 0.3, 1), transform 0.44s cubic-bezier(0.16, 1, 0.3, 1), filter 0.34s ease;
      cursor: pointer;
      user-select: none;
    }
    .nf-splash-v2[data-dark="true"] {
      background: #110f0d;
      color: #f4efe7;
    }
    .nf-splash-v2.is-out {
      opacity: 0;
      transform: scale(1.016);
      filter: blur(2.5px);
      pointer-events: none;
    }
    .nf-splash-v2-grain {
      position: absolute;
      inset: 0;
      pointer-events: none;
      z-index: 1;
      opacity: 0.024;
      background-image: radial-gradient(rgba(31, 27, 24, 0.85) 0.5px, transparent 0.5px);
      background-size: 4px 4px;
    }
    .nf-splash-v2[data-dark="true"] .nf-splash-v2-grain {
      opacity: 0.038;
      background-image: radial-gradient(rgba(244, 239, 231, 0.55) 0.5px, transparent 0.5px);
    }
    .nf-splash-v2 canvas {
      position: absolute;
      inset: 0;
      width: 100%;
      height: 100%;
      display: block;
      pointer-events: none;
    }
    .nf-splash-v2 canvas.nf-sp-back { z-index: 2; }
    .nf-splash-v2 canvas.nf-sp-front { z-index: 5; }
    .nf-splash-v2-core {
      position: relative;
      z-index: 4;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: 13px;
      transform: translateY(18px);
      pointer-events: none;
    }
    .nf-splash-v2-logo {
      width: 132px;
      height: 132px;
    }
    .nf-splash-v2-logo svg {
      width: 132px;
      height: 132px;
      display: block;
      overflow: visible;
    }
    .nf-splash-v2-logo svg[data-blink="true"] .nf-sp-eye-open {
      transform-box: fill-box;
      transform-origin: center;
      animation: nfSpBlink 3.6s ease-in-out infinite;
    }
    @keyframes nfSpBlink {
      0%, 90%, 100% { transform: scaleY(1); }
      94% { transform: scaleY(0.1); }
      97% { transform: scaleY(1); }
    }
    .nf-splash-v2-word {
      font-family: "SF Pro Display", -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif;
      font-size: 24px;
      font-weight: 600;
      letter-spacing: -0.02em;
      line-height: 1.1;
      color: inherit;
    }
    .nf-splash-v2-status {
      margin-top: -5px;
      display: inline-flex;
      align-items: center;
      font-size: 12px;
      letter-spacing: 0.14em;
      padding-left: 0.14em;
      color: #766c62;
    }
    .nf-splash-v2[data-dark="true"] .nf-splash-v2-status {
      color: #a69a8e;
    }
    .nf-splash-v2-dots {
      display: inline-flex;
      gap: 1px;
      margin-left: 1px;
      letter-spacing: 0;
    }
    .nf-splash-v2-dots i {
      font-style: normal;
      display: inline-block;
      animation: nfSpDot 1.2s ease-in-out infinite;
      opacity: 0.28;
    }
    .nf-splash-v2-dots i:nth-child(2) { animation-delay: 0.2s; }
    .nf-splash-v2-dots i:nth-child(3) { animation-delay: 0.4s; }
    @keyframes nfSpDot {
      0%, 80%, 100% { opacity: 0.25; transform: translateY(0); }
      40% { opacity: 1; transform: translateY(-1.5px); }
    }
    .nf-splash-v2-bar {
      margin-top: -3px;
      width: 78px;
      height: 2px;
      border-radius: 999px;
      background: rgba(31, 27, 24, 0.10);
      overflow: hidden;
      position: relative;
    }
    .nf-splash-v2[data-dark="true"] .nf-splash-v2-bar {
      background: rgba(244, 239, 231, 0.12);
    }
    .nf-splash-v2-bar::after {
      content: "";
      position: absolute;
      inset: 0 auto 0 0;
      width: 46%;
      border-radius: 999px;
      background: linear-gradient(90deg, rgba(240, 78, 36, 0.18), #F04E24 55%, #FFB347 100%);
      animation: nfSpSlide 1.05s cubic-bezier(0.36, 0, 0.2, 1) infinite;
    }
    @keyframes nfSpSlide {
      0% { transform: translateX(-110%); }
      100% { transform: translateX(230%); }
    }
  `
  document.head.appendChild(style)
}

function createFireEngine(container, backCanvas, frontCanvas, anchorEl, dark) {
  const ctxB = backCanvas.getContext('2d')
  const ctxF = frontCanvas ? frontCanvas.getContext('2d') : null
  let W = 1, H = 1, dpr = 1, ax = 0, ay = 0
  let clock = 0
  let particles = []

  const tongues = [
    { xOff: 0,   h: 132, w: 66, speed: 2.05, phase: 0.2, alpha: 0.56, kind: 1 },
    { xOff: -22, h: 98,  w: 44, speed: 2.65, phase: 1.7, alpha: 0.42, kind: 2 },
    { xOff: 22,  h: 108, w: 48, speed: 2.35, phase: 3.1, alpha: 0.46, kind: 0 },
    { xOff: 2,   h: 158, w: 50, speed: 2.90, phase: 4.4, alpha: 0.30, kind: 0 }
  ]

  function color(alpha, kind = 0) {
    if (dark) {
      if (kind === 0) return `rgba(255, 214, 118, ${alpha})`
      if (kind === 1) return `rgba(255, 138, 56, ${alpha})`
      return `rgba(255, 86, 40, ${alpha})`
    }
    if (kind === 0) return `rgba(240, 146, 30, ${alpha})`
    if (kind === 1) return `rgba(232, 84, 28, ${alpha})`
    return `rgba(202, 48, 20, ${alpha})`
  }

  function spawn(randomAge = false) {
    const isStar = Math.random() < 0.32
    const spreadX = isStar ? 54 : 42
    const startY = ay - 24 - Math.random() * 24
    const x = ax + (Math.random() - 0.5) * 2 * spreadX
    const speedY = isStar ? 36 + Math.random() * 44 : 48 + Math.random() * 56
    const driftX = (Math.random() - 0.5) * 14
    const maxLife = isStar ? 1.4 + Math.random() * 1.4 : 1.5 + Math.random() * 1.4
    const life = randomAge ? Math.random() * maxLife : 0
    return {
      x: x + (randomAge ? driftX * life * 0.7 : 0),
      y: startY - (randomAge ? speedY * life * 0.85 : 0),
      vx: driftX,
      vy: -speedY,
      life,
      maxLife,
      size: isStar ? 3.2 + Math.random() * 3.6 : 1.5 + Math.random() * 2.4,
      isStar,
      rot: Math.random() * Math.PI * 0.5,
      phase: Math.random() * Math.PI * 2,
      swayAmp: isStar ? 9 + Math.random() * 14 : 11 + Math.random() * 18,
      swayFreq: 1.5 + Math.random() * 2.1,
      kind: Math.floor(Math.random() * 3),
      front: !!ctxF && Math.random() > 0.36
    }
  }

  const desired = Math.round(28 * INTENSITY_MULT)

  function resize() {
    const r = container.getBoundingClientRect()
    if (r.width < 10 || r.height < 10) return
    dpr = Math.min(window.devicePixelRatio || 1, 2)
    W = r.width
    H = r.height
    backCanvas.width = Math.round(W * dpr)
    backCanvas.height = Math.round(H * dpr)
    ctxB.setTransform(dpr, 0, 0, dpr, 0, 0)
    if (frontCanvas && ctxF) {
      frontCanvas.width = Math.round(W * dpr)
      frontCanvas.height = Math.round(H * dpr)
      ctxF.setTransform(dpr, 0, 0, dpr, 0, 0)
    }
    if (anchorEl) {
      const lr = anchorEl.getBoundingClientRect()
      ax = lr.left - r.left + lr.width * 0.5
      ay = lr.top - r.top + lr.height * 0.52
    } else {
      ax = W * 0.5
      ay = H * 0.52
    }
  }

  function seed() {
    particles = []
    for (let i = 0; i < desired; i++) particles.push(spawn(true))
  }

  function drawStar(ctx, x, y, r, rot, fill) {
    ctx.save()
    ctx.translate(x, y)
    ctx.rotate(rot)
    ctx.beginPath()
    const inner = r * 0.28
    for (let i = 0; i < 8; i++) {
      const rad = i % 2 === 0 ? r : inner
      const ang = (i * Math.PI) / 4
      const px = Math.cos(ang) * rad
      const py = Math.sin(ang) * rad
      if (i === 0) ctx.moveTo(px, py)
      else ctx.lineTo(px, py)
    }
    ctx.closePath()
    ctx.fillStyle = fill
    ctx.fill()
    ctx.restore()
  }

  function drawParticles(ctx, isFront, dt) {
    for (let i = particles.length - 1; i >= 0; i--) {
      const p = particles[i]
      if (!isFront) {
        p.life += dt
        if (p.life >= p.maxLife) {
          particles.splice(i, 1)
          continue
        }
        p.y += p.vy * dt
        p.x += (p.vx + Math.sin(clock * p.swayFreq + p.phase) * p.swayAmp) * dt
      }
      if (p.front !== isFront) continue
      const t = p.life / p.maxLife
      const fadeIn = Math.min(1, t / 0.14)
      const fadeOut = Math.pow(1 - t, 1.35)
      const twinkle = 0.52 + 0.48 * Math.sin(clock * (p.isStar ? 7.8 : 9.6) + p.phase * 3.1)
      const alpha = fadeIn * fadeOut * twinkle * (dark ? 0.96 : 0.88)
      const sz = p.size * (1 - t * 0.32)

      const glowR = sz * (dark ? 3.2 : 2.3)
      const gg = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, glowR)
      gg.addColorStop(0, color(alpha * (dark ? 0.72 : 0.42), p.kind))
      gg.addColorStop(1, color(0, p.kind))
      ctx.fillStyle = gg
      ctx.beginPath()
      ctx.arc(p.x, p.y, glowR, 0, Math.PI * 2)
      ctx.fill()

      if (p.isStar) {
        drawStar(
          ctx, p.x, p.y, sz,
          p.rot + Math.sin(clock * 2.2 + p.phase) * 0.28,
          dark ? `rgba(255, 238, 186, ${alpha})` : color(alpha, 0)
        )
      } else {
        ctx.fillStyle = dark ? `rgba(255, 236, 188, ${alpha})` : color(alpha, p.kind === 0 ? 1 : p.kind)
        ctx.beginPath()
        ctx.arc(p.x, p.y, sz, 0, Math.PI * 2)
        ctx.fill()
      }
    }
  }

  function step(dt) {
    clock += dt
    ctxB.clearRect(0, 0, W, H)
    if (ctxF) ctxF.clearRect(0, 0, W, H)
    while (particles.length < desired) particles.push(spawn(false))

    // Soft breathing luminous aura
    const breathe = 1 + 0.08 * Math.sin(clock * 1.9) + 0.03 * Math.sin(clock * 4.8)
    const r = 146 * breathe
    const g = ctxB.createRadialGradient(ax, ay - 6, 8, ax, ay - 6, r)
    const a0 = (dark ? 0.34 : 0.17) * INTENSITY_MULT
    const a1 = (dark ? 0.13 : 0.06) * INTENSITY_MULT
    g.addColorStop(0, dark ? `rgba(255, 130, 54, ${a0})` : `rgba(238, 98, 36, ${a0})`)
    g.addColorStop(0.48, dark ? `rgba(255, 180, 82, ${a1})` : `rgba(244, 152, 62, ${a1})`)
    g.addColorStop(1, 'rgba(0,0,0,0)')
    ctxB.fillStyle = g
    ctxB.beginPath()
    ctxB.arc(ax, ay - 6, r, 0, Math.PI * 2)
    ctxB.fill()

    // 4 soft organic S-curved flame tongues behind the steady monolith crown
    for (const tg of tongues) {
      const sway = Math.sin(clock * tg.speed + tg.phase) * 15 + Math.sin(clock * tg.speed * 1.85 + tg.phase) * 4.5
      const swayMid = Math.sin(clock * tg.speed * 0.9 + tg.phase + 0.8) * 9
      const stretch = 1 + 0.13 * Math.sin(clock * tg.speed * 1.25 + tg.phase)
      const h = tg.h * stretch * (0.86 + 0.14 * INTENSITY_MULT)
      const bx = ax + tg.xOff
      const by = ay + 6
      const tipX = bx + sway
      const tipY = by - h
      const hw = tg.w * 0.52 * (0.88 + 0.12 * INTENSITY_MULT)
      const alpha = tg.alpha * (dark ? 0.9 : 0.62) * (0.82 + 0.18 * INTENSITY_MULT)

      const grad = ctxB.createLinearGradient(bx, by, tipX, tipY)
      grad.addColorStop(0, color(0, tg.kind))
      grad.addColorStop(0.22, color(alpha * 0.82, tg.kind))
      grad.addColorStop(0.62, color(alpha * 0.44, 0))
      grad.addColorStop(1, color(0, 0))

      ctxB.beginPath()
      ctxB.moveTo(bx - hw * 0.82, by)
      ctxB.bezierCurveTo(
        bx - hw * 1.12, by - h * 0.34,
        bx - hw * 0.48 + swayMid, by - h * 0.72,
        tipX, tipY
      )
      ctxB.bezierCurveTo(
        bx + hw * 0.48 + swayMid, by - h * 0.72,
        bx + hw * 1.12, by - h * 0.34,
        bx + hw * 0.82, by
      )
      ctxB.closePath()
      ctxB.fillStyle = grad
      ctxB.fill()
    }

    drawParticles(ctxB, false, dt)
    if (ctxF) drawParticles(ctxF, true, 0)
  }

  return { resize, seed, step }
}

/** Live mini canvas loop for System Atlas preview */
export function createSplashCanvasLoop(canvas, opts = {}) {
  const dark = opts.dark ?? resolveSplashDark(opts.theme)
  const parent = canvas.parentElement || canvas
  const eng = createFireEngine(parent, canvas, null, null, dark)
  eng.resize()
  eng.seed()
  let raf = 0
  let last = 0
  let alive = true
  const onResize = () => eng.resize()
  window.addEventListener('resize', onResize)
  const tick = now => {
    if (!alive) return
    if (!last) last = now
    eng.step(Math.min(0.05, (now - last) / 1000))
    last = now
    raf = requestAnimationFrame(tick)
  }
  raf = requestAnimationFrame(tick)
  return {
    stop() {
      alive = false
      cancelAnimationFrame(raf)
      window.removeEventListener('resize', onResize)
    }
  }
}

/** Mount 「Susie · 入座」 (B-Susie) launch splash plugin */
function mountSusieSeatSplash(host = document.body, opts = {}) {
  ensureStyles()
  const dark = !!opts.dark
  const minMs = typeof opts.previewMs === 'number' ? opts.previewMs : 820
  const isPreview = typeof opts.previewMs === 'number'
  const reduced = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches
  const imgSrc = typeof window !== 'undefined' ? (window.__SUSIE_BRAND_AVATAR__ || './characters/01.png') : './characters/01.png'
  const bg = dark ? '#110f0d' : '#faf9f6'
  const ink = dark ? '#f4efe7' : '#292421'
  const dotCol = dark ? '#e06444' : '#b43921'

  const existing = document.querySelector('.nf-splash-v2, .nf-splash-seat')
  if (existing) existing.remove()

  const overlay = document.createElement('div')
  overlay.className = 'nf-splash-seat'
  overlay.style.cssText = `
    position:fixed;inset:0;z-index:99999;display:flex;align-items:center;justify-content:center;
    background:${bg};color:${ink};cursor:pointer;user-select:none;overflow:hidden;
    transition:background-color 0.42s ease;
  `
  overlay.setAttribute('role', 'status')
  overlay.setAttribute('aria-label', 'Susie 载入中')

  const stage = document.createElement('div')
  stage.style.cssText = 'position:relative;display:flex;flex-direction:column;align-items:center;justify-content:center;pointer-events:none;'

  const portrait = document.createElement('div')
  const startSize = 152
  portrait.style.cssText = `
    width:${startSize}px;height:${startSize}px;border-radius:22.5%;overflow:hidden;
    box-shadow:0 14px 36px rgba(68,36,22,${dark ? '0.42' : '0.18'}),0 2px 8px rgba(68,36,22,0.10);
    background:#f53013;will-change:transform,opacity,border-radius;
  `
  const img = document.createElement('img')
  img.src = imgSrc
  img.alt = 'Susie'
  img.draggable = false
  img.style.cssText = 'width:100%;height:100%;object-fit:cover;display:block;'
  portrait.appendChild(img)

  const word = document.createElement('div')
  word.textContent = 'Susie'
  word.style.cssText = `
    margin-top:20px;font:600 28px/1.15 Helvetica,-apple-system,BlinkMacSystemFont,Arial,sans-serif;
    letter-spacing:-0.02em;color:${ink};will-change:transform,opacity;
  `

  const dotsWrap = document.createElement('div')
  dotsWrap.setAttribute('aria-hidden', 'true')
  dotsWrap.style.cssText = 'margin-top:14px;display:inline-flex;align-items:center;gap:10px;will-change:opacity;'
  const dotEls = [0, 1, 2].map(() => {
    const dot = document.createElement('span')
    dot.style.cssText = `width:6px;height:6px;border-radius:50%;background:${dotCol};display:block;opacity:0.55;`
    dotsWrap.appendChild(dot)
    return dot
  })

  stage.appendChild(portrait)
  stage.appendChild(word)
  stage.appendChild(dotsWrap)
  overlay.appendChild(stage)
  host.appendChild(overlay)

  let raf = 0
  let closed = false
  let closing = false
  let readyTimer = 0
  const startedAt = performance.now()
  const outEase = t => 1 - Math.pow(1 - Math.min(1, Math.max(0, t)), 4)

  const animateIdle = now => {
    if (closed || closing) return
    const tt = now - startedAt
    const a = reduced ? 1 : outEase((tt + 30) / 415)
    const enter = reduced ? 1 : outEase(tt / 510)
    portrait.style.opacity = String(a)
    portrait.style.transform = `translate3d(0, ${(18 * (1 - enter)).toFixed(2)}px, 0)`
    word.style.opacity = String(a)
    word.style.transform = `translate3d(0, ${(9 * (1 - enter)).toFixed(2)}px, 0)`
    dotsWrap.style.opacity = String(a)
    dotEls.forEach((el, j) => {
      const q = reduced ? 0.8 : 0.55 + 0.42 * Math.cos(tt * 0.006 - j * 0.95)
      el.style.opacity = q.toFixed(3)
    })
    raf = requestAnimationFrame(animateIdle)
  }
  raf = requestAnimationFrame(animateIdle)

  const finish = () => {
    if (closed) return
    closed = true
    cancelAnimationFrame(raf)
    clearTimeout(readyTimer)
    document.documentElement.classList.remove('nf-booting')
    overlay.remove()
  }

  const close = () => {
    if (closed || closing) return
    closing = true
    cancelAnimationFrame(raf)
    clearTimeout(readyTimer)
    document.documentElement.classList.remove('nf-booting')

    if (reduced) {
      overlay.style.transition = 'opacity 0.28s ease'
      overlay.style.opacity = '0'
      setTimeout(finish, 300)
      return
    }

    // Measure live destination avatar so Susie glides smoothly into place (B · 入座)
    const pRect = portrait.getBoundingClientRect()
    const targetEl = document.querySelector('.nf-home-logo') || document.querySelector('.nf-partner-hero-avatar')
    const tRect = targetEl ? targetEl.getBoundingClientRect() : null
    const hasTarget = !!(tRect && tRect.width > 12 && tRect.height > 12)

    const startCx = pRect.left + pRect.width / 2
    const startCy = pRect.top + pRect.height / 2
    const endSize = hasTarget ? tRect.width : 44
    const endCx = hasTarget ? (tRect.left + tRect.width / 2) : startCx
    const endCy = hasTarget ? (tRect.top + tRect.height / 2) : (startCy - 36)

    // Keep a fixed-size invisible slot in `stage` so `Susie` wordmark & dots stay rock-steady while fading out
    const placeholder = document.createElement('div')
    placeholder.style.cssText = `width:${startSize}px;height:${startSize}px;flex:none;visibility:hidden;pointer-events:none;`
    if (portrait.parentNode === stage) {
      stage.insertBefore(placeholder, portrait)
    }
    overlay.appendChild(portrait)

    portrait.style.position = 'fixed'
    portrait.style.left = '0px'
    portrait.style.top = '0px'
    portrait.style.margin = '0'
    portrait.style.zIndex = '2'
    portrait.style.transformOrigin = 'center center'
    portrait.style.transform = `translate3d(${(startCx - startSize / 2).toFixed(1)}px, ${(startCy - startSize / 2).toFixed(1)}px, 0)`

    const exitStart = performance.now()
    const exitDur = 520
    const stepExit = now => {
      if (closed) return
      const rawP = Math.min(1, (now - exitStart) / exitDur)
      const p = rawP < 0.5 ? 2 * rawP * rawP : 1 - Math.pow(-2 * rawP + 2, 2) / 2
      const cx = startCx + (endCx - startCx) * p
      const cy = startCy + (endCy - startCy) * p - 24 * Math.sin(p * Math.PI)
      const curSize = startSize + (endSize - startSize) * p
      const radiusPct = 22.5 + (50 - 22.5) * p

      overlay.style.background = dark
        ? `rgba(17, 15, 13, ${(1 - p).toFixed(3)})`
        : `rgba(250, 249, 246, ${(1 - p).toFixed(3)})`
      const textFade = Math.max(0, 1 - p * 1.65)
      word.style.opacity = textFade.toFixed(3)
      dotsWrap.style.opacity = textFade.toFixed(3)

      portrait.style.width = `${curSize.toFixed(1)}px`
      portrait.style.height = `${curSize.toFixed(1)}px`
      portrait.style.borderRadius = `${radiusPct.toFixed(1)}%`
      portrait.style.transform = `translate3d(${(cx - curSize / 2).toFixed(1)}px, ${(cy - curSize / 2).toFixed(1)}px, 0)`
      portrait.style.opacity = p > 0.88 ? ((1 - p) / 0.12).toFixed(3) : '1'
      if (p > 0.72) portrait.style.boxShadow = 'none'

      if (rawP >= 1) {
        finish()
      } else {
        raf = requestAnimationFrame(stepExit)
      }
    }
    raf = requestAnimationFrame(stepExit)
  }

  overlay.addEventListener('click', close)

  if (isPreview) {
    readyTimer = setTimeout(close, minMs)
  } else {
    const checkReady = () => {
      if (closed || closing) return
      const elapsed = performance.now() - startedAt
      const appReady = document.body.dataset.ready === 'true'
      if ((appReady && elapsed >= minMs) || elapsed >= 4500) {
        close()
      } else {
        readyTimer = setTimeout(checkReady, 60)
      }
    }
    readyTimer = setTimeout(checkReady, minMs)
  }

  return { close, overlay }
}

/** Mount classic 「小火团」 launch splash plugin */
function mountEmberFlameSplash(host = document.body, opts = {}) {
  ensureStyles()
  const prefs = getSplashPrefs()
  const eye = VALID_EYES.has(opts.eye) ? opts.eye : prefs.eye
  const dark = !!opts.dark
  const eyeFill = dark ? '#110f0d' : '#faf9f6'
  const minMs = typeof opts.previewMs === 'number' ? opts.previewMs : 820
  const isPreview = typeof opts.previewMs === 'number'

  const existing = document.querySelector('.nf-splash-v2, .nf-splash-seat')
  if (existing) existing.remove()

  const overlay = document.createElement('div')
  overlay.className = 'nf-splash-v2'
  overlay.dataset.dark = dark ? 'true' : 'false'
  overlay.dataset.eye = eye
  overlay.setAttribute('role', 'status')
  overlay.setAttribute('aria-label', '思维燃烧中...')
  overlay.innerHTML = `
    <div class="nf-splash-v2-grain" aria-hidden="true"></div>
    <canvas class="nf-sp-back"></canvas>
    <div class="nf-splash-v2-core">
      <div class="nf-splash-v2-logo">${solidMonolithSvg('boot-' + Math.random().toString(36).slice(2, 7), eye, eyeFill, true)}</div>
      <div class="nf-splash-v2-word">Susie</div>
      <div class="nf-splash-v2-status"><span>思维燃烧中</span><span class="nf-splash-v2-dots" aria-hidden="true"><i>.</i><i>.</i><i>.</i></span></div>
      <div class="nf-splash-v2-bar" aria-hidden="true"></div>
    </div>
    <canvas class="nf-sp-front"></canvas>
  `
  host.appendChild(overlay)

  const cvBack = overlay.querySelector('.nf-sp-back')
  const cvFront = overlay.querySelector('.nf-sp-front')
  const logoEl = overlay.querySelector('.nf-splash-v2-logo')
  const eng = createFireEngine(overlay, cvBack, cvFront, logoEl, dark)
  eng.resize()
  eng.seed()

  let raf = 0
  let last = 0
  let closed = false
  let readyTimer = 0
  const onResize = () => eng.resize()
  window.addEventListener('resize', onResize)

  const tick = now => {
    if (closed) return
    if (!last) last = now
    eng.step(Math.min(0.05, (now - last) / 1000))
    last = now
    raf = requestAnimationFrame(tick)
  }
  raf = requestAnimationFrame(tick)

  const close = () => {
    if (closed) return
    closed = true
    clearTimeout(readyTimer)
    window.removeEventListener('resize', onResize)
    document.documentElement.classList.remove('nf-booting')
    overlay.classList.add('is-out')
    setTimeout(() => {
      cancelAnimationFrame(raf)
      overlay.remove()
    }, 420)
  }

  overlay.addEventListener('click', close)

  const startedAt = performance.now()
  if (isPreview) {
    readyTimer = setTimeout(close, minMs)
  } else {
    const checkReady = () => {
      if (closed) return
      const elapsed = performance.now() - startedAt
      const appReady = document.body.dataset.ready === 'true'
      if ((appReady && elapsed >= minMs) || elapsed >= 4500) {
        close()
      } else {
        readyTimer = setTimeout(checkReady, 60)
      }
    }
    readyTimer = setTimeout(checkReady, minMs)
  }

  return { close, overlay }
}

/** Thumbnail for 「捧火映光」 (Gemini video) splash plugin */
function renderCelestialThumbnail() {
  return `<div style="width:100%;height:100%;background:#060708;overflow:hidden;display:flex;align-items:center;justify-content:center;">
    <img src="./splash/susie-celestial-thumb.jpg" alt="捧火映光" style="width:100%;height:100%;object-fit:cover;display:block;" />
  </div>`
}

/** Mount 「捧火映光」 cinematic video launch splash plugin */
function mountCelestialSplash(host = document.body, opts = {}) {
  ensureStyles()
  const minMs = typeof opts.previewMs === 'number' ? Math.max(opts.previewMs, 2400) : 1400
  const isPreview = typeof opts.previewMs === 'number'
  const reduced = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches

  const existing = document.querySelector('.nf-splash-v2, .nf-splash-seat, .nf-splash-video')
  if (existing) existing.remove()

  const overlay = document.createElement('div')
  overlay.className = 'nf-splash-video'
  overlay.style.cssText = `
    position:fixed;inset:0;z-index:99999;display:flex;align-items:center;justify-content:center;
    background:#060708;cursor:pointer;user-select:none;overflow:hidden;
    transition:opacity 0.44s cubic-bezier(0.16, 1, 0.3, 1), transform 0.48s cubic-bezier(0.16, 1, 0.3, 1);
  `
  overlay.setAttribute('role', 'status')
  overlay.setAttribute('aria-label', 'Susie 载入中')

  if (reduced) {
    const img = document.createElement('img')
    img.src = './splash/susie-celestial-poster.jpg'
    img.alt = 'Susie'
    img.style.cssText = 'width:100%;height:100%;object-fit:contain;display:block;pointer-events:none;'
    overlay.appendChild(img)
  } else {
    const vid = document.createElement('video')
    vid.src = './splash/susie-celestial.mp4'
    vid.poster = './splash/susie-celestial-poster.jpg'
    vid.autoplay = true
    vid.muted = true
    vid.playsInline = true
    vid.loop = true
    vid.preload = 'auto'
    vid.style.cssText = 'width:100%;height:100%;object-fit:contain;display:block;pointer-events:none;'
    overlay.appendChild(vid)
    vid.play?.().catch(() => {})
  }

  host.appendChild(overlay)

  let closed = false
  let readyTimer = 0
  const startedAt = performance.now()

  const close = () => {
    if (closed) return
    closed = true
    clearTimeout(readyTimer)
    document.documentElement.classList.remove('nf-booting')
    overlay.style.opacity = '0'
    overlay.style.transform = 'scale(1.018)'
    overlay.style.pointerEvents = 'none'
    setTimeout(() => {
      const v = overlay.querySelector('video')
      if (v) { try { v.pause(); v.removeAttribute('src'); v.load() } catch {} }
      overlay.remove()
    }, 460)
  }

  overlay.addEventListener('click', close)

  if (isPreview) {
    readyTimer = setTimeout(close, minMs)
  } else {
    const checkReady = () => {
      if (closed) return
      const elapsed = performance.now() - startedAt
      const appReady = document.body.dataset.ready === 'true'
      if ((appReady && elapsed >= minMs) || elapsed >= 4500) {
        close()
      } else {
        readyTimer = setTimeout(checkReady, 60)
      }
    }
    readyTimer = setTimeout(checkReady, minMs)
  }

  return { close, overlay }
}

// Register built-in modular splash plugins (ordered: default first)
registerSplashPlugin({
  id: 'susie-seat',
  name: 'Susie · 入座',
  badge: '默认',
  description: '朱砂小苏圆角现身、三点呼吸，就绪后轻盈滑入头像位。',
  supportsEye: false,
  renderThumbnail: ({ dark }) => renderSusieSeatThumbnail(dark),
  mount: mountSusieSeatSplash,
})

registerSplashPlugin({
  id: 'susie-celestial',
  name: '捧火映光',
  badge: '动态',
  description: '暗金墨夜画境中双手轻捧暖焰，以高清动画载入工作台。',
  supportsEye: false,
  renderThumbnail: () => renderCelestialThumbnail(),
  mount: mountCelestialSplash,
})

registerSplashPlugin({
  id: 'ember-flame',
  name: '小火团',
  badge: '经典',
  description: '去芯一体火焰稳稳静止，背后柔光焰舌轻曳与星光升起。',
  supportsEye: true,
  renderThumbnail: ({ eye, dark }) => renderSplashThumbnail(eye, dark),
  mount: mountEmberFlameSplash,
})

/** Mount the active (or explicitly requested) modular launch splash plugin */
export function mountLaunchSplash(host = document.body, opts = {}) {
  const prefs = getSplashPrefs()
  const plugin = getSplashPlugin(opts.pluginId ?? prefs.pluginId)
  const dark = typeof opts.dark === 'boolean' ? opts.dark : resolveSplashDark('auto')
  const eye = VALID_EYES.has(opts.eye) ? opts.eye : prefs.eye
  return plugin.mount(host, { ...opts, dark, eye })
}
