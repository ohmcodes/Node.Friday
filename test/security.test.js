import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { WebSocket } from 'ws';
import { boot, newUser } from './helper.js';
import { isPrivateAddress } from '../server/libs/netguard.js';
import { totpAt } from '../server/libs/security.js';

let ctx, a, b, g, project, general;
before(async () => {
  ctx = await boot();
  a = await newUser(ctx, 'Owner'); b = await newUser(ctx, 'Member'); g = await newUser(ctx, 'Guest');
  for (const [u, role] of [[b, 'member'], [g, 'guest']]) {
    const inv = await a.c.post(`/api/workspaces/${a.workspace.id}/invites`, { email: u.email, role });
    await u.c.post('/api/invites/accept', { token: inv.data.invite.token });
  }
  project = (await a.c.post(`/api/workspaces/${a.workspace.id}/projects`, { name: 'Sec Game' })).data.project;
  general = (await a.c.get(`/api/workspaces/${a.workspace.id}/channels`)).data.channels.find((c) => c.name === 'general');
});
after(async () => { await ctx.close(); });

test('markdown renderer: link-inside-image-alt cannot break out into attributes (stored XSS)', async () => {
  globalThis.Node = class {};
  globalThis.document = { createElement: () => ({ setAttribute() {}, append() {}, addEventListener() {}, style: {} }), createTextNode: (t) => t };
  const { md } = await import('../public/js/ui.js');
  const payloads = [
    '![[x](https://a) y](https://b/src/onerror=alert&#40;1&#41;//)',
    '![a"onerror="alert(1)](https://x/y.png)', '[click](javascript:alert(1))', '[x](https://a" onmouseover="alert(1))', '<img src=x onerror=alert(1)>', '**<script>alert(1)</script>**',
  ];
  const allowed = new Set(['href', 'target', 'rel', 'src', 'alt', 'controls', 'preload', 'class']);
  for (const p of payloads) {
    const html = md(p).innerHTML;
    for (const m of html.matchAll(/<([a-z0-9]+)\b([^>]*)>/gi)) {
      for (const at of m[2].matchAll(/\s([a-z-]+)=/gi)) assert.ok(allowed.has(at[1].toLowerCase()), `unexpected attribute "${at[1]}" in ${html} (payload ${p})`);
      assert.ok(!['script', 'iframe', 'object'].includes(m[1].toLowerCase()), 'no script tags');
    }
    assert.ok(!/href="javascript:/i.test(html));
  }
});

test('SVG export: numeric item fields cannot inject markup; CSP sandbox header present', async () => {
  const bd = (await a.c.post(`/api/workspaces/${a.workspace.id}/boards`, { name: 'xss' })).data.board;
  await a.c.post(`/api/boards/${bd.id}/items`, { kind: 'text', data: { text: 'a', x: 0, y: 0, size: '16"/><script>alert(1)</script><x y="1' } });
  await a.c.post(`/api/boards/${bd.id}/items`, { kind: 'shape', data: { text: 'b', x: '1"/><script>alert(2)</script>', y: 0, w: '9"><script>', h: 70 } });
  const res = await fetch(`${ctx.base}/api/boards/${bd.id}/export.svg`, { headers: { cookie: a.c.cookie } });
  const svg = await res.text();
  assert.ok(!svg.includes('<script'), svg);
  assert.match(res.headers.get('content-security-policy'), /sandbox/);
});

test('chat: thread param cannot read replies from another (private/DM) channel', async () => {
  const pc = (await a.c.post(`/api/workspaces/${a.workspace.id}/channels`, { name: 'leads', kind: 'private' })).data.channel;
  const root = (await a.c.post(`/api/channels/${pc.id}/messages`, { body: 'secret root' })).data.message;
  await a.c.post(`/api/channels/${pc.id}/messages`, { body: 'secret reply', threadId: root.id });
  const leak = await b.c.get(`/api/channels/${general.id}/messages?thread=${root.id}`);
  assert.equal(leak.status, 200);
  assert.equal(leak.data.messages.length, 0);
});

test('private/DM messages are not reachable via comments, reactions or attachments by non-members', async () => {
  const dm = (await a.c.post(`/api/workspaces/${a.workspace.id}/dm`, { userId: g.user.id })).data.channel;
  const msg = (await a.c.post(`/api/channels/${dm.id}/messages`, { body: 'private dm' })).data.message;
  assert.equal((await b.c.get(`/api/comments?entityType=message&entityId=${msg.id}`)).status, 404);
  assert.equal((await b.c.post('/api/comments', { entityType: 'message', entityId: msg.id, body: 'snoop' })).status, 404);
  assert.equal((await b.c.post('/api/reactions', { entityType: 'message', entityId: msg.id, emoji: '👀' })).status, 400);
  assert.equal((await b.c.get(`/api/attachments?entityType=message&entityId=${msg.id}`)).status, 404);
  assert.equal((await g.c.get(`/api/comments?entityType=message&entityId=${msg.id}`)).status, 200, 'participant still can');
});

test('guests are read-only: no uploads, no board duplicate, no joining channels, cannot delete links', async () => {
  const issue = (await a.c.post(`/api/projects/${project.id}/issues`, { title: 'guest target' })).data.issue;
  const png = new Uint8Array(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64'));
  assert.equal((await g.c.raw('POST', `/api/attachments?entityType=issue&entityId=${issue.id}`, png, { 'content-type': 'image/png' })).status, 403);
  const bd = (await a.c.post(`/api/workspaces/${a.workspace.id}/boards`, { name: 'dup' })).data.board;
  assert.equal((await g.c.post(`/api/boards/${bd.id}/duplicate`)).status, 403);
  assert.equal((await g.c.post(`/api/channels/${general.id}/join`)).status, 403);
  const other = (await a.c.post(`/api/projects/${project.id}/issues`, { title: 'other' })).data.issue;
  const link = (await a.c.post(`/api/issues/${issue.id}/links`, { toId: other.id })).data.link;
  assert.equal((await g.c.del(`/api/links/${link.id}`)).status, 403);
  const c = (await g.c.post('/api/comments', { entityType: 'issue', entityId: issue.id, body: 'guests may comment' }));
  assert.equal(c.status, 201);
  assert.equal((await g.c.patch(`/api/comments/${c.data.comment.id}`, { resolved: true })).status, 403);
});

test('webhook SSRF guard recognises private, loopback, link-local and mapped addresses', () => {
  for (const ip of ['127.0.0.1', '10.1.2.3', '192.168.0.9', '172.16.5.5', '169.254.169.254', '0.0.0.0', '100.64.1.1', '::1', 'fe80::1', 'fd00::1', '::ffff:127.0.0.1']) assert.equal(isPrivateAddress(ip), true, ip);
  for (const ip of ['8.8.8.8', '1.1.1.1', '172.32.0.1', '2606:4700:4700::1111']) assert.equal(isPrivateAddress(ip), false, ip);
});

test('cycle_id / milestone_id must belong to the same project; asset owner must be a member; statuses validated', async () => {
  const other = (await newUser(ctx));
  const op = (await other.c.post(`/api/workspaces/${other.workspace.id}/projects`, { name: 'Other' })).data.project;
  const foreignCycle = (await other.c.post(`/api/projects/${op.id}/cycles`, { name: 'Their sprint' })).data.cycle;
  const issue = (await a.c.post(`/api/projects/${project.id}/issues`, { title: 'cross' })).data.issue;
  assert.equal((await a.c.patch(`/api/issues/${issue.id}`, { cycle_id: foreignCycle.id })).status, 400);
  assert.equal((await a.c.post(`/api/projects/${project.id}/issues`, { title: 'x', milestone_id: 'nope' })).status, 400);
  assert.equal((await a.c.post(`/api/projects/${project.id}/assets`, { name: 'A', owner_id: other.user.id })).status, 400);
  assert.equal((await a.c.post(`/api/workspaces/${a.workspace.id}/projects`, { name: 'Bad', statuses: [] })).status, 400);
  assert.equal((await a.c.post(`/api/workspaces/${a.workspace.id}/projects`, { name: 'Bad', statuses: 'x' })).status, 400);
  assert.equal((await a.c.post(`/api/workspaces/${a.workspace.id}/projects`, { name: 'Bad', statuses: [{ id: 'a', name: 'A', category: 'weird' }] })).status, 400);
});

test('non-string passwords return 400, not 500', async () => {
  const c = ctx.client();
  assert.equal((await c.post('/api/auth/register', { email: 'np@x.co', name: 'x', password: 12345678 })).status, 400);
  assert.equal((await c.post('/api/auth/register', { email: 'np2@x.co', name: 'x', password: ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'] })).status, 400);
  assert.equal((await a.c.post('/api/auth/password', { current: 'password123', password: 12345678 })).status, 400);
  assert.equal((await c.post('/api/auth/login', { email: { $ne: 1 }, password: 'x' })).status, 401);
});

test('sessions are revoked on password change; other devices are signed out', async () => {
  const u = await newUser(ctx, 'Rev');
  const other = ctx.client(); await other.post('/api/auth/login', { email: u.email, password: 'password123' });
  assert.equal((await other.get('/api/auth/me')).status, 200);
  assert.equal((await u.c.post('/api/auth/password', { current: 'password123', password: 'brandnew12345' })).status, 200);
  assert.equal((await u.c.get('/api/auth/me')).status, 200, 'current device stays signed in');
  assert.equal((await other.get('/api/auth/me')).status, 401, 'old session revoked');
  const fp = await ctx.client().post('/api/auth/forgot', { email: u.email });
  const third = ctx.client(); await third.post('/api/auth/login', { email: u.email, password: 'brandnew12345' });
  await ctx.client().post('/api/auth/reset', { token: fp.data._resetToken, password: 'resetagain12345' });
  assert.equal((await third.get('/api/auth/me')).status, 401, 'reset revokes sessions');
  await u.c.post('/api/auth/logout-all');
});

test('2FA brute force is locked out per account regardless of IP headers', async () => {
  const u = await newUser(ctx, 'Brute');
  const s = (await u.c.post('/api/auth/2fa/setup')).data.secret;
  await u.c.post('/api/auth/2fa/enable', { code: totpAt(s) });
  const c = ctx.client();
  const l = await c.post('/api/auth/login', { email: u.email, password: 'password123' });
  let last;
  for (let i = 0; i < 6; i++) last = await c.raw('POST', '/api/auth/login/2fa', { challenge: l.data.challenge, code: '00000' + i }, { 'x-forwarded-for': `1.2.3.${i}` });
  assert.equal(last.status, 429);
  const good = await c.post('/api/auth/login/2fa', { challenge: l.data.challenge, code: totpAt(s) });
  assert.equal(good.status, 429, 'even the right code is refused while locked');
});

test('registering with someone else\'s invite token is refused and leaves no account', async () => {
  const email = `victim_${Date.now()}@test.dev`;
  const inv = await a.c.post(`/api/workspaces/${a.workspace.id}/invites`, { email, role: 'admin' });
  const c = ctx.client();
  const r = await c.post('/api/auth/register', { email: `attacker_${Date.now()}@test.dev`, name: 'Mallory', password: 'password123', inviteToken: inv.data.invite.token });
  assert.equal(r.status, 403);
  const ok = await ctx.client().post('/api/auth/register', { email, name: 'Real', password: 'password123', inviteToken: inv.data.invite.token });
  assert.equal(ok.status, 201, 'the real invitee can still use it');
});

test('removed members lose live access: their sockets are closed', async () => {
  const u = await newUser(ctx, 'Leaver');
  const inv = await a.c.post(`/api/workspaces/${a.workspace.id}/invites`, { email: u.email });
  await u.c.post('/api/invites/accept', { token: inv.data.invite.token });
  const ws = new WebSocket(ctx.base.replace('http', 'ws') + '/ws', { headers: { cookie: u.c.cookie } });
  await new Promise((r, j) => { ws.on('open', r); ws.on('error', j); });
  const closed = new Promise((r) => ws.on('close', (code) => r(code)));
  assert.equal((await a.c.del(`/api/workspaces/${a.workspace.id}/members/${u.user.id}`)).status, 200);
  assert.equal(await Promise.race([closed, new Promise((r) => setTimeout(() => r('timeout'), 3000))]), 4001);
});

test('websocket upgrade from a foreign Origin is refused', async () => {
  await assert.rejects(new Promise((res, rej) => {
    const ws = new WebSocket(ctx.base.replace('http', 'ws') + '/ws', { headers: { cookie: a.c.cookie, origin: 'https://evil.example' } });
    ws.on('open', res); ws.on('error', rej);
  }));
});
