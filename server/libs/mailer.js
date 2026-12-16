import fs from 'node:fs';
import path from 'node:path';
import nodemailer from 'nodemailer';
import { config } from './config.js';
import { uid } from './db.js';

let transport;
export const outbox = []; // in-memory copy (handy for tests & dev UI)

function getTransport() {
  if (transport !== undefined) return transport;
  transport = config.smtp.host
    ? nodemailer.createTransport({
        host: config.smtp.host, port: config.smtp.port, secure: config.smtp.port === 465,
        auth: config.smtp.user ? { user: config.smtp.user, pass: config.smtp.pass } : undefined,
      })
    : null;
  return transport;
}

const wrap = (title, html) => `<!doctype html><html><body style="margin:0;background:#0f1117;font-family:Segoe UI,Arial,sans-serif">
<div style="max-width:560px;margin:0 auto;padding:24px"><div style="font-weight:700;font-size:20px;color:#a78bfa;margin-bottom:16px">Friyay!</div>
<div style="background:#181b24;color:#e6e8ef;border-radius:12px;padding:24px"><h2 style="margin-top:0">${title}</h2>${html}</div>
<p style="color:#7b8094;font-size:12px">You received this because of your notification settings in Friyay.</p></div></body></html>`;

/** Send an email. Without SMTP configured it is written to data/outbox (dev/test). */
export async function sendMail({ to, subject, html, text, via, replyTo }) {
  const msg = { to, subject, html: wrap(subject, html || `<p>${text || ''}</p>`), text: text || subject, from: via?.from || config.smtp.from, replyTo };
  if (via) { // a workspace's own server: no shared transport, and failures are not copied into our outbox
    const own = nodemailer.createTransport({ host: via.host, port: via.port, secure: via.port === 465, requireTLS: via.requireTLS && via.port !== 465,
      tls: { servername: via.servername }, auth: via.user ? { user: via.user, pass: via.pass } : undefined, connectionTimeout: 10000, greetingTimeout: 10000, socketTimeout: 20000 });
    try { await own.sendMail(msg); return { delivered: true }; } catch (err) { console.error('[mail] workspace server failed:', err.code || err.message); return { delivered: false }; }
  }
  const t = getTransport();
  if (t) {
    try { await t.sendMail(msg); return { delivered: true }; }
    catch (err) { console.error('[mail] failed:', err.message); }
  }
  outbox.push({ ...msg, at: Date.now() });
  if (outbox.length > 200) outbox.shift();
  try {
    fs.mkdirSync(config.outboxDir, { recursive: true });
    fs.writeFileSync(path.join(config.outboxDir, `${Date.now()}-${uid().slice(0, 6)}.json`), JSON.stringify(msg, null, 2));
  } catch { /* outbox is best effort */ }
  return { delivered: false, outbox: true };
}
