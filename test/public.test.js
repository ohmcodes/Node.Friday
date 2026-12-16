// Public-facing behaviour: email verification, sign-up limits, maintainer console, task.md import.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { boot, newUser } from './helper.js';

let ctx, config, outbox, totpAt, parseTaskMd, parseRepo, TASK_MD_PROMPT, gh;
const ADMIN_KEY = 'test-admin-key-0123456789-abcdefgh';
const ADMIN_TOTP = 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP';
const reg = (c, email, extra = {}) => c.post('/api/auth/register', { email, name: 'Pat', password: 'password123', ...extra });
/** Change config for one test and put it back afterwards. */
const withConfig = async (patch, fn) => {
  const old = Object.fromEntries(Object.keys(patch).map((k) => [k, config[k]]));
  Object.assign(config, patch);
  try { await fn(); } finally { Object.assign(config, old); }
};

before(async () => {
  ctx = await boot();
  ({ config } = await import('../server/libs/config.js'));
  ({ outbox } = await import('../server/libs/mailer.js'));
  ({ totpAt } = await import('../server/libs/security.js'));
  ({ parseTaskMd } = await import('../server/libs/taskmd.js'));
  ({ parseRepo } = await import('../server/functions/repo-sync.js'));
  ({ TASK_MD_PROMPT } = await import('../server/functions/task-prompt.js'));
  // Stand-in for api.github.com
  gh = http.createServer((req, res) => {
    const url = req.url.split('?')[0];
    const send = (body, type = 'application/json') => { res.writeHead(200, { 'content-type': type }); res.end(body); };
    if (url === '/repos/me/game/contents/') return send(JSON.stringify([{ type: 'file', name: 'README.md', path: 'README.md' }, { type: 'file', name: 'TODO.md', path: 'TODO.md' }]));
    if (url === '/repos/me/game/contents/TODO.md') return send('- [ ] From GitHub\n', 'text/plain');
    res.writeHead(404); res.end('{}');
  });
  await new Promise((r) => gh.listen(0, r));
});
after(async () => { gh.close(); await ctx.close(); });

test('email verification: required sign-up gets no session, can resend signed out, link unlocks login', async () => {
  await withConfig({ requireEmailVerify: true }, async () => {
    const c = ctx.client();
    const r = await reg(c, 'verify@example.org');
    assert.equal(r.status, 201);
    assert.equal(r.data.verificationRequired, true);
    assert.equal(c.cookie, '');
    const login = await c.post('/api/auth/login', { email: 'verify@example.org', password: 'password123' });
    assert.equal(login.status, 403);
    assert.equal(login.data.code, 'email_unverified');
    const before_ = outbox.length;
    assert.equal((await c.post('/api/auth/resend-verification', { email: 'verify@example.org' })).status, 200);
    assert.equal(outbox.length, before_, 'a second mail within a minute is suppressed');
    assert.equal((await c.post('/api/auth/resend-verification', { email: 'nobody@example.org' })).status, 200);
    assert.equal((await c.post('/api/auth/verify', { token: r.data._verifyToken })).status, 200);
    assert.equal((await c.post('/api/auth/login', { email: 'verify@example.org', password: 'password123' })).status, 200);
  });
});

test('an invite link copied by hand does not count as a verified inbox', async () => {
  const owner = await newUser(ctx);
  const inv = await owner.c.post(`/api/workspaces/${owner.workspace.id}/invites`, { email: 'copied@example.org', returnLink: true });
  const r = await reg(ctx.client(), 'copied@example.org', { inviteToken: inv.data.invite.token });
  assert.equal(r.data.user.emailVerified, false);
});

test('sign-up limits: honeypot, password length, disposable mail, modes and per-network caps', async () => {
  assert.equal((await reg(ctx.client(), 'bot@example.org', { website: 'http://spam' })).status, 400);
  assert.equal((await reg(ctx.client(), 'long@example.org', { password: 'x'.repeat(200) })).status, 400);
  assert.equal((await reg(ctx.client(), 'a@mailinator.com')).status, 400);
  await withConfig({ registration: 'invite' }, async () => assert.equal((await reg(ctx.client(), 'b@example.org')).status, 403));
  await withConfig({ allowedEmailDomains: ['studio.com'] }, async () => assert.equal((await reg(ctx.client(), 'c@example.org')).status, 403));
  await withConfig({ signupsPerIpHour: 1 }, async () => assert.equal((await reg(ctx.client(), 'd@example.org')).status, 429));
});

