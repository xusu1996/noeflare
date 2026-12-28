import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react'
import { PanelLeft, Search, Sun, Moon } from 'lucide-react'
import { ATLAS as A } from './atlas-data.js'
import { BrandMark } from '../web/BrandMark.jsx'
import { createSplashCanvasLoop, getSplashPrefs, resolveSplashDark } from '../web/splash-themes.js'

/* =========================================================================
   构建统一条目字典与覆盖率校验（启动时计算一次）
   ========================================================================= */
const KIND = {
  ...Object.fromEntries(Object.entries(A.CATS).map(([k, v]) => [k, v.name])),
  brick: '业务积木',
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
put('store', A.stores || [])
put('shell', A.shells)
put('brick', (A.verticalBricks || []).map(b => ({
  ...b,
  term: b.tag || '全栈业务积木',
  files: [...new Set([
    ...(b.uiPlugins || []).map(id => ALL[id]?.file),
    ...(b.kernelPlugins || []).map(id => ALL[id]?.file),
    ...(b.services || []).map(id => ALL[id]?.file),
    ...(b.stores || []).map(id => ALL[id]?.file),
  ].filter(Boolean))].map(f => [f, '']),
})))

const hotspotFileOwners = new Set((A.hotspots || []).map(([id]) => id))
const filesOf = {}
A.files.forEach(f => {
  const id = 'file:' + f.path
  f.id = id
  f.owners.forEach(o => (filesOf[o] = filesOf[o] || []).push(f))
  const first = ALL[f.owners[0]]
  const isFlagged = hotspotFileOwners.has(id) || f.owners.some(o => hotspotFileOwners.has(o))
  ALL[id] = {
    kind: 'file',
    id,
    name: f.path.split('/').pop(),
    term: f.path,
    loc: f.loc,
    owners: f.owners,
    line: first?.line === 'adapt' ? 'adapt' : 'own',
    health: isFlagged ? 'mess' : 'ok',
    what: f.owners.length
      ? `${f.loc} 行。归属：${f.owners.map(o => ALL[o]?.name || o).join('、')}。`
      : `${f.loc} 行。尚未归属到任何条目（可在 atlas/curated.mjs 的 fileOwners 中登记）。`,
  }
})

const svcByName = Object.fromEntries(A.services.filter(s => !s.anon).map(s => [s.svc, s]))
const BRAIN_META = {
  left:  { label: '左半脑 · 创作数据', short: '左脑', cls: 'left', desc: '炉心左半脑 · 本地创作数据底座（断网可用）' },
  right: { label: '右半脑 · Noe 智能体', short: '右脑', cls: 'right', desc: '炉心右半脑 · Noe 智能体与扩展引擎' },
  base:  { label: '通信与安全基座', short: '基座', cls: 'base', desc: '炉心底座 · 通信总线、权限与 OS 沙箱' },
}

const TAB_OF = item => {
  if (!item) return 'overview'
  if (item.kind === 'brick') return 'runtime'
  if (item.kind === 'file') return 'ledger'
  if (item.kind === 'shell' && item.role === 'dev') return 'ledger'
  return A.CATS[item.kind]?.tab || 'overview'
}

const apiCovered = new Set(A.features.flatMap(f => f.api))
const uncoveredApis = A.API.filter(a => !apiCovered.has(a))
const unownedFiles = A.files.filter(f => !f.owners.length || !f.owners.every(o => ALL[o]))
const transitionMembers = A.motions.filter(m => !m.mk).reduce((n, m) => n + (m.members?.length || 0), 0)
const keyframeMembers = A.motions.filter(m => m.mk === 'keyframes').reduce((n, m) => n + (m.members?.length || 0), 0)
const mappedRegionsAll = new Set([
  ...A.mapStates.flatMap(s => [
    ...(s.boxes || []).map(b => b[0]),
    ...(s.canvasModes || []).flatMap(cm => (cm.boxes || []).map(b => b[0])),
  ]),
  ...(A.mapOverlays || []).map(ov => ov.id),
])
const runtimeShells = A.shells.filter(s => s.role !== 'dev')
const devShells = A.shells.filter(s => s.role === 'dev')

const TABS = [
  ['overview', '架构全景'],
  ['map', '界面地图', A.regions.length],
  ['visual', '视觉系统'],
  ['feature', '功能链路', A.features.length],
  ['runtime', '内核与外壳'],
  ['ledger', '工程账本'],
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
  'c-nav': { h: 155, html: `<div style="width:236px;background:var(--sidebar-bg);padding:8px;border-radius:12px;display:flex;flex-direction:column;gap:2px"><button class="nf-nav-item">${svg('pen', 16)}<span>新对话</span><small>⌘N</small></button><button class="nf-nav-item active">${svg('grid', 16)}<span>资料空间</span><span class="nf-nav-count">24</span></button><button class="nf-nav-item">${svg('book', 16)}<span>语料库</span><span class="nf-nav-count">318</span></button></div>` },
  'c-tab': { h: 96, html: `<div style="display:flex;gap:4px;background:var(--sidebar-bg);padding:7px 8px;border-radius:10px;width:440px;height:44px;align-items:center"><div class="nf-tab active"><button class="nf-tab-main">${svg('msg', 13)}<span class="nf-tab-label">选题讨论</span></button><button class="nf-tab-x">${svg('x', 12)}</button></div><div class="nf-tab"><button class="nf-tab-main">${svg('file', 13)}<span class="nf-tab-label">AI 时代的稀缺</span></button><button class="nf-tab-x">${svg('x', 12)}</button></div><div class="nf-tab"><button class="nf-tab-main">${svg('globe', 13)}<span class="nf-tab-label">少数派</span></button><button class="nf-tab-x">${svg('x', 12)}</button></div></div>` },
  'c-seg': { h: 120, html: `<div class="colx"><div class="nf-seg" role="group"><button aria-pressed="true">跟随系统</button><button aria-pressed="false">浅色</button><button aria-pressed="false">深色</button></div><div class="lab">SegmentedControl · 设置</div></div><div class="colx"><div class="nf-seg is-icon" role="group"><button aria-pressed="true">${svg('grid', 15)}</button><button aria-pressed="false">${svg('file', 15)}</button></div><div class="lab">.nf-seg.is-icon · 资料空间</div></div><div class="colx"><div class="nf-seg" role="group"><button aria-pressed="true">温润胶囊</button><button aria-pressed="false">极简清单</button></div><div class="lab">SegmentedControl · 语料匣</div></div>`, script: `document.querySelectorAll('button[aria-pressed]').forEach(b=>b.onclick=()=>{b.parentNode.querySelectorAll('button').forEach(x=>x.setAttribute('aria-pressed',x===b))})` },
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
  'c-interaction': { wide: true, h: 245, html: `<div class="noe-modal noe-ui" style="position:static;margin:0;width:410px;padding:14px 16px;display:block"><div class="noe-row">${svg('sparkles', 15)}<strong>确认执行此操作</strong><i style="flex:1"></i></div><p style="margin:8px 0 6px;font-size:12.5px">请求在当前工作区运行只读检查脚本</p><small>shell.exec</small><pre style="margin:6px 0 10px;font-size:11px;padding:7px 9px">{ "command": "ls -la" }</pre><div class="noe-row"><small>待处理 1 项</small><i style="flex:1"></i><button class="noe-btn"><span>拒绝</span></button><button class="noe-btn"><span>本会话始终允许</span></button><button class="noe-btn noe-solid"><span>允许执行</span></button></div></div>` },
  'c-todo': { h: 165, html: `<div class="nf-todo-sec" style="width:320px;margin:0"><button type="button" class="nf-todo-head" aria-expanded="true">${svg('chev', 12, 'nf-trace-caret open')}<span>任务进展</span><span class="nf-ring-wrap"><span style="font-size:11px;color:var(--muted)">2/3 步</span></span></button><div class="nf-todo-list"><div class="nf-todo-row is-done"><span class="nf-todo-ico">${svg('check', 12)}</span><span>检索相关语料与旧稿</span></div><div class="nf-todo-row is-in_progress"><span class="nf-todo-ico"><span class="nf-live-dot"></span></span><span>生成词级差异修改提案</span></div><div class="nf-todo-row is-pending"><span class="nf-todo-ico" style="opacity:.45">○</span><span>核查全文引用出处</span></div></div></div>`, script: `const h=document.querySelector('.nf-todo-head'),l=document.querySelector('.nf-todo-list'),c=h.querySelector('.nf-trace-caret');h.onclick=()=>{const open=!l.hidden;l.hidden=open;h.setAttribute('aria-expanded',String(!open));c.classList.toggle('open',!open)}` },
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
  const productStyle = document.getElementById('nf-product-css')
  if (productStyle) {
    cachedHostCss = productStyle.textContent || ''
    return cachedHostCss
  }
  const styles = [...document.head.querySelectorAll('style')]
    .filter(s => s.id !== 'nf-atlas-css')
    .map(s => s.textContent || '')
    .filter(txt => !txt.includes('html.nf-booting') && !txt.includes('.nf-atlas'))
  cachedHostCss = styles.join('\n')
  return cachedHostCss
}

let toastTimer = 0
function showToast(msg) {
  const el = document.getElementById('toast')
  if (!el) return
  el.textContent = msg
  el.classList.add('show')
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => el.classList.remove('show'), 2200)
}

function legacyCopy(text) {
  const ta = document.createElement('textarea')
  ta.value = text
  ta.setAttribute('readonly', '')
  ta.style.position = 'fixed'
  ta.style.opacity = '0'
  document.body.appendChild(ta)
  ta.select()
  let ok = false
  try { ok = document.execCommand('copy') } catch {}
  ta.remove()
  return ok
}

