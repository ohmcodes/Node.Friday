import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createHistory } from '../public/js/history.js';

let ctx, helper, config, a, fake, tmp;
const captchaSeen = [];

before(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'friday-extras-'));
  fake = http.createServer((req, res) => {
    let d = ''; req.on('data', (c) => (d += c));
    req.on('end', () => { const body = new URLSearchParams(d); captchaSeen.push(Object.fromEntries(body)); res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ success: body.get('response') === 'good-token' })); });
  });
  await new Promise((r) => fake.listen(0, r));
  helper = await import('./helper.js');
  ctx = await helper.boot();
  ({ config } = await import('../server/libs/config.js'));
  Object.assign(config, { uploadDir: path.join(tmp, 'uploads'), backupDir: path.join(tmp, 'backups'), backupKeep: 2 });
  a = await helper.newUser(ctx, 'Extras User');
});
after(async () => { await ctx.close(); fake.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test('CAPTCHA guards sign-up and password reset only when keys are set', async () => {
  const register = (email, captcha) => a.c.post('/api/auth/register', { email, name: 'Human', password: 'long-enough-pw', captcha });
  Object.assign(config, { turnstileSiteKey: 'site', turnstileSecret: 'shh', turnstileVerifyUrl: `http://127.0.0.1:${fake.address().port}` });
  try {
    assert.equal((await a.c.get('/api/auth/config')).data.captchaSiteKey, 'site');
    assert.equal((await register('bot@test.dev')).status, 400);
    assert.equal((await register('bot@test.dev', 'wrong')).status, 400);
    assert.equal((await a.c.post('/api/auth/forgot', { email: a.user.email })).status, 400);
    assert.equal((await register('human@test.dev', 'good-token')).status, 201);
    assert.equal(captchaSeen.at(-1).secret, 'shh');
  } finally { Object.assign(config, { turnstileSiteKey: '', turnstileSecret: '' }); }
  assert.equal((await a.c.get('/api/auth/config')).data.captchaSiteKey, null);
});

test('upload scanner: a non-zero exit rejects the file', async () => {
  const { scanUpload } = await import('../server/functions/scan.js');
  const script = path.join(tmp, 'scan.js');
  fs.writeFileSync(script, "process.exit(require('fs').readFileSync(process.argv[2], 'utf8').includes('VIRUS') ? 1 : 0)");
  try {
    config.uploadScanCmd = `"${process.execPath}" "${script}" {file}`;
    assert.equal(await scanUpload(Buffer.from('hello')), true);
    assert.equal(await scanUpload(Buffer.from('a VIRUS')), false);
    config.uploadScanCmd = 'no-such-scanner-program';
    assert.equal(await scanUpload(Buffer.from('hello')), false, 'a missing scanner must not let files through');
  } finally { config.uploadScanCmd = ''; }
});

test('backup copies the database and uploads, and keeps the newest N', async () => {
  const { runBackup, listBackups } = await import('../server/functions/backup.js');
  fs.mkdirSync(path.join(config.uploadDir, 'ws'), { recursive: true });
  fs.writeFileSync(path.join(config.uploadDir, 'ws', 'a.txt'), 'file one');
  runBackup(new Date('2026-01-01T00:00:00Z')); runBackup(new Date('2026-01-02T00:00:00Z'));
  const last = runBackup(new Date('2026-01-03T00:00:00Z'));
  assert.equal(listBackups().length, 2);
  assert.equal(fs.readFileSync(path.join(last, 'uploads', 'ws', 'a.txt'), 'utf8'), 'file one');
  const copy = new DatabaseSync(path.join(last, 'friday.db'), { readOnly: true });
  assert.ok(copy.prepare('SELECT 1 FROM users WHERE email=?').get(a.user.email));
  copy.close();
});

test('board undo/redo restores adds, deletes and only your own fields', () => {
  const items = new Map(), sent = [];
  const h = createHistory(items, (op) => sent.push(op));
  const note = { id: 'n1', kind: 'sticky', x: 0, y: 0, text: 'hi' };
  items.set('n1', structuredClone(note)); h.record('n1', null, note);
  const before = structuredClone(items.get('n1'));
  items.get('n1').x = 50; h.record('n1', before, items.get('n1'));
  items.get('n1').text = 'typed by someone else';
  h.undo();
  assert.deepEqual([items.get('n1').x, items.get('n1').text], [0, 'typed by someone else']);
  assert.deepEqual(sent.at(-1), { op: 'update', id: 'n1', data: { x: 0 } });
  h.undo();
  assert.equal(items.has('n1'), false);
  h.redo(); h.redo();
  assert.equal(items.get('n1').x, 50);
  h.batch(() => { h.record('n1', items.get('n1'), null); items.delete('n1'); });
  h.undo();
  assert.equal(sent.at(-1).op, 'add');
  assert.equal(items.get('n1').x, 50);
  assert.equal(h.canRedo(), true);
});