test('workspace and storage caps', async () => {
  const u = await newUser(ctx);
  await withConfig({ maxWorkspacesPerUser: 1 }, async () => assert.equal((await u.c.post('/api/workspaces', { name: 'Two' })).status, 403));
});

test('task.md parser reads the prompted format and plain lists', () => {
  const p = parseTaskMd(TASK_MD_PROMPT.slice(TASK_MD_PROMPT.indexOf('EXAMPLE')));
  assert.deepEqual(p.milestones.map((m) => [m.name, m.due_date]), [['Vertical slice', '2027-02-01'], ['Public demo', null]]);
  const by = Object.fromEntries(p.tasks.map((t) => [t.title, t]));
  assert.equal(by['Add player movement'].category, 'done');
  const roll = by['Build the dodge roll'];
  assert.deepEqual([roll.category, roll.priority, roll.difficulty, roll.labels], ['started', 'high', 'S', ['combat', 'Gameplay']]);
  assert.match(roll.description, /Invulnerable/);
  assert.equal(by['Tune roll distance'].parentKey, roll.key);
  assert.equal(by['Fix camera clipping through walls'].kind, 'bug');
  const plain = parseTaskMd('# X\n## In Progress\n- Ship it\n## Done\n- Start\n```\n- not a task\n```\n');
  assert.deepEqual(plain.tasks.map((t) => [t.title, t.category]), [['Ship it', 'started'], ['Start', 'done']]);
});

test('repository addresses: GitHub only', () => {
  assert.equal(parseRepo('https://github.com/me/game.git').repo, 'game');
  for (const bad of ['http://127.0.0.1/a/b', 'https://evil.com/github.com/a/b', 'me/..', 'file:///c:/x']) assert.throws(() => parseRepo(bad), bad);
});

test('task.md import: preview, create, then only file changes move tasks', async () => {
  const u = await newUser(ctx);
  const p = (await u.c.post(`/api/workspaces/${u.workspace.id}/projects`, { name: 'Imp', type: 'web' })).data.project;
  const v1 = '## Alpha\n- [ ] One\n  - [ ] One a\n- [ ] Two\n';
  assert.equal((await u.c.post(`/api/projects/${p.id}/tasksmd/preview`, { content: v1 })).data.tasks.length, 3);
  assert.equal((await u.c.post(`/api/projects/${p.id}/tasksmd/import`, { content: v1 })).data.created, 3);
  const list = async () => (await u.c.get(`/api/projects/${p.id}/issues`)).data.issues;
  const two = (await list()).find((i) => i.title === 'Two');
  await u.c.patch(`/api/issues/${two.id}`, { status: 'review' }); // moved by hand in Friyay
  const again = (await u.c.post(`/api/projects/${p.id}/tasksmd/import`, { content: v1.replace('[ ] One\n', '[x] One\n') })).data;
  assert.deepEqual([again.created, again.updated, again.unchanged], [0, 1, 2]);
  const after_ = await list();
  assert.equal(after_.find((i) => i.title === 'One').status, 'done');
  assert.equal(after_.find((i) => i.title === 'Two').status, 'review', 'hand move is kept');
  assert.equal(after_.find((i) => i.title === 'One a').parent_id, after_.find((i) => i.title === 'One').id);
});

test('task.md import from a linked GitHub repository', async () => {
  const u = await newUser(ctx);
  const p = (await u.c.post(`/api/workspaces/${u.workspace.id}/projects`, { name: 'Gh', type: 'game' })).data.project;
  await withConfig({ githubApiUrl: `http://127.0.0.1:${gh.address().port}` }, async () => {
    assert.equal((await u.c.put(`/api/projects/${p.id}/repo`, { url: 'https://github.com/me/game' })).status, 200);
    const r = await u.c.post(`/api/projects/${p.id}/tasksmd/preview`, {});
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(r.data.file, 'TODO.md');
    assert.equal(r.data.tasks[0].title, 'From GitHub');
  });
});

