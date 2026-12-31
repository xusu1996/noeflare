import React, { useEffect, useRef, useState } from 'react'
import { ArrowLeft, RotateCw, ExternalLink, FolderOpen, Download, Copy, FileText, Image as ImageIcon, Music, Trash2, Maximize2, Film } from 'lucide-react'
import { IconCorpus, IconNoeSpark } from './AppIcon.jsx'
import { desk as d } from './services/desk.js'
import { noe } from './hearth.js'
import { dialog, run, toast } from './ui.js'
import { fileManagerName } from './platform.js'
import { registerActiveArtifactReader } from './workbench/store.js'
import { openImageLightbox, openMediaLightbox } from './ImageLightbox.jsx'

const TEXT_EXT_RE = /\.(md|markdown|txt|json|csv|tsv|xml|ya?ml|toml|ini|conf|log|srt|vtt|css|scss|less|js|mjs|cjs|ts|tsx|jsx|py|rb|go|rs|java|kt|swift|c|cpp|h|hpp|sh|zsh|bash|sql|env|gitignore)$/i

export function classifyArtifact(filePath) {
  const p = String(filePath || '').toLowerCase()
  if (/\.svg$/.test(p)) return 'svg'
  if (/\.(png|jpe?g|webp|gif|bmp|ico)$/.test(p)) return 'image'
  if (/\.(wav|mp3|m4a|ogg|flac|aac)$/.test(p)) return 'audio'
  if (/\.(mp4|webm|mov|m4v)$/.test(p)) return 'video'
  if (/\.html?$/.test(p)) return 'html'
  if (/\.pdf$/.test(p)) return 'pdf'
  if (TEXT_EXT_RE.test(p)) return 'text'
  return 'binary'
}

function looksBinary(txt) {
  if (!txt) return false
  const sample = txt.slice(0, 4096)
  if (sample.includes('\u0000')) return true
  let ctrl = 0
  for (let i = 0; i < sample.length; i++) {
    const code = sample.charCodeAt(i)
    if (code < 9 || (code > 13 && code < 32)) ctrl++
  }
  return ctrl / sample.length > 0.05
}

export function buildLocalPreviewUrl(localPath) {
  const raw = String(localPath || '').trim()
  if (!raw) return ''
  const slashPath = raw.replace(/\\/g, '/')
  const pathPart = slashPath.startsWith('/') ? slashPath : '/' + slashPath
  const encodedPath = pathPart.split('/').map(seg => encodeURIComponent(seg)).join('/').replace(/^%2F/i, '/')
  return 'nf-local://file' + encodedPath
}

