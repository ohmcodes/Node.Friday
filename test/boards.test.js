import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { WebSocket } from 'ws';
import { boot, newUser } from './helper.js';

let ctx, a, b, project;
before(async () => {
  ctx = await boot();
  a = await newUser(ctx, 'Owner'); b = await newUser(ctx, 'Artist');
  const inv = await a.c.post(`/api/workspaces/${a.workspace.id}/invites`, { email: b.email });
  await b.c.post('/api/invites/accept', { token: inv.data.invite.token });
  project = (await a.c.post(`/api/workspaces/${a.workspace.id}/projects`, { name: 'Boards Game' })).data.project;
});
after(async () => { await ctx.close(); });

const mk = (c, body) => c.post(`/api/workspaces/${a.workspace.id}/boards`, body);

function wsConnect(client) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(ctx.base.replace('http', 'ws') + '/ws', { headers: { cookie: client.cookie } });
    const msgs = [];
    ws.on('message', (d) => msgs.push(JSON.parse(d)));
    ws.on('open', () => resolve({ ws, msgs }));
    ws.on('error', reject);
    ws.on('unexpected-response', (_q, res) => reject(new Error('ws status ' + res.statusCode)));
  });
}
const waitFor = async (fn, ms = 2000) => { const t = Date.now(); while (Date.now() - t < ms) { const v = fn(); if (v) return v; await new Promise((r) => setTimeout(r, 20)); } throw new Error('timeout'); };

test('templates create connected flowcharts; storyboard frames', async () => {
  const f = await mk(a.c, { name: 'Core Loop', kind: 'flowchart', template: 'core-loop' });
  assert.equal(f.status, 201);
  const nodes = f.data.items.filter((i) => i.kind === 'shape'), edges = f.data.items.filter((i) => i.kind === 'connector');
  assert.equal(nodes.length, 6); assert.ok(edges.length >= 5);
  const ids = new Set(f.data.items.map((i) => i.id));
  assert.ok(edges.every((e) => ids.has(e.from) && ids.has(e.to)), 'connector ids remapped');
  const sb = await mk(a.c, { name: 'Intro cutscene', kind: 'storyboard', template: 'cutscene-storyboard' });
  assert.equal(sb.data.items.filter((i) => i.kind === 'frame').length, 6);
  assert.equal((await mk(a.c, { name: 'x', kind: 'bogus' })).status, 400);
  assert.equal((await mk(a.c, { name: 'x', template: 'nope' })).status, 400);
});

test('item CRUD merges fields; deleting a node removes its connectors', async () => {
  const bd = (await mk(a.c, { name: 'WB' })).data.board;
  const n1 = (await a.c.post(`/api/boards/${bd.id}/items`, { kind: 'shape', data: { x: 0, y: 0, text: 'A' } })).data.item;
  const n2 = (await a.c.post(`/api/boards/${bd.id}/items`, { kind: 'shape', data: { x: 200, y: 0, text: 'B' } })).data.item;
  const c = (await a.c.post(`/api/boards/${bd.id}/items`, { kind: 'connector', data: { from: n1.id, to: n2.id } })).data.item;
  const up1 = await b.c.patch(`/api/boards/${bd.id}/items/${n1.id}`, { data: { x: 50 } });
  const up2 = await a.c.patch(`/api/boards/${bd.id}/items/${n1.id}`, { data: { text: 'A2' } });
  assert.equal(up2.data.item.x, 50, 'concurrent field edits merge');
  assert.equal(up2.data.item.text, 'A2');
  assert.equal(up1.status, 200);
  await a.c.del(`/api/boards/${bd.id}/items/${n1.id}`);
  const after = await a.c.get(`/api/boards/${bd.id}`);
  assert.ok(!after.data.items.find((i) => i.id === c.id), 'connector cascade-deleted');
  assert.equal(after.data.items.length, 1);
});

test('auto layout positions layers left to right; svg export', async () => {
  const f = (await mk(a.c, { name: 'Layout', kind: 'flowchart', template: 'level-flow' })).data;
  const r = await a.c.post(`/api/boards/${f.board.id}/layout`, { direction: 'LR' });
  assert.ok(r.data.moved >= 7);
  const g = (await a.c.get(`/api/boards/${f.board.id}`)).data.items;
  const byText = Object.fromEntries(g.filter((i) => i.kind === 'shape').map((i) => [i.text, i]));
  assert.ok(byText['Start'].x < byText['Tutorial room'].x && byText['Tutorial room'].x < byText['Combat arena'].x);
  const svg = await a.c.get(`/api/boards/${f.board.id}/export.svg`);
  assert.equal(svg.status, 200); assert.ok(String(svg.data).startsWith('<svg')); assert.ok(String(svg.data).includes('Combat arena'));
});

