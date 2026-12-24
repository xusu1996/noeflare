#!/usr/bin/env node
/**
 * scripts/build-atlas.mjs
 * 实时扫描 NoefLare 代码库，结合 atlas/curated.mjs 生成 web/atlas-data.js。
 * 每次 npm run build:web 会自动执行，确保系统图鉴与架构健康检查永不过时。
 */
import { readFileSync, writeFileSync, readdirSync, statSync, existsSync } from 'node:fs'
import { join, dirname, extname } from 'node:path'
import { fileURLToPath } from 'node:url'
import * as C from '../atlas/curated.mjs'

const __dirname = dirname(fileURLToPath(import.meta.url))
const ROOT = join(__dirname, '..')
const read = p => readFileSync(join(ROOT, p), 'utf8')
const readJson = p => JSON.parse(read(p))
const exists = p => existsSync(join(ROOT, p))

const EXTS = new Set(['.js', '.jsx', '.mjs', '.cjs', '.ts', '.css', '.html', '.swift', '.ps1', '.sh', '.md'])
const SKIP_DIRS = new Set(['node_modules', 'dist', 'dist-web', 'runtime', 'bin', '.git', 'vendor'])
const SKIP_FILES = new Set(['web/atlas-data.js'])

function walk(relDir, out = []) {
  const full = join(ROOT, relDir)
  if (!existsSync(full)) return out
  for (const name of readdirSync(full).sort()) {
    if (SKIP_DIRS.has(name) || name.startsWith('.')) continue
    const rel = relDir ? `${relDir}/${name}` : name
    const st = statSync(join(ROOT, rel))
    if (st.isDirectory()) walk(rel, out)
    else if (EXTS.has(extname(name)) && !SKIP_FILES.has(rel)) out.push(rel)
  }
  return out
}

function readPkgVersion(spec) {
  try {
    if (spec === 'electron-runtime') {
      return read('runtime/electron/version').trim()
    }
    if (spec.startsWith('hearth:')) {
      const name = spec.slice(7)
      const pkg = readJson(`hearth/node_modules/${name}/package.json`)
      return pkg.version
    }
    const pkg = readJson(`node_modules/${spec}/package.json`)
    return pkg.version
  } catch {
    return '—'
  }
}

/* ---------- 1. 扫描所有源文件与行数 ---------- */
function scanFiles() {
  const dirs = ['web', 'electron', 'hearth/src', 'hearth/web', 'hearth/skills', 'hearth/Tools', 'native/mac', 'native/win', 'scripts', 'atlas']
  const rels = dirs.flatMap(d => walk(d))
  return rels.map(path => {
    const content = read(path)
    const loc = content ? content.split('\n').length : 0
    let owners = C.fileOwners[path]
    if (!owners) {
      const mSkill = path.match(/^hearth\/skills\/([^/]+)\/SKILL\.md$/)
      if (mSkill) owners = ['k-' + mSkill[1]]
      else if (path.startsWith('native/mac/') || path.startsWith('native/win/')) owners = ['sh-native']
      else if (path.startsWith('scripts/') || path.startsWith('hearth/Tools/') || path.startsWith('atlas/')) owners = ['sh-build']
      else owners = []
    }
    return { path, loc, owners }
  })
}

