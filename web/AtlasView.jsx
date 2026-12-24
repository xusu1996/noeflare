import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react'
import { PanelLeft, Search } from 'lucide-react'
import { ATLAS as A } from './atlas-data.js'
import { BrandMark } from './BrandMark.jsx'
import { desk as d } from './main.js'
import { noe } from './hearth.js'
import { toast } from './ui.js'
import { createSplashCanvasLoop, getSplashPrefs, resolveSplashDark } from './splash-themes.js'
import * as MotionMod from './vendor/motion.js'

const M = MotionMod?.animate
  ? MotionMod
  : (typeof window !== 'undefined' ? window.Motion : null)

/* =========================================================================
   构建统一条目字典与覆盖率校验（启动时计算一次）
   ========================================================================= */
const KIND = {
  ...Object.fromEntries(Object.entries(A.CATS).map(([k, v]) => [k, v.name])),
  file: '文件',
}
const ALL = {}
const put = (kind, arr) => arr.forEach(e => { ALL[e.id] = { kind, line: 'own', health: 'ok', ...e } })
put('region', A.regions)
put('comp', A.comps)
put('motion', A.motions)
put('token', A.tokenEntries)
put('feature', A.features)
put('mod', A.mods)
put('uiplugin', A.uiPlugins || [])
put('plugin', A.plugins || [])
put('svc', A.services)
put('tool', A.tools)
put('skill', A.skills)
put('model', A.models)
put('shell', A.shells)

const filesOf = {}
A.files.forEach(f => {
  const id = 'file:' + f.path
  f.id = id
  f.owners.forEach(o => (filesOf[o] = filesOf[o] || []).push(f))
  const first = ALL[f.owners[0]]
  ALL[id] = {
    kind: 'file',
    id,
    name: f.path.split('/').pop(),
    term: f.path,
    loc: f.loc,
    owners: f.owners,
    line: first?.line === 'adapt' ? 'adapt' : 'own',
    health: f.loc >= 1000 ? 'mess' : 'ok',
    what: f.owners.length
      ? `${f.loc} 行。归属：${f.owners.map(o => ALL[o]?.name || o).join('、')}。`
      : `${f.loc} 行。尚未归属到任何条目（可在 atlas/curated.mjs 的 fileOwners 中登记）。`,
  }
})

const svcByName = Object.fromEntries(A.services.filter(s => !s.anon).map(s => [s.svc, s]))
const TAB_OF = kind => (kind === 'file' ? 'files' : (A.CATS[kind]?.tab || 'overview'))

const apiCovered = new Set(A.features.flatMap(f => f.api))
const uncoveredApis = A.API.filter(a => !apiCovered.has(a))
const unownedFiles = A.files.filter(f => !f.owners.length || !f.owners.every(o => ALL[o]))
const transitionMembers = A.motions.filter(m => !m.mk).reduce((n, m) => n + (m.members?.length || 0), 0)
const keyframeMembers = A.motions.filter(m => m.mk === 'keyframes').reduce((n, m) => n + (m.members?.length || 0), 0)

const TABS = [
  ['overview', '总览'], '|',
  ['map', '界面地图', A.regions.length],
  ['comp', '组件', A.comps.length],
  ['motion', '动效', A.motions.length],
  ['token', '设计令牌'], '|',
  ['feature', '功能', A.features.length], '|',
  ['runtime', '运行层', A.mods.length + (A.uiPlugins?.length || 0) + (A.plugins?.length || 0) + A.services.length + A.tools.length + A.skills.length + A.models.length + A.shells.length], '|',
  ['source', '来源', A.upstream.length],
  ['files', '文件', A.files.length],
]

/* =========================================================================
   标本 iframe 用的轻量 SVG 图标路径（Lucide）
   ========================================================================= */
const I = {
  sparkles: '<path d="M11.017 2.814a1 1 0 0 1 1.966 0l1.051 5.558a2 2 0 0 0 1.594 1.594l5.558 1.051a1 1 0 0 1 0 1.966l-5.558 1.051a2 2 0 0 0-1.594 1.594l-1.051 5.558a1 1 0 0 1-1.966 0l-1.051-5.558a2 2 0 0 0-1.594-1.594l-5.558-1.051a1 1 0 0 1 0-1.966l5.558-1.051a2 2 0 0 0 1.594-1.594z"/><path d="M20 2v4"/><path d="M22 4h-4"/><circle cx="4" cy="20" r="2"/>',
  chev: '<path d="m6 9 6 6 6-6"/>',
  brain: '<path d="M12 18V5"/><path d="M15 13a4.17 4.17 0 0 1-3-4 4.17 4.17 0 0 1-3 4"/><path d="M17.598 6.5A3 3 0 1 0 12 5a3 3 0 1 0-5.598 1.5"/><path d="M18 18a4 4 0 0 0 2-7.464"/><path d="M19.967 17.483A4 4 0 1 1 12 18a4 4 0 1 1-7.967-.517"/><path d="M6 18a4 4 0 0 1-2-7.464"/>',
  shield: '<path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"/>',
  layers: '<path d="M12.83 2.18a2 2 0 0 0-1.66 0L2.6 6.08a1 1 0 0 0 0 1.83l8.58 3.91a2 2 0 0 0 1.66 0l8.58-3.9a1 1 0 0 0 0-1.83z"/><path d="M2 12a1 1 0 0 0 .58.91l8.6 3.91a2 2 0 0 0 1.65 0l8.58-3.9A1 1 0 0 0 22 12"/><path d="M2 17a1 1 0 0 0 .58.91l8.6 3.91a2 2 0 0 0 1.65 0l8.58-3.9A1 1 0 0 0 22 17"/>',
  up: '<path d="m5 12 7-7 7 7"/><path d="M12 19V5"/>',
  plus: '<path d="M5 12h14"/><path d="M12 5v14"/>',
  check: '<path d="M20 6 9 17l-5-5"/>',
  folder: '<path d="m6 14 1.5-2.9A2 2 0 0 1 9.24 10H20a2 2 0 0 1 1.94 2.5l-1.54 6a2 2 0 0 1-1.95 1.5H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h3.9a2 2 0 0 1 1.69.9l.81 1.2a2 2 0 0 0 1.67.9H18a2 2 0 0 1 2 2v2"/>',
  flame: '<path d="M12 3q1 4 4 6.5t3 5.5a1 1 0 0 1-14 0 5 5 0 0 1 1-3 1 1 0 0 0 5 0c0-2-1.5-3-1.5-5q0-2 2.5-4"/>',
  pen: '<path d="M13 21h8"/><path d="M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z"/>',
  grid: '<rect width="7" height="7" x="3" y="3" rx="1"/><rect width="7" height="7" x="14" y="3" rx="1"/><rect width="7" height="7" x="14" y="14" rx="1"/><rect width="7" height="7" x="3" y="14" rx="1"/>',
  book: '<path d="M12 7v14"/><path d="M3 18a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h5a4 4 0 0 1 4 4 4 4 0 0 1 4-4h5a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1h-6a3 3 0 0 0-3 3 3 3 0 0 0-3-3z"/>',
  copy: '<rect width="14" height="14" x="8" y="8" rx="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/>',
  dots: '<circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/><circle cx="5" cy="12" r="1"/>',
  globe: '<circle cx="12" cy="12" r="10"/><path d="M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20"/><path d="M2 12h20"/>',
  x: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
  search: '<path d="m21 21-4.34-4.34"/><circle cx="11" cy="11" r="8"/>',
  panel: '<rect width="18" height="18" x="3" y="3" rx="2"/><path d="M9 3v18"/>',
  file: '<path d="M6 22a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8a2.4 2.4 0 0 1 1.704.706l3.588 3.588A2.4 2.4 0 0 1 20 8v12a2 2 0 0 1-2 2z"/><path d="M14 2v5a1 1 0 0 0 1 1h5"/>',
  minus: '<path d="M5 12h14"/>',
  msg: '<path d="M2.992 16.342a2 2 0 0 1 .094 1.167l-1.065 3.29a1 1 0 0 0 1.236 1.168l3.413-.998a2 2 0 0 1 1.099.092 10 10 0 1 0-4.777-4.719"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.604.852.997 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/>',
  quote: '<path d="M16 3a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2 1 1 0 0 1 1 1v1a2 2 0 0 1-2 2 1 1 0 0 0-1 1v2a1 1 0 0 0 1 1 6 6 0 0 0 6-6V5a2 2 0 0 0-2-2z"/><path d="M5 3a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2 1 1 0 0 1 1 1v1a2 2 0 0 1-2 2 1 1 0 0 0-1 1v2a1 1 0 0 0 1 1 6 6 0 0 0 6-6V5a2 2 0 0 0-2-2z"/>',
  clip: '<path d="m16 6-8.414 8.586a2 2 0 0 0 2.829 2.829l8.414-8.586a4 4 0 1 0-5.657-5.657l-8.379 8.551a6 6 0 1 0 8.485 8.485l8.379-8.551"/>',
}
const svg = (n, s = 15, cls = '') =>
  `<svg class="ico ${cls}" width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">${I[n] || ''}</svg>`

const CP = (inner, w = 300) => `<div class="nf-corpus-pane" style="position:relative;overflow:visible;background:none;width:${w}px;flex:none">${inner}</div>`
const capsuleHtml = (text, src = '网页 · 少数派', type = 'web', used = true) =>
  `<article class="capsule-item" style="max-width:280px"><div class="capsule-top-row"><p class="capsule-text">${text}</p><button class="capsule-quick-add" title="追加到正文末尾">+</button></div><div class="capsule-origin-row"><span class="origin-link"><span class="source-dot" data-type="${type}"></span><span class="origin-link-label">${src}</span></span>${used ? '<button class="used-badge">已用</button>' : ''}</div></article>`
const corpusCardHtml = (w = 300) =>
  `<div class="nf-corpus-card" style="width:${w}px"><div class="nf-cc-body"><p class="nf-cc-text">真正稀缺的不是信息，而是对信息的判断。</p><div class="nf-cc-note">✎ 可以做开头</div></div><div class="nf-cc-foot"><div class="nf-cc-meta"><span class="nf-cc-dot" data-type="ai"></span><span class="nf-cc-src">AI 对话</span><span class="nf-cc-tag">#AI 稀缺</span><span class="nf-cc-cited">被 2 篇引用</span></div><div class="nf-cc-actions"><button title="问 Noe">${svg('msg', 14)}</button><button title="复制">${svg('copy', 14)}</button><button title="更多">${svg('dots', 14)}</button></div></div></div>`
const composerHtml = (w = 540) =>
  `<div class="nf-composer-wrap" style="width:${w}px"><div class="nf-composer-box"><textarea rows="2" placeholder="和 Noe 聊聊你的选题…"></textarea><div class="nf-composer-bar"><button class="noe-btn" title="附加">${svg('plus', 16)}</button><button class="nf-ws-chip">${svg('folder', 13)}<span>日常散稿</span>${svg('chev', 11)}</button><span style="flex:1"></span><button class="nf-model-pill">${svg('sparkles', 13)}<span class="nf-model-full">Gemini 4 Neon</span><span class="nf-model-short">Neon</span><em class="nf-ctx-badge">1M</em>${svg('chev', 12)}</button><button class="nf-effort-pill">${svg('brain', 13)}<span>中</span></button><button class="nf-policy-pill">${svg('shield', 13)}<span>建议模式</span>${svg('chev', 11)}</button><button class="noe-btn noe-send" title="发送">${svg('up', 16)}</button></div></div></div>`
const traceHtml = (live, open) =>
  `<div class="nf-trace${live ? ' live' : ''}" style="width:320px"><button class="nf-trace-head" aria-expanded="${open}">${svg('layers', 13, 'nf-trace-ico')}<span>${live ? '正在并行检索语料…' : '已完成 · 4 步 · 并行只读'}</span>${svg('chev', 13, 'nf-trace-caret' + (open ? ' open' : ''))}</button>${open ? `<div class="nf-trace-body"><div class="nf-trace-item"><span class="nf-trace-dot"></span><span class="nf-trace-sum">corpus.search「稀缺」→ 6 条</span></div><div class="nf-trace-item"><span class="nf-trace-dot"></span><span class="nf-trace-sum">work.read《AI 时代的稀缺》</span></div><div class="nf-trace-item"><span class="nf-trace-dot"></span><span class="nf-trace-sum">work.propose → 1 张词级差异提案卡</span></div></div>` : ''}</div>`
const toggleTraceScript = `document.querySelectorAll('.nf-trace-head').forEach(h=>h.onclick=()=>{const c=h.querySelector('.nf-trace-caret');c.classList.toggle('open');const b=h.parentNode.querySelector('.nf-trace-body');if(b)b.hidden=!b.hidden})`

