import React, { useEffect, useRef, useState } from 'react'
import { ChevronLeft, ChevronRight, RotateCw, Search, Sparkles, MoreVertical, Globe } from 'lucide-react'
import { desk as d } from './services/desk.js'
import { openMenu, toast } from './ui.js'
import { registerActiveBrowserReader, getWorkbenchArtifactState } from './workbench/store.js'

const QUICK_SITES = [
  { label: '少数派', url: 'https://sspai.com' },
  { label: '知乎', url: 'https://www.zhihu.com' },
  { label: '维基百科', url: 'https://zh.wikipedia.org' },
  { label: 'Hacker News', url: 'https://news.ycombinator.com' },
]

export function normalizeUrl(raw) {
  const s = String(raw || '').trim()
  if (!s) return ''
  if (/^https?:\/\//i.test(s)) return s
  if (/^[a-z0-9-]+(\.[a-z0-9-]+)+([/:?#].*)?$/i.test(s)) return 'https://' + s
  return 'https://www.bing.com/search?q=' + encodeURIComponent(s)
}

function SingleBrowserTab({ tab, isActive, onUpdateTab, onRegisterTabApi }) {
  const wvRef = useRef(null)
  const pendingExtract = useRef(new Map())
  const hasRealUrl = Boolean(tab.url && /^https?:\/\//i.test(tab.url))
  const [mountUrl, setMountUrl] = useState(() => (hasRealUrl ? tab.url : ''))
  const [urlInput, setUrlInput] = useState(hasRealUrl ? tab.url : '')
  const [ntpQuery, setNtpQuery] = useState('')
  const [loading, setLoading] = useState(false)
  const [canBack, setCanBack] = useState(false)
  const [canForward, setCanForward] = useState(false)
  const preloadUrl = window.noeflareElectron?.browserPreloadUrl || ''

  useEffect(() => {
    const isReal = Boolean(tab.url && /^https?:\/\//i.test(tab.url))
    setUrlInput(isReal ? tab.url : '')
    if (isReal && !mountUrl) {
      setMountUrl(tab.url)
    }
  }, [tab.id, tab.url, mountUrl])

  const navigate = (raw) => {
    const target = normalizeUrl(raw)
    if (!target) return
    setUrlInput(target)
    onUpdateTab(tab.id, { url: target, title: tab.title === '新标签页' ? target.replace(/^https?:\/\/(www\.)?/i, '').split('/')[0] : tab.title })
    if (!mountUrl) {
      setMountUrl(target)
    } else if (wvRef.current && typeof wvRef.current.loadURL === 'function') {
      wvRef.current.loadURL(target).catch(() => {})
    }
  }

  const extractPage = () => new Promise((resolve, reject) => {
    const wv = wvRef.current
    if (!wv || typeof wv.send !== 'function') {
      reject(new Error('当前为新标签页，请先打开一个网页'))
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

  const fillPage = async (payload) => {
    const wv = wvRef.current
    if (!wv || typeof wv.executeJavaScript !== 'function') {
      return { ok: false, filledTitle: false, filledBody: false, message: '内置浏览器尚未就绪，正文已复制到剪贴板' }
    }
    const script = `(() => {
      const p = ${JSON.stringify(payload || {})};
      const isVisible = (el) => {
        if (!el || !(el instanceof HTMLElement)) return false;
        const r = el.getBoundingClientRect();
        const st = window.getComputedStyle(el);
        return r.width > 0 && r.height > 0 && st.visibility !== "hidden" && st.display !== "none";
      };
      const setNativeValue = (el, val) => {
        if (!el) return false;
        el.focus();
        const proto = el.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
        const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
        if (setter) setter.call(el, val);
        else el.value = val;
        el.dispatchEvent(new Event("input", { bubbles: true }));
        el.dispatchEvent(new Event("change", { bubbles: true }));
        return true;
      };
      const pickFirst = (selectors) => {
        for (const sel of selectors) {
          const list = [...document.querySelectorAll(sel)];
          const hit = list.find(isVisible);
          if (hit) return hit;
        }
        return null;
      };
      const titleSelectorsByPlatform = {
        wechat_mp: ['#title', 'textarea[placeholder*="标题"]', 'input[placeholder*="标题"]', '#js_title'],
        zhihu: ['textarea[placeholder*="请输入标题"]', 'input[placeholder*="标题"]', 'textarea.Input'],
        xiaohongshu: ['input[placeholder*="填写标题"]', 'input[placeholder*="标题"]'],
        weibo: [],
        x: [],
      };
      const bodySelectorsByPlatform = {
        wechat_mp: ['.ProseMirror[contenteditable="true"]', '#ueditor_0', '[contenteditable="true"].rich_media_content', 'div[contenteditable="true"]'],
        zhihu: ['.public-DraftEditor-content[contenteditable="true"]', '.ProseMirror[contenteditable="true"]', '[contenteditable="true"]'],
        xiaohongshu: ['.tiptap[contenteditable="true"]', '.ProseMirror[contenteditable="true"]', '.ql-editor[contenteditable="true"]', '[contenteditable="true"]', 'textarea[placeholder*="正文"]'],
        weibo: ['textarea[placeholder*="有什么新鲜事"]', 'textarea'],
        x: ['[data-testid="tweetTextarea_0"][contenteditable="true"]', '[role="textbox"][contenteditable="true"]', '[contenteditable="true"]'],
      };
      const titleEl = p.title ? pickFirst(titleSelectorsByPlatform[p.platformId] || ['input[placeholder*="标题"]', 'textarea[placeholder*="标题"]']) : null;
      let filledTitle = false;
      if (titleEl && p.title) {
        if (titleEl.tagName === "INPUT" || titleEl.tagName === "TEXTAREA") {
          filledTitle = setNativeValue(titleEl, p.title);
        } else if (titleEl.isContentEditable) {
          titleEl.focus();
          document.execCommand("selectAll", false);
          filledTitle = document.execCommand("insertText", false, p.title);
          titleEl.dispatchEvent(new Event("input", { bubbles: true }));
        }
      }
      const bodyEl = (p.html || p.text) ? pickFirst(bodySelectorsByPlatform[p.platformId] || ['[contenteditable="true"]', 'textarea']) : null;
      let filledBody = false;
      if (bodyEl && (p.html || p.text)) {
        if (bodyEl.tagName === "TEXTAREA" || bodyEl.tagName === "INPUT") {
          filledBody = setNativeValue(bodyEl, p.text || "");
        } else if (bodyEl.isContentEditable) {
          bodyEl.focus();
          try {
            const dt = new DataTransfer();
            if (p.supportsHtml && p.html) dt.setData("text/html", p.html);
            dt.setData("text/plain", p.text || "");
            const evt = new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData: dt });
            bodyEl.dispatchEvent(evt);
            filledBody = true;
          } catch {}
          if ((bodyEl.textContent || "").trim().length < Math.min(4, (p.text || "").trim().length)) {
            try {
              if (p.supportsHtml && p.html) filledBody = document.execCommand("insertHTML", false, p.html) || filledBody;
              else filledBody = document.execCommand("insertText", false, p.text || "") || filledBody;
              bodyEl.dispatchEvent(new Event("input", { bubbles: true }));
            } catch {}
          }
        }
      }
      const hasPassword = !!pickFirst(['input[type="password"]']);
      const loginHint = /login|signin|passport/i.test(String(location.href || ""));
      const needsLogin = (hasPassword || loginHint) && !filledTitle && !filledBody;
      return { ok: filledTitle || filledBody, filledTitle, filledBody, needsLogin };
    })()`
    try {
      const res = await wv.executeJavaScript(script, true)
      if (res?.needsLogin) {
        const message = '目标页面需要登录，正文已复制到剪贴板，登录后可直接粘贴'
        toast(message)
        return { ...res, message }
      }
      if (!res?.filledTitle && !res?.filledBody) {
        const message = '未识别到可编辑输入框，正文已复制到剪贴板，请直接粘贴'
        toast(message)
        return { ...(res || {}), ok: false, filledTitle: false, filledBody: false, message }
      }
      const message = '已填充到内置浏览器草稿（不会自动点击发布按钮），正文也已备份到剪贴板'
      toast(message)
      return { ...res, message }
    } catch {
      const message = '自动填充失败，正文已复制到剪贴板，请直接粘贴'
      toast(message)
      return { ok: false, filledTitle: false, filledBody: false, message }
    }
  }

  useEffect(() => {
    onRegisterTabApi(tab.id, { extractPage, getWebContentsId, fillPage })
    return () => onRegisterTabApi(tab.id, null)
  }, [tab.id, mountUrl])

  useEffect(() => {
    const wv = wvRef.current
    if (!wv || !mountUrl) return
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
          originApp: 'Susie 内置浏览器',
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
  }, [tab.id, tab.title, tab.url, mountUrl])

  async function sendPageToNoe() {
    try {
      const page = await extractPage()
      window.dispatchEvent(new CustomEvent('attach-webpage', { detail: page }))
      window.dispatchEvent(new CustomEvent('ensure-chat-open'))
      toast(`已将《${page.title.slice(0, 22)}》附带到当前对话`)
    } catch (e) {
      toast(e.message || '无法读取当前页面')
    }
  }

  const openMoreBrowserMenu = e => {
    openMenu(e.currentTarget, [
      {
        label: '读取当前网页送入对话',
        disabled: !mountUrl,
        onClick: () => sendPageToNoe(),
      },
      {
        label: '在系统默认浏览器中打开',
        disabled: !mountUrl,
        onClick: () => { if (tab.url) window.open(tab.url, '_blank') },
      },
      null,
      {
        label: '返回纯净新标签页',
        disabled: !mountUrl,
        onClick: () => {
          setMountUrl('')
          setUrlInput('')
          onUpdateTab(tab.id, { url: '', title: '新标签页' })
        },
      },
    ], true)
  }

  const recentClippedUrls = (d.corpus || [])
    .filter(c => c.originUrl && /^https?:\/\//i.test(c.originUrl))
    .reduce((acc, c) => {
      if (!acc.some(x => x.url === c.originUrl)) {
        acc.push({ title: c.originTitle || c.originUrl.replace(/^https?:\/\/(www\.)?/i, '').slice(0, 36), url: c.originUrl })
      }
      return acc
    }, [])
    .slice(0, 4)

  return (
    <div className="nf-browser-instance" style={{ display: isActive ? 'flex' : 'none', flexDirection: 'column', flex: 1, minHeight: 0 }}>
      <div className="nf-brw-navbar">
        <button type="button" className="nf-icon-btn" title="后退" disabled={!canBack || !mountUrl} onClick={() => wvRef.current?.goBack()}>
          <ChevronLeft size={15} />
        </button>
        <button type="button" className="nf-icon-btn" title="前进" disabled={!canForward || !mountUrl} onClick={() => wvRef.current?.goForward()}>
          <ChevronRight size={15} />
        </button>
        <button type="button" className="nf-icon-btn" title="刷新" disabled={!mountUrl} onClick={() => wvRef.current?.reload()}>
          <RotateCw size={13.5} className={loading ? 'nf-spin' : ''} />
        </button>

        <form className="nf-brw-omnibox" onSubmit={e => { e.preventDefault(); navigate(urlInput) }}>
          <Search size={13} />
          <input
            type="text"
            value={urlInput}
            onChange={e => setUrlInput(e.target.value)}
            onFocus={e => e.target.select()}
            placeholder="新标签页 · 搜索或输入网址"
            aria-label="浏览器地址栏"
          />
        </form>

        {mountUrl && (
          <button type="button" className="nf-icon-btn" title="提取当前网页全文发给伙伴讨论" onClick={sendPageToNoe}>
            <Sparkles size={14} />
          </button>
        )}
        <button type="button" className="nf-icon-btn" title="更多浏览器操作" onClick={openMoreBrowserMenu}>
          <MoreVertical size={14} />
        </button>
      </div>

      {!mountUrl ? (
        <div className="nf-brw-ntp">
          <form
            className="nf-brw-ntp-search"
            onSubmit={e => {
              e.preventDefault()
              if (ntpQuery.trim()) navigate(ntpQuery)
            }}
          >
            <Search size={15} />
            <input
              type="text"
              value={ntpQuery}
              onChange={e => setNtpQuery(e.target.value)}
              placeholder="搜索或输入网址"
              autoFocus
            />
          </form>

          <div className="nf-brw-ntp-sec">
            <div className="nf-brw-ntp-sec-head">
              <span>• 正在运行与最近摘录的页面</span>
            </div>
            {recentClippedUrls.length === 0 ? (
              <div className="nf-brw-ntp-card">
                伙伴或你打开的网页会出现在这里，在页面中划选任意文字可直接零误差收入语料库或送入当前对话。
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                {recentClippedUrls.map(item => (
                  <button
                    key={item.url}
                    type="button"
                    className="nf-brw-ntp-link"
                    style={{ width: '100%', justifyContent: 'flex-start', height: 36 }}
                    onClick={() => navigate(item.url)}
                  >
                    <Globe size={13} style={{ color: 'var(--muted)', flex: 'none' }} />
                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{item.title}</span>
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="nf-brw-ntp-sec">
            <div className="nf-brw-ntp-sec-head">
              <span>常用参考站点</span>
            </div>
            <div className="nf-brw-ntp-links">
              {QUICK_SITES.map(site => (
                <button key={site.url} type="button" className="nf-brw-ntp-link" onClick={() => navigate(site.url)}>
                  <span>{site.label}</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      ) : (
        <div className="nf-webview-wrap">
          {loading && <div className="nf-browser-loading" />}
          <webview
            ref={wvRef}
            src={mountUrl}
            partition="persist:noeflare-browser"
            preload={preloadUrl || undefined}
            allowpopups="true"
          />
        </div>
      )}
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
    window.__noeflareFillBrowserPage = async (payload) => {
      if (!tabs.length) {
        const message = '右侧内置浏览器当前没有打开网页，正文已复制到剪贴板'
        toast(message)
        return { ok: false, filledTitle: false, filledBody: false, message }
      }
      const activeFn = tabApis.current.get(activeTabId)?.fillPage
      const values = [...tabApis.current.values()]
      const fn = activeFn || values[values.length - 1]?.fillPage
      if (!fn) {
        const message = '内置浏览器尚未就绪，正文已复制到剪贴板'
        toast(message)
        return { ok: false, filledTitle: false, filledBody: false, message }
      }
      return fn(payload)
    }
    return () => {
      registerActiveBrowserReader(null)
      delete window.__noeflareFillBrowserPage
    }
  }, [tabs, activeTabId])

  const registerTabApi = (id, api) => {
    if (api) tabApis.current.set(id, api)
    else tabApis.current.delete(id)
  }

  if (!tabs.length) return null

  return (
    <div className="nf-browser-shell" style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>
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
