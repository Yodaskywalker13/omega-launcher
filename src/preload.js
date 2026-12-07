const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('omega', {
  getLibrary: () => ipcRenderer.invoke('omega:getLibrary'),
  listVersions: () => ipcRenderer.invoke('omega:listVersions'),
  installJava: (id, options) => ipcRenderer.invoke('omega:installJava', id, options),
  importApk: () => ipcRenderer.invoke('omega:importApk'),
  genericApk: () => ipcRenderer.invoke('omega:genericApk'),
  launch: (item) => ipcRenderer.invoke('omega:launch', item),
  openPath: (p) => ipcRenderer.invoke('omega:openPath', p),
  openExternal: (url) => ipcRenderer.invoke('omega:openExternal', url),
  instanceDetails: (id) => ipcRenderer.invoke('omega:instanceDetails', id),
  adoptInstance: (id) => ipcRenderer.invoke('omega:adoptInstance', id),
  uploadBedrock: (instanceId, kind) => ipcRenderer.invoke('omega:uploadBedrock', instanceId, kind),
  copy: (text) => ipcRenderer.invoke('omega:copy', text),
  onProgress: (cb) => ipcRenderer.on('omega:progress', (_event, progress) => cb(progress)),
  // conta Microsoft
  authStatus: () => ipcRenderer.invoke('omega:authStatus'),
  authLogin: () => ipcRenderer.invoke('omega:authLogin'),
  authLogout: () => ipcRenderer.invoke('omega:authLogout'),
  onAuth: (cb) => ipcRenderer.on('omega:auth', (_event, payload) => cb(payload)),
  // perfil e conta Google
  getProfile: () => ipcRenderer.invoke('omega:getProfile'),
  accountConfig: () => ipcRenderer.invoke('omega:accountConfig'),
  saveAccountConfig: (cfg) => ipcRenderer.invoke('omega:saveAccountConfig', cfg),
  importPrismAccount: () => ipcRenderer.invoke('omega:importPrismAccount'),
  googleStatus: () => ipcRenderer.invoke('omega:googleStatus'),
  googleLogin: () => ipcRenderer.invoke('omega:googleLogin'),
  googleLogout: () => ipcRenderer.invoke('omega:googleLogout'),
  onGoogle: (cb) => ipcRenderer.on('omega:google', (_event, payload) => cb(payload)),
  // integrações externas
  openPrism: () => ipcRenderer.invoke('omega:openPrism'),
  openMcpelauncher: () => ipcRenderer.invoke('omega:openMcpelauncher'),
  // logs
  getLogs: (limit) => ipcRenderer.invoke('omega:getLogs', limit),
  clearLogs: () => ipcRenderer.invoke('omega:clearLogs'),
  openLogs: () => ipcRenderer.invoke('omega:openLogs'),
  logClient: (level, msg) => ipcRenderer.invoke('omega:logClient', level, msg),
  onLog: (cb) => ipcRenderer.on('omega:log', (_event, entry) => cb(entry)),
  // mods
  searchMods: (opts) => ipcRenderer.invoke('omega:searchMods', opts),
  installMod: (instanceId, projectId) => ipcRenderer.invoke('omega:installMod', instanceId, projectId),
  installModpack: (instanceId, projectId) => ipcRenderer.invoke('omega:installModpack', instanceId, projectId),
  listMods: (instanceId) => ipcRenderer.invoke('omega:listMods', instanceId),
});