const SPEC = {
  'c-nav': { h: 155, html: `<div style="width:236px;background:var(--sidebar-bg);padding:8px;border-radius:12px;display:flex;flex-direction:column;gap:2px"><button class="nf-nav-item">${svg('pen', 16)}<span>新对话</span><small>⌘N</small></button><button class="nf-nav-item active">${svg('grid', 16)}<span>文章库</span><span class="nf-nav-count">24</span></button><button class="nf-nav-item">${svg('book', 16)}<span>语料库</span><span class="nf-nav-count">318</span></button></div>` },
  'c-tab': { h: 96, html: `<div style="display:flex;gap:4px;background:var(--sidebar-bg);padding:7px 8px;border-radius:10px;width:440px;height:44px;align-items:center"><div class="nf-tab active"><button class="nf-tab-main">${svg('msg', 13)}<span class="nf-tab-label">选题讨论</span></button><button class="nf-tab-x">${svg('x', 12)}</button></div><div class="nf-tab"><button class="nf-tab-main">${svg('file', 13)}<span class="nf-tab-label">AI 时代的稀缺</span></button><button class="nf-tab-x">${svg('x', 12)}</button></div><div class="nf-tab"><button class="nf-tab-main">${svg('globe', 13)}<span class="nf-tab-label">少数派</span></button><button class="nf-tab-x">${svg('x', 12)}</button></div></div>` },
  'c-seg': { h: 120, html: `<div class="colx"><div class="nf-seg" role="group"><button aria-pressed="true">跟随系统</button><button aria-pressed="false">浅色</button><button aria-pressed="false">深色</button></div><div class="lab">SegmentedControl · 设置</div></div><div class="colx"><div class="nf-seg is-icon" role="group"><button aria-pressed="true">${svg('grid', 15)}</button><button aria-pressed="false">${svg('file', 15)}</button></div><div class="lab">.nf-seg.is-icon · 文章库</div></div><div class="colx"><div class="nf-seg" role="group"><button aria-pressed="true">温润胶囊</button><button aria-pressed="false">极简清单</button></div><div class="lab">SegmentedControl · 语料侧栏</div></div>`, script: `document.querySelectorAll('button[aria-pressed]').forEach(b=>b.onclick=()=>{b.parentNode.querySelectorAll('button').forEach(x=>x.setAttribute('aria-pressed',x===b))})` },
  'c-iconbtn': { h: 90, html: `<button class="nf-icon-btn" title="收起侧边栏">${svg('panel', 16)}</button><button class="nf-icon-btn" title="更多操作">${svg('dots', 16)}</button><button class="nf-icon-btn on" title="搜索中">${svg('search', 16)}</button>` },
  'c-composer': { wide: true, h: 170, html: composerHtml() },
  'c-pills': { h: 96, html: `<button class="nf-ws-chip">${svg('folder', 13)}<span>日常散稿</span>${svg('chev', 11)}</button><button class="nf-model-pill">${svg('sparkles', 13)}<span>Gemini 4 Neon</span><em class="nf-ctx-badge">1M</em>${svg('chev', 12)}</button><button class="nf-effort-pill">${svg('brain', 13)}<span>中</span></button><button class="nf-policy-pill">${svg('shield', 13)}<span>建议模式</span>${svg('chev', 11)}</button>` },
  'c-switch': { h: 90, html: `<button class="nf-switch-toggle" role="switch" aria-checked="true"></button><button class="nf-switch-toggle" role="switch" aria-checked="false"></button><span class="hint">点击切换（品牌色 --point）</span>`, script: `document.querySelectorAll('[role=switch]').forEach(b=>b.onclick=()=>b.setAttribute('aria-checked',b.getAttribute('aria-checked')!=='true'))` },
  'c-search': { h: 90, html: CP(`<label class="search-box" style="width:320px">${svg('search', 13)}<input placeholder="搜索语料、备注或原会话…"></label>`, 320) + '<span class="hint">点进去试试</span>' },
  'c-menu': { h: 290, html: `<div id="menu" role="menu" style="position:static"><div class="group">协作权限（支持 ↑↓ 键盘导航）</div><button role="menuitem" class="hot"><span>建议模式</span><small>✓</small></button><button role="menuitem"><span>协作模式</span><small>可新建草稿</small></button><button role="menuitem"><span>自主模式</span><small>直接执行</small></button><hr><button role="menuitem"><span>能力与权限设置…</span></button><button role="menuitem" class="danger"><span>彻底删除</span></button></div>` },
  'c-dialog': { h: 230, html: `<dialog id="dialog" open style="position:static;margin:0"><h2>重命名对话</h2><input value="AI 时代的稀缺"><div class="actions"><button class="soft">取消</button><button class="primary">确定</button></div></dialog>` },
  'c-toast': { h: 110, html: `<div id="toast" class="show">已采纳到《AI 时代的稀缺》</div><button class="rp" id="again">再弹一次</button>`, script: `const t=document.getElementById('toast');let k;document.getElementById('again').onclick=()=>{t.classList.remove('show');clearTimeout(k);setTimeout(()=>{t.classList.add('show');k=setTimeout(()=>t.classList.remove('show'),2600)},220)}` },
  'c-trace': { h: 200, html: `<div style="display:flex;flex-direction:column;gap:4px">${traceHtml(true, false)}${traceHtml(false, true)}</div><span class="hint">点胶囊展开 / 收起</span>`, script: toggleTraceScript },
  'c-loading': { h: 90, html: `<div style="position:relative;width:360px;height:46px;background:var(--panel);border:1px solid var(--line);border-radius:9px;overflow:hidden;display:flex;align-items:center;padding:0 12px;font:12px -apple-system;color:var(--faint)"><div class="nf-browser-loading"></div>https://sspai.com/post/…</div>` },
  'c-proposal': { wide: true, h: 260, html: `<div class="noe-ui" style="width:460px"><div class="noe-proposal" data-status="pending"><div class="noe-target"><b>《AI 时代的稀缺》</b><small>1 处词级差异</small></div><div class="noe-reason">收紧开头铺垫，直接切入具体动作。</div><div class="noe-inline-diff"><small>词级对照修改</small><div class="noe-inline-diff-body"><del>在这个信息爆炸的时代，我们每天都会接触大量推送。</del><ins>今早我关掉了 12 个推送，只留下一个。</ins>真正稀缺的不是信息，而是判断。</div></div><div class="noe-row"><i></i><button class="noe-btn"><span>放弃</span></button><button class="noe-btn noe-solid">${svg('check', 14)}<span>采纳到正文</span></button></div></div></div>` },
  'c-capsule': { h: 150, html: CP(`<div class="capsule-flow">${capsuleHtml('真正稀缺的不是信息，而是对信息的判断。')}</div>`, 290) + '<span class="hint">悬停体验</span>' },
  'c-corpuscard': { h: 200, html: corpusCardHtml() + '<span class="hint">悬停显示操作</span>' },
  'c-cover': { h: 315, html: `<div class="gItem" style="width:230px"><button class="gOpen" style="width:100%;text-align:left"><div class="cover paper"><article><h3>AI 时代真正稀缺的东西</h3><p>今早我关掉了 12 个推送，只留下一个。</p><p>信息不再稀缺，稀缺的是判断。</p><p>判断来自长期的阅读与写作…</p></article></div><div class="gLine">${svg('file', 15)}<strong>AI 时代真正稀缺的东西</strong></div><div class="gMeta"><span class="status draft">草稿</span><span>3 小时前</span></div></button></div>` },
  'c-ntcard': { h: 130, html: `<div style="display:grid;grid-template-columns:repeat(3,132px);gap:10px"><button class="nf-nt-card">${svg('globe', 18)}<span>内置浏览器</span></button><button class="nf-nt-card">${svg('folder', 18)}<span>工作区资料</span></button><button class="nf-nt-card">${svg('file', 18)}<span>最近文件</span></button></div>` },
  'c-badges': { h: 96, html: CP('<div style="display:flex;gap:14px;align-items:center;font:12px -apple-system;color:var(--muted)"><span style="display:flex;gap:6px;align-items:center"><span class="source-dot" data-type="screen"></span>屏幕捕捉</span><span style="display:flex;gap:6px;align-items:center"><span class="source-dot" data-type="ai"></span>AI 对话</span><span style="display:flex;gap:6px;align-items:center"><span class="source-dot" data-type="web"></span>网页</span><button class="used-badge">已用</button></div>', 350) },
  'c-float': { wide: true, h: 185, html: `<div style="position:relative;width:420px;height:145px;border:1px dashed var(--line);border-radius:10px"><div class="nf-float-chat"><div class="nf-float-head"><span class="nf-float-title">${svg('msg', 13)}选题讨论</span><span class="nf-spacer" style="flex:1"></span><button class="nf-float-min">${svg('minus', 13)}</button></div><div class="nf-float-body"><input class="nf-float-input" placeholder="继续问 Noe…"><button class="noe-btn noe-send">${svg('up', 15)}</button></div></div></div><div style="position:relative;width:96px;height:145px;border:1px dashed var(--line);border-radius:10px"><button class="nf-chat-bubble" style="color:var(--point)">${svg('flame', 20)}</button></div><span class="hint">Motion 弹簧形变切换</span>` },
  'c-resizer': { h: 120, html: `<div style="display:flex;width:360px;height:88px;border:1px solid var(--line);border-radius:10px;overflow:hidden"><div style="flex:1;background:var(--sidebar-bg)"></div><div class="col-resizer"></div><div style="flex:2;background:var(--panel)"></div></div><span class="hint">悬停中间分隔线</span>` },
  'c-icons': { h: 90, html: ['pen', 'grid', 'book', 'sparkles', 'brain', 'shield', 'layers', 'flame', 'globe', 'quote', 'clip', 'search', 'copy', 'gear'].map(n => `<span style="color:var(--muted)">${svg(n, 18)}</span>`).join('') },
}

const MSPEC = {
  'm-hover': { h: 150, html: `<div style="display:flex;flex-direction:column;gap:2px;width:190px;background:var(--sidebar-bg);padding:6px;border-radius:10px"><button class="nf-nav-item">${svg('book', 16)}<span>.14s 导航项</span></button><button class="nf-nav-item">${svg('grid', 16)}<span>.14s 导航项</span></button></div><div style="display:flex;flex-direction:column;gap:8px;align-items:flex-start"><button class="nf-ws-chip">${svg('folder', 13)}<span>.14s 工作区</span></button><button class="nf-icon-btn">${svg('dots', 16)}</button></div><span class="hint">统一 --dur-fast (.14s)</span>` },
  'm-reveal': { h: 200, html: corpusCardHtml(290) + '<span class="hint">悬停卡片，右下角按钮淡入</span>' },
  'm-lift': { wide: true, h: 190, html: `<div class="colx">${CP(capsuleHtml('信息不再稀缺', '网页', 'web', false), 150)}<div class="lab">胶囊 · -1.5px · .18s 落定</div></div><div class="colx"><div class="nf-corpus-card" style="width:150px;padding:12px"><p class="nf-cc-text" style="font-size:12px">判断才稀缺</p></div><div class="lab">语料卡 · -1.5px · .18s 落定</div></div><div class="colx"><button class="nf-nt-card" style="width:120px">${svg('globe', 16)}<span>浏览器</span></button><div class="lab">启动卡 · -1.5px · .18s 落定</div></div><span class="hint">统一 --lift-y + --dur-base</span>` },
  'm-scale': { h: 120, html: `<button class="nf-chat-bubble" style="position:static;color:var(--point)">${svg('flame', 20)}</button>` + CP('<button class="used-badge">已用</button>', 50) + '<span class="hint">悬停</span>' },
  'm-focus': { wide: true, h: 170, html: composerHtml(410) + CP('<label class="search-box" style="width:195px"><input placeholder="搜索语料…"></label>', 195) + '<span class="hint">点进输入框</span>' },
  'm-toggle': { h: 130, html: `<button class="nf-switch-toggle" role="switch" aria-checked="false"></button>${traceHtml(false, false)}<span class="hint">点击</span>`, script: `document.querySelectorAll('[role=switch]').forEach(b=>b.onclick=()=>b.setAttribute('aria-checked',b.getAttribute('aria-checked')!=='true'));` + toggleTraceScript },
  'm-enter': { h: 185, html: `<div style="position:relative;width:340px;height:120px;border:1px dashed var(--line);border-radius:10px"><div class="nf-float-chat"><div class="nf-float-head"><span class="nf-float-title">${svg('msg', 13)}选题讨论</span><span style="flex:1"></span><button class="nf-float-min">${svg('minus', 13)}</button></div><div class="nf-float-body"><input class="nf-float-input" placeholder="悬停：标题栏 0.18s 展开"><button class="noe-btn noe-send">${svg('up', 15)}</button></div></div></div><div id="toast">已保存</div><button class="rp" id="again">播放轻提示</button>`, script: `const t=document.getElementById('toast');let k;document.getElementById('again').onclick=()=>{t.classList.remove('show');clearTimeout(k);setTimeout(()=>{t.classList.add('show');k=setTimeout(()=>t.classList.remove('show'),1600)},200)}` },
  'm-resize': { h: 120, html: SPEC['c-resizer'].html },
  'm-pop': { h: 185, html: CP('<div id="host" style="position:relative;width:320px;height:135px"><div class="anchored-popover" style="left:8px;top:8px;padding:12px 14px;font:12.5px/1.6 -apple-system;color:var(--accent)"><b style="color:var(--ink)">语料详情</b><br>真正稀缺的不是信息，而是对信息的判断。<br><span style="color:var(--faint)">网页 · 少数派 · 已用 1 次</span></div></div>', 320) + '<button class="rp" id="again">重播</button>', script: `document.getElementById('again').onclick=()=>{const p=document.querySelector('.anchored-popover');const c=p.cloneNode(true);p.replaceWith(c)}` },
  'm-pulse': { h: 100, html: traceHtml(true, false) },
  'm-sweep': { h: 100, html: SPEC['c-loading'].html },
  'm-drag': { wide: true, h: 185, html: CP(`<div style="display:flex;gap:18px;align-items:center"><div>${capsuleHtml('判断才稀缺', '网页', 'web', false)}</div><div id="drop" style="width:170px;height:110px;border:1.5px dashed var(--line);border-radius:12px;display:grid;place-items:center;font:12px -apple-system;color:var(--faint)">正文</div></div>`, 460) + '<span class="hint">把语料拖到“正文”</span>', script: `const cap=document.querySelector('.capsule-item'),drop=document.getElementById('drop');let g;cap.addEventListener('pointerdown',e=>{e.preventDefault();g=document.createElement('div');g.className='drag-ghost-pill';g.textContent='判断才稀缺';Object.assign(g.style,{position:'fixed',pointerEvents:'none',left:e.clientX+8+'px',top:e.clientY+8+'px',display:'block',opacity:1});document.body.appendChild(g);document.body.classList.add('nf-carrying')});addEventListener('pointermove',e=>{if(!g)return;g.style.left=e.clientX+8+'px';g.style.top=e.clientY+8+'px';const r=drop.getBoundingClientRect();drop.style.borderColor=(e.clientX>r.left&&e.clientX<r.right&&e.clientY>r.top&&e.clientY<r.bottom)?'var(--point)':''});addEventListener('pointerup',e=>{if(!g)return;const r=drop.getBoundingClientRect();if(e.clientX>r.left&&e.clientX<r.right&&e.clientY>r.top&&e.clientY<r.bottom){drop.textContent='已插入引用';drop.style.color='var(--ok-fg)'}g.remove();g=null;document.body.classList.remove('nf-carrying');drop.style.borderColor=''})` },
  'm-scroll': { h: 185, html: `<div id="list" style="width:300px;height:145px;overflow:auto;border:1px solid var(--line);border-radius:10px;background:var(--panel);padding:8px 12px;font:12.5px/1.9 -apple-system;color:var(--accent)">${Array.from({ length: 14 }, (_, i) => `<p id="p${i + 1}">第 ${i + 1} 段：信息不再稀缺，稀缺的是判断。</p>`).join('')}</div><button class="rp" id="again">跳到第 11 段</button>`, script: `document.getElementById('again').onclick=()=>{const l=document.getElementById('list');const p=document.getElementById('p11');if(l.scrollTop>40){l.scrollTo({top:0,behavior:'smooth'});return}p.scrollIntoView({behavior:'smooth',block:'nearest'});p.style.background='var(--point-soft)';setTimeout(()=>p.style.background='',900)}` },
  'm-morph': { h: 185, html: `<style>.fr{position:relative;width:360px;height:142px;border:1px solid var(--line);border-radius:10px;background:var(--paper);overflow:hidden}.ch{position:absolute;background:var(--panel);border:1px solid var(--line);box-shadow:0 6px 22px rgba(24,21,18,.12);display:flex;align-items:center;justify-content:center;font:11.5px -apple-system;color:var(--point);transition:left .38s cubic-bezier(.22,1.18,.32,1),top .38s cubic-bezier(.22,1.18,.32,1),width .38s cubic-bezier(.22,1.18,.32,1),height .38s cubic-bezier(.22,1.18,.32,1),border-radius .38s cubic-bezier(.22,1.18,.32,1)}</style><div class="fr"><div class="ch" id="ch"></div></div><button class="rp" id="again">弹簧形变切换</button><span class="hint">Motion FLIP spring</span>`, script: `const S=[['浮动输入条',72,94,216,38,19],['🔥',308,94,38,38,19]];let i=0;const c=document.getElementById('ch');function set(){const [n,l,t,w,h,r]=S[i];Object.assign(c.style,{left:l+'px',top:t+'px',width:w+'px',height:h+'px',borderRadius:r+'px'});c.textContent=n}set();document.getElementById('again').onclick=()=>{i=(i+1)%2;set()}` },
}