function copyText(text, msg = '已复制，粘贴给 AI 即可定位') {
  if (navigator.clipboard?.writeText) {
    navigator.clipboard.writeText(text)
      .then(() => showToast(msg))
      .catch(() => {
        if (legacyCopy(text)) showToast(msg)
      })
    return
  }
  if (legacyCopy(text)) showToast(msg)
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
      <div style={{ position: 'relative', zIndex: 2, flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 6, pointerEvents: 'none' }}>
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
      <div className={'at-splash-bar' + (dark ? '' : ' light')} style={{ position: 'relative', zIndex: 3 }}>
        <button type="button" onClick={() => setEye(e => e === 'rest' ? 'wake' : 'rest')}>{eye === 'rest' ? '禅意闭目' : '唤醒睁眼'}</button>
        <button type="button" onClick={() => setDark(v => !v)}>{dark ? '墨夜深色' : '宣纸浅色'}</button>
        <button type="button" onClick={() => window.__replayNoefLareSplash?.({ eye, theme: dark ? 'dark' : 'light' })}>全屏预览</button>
      </div>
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
          const brainKey = n.anon ? 'right' : (n.brain || A.serviceBrain?.[n.svc] || 'base')
          const cls = 'gnode' + (n.anon ? ' anon' : ` brain-${brainKey}`) + (hovered === n.id ? ' on' : inDeps.has(n.id) ? ' dep' : outUsers.has(n.id) ? ' user' : '')
          const stripeColor = brainKey === 'left' ? 'var(--atlas-adapt)' : brainKey === 'right' ? 'var(--atlas-own)' : 'var(--atlas-vendor)'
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
              <rect className="bbar" x="0" y="6" width="3.5" height={layout.NH - 12} rx="1.75" fill={stripeColor} />
              <text x="12" y="17">{n.name}</text>
              <text className="sub" x="12" y="31">{n.anon ? `插件 · ${n.inject.length} 个依赖` : `ctx.${n.svc}`}</text>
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
    case 'r-partner-dock': return <><Wire x={2} y={24} w={26} h={52} r={6} /><Wire x={30} y={24} w={26} h={52} r={6} /><Wire x={59} y={28} w={7} h={44} r={6} /><Wire x={91} y={26} w={6} h={48} r={6} /></>
    case 'r-work-session': return <><Wire x={6} y={8} w={88} h={5} r={6} /><Wire x={6} y={20} w={64} h={8} r={8} /><Wire x={22} y={34} w={72} h={10} r={8} /><Wire x={6} y={50} w={80} h={16} r={10} style={{ background: 'var(--ok-bg)' }} /><Wire x={6} y={76} w={88} h={16} r={10} style={{ background: 'var(--panel)', border: '1px solid var(--line)', opacity: 1 }} /></>
    case 'r-work-preview': return <><Wire x={12} y={8} w={76} h={84} r={12} style={{ background: 'var(--panel)', border: '1px solid var(--line)', opacity: 1 }} /><Wire x={22} y={18} w={46} h={7} />{[32, 41, 50, 59, 68].map(y => <Wire key={y} x={22} y={y} w={y % 2 ? 56 : 48} h={3} />)}<Wire x={50} y={79} w={16} h={7} r={6} /><Wire x={69} y={79} w={14} h={7} r={6} style={{ background: 'color-mix(in srgb,var(--point) 30%,var(--line))' }} /></>
    case 'r-home': return <><Wire x={45} y={10} w={10} h={16} r={99} style={{ background: 'color-mix(in srgb,var(--point) 30%,var(--line))' }} /><Wire x={5} y={46} w={90} h={44} r={12} style={{ background: 'var(--panel)', border: '1px solid var(--line)', opacity: 1 }} /></>
    case 'r-thread': return <><Wire x={30} y={12} w={64} h={6} /><Wire x={6} y={26} w={50} h={5} /><Wire x={6} y={35} w={80} h={4} /><Wire x={6} y={42} w={74} h={4} /><Wire x={6} y={54} w={86} h={28} r={8} style={{ background: 'var(--ok-bg)' }} /></>
    case 'r-floatbar': return <><Wire x={2} y={18} w={34} h={64} r={99} /><Wire x={56} y={18} w={42} h={64} r={99} /></>
    case 'r-canvas': return <><Wire x={8} y={8} w={60} h={5} />{[20, 27, 34, 41, 51, 58, 65, 72].map(y => <Wire key={y} x={8} y={y} w={y % 3 ? 82 : 70} h={2.6} />)}</>
    case 'r-spacefloat': return <Wire x={4} y={22} w={92} h={56} r={14} style={{ background: 'var(--panel)', border: '1px solid var(--line)', opacity: 1 }} />
    case 'r-library': return <><Wire x={6} y={8} w={88} h={4} r={6} />{[18, 36, 54, 72].map(y => <Wire key={y} x={6} y={y} w={88} h={14} r={12} style={{ background: 'var(--panel)', border: '1px solid var(--line)', opacity: 1 }} />)}</>
    case 'r-gallery': return <><Wire x={3} y={8} w={20} h={6} />{[0, 1, 2, 3].map(c => <Wire key={c} x={3 + c * 24} y={24} w={21} h={64} r={10} style={{ background: 'var(--pale)', opacity: 1 }} />)}</>
    case 'r-browser': return <><Wire x={2} y={4} w={96} h={6} r={6} /><Wire x={0} y={12} w={40} h={0.8} style={{ background: 'var(--point)' }} /><Wire x={6} y={22} w={50} h={5} /><Wire x={6} y={32} w={86} h={3} /><Wire x={6} y={38} w={80} h={3} /></>
    case 'r-artifact': return <><Wire x={2} y={4} w={96} h={6} r={6} /><Wire x={8} y={18} w={84} h={56} r={10} style={{ background: 'var(--pale)', border: '1px solid var(--line)', opacity: 1 }} /><Wire x={34} y={40} w={32} h={10} r={6} style={{ background: 'color-mix(in srgb,var(--atlas-vendor) 24%,var(--line))' }} /><Wire x={12} y={80} w={26} h={6} r={99} /><Wire x={42} y={80} w={22} h={6} r={99} /></>
    case 'r-overlays': return <>{[14, 30, 46, 62].map(y => <Wire key={y} x={8} y={y} w={70} h={9} />)}</>
    case 'r-settings': return <><Wire x={4} y={14} w={22} h={72} /><Wire x={32} y={16} w={50} h={8} /><Wire x={32} y={34} w={60} h={6} /><Wire x={32} y={48} w={56} h={6} /></>
    case 'r-findbar': return <><Wire x={4} y={24} w={30} h={52} r={6} /><Wire x={38} y={24} w={30} h={52} r={6} /><Wire x={72} y={24} w={12} h={52} r={6} /></>
    case 'r-splash': return <><Wire x={42} y={22} w={16} h={32} r={99} style={{ background: 'color-mix(in srgb,var(--point) 36%,var(--line))', opacity: 1 }} /><Wire x={34} y={66} w={32} h={8} /></>
    case 'r-onboarding': return <><Wire x={26} y={14} w={48} h={72} r={12} style={{ background: 'var(--panel)', border: '1px solid var(--line)', opacity: 1 }} /><Wire x={36} y={30} w={28} h={9} /><Wire x={34} y={50} w={32} h={10} r={6} /><Wire x={38} y={68} w={24} h={10} r={6} style={{ background: 'color-mix(in srgb,var(--point) 30%,var(--line))' }} /></>
    case 'r-cmdpal': return <><Wire x={12} y={14} w={76} h={16} r={6} style={{ background: 'var(--pale)', opacity: 1 }} />{[38, 54, 70].map(y => <Wire key={y} x={12} y={y} w={76} h={10} />)}</>
    case 'r-capture-overlay': return <><Wire x={10} y={18} w={80} h={64} r={10} style={{ border: '1.5px dashed var(--point)', background: 'transparent', opacity: 1 }} /><Wire x={18} y={34} w={60} h={10} /><Wire x={18} y={52} w={46} h={10} /></>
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
  if (['svc', 'plugin', 'uiplugin', 'tool', 'skill', 'model', 'store'].includes(e.kind)) return [[e.file, '']]
  if (e.kind === 'brick') return e.files || []
  if (e.kind === 'motion') {
    const uniq = [...new Set((e.members || []).map(m => m.split(/\s+/)[0].replace(/:.*/, '')).filter(Boolean))]
    return uniq.map(f => [f.includes('/') ? f : 'web/' + f, ''])
  }
  if (e.kind === 'file') return [[e.term, `${e.loc} 行`]]
  return e.files || []
}

function physicalScopeOf(e) {
  if (!e) return ''
  if (['region', 'comp', 'motion', 'token', 'mod', 'uiplugin'].includes(e.kind)) return '网页工作台（Web 前端界面进程）'
  if (e.kind === 'shell') return e.role === 'dev' ? '开发与构建脚手架（日常运行期不驻留）' : '桌面外壳层（Electron 主进程 / 原生识字助手）'
  if (e.kind === 'svc') return BRAIN_META[e.brain || A.serviceBrain?.[e.svc] || 'base']?.desc || '炉心后端（Hearth · Cordis 微内核）'
  if (e.kind === 'plugin') return '炉心后端 · Cordis 垂直特性插件'
  if (e.kind === 'tool' || e.kind === 'skill') return '炉心右半脑 · Noe 智能体工具与技能'
  if (e.kind === 'model') return '外部世界接口 · 大模型推理通道'
  if (e.kind === 'store') return '本地硬盘开放数据层（纯开放格式）'
  if (e.kind === 'brick') return `全栈业务积木（${BRAIN_META[e.brain || 'base']?.label || '横跨前后端'}）`
  if (e.kind === 'feature') return '端到端功能链路（前端 → IPC/noe-1 → 炉心）'
  return '工程源码'
}

