import React, { useState, useRef, useEffect, useLayoutEffect, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import { Plus, ArrowUp, Minus, X, Quote, Paperclip } from 'lucide-react'
import { IconNoeSpark } from './AppIcon.jsx'
import { desk as d } from './main.js'
import { noe } from './hearth.js'
import { openMenu, report, run, toast } from './ui.js'
import { BrandMark } from './BrandMark.jsx'
import { ModelPicker } from './ChatWidgets.jsx'
import * as MotionMod from './vendor/motion.js'
import {
  store, subscribe, readVersion, prepare, selection, signal
} from './noe-store.js'

const M = MotionMod?.animate
  ? MotionMod
  : (typeof window !== 'undefined' ? window.Motion : null)

const useHub = () => useSyncExternalStore(subscribe, readVersion)

function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const fr = new FileReader()
    fr.onload = () => resolve(String(fr.result || ''))
    fr.onerror = () => reject(new Error('读取图片失败'))
    fr.readAsDataURL(file)
  })
}

/**
 * Floating AI composer & bottom-right flame bubble for Space Editor Mode,
 * powered by Motion 12 FLIP/spring morph transitions so collapsing/expanding never jumps.
 */
export function SpaceFloatComposer({
  floatMode = 'floating', // 'floating' | 'bubble'
  onSetFloatMode,
  activeTitle = '未命名文章',
  onHandoffToChat
}) {
  useHub()
  const [draft, setDraft] = useState({
    text: '',
    clips: [],
    images: [],
    selection: null,
    provider: '',
    model: '',
    reasoningEffort: ''
  })
  const [floatHover, setFloatHover] = useState(false)
  const [sending, setSending] = useState(false)
  const [liveSkills, setLiveSkills] = useState([])
  const fieldRef = useRef(null)
  const fileInputRef = useRef(null)
  const morphRef = useRef(null)
  const prevModeRef = useRef(floatMode)

  useEffect(() => {
    const spaceId = noe.space?.id
    if (!noe.connected || !spaceId) return
    noe.request('skill.list', { spaceId }).then(rows => setLiveSkills(Array.isArray(rows) ? rows : [])).catch(() => {})
  }, [noe.connected, noe.space?.id])

  const focusInput = () => requestAnimationFrame(() => fieldRef.current?.focus())

  // Smooth spring morph animation between centered floating composer bar and bottom-right flame bubble.
  // Never writes horizontal translate offsets that conflict with CSS margin-inline centering.
  useLayoutEffect(() => {
    const el = morphRef.current
    if (!el || prevModeRef.current === floatMode) return
    prevModeRef.current = floatMode
    if (!M?.animate || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return

    const keyframes = floatMode === 'bubble'
      ? { scale: [0.68, 1], opacity: [0, 1] }
      : { y: [14, 0], scale: [0.94, 1], opacity: [0, 1] }

    try {
      const anim = M.animate(el, keyframes, {
        type: M.spring || 'spring',
        bounce: floatMode === 'bubble' ? 0.18 : 0.14,
        visualDuration: floatMode === 'bubble' ? 0.26 : 0.28
      })
      if (anim?.finished?.then) {
        anim.finished.then(() => {
          el.style.transform = ''
          el.style.opacity = ''
        }).catch(() => {})
      }
    } catch {}
  }, [floatMode])

  useEffect(() => {
    const onAttach = e => {
      const clip = e.detail
      if (!clip?.id || !clip.text?.trim()) return
      setDraft(prev => {
        if (prev.clips.some(x => x.id === clip.id)) return prev
        if (prev.clips.length >= 12) return prev
        return { ...prev, clips: [...prev.clips, { ...clip, includeNote: !!clip.note }] }
      })
      onSetFloatMode?.('floating')
      focusInput()
    }
    const onAskSelection = () => run(async () => {
      const a = await prepare()
      const sel = selection(a)
      setDraft(prev => ({ ...prev, selection: sel }))
      onSetFloatMode?.('floating')
      focusInput()
    })
    const onCompose = e => {
      const { text = '', clips = [], mark = null } = e.detail || {}
      setDraft(prev => {
        const nextClips = [...prev.clips]
        for (const c of clips) {
          if (c?.id && !nextClips.some(x => x.id === c.id) && nextClips.length < 12) {
            nextClips.push({ ...c, includeNote: !!c.note })
          }
        }
        return {
          ...prev,
          text: text || prev.text,
          clips: nextClips,
          selection: mark || prev.selection
        }
      })
      onSetFloatMode?.('floating')
      focusInput()
    }
    window.addEventListener('attach', onAttach)
    window.addEventListener('ask-selection', onAskSelection)
    window.addEventListener('compose-request', onCompose)
    return () => {
      window.removeEventListener('attach', onAttach)
      window.removeEventListener('ask-selection', onAskSelection)
      window.removeEventListener('compose-request', onCompose)
    }
  }, [onSetFloatMode])

  const host = typeof document !== 'undefined' ? document.getElementById('studio') : null
  if (!host) return null

  const ready = !sending && (!!draft.text.trim() || (draft.images?.length > 0)) && !!store.providers.length

  async function addImageFiles(fileList) {
    const files = [...(fileList || [])].filter(f => /^image\//i.test(f.type)).slice(0, 4)
    if (!files.length) return
    const added = []
    for (const f of files) {
      const dataUrl = await readFileAsDataUrl(f)
      added.push({ id: crypto.randomUUID(), name: f.name || 'image.png', dataUrl })
    }
    setDraft(prev => ({ ...prev, images: [...prev.images, ...added].slice(0, 6) }))
    onSetFloatMode?.('floating')
    focusInput()
  }

  function onPaste(e) {
    const items = [...(e.clipboardData?.items || [])]
    const imgs = items.filter(it => it.type.startsWith('image/')).map(it => it.getAsFile()).filter(Boolean)
    if (imgs.length) {
      e.preventDefault()
      addImageFiles(imgs).catch(report)
    }
  }

  function openAttachMenu(e) {
    const rows = [
      ['上传图片…', () => fileInputRef.current?.click()]
    ]
    if (noe.activeArticleId) {
      rows.push(['当前文章选段', async () => {
        const a = await prepare()
        const sel = selection(a)
        setDraft(prev => ({ ...prev, selection: sel }))
        focusInput()
      }])
    }
    if (d.corpus.length) {
      rows.push('最近语料', ...d.corpus.slice(0, 10).map(q => [
        q.text.slice(0, 36),
        () => {
          setDraft(prev => {
            if (prev.clips.some(x => x.id === q.id)) return prev
            return { ...prev, clips: [...prev.clips, { ...q, includeNote: !!q.note }] }
          })
          focusInput()
        },
        q.source === '屏幕摘录' ? '屏幕捕捉' : q.source
      ]))
    }
    openMenu(e.currentTarget, rows)
  }

  function openSkillMenu(e) {
    const enabledSkills = liveSkills.filter(s => s.enabled && s.userInvocable)
    const rows = []
    if (enabledSkills.length) {
      rows.push('已启用技能（点击填入）')
      for (const s of enabledSkills) {
        rows.push([
          `/${s.name}`,
          () => {
            setDraft(prev => ({ ...prev, text: [prev.text.trimEnd(), `/${s.name} `].filter(Boolean).join(' ') }))
            focusInput()
          },
          (s.description || '').slice(0, 20)
        ])
      }
      rows.push(null)
    }
    rows.push(['管理技能与 MCP…', () => signal('open-settings', 'skills')])
    openMenu(e.currentTarget, rows)
  }

  function onKeyDown(e) {
    if (!sending && !e.nativeEvent.isComposing && !e.metaKey && !e.ctrlKey &&
      (e.key === '@' || e.key === '/') && (!draft.text || /\s$/.test(draft.text)) && e.currentTarget.selectionStart === draft.text.length) {
      e.preventDefault()
      if (e.key === '@') openAttachMenu(e)
      else openSkillMenu(e)
      return
    }
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && e.keyCode !== 229) {
      e.preventDefault()
      if (ready) submit()
    }
  }

  async function submit() {
    if (!ready) return
    setSending(true)
    const payload = {
      text: draft.text,
      clips: [...draft.clips],
      images: [...draft.images],
      selection: draft.selection,
      provider: draft.provider,
      model: draft.model,
      reasoningEffort: draft.reasoningEffort
    }
    try {
      setDraft(prev => ({ ...prev, text: '', clips: [], images: [], selection: null }))
      await onHandoffToChat?.(payload)
    } catch (e) {
      setDraft(prev => ({ ...prev, ...payload }))
      toast(e?.message || '无法发起对话')
      report(e)
    } finally {
      setSending(false)
    }
  }

  if (floatMode === 'bubble') {
    return createPortal(
      <button
        ref={morphRef}
        type="button"
        className="nf-chat-bubble"
        title={`展开 Noe 悬浮协作条 · 《${activeTitle}》`}
        aria-label="展开 Noe 悬浮协作条"
        onClick={() => {
          onSetFloatMode?.('floating')
          focusInput()
        }}
      >
        <BrandMark size={24} variant={d.prefs.icon || 'core'} interactive={false} />
      </button>,
      host
    )
  }

  const hasAttachments = !!(draft.selection || draft.clips.length || draft.images.length)

  return createPortal(
    <div
      ref={morphRef}
      className={'nf-float-chat' + (floatHover || hasAttachments ? ' is-open' : '')}
      onMouseEnter={() => setFloatHover(true)}
      onMouseLeave={() => setFloatHover(false)}
      onFocus={() => setFloatHover(true)}
    >
      <div className="nf-float-head">
        <div className="nf-float-title static">
          <BrandMark size={15} variant={d.prefs.icon || 'core'} />
          <span>让 Noe 协作 · 《{activeTitle || '未命名文章'}》</span>
        </div>
        <span className="nf-spacer" />
        <button
          type="button"
          className="nf-float-min"
          title="收起为右下角火焰球"
          aria-label="收起为火焰球"
          onClick={() => onSetFloatMode?.('bubble')}
        >
          <Minus size={14} />
        </button>
      </div>

      {hasAttachments && (
        <div className="nf-float-tags">
          {draft.selection && (
            <button type="button" className="nf-float-chip" onClick={() => setDraft(p => ({ ...p, selection: null }))}>
              <Quote size={11} />
              <span>选段 · {draft.selection.text.slice(0, 20)}</span>
              <X size={10} />
            </button>
          )}
          {draft.images.map(img => (
            <div key={img.id} className="nf-img-chip sm">
              <img src={img.dataUrl} alt={img.name} />
              <button type="button" aria-label="移除图片" onClick={() => setDraft(p => ({ ...p, images: p.images.filter(x => x.id !== img.id) }))}>
                <X size={10} />
              </button>
            </div>
          ))}
          {draft.clips.map(c => (
            <button key={c.id} type="button" className="nf-float-chip" onClick={() => setDraft(p => ({ ...p, clips: p.clips.filter(x => x.id !== c.id) }))}>
              <Paperclip size={11} />
              <span>{c.text.slice(0, 20)}</span>
              <X size={10} />
            </button>
          ))}
        </div>
      )}

      <div className="nf-float-body">
        <input ref={fileInputRef} type="file" accept="image/*" multiple hidden onChange={e => { addImageFiles(e.target.files).catch(report); e.target.value = '' }} />
        <button type="button" className="noe-btn" title="附加语料、图片或选段 (@)" aria-label="附加" onClick={openAttachMenu} disabled={sending}>
          <Plus size={15} />
        </button>
        <input
          ref={fieldRef}
          type="text"
          className="nf-float-input"
          placeholder="让 Noe 处理这篇文章…（@ 引用语料，/ 调用技能）"
          value={draft.text}
          onChange={e => setDraft(p => ({ ...p, text: e.target.value }))}
          onKeyDown={onKeyDown}
          onPaste={onPaste}
        />
        <ModelPicker
          draft={draft}
          compact
          disabled={sending}
          onSelect={(provider, model) => setDraft(p => ({ ...p, provider, model }))}
        />
        <button
          type="button"
          className="noe-btn noe-send"
          title="发送到新对话协作"
          aria-label="发送"
          disabled={!ready}
          onClick={submit}
        >
          {sending ? <IconNoeSpark size={14} /> : <ArrowUp size={15} />}
        </button>
      </div>
    </div>,
    host
  )
}
