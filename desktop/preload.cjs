// Minimal, explicit bridge (contextIsolation on). The web app feature-detects window.fridayDesktop.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('fridayDesktop', {
  notify: (title, body, url) => ipcRenderer.send('friday:notify', { title, body, url }),
  info: () => ipcRenderer.invoke('friday:info'),
  // Only the built-in server chooser may use these; the main process checks who is asking.
  getServer: () => ipcRenderer.invoke('friday:get-server'),
  setServer: (url) => ipcRenderer.invoke('friday:set-server', url),
});