function SingleArtifactTab({ tab, isActive, onBack }) {
  const imgRef = useRef(null)
  const [rev, setRev] = useState(tab.rev || 1)
  const [bg, setBg] = useState('checker')
  const [natSize, setNatSize] = useState(null)
  const [textContent, setTextContent] = useState('')
  const [textState, setTextState] = useState('idle') // 'idle' | 'loading' | 'ok' | 'binary' | 'err'

  const kind = classifyArtifact(tab.localPath)
  const baseUrl = tab.url || buildLocalPreviewUrl(tab.localPath)
  const mediaUrl = baseUrl ? `${baseUrl}${baseUrl.includes('?') ? '&' : '?'}v=${rev}` : ''
  const fileName = tab.title || String(tab.localPath || '').split(/[\\/]/).pop() || '预览文件'
  const baseName = fileName.replace(/\.[^.]+$/, '') || 'artifact'

  useEffect(() => {
    if (tab.rev && tab.rev !== rev) setRev(tab.rev)
  }, [tab.rev])

  useEffect(() => {
    if (kind !== 'text' || !mediaUrl) return
    let cancelled = false
    setTextState('loading')
    fetch(mediaUrl)
      .then(r => {
        if (!r.ok) throw new Error(`加载失败（HTTP ${r.status}）`)
        return r.text()
      })
      .then(txt => {
        if (!cancelled) {
          if (looksBinary(txt)) {
            setTextContent('')
            setTextState('binary')
          } else {
            setTextContent(txt)
            setTextState('ok')
          }
        }
      })
      .catch(e => {
        if (!cancelled) {
          setTextContent(String(e?.message || e))
          setTextState('err')
        }
      })
    return () => { cancelled = true }
  }, [kind, mediaUrl])

  const downloadBlob = (blob, filename) => {
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = filename
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 1200)
  }

  async function handleDownloadSvg() {
    try {
      const resp = await fetch(mediaUrl)
      if (!resp.ok) throw new Error('读取 SVG 失败')
      const blob = await resp.blob()
      downloadBlob(blob, fileName.endsWith('.svg') ? fileName : `${fileName}.svg`)
    } catch (e) {
      toast(e?.message || '下载 SVG 失败')
    }
  }

  function handleExportPng() {
    const img = imgRef.current
    if (!img || !img.complete) {
      toast('图片尚未加载完成')
      return
    }
    const w = Math.max(img.naturalWidth || 512, 128)
    const h = Math.max(img.naturalHeight || 512, 128)
    const scale = 2
    const canvas = document.createElement('canvas')
    canvas.width = w * scale
    canvas.height = h * scale
    const ctx = canvas.getContext('2d')
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
    canvas.toBlob(blob => {
      if (!blob) { toast('导出 PNG 失败'); return }
      downloadBlob(blob, `${baseName}.png`)
      toast(`已导出 ${w * scale}×${h * scale} PNG`)
    }, 'image/png')
  }

  function handleCopyText() {
    navigator.clipboard.writeText(textContent).then(
      () => toast('已复制文件内容'),
      () => toast('复制失败')
    )
  }

  function handleInsertMedia() {
    window.dispatchEvent(new CustomEvent('editor-insert-image', {
      detail: { fileUrl: mediaUrl, name: baseName, mediaKind: kind === 'video' ? 'video' : 'image' }
    }))
  }

  function handleOpenLightbox() {
    if (!mediaUrl) return
    if (kind === 'svg' || kind === 'image') {
      openImageLightbox([{ url: mediaUrl, name: fileName, source: tab.localPath }], 0)
    } else if (kind === 'video') {
      openMediaLightbox([{ kind: 'video', url: mediaUrl, name: fileName, localPath: tab.localPath }], 0)
    }
  }

  async function handleSaveCorpus() {
    if (!textContent) return
    const ok = await d.add(textContent.slice(0, 2000), '', { source: fileName, sourceType: 'file' })
    toast(ok ? '已存入记忆流' : '记忆流中已有相似内容')
  }

  function handleAskNoe() {
    window.dispatchEvent(new CustomEvent('compose-request', {
      detail: { text: `请帮我分析工作区里的文件：${tab.localPath}\n`, seed: true }
    }))
    toast('已将文件路径填入对话框')
  }

  function handleTrash() {
    if (!tab.localPath) return
    run(async () => {
      if (!await dialog('删除文件？', `确定删除「${fileName}」吗？文件将移入系统废纸篓。`, '删除')) return
      await d.call('trashLocalFile', { absPath: tab.localPath })
      window.dispatchEvent(new CustomEvent('artifact-deleted', { detail: { localPath: tab.localPath } }))
      window.dispatchEvent(new CustomEvent('nf-space-files-changed', { detail: { paths: [fileName] } }))
      await noe.refresh?.()
      toast('已移入系统废纸篓')
    })
  }

  function openExternal(reveal) {
    if (!tab.localPath) return
    window.noeflareElectron?.invoke('openLocalPath', { path: tab.localPath, reveal: !!reveal }).catch(e => {
      toast(e?.message || '无法打开本地文件')
    })
  }

  const lines = kind === 'text' && textState === 'ok' ? textContent.replace(/\r\n/g, '\n').split('\n') : []

  return (
    <div className="nf-art-instance" style={{ display: isActive ? 'flex' : 'none' }}>
      <div className="nf-art-bar">
        {onBack && (
          <button type="button" className="nf-art-btn" onClick={onBack} title="返回">
            <ArrowLeft size={12} /><span>返回</span>
          </button>
        )}
        <span className="nf-art-path" title={tab.localPath}>
          {kind === 'svg' || kind === 'image' ? <ImageIcon size={13} /> : kind === 'video' ? <Film size={13} /> : kind === 'audio' ? <Music size={13} /> : <FileText size={13} />}
          <span>{tab.localPath}</span>
        </span>

        {(kind === 'svg' || kind === 'image') && (
          <>
            <div className="nf-art-seg" role="group" aria-label="预览背景">
              {[['checker', '棋盘'], ['paper', '纸白'], ['dark', '深色']].map(([k, label]) => (
                <button
                  key={k}
                  type="button"
                  className={bg === k ? 'active' : ''}
                  onClick={() => setBg(k)}
                >{label}</button>
              ))}
            </div>
            <button type="button" className="nf-art-btn" onClick={handleInsertMedia} title="将图片插入当前文章">
              <span>插入文章</span>
            </button>
            <button type="button" className="nf-icon-btn" onClick={handleOpenLightbox} title="全屏灯箱放大查看">
              <Maximize2 size={13.5} />
            </button>
          </>
        )}

        {kind === 'video' && (
          <>
            <button type="button" className="nf-art-btn" onClick={handleInsertMedia} title="将视频插入当前文章">
              <span>插入文章</span>
            </button>
            <button type="button" className="nf-icon-btn" onClick={handleOpenLightbox} title="全屏灯箱播放">
              <Maximize2 size={13.5} />
            </button>
          </>
        )}

        {kind === 'svg' && (
          <>
            <button type="button" className="nf-art-btn" onClick={handleDownloadSvg}>
              <Download size={12} /><span>下载 SVG</span>
            </button>
            <button type="button" className="nf-art-btn primary" onClick={handleExportPng}>
              <span>导出 PNG (2x)</span>
            </button>
          </>
        )}

        {kind === 'text' && textState === 'ok' && (
          <>
            <button type="button" className="nf-art-btn" onClick={handleSaveCorpus} title="将前 2000 字存入记忆流">
              <IconCorpus size={12} /><span>存记忆</span>
            </button>
            <button type="button" className="nf-art-btn" onClick={handleCopyText}>
              <Copy size={12} /><span>复制</span>
            </button>
          </>
        )}

        <button type="button" className="nf-art-btn" onClick={handleAskNoe} title="将此文件送给 Noe 分析">
          <IconNoeSpark size={12} /><span>问 Susie</span>
        </button>

        <button type="button" className="nf-icon-btn" title="刷新预览" onClick={() => setRev(Date.now())}>
          <RotateCw size={14} />
        </button>
        <button type="button" className="nf-icon-btn" title="用系统默认应用打开" onClick={() => openExternal(false)}>
          <ExternalLink size={14} />
        </button>
        <button type="button" className="nf-icon-btn" title={`在 ${fileManagerName} 中显示`} onClick={() => openExternal(true)}>
          <FolderOpen size={14} />
        </button>
        <button type="button" className="nf-icon-btn nf-art-del" title="移入系统废纸篓" onClick={handleTrash}>
          <Trash2 size={14} />
        </button>
      </div>

      <div className={'nf-art-body' + (kind === 'svg' || kind === 'image' ? ` is-${bg}` : '')}>
        {(kind === 'svg' || kind === 'image') && (
          <div className="nf-art-stage">
            <img
              ref={imgRef}
              src={mediaUrl}
              alt={fileName}
              className="nf-art-img"
              title="点击放大全屏预览"
              onClick={handleOpenLightbox}
              onLoad={e => {
                const el = e.currentTarget
                setNatSize({ w: el.naturalWidth || 0, h: el.naturalHeight || 0 })
              }}
            />
          </div>
        )}

        {kind === 'audio' && (
          <div className="nf-art-stage">
            <div className="nf-art-audio-card">
              <Music size={34} />
              <strong>{fileName}</strong>
              <audio controls src={mediaUrl} className="nf-art-audio" />
            </div>
          </div>
        )}

        {kind === 'video' && (
          <div className="nf-art-stage is-dark">
            <video controls playsInline src={mediaUrl} className="nf-art-video" />
          </div>
        )}

        {kind === 'html' && (
          <iframe
            sandbox="allow-scripts allow-downloads"
            src={mediaUrl}
            title={fileName}
            className="nf-art-iframe"
          />
        )}

        {kind === 'pdf' && (
          <iframe src={mediaUrl} title={fileName} className="nf-art-iframe" />
        )}

        {kind === 'text' && (
          <div className="nf-art-code-wrap">
            {textState === 'loading' && <div className="nf-art-empty">读取文件中…</div>}
            {textState === 'err' && <div className="nf-art-empty err">{textContent}</div>}
            {textState === 'binary' && (
              <div className="nf-art-stage">
                <div className="nf-art-audio-card">
                  <FileText size={32} />
                  <strong>{fileName}</strong>
                  <p style={{ margin: 0, fontSize: 12.5, color: 'var(--muted)' }}>此文件为二进制格式，暂不支持内置预览</p>
                  <div style={{ display: 'flex', gap: 8, marginTop: 6 }}>
                    <button type="button" className="nf-art-btn primary" onClick={() => openExternal(false)}>
                      <ExternalLink size={12} /><span>用系统默认应用打开</span>
                    </button>
                    <button type="button" className="nf-art-btn" onClick={() => openExternal(true)}>
                      <FolderOpen size={12} /><span>在 {fileManagerName} 中显示</span>
                    </button>
                  </div>
                </div>
              </div>
            )}
            {textState === 'ok' && (
              <pre className="nf-art-code">
                {lines.map((line, idx) => (
                  <div key={idx} className="nf-art-line">
                    <span className="nf-art-ln">{idx + 1}</span>
                    <span className="nf-art-tx">{line || ' '}</span>
                  </div>
                ))}
              </pre>
            )}
          </div>
        )}

        {kind === 'binary' && (
          <div className="nf-art-stage">
            <div className="nf-art-audio-card">
              <FileText size={34} />
              <strong>{fileName}</strong>
              <p style={{ margin: 0, fontSize: 12.5, color: 'var(--muted)' }}>暂不支持内置预览此格式，可用系统默认应用打开</p>
              <div style={{ display: 'flex', gap: 8, marginTop: 6 }}>
                <button type="button" className="nf-art-btn primary" onClick={() => openExternal(false)}>
                  <ExternalLink size={12} /><span>用系统默认应用打开</span>
                </button>
                <button type="button" className="nf-art-btn" onClick={() => openExternal(true)}>
                  <FolderOpen size={12} /><span>在 {fileManagerName} 中显示</span>
                </button>
              </div>
            </div>
          </div>
        )}
      </div>

      {(kind === 'svg' || kind === 'image') && (
        <div className="nf-art-foot">
          {kind === 'svg' ? 'SVG 矢量预览 · 主窗口同进程零闪烁渲染' : '本地图片预览 · 主窗口同进程零闪烁渲染'}
          {natSize?.w && natSize?.h ? ` · ${natSize.w} × ${natSize.h} px` : ''}
        </div>
      )}
    </div>
  )
}

export function ArtifactPane({ tabs, activeTabId, onBack }) {
  useEffect(() => {
    registerActiveArtifactReader(() => {
      const active = tabs.find(t => t.key === activeTabId)
      if (!active) return null
      return { url: active.localPath, path: active.localPath, title: active.title, kind: 'artifact' }
    })
    return () => registerActiveArtifactReader(null)
  }, [tabs, activeTabId])

  if (!tabs.length) return null

  return (
    <div className="nf-art-shell">
      {tabs.map(tab => (
        <SingleArtifactTab
          key={tab.key}
          tab={tab}
          isActive={tab.key === activeTabId}
          onBack={onBack}
        />
      ))}
    </div>
  )
}
