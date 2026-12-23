const { contextBridge, ipcRenderer } = require('electron')
const path = require('node:path')
const { pathToFileURL } = require('node:url')

const browserPreloadUrl = pathToFileURL(path.join(__dirname, 'browser-preload.cjs')).href

// 1) Expose clean Electron API
contextBridge.exposeInMainWorld('noeflareElectron', {
  platform: process.platform,
  browserPreloadUrl,
  invoke: (op, data = {}) => ipcRenderer.invoke('shiju:op', { ...data, op }),
  hearthSend: (message) => ipcRenderer.invoke('shiju:op', { op: 'hearth', message }),
  onHearthMessage: (cb) => {
    const fn = (_e, msg) => cb(msg)
    ipcRenderer.on('hearth:message', fn)
    return () => ipcRenderer.removeListener('hearth:message', fn)
  },
  onClipsUpdated: (cb) => {
    const fn = (_e, clips) => cb(clips)
    ipcRenderer.on('clips:updated', fn)
    return () => ipcRenderer.removeListener('clips:updated', fn)
  },
  onAppEvent: (cb) => {
    const fn = (_e, payload) => cb(payload)
    ipcRenderer.on('app:event', fn)
    return () => ipcRenderer.removeListener('app:event', fn)
  },
  windowControl: (action) => ipcRenderer.invoke('window:control', action)
})

// 2) Full backward-compatible `window.webkit.messageHandlers.shiju` bridge so
//    Hearth web client and existing NoefLare editor/library modules work seamlessly!
contextBridge.exposeInMainWorld('webkit', {
  messageHandlers: {
    shiju: {
      postMessage: (payload) => ipcRenderer.invoke('shiju:op', payload)
    }
  }
})
