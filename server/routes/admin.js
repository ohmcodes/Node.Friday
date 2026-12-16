// Maintainer console API (/api/admin). Not a user role: it needs the deploy key from ADMIN_KEY plus a code from the
// enrolled authenticator, so a stolen user account can never reach it. Disabled until ADMIN_KEY is set.
import { Router } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { get, all, run, uid, now, json } from '../libs/db.js';
import { config } from '../libs/config.js';
import { signToken, verifyToken, sha256 } from '../libs/security.js';
import { parseCookies, ADMIN_COOKIE, VIEWAS_COOKIE } from '../middleware/auth.js';
import { banUser, unbanUser, deleteUser, removeFile } from '../functions/moderation.js';
import { currentSecret, pendingSecret, startSetup, startMove, saveSecret, enrolOnce, takeCode, enrolment } from '../functions/admin-totp.js';

const r = Router();
const SESSION_SEC = 30 * 60;
const enabled = () => config.adminKey.length >= 24;
const secure = () => (config.baseUrl.startsWith('https://') ? '; Secure' : '');
const cookie = (name, value, maxAge, site = 'Strict') => `${name}=${value}; HttpOnly; SameSite=${site}; Path=/; Max-Age=${maxAge}${secure()}`;
const log = (req, action, target = '', detail = {}) => run('INSERT INTO admin_log(id,action,target,detail,ip,created_at) VALUES(?,?,?,?,?,?)', uid(), action, target, JSON.stringify(detail), req.ip, now());

const failures = [];
const lockedOut = (ip) => {
  while (failures.length && now() - failures[0].at > 15 * 60000) failures.shift();
  return failures.filter((f) => f.ip === ip).length >= 5 || failures.length >= 30;
};
const sameKey = (given) => crypto.timingSafeEqual(Buffer.from(sha256(String(given))), Buffer.from(sha256(config.adminKey)));
r.use((req, res, next) => {
  res.setHeader('Cache-Control', 'no-store');
  if (!enabled()) return res.status(404).json({ error: 'Admin console is not configured (see docs/ADMIN.md)' });
  // Cross-site forms cannot set custom headers.
  if (!['GET', 'HEAD'].includes(req.method) && req.headers['x-friday-admin'] !== '1') return res.status(403).json({ error: 'Missing admin header' });
  next();
});

const fail = (req, res, status = 401, error = 'Wrong key or code') => {
  failures.push({ ip: req.ip, at: now() }); log(req, 'login.failed');
  return res.status(status).json({ error });
};

r.post('/login', (req, res) => {
  if (lockedOut(req.ip)) return res.status(429).json({ error: 'Too many failed attempts. Wait 15 minutes.' });
  const { key, code } = req.body || {};
  if (!sameKey(key || '')) return fail(req, res);
  let secret = currentSecret();
  if (!secret) {
    // Nothing enrolled yet: show the QR code until a first code proves the app has it.
    secret = startSetup();
    if (!code) { log(req, 'totp.setup-shown'); return res.json({ setup: enrolment(secret) }); }
  }
  if (!takeCode(secret, code)) return fail(req, res);
  enrolOnce(secret);
  log(req, 'login');
  res.setHeader('Set-Cookie', cookie(ADMIN_COOKIE, signToken({ k: 'admin' }, SESSION_SEC), SESSION_SEC));
  res.json({ ok: true });
});

r.use((req, res, next) => {
  if (verifyToken(parseCookies(req.headers.cookie)[ADMIN_COOKIE])?.k !== 'admin') return res.status(401).json({ error: 'Sign in to the admin console' });
  next();
});

r.post('/logout', (_req, res) => {
  res.setHeader('Set-Cookie', [cookie(ADMIN_COOKIE, '', 0), cookie(VIEWAS_COOKIE, '', 0, 'Lax')]);
  res.json({ ok: true });
});

// Move the authenticator to another device. The old one keeps working until the new one is confirmed.
// Wrong codes answer 400, not 401: the console treats 401 as "signed out".
r.post('/totp/move', (req, res) => {
  if (lockedOut(req.ip)) return res.status(429).json({ error: 'Too many failed attempts. Wait 15 minutes.' });
  if (!takeCode(currentSecret(), req.body?.code)) return fail(req, res, 400, 'Wrong code');
  log(req, 'totp.move-started');
  res.json({ setup: enrolment(startMove()) });
});
r.post('/totp/confirm', (req, res) => {
  if (lockedOut(req.ip)) return res.status(429).json({ error: 'Too many failed attempts. Wait 15 minutes.' });
  const secret = pendingSecret();
  if (!takeCode(secret, req.body?.code)) return fail(req, res, 400, 'Wrong code from the new device');
  saveSecret(secret);
  log(req, 'totp.moved');
  res.json({ ok: true });
});

const USER_SQL = `SELECT u.id,u.email,u.name,u.email_verified,u.created_at,u.last_seen,u.last_ip,u.banned_at,u.ban_reason,
  (SELECT COUNT(*) FROM attachments a WHERE a.user_id=u.id) uploads,
  (SELECT COALESCE(SUM(size),0) FROM attachments a WHERE a.user_id=u.id) upload_bytes,
  (SELECT COUNT(*) FROM attachments a WHERE a.user_id=u.id AND a.created_at>:day) uploads_24h,
  (SELECT COUNT(*) FROM messages m WHERE m.user_id=u.id AND m.created_at>:day) messages_24h,
  (SELECT COUNT(*) FROM issues i WHERE i.created_by=u.id AND i.created_at>:day) tasks_24h FROM users u`;
