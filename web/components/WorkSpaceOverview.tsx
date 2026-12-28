import React, { useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  FileText, Film, Image as ImageIcon, Feather, GitBranch,
  Plus, Star, X, Check, Keyboard
} from 'lucide-react'

export interface SpacePageItem {
  id: string
  title: string
  kind?: string
  excerpt?: string
  parent?: string | null
  isPrimary?: boolean
  mtimeMs?: number
  rel?: string
  version?: string
  checkoutRef?: any
  hasPendingProposal?: boolean
}

export function getFormMeta(kind?: string, isPrimary?: boolean): {
  label: string
  shortLabel: string
  Icon: React.ComponentType<{ size?: number; className?: string }>
} {
  if (isPrimary) {
    if (kind === 'script' || kind === 'video') return { label: '主稿 · 脚本', shortLabel: '主稿', Icon: Film }
    if (kind === 'image_text') return { label: '主稿 · 图文', shortLabel: '主稿', Icon: ImageIcon }
    if (kind === 'short_post') return { label: '主稿 · 短文', shortLabel: '主稿', Icon: Feather }
    return { label: '主稿', shortLabel: '主稿', Icon: FileText }
  }
  switch (kind) {
    case 'script':
      return { label: '口播脚本', shortLabel: '口播脚本', Icon: Film }
    case 'video':
      return { label: '视频脚本', shortLabel: '视频脚本', Icon: Film }
    case 'image_text':
      return { label: '图文', shortLabel: '图文', Icon: ImageIcon }
    case 'short_post':
      return { label: '短文', shortLabel: '短文', Icon: Feather }
    case 'article':
    default:
      return { label: '新视角', shortLabel: '新视角', Icon: GitBranch }
  }
}

const EASE_NATIVE = 'cubic-bezier(0.22, 1, 0.36, 1)'
const MORPH_MS = 280
const SIBLING_MS = 220

const prefersReduced = () =>
  typeof window !== 'undefined' &&
  !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

export interface WorkSpaceOverviewProps {
  rootTitle: string
  pages: SpacePageItem[]
  activeWorkId: string
  focusedId: string
  enterFromRect?: DOMRect | null
  onFocusChange: (id: string) => void
  onSelectPage: (page: SpacePageItem, cardRect: DOMRect | null) => void
  onDeleteChild: (page: SpacePageItem) => void
  onOpenDerive: () => void
  onClose: (cardRect: DOMRect | null) => void
}

