/**
 * Modular Resource Action Cards & Intent Router (`web/workbench/action-cards.ts`)
 *
 * Extracts structured Resource Handle Cards from agent trace steps via an
 * extensible plugin registry, and routes user click intents cleanly across
 * three presentation surfaces:
 *   - `'stage'`    -> Creation Studio (`open-article-tab`)
 *   - `'lightbox'` -> Global Media Lightbox (`openMediaLightbox`)
 *   - `'dock'`     -> Right Companion Pane (`artifact-open-file` / `open-browser-tab`)
 */
import { WORKBENCH_SPACE_ID } from '../hearth-tasks.js'
import { noe } from '../hearth.js'
import { signal } from '../noe-store.js'
import { buildLocalPreviewUrl, classifyArtifact } from '../ArtifactPane.jsx'
import { openMediaLightbox } from '../ImageLightbox.jsx'

export type PresentationMode = 'stage' | 'dock' | 'lightbox'

export type ActionCardKind =
  | 'studio_work'
  | 'studio_derive'
  | 'studio_proposal'
  | 'media_video'
  | 'media_audio'
  | 'media_image'
  | 'sandbox_file'
  | 'web_page'
  | string

export interface ResourceActionCard {
  key: string
  kind: ActionCardKind
  title: string
  subtitle?: string
  badge?: string
  defaultPresentation: PresentationMode
  altPresentation?: PresentationMode
  workId?: string
  spaceId?: string
  workKind?: string
  openWorkCard?: boolean
  localPath?: string
  absPath?: string
  rel?: string
  url?: string
  bytes?: number
  charCount?: number
  mime?: string
  meta?: Record<string, unknown>
}

export interface ActionCardExtractorContext {
  normName: string
  result: Record<string, any>
  args: Record<string, any>
}

export type ActionCardExtractor = (
  step: any,
  ctx: ActionCardExtractorContext
) => ResourceActionCard | ResourceActionCard[] | null | undefined

export interface DispatchIntentOptions {
  isPartnerChat?: boolean
}

const extractors = new Map<string, ActionCardExtractor>()

export function registerActionCardExtractor(id: string, fn: ActionCardExtractor): () => boolean {
  if (!id || typeof fn !== 'function') {
    throw new Error('registerActionCardExtractor: id and extractor function are required')
  }
  extractors.set(id, fn)
  return () => extractors.delete(id)
}

export function getActionCardExtractors(): Array<[string, ActionCardExtractor]> {
  return [...extractors.entries()]
}

export function isStudioWorkCard(card: Pick<ResourceActionCard, 'kind'> | null | undefined): boolean {
  const k = card?.kind
  return k === 'studio_work' || k === 'studio_derive' || k === 'studio_proposal' || k === 'work'
}

export function isMediaCard(card: Pick<ResourceActionCard, 'kind'> | null | undefined): boolean {
  const k = card?.kind
  return k === 'media_video' || k === 'media_image' || k === 'media_audio'
}

