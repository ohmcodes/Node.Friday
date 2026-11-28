import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { boot, newUser } from './helper.js';
import { totpAt } from '../server/libs/security.js';
import { outbox } from '../server/libs/mailer.js';
import { smsOutbox } from '../server/libs/sms.js';

let ctx;
before(async () => { ctx = await boot(); });
after(async () => { await ctx.close(); });

test('register creates user, workspace, session; /me works', async () => {
  const { c, user, workspace } = await newUser(ctx);
  assert.ok(user.id); assert.ok(workspace.id);
  const me = await c.get('/api/auth/me');
  assert.equal(me.status, 200);
  assert.equal(me.data.user.id, user.id);
  assert.equal(me.data.workspaces[0].role, 'owner');
});

test('register validation and duplicate email', async () => {
  const c = ctx.client();
  assert.equal((await c.post('/api/auth/register', { email: 'bad', name: 'x', password: 'password123' })).status, 400);
  assert.equal((await c.post('/api/auth/register', { email: 'a@b.co', name: 'x', password: 'short' })).status, 400);
  const { email } = await newUser(ctx);
  assert.equal((await c.post('/api/auth/register', { email, name: 'x', password: 'password123' })).status, 409);
});

test('email verification flow sends mail and verifies', async () => {
  const before = outbox.length;
  const { c, verifyToken } = await newUser(ctx);
  assert.ok(outbox.length > before, 'verification email queued');
  assert.equal((await c.get('/api/auth/me')).data.user.emailVerified, false);
  assert.equal((await c.post('/api/auth/verify', { token: verifyToken })).status, 200);
  assert.equal((await c.get('/api/auth/me')).data.user.emailVerified, true);
  assert.equal((await c.post('/api/auth/verify', { token: verifyToken })).status, 400, 'token is single use');
});

test('login, wrong password, logout', async () => {
  const { email } = await newUser(ctx);
  const c = ctx.client();
  assert.equal((await c.post('/api/auth/login', { email, password: 'nope' })).status, 401);
  assert.equal((await c.post('/api/auth/login', { email, password: 'password123' })).status, 200);
  assert.equal((await c.get('/api/auth/me')).status, 200);
  await c.post('/api/auth/logout');
  assert.equal((await c.get('/api/auth/me')).status, 401);
});

test('TOTP 2FA: setup, enable, login challenge, recovery code', async () => {
  const { c, email } = await newUser(ctx);
  const setup = await c.post('/api/auth/2fa/setup');
  assert.ok(setup.data.secret && setup.data.uri.startsWith('otpauth://'));
  assert.equal((await c.post('/api/auth/2fa/enable', { code: '000000' })).status, 400);
  const en = await c.post('/api/auth/2fa/enable', { code: totpAt(setup.data.secret) });
  assert.equal(en.status, 200);
  assert.equal(en.data.recoveryCodes.length, 8);

  const c2 = ctx.client();
  const l = await c2.post('/api/auth/login', { email, password: 'password123' });
  assert.equal(l.data.twoFactorRequired, true);
  assert.equal((await c2.get('/api/auth/me')).status, 401, 'no session before 2FA');
  assert.equal((await c2.post('/api/auth/login/2fa', { challenge: l.data.challenge, code: '123456' })).status, 401);
  assert.equal((await c2.post('/api/auth/login/2fa', { challenge: l.data.challenge, code: totpAt(setup.data.secret) })).status, 200);
  assert.equal((await c2.get('/api/auth/me')).status, 200);

  const c3 = ctx.client();
  const l3 = await c3.post('/api/auth/login', { email, password: 'password123' });
  const rc = en.data.recoveryCodes[0];
  assert.equal((await c3.post('/api/auth/login/2fa', { challenge: l3.data.challenge, recoveryCode: rc })).status, 200);
  const c4 = ctx.client();
  const l4 = await c4.post('/api/auth/login', { email, password: 'password123' });
  assert.equal((await c4.post('/api/auth/login/2fa', { challenge: l4.data.challenge, recoveryCode: rc })).status, 401, 'recovery code single use');
});

test('SMS: verify phone, enable sms 2fa, login via sms code', async () => {
  const { c, email } = await newUser(ctx);
  await c.patch('/api/auth/me', { phone: '+15551230000' });
  await c.post('/api/auth/phone/send');
  const code = smsOutbox.at(-1).body.match(/\d{6}/)[0];
  assert.equal((await c.post('/api/auth/phone/verify', { code: '000000' })).status, 400);
  assert.equal((await c.post('/api/auth/phone/verify', { code })).status, 200);
  assert.equal((await c.post('/api/auth/sms-2fa', { enabled: true })).status, 200);

  const c2 = ctx.client();
  const l = await c2.post('/api/auth/login', { email, password: 'password123' });
  assert.deepEqual(l.data.methods, ['sms']);
  await c2.post('/api/auth/login/sms-code', { challenge: l.data.challenge });
  const lc = smsOutbox.at(-1).body.match(/\d{6}/)[0];
  assert.equal((await c2.post('/api/auth/login/2fa', { challenge: l.data.challenge, code: lc })).status, 200);
});

test('password reset', async () => {
  const { email } = await newUser(ctx);
  const c = ctx.client();
  const f = await c.post('/api/auth/forgot', { email });
  assert.equal((await c.post('/api/auth/reset', { token: f.data._resetToken, password: 'newpassword1' })).status, 200);
  assert.equal((await c.post('/api/auth/login', { email, password: 'password123' })).status, 401);
  assert.equal((await c.post('/api/auth/login', { email, password: 'newpassword1' })).status, 200);
  const unk = await c.post('/api/auth/forgot', { email: 'nobody@nowhere.dev' });
  assert.equal(unk.status, 200, 'does not leak account existence');
});

test('personal access tokens authenticate API calls', async () => {
  const { c } = await newUser(ctx);
  const t = await c.post('/api/auth/tokens', { name: 'mcp' });
  assert.ok(t.data.token.startsWith('fri_'));
  const bot = ctx.client(); bot.useToken(t.data.token);
  assert.equal((await bot.get('/api/auth/me')).status, 200);
  assert.equal((await bot.post('/api/auth/tokens', {})).status, 403, 'tokens cannot mint tokens');
  await c.del('/api/auth/tokens/' + t.data.id);
  assert.equal((await bot.get('/api/auth/me')).status, 401);
});

test('notification prefs are saved per user', async () => {
  const { c } = await newUser(ctx);
  await c.patch('/api/auth/me', { notifications: { comment: { email: true } }, prefs: { theme: { mode: 'dark', accent: 'rose', name: 'nord' } } });
  const me = await c.get('/api/auth/me');
  assert.equal(me.data.notificationPrefs.comment.email, true);
  assert.equal(me.data.user.prefs.theme.accent, 'rose');
});
