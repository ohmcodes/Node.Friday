import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';
import { boot, newUser } from './helper.js';

let ctx, a, b, project;
before(async () => {
  ctx = await boot();
  a = await newUser(ctx, 'Lead'); b = await newUser(ctx, 'Dev');
  const inv = await a.c.post(`/api/workspaces/${a.workspace.id}/invites`, { email: b.email });
  await b.c.post('/api/invites/accept', { token: inv.data.invite.token });
  project = (await a.c.post(`/api/workspaces/${a.workspace.id}/projects`, { name: 'Studio Game' })).data.project;
});
after(async () => { await ctx.close(); });
const W = () => a.workspace.id;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

test('docs: templates, create, edit conflict detection, tree, mention notify', async () => {
  const t = await a.c.get('/api/docs/templates');
  assert.ok(t.data.templates.find((x) => x.id === 'gdd'));
  const d = await a.c.post(`/api/workspaces/${W()}/docs`, { template: 'gdd', projectId: project.id });
  assert.equal(d.status, 201);
  assert.ok(d.data.doc.body.includes('Design pillars'));
  const handle = b.user.name.toLowerCase().replace(/[^a-z0-9]+/g, '.');
  const up = await a.c.patch(`/api/docs/${d.data.doc.id}`, { body: `# GDD\nping @${handle}`, baseUpdatedAt: d.data.doc.updated_at });
  assert.equal(up.status, 200);
  assert.ok((await b.c.get('/api/auth/notifications')).data.notifications.find((n) => n.type === 'mentioned' && n.title.includes('Game Design')));
  const stale = await b.c.patch(`/api/docs/${d.data.doc.id}`, { body: 'overwrite', baseUpdatedAt: d.data.doc.updated_at });
  assert.equal(stale.status, 409);
  const child = await a.c.post(`/api/workspaces/${W()}/docs`, { template: 'retro', parentId: d.data.doc.id });
  assert.equal((await a.c.get(`/api/docs/${d.data.doc.id}`)).data.children.length, 1);
  assert.equal((await a.c.post(`/api/workspaces/${W()}/docs`, { template: 'zzz' })).status, 400);
  assert.equal((await newUser(ctx).then((o) => o.c.get(`/api/docs/${child.data.doc.id}`))).status, 404);
});

test('asset pipeline: stage moves notify owner; validation', async () => {
  const as = await a.c.post(`/api/projects/${project.id}/assets`, { name: 'Hero', kind: 'character', owner_id: b.user.id });
  assert.equal(as.status, 201);
  assert.equal((await a.c.post(`/api/projects/${project.id}/assets`, { name: 'x', stage: 'nope' })).status, 400);
  const mv = await a.c.patch(`/api/assets/${as.data.asset.id}`, { stage: 'rigging', meta: { polycount: 12000 } });
  assert.equal(mv.data.asset.stage, 'rigging');
  assert.equal(mv.data.asset.meta.polycount, 12000);
  assert.ok((await b.c.get('/api/auth/notifications')).data.notifications.find((n) => n.title.includes('Hero')));
  const list = await a.c.get(`/api/projects/${project.id}/assets?stage=rigging`);
  assert.equal(list.data.assets.length, 1);
});

test('builds: failed build notifies admins and can open an issue', async () => {
  const r = await b.c.post(`/api/projects/${project.id}/builds`, { version: '0.3.1', platform: 'switch', engine: 'unity', status: 'failed', notes: 'shader compile error', createIssue: true });
  assert.equal(r.status, 201);
  assert.equal(r.data.issue.kind, 'bug');
  assert.ok((await a.c.get('/api/auth/notifications')).data.notifications.find((n) => n.type === 'build_failed'));
  assert.equal((await a.c.post(`/api/projects/${project.id}/builds`, { version: '1', status: 'weird' })).status, 400);
  assert.equal((await a.c.get(`/api/projects/${project.id}/builds`)).data.builds.length, 1);
});

test('plugin bug report: creates bug issue with context, log, screenshot', async () => {
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
  const tok = (await a.c.post('/api/auth/tokens', { name: 'unity' })).data.token;
  const plugin = ctx.client(); plugin.useToken(tok);
  const r = await plugin.post(`/api/projects/${project.id}/bug-report`, { title: 'NullReference in Player.Update', severity: 'critical', engine: 'Unity', platform: 'Windows', buildVersion: '0.3.1', scene: 'Level_02', log: 'NullReferenceException\n at Player.Update', screenshotBase64: png });
  assert.equal(r.status, 201);
  assert.equal(r.data.issue.priority, 'urgent');
  assert.ok(r.data.issue.labels.includes('unity'));
  assert.ok(r.data.issue.description.includes('Level_02'));
  const full = await a.c.get(`/api/issues/${r.data.issue.id}`);
  assert.equal(full.data.attachments.length, 1);
});

