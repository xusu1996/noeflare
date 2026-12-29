/**
 * Lightweight, zero-dependency, calendar-aware Seasonal Accent module (`web/components/SeasonalAccent.tsx`).
 *
 * Inspired by subtle seasonal atmosphere details (winter snowfall + frost ledge/filigree on the composer):
 * - Zero external dependencies, < 0.5% CPU (capped <= 22 particles, auto-pauses when window hidden).
 * - Strictly `pointer-events: none` and respects `prefers-reduced-motion`.
 * - Self-contained & toggleable from Settings -> Appearance (`seasonalAccent`).
 */
import React, { useEffect, useRef } from 'react'

export type SeasonId = 'winter' | 'spring' | 'summer' | 'autumn'
export type SeasonPref = 'auto' | SeasonId

export const SEASON_META: Record<SeasonId, { label: string; desc: string }> = {
  winter: { label: '冬日微雪', desc: '微雪轻落与输入框窗霜点缀' },
  spring: { label: '春日落樱', desc: '淡粉樱瓣微风轻飘点缀' },
  summer: { label: '夏夜萤火', desc: '柔和暖金微光星点点缀' },
  autumn: { label: '秋日银杏', desc: '暖金银杏叶缓缓飘落点缀' },
}

export function resolveActiveSeason(pref?: string): SeasonId {
  if (pref === 'winter' || pref === 'spring' || pref === 'summer' || pref === 'autumn') {
    return pref
  }
  const month = new Date().getMonth() + 1 // 1..12
  if (month === 12 || month <= 2) return 'winter'
  if (month <= 5) return 'spring'
  if (month <= 8) return 'summer'
  return 'autumn'
}

interface Particle {
  x: number
  y: number
  r: number
  vx: number
  vy: number
  phase: number
  alpha: number
  rot: number
  vrot: number
}

/**
 * Gentle floating seasonal particles rendered strictly behind the centered Home hero & composer.
 */
export function SeasonalBackdrop({ enabled, season }: { enabled: boolean; season: SeasonId }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)

  useEffect(() => {
    if (!enabled) return
    const canvas = canvasRef.current
    if (!canvas) return
    const reduced = typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    let raf = 0
    let w = 0
    let h = 0
    const dpr = Math.min(window.devicePixelRatio || 1, 2)

    const resize = () => {
      const rect = canvas.getBoundingClientRect()
      w = Math.max(200, Math.round(rect.width))
      h = Math.max(160, Math.round(rect.height))
      canvas.width = Math.round(w * dpr)
      canvas.height = Math.round(h * dpr)
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    }
    resize()
    const ro = new ResizeObserver(resize)
    ro.observe(canvas)

    const count = 20
    const particles: Particle[] = Array.from({ length: count }, () => ({
      x: Math.random() * w,
      y: Math.random() * h,
      r: season === 'winter' ? 1.1 + Math.random() * 1.9 : 1.8 + Math.random() * 2.2,
      vx: (Math.random() - 0.5) * 0.22,
      vy: season === 'summer' ? -(0.08 + Math.random() * 0.16) : 0.14 + Math.random() * 0.26,
      phase: Math.random() * Math.PI * 2,
      alpha: 0.26 + Math.random() * 0.42,
      rot: Math.random() * Math.PI * 2,
      vrot: (Math.random() - 0.5) * 0.015,
    }))

    const isDark = () =>
      document.documentElement.dataset.theme === 'night' ||
      document.body.classList.contains('theme-night')

    const drawFrame = (t: number) => {
      ctx.clearRect(0, 0, w, h)
      const dark = isDark()
      for (const p of particles) {
        if (!reduced) {
          p.phase += 0.012
          p.x += p.vx + Math.sin(p.phase) * 0.16
          p.y += p.vy
          p.rot += p.vrot
          if (p.y > h + 8) { p.y = -6; p.x = Math.random() * w }
          if (p.y < -8) { p.y = h + 6; p.x = Math.random() * w }
          if (p.x < -8) p.x = w + 6
          if (p.x > w + 8) p.x = -6
        }

        // Soft vertical fade near top & bottom edges
        const edgeFade = Math.min(1, p.y / 36, (h - p.y) / 28)
        const a = Math.max(0, p.alpha * edgeFade)
        if (a <= 0.01) continue

        ctx.save()
        ctx.translate(p.x, p.y)
        ctx.rotate(p.rot)

        if (season === 'winter') {
          ctx.fillStyle = dark ? `rgba(226, 238, 255, ${a.toFixed(3)})` : `rgba(128, 168, 218, ${(a * 0.72).toFixed(3)})`
          ctx.beginPath()
          ctx.arc(0, 0, p.r, 0, Math.PI * 2)
          ctx.fill()
        } else if (season === 'spring') {
          ctx.fillStyle = dark ? `rgba(248, 198, 214, ${(a * 0.75).toFixed(3)})` : `rgba(232, 152, 178, ${(a * 0.58).toFixed(3)})`
          ctx.beginPath()
          ctx.ellipse(0, 0, p.r * 1.45, p.r * 0.75, 0, 0, Math.PI * 2)
          ctx.fill()
        } else if (season === 'autumn') {
          ctx.fillStyle = dark ? `rgba(238, 186, 110, ${(a * 0.72).toFixed(3)})` : `rgba(206, 138, 58, ${(a * 0.52).toFixed(3)})`
          ctx.beginPath()
          ctx.ellipse(0, 0, p.r * 1.5, p.r * 0.85, 0, 0, Math.PI * 2)
          ctx.fill()
        } else {
          const pulse = 0.65 + 0.35 * Math.sin(t * 0.002 + p.phase * 2)
          ctx.fillStyle = dark
            ? `rgba(245, 224, 146, ${(a * pulse).toFixed(3)})`
            : `rgba(196, 158, 72, ${(a * 0.62 * pulse).toFixed(3)})`
          ctx.beginPath()
          ctx.arc(0, 0, p.r * 0.9, 0, Math.PI * 2)
          ctx.fill()
        }
        ctx.restore()
      }
    }

    const tick = (t: number) => {
      if (!document.hidden) drawFrame(t)
      if (!reduced) raf = requestAnimationFrame(tick)
    }

    drawFrame(0)
    if (!reduced) raf = requestAnimationFrame(tick)

    return () => {
      if (raf) cancelAnimationFrame(raf)
      ro.disconnect()
    }
  }, [enabled, season])

  if (!enabled) return null
  return <canvas ref={canvasRef} className="nf-seasonal-canvas" aria-hidden="true" />
}

