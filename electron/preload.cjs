const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('aidown', {
  meta: () => ipcRenderer.invoke('app:meta'),
  getSettings: () => ipcRenderer.invoke('settings:get'),
  saveSettings: (patch) => ipcRenderer.invoke('settings:save', patch),
  testSettings: (patch) => ipcRenderer.invoke('settings:test', patch),
  pickFile: () => ipcRenderer.invoke('dialog:pickFile'),
  inspectFile: (filePath) => ipcRenderer.invoke('file:inspect', filePath),
  pathForFile: (file) => {
    try { return webUtils.getPathForFile(file); } catch { return ''; }
  },
  startRun: (payload) => ipcRenderer.invoke('run:start', payload),
  cancelRun: () => ipcRenderer.invoke('run:cancel'),
  onRunEvent: (cb) => {
    const handler = (_event, data) => cb(data);
    ipcRenderer.on('run:event', handler);
    return () => ipcRenderer.removeListener('run:event', handler);
  },
  listHistory: () => ipcRenderer.invoke('history:list'),
  getHistory: (id) => ipcRenderer.invoke('history:get', id),
  deleteHistory: (id) => ipcRenderer.invoke('history:delete', id),
  openRunFolder: (id) => ipcRenderer.invoke('history:openFolder', id),
  showBundle: (id) => ipcRenderer.invoke('history:showBundle', id),
  saveBundle: (id) => ipcRenderer.invoke('history:saveBundle', id),
  exportAs: (runId, format) => ipcRenderer.invoke('export:saveAs', { runId, format }),
  openPath: (target) => ipcRenderer.invoke('shell:openPath', target),
  showItem: (target) => ipcRenderer.invoke('shell:showItem', target),
  openExternal: (url) => ipcRenderer.invoke('shell:openExternal', url),
  minimize: () => ipcRenderer.invoke('window:minimize'),
  toggleMaximize: () => ipcRenderer.invoke('window:toggleMaximize'),
  close: () => ipcRenderer.invoke('window:close'),
  isMaximized: () => ipcRenderer.invoke('window:isMaximized'),
  onWindowState: (cb) => {
    const handler = (_event, data) => cb(data);
    ipcRenderer.on('window:state', handler);
    return () => ipcRenderer.removeListener('window:state', handler);
  }
});
