const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  openFolder: () => ipcRenderer.invoke('open-folder'),
  search: (query) => ipcRenderer.invoke('search', { query }),
  getChunks: (filePath) => ipcRenderer.invoke('get-chunks', { path: filePath }),
  reindex: () => ipcRenderer.invoke('reindex'),
  getStats: () => ipcRenderer.invoke('get-stats'),

  onIndexStart: (cb) => ipcRenderer.on('index-start', (_, d) => cb(d)),
  onProgress: (cb) => ipcRenderer.on('index-progress', (_, d) => cb(d)),
  onDone: (cb) => ipcRenderer.on('index-done', (_, d) => cb(d)),
  onFileChanged: (cb) => ipcRenderer.on('file-changed', (_, d) => cb(d)),

  removeListener: (channel, cb) => ipcRenderer.removeListener(channel, cb),
  removeAllListeners: (channel) => ipcRenderer.removeAllListeners(channel),
});
