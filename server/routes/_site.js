// Public endpoints behind the landing page (/welcome): the changelog and the contact form.
// The file name starts with _ so it is mounted before routers that require a signed-in user.
import { Router } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, config } from '../libs/config.js';
import { rateLimit } from '../libs/security.js';
import { sendMail } from '../libs/mailer.js';
import { esc } from '../functions/notify.js';
import { checkCaptcha } from '../functions/captcha.js';

const r = Router();
const TOPICS = { question: 'Question', bug: 'Bug report', account: 'Account or data request', feedback: 'Feedback' };
const str = (v) => (typeof v === 'string' ? v.trim() : '');

r.get('/changelog', (_req, res) => {
  try { res.json({ markdown: fs.readFileSync(path.join(ROOT, 'CHANGELOG.md'), 'utf8').replace(/\r\n/g, '\n') }); }
  catch { res.status(404).json({ error: 'No changelog' }); }
});

r.post('/contact', rateLimit({ windowMs: 10 * 60000, max: 5 }), async (req, res) => {
  const b = req.body || {};
  if (b.website) return res.status(400).json({ error: 'Message rejected' }); // honeypot: humans never see this field
  const name = str(b.name).replace(/\s+/g, ' '), email = str(b.email), message = str(b.message);
  const topic = Object.hasOwn(TOPICS, b.topic) ? TOPICS[b.topic] : TOPICS.question;
  if (!name || name.length > 80) return res.status(400).json({ error: 'Name required (80 characters at most)' });
  // No <>,;" so the address cannot turn Reply-To into a list of recipients.
  if (email.length > 254 || !/^[^@\s<>,;"]+@[^@\s<>,;"]+\.[^@\s<>,;"]+$/.test(email)) return res.status(400).json({ error: 'Valid email required' });
  if (message.length < 10 || message.length > 4000) return res.status(400).json({ error: 'Message must be 10 to 4000 characters' });
  const human = await checkCaptcha(b.captcha, req.ip);
  if (human) return res.status(human.status).json({ error: human.error });
  // The subject is fixed text: the mail template puts it into HTML as is.
  const sent = await sendMail({
    to: config.contactEmail || 'maintainer@localhost', replyTo: email, subject: `Friday contact form: ${topic}`,
    html: `<p><b>From:</b> ${esc(name)} (${esc(email)})</p><p style="white-space:pre-wrap">${esc(message)}</p>`,
  });
  // With SMTP set up, only a real delivery counts. Without it (development) the outbox copy is the delivery.
  if (!sent.delivered && config.smtp.host) return res.status(502).json({ error: 'Your message could not be sent. Please try again later.' });
  res.json({ ok: true });
});

export default r;