const FRAME_RESET_CSS = `html,body{height:100%;overflow:hidden}body{display:flex;flex-direction:row;align-items:center;justify-content:center;gap:14px;padding:14px;background:var(--paper);flex-wrap:wrap}
.rp{position:fixed;left:8px;bottom:8px;font:11px -apple-system,sans-serif;padding:2px 9px;border:1px solid var(--line)!important;border-radius:7px;background:var(--panel);color:var(--accent);z-index:999}
.hint{position:fixed;right:9px;bottom:7px;font:11px -apple-system,sans-serif;color:var(--faint)}
.lab{font:11px -apple-system,sans-serif;color:var(--faint);text-align:center;margin-top:8px;white-space:nowrap}
.colx{display:flex;flex-direction:column;align-items:center}`

let cachedHostCss = null
function getHostCss() {
  if (cachedHostCss != null) return cachedHostCss
  const styles = [...document.head.querySelectorAll('style')]
    .map(s => s.textContent || '')
    .filter(txt => !txt.includes('html.nf-booting'))
  cachedHostCss = styles.join('\n')
  return cachedHostCss
}

function copyText(text, msg = '已复制，粘贴给 AI 即可定位') {
  try {
    if (d?.copy) {
      d.copy(text)
      toast(msg)
      return
    }
  } catch {}
  navigator.clipboard?.writeText(text).catch(() => {})
  toast(msg)
}

const cgUrl = s => `https://component.gallery/components/${s}/`
const apgUrl = s => `https://www.w3.org/WAI/ARIA/apg/patterns/${s}/`
const soaiUrl = s => `https://www.shapeof.ai/patterns/${s}`
const soaiName = s => s.split('-').map(w => w[0].toUpperCase() + w.slice(1)).join(' ')

/* =========================================================================
   通用小组件
   ========================================================================= */