function anchorText(e) {
  if (!e) return ''
  const fl = filesFor(e).map(([f, n]) => f + (n ? ` (${n})` : '')).join('；')
  const scope = physicalScopeOf(e)
  const relParts = []
  if (e.kind === 'region' && e.parent && ALL[e.parent]) {
    relParts.push(`属于：${ALL[e.parent].name} ${ALL[e.parent].term}`)
  } else if (e.kind === 'feature') {
    const regs = (e.regions || []).filter(r => ALL[r]).map(r => `${ALL[r].name} ${ALL[r].term}`).join('；')
    if (regs) relParts.push(`界面区域：${regs}`)
    if (e.api?.length) relParts.push(`通信接口：${e.api.join(', ')}`)
    const svcs = (e.svc || []).filter(id => ALL[id]).map(id => `${ALL[id].name}(${ALL[id].term})`).join('；')
    if (svcs) relParts.push(`炉心服务：${svcs}`)
  } else if (e.kind === 'comp') {
    const used = (e.usedIn || []).filter(r => ALL[r]).map(r => `${ALL[r].name} ${ALL[r].term}`).join('；')
    if (used) relParts.push(`出现在：${used}`)
  } else if (e.kind === 'motion') {
    relParts.push(`参数：${e.dur} · ${e.curve}`)
    relParts.push(`出处：${(e.members || []).slice(0, 8).join('；')}${(e.members?.length || 0) > 8 ? ` 等共 ${e.members.length} 处` : ''}`)
  } else if (e.kind === 'plugin') {
    if (e.rpcs?.length) relParts.push(`RPC 接口：${e.rpcs.join(', ')}`)
    if (e.tools?.length) relParts.push(`Agent 工具：${e.tools.join(', ')}`)
  } else if (e.kind === 'svc') {
    if (e.inject?.length) relParts.push(`依赖 inject：${e.inject.join(', ')}`)
  } else if (e.kind === 'brick') {
    const frontNames = (e.uiPlugins || []).map(id => ALL[id]?.name).filter(Boolean)
    const backNames = (e.kernelPlugins || []).map(id => ALL[id]?.name).filter(Boolean)
    if (frontNames.length) relParts.push(`前端模块：${frontNames.join('、')}`)
    if (backNames.length) relParts.push(`后端插件：${backNames.join('、')}`)
  }
  const rel = relParts.length ? '\n' + relParts.join('\n') : ''
  return `[${e.name} · ${e.term || ''}]\n物理归属：${scope}\n类别：${KIND[e.kind]} ｜ 血统：${A.LINE[e.line].name} ｜ 状态：${A.HEALTH[e.health]}${rel}\n文件：${fl || '—'}`
}

/* =========================================================================
   主视图组件：AtlasView（系统图鉴 2.0）
   ========================================================================= */
