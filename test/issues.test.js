import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { boot, newUser } from './helper.js';
import { outbox } from '../server/libs/mailer.js';

let ctx, a, b, project;
before(async () => {
  ctx = await boot();
  a = await newUser(ctx, 'Owner'); b = await newUser(ctx, 'Dev');
  const inv = await a.c.post(`/api/workspaces/${a.workspace.id}/invites`, { email: b.email });
  await b.c.post('/api/invites/accept', { token: inv.data.invite.token });
  project = (await a.c.post(`/api/workspaces/${a.workspace.id}/projects`, { name: 'Space Game', type: 'game' })).data.project;
});
after(async () => { await ctx.close(); });

test('create issue: sequential keys, defaults, difficulty/points', async () => {
  const r1 = await a.c.post(`/api/projects/${project.id}/issues`, { title: 'Player controller', difficulty: 'L', points: 5, estimate_h: 8, priority: 'high', status: 'greybox' });
  assert.equal(r1.status, 201, JSON.stringify(r1.data));
  assert.equal(r1.data.issue.key, `${project.key}-1`);
  assert.equal(r1.data.issue.difficulty, 'L');
  const r2 = await a.c.post(`/api/projects/${project.id}/issues`, { title: 'Second' });
  assert.equal(r2.data.issue.key, `${project.key}-2`);
  assert.equal(r2.data.issue.status, 'concept', 'defaults to first todo-category status');
});

test('validation: bad status, priority, difficulty, assignee, title', async () => {
  const base = `/api/projects/${project.id}/issues`;
  assert.equal((await a.c.post(base, { title: 'x', status: 'nope' })).status, 400);
  assert.equal((await a.c.post(base, { title: 'x', priority: 'huge' })).status, 400);
  assert.equal((await a.c.post(base, { title: 'x', difficulty: 'XXL' })).status, 400);
  assert.equal((await a.c.post(base, { title: '  ' })).status, 400);
  const outsider = await newUser(ctx);
  assert.equal((await a.c.post(base, { title: 'x', assignee_id: outsider.user.id })).status, 400);
});

test('assignment notifies assignee (in-app + email), not the actor', async () => {
  const mails = outbox.length;
  const r = await a.c.post(`/api/projects/${project.id}/issues`, { title: 'Boss fight', assignee_id: b.user.id });
  assert.equal(r.status, 201);
  const n = await b.c.get('/api/auth/notifications');
  assert.ok(n.data.notifications.find((x) => x.type === 'assigned' && x.title.includes(r.data.issue.key)));
  assert.ok(outbox.length > mails, 'email sent for assigned');
  const self = await a.c.get('/api/auth/notifications');
  assert.equal(self.data.notifications.filter((x) => x.type === 'assigned').length, 0);
});

test('update issue logs activity and status-change notifies', async () => {
  const issue = (await a.c.post(`/api/projects/${project.id}/issues`, { title: 'Level 1', assignee_id: b.user.id })).data.issue;
  const u = await b.c.patch(`/api/issues/${issue.id}`, { status: 'qa', difficulty: 'XL' });
  assert.equal(u.status, 200);
  assert.equal(u.data.issue.status, 'qa');
  const full = await a.c.get(`/api/issues/${issue.id}`);
  const act = full.data.activity.find((x) => x.action === 'updated');
  assert.equal(act.detail.status.to, 'qa');
  const an = await a.c.get('/api/auth/notifications');
  assert.ok(an.data.notifications.find((x) => x.type === 'status_changed'));
  assert.equal((await a.c.patch(`/api/issues/${issue.id}`, { status: 'bogus' })).status, 400);
});

test('subtasks, parent validation, by-key lookup, filters', async () => {
  const p = (await a.c.post(`/api/projects/${project.id}/issues`, { title: 'Parent', labels: ['art'] })).data.issue;
  const c1 = await a.c.post(`/api/projects/${project.id}/issues`, { title: 'Child', parent_id: p.id });
  assert.equal(c1.status, 201);
  assert.equal((await a.c.patch(`/api/issues/${p.id}`, { parent_id: p.id })).status, 400);
  const full = await a.c.get(`/api/issues/${p.id}`);
  assert.equal(full.data.subtasks.length, 1);
  const byKey = await a.c.get(`/api/issues/by-key/${p.key}`);
  assert.equal(byKey.data.issue.id, p.id);
  const f = await a.c.get(`/api/projects/${project.id}/issues?label=art`);
  assert.deepEqual(f.data.issues.map((i) => i.id), [p.id]);
  const q = await a.c.get(`/api/projects/${project.id}/issues?q=Boss`);
  assert.equal(q.data.issues.length, 1);
  const top = await a.c.get(`/api/projects/${project.id}/issues?parent=none&assignee=none`);
  assert.ok(top.data.issues.every((i) => !i.parent_id && !i.assignee_id));
});

