import React, { useCallback, useEffect, useState } from 'react'
import {
  Folder, FileText, RefreshCw, ExternalLink, Maximize2, Minimize2, X, FolderOpen
} from 'lucide-react'
import { noe } from '../hearth.js'
import { desk as d } from '../services/desk.js'
import { run, toast } from '../ui.js'

export interface SessionFilesPaneProps {
  spaceId: string
  sessionId: string
  embedded?: boolean
  expanded?: boolean
  onToggleExpand?: () => void
  onClose?: () => void
}

function fmtSize(bytes?: number): string {
  const n = Number(bytes || 0)
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`
  return `${(n / (1024 * 1024)).toFixed(2)} MB`
}

export function SessionFilesPane({
  spaceId,
  sessionId,
  embedded = false,
  expanded = false,
  onToggleExpand,
  onClose,
}: SessionFilesPaneProps) {
  const [data, setData] = useState<any>(null)
  const [loading, setLoading] = useState(false)

  const loadFiles = useCallback(async () => {
    if (!noe.connected || !spaceId || !sessionId) {
      setData({ mode: 'sandbox', rootDir: '', exists: false, files: [] })
      return
    }
    setLoading(true)
    try {
      const res = await noe.request('sandbox.listFiles', { spaceId, sessionId })
      setData(res || { mode: 'sandbox', rootDir: '', exists: false, files: [] })
    } catch {
      setData({ mode: 'sandbox', rootDir: '', exists: false, files: [] })
    } finally {
      setLoading(false)
    }
  }, [spaceId, sessionId])

  useEffect(() => {
    loadFiles()
  }, [loadFiles])

  const isMounted = data?.mode === 'mounted'
  const rootName = isMounted
    ? (String(data?.rootDir || '').split(/[\\/]/).filter(Boolean).pop() || '已挂载目录')
    : '临时空间'
  const files: any[] = Array.isArray(data?.files) ? data.files : []

  const revealInOs = (absPath: string) => {
    if (!absPath) return
    d.call('revealPath', { path: absPath }).catch(() => toast('无法在系统文件管理器中打开'))
  }

  const pickLocalFolder = () => {
    if (!spaceId || !sessionId) return toast('请先开始对话后再绑定目录')
    run(async () => {
      const picked = await d.call('hearthPick')
      if (!picked?.path) return
      const name = picked.name || String(picked.path).split(/[\\/]/).filter(Boolean).pop() || picked.path
      await noe.addWorkspace(picked.path, name)
      await noe.setSessionWorkspace(spaceId, sessionId, { workspaceMode: 'mounted', mountedPath: picked.path })
      toast(`已挂载工作区：${name}`)
      await loadFiles()
    })
  }

  return (
    <div className="nf-files-pane">
      {!embedded && (
      <header className="nf-inbox-head">
        <div className="nf-files-head-title">
          <h3>文件</h3>
          <span className={'nf-files-mode-pill' + (isMounted ? ' is-mounted' : '')} title={data?.rootDir || ''}>
            <Folder size={11.5} />
            <span>{rootName}</span>
          </span>
        </div>
        <div className="nf-inbox-head-acts">
          <button type="button" className="nf-icon-btn" title="刷新文件列表" onClick={loadFiles}>
            <RefreshCw size={13.5} className={loading ? 'nf-spin' : ''} />
          </button>
          {data?.exists && data?.rootDir && (
            <button
              type="button"
              className="nf-icon-btn"
              title="在访达 / 文件管理器中打开"
              onClick={() => revealInOs(data.rootDir)}
            >
              <ExternalLink size={14} />
            </button>
          )}
          {onToggleExpand && (
            <button type="button" className="nf-icon-btn" title={expanded ? '恢复默认宽度' : '加宽显示'} onClick={onToggleExpand}>
              {expanded ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
            </button>
          )}
          {onClose && (
            <button type="button" className="nf-icon-btn" title="收起文件面板" onClick={onClose}>
              <X size={15} />
            </button>
          )}
        </div>
      </header>
      )}

      <div className="nf-files-subbar">
        <span className={'nf-files-mode-pill' + (isMounted ? ' is-mounted' : '')} title={data?.rootDir || '独立临时空间 · 删除对话时自动清理'}>
          <Folder size={11.5} />
          <span>{rootName}</span>
        </span>
        <div style={{ display: 'flex', alignItems: 'center', gap: 4, flex: 'none' }}>
          <button type="button" className="nf-icon-btn" style={{ width: 24, height: 24 }} title="刷新文件列表" onClick={loadFiles}>
            <RefreshCw size={12.5} className={loading ? 'nf-spin' : ''} />
          </button>
          {data?.exists && data?.rootDir && (
            <button
              type="button"
              className="nf-icon-btn"
              style={{ width: 24, height: 24 }}
              title="在访达 / 文件管理器中打开"
              onClick={() => revealInOs(data.rootDir)}
            >
              <ExternalLink size={12.5} />
            </button>
          )}
          <button type="button" className="nf-files-bind-btn" onClick={pickLocalFolder}>
            <FolderOpen size={12} />
            <span>{isMounted ? '切换目录' : '挂载本机文件夹'}</span>
          </button>
        </div>
      </div>

      <div className="nf-files-scroll">
        {!sessionId ? (
          <div className="nf-inbox-empty">
            <Folder size={28} strokeWidth={1.4} />
            <span>请先选择一个对话</span>
          </div>
        ) : files.length === 0 ? (
          <div className="nf-inbox-empty">
            <Folder size={28} strokeWidth={1.4} />
            <span>{isMounted ? '该目录下暂无可见文件' : '当前会话临时空间为空'}</span>
            <p className="nf-files-empty-hint">
              {isMounted
                ? '伙伴在这个工作目录中创建或修改的文件会实时显示在这里。'
                : '伙伴执行脚本、生成图表或导出中间资料时会自动存放在这里，不污染你的本机文件夹。'}
            </p>
          </div>
        ) : (
          <div className="nf-files-list">
            {files.map(f => {
              const depth = Math.max(0, (String(f.rel || '').split('/').length - 1))
              return (
                <button
                  key={f.rel}
                  type="button"
                  className={'nf-file-row' + (f.isDir ? ' is-dir' : '')}
                  style={{ paddingLeft: 12 + depth * 14 }}
                  title={`${f.absPath}\n点击在文件管理器中定位`}
                  onClick={() => revealInOs(f.absPath)}
                >
                  {f.isDir
                    ? <Folder size={14} className="nf-file-ico is-dir" />
                    : <FileText size={14} className="nf-file-ico" />
                  }
                  <span className="nf-file-name">{f.name}</span>
                  {!f.isDir && <span className="nf-file-size">{fmtSize(f.size)}</span>}
                </button>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}