test('dashboard summarises projects and my issues', async () => {
  await a.c.post(`/api/projects/${project.id}/issues`, { title: 'Mine', assignee_id: a.user.id, priority: 'urgent', due_date: '2020-01-01' });
  const d = await a.c.get(`/api/workspaces/${W()}/dashboard`);
  const p = d.data.projects.find((x) => x.id === project.id);
  assert.ok(p.open >= 1 && p.urgent >= 1 && p.overdue >= 1 && p.bugs >= 1);
  assert.equal(p.lastBuild.version, '0.3.1');
  assert.ok(d.data.myIssues.find((i) => i.title === 'Mine'));
});

test('global search finds issues, docs, boards, projects', async () => {
  await a.c.post(`/api/workspaces/${W()}/boards`, { name: 'Zeppelin flow', kind: 'flowchart' });
  await a.c.post(`/api/projects/${project.id}/issues`, { title: 'Zeppelin physics' });
  const s = await a.c.get(`/api/workspaces/${W()}/search?q=zeppelin`);
  const types = s.data.results.map((r) => r.type);
  assert.ok(types.includes('issue') && types.includes('flowchart'));
  assert.deepEqual((await a.c.get(`/api/workspaces/${W()}/search?q=z`)).data.results, []);
  assert.equal((await newUser(ctx).then((o) => o.c.get(`/api/workspaces/${W()}/search?q=zeppelin`))).status, 404);
});

test('automations: status change rule assigns + comments, loops guarded', async () => {
  const rule = await a.c.post(`/api/projects/${project.id}/automations`, { name: 'QA handoff', trigger: 'status_changed', conditions: { to_status: 'qa' }, actions: [{ type: 'assign', userId: b.user.id }, { type: 'comment', body: 'Ready for QA' }] });
  assert.equal(rule.status, 201);
  assert.equal((await b.c.post(`/api/projects/${project.id}/automations`, { name: 'x', trigger: 'issue.created', actions: [{ type: 'comment', body: 'x' }] })).status, 403, 'members cannot create rules');
  assert.equal((await a.c.post(`/api/projects/${project.id}/automations`, { name: 'bad', trigger: 'nope', actions: [] })).status, 400);
  const issue = (await a.c.post(`/api/projects/${project.id}/issues`, { title: 'Auto me' })).data.issue;
  await a.c.patch(`/api/issues/${issue.id}`, { status: 'qa' });
  await wait(150);
  const full = await a.c.get(`/api/issues/${issue.id}`);
  assert.equal(full.data.issue.assignee_id, b.user.id);
  assert.ok(full.data.comments.find((c) => c.body.includes('Ready for QA')));
  // self-referential rule must not loop forever
  await a.c.post(`/api/projects/${project.id}/automations`, { name: 'loop', trigger: 'issue.updated', actions: [{ type: 'set', field: 'priority', value: 'high' }] });
  const i2 = (await a.c.post(`/api/projects/${project.id}/issues`, { title: 'loop test' })).data.issue;
  await a.c.patch(`/api/issues/${i2.id}`, { title: 'loop test 2' });
  await wait(150);
  assert.equal((await a.c.get(`/api/issues/${i2.id}`)).data.issue.priority, 'high');
});

test('webhooks: signed delivery of events', async () => {
  const received = [];
  const srv = http.createServer((req, res) => { let d = ''; req.on('data', (c) => (d += c)); req.on('end', () => { received.push({ headers: req.headers, body: d }); res.end('ok'); }); });
  await new Promise((r) => srv.listen(0, r));
  const url = `http://127.0.0.1:${srv.address().port}/hook`;
  const wh = await a.c.post(`/api/workspaces/${W()}/webhooks`, { url, events: 'issue.*' });
  assert.equal(wh.status, 201);
  assert.equal((await a.c.post(`/api/workspaces/${W()}/webhooks`, { url: 'ftp://x' })).status, 400);
  assert.equal((await b.c.post(`/api/workspaces/${W()}/webhooks`, { url })).status, 403);
  await a.c.post(`/api/projects/${project.id}/issues`, { title: 'hooked' });
  for (let i = 0; i < 50 && !received.length; i++) await wait(50);
  assert.ok(received.length >= 1);
  const sig = crypto.createHmac('sha256', wh.data.secret).update(received[0].body).digest('hex');
  assert.equal(received[0].headers['x-friday-signature'], `sha256=${sig}`);
  assert.equal(JSON.parse(received[0].body).type, 'issue.created');
  srv.close();
});