/* ---------- 2. 扫描 Hearth 内核底座服务（extends Service）与 Cordis 垂直特性插件 ---------- */
function scanServicesAndPlugins() {
  const kernelSrc = read('hearth/src/core/kernel.ts')
  const tsFiles = walk('hearth/src')
  const services = []
  const plugins = []

  // A. 读取所有继承 Cordis Service 的类：super(ctx, 'svcName') 与 static inject = [...]
  const classMap = new Map()
  for (const rel of tsFiles) {
    const src = read(rel)
    const reClass = /export\s+class\s+(\w+)\s+extends\s+Service[\s\S]*?\{([\s\S]*?)^\}/gm
    let m
    while ((m = reClass.exec(src))) {
      const [, clsName, body] = m
      const mSuper = body.match(/super\(\s*ctx\s*,\s*'([^']+)'/)
      if (!mSuper) continue
      const svc = mSuper[1]
      const mInject = body.match(/static\s+inject\s*=\s*\[([^\]]*)\]/)
      const inject = mInject ? [...mInject[1].matchAll(/'([^']+)'/g)].map(x => x[1]) : []
      classMap.set(clsName, {
        id: 's-' + svc,
        name: clsName,
        svc,
        term: 'ctx.' + svc,
        inject,
        file: rel,
        what: C.serviceNotes[svc] || `${clsName} 服务`,
        line: 'own',
        health: 'ok',
        anon: false,
      })
    }
  }

  // 按 kernel.ts 的 ctx.plugin(...) 挂载顺序排序
  const reMountClass = /ctx\.plugin\(\s*(\w+)\s*(?:,|\))/g
  let mm
  while ((mm = reMountClass.exec(kernelSrc))) {
    const item = classMap.get(mm[1])
    if (item && !services.some(s => s.id === item.id)) services.push(item)
  }
  for (const item of classMap.values()) {
    if (!services.some(s => s.id === item.id)) services.push(item)
  }

  // B. 扫描所有导出的命名垂直特性插件：export const xxxPlugin = { name: '...', inject: [...], apply... }
  const pluginVarMap = new Map()
  for (const rel of tsFiles) {
    const src = read(rel)
    const reExportPlugin = /export\s+const\s+(\w+Plugin)\s*=\s*\{[\s\S]*?name:\s*'([^']+)'[\s\S]*?inject:\s*\[([^\]]*)\]/g
    let mp
    while ((mp = reExportPlugin.exec(src))) {
      const [, varName, name, injStr] = mp
      const inject = [...injStr.matchAll(/'([^']+)'/g)].map(x => x[1])
      const rpcs = [...new Set([...src.matchAll(/\bm\(\s*'([a-zA-Z0-9_.]+)'/g)].map(x => x[1]))]
      const tools = [...new Set([...src.matchAll(/ctx\.tools\.register\(\s*\{[\s\S]*?name:\s*'([a-zA-Z0-9_.]+)'/g)].map(x => x[1]))]
      const prompts = [...new Set([...src.matchAll(/ctx\.prompt\.section\(\s*\{[\s\S]*?id:\s*'([a-zA-Z0-9_.-]+)'/g)].map(x => x[1]))]
      pluginVarMap.set(varName, {
        id: 'p-' + name,
        name,
        varName,
        svc: '—',
        term: `ctx.plugin(${varName})`,
        inject,
        rpcs,
        tools,
        prompts,
        file: rel,
        what: C.pluginNotes?.[name] || `${name} 垂直特性插件`,
        line: 'own',
        health: 'ok',
        anon: true,
      })
    }
  }

  // C. 扫描 kernel.ts 中的内联插件：ctx.plugin({ name: '...', inject: [...] })
  const reInline = /ctx\.plugin\(\s*\{[\s\S]*?name:\s*'([^']+)'[\s\S]*?inject:\s*\[([^\]]*)\]/g
  let ma
  while ((ma = reInline.exec(kernelSrc))) {
    const [, name, injStr] = ma
    const inject = [...injStr.matchAll(/'([^']+)'/g)].map(x => x[1])
    plugins.push({
      id: 'p-' + name,
      name,
      varName: name,
      svc: '—',
      term: `ctx.plugin({name:'${name}'})`,
      inject,
      rpcs: [],
      tools: [],
      prompts: [],
      file: 'hearth/src/core/kernel.ts',
      what: C.pluginNotes?.[name] || C.serviceNotes?.[name] || `${name} 插件`,
      line: 'own',
      health: 'ok',
      anon: true,
    })
  }

  // 按 kernel.ts 挂载顺序加入命名垂直插件
  const reMountPlugin = /ctx\.plugin\(\s*(\w+Plugin)\s*(?:,|\))/g
  let mvp
  while ((mvp = reMountPlugin.exec(kernelSrc))) {
    const item = pluginVarMap.get(mvp[1])
    if (item && !plugins.some(p => p.id === item.id)) plugins.push(item)
  }
  for (const item of pluginVarMap.values()) {
    if (!plugins.some(p => p.id === item.id)) plugins.push(item)
  }

  return { services, plugins }
}

/* ---------- 3. 扫描全部垂直插件暴露的内核 RPC 接口 ---------- */
function scanApi() {
  const tsFiles = walk('hearth/src')
  const seen = new Set()
  const out = []
  for (const rel of tsFiles) {
    const src = read(rel)
    for (const m of src.matchAll(/\bm\(\s*'([a-zA-Z0-9_.]+)'/g)) {
      if (!seen.has(m[1])) {
        seen.add(m[1])
        out.push(m[1])
      }
    }
  }
  return out
}

/* ---------- 4. 扫描全部垂直插件注册的 Agent 工具 ---------- */
function scanTools() {
  const tsFiles = walk('hearth/src')
  const out = []
  const seen = new Set()
  for (const rel of tsFiles) {
    const src = read(rel)
    const re = /ctx\.tools\.register\(\s*\{([\s\S]*?)\n\s*\}\)/g
    let m
    while ((m = re.exec(src))) {
      const block = m[1]
      const name = block.match(/\bname:\s*'([a-zA-Z0-9_.]+)'/)?.[1]
      const risk = block.match(/\brisk:\s*'(read|propose|write)'/)?.[1]
      if (!name || !risk || seen.has(name)) continue
      seen.add(name)
      const plugin = block.match(/\bplugin:\s*'([^']+)'/)?.[1] || 'core'
      const parallel = risk === 'read' && name !== 'ask_user' && name !== 'todo.update' && !/canParallelize:\s*false/.test(block)
      out.push({
        id: 't-' + name,
        name,
        term: name,
        plugin,
        parallel,
        risk,
        what: C.toolNotes[name] || name,
        line: 'own',
        health: 'ok',
        file: rel,
      })
    }
  }
  return out
}

/* ---------- 5. 扫描写作技能 ---------- */
function scanSkills() {
  const dir = join(ROOT, 'hearth/skills')
  const out = []
  for (const slug of readdirSync(dir).sort()) {
    const mdPath = `hearth/skills/${slug}/SKILL.md`
    if (!exists(mdPath)) continue
    const src = read(mdPath)
    const name = src.match(/^name:\s*(.+)$/m)?.[1]?.trim() || slug
    const what = src.match(/^description:\s*(.+)$/m)?.[1]?.trim() || slug
    out.push({ id: 'k-' + slug, name, term: slug, what, line: 'own', health: 'ok', file: mdPath })
  }
  return out
}

/* ---------- 6. 扫描产品 CSS 的动效与令牌（不含 atlas.css） ---------- */
function classifyTransition(file, sel, val) {
  const s = sel.toLowerCase(), v = val.toLowerCase()
  if (s.includes('col-resizer::after')) return 'm-resize'
  if (s.includes('switch-toggle') || s.includes('trace-caret')) return 'm-toggle'
  if (s.includes('#toast') || s.includes('float-chat') || s.includes('float-head')) return 'm-enter'
  if (s.includes('composer-box') || s.includes('search-box') || s.includes('note-editor-box')) return 'm-focus'
  if (s.includes('chat-bubble') || s.includes('used-badge') || s.includes('capsule-quick-add') || s.includes('empty-logo')) return 'm-scale'
  if (s.includes('capsule-item') || s.includes('corpus-card') || s.includes('.cover') || s.includes('nt-card') || s.includes('tool-item')) return 'm-lift'
  if (/\bopacity\b/.test(v) && !s.includes('#toast') && !s.includes('float-head')) return 'm-reveal'
  return 'm-hover'
}

function extractDurations(val, inkVars) {
  const out = []
  for (const v of val.matchAll(/var\((--[a-z0-9-]+)\)/g)) {
    const resolved = inkVars[v[1]]
    if (resolved && /^(?:0?)\.[0-9]+s$/.test(resolved)) {
      out.push(resolved.replace(/^0\./, '.'))
    }
  }
  for (const d of val.matchAll(/(?:0?)\.[0-9]+s/g)) {
    out.push(d[0].replace(/^0\./, '.'))
  }
  return out
}

function scanCss() {
  // 先解析 theme.css 令牌（含 --dur-fast / --dur-base）与 app.css 的 --sidebar-bg
  const themeSrc = read('web/theme.css')
  const inkBlock = themeSrc.split('[data-theme="night"]')[0] || ''
  const nightBlock = themeSrc.split('[data-theme="night"]')[1] || ''
  const parseVars = txt => {
    const m = {}
    for (const r of txt.matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/g)) m[r[1]] = r[2].trim()
    return m
  }
  const inkVars = parseVars(inkBlock)
  const nightVars = parseVars(nightBlock)
  const appSrc = read('web/app.css')
  const sbInk = appSrc.match(/--sidebar-bg\s*:\s*([^;]+);/)?.[1]?.trim() || '#f3f1ec'
  const sbNight = appSrc.match(/\[data-theme="night"\][\s\S]*?--sidebar-bg\s*:\s*([^;]+);/)?.[1]?.trim() || '#1c1b18'
  inkVars['--sidebar-bg'] = sbInk
  nightVars['--sidebar-bg'] = sbNight

  const cssFiles = walk('web').filter(p => p.endsWith('.css') && p !== 'web/atlas.css')
  const transitions = []
  const keyframes = []
  const durMap = new Map()
  const fsMap = new Map()
  const radMap = new Map()
  const hexMap = new Map()
  let rgbaCount = 0
  let varUses = 0
  const reducedFiles = []

  for (const rel of cssFiles) {
    const file = rel.replace(/^web\//, '')
    const src = read(rel)
    const lines = src.split('\n')
    varUses += (src.match(/var\(--[a-z0-9-]+/g) || []).length
    if (src.includes('prefers-reduced-motion')) reducedFiles.push(file)

    let curSel = ''
    lines.forEach((line, idx) => {
      const ln = idx + 1
      if (line.includes('{') && !line.trim().startsWith('@')) {
        curSel = line.split('{')[0].trim().slice(0, 64)
      }
      const mKf = line.match(/@keyframes\s+([a-zA-Z0-9_-]+)/)
      if (mKf) keyframes.push({ name: mKf[1], file, line: ln })

      const mTr = line.match(/transition\s*:\s*([^;}]+)/)
      if (mTr && !/\bnone\b/.test(mTr[1]) && !/0\.01ms/.test(mTr[1])) {
        const val = mTr[1].trim()
        const sel = line.includes('{') ? line.split('{')[0].trim().slice(0, 64) : curSel
        const durs = extractDurations(val, inkVars)
        transitions.push({ file, line: ln, sel, val, durs, fam: classifyTransition(file, sel, val) })
        for (const norm of durs) {
          durMap.set(norm, (durMap.get(norm) || 0) + 1)
        }
      }

      for (const mFs of line.matchAll(/font-size\s*:\s*([0-9.]+px)/g)) {
        fsMap.set(mFs[1], (fsMap.get(mFs[1]) || 0) + 1)
      }
      for (const mRd of line.matchAll(/border-radius\s*:\s*([0-9.]+px)/g)) {
        radMap.set(mRd[1], (radMap.get(mRd[1]) || 0) + 1)
      }
      if (rel !== 'web/theme.css') {
        for (const mHex of line.matchAll(/#[0-9a-fA-F]{3,8}\b/g)) {
          const h = mHex[0].toLowerCase()
          hexMap.set(h, (hexMap.get(h) || 0) + 1)
        }
        rgbaCount += (line.match(/rgba?\([^)]*\)/g) || []).length
      }
    })
  }

  const colors = Object.entries(C.colorLabels)
    .filter(([v]) => inkVars[v])
    .map(([v, label]) => [v, label, inkVars[v], nightVars[v] || inkVars[v]])

  const sortDesc = m => [...m.entries()].sort((a, b) => b[1] - a[1])
  const sortDur = m => [...m.entries()].sort((a, b) => parseFloat(a[0]) - parseFloat(b[0]))
  const hexNotes = {
    '#f3f1ec': 'app.css 浅色 --sidebar-bg 侧边栏底色定义',
    '#1c1b18': 'app.css 深色 --sidebar-bg 侧边栏底色定义',
    '#ffffff': 'app.css 浅色 --sidebar-active 选中底色定义',
    '#272521': 'app.css 深色 --sidebar-active 选中底色定义',
    '#0008': 'app.css 深色 --shadow-pop 投影令牌覆写',
    '#231e193d': '模态框半透明遮罩 backdrop',
    '#231c1210': '文章封面纸张微投影',
  }
  const hexExamples = sortDesc(hexMap).slice(0, 5).map(([v, n]) => [v, n, hexNotes[v] || '局部装饰色值'])
  const hexTotal = [...hexMap.values()].reduce((a, b) => a + b, 0)

  const motions = C.motionFamilies.map(fam => {
    if (fam.mk === 'keyframes') {
      const hits = keyframes.filter(k => k.name === fam.kfName)
      const members = hits.length
        ? hits.map(h => `${h.file}:${h.line}  @keyframes ${h.name}`)
        : [`@keyframes ${fam.kfName}`]
      return { ...fam, members }
    }
    if (fam.mk === 'script' || fam.mk === 'missing') {
      return { ...fam, members: fam.staticMembers || [] }
    }
    const hits = transitions.filter(t => t.fam === fam.id)
    const durs = [...new Set(hits.flatMap(h => h.durs))].sort((a, b) => parseFloat(a) - parseFloat(b))
    const dur = durs.length > 1 ? `${durs[0]}–${durs[durs.length - 1]}` : (durs[0] || '.14s')
    const members = hits.map(h => `${h.file}:${h.line}  ${h.sel}  (${h.val})`)
    return { ...fam, dur, members }
  })

  const totalDurProps = [...durMap.values()].reduce((a, b) => a + b, 0)
  const hasGlobalReduced = reducedFiles.includes('app.css')
  const motionStats = {
    transitions: transitions.length,
    keyframes: keyframes.length,
    scripts: motions.filter(m => m.mk === 'script').length,
    missing: motions.filter(m => m.mk === 'missing').length,
    totalDurProps,
    durations: sortDur(durMap),
    curves: [
      { name: 'ease（默认过渡缓动）', v: [.25, .1, .25, 1], uses: '悬停变色、聚焦描边、开关状态切换' },
      { name: '--ease-settle 落定缓动', v: [.2, .77, .22, 1], uses: '卡片悬停抬起、语料详情浮层弹出', near: ['easeOutQuart', [.25, 1, .5, 1]] },
      { name: 'ease-in-out', v: [.42, 0, .58, 1], uses: '工作轨迹呼吸闪烁、浏览器加载扫光' },
    ],
    reducedOk: hasGlobalReduced,
    reduced: hasGlobalReduced
      ? `全站已在 ${reducedFiles.join('、')} 全局支持 prefers-reduced-motion（系统减少动态效果），开启后自动抑制过渡与循环动画。`
      : reducedFiles.length
        ? `只有 ${reducedFiles.join('、')} 处理了 prefers-reduced-motion，其他区域的动画在系统要求减少动态时仍会播放。`
        : '尚未处理 prefers-reduced-motion（系统减少动态效果）。',
  }

  const tokens = {
    colors,
    fontSizes: sortDesc(fsMap).slice(0, 14),
    radii: sortDesc(radMap).slice(0, 12),
    shadows: C.tokenShadows,
    hard: { hex: hexTotal, rgba: rgbaCount, varUses, examples: hexExamples },
  }

  return { motions, motionStats, tokens }
}

/* ---------- 7. 扫描前端 UI 插件注册表（web/plugins/*.jsx） ---------- */
function scanUiPlugins() {
  const pluginFiles = walk('web/plugins').filter(p => p.endsWith('.jsx'))
  const out = []
  for (const rel of pluginFiles) {
    const src = read(rel)
    const mCall = src.match(/registerUIPlugin\(\s*\{([\s\S]*?)\n\}\)/)
    if (!mCall) continue
    const body = mCall[1]
    const id = body.match(/\bid:\s*'([^']+)'/)?.[1]
    if (!id) continue
    const name = body.match(/\bname:\s*'([^']+)'/)?.[1] || id
    const description = body.match(/\bdescription:\s*'([^']+)'/)?.[1] || name
    const slotsRaw = body.match(/\bslots:\s*\[([^\]]*)\]/)?.[1] || ''
    const slots = [...slotsRaw.matchAll(/'([^']+)'/g)].map(x => x[1])
    const kpRaw = body.match(/\bkernelPlugins:\s*\[([^\]]*)\]/)?.[1] || ''
    const kernelPlugins = [...kpRaw.matchAll(/'([^']+)'/g)].map(x => x[1])
    out.push({
      id,
      name,
      term: id,
      slots,
      kernelPlugins,
      file: rel,
      what: description,
      line: 'own',
      health: 'ok',
    })
  }
  return out
}

