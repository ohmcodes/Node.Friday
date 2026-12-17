// Landing page: static files, changelog endpoint and contact form.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { boot } from './helper.js';

let ctx, outbox, config;
before(async () => {
  ctx = await boot();
  ({ outbox } = await import('../server/libs/mailer.js'));
  ({ config } = await import('../server/libs/config.js'));
});
after(async () => { await ctx.close(); });

const msg = { name: 'Pat', email: 'pat@example.org', topic: 'bug', message: 'The <b>board</b> will not load.' };

test('landing page and changelog are public', async () => {
  const c = ctx.client();
  const page = await c.get('/');
  assert.equal(page.status, 200);
  assert.match(page.data, /id="contact-form"/);
  assert.match((await c.get('/portal')).data, /id="app"/);
  for (const url of ['/', '/portal']) {
    const { data } = await c.get(url);
    assert.match(data, /property="og:image" content="http[^"]+\/img\/og\.png"/);
    assert.doesNotMatch(data, /__BASE_URL__/);
  }
  assert.equal((await c.get('/img/og.png')).status, 200);
  assert.match((await c.get('/admin')).data, /admin\.js/);
  assert.match((await c.get('/welcome')).data, /id="contact-form"/); // old address redirects to /
  const log = await c.get('/api/changelog');
  assert.equal(log.status, 200);
  assert.match(log.data.markdown, /# Changelog/);
});

test('terms and privacy are public, and apps can reach the contact form', async () => {
  const c = ctx.client();
  assert.match((await c.get('/terms')).data, /<h1>Terms of Service<\/h1>/);
  assert.match((await c.get('/privacy')).data, /<h1>Privacy Policy<\/h1>/);
  assert.match((await c.get('/')).data, /!location\.hash && \/Electron/);
});

test('contact form mails the maintainer, escaped, with the sender as reply-to', async () => {
  config.contactEmail = 'owner@example.org';
  const r = await ctx.client().post('/api/contact', msg);
  assert.equal(r.status, 200);
  const mail = outbox.at(-1);
  assert.equal(mail.to, 'owner@example.org');
  assert.equal(mail.replyTo, 'pat@example.org');
  assert.equal(mail.subject, 'Friyay contact form: Bug report');
  assert.match(mail.html, /&lt;b&gt;board/);
});

test('contact form rejects bots and bad input without sending', async () => {
  const c = ctx.client();
  const count = outbox.length;
  for (const bad of [{ website: 'x' }, { name: '' }, { email: 'a@b.co,other@b.co' }, { message: 'short' }, { message: 'x'.repeat(4001) }]) {
    assert.equal((await c.post('/api/contact', { ...msg, ...bad })).status, 400, JSON.stringify(bad).slice(0, 60));
  }
  assert.equal(outbox.length, count);
});