test('board to tasks creates issues once and links them back', async () => {
  const f = (await mk(a.c, { name: 'Retro', kind: 'whiteboard' })).data.board;
  await a.c.post(`/api/boards/${f.id}/items`, { kind: 'sticky', data: { x: 0, y: 0, text: 'Fix lag spikes' } });
  await a.c.post(`/api/boards/${f.id}/items`, { kind: 'sticky', data: { x: 0, y: 0, text: 'Add settings menu' } });
  const r1 = await a.c.post(`/api/boards/${f.id}/to-tasks`, { projectId: project.id });
  assert.equal(r1.data.created.length, 2);
  const r2 = await a.c.post(`/api/boards/${f.id}/to-tasks`, { projectId: project.id });
  assert.equal(r2.data.created.length, 0, 'idempotent');
  assert.ok((await a.c.get(`/api/boards/${f.id}`)).data.items.every((i) => i.taskKey));
});

test('storyboard export html', async () => {
  const sb = (await mk(a.c, { name: 'Boss intro', kind: 'storyboard', template: 'story-arc' })).data.board;
  const html = await a.c.get(`/api/boards/${sb.id}/export.html`);
  assert.ok(String(html.data).includes('Inciting incident'));
});

test('access: outsiders 404, guests read-only', async () => {
  const bd = (await mk(a.c, { name: 'Secret' })).data.board;
  const out = await newUser(ctx);
  assert.equal((await out.c.get(`/api/boards/${bd.id}`)).status, 404);
  assert.equal((await out.c.post(`/api/boards/${bd.id}/items`, { kind: 'sticky', data: {} })).status, 404);
  const g = await newUser(ctx);
  const inv = await a.c.post(`/api/workspaces/${a.workspace.id}/invites`, { email: g.email, role: 'guest' });
  await g.c.post('/api/invites/accept', { token: inv.data.invite.token });
  assert.equal((await g.c.get(`/api/boards/${bd.id}`)).status, 200);
  assert.equal((await g.c.post(`/api/boards/${bd.id}/items`, { kind: 'sticky', data: {} })).status, 403);
});

test('websocket: realtime item sync, presence, cursors, forbidden rooms', async () => {
  const bd = (await mk(a.c, { name: 'Live' })).data.board;
  const A = await wsConnect(a.c), B = await wsConnect(b.c);
  A.ws.send(JSON.stringify({ t: 'sub', room: `board:${bd.id}` }));
  B.ws.send(JSON.stringify({ t: 'sub', room: `board:${bd.id}` }));
  await waitFor(() => A.msgs.find((m) => m.t === 'presence' && m.users.length === 2));
  A.ws.send(JSON.stringify({ t: 'board.op', boardId: bd.id, ref: 1, op: { op: 'add', kind: 'sticky', data: { text: 'live!', x: 1, y: 2 } } }));
  const ev = await waitFor(() => B.msgs.find((m) => m.t === 'event' && m.type === 'board.item.added'));
  assert.equal(ev.data.text, 'live!');
  A.ws.send(JSON.stringify({ t: 'cursor', room: `board:${bd.id}`, x: 5, y: 6 }));
  const cur = await waitFor(() => B.msgs.find((m) => m.t === 'cursor'));
  assert.equal(cur.x, 5);
  const out = await newUser(ctx);
  const O = await wsConnect(out.c);
  O.ws.send(JSON.stringify({ t: 'sub', room: `board:${bd.id}` }));
  await waitFor(() => O.msgs.find((m) => m.t === 'error' && m.error === 'forbidden'));
  // issue events reach workspace members only
  await a.c.post(`/api/projects/${project.id}/issues`, { title: 'realtime issue' });
  await waitFor(() => B.msgs.find((m) => m.type === 'issue.created'));
  assert.ok(!O.msgs.find((m) => m.type === 'issue.created'));
  [A, B, O].forEach((x) => x.ws.close());
});

test('websocket rejects unauthenticated upgrade', async () => {
  await assert.rejects(new Promise((resolve, reject) => {
    const ws = new WebSocket(ctx.base.replace('http', 'ws') + '/ws');
    ws.on('open', resolve); ws.on('error', reject);
  }));
});
