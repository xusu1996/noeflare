import React, { useCallback, useEffect, useRef, useState } from 'react'
import {
  Check, ChevronDown, ChevronRight, Copy, FolderOpen, FolderPlus,
  Pencil, RefreshCw, Sparkles, Unplug, X, Zap,
} from 'lucide-react'
import { desk as d } from '../services/desk.js'
import { noe } from '../hearth.js'
import { fileManagerShort } from '../platform.js'
import { dialog, toast } from '../ui.js'
import { SAMPLE_CONVENTION } from '../SettingsExtensions.jsx'
import { notifyWorkbench } from '../workbench/store.js'

export interface MountedFolderItem {
  /** Stable lowercase normalized path key (`tab === 'mount:' + key`) */
  key: string
  /** Display folder label */
  name: string
  /** Real disk path */
  path: string
  /** Hearth space ID when mounted in `noe.spaces` (`''` if chat-only workspace) */
  spaceId: string
  /** Mounted in `noe.spaces` */
  inSpaces: boolean
  /** Remembered in `noe.settings.workspaces` */
  inWorkspaces: boolean
  /** Directory availability on disk */
  available: boolean
  /** Whether user explicitly chose this mounted folder as default delivery space */
  isUserDefaultSpace: boolean
  /** Optional catalog stats when mounted as a Hearth space */
  stats: { total?: number; drafts?: number; finals?: number } | null
  /** Active desk draft count */
  deskCount: number
  /** Timestamp mounted or added */
  mountedAt: number
}

interface SkillRow {
  name: string
  slug?: string
  description?: string
  whenToUse?: string
  source: 'builtin' | 'shared' | 'global' | 'space'
  enabled: boolean
  hasOverride?: boolean
}

const BUILTIN_SPACE_NAMES = new Set(['默认空间', '默认资料空间', '日常散稿'])

export function normalizeFolderPath(rawPath?: string | null): string {
  const s = String(rawPath || '').trim().replace(/\\/g, '/')
  if (!s) return ''
  if (s === '/' || /^[a-zA-Z]:\/$/.test(s)) return s
  return s.replace(/\/+$/, '')
}

export function folderPathKey(rawPath?: string | null, fallbackId = ''): string {
  const norm = normalizeFolderPath(rawPath)
  return norm ? norm.toLowerCase() : String(fallbackId || '').trim().toLowerCase()
}

function isBuiltInSystemPath(normPath: string, dataDirNorm: string, builtInDefaultNorm: string): boolean {
  if (!normPath) return true
  const lower = normPath.toLowerCase()
  if (builtInDefaultNorm && (lower === builtInDefaultNorm || lower === `${builtInDefaultNorm}/作品`)) {
    return true
  }
  if (dataDirNorm && (lower === dataDirNorm || lower.startsWith(`${dataDirNorm}/`))) {
    return true
  }
  if (/\/(documents|文档)\/(susie|susietest|noeflare)(\/作品)?$/i.test(normPath)) {
    return true
  }
  if (/\/spaces\/日常散稿(\/|$)/i.test(normPath)) {
    return true
  }
  if (/\/(application support|appdata\/roaming|appdata\/local|\.config)\/(susie|susietest|noeflare)(\/|$)/i.test(normPath)) {
    return true
  }
  return false
}

/**
 * Strict filter: return `true` for ANY virtual or system-auto-created directory
 * (`partner:*`, `workbench:default`, Susie's built-in `/Documents/Susie` home space,
 * `/Documents/Susie/作品`, or `Application Support` `Spaces/日常散稿`).
 */
