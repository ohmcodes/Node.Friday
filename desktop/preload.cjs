// Minimal, explicit bridge (contextIsolation on). The web app feature-detects window.fridayDesktop.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('fridayDesktop', {
  notify: (title, body, url) => ipcRenderer.send('friday:notify', { title, body, url }),
  info: () => ipcRenderer.invoke('friday:info'),
});
