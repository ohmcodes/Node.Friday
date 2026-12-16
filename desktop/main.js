// Friyay desktop shell: runs the same Node server in-process and shows it in a native window.
import { app, BrowserWindow, Menu, Tray, Notification, ipcMain, shell, clipboard, nativeImage, dialog } from 'electron';
import net from 'node:net';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const SMOKE = process.argv.includes('--smoke-test');
let win = null, tray = null, serverUrl = '', quitting = false;

// The app was called "Friday": keep using that data folder where it exists, so nothing is lost by the rename.
const before = ['Friday', 'friday'].map((n) => path.join(app.getPath('appData'), n)).find((d) => ['friday.db', 'connection.json'].some((f) => fs.existsSync(path.join(d, f))));
if (before) app.setPath('userData', before);

if (!SMOKE && !app.requestSingleInstanceLock()) { app.quit(); }

function freePort(preferred) {
  return new Promise((resolve) => {
    const s = net.createServer();
    s.once('error', () => { const t = net.createServer(); t.listen(0, '127.0.0.1', () => { const p = t.address().port; t.close(() => resolve(p)); }); });
    s.listen(preferred, '127.0.0.1', () => s.close(() => resolve(preferred)));
  });
}

const connectionFile = () => path.join(app.getPath('userData'), 'connection.json');
const savedServer = () => { try { return cleanServer(JSON.parse(fs.readFileSync(connectionFile(), 'utf8')).server); } catch { return ''; } };
/** https anywhere; plain http only on this computer or a private network. Returns the origin, or ''. */
function cleanServer(input) {
  try {
    const u = new URL(/:\/\//.test(input) ? input : `https://${input}`);
    const local = /^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(u.hostname);
    return u.protocol === 'https:' || (u.protocol === 'http:' && local) ? u.origin : '';
  } catch { return ''; }
}
const sameOrigin = (url) => { try { return new URL(url).origin === new URL(serverUrl).origin; } catch { return false; } };

function chooseServer() {
  const w = new BrowserWindow({ width: 460, height: 340, parent: win || undefined, autoHideMenuBar: true, backgroundColor: '#0f1117', webPreferences: { preload: path.join(here, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true } });
  w.loadFile(path.join(here, 'connect.html'));
}
const fromChooser = (e) => e.senderFrame?.url.startsWith('file:') && e.senderFrame.url.endsWith('/connect.html');
ipcMain.handle('friday:get-server', (e) => (fromChooser(e) ? savedServer() : ''));
ipcMain.handle('friday:set-server', (e, input) => {
  if (!fromChooser(e)) return 'Not allowed';
  const server = input ? cleanServer(String(input)) : '';
  if (input && !server) return 'Use an https address (http only on your own network).';
  fs.writeFileSync(connectionFile(), JSON.stringify({ server }));
  quitting = true; app.relaunch(); app.exit(0);
  return '';
});

async function startServer() {
  const remote = SMOKE ? '' : savedServer();
  if (remote) { serverUrl = remote; return; } // a hosted Friyay: nothing to run here
  const data = app.getPath('userData');
  fs.mkdirSync(data, { recursive: true });
  const port = await freePort(Number(process.env.FRIDAY_PORT || 3939));
  // The server reads configuration from env at import time, so set it first.
  process.env.PORT = String(port);
  process.env.BASE_URL = `http://127.0.0.1:${port}`;
  process.env.DB_PATH = process.env.DB_PATH || path.join(data, 'friday.db');
  process.env.UPLOAD_DIR = process.env.UPLOAD_DIR || path.join(data, 'uploads');
  process.env.OUTBOX_DIR = process.env.OUTBOX_DIR || path.join(data, 'outbox');
  if (!process.env.APP_SECRET) {
    // Stable per-install secret so sessions survive restarts.
    const f = path.join(data, 'secret.key');
    if (!fs.existsSync(f)) fs.writeFileSync(f, (await import('node:crypto')).randomBytes(32).toString('hex'), { mode: 0o600 });
    process.env.APP_SECRET = fs.readFileSync(f, 'utf8').trim();
  }
  const envFile = path.join(data, '.env'); // optional: SMTP / Twilio settings for the desktop install
  if (fs.existsSync(envFile)) for (const line of fs.readFileSync(envFile, 'utf8').split(/\r?\n/)) { const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/i); if (m && !(m[1] in process.env)) process.env[m[1]] = m[2]; }
  const root = path.resolve(here, '..');
  const { start } = await import(new URL(`file:///${path.join(root, 'server', 'app.js').replace(/\\/g, '/')}`).href);
  await start();
  serverUrl = process.env.BASE_URL;
}

function createWindow() {
  win = new BrowserWindow({
    width: 1360, height: 860, minWidth: 900, minHeight: 600, backgroundColor: '#0f1117', title: 'Friyay!', show: false, icon: path.join(here, 'icon.png'),
    webPreferences: { preload: path.join(here, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  win.once('ready-to-show', () => win.show());
  win.loadURL(serverUrl);
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:/.test(url) && !sameOrigin(url)) shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e, url) => { if (!sameOrigin(url)) { e.preventDefault(); if (/^https?:/.test(url)) shell.openExternal(url); } });
  win.on('close', (e) => { if (!quitting && tray) { e.preventDefault(); win.hide(); } });
}

function claudeConfigSnippet() {
  const mcp = app.isPackaged ? path.join(process.resourcesPath, 'mcp', 'index.js') : path.join(here, '..', 'mcp', 'index.js');
  return JSON.stringify({ mcpServers: { friday: { command: process.execPath, args: [mcp], env: { ELECTRON_RUN_AS_NODE: '1', FRIDAY_URL: serverUrl, FRIDAY_TOKEN: 'PASTE_TOKEN_FROM_FRIDAY_SETTINGS' } } } }, null, 2);
}

function buildTray() {
  const icon = nativeImage.createFromPath(path.join(here, 'icon.png')).resize({ width: 16, height: 16 });
  tray = new Tray(icon); tray.setToolTip('Friyay');
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Open Friyay', click: () => { win?.show(); } },
    { label: 'Copy Claude Desktop config', click: () => { clipboard.writeText(claudeConfigSnippet()); new Notification({ title: 'Friyay', body: 'MCP config copied. Paste it into Claude Desktop > Settings > Developer > Edit config.' }).show(); } },
    { label: 'Server…', click: chooseServer },
    { label: 'Open data folder', click: () => shell.openPath(app.getPath('userData')) },
    { type: 'separator' }, { label: 'Quit', click: () => { quitting = true; app.quit(); } },
  ]));
  tray.on('click', () => win?.show());
}

