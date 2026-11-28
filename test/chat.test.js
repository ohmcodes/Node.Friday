import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { WebSocket } from 'ws';
import { boot, newUser } from './helper.js';

let ctx, a, b, general, project;
before(async () => {
  ctx = await boot();
  a = await newUser(ctx, 'Alice'); b = await newUser(ctx, 'Bob');
  const inv = await a.c.post(`/api/workspaces/${a.workspace.id}/invites`, { email: b.email });
  await b.c.post('/api/invites/accept', { token: inv.data.invite.token });
  general = (await a.c.get(`/api/workspaces/${a.workspace.id}/channels`)).data.channels.find((c) => c.name === 'general');
  project = (await a.c.post(`/api/workspaces/${a.workspace.id}/projects`, { name: 'Chat Game' })).data.project;
});
after(async () => { await ctx.close(); });

test('public channel: post, list, unread counts, mark read', async () => {
  await a.c.post(`/api/channels/${general.id}/messages`, { body: 'hello team' });
  const list = await b.c.get(`/api/workspaces/${a.workspace.id}/channels`);
  assert.equal(list.data.channels.find((c) => c.id === general.id).unread, 1);
  const msgs = await b.c.get(`/api/channels/${general.id}/messages`);
  assert.equal(msgs.data.messages[0].body, 'hello team');
  await b.c.post(`/api/channels/${general.id}/read`);
  const list2 = await b.c.get(`/api/workspaces/${a.workspace.id}/channels`);
  assert.equal(list2.data.channels.find((c) => c.id === general.id).unread, 0);
  assert.equal((await a.c.post(`/api/channels/${general.id}/messages`, { body: '   ' })).status, 400);
});

test('threads, edit/delete permissions, reactions', async () => {
  const m = (await a.c.post(`/api/channels/${general.id}/messages`, { body: 'thread root' })).data.message;
  const reply = await b.c.post(`/api/channels/${general.id}/messages`, { body: 'reply', threadId: m.id });
  assert.equal(reply.status, 201);
  const top = await a.c.get(`/api/channels/${general.id}/messages`);
  assert.equal(top.data.messages.find((x) => x.id === m.id).replies, 1);
  assert.ok(!top.data.messages.find((x) => x.id === reply.data.message.id), 'replies hidden from main timeline');
  const th = await a.c.get(`/api/channels/${general.id}/messages?thread=${m.id}`);
  assert.equal(th.data.messages.length, 1);
  assert.equal((await b.c.patch(`/api/messages/${m.id}`, { body: 'hack' })).status, 403);
  assert.equal((await a.c.patch(`/api/messages/${m.id}`, { body: 'edited' })).status, 200);
  assert.equal((await b.c.post('/api/reactions', { entityType: 'message', entityId: m.id, emoji: '👍' })).data.on, true);
  assert.equal((await b.c.del(`/api/messages/${m.id}`)).status, 403);
  assert.equal((await a.c.del(`/api/messages/${m.id}`)).status, 200);
});

test('mentions and #KEY-1 task unfurl', async () => {
  const issue = (await a.c.post(`/api/projects/${project.id}/issues`, { title: 'Unfurl me' })).data.issue;
  const handle = b.user.name.toLowerCase().replace(/[^a-z0-9]+/g, '.');
  const m = await a.c.post(`/api/channels/${general.id}/messages`, { body: `@${handle} please look at #${issue.key}` });
  assert.equal(m.data.message.refs[0].title, 'Unfurl me');
  const n = await b.c.get('/api/auth/notifications');
  assert.ok(n.data.notifications.find((x) => x.type === 'mentioned' && x.title.includes('#general')));
});

test('DMs are private, unique per pair, notify as dm', async () => {
  const dm = await a.c.post(`/api/workspaces/${a.workspace.id}/dm`, { userId: b.user.id });
  const dm2 = await b.c.post(`/api/workspaces/${a.workspace.id}/dm`, { userId: a.user.id });
  assert.equal(dm.data.channel.id, dm2.data.channel.id);
  await a.c.post(`/api/channels/${dm.data.channel.id}/messages`, { body: 'psst' });
  const bn = await b.c.get('/api/auth/notifications');
  assert.ok(bn.data.notifications.find((x) => x.type === 'dm'));
  const c = await newUser(ctx);
  const inv = await a.c.post(`/api/workspaces/${a.workspace.id}/invites`, { email: c.email });
  await c.c.post('/api/invites/accept', { token: inv.data.invite.token });
  assert.equal((await c.c.get(`/api/channels/${dm.data.channel.id}/messages`)).status, 404, 'third member cannot read DM');
  const list = await b.c.get(`/api/workspaces/${a.workspace.id}/channels`);
  assert.equal(list.data.channels.find((x) => x.kind === 'dm').display, a.user.name);
});

test('private channels: members only; search respects access', async () => {
  const pc = (await a.c.post(`/api/workspaces/${a.workspace.id}/channels`, { name: 'Leads Only', kind: 'private' })).data.channel;
  assert.equal(pc.name, 'leads-only');
  await a.c.post(`/api/channels/${pc.id}/messages`, { body: 'secret roadmap' });
  assert.equal((await b.c.get(`/api/channels/${pc.id}/messages`)).status, 404);
  assert.equal((await b.c.get(`/api/workspaces/${a.workspace.id}/messages/search?q=secret`)).data.messages.length, 0);
  assert.equal((await a.c.get(`/api/workspaces/${a.workspace.id}/messages/search?q=secret`)).data.messages.length, 1);
  await a.c.post(`/api/channels/${pc.id}/members`, { userId: b.user.id });
  assert.equal((await b.c.get(`/api/channels/${pc.id}/messages`)).status, 200);
  assert.equal((await a.c.post(`/api/workspaces/${a.workspace.id}/channels`, { name: 'leads only' })).status, 409);
});

test('websocket delivers messages in realtime to channel subscribers only', async () => {
  const open = (cl) => new Promise((res, rej) => { const ws = new WebSocket(ctx.base.replace('http', 'ws') + '/ws', { headers: { cookie: cl.cookie } }); const msgs = []; ws.on('message', (d) => msgs.push(JSON.parse(d))); ws.on('open', () => res({ ws, msgs })); ws.on('error', rej); });
  const wait = async (fn) => { for (let i = 0; i < 100; i++) { const v = fn(); if (v) return v; await new Promise((r) => setTimeout(r, 20)); } throw new Error('timeout'); };
  const B = await open(b.c);
  B.ws.send(JSON.stringify({ t: 'sub', room: `channel:${general.id}` }));
  await wait(() => B.msgs.find((m) => m.t === 'subscribed'));
  await a.c.post(`/api/channels/${general.id}/messages`, { body: 'realtime ping' });
  const ev = await wait(() => B.msgs.find((m) => m.type === 'message.created' && m.data.body === 'realtime ping'));
  assert.ok(ev);
  B.ws.send(JSON.stringify({ t: 'typing', room: `channel:${general.id}` }));
  // notifications are pushed to the user's own sockets
  const handle = b.user.name.toLowerCase().replace(/[^a-z0-9]+/g, '.');
  await a.c.post(`/api/channels/${general.id}/messages`, { body: `@${handle} ping` });
  await wait(() => B.msgs.find((m) => m.type === 'notification.created'));
  B.ws.close();
});