export function WorkSpaceOverview({
  rootTitle,
  pages,
  activeWorkId,
  focusedId,
  enterFromRect,
  onFocusChange,
  onSelectPage,
  onDeleteChild,
  onOpenDerive,
  onClose,
}: WorkSpaceOverviewProps) {
  const rootRef = useRef<HTMLDivElement | null>(null)
  const animsRef = useRef<Animation[]>([])

  // Genuine FLIP morph: active card shrinks from #rightBody rect into its grid slot
  useLayoutEffect(() => {
    const container = rootRef.current
    if (!container || !enterFromRect || prefersReduced()) return

    const heroEl = container.querySelector(`[data-space-card="${CSS.escape(activeWorkId)}"]`) as HTMLElement | null
    const allCards = Array.from(container.querySelectorAll('[data-space-card], [data-add-card]')) as HTMLElement[]
    const nextAnims: Animation[] = []

    if (heroEl && typeof heroEl.animate === 'function') {
      const toRect = heroEl.getBoundingClientRect()
      if (toRect.width > 0 && toRect.height > 0) {
        const dx = enterFromRect.left - toRect.left
        const dy = enterFromRect.top - toRect.top
        const sx = enterFromRect.width / toRect.width
        const sy = enterFromRect.height / toRect.height
        heroEl.style.transformOrigin = 'top left'
        heroEl.style.zIndex = '30'
        heroEl.style.willChange = 'transform'
        const anim = heroEl.animate(
          [
            { transform: `translate(${dx}px, ${dy}px) scale(${sx}, ${sy})`, borderRadius: '0px' },
            { transform: 'translate(0px, 0px) scale(1, 1)', borderRadius: '14px' },
          ],
          { duration: MORPH_MS, easing: EASE_NATIVE, fill: 'none' }
        )
        const cleanup = () => {
          heroEl.style.transformOrigin = ''
          heroEl.style.zIndex = ''
          heroEl.style.willChange = ''
        }
        anim.onfinish = cleanup
        anim.oncancel = cleanup
        nextAnims.push(anim)
      }
    }

    for (const el of allCards) {
      if (el === heroEl || typeof el.animate !== 'function') continue
      nextAnims.push(
        el.animate(
          [
            { opacity: 0, transform: 'scale(0.96)' },
            { opacity: 1, transform: 'scale(1)' },
          ],
          { duration: SIBLING_MS, easing: EASE_NATIVE, fill: 'none' }
        )
      )
    }
    animsRef.current = nextAnims

    return () => {
      for (const a of animsRef.current) {
        try { a.cancel() } catch {}
      }
      animsRef.current = []
    }
  }, [enterFromRect, activeWorkId])

  const measureCard = (id: string): DOMRect | null => {
    const el = rootRef.current?.querySelector(`[data-space-card="${CSS.escape(id)}"]`) as HTMLElement | null
    return el ? el.getBoundingClientRect() : null
  }

  return (
    <div
      ref={rootRef}
      className="nf-wso-backdrop"
      role="region"
      aria-label="当前创作的多页面总览"
      onMouseDown={e => {
        if (e.target === e.currentTarget) {
          onClose(measureCard(activeWorkId))
        }
      }}
    >
      <div className="nf-wso-head">
        <strong>{pages.length} 个页面</strong>
        <span className="nf-wso-head-sep">·</span>
        <span className="nf-wso-head-title">《{rootTitle || '未命名文稿'}》</span>
      </div>

      <div className="nf-wso-scroll">
        <div className="nf-wso-grid">
          {pages.map(page => {
            const meta = getFormMeta(page.kind, page.isPrimary)
            const Icon = meta.Icon
            const isFocus = page.id === focusedId
            const snippet = String(page.excerpt || '').replace(/\s+/g, ' ').trim()
            return (
              <div key={page.id} className="nf-wso-item">
                <div
                  data-space-card={page.id}
                  role="button"
                  tabIndex={0}
                  className={'nf-wso-card' + (isFocus ? ' is-focus' : '') + (page.isPrimary ? ' is-primary' : '')}
                  onMouseEnter={() => onFocusChange(page.id)}
                  onClick={e => onSelectPage(page, (e.currentTarget as HTMLElement).getBoundingClientRect())}
                  onKeyDown={e => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault()
                      onSelectPage(page, (e.currentTarget as HTMLElement).getBoundingClientRect())
                    }
                  }}
                >
                  {!page.isPrimary && (
                    <button
                      type="button"
                      className="nf-wso-close"
                      title="删除此衍生页面"
                      aria-label="删除此衍生页面"
                      onClick={e => {
                        e.stopPropagation()
                        onDeleteChild(page)
                      }}
                    >
                      <X size={13} />
                    </button>
                  )}

                  <div className="nf-wso-preview-top">
                    {page.isPrimary ? (
                      <span className="nf-wso-badge is-primary">
                        <Star size={11} />
                        <span>主稿</span>
                      </span>
                    ) : (
                      <span className="nf-wso-badge">
                        <Icon size={11} />
                        <span>{meta.label}</span>
                      </span>
                    )}
                    {page.hasPendingProposal && (
                      <span className="nf-wso-dot" title="有待审阅的改稿建议" />
                    )}
                  </div>

                  <div className="nf-wso-preview-title">{page.title || '未命名文稿'}</div>

                  {(page.kind === 'script' || page.kind === 'video') ? (
                    <div className="nf-wso-preview-script">
                      <div className="nf-wso-tc-row"><span className="nf-wso-tc">00:00</span><span>{snippet || '开场口播脚本…'}</span></div>
                      <div className="nf-wso-tc-row"><span className="nf-wso-tc">00:15</span><span>点击进入继续编辑脚本</span></div>
                    </div>
                  ) : page.kind === 'image_text' ? (
                    <div className="nf-wso-preview-cards">
                      <span className="nf-wso-mini-poster is-main">P1</span>
                      <span className="nf-wso-mini-poster">P2</span>
                      <span className="nf-wso-mini-poster">P3</span>
                      <span className="nf-wso-mini-poster">P4</span>
                    </div>
                  ) : (
                    <div className="nf-wso-preview-body">
                      {snippet || '空白页面，点击进入开始创作…'}
                    </div>
                  )}
                </div>

                <div className="nf-wso-caption">
                  <span className="nf-wso-name" title={page.title}>{page.title || '未命名文稿'}</span>
                  <span className={'nf-wso-meta' + (page.isPrimary ? ' is-primary' : '')}>{meta.shortLabel}</span>
                </div>
              </div>
            )
          })}

          <div className="nf-wso-item">
            <button
              type="button"
              data-add-card="1"
              className="nf-wso-card nf-wso-add"
              title="衍生新页面（切换创作形态或更换新视角）"
              onClick={onOpenDerive}
            >
              <Plus size={30} strokeWidth={1.6} />
              <span>衍生新页面</span>
            </button>
            <div className="nf-wso-caption">
              <span className="nf-wso-name is-muted">切换形态 / 换新视角</span>
            </div>
          </div>
        </div>
      </div>

      <div className="nf-wso-hint">
        <Keyboard size={14} />
        <span>按 <kbd>⌥</kbd> + <kbd>S</kbd> 快速切换页面 · <kbd>Enter</kbd> 进入 · <kbd>Esc</kbd> 返回</span>
      </div>
    </div>
  )
}