/**
 * Subtle frost/snow ledge on the top of the composer shell + delicate corner filigree
 * (Antigravity Screenshot 4 & 6 winter detail, adapted softly for all 4 seasons).
 */
export function SeasonalComposerDecoration({ enabled, season }: { enabled: boolean; season: SeasonId }) {
  if (!enabled) return null
  return (
    <>
      <div className={`nf-seasonal-ledge is-${season}`} aria-hidden="true" />
      <svg
        className={`nf-seasonal-frost-corner is-tr is-${season}`}
        viewBox="0 0 120 72"
        fill="none"
        aria-hidden="true"
      >
        <path
          d="M118 2C98 4 86 14 78 24M118 2C106 16 102 30 98 48M118 2C94 12 72 10 52 14M98 18L88 12M96 22L92 32M108 16L114 26M84 18L74 16M104 32L96 38"
          stroke="currentColor"
          strokeWidth="0.9"
          strokeLinecap="round"
          opacity="0.46"
        />
        <circle cx="90" cy="28" r="1.1" fill="currentColor" opacity="0.34" />
        <circle cx="106" cy="40" r="0.9" fill="currentColor" opacity="0.28" />
        <circle cx="74" cy="11" r="1" fill="currentColor" opacity="0.25" />
      </svg>
      <svg
        className={`nf-seasonal-frost-corner is-bl is-${season}`}
        viewBox="0 0 100 60"
        fill="none"
        aria-hidden="true"
      >
        <path
          d="M2 58C18 54 30 46 38 34M2 58C12 44 14 30 16 16M2 58C24 50 42 54 58 50M18 44L26 48M14 36L20 28M30 44L38 46"
          stroke="currentColor"
          strokeWidth="0.85"
          strokeLinecap="round"
          opacity="0.36"
        />
        <circle cx="24" cy="36" r="1" fill="currentColor" opacity="0.28" />
        <circle cx="42" cy="52" r="0.9" fill="currentColor" opacity="0.22" />
      </svg>
    </>
  )
}
