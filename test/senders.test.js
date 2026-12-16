import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';

let ctx, helper, config, a, b, smtp, port;
const mails = [];

before(async () => {
  // A very small SMTP server: enough for nodemailer to log in and hand over a message.
  smtp = net.createServer((s) => {
    let data = false, buf = '', login = '', body = '';
    s.write('220 test\r\n');
    s.on('data', (c) => {
      buf += c;
      let i;
      while ((i = buf.indexOf('\r\n')) >= 0) {
        const line = buf.slice(0, i); buf = buf.slice(i + 2);
        if (data) { if (line === '.') { data = false; mails.push({ login, body }); body = ''; s.write('250 ok\r\n'); } else body += `${line}\n`; continue; }
        if (/^EHLO/i.test(line)) s.write('250-test\r\n250 AUTH PLAIN\r\n');
        else if (/^AUTH PLAIN /i.test(line)) { login = Buffer.from(line.split(' ')[2], 'base64').toString(); s.write('235 ok\r\n'); }
        else if (/^DATA/i.test(line)) { data = true; s.write('354 go\r\n'); }
        else if (/^QUIT/i.test(line)) s.end('221 bye\r\n');
        else s.write('250 ok\r\n');
      }
    });
  });
  await new Promise((r) => smtp.listen(0, '127.0.0.1', r));
  port = smtp.address().port;
  helper = await import('./helper.js');
  ctx = await helper.boot();
  ({ config } = await import('../server/libs/config.js'));
  a = await helper.newUser(ctx, 'Owner');
  b = await helper.newUser(ctx, 'Outsider');
});
after(async () => { await ctx.close(); smtp.close(); });

const url = (kind = '') => `/api/workspaces/${a.workspace.id}/senders${kind}`;
const settle = () => new Promise((r) => setTimeout(r, 300));

test('only the owner sets the SMTP account; the password is never returned', async () => {
  const settings = { host: '127.0.0.1', port, user: 'studio', pass: 'studio-smtp-secret', from: 'Studio <no-reply@studio.test>' };
  assert.equal((await b.c.put(url('/email'), settings)).status, 404);
  assert.equal((await a.c.put(url('/email'), { ...settings, from: 'nope' })).status, 400);
  assert.equal((await a.c.put(url('/email'), settings)).status, 200);
  for (const path of [url(), `/api/workspaces/${a.workspace.id}`, '/api/auth/me']) assert.ok(!JSON.stringify((await a.c.get(path)).data).includes('studio-smtp-secret'), path);
  assert.equal((await a.c.put(url('/email'), { ...settings, pass: '', host: 'other.example' })).status, 400, 'the password is not reused for another server');
  assert.equal((await a.c.post(url('/email/test'))).status, 200);
  assert.match(mails.at(-1).login, /studio-smtp-secret/);
});

test('notifications and invitations go through it, without private message text', async () => {
  const { notify } = await import('../server/functions/notify.js');
  mails.length = 0;
  await a.c.patch('/api/auth/me', { notifications: { dm: { email: true } } });
  await notify(a.user.id, { type: 'dm', title: 'New message', body: 'the secret plan', url: '/#/chat', workspaceId: a.workspace.id });
  await settle();
  assert.equal(mails.length, 1);
  assert.ok(!mails[0].body.includes('secret plan'), 'direct message text stays off the owner mail server');

  await a.c.post(`/api/workspaces/${a.workspace.id}/invites`, { email: 'new-person@test.dev', role: 'member' });
  await settle();
  assert.equal(mails.length, 2);
  const { get } = await import('../server/libs/db.js');
  assert.equal(get('SELECT shared FROM invites WHERE email=?', 'new-person@test.dev').shared, 1, 'an owner-run mail server cannot prove who owns an inbox');
});

test('Twilio settings are validated and server texts are not spent on workspaces', async () => {
  assert.equal((await a.c.put(url('/sms'), { sid: 'nope', token: 't', from: '+15550000000' })).status, 400);
  const saved = await a.c.put(url('/sms'), { sid: `AC${'a'.repeat(32)}`, token: 'twilio-secret-token', from: '+15550000000' });
  assert.equal(saved.status, 200);
  assert.ok(!JSON.stringify(saved.data).includes('twilio-secret-token'));
  await a.c.del(url('/sms'));
  const { workspaceSms } = await import('../server/functions/senders.js');
  Object.assign(config.twilio, { sid: 'ACserver', token: 'x', from: '+1' });
  try { assert.deepEqual(await workspaceSms(a.workspace.id, '+15551112222', 'hi'), { delivered: false }); } finally { Object.assign(config.twilio, { sid: '', token: '', from: '' }); }
});
