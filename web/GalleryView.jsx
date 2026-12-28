import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react'
import * as Dialog from '@radix-ui/react-dialog'
import {
  Library, Search, FileText, LayoutGrid, List, Folder,
  Plus, ChevronDown, ArrowDownWideNarrow, Ellipsis,
  Copy, PanelLeft, ArrowRight, Upload, Check, Tag, FolderInput,
  Trash2, CheckSquare, X,
  Image as ImageIcon, File, Music, Video
} from 'lucide-react'
import { IconNoeSpark, IconCapture, IconCorpus, IconNotePen } from './AppIcon.jsx'
import { desk as d } from './services/desk.js'
import { noe } from './hearth.js'
import { plainText } from './markdown.js'
import { used } from './editor.js'
import { openMenu, dialog, run, toast } from './ui.js'
import { fileManagerName, fmtShortcut } from './platform.js'
import { SegmentedControl } from './Primitives.jsx'
import { buildLocalPreviewUrl } from './ArtifactPane.jsx'
import { formatCorpusOriginLabel, getCorpusTags, normalizeCorpusTags } from './corpus-utils.js'
import { useWorkbenchVersion } from './workbench/store.js'

const titleOf = x => x.title || x.name || x.text || '未命名文稿'
const stamp = x => x.updatedAt || x.mtimeMs || x.createdAt || Date.now()

function relTime(t) {
  if (!t) return ''
  const n = Math.floor((Date.now() - t) / 60000)
  return n < 1 ? '刚刚' : n < 60 ? n + ' 分钟前' : n < 1440 ? Math.floor(n / 60) + ' 小时前' : Math.floor(n / 1440) + ' 天前'
}