/* ---------- 8. 动态架构健康与热点扫描（不再写死过期文本） ---------- */
function scanHotspots({ files, uncoveredApi, motionStats, motions, uiPlugins }) {
  const issues = []

  // 1. 巨石业务文件检测（排除图鉴视图与主样式表）
  const EXEMPT_BIG = new Set(['web/app.css', 'web/atlas.css', 'web/AtlasView.jsx', 'electron/main.mjs'])
  for (const f of files) {
    if (f.loc >= 1000 && !EXEMPT_BIG.has(f.path)) {
      const owner = f.owners[0] || ('file:' + f.path)
      issues.push([owner, `${f.path} 体积达到 ${f.loc} 行（超过 1000 行阈值），建议继续按职责拆分模块`])
    }
  }

  // 2. 未归属源文件检测
  const unowned = files.filter(f => !f.owners.length)
  if (unowned.length) {
    issues.push(['sh-build', `有 ${unowned.length} 个新源文件尚未在系统图鉴登记归属：${unowned.map(f => f.path).join('、')}`])
  }

  // 3. 未归属内核 RPC 接口检测
  if (uncoveredApi.length) {
    issues.push(['p-plugin-core-runtime', `有 ${uncoveredApi.length} 个内核 RPC 接口尚未映射到具体功能：${uncoveredApi.join('、')}`])
  }

  // 4. 侧边栏视口硬锁 & 错拼 CSS 变量回归检测
  const appShellSrc = exists('web/AppShell.jsx') ? read('web/AppShell.jsx') : ''
  if (/vw\s*<\s*1460\s*&&\s*sidebarOpen/.test(appShellSrc)) {
    issues.push(['r-sidebar', 'AppShell.jsx 存在窗口宽度低于 1460px 时强制关闭侧边栏的硬编码锁死逻辑'])
  }
  if (/setProperty\(\s*'--side-w'/.test(appShellSrc)) {
    issues.push(['md-layout-engine', 'AppShell.jsx 错拼了 CSS 变量 --side-w（应为 --sidebar-w），会导致拖线与四栏缩让闪屏'])
  }

  // 5. 工作台底座与 UI 插件完整性检测
  if (!exists('web/workbench/layout-engine.js') || !exists('web/workbench/registry.js')) {
    issues.push(['md-workbench-registry', '缺少 Workbench 底座模块（registry.js 或 layout-engine.js）'])
  }
  if ((uiPlugins?.length || 0) < 6) {
    issues.push(['md-workbench-registry', `前端界面插件仅扫描到 ${uiPlugins?.length || 0} 个（预期 >= 6）`])
  }

  // 6. 语料领域分裂回归检测
  if (exists('hearth/src/domain/fuel.ts') || read('web/library.css').includes('.sj-library')) {
    issues.push(['r-library', '语料领域仍存在 fuel.ts 或 .sj-library 多套遗留命名分裂'])
  }

  // 7. 分段切换控件重复实现检测
  if (read('web/gallery.css').includes('.gView') || read('web/library.css').includes('.lib-views')) {
    issues.push(['c-seg', '分段切换控件仍存在 .gView 或 .lib-views 重复样式实现'])
  }

  // 8. 过渡时长碎片化检测（超过 3 档取值告警）
  if (motionStats.durations.length > 3) {
    issues.push(['m-lift', `全站 CSS 过渡使用了 ${motionStats.durations.length} 种细碎时长（${motionStats.durations.map(d => d[0]).join(' / ')}），建议收敛至 --dur-fast 与 --dur-base`])
  }

  // 9. 弹出菜单键盘无障碍检测
  const uiSrc = exists('web/ui.js') ? read('web/ui.js') : ''
  if (!uiSrc.includes('ArrowDown') || !uiSrc.includes("'menu'")) {
    issues.push(['c-menu', '全局弹出菜单 #menu 缺少 WAI-ARIA role="menu" 或上下方向键焦点导航'])
  }

  // 10. 缺失关键布局动效检测
  for (const m of motions) {
    if (m.mk === 'missing') {
      issues.push([m.id, `${m.name}：${m.plain}`])
    }
  }

  // 11. 分栏 JS / CSS min-width 一致性守护
  const layoutSrc = exists('web/workbench/layout-engine.js') ? read('web/workbench/layout-engine.js') : ''
  const appCssSrc = exists('web/app.css') ? read('web/app.css') : ''
  const minChatJs = Number(layoutSrc.match(/MIN_CHAT\s*=\s*(\d+)/)?.[1] || 0)
  const minChatCss = Number(appCssSrc.match(/#centerHost\s*\{[^}]*min-width:\s*(\d+)px/)?.[1] || 0)
  const minStudioJs = Number(layoutSrc.match(/MIN_STUDIO\s*=\s*(\d+)/)?.[1] || 0)
  const minRightCss = Number(appCssSrc.match(/#rightArea\s*\{[^}]*min-width:\s*(\d+)px/)?.[1] || 0)
  const minCorpusJs = Number(layoutSrc.match(/MIN_CORPUS\s*=\s*(\d+)/)?.[1] || 0)
  const minCorpusCss = Number(appCssSrc.match(/#library\s*\{[^}]*min-width:\s*(\d+)px/)?.[1] || 0)
  if (minChatJs !== minChatCss || minStudioJs !== minRightCss || minCorpusJs !== minCorpusCss) {
    issues.push(['md-layout-engine', `分栏 JS 与 CSS min-width 不一致：chat ${minChatJs}/${minChatCss}，right ${minStudioJs}/${minRightCss}，corpus ${minCorpusJs}/${minCorpusCss}`])
  }

  // 12. 系统图鉴卡片换行防溢出检测
  const atlasCssSrc = exists('web/atlas.css') ? read('web/atlas.css') : ''
  if (!/\.at-mc\s*\{[^}]*white-space:\s*normal/.test(atlasCssSrc)) {
    issues.push(['r-atlas', 'atlas.css 中的 .at-mc 缺少 white-space: normal，会继承全局 button nowrap 导致卡片文字横向穿模'])
  }

  // 13. MCP 外部工具审批绕过检测
  const mcpSrc = exists('hearth/src/plugins/subagent-mcp.ts') ? read('hearth/src/plugins/subagent-mcp.ts') : ''
  if (/requiresApproval\s*:\s*\(\)\s*=>\s*false/.test(mcpSrc)) {
    issues.push(['p-plugin-subagent-mcp', 'subagent-mcp.ts 中存在 requiresApproval: () => false，会导致写入类 MCP 工具绕过建议模式审批'])
  }

  // 14. 前端 UI 硬编码 DeepSeek 128K 回归检测
  const chatWidgetsSrc = exists('web/ChatWidgets.jsx') ? read('web/ChatWidgets.jsx') : ''
  const settingsSrc = exists('web/SettingsModal.jsx') ? read('web/SettingsModal.jsx') : ''
  if (/DeepSeek（本机网关 · 128K）/.test(chatWidgetsSrc) || /'deepseek\/deepseek-flash'[\s\S]{0,60}'128K'/.test(settingsSrc)) {
    issues.push(['mc-magpie', '前端组件中存在硬编码的 DeepSeek V4 128K 标签，应统一从 Hearth MODEL_CATALOG 动态读取'])
  }

  return issues
}

/* ---------- 9. 汇总构建 ---------- */
export function buildAtlas() {
  const rootPkg = readJson('package.json')
  const hearthPkg = readJson('hearth/package.json')
  const files = scanFiles()
  const fileLoc = Object.fromEntries(files.map(f => [f.path, f.loc]))
  const uiPlugins = scanUiPlugins()
  const { services, plugins } = scanServicesAndPlugins()
  const API = scanApi()
  const tools = scanTools()
  const skills = scanSkills()
  const { motions, motionStats, tokens } = scanCss()

  const comps = C.comps.map(c => ({
    ...c,
    ver: c.pkg ? `${c.pkg} ${readPkgVersion(c.pkg)}` : c.ver,
  }))

  const mods = C.mods.map(m => ({
    ...m,
    loc: fileLoc[m.file] || 0,
    files: [[m.file, `${fileLoc[m.file] || 0} 行`], ...(m.extraFiles || []).map(ef => [ef, `${fileLoc[ef] || 0} 行`])],
    ver: m.pkg ? `${m.pkg} ${readPkgVersion(m.pkg)}` : m.ver,
  }))

  const shells = C.shells.map(sh => {
    let shFiles = sh.files || []
    let loc = 0
    if (sh.dir) {
      const matched = files.filter(f => f.path.startsWith(sh.dir))
      shFiles = matched.map(f => [f.path, `${f.loc} 行`])
      loc = matched.reduce((n, f) => n + f.loc, 0)
    } else if (sh.dirs) {
      const matched = files.filter(f => sh.dirs.some(d => f.path.startsWith(d)))
      shFiles = matched.map(f => [f.path, `${f.loc} 行`])
      loc = matched.reduce((n, f) => n + f.loc, 0)
    } else {
      shFiles = shFiles.map(([p, note]) => [p, fileLoc[p] ? `${fileLoc[p]} 行` : note])
      loc = shFiles.reduce((n, [p]) => n + (fileLoc[p] || 0), 0)
    }
    const ver = sh.pkg ? `${sh.pkg} ${readPkgVersion(sh.pkg)}` : sh.id === 'sh-electron' ? `Electron ${readPkgVersion('electron-runtime')}` : sh.ver
    return { ...sh, loc, files: shFiles, ver }
  })

  const upstream = C.upstreamMeta.map(u => ({
    ...u,
    ver: u.pkg ? readPkgVersion(u.pkg) : u.ver,
  }))

  const tokenEntries = [
    {
      id: 'tk-sheets',
      name: '全局设计令牌与样式表',
      term: 'web/theme.css + app.css',
      line: 'own',
      health: 'ok',
      what: '颜色、阴影、过渡时长（--dur-fast / --dur-base）、卡片抬起位移（--lift-y）与落定曲线集中定义在 theme.css；app.css 承载四栏自适应工作台与全局 reduced-motion 无障碍保护。',
      files: [['web/theme.css', `${fileLoc['web/theme.css'] || 0} 行`], ['web/app.css', `${fileLoc['web/app.css'] || 0} 行`]],
      tip: `全站样式共引用 CSS 变量 ${tokens.hard.varUses} 次；其余局部色值包括 ${tokens.hard.hex} 处十六进制与 ${tokens.hard.rgba} 处半透明 rgba 阴影/叠层。`,
    },
  ]

  const regions = C.regions.map(r => ({
    ...r,
    files: (r.files || []).map(([p, note]) => [p, fileLoc[p] ? `${fileLoc[p]} 行 · ${note}` : note]),
  }))

  const apiCovered = new Set(C.features.flatMap(f => f.api))
  const uncoveredApi = API.filter(a => !apiCovered.has(a))
  const hotspots = scanHotspots({ files, uncoveredApi, motionStats, motions, uiPlugins })

  const now = new Date()
  const generatedAt = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')} ${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`

  const atlas = {
    meta: {
      appVersion: rootPkg.version,
      hearthVersion: hearthPkg.version,
      generatedAt,
      fileCount: files.length,
      totalLoc: files.reduce((n, f) => n + f.loc, 0),
    },
    LINE: C.LINE,
    HEALTH: C.HEALTH,
    LAYERS: C.LAYERS,
    CATS: C.CATS,
    regions,
    mapStates: C.mapStates,
    comps,
    motions,
    motionStats,
    tokens,
    tokenEntries,
    STAGES: C.STAGES,
    features: C.features,
    API,
    mods,
    uiPlugins,
    plugins,
    services,
    tools,
    skills,
    models: C.models,
    shells,
    upstream,
    refs: C.refs,
    files,
    hotspots,
    verifiedInvariants: C.verifiedInvariants || [],
  }

  const outPath = join(ROOT, 'web/atlas-data.js')
  const banner = '// AUTO-GENERATED by scripts/build-atlas.mjs — do not edit directly.\n'
  writeFileSync(outPath, `${banner}export const ATLAS = ${JSON.stringify(atlas)}\n`, 'utf8')

  const unowned = files.filter(f => !f.owners.length).map(f => f.path)
  console.log(
    `Built System Atlas -> web/atlas-data.js (${files.length} files, ${atlas.meta.totalLoc} LOC, ${API.length} APIs, ${uiPlugins.length} uiPlugins, ${services.length} services, ${plugins.length} plugins, ${tools.length} tools, ${motionStats.transitions} transitions, ${hotspots.length} hotspots)`
  )
  if (unowned.length) console.warn('  [atlas] unowned files:', unowned.join(', '))
  if (uncoveredApi.length) console.warn('  [atlas] uncovered APIs:', uncoveredApi.join(', '))
  return atlas
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  buildAtlas()
}
