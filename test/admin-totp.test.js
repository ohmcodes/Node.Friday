// Its own file (so its own process): the admin lockout counts failed tries across a whole process.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { boot } from './helper.js';
import { config } from '../server/libs/config.js';
import { totpAt } from '../server/libs/security.js';

const ADMIN_KEY = 'test-admin-key-0123456789abcdef';
let ctx;
before(async () => { ctx = await boot(); });
after(async () => { await ctx.close(); });

async function withConfig(changes, fn) {
  const old = Object.fromEntries(Object.keys(changes).map((k) => [k, config[k]]));
  Object.assign(config, changes);
  try { await fn(); } finally { Object.assign(config, old); }
}

test('admin authenticator: one-time QR setup, move to another device, reset', async () => {
  const admin = ctx.client();
  const act = (url, body, cookie = '') => admin.raw('POST', `/api/admin${url}`, body, { 'x-friday-admin': '1', ...(cookie && { cookie }) });
  const { resetSecret } = await import('../server/functions/admin-totp.js');
  const { run } = await import('../server/libs/db.js');
  const nextStep = () => run("DELETE FROM scheduled_flags WHERE key LIKE 'admin_totp_step:%'"); // stands in for waiting 30s
  // A base64 value in .env cannot go into an authenticator: setup makes a proper one instead.
  await withConfig({ adminKey: ADMIN_KEY, adminTotpSecret: 'q8Zr+0mC1vXb9/LkT3yWn5aPd7sHf2JgQe4UiOo6RtY=' }, async () => {
    resetSecret();
    assert.equal((await act('/login', { key: 'wrong' })).status, 401, 'no QR without the key');
    const first = (await act('/login', { key: ADMIN_KEY })).data.setup;
    assert.match(first.secret, /^[A-Z2-7]{32}$/);
    assert.ok(first.qr.length > 20 && first.qr.every((l) => l.length === first.qr.length));
    const ok = await act('/login', { key: ADMIN_KEY, code: totpAt(first.secret) });
    assert.equal(ok.status, 200);
    const cookie = ok.headers.get('set-cookie').split(';')[0];
    const again = await act('/login', { key: ADMIN_KEY });
    assert.equal(again.status, 401, 'the QR is shown only until enrolled');
    assert.equal(again.data.setup, undefined);

    assert.equal((await ctx.client().raw('POST', '/api/admin/totp/move', { code: totpAt(first.secret) }, { 'x-friday-admin': '1' })).status, 401, 'needs an admin session');
    nextStep();
    assert.equal((await act('/totp/move', { code: '000000' }, cookie)).status, 400);
    const moved = (await act('/totp/move', { code: totpAt(first.secret) }, cookie)).data.setup;
    assert.notEqual(moved.secret, first.secret);
    nextStep();
    assert.equal((await act('/login', { key: ADMIN_KEY, code: totpAt(first.secret) })).status, 200, 'old device works until confirmed');
    assert.equal((await act('/totp/confirm', { code: totpAt(moved.secret) }, cookie)).status, 200);
    nextStep();
    assert.equal((await act('/login', { key: ADMIN_KEY, code: totpAt(first.secret) })).status, 401, 'old device is off');
    assert.equal((await act('/login', { key: ADMIN_KEY, code: totpAt(moved.secret) })).status, 200);

    resetSecret();
    const fresh = (await act('/login', { key: ADMIN_KEY })).data.setup;
    assert.ok(fresh && fresh.secret !== moved.secret);
  });
});