export function isWorkspaceVisualFile(absPath: string, allowSandboxMedia = false): boolean {
  const p = String(absPath || '').trim()
  if (!p) return false
  if (/^\/(?:private\/)?tmp\//i.test(p)) return false
  if (/\/noeflare-(?:scratch|tool-spill)\//i.test(p)) return false
  if (/\/noeflare-runs\//i.test(p)) return allowSandboxMedia
  return true
}

function inferMime(filePath: string): string {
  const ext = (String(filePath || '').toLowerCase().match(/\.([a-z0-9]{1,5})$/)?.[1] || '')
  const map: Record<string, string> = {
    mp4: 'video/mp4',
    webm: 'video/webm',
    mov: 'video/quicktime',
    m4v: 'video/x-m4v',
    png: 'image/png',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    webp: 'image/webp',
    gif: 'image/gif',
    bmp: 'image/bmp',
    svg: 'image/svg+xml',
    mp3: 'audio/mpeg',
    wav: 'audio/wav',
    m4a: 'audio/mp4',
    ogg: 'audio/ogg',
    flac: 'audio/flac',
    aac: 'audio/aac',
    html: 'text/html',
    htm: 'text/html',
    pdf: 'application/pdf',
    json: 'application/json',
    md: 'text/markdown',
    txt: 'text/plain',
  }
  return map[ext] || ''
}

function classifyFilePresentation(absPath: string): {
  kind: ActionCardKind
  defaultPresentation: PresentationMode
  altPresentation?: PresentationMode
  isMedia: boolean
} {
  const artKind = classifyArtifact(absPath)
  if (artKind === 'video') {
    return { kind: 'media_video', defaultPresentation: 'lightbox', altPresentation: 'dock', isMedia: true }
  }
  if (artKind === 'image' || artKind === 'svg') {
    return { kind: 'media_image', defaultPresentation: 'lightbox', altPresentation: 'dock', isMedia: true }
  }
  if (artKind === 'audio') {
    return { kind: 'media_audio', defaultPresentation: 'dock', altPresentation: 'lightbox', isMedia: true }
  }
  return { kind: 'sandbox_file', defaultPresentation: 'dock', isMedia: false }
}

export function extractActionCards(traceSteps: any[] = []): ResourceActionCard[] {
  const out: ResourceActionCard[] = []
  const seen = new Set<string>()
  if (!Array.isArray(traceSteps) || !traceSteps.length) return out

  for (const step of traceSteps) {
    if (step?.type !== 'tool' || !step.ok || !step.result || typeof step.result !== 'object') continue
    const normName = String(step.name || '').replace(/_/g, '.').toLowerCase()
    const ctx: ActionCardExtractorContext = {
      normName,
      result: step.result,
      args: step.args && typeof step.args === 'object' ? step.args : {},
    }
    for (const [id, extractor] of extractors.entries()) {
      let extracted: ResourceActionCard | ResourceActionCard[] | null | undefined
      try {
        extracted = extractor(step, ctx)
      } catch (err) {
        console.warn(`[action-cards:${id}]`, err)
        continue
      }
      if (!extracted) continue
      const list = Array.isArray(extracted) ? extracted : [extracted]
      for (const card of list) {
        if (!card || !card.key || seen.has(card.key)) continue
        seen.add(card.key)
        out.push(card)
      }
    }
  }
  return out
}

export function dispatchResourceIntent(
  card: ResourceActionCard | null | undefined,
  presentationOverride?: PresentationMode,
  options: DispatchIntentOptions = {}
): boolean {
  if (!card) return false
  const mode: PresentationMode = presentationOverride || card.defaultPresentation || 'dock'

  if (mode === 'stage') {
    if (!card.workId) return false
    const targetSpaceId = card.spaceId
      || (options.isPartnerChat || card.openWorkCard ? WORKBENCH_SPACE_ID : (noe.space?.id || WORKBENCH_SPACE_ID))
    signal('open-article-tab', {
      workId: card.workId,
      spaceId: targetSpaceId,
      title: card.title || '未命名文稿',
      ...(card.kind === 'studio_proposal'
        ? { openProposal: true, ...(card.meta?.proposalId ? { proposalId: card.meta.proposalId } : {}) }
        : {}),
    })
    return true
  }

  if (mode === 'lightbox') {
    const localPath = card.localPath || card.absPath || ''
    const previewUrl = card.url || (localPath ? buildLocalPreviewUrl(localPath) : '')
    if (!previewUrl) return false
    const mediaKind: 'video' | 'audio' | 'image' =
      card.kind === 'media_video'
        ? 'video'
        : card.kind === 'media_audio'
          ? 'audio'
          : 'image'
    const sourceLabel =
      mediaKind === 'video'
        ? '视频产物预览'
        : mediaKind === 'audio'
          ? '音频产物预览'
          : '图片产物预览'
    openMediaLightbox(
      [
        {
          url: previewUrl,
          name: card.title,
          kind: mediaKind,
          source: sourceLabel,
          ...(localPath ? { localPath } : {}),
        },
      ],
      0
    )
    return true
  }

  // mode === 'dock'
  if (card.kind === 'web_page' && card.url) {
    signal('open-browser-tab', {
      url: card.url,
      title: card.title || card.url,
    })
    return true
  }

  const localPath = card.localPath || card.absPath || ''
  if (localPath) {
    signal('artifact-open-file', {
      localPath,
      url: card.url || buildLocalPreviewUrl(localPath),
      title: card.title,
      switchTab: true,
    })
    return true
  }

  if (card.workId) {
    return dispatchResourceIntent(card, 'stage', options)
  }

  return false
}

/* ---------------- Built-in Resource Card Extractors ---------------- */

registerActionCardExtractor('builtin:work.create', (_step, { normName, result }) => {
  if (normName !== 'work.create') return null
  const workId = String(result.workId || result.id || '').trim()
  if (!workId) return null
  const absPath = result.absPath ? String(result.absPath) : ''
  return {
    key: `work:${workId}`,
    kind: 'studio_work',
    title: String(result.title || result.rel || '新文稿'),
    badge: 'M↓',
    defaultPresentation: 'stage',
    workId,
    spaceId: String(result.spaceId || WORKBENCH_SPACE_ID),
    workKind: String(result.kind || 'article'),
    openWorkCard: Boolean(result.openWorkCard),
    ...(absPath ? { localPath: absPath, absPath } : {}),
    rel: String(result.rel || ''),
    charCount: Number(result.charCount || 0),
  }
})

registerActionCardExtractor('builtin:work.derive', (_step, { normName, result }) => {
  if (normName !== 'work.derive') return null
  const workObj = result.work && typeof result.work === 'object' ? result.work : null
  const workId = String(workObj?.id || result.workId || result.id || '').trim()
  if (!workId) return null
  const absPath = String(workObj?.absPath || result.absPath || '')
  return {
    key: `work:${workId}`,
    kind: 'studio_derive',
    title: String(workObj?.title || result.title || result.rel || '衍生文稿'),
    badge: '衍生',
    defaultPresentation: 'stage',
    workId,
    spaceId: String(workObj?.spaceId || result.spaceId || WORKBENCH_SPACE_ID),
    workKind: String(workObj?.kind || result.kind || 'article'),
    ...(absPath ? { localPath: absPath, absPath } : {}),
    rel: String(workObj?.rel || result.rel || ''),
    charCount: Number(workObj?.charCount || result.charCount || 0),
    meta: {
      parent: result.parent || result.rootId || '',
    },
  }
})

registerActionCardExtractor('builtin:work.propose', (_step, { normName, result, args }) => {
  if (normName !== 'work.propose') return null
  const workId = String(result.workId || args.workId || '').trim()
  if (!workId) return null
  const proposalId = String(result.proposalId || result.id || '').trim()
  const editCount = typeof result.edits === 'number'
    ? result.edits
    : (Array.isArray(result.edits) ? result.edits.length : 0)
  const rationale = typeof args.rationale === 'string' ? args.rationale.trim() : ''
  const subParts = [
    editCount > 0 ? `${editCount} 处修改建议` : '',
    result.newTitle ? '含建议新标题' : '',
    rationale ? rationale.slice(0, 48) : '',
  ].filter(Boolean)
  return {
    key: proposalId ? `proposal:${proposalId}` : `proposal:${workId}`,
    kind: 'studio_proposal',
    title: String(result.title || result.newTitle || '改稿建议'),
    subtitle: subParts.join(' · ') || '等待审阅与采纳',
    badge: '改稿',
    defaultPresentation: 'stage',
    workId,
    spaceId: String(result.spaceId || ''),
    meta: {
      proposalId,
      edits: editCount,
      newTitle: result.newTitle || null,
      status: result.status || 'pending',
    },
  }
})

registerActionCardExtractor('builtin:fs.write', (_step, { normName, result }) => {
  if (normName !== 'fs.write') return null
  const absPath = String(result.path || result.absPath || '').trim()
  if (!absPath) return null
  const { kind, defaultPresentation, altPresentation, isMedia } = classifyFilePresentation(absPath)
  if (!isWorkspaceVisualFile(absPath, isMedia)) return null
  const base = absPath.split(/[\\/]/).pop() || absPath
  const ext = (base.match(/\.([a-z0-9]{1,4})$/i)?.[1] || 'FILE').toUpperCase()
  return {
    key: `file:${absPath}`,
    kind,
    title: base,
    badge: ext.slice(0, 3),
    defaultPresentation,
    ...(altPresentation ? { altPresentation } : {}),
    localPath: absPath,
    absPath,
    rel: String(result.displayPath || base),
    url: result.url ? String(result.url) : (isMedia ? buildLocalPreviewUrl(absPath) : undefined),
    bytes: Number(result.bytes || 0),
    mime: inferMime(absPath) || undefined,
  }
})

registerActionCardExtractor('builtin:browser.open', (_step, { normName, result, args }) => {
  if (normName !== 'browser.open') return null
  const rawUrl = String(result.url || '').trim()
  if (!/^https?:\/\//i.test(rawUrl) || result.localPath) return null
  let hostLabel = rawUrl
  try {
    const parsed = new URL(rawUrl)
    hostLabel = parsed.host + (parsed.pathname && parsed.pathname !== '/' ? parsed.pathname : '')
  } catch {
    hostLabel = rawUrl
  }
  return {
    key: `web:${rawUrl}`,
    kind: 'web_page',
    title: String(result.title || args.title || hostLabel),
    subtitle: hostLabel,
    badge: 'WEB',
    defaultPresentation: 'dock',
    url: rawUrl,
  }
})