function handleDeepLink(url) {
  // friday://issue/<id>, friday://board/<id>, friday://chat/<id>
  const m = /^friday:\/\/([\w-]+)(?:\/([\w-]+))?/.exec(url || '');
  if (!m || !win) return;
  win.show(); win.focus();
  win.webContents.executeJavaScript(`location.hash = ${JSON.stringify('#/' + m[1] + (m[2] ? '/' + m[2] : ''))}`);
}

ipcMain.on('friday:notify', (_e, { title, body, url }) => {
  if (!Notification.isSupported()) return;
  const n = new Notification({ title: String(title).slice(0, 120), body: String(body || '').slice(0, 300) });
  n.on('click', () => { win?.show(); if (url && /^\/#\/[\w\-/.?=&]*$/.test(url)) win?.webContents.executeJavaScript(`location.hash = ${JSON.stringify(url.replace(/^\/#/, '#'))}`); });
  n.show();
});
ipcMain.handle('friday:info', () => ({ version: app.getVersion(), packaged: app.isPackaged, platform: process.platform, mcpConfig: claudeConfigSnippet() }));

app.on('second-instance', (_e, argv) => { win?.show(); win?.focus(); const dl = argv.find((a) => a.startsWith('friday://')); if (dl) handleDeepLink(dl); });
app.on('open-url', (e, url) => { e.preventDefault(); handleDeepLink(url); });
if (!SMOKE) app.setAsDefaultProtocolClient('friday');

app.whenReady().then(async () => {
  try {
    await startServer();
  } catch (err) {
    dialog.showErrorBox('Friyay failed to start', String(err.stack || err));
    return app.quit();
  }
  createWindow();
  if (SMOKE) {
    win.webContents.once('did-finish-load', async () => {
      await new Promise((r) => setTimeout(r, 1200));
      const title = await win.webContents.executeJavaScript('document.title');
      const text = await win.webContents.executeJavaScript('document.body.innerText.slice(0,80)');
      const bridge = await win.webContents.executeJavaScript('typeof window.fridayDesktop');
      console.log('SMOKE_RESULT ' + JSON.stringify({ title, text, bridge, url: serverUrl, userData: app.getPath('userData') }));
      quitting = true; app.exit(0);
    });
    return;
  }
  buildTray();
  // If a hosted server cannot be reached, offer to change it instead of showing a blank window.
  win.webContents.on('did-fail-load', (_e, code, _desc, _url, isMainFrame) => { if (isMainFrame && code !== -3 && savedServer()) chooseServer(); });
  const dl = process.argv.find((a) => a.startsWith('friday://')); if (dl) win.webContents.once('did-finish-load', () => handleDeepLink(dl));
});
app.on('before-quit', () => { quitting = true; });
app.on('window-all-closed', () => { if (process.platform !== 'darwin' && !tray) app.quit(); });