export type DeriveTrack = 'form' | 'perspective'

export interface DerivePageModalProps {
  open: boolean
  rootTitle: string
  onClose: () => void
  onSubmit: (payload: { kind: string; title: string; copyBody: boolean; prompt: string }) => void
}

const FORM_OPTIONS = [
  { kind: 'script', title: '口播脚本', desc: '用于视频号 / 抖音 / B站口播，保留时间码与语速估算', Icon: Film },
  { kind: 'image_text', title: '图文', desc: '用于小红书 / 公众号图文分页卡片与配图脚本', Icon: ImageIcon },
  { kind: 'short_post', title: '短文', desc: '用于微博 / X / 即刻精炼短帖', Icon: Feather },
]

export function DerivePageModal({ open, rootTitle, onClose, onSubmit }: DerivePageModalProps) {
  const [track, setTrack] = useState<DeriveTrack>('form')
  const [selectedKind, setSelectedKind] = useState<string>('script')
  const [title, setTitle] = useState('')
  const [prompt, setPrompt] = useState('')

  useEffect(() => {
    if (!open) return
    setTrack('form')
    setSelectedKind('script')
    setTitle('')
    setPrompt('')
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        onClose()
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [open, onClose])

  if (!open) return null

  const defaultHint = track === 'form'
    ? `${rootTitle || '当前文稿'} · ${FORM_OPTIONS.find(x => x.kind === selectedKind)?.title || '衍生'}`
    : `${rootTitle || '当前文稿'} · 新视角`

  return (
    <div
      className="nf-wso-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="衍生新页面"
      data-nf-dialog-open="true"
      onMouseDown={e => { if (e.target === e.currentTarget) onClose() }}
    >
      <form
        className="nf-wso-modal"
        onSubmit={e => {
          e.preventDefault()
          onSubmit({
            kind: track === 'perspective' ? 'article' : selectedKind,
            title: title.trim() || defaultHint,
            copyBody: track === 'perspective',
            prompt: prompt.trim(),
          })
        }}
      >
        <div className="nf-wso-modal-head">
          <strong>衍生新页面</strong>
          <button type="button" className="nf-wso-icon-btn" onClick={onClose} aria-label="关闭">
            <X size={15} />
          </button>
        </div>

        <div className="nf-wso-track-grid">
          <button
            type="button"
            className={'nf-wso-track' + (track === 'form' ? ' on' : '')}
            onClick={() => setTrack('form')}
          >
            <strong>① 切换创作形态</strong>
            <small>口播脚本 / 图文 / 短文</small>
          </button>
          <button
            type="button"
            className={'nf-wso-track' + (track === 'perspective' ? ' on' : '')}
            onClick={() => setTrack('perspective')}
          >
            <strong>② 更换全新视角</strong>
            <small>复制当前主稿，换角度重写</small>
          </button>
        </div>

        {track === 'form' ? (
          <div className="nf-wso-kind-list">
            {FORM_OPTIONS.map(({ kind, title: label, desc, Icon }) => (
              <button
                key={kind}
                type="button"
                className={'nf-wso-kind-row' + (selectedKind === kind ? ' on' : '')}
                onClick={() => setSelectedKind(kind)}
              >
                <span className="nf-wso-kind-ico"><Icon size={15} /></span>
                <span className="nf-wso-kind-copy">
                  <strong>{label}</strong>
                  <small>{desc}</small>
                </span>
              </button>
            ))}
          </div>
        ) : (
          <div className="nf-wso-persp-note">
            复制当前主稿正文到独立衍生页，你可以彻底换一种切入点或立场重写，随时可「设为主稿」（原主稿自动保留为备份）。
          </div>
        )}

        <label className="nf-wso-field">
          <span>页面名称（选填）</span>
          <input
            type="text"
            value={title}
            onChange={e => setTitle(e.target.value)}
            placeholder={defaultHint}
          />
        </label>

        <label className="nf-wso-field">
          <span>给 AI 一句初始指令（选填，填完自动打开对话匣执行）</span>
          <input
            type="text"
            value={prompt}
            onChange={e => setPrompt(e.target.value)}
            placeholder={track === 'form'
              ? '例如：根据主稿提炼 60 秒口播脚本，前 3 秒要有钩子'
              : '例如：改成第一人称踩坑故事开头，语气克制直接'}
          />
        </label>

        <div className="nf-wso-modal-foot">
          <button type="button" className="soft" onClick={onClose}>取消</button>
          <button type="submit" className="nf-wso-primary-btn">
            <Plus size={14} />
            <span>创建衍生页面</span>
          </button>
        </div>
      </form>
    </div>
  )
}

export interface CompleteGroupModalProps {
  open: boolean
  rootTitle: string
  isRevision: boolean
  destName: string
  pages: SpacePageItem[]
  onClose: () => void
  onConfirm: (keepIds: string[]) => void
}

export function CompleteGroupModal({
  open,
  rootTitle,
  isRevision,
  destName,
  pages,
  onClose,
  onConfirm,
}: CompleteGroupModalProps) {
  const [checkedIds, setCheckedIds] = useState<string[]>([])

  useEffect(() => {
    if (!open) return
    const rootKind = pages.find(p => p.isPrimary)?.kind || 'article'
    // Default keep: primary + different-form deliverables; trial same-form perspectives unchecked
    const defaults = pages
      .filter(p => p.isPrimary || p.kind !== rootKind)
      .map(p => p.id)
    setCheckedIds(defaults.length ? defaults : (pages[0] ? [pages[0].id] : []))
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        onClose()
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [open, pages, onClose])

  if (!open) return null

  const toggle = (id: string) => {
    setCheckedIds(prev => (prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]))
  }

  return (
    <div
      className="nf-wso-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={isRevision ? '完成修订' : '完成创作'}
      data-nf-dialog-open="true"
      onMouseDown={e => { if (e.target === e.currentTarget) onClose() }}
    >
      <form
        className="nf-wso-modal"
        onSubmit={e => {
          e.preventDefault()
          if (!checkedIds.length) return
          onConfirm(checkedIds)
        }}
      >
        <div className="nf-wso-modal-head">
          <strong>{isRevision ? '完成修订' : '完成创作'}：《{rootTitle || '未命名文稿'}》</strong>
          <button type="button" className="nf-wso-icon-btn" onClick={onClose} aria-label="关闭">
            <X size={15} />
          </button>
        </div>

        <p className="nf-wso-modal-desc">
          勾选要归档到「{destName || '作品库'}」的页面；未勾选的试写草稿与全部过程对话、改稿建议和临时快照将被永久销毁（已收入语料库的素材不受影响）。
        </p>

        <div className="nf-wso-check-list">
          {pages.map(p => {
            const meta = getFormMeta(p.kind, p.isPrimary)
            const checked = checkedIds.includes(p.id)
            return (
              <label key={p.id} className={'nf-wso-check-row' + (checked ? ' on' : '')}>
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={() => toggle(p.id)}
                />
                <span className="nf-wso-check-title">{p.title || '未命名文稿'}</span>
                <span className="nf-wso-meta">{meta.label}</span>
              </label>
            )
          })}
        </div>

        <div className="nf-wso-modal-foot">
          <button type="button" className="soft" onClick={onClose}>再看看</button>
          <button type="submit" className="nf-wso-primary-btn" disabled={!checkedIds.length}>
            <Check size={14} />
            <span>{isRevision ? '更新成品并清理' : `归档 ${checkedIds.length} 页并清理`}</span>
          </button>
        </div>
      </form>
    </div>
  )
}
