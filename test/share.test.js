import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

let ctx, helper, a, other, board;
before(async () => {
  helper = await import('./helper.js');
  ctx = await helper.boot();
  a = await helper.newUser(ctx, 'Owner');
  other = await helper.newUser(ctx, 'Stranger');
  board = (await a.c.post(`/api/workspaces/${a.workspace.id}/boards`, { name: 'Flow <b>', kind: 'flowchart' })).data.board;
  await a.c.post(`/api/boards/${board.id}/items`, { kind: 'shape', data: { x: 0, y: 0, w: 160, h: 70, text: 'Start here' } });
});
after(async () => { await ctx.close(); });

const open = (path) => fetch(ctx.base + path); // no cookie: a visitor without an account

const allow = (client, enabled) => client.put(`/api/workspaces/${a.workspace.id}/external-sharing`, { enabled });

test('only the owner can allow external sharing; off by default and turning it off deletes links', async () => {
  assert.equal((await a.c.post(`/api/boards/${board.id}/share`, { mode: 'link' })).status, 403);
  assert.equal((await allow(other.c, true)).status, 404);
  const patched = await a.c.patch(`/api/workspaces/${a.workspace.id}`, { settings: { external_sharing: true, discord_webhook: 'x', theme: 'ok' } });
  assert.deepEqual(JSON.parse(patched.data.workspace.settings), { theme: 'ok' }, 'the general update cannot switch it on');

  assert.equal((await allow(a.c, true)).status, 200);
  const shared = (await a.c.post(`/api/boards/${board.id}/share`, { mode: 'link' })).data;
  assert.equal((await open(shared.path)).status, 200);
  assert.equal((await allow(a.c, false)).data.revoked, 1);
  assert.equal((await open(shared.path)).status, 404);
  await allow(a.c, true);
  assert.equal((await open(shared.path)).status, 404, 'turning it back on does not revive old links');
});

test('workspace secrets are not sent to clients', async () => {
  await a.c.post(`/api/workspaces/${a.workspace.id}/integrations/github`);
  for (const url of ['/api/auth/me', '/api/workspaces', `/api/workspaces/${a.workspace.id}`]) assert.ok(!JSON.stringify((await a.c.get(url)).data).includes('github_secret'), url);
});

test('a board is private until shared, and switching off kills the link', async () => {
  assert.equal((await other.c.post(`/api/boards/${board.id}/share`, { mode: 'link' })).status, 404);
  assert.equal((await a.c.post(`/api/boards/${board.id}/share`, { mode: 'everyone' })).status, 400);
  const shared = (await a.c.post(`/api/boards/${board.id}/share`, { mode: 'link' })).data;
  const page = await open(shared.path);
  assert.equal(page.status, 200);
  assert.match(page.headers.get('x-robots-tag'), /noindex/);
  assert.ok((await page.text()).includes('Flow &lt;b&gt;'));
  const svg = await (await open(`${shared.path}/board.svg`)).text();
  assert.match(svg, /Start here/);
  assert.equal((await a.c.get(`/api/boards/${board.id}`)).data.board.share_token, undefined);
  assert.equal((await open(`/api/boards/${board.id}`)).status, 401, 'the link gives no API access');

  const pub = (await a.c.post(`/api/boards/${board.id}/share`, { mode: 'public' })).data;
  assert.equal(pub.path, shared.path);
  assert.equal((await open(pub.path)).headers.get('x-robots-tag'), null);
  const fresh = (await a.c.post(`/api/boards/${board.id}/share`, { mode: 'link', newLink: true })).data;
  assert.equal((await open(shared.path)).status, 404);
  await a.c.post(`/api/boards/${board.id}/share`, { mode: 'off' });
  assert.equal((await open(fresh.path)).status, 404);
  assert.equal((await open(`${fresh.path}/board.svg`)).status, 404);
});
