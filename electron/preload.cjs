const { contextBridge, ipcRenderer } = require('electron')
const path = require('node:path')
const { pathToFileURL } = require('node:url')

const browserPreloadUrl = pathToFileURL(path.join(__dirname, 'browser-preload.cjs')).href

// 1) Expose clean Electron API
contextBridge.exposeInMainWorld('noeflareElectron', {
  platform: process.platform,
  browserPreloadUrl,
  invoke: (op, data = {}) => ipcRenderer.invoke('noeflare:op', { ...data, op }),
  hearthSend: (message) => ipcRenderer.invoke('noeflare:op', { op: 'hearth', message }),
  onHearthMessage: (cb) => {
    const fn = (_e, msg) => cb(msg)
    ipcRenderer.on('hearth:message', fn)
    return () => ipcRenderer.removeListener('hearth:message', fn)
  },
  onCorpusUpdated: (cb) => {
    const fn = (_e, items) => cb(items)
    ipcRenderer.on('corpus:updated', fn)
    return () => ipcRenderer.removeListener('corpus:updated', fn)
  },
  onClipsUpdated: (cb) => {
    const fn = (_e, items) => cb(items)
    ipcRenderer.on('corpus:updated', fn)
    return () => ipcRenderer.removeListener('corpus:updated', fn)
  },
  onAppEvent: (cb) => {
    const fn = (_e, payload) => cb(payload)
    ipcRenderer.on('app:event', fn)
    return () => ipcRenderer.removeListener('app:event', fn)
  },
  windowControl: (action) => ipcRenderer.invoke('window:control', action)
})

// 2) Unified NoefLare bridge
const postOp = (payload) => ipcRenderer.invoke('noeflare:op', payload)
contextBridge.exposeInMainWorld('webkit', {
  messageHandlers: {
    noeflare: { postMessage: postOp }
  }
})