test('comments: threading, @mention notifies, owner notified, resolve, permissions', async () => {
  const issue = (await a.c.post(`/api/projects/${project.id}/issues`, { title: 'Commented' })).data.issue;
  const handle = b.user.name.toLowerCase().replace(/[^a-z0-9]+/g, '.');
  const c1 = await a.c.post('/api/comments', { entityType: 'issue', entityId: issue.id, body: `hey @${handle} look` });
  assert.equal(c1.status, 201);
  const bn = await b.c.get('/api/auth/notifications');
  assert.ok(bn.data.notifications.find((x) => x.type === 'mentioned'));
  const reply = await b.c.post('/api/comments', { entityType: 'issue', entityId: issue.id, body: 'on it', parentId: c1.data.comment.id });
  assert.equal(reply.status, 201);
  const an = await a.c.get('/api/auth/notifications');
  assert.ok(an.data.notifications.find((x) => x.type === 'comment'), 'creator notified of comment');
  assert.equal((await b.c.patch(`/api/comments/${c1.data.comment.id}`, { body: 'hack' })).status, 403);
  assert.equal((await b.c.patch(`/api/comments/${c1.data.comment.id}`, { resolved: true })).status, 200);
  const list = await a.c.get(`/api/comments?entityType=issue&entityId=${issue.id}`);
  assert.equal(list.data.comments.length, 2);
  const outsider = await newUser(ctx);
  assert.equal((await outsider.c.get(`/api/comments?entityType=issue&entityId=${issue.id}`)).status, 404);
  assert.equal((await outsider.c.post('/api/comments', { entityType: 'issue', entityId: issue.id, body: 'x' })).status, 404);
});

test('reactions toggle', async () => {
  const issue = (await a.c.post(`/api/projects/${project.id}/issues`, { title: 'React' })).data.issue;
  const c = (await a.c.post('/api/comments', { entityType: 'issue', entityId: issue.id, body: 'nice' })).data.comment;
  const r1 = await b.c.post('/api/reactions', { entityType: 'comment', entityId: c.id, emoji: '🔥' });
  assert.equal(r1.data.on, true);
  const r2 = await b.c.post('/api/reactions', { entityType: 'comment', entityId: c.id, emoji: '🔥' });
  assert.equal(r2.data.on, false);
});

test('paste screenshot (PNG) and video upload, served back; bad types rejected; outsiders blocked', async () => {
  const issue = (await a.c.post(`/api/projects/${project.id}/issues`, { title: 'Attach' })).data.issue;
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
  const up = await a.c.raw('POST', `/api/attachments?entityType=issue&entityId=${issue.id}&filename=shot.png`, new Uint8Array(png), { 'content-type': 'image/png' });
  assert.equal(up.status, 201, JSON.stringify(up.data));
  assert.equal(up.data.attachment.kind, 'image');
  const got = await fetch(ctx.base + up.data.attachment.url, { headers: { cookie: a.c.cookie } });
  assert.equal(got.status, 200);
  assert.equal(got.headers.get('content-type'), 'image/png');
  assert.equal(Buffer.from(await got.arrayBuffer()).length, png.length);
  const vid = await a.c.raw('POST', `/api/attachments?entityType=issue&entityId=${issue.id}&filename=clip.mp4`, new Uint8Array(Buffer.alloc(2048, 1)), { 'content-type': 'video/mp4' });
  assert.equal(vid.data.attachment.kind, 'video');
  const bad = await a.c.raw('POST', `/api/attachments?entityType=issue&entityId=${issue.id}&filename=x.html`, new Uint8Array(Buffer.from('<script>')), { 'content-type': 'text/html' });
  assert.equal(bad.status, 415);
  const outsider = await newUser(ctx);
  const noAcc = await fetch(ctx.base + up.data.attachment.url, { headers: { cookie: outsider.c.cookie } });
  assert.equal(noAcc.status, 404);
  const full = await a.c.get(`/api/issues/${issue.id}`);
  assert.equal(full.data.attachments.length, 2);
});