function Badge({ line }) {
  const info = A.LINE[line] || A.LINE.own
  return <span className={`at-badge at-b-${line}`}><span className={`at-ldot at-l-${line}`} />{info.name}</span>
}
function Health({ h }) {
  return <span className={`at-hl at-h-${h}`}>{A.HEALTH[h] || h}</span>
}
function ExtChip({ href, label }) {
  return (
    <a className="at-chip ext" href={href} target="_blank" rel="noreferrer" onClick={e => e.stopPropagation()}>
      {label} <span className="at-ext-ico">↗</span>
    </a>
  )
}
function EntityChip({ id, onOpen }) {
  const item = ALL[id]
  if (!item) return null
  return <button type="button" className="at-chip" onClick={e => { e.stopPropagation(); onOpen(id) }}>{item.name}</button>
}
function CurveSvg({ v, size = 68, near }) {
  const p = ([a, b, c, d2]) =>
    `M4,${size - 4} C${4 + a * (size - 8)},${size - 4 - b * (size - 8)} ${4 + c * (size - 8)},${size - 4 - d2 * (size - 8)} ${size - 4},4`
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`}>
      <path d={`M4,${size - 4} L${size - 4},4`} stroke="var(--line)" strokeDasharray="2 3" fill="none" />
      {near && <path d={p(near)} stroke="var(--atlas-vendor)" strokeWidth="1.4" strokeDasharray="3 3" fill="none" />}
      <path d={p(v)} stroke="var(--point)" strokeWidth="2" fill="none" />
    </svg>
  )
}

function SpecimenFrame({ spec, title, theme }) {
  const doc = useMemo(() => {
    if (!spec) return ''
    const hostCss = getHostCss()
    return `<!doctype html><html data-theme="${theme}"><head><meta charset="utf-8"><style>${hostCss}\n${FRAME_RESET_CSS}</style></head><body>${spec.html}<script>${spec.script || ''}<\/script></body></html>`
  }, [spec, theme])
  if (!spec) return null
  return (
    <div className="at-specimen">
      <iframe srcDoc={doc} style={{ height: spec.h }} loading="lazy" title={title} />
    </div>
  )
}

/* =========================================================================
   启动动画实时预览（静谧燃焰 · 本体不动 · 克制火势）
   ========================================================================= */
function SplashPlayer() {
  const canvasRef = useRef(null)
  const loopRef = useRef(null)
  const [dark, setDark] = useState(() => resolveSplashDark(getSplashPrefs().theme))
  const [eye, setEye] = useState(() => getSplashPrefs().eye)

  useEffect(() => {
    const c = canvasRef.current
    if (!c) return
    loopRef.current?.stop()
    loopRef.current = createSplashCanvasLoop(c, { dark })
    return () => {
      loopRef.current?.stop()
      loopRef.current = null
    }
  }, [dark])

  return (
    <div className="at-splash-wrap" style={{ position: 'relative', background: dark ? '#110f0d' : '#faf9f6', overflow: 'hidden' }}>
      <canvas ref={canvasRef} style={{ position: 'absolute', inset: 0, width: '100%', height: '100%' }} />
      <div style={{ position: 'relative', zIndex: 2, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', height: '100%', gap: 6, pointerEvents: 'none' }}>
        <svg viewBox="16 8 88 104" width="66" height="66" aria-hidden="true">
          <defs>
            <linearGradient id="at-sp-fl" x1="30%" y1="8%" x2="70%" y2="96%">
              <stop offset="0%" stopColor="#FF7840" />
              <stop offset="52%" stopColor="#F04E24" />
              <stop offset="100%" stopColor="#C82D12" />
            </linearGradient>
          </defs>
          <path d="M 63.2,14.5 C 65.8,13.6 68.4,15.8 68.9,19.8 C 71.4,37.8 95.5,50.8 95.5,73.8 C 95.5,93.2 80.2,106.5 60,106.5 C 39.8,106.5 24.5,93.2 24.5,73.8 C 24.5,57.2 32.0,45.8 38.4,41.6 C 41.0,39.9 44.0,41.2 44.5,44.1 C 45.0,47.0 47.4,48.2 49.8,46.1 C 54.4,41.9 55.5,26.4 60.4,17.4 C 61.3,15.6 62.2,14.9 63.2,14.5 Z" fill="url(#at-sp-fl)" />
          {eye === 'wake' ? (
            <>
              <rect x="44.7" y="65.2" width="7.6" height="14.4" rx="3.8" fill={dark ? '#110f0d' : '#faf9f6'} />
              <rect x="67.7" y="65.2" width="7.6" height="14.4" rx="3.8" fill={dark ? '#110f0d' : '#faf9f6'} />
            </>
          ) : (
            <>
              <path d="M 42.8,72.0 Q 48.5,77.8 54.2,72.0" fill="none" stroke={dark ? '#110f0d' : '#faf9f6'} strokeWidth="4.8" strokeLinecap="round" />
              <path d="M 65.8,72.0 Q 71.5,77.8 77.2,72.0" fill="none" stroke={dark ? '#110f0d' : '#faf9f6'} strokeWidth="4.8" strokeLinecap="round" />
            </>
          )}
        </svg>
        <div style={{ fontSize: 11, letterSpacing: '0.16em', color: dark ? '#a69a8e' : '#766c62' }}>思维燃烧中...</div>
      </div>
      <div className="at-splash-bar" style={{ position: 'relative', zIndex: 3 }}>
        <button type="button" onClick={() => setEye(e => e === 'rest' ? 'wake' : 'rest')}>{eye === 'rest' ? '禅意闭目' : '唤醒睁眼'}</button>
        <button type="button" onClick={() => setDark(v => !v)}>{dark ? '墨夜深色' : '宣纸浅色'}</button>
        <button type="button" onClick={() => window.__replayNoefLareSplash?.({ eye, theme: dark ? 'dark' : 'light' })}>全屏预览</button>
      </div>
    </div>
  )
}

/* =========================================================================
   Motion 升级对比演示（离线调用 web/vendor/motion.js）
   ========================================================================= */
function MotionUpgradeDemo({ kind, title, leftNote, rightNote, code, btnLabel }) {
  const cssRef = useRef(null)
  const moRef = useRef(null)
  const stateRef = useRef({ open: false, idx: 0 })

  const applyMorph = useCallback((el, idx, animate) => {
    const frame = el?.firstChild
    const ch = frame?.firstChild
    if (!frame || !ch) return
    const w = frame.clientWidth || 300
    const poses = [
      ['对话区', 8, 8, 96, 108, 8],
      ['继续问 Noe…', (w - 200) / 2, 76, 200, 34, 17],
      ['🔥', w - 44, 76, 34, 34, 17],
    ]
    const [text, l, tp, ww, hh, r] = poses[idx]
    ch.textContent = text
    if (!animate || !M?.animate) {
      Object.assign(ch.style, { left: l + 'px', top: tp + 'px', width: ww + 'px', height: hh + 'px', borderRadius: r + 'px' })
    } else {
      M.animate(ch, { left: l + 'px', top: tp + 'px', width: ww + 'px', height: hh + 'px', borderRadius: r + 'px' }, { type: M.spring, bounce: .18, visualDuration: .42 })
    }
  }, [])

  useEffect(() => {
    if (kind === 'morph') {
      applyMorph(cssRef.current, 0, false)
      applyMorph(moRef.current, 0, false)
    }
  }, [kind, applyMorph])

  const runDemo = () => {
    const css = cssRef.current, mo = moRef.current
    if (!css || !mo) return
    if (kind === 'pop') {
      stateRef.current.open = !stateRef.current.open
      const open = stateRef.current.open
      const c = css.firstChild, m = mo.firstChild
      if (open) {
        c.style.visibility = 'visible'
        c.style.animation = 'none'
        void c.offsetWidth
        c.style.animation = 'atUpop .15s cubic-bezier(.2,.77,.22,1)'
        m.style.visibility = 'visible'
        if (M?.animate) M.animate(m, { opacity: [0, 1], scale: [.94, 1], y: [-6, 0] }, { type: M.spring, bounce: .3, visualDuration: .3 })
      } else {
        c.style.visibility = 'hidden'
        if (M?.animate) M.animate(m, { opacity: 0, scale: .96, y: -4 }, { duration: .14 }).then(() => { if (!stateRef.current.open) m.style.visibility = 'hidden' })
        else m.style.visibility = 'hidden'
      }
    } else if (kind === 'morph') {
      stateRef.current.idx = (stateRef.current.idx + 1) % 3
      applyMorph(css, stateRef.current.idx, false)
      applyMorph(mo, stateRef.current.idx, true)
    } else if (kind === 'list') {
      const a = [...css.querySelectorAll('.at-ulist div')]
      const b = [...mo.querySelectorAll('.at-ulist div')]
      a.forEach(d2 => { d2.style.opacity = 0 })
      b.forEach(d2 => { d2.style.opacity = 0 })
      setTimeout(() => {
        a.forEach(d2 => { d2.style.opacity = 1 })
        if (M?.animate) M.animate(b, { opacity: [0, 1], y: [10, 0] }, { delay: M.stagger(0.05), type: M.spring, bounce: .2, visualDuration: .35 })
        else b.forEach(d2 => { d2.style.opacity = 1 })
      }, 150)
    }
  }

  const stageBody = kind === 'pop'
    ? <div className="at-upop" style={{ visibility: 'hidden' }}>语料详情<br /><span style={{ color: 'var(--faint)' }}>网页 · 少数派</span></div>
    : kind === 'morph'
      ? <div className="at-uframe"><div className="at-uchat" /></div>
      : <div className="at-ulist">{Array.from({ length: 6 }, (_, i) => <div key={i} />)}</div>

  return (
    <div className="at-card">
      <div className="at-compare">
        <div>
          <h4><b>现状</b>{leftNote}</h4>
          <div className="at-mstage" ref={cssRef}>{stageBody}</div>
        </div>
        <div>
          <h4><b style={{ color: 'var(--atlas-vendor)' }}>Motion</b>{rightNote}</h4>
          <div className="at-mstage" ref={moRef}>{stageBody}</div>
        </div>
        <button type="button" className="at-replay" onClick={runDemo}>{btnLabel}</button>
      </div>
      <div className="at-cbody" style={{ cursor: 'default' }}>
        <div className="at-ct"><b>{title}</b></div>
      </div>
      <div className="at-code">{code}</div>
    </div>
  )
}

/* =========================================================================
   Hearth 服务依赖图（SVG，实时读取 static inject）
   ========================================================================= */
function ServiceGraph({ onOpen }) {
  const [hovered, setHovered] = useState(null)
  const layout = useMemo(() => {
    const nodes = [...A.services, ...(A.plugins || [])]
    const byKey = Object.fromEntries(nodes.map(n => [n.anon ? n.name : n.svc, n]))
    const lvl = {}
    const visiting = new Set()
    const level = n => {
      if (lvl[n.id] != null) return lvl[n.id]
      if (visiting.has(n.id)) return 0
      visiting.add(n.id)
      const deps = n.inject.map(k => byKey[k]).filter(Boolean)
      const val = deps.length ? 1 + Math.max(...deps.map(level)) : 0
      visiting.delete(n.id)
      return (lvl[n.id] = val)
    }
    nodes.forEach(level)
    const cols = {}
    nodes.forEach(n => (cols[lvl[n.id]] = cols[lvl[n.id]] || []).push(n))
    const NW = 132, NH = 40, GX = 34, GY = 12, PX = 18, PY = 40
    const maxRows = Math.max(1, ...Object.values(cols).map(c => c.length))
    const colKeys = Object.keys(cols).sort((a, b) => Number(a) - Number(b))
    const Wd = PX * 2 + colKeys.length * NW + Math.max(0, colKeys.length - 1) * GX
    const Hd = PY + maxRows * (NH + GY) + 10
    const pos = {}
    colKeys.forEach((l, ci) => {
      const list = cols[l]
      const off = (maxRows - list.length) * (NH + GY) / 2
      list.forEach((n, i) => { pos[n.id] = { x: PX + ci * (NW + GX), y: PY + off + i * (NH + GY) } })
    })
    const edges = nodes.flatMap(n =>
      n.inject.map(k => byKey[k]).filter(Boolean).map(dep => {
        const a = pos[dep.id], b = pos[n.id]
        const x1 = a.x + NW, y1 = a.y + NH / 2, x2 = b.x, y2 = b.y + NH / 2, mx = (x1 + x2) / 2
        return { from: dep.id, to: n.id, d: `M${x1},${y1} C${mx},${y1} ${mx},${y2} ${x2},${y2}` }
      })
    )
    return { nodes, colKeys, pos, edges, Wd, Hd, NW, NH, PX, GX }
  }, [])

  const inDeps = useMemo(() => new Set(hovered ? layout.edges.filter(e => e.to === hovered).map(e => e.from) : []), [hovered, layout])
  const outUsers = useMemo(() => new Set(hovered ? layout.edges.filter(e => e.from === hovered).map(e => e.to) : []), [hovered, layout])
  const lvlNames = ['无依赖', '第 1 层', '第 2 层', '第 3 层', '第 4 层', '第 5 层', '第 6 层']

  return (
    <div className={'at-graph' + (hovered ? ' focus' : '')}>
      <svg width={layout.Wd} height={layout.Hd} viewBox={`0 0 ${layout.Wd} ${layout.Hd}`}>
        {layout.colKeys.map((l, ci) => (
          <text key={l} className="lvl" x={layout.PX + ci * (layout.NW + layout.GX)} y="22">
            {lvlNames[Number(l)] || `第 ${l} 层`}
          </text>
        ))}
        {layout.edges.map((e, i) => {
          const cls = 'edge' + (hovered && e.to === hovered ? ' in' : hovered && e.from === hovered ? ' out' : '')
          return <path key={i} className={cls} d={e.d} />
        })}
        {layout.nodes.map(n => {
          const p = layout.pos[n.id]
          const cls = 'gnode' + (n.anon ? ' anon' : '') + (hovered === n.id ? ' on' : inDeps.has(n.id) ? ' dep' : outUsers.has(n.id) ? ' user' : '')
          return (
            <g
              key={n.id}
              className={cls}
              transform={`translate(${p.x},${p.y})`}
              onMouseEnter={() => setHovered(n.id)}
              onMouseLeave={() => setHovered(null)}
              onClick={() => onOpen(n.id)}
            >
              <rect width={layout.NW} height={layout.NH} rx="8" />
              <text x="10" y="17">{n.name}</text>
              <text className="sub" x="10" y="31">{n.anon ? `插件 · ${n.inject.length} 个依赖` : `ctx.${n.svc}`}</text>
            </g>
          )
        })}
      </svg>
    </div>
  )
}

/* =========================================================================
   界面地图装饰线框
   ========================================================================= */
function Wire({ x, y, w, h, r = 3, style = {} }) {
  return <i className="at-wire" style={{ left: `${x}%`, top: `${y}%`, width: `${w}%`, height: `${h}%`, borderRadius: `${r}px`, ...style }} />
}
function RegionDeco({ id }) {
  switch (id) {
    case 'r-side-nav': return <><Wire x={8} y={12} w={70} h={15} /><Wire x={8} y={40} w={60} h={15} /><Wire x={8} y={68} w={64} h={15} /></>
    case 'r-side-spaces': return <>{[10, 20, 30, 46, 56, 66].map(y => <Wire key={y} x={y === 10 || y === 46 ? 6 : 14} y={y} w={y === 10 || y === 46 ? 50 : 70} h={4} />)}</>
    case 'r-side-user': return <><Wire x={8} y={30} w={14} h={40} r={99} /><Wire x={28} y={40} w={40} h={20} /></>
    case 'r-tabs': return <><Wire x={38} y={26} w={13} h={48} r={6} /><Wire x={53} y={26} w={13} h={48} r={6} /><Wire x={94} y={30} w={3} h={40} /></>
    case 'r-home': return <><Wire x={45} y={10} w={10} h={16} r={99} style={{ background: 'color-mix(in srgb,var(--point) 30%,var(--line))' }} /><Wire x={5} y={46} w={90} h={44} r={12} style={{ background: 'var(--panel)', border: '1px solid var(--line)', opacity: 1 }} /></>
    case 'r-thread': return <><Wire x={30} y={12} w={64} h={6} /><Wire x={6} y={26} w={50} h={5} /><Wire x={6} y={35} w={80} h={4} /><Wire x={6} y={42} w={74} h={4} /><Wire x={6} y={54} w={86} h={28} r={8} style={{ background: 'var(--ok-bg)' }} /></>
    case 'r-floatbar': return <><Wire x={2} y={18} w={34} h={64} r={99} /><Wire x={56} y={18} w={42} h={64} r={99} /></>
    case 'r-canvas': return <><Wire x={8} y={8} w={60} h={5} />{[20, 27, 34, 41, 51, 58, 65, 72].map(y => <Wire key={y} x={8} y={y} w={y % 3 ? 82 : 70} h={2.6} />)}</>
    case 'r-spacefloat': return <Wire x={4} y={22} w={92} h={56} r={14} style={{ background: 'var(--panel)', border: '1px solid var(--line)', opacity: 1 }} />
    case 'r-library': return <><Wire x={6} y={8} w={88} h={4} r={6} />{[18, 36, 54, 72].map(y => <Wire key={y} x={6} y={y} w={88} h={14} r={12} style={{ background: 'var(--panel)', border: '1px solid var(--line)', opacity: 1 }} />)}</>
    case 'r-gallery': return <><Wire x={3} y={8} w={20} h={6} />{[0, 1, 2, 3].map(c => <Wire key={c} x={3 + c * 24} y={24} w={21} h={64} r={10} style={{ background: 'var(--pale)', opacity: 1 }} />)}</>
    case 'r-atlas': return <><Wire x={3} y={16} w={28} h={10} /><Wire x={3} y={38} w={44} h={48} r={10} style={{ background: 'var(--pale)', opacity: 1 }} /><Wire x={51} y={38} w={46} h={48} r={10} style={{ background: 'var(--pale)', opacity: 1 }} /></>
    case 'r-browser': return <><Wire x={2} y={4} w={96} h={6} r={6} /><Wire x={0} y={12} w={40} h={0.8} style={{ background: 'var(--point)' }} /><Wire x={6} y={22} w={50} h={5} /><Wire x={6} y={32} w={86} h={3} /><Wire x={6} y={38} w={80} h={3} /></>
    case 'r-overlays': return <>{[14, 30, 46, 62].map(y => <Wire key={y} x={8} y={y} w={70} h={9} />)}</>
    case 'r-settings': return <><Wire x={4} y={14} w={22} h={72} /><Wire x={32} y={16} w={50} h={8} /><Wire x={32} y={34} w={60} h={6} /><Wire x={32} y={48} w={56} h={6} /></>
    default: return null
  }
}

/* =========================================================================
   详情抽屉辅助函数
   ========================================================================= */
function filesFor(e) {
  if (!e) return []
  if (e.kind === 'comp') return [[e.css, '样式'], [e.js, '结构 / 逻辑']].filter(x => x[0])
  if (e.kind === 'feature') return (e.files || []).map(f => [f, ''])
  if (['svc', 'plugin', 'uiplugin', 'tool', 'skill', 'model'].includes(e.kind)) return [[e.file, '']]
  if (e.kind === 'motion') {
    const uniq = [...new Set((e.members || []).map(m => m.split(/\s+/)[0].replace(/:.*/, '')).filter(Boolean))]
    return uniq.map(f => [f.includes('/') ? f : 'web/' + f, ''])
  }
  if (e.kind === 'file') return [[e.term, `${e.loc} 行`]]
  return e.files || []
}

function anchorText(e) {
  if (!e) return ''
  const fl = filesFor(e).map(([f, n]) => f + (n ? ` (${n})` : '')).join('；')
  const rel = e.kind === 'region' && e.parent && ALL[e.parent]
    ? `\n属于：${ALL[e.parent].name} ${ALL[e.parent].term}`
    : e.kind === 'feature'
      ? `\n区域：${(e.regions || []).filter(r => ALL[r]).map(r => `${ALL[r].name} ${ALL[r].term}`).join('；')}${e.api?.length ? '\n接口：' + e.api.join(', ') : ''}`
      : e.kind === 'comp'
        ? `\n出现在：${(e.usedIn || []).filter(r => ALL[r]).map(r => `${ALL[r].name} ${ALL[r].term}`).join('；')}`
        : e.kind === 'motion'
          ? `\n参数：${e.dur} · ${e.curve}\n出处：${(e.members || []).slice(0, 8).join('；')}${(e.members?.length || 0) > 8 ? ` 等共 ${e.members.length} 处` : ''}`
          : ''
  return `[${e.name} · ${e.term || ''}]\n类别：${KIND[e.kind]} ｜ 血统：${A.LINE[e.line].name} ｜ 状态：${A.HEALTH[e.health]}${rel}\n文件：${fl || '—'}`
}

/* =========================================================================
   主视图组件：AtlasView
   ========================================================================= */
export function AtlasView({ sidebarOpen, onToggleSidebar }) {
  const [tab, setTab] = useState('overview')
  const [openId, setOpenId] = useState(null)
  const [mapState, setMapState] = useState('desk')
  const [mapHover, setMapHover] = useState(null)
  const [fileSort, setFileSort] = useState('path')
  const [palOpen, setPalOpen] = useState(false)
  const [palQ, setPalQ] = useState('')
  const [palIdx, setPalIdx] = useState(0)
  const [theme, setTheme] = useState(() => document.documentElement.dataset.theme || 'ink')
  const [liveFibers, setLiveFibers] = useState(null)
  const stageRef = useRef(null)
  const palInputRef = useRef(null)

  useEffect(() => {
    if (tab !== 'runtime' || !noe.connected) return
    let alive = true
    noe.request('kernel.fibers').then(info => { if (alive) setLiveFibers(info) }).catch(() => {})
    return () => { alive = false }
  }, [tab])

  // 同步应用主题（ink / night）到所有活标本 iframe
  useEffect(() => {
    const sync = () => setTheme(document.documentElement.dataset.theme || 'ink')
    const ob = new MutationObserver(sync)
    ob.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
    return () => ob.disconnect()
  }, [])

  const openEntity = useCallback(id => {
    if (!ALL[id]) return
    const targetTab = TAB_OF(ALL[id].kind)
    setOpenId(id)
    if (targetTab !== tab) {
      setTab(targetTab)
      requestAnimationFrame(() => { if (stageRef.current) stageRef.current.scrollTop = 0 })
    }
  }, [tab])

  const switchTab = useCallback((nextTab, anchorId) => {
    setTab(nextTab)
    setOpenId(null)
    requestAnimationFrame(() => {
      if (anchorId) {
        document.getElementById(anchorId)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
      } else if (stageRef.current) {
        stageRef.current.scrollTop = 0
      }
    })
  }, [])

  // 搜索结果
  const palResults = useMemo(() => {
    const q = palQ.trim().toLowerCase()
    const items = Object.values(ALL)
    if (!q) return items.filter(e => e.kind === 'region' || e.kind === 'feature').slice(0, 30)
    return items
      .map(e => {
        const n = (e.name || '').toLowerCase()
        const t = (e.term || '').toLowerCase()
        const w = (e.what || e.plain || '').toLowerCase()
        const s = n.startsWith(q) ? 0 : n.includes(q) ? 1 : t.includes(q) ? 2 : w.includes(q) ? 3 : 9
        return [s, e]
      })
      .filter(x => x[0] < 9)
      .sort((a, b) => a[0] - b[0])
      .slice(0, 40)
      .map(x => x[1])
  }, [palQ])

  useEffect(() => { setPalIdx(0) }, [palQ])

  // 键盘快捷键（⌘K 搜索、Esc 关闭）
  useEffect(() => {
    const onKey = e => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        e.stopPropagation()
        setPalOpen(v => {
          const next = !v
          if (next) { setPalQ(''); requestAnimationFrame(() => palInputRef.current?.focus()) }
          return next
        })
        return
      }
      if (palOpen) {
        if (e.key === 'Escape') { e.preventDefault(); setPalOpen(false); return }
        if (e.key === 'ArrowDown') { e.preventDefault(); setPalIdx(i => Math.min(Math.max(0, palResults.length - 1), i + 1)); return }
        if (e.key === 'ArrowUp') { e.preventDefault(); setPalIdx(i => Math.max(0, i - 1)); return }
        if (e.key === 'Enter' && palResults[palIdx]) { e.preventDefault(); setPalOpen(false); openEntity(palResults[palIdx].id); return }
        return
      }
      if (e.key === 'Escape' && openId) {
        e.preventDefault()
        setOpenId(null)
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [palOpen, palResults, palIdx, openId, openEntity])

  const activeEntity = openId ? ALL[openId] : null

  /* ---------- 9 个分页内容 ---------- */
  const renderOverview = () => {
    const uiPluginCount = A.uiPlugins?.length || 0
    const pluginCount = A.plugins?.length || 0
    const svcCount = A.services.filter(s => !s.anon).length
    const count = {
      region: A.regions.length, comp: A.comps.length, motion: A.motions.length, token: A.tokens.colors.length,
      feature: A.features.length, mod: A.mods.length, uiplugin: uiPluginCount, plugin: pluginCount, svc: svcCount,
      tool: A.tools.length, skill: A.skills.length, model: A.models.length, shell: A.shells.length,
    }
    const unit = { token: '个颜色令牌' }
    const anchor = { mod: 'rt-mod', uiplugin: 'rt-uiplugin', plugin: 'rt-plugin', svc: 'rt-svc', tool: 'rt-tool', skill: 'rt-skill', model: 'rt-model', shell: 'rt-shell' }
    const checks = [
      ['源文件', A.files.length - unownedFiles.length, A.files.length],
      ['内核接口', A.API.length - uncoveredApis.length, A.API.length],
      ['前端界面插件', uiPluginCount, uiPluginCount],
      ['Cordis 内核插件', pluginCount, pluginCount],
      ['内核底座服务', svcCount, svcCount],
      ['Agent 工具', A.tools.length, A.tools.length],
      ['CSS 过渡', transitionMembers, A.motionStats.transitions],
      ['CSS 关键帧', keyframeMembers, A.motionStats.keyframes],
    ]
    const ents = Object.values(ALL).filter(e => e.kind !== 'file')
    const lc = Object.fromEntries(Object.keys(A.LINE).map(l => [l, ents.filter(e => e.line === l).length]))
    const activeHotspots = (A.hotspots || []).filter(([id]) => ALL[id])
    const invariants = (A.verifiedInvariants || []).filter(([id]) => ALL[id])

    return (
      <>
        <p className="at-lead">
          NoefLare 遵循 <b>Agent = 大模型（全系 1M）+ Harness（@deepseek-ai/cordis 4.2 微内核 + 垂直特性插件）</b> 的四层清晰架构。每样东西只归入一个分类（左下的判定规则保证不重复），每个分类由构建脚本实时扫描代码做完整性校验（保证不遗漏）。<br />
          指挥 AI 时：在这里找到条目 → 打开详情 → 点“复制定位信息” → 粘贴给 AI。
        </p>

        <div className="at-stack">
          {A.LAYERS.map(L => (
            <div className="at-layer" key={L.id}>
              <div><h3>{L.name}</h3><p>{L.q}</p></div>
              <div className="at-cats">
                {L.cats.map(c => (
                  <button type="button" className="at-catbtn" key={c} onClick={() => switchTab(A.CATS[c].tab, anchor[c])}>
                    <b>{count[c]}</b>
                    <span>{unit[c] || A.CATS[c].name}</span>
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>

        <div className="at-grid2" style={{ marginTop: 14 }}>
          <div className="at-box">
            <div className="at-sec-h"><h2>分类判定</h2><span>从上往下问，第一个“是”就是它的分类</span></div>
            <div className="at-rule">
              {Object.entries(A.CATS).map(([k, v]) => (
                <React.Fragment key={k}>
                  <span className="q">{v.rule}</span>
                  <span className="a">{v.name}</span>
                </React.Fragment>
              ))}
            </div>
          </div>

          <div className="at-box">
            <div className="at-sec-h"><h2>完整性校验</h2><span>每次 build:web 自动扫描代码生成</span></div>
            {checks.map(([name, a, b]) => {
              const warn = a < b
              return (
                <div className="at-check" key={name}>
                  <span>{name}</span>
                  <div className={'at-bar' + (warn ? ' warn' : '')}><i style={{ width: `${b ? (a / b) * 100 : 100}%` }} /></div>
                  <span className={'n' + (warn ? ' warn' : '')}>{a} / {b}</span>
                </div>
              )
            })}
            {(unownedFiles.length > 0 || uncoveredApis.length > 0) && (
              <div className="at-note" style={{ marginTop: 10 }}>
                <span>!</span>
                <span>
                  {unownedFiles.length > 0 && <>新文件尚未归属：{unownedFiles.map(f => f.path).join('、')}。 </>}
                  {uncoveredApis.length > 0 && <>新接口尚未归属：{uncoveredApis.join('、')}。</>}
                </span>
              </div>
            )}

            <div className="at-sec-h" style={{ marginTop: 18 }}><h2>血统构成</h2><span>{ents.length} 个条目</span></div>
            <div className="at-lbar">
              {Object.keys(A.LINE).map(l => <i key={l} className={`at-l-${l}`} style={{ width: `${(lc[l] / ents.length) * 100}%` }} />)}
            </div>
            <div className="at-legend">
              {Object.keys(A.LINE).map(l => <span key={l}><span className={`at-ldot at-l-${l}`} />{A.LINE[l].name} {lc[l]}</span>)}
            </div>
            <p style={{ fontSize: 12, color: 'var(--muted)', marginTop: 10, lineHeight: 1.7 }}>
              仓库共 {A.meta.totalLoc.toLocaleString()} 行源代码，其中启动画面为自家改编代码，其余为自研；{A.upstream.filter(u => u.kind === 'vendor').length} 个成熟方案以锁定依赖引入。
            </p>
          </div>
        </div>

        <div className="at-box" style={{ marginTop: 14 }}>
          {activeHotspots.length > 0 ? (
            <>
              <div className="at-sec-h"><h2>建议优先处理</h2><span>动态扫描发现的 {activeHotspots.length} 项架构或一致性风险</span></div>
              {activeHotspots.map(([id, text], i) => (
                <button type="button" className="at-hot" key={id + i} onClick={() => openEntity(id)}>
                  <span className="num">{i + 1}</span>
                  <span className="t">{text}</span>
                  <span className="go">{KIND[ALL[id].kind]} · {ALL[id].name} →</span>
                </button>
              ))}
            </>
          ) : (
            <>
              <div className="at-sec-h">
                <h2>架构健康动态扫描</h2>
                <span style={{ color: 'var(--ok-fg)', fontWeight: 560 }}>✓ 0 项待修复硬伤 · 14 项实时守护检查全部通过</span>
              </div>
              {invariants.map(([id, text], i) => (
                <button type="button" className="at-hot" key={id + i} onClick={() => openEntity(id)}>
                  <span className="num" style={{ background: 'var(--ok-bg)', color: 'var(--ok-fg)' }}>✓</span>
                  <span className="t">{text}</span>
                  <span className="go">{KIND[ALL[id].kind]} · {ALL[id].name} →</span>
                </button>
              ))}
            </>
          )}
        </div>
      </>
    )
  }

  const renderMap = () => {
    const S = A.mapStates.find(s => s.id === mapState) || A.mapStates[0]
    const ids = S.boxes.map(b => b[0])
    const num = Object.fromEntries(ids.map((id, i) => [id, i + 1]))
    return (
      <>
        <p className="at-lead">
          按产品真实布局画出的区域图。每块都用代码里的 <b>DOM id / class</b> 作为术语——把术语交给 AI，它可以直接在代码里搜到。切换上方状态查看不同场景，点击任意区域看详情。
        </p>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 12, flexWrap: 'wrap' }}>
          <div className="at-seg">
            {A.mapStates.map(s => (
              <button type="button" key={s.id} aria-pressed={s.id === S.id} onClick={() => setMapState(s.id)}>{s.name}</button>
            ))}
          </div>
          <span style={{ fontSize: 12, color: 'var(--faint)' }}>{S.note}</span>
        </div>
        <div className="at-mapwrap">
          <div className="at-window">
            <div className="at-lights"><i /><i /><i /></div>
            {S.boxes.map(([id, x, y, w, h]) => {
              const r = ALL[id]
              if (!r) return null
              const over = S.id === 'layers' && (id === 'r-overlays' || id === 'r-settings')
              const cls = 'at-rbox' + (over ? ' over' : r.parent ? ' child' : (id === 'r-sidebar' || id === 'r-tabs') ? ' top' : '') + (mapHover === id || openId === id ? ' hi' : '')
              return (
                <div
                  key={id}
                  className={cls}
                  data-open={id}
                  style={{ left: `${x}%`, top: `${y}%`, width: `${w}%`, height: `${h}%` }}
                  onMouseEnter={() => setMapHover(id)}
                  onMouseLeave={() => setMapHover(null)}
                  onClick={e => { e.stopPropagation(); openEntity(id) }}
                >
                  <RegionDeco id={id} />
                  <span className="at-lab">
                    <span className="n">{num[id]}</span>
                    {r.name} <code>{r.term}</code>
                  </span>
                </div>
              )
            })}
          </div>
          <div className="at-maplist">
            {ids.map(id => {
              const r = ALL[id]
              if (!r) return null
              return (
                <button
                  type="button"
                  key={id}
                  className={'at-mrow' + (r.parent ? ' sub' : '') + (mapHover === id || openId === id ? ' hi' : '')}
                  onMouseEnter={() => setMapHover(id)}
                  onMouseLeave={() => setMapHover(null)}
                  onClick={() => openEntity(id)}
                >
                  <span className="n">{num[id]}</span>
                  <span><b>{r.name}</b><span className="at-term">{r.term}</span></span>
                </button>
              )
            })}
          </div>
        </div>
      </>
    )
  }

  const renderComp = () => {
    const groups = [...new Set(A.comps.map(c => c.group))]
    return (
      <>
        <p className="at-lead">
          每个标本在独立的 iframe 里<b>直接注入当前应用的真实样式</b>渲染，可以悬停、点击、输入，也会随日间 / 夜间主题同步切换。“业界通用名”链接到 The Component Gallery，可对照几十个成熟设计系统。
        </p>
        {groups.map(g => {
          const list = A.comps.filter(c => c.group === g)
          return (
            <React.Fragment key={g}>
              <div className="at-sec-h"><h2>{g}</h2><span>{list.length} 个</span></div>
              <div className="at-cards">
                {list.map(c => {
                  const spec = SPEC[c.id]
                  const isBrand = c.id === 'c-brand'
                  return (
                    <div key={c.id} className={'at-card' + (spec?.wide ? ' wide' : '') + (openId === c.id ? ' on' : '')}>
                      {isBrand ? (
                        <div className="at-specimen">
                          <div className="at-brand-stage">
                            <div className="at-brand-item"><BrandMark size={42} variant="core" /><span>core（点击互动）</span></div>
                            <div className="at-brand-item"><BrandMark size={42} variant="match" /><span>match（点击互动）</span></div>
                          </div>
                        </div>
                      ) : spec ? (
                        <SpecimenFrame spec={spec} title={c.name} theme={theme} />
                      ) : (
                        <div className="at-specimen"><div className="at-empty">{c.noSpecimen || '暂无标本'}</div></div>
                      )}
                      <div className="at-cbody" onClick={() => openEntity(c.id)}>
                        <div className="at-ct"><b>{c.name}</b><Badge line={c.line} /><Health h={c.health} /></div>
                        <p>{c.what}</p>
                        <div className="at-cmeta">
                          {c.cg ? <ExtChip href={cgUrl(c.cg)} label={c.std} /> : <span className="at-chip">{c.std}</span>}
                          {c.apg && <ExtChip href={apgUrl(c.apg)} label="ARIA 规范" />}
                          <span className="at-term">{c.term}</span>
                          <span className="f">{c.css || c.js}</span>
                        </div>
                      </div>
                    </div>
                  )
                })}
              </div>
            </React.Fragment>
          )
        })}
      </>
    )
  }

  const renderMotion = () => {
    const S = A.motionStats
    const maxD = Math.max(1, ...S.durations.map(x => x[1]))
    const kindTag = { keyframes: '关键帧', script: '脚本', missing: '缺失' }
    return (
      <>
        <p className="at-lead">
          动效按<b>用途</b>分成 {A.motions.length} 族，全部过渡与关键帧由脚本实时扫描产品 CSS 归入对应族。所有演示都是活的：悬停、点击或点“重播”。
        </p>
        <div className="at-statrow">
          <div className="at-stat"><b>{S.transitions}</b><span>处 CSS 过渡声明</span></div>
          <div className="at-stat"><b>{S.keyframes}</b><span>个关键帧动画</span></div>
          <div className="at-stat"><b>{S.scripts}</b><span>处脚本与弹簧驱动动画</span></div>
          <div className={'at-stat' + (S.missing ? ' warn' : '')}><b>{S.missing || 0}</b><span>处缺失布局过渡</span></div>
        </div>
        <div className="at-grid2" style={{ marginTop: 14 }}>
          <div className="at-box">
            <div className="at-sec-h"><h2>用了几种时长</h2><span>{S.totalDurProps} 个属性时长，{S.durations.length} 种取值</span></div>
            <div className="at-hist">
              {S.durations.map(([dur, n]) => (
                <div className="col" key={dur}><em>{n}</em><i style={{ height: `${(n / maxD) * 80}%` }} /><small>{dur}</small></div>
              ))}
            </div>
            <p style={{ fontSize: 12, color: 'var(--muted)', marginTop: 8 }}>
              {S.durations.length <= 3
                ? '全站 CSS 过渡已收敛至两档语义令牌：--dur-fast (.14s，即时悬停/开关/聚焦) 与 --dur-base (.18s，卡片抬起/轻提示/抽屉展开)。'
                : '.12 / .13 / .14 / .15 秒人眼分不出差别，建议收敛至 --dur-fast (.14s) 与 --dur-base (.18s)。'}
            </p>
          </div>
          <div className="at-box">
            <div className="at-sec-h"><h2>用了几条曲线</h2><span>红线：项目里的曲线</span></div>
            <div className="at-curves">
              {S.curves.map(c => (
                <div className="at-curve" key={c.name}>
                  <CurveSvg v={c.v} size={70} near={c.near?.[1]} />
                  <div>
                    <b>{c.name}</b>
                    <code>cubic-bezier({c.v.join(', ')})</code>
                    <p>
                      {c.uses}
                      {c.near && <><br /><span style={{ color: 'var(--atlas-vendor)' }}>虚线：easings.net 的 {c.near[0]}（{c.near[1].join(', ')}）</span></>}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>

        <div className="at-note" style={{ marginTop: 12 }}><span>{S.reducedOk ? '✓' : '⚠︎'}</span><span>{S.reduced}</span></div>

        <div className="at-sec-h"><h2>动效族</h2><span>{A.motions.length} 族</span></div>
        <div className="at-cards">
          {A.motions.map(m => {
            const isSplash = m.id === 'm-splash'
            const spec = MSPEC[m.id]
            return (
              <div
                key={m.id}
                className={'at-card' + (isSplash ? ' full' : spec?.wide ? ' wide' : '') + (openId === m.id ? ' on' : '')}
              >
                {isSplash ? <div className="at-specimen"><SplashPlayer /></div> : <SpecimenFrame spec={spec} title={m.name} theme={theme} />}
                <div className="at-cbody" onClick={() => openEntity(m.id)}>
                  <div className="at-ct">
                    <b>{m.name}</b>
                    <span className="at-term">{m.term}</span>
                    {m.mk && <span className={'at-pill' + (m.mk === 'missing' ? ' warn' : '')}>{kindTag[m.mk]}</span>}
                    {m.line && m.line !== 'own' && <Badge line={m.line} />}
                  </div>
                  <p>{m.plain}</p>
                  <div className="at-params">
                    <span>时长<b>{m.dur}</b></span>
                    <span>曲线<b>{m.curve}</b></span>
                    <span>出现<b>{m.members?.length || 0} 处</b></span>
                  </div>
                </div>
              </div>
            )
          })}
        </div>

        <div className="at-sec-h"><h2>用 Motion 升级（对比演示）</h2><span>左边是现状，右边由本地内置的 Motion 12.43.0 驱动</span></div>
        <div className="at-cards" style={{ gridTemplateColumns: '1fr' }}>
          <MotionUpgradeDemo
            kind="pop"
            title="浮层的出现与关闭"
            leftNote="出现有 .15s 动画，关闭时直接消失"
            rightNote="出现和关闭都有弹簧动画，中途可打断"
            btnLabel="打开 / 关闭"
            code={`// React（产品用的就是 React）\nimport { motion, AnimatePresence } from 'motion/react'\n<AnimatePresence>\n  {open && <motion.div initial={{ opacity: 0, scale: .96 }} animate={{ opacity: 1, scale: 1 }}\n                       exit={{ opacity: 0, scale: .96 }} transition={{ type: 'spring', bounce: .25 }} />}\n</AnimatePresence>`}
          />
          <MotionUpgradeDemo
            kind="morph"
            title="对话区 / 浮动输入条形态切换"
            leftNote="三种形态直接替换"
            rightNote="位置、大小、圆角连续过渡"
            btnLabel="切换形态"
            code={`// 给元素加一个 layout 属性，形态变了它会自动补间\n<motion.div layout transition={{ type: 'spring', bounce: .2 }} className={mode} />`}
          />
          <MotionUpgradeDemo
            kind="list"
            title="列表入场（语料、文章库加载时）"
            leftNote="一次性全部出现"
            rightNote="依次错开 50ms 浮入"
            btnLabel="重新加载"
            code={`import { animate, stagger } from 'motion'\nanimate(items, { opacity: [0, 1], y: [8, 0] }, { delay: stagger(0.05) })`}
          />
        </div>
      </>
    )
  }

  const renderToken = () => {
    const T = A.tokens
    const maxFs = Math.max(1, ...T.fontSizes.map(x => x[1]))
    const maxRd = Math.max(1, ...T.radii.map(x => x[1]))
    return (
      <>
        <p className="at-lead">
          设计令牌是界面里所有“数值”的命名：颜色、字号、圆角、阴影、时长。令牌越少越统一，AI 越不容易改出不协调的界面。下面是项目里令牌的<b>真实定义</b>和<b>实时统计分布</b>。
        </p>
        <div className="at-sec-h"><h2>颜色</h2><span>左：日间 ink · 右：夜间 night · 点击复制变量名</span></div>
        <div className="at-sw">
          {T.colors.map(([v, n, a, b]) => (
            <button type="button" className="at-swatch" key={v} onClick={() => copyText(`var(${v})`, `已复制 var(${v})`)}>
              <span className="pair"><i style={{ background: a }} /><i style={{ background: b }} /></span>
              <span className="t">
                <code>{v}</code>
                <span>{n}</span>
                <span className="at-mono" style={{ fontSize: 10.5, color: 'var(--faint)' }}>{a} / {b}</span>
              </span>
            </button>
          ))}
        </div>

        <div className="at-grid2" style={{ marginTop: 14 }}>
          <div className="at-box">
            <div className="at-sec-h"><h2>字号</h2><span>Top {T.fontSizes.length} 取值</span></div>
            <div className="at-dist">
              {T.fontSizes.map(([k, n]) => (
                <div className="at-drow" key={k}><code>{k}</code><div className="at-bar"><i style={{ width: `${(n / maxFs) * 100}%` }} /></div><em>{n}</em></div>
              ))}
            </div>
            <p style={{ fontSize: 12, color: 'var(--muted)', marginTop: 10, lineHeight: 1.7 }}>
              目前全部写死，11 / 11.5 / 12 / 12.5 / 13 / 13.5 挤在 2.5px 范围里。建议收敛为 6 档：11 · 12 · 13 · 15 · 18 · 24。
            </p>
          </div>
          <div className="at-box">
            <div className="at-sec-h"><h2>圆角</h2><span>Top {T.radii.length} 取值</span></div>
            <div className="at-rad">
              {T.radii.slice(0, 10).map(([k]) => (
                <div key={k}><i style={{ borderRadius: parseFloat(k) > 50 ? 22 : k }} />{k}</div>
              ))}
            </div>
            <div className="at-dist" style={{ marginTop: 12 }}>
              {T.radii.slice(0, 6).map(([k, n]) => (
                <div className="at-drow" key={k}><code>{k}</code><div className="at-bar"><i style={{ width: `${(n / maxRd) * 100}%` }} /></div><em>{n}</em></div>
              ))}
            </div>
          </div>
        </div>

        <div className="at-grid2" style={{ marginTop: 14 }}>
          <div className="at-box">
            <div className="at-sec-h"><h2>阴影</h2><span>{T.shadows.length} 个令牌</span></div>
            <div className="at-shadow-s">
              {T.shadows.map(([v, val, use]) => <div key={v} style={{ boxShadow: val }}><code>{v}</code>{use}</div>)}
            </div>
            <div className="at-sec-h" style={{ marginTop: 20 }}><h2>字体</h2></div>
            <p style={{ font: '15px var(--font-sans)', margin: 0 }}>思维燃烧 NoefLare Aa 123 <span className="at-mono" style={{ fontSize: 11, color: 'var(--faint)' }}>--font-sans</span></p>
            <p style={{ font: '13px var(--font-mono)', marginTop: 6 }}>work.propose() 0123 <span style={{ fontSize: 11, color: 'var(--faint)' }}>--font-mono</span></p>
          </div>
          <div className="at-box">
            <div className="at-sec-h"><h2>写死在令牌之外的值</h2><span>令牌被引用 {T.hard.varUses} 次</span></div>
            <div className="at-statrow" style={{ gridTemplateColumns: '1fr 1fr' }}>
              <div className="at-stat warn"><b>{T.hard.hex}</b><span>处十六进制颜色</span></div>
              <div className="at-stat warn"><b>{T.hard.rgba}</b><span>处 rgba 颜色</span></div>
            </div>
            <table className="at-table" style={{ marginTop: 12 }}>
              <colgroup><col style={{ width: 96 }} /><col style={{ width: 54 }} /><col /></colgroup>
              <tbody>
                {T.hard.examples.map(([v, n, t]) => (
                  <tr key={v}>
                    <td><span style={{ display: 'inline-block', width: 10, height: 10, borderRadius: 3, background: v, border: '1px solid var(--line)', marginRight: 6, verticalAlign: -1 }} /><span className="f">{v}</span></td>
                    <td>{n} 处</td>
                    <td>{t}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </>
    )
  }

  const renderFeature = () => (
    <>
      <p className="at-lead">
        按创作流程排列的全部功能。每个功能写清楚：从哪进入、出现在哪个区域、前端哪个文件、调用了哪些内核接口。<b>内核的 {A.API.length} 个接口有 {A.API.length - uncoveredApis.length} 个能在下表找到归属</b>。AI 相关功能标注了 Shape of AI 的交互模式名。
      </p>
      <div className="at-stepper">
        {A.STAGES.map(([k, n]) => (
          <button type="button" key={k} onClick={() => document.getElementById('st-' + k)?.scrollIntoView({ behavior: 'smooth', block: 'start' })}>
            {n} · {A.features.filter(f => f.stage === k).length}
          </button>
        ))}
      </div>
      {A.STAGES.map(([k, n]) => {
        const list = A.features.filter(f => f.stage === k)
        return (
          <React.Fragment key={k}>
            <div className="at-sec-h" id={'st-' + k}><h2>{n}</h2><span>{list.length} 个功能</span></div>
            <table className="at-table">
              <colgroup><col style={{ width: '27%' }} /><col style={{ width: '15%' }} /><col style={{ width: '19%' }} /><col style={{ width: '25%' }} /><col style={{ width: '14%' }} /></colgroup>
              <thead><tr><th>功能</th><th>在哪</th><th>前端文件</th><th>内核接口</th><th>AI 交互模式</th></tr></thead>
              <tbody>
                {list.map(f => (
                  <tr key={f.id} className="click" onClick={() => openEntity(f.id)}>
                    <td>
                      <b>{f.name} {f.line !== 'own' && <Badge line={f.line} />}</b>
                      <span className="key">{f.key}</span>
                      <div className="desc">{f.what}</div>
                    </td>
                    <td><div className="chips">{f.regions.map(r => <EntityChip key={r} id={r} onOpen={openEntity} />)}</div></td>
                    <td><div className="chips">{f.files.map(p => <span key={p} className="at-chip api">{p.replace(/^web\/|^electron\/|^hearth\/src\//, '')}</span>)}</div></td>
                    <td><div className="chips">{f.api.length ? f.api.map(a => <span key={a} className="at-chip api">{a}</span>) : <span style={{ color: 'var(--faint)' }}>纯前端</span>}</div></td>
                    <td>{f.soai ? <ExtChip href={soaiUrl(f.soai)} label={soaiName(f.soai)} /> : <span style={{ color: 'var(--faint)' }}>—</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </React.Fragment>
        )
      })}
    </>
  )

  const renderRuntime = () => {
    const maxLoc = Math.max(1088, ...A.mods.map(m => m.loc || 0), ...A.shells.map(s => s.loc || 0))
    const MiniCard = ({ e }) => (
      <button type="button" className="at-mc" onClick={() => openEntity(e.id)}>
        <span className="at-ct">
          <b>{e.name}</b>
          {e.line !== 'own' && <Badge line={e.line} />}
          {e.health !== 'ok' && <Health h={e.health} />}
        </span>
        <span className="at-term">{e.term}</span>
        <p>{e.what}</p>
        {e.loc > 0 && (
          <>
            <div className={'at-loc' + (e.loc >= 800 ? ' big' : '')}><i style={{ width: `${Math.min(1, e.loc / maxLoc) * 100}%` }} /></div>
            <small style={{ fontSize: 11, color: 'var(--faint)' }}>{e.loc} 行</small>
          </>
        )}
      </button>
    )
    const cordisVer = A.upstream.find(u => u.name === 'Cordis')?.ver || '4.0'
    const electronVer = A.upstream.find(u => u.name === 'Electron')?.ver || ''
    return (
      <>
        <p className="at-lead">
          NoefLare 前后端统一采用“<b>极薄底座壳 + 声明式插件</b>”架构：前端是 <b>Workbench 底座（{A.mods.length} 个核心模块）+ {A.uiPlugins?.length || 0} 个界面插件</b>，后端是 <b>Cordis {cordisVer} 微内核（18 个底座服务 + {A.plugins?.length || 0} 个内核插件）</b>。每个插件占用的插槽与配对关系均由构建脚本实时扫描生成。
        </p>
        <div className="at-sec-h" id="rt-mod"><h2>前端工作台底座（Workbench Shell）</h2><span>{A.mods.length} 个模块 · 只管插槽、防闪屏分栏、状态与通信桥，不硬编码具体业务</span></div>
        <div className="at-mini-cards">{A.mods.map(e => <MiniCard key={e.id} e={e} />)}</div>

        {(A.uiPlugins?.length || 0) > 0 && (
          <>
            <div className="at-sec-h" id="rt-uiplugin">
              <h2>前端界面插件（UI Plugins）</h2>
              <span>{A.uiPlugins.length} 个插件 · 通过 registerUIPlugin() 挂载到工作台插槽，与后端 Cordis 插件配对</span>
            </div>
            <div className="at-mini-cards">
              {A.uiPlugins.map(p => (
                <button type="button" className="at-mc" key={p.id} onClick={() => openEntity(p.id)}>
                  <span className="at-ct"><b>{p.name}</b><Health h={p.health} /></span>
                  <span className="at-term">{p.term}</span>
                  <p>{p.what}</p>
                  <small style={{ fontSize: 11, color: 'var(--faint)' }}>
                    插槽：{p.slots?.join(' · ') || '—'}{p.kernelPlugins?.length ? ` ｜ 配对内核：${p.kernelPlugins.map(k => k.replace(/^plugin-/, '')).join('、')}` : ''}
                  </small>
                </button>
              ))}
            </div>
          </>
        )}

        {(A.plugins?.length || 0) > 0 && (
          <>
            <div className="at-sec-h" id="rt-plugin">
              <h2>Cordis 内核垂直插件</h2>
              <span>{A.plugins.length} 个自包含插件 · 每个插件独立拥有 RPC 接口 + Agent 工具 + 提示词段落</span>
            </div>
            <div className="at-mini-cards">
              {A.plugins.map(p => (
                <button type="button" className="at-mc" key={p.id} onClick={() => openEntity(p.id)}>
                  <span className="at-ct"><b>{p.name}</b><Health h={p.health} /></span>
                  <span className="at-term">{p.term}</span>
                  <p>{p.what}</p>
                  <small style={{ fontSize: 11, color: 'var(--faint)' }}>
                    依赖 {p.inject.length} 个服务 · {p.rpcs?.length || 0} 个 RPC · {p.tools?.length || 0} 个工具
                  </small>
                </button>
              ))}
            </div>
          </>
        )}

        <div className="at-sec-h" id="rt-svc">
          <h2>Hearth 内核：底座服务与插件依赖图</h2>
          <span>悬停查看：<span style={{ color: 'var(--atlas-vendor)' }}>蓝线 = 它依赖谁</span>，<span style={{ color: 'var(--point)' }}>红线 = 谁依赖它</span>；虚线框是垂直特性插件</span>
        </div>
        {liveFibers && (
          <div className="nf-atlas-fiber-bar">
            <b>● Cordis {liveFibers.cordisVersion} 实时运行中</b>
            <span>{liveFibers.activeFibers} / {liveFibers.totalFibers} 个插件协程（Fiber）激活</span>
            <span>· {liveFibers.activeEffects} 个可逆副作用（EffectMeta）托管中</span>
            <span className="at-term">kernel.fibers</span>
          </div>
        )}
        <ServiceGraph onOpen={openEntity} />
        <div className="at-note" style={{ marginTop: 10 }}>
          <span>ⓘ</span>
          <span><b>Cordis 微内核隔离边界：</b>全部底座服务与垂直特性插件均通过 <span className="at-term">ctx.effect()</span> 管理可逆生命周期（支持 MCP 外部工具热插拔）。当前版本 {cordisVer}，运行 <span className="at-term">noe selftest</span> 即可一键执行 17 项端到端契约自检。</span>
        </div>

        <div className="at-sec-h" id="rt-tool"><h2>Agent 工具</h2><span>{A.tools.length} 个内置（支持 MCP 动态扩展）· Schemastery 强校验 · 只读工具支持并行批处理</span></div>
        <table className="at-table">
          <colgroup><col style={{ width: 165 }} /><col style={{ width: 175 }} /><col /><col style={{ width: 120 }} /></colgroup>
          <thead><tr><th>工具</th><th>所属插件</th><th>作用</th><th>风险与调度</th></tr></thead>
          <tbody>
            {A.tools.map(t => (
              <tr key={t.id} className="click" onClick={() => openEntity(t.id)}>
                <td><span className="f" style={{ color: 'var(--ink)' }}>{t.name}</span></td>
                <td><span className="at-term">{(t.plugin || '').replace(/^plugin-/, '')}</span></td>
                <td>{t.what}</td>
                <td>
                  <span className={`at-pill at-risk-${t.risk}`}>{{ read: '只读', propose: '提案', write: '写入' }[t.risk]}</span>
                  {t.parallel && <span className="at-pill" style={{ marginLeft: 4 }}>并行</span>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>

        <div className="at-sec-h" id="rt-skill"><h2>写作技能</h2><span>{A.skills.length} 个内置 · 四层覆盖顺序：工作区 &gt; 全局 &gt; 本机共享 &gt; 内置</span></div>
        <div className="at-mini-cards">{A.skills.map(e => <MiniCard key={e.id} e={e} />)}</div>

        <div className="at-sec-h" id="rt-model"><h2>模型通道</h2><span>{A.models.length} 个 · DeepSeek V4.1 / V4 Pro 与 Gemini 2.5/3.1/4 全系解锁 1M 自适应上下文窗口</span></div>
        <div className="at-mini-cards">{A.models.map(e => <MiniCard key={e.id} e={e} />)}</div>

        <div className="at-sec-h" id="rt-shell"><h2>外壳</h2><span>Electron {electronVer} · macOS Vision 原生助手 · 构建与图鉴扫描</span></div>
        <div className="at-mini-cards">{A.shells.map(e => <MiniCard key={e.id} e={e} />)}</div>
      </>
    )
  }

  const renderSource = () => {
    const ents = Object.values(ALL).filter(e => e.kind !== 'file')
    const used = {
      comp: A.comps.filter(c => c.cg).length,
      apg: A.comps.filter(c => c.apg).length,
      soai: A.features.filter(f => f.soai).length,
      curve: 1,
      motionlib: 3,
      icons: Object.keys(I).length,
    }
    const unit = { comp: '个组件', apg: '个组件', soai: '个功能', curve: '条曲线对照', motionlib: '个对比演示', icons: '类图标' }
    return (
      <>
        <p className="at-lead">
          哪些是别人的、哪些是我们的、别人更新了我们要不要跟、怎么跟。<b>“成熟方案”越多、“改编”越少，跟进上游就越轻松。</b>
        </p>
        <div className="at-lin4">
          {Object.entries(A.LINE).map(([k, v]) => (
            <div key={k}>
              <b>
                <span className={`at-ldot at-l-${k}`} />
                {v.name}
                <span style={{ marginLeft: 'auto', fontSize: 12, color: 'var(--faint)', fontWeight: 400 }}>
                  {ents.filter(e => e.line === k).length} 条
                </span>
              </b>
              <p>{v.desc}<br /><span style={{ color: 'var(--ink)' }}>跟进：</span>{v.follow}</p>
            </div>
          ))}
        </div>

        <div className="at-sec-h"><h2>外部来源</h2><span>{A.upstream.length} 个 · 版本号由构建脚本从 package.json 与 node_modules 实时读取</span></div>
        <table className="at-table">
          <colgroup><col style={{ width: 120 }} /><col style={{ width: 92 }} /><col style={{ width: 124 }} /><col style={{ width: 112 }} /><col style={{ width: 185 }} /><col style={{ width: 88 }} /><col /></colgroup>
          <thead><tr><th>来源</th><th>血统</th><th>锁定版本</th><th>接入方式</th><th>影响范围</th><th>状态</th><th>跟进方式</th></tr></thead>
          <tbody>
            {A.upstream.map(u => (
              <tr key={u.name}>
                <td><b>{u.name}</b></td>
                <td><Badge line={u.kind} /></td>
                <td className="f">{u.ver}</td>
                <td>{u.how}</td>
                <td className="f">{u.scope}</td>
                <td><span className={`at-pill ${u.state[0]}`}>{u.state[1]}</span></td>
                <td>
                  {u.plan}
                  {u.watch?.startsWith('http') && (
                    <><br /><a className="f" style={{ color: 'var(--atlas-vendor)', textDecoration: 'none' }} href={u.watch} target="_blank" rel="noreferrer">{u.watch.replace(/^https?:\/\//, '')} ↗</a></>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>

        <div className="at-sec-h"><h2>参考源</h2><span>只保留本页实际用到的外部权威站点</span></div>
        <div className="at-box" style={{ padding: 0 }}>
          {A.refs.map(r => (
            <div className="at-refrow" key={r.id}>
              <div>
                <b>{r.name}</b>
                <a href={r.url} target="_blank" rel="noreferrer">{r.url.replace('https://', '')} ↗</a>
              </div>
              <p><span style={{ color: 'var(--ink)', fontWeight: 600 }}>{r.role}。</span>{r.how}</p>
              <div className="cnt"><b>{used[r.usedFor]}</b> {unit[r.usedFor]}</div>
            </div>
          ))}
        </div>
      </>
    )
  }

  const renderFiles = () => {
    const big = 800
    const FileRow = ({ f }) => (
      <div className="at-frow">
        <code onClick={() => openEntity(f.id)} title={f.path}>{f.path}</code>
        <span className="lb">
          <span className={'at-loc' + (f.loc >= big ? ' big' : '')}><i style={{ width: `${Math.min(1, f.loc / 1400) * 100}%` }} /></span>
          <em>{f.loc}</em>
        </span>
        <span style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
          {f.owners.length ? f.owners.map(o => <EntityChip key={o} id={o} onOpen={openEntity} />) : <span className="at-pill warn">未归属</span>}
        </span>
        <span><Badge line={ALL[f.id].line} /></span>
      </div>
    )
    const dirOf = p =>
      p.startsWith('hearth/src/') ? 'hearth/src'
        : p.startsWith('hearth/') ? p.split('/').slice(0, 2).join('/')
          : p.startsWith('native/') ? 'native/mac'
            : p.split('/')[0]
    const dirs = [...new Set(A.files.map(f => dirOf(f.path)))]
    const role = {
      web: '前端界面', electron: '桌面外壳', 'hearth/src': 'Hearth 内核', 'hearth/skills': '写作技能',
      'hearth/Tools': '内核工具脚本', 'hearth/web': '内核网页入口', 'native/mac': 'macOS 原生助手', scripts: '构建脚本', atlas: '图鉴标注',
    }
    return (
      <>
        <p className="at-lead">
          仓库里全部 {A.files.length} 个源文件（不含 node_modules、vendor 与构建产物）——<b>{A.files.length - unownedFiles.length} / {A.files.length} 已归属</b>。红色条表示超过 {big} 行，是最容易“牵一发动全身”的文件。
        </p>
        <div style={{ marginBottom: 12 }}>
          <div className="at-seg">
            <button type="button" aria-pressed={fileSort === 'path'} onClick={() => setFileSort('path')}>按目录</button>
            <button type="button" aria-pressed={fileSort === 'size'} onClick={() => setFileSort('size')}>按行数</button>
          </div>
        </div>
        {fileSort === 'size' ? (
          <div className="at-flist">
            {[...A.files].sort((a, b) => b.loc - a.loc).map(f => <FileRow key={f.path} f={f} />)}
          </div>
        ) : (
          dirs.map(dir => {
            const fs = A.files.filter(f => dirOf(f.path) === dir)
            const sum = fs.reduce((n, f) => n + f.loc, 0)
            return (
              <div className="at-fgroup" key={dir}>
                <h3>{dir}/ <span>{role[dir] || ''} · {fs.length} 个文件 · {sum.toLocaleString()} 行</span></h3>
                <div className="at-flist">{fs.map(f => <FileRow key={f.path} f={f} />)}</div>
              </div>
            )
          })
        )}
      </>
    )
  }

  /* ---------- 详情抽屉 ---------- */
  const renderDrawerContent = e => {
    const fl = filesFor(e)
    const ownedFiles = filesOf[e.id]
    return (
      <>
        <div className="at-dhead">
          <div className="top">
            {KIND[e.kind]}<span>·</span><Badge line={e.line} /><Health h={e.health} />
            <button type="button" className="x" aria-label="关闭" onClick={() => setOpenId(null)}>×</button>
          </div>
          <h3>{e.name}</h3>
          {e.term && <span className="at-term">{e.term}</span>}
        </div>
        <div className="at-dbody">
          <div className="at-dsec"><h4>它是什么</h4><p>{e.what || e.plain}</p></div>
          {e.kind === 'feature' && <div className="at-dsec"><h4>入口</h4><p>{e.key}</p></div>}
          {e.kind === 'motion' && (
            <div className="at-dsec">
              <h4>参数</h4>
              <dl className="at-kv"><dt>时长</dt><dd>{e.dur}</dd><dt>曲线</dt><dd>{e.curve}</dd></dl>
            </div>
          )}
          {e.kind === 'tool' && (
            <div className="at-dsec">
              <h4>风险等级</h4>
              <p>{{ read: '只读：不改任何东西', propose: '提案：先出卡片，等你采纳', write: '写入：会直接修改，受协作权限约束' }[e.risk]}</p>
            </div>
          )}
          {fl.length > 0 && (
            <div className="at-dsec">
              <h4>对应文件</h4>
              <div className="at-files">{fl.map(([f, n], i) => <code key={i}>{f}<em>{n}</em></code>)}</div>
            </div>
          )}
          <div className="at-dsec">
            <h4>来源</h4>
            <dl className="at-kv">
              <dt>血统</dt><dd>{A.LINE[e.line].name} —— {A.LINE[e.line].desc}</dd>
              {e.src && <><dt>出处</dt><dd>{e.src}</dd></>}
              {e.ver && <><dt>版本</dt><dd className="at-mono" style={{ fontSize: 12 }}>{e.ver}</dd></>}
              {e.std && (
                <>
                  <dt>通用名</dt>
                  <dd style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                    {e.cg ? <ExtChip href={cgUrl(e.cg)} label={e.std} /> : e.std}
                    {e.apg && <ExtChip href={apgUrl(e.apg)} label="ARIA 规范" />}
                  </dd>
                </>
              )}
            </dl>
          </div>
          {e.tip && <div className="at-dsec"><h4>迭代备注</h4><div className="at-tip">{e.tip}</div></div>}

          {/* 关系区 */}
          {e.kind === 'region' && e.parent && ALL[e.parent] && (
            <div className="at-dsec"><h4>属于</h4><div className="at-rel"><EntityChip id={e.parent} onOpen={openEntity} /></div></div>
          )}
          {e.kind === 'region' && A.regions.some(r => r.parent === e.id) && (
            <div className="at-dsec"><h4>子区域</h4><div className="at-rel">{A.regions.filter(r => r.parent === e.id).map(r => <EntityChip key={r.id} id={r.id} onOpen={openEntity} />)}</div></div>
          )}
          {e.kind === 'region' && A.comps.some(c => c.usedIn.includes(e.id)) && (
            <div className="at-dsec"><h4>这里出现的组件</h4><div className="at-rel">{A.comps.filter(c => c.usedIn.includes(e.id)).map(c => <EntityChip key={c.id} id={c.id} onOpen={openEntity} />)}</div></div>
          )}
          {e.kind === 'region' && A.features.some(f => f.regions.includes(e.id)) && (
            <div className="at-dsec"><h4>在这里发生的功能</h4><div className="at-rel">{A.features.filter(f => f.regions.includes(e.id)).map(f => <EntityChip key={f.id} id={f.id} onOpen={openEntity} />)}</div></div>
          )}
          {e.kind === 'comp' && e.usedIn?.length > 0 && (
            <div className="at-dsec"><h4>出现在</h4><div className="at-rel">{e.usedIn.map(id => <EntityChip key={id} id={id} onOpen={openEntity} />)}</div></div>
          )}
          {e.kind === 'feature' && (
            <>
              {e.regions?.length > 0 && <div className="at-dsec"><h4>出现在</h4><div className="at-rel">{e.regions.map(id => <EntityChip key={id} id={id} onOpen={openEntity} />)}</div></div>}
              {e.api?.length > 0 && <div className="at-dsec"><h4>调用的内核接口（{e.api.length}）</h4><div className="at-rel">{e.api.map(a => <span key={a} className="at-chip api">{a}</span>)}</div></div>}
              {e.svc?.length > 0 && <div className="at-dsec"><h4>用到的内核服务</h4><div className="at-rel">{e.svc.map(id => <EntityChip key={id} id={id} onOpen={openEntity} />)}</div></div>}
              {e.soai && <div className="at-dsec"><h4>AI 交互模式（Shape of AI）</h4><div className="at-rel"><ExtChip href={soaiUrl(e.soai)} label={soaiName(e.soai)} /></div></div>}
            </>
          )}
          {e.kind === 'svc' && (
            <>
              {e.inject?.length > 0 && (
                <div className="at-dsec"><h4>依赖（inject）</h4><div className="at-rel">{e.inject.map(k => svcByName[k]?.id).filter(Boolean).map(id => <EntityChip key={id} id={id} onOpen={openEntity} />)}</div></div>
              )}
              {[...A.services, ...(A.plugins || [])].some(s => s.inject.includes(e.svc)) && (
                <div className="at-dsec"><h4>被哪些服务或插件依赖</h4><div className="at-rel">{[...A.services, ...(A.plugins || [])].filter(s => s.inject.includes(e.svc)).map(s => <EntityChip key={s.id} id={s.id} onOpen={openEntity} />)}</div></div>
              )}
              {A.features.some(f => f.svc.includes(e.id)) && (
                <div className="at-dsec"><h4>相关功能</h4><div className="at-rel">{A.features.filter(f => f.svc.includes(e.id)).map(f => <EntityChip key={f.id} id={f.id} onOpen={openEntity} />)}</div></div>
              )}
            </>
          )}
          {e.kind === 'uiplugin' && (
            <>
              {e.slots?.length > 0 && (
                <div className="at-dsec"><h4>挂载的工作台插槽</h4><div className="at-rel">{e.slots.map(s => <span key={s} className="at-chip api">{s}</span>)}</div></div>
              )}
              {e.kernelPlugins?.length > 0 && (
                <div className="at-dsec"><h4>配对的后端 Cordis 插件</h4><div className="at-rel">{e.kernelPlugins.map(k => 'p-' + k).filter(id => ALL[id]).map(id => <EntityChip key={id} id={id} onOpen={openEntity} />)}</div></div>
              )}
            </>
          )}
          {e.kind === 'plugin' && (
            <>
              {e.inject?.length > 0 && (
                <div className="at-dsec"><h4>注入底座服务（inject）</h4><div className="at-rel">{e.inject.map(k => svcByName[k]?.id).filter(Boolean).map(id => <EntityChip key={id} id={id} onOpen={openEntity} />)}</div></div>
              )}
              {e.tools?.length > 0 && (
                <div className="at-dsec"><h4>注册的 Agent 工具（{e.tools.length}）</h4><div className="at-rel">{e.tools.map(tn => 't-' + tn).filter(id => ALL[id]).map(id => <EntityChip key={id} id={id} onOpen={openEntity} />)}</div></div>
              )}
              {e.rpcs?.length > 0 && (
                <div className="at-dsec"><h4>暴露的 RPC 接口（{e.rpcs.length}）</h4><div className="at-rel">{e.rpcs.map(a => <span key={a} className="at-chip api">{a}</span>)}</div></div>
              )}
            </>
          )}
          {e.kind === 'tool' && e.plugin && ALL['p-' + e.plugin] && (
            <div className="at-dsec"><h4>所属 Cordis 特性插件</h4><div className="at-rel"><EntityChip id={'p-' + e.plugin} onOpen={openEntity} /></div></div>
          )}
          {e.kind === 'file' && e.owners?.length > 0 && (
            <div className="at-dsec"><h4>归属条目</h4><div className="at-rel">{e.owners.map(id => <EntityChip key={id} id={id} onOpen={openEntity} />)}</div></div>
          )}
          {e.kind === 'motion' && e.members?.length > 0 && (
            <div className="at-dsec">
              <h4>全部出处（{e.members.length} 处）</h4>
              <div className="at-members">{e.members.map((m, i) => <div key={i}>{m}</div>)}</div>
            </div>
          )}
          {ownedFiles?.length > 0 && e.kind !== 'file' && (
            <div className="at-dsec">
              <h4>归属到这里的源文件</h4>
              <div className="at-rel">
                {ownedFiles.map(f => (
                  <button type="button" key={f.id} className="at-chip api" onClick={() => openEntity(f.id)}>{f.path} · {f.loc}</button>
                ))}
              </div>
            </div>
          )}

          <div className="at-dsec">
            <h4>复制给 AI 的定位信息</h4>
            <div className="at-anchor">{anchorText(e)}</div>
          </div>
        </div>
        <div className="at-dfoot">
          <button type="button" className="at-btn at-btn-pri" onClick={() => copyText(anchorText(e))}>复制定位信息</button>
          <button type="button" className="at-btn at-btn-sec" onClick={() => setOpenId(null)}>关闭</button>
        </div>
      </>
    )
  }

  return (
    <div className={'nf-atlas' + (activeEntity ? ' has-drawer' : '')}>
      {!sidebarOpen && (
        <header className="nf-pane-head nf-gallery-head" aria-label="系统图鉴顶栏">
          <button type="button" className="nf-icon-btn" title="展开侧边栏 (⌘\)" onClick={onToggleSidebar}>
            <PanelLeft size={16} />
          </button>
          <span className="nf-gallery-head-title">系统图鉴</span>
        </header>
      )}

      <div className="at-page">
        <div className="at-head">
          <div>
            <h1>系统图鉴</h1>
            <p>
              NoefLare {A.meta.appVersion} · Hearth {A.meta.hearthVersion} · 自动扫描 {A.meta.fileCount} 个源文件、{A.meta.totalLoc.toLocaleString()} 行 · 更新于 {A.meta.generatedAt}
            </p>
          </div>
          <button
            type="button"
            className="at-kbtn"
            onClick={() => { setPalOpen(true); setPalQ(''); requestAnimationFrame(() => palInputRef.current?.focus()) }}
          >
            <Search size={14} /><span>搜索任何东西</span><kbd>⌘K</kbd>
          </button>
        </div>

        <nav className="at-stabs" aria-label="图鉴分区">
          {TABS.map((t, i) => t === '|' ? (
            <span key={'sep' + i} className="at-ssep" />
          ) : (
            <button
              type="button"
              key={t[0]}
              className="at-stab"
              aria-pressed={tab === t[0]}
              onClick={() => switchTab(t[0])}
            >
              {t[1]}{t[2] != null && <small>{t[2]}</small>}
            </button>
          ))}
        </nav>

        <section className="at-stage" ref={stageRef}>
          {tab === 'overview' && renderOverview()}
          {tab === 'map' && renderMap()}
          {tab === 'comp' && renderComp()}
          {tab === 'motion' && renderMotion()}
          {tab === 'token' && renderToken()}
          {tab === 'feature' && renderFeature()}
          {tab === 'runtime' && renderRuntime()}
          {tab === 'source' && renderSource()}
          {tab === 'files' && renderFiles()}
        </section>
      </div>

      <aside className={'at-drawer' + (activeEntity ? ' open' : '')} aria-label="条目详情">
        {activeEntity && renderDrawerContent(activeEntity)}
      </aside>

      {palOpen && (
        <div className="nf-atlas-pal-mask" onClick={e => { if (e.target === e.currentTarget) setPalOpen(false) }}>
          <div className="nf-atlas-pal">
            <input
              ref={palInputRef}
              value={palQ}
              onChange={e => setPalQ(e.target.value)}
              placeholder="搜索区域、组件、动效、功能、服务、文件…"
              autoComplete="off"
              spellCheck={false}
            />
            <div className="nf-atlas-pal-list">
              {palResults.length ? palResults.map((e, idx) => (
                <button
                  type="button"
                  key={e.id}
                  className={'nf-atlas-pal-item' + (idx === palIdx ? ' on' : '')}
                  onMouseEnter={() => setPalIdx(idx)}
                  onClick={() => { setPalOpen(false); openEntity(e.id) }}
                >
                  <small>{KIND[e.kind]}</small>
                  <span><b>{e.name}</b><span className="at-term">{e.term || ''}</span></span>
                  <Badge line={e.line} />
                </button>
              )) : (
                <div style={{ padding: 20, color: 'var(--faint)', textAlign: 'center' }}>没有匹配</div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
