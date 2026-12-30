/**
 * Lightweight Multimodal Studio Viewport Container (web/components/StudioViewport.tsx)
 *
 * Default `kind === 'text'` renders `children` (`EditorStudioPane`) with zero extra
 * wrapper overhead. Cleanly defines pluggable protocol slots for `'image'` (zoomable
 * canvas, local mask overlay, before/after compare) and `'video'` (native player +
 * storyboard/script cue track) without introducing heavy third-party media libraries.
 */
import React, { useState, useSyncExternalStore } from 'react'

export type StudioViewportKind = 'text' | 'image' | 'video'

export interface StudioImageViewportSlots {
  /** Custom image artboard/canvas renderer; defaults to lightweight native <img> preview. */
  canvas?: React.ReactNode
  /** Local region selection / inpainting mask overlay layer. */
  maskOverlay?: React.ReactNode
  /** Before/after comparison overlay layer (split slider or side-by-side). */
  compareOverlay?: React.ReactNode
  zoom?: number
  onZoomChange?: (zoom: number) => void
  maskEnabled?: boolean
  onToggleMask?: () => void
  compareMode?: boolean
  onToggleCompare?: () => void
}

export interface StudioVideoStoryboardCue {
  id: string
  timecode?: string
  startSec?: number
  endSec?: number
  label?: string
  script?: string
  thumbnailUrl?: string
}

export interface StudioVideoViewportSlots {
  /** Custom video player element; defaults to lightweight native HTML5 <video>. */
  player?: React.ReactNode
  /** Storyboard / script cue block track rendered below the player. */
  storyboardTrack?: React.ReactNode
  cues?: StudioVideoStoryboardCue[]
  activeCueId?: string
  onSelectCue?: (cueId: string) => void
}

export interface StudioViewportProps {
  kind?: StudioViewportKind
  work?: any
  mcpToolbarSlot?: React.ReactNode
  imageSlots?: StudioImageViewportSlots
  videoSlots?: StudioVideoViewportSlots
  className?: string
  style?: React.CSSProperties
  children?: React.ReactNode
}

export type StudioViewportRenderer = (props: StudioViewportProps) => React.ReactNode

const rendererRegistry = new Map<StudioViewportKind, StudioViewportRenderer>()
const registryListeners = new Set<() => void>()
let registryVersion = 0

function emitRegistryChange(): void {
  registryVersion += 1
  for (const fn of registryListeners) {
    try { fn() } catch {}
  }
}

const subscribeRegistry = (fn: () => void): (() => void) => {
  registryListeners.add(fn)
  return () => { registryListeners.delete(fn) }
}
const readRegistryVersion = (): number => registryVersion

/**
 * Register a plugin renderer for a specific StudioViewport kind (`'text' | 'image' | 'video'`).
 * Returns a disposer function that unregisters the renderer if still active.
 */
export function registerStudioViewportRenderer(
  kind: StudioViewportKind,
  renderer: StudioViewportRenderer,
): () => void {
  rendererRegistry.set(kind, renderer)
  emitRegistryChange()
  return () => {
    if (rendererRegistry.get(kind) === renderer) {
      rendererRegistry.delete(kind)
      emitRegistryChange()
    }
  }
}

export function getStudioViewportRenderer(kind: StudioViewportKind): StudioViewportRenderer | undefined {
  return rendererRegistry.get(kind)
}

export function listStudioViewportKinds(): StudioViewportKind[] {
  return ['text', 'image', 'video']
}

export function resolveStudioViewportKind(work?: any): StudioViewportKind {
  const explicit = work?.viewportKind
  if (explicit === 'text' || explicit === 'image' || explicit === 'video') return explicit
  const k = work?.kind
  if (k === 'image' || k === 'image_canvas') return 'image'
  if (k === 'video_timeline') return 'video'
  return 'text'
}

const clampZoom = (z: number): number => Math.max(0.25, Math.min(3, Math.round(z * 100) / 100))