export function AtlasView({ sidebarOpen, onToggleSidebar }) {
  const [tab, setTab] = useState('overview')
  const [visualSub, setVisualSub] = useState('comp')       // 'comp' | 'motion' | 'token'
  const [ledgerSub, setLedgerSub] = useState('health')     // 'health' | 'source' | 'files'
  const [openId, setOpenId] = useState(null)
  const [lens, setLens] = useState('all')                  // 首页数据流透视透镜
  const [mapState, setMapState] = useState('desk')
  const [canvasMode, setCanvasMode] = useState('work')     // 'work' | 'web' | 'artifact' | 'newtab'
  const [activeOverlay, setActiveOverlay] = useState('')   // '' | overlay region id
  const [showSubRegions, setShowSubRegions] = useState(true)
  const [mapHover, setMapHover] = useState(null)
  const [featFilter, setFeatFilter] = useState('all')      // 'all' | 'left' | 'right' | 'front'
  const [runtimeDetails, setRuntimeDetails] = useState({ tools: false, skills: false, models: false, mods: false, stores: false })
  const [fileSort, setFileSort] = useState('path')
  const [palOpen, setPalOpen] = useState(false)
  const [palQ, setPalQ] = useState('')
  const [palIdx, setPalIdx] = useState(0)
  const [theme, setTheme] = useState(() => document.documentElement.dataset.theme || 'ink')
  const stageRef = useRef(null)
  const palInputRef = useRef(null)
  const palListRef = useRef(null)

  const toggleTheme = useCallback(() => {
    const next = document.documentElement.dataset.theme === 'night' ? 'ink' : 'night'
    document.documentElement.dataset.theme = next
    setTheme(next)
    try { localStorage.setItem('noeflare.atlas.theme', next) } catch {}
  }, [])

  // 同步应用主题（ink / night）到所有活标本 iframe
  useEffect(() => {
    const sync = () => setTheme(document.documentElement.dataset.theme || 'ink')
    const ob = new MutationObserver(sync)
    ob.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
    return () => ob.disconnect()
  }, [])

  const locateRegionInMap = useCallback(regionId => {
    const ov = (A.mapOverlays || []).find(o => o.id === regionId)
    if (ov) {
      setActiveOverlay(regionId)
      return
    }
    setActiveOverlay('')
    for (const s of A.mapStates) {
      if ((s.boxes || []).some(b => b[0] === regionId)) {
        setMapState(s.id)
        return
      }
      if (s.canvasModes) {
        for (const cm of s.canvasModes) {
          if ((cm.boxes || []).some(b => b[0] === regionId)) {
            setMapState(s.id)
            setCanvasMode(cm.id)
            return
          }
        }
      }
    }
  }, [])

  const openEntity = useCallback(id => {
    const item = ALL[id]
    if (!item) return
    const targetTab = TAB_OF(item)
    let scrollTarget = ''
    setOpenId(id)
    if (item.kind === 'region') {
      locateRegionInMap(id)
    } else if (item.kind === 'comp' || item.kind === 'motion' || item.kind === 'token') {
      setVisualSub(item.kind)
    } else if (item.kind === 'file') {
      setLedgerSub('files')
    } else if (item.kind === 'shell' && item.role === 'dev') {
      setLedgerSub('health')
    } else if (item.kind === 'tool') {
      setRuntimeDetails(prev => prev.tools ? prev : { ...prev, tools: true })
      scrollTarget = 'rt-tool'
    } else if (item.kind === 'skill') {
      setRuntimeDetails(prev => prev.skills ? prev : { ...prev, skills: true })
      scrollTarget = 'rt-skill'
    } else if (item.kind === 'model') {
      setRuntimeDetails(prev => prev.models ? prev : { ...prev, models: true })
      scrollTarget = 'rt-model'
    } else if (item.kind === 'mod') {
      setRuntimeDetails(prev => prev.mods ? prev : { ...prev, mods: true })
      scrollTarget = 'rt-mod'
    } else if (item.kind === 'store') {
      setRuntimeDetails(prev => prev.stores ? prev : { ...prev, stores: true })
      scrollTarget = 'rt-store'
    } else if (item.kind === 'svc') {
      scrollTarget = 'rt-svc'
    } else if (item.kind === 'shell' && item.role !== 'dev') {
      scrollTarget = 'rt-shell'
    } else if (item.kind === 'brick') {
      scrollTarget = 'rt-bricks'
    }
    if (targetTab !== tab) setTab(targetTab)
    if (scrollTarget) {
      requestAnimationFrame(() => requestAnimationFrame(() => {
        document.getElementById(scrollTarget)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
      }))
    } else if (targetTab !== tab) {
      requestAnimationFrame(() => { if (stageRef.current) stageRef.current.scrollTop = 0 })
    }
  }, [tab, locateRegionInMap])

  const switchTab = useCallback((nextTab, anchorId, sub) => {
    setTab(nextTab)
    setOpenId(null)
    if (nextTab === 'visual' && sub) setVisualSub(sub)
    if (nextTab === 'ledger' && sub) setLedgerSub(sub)
    if (nextTab === 'feature' && anchorId) setFeatFilter('all')
    requestAnimationFrame(() => requestAnimationFrame(() => {
      if (anchorId) {
        document.getElementById(anchorId)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
      } else if (stageRef.current) {
        stageRef.current.scrollTop = 0
      }
    }))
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

  useEffect(() => {
    if (!palOpen) return
    const el = palListRef.current?.children?.[palIdx]
    el?.scrollIntoView?.({ block: 'nearest' })
  }, [palOpen, palIdx])

  // 键盘快捷键（⌘K 搜索、Esc 关闭；尊重中文输入法 IME 与全局浮层优先级）
  useEffect(() => {
    const onKey = e => {
      if (e.isComposing || e.keyCode === 229) return
      if (!palOpen && document.querySelector('.nf-cmdpal-mask, [data-nf-dialog-open="true"], dialog[open], #menu')) return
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

  /* ---------- 6 大分区内容（系统图鉴 2.0） ---------- */
  const renderOverview = () => {
    const activeHotspots = (A.hotspots || []).filter(([id]) => ALL[id])
    const allClean = activeHotspots.length === 0 && unownedFiles.length === 0 && uncoveredApis.length === 0
    const lenses = A.flowLenses || []
    const curLens = lenses.find(l => l.id === lens) || lenses[0] || { id: 'all', label: '全局结构', summary: '', active: [] }
    const activeSet = new Set(curLens.active || [])
    const isHi = key => curLens.id === 'all' || activeSet.has(key)
    const cordisVer = A.upstream.find(u => u.name === 'Cordis')?.ver || '4.2.1'
    const leftSvcs = A.services.filter(s => !s.anon && (s.brain || A.serviceBrain?.[s.svc]) === 'left')
    const rightSvcs = A.services.filter(s => !s.anon && (s.brain || A.serviceBrain?.[s.svc]) === 'right')
    const baseSvcs = A.services.filter(s => !s.anon && (s.brain || A.serviceBrain?.[s.svc] || 'base') === 'base')

    return (
      <>
        {/* 1. 顶部健康状态胶囊条（平时报平安只占一行，真出问题才展开） */}
        {allClean ? (
          <div className="at-health-strip">
            <span className="at-health-dot" />
            <b>架构守护 {A.meta.guardCount || 17} / {A.meta.guardCount || 17} 全绿</b>
            <span className="at-health-sep">·</span>
            <span>{A.meta.fileCount} 个文件与 {A.API.length} 个接口 100% 归属</span>
            <span style={{ flex: 1 }} />
            <button type="button" className="at-chip" onClick={() => switchTab('ledger', null, 'health')}>
              查看体检明细 →
            </button>
          </div>
        ) : (
          <div className="at-box at-alert-box">
            <div className="at-sec-h" style={{ marginTop: 0 }}>
              <h2 style={{ color: 'var(--point)' }}>⚠︎ 检测到待处理架构告警</h2>
              <span>
                {activeHotspots.length} 项热点 · {unownedFiles.length} 个未归属文件 · {uncoveredApis.length} 个未归属接口
              </span>
            </div>
            {activeHotspots.slice(0, 5).map(([id, text], i) => (
              <button type="button" className="at-hot" key={id + i} onClick={() => openEntity(id)}>
                <span className="num">{i + 1}</span>
                <span className="t">{text}</span>
                <span className="go">{KIND[ALL[id].kind]} · {ALL[id].name} →</span>
              </button>
            ))}
            {(unownedFiles.length > 0 || uncoveredApis.length > 0) && (
              <div className="at-note" style={{ marginTop: 8 }}>
                <span>!</span>
                <span>
                  {unownedFiles.length > 0 && <>未归属文件：{unownedFiles.map(f => f.path).join('、')}。 </>}
                  {uncoveredApis.length > 0 && <>未归属接口：{uncoveredApis.join('、')}。</>}
                </span>
              </div>
            )}
          </div>
        )}

        {/* 2. 数据流透视切换条 */}
        <div className="at-lens-bar">
          <span className="at-lens-label">透视数据流</span>
          <div className="at-seg">
            {lenses.map(l => (
              <button type="button" key={l.id} aria-pressed={l.id === curLens.id} onClick={() => setLens(l.id)}>
                {l.label}
              </button>
            ))}
          </div>
          <p className="at-lens-summary">{curLens.summary}</p>
        </div>

        {/* 3. 五大物理模块交互式活沙盘 */}
        <div className={'at-bp' + (curLens.id !== 'all' ? ' is-filtered' : '')}>
          {/* 模块 ① 桌面外壳层（包住 ② 和 ③） */}
          <div className={'at-bp-shell' + (isHi('shell') ? ' hi' : ' dim')}>
            <div className="at-bp-head">
              <span className="at-bp-num">1</span>
              <b>桌面外壳层</b>
              <span className="at-bp-sub">Electron 主进程 + 系统原生识字进程（真正管窗口、权限、热键和子进程）</span>
              <button type="button" className="at-bp-link" onClick={() => switchTab('runtime', 'rt-shell')}>查看外壳详情 →</button>
            </div>
            <div className="at-bp-chips">
              {runtimeShells.map(sh => (
                <button type="button" key={sh.id} className="at-bp-chip" onClick={() => openEntity(sh.id)}>
                  <b>{sh.name}</b>
                  <code>{sh.term.replace(/^electron\//, '')}</code>
                </button>
              ))}
            </div>

            {/* 模块 ② 网页工作台 */}
            <div className={'at-bp-box at-bp-web' + (isHi('web') ? ' hi' : ' dim')}>
              <div className="at-bp-head">
                <span className="at-bp-num">2</span>
                <b>网页工作台（Web 前端界面进程）</b>
                <span className="at-bp-sub">React 19 + TypeScript + Radix UI + Tiptap 3 + {A.uiPlugins?.length || 8} 个界面插件</span>
                <button type="button" className="at-bp-link" onClick={() => switchTab('map')}>打开界面地图 →</button>
              </div>
              <div className="at-bp-miniwindow">
                <button type="button" className="at-mw-col side" onClick={() => openEntity('r-sidebar')}>
                  <strong>侧边栏</strong>
                  <small>新建创作 · 作品/语料/自动化 · 伙伴 Noe · 创作区</small>
                </button>
                <button type="button" className="at-mw-col chat" onClick={() => openEntity('r-chat')}>
                  <strong>伙伴交流视图</strong>
                  <small>Noe 独立对话 · 可选右侧多标签面板（浏览器 / 产物预览）</small>
                </button>
                <button type="button" className="at-mw-col canvas" onClick={() => openEntity('r-studio')}>
                  <strong>独立创作页</strong>
                  <small>全宽写作台 · 左侧临时会话抽屉 · 右侧悬浮语料匣</small>
                </button>
              </div>
              <div className="at-bp-footer-links">
                <button type="button" className="at-chip" onClick={() => switchTab('visual', null, 'comp')}>{A.comps.length} 个复用组件</button>
                <button type="button" className="at-chip" onClick={() => switchTab('visual', null, 'motion')}>{A.motions.length} 族动效规范</button>
                <button type="button" className="at-chip" onClick={() => switchTab('visual', null, 'token')}>{A.tokens.colors.length} 个颜色令牌</button>
                <button type="button" className="at-chip" onClick={() => openEntity('r-partner-dock')}>右侧多标签面板</button>
                <button type="button" className="at-chip" onClick={() => openEntity('r-work-session')}>稿件会话抽屉</button>
                <button type="button" className="at-chip" onClick={() => openEntity('r-library')}>悬浮语料匣</button>
                <button type="button" className="at-chip" onClick={() => openEntity('md-layout-engine')}>{A.mods.find(m => m.id === 'md-layout-engine')?.name || '伙伴与创作页分栏引擎'}</button>
              </div>
            </div>

            {/* 唯一内部传话管道 */}
            <button
              type="button"
              className={'at-bp-pipe-h' + (isHi('pipe-ipc') ? ' hi' : ' dim')}
              onClick={() => switchTab('runtime', 'rt-bus')}
            >
              <span className="at-pipe-arrow">⇅</span>
              <b>内部唯一传话管道</b>
              <span className="at-term">Electron IPC（{A.ipc?.ops?.length || 0} ops · 白名单安检）</span>
              <span className="at-pipe-sep">⇄</span>
              <span className="at-term">JSON-RPC noe/1（{A.API.length} 接口 · 反向审批）</span>
            </button>

            {/* 模块 ③ 炉心后端 */}
            <div className="at-bp-hearth">
              <div className="at-bp-head">
                <span className="at-bp-num">3</span>
                <b>炉心后端（Hearth 独立 Node 子进程）</b>
                <span className="at-bp-sub">直接插在原版 @deepseek-ai/cordis {cordisVer} 底板上（未魔改），负责依赖装配与热拔插</span>
                <button type="button" className="at-bp-link" onClick={() => switchTab('runtime')}>进入内核与外壳 →</button>
              </div>

              <div className="at-bp-brains">
                {/* 左半脑 */}
                <div className={'at-brain-card left' + (isHi('hearth-left') ? ' hi' : ' dim')}>
                  <div className="at-brain-head">
                    <b>左半脑 · 本地创作数据底座</b>
                    <span className="at-pill ok">断网可用</span>
                  </div>
                  <p>管文件夹、Markdown 段落读写、历史快照、SQLite 搜索与语料原话核查。</p>
                  <div className="at-bp-chips tight">
                    {leftSvcs.map(s => (
                      <button type="button" key={s.id} className="at-bp-chip mini" onClick={() => openEntity(s.id)}>
                        {s.name}
                      </button>
                    ))}
                  </div>
                </div>

                {/* 右半脑 */}
                <div className={'at-brain-card right' + (isHi('hearth-right') ? ' hi' : ' dim')}>
                  <div className="at-brain-head">
                    <b>右半脑 · Noe 智能体引擎</b>
                    <span className="at-pill">{A.tools.length} 工具{A.skills.length > 0 ? ` · ${A.skills.length} 技能` : ''}</span>
                  </div>
                  <p>管推理循环、工具调用、词级修改提案、记忆技能、子智能体、定时巡检与动态扩展。</p>
                  <div className="at-bp-chips tight">
                    {rightSvcs.slice(0, 7).map(s => (
                      <button type="button" key={s.id} className="at-bp-chip mini" onClick={() => openEntity(s.id)}>
                        {s.name}
                      </button>
                    ))}
                    <button type="button" className="at-bp-chip mini more" onClick={() => switchTab('runtime', 'rt-svc')}>
                      +{Math.max(0, rightSvcs.length - 7)} 服务 / {baseSvcs.length} 基座
                    </button>
                  </div>
                </div>
              </div>
              <div className="at-bp-base-row">
                <span>通信与安全基座：</span>
                {baseSvcs.map(s => (
                  <button type="button" key={s.id} className="at-chip" onClick={() => openEntity(s.id)}>{s.name}</button>
                ))}
              </div>
            </div>
          </div>

          {/* 底部双分支连线 */}
          <div className="at-bp-branches">
            <div className={'at-bp-branch-line' + (isHi('pipe-disk') ? ' hi' : ' dim')}>
              <span>↕ 纯本地透明读写（不绑架数据）</span>
            </div>
            <div className={'at-bp-branch-line' + (isHi('pipe-ext') ? ' hi' : ' dim')}>
              <span>↕ HTTPS 流式 API / Stdio &amp; HTTP</span>
            </div>
          </div>

          {/* 模块 ④ & ⑤ */}
          <div className="at-bp-bottom">
            <div className={'at-bp-box at-bp-disk' + (isHi('disk') ? ' hi' : ' dim')}>
              <div className="at-bp-head">
                <span className="at-bp-num">4</span>
                <b>本地硬盘开放数据层</b>
                <span className="at-bp-sub">{A.stores?.length || 12} 类文件</span>
              </div>
              <div className="at-disk-split">
                <button type="button" className="at-disk-col" onClick={() => openEntity('st-catalog')}>
                  <strong>工作区文件夹</strong>
                  <span>纯 <code>.md</code> 稿件（用别的软件也能直接看）</span>
                  <span>隐藏目录 <code>.noeflare/</code>：会话日志、快照、SQLite 索引</span>
                </button>
                <button type="button" className="at-disk-col" onClick={() => openEntity('st-corpus')}>
                  <strong>系统应用支持目录</strong>
                  <span>全局语料 <code>corpus.json</code>、文风 <code>profile.md</code></span>
                  <span>设置、Token 账本、钥匙串加密密钥</span>
                </button>
              </div>
              <div className="at-bp-footnote">外围手机版桥接器也通过直接读写这两个本地目录同步数据。</div>
            </div>

            <div className={'at-bp-box at-bp-ext' + (isHi('ext') ? ' hi' : ' dim')}>
              <div className="at-bp-head">
                <span className="at-bp-num">5</span>
                <b>外部世界接口</b>
                <span className="at-bp-sub">仅按需从炉心发出</span>
              </div>
              <div className="at-bp-chips tight">
                {A.models.map(m => (
                  <button type="button" key={m.id} className="at-bp-chip mini" onClick={() => openEntity(m.id)}>
                    {m.name}
                  </button>
                ))}
                <button type="button" className="at-bp-chip mini" onClick={() => openEntity('s-mcp')}>
                  外部 MCP 工具服务（可选）
                </button>
                <button type="button" className="at-bp-chip mini" onClick={() => openEntity('s-extensions')}>
                  本地 plugins/*.mjs 扩展
                </button>
              </div>
              <div className="at-bp-footnote">模型均走 OpenAI 兼容端点；不配外部 MCP 时完全零第三方后台连接。</div>
            </div>
          </div>
        </div>

        {/* 4. 按创作阶段快查链路 */}
        <div className="at-stage-strip">
          <span className="at-lens-label">按创作阶段查链路</span>
          <div className="at-stepper" style={{ margin: 0 }}>
            {A.STAGES.map(([k, n]) => (
              <button type="button" key={k} onClick={() => switchTab('feature', 'st-' + k)}>
                {n} · {A.features.filter(f => f.stage === k).length}
              </button>
            ))}
          </div>
        </div>
      </>
    )
  }

  const renderMap = () => {
    const S = A.mapStates.find(s => s.id === mapState) || A.mapStates[0]
    const activeCanvas = S.canvasModes
      ? (S.canvasModes.find(cm => cm.id === canvasMode) || S.canvasModes[0])
      : null
    const rawBoxes = [...(S.boxes || []), ...(activeCanvas?.boxes || [])]
    const visibleBoxes = showSubRegions ? rawBoxes : rawBoxes.filter(([id]) => !ALL[id]?.parent)
    // 生成层级编号（顶层 1, 2, 3；子区域 1.1, 1.2）
    const numMap = {}
    let topIdx = 0
    const childCount = {}
    for (const [id] of rawBoxes) {
      const r = ALL[id]
      if (!r?.parent) {
        topIdx += 1
        numMap[id] = String(topIdx)
      }
    }
    for (const [id] of rawBoxes) {
      const r = ALL[id]
      if (r?.parent) {
        const pNum = numMap[r.parent] || ''
        childCount[r.parent] = (childCount[r.parent] || 0) + 1
        numMap[id] = pNum ? `${pNum}.${childCount[r.parent]}` : String(childCount[r.parent])
      }
    }
    const curOverlay = activeOverlay ? (A.mapOverlays || []).find(ov => ov.id === activeOverlay) : null

    return (
      <>
        <p className="at-lead">
          按产品<b>真实互斥布局</b>画出的窗口图——不再把多个标签页或浮层硬塞成假拼盘。每块标注代码里的 <b>DOM id / class</b>，点任意区域即可在右侧复制定位信息给 AI。
        </p>

        {/* 第一排：5 个真实主窗口状态 + 子框显示开关 */}
        <div className="at-map-controls">
          <div className="at-seg">
            {A.mapStates.map(s => (
              <button
                type="button"
                key={s.id}
                aria-pressed={s.id === S.id}
                onClick={() => { setMapState(s.id); setActiveOverlay('') }}
              >
                {s.name}
              </button>
            ))}
          </div>
          <label className="at-map-toggle">
            <input type="checkbox" checked={showSubRegions} onChange={e => setShowSubRegions(e.target.checked)} />
            <span>显示内部子框</span>
          </label>
          <span className="at-map-note">{activeCanvas ? activeCanvas.note : S.note}</span>
        </div>

        {/* 第二排：若为分栏工作台，切换右侧互斥画布标签；外加全局叠加浮层预览 */}
        <div className="at-map-subcontrols">
          {S.canvasModes && (
            <div className="at-map-ctrl-group">
              <span className="at-lens-label">右侧画布标签</span>
              <div className="at-seg">
                {S.canvasModes.map(cm => (
                  <button
                    type="button"
                    key={cm.id}
                    aria-pressed={cm.id === activeCanvas?.id}
                    onClick={() => { setCanvasMode(cm.id); setActiveOverlay('') }}
                  >
                    {cm.name}
                  </button>
                ))}
              </div>
            </div>
          )}
          <div className="at-map-ctrl-group">
            <span className="at-lens-label">叠加浮层预览</span>
            <div className="at-seg">
              <button type="button" aria-pressed={!activeOverlay} onClick={() => setActiveOverlay('')}>无</button>
              {(A.mapOverlays || []).map(ov => (
                <button
                  type="button"
                  key={ov.id}
                  aria-pressed={activeOverlay === ov.id}
                  onClick={() => setActiveOverlay(ov.id)}
                >
                  {ov.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="at-mapwrap">
          <div className="at-window">
            <div className="at-lights"><i /><i /><i /></div>
            {visibleBoxes.map(([id, x, y, w, h]) => {
              const r = ALL[id]
              if (!r) return null
              const isCompact = h <= 9 || (Boolean(r.parent) && w <= 19)
              const cls = 'at-rbox'
                + (r.parent ? ' child' : (id === 'r-sidebar' || id === 'r-partner-dock') ? ' top' : '')
                + (isCompact ? ' compact' : '')
                + (mapHover === id || openId === id ? ' hi' : '')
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
                    <span className="n">{numMap[id]}</span>
                    {r.name} <code>{r.term}</code>
                  </span>
                </div>
              )
            })}

            {curOverlay && ALL[curOverlay.id] && (
              <>
                <div className="at-window-backdrop" onClick={() => setActiveOverlay('')} />
                <div
                  className={'at-rbox overlay-live' + (mapHover === curOverlay.id || openId === curOverlay.id ? ' hi' : '')}
                  data-open={curOverlay.id}
                  style={{
                    left: `${curOverlay.box[0]}%`,
                    top: `${curOverlay.box[1]}%`,
                    width: `${curOverlay.box[2]}%`,
                    height: `${curOverlay.box[3]}%`,
                  }}
                  onMouseEnter={() => setMapHover(curOverlay.id)}
                  onMouseLeave={() => setMapHover(null)}
                  onClick={e => { e.stopPropagation(); openEntity(curOverlay.id) }}
                >
                  <RegionDeco id={curOverlay.id} />
                  <span className="at-lab">
                    <span className="n" style={{ background: 'var(--point)' }}>浮</span>
                    {ALL[curOverlay.id].name} <code>{ALL[curOverlay.id].term}</code>
                  </span>
                </div>
              </>
            )}
          </div>

          <div className="at-maplist">
            {visibleBoxes.map(([id]) => {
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
                  <span className="n">{numMap[id]}</span>
                  <span><b>{r.name}</b><span className="at-term">{r.term}</span></span>
                </button>
              )
            })}
            {curOverlay && ALL[curOverlay.id] && (
              <button
                type="button"
                className={'at-mrow overlay-row' + (mapHover === curOverlay.id || openId === curOverlay.id ? ' hi' : '')}
                onMouseEnter={() => setMapHover(curOverlay.id)}
                onMouseLeave={() => setMapHover(null)}
                onClick={() => openEntity(curOverlay.id)}
              >
                <span className="n" style={{ background: 'var(--point)' }}>浮</span>
                <span><b>{ALL[curOverlay.id].name}</b><span className="at-term">{ALL[curOverlay.id].term}</span></span>
              </button>
            )}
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
              以上为产品 CSS 实测高频字号（共 {T.fontSizes.length} 档取值），后续可按需逐步收敛至语义阶梯。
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
              <div className={'at-stat' + (T.hard.hex > 0 ? ' warn' : '')}><b>{T.hard.hex}</b><span>处十六进制颜色</span></div>
              <div className="at-stat"><b>{T.hard.rgba}</b><span>处 rgba 半透明/阴影</span></div>
            </div>
            <table className="at-table" style={{ marginTop: 12 }}>
              <colgroup><col style={{ width: 96 }} /><col style={{ width: 54 }} /><col /></colgroup>
              <tbody>
                {T.hard.examples.map(([v, n, t]) => (
                  <tr key={v}>
                    <td><span style={{ display: 'inline-block', width: 10, height: 10, borderRadius: 3, background: v, border: '1px solid var(--line)', marginRight: 6, verticalAlign: -1 }} /><span className="f">{v}</span></td>
                    <td>{n} 处</td>
                    <td className="f">{t}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </>
    )
  }

  const renderFeature = () => {
    const brainOfFeature = f => {
      const svcs = (f.svc || []).map(id => ALL[id]).filter(Boolean)
      if (!svcs.length) return 'front'
      const brains = svcs.map(s => s.brain || A.serviceBrain?.[s.svc] || 'base')
      if (brains.includes('right')) return 'right'
      if (brains.includes('left')) return 'left'
      return 'front'
    }
    const matchesFilter = f => {
      if (featFilter === 'all') return true
      return brainOfFeature(f) === featFilter
    }
    const leftCount = A.features.filter(f => brainOfFeature(f) === 'left').length
    const rightCount = A.features.filter(f => brainOfFeature(f) === 'right').length
    const frontCount = A.features.filter(f => brainOfFeature(f) === 'front').length
    return (
      <>
        <p className="at-lead">
          按创作流程排列的全部 {A.features.length} 项端到端功能。每一行都打通 <b>界面入口 → 通信接口（RPC）→ 炉心双脑服务</b>（<b>{A.API.length} 个内核接口已归属 {A.API.length - uncoveredApis.length} 个</b>）。
        </p>
        <div className="at-map-controls" style={{ marginBottom: 10 }}>
          <div className="at-seg">
            <button type="button" aria-pressed={featFilter === 'all'} onClick={() => setFeatFilter('all')}>全部 {A.features.length}</button>
            <button type="button" aria-pressed={featFilter === 'left'} onClick={() => setFeatFilter('left')}>左脑 · 文稿与语料 {leftCount}</button>
            <button type="button" aria-pressed={featFilter === 'right'} onClick={() => setFeatFilter('right')}>右脑 · Noe 智能体 {rightCount}</button>
            <button type="button" aria-pressed={featFilter === 'front'} onClick={() => setFeatFilter('front')}>纯前端与外壳 {frontCount}</button>
          </div>
          <div className="at-stepper" style={{ margin: 0 }}>
            {A.STAGES.map(([k, n]) => (
              <button type="button" key={k} onClick={() => document.getElementById('st-' + k)?.scrollIntoView({ behavior: 'smooth', block: 'start' })}>
                {n} · {A.features.filter(f => f.stage === k && matchesFilter(f)).length}
              </button>
            ))}
          </div>
        </div>
        {A.STAGES.map(([k, n]) => {
          const list = A.features.filter(f => f.stage === k && matchesFilter(f))
          if (!list.length) return null
          return (
            <React.Fragment key={k}>
              <div className="at-sec-h" id={'st-' + k}><h2>{n}</h2><span>{list.length} 个功能</span></div>
              <table className="at-table">
                <colgroup><col style={{ width: '27%' }} /><col style={{ width: '16%' }} /><col style={{ width: '22%' }} /><col style={{ width: '18%' }} /><col style={{ width: '17%' }} /></colgroup>
                <thead><tr><th>功能与入口</th><th>界面区域</th><th>通信接口（RPC）</th><th>炉心双脑服务</th><th>文件与 AI 模式</th></tr></thead>
                <tbody>
                  {list.map(f => {
                    const bf = brainOfFeature(f)
                    return (
                      <tr key={f.id} className="click" onClick={() => openEntity(f.id)}>
                        <td>
                          <b>
                            {f.name}{' '}
                            {bf !== 'front' && <span className={`at-brain-tag ${bf}`}>{BRAIN_META[bf].short}</span>}
                            {f.line !== 'own' && <Badge line={f.line} />}
                          </b>
                          <span className="key">{f.key}</span>
                          <div className="desc">{f.what}</div>
                        </td>
                        <td><div className="chips">{f.regions.map(r => <EntityChip key={r} id={r} onOpen={openEntity} />)}</div></td>
                        <td><div className="chips">{f.api.length ? f.api.map(a => <span key={a} className="at-chip api">{a}</span>) : <span style={{ color: 'var(--faint)' }}>纯前端 / 外壳</span>}</div></td>
                        <td>
                          <div className="chips">
                            {(f.svc || []).length ? f.svc.map(sid => {
                              const sv = ALL[sid]
                              if (!sv) return null
                              return <EntityChip key={sid} id={sid} onOpen={openEntity} />
                            }) : <span style={{ color: 'var(--faint)' }}>—</span>}
                          </div>
                        </td>
                        <td>
                          <div className="chips">
                            {f.soai && <ExtChip href={soaiUrl(f.soai)} label={soaiName(f.soai)} />}
                            {f.files.slice(0, 2).map(p => <span key={p} className="at-chip api">{p.split('/').pop()}</span>)}
                            {f.files.length > 2 && <span style={{ fontSize: 11, color: 'var(--faint)' }}>+{f.files.length - 2}</span>}
                          </div>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </React.Fragment>
          )
        })}
        {(A.shortcuts?.length || 0) > 0 && (
          <>
            <div className="at-sec-h" id="st-shortcuts"><h2>全局快捷键矩阵</h2><span>{A.shortcuts.length} 组快捷键 · ⌘K 为侧边栏/图鉴上下文搜索，⇧⌘P 为全局命令面板</span></div>
            <table className="at-table">
              <colgroup><col style={{ width: 120 }} /><col /><col style={{ width: 220 }} /></colgroup>
              <thead><tr><th>快捷键</th><th>作用</th><th>监听位置</th></tr></thead>
              <tbody>
                {A.shortcuts.map(([k, desc, owner]) => (
                  <tr key={k}><td><span className="at-term">{k}</span></td><td>{desc}</td><td className="f">{owner}</td></tr>
                ))}
              </tbody>
            </table>
          </>
        )}
      </>
    )
  }

  const renderRuntime = () => {
    const svcList = A.services.filter(s => !s.anon)
    const leftSvcs = svcList.filter(s => (s.brain || A.serviceBrain?.[s.svc]) === 'left')
    const rightSvcs = svcList.filter(s => (s.brain || A.serviceBrain?.[s.svc]) === 'right')
    const baseSvcs = svcList.filter(s => (s.brain || A.serviceBrain?.[s.svc] || 'base') === 'base')
    const maxLoc = Math.max(800, ...A.mods.map(m => m.loc || 0), ...runtimeShells.map(s => s.loc || 0))
    const toggleDetail = key => setRuntimeDetails(prev => ({ ...prev, [key]: !prev[key] }))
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
    const cordisVer = A.upstream.find(u => u.name === 'Cordis')?.ver || '4.2'
    const electronVer = A.upstream.find(u => u.name === 'Electron')?.ver || ''
    return (
      <>
        <p className="at-lead">
          把“同一件事”收进同一张卡片：先看 <b>{(A.verticalBricks || []).length} 块前后端业务积木</b>，再看 <b>炉心（Hearth）左右双脑依赖图</b>，最后看 <b>{runtimeShells.length} 个运行时桌面外壳与通信管道</b>。开发构建脚本已移至「工程账本」。
        </p>

        {/* 第一段：8 张前后端全栈业务积木卡 */}
        <div className="at-sec-h" id="rt-bricks">
          <h2>一、前后端业务积木</h2>
          <span>不再把前端插件、后端插件、服务、工具、存储分散数 5 遍——点任一芯片直达详情</span>
        </div>
        <div className="at-brick-grid">
          {(A.verticalBricks || []).map((br, idx) => {
            const kPlugins = (br.kernelPlugins || []).map(id => ALL[id]).filter(Boolean)
            const rpcCount = kPlugins.reduce((n, p) => n + (p.rpcs?.length || 0), 0)
            const toolCount = kPlugins.reduce((n, p) => n + (p.tools?.length || 0), 0)
            const promptCount = kPlugins.reduce((n, p) => n + (p.prompts?.length || 0), 0)
            return (
              <div className={`at-brick brain-${br.brain || 'base'}`} key={br.id}>
                <button type="button" className="at-brick-head click" onClick={() => openEntity(br.id)} title="查看积木详情与复制全链路定位">
                  <span className="at-brick-idx">{idx + 1}</span>
                  <b>{br.name}</b>
                  <span className={`at-brain-tag ${br.brain || 'base'}`}>{BRAIN_META[br.brain || 'base']?.short}</span>
                  <span className="at-brick-tag">{br.tag}</span>
                </button>
                <p className="at-brick-desc">{br.what}</p>
                <div className="at-brick-rows">
                  <div className="at-brick-row">
                    <span>前端</span>
                    <div className="chips">
                      {(br.uiPlugins || []).map(id => <EntityChip key={id} id={id} onOpen={openEntity} />)}
                      {!(br.uiPlugins || []).length && (br.regions || []).map(id => <EntityChip key={id} id={id} onOpen={openEntity} />)}
                    </div>
                  </div>
                  {(kPlugins.length > 0 || (br.shells || []).length > 0) && (
                    <div className="at-brick-row">
                      <span>后端</span>
                      <div className="chips">
                        {kPlugins.map(p => <EntityChip key={p.id} id={p.id} onOpen={openEntity} />)}
                        {(br.shells || []).map(id => <EntityChip key={id} id={id} onOpen={openEntity} />)}
                      </div>
                    </div>
                  )}
                  {(br.services || []).length > 0 && (
                    <div className="at-brick-row">
                      <span>服务</span>
                      <div className="chips">{br.services.map(id => <EntityChip key={id} id={id} onOpen={openEntity} />)}</div>
                    </div>
                  )}
                  {(br.stores || []).length > 0 && (
                    <div className="at-brick-row">
                      <span>落盘</span>
                      <div className="chips">{br.stores.map(id => <EntityChip key={id} id={id} onOpen={openEntity} />)}</div>
                    </div>
                  )}
                </div>
                <div className="at-brick-foot">
                  <span>{rpcCount} 个 RPC 接口</span>
                  <span>·</span>
                  <span>{toolCount} 个 Agent 工具</span>
                  {promptCount > 0 && <><span>·</span><span>{promptCount} 段提示词</span></>}
                </div>
              </div>
            )
          })}
        </div>

        {/* 可折叠的明细清单（不默认铺满 10 屏） */}
        <div className="at-rt-toggles">
          <button type="button" className={'at-chip' + (runtimeDetails.tools ? ' active' : '')} onClick={() => toggleDetail('tools')}>
            {runtimeDetails.tools ? '收起' : '展开'}全部 Agent 工具（{A.tools.length}）
          </button>
          <button type="button" className={'at-chip' + (runtimeDetails.skills ? ' active' : '')} onClick={() => toggleDetail('skills')}>
            {runtimeDetails.skills ? '收起' : '展开'}写作技能（{A.skills.length}）
          </button>
          <button type="button" className={'at-chip' + (runtimeDetails.models ? ' active' : '')} onClick={() => toggleDetail('models')}>
            {runtimeDetails.models ? '收起' : '展开'}模型通道（{A.models.length}）
          </button>
          <button type="button" className={'at-chip' + (runtimeDetails.mods ? ' active' : '')} onClick={() => toggleDetail('mods')}>
            {runtimeDetails.mods ? '收起' : '展开'}前端底座模块（{A.mods.length}）
          </button>
          <button type="button" className={'at-chip' + (runtimeDetails.stores ? ' active' : '')} onClick={() => toggleDetail('stores')}>
            {runtimeDetails.stores ? '收起' : '展开'}本地存储文件（{A.stores?.length || 0}）
          </button>
        </div>

        {runtimeDetails.tools && (
          <div style={{ marginTop: 12 }} id="rt-tool">
            <div className="at-sec-h"><h2>Agent 工具明细</h2><span>{A.tools.length} 个内置（支持 MCP 动态扩展）· Schemastery 强校验 · 只读工具支持并行批处理</span></div>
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
          </div>
        )}

        {runtimeDetails.skills && (
          <div style={{ marginTop: 12 }} id="rt-skill">
            <div className="at-sec-h">
              <h2>写作技能（SKILL.md）</h2>
              <span>
                {A.skills.length > 0
                  ? `${A.skills.length} 个内置 · 覆盖顺序：工作区 > 全局 > 本机共享 > 内置`
                  : '未预置内置技能 · 支持用户自定义与本机共享 SKILL.md 热加载'}
              </span>
            </div>
            {A.skills.length > 0 ? (
              <div className="at-mini-cards">{A.skills.map(e => <MiniCard key={e.id} e={e} />)}</div>
            ) : (
              <div className="at-sec-note">当前未内置预设技能，你可以在「设置 → 技能与插件」中新建、导入或使用 <code>~/.agents/skills</code> 下的共享技能。</div>
            )}
          </div>
        )}

        {runtimeDetails.models && (
          <div style={{ marginTop: 12 }} id="rt-model">
            <div className="at-sec-h"><h2>外部大模型推理通道</h2><span>{A.models.length} 条 · 本机网关 / 官方 1M 直连 / 自定义兼容通道</span></div>
            <div className="at-mini-cards">{A.models.map(e => <MiniCard key={e.id} e={e} />)}</div>
          </div>
        )}

        {runtimeDetails.mods && (
          <div style={{ marginTop: 12 }} id="rt-mod">
            <div className="at-sec-h"><h2>前端工作台底座模块</h2><span>{A.mods.length} 个 · 含 React 工作台注册表、分栏引擎、对话状态与内核通信桥</span></div>
            <div className="at-mini-cards">{A.mods.map(e => <MiniCard key={e.id} e={e} />)}</div>
          </div>
        )}

        {runtimeDetails.stores && (A.stores?.length || 0) > 0 && (
          <div style={{ marginTop: 12 }} id="rt-store">
            <div className="at-sec-h"><h2>本地硬盘持久化存储</h2><span>{A.stores.length} 类 · 纯开放格式 + 系统钥匙串加密</span></div>
            <div className="at-mini-cards">{A.stores.map(e => <MiniCard key={e.id} e={e} />)}</div>
          </div>
        )}

        {/* 第二段：炉心左右双脑与依赖拓扑图 */}
        <div className="at-sec-h" id="rt-svc">
          <h2>二、炉心（Hearth）左右双脑与依赖拓扑图</h2>
          <span>原版 Cordis {cordisVer} 底板装配 · {svcList.length} 个底座服务 + {A.plugins?.length || 0} 个特性插件</span>
        </div>

        <div className="at-brain-summary-grid">
          <div className="at-brain-col left">
            <h4><span className="at-brain-dot left" />左半脑 · 创作数据底座（{leftSvcs.length}）</h4>
            <div className="chips">{leftSvcs.map(s => <EntityChip key={s.id} id={s.id} onOpen={openEntity} />)}</div>
          </div>
          <div className="at-brain-col right">
            <h4><span className="at-brain-dot right" />右半脑 · Noe 智能体引擎（{rightSvcs.length}）</h4>
            <div className="chips">{rightSvcs.map(s => <EntityChip key={s.id} id={s.id} onOpen={openEntity} />)}</div>
          </div>
          <div className="at-brain-col base">
            <h4><span className="at-brain-dot base" />通信与安全基座（{baseSvcs.length}）</h4>
            <div className="chips">{baseSvcs.map(s => <EntityChip key={s.id} id={s.id} onOpen={openEntity} />)}</div>
          </div>
        </div>

        <div className="at-graph-legend">
          <span><i style={{ background: 'var(--atlas-adapt)' }} />左半脑 · 数据</span>
          <span><i style={{ background: 'var(--atlas-own)' }} />右半脑 · 智能体</span>
          <span><i style={{ background: 'var(--atlas-vendor)' }} />通信与安全基座</span>
          <span className="sep">｜</span>
          <span>虚线框 = 垂直特性插件</span>
          <span style={{ color: 'var(--atlas-vendor)' }}>蓝线 = 它依赖谁</span>
          <span style={{ color: 'var(--point)' }}>红线 = 谁依赖它</span>
        </div>
        <ServiceGraph onOpen={openEntity} />

        {/* 第三段：运行时桌面外壳与唯一通信管道 */}
        <div className="at-sec-h" id="rt-shell">
          <h2>三、桌面外壳运行时进程</h2>
          <span>{runtimeShells.length} 个日常真正在跑的外壳模块（Electron {electronVer} · 原生 OCR 助手）</span>
        </div>
        <div className="at-mini-cards">{runtimeShells.map(e => <MiniCard key={e.id} e={e} />)}</div>

        <div className="at-sec-h" id="rt-bus">
          <h2>内部唯一传话管道（IPC ⇄ JSON-RPC noe/1）</h2>
          <span>Electron IPC（{A.ipc?.ops?.length || 0} 个 op）· 内核推送事件（{A.events?.rpcNotifications?.length || 0}）· 反向宿主审批（{A.events?.hostRequests?.length || 0}）</span>
        </div>
        <div className="at-grid2">
          <div className="at-box">
            <div className="at-sec-h" style={{ marginTop: 0 }}><h2>第 1 跳：Electron IPC 通道</h2><span>前端 → 主进程白名单安检</span></div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
              {(A.ipc?.ops || []).map(op => <span key={op} className="at-chip api">{op}</span>)}
            </div>
            {(A.ipc?.broadcasts?.length || 0) > 0 && (
              <>
                <div className="at-sec-h" style={{ marginTop: 14 }}><h2>主进程 → 前端广播</h2></div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
                  {A.ipc.broadcasts.map(b => <span key={b} className="at-chip">{b}</span>)}
                </div>
              </>
            )}
          </div>
          <div className="at-box">
            <div className="at-sec-h" style={{ marginTop: 0 }}><h2>第 2 跳：Hearth JSON-RPC 推送</h2><span>自动从源码扫描</span></div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
              {(A.events?.rpcNotifications || []).map(ev => <span key={ev} className="at-chip api">{ev}</span>)}
            </div>
            <div className="at-sec-h" style={{ marginTop: 14 }}><h2>炉心反向请示外壳（审批 / 密钥 / 浏览器）</h2></div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
              {(A.events?.hostRequests || []).map(hr => <span key={hr} className="at-chip">{hr}</span>)}
            </div>
            <div className="at-sec-h" style={{ marginTop: 14 }}><h2>Cordis 内部生命周期事件</h2></div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
              {(A.events?.cordisEvents || []).map(ce => <span key={ce} className="at-chip">{ce}</span>)}
            </div>
          </div>
        </div>
      </>
    )
  }

  const renderVisual = () => (
    <>
      <div className="at-subnav">
        <div className="at-seg">
          <button type="button" aria-pressed={visualSub === 'comp'} onClick={() => setVisualSub('comp')}>复用组件（{A.comps.length}）</button>
          <button type="button" aria-pressed={visualSub === 'motion'} onClick={() => setVisualSub('motion')}>动效规范（{A.motions.length}）</button>
          <button type="button" aria-pressed={visualSub === 'token'} onClick={() => setVisualSub('token')}>设计令牌（{A.tokens.colors.length} 色）</button>
        </div>
      </div>
      {visualSub === 'comp' && renderComp()}
      {visualSub === 'motion' && renderMotion()}
      {visualSub === 'token' && renderToken()}
    </>
  )

  const renderHealthPanel = () => {
    const uiPluginCount = A.uiPlugins?.length || 0
    const pluginCount = A.plugins?.length || 0
    const svcCount = A.services.filter(s => !s.anon).length
    const checks = [
      ['源文件归属', A.files.length - unownedFiles.length, A.files.length],
      ['界面地图区域', mappedRegionsAll.size, A.regions.length],
      ['内核接口映射', A.API.length - uncoveredApis.length, A.API.length],
      ['前端界面插件', uiPluginCount, uiPluginCount],
      ['Cordis 内核插件', pluginCount, pluginCount],
      ['内核底座服务', svcCount, svcCount],
      ['Agent 工具', A.tools.length, A.tools.length],
      ['Electron IPC', (A.ipc?.ops?.length || 0), (A.ipc?.ops?.length || 0)],
      ['持久化存储', (A.stores?.length || 0), (A.stores?.length || 0)],
      ['CSS 过渡', transitionMembers, A.motionStats.transitions],
      ['CSS 关键帧', keyframeMembers, A.motionStats.keyframes],
    ]
    const activeHotspots = (A.hotspots || []).filter(([id]) => ALL[id])
    const invariants = (A.verifiedInvariants || []).filter(([id]) => ALL[id])

    return (
      <>
        <p className="at-lead">
          每次打包时由 <b>scripts/build-atlas.mjs</b> 自动执行 {A.meta.guardCount || 17} 项架构健康守护检查，保证文件不漏归属、接口不悬空、分栏最小宽度对齐、图鉴不出现回归错误。（代码血统构成见隔壁「外部来源」。）
        </p>
        <div className="at-box">
          <div className="at-sec-h" style={{ marginTop: 0 }}><h2>完整性校验</h2><span>每次 build:web 自动扫描代码</span></div>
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
          <details className="at-details">
            <summary>查看条目分类判定规则（{Object.keys(A.CATS).length} 条）</summary>
            <div className="at-rule" style={{ marginTop: 10 }}>
              {Object.entries(A.CATS).map(([k, v]) => (
                <React.Fragment key={k}>
                  <span className="q">{v.rule}</span>
                  <span className="a">{v.name}</span>
                </React.Fragment>
              ))}
            </div>
          </details>
        </div>

        <div className="at-box" style={{ marginTop: 14 }}>
          {activeHotspots.length > 0 ? (
            <>
              <div className="at-sec-h" style={{ marginTop: 0 }}><h2>建议优先处理</h2><span>动态扫描发现的 {activeHotspots.length} 项架构或一致性风险</span></div>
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
              <div className="at-sec-h" style={{ marginTop: 0 }}>
                <h2>架构守护基线</h2>
                <span style={{ color: 'var(--ok-fg)', fontWeight: 560 }}>✓ 0 项待修复硬伤 · {A.meta.guardCount || 17} 项实时守护全部通过</span>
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

        {devShells.length > 0 && (
          <>
            <div className="at-sec-h"><h2>开发、打包与自检脚手架</h2><span>仅在开发测试和打包时运行，日常写作运行期不驻留后台</span></div>
            <div className="at-mini-cards">
              {devShells.map(e => (
                <button type="button" className="at-mc" key={e.id} onClick={() => openEntity(e.id)}>
                  <span className="at-ct"><b>{e.name}</b><span className="at-pill">开发期</span></span>
                  <span className="at-term">{e.term}</span>
                  <p>{e.what}</p>
                </button>
              ))}
            </div>
          </>
        )}
      </>
    )
  }

  const renderLedger = () => (
    <>
      <div className="at-subnav">
        <div className="at-seg">
          <button type="button" aria-pressed={ledgerSub === 'health'} onClick={() => setLedgerSub('health')}>守护与体检</button>
          <button type="button" aria-pressed={ledgerSub === 'source'} onClick={() => setLedgerSub('source')}>外部来源（{A.upstream.length}）</button>
          <button type="button" aria-pressed={ledgerSub === 'files'} onClick={() => setLedgerSub('files')}>源码目录（{A.files.length}）</button>
        </div>
      </div>
      {ledgerSub === 'health' && renderHealthPanel()}
      {ledgerSub === 'source' && renderSource()}
      {ledgerSub === 'files' && renderFiles()}
    </>
  )

  const renderSource = () => {
    const ents = Object.values(ALL).filter(e => e.kind !== 'file' && e.kind !== 'brick')
    const used = {
      comp: A.comps.filter(c => c.cg).length,
      apg: A.comps.filter(c => c.apg).length,
      soai: A.features.filter(f => f.soai).length,
      curve: 1,
      motionlib: 1,
      icons: A.meta.lucideIconsCount || Object.keys(I).length,
    }
    const unit = { comp: '个组件', apg: '个组件', soai: '个功能', curve: '条曲线对照', motionlib: '处弹簧过渡', icons: '个去重图标' }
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
    const dirOf = p => {
      if (!p.includes('/')) return 'root'
      if (p.startsWith('hearth/src/')) return 'hearth/src'
      if (p.startsWith('hearth/')) return p.split('/').slice(0, 2).join('/')
      if (p.startsWith('native/mac/')) return 'native/mac'
      if (p.startsWith('native/win/')) return 'native/win'
      return p.split('/')[0]
    }
    const dirs = [...new Set(A.files.map(f => dirOf(f.path)))]
    const role = {
      root: '根目录配置', web: '前端界面', electron: '桌面外壳', 'hearth/src': 'Hearth 内核', 'hearth/skills': '写作技能',
      'hearth/Tools': '内核工具脚本', 'hearth/web': '内核网页入口', 'native/mac': 'macOS 原生助手', 'native/win': 'Windows 原生 OCR 助手',
      assets: '品牌图标与动画样式', scripts: '构建脚本', atlas: '图鉴标注',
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
                <h3>{dir === 'root' ? '根目录' : `${dir}/`} <span>{role[dir] || ''} · {fs.length} 个文件 · {sum.toLocaleString()} 行</span></h3>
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
              {e.prompts?.length > 0 && (
                <div className="at-dsec"><h4>贡献的系统提示词段落（{e.prompts.length}）</h4><div className="at-rel">{e.prompts.map(p => <span key={p} className="at-chip">{p}</span>)}</div></div>
              )}
            </>
          )}
          {e.kind === 'brick' && (
            <>
              {(e.uiPlugins || []).length > 0 && (
                <div className="at-dsec"><h4>配对前端界面插件</h4><div className="at-rel">{e.uiPlugins.map(id => <EntityChip key={id} id={id} onOpen={openEntity} />)}</div></div>
              )}
              {(e.kernelPlugins || []).length > 0 && (
                <div className="at-dsec"><h4>配对后端 Cordis 插件</h4><div className="at-rel">{e.kernelPlugins.map(id => <EntityChip key={id} id={id} onOpen={openEntity} />)}</div></div>
              )}
              {(e.services || []).length > 0 && (
                <div className="at-dsec"><h4>依赖的炉心服务</h4><div className="at-rel">{e.services.map(id => <EntityChip key={id} id={id} onOpen={openEntity} />)}</div></div>
              )}
              {(e.stores || []).length > 0 && (
                <div className="at-dsec"><h4>本地持久化存储</h4><div className="at-rel">{e.stores.map(id => <EntityChip key={id} id={id} onOpen={openEntity} />)}</div></div>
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
              {A.meta.productName || 'NoefLare'} · Hearth {A.meta.hearthVersion} · 自动扫描 {A.meta.fileCount} 个源文件、{A.meta.totalLoc.toLocaleString()} 行 · 更新于 {A.meta.generatedAt}
            </p>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <button
              type="button"
              className="at-kbtn compact"
              onClick={toggleTheme}
              title={theme === 'night' ? '切换到宣纸浅色' : '切换到墨夜深色'}
            >
              {theme === 'night' ? <Sun size={14} /> : <Moon size={14} />}
              <span>{theme === 'night' ? '浅色' : '深色'}</span>
            </button>
            <button
              type="button"
              className="at-kbtn"
              onClick={() => { setPalOpen(true); setPalQ(''); requestAnimationFrame(() => palInputRef.current?.focus()) }}
            >
              <Search size={14} /><span>搜索任何东西</span><kbd>⌘K</kbd>
            </button>
          </div>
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
          {tab === 'visual' && renderVisual()}
          {tab === 'feature' && renderFeature()}
          {tab === 'runtime' && renderRuntime()}
          {tab === 'ledger' && renderLedger()}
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
            <div className="nf-atlas-pal-list" ref={palListRef}>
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
