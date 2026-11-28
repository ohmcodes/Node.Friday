import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { boot, newUser } from './helper.js';
import { totpAt, base32Encode } from '../server/libs/security.js';
import { runDueSoon, runDigests } from '../server/functions/scheduler.js';
import { outbox } from '../server/libs/mailer.js';

let ctx, a, b, project;
before(async () => {
  ctx = await boot();
  a = await newUser(ctx, 'Admin'); b = await newUser(ctx, 'Dev');
  const inv = await a.c.post(`/api/workspaces/${a.workspace.id}/invites`, { email: b.email });
  await b.c.post('/api/invites/accept', { token: inv.data.invite.token });
  project = (await a.c.post(`/api/workspaces/${a.workspace.id}/projects`, { name: 'Extras Game', type: 'web' })).data.project;
});
after(async () => { await ctx.close(); });

test('TOTP matches RFC 6238 test vectors (SHA-1)', () => {
  const secret = base32Encode(Buffer.from('12345678901234567890'));
  assert.equal(totpAt(secret, 59 * 1000, 30, 8), '94287082');
  assert.equal(totpAt(secret, 1111111109 * 1000, 30, 8), '07081804');
  assert.equal(totpAt(secret, 2000000000 * 1000, 30, 8), '69279037');
});

test('scheduler: due-soon notifications fire once; done tasks skipped', async () => {
  const today = new Date().toISOString().slice(0, 10);
  const t1 = (await a.c.post(`/api/projects/${project.id}/issues`, { title: 'Due today', assignee_id: b.user.id, due_date: today })).data.issue;
  await a.c.post(`/api/projects/${project.id}/issues`, { title: 'Already done', assignee_id: b.user.id, due_date: today, status: 'done' });
  const n1 = await runDueSoon();
  assert.equal(n1, 1);
  assert.equal(await runDueSoon(), 0, 'not repeated');
  const notes = (await b.c.get('/api/auth/notifications')).data.notifications.filter((n) => n.type === 'due_soon');
  assert.equal(notes.length, 1);
  assert.ok(notes[0].title.includes(t1.key));
});

test('scheduler: digest only for opted-in users, once per day', async () => {
  await b.c.patch('/api/auth/me', { prefs: { digest: 'daily' } });
  const before_ = outbox.length;
  assert.equal(await runDigests(), 1);
  assert.ok(outbox.length > before_);
  assert.equal(await runDigests(), 0);
});

test('GitHub webhook: signature required; commit mentions comment on task; merged PR "fixes" closes it', async () => {
  const issue = (await a.c.post(`/api/projects/${project.id}/issues`, { title: 'Fix login', status: 'in_progress' })).data.issue;
  const wid = a.workspace.id;
  const cfg = await a.c.post(`/api/workspaces/${wid}/integrations/github`);
  assert.equal(cfg.status, 201);
  assert.equal((await b.c.post(`/api/workspaces/${wid}/integrations/github`)).status, 403);
  const send = async (event, payload, secret = cfg.data.secret) => {
    const body = JSON.stringify(payload);
    const sig = 'sha256=' + crypto.createHmac('sha256', secret).update(body).digest('hex');
    const res = await fetch(`${ctx.base}/api/integrations/github/${wid}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-github-event': event, 'x-hub-signature-256': sig }, body });
    return { status: res.status, data: await res.json() };
  };
  assert.equal((await send('push', { commits: [] }, 'wrong')).status, 401);
  const push = await send('push', { commits: [{ id: 'abcdef1234', message: `${issue.key}: wip on login`, url: 'http://gh/c/1', author: { name: 'dev' } }] });
  assert.equal(push.data.linked, 1);
  const pr = await send('pull_request', { action: 'closed', pull_request: { number: 7, title: `Fixes ${issue.key}`, body: '', merged: true, html_url: 'http://gh/pr/7' } });
  assert.equal(pr.data.linked, 1);
  const full = (await a.c.get(`/api/issues/${issue.id}`)).data;
  assert.equal(full.issue.status, 'done');
  assert.equal(full.comments.filter((c) => c.body.includes('🔗')).length, 2);
  const nores = await fetch(`${ctx.base}/api/integrations/github/${crypto.randomUUID()}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
  assert.equal(nores.status, 404);
});

test('CSV import maps columns, statuses, assignees; reports row errors', async () => {
  const csv = `name,state,priority,difficulty,points,assignee,labels,due date\n"Fix, the login",In Review,high,M,3,${b.email},auth;bug,2026-12-01\nSecond task,Todo,urgent,XL,8,,,\n,,,,,,,\nBad status,Nope,none,,,,,\n`;
  const r = await a.c.raw('POST', `/api/projects/${project.id}/import/csv`, csv, { 'content-type': 'text/csv' });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.equal(r.data.created, 3);
  const issues = (await a.c.get(`/api/projects/${project.id}/issues?q=login`)).data.issues;
  const imp = issues.find((i) => i.title === 'Fix, the login');
  assert.equal(imp.status, 'review'); assert.equal(imp.assignee_id, b.user.id); assert.deepEqual(imp.labels, ['auth', 'bug']); assert.equal(imp.due_date, '2026-12-01');
  assert.equal((await b.c.raw('POST', `/api/projects/${project.id}/import/csv`, 'x', { 'content-type': 'text/csv' })).status, 400);
});

test('workspace export contains everything and is admin only', async () => {
  const ex = await a.c.get(`/api/workspaces/${a.workspace.id}/export`);
  assert.equal(ex.status, 200);
  assert.ok(ex.data.issues.length >= 4 && ex.data.projects.length === 1 && ex.data.members.length === 2);
  assert.equal((await b.c.get(`/api/workspaces/${a.workspace.id}/export`)).status, 403);
});