function ImageViewportHost({ work, mcpToolbarSlot, imageSlots, className, style, children }: StudioViewportProps) {
  const [localZoom, setLocalZoom] = useState(1)
  const [localMask, setLocalMask] = useState(false)
  const [localCompare, setLocalCompare] = useState(false)

  const zoom = imageSlots?.zoom ?? localZoom
  const setZoom = (next: number) => {
    const clamped = clampZoom(next)
    if (imageSlots?.onZoomChange) imageSlots.onZoomChange(clamped)
    else setLocalZoom(clamped)
  }
  const maskEnabled = imageSlots?.maskEnabled ?? localMask
  const toggleMask = () => {
    if (imageSlots?.onToggleMask) imageSlots.onToggleMask()
    else setLocalMask(v => !v)
  }
  const compareMode = imageSlots?.compareMode ?? localCompare
  const toggleCompare = () => {
    if (imageSlots?.onToggleCompare) imageSlots.onToggleCompare()
    else setLocalCompare(v => !v)
  }

  const previewSrc = work?.imageUrl || work?.coverUrl || work?.src || work?.url || ''

  return (
    <section
      className={['nf-studio-viewport', 'nf-studio-viewport-image', className].filter(Boolean).join(' ')}
      data-viewport-kind="image"
      aria-label="图像画布视口"
      style={{
        position: 'relative',
        flex: 1,
        minWidth: 0,
        minHeight: 0,
        display: 'flex',
        flexDirection: 'column',
        background: 'var(--paper)',
        overflow: 'hidden',
        ...style,
      }}
    >
      <div
        className="nf-viewport-toolbar"
        style={{
          position: 'absolute',
          top: 12,
          left: 14,
          right: 14,
          zIndex: 12,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
          pointerEvents: 'none',
        }}
      >
        <div className="nf-ed-capsule" style={{ pointerEvents: 'auto' }}>
          <button type="button" onClick={() => setZoom(zoom - 0.25)} title="缩小" aria-label="缩小画布">−</button>
          <button type="button" onClick={() => setZoom(1)} title="重置缩放" style={{ fontVariantNumeric: 'tabular-nums' }}>
            {Math.round(zoom * 100)}%
          </button>
          <button type="button" onClick={() => setZoom(zoom + 0.25)} title="放大" aria-label="放大画布">+</button>
          <span className="nf-ed-sep" aria-hidden="true" />
          <button
            type="button"
            className={maskEnabled ? 'on' : undefined}
            onClick={toggleMask}
            aria-pressed={maskEnabled}
            title="局部圈选 Mask 图层"
          >
            局部圈选
          </button>
          <button
            type="button"
            className={compareMode ? 'on' : undefined}
            onClick={toggleCompare}
            aria-pressed={compareMode}
            title="前后对比视图"
          >
            前后对比
          </button>
        </div>
        {mcpToolbarSlot && (
          <div className="nf-viewport-mcp-slot" style={{ pointerEvents: 'auto' }}>
            {mcpToolbarSlot}
          </div>
        )}
      </div>

      <div
        className="nf-viewport-stage"
        style={{
          position: 'relative',
          flex: 1,
          minHeight: 0,
          overflow: 'auto',
          display: 'grid',
          placeItems: 'center',
          padding: '64px 24px 32px',
        }}
      >
        <div
          className="nf-viewport-artboard"
          style={{
            position: 'relative',
            transform: `scale(${zoom})`,
            transformOrigin: 'center center',
            transition: 'transform 120ms ease',
            maxWidth: '100%',
          }}
        >
          {imageSlots?.canvas ? (
            imageSlots.canvas
          ) : previewSrc ? (
            <img
              src={previewSrc}
              alt={work?.title || '图像画布'}
              style={{
                display: 'block',
                maxWidth: '100%',
                maxHeight: '72vh',
                borderRadius: 12,
                border: '1px solid var(--line)',
                background: 'var(--panel)',
              }}
            />
          ) : (
            <div
              style={{
                minWidth: 320,
                minHeight: 220,
                padding: 24,
                borderRadius: 14,
                border: '1px dashed var(--line)',
                background: 'var(--panel)',
                color: 'var(--muted)',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 6,
                fontSize: 13,
              }}
            >
              <strong>{work?.title || '图像画布就绪'}</strong>
              <span style={{ fontSize: 12, color: 'var(--faint)' }}>
                预留缩放画板 / 局部圈选 Mask / 前后对比插槽
              </span>
            </div>
          )}

          {maskEnabled && (
            <div
              className="nf-viewport-mask-slot"
              data-slot="image.mask"
              style={{ position: 'absolute', inset: 0, pointerEvents: 'auto' }}
            >
              {imageSlots?.maskOverlay}
            </div>
          )}

          {compareMode && (
            <div
              className="nf-viewport-compare-slot"
              data-slot="image.compare"
              style={{ position: 'absolute', inset: 0, pointerEvents: 'auto' }}
            >
              {imageSlots?.compareOverlay}
            </div>
          )}
        </div>
        {children}
      </div>
    </section>
  )
}

