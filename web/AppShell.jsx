import React, { useEffect, useLayoutEffect, useState, useCallback } from 'react'
import { createPortal } from 'react-dom'
import {
  PanelLeft, Plus, Search, Flame, ChevronDown, ChevronRight, Folder,
  FileText, Clapperboard, MessagesSquare, Compass, Ellipsis, Settings2,
  Sun, Moon, Maximize2, Minimize2, X, BookOpen, Globe, PenLine,
  FolderPlus, FolderOpen, LayoutGrid, Library, ArrowLeft
} from 'lucide-react'
import { desk as d } from './main.js'
import { noe as n } from './hearth.js'
import { openMenu, dialog, toast, run, report } from './ui.js'
import { NoeCenter } from './NoeCenter.jsx'
import { BrowserPane, normalizeUrl } from './BrowserPane.jsx'
import { SettingsModal } from './SettingsModal.jsx'
import { GalleryView } from './GalleryView.jsx'

const $ = id => document.getElementById(id)

function attachColResizer(resizerEl, onDrag, onEnd, onReset) {
  if (!resizerEl) return () => {}
  resizerEl.title = '拖动调整宽度（拖过阈值自动收缩），双击复位'
  const onDown = e => {
    if (e.button !== 0) return
    e.preventDefault()
    resizerEl.setPointerCapture(e.pointerId)
    resizerEl.classList.add('sliding')
  }
  const onUp = () => {
    resizerEl.classList.remove('sliding')
    onEnd?.()
  }
  const onMove = e => {
    if (!resizerEl.hasPointerCapture(e.pointerId)) return
    onDrag(e)
  }
  const onDbl = () => onReset?.()
  resizerEl.addEventListener('pointerdown', onDown)
  resizerEl.addEventListener('lostpointercapture', onUp)
  resizerEl.addEventListener('pointermove', onMove)
  resizerEl.addEventListener('dblclick', onDbl)
  return () => {
    resizerEl.removeEventListener('pointerdown', onDown)
    resizerEl.removeEventListener('lostpointercapture', onUp)
    resizerEl.removeEventListener('pointermove', onMove)
    resizerEl.removeEventListener('dblclick', onDbl)
  }
}

function makeBrowserTab(url = 'https://sspai.com', title = '') {
  let label = title
  if (!label) {
    try { label = new URL(url).hostname.replace(/^www\./, '') } catch { label = '新标签页' }
  }
  return { id: 'bt-' + crypto.randomUUID().slice(0, 8), url: normalizeUrl(url), title: label, loading: false }
}

