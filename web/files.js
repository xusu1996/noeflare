// Local file import helper (Hearth manages disk sync for all mounted workspaces).
import { fromMarkdown, plainText } from './markdown'
import { blank } from './editor'
import { fileManagerShort } from './platform'
import { toast, report } from './ui'

export function fileWorkspace({ native, call, notify, save, flush, openWork, bind, db, empty, validate }) {
  let state = { folders: [], files: {}, root: '' }
  const all = () => db().works
  const lookup = x => x && state.files?.[x.id]
  const folders = () => Array.from(new Set([...(state.folders || []), ...(db().importFolders || []), ...all().map(x => x.folder)].filter(f => typeof f === 'string' && f.length)))

  function set(value) {
    if (!value) return
    state = value
    if (value.warning) toast(value.warning)
    notify()
  }

  function mark(x) {
    if (x.fileManaged && native && x.status !== 'trash' && x.status !== 'archived') {
      x.filePending = (x.filePending || 0) + 1
    }
  }

  function menu(x) {
    if (!native || !lookup(x)) return []
    return [[`在${fileManagerShort}显示文档`, () => call('workspaceReveal', { id: x.id })]]
  }

  async function mkdir(folder) {
    try {
      (db().importFolders ??= []).push(folder)
      await save()
      notify()
      return true
    } catch (e) {
      report(e)
      return false
    }
  }

  async function importRows(rows, dir) {
    if (!rows?.length) return
    if (!await flush()) return
    const added = [], existing = [], names = new Set(db().importFolders || [])
    for (const row of rows) {
      if (row.folder) names.add(row.folder)
      if (row.empty) continue
      const old = all().find(x => x.id === row.knownID || (row.path && x.importPath === row.path))
      if (old) { existing.push(old); continue }
      const x = empty()
      x.folder = row.folder || ''; x.importPath = row.path; x.importName = row.fileName
      if (/\.txt$/i.test(row.fileName)) {
        x.doc = { type: 'doc', content: row.text.split(/\r?\n/).map(text => text ? { type: 'paragraph', content: [{ type: 'text', text }] } : { type: 'paragraph' }) }
      } else {
        x.doc = fromMarkdown(row.text)
      }
      const first = x.doc.content[0]
      if (first?.type === 'heading' && first.attrs.level === 1) {
        x.title = plainText({ type: 'doc', content: [x.doc.content.shift()] })
        if (!x.doc.content.length) x.doc = blank()
      } else {
        x.title = row.fileName.replace(/\.(md|markdown|txt)$/i, '')
      }
      validate(x.doc); bind(x); added.push(x)
    }
    db().importFolders = Array.from(names)
    all().unshift(...added)
    const target = added[0] || existing.find(x => !['trash', 'archived'].includes(x.status))
    if (target) openWork(target, dir ? 'home' : 'split')
    if (!await save()) return
    notify()
    toast(added.length ? '已导入 ' + added.length + ' 份本地副本，原文件未改动' : existing.length ? '已有本地副本，未重复导入' : '已打开文件夹')
  }

  async function pick(dir = false) {
    try {
      if (!native) { document.getElementById(dir ? 'importDir' : 'importFile').click(); return }
      if (!await flush()) return
      await importRows(await call('workspaceOpen', { directory: dir }), dir)
    } catch (e) { report(e) }
  }

  return { set, mark, menu, mkdir, pick, importRows, folders, lookup, error: () => '', get root() { return state.root } }
}
