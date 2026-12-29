import React, { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { X, ChevronLeft, ChevronRight, Image as ImageIcon, ZoomIn, Music, PanelRight } from 'lucide-react'
import { rpc, signal } from './noe-store.js'
import { M, animateEnter, animateExit, prefersReducedMotion, cancelAnim } from './motion.js'

const EVENT_NAME = 'nf-open-lightbox'
const imageCache = new Map()

const VIDEO_EXT_RE = /\.(mp4|webm|mov|m4v)$/i
const AUDIO_EXT_RE = /\.(mp3|wav|m4a|ogg|flac|aac)$/i

function detectMediaKind(item) {
  const rawKind = String(item?.kind || '').toLowerCase()
  if (rawKind === 'video' || rawKind === 'audio' || rawKind === 'image') return rawKind
  const probe = String(item?.localPath || item?.url || item?.name || '').split(/[?#]/)[0]
  if (VIDEO_EXT_RE.test(probe)) return 'video'
  if (AUDIO_EXT_RE.test(probe)) return 'audio'
  return 'image'
}

/**
 * Trigger the global unified media lightbox (image / video / audio).
 * Each item: { url: string, name?: string, source?: string, kind?: 'image' | 'video' | 'audio', localPath?: string }.
 */
export function openMediaLightbox(items, index = 0) {
  const valid = (Array.isArray(items) ? items : [])
    .filter(it => it?.url)
    .map(it => ({ ...it, kind: detectMediaKind(it) }))
  if (!valid.length) return
  window.dispatchEvent(new CustomEvent(EVENT_NAME, {
    detail: { items: valid, index: Math.min(Math.max(index, 0), valid.length - 1) },
  }))
}

/**
 * Trigger the global unified image lightbox from any composer chip or sent message bubble.
 * Each item: { url: string, name?: string, source?: string, kind?: 'image' | 'video' | 'audio', localPath?: string }.
 */
export function openImageLightbox(items, index = 0) {
  return openMediaLightbox(items, index)
}

/**
 * Global portaled Media Lightbox overlay (Image + Video + Audio).
 * Supports image zoom, video/audio playback, prev/next navigation, Esc / backdrop close,
 * and one-click docking to the right companion pane when `localPath` is provided.
 */
export function ImageLightbox() {
  const [state, setState] = useState(null)
  const [closing, setClosing] = useState(false)
  const [zoomed, setZoomed] = useState(false)
  const [dim, setDim] = useState('')
  const maskRef = useRef(null)
  const stageRef = useRef(null)
  const imgRef = useRef(null)
  const prevImgWidthRef = useRef(0)
  const slideDirRef = useRef(0)

  const closeLightbox = () => {
    if (!state || closing) return
    setClosing(true)
    Promise.all([
      animateExit(maskRef.current, { opacity: 0 }, { duration: 0.13 }),
      animateExit(stageRef.current, { opacity: 0, scale: 0.96 }, { duration: 0.13 }),
    ]).then(() => {
      setState(null)
      setClosing(false)
      setZoomed(false)
    })
  }

  const dockToCompanion = item => {
    if (!item?.localPath) return
    signal('artifact-open-file', {
      localPath: item.localPath,
      url: item.url,
      title: item.name,
      switchTab: true,
    })
    closeLightbox()
  }

  useEffect(() => {
    const onOpen = e => {
      const { items, index } = e.detail || {}
      if (!Array.isArray(items) || !items.length) return
      const normalized = items.map(it => ({ ...it, kind: detectMediaKind(it) }))
      setClosing(false)
      setZoomed(false)
      setDim('')
      slideDirRef.current = 0
      prevImgWidthRef.current = 0
      setState({ items: normalized, index: Math.min(Math.max(index || 0, 0), normalized.length - 1) })
    }
    window.addEventListener(EVENT_NAME, onOpen)
    return () => window.removeEventListener(EVENT_NAME, onOpen)
  }, [])

  useLayoutEffect(() => {
    if (!state || closing) return
    animateEnter(maskRef.current, { opacity: [0, 1] }, { duration: 0.16 })
    animateEnter(stageRef.current, { opacity: [0, 1], scale: [0.95, 1] }, {
      type: M?.spring || 'spring',
      bounce: 0.08,
      visualDuration: 0.22,
    })
  }, [!!state])

  useLayoutEffect(() => {
    const target = imgRef.current || stageRef.current
    if (!target || !state) return
    const dir = slideDirRef.current
    if (dir !== 0) {
      slideDirRef.current = 0
      animateEnter(target, { x: [dir * 20, 0], opacity: [0.3, 1] }, {
        type: M?.spring || 'spring',
        bounce: 0.08,
        visualDuration: 0.2,
      })
    }
  }, [state?.index])

  useLayoutEffect(() => {
    const img = imgRef.current
    const prevW = prevImgWidthRef.current
    prevImgWidthRef.current = 0
    if (!img || !prevW || !M?.animate || prefersReducedMotion()) return
    const nextW = img.getBoundingClientRect().width
    if (nextW > 0 && Math.abs(nextW - prevW) > 4) {
      cancelAnim(img)
      animateEnter(img, { scale: [prevW / nextW, 1] }, {
        type: M.spring || 'spring',
        bounce: 0.1,
        visualDuration: 0.24,
      })
    }
  }, [zoomed])

  useEffect(() => {
    if (!state) return
    const onKey = e => {
      if (e.key === 'Escape') {
        closeLightbox()
        return
      }
      if (state.items.length <= 1) return
      const tag = e.target?.tagName
      if (tag === 'VIDEO' || tag === 'AUDIO') return
      if (e.key === 'ArrowLeft') {
        slideDirRef.current = -1
        setZoomed(false)
        setDim('')
        setState(s => s ? { ...s, index: (s.index - 1 + s.items.length) % s.items.length } : null)
      } else if (e.key === 'ArrowRight') {
        slideDirRef.current = 1
        setZoomed(false)
        setDim('')
        setState(s => s ? { ...s, index: (s.index + 1) % s.items.length } : null)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [state, closing])

  if (!state) return null
  const item = state.items[state.index]
  if (!item) return null
  const mediaKind = detectMediaKind(item)
  const multi = state.items.length > 1

  const step = delta => {
    slideDirRef.current = delta > 0 ? 1 : -1
    setZoomed(false)
    setDim('')
    setState(s => s ? { ...s, index: (s.index + delta + s.items.length) % s.items.length } : null)
  }

  const toggleZoom = () => {
    if (mediaKind !== 'image') return
    if (imgRef.current) prevImgWidthRef.current = imgRef.current.getBoundingClientRect().width
    setZoomed(v => !v)
  }

  const dialogLabel = mediaKind === 'video' ? '视频预览' : mediaKind === 'audio' ? '音频预览' : '图片预览'
  const dockLabel = mediaKind === 'video' ? '右侧边看边聊' : mediaKind === 'audio' ? '右侧边听边聊' : '右侧预览'
  const stageClass =
    'nf-lb-stage' +
    (mediaKind === 'image' && zoomed ? ' zoomed' : '') +
    (mediaKind === 'video' ? ' is-video' : '') +
    (mediaKind === 'audio' ? ' is-audio' : '')

  return createPortal(
    <div
      ref={maskRef}
      className="nf-lightbox"
      role="dialog"
      aria-modal="true"
      aria-label={dialogLabel}
      onClick={e => { if (e.target === e.currentTarget) closeLightbox() }}
    >
      <button type="button" className="nf-lb-close" aria-label="关闭预览" onClick={closeLightbox}>
        <X size={18} />
      </button>
      {multi && (
        <>
          <button type="button" className="nf-lb-nav prev" aria-label="上一项" onClick={e => { e.stopPropagation(); step(-1) }}>
            <ChevronLeft size={20} />
          </button>
          <button type="button" className="nf-lb-nav next" aria-label="下一项" onClick={e => { e.stopPropagation(); step(1) }}>
            <ChevronRight size={20} />
          </button>
        </>
      )}
      <div ref={stageRef} className={stageClass} onClick={e => e.stopPropagation()}>
        {mediaKind === 'video' ? (
          <video
            key={item.url}
            src={item.url}
            controls
            autoPlay
            playsInline
            className="nf-lb-video"
            onLoadedMetadata={e => {
              const v = e.currentTarget
              if (v.videoWidth && v.videoHeight) {
                setDim(`${v.videoWidth} × ${v.videoHeight}`)
              }
            }}
          />
        ) : mediaKind === 'audio' ? (
          <div className="nf-lb-audio-card">
            <div className="nf-lb-audio-ico" aria-hidden="true">
              <Music size={26} />
            </div>
            <div className="nf-lb-audio-meta">
              <div className="nf-lb-audio-title">{item.name || '音频预览'}</div>
              {item.source && <div className="nf-lb-audio-sub">{item.source}</div>}
            </div>
            <audio
              key={item.url}
              src={item.url}
              controls
              autoPlay
              className="nf-lb-audio"
              onLoadedMetadata={e => {
                const dur = e.currentTarget.duration
                if (Number.isFinite(dur) && dur > 0) {
                  const m = Math.floor(dur / 60)
                  const s = String(Math.floor(dur % 60)).padStart(2, '0')
                  setDim(`${m}:${s}`)
                }
              }}
            />
          </div>
        ) : (
          <img
            ref={imgRef}
            src={item.url}
            alt={item.name || '预览图片'}
            onLoad={e => {
              const img = e.currentTarget
              if (img.naturalWidth && img.naturalHeight) {
                setDim(`${img.naturalWidth} × ${img.naturalHeight}`)
              }
            }}
            onClick={toggleZoom}
          />
        )}
      </div>
      <div className="nf-lb-bar" onClick={e => e.stopPropagation()}>
        {item.source && <span className="nf-lb-src">{item.source}</span>}
        {item.name && <strong>{item.name}</strong>}
        {dim && <span className="nf-lb-dim">{dim}</span>}
        {multi && <span className="nf-lb-dim">{state.index + 1} / {state.items.length}</span>}
        {mediaKind === 'image' && (
          <button type="button" onClick={toggleZoom}>
            {zoomed ? '适应窗口' : '1:1 放大'}
          </button>
        )}
        {item.localPath && (
          <button type="button" className="nf-lb-dock-btn" onClick={() => dockToCompanion(item)}>
            <PanelRight size={12} />
            <span>{dockLabel}</span>
          </button>
        )}
      </div>
    </div>,
    document.body
  )
}

/**
 * Compact clickable thumbnail strip inside sent user message bubbles.
 * Lazily hydrates persisted attachments via `session.images` RPC with an in-memory cache.
 */
export function SentImageStrip({ spaceId, files, names, count }) {
  const key = files?.length ? `${spaceId || ''}:${files.join(',')}` : ''
  const [urls, setUrls] = useState(() => (key && imageCache.get(key)) || null)

  useEffect(() => {
    if (!key) { setUrls(null); return }
    const cached = imageCache.get(key)
    if (cached) { setUrls(cached); return }
    let cancelled = false
    rpc('session.images', { spaceId, files })
      .then(res => {
        if (cancelled) return
        const list = Array.isArray(res) ? res.filter(Boolean) : []
        imageCache.set(key, list)
        setUrls(list)
      })
      .catch(() => { if (!cancelled) setUrls([]) })
    return () => { cancelled = true }
  }, [key, spaceId])

  if (!count && !files?.length) return null
  if (!files?.length || !urls?.length) {
    return <small><ImageIcon />已附 {count || files?.length} 张图片</small>
  }

  const lbItems = urls.map((url, idx) => ({
    url,
    name: names?.[idx] || `图片 ${idx + 1}`,
    source: '历史消息图片',
  }))

  return (
    <div className="nf-sent-thumbs">
      {lbItems.map((it, idx) => (
        <button
          key={idx}
          type="button"
          className="nf-sent-thumb"
          title={`点击放大查看 ${it.name}`}
          onClick={() => openImageLightbox(lbItems, idx)}
        >
          <img src={it.url} alt={it.name} />
          <span className="nf-sent-zoom" aria-hidden="true"><ZoomIn size={13} /></span>
        </button>
      ))}
    </div>
  )
}
