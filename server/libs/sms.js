import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';

export const smsOutbox = [];

/** Send a text message. Twilio when configured, otherwise logged to the outbox (dev/test). */
export async function sendSms(to, body, via) {
  const { sid, token, from } = via || config.twilio;
  if (sid && token && from) {
    try {
      const r = await fetch(`${config.twilioApiBase}/2010-04-01/Accounts/${sid}/Messages.json`, {
        method: 'POST',
        headers: { Authorization: 'Basic ' + Buffer.from(`${sid}:${token}`).toString('base64'), 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ To: to, From: from, Body: body }),
      });
      if (r.ok) return { delivered: true };
      console.error('[sms] twilio error', r.status);
    } catch (err) { console.error('[sms] failed:', err.message); }
  }
  if (via) return { delivered: false }; // a workspace's texts are never copied into our outbox
  smsOutbox.push({ to, body, at: Date.now() });
  if (smsOutbox.length > 200) smsOutbox.shift();
  try {
    fs.mkdirSync(config.outboxDir, { recursive: true });
    fs.appendFileSync(path.join(config.outboxDir, 'sms.log'), JSON.stringify({ to, body, at: new Date().toISOString() }) + '\n');
  } catch { /* best effort */ }
  return { delivered: false, outbox: true };
}