test('cycles: stats, completing rolls over open issues', async () => {
  const c1 = (await a.c.post(`/api/projects/${project.id}/cycles`, { name: 'Sprint 1', start_date: '2026-01-01', end_date: '2026-01-14' })).data.cycle;
  const c2 = (await a.c.post(`/api/projects/${project.id}/cycles`, { name: 'Sprint 2', start_date: '2026-01-15', end_date: '2026-01-28' })).data.cycle;
  const done = (await a.c.post(`/api/projects/${project.id}/issues`, { title: 'done', cycle_id: c1.id, points: 3, status: 'shipped' })).data.issue;
  const open = (await a.c.post(`/api/projects/${project.id}/issues`, { title: 'open', cycle_id: c1.id, points: 5 })).data.issue;
  const st = await a.c.get(`/api/cycles/${c1.id}/stats`);
  assert.equal(st.data.stats.pointsDone, 3); assert.equal(st.data.stats.points, 8);
  assert.equal((await a.c.patch(`/api/cycles/${c1.id}`, { status: 'completed' })).status, 200);
  assert.equal((await a.c.get(`/api/issues/${open.id}`)).data.issue.cycle_id, c2.id);
  assert.equal((await a.c.get(`/api/issues/${done.id}`)).data.issue.cycle_id, c1.id);
  const vel = await a.c.get(`/api/projects/${project.id}/velocity`);
  assert.equal(vel.data.velocity[0].pointsDone, 3);
});

test('time tracking, links, milestones, roadmap, workload', async () => {
  const i1 = (await a.c.post(`/api/projects/${project.id}/issues`, { title: 'T1', due_date: '2026-03-01', estimate_h: 4, points: 2, assignee_id: b.user.id })).data.issue;
  const i2 = (await a.c.post(`/api/projects/${project.id}/issues`, { title: 'T2' })).data.issue;
  const t = await b.c.post(`/api/issues/${i1.id}/time`, { hours: 1.5, note: 'prototype' });
  assert.equal(t.data.issue.spent_h, 1.5);
  assert.equal((await b.c.post(`/api/issues/${i1.id}/time`, { hours: -1 })).status, 400);
  const l = await a.c.post(`/api/issues/${i1.id}/links`, { toId: i2.id, kind: 'blocks' });
  assert.equal(l.status, 201);
  assert.equal((await a.c.post(`/api/issues/${i1.id}/links`, { toId: i1.id })).status, 400);
  const ms = await a.c.post(`/api/projects/${project.id}/milestones`, { name: 'Vertical Slice', due_date: '2026-06-01' });
  await a.c.patch(`/api/issues/${i1.id}`, { milestone_id: ms.data.milestone.id });
  const mlist = await a.c.get(`/api/projects/${project.id}/milestones`);
  assert.equal(mlist.data.milestones[0].total, 1);
  const road = await a.c.get(`/api/projects/${project.id}/roadmap`);
  assert.ok(road.data.issues.find((x) => x.id === i1.id));
  const wl = await a.c.get(`/api/projects/${project.id}/workload`);
  assert.ok(wl.data.workload.find((w) => w.assignee_id === b.user.id).estimate_h >= 4);
});

test('guests are read-only; non-members cannot see issues', async () => {
  const g = await newUser(ctx, 'Guest');
  const inv = await a.c.post(`/api/workspaces/${a.workspace.id}/invites`, { email: g.email, role: 'guest' });
  await g.c.post('/api/invites/accept', { token: inv.data.invite.token });
  assert.equal((await g.c.get(`/api/projects/${project.id}/issues`)).status, 200);
  assert.equal((await g.c.post(`/api/projects/${project.id}/issues`, { title: 'nope' })).status, 403);
  const outsider = await newUser(ctx);
  assert.equal((await outsider.c.get(`/api/projects/${project.id}/issues`)).status, 404);
});

test('delete: only creator/admin', async () => {
  const issue = (await a.c.post(`/api/projects/${project.id}/issues`, { title: 'to delete' })).data.issue;
  assert.equal((await b.c.del(`/api/issues/${issue.id}`)).status, 403);
  assert.equal((await a.c.del(`/api/issues/${issue.id}`)).status, 200);
  assert.equal((await a.c.get(`/api/issues/${issue.id}`)).status, 404);
});
