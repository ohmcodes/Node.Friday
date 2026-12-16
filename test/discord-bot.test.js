import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';

let ctx, helper, config, a, b, project, fake;
const calls = [];
const keys = () => { const k = crypto.generateKeyPairSync('ed25519'); return { ...k, hex: k.publicKey.export({ type: 'spki', format: 'der' }).subarray(-32).toString('hex') }; };
const studio = keys(), admin = keys();
const ME = '111111111111111111', STRANGER = '999999999999999999', MAINTAINER = '222222222222222222';

before(async () => {
  fake = http.createServer((req, res) => {
    let d = ''; req.on('data', (c) => (d += c));
    req.on('end', () => {
      calls.push({ method: req.method, url: req.url, auth: req.headers.authorization, body: JSON.parse(d || 'null') });
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify(req.url === '/api/v10/applications/@me' ? { id: '123456789', verify_key: studio.hex } : { id: '555' }));
    });
  });
  await new Promise((r) => fake.listen(0, r));
  helper = await import('./helper.js');
  ctx = await helper.boot();
  ({ config } = await import('../server/libs/config.js'));
  Object.assign(config, { discordApiBase: `http://127.0.0.1:${fake.address().port}` });
  a = await helper.newUser(ctx, 'Bot User');
  b = await helper.newUser(ctx, 'Other');
  project = (await a.c.post(`/api/workspaces/${a.workspace.id}/projects`, { name: 'Game' })).data.project;
});
after(async () => { Object.assign(config, { discordApiBase: '', discordAppId: '', discordBotToken: '', discordPublicKey: '', discordAdminIds: [] }); await ctx.close(); fake.close(); });

async function send(path, key, payload, { age = 0, tamper = false } = {}) {
  const body = JSON.stringify(payload), ts = String(Math.floor(Date.now() / 1000) - age);
  const sig = crypto.sign(null, Buffer.from(ts + body), key.privateKey).toString('hex');
  return fetch(`${ctx.base}${path}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-signature-ed25519': sig, 'x-signature-timestamp': ts }, body: tamper ? body.replace('1', '3') : body });
}
const command = (discordId, name, sub, options = {}) => ({ type: 2, member: { user: { id: discordId } }, data: { name, options: [{ type: 1, name: sub, options: Object.entries(options).map(([n, value]) => ({ name: n, value })) }] } });
const workspacePath = () => `/api/discord/interactions/${a.workspace.id}`;
async function cmd(discordId, sub, options) {
  const out = await (await send(workspacePath(), studio, command(discordId, 'friday', sub, options))).json();
  assert.equal(out.data.flags & 64, 64, 'replies are private');
  return out.data.content;
}
const code = async () => (await a.c.post(`/api/workspaces/${a.workspace.id}/discord/link-code`)).data.code;

test('only the workspace owner connects its bot, and the token never comes back', async () => {
  const url = `/api/workspaces/${a.workspace.id}/discord/bot`;
  assert.equal((await b.c.put(url, { token: 'x'.repeat(40) })).status, 404);
  const done = await a.c.put(url, { token: 'studio-bot-token.abcdefghij.klmnop' });
  assert.equal(done.status, 200, JSON.stringify(done.data));
  assert.equal(calls.at(-1).url, '/api/v10/applications/123456789/commands');
  for (const path of [`/api/workspaces/${a.workspace.id}/discord`, `/api/workspaces/${a.workspace.id}`, '/api/auth/me']) {
    const seen = JSON.stringify((await a.c.get(path)).data);
    assert.ok(!seen.includes('studio-bot-token') && !seen.includes('discord_bot'), path);
  }
});

test('only requests signed by that bot are accepted', async () => {
  assert.deepEqual(await (await send(workspacePath(), studio, { type: 1 })).json(), { type: 1 });
  assert.equal((await send(workspacePath(), admin, { type: 1 })).status, 401);
  assert.equal((await send(workspacePath(), studio, { type: 1 }, { tamper: true })).status, 401);
  assert.equal((await send(workspacePath(), studio, { type: 1 }, { age: 3600 })).status, 401);
  assert.equal((await send(`/api/discord/interactions/${b.workspace.id}`, studio, { type: 1 })).status, 404);
});

test('linking needs a one-time code, and commands stay inside the workspace', async () => {
  assert.match(await cmd(ME, 'tasks'), /Link your account first/);
  assert.match(await cmd(ME, 'link', { code: 'nope' }), /wrong or expired/);
  const mine = await code();
  assert.match(await cmd(ME, 'link', { code: mine }), /Linked to Bot User/);
  assert.match(await cmd(STRANGER, 'link', { code: mine }), /wrong or expired/);

  assert.match(await cmd(ME, 'create', { project: project.key, title: 'From Discord', priority: 'high' }), /From Discord/);
  const ref = `${project.key}-1`;
  assert.match(await cmd(ME, 'status', { task: ref, status: 'nonsense' }), /Statuses here/);
  assert.match(await cmd(ME, 'status', { task: ref, status: 'done' }), /Shipped/);
  assert.match(await cmd(ME, 'comment', { task: ref, text: 'shipped' }), /Comment added/);
  assert.match(await cmd(ME, 'assign', { task: ref, user: STRANGER }), /not linked/);
  assert.match(await cmd(ME, 'assign', { task: ref, user: ME }), /Assigned/);
  assert.match(await cmd(STRANGER, 'view', { task: ref }), /Link your account/);
});

test('linked members get private notifications from their workspace bot', async () => {
  const { notify } = await import('../server/functions/notify.js');
  calls.length = 0;
  await notify(a.user.id, { type: 'assigned', title: 'GAME-1: assigned to you', body: 'details', url: '/#/issue/x', workspaceId: a.workspace.id });
  await new Promise((r) => setTimeout(r, 200));
  assert.deepEqual(calls.map((c) => c.url), ['/api/v10/users/@me/channels', '/api/v10/channels/555/messages']);
  assert.equal(calls[0].body.recipient_id, ME);
  assert.equal(calls[0].auth, 'Bot studio-bot-token.abcdefghij.klmnop');
});

test('removing the bot drops the endpoint and the links', async () => {
  assert.equal((await a.c.del(`/api/workspaces/${a.workspace.id}/discord/bot`)).status, 200);
  assert.equal((await send(workspacePath(), studio, { type: 1 })).status, 404);
});

test('admin bot answers only the maintainer and only reads', async () => {
  const path = '/api/discord/interactions';
  assert.equal((await send(path, admin, { type: 1 })).status, 404, 'off until configured');
  Object.assign(config, { discordAppId: '1', discordBotToken: 'admin-token', discordPublicKey: admin.hex, discordAdminIds: [MAINTAINER] });
  const ask = async (who, sub, o) => (await (await send(path, admin, command(who, 'friday-admin', sub, o))).json()).data.content;
  assert.match(await ask(ME, 'stats'), /Only the server maintainer/);
  assert.match(await ask(MAINTAINER, 'stats'), /Accounts: \d+/);
  assert.match(await ask(MAINTAINER, 'user', { email: a.user.email }), /Bot User/);
  assert.equal(await ask(MAINTAINER, 'user', { email: '%' }), 'No account matches.');
  assert.equal((await send(path, studio, { type: 1 })).status, 401);
});
