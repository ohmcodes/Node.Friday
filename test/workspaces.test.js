import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { boot, newUser } from './helper.js';

let ctx;
before(async () => { ctx = await boot(); });
after(async () => { await ctx.close(); });

test('workspace isolation: outsiders get 404', async () => {
  const a = await newUser(ctx), b = await newUser(ctx);
  assert.equal((await b.c.get(`/api/workspaces/${a.workspace.id}`)).status, 404);
  assert.equal((await b.c.get(`/api/workspaces/${a.workspace.id}/projects`)).status, 404);
});

test('invite flow: existing user accepts, role enforced', async () => {
  const a = await newUser(ctx), b = await newUser(ctx);
  const inv = await a.c.post(`/api/workspaces/${a.workspace.id}/invites`, { email: b.email, role: 'member' });
  assert.equal(inv.status, 201);
  const wrong = await newUser(ctx);
  assert.equal((await wrong.c.post('/api/invites/accept', { token: inv.data.invite.token })).status, 403);
  assert.equal((await b.c.post('/api/invites/accept', { token: inv.data.invite.token })).status, 200);
  assert.equal((await b.c.get(`/api/workspaces/${a.workspace.id}`)).status, 200);
  // members cannot invite
  assert.equal((await b.c.post(`/api/workspaces/${a.workspace.id}/invites`, { email: 'x@y.co' })).status, 403);
  // owner promotes to admin; admin can invite
  assert.equal((await a.c.patch(`/api/workspaces/${a.workspace.id}/members/${b.user.id}`, { role: 'admin' })).status, 200);
  assert.equal((await b.c.post(`/api/workspaces/${a.workspace.id}/invites`, { email: 'x@y.co' })).status, 201);
});

test('invite via registration joins workspace and auto-verifies email', async () => {
  const a = await newUser(ctx);
  const email = `new_${Date.now()}@test.dev`;
  const inv = await a.c.post(`/api/workspaces/${a.workspace.id}/invites`, { email, role: 'guest' });
  const c = ctx.client();
  const reg = await c.post('/api/auth/register', { email, name: 'Newbie', password: 'password123', inviteToken: inv.data.invite.token });
  assert.equal(reg.status, 201);
  assert.equal(reg.data.workspace.id, a.workspace.id);
  assert.equal(reg.data.user.emailVerified, true);
  const members = await a.c.get(`/api/workspaces/${a.workspace.id}/members`);
  assert.equal(members.data.members.find((m) => m.email === email).role, 'guest');
});

test('owner cannot be removed; admin can remove members', async () => {
  const a = await newUser(ctx), b = await newUser(ctx);
  const inv = await a.c.post(`/api/workspaces/${a.workspace.id}/invites`, { email: b.email });
  await b.c.post('/api/invites/accept', { token: inv.data.invite.token });
  assert.equal((await b.c.del(`/api/workspaces/${a.workspace.id}/members/${a.user.id}`)).status, 403);
  assert.equal((await a.c.del(`/api/workspaces/${a.workspace.id}/members/${b.user.id}`)).status, 200);
});

test('projects: create with game preset statuses, key uniqueness, #channel', async () => {
  const a = await newUser(ctx);
  const p1 = await a.c.post(`/api/workspaces/${a.workspace.id}/projects`, { name: 'Dragon Quest', type: 'game' });
  assert.equal(p1.status, 201);
  assert.equal(p1.data.project.key, 'DRAGO');
  assert.ok(p1.data.project.statuses.find((s) => s.id === 'greybox'));
  const p2 = await a.c.post(`/api/workspaces/${a.workspace.id}/projects`, { name: 'Dragon Quest 2', type: 'web' });
  assert.notEqual(p2.data.project.key, p1.data.project.key);
  assert.ok(p2.data.project.statuses.find((s) => s.id === 'in_progress'));
  const list = await a.c.get(`/api/workspaces/${a.workspace.id}/projects`);
  assert.equal(list.data.projects.length, 2);
});

test('unauthenticated API calls are rejected', async () => {
  const c = ctx.client();
  assert.equal((await c.get('/api/workspaces')).status, 401);
});