function Sidebar({ mode, onSetMode, sidebarOpen, onToggleSidebar, onOpenSettings, onSelectWork }) {
  const [tab, setTab] = useState('desk')
  const [searching, setSearching] = useState(false)
  const [query, setQuery] = useState('')
  const [hits, setHits] = useState(null)
  const [collapsed, setCollapsed] = useState([])

  const shown = x => x.rel !== 'NOEFLARE.md' && x.status !== 'archived'
  const allRows = n.connected ? n.rows.filter(shown) : d.recent()
  const pinned = n.connected ? n.desk.pinned.filter(shown) : []
  const activeDesk = n.connected ? n.desk.items.filter(shown) : allRows
  const ideas = n.connected ? n.ideas : []
  const currentWorkId = !n.idea ? (n.connected ? n.work?.id : d.current?.id) : null
  const spaceId = n.space?.id

  useEffect(() => {
    const onKey = e => {
      if (e.isComposing || document.querySelector('dialog[open]')) return
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k' && !e.target.closest?.('.ProseMirror')) {
        e.preventDefault()
        if (!sidebarOpen) onToggleSidebar()
        setSearching(true)
        requestAnimationFrame(() => $('nf-side-search')?.focus())
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [sidebarOpen, onToggleSidebar])

  useEffect(() => {
    if (!query.trim() || !n.connected) { setHits(null); return }
    let live = true
    const t = setTimeout(() => {
      n.query(query).then(rows => { if (live) setHits(rows.filter(shown)) }).catch(report)
    }, 130)
    return () => { live = false; clearTimeout(t) }
  }, [query, spaceId])

  const openNewMenu = (e, dir = '') => {
    openMenu(e.currentTarget, [
      ['新建文章', () => { onSetMode('stage'); onSelectWork(); return n.connected ? n.createWork('', '', 'article', dir) : d.draft({ kind: 'article', folder: dir }) }, '⌘N'],
      ['新建口播脚本', () => { onSetMode('stage'); onSelectWork(); return n.connected ? n.createWork('', '', 'script', dir) : d.draft({ kind: 'script', folder: dir }) }],
      ['新建空间构思（纯聊天）', () => { onSetMode('stage'); return n.connected ? n.newIdea() : toast('Hearth 连接后可用') }],
      null,
      ['新建文件夹…', async () => {
        const name = await dialog('新建文件夹', `将在空间「${n.space?.name || '日常散稿'}」中创建`, '创建', '')
        if (name?.trim()) {
          await d.addFolder([dir, name.trim()].filter(Boolean).join('/'))
          toast('文件夹已创建')
          setTab('all')
        }
      }],
      ['导入 Markdown / 文本副本…', () => d.files.pick()]
    ])
  }

  const openCaptureMenu = e => {
    openMenu(e.currentTarget, [
      ['全屏燃料捕捉（原生 OCR）', () => d.call('scan'), '⌥⇧S'],
      ['选择窗口或屏幕捕捉…', () => d.call('pickScreen')],
      ['试用原生连摘（练习画面）', () => d.call('practice')],
      ['打开图片识字…', () => d.call('image'), '⌘O'],
      null,
      ['手动录入一条语料…', () => d.newClip()],
      ['从原有 NoefLare 只读导入语料', async () => {
        const res = await d.call('importLegacyClips')
        toast(res?.imported > 0 ? `✓ 已导入 ${res.imported} 条原有语料` : (res?.message || '暂无新增语料'))
      }]
    ])
  }

  const openSpaceMenu = e => {
    if (!n.connected) return
    openMenu(e.currentTarget, [
      '切换创作空间',
      ...n.spaces.map(s => [(s.id === n.space?.id ? '✓ ' : '') + s.name, () => n.openSpace(s.id), s.available ? `${s.stats?.total || 0} 篇` : '离线']),
      null,
      ['打开空间创作约定', () => { onSetMode('stage'); onSelectWork(); return n.convention() }, 'NOEFLARE.md'],
      ['新建创作空间…', () => n.mountSpace(true)],
      ['挂载已有本地文件夹…', () => n.mountSpace(false)]
    ])
  }

  const openRowMenu = (e, x) => {
    if (!n.connected) return d.workMenu(x, e.currentTarget)
    const isPin = n.desk.pinned.some(y => y.id === x.id)
    const inDesk = isPin || n.desk.items.some(y => y.id === x.id)
    openMenu(e.currentTarget, [
      x.rel || x.title,
      ['打开到正文区', () => { onSetMode('stage'); onSelectWork(); return n.openWork(x.id) }],
      [isPin ? '取消置顶' : '置顶到在案', () => n.deskChange('pin', x.id, !isPin)],
      [inDesk ? '移出在案' : '加入在案', () => n.deskChange(inDesk ? 'remove' : 'add', x.id)],
      null,
      ['移动或重命名…', async () => { if (await d.flush()) await n.move(await n.call('work.read', { workId: x.id })) }],
      ['更多稿件操作…', async () => { const w = await n.call('work.read', { workId: x.id }); d.workMenu(n.localDoc(w), e.currentTarget) }]
    ], true)
  }

  const openItem = x => {
    run(async () => {
      onSetMode('stage')
      if (x.kind === 'exploration') {
        await n.openIdea(x.id)
      } else {
        onSelectWork()
        if (n.connected) await n.openWork(x.id)
        else d.openWork(x)
      }
    })
  }

  const renderRow = x => {
    const isIdea = x.kind === 'exploration'
    const active = mode === 'stage' && (isIdea ? n.idea === x.id : currentWorkId === x.id)
    const title = (!isIdea && x.id === n.work?.id ? d.current.title : x.title) || '未命名'
    const Icon = isIdea ? MessagesSquare : x.kind === 'script' ? Clapperboard : FileText
    return (
      <div key={x.id} className={'nf-side-row' + (active ? ' active' : '')}>
        <button type="button" title={x.rel || title} onClick={() => openItem(x)}>
          <Icon />
          <span className="nf-row-meta">
            <span className="nf-row-title">{title}</span>
            {x.excerpt && <span className="nf-row-sub">{x.excerpt.slice(0, 32)}</span>}
          </span>
        </button>
        {!isIdea && (
          <button className="nf-row-more" type="button" aria-label="更多操作" onClick={e => openRowMenu(e, x)}>
            <Ellipsis size={14} />
          </button>
        )}
      </div>
    )
  }

  const renderTree = (parent = '', depth = 0) => {
    const dirs = (n.folders || []).filter(v => v.split('/').slice(0, -1).join('/') === parent)
    return (
      <>
        {dirs.map(v => {
          const isFold = collapsed.includes(v)
          return (
            <div key={v}>
              <div className="nf-folder-head" style={{ '--pad': Math.min(36, depth * 10) + 'px' }}>
                <button type="button" onClick={() => setCollapsed(a => isFold ? a.filter(f => f !== v) : [...a, v])}>
                  {isFold ? <ChevronRight size={13} /> : <ChevronDown size={13} />}
                  <Folder size={14} />
                  <span>{v.split('/').at(-1)}</span>
                </button>
                <button className="nf-icon-btn" style={{ width: 22, height: 22 }} onClick={e => openNewMenu(e, v)}>
                  <Plus size={13} />
                </button>
              </div>
              {!isFold && renderTree(v, depth + 1)}
            </div>
          )
        })}
        {allRows.filter(x => (x.folder || '') === parent).map(renderRow)}
      </>
    )
  }

  const userName = d.prefs.displayName || '本地用户'
  const isNight = d.db.theme === 'night'
  const sideLogoSrc = document.getElementById('appLogo')?.dataset[d.prefs.icon || 'core']

  return (
    <>
      <div className="nf-side-top">
        <button
          type="button"
          className="nf-side-brand"
          title="重播启动动画 / 返回创作台"
          onClick={() => {
            if (mode !== 'stage') onSetMode('stage')
            else window.__replayNoefLareSplash?.()
          }}
        >
          {sideLogoSrc && <img src={sideLogoSrc} alt="NoefLare" />}
          <span>NoefLare</span>
        </button>
        <button className="nf-icon-btn" title="收起侧边栏 ⌘\" aria-label="收起侧边栏" onClick={onToggleSidebar}>
          <PanelLeft size={16} />
        </button>
      </div>

      {/* Clean Cindy-style Navigation (Single Source of Truth) */}
      <div className="nf-quick-actions">
        <button className="nf-nav-item" type="button" onClick={e => openNewMenu(e)}>
          <Plus /><span>新建创作</span><small>⌘N</small>
        </button>
        <button className="nf-nav-item" type="button" onClick={() => { setSearching(v => !v); setQuery(''); requestAnimationFrame(() => $('nf-side-search')?.focus()) }}>
          <Search /><span>搜索稿件</span><small>⌘K</small>
        </button>
        <div className="nf-nav-split">
          <button className="nf-nav-item capture-row" type="button" onClick={() => d.call('scan')}>
            <Flame className="flame-ico" /><span>燃料捕捉</span><small>⌥⇧S</small>
          </button>
          <button className="nf-split-caret" type="button" aria-label="更多捕捉方式" onClick={openCaptureMenu}>
            <ChevronDown size={13} />
          </button>
        </div>
        <button
          className={'nf-nav-item' + (mode === 'works' ? ' active' : '')}
          type="button"
          onClick={() => onSetMode(mode === 'works' ? 'stage' : 'works')}
        >
          <LayoutGrid /><span>作品库</span><span className="nf-nav-count">{allRows.length}</span>
        </button>
        <button
          className={'nf-nav-item' + (mode === 'corpus' ? ' active' : '')}
          type="button"
          onClick={() => onSetMode(mode === 'corpus' ? 'stage' : 'corpus')}
        >
          <Library /><span>语料总库</span><span className="nf-nav-count">{d.quotes.length}</span>
        </button>
      </div>

      {searching && (
        <div className="nf-search-inline">
          <Search />
          <input
            id="nf-side-search"
            type="search"
            autoFocus
            placeholder="搜索标题或正文…"
            value={query}
            onChange={e => setQuery(e.target.value)}
            onKeyDown={e => { if (e.key === 'Escape') { setQuery(''); setSearching(false) } }}
          />
          <button className="nf-icon-btn" style={{ width: 20, height: 20 }} onClick={() => { setQuery(''); setSearching(false) }}><X size={13} /></button>
        </div>
      )}

      <div className="nf-space-bar">
        <button className="nf-space-btn" type="button" onClick={openSpaceMenu}>
          <FolderOpen size={14} />
          <span>{n.space?.name || '日常散稿'}</span>
          <ChevronDown size={12} />
        </button>
        <div className="nf-space-tabs" role="group">
          <button type="button" aria-pressed={tab === 'desk'} onClick={() => setTab('desk')}>在案</button>
          <button type="button" aria-pressed={tab === 'all'} onClick={() => setTab('all')}>目录</button>
        </div>
      </div>

      <div className="nf-side-scroll">
        {query.trim() ? (
          <>
            <div className="nf-side-section">搜索结果</div>
            {(hits || allRows.filter(x => (x.title || '').includes(query))).map(renderRow)}
            {ideas.filter(x => (x.title || '').includes(query)).map(renderRow)}
          </>
        ) : (
          <>
            {n.connected && (
              <div className="nf-side-row">
                <button type="button" onClick={() => run(() => { onSetMode('stage'); onSelectWork(); return n.convention() })}>
                  <Compass />
                  <span className="nf-row-meta"><span className="nf-row-title">空间创作约定</span></span>
                </button>
              </div>
            )}

            {tab === 'desk' ? (
              <>
                {pinned.length > 0 && <><div className="nf-side-section">已置顶</div>{pinned.map(renderRow)}</>}
                <div className="nf-side-section"><span>正在创作</span><span>{activeDesk.length}</span></div>
                {activeDesk.map(renderRow)}
              </>
            ) : (
              <>
                <div className="nf-side-section">
                  <span>全部本地文件 ({allRows.length})</span>
                  <button className="nf-icon-btn" style={{ width: 22, height: 22 }} onClick={async () => {
                    const name = await dialog('新建文件夹', `位置：${n.space?.name || '日常散稿'}`, '创建', '')
                    if (name?.trim()) { await d.addFolder(name.trim()); toast('文件夹已创建') }
                  }}><FolderPlus size={13} /></button>
                </div>
                {renderTree()}
              </>
            )}

            {ideas.length > 0 && (
              <>
                <div className="nf-side-section"><span>空间构思</span><span>{ideas.length}</span></div>
                {ideas.map(renderRow)}
              </>
            )}
          </>
        )}
      </div>

      <div className="nf-side-foot">
        <button className="nf-user-pill" type="button" onClick={() => onOpenSettings('general')} title="打开设置 ⌘,">
          <span className="nf-avatar">{Array.from(userName)[0].toUpperCase()}</span>
          <span className="nf-user-meta">
            <strong>{userName}</strong>
            <small>{d.db.bio || 'NoefLare 0.7'}</small>
          </span>
        </button>
        <button
          className="nf-icon-btn"
          type="button"
          title={isNight ? '切换宣纸浅色' : '切换墨夜深色'}
          onClick={() => { d.db.theme = isNight ? 'ink' : 'night'; d.theme(d.db.theme); d.dirty() }}
        >
          {isNight ? <Sun size={15} /> : <Moon size={15} />}
        </button>
        <button className="nf-icon-btn" type="button" title="设置 ⌘," onClick={() => onOpenSettings('general')}>
          <Settings2 size={15} />
        </button>
      </div>
    </>
  )
}

export function AppShell() {
  const [, tick] = useState(0)
  const [mode, setMode] = useState('stage') // 'stage' | 'works' | 'corpus'
  const [sidebarOpen, setSidebarOpen] = useState(d.layout.sidebarOpen !== false)
  const [chatCollapsed, setChatCollapsed] = useState(d.layout.chatCollapsed === true)
  const [rightCollapsed, setRightCollapsed] = useState(d.layout.rightCollapsed === true)
  const [rightView, setRightView] = useState(d.layout.rightView || 'editor') // 'editor' | 'browser'
  const [corpusOpen, setCorpusOpen] = useState(d.layout.corpusOpen !== false) // Default ON: [正文 (LEFT) | 语料 (RIGHT)]
  const [canvasFull, setCanvasFull] = useState(false)
  const [settingsTab, setSettingsTab] = useState(null)
  const [activeThreadTitle, setActiveThreadTitle] = useState('新对话')

  const [browserTabs, setBrowserTabs] = useState(() => [makeBrowserTab('https://sspai.com', '少数派')])
  const [activeBrowserId, setActiveBrowserId] = useState(() => null)

  const [sideW, setSideW] = useState(d.layout.sideW || 236)
  const [chatW, setChatW] = useState(d.layout.chatW || 336)
  const [corpusW, setCorpusW] = useState(d.layout.corpusW || 292)
  const [vw, setVw] = useState(window.innerWidth || 1280)

  useEffect(() => {
    const onResize = () => setVw(window.innerWidth || 1280)
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])

  // Keep activeBrowserId valid
  useEffect(() => {
    if (browserTabs.length && !browserTabs.some(t => t.id === activeBrowserId)) {
      setActiveBrowserId(browserTabs[0].id)
    }
  }, [browserTabs, activeBrowserId])

  // Apply layout CSS vars & body classes cleanly so NOTHING clips horizontally
  useLayoutEffect(() => {
    document.body.classList.toggle('sidebar-closed', !sidebarOpen)
    document.body.classList.toggle('chat-collapsed', chatCollapsed)
    document.body.classList.toggle('right-collapsed', rightCollapsed)
    document.body.classList.toggle('canvas-full', canvasFull)
    document.body.classList.toggle('mode-gallery', mode !== 'stage')
    document.body.classList.toggle('platform-darwin', (window.noeflareElectron?.platform || 'darwin') === 'darwin')

    const effSide = (sidebarOpen && !canvasFull) ? sideW : 0
    const avail = Math.max(400, vw - effSide)
    let effChat = (!chatCollapsed && !canvasFull) ? chatW : 0
    let effCorpus = (rightView === 'editor' && corpusOpen && !rightCollapsed) ? corpusW : 0
    if (mode === 'stage' && !rightCollapsed && !canvasFull) {
      // Guarantee editor (#studio) always has at least 300px without ever clipping right edge!
      const minEditor = 300
      if (effChat + effCorpus + minEditor > avail) {
        if (effCorpus > 0) effCorpus = Math.max(210, Math.min(effCorpus, avail - effChat - minEditor))
        if (effChat + effCorpus + minEditor > avail && effChat > 0) {
          effChat = Math.max(210, avail - effCorpus - minEditor)
        }
      }
    }

    document.documentElement.style.setProperty('--sidebar-w', sideW + 'px')
    document.documentElement.style.setProperty('--chat-w', effChat + 'px')
    document.documentElement.style.setProperty('--corpus-w', effCorpus + 'px')

    const ra = $('rightArea')
    if (ra) {
      ra.dataset.view = rightView
      ra.dataset.corpus = corpusOpen ? 'on' : 'off'
    }
    d.studio?.resize()
  }, [mode, sidebarOpen, chatCollapsed, rightCollapsed, rightView, corpusOpen, canvasFull, sideW, chatW, corpusW, vw])

  useEffect(() => {
    d.remember({ sidebarOpen, chatCollapsed, rightCollapsed, rightView, corpusOpen, sideW, chatW, corpusW })
  }, [sidebarOpen, chatCollapsed, rightCollapsed, rightView, corpusOpen, sideW, chatW, corpusW])

  // Fluid Drag-Squeeze Resizers!
  useEffect(() => {
    const off1 = attachColResizer(
      $('sideResizer'),
      e => setSideW(Math.max(196, Math.min(330, Math.round(e.clientX)))),
      null,
      () => setSideW(236)
    )
    const off2 = attachColResizer(
      $('chatResizer'),
      e => {
        const stage = $('stageBody')?.getBoundingClientRect()
        if (!stage) return
        const x = e.clientX - stage.left
        // Drag LEFT past 185px -> squeeze AI Chat into Codex nav pill!
        if (x < 185) {
          setChatCollapsed(true)
          return
        }
        // Drag RIGHT past stage.width - 220 -> squeeze right workspace away!
        if (stage.width - x < 220) {
          setRightCollapsed(true)
          return
        }
        setChatCollapsed(false)
        setRightCollapsed(false)
        setChatW(Math.max(210, Math.min(stage.width - 280, Math.round(x))))
      },
      null,
      () => { setChatCollapsed(false); setRightCollapsed(false); setChatW(336) }
    )
    const off3 = attachColResizer(
      $('corpusResizer'),
      e => {
        const ra = $('rightArea')?.getBoundingClientRect()
        if (!ra) return
        const w = ra.right - e.clientX
        // Drag RIGHT past 180px -> squeeze right Corpus drawer back into top 语料 tab!
        if (w < 180) {
          setCorpusOpen(false)
          return
        }
        setCorpusOpen(true)
        setCorpusW(Math.max(210, Math.min(ra.width - 260, Math.round(w))))
      },
      null,
      () => { setCorpusOpen(true); setCorpusW(292) }
    )
    return () => { off1(); off2(); off3() }
  }, [])

  const openNewBrowserTab = useCallback((url = 'https://sspai.com', title = '') => {
    const t = makeBrowserTab(url, title)
    setBrowserTabs(prev => [...prev, t])
    setActiveBrowserId(t.id)
    setMode('stage')
    setRightCollapsed(false)
    setRightView('browser')
  }, [])

  const closeBrowserTab = useCallback((id, e) => {
    e?.stopPropagation()
    setBrowserTabs(prev => {
      const next = prev.filter(t => t.id !== id)
      if (!next.length) {
        setRightView('editor')
        return prev
      }
      if (id === activeBrowserId) setActiveBrowserId(next[next.length - 1].id)
      return next
    })
  }, [activeBrowserId])

  const updateBrowserTab = useCallback((id, patch) => {
    setBrowserTabs(prev => prev.map(t => t.id === id ? { ...t, ...patch } : t))
  }, [])

  // Wire global events & keyboard shortcuts
  useEffect(() => {
    const onWorkspace = () => tick(v => v + 1)
    const onOpenSettings = e => setSettingsTab(typeof e.detail === 'string' ? e.detail : 'general')
    const onOpenBrowserTab = e => {
      const url = e.detail?.url || 'https://sspai.com'
      openNewBrowserTab(url, e.detail?.title || '')
    }
    const onSwitchToEditor = e => {
      setMode('stage')
      setRightCollapsed(false)
      setRightView('editor')
      if (e.detail?.openCorpus === true) setCorpusOpen(true)
    }
    const onRevealCitation = () => {
      setMode('stage')
      setRightCollapsed(false)
      setRightView('editor')
      setCorpusOpen(true)
    }
    const onEnsureChatOpen = () => {
      setMode('stage')
      setCanvasFull(false)
      setChatCollapsed(false)
    }
    const onFocusCorpus = () => {
      setMode('stage')
      setRightCollapsed(false)
      setRightView('editor')
      setCorpusOpen(true)
      requestAnimationFrame(() => requestAnimationFrame(() => window.shiju?.focusLibrarySearch?.()))
    }
    const onKey = e => {
      if (e.isComposing || document.querySelector('dialog[open]')) return
      if (e.key === 'Escape' && canvasFull) { setCanvasFull(false); return }
      if ((e.metaKey || e.ctrlKey) && e.code === 'Backslash') {
        e.preventDefault()
        if (e.altKey) {
          setMode('stage'); setRightCollapsed(false); setRightView('editor'); setCorpusOpen(v => !v)
        } else {
          if (canvasFull) setCanvasFull(false)
          setSidebarOpen(v => !v)
        }
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 't') {
        e.preventDefault()
        openNewBrowserTab('https://www.bing.com', '新标签页')
      }
      if ((e.metaKey || e.ctrlKey) && e.key === ',') {
        e.preventDefault()
        setSettingsTab('general')
      }
    }
    window.addEventListener('workspace', onWorkspace)
    window.addEventListener('open-settings', onOpenSettings)
    window.addEventListener('open-browser-tab', onOpenBrowserTab)
    window.addEventListener('switch-to-editor', onSwitchToEditor)
    window.addEventListener('workbench-reveal-citation', onRevealCitation)
    window.addEventListener('ensure-chat-open', onEnsureChatOpen)
    window.addEventListener('focus-corpus-search', onFocusCorpus)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('workspace', onWorkspace)
      window.removeEventListener('open-settings', onOpenSettings)
      window.removeEventListener('open-browser-tab', onOpenBrowserTab)
      window.removeEventListener('switch-to-editor', onSwitchToEditor)
      window.removeEventListener('workbench-reveal-citation', onRevealCitation)
      window.removeEventListener('ensure-chat-open', onEnsureChatOpen)
      window.removeEventListener('focus-corpus-search', onFocusCorpus)
      window.removeEventListener('keydown', onKey)
    }
  }, [canvasFull, openNewBrowserTab])

  const logoSrc = document.getElementById('appLogo')?.dataset[d.prefs.icon || 'core']

  // Codex-style Unified Top Tabs Bar!
  const topTabsUI = (
    <>
      {(!sidebarOpen || canvasFull) && (
        <button
          className="nf-icon-btn"
          type="button"
          title="展开左侧导航栏 ⌘\"
          onClick={() => { setCanvasFull(false); setSidebarOpen(true) }}
        >
          <PanelLeft size={16} />
        </button>
      )}

      {/* Codex-style Collapsed Chat Pill */}
      {(mode === 'stage' && (chatCollapsed || canvasFull)) && (
        <button
          type="button"
          className="nf-pill-chat"
          onClick={() => { setCanvasFull(false); setChatCollapsed(false) }}
          title="展开 Noe 对话框"
        >
          {logoSrc && <img src={logoSrc} alt="" />}
          <span className="nf-pill-title">{activeThreadTitle || 'Noe 对话'}</span>
          <ChevronRight />
        </button>
      )}

      {mode !== 'stage' ? (
        <button type="button" className="nf-back-btn" onClick={() => setMode('stage')}>
          <ArrowLeft size={14} />
          <span>返回创作台</span>
        </button>
      ) : (
        <div className="nf-tabs-scroll" role="tablist" aria-label="画布与浏览器标签">
          <button
            type="button"
            role="tab"
            className={'nf-tab' + (rightView === 'editor' && !rightCollapsed ? ' active' : '')}
            onClick={() => { setRightCollapsed(false); setRightView('editor') }}
          >
            <PenLine /><span className="nf-tab-label">正文</span>
          </button>

          <button
            type="button"
            className={'nf-tab' + (rightView === 'editor' && !rightCollapsed && corpusOpen ? ' corpus-open' : '')}
            onClick={() => {
              if (rightView !== 'editor' || rightCollapsed) {
                setRightCollapsed(false)
                setRightView('editor')
                setCorpusOpen(true)
              } else {
                setCorpusOpen(v => !v)
              }
            }}
            title="在正文右侧展开或收起语料栏（也可向右拖动分隔线挤掉）"
          >
            <BookOpen /><span className="nf-tab-label">语料</span><span className="nf-cnt">{d.quotes.length}</span>
          </button>

          <span className="nf-tab-sep" />

          {browserTabs.map(t => (
            <div
              key={t.id}
              role="tab"
              tabIndex={0}
              className={'nf-tab' + (rightView === 'browser' && !rightCollapsed && activeBrowserId === t.id ? ' active' : '')}
              onClick={() => { setRightCollapsed(false); setActiveBrowserId(t.id); setRightView('browser') }}
              title={t.url}
            >
              <Globe />
              <span className="nf-tab-label">{(t.title || '网页').slice(0, 18)}</span>
              {browserTabs.length > 1 && (
                <button
                  type="button"
                  className="nf-tab-close"
                  aria-label="关闭标签页"
                  onClick={e => closeBrowserTab(t.id, e)}
                >
                  <X />
                </button>
              )}
            </div>
          ))}
        </div>
      )}

      {mode === 'stage' && (
        <button
          type="button"
          className="nf-tab-add"
          title="新标签页 ⌘T"
          aria-label="新标签页"
          onClick={() => openNewBrowserTab('https://www.bing.com', '新标签页')}
        >
          <Plus size={15} />
        </button>
      )}

      <span className="nf-spacer" />

      {mode === 'stage' && (
        <button
          type="button"
          className={'nf-full-btn' + (canvasFull ? ' on' : '')}
          onClick={() => {
            if (!canvasFull) { setRightCollapsed(false); setCanvasFull(true) }
            else setCanvasFull(false)
          }}
          title={canvasFull ? '退出全屏视图 (Esc)' : '全屏专注右侧画布/浏览器'}
        >
          {canvasFull ? <Minimize2 /> : <Maximize2 />}
          <span>{canvasFull ? '退出全屏视图' : '全屏视图'}</span>
        </button>
      )}
    </>
  )

  return (
    <>
      {createPortal(
        <Sidebar
          mode={mode}
          onSetMode={setMode}
          sidebarOpen={sidebarOpen}
          onToggleSidebar={() => setSidebarOpen(v => !v)}
          onOpenSettings={t => setSettingsTab(t)}
          onSelectWork={() => { setRightCollapsed(false); setRightView('editor') }}
        />,
        $('sidebarHost')
      )}

      {createPortal(topTabsUI, $('topTabs'))}

      {createPortal(
        <NoeCenter
          onCollapseToPill={() => setChatCollapsed(true)}
          onActiveTitleChange={setActiveThreadTitle}
        />,
        $('centerHost')
      )}

      {createPortal(
        <BrowserPane
          tabs={browserTabs}
          activeTabId={activeBrowserId}
          onUpdateTab={updateBrowserTab}
        />,
        $('browserSlot')
      )}

      {mode !== 'stage' && createPortal(
        <GalleryView
          mode={mode}
          onLeaveGallery={() => setMode('stage')}
          onOpenWork={x => {
            setMode('stage')
            setRightCollapsed(false)
            setRightView('editor')
            d.openWork(x)
          }}
        />,
        $('gallerySlot')
      )}

      {settingsTab && createPortal(
        <SettingsModal initialTab={settingsTab} onClose={() => setSettingsTab(null)} />,
        $('modalRoot')
      )}
    </>
  )
}
