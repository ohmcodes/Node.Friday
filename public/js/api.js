export class ApiError extends Error { constructor(status, message, data) { super(message); this.status = status; this.data = data; } }

async function request(method, url, body, headers = {}) {
  const opts = { method, headers: { ...headers }, credentials: 'same-origin' };
  if (body !== undefined) {
    if (body instanceof Blob || body instanceof ArrayBuffer) opts.body = body;
    else { opts.headers['Content-Type'] = 'application/json'; opts.body = JSON.stringify(body); }
  }
  const res = await fetch(url, opts);
  const text = await res.text();
  let data; try { data = text ? JSON.parse(text) : {}; } catch { data = text; }
  if (!res.ok) throw new ApiError(res.status, data?.error || res.statusText, data);
  return data;
}
export const api = {
  get: (u) => request('GET', u), post: (u, b = {}) => request('POST', u, b), put: (u, b = {}) => request('PUT', u, b), patch: (u, b = {}) => request('PATCH', u, b), del: (u) => request('DELETE', u),
  upload: (entityType, entityId, file) => request('POST', `/api/attachments?entityType=${entityType}&entityId=${entityId}&filename=${encodeURIComponent(file.name || 'pasted-image.png')}`, file, { 'Content-Type': file.type || 'application/octet-stream' }),
};

// ---- realtime websocket with auto-reconnect and room resubscribe ----
const listeners = new Set(); const rooms = new Set(); let ws, open = false, retry = 0, queue = [];
export function connectWs() {
  if (ws && (ws.readyState === 0 || ws.readyState === 1)) return;
  ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`);
  ws.onopen = () => { open = true; retry = 0; for (const r of rooms) ws.send(JSON.stringify({ t: 'sub', room: r })); queue.forEach((m) => ws.send(m)); queue = []; };
  ws.onmessage = (e) => { let m; try { m = JSON.parse(e.data); } catch { return; } for (const l of [...listeners]) l(m); };
  ws.onclose = () => { open = false; setTimeout(connectWs, Math.min(10000, 500 * 2 ** retry++)); };
}
export const onWs = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };
export function sendWs(obj) { const s = JSON.stringify(obj); if (open) ws.send(s); else queue.push(s); }
export function subscribe(room) { rooms.add(room); if (open) ws.send(JSON.stringify({ t: 'sub', room })); return () => { rooms.delete(room); if (open) ws.send(JSON.stringify({ t: 'unsub', room })); }; }