test('claude.md: public, points at this server, holds no secrets', async () => {
  const c = ctx.client();
  const page = await c.get('/claude.md');
  assert.equal(page.status, 200);
  assert.ok(page.data.includes(`${config.baseUrl}/claude/friday_boards.py`));
  assert.ok(page.data.includes('task.md') && !page.data.includes('plugins/python') && !page.data.includes(config.secret));
  assert.match((await c.get('/claude/friday_boards.py')).data, /class Friday/);
});

test('admin console: off by default, key + one-time code, view-as is read-only, ban and delete', async () => {
  const admin = ctx.client();
  const act = (method, url, body) => admin.raw(method, `/api/admin${url}`, body, { 'x-friday-admin': '1' });
  assert.equal((await act('POST', '/login', {})).status, 404);
  await withConfig({ adminKey: ADMIN_KEY, adminTotpSecret: 'q8Zr+0mC1vXb9/LkT3yWn5aPd7sHf2JgQe4UiOo6RtY=' }, async () => {
    const bad = await act('POST', '/login', {});
    assert.equal(bad.status, 404, 'a base64 secret cannot be added to an authenticator');
  });
  await withConfig({ adminKey: ADMIN_KEY, adminTotpSecret: ADMIN_TOTP }, async () => {
    const victim = await newUser(ctx, 'Victim');
    assert.equal((await victim.c.get('/api/admin/users')).status, 401, 'a signed-in user is not an admin');
    const { adminSetupNotice } = await import('../server/functions/admin-qr.js');
    assert.match(adminSetupNotice(), /Scan with your authenticator/);
    const code = totpAt(ADMIN_TOTP);
    assert.equal((await act('POST', '/login', { key: ADMIN_KEY, code: '000000' })).status, 401);
    assert.equal((await act('POST', '/login', { key: 'wrong', code })).status, 401);
    const ok = await act('POST', '/login', { key: ADMIN_KEY, code });
    assert.equal(ok.status, 200);
    assert.equal(adminSetupNotice(), '', 'the QR stops printing once used');
    const adminCookie = ok.headers.get('set-cookie').split(';')[0];
    assert.equal((await act('POST', '/login', { key: ADMIN_KEY, code })).status, 401, 'codes work once');
    const as = (method, url, body, cookie = adminCookie) => ctx.client().raw(method, url, body, { cookie, 'x-friday-admin': '1' });

    const found = await as('GET', `/api/admin/users?q=${encodeURIComponent(victim.email)}`);
    assert.equal(found.data.users.length, 1);
    const id = victim.user.id;
    assert.equal((await as('GET', `/api/admin/users/${id}`)).status, 200);

    const view = await as('POST', `/api/admin/users/${id}/view-as`, {});
    const viewCookie = view.headers.get('set-cookie').split(';')[0];
    const both = `${adminCookie}; ${viewCookie}`;
    const me = await as('GET', '/api/auth/me', undefined, both);
    assert.equal(me.data.viewingAs, true);
    assert.equal(me.data.user.id, id);
    assert.equal((await as('POST', '/api/workspaces', { name: 'x' }, both)).status, 403);
    assert.equal((await as('GET', '/api/auth/me', undefined, viewCookie)).status, 401, 'view cookie alone is useless');

    assert.equal((await as('POST', `/api/admin/users/${id}/ban`, { reason: 'spam' })).status, 200);
    assert.equal((await victim.c.get('/api/auth/me')).status, 401);
    assert.equal((await ctx.client().post('/api/auth/login', { email: victim.email, password: 'password123' })).status, 403);

    assert.equal((await as('DELETE', `/api/admin/users/${id}`, { confirmEmail: 'nope@x.y' })).status, 400);
    const del = await as('DELETE', `/api/admin/users/${id}`, { confirmEmail: victim.email });
    assert.equal(del.status, 200, JSON.stringify(del.data));
    assert.equal(del.data.workspacesDeleted, 1);
    assert.equal((await as('GET', `/api/admin/users/${id}`)).status, 404);
  });
});
