import React, { useEffect, useRef, useState } from 'react'
import { ArrowLeft, ArrowRight, RotateCw, Globe, ExternalLink } from 'lucide-react'
import { IconNoeSpark } from './AppIcon.jsx'
import { desk as d } from './services/desk.js'
import { toast } from './ui.js'
import { registerActiveBrowserReader, getWorkbenchArtifactState } from './workbench/store.js'

const BOOKMARKS = [
  { label: '少数派', url: 'https://sspai.com' },
  { label: '维基百科', url: 'https://zh.wikipedia.org' },
  { label: 'DeepSeek', url: 'https://chat.deepseek.com' },
  { label: 'ChatGPT', url: 'https://chatgpt.com' },
  { label: '知乎', url: 'https://www.zhihu.com' },
  { label: 'Hacker News', url: 'https://news.ycombinator.com' }
]

export function normalizeUrl(raw) {
  const s = String(raw || '').trim()
  if (!s) return 'https://sspai.com'
  if (/^https?:\/\//i.test(s)) return s
  if (/^[a-z0-9-]+(\.[a-z0-9-]+)+([/:?#].*)?$/i.test(s)) return 'https://' + s
  return 'https://www.bing.com/search?q=' + encodeURIComponent(s)
}

function SingleBrowserTab({ tab, isActive, onUpdateTab, onRegisterTabApi }) {
  const wvRef = useRef(null)
  const pendingExtract = useRef(new Map())
  const [initialUrl] = useState(tab.url)
  const [urlInput, setUrlInput] = useState(tab.url)
  const [loading, setLoading] = useState(false)
  const [canBack, setCanBack] = useState(false)
  const [canForward, setCanForward] = useState(false)
  const preloadUrl = window.noeflareElectron?.browserPreloadUrl || ''

  useEffect(() => {
    setUrlInput(tab.url)
  }, [tab.id])

  const navigate = (raw) => {
    const target = normalizeUrl(raw)
    setUrlInput(target)
    onUpdateTab(tab.id, { url: target })
    if (wvRef.current && typeof wvRef.current.loadURL === 'function') {
      wvRef.current.loadURL(target).catch(() => {})
    }
  }

  const extractPage = () => new Promise((resolve, reject) => {
    const wv = wvRef.current
    if (!wv || typeof wv.send !== 'function') {
      reject(new Error('内置浏览器尚未就绪'))
      return
    }
    const reqId = crypto.randomUUID()
    const timer = setTimeout(() => {
      pendingExtract.current.delete(reqId)
      reject(new Error('读取当前网页超时，请等待页面加载完成'))
    }, 5000)
    pendingExtract.current.set(reqId, payload => {
      clearTimeout(timer)
      resolve(payload)
    })
    wv.send('nf-extract-page', reqId)
  })

  const getWebContentsId = () => {
    const wv = wvRef.current
    if (!wv || typeof wv.getWebContentsId !== 'function') return null
    try { return wv.getWebContentsId() } catch { return null }
  }

  useEffect(() => {
    onRegisterTabApi(tab.id, { extractPage, getWebContentsId })
    return () => onRegisterTabApi(tab.id, null)
  }, [tab.id])

  useEffect(() => {
    const wv = wvRef.current
    if (!wv) return
    const syncNav = () => {
      try {
        setCanBack(wv.canGoBack())
        setCanForward(wv.canGoForward())
      } catch {}
    }
    const onStart = () => { setLoading(true); onUpdateTab(tab.id, { loading: true }) }
    const onStop = () => { setLoading(false); onUpdateTab(tab.id, { loading: false }); syncNav() }
    const onNav = e => {
      if (e.url) {
        setUrlInput(e.url)
        onUpdateTab(tab.id, { url: e.url })
      }
      syncNav()
    }
    const onTitle = e => {
      if (e.title) onUpdateTab(tab.id, { title: e.title })
    }
    const onFailLoad = e => {
      // Ignore ERR_ABORTED (-3) which is benign during redirects or fast tab switches
      if (e.errorCode === -3) return
      setLoading(false)
      onUpdateTab(tab.id, { loading: false })
    }
    const onIpc = async e => {
      if (e.channel === 'nf-page-extracted') {
        const data = e.args?.[0]
        const fn = data?.reqId && pendingExtract.current.get(data.reqId)
        if (fn) { pendingExtract.current.delete(data.reqId); fn(data) }
        return
      }
      if (e.channel === 'nf-browser-selection') {
        const sel = e.args?.[0]
        if (!sel?.text) return
        const meta = {
          source: '网页阅读',
          sourceType: 'web',
          originApp: 'NoefLare 内置浏览器',
          originTitle: sel.originTitle || tab.title,
          originUrl: sel.originUrl || tab.url,
          context: sel.context || sel.text
        }
        if (sel.action === 'clip') {
          const ok = await d.add(sel.text, '', meta)
          toast(ok ? '已零错字收入语料库' : '这条语料已在库中')
        } else if (sel.action === 'ask') {
          await d.add(sel.text, '', meta)
          const match = d.corpus.find(q => q.text === sel.text) || { id: crypto.randomUUID(), text: sel.text, note: '', ...meta }
          window.dispatchEvent(new CustomEvent('attach', { detail: match }))
          window.dispatchEvent(new CustomEvent('ensure-chat-open'))
          toast('已送入对话')
        } else if (sel.action === 'insert') {
          await d.add(sel.text, '', meta)
          const match = d.corpus.find(q => q.text === sel.text) || { id: crypto.randomUUID(), text: sel.text, note: '', ...meta }
          window.dispatchEvent(new CustomEvent('switch-to-editor', { detail: { openCorpus: false } }))
          requestAnimationFrame(() => d.studio.insert(match))
          toast('已存入语料并带出处插入正文')
        }
      }
    }

    wv.addEventListener('did-start-loading', onStart)
    wv.addEventListener('did-stop-loading', onStop)
    wv.addEventListener('did-navigate', onNav)
    wv.addEventListener('did-navigate-in-page', onNav)
    wv.addEventListener('page-title-updated', onTitle)
    wv.addEventListener('did-fail-load', onFailLoad)
    wv.addEventListener('ipc-message', onIpc)
    return () => {
      wv.removeEventListener('did-start-loading', onStart)
      wv.removeEventListener('did-stop-loading', onStop)
      wv.removeEventListener('did-navigate', onNav)
      wv.removeEventListener('did-navigate-in-page', onNav)
      wv.removeEventListener('page-title-updated', onTitle)
      wv.removeEventListener('did-fail-load', onFailLoad)
      wv.removeEventListener('ipc-message', onIpc)
    }
  }, [tab.id, tab.title, tab.url])

  async function sendPageToNoe() {
    try {
      const page = await extractPage()
      window.dispatchEvent(new CustomEvent('attach-webpage', { detail: page }))
      window.dispatchEvent(new CustomEvent('ensure-chat-open'))
      toast(`🌐 已将《${page.title.slice(0, 22)}》附带到 Noe 对话`)
    } catch (e) {
      toast(e.message || '无法读取当前页面')
    }
  }

  return (
    <div className="nf-browser-instance" style={{ display: isActive ? 'flex' : 'none' }}>
      <div className="nf-browser-bar">
        <button className="nf-icon-btn" title="后退" disabled={!canBack} onClick={() => wvRef.current?.goBack()}>
          <ArrowLeft size={15} />
        </button>
        <button className="nf-icon-btn" title="前进" disabled={!canForward} onClick={() => wvRef.current?.goForward()}>
          <ArrowRight size={15} />
        </button>
        <button className="nf-icon-btn" title="刷新" onClick={() => wvRef.current?.reload()}>
          <RotateCw size={14} />
        </button>
        <form className="nf-url-form" onSubmit={e => { e.preventDefault(); navigate(urlInput) }}>
          <Globe size={13} />
          <input
            type="text"
            value={urlInput}
            onChange={e => setUrlInput(e.target.value)}
            onFocus={e => e.target.select()}
            placeholder="输入网址或搜索词，在页面划选文字可直接收入语料…"
            aria-label="内置浏览器地址栏"
          />
        </form>
        <button className="nf-browser-ask" type="button" onClick={sendPageToNoe} title="提取当前网页全文发给 Noe 讨论">
          <IconNoeSpark size={13} />
          <span>读本页</span>
        </button>
        <button className="nf-icon-btn" title="在系统浏览器打开" onClick={() => window.open(tab.url, '_blank')}>
          <ExternalLink size={14} />
        </button>
      </div>

      <div className="nf-bookmarks">
        {BOOKMARKS.map(b => (
          <button key={b.url} type="button" onClick={() => navigate(b.url)}>{b.label}</button>
        ))}
      </div>

      <div className="nf-webview-wrap">
        {loading && <div className="nf-browser-loading" />}
        <webview
          ref={wvRef}
          src={initialUrl}
          partition="persist:noeflare-browser"
          preload={preloadUrl || undefined}
          allowpopups="true"
        />
      </div>
    </div>
  )
}

export function BrowserPane({ tabs, activeTabId, onUpdateTab }) {
  const tabApis = useRef(new Map())

  useEffect(() => {
    registerActiveBrowserReader({
      getState: () => {
        const active = activeTabId ? tabs.find(t => t.id === activeTabId) : null
        if (active) {
          const api = tabApis.current.get(active.id)
          return {
            type: 'web',
            url: active.url,
            title: active.title,
            loading: !!active.loading,
            webContentsId: api?.getWebContentsId?.() ?? null,
          }
        }
        return getWorkbenchArtifactState()
      },
      extractPage: async () => {
        if (!tabs.length) throw new Error('右侧内置浏览器当前没有打开网页')
        const fn = tabApis.current.get(activeTabId)?.extractPage
        if (!fn) {
          const values = [...tabApis.current.values()]
          const latest = values[values.length - 1]?.extractPage
          if (!latest) throw new Error('内置浏览器尚未就绪')
          return latest()
        }
        return fn()
      }
    })
    return () => registerActiveBrowserReader(null)
  }, [tabs, activeTabId])

  const registerTabApi = (id, api) => {
    if (api) tabApis.current.set(id, api)
    else tabApis.current.delete(id)
  }

  if (!tabs.length) return null

  return (
    <div className="nf-browser-shell">
      {tabs.map(tab => (
        <SingleBrowserTab
          key={tab.id}
          tab={tab}
          isActive={tab.id === activeTabId}
          onUpdateTab={onUpdateTab}
          onRegisterTabApi={registerTabApi}
        />
      ))}
    </div>
  )
}
