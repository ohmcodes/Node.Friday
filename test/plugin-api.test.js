import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs';
import { boot, newUser } from './helper.js';

let ctx, a, bot, project;
before(async () => {
  ctx = await boot();
  a = await newUser(ctx, 'Pipeline');
  project = (await a.c.post(`/api/workspaces/${a.workspace.id}/projects`, { name: 'Plugin Game' })).data.project;
  const tok = (await a.c.post('/api/auth/tokens', { name: 'blender' })).data.token;
  bot = ctx.client(); bot.useToken(tok);
});
after(async () => { await ctx.close(); });

test('Blender flow: upsert asset by name, stage update, preview upload by task key', async () => {
  const list0 = await bot.get(`/api/projects/${project.id}/assets`);
  assert.equal(list0.data.assets.find((x) => x.name === 'Rock_A'), undefined);
  await bot.post(`/api/projects/${project.id}/assets`, { name: 'Rock_A', kind: 'prop', stage: 'modeling', meta: { polycount: 900, blender: '4.2' }, path: 'C:/art/rock.blend' });
  const found = (await bot.get(`/api/projects/${project.id}/assets`)).data.assets.find((x) => x.name === 'Rock_A');
  const upd = await bot.patch(`/api/assets/${found.id}`, { stage: 'texturing', meta: { polycount: 1200 } });
  assert.equal(upd.data.asset.stage, 'texturing');
  assert.equal(upd.data.asset.meta.polycount, 1200);
  assert.equal(upd.data.asset.meta.blender, '4.2', 'meta merges');
  const issue = (await bot.post(`/api/projects/${project.id}/issues`, { title: 'Rock art' })).data.issue;
  const key = (await bot.get(`/api/issues/by-key/${issue.key}`)).data.issue.id;
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
  const up = await bot.raw('POST', `/api/attachments?entityType=issue&entityId=${key}&filename=blender-preview.png`, new Uint8Array(png), { 'content-type': 'image/png' });
  assert.equal(up.status, 201);
});

test('Unity/Unreal build hook payloads are accepted (platform/engine strings, failed -> issue)', async () => {
  const ok = await bot.post(`/api/projects/${project.id}/builds`, { version: '0.1.0', platform: 'StandaloneWindows64', engine: 'unity', status: 'passed', notes: '0 errors, 2 warnings, 120 MB, 95s', createIssue: false });
  assert.equal(ok.status, 201); assert.equal(ok.data.issue, null);
  const bad = await bot.post(`/api/projects/${project.id}/builds`, { version: '0.1.1', platform: 'Android', engine: 'unreal', status: 'failed', notes: 'link error', createIssue: true });
  assert.equal(bad.data.issue.kind, 'bug');
});

test('Web SDK: runs in a sandbox, captures console + posts a bug report to Friyay', async () => {
  const code = fs.readFileSync(new URL('../plugins/web-sdk/friday-bug-reporter.js', import.meta.url), 'utf8');
  const listeners = {};
  const win = {
    console: { log() {}, info() {}, warn() {}, error() {} }, location: { pathname: '/level/3', href: 'http://game/level/3' }, navigator: { userAgent: 'TestUA', platform: 'Win32' },
    addEventListener: (n, f) => { listeners[n] = f; }, document: { body: null, addEventListener() {} }, fetch,
  };
  win.window = win; vm.createContext(win); win.console = console; vm.runInContext(code, win);
  win.FridayReporter.init({ url: ctx.base, token: bot && (await a.c.post('/api/auth/tokens', { name: 'web' })).data.token, projectId: project.id, buildVersion: '9.9.9', widget: false });
  win.console.warn('low on memory');
  const r = await win.FridayReporter.report({ title: 'Black screen on level 3', severity: 'high' });
  assert.equal(r.issue.priority, 'high');
  assert.ok(r.issue.description.includes('low on memory'));
  assert.ok(r.issue.description.includes('/level/3'));
  assert.equal(r.issue.custom.buildVersion, '9.9.9');
});

test('plugin files exist and manifests parse', () => {
  const root = new URL('../plugins/', import.meta.url);
  JSON.parse(fs.readFileSync(new URL('unity/package.json', root), 'utf8'));
  JSON.parse(fs.readFileSync(new URL('unreal/Friday.uplugin', root), 'utf8'));
  assert.ok(fs.existsSync(new URL('blender/friday_blender/__init__.py', root)));
  assert.ok(fs.existsSync(new URL('unity/Editor/FridayWindow.cs', root)));
});
