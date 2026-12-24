const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('noeflareCapture', {
  onInit: (cb) => ipcRenderer.on('win-capture:init', (_e, payload) => cb(payload)),
  onOcrResult: (cb) => ipcRenderer.on('win-capture:ocr-result', (_e, payload) => cb(payload)),
  ocrRegion: (dataUrl) => ipcRenderer.invoke('win-capture:ocr-region', { dataUrl }),
  pickSource: (sourceId) => ipcRenderer.invoke('win-capture:pick-source', sourceId),
  clip: (clip) => ipcRenderer.invoke('win-capture:clip', clip),
  undo: (id) => ipcRenderer.invoke('win-capture:undo', id),
  copy: (text) => ipcRenderer.invoke('win-capture:copy', text),
  done: (message) => ipcRenderer.invoke('win-capture:done', message),
  error: (message) => ipcRenderer.invoke('win-capture:error', message)
})