export function isSystemAutoCreatedFolder(
  entry: { id?: string; name?: string; path?: string },
  opts: { dataDir?: string; builtInDefaultPath?: string; defaultSpace?: any } = {},
): boolean {
  const id = String(entry?.id || '').trim()
  if (id.startsWith('partner:') || id === 'workbench:default' || id.startsWith('workbench:')) {
    return true
  }
  const normPath = normalizeFolderPath(entry?.path)
  if (!normPath) return true

  const dataDirNorm = normalizeFolderPath(opts.dataDir).toLowerCase()
  const builtInDefaultNorm = normalizeFolderPath(opts.builtInDefaultPath).toLowerCase()
  if (isBuiltInSystemPath(normPath, dataDirNorm, builtInDefaultNorm)) {
    return true
  }

  const cleanName = String(entry?.name || '').trim()
  if (BUILTIN_SPACE_NAMES.has(cleanName) && /\/(susie|susietest|noeflare)(\/作品)?$/i.test(normPath)) {
    return true
  }

  const defSpace = opts.defaultSpace
  if (defSpace) {
    const defNorm = normalizeFolderPath(defSpace.path)
    const defName = String(defSpace.name || '').trim()
    const defLooksBuiltIn = isBuiltInSystemPath(defNorm, dataDirNorm, builtInDefaultNorm)
      || ((BUILTIN_SPACE_NAMES.has(defName) || defName === 'Susie' || defName === 'NoefLare')
        && /\/(susie|susietest|noeflare)(\/作品)?$/i.test(defNorm))
    if (defLooksBuiltIn) {
      if (id && defSpace.id === id) return true
      if (defNorm && normPath.toLowerCase() === defNorm.toLowerCase()) return true
    }
  }

  return false
}

/**
 * Collect and deduplicate user-mounted folders across `noe.spaces` and `noe.settings.workspaces`,
 * strictly excluding all system-auto-created and virtual spaces.
 */
export function collectUserMountedFolders(opts: {
  spaces?: any[]
  workspaces?: any[]
  dataDir?: string
  builtInDefaultPath?: string
  defaultSpace?: any
} = {}): MountedFolderItem[] {
  const rawSpaces = Array.isArray(opts.spaces) ? opts.spaces : []
  const rawWorkspaces = Array.isArray(opts.workspaces) ? opts.workspaces : []
  const filterOpts = {
    dataDir: opts.dataDir,
    builtInDefaultPath: opts.builtInDefaultPath,
    defaultSpace: opts.defaultSpace,
  }
  const defId = opts.defaultSpace?.id || ''

  const byKey = new Map<string, MountedFolderItem>()

  for (const sp of rawSpaces) {
    if (!sp || isSystemAutoCreatedFolder(sp, filterOpts)) continue
    const key = folderPathKey(sp.path, sp.id)
    if (!key) continue
    const fallbackLabel = normalizeFolderPath(sp.path).split('/').filter(Boolean).pop() || '未命名文件夹'
    byKey.set(key, {
      key,
      name: String(sp.name || '').trim() || fallbackLabel,
      path: String(sp.path || '').trim(),
      spaceId: String(sp.id || ''),
      inSpaces: true,
      inWorkspaces: false,
      available: sp.available !== false,
      isUserDefaultSpace: Boolean(defId && sp.id === defId),
      stats: sp.stats && typeof sp.stats === 'object' ? sp.stats : null,
      deskCount: Number(sp.desk) || 0,
      mountedAt: Number(sp.mountedAt || sp.openedAt || 0),
    })
  }

  for (const ws of rawWorkspaces) {
    if (!ws || !ws.path) continue
    if (isSystemAutoCreatedFolder({ name: ws.name, path: ws.path }, filterOpts)) continue
    const key = folderPathKey(ws.path)
    if (!key) continue
    const existing = byKey.get(key)
    if (existing) {
      existing.inWorkspaces = true
      if (!existing.mountedAt && ws.addedAt) existing.mountedAt = Number(ws.addedAt) || 0
    } else {
      const fallbackLabel = normalizeFolderPath(ws.path).split('/').filter(Boolean).pop() || '未命名文件夹'
      byKey.set(key, {
        key,
        name: String(ws.name || '').trim() || fallbackLabel,
        path: String(ws.path || '').trim(),
        spaceId: '',
        inSpaces: false,
        inWorkspaces: true,
        available: true,
        isUserDefaultSpace: false,
        stats: null,
        deskCount: 0,
        mountedAt: Number(ws.addedAt || 0),
      })
    }
  }

  return [...byKey.values()]
}

export interface SettingsMountedFoldersTabProps {
  folder: MountedFolderItem | null
  onMountFolder: () => Promise<void>
  onUnmounted: (removedKey: string) => void
}

const SKILL_SOURCE_LABELS: Record<SkillRow['source'], string> = {
  space: '工作区专属',
  global: '全局技能',
  shared: '本机共享',
  builtin: '内置技能',
}