function VideoViewportHost({ work, mcpToolbarSlot, videoSlots, className, style, children }: StudioViewportProps) {
  const cues: StudioVideoStoryboardCue[] = videoSlots?.cues || (Array.isArray(work?.cues) ? work.cues : [])
  const videoSrc = work?.videoUrl || work?.src || work?.url || ''

  return (
    <section
      className={['nf-studio-viewport', 'nf-studio-viewport-video', className].filter(Boolean).join(' ')}
      data-viewport-kind="video"
      aria-label="视频分镜视口"
      style={{
        position: 'relative',
        flex: 1,
        minWidth: 0,
        minHeight: 0,
        display: 'flex',
        flexDirection: 'column',
        background: 'var(--paper)',
        overflow: 'hidden',
        ...style,
      }}
    >
      {mcpToolbarSlot && (
        <div
          className="nf-viewport-mcp-slot"
          style={{
            position: 'absolute',
            top: 12,
            right: 14,
            zIndex: 12,
          }}
        >
          {mcpToolbarSlot}
        </div>
      )}

      <div
        className="nf-viewport-player-slot"
        data-slot="video.player"
        style={{
          flex: '1 1 56%',
          minHeight: 180,
          display: 'grid',
          placeItems: 'center',
          padding: '20px 24px 12px',
          background: 'color-mix(in srgb, var(--pale) 55%, var(--paper))',
          borderBottom: '1px solid var(--line-soft)',
          overflow: 'hidden',
        }}
      >
        {videoSlots?.player ? (
          videoSlots.player
        ) : videoSrc ? (
          <video
            src={videoSrc}
            controls
            style={{
              maxWidth: '100%',
              maxHeight: '100%',
              borderRadius: 12,
              background: '#000',
            }}
          />
        ) : (
          <div
            style={{
              padding: '22px 28px',
              borderRadius: 14,
              border: '1px dashed var(--line)',
              background: 'var(--panel)',
              color: 'var(--muted)',
              textAlign: 'center',
              fontSize: 13,
            }}
          >
            <div style={{ fontWeight: 500, color: 'var(--ink)' }}>{work?.title || '视频播放器插槽就绪'}</div>
            <div style={{ fontSize: 12, color: 'var(--faint)', marginTop: 4 }}>
              支持挂载原生播放器与分镜台词块轨
            </div>
          </div>
        )}
      </div>

      <div
        className="nf-viewport-storyboard-slot"
        data-slot="video.storyboard"
        style={{
          flex: '1 1 44%',
          minHeight: 120,
          overflowY: 'auto',
          padding: '12px 18px 18px',
          display: 'flex',
          flexDirection: 'column',
          gap: 8,
        }}
      >
        {videoSlots?.storyboardTrack ? (
          videoSlots.storyboardTrack
        ) : cues.length > 0 ? (
          cues.map(cue => {
            const active = videoSlots?.activeCueId === cue.id
            return (
              <button
                key={cue.id}
                type="button"
                onClick={() => videoSlots?.onSelectCue?.(cue.id)}
                style={{
                  display: 'flex',
                  alignItems: 'flex-start',
                  gap: 10,
                  width: '100%',
                  textAlign: 'left',
                  padding: '9px 12px',
                  borderRadius: 10,
                  border: `1px solid ${active ? 'var(--point-border)' : 'var(--line-soft)'}`,
                  background: active ? 'var(--point-soft)' : 'var(--panel)',
                  color: 'var(--ink)',
                  fontSize: 13,
                }}
              >
                {cue.timecode && (
                  <span style={{ fontFamily: 'var(--font-mono)', fontSize: 11.5, color: 'var(--point)', flexShrink: 0 }}>
                    {cue.timecode}
                  </span>
                )}
                <span style={{ flex: 1, minWidth: 0 }}>
                  {cue.label && <strong style={{ display: 'block', fontSize: 12.5 }}>{cue.label}</strong>}
                  {cue.script && <span style={{ color: 'var(--muted)', fontSize: 12.5 }}>{cue.script}</span>}
                </span>
              </button>
            )
          })
        ) : (
          <div style={{ fontSize: 12, color: 'var(--faint)', padding: '6px 2px' }}>
            分镜台词块轨（等待插件或文稿注入分镜数据）
          </div>
        )}
        {children}
      </div>
    </section>
  )
}

export function StudioViewport(props: StudioViewportProps) {
  useSyncExternalStore(subscribeRegistry, readRegistryVersion, readRegistryVersion)
  const kind: StudioViewportKind = props.kind || 'text'
  const customRenderer = rendererRegistry.get(kind)
  if (customRenderer) {
    return <>{customRenderer(props)}</>
  }

  if (kind === 'image') {
    return <ImageViewportHost {...props} />
  }
  if (kind === 'video') {
    return <VideoViewportHost {...props} />
  }

  // Default `'text'` viewport: purely render children (`EditorStudioPane`) with zero layout wrapper overhead.
  if (!props.mcpToolbarSlot) {
    return <>{props.children}</>
  }

  return (
    <>
      {props.children}
      <div className="nf-viewport-mcp-slot" data-viewport-kind="text">
        {props.mcpToolbarSlot}
      </div>
    </>
  )
}

export default StudioViewport