function fmtSize(bytes) {
  if (!bytes) return ''
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

const originLabel = formatCorpusOriginLabel
const unique = xs => [...new Set(xs.filter(Boolean))].sort((a, b) => a.localeCompare(b, 'zh-CN'))
const optionsOf = xs => xs.map(t => [t, t])

function Preview({ x }) {
  const content = x.doc?.content || []
  return (
    <div className="cover paper">
      <article>
        <h3>{titleOf(x)}</h3>
        {content.slice(0, 4).map((node, i) => <p key={i}>{plainText(node)}</p>)}
      </article>
    </div>
  )
}

function MaterialIcon({ kind, size = 22 }) {
  if (kind === 'image') return <ImageIcon size={size} />
  if (kind === 'audio') return <Music size={size} />
  if (kind === 'video') return <Video size={size} />
  if (kind === 'pdf') return <FileText size={size} />
  return <File size={size} />
}

function Filter({ label, value, set, options }) {
  const name = options.find(([k]) => k === value)?.[1] || '全部' + label
  return (
    <label className="gFilter" data-active={!!value} title={name}>
      <span>{name}</span><ChevronDown size={13} />
      <select aria-label={label} value={value} onChange={e => set(e.target.value)}>
        <option value="">全部{label}</option>
        {options.map(([k, text]) => <option key={k} value={k}>{text}</option>)}
      </select>
    </label>
  )
}

function SelectCheck({ selected }) {
  return (
    <span className={'nf-select-check' + (selected ? ' is-checked' : '')} aria-hidden="true">
      {selected && <Check size={12} strokeWidth={2.6} />}
    </span>
  )
}

function WorkCard({ x, groups, view, onOpenWork, showSpaceBadge, selectMode, selected, onToggleSelect }) {
  const refs = x.doc ? used(x.doc).size : 0
  return (
    <div className={'gItem' + (selectMode ? ' is-selectable' : '') + (selected ? ' is-selected' : '')}>
      {selectMode && <SelectCheck selected={selected} />}
      <button
        className="gOpen"
        aria-pressed={selectMode ? selected : undefined}
        onClick={e => {
          if (selectMode) {
            onToggleSelect(e.shiftKey)
            return
          }
          onOpenWork(x)
        }}
        title={titleOf(x)}
        aria-label={(selectMode ? (selected ? '取消选择' : '选择') : '打开') + titleOf(x)}
      >
        {view === 'grid' && <Preview x={x} />}
        <div className="gLine">
          {view === 'list' && <FileText size={15} />}
          <strong>{titleOf(x)}</strong>
        </div>
        <div className="gMeta">
          {showSpaceBadge && x.spaceName && <span className="status">{x.spaceName}</span>}
          {x.folder && <span className="gFolderTag"><Folder size={11} />{x.folder}</span>}
          {x.kind === 'script' && <span className="gContinue">口播</span>}
          {x.topic && <span className="gTopicTag">#{x.topic}</span>}
          <time>{relTime(stamp(x))}</time>
          {!!refs && <span>引用 {refs}</span>}
        </div>
      </button>
      {!selectMode && (
        <div className="gActions">
          <button aria-label="更多操作" className="dotMenu" onClick={e => { e.stopPropagation(); d.openWorkMenu(x, e.currentTarget, { groups }) }}>
            <Ellipsis size={17} />
          </button>
        </div>
      )}
    </div>
  )
}

function MaterialCard({ item, view, showSpaceBadge, onOpenMaterial, selectMode }) {
  const openMenuForMaterial = e => {
    e.stopPropagation()
    openMenu(e.currentTarget, [
      { label: '在右侧预览', icon: 'file-text', onClick: () => onOpenMaterial(item) },
      { label: `在 ${fileManagerName} 中显示`, icon: 'folder-open', onClick: () => d.call('revealPath', { path: item.absPath }) },
      null,
      {
        label: '删除资料',
        icon: 'trash',
        cls: 'danger',
        onClick: async () => {
          if (!await dialog('删除资料？', `确定删除「${item.name}」吗？文件将移入系统废纸篓。`, '删除')) return
          await d.call('trashLocalFile', { absPath: item.absPath })
          await noe.refresh?.()
          toast('已删除并移入系统废纸篓')
        }
      }
    ], true)
  }

  return (
    <div className={'gItem' + (selectMode ? ' is-non-selectable' : '')}>
      <button
        className="gOpen"
        onClick={() => {
          if (selectMode) {
            toast('批量操作仅支持成品文稿')
            return
          }
          onOpenMaterial(item)
        }}
        title={item.name}
        aria-label={'预览' + item.name}
      >
        {view === 'grid' && (
          <div className="cover nf-mat-cover">
            {item.kind === 'image' ? (
              <img src={buildLocalPreviewUrl(item.absPath)} alt={item.name} loading="lazy" />
            ) : (
              <div className={'nf-mat-icon kind-' + item.kind}>
                <MaterialIcon kind={item.kind} size={30} />
                <span>{(item.ext || '').replace(/^\./, '').toUpperCase() || 'FILE'}</span>
              </div>
            )}
          </div>
        )}
        <div className="gLine"><MaterialIcon kind={item.kind} size={14} /><strong>{item.name}</strong></div>
        <div className="gMeta">
          {showSpaceBadge && item.spaceName && <span className="status">{item.spaceName}</span>}
          {item.size > 0 && <span>{fmtSize(item.size)}</span>}
          <time>{relTime(item.mtimeMs)}</time>
        </div>
      </button>
      {!selectMode && (
        <div className="gActions">
          <button aria-label="更多操作" className="dotMenu" onClick={openMenuForMaterial}>
            <Ellipsis size={17} />
          </button>
        </div>
      )}
    </div>
  )
}

function CorpusInspectDialog({ q, refs, allTags, onClose }) {
  const [text, setText] = useState(q.text || '')
  const [note, setNote] = useState(q.note || '')
  const [tags, setTags] = useState(() => getCorpusTags(q))
  const [tagInput, setTagInput] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const textRef = useRef(null)

  const ctxText = (q.context || '').trim()
  const cleanText = (q.text || '').trim()
  const hasExtraContext = !!ctxText && ctxText !== cleanText
  const canRepair = hasExtraContext && ctxText.includes(cleanText) && ctxText.length > cleanText.length && ctxText.length <= 420
  const suggestedTags = useMemo(() => allTags.filter(t => !tags.includes(t)), [allTags, tags])

  const addTags = raw => {
    const added = normalizeCorpusTags(raw)
    if (!added.length) { setTagInput(''); return }
    setTags(prev => normalizeCorpusTags([...prev, ...added]))
    setTagInput('')
  }

  const removeTag = tag => setTags(prev => prev.filter(t => t !== tag))

  const handleSave = async () => {
    if (busy) return
    const nextText = text.trim()
    if (!nextText) {
      setError('原文不能为空')
      textRef.current?.focus()
      return
    }
    const mergedTags = normalizeCorpusTags([...tags, ...normalizeCorpusTags(tagInput)])
    setBusy(true)
    setError('')
    try {
      const ok = await d.updateCorpusItem({
        ...q,
        text: nextText,
        note,
        tags: mergedTags,
        topic: mergedTags[0] || '',
      })
      if (!ok) {
        setError('保存失败，请检查后重试')
        setBusy(false)
        return
      }
      toast('已保存语料')
      onClose()
    } catch (err) {
      setError(err?.message || String(err))
      setBusy(false)
    }
  }

  const metaLine = [
    ...new Set([
      originLabel(q),
      q.originTitle,
      q.createdAt ? new Date(q.createdAt).toLocaleString('zh-CN', { hour12: false }) : '',
    ].filter(Boolean))
  ].join(' · ')

  return (
    <Dialog.Root open={true} onOpenChange={open => { if (!open && !busy) onClose() }}>
      <Dialog.Portal>
        <Dialog.Overlay className="nf-radix-backdrop" />
        <Dialog.Content
          id="dialog"
          className="nf-radix-dialog nf-inspect-dialog"
          data-nf-dialog-open="true"
          aria-describedby={undefined}
          onKeyDown={e => {
            if (e.key === 'Enter' && !e.nativeEvent.isComposing && (e.metaKey || e.ctrlKey)) {
              e.preventDefault()
              handleSave()
            }
          }}
        >
          <div className="nf-dlg-head">
            <Dialog.Title asChild>
              <h2>语料详情</h2>
            </Dialog.Title>
            <button type="button" className="nf-dlg-close" aria-label="关闭" onClick={() => { if (!busy) onClose() }}>
              <X size={16} />
            </button>
          </div>

          <div className="nf-inspect-body">
            <div className="nf-inspect-field">
              <div className="nf-inspect-label-row">
                <label htmlFor="nf-inspect-text">摘录原文</label>
                {canRepair && (
                  <button
                    type="button"
                    className="nf-inspect-repair"
                    onClick={() => {
                      setText(ctxText)
                      toast('已填入完整上下文，点「保存」生效')
                    }}
                  >
                    补全为完整上下文
                  </button>
                )}
              </div>
              <textarea
                id="nf-inspect-text"
                ref={textRef}
                rows={4}
                value={text}
                onChange={e => setText(e.target.value)}
                placeholder="输入或编辑语料原文…"
              />
            </div>

            {hasExtraContext && (
              <div className="nf-inspect-info">
                <strong>所在上下文</strong>
                <div className="nf-inspect-context">{ctxText}</div>
              </div>
            )}

            <div className="nf-inspect-field">
              <label>标签</label>
              <div className="nf-tag-pills is-dialog">
                {tags.map(tag => (
                  <span key={tag} className="nf-tag-pill">
                    <span>#{tag}</span>
                    <button type="button" aria-label={`移除标签 ${tag}`} onClick={() => removeTag(tag)}>×</button>
                  </span>
                ))}
                <input
                  type="text"
                  className="nf-tag-inline-input"
                  maxLength={48}
                  placeholder={tags.length ? '回车或逗号继续添加…' : '输入标签，回车或逗号添加…'}
                  value={tagInput}
                  onChange={e => {
                    const val = e.target.value
                    if (/[,，]/.test(val)) addTags(val)
                    else setTagInput(val)
                  }}
                  onKeyDown={e => {
                    if (e.nativeEvent.isComposing || e.keyCode === 229) return
                    if (e.key === 'Enter') {
                      e.preventDefault()
                      if (tagInput.trim()) addTags(tagInput)
                    } else if (e.key === 'Backspace' && !tagInput && tags.length) {
                      removeTag(tags[tags.length - 1])
                    }
                  }}
                  onBlur={() => {
                    if (tagInput.trim()) addTags(tagInput)
                  }}
                />
              </div>
              {suggestedTags.length > 0 && (
                <div className="nf-tag-candidates">
                  {suggestedTags.slice(0, 18).map(tag => (
                    <button key={tag} type="button" className="nf-tag-cand" onClick={() => addTags([tag])}>
                      + #{tag}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="nf-inspect-field">
              <label htmlFor="nf-inspect-note">备注</label>
              <textarea
                id="nf-inspect-note"
                rows={2}
                value={note}
                onChange={e => setNote(e.target.value)}
                placeholder="添加灵感、看法或用途…"
              />
            </div>

            <div className="nf-inspect-meta-grid">
              <div className="nf-inspect-info">
                <strong>来源与时间</strong>
                <p>{metaLine || '本地语料'}</p>
              </div>
              {q.originUrl && (
                <div className="nf-inspect-info">
                  <strong>出处链接</strong>
                  <p className="nf-inspect-url">
                    <button type="button" onClick={() => { onClose(); d.origin(q) }}>{q.originUrl}</button>
                  </p>
                </div>
              )}
              <div className="nf-inspect-info">
                <strong>引用稿件</strong>
                <p>{refs.length ? refs.map(titleOf).join('、') : '暂无引用'}</p>
              </div>
            </div>

            {error && <div className="nf-inspect-error" role="alert">{error}</div>}
          </div>

          <div className="nf-inspect-foot">
            <button
              type="button"
              className="soft nf-inspect-ask"
              disabled={busy}
              onClick={() => {
                onClose()
                d.toChat(d.corpus.find(item => item.id === q.id) || q)
              }}
            >
              <IconNoeSpark size={13} />问 Noe
            </button>
            <div className="nf-inspect-foot-right">
              <button type="button" className="soft" disabled={busy} onClick={onClose}>取消</button>
              <button type="button" className="primary" disabled={busy} onClick={handleSave}>
                {busy ? '保存中…' : '保存'}
              </button>
            </div>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

function BatchTagDialog({ selectedItems, allTags, onClose, onConfirm }) {
  const [addTags, setAddTags] = useState([])
  const [removeTags, setRemoveTags] = useState([])
  const [input, setInput] = useState('')
  const [busy, setBusy] = useState(false)

  const existingCounts = useMemo(() => {
    const map = new Map()
    for (const q of selectedItems) {
      for (const t of getCorpusTags(q)) {
        map.set(t, (map.get(t) || 0) + 1)
      }
    }
    return [...map.entries()].sort((a, b) => a[0].localeCompare(b[0], 'zh-CN'))
  }, [selectedItems])

  const candidateTags = useMemo(
    () => allTags.filter(t => !addTags.includes(t)),
    [allTags, addTags]
  )

  const queueAdd = raw => {
    const added = normalizeCorpusTags(raw)
    if (!added.length) { setInput(''); return }
    setAddTags(prev => normalizeCorpusTags([...prev, ...added]))
    setRemoveTags(prev => prev.filter(t => !added.includes(t)))
    setInput('')
  }

  const toggleRemove = tag => {
    setRemoveTags(prev => {
      if (prev.includes(tag)) return prev.filter(t => t !== tag)
      setAddTags(a => a.filter(t => t !== tag))
      return [...prev, tag]
    })
  }

  const handleApply = async () => {
    if (busy) return
    const finalAdd = normalizeCorpusTags([...addTags, ...normalizeCorpusTags(input)])
    const finalRemove = removeTags.filter(t => !finalAdd.includes(t))
    if (!finalAdd.length && !finalRemove.length) {
      toast('请先选择要添加或移除的标签')
      return
    }
    setBusy(true)
    try {
      await onConfirm({ addTags: finalAdd, removeTags: finalRemove })
      onClose()
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog.Root open={true} onOpenChange={open => { if (!open && !busy) onClose() }}>
      <Dialog.Portal>
        <Dialog.Overlay className="nf-radix-backdrop" />
        <Dialog.Content
          id="dialog"
          className="nf-radix-dialog nf-batch-dialog"
          data-nf-dialog-open="true"
          aria-describedby={undefined}
        >
          <div className="nf-dlg-head">
            <Dialog.Title asChild>
              <h2>批量打标签（已选 {selectedItems.length} 条）</h2>
            </Dialog.Title>
            <button type="button" className="nf-dlg-close" aria-label="关闭" onClick={() => { if (!busy) onClose() }}>
              <X size={16} />
            </button>
          </div>

          <div className="nf-inspect-body">
            <div className="nf-inspect-field">
              <label>批量新增标签</label>
              <div className="nf-tag-pills is-dialog">
                {addTags.map(tag => (
                  <span key={tag} className="nf-tag-pill is-add">
                    <span>+#{tag}</span>
                    <button type="button" aria-label={`取消新增 ${tag}`} onClick={() => setAddTags(prev => prev.filter(t => t !== tag))}>×</button>
                  </span>
                ))}
                <input
                  type="text"
                  className="nf-tag-inline-input"
                  placeholder="输入新标签，回车或逗号添加…"
                  value={input}
                  onChange={e => {
                    const val = e.target.value
                    if (/[,，]/.test(val)) queueAdd(val)
                    else setInput(val)
                  }}
                  onKeyDown={e => {
                    if (e.nativeEvent.isComposing || e.keyCode === 229) return
                    if (e.key === 'Enter') {
                      e.preventDefault()
                      if (input.trim()) queueAdd(input)
                    } else if (e.key === 'Backspace' && !input && addTags.length) {
                      setAddTags(prev => prev.slice(0, -1))
                    }
                  }}
                />
              </div>
              {candidateTags.length > 0 && (
                <div className="nf-tag-candidates">
                  {candidateTags.slice(0, 18).map(tag => (
                    <button key={tag} type="button" className="nf-tag-cand" onClick={() => queueAdd([tag])}>
                      + #{tag}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {existingCounts.length > 0 && (
              <div className="nf-inspect-field">
                <label>点击移除已选语料已有标签</label>
                <div className="nf-tag-candidates">
                  {existingCounts.map(([tag, count]) => {
                    const marked = removeTags.includes(tag)
                    return (
                      <button
                        key={tag}
                        type="button"
                        className={'nf-tag-cand' + (marked ? ' is-remove' : '')}
                        aria-pressed={marked}
                        onClick={() => toggleRemove(tag)}
                      >
                        {marked ? `× #${tag}` : `#${tag}`} <span>({count})</span>
                      </button>
                    )
                  })}
                </div>
              </div>
            )}
          </div>

          <div className="actions">
            <button type="button" className="soft" disabled={busy} onClick={onClose}>取消</button>
            <button
              type="button"
              className="primary"
              disabled={busy || (!addTags.length && !removeTags.length && !input.trim())}
              onClick={handleApply}
            >
              {busy ? '应用中…' : '应用标签'}
            </button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

function BatchMoveDialog({ selectedWorks, folderOptions, onClose, onConfirm }) {
  const [targetFolder, setTargetFolder] = useState('')
  const [busy, setBusy] = useState(false)

  const handleMove = async () => {
    if (busy) return
    setBusy(true)
    try {
      await onConfirm(targetFolder.trim().replace(/^\/+|\/+$/g, ''))
      onClose()
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog.Root open={true} onOpenChange={open => { if (!open && !busy) onClose() }}>
      <Dialog.Portal>
        <Dialog.Overlay className="nf-radix-backdrop" />
        <Dialog.Content
          id="dialog"
          className="nf-radix-dialog nf-batch-dialog"
          data-nf-dialog-open="true"
          aria-describedby={undefined}
          onKeyDown={e => {
            if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
              e.preventDefault()
              handleMove()
            }
          }}
        >
          <div className="nf-dlg-head">
            <Dialog.Title asChild>
              <h2>移动到文件夹（已选 {selectedWorks.length} 篇）</h2>
            </Dialog.Title>
            <button type="button" className="nf-dlg-close" aria-label="关闭" onClick={() => { if (!busy) onClose() }}>
              <X size={16} />
            </button>
          </div>

          <div className="nf-inspect-body">
            <div className="nf-inspect-field">
              <label htmlFor="nf-batch-move-folder">目标子文件夹（留空表示根目录）</label>
              <input
                id="nf-batch-move-folder"
                type="text"
                placeholder="例如：专栏/随笔 或留空移回根目录"
                value={targetFolder}
                onChange={e => setTargetFolder(e.target.value)}
              />
            </div>

            <div className="nf-inspect-field">
              <label>快捷选择已有文件夹</label>
              <div className="nf-tag-candidates">
                <button
                  type="button"
                  className={'nf-tag-cand' + (targetFolder.trim() === '' ? ' is-selected' : '')}
                  aria-pressed={targetFolder.trim() === ''}
                  onClick={() => setTargetFolder('')}
                >
                  根目录
                </button>
                {folderOptions.map(folder => (
                  <button
                    key={folder}
                    type="button"
                    className={'nf-tag-cand' + (targetFolder.trim() === folder ? ' is-selected' : '')}
                    aria-pressed={targetFolder.trim() === folder}
                    onClick={() => setTargetFolder(folder)}
                  >
                    <Folder size={11} /> {folder}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="actions">
            <button type="button" className="soft" disabled={busy} onClick={onClose}>取消</button>
            <button type="button" className="primary" disabled={busy} onClick={handleMove}>
              {busy ? '移动中…' : '移动文稿'}
            </button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

function CorpusCard({
  q,
  refs,
  view,
  hasActiveWork = false,
  selectMode = false,
  selected = false,
  onToggleSelect,
  onInspect,
  onEnterSelect,
}) {
  const srcLabel = originLabel(q)
  const tags = getCorpusTags(q)
  const openActions = e => {
    e.stopPropagation()
    const topRows = [
      ...(hasActiveWork ? [['插入当前稿件', () => d.addMaterial(q)]] : []),
      ...(q.originUrl ? [['在内置浏览器打开出处', () => d.origin(q)]] : []),
    ]
    openMenu(e.currentTarget, [
      ...topRows,
      ...(topRows.length ? [null] : []),
      ['编辑详情与标签', () => onInspect(q, refs)],
      ...(q.note ? [['连同备注复制', () => d.copy(q.text + '\n\n备注　' + q.note)]] : []),
      ['批量选择…', () => onEnterSelect(q)],
      null,
      ['删除语料', async () => {
        if (!await dialog('删除这条语料？', q.text.slice(0, 80), '删除')) return
        if (await d.removeCorpusItem(q)) toast('已删除')
      }, null, 'danger']
    ], true)
  }

  return (
    <article
      className={
        'nf-corpus-card' +
        (view === 'list' ? ' is-list' : '') +
        (selectMode ? ' is-selectable' : '') +
        (selected ? ' is-selected' : '')
      }
      aria-selected={selectMode ? selected : undefined}
      onClick={e => {
        if (selectMode) {
          onToggleSelect(e.shiftKey)
          return
        }
        run(() => onInspect(q, refs))
      }}
      title={selectMode ? '点击切换选中（Shift 连选）' : '点击查看详情与编辑标签'}
    >
      {selectMode && <SelectCheck selected={selected} />}
      <div className="nf-cc-body">
        <p className="nf-cc-text">{q.text || '空白语料'}</p>
        {view === 'list' ? (
          (q.note || tags.length > 0 || refs.length > 0) && (
            <div className="nf-cc-sub">
              {q.note && <span className="nf-cc-note"><IconNotePen size={11} /><span>{q.note}</span></span>}
              {tags.map(tag => (
                <span key={tag} className="nf-cc-tag">#{tag}</span>
              ))}
              {refs.length > 0 && <span className="nf-cc-cited">被 {refs.length} 篇引用</span>}
            </div>
          )
        ) : (
          q.note && <div className="nf-cc-note"><IconNotePen size={12} />{q.note}</div>
        )}
      </div>

      <div className="nf-cc-foot">
        <div className="nf-cc-meta">
          <span className="nf-cc-dot" data-type={q.sourceType || 'screen'} />
          <span className="nf-cc-src">{srcLabel}</span>
          <time>{relTime(q.createdAt)}</time>
          {view !== 'list' && tags.map(tag => (
            <span key={tag} className="nf-cc-tag">#{tag}</span>
          ))}
          {view !== 'list' && refs.length > 0 && <span className="nf-cc-cited">被 {refs.length} 篇引用</span>}
        </div>
        {!selectMode && (
          <div className="nf-cc-actions" onClick={e => e.stopPropagation()}>
            <button type="button" title="问 Noe" aria-label="问 Noe" onClick={() => d.toChat(q)}>
              <IconNoeSpark size={13} />
            </button>
            <button type="button" title="复制原文" aria-label="复制原文" onClick={() => d.copy(q.text)}>
              <Copy size={13} />
            </button>
            <button type="button" title="更多操作" aria-label="更多操作" onClick={openActions}>
              <Ellipsis size={14} />
            </button>
          </div>
        )}
      </div>
    </article>
  )
}

export function GalleryView({
  mode = 'works',
  onOpenWork,
  onPreviewWork,
  sidebarOpen = true,
  onToggleSidebar,
  openSpaceCount = 0,
  onResumeSpaceEditor,
  externalSpaceFilter = '',
}) {
  useWorkbenchVersion()
  const isCorpus = mode === 'corpus'
  const works = d.gallery()
  const materials = useMemo(() => (noe.connected ? (noe.allMaterials || []) : []), [noe.connected, noe.allMaterials])
  const quotes = d.corpus
  const [view, setView] = useState('grid')
  const [order, setOrder] = useState(true)
  const [category, setCategory] = useState('all') // 'all' | 'work' | 'file'
  const [spaceFilter, setSpaceFilter] = useState('')
  const [clipFilter, setClipFilter] = useState('all') // 'all' | 'noted' | 'cited' | 'uncited'
  const [source, setSource] = useState('')
  const [query, setQuery] = useState('')
  const [topic, setTopic] = useState('')

  const [inspectState, setInspectState] = useState(null) // { q, refs }
  const [selectMode, setSelectMode] = useState(false)
  const [selectedKeys, setSelectedKeys] = useState(() => new Set())
  const [lastSelectedKey, setLastSelectedKey] = useState(null)
  const [batchDialog, setBatchDialog] = useState(null) // 'tag' | 'move' | null

  const spaceOptions = useMemo(() => {
    const map = new Map()
    for (const s of (noe.spaces || [])) {
      if (s.available !== false) map.set(s.id, s.name)
    }
    for (const w of works) if (w.spaceId && w.spaceName) map.set(w.spaceId, w.spaceName)
    return [...map.entries()]
  }, [noe.spaces, works])

  const allCorpusTags = useMemo(
    () => unique(quotes.flatMap(getCorpusTags)),
    [quotes]
  )
  const groups = unique([...works.map(x => x.topic), ...allCorpusTags])
  const topics = isCorpus ? allCorpusTags : unique(works.map(x => x.topic))
  const sources = unique(quotes.map(originLabel))
  const showSpaceBadge = spaceOptions.length > 1 && !spaceFilter

  const exitSelectMode = useCallback(() => {
    setSelectMode(false)
    setSelectedKeys(new Set())
    setLastSelectedKey(null)
    setBatchDialog(null)
  }, [])

  useEffect(() => {
    setQuery('')
    setTopic('')
    setCategory('all')
    setSpaceFilter(externalSpaceFilter || '')
    setClipFilter('all')
    setSource('')
    setInspectState(null)
    exitSelectMode()
  }, [mode, externalSpaceFilter, exitSelectMode])

  useEffect(() => {
    if (!selectMode) return
    const onKeyDown = e => {
      if (e.key !== 'Escape' || e.isComposing || e.defaultPrevented) return
      if (inspectState || batchDialog || document.querySelector('[data-nf-dialog-open="true"]')) return
      e.preventDefault()
      exitSelectMode()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [selectMode, inspectState, batchDialog, exitSelectMode])

  const references = new Map()
  if (isCorpus) {
    for (const w of works) {
      if (!w.doc) continue
      for (const id of used(w.doc)) {
        if (!references.has(id)) references.set(id, [])
        references.get(id).push(w)
      }
    }
  }

  const needle = query.toLowerCase().trim()
  const matchesText = x => !needle || [
    titleOf(x), x.spaceName, x.topic, getCorpusTags(x).join(' '),
    x.folder, x.note, x.source, x.originTitle, x.originApp, x.context, x.doc && plainText(x.doc)
  ].join(' ').toLowerCase().includes(needle)

  const filteredRows = useMemo(() => {
    if (isCorpus) {
      const list = quotes.filter(x => {
        if (topic && !getCorpusTags(x).includes(topic)) return false
        if (source && source !== originLabel(x)) return false
        const citedCount = (references.get(x.id) || []).length
        if (clipFilter === 'noted' && !x.note?.trim()) return false
        if (clipFilter === 'cited' && citedCount === 0) return false
        if (clipFilter === 'uncited' && citedCount > 0) return false
        return matchesText(x)
      })
      return list.sort((a, b) => stamp(b) - stamp(a))
    }
    const workItems = (category === 'file' ? [] : works)
      .filter(w => {
        if (spaceFilter && w.spaceId !== spaceFilter) return false
        if (topic && w.topic !== topic) return false
        return matchesText(w)
      })
      .map(w => ({ _itemType: 'work', key: `w:${w.spaceId || 'local'}:${w.hlink?.id || w.id}`, data: w }))

    const matItems = (category === 'work' || topic ? [] : materials)
      .filter(m => {
        if (spaceFilter && m.spaceId !== spaceFilter) return false
        return matchesText(m)
      })
      .map(m => ({ _itemType: 'file', key: `f:${m.absPath}`, data: m }))

    const combined = [...workItems, ...matItems]
    combined.sort((a, b) => order
      ? stamp(b.data) - stamp(a.data)
      : titleOf(a.data).localeCompare(titleOf(b.data), 'zh-CN'))
    return combined
  }, [isCorpus, quotes, works, materials, category, spaceFilter, topic, source, clipFilter, needle, order])

  const selectableKeys = useMemo(() => {
    if (isCorpus) return filteredRows.map(q => q.id)
    return filteredRows.filter(e => e._itemType === 'work').map(e => e.key)
  }, [isCorpus, filteredRows])

  const selectedVisibleKeys = useMemo(
    () => selectableKeys.filter(k => selectedKeys.has(k)),
    [selectableKeys, selectedKeys]
  )
  const selectedCorpusItems = useMemo(() => {
    if (!isCorpus) return []
    return quotes.filter(q => selectedKeys.has(q.id))
  }, [isCorpus, quotes, selectedKeys])
  const selectedWorks = useMemo(() => {
    if (isCorpus) return []
    return filteredRows.filter(e => e._itemType === 'work' && selectedKeys.has(e.key)).map(e => e.data)
  }, [isCorpus, filteredRows, selectedKeys])

  const selectedCount = isCorpus ? selectedCorpusItems.length : selectedWorks.length
  const allVisibleSelected = selectableKeys.length > 0 && selectedVisibleKeys.length === selectableKeys.length

  const toggleSelectKey = (key, shiftKey = false) => {
    if (shiftKey && lastSelectedKey && selectableKeys.includes(lastSelectedKey)) {
      const start = selectableKeys.indexOf(lastSelectedKey)
      const end = selectableKeys.indexOf(key)
      if (start >= 0 && end >= 0) {
        const [lo, hi] = start <= end ? [start, end] : [end, start]
        const range = selectableKeys.slice(lo, hi + 1)
        const shouldSelect = !selectedKeys.has(key)
        setSelectedKeys(prev => {
          const next = new Set(prev)
          for (const k of range) {
            if (shouldSelect) next.add(k)
            else next.delete(k)
          }
          return next
        })
        setLastSelectedKey(key)
        return
      }
    }
    setSelectedKeys(prev => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
    setLastSelectedKey(key)
  }

  const toggleSelectAllVisible = () => {
    if (allVisibleSelected) {
      setSelectedKeys(prev => {
        const next = new Set(prev)
        for (const k of selectableKeys) next.delete(k)
        return next
      })
    } else {
      setSelectedKeys(prev => {
        const next = new Set(prev)
        for (const k of selectableKeys) next.add(k)
        return next
      })
    }
  }

  const handleOpenInspect = async (q, refs) => {
    if (!await d.flush()) return
    const latest = d.corpus.find(item => item.id === q.id)
    if (!latest) { toast('这条语料已移除'); return }
    setInspectState({ q: latest, refs })
  }

  const handleEnterSelectWith = q => {
    setSelectMode(true)
    setSelectedKeys(new Set([q.id]))
    setLastSelectedKey(q.id)
  }

  const handleBatchDeleteCorpus = async () => {
    const ids = selectedCorpusItems.map(q => q.id)
    if (!ids.length) return
    const ok = await dialog(
      `删除 ${ids.length} 条语料？`,
      '未被引用的语料将被删除；仍被稿件或历史版本引用的语料会自动跳过以保留出处。',
      '确认删除'
    )
    if (!ok) return
    const { removed, skippedCited } = await d.batchRemoveCorpus(ids)
    const msg = skippedCited > 0
      ? `已删除 ${removed} 条语料（跳过 ${skippedCited} 条被引用语料）`
      : `已删除 ${removed} 条语料`
    toast(msg)
    setSelectedKeys(new Set())
    setLastSelectedKey(null)
    if (removed > 0 && skippedCited === 0) setSelectMode(false)
  }

  const handleBatchTagConfirm = async ({ addTags, removeTags }) => {
    const ids = selectedCorpusItems.map(q => q.id)
    const { updated } = await d.batchTagCorpus(ids, { addTags, removeTags })
    toast(updated > 0 ? `已更新 ${updated} 条语料的标签` : '未有需要变更的语料')
  }

  const moveFolderOptions = useMemo(() => {
    const activeSpaceIds = new Set(
      selectedWorks.map(w => w.hlink?.spaceId || w.spaceId || w.hspace || noe.space?.id).filter(Boolean)
    )
    const folders = []
    if (noe.space?.id && (activeSpaceIds.size === 0 || activeSpaceIds.has(noe.space.id))) {
      for (const f of (noe.folders || [])) folders.push(f)
    }
    for (const w of works) {
      const sid = w.hlink?.spaceId || w.spaceId || w.hspace || ''
      if (w.folder && (!activeSpaceIds.size || activeSpaceIds.has(sid))) folders.push(w.folder)
    }
    return unique(folders)
  }, [selectedWorks, works, noe.folders, noe.space?.id])

  const handleBatchMoveConfirm = async folder => {
    const bySpace = new Map()
    const failed = []
    for (const w of selectedWorks) {
      const sid = w.hlink?.spaceId || w.spaceId || w.hspace || noe.space?.id || ''
      const wid = w.hlink?.id || ''
      if (!sid || !wid) {
        failed.push({ workId: w.id, error: '未关联本地工作区文件' })
        continue
      }
      if (!bySpace.has(sid)) bySpace.set(sid, [])
      bySpace.get(sid).push(wid)
    }
    let moved = 0
    for (const [sid, workIds] of bySpace) {
      const res = await d.batchMoveWorks(sid, workIds, folder)
      moved += res.moved || 0
      if (Array.isArray(res.failed)) failed.push(...res.failed)
    }
    const targetName = folder || '根目录'
    if (failed.length) {
      toast(`已移动 ${moved} 篇至「${targetName}」，${failed.length} 篇失败`)
    } else {
      toast(`已移动 ${moved} 篇至「${targetName}」`)
    }
    exitSelectMode()
  }

  const handleBatchDeleteWorks = async () => {
    if (!selectedWorks.length) return
    const ok = await dialog(
      `删除 ${selectedWorks.length} 篇文稿？`,
      '所选文稿文件将从工作区移除并移入系统废纸篓，可在废纸篓找回。',
      '确认删除'
    )
    if (!ok) return
    const { deleted, failed } = await d.batchDeleteWorks(selectedWorks)
    if (failed.length) {
      toast(`已删除 ${deleted} 篇文稿，${failed.length} 篇失败已保留`)
    } else {
      toast(`已删除 ${deleted} 篇文稿（可在系统废纸篓找回）`)
    }
    exitSelectMode()
  }

  const hasFilters = !!(query || topic || (isCorpus ? (source || clipFilter !== 'all') : (category !== 'all' || spaceFilter)))
  const heading = isCorpus ? '语料库' : '作品库'

  const resolveTargetSpace = () => {
    if (spaceFilter) return (noe.spaces || []).find(s => s.id === spaceFilter && s.available !== false) || noe.getDefaultSpace?.() || noe.space
    return noe.getDefaultSpace?.() || noe.space
  }

  const openMaterial = item => {
    window.dispatchEvent(new CustomEvent('open-artifact-tab', {
      detail: {
        localPath: item.absPath,
        url: buildLocalPreviewUrl(item.absPath),
        title: item.name,
      }
    }))
  }

  const handleImportMaterial = () => run(async () => {
    const sp = resolveTargetSpace()
    if (!sp?.path) { toast('请先添加一个文件夹'); return }
    const res = await d.call('importWorkspaceFiles', { spaceRoot: sp.path, folder: '' })
    if (res?.count > 0) {
      const skipped = res.skipped?.length ? `（已跳过 ${res.skipped.length} 个不支持的格式）` : ''
      toast(`已导入 ${res.count} 份资料至「${sp.name}」${skipped}`)
      await noe.refresh?.()
    } else if (res?.skipped?.length) {
      toast(`所选文件格式暂不支持内置预览，未导入`)
    }
  })

  const handleManageFolders = e => {
    const anchor = e.currentTarget
    const allSpaces = noe.connected ? (noe.spaces || []) : []
    const defId = noe.getDefaultSpace?.()?.id || ''
    const items = [
      '作品库文件夹',
      {
        label: '全部文件夹',
        icon: 'layers',
        checked: !spaceFilter,
        onClick: () => setSpaceFilter(''),
      },
      ...allSpaces.map(sp => ({
        label: `${sp.name}${sp.id === defId ? '（默认交付）' : ''}${sp.available === false ? '（离线）' : ''}`,
        icon: 'folder',
        checked: spaceFilter === sp.id,
        onClick: () => setSpaceFilter(sp.id),
        children: [
          { label: '仅筛选此文件夹', icon: 'search', onClick: () => setSpaceFilter(sp.id) },
          ...(sp.available !== false && sp.id !== defId ? [{
            label: '设为默认交付文件夹',
            icon: 'check',
            onClick: () => { noe.setDefaultSpace?.(sp.id); toast(`已设「${sp.name}」为默认交付文件夹`) },
          }] : []),
          {
            label: '重命名…',
            icon: 'pencil',
            onClick: async () => {
              const next = await dialog('重命名文件夹', null, '保存', sp.name)
              if (next?.trim()) { await noe.request('space.rename', { spaceId: sp.id, name: next.trim() }); await noe.refresh() }
            },
          },
          ...(sp.path ? [{ label: `在 ${fileManagerName} 中显示`, icon: 'folder-open', onClick: () => d.call('revealPath', { path: sp.path }) }] : []),
          null,
          {
            label: '移除挂载（不删磁盘文件）',
            icon: 'trash',
            cls: 'danger',
            onClick: async () => {
              if (!await dialog('移除文件夹？', `将把「${sp.name}」从作品库列表中移除，磁盘文件完好保留。`, '移除')) return
              await noe.request('space.unmount', { spaceId: sp.id })
              if (spaceFilter === sp.id) setSpaceFilter('')
              await noe.refresh()
              toast('已移除文件夹')
            },
          },
        ],
      })),
      null,
      { label: '添加或新建本地文件夹…', icon: 'folder-plus', onClick: () => run(() => noe.mountSpace?.()) },
    ]
    openMenu(anchor, items, true)
  }

  const selectedFolderName = spaceFilter
    ? (spaceOptions.find(([id]) => id === spaceFilter)?.[1] || '文件夹')
    : '全部文件夹'

  const captureMenu = e => openMenu(e.currentTarget, [
    ['全屏语料捕捉', () => d.call('scan'), fmtShortcut('⌥⇧S')],
    ['选择窗口或屏幕捕捉…', () => d.call('pickScreen')],
    ['打开图片识字…', () => d.call('image'), fmtShortcut('⌘O')],
  ], true)

  return (
    <div className="gWrap">
      {!sidebarOpen && (
        <header className="nf-pane-head nf-gallery-head" aria-label="作品库顶栏">
          <button type="button" className="nf-icon-btn" title={`展开侧边栏 (${fmtShortcut('⌘\\')})`} onClick={onToggleSidebar}>
            <PanelLeft size={16} />
          </button>
          <span className="nf-gallery-head-title">{heading}</span>
        </header>
      )}
      <div className="gMain">
        <div className={'max' + (selectMode ? ' has-batch-bar' : '')}>
          <header className="gh">
            <h1>{heading}</h1>
            <em>{filteredRows.length} {isCorpus ? '条' : '项'}</em>
            <label className="find">
              <Search size={15} />
              <input
                placeholder={isCorpus ? '搜索原文、来源、备注或标签…' : '搜索标题、正文、文件夹或资料…'}
                type="search"
                value={query}
                onChange={e => setQuery(e.target.value)}
              />
            </label>
            {isCorpus
              ? <>
                  <button className="soft add" onClick={captureMenu}><IconCapture size={14} />捕捉<ChevronDown size={13} /></button>
                  <button className="soft add" onClick={() => d.newClip()}><Plus size={15} />录入</button>
                </>
              : <>
                  {openSpaceCount > 0 && (
                    <button className="soft add nf-resume-space" onClick={() => onResumeSpaceEditor?.()}>
                      <span>返回编辑中 ({openSpaceCount})</span><ArrowRight size={13} />
                    </button>
                  )}
                  <button className="soft add" onClick={handleManageFolders} title="筛选或管理作品库文件夹">
                    <Folder size={14} />{selectedFolderName}<ChevronDown size={13} />
                  </button>
                  <button className="soft add" onClick={handleImportMaterial} title={`导入资料至「${resolveTargetSpace()?.name || '默认文件夹'}」`}>
                    <Upload size={14} />导入资料
                  </button>
                </>
            }
          </header>

          <div className="gTabs gToolbar">
            <div className="gKinds">
              {isCorpus
                ? [['all', '全部'], ['noted', '有备注'], ['cited', '已被引用'], ['uncited', '未引用']].map(([k, lbl]) => (
                    <button key={k} className="tab" aria-pressed={clipFilter === k} onClick={() => setClipFilter(k)}>{lbl}</button>
                  ))
                : [['all', '全部'], ['work', '成品文章'], ['file', '参考资料']].map(([k, lbl]) => (
                    <button key={k} className="tab" aria-pressed={category === k} onClick={() => setCategory(k)}>{lbl}</button>
                  ))
              }
            </div>
            <div className="gControls">
              {isCorpus && sources.length > 1 && <Filter label="来源" value={source} options={optionsOf(sources)} set={setSource} />}
              {!!topics.length && <Filter label={isCorpus ? '标签' : '选题'} value={topic} options={optionsOf(topics)} set={setTopic} />}
              {!isCorpus && (
                <button className="sort" onClick={() => setOrder(!order)}>
                  <ArrowDownWideNarrow size={14} />{order ? '最近更新' : '按名称'}
                </button>
              )}
              <button
                type="button"
                className={'gSelectBtn' + (selectMode ? ' is-active' : '')}
                aria-pressed={selectMode}
                onClick={() => {
                  if (selectMode) exitSelectMode()
                  else setSelectMode(true)
                }}
              >
                <CheckSquare size={13} />
                {selectMode ? '完成' : '多选'}
              </button>
              <SegmentedControl
                iconOnly
                ariaLabel="切换网格或列表视图"
                value={view}
                onChange={setView}
                options={[
                  { value: 'grid', label: '卡片', ariaLabel: '卡片', icon: LayoutGrid },
                  { value: 'list', label: '列表', ariaLabel: '列表', icon: List }
                ]}
              />
            </div>
          </div>

          {isCorpus
            ? <div className={'nf-corpus-grid ' + view}>
                {filteredRows.map(q => (
                  <CorpusCard
                    key={q.id}
                    q={q}
                    refs={references.get(q.id) || []}
                    view={view}
                    hasActiveWork={openSpaceCount > 0}
                    selectMode={selectMode}
                    selected={selectedKeys.has(q.id)}
                    onToggleSelect={shift => toggleSelectKey(q.id, shift)}
                    onInspect={handleOpenInspect}
                    onEnterSelect={handleEnterSelectWith}
                  />
                ))}
              </div>
            : <div className={'collection ' + view}>
                {filteredRows.map(entry => entry._itemType === 'file'
                  ? <MaterialCard
                      key={entry.key}
                      item={entry.data}
                      view={view}
                      showSpaceBadge={showSpaceBadge}
                      onOpenMaterial={openMaterial}
                      selectMode={selectMode}
                    />
                  : <WorkCard
                      key={entry.key}
                      x={entry.data}
                      groups={groups}
                      view={view}
                      onOpenWork={onPreviewWork || onOpenWork}
                      showSpaceBadge={showSpaceBadge}
                      selectMode={selectMode}
                      selected={selectedKeys.has(entry.key)}
                      onToggleSelect={shift => toggleSelectKey(entry.key, shift)}
                    />
                )}
              </div>
          }

          {!filteredRows.length && (
            <div className="zero">
              {isCorpus ? <IconCorpus size={28} /> : <Library size={28} />}
              <h2>{hasFilters ? `没有符合条件的${heading}` : isCorpus ? '还没有语料' : '作品库还是空的'}</h2>
              {hasFilters
                ? <button className="soft" onClick={() => { setQuery(''); setTopic(''); setCategory('all'); setSpaceFilter(''); setClipFilter('all'); setSource('') }}>清空筛选</button>
                : <p>{isCorpus ? `按 ${fmtShortcut('⌥⇧S')} 捕捉屏幕金句，或在内置浏览器划选文字即可收录。` : '点击右上角「新创作」开启闭环创作任务，定稿成品会自动归入作品库；也可以「导入资料」沉淀参考文件。'}</p>
              }
            </div>
          )}
        </div>
      </div>

      {selectMode && (
        <div className="nf-batch-bar" role="toolbar" aria-label="批量操作栏">
          <span className="nf-batch-count">已选 <strong>{selectedCount}</strong> {isCorpus ? '条' : '篇'}</span>
          <span className="nf-batch-sep" aria-hidden="true" />
          <button
            type="button"
            className="nf-batch-btn"
            disabled={!selectableKeys.length}
            onClick={toggleSelectAllVisible}
          >
            {allVisibleSelected ? '取消全选' : '全选当前'}
          </button>
          <span className="nf-batch-sep" aria-hidden="true" />
          {isCorpus ? (
            <>
              <button
                type="button"
                className="nf-batch-btn"
                disabled={!selectedCount}
                onClick={() => setBatchDialog('tag')}
              >
                <Tag size={13} />打标签…
              </button>
              <button
                type="button"
                className="nf-batch-btn is-danger"
                disabled={!selectedCount}
                onClick={() => run(handleBatchDeleteCorpus)}
              >
                <Trash2 size={13} />批量删除
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                className="nf-batch-btn"
                disabled={!selectedCount}
                onClick={() => setBatchDialog('move')}
              >
                <FolderInput size={13} />移动到文件夹…
              </button>
              <button
                type="button"
                className="nf-batch-btn is-danger"
                disabled={!selectedCount}
                onClick={() => run(handleBatchDeleteWorks)}
              >
                <Trash2 size={13} />批量删除
              </button>
            </>
          )}
          <span className="nf-batch-sep" aria-hidden="true" />
          <button type="button" className="nf-batch-btn is-exit" onClick={exitSelectMode}>
            退出
          </button>
        </div>
      )}

      {inspectState && (
        <CorpusInspectDialog
          q={inspectState.q}
          refs={inspectState.refs}
          allTags={allCorpusTags}
          onClose={() => setInspectState(null)}
        />
      )}

      {batchDialog === 'tag' && isCorpus && (
        <BatchTagDialog
          selectedItems={selectedCorpusItems}
          allTags={allCorpusTags}
          onClose={() => setBatchDialog(null)}
          onConfirm={handleBatchTagConfirm}
        />
      )}

      {batchDialog === 'move' && !isCorpus && (
        <BatchMoveDialog
          selectedWorks={selectedWorks}
          folderOptions={moveFolderOptions}
          onClose={() => setBatchDialog(null)}
          onConfirm={handleBatchMoveConfirm}
        />
      )}
    </div>
  )
}