export function SettingsMountedFoldersTab({
  folder,
  onMountFolder,
  onUnmounted,
}: SettingsMountedFoldersTabProps) {
  const [editingName, setEditingName] = useState(false)
  const [nameDraft, setNameDraft] = useState('')
  const [savingName, setSavingName] = useState(false)
  const nameInputRef = useRef<HTMLInputElement | null>(null)

  const [probedMissing, setProbedMissing] = useState(false)
  const [syncingIndex, setSyncingIndex] = useState(false)
  const [unmounting, setUnmounting] = useState(false)

  const [conventionText, setConventionText] = useState('')
  const [savedConventionText, setSavedConventionText] = useState('')
  const [convLoading, setConvLoading] = useState(false)
  const [convSaving, setConvSaving] = useState(false)
  const [localConvReadOnlyInfo, setLocalConvReadOnlyInfo] = useState('')

  const [skills, setSkills] = useState<SkillRow[]>([])
  const [skillsLoading, setSkillsLoading] = useState(false)
  const [showAllBuiltinSkills, setShowAllBuiltinSkills] = useState(false)

  useEffect(() => {
    setEditingName(false)
    setNameDraft(folder?.name || '')
    setProbedMissing(false)
    setShowAllBuiltinSkills(false)
  }, [folder?.key, folder?.name])

  useEffect(() => {
    if (editingName) {
      requestAnimationFrame(() => {
        nameInputRef.current?.focus()
        nameInputRef.current?.select()
      })
    }
  }, [editingName])

  const loadFolderDetails = useCallback(async () => {
    if (!folder) return
    setConvLoading(true)
    setSkillsLoading(true)
    setLocalConvReadOnlyInfo('')

    try {
      if (folder.spaceId && noe.connected) {
        const txt = await noe.request('memory.read', { scope: 'space', spaceId: folder.spaceId }).catch(() => '')
        const clean = typeof txt === 'string' ? txt : ''
        setConventionText(clean)
        setSavedConventionText(clean)
      } else if (folder.path) {
        // Chat-only mounted workspace: try reading AGENTS.md / NOEFLARE.md gracefully if authorized
        const sep = folder.path.includes('\\') ? '\\' : '/'
        const trimmed = folder.path.replace(/[\\/]+$/, '')
        let loaded = ''
        let foundFile = false
        for (const fname of ['AGENTS.md', 'NOEFLARE.md']) {
          try {
            const res = await d.call('readLocalText', { absPath: `${trimmed}${sep}${fname}`, maxBytes: 40000 })
            if (res && typeof res.text === 'string') {
              loaded = res.text
              foundFile = true
              break
            }
          } catch {
            // File missing or workspace awaits space mount grant
          }
        }
        setConventionText(loaded)
        setSavedConventionText(loaded)
        setLocalConvReadOnlyInfo(
          foundFile
            ? '当前目录作为对话工作区挂载；如需在设置中直接在线编辑并同步文稿索引，可点击上方「+ 添加文件夹」将其接入作品库。'
            : '当前目录仅作为对话工作区记住；点击上方「+ 添加文件夹」重新授权接入作品库后，即可直接在线创建与编辑 AGENTS.md。'
        )
      } else {
        setConventionText('')
        setSavedConventionText('')
      }
    } finally {
      setConvLoading(false)
    }

    try {
      if (noe.connected) {
        const list = await noe.request(
          'skill.list',
          folder.spaceId ? { spaceId: folder.spaceId } : {},
        ).catch(() => [])
        setSkills(Array.isArray(list) ? list : [])
      } else {
        setSkills([])
      }
    } finally {
      setSkillsLoading(false)
    }
  }, [folder?.key, folder?.spaceId, folder?.path])

  useEffect(() => {
    loadFolderDetails()
  }, [loadFolderDetails])

  if (!folder) {
    return (
      <>
        <h2 className="nf-sec-title">已挂载文件夹</h2>
        <p className="nf-sec-intro">
          集中管理你主动挂载到 Susie 的本地创作与项目文件夹、工作区约定（AGENTS.md）与生效技能。
        </p>
        <div className="nf-card">
          <div className="nf-card-row">
            <div className="nf-card-meta">
              <span className="nf-label">暂未挂载外部文件夹</span>
              <span className="nf-desc">挂载本机文件夹后，可在作品库与伙伴对话中直接读写其中的 Markdown 文稿与素材，磁盘文件始终归你所有。</span>
            </div>
            <button type="button" className="nf-btn-soft accent" onClick={onMountFolder}>
              <FolderPlus size={13.5} />
              <span>+ 添加文件夹</span>
            </button>
          </div>
        </div>
      </>
    )
  }

  const isAvailable = folder.available && !probedMissing
  const isConvDirty = conventionText !== savedConventionText

  const handleCommitRename = async () => {
    const clean = String(nameDraft || '').trim()
    if (!clean || clean === folder.name) {
      setEditingName(false)
      setNameDraft(folder.name)
      return
    }
    setSavingName(true)
    try {
      if (folder.spaceId && noe.connected) {
        await noe.request('space.rename', { spaceId: folder.spaceId, name: clean })
      }
      if (folder.inWorkspaces) {
        await noe.addWorkspace(folder.path, clean)
      }
      if (noe.connected) await noe.refresh()
      else notifyWorkbench()
      setEditingName(false)
      toast(`已重命名为「${clean}」`)
    } catch (e: any) {
      toast(e?.message || '重命名失败')
    } finally {
      setSavingName(false)
    }
  }

  const handleOpenInFileManager = async () => {
    if (!folder.path) return
    try {
      await d.call('openLocalPath', { path: folder.path, reveal: false })
    } catch {
      const ok = await d.call('revealPath', { path: folder.path }).catch(() => false)
      if (!ok) {
        setProbedMissing(true)
        toast('该目录当前不可用，可能已被移动或外置磁盘未连接')
      }
    }
  }

  const handleCopyPath = async () => {
    if (!folder.path) return
    try {
      await navigator.clipboard?.writeText(folder.path)
      toast('已复制文件夹路径')
    } catch {
      toast(folder.path)
    }
  }

  const handleRefreshIndex = async () => {
    if (!folder.spaceId || !noe.connected || syncingIndex) return
    setSyncingIndex(true)
    try {
      await noe.request('space.refresh', { spaceId: folder.spaceId })
      await noe.refresh()
      await loadFolderDetails()
      toast('已同步文件夹目录与文稿索引')
    } catch (e: any) {
      toast(e?.message || '同步目录索引失败')
    } finally {
      setSyncingIndex(false)
    }
  }

  const handleSetDefaultSpace = () => {
    if (!folder.spaceId || !isAvailable) return
    noe.setDefaultSpace?.(folder.spaceId)
  }

  const handleSaveConvention = async () => {
    if (!folder.spaceId || !noe.connected || convSaving) return
    setConvSaving(true)
    try {
      await noe.request('memory.writeConvention', {
        spaceId: folder.spaceId,
        text: conventionText,
      })
      setSavedConventionText(conventionText)
      toast(`已保存「${folder.name}」的 AGENTS.md`)
    } catch (e: any) {
      toast(e?.message || '保存 AGENTS.md 失败')
    } finally {
      setConvSaving(false)
    }
  }

  const handleFillSampleConvention = () => {
    const header = `# AGENTS.md · ${folder.name}\n\n`
    setConventionText(header + SAMPLE_CONVENTION + '\n')
  }

  const handleUnmount = async () => {
    if (unmounting) return
    const confirmed = await dialog(
      `解除挂载「${folder.name}」？`,
      `将把「${folder.name}」（${folder.path}）从 Susie 的已挂载文件夹列表中移除。\n\n请放心：本机磁盘上的任何文件、文稿与目录均不会被删除，随时可重新挂载。`,
      '解除挂载',
    )
    if (!confirmed) return
    setUnmounting(true)
    try {
      const removedKey = folder.key
      if (folder.spaceId && noe.connected) {
        if (typeof (noe as any).unmountSpace === 'function') {
          await (noe as any).unmountSpace(folder.spaceId)
        } else {
          await noe.request('space.unmount', { spaceId: folder.spaceId })
          const remainingSpaces = await noe.request('space.list').catch(() => [])
          noe.spaces = Array.isArray(remainingSpaces) ? remainingSpaces : []
          if (noe.space?.id === folder.spaceId) {
            const defSp = noe.getDefaultSpace?.()
            const fallback = (defSp && defSp.id !== folder.spaceId && defSp.available !== false)
              ? defSp
              : noe.spaces.find((s: any) => s.id !== folder.spaceId && s.available !== false)
            if (fallback?.id) {
              await noe.selectSpace?.(fallback.id).catch(() => {})
            } else {
              noe.space = null
              noe.rows = []
              noe.folders = []
              noe.ideas = []
              noe.desk = { items: [], pinned: [] }
            }
          }
          await noe.refresh()
        }
      }
      if (folder.inWorkspaces) {
        await noe.removeWorkspace(folder.path)
      }
      notifyWorkbench()
      toast(`已解除挂载「${folder.name}」（本机磁盘文件完好保留）`)
      onUnmounted(removedKey)
    } catch (e: any) {
      toast(e?.message || '解除挂载失败')
    } finally {
      setUnmounting(false)
    }
  }

  const enabledSkills = skills.filter(s => s.enabled !== false)
  const spaceSkills = enabledSkills.filter(s => s.source === 'space')
  const customGlobalSkills = enabledSkills.filter(s => s.source === 'global' || s.source === 'shared')
  const builtinSkills = enabledSkills.filter(s => s.source === 'builtin')
  const highlightedSkills = [...spaceSkills, ...customGlobalSkills]

  return (
    <>
      <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6, minWidth: 0, flex: 1 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            {editingName ? (
              <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flex: 1, minWidth: 200 }}>
                <input
                  ref={nameInputRef}
                  type="text"
                  value={nameDraft}
                  disabled={savingName}
                  onChange={e => setNameDraft(e.target.value)}
                  onKeyDown={e => {
                    if (e.key === 'Enter') { e.preventDefault(); handleCommitRename() }
                    else if (e.key === 'Escape') { e.preventDefault(); setEditingName(false); setNameDraft(folder.name) }
                  }}
                  style={{
                    height: 32,
                    padding: '0 10px',
                    borderRadius: 8,
                    border: '1px solid var(--point)',
                    background: 'var(--paper)',
                    color: 'var(--ink)',
                    fontSize: 15,
                    fontWeight: 500,
                    minWidth: 180,
                  }}
                />
                <button type="button" className="nf-btn-soft accent" disabled={savingName} onClick={handleCommitRename}>
                  <Check size={13} />
                  <span>保存</span>
                </button>
                <button
                  type="button"
                  className="nf-btn-soft"
                  disabled={savingName}
                  onClick={() => { setEditingName(false); setNameDraft(folder.name) }}
                >
                  <X size={13} />
                </button>
              </div>
            ) : (
              <>
                <h2
                  className="nf-sec-title"
                  style={{ margin: 0, cursor: 'pointer' }}
                  title="双击重命名文件夹显示名称"
                  onDoubleClick={() => setEditingName(true)}
                >
                  {folder.name}
                </h2>
                <button
                  type="button"
                  className="nf-btn-soft"
                  style={{ height: 26, padding: '0 8px', fontSize: 11.5 }}
                  title="修改显示名称（不改动本机磁盘目录名）"
                  onClick={() => setEditingName(true)}
                >
                  <Pencil size={11.5} />
                  <span>重命名</span>
                </button>
              </>
            )}

            {isAvailable ? (
              <span className="nf-status-dot ok">● 已连接</span>
            ) : (
              <span
                className="nf-status-dot"
                style={{ background: 'rgba(196, 127, 23, 0.15)', color: '#b4690e' }}
              >
                ⚠️ 目录不可用
              </span>
            )}

            {folder.isUserDefaultSpace && (
              <span className="nf-skill-badge space">默认归档目录</span>
            )}
          </div>

          <p className="nf-sec-intro" style={{ margin: 0 }}>
            独立管理此挂载文件夹的本机路径连接、工作区专属 AGENTS.md 创作约定与生效技能。
          </p>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
          <button type="button" className="nf-btn-soft" onClick={onMountFolder}>
            <FolderPlus size={13} />
            <span>+ 添加文件夹</span>
          </button>
          <button
            type="button"
            className="nf-btn-soft danger"
            disabled={unmounting}
            onClick={handleUnmount}
          >
            <Unplug size={13} />
            <span>{unmounting ? '解除中…' : '解除挂载'}</span>
          </button>
        </div>
      </div>

      <div className="nf-card">
        <div className="nf-card-row" style={{ alignItems: 'flex-start' }}>
          <div className="nf-card-meta">
            <span className="nf-label">本地磁盘路径</span>
            <div
              style={{
                marginTop: 4,
                padding: '7px 10px',
                borderRadius: 8,
                background: 'var(--paper)',
                border: '1px solid var(--line-soft)',
                fontFamily: 'var(--font-mono)',
                fontSize: 12,
                color: 'var(--ink)',
                wordBreak: 'break-all',
                lineHeight: 1.5,
              }}
            >
              📁 {folder.path}
            </div>
            {!isAvailable && (
              <span className="nf-desc" style={{ color: '#b4690e', marginTop: 4 }}>
                未能访问该磁盘目录，请检查文件夹是否已被移动、改名，或外置存储设备是否已连接。
              </span>
            )}
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0, paddingTop: 20 }}>
            <button type="button" className="nf-btn-soft" title="复制完整磁盘路径" onClick={handleCopyPath}>
              <Copy size={12.5} />
              <span>复制</span>
            </button>
            <button type="button" className="nf-btn-soft" onClick={handleOpenInFileManager}>
              <FolderOpen size={13} />
              <span>在{fileManagerShort}中打开</span>
            </button>
          </div>
        </div>

        <div className="nf-card-row">
          <div className="nf-card-meta">
            <span className="nf-label">
              {folder.inSpaces
                ? `作品库空间已接入${folder.stats?.total !== undefined ? ` · 共 ${folder.stats.total} 篇文稿` : ''}`
                : '对话工作区目录'}
            </span>
            <span className="nf-desc">
              {folder.inSpaces
                ? '该目录中的 Markdown 文稿与子文件夹已纳入作品库检索，伙伴也可在绑定该目录时直接协作读写。'
                : '该目录已在伙伴对话中挂载为本地工作区；如需同时纳入作品库统一检索，可点击「+ 添加文件夹」选入同一路径。'}
            </span>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
            {folder.inSpaces && isAvailable && !folder.isUserDefaultSpace && (
              <button type="button" className="nf-btn-soft" onClick={handleSetDefaultSpace}>
                设为默认归档目录
              </button>
            )}
            {folder.inSpaces && isAvailable && (
              <button
                type="button"
                className="nf-btn-soft"
                disabled={syncingIndex}
                onClick={handleRefreshIndex}
                title="重新扫描磁盘目录并同步文稿索引"
              >
                <RefreshCw size={12.5} className={syncingIndex ? 'nf-spin' : ''} />
                <span>{syncingIndex ? '同步中…' : '同步索引'}</span>
              </button>
            )}
          </div>
        </div>
      </div>

      <h3 className="nf-group-label">工作区约定（AGENTS.md）</h3>
      <div className="nf-card">
        <div className="nf-card-row col">
          <div className="nf-card-row-head">
            <div className="nf-card-meta">
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span className="nf-label">「{folder.name}」AGENTS.md</span>
                {isConvDirty && folder.spaceId && (
                  <span className="nf-skill-badge space">未保存更改</span>
                )}
              </div>
              <span className="nf-desc">
                保存在该文件夹根目录的 <code>AGENTS.md</code>，定义受众定位、术语规范与引用纪律；Susie 及 Codex / Antigravity 智能体进入此目录时都会自动遵循。
              </span>
            </div>

            {folder.spaceId ? (
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
                {!conventionText.trim() && !convLoading && (
                  <button
                    type="button"
                    className="nf-btn-soft"
                    disabled={!isAvailable}
                    onClick={handleFillSampleConvention}
                  >
                    <Sparkles size={12.5} />
                    <span>填入模板</span>
                  </button>
                )}
                <button
                  type="button"
                  className="nf-btn-soft accent"
                  disabled={!isAvailable || convLoading || convSaving}
                  onClick={handleSaveConvention}
                >
                  {convSaving ? '保存中…' : '保存 AGENTS.md'}
                </button>
              </div>
            ) : (
              <button type="button" className="nf-btn-soft" onClick={handleOpenInFileManager}>
                <FolderOpen size={12.5} />
                <span>在{fileManagerShort}中查看</span>
              </button>
            )}
          </div>

          {folder.spaceId ? (
            <textarea
              rows={8}
              value={conventionText}
              disabled={!isAvailable || convLoading}
              onChange={e => setConventionText(e.target.value)}
              onKeyDown={e => {
                if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
                  e.preventDefault()
                  handleSaveConvention()
                }
              }}
              placeholder={
                convLoading
                  ? '正在读取 AGENTS.md…'
                  : `# AGENTS.md · ${folder.name}\n\n- 受众：\n- 口吻：\n- 引用纪律：带引号的原话必须与原料库逐字一致`
              }
            />
          ) : (
            <>
              {conventionText ? (
                <textarea rows={6} value={conventionText} readOnly style={{ opacity: 0.88 }} />
              ) : null}
              <span className="nf-desc">{localConvReadOnlyInfo}</span>
            </>
          )}
        </div>
      </div>

      <h3 className="nf-group-label">工作区与全局生效技能（Skills）</h3>
      <div className="nf-card">
        <div className="nf-card-row">
          <div className="nf-card-meta">
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <span className="nf-label">
                {skillsLoading ? '正在读取生效技能…' : `当前目录共生效 ${enabledSkills.length} 项技能`}
              </span>
              {!skillsLoading && (
                <>
                  <span className="nf-skill-badge space">{spaceSkills.length} 项工作区专属</span>
                  <span className="nf-skill-badge global">{customGlobalSkills.length} 项全局/共享</span>
                  <span className="nf-skill-badge builtin">{builtinSkills.length} 项内置</span>
                </>
              )}
            </div>
            <span className="nf-desc">
              支持读取该文件夹下 <code>.agents/skills/</code> 或 <code>.susie/skills/</code> 中的专属 <code>SKILL.md</code>，并与全局技能自动合并（同名技能优先采用当前工作区版本）。
            </span>
          </div>
        </div>

        {!skillsLoading && highlightedSkills.length > 0 && (
          highlightedSkills.map(sk => (
            <div key={`${sk.source}:${sk.name}`} className="nf-card-row nf-skill-row">
              <div className="nf-skill-main">
                <div className="nf-skill-title-line">
                  <Zap size={13} style={{ color: 'var(--point)', flexShrink: 0 }} />
                  <span className="nf-label" style={{ fontWeight: 500 }}>{sk.name}</span>
                  <span className={`nf-skill-badge ${sk.source}`}>
                    {SKILL_SOURCE_LABELS[sk.source] || sk.source}
                  </span>
                  {sk.hasOverride && (
                    <span className="nf-skill-badge">覆盖内置同名技能</span>
                  )}
                </div>
                {sk.description && <span className="nf-desc">{sk.description}</span>}
              </div>
            </div>
          ))
        )}

        {!skillsLoading && spaceSkills.length === 0 && (
          <div className="nf-card-row">
            <div className="nf-card-meta">
              <span className="nf-desc">
                此文件夹下暂未放置工作区专属技能（可在 <code>{folder.name}/.agents/skills/&lt;技能名&gt;/SKILL.md</code> 中随时放入项目专属工作流，自动生效）。
              </span>
            </div>
          </div>
        )}

        {!skillsLoading && builtinSkills.length > 0 && (
          <div className="nf-card-row col">
            <button
              type="button"
              onClick={() => setShowAllBuiltinSkills(v => !v)}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 5,
                padding: 0,
                fontSize: 12,
                color: 'var(--muted)',
                width: 'fit-content',
              }}
            >
              {showAllBuiltinSkills ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
              <span>
                {showAllBuiltinSkills
                  ? `收起内置通用技能（${builtinSkills.length}）`
                  : `查看同时生效的 ${builtinSkills.length} 项内置创作技能`}
              </span>
            </button>

            {showAllBuiltinSkills && (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 4 }}>
                {builtinSkills.map(sk => (
                  <span
                    key={sk.name}
                    className="nf-skill-badge builtin"
                    title={sk.description || sk.name}
                    style={{ padding: '3px 8px', fontSize: 11.5 }}
                  >
                    {sk.name}
                  </span>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </>
  )
}
