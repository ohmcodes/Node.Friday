// Test harness: boots the real app on a random port with an in-memory database.
process.env.NODE_ENV = 'test';
process.env.DB_PATH = ':memory:';
process.env.OUTBOX_DIR = process.env.OUTBOX_DIR || new URL('../data/test-outbox', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
process.env.UPLOAD_DIR = process.env.UPLOAD_DIR || new URL('../data/test-uploads', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');

import http from 'node:http';

export async function boot() {
  const { createApp } = await import('../server/app.js');
  const app = await createApp();
  const server = http.createServer(app);
  try {
    const { attachWs } = await import('../server/libs/ws-hub.js');
    attachWs(server);
  } catch (e) { if (e.code !== 'ERR_MODULE_NOT_FOUND') throw e; }
  await new Promise((r) => server.listen(0, r));
  const base = `http://127.0.0.1:${server.address().port}`;

  function client() {
    let cookie = '', bearer = '';
    const call = async (method, url, body, extraHeaders = {}) => {
      const headers = { ...extraHeaders };
      if (cookie) headers.cookie = cookie;
      if (bearer) headers.authorization = `Bearer ${bearer}`;
      let payload = body;
      if (body !== undefined && !(body instanceof Uint8Array) && typeof body !== 'string') {
        headers['content-type'] = 'application/json'; payload = JSON.stringify(body);
      }
      const res = await fetch(base + url, { method, headers, body: payload });
      const sc = res.headers.get('set-cookie');
      if (sc) { const c = sc.split(';')[0]; cookie = c.endsWith('=') ? '' : c; }
      const text = await res.text();
      let data; try { data = JSON.parse(text); } catch { data = text; }
      return { status: res.status, data, headers: res.headers };
    };
    return {
      get: (u) => call('GET', u), post: (u, b) => call('POST', u, b ?? {}), patch: (u, b) => call('PATCH', u, b ?? {}),
      put: (u, b) => call('PUT', u, b ?? {}), del: (u) => call('DELETE', u), raw: call,
      useToken: (t) => { bearer = t; cookie = ''; },
      get cookie() { return cookie; },
    };
  }
  return { base, server, client, close: async () => { server.closeAllConnections?.(); await new Promise((r) => server.close(r)); const { closeDb } = await import('../server/libs/db.js'); closeDb(); } };
}

let n = 0;
/** Register a fresh user; returns { c (client), user, workspace }. */
export async function newUser(ctx, name = 'User') {
  const c = ctx.client();
  const email = `u${++n}_${Date.now()}@test.dev`;
  const r = await c.post('/api/auth/register', { email, name: `${name} ${n}`, password: 'password123' });
  if (r.status !== 201) throw new Error('register failed ' + JSON.stringify(r.data));
  return { c, user: r.data.user, workspace: r.data.workspace, email, verifyToken: r.data._verifyToken };
}