/** Plain thresholds to point the maintainer's eye; nothing is blocked automatically. */
const flags = (u) => [u.uploads_24h > 30 && 'many uploads', u.upload_bytes > 500 * 1024 * 1024 && 'heavy storage', u.messages_24h > 300 && 'message flood', u.tasks_24h > 300 && 'task flood'].filter(Boolean);

r.get('/overview', (_req, res) => {
  const one = (sql, ...p) => get(sql, ...p).c;
  const day = now() - 86400000;
  res.json({
    users: one('SELECT COUNT(*) c FROM users'), banned: one('SELECT COUNT(*) c FROM users WHERE banned_at IS NOT NULL'),
    signups24h: one('SELECT COUNT(*) c FROM users WHERE created_at>?', day), workspaces: one('SELECT COUNT(*) c FROM workspaces'),
    uploads: one('SELECT COUNT(*) c FROM attachments'), uploadBytes: one('SELECT COALESCE(SUM(size),0) c FROM attachments'),
    recentUploads: all('SELECT a.id,a.filename,a.mime,a.size,a.created_at,a.user_id,u.email FROM attachments a LEFT JOIN users u ON u.id=a.user_id ORDER BY a.created_at DESC LIMIT 25'),
    log: all('SELECT * FROM admin_log ORDER BY created_at DESC LIMIT 50'),
  });
});

r.get('/users', (req, res) => {
  const q = `%${String(req.query.q || '').replace(/[\\%_]/g, '\\$&')}%`; // "_" is common in addresses: match it literally
  const users = all(`${USER_SQL} WHERE u.email LIKE :q ESCAPE '\\' OR u.name LIKE :q ESCAPE '\\' ORDER BY u.created_at DESC LIMIT 500`, { day: now() - 86400000, q });
  res.json({ users: users.map((u) => ({ ...u, flags: flags(u) })) });
});

r.get('/users/:id', (req, res) => {
  const user = get(`${USER_SQL} WHERE u.id=:id`, { day: now() - 86400000, id: req.params.id });
  if (!user) return res.status(404).json({ error: 'User not found' });
  const id = user.id;
  log(req, 'user.inspect', user.email);
  res.json({
    user: { ...user, flags: flags(user) },
    workspaces: all('SELECT w.id,w.name,m.role,(SELECT COUNT(*) FROM members x WHERE x.workspace_id=w.id) members FROM members m JOIN workspaces w ON w.id=m.workspace_id WHERE m.user_id=?', id),
    uploads: all('SELECT id,filename,mime,size,created_at FROM attachments WHERE user_id=? ORDER BY created_at DESC LIMIT 200', id),
    activity: all('SELECT action,entity_type,detail,created_at FROM activity WHERE user_id=? ORDER BY created_at DESC LIMIT 100', id).map((a) => ({ ...a, detail: json(a.detail, {}) })),
    messages: all('SELECT m.body,m.created_at,c.name channel,c.kind FROM messages m JOIN channels c ON c.id=m.channel_id WHERE m.user_id=? AND m.deleted=0 ORDER BY m.created_at DESC LIMIT 100', id),
    comments: all('SELECT body,entity_type,created_at FROM comments WHERE user_id=? ORDER BY created_at DESC LIMIT 100', id),
    security: all('SELECT action,detail,ip,created_at FROM audit WHERE user_id=? ORDER BY created_at DESC LIMIT 100', id),
  });
});

r.get('/attachments/:id', (req, res) => {
  const a = get('SELECT * FROM attachments WHERE id=?', req.params.id);
  const abs = a && path.resolve(config.uploadDir, a.path);
  if (!a || !abs.startsWith(path.resolve(config.uploadDir) + path.sep) || !fs.existsSync(abs)) return res.status(404).json({ error: 'File missing' });
  const inline = /^(image\/(png|jpe?g|gif|webp|avif|bmp)|video\/|audio\/)/.test(a.mime);
  log(req, 'file.view', a.filename, { user: a.user_id });
  res.setHeader('Content-Type', a.mime);
  res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; sandbox");
  res.setHeader('Content-Disposition', `${inline ? 'inline' : 'attachment'}; filename="${a.filename.replace(/[^\w.\- ]/g, '_')}"`);
  res.sendFile(abs);
});
r.delete('/attachments/:id', (req, res) => {
  const a = get('SELECT * FROM attachments WHERE id=?', req.params.id);
  if (!a) return res.status(404).json({ error: 'Not found' });
  removeFile(a); log(req, 'file.delete', a.filename, { user: a.user_id });
  res.json({ ok: true });
});

const target = (req, res, next) => {
  req.target = get('SELECT * FROM users WHERE id=?', req.params.id);
  if (!req.target) return res.status(404).json({ error: 'User not found' });
  next();
};
r.post('/users/:id/ban', target, (req, res) => { banUser(req.target.id, req.body?.reason); log(req, 'user.ban', req.target.email, { reason: req.body?.reason }); res.json({ ok: true }); });
r.post('/users/:id/unban', target, (req, res) => { unbanUser(req.target.id); log(req, 'user.unban', req.target.email); res.json({ ok: true }); });
r.delete('/users/:id', target, (req, res) => {
  if (String(req.body?.confirmEmail || '').toLowerCase() !== req.target.email) return res.status(400).json({ error: "Type the user's email to confirm" });
  const summary = deleteUser(req.target.id, { purge: req.body?.purge !== false });
  log(req, 'user.delete', req.target.email, summary);
  res.json({ ok: true, ...summary });
});
r.post('/users/:id/view-as', target, (req, res) => {
  log(req, 'user.view-as', req.target.email);
  res.setHeader('Set-Cookie', cookie(VIEWAS_COOKIE, signToken({ k: 'viewas', uid: req.target.id }, 15 * 60), 15 * 60, 'Lax'));
  res.json({ ok: true });
});

export default r;
