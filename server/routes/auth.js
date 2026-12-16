import { alertMaintainer } from '../functions/discord-admin.js';
import { Router } from 'express';
import crypto from 'node:crypto';
import { get, all, run, uid, now, json } from '../libs/db.js';
import {
  hashPassword, verifyPassword, signToken, verifyToken, randomToken, sha256, newTotpSecret, verifyTotp,
  totpUri, newRecoveryCodes, rateLimit,
} from '../libs/security.js';
import { sendMail } from '../libs/mailer.js';
import { sendSms } from '../libs/sms.js';
import { config } from '../libs/config.js';
import { COOKIE, VIEWAS_COOKIE, publicUser, requireAuth } from '../middleware/auth.js';
import { createWorkspace, addMember, audit } from '../functions/workspaces.js';
import { getNotifyPrefs, esc } from '../functions/notify.js';
import { checkSignup, recordSignup } from '../functions/signup-limits.js';
import { captchaSiteKey, checkCaptcha } from '../functions/captcha.js';
import { publicWorkspace } from '../functions/workspaces.js';

const r = Router();
const limiter = rateLimit({ windowMs: 60000, max: 15 });
/** Per-key failure lock (account level, independent of IP, so X-Forwarded-For tricks do not help). */
const failures = new Map();
const locked = (key, max = 5, windowMs = 10 * 60000) => { const t = Date.now(); const arr = (failures.get(key) || []).filter((x) => t - x < windowMs); failures.set(key, arr); return arr.length >= max; };
const failed = (key) => { const arr = failures.get(key) || []; arr.push(Date.now()); failures.set(key, arr); };
const code6 = () => String(crypto.randomInt(100000, 1000000));
const revokeSessions = (userId) => run('UPDATE users SET sv=COALESCE(sv,0)+1 WHERE id=?', userId);
const DUMMY_HASH = hashPassword('dummy-password-for-timing');
const str = (v) => (typeof v === 'string' ? v : '');
const emailOk = (e) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e || '');

function setSession(res, userId) {
  const sv = get('SELECT sv FROM users WHERE id=?', userId)?.sv || 0;
  const tok = signToken({ k: 'session', uid: userId, sv });
  const secure = config.baseUrl.startsWith('https://') ? '; Secure' : '';
  res.setHeader('Set-Cookie', `${COOKIE}=${encodeURIComponent(tok)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${60 * 60 * 24 * 14}${secure}`);
}
function makePending(kind, userId, data = {}, ttlMs = 1000 * 60 * 60 * 24) {
  const token = randomToken(24);
  run('INSERT INTO pending(token,kind,user_id,data,expires) VALUES(?,?,?,?,?)', token, kind, userId, JSON.stringify(data), now() + ttlMs);
  return token;
}
function takePending(token, kind) {
  const p = get('SELECT * FROM pending WHERE token=? AND kind=?', token, kind);
  if (!p || p.expires < now()) return null;
  run('DELETE FROM pending WHERE token=?', token);
  return p;
}

async function sendVerification(user) {
  const token = makePending('verify', user.id);
  const url = `${config.baseUrl}/#/verify/${token}`;
  const sent = await sendMail({ to: user.email, subject: 'Verify your Friday email', html: `<p>Hi ${esc(user.name)}, confirm your email to finish setting up Friday.</p><p><a href="${url}" style="color:#a78bfa">Verify email</a></p><p>The link is valid for 24 hours.</p>` });
  // Without SMTP nothing reaches an inbox: print the link so local development is not stuck.
  if (sent.outbox && !config.smtp.host && !['production', 'test'].includes(process.env.NODE_ENV)) console.log(`[mail] SMTP not configured. Verification link for ${user.email}: ${url}`);
  return { token, delivered: !!sent.delivered };
}
/** At most one verification mail a minute and five a day per account. */
function resendAllowed(userId) {
  const times = all("SELECT expires FROM pending WHERE kind='verify' AND user_id=?", userId).map((p) => p.expires - 24 * 3600 * 1000);
  return times.filter((t) => now() - t < 24 * 3600 * 1000).length < 5 && !times.some((t) => now() - t < 60000);
}

// ---------- registration ----------
r.get('/config', (_req, res) => res.json({ registration: config.registration, requireEmailVerify: config.requireEmailVerify, emailConfigured: !!config.smtp.host, captchaSiteKey: captchaSiteKey() }));

r.post('/register', limiter, async (req, res) => {
  const { email, name, password, workspaceName, inviteToken, website } = req.body || {};
  if (website) return res.status(400).json({ error: 'Registration rejected' }); // honeypot: humans never see this field
  if (!emailOk(email) || str(email).length > 254) return res.status(400).json({ error: 'Valid email required' });
  if (!str(name).trim()) return res.status(400).json({ error: 'Name required' });
  if (typeof password !== 'string' || password.length < 8) return res.status(400).json({ error: 'Password must be at least 8 characters' });
  if (password.length > 128) return res.status(400).json({ error: 'Password must be at most 128 characters' });
  const lower = email.toLowerCase().trim();
  const inv = inviteToken ? get('SELECT * FROM invites WHERE token=? AND accepted=0', str(inviteToken)) : null;
  if (inv && inv.email.toLowerCase() !== lower) return res.status(403).json({ error: 'This invitation was sent to a different email' });
  const refused = checkSignup({ email: lower, ip: req.ip, invited: !!inv });
  if (refused) return res.status(refused.status).json({ error: refused.error });
  if (get('SELECT 1 FROM users WHERE email=?', lower)) return res.status(409).json({ error: 'Email already registered' });
  const human = await checkCaptcha(req.body?.captcha, req.ip);
  if (human) return res.status(human.status).json({ error: human.error });
  if (get('SELECT 1 FROM users WHERE email=?', lower)) return res.status(409).json({ error: 'Email already registered' }); // again: the check above waited
  const id = uid(), display = name.trim().slice(0, 80);
  run('INSERT INTO users(id,email,name,pass_hash,created_at) VALUES(?,?,?,?,?)', id, lower, display, hashPassword(password), now());
  recordSignup(req.ip);
  alertMaintainer(`New Friday account: ${display} (${lower})`);
  let ws = null;
  if (inv) {
    addMember(inv.workspace_id, id, inv.role);
    run('UPDATE invites SET accepted=1 WHERE token=?', inv.token);
    // An emailed invite proves inbox access. A link the admin copied by hand does not.
    if (!inv.shared) run('UPDATE users SET email_verified=1 WHERE id=?', id);
    ws = get('SELECT * FROM workspaces WHERE id=?', inv.workspace_id);
  } else {
    ws = createWorkspace(id, str(workspaceName).trim().slice(0, 80) || `${display}'s Studio`);
  }
  const user = get('SELECT * FROM users WHERE id=?', id);
  const sent = user.email_verified ? null : await sendVerification(user);
  const signedIn = !config.requireEmailVerify || !!user.email_verified;
  if (signedIn) setSession(res, id);
  audit(ws.id, id, 'user.register', {}, req.ip);
  res.status(201).json({ user: publicUser(user), workspace: publicWorkspace(ws), verificationSent: !user.email_verified, verificationRequired: !signedIn, emailDelivered: !!sent?.delivered, ...(process.env.NODE_ENV === 'test' ? { _verifyToken: sent?.token ?? null } : {}) });
});

r.post('/verify', (req, res) => {
  const p = takePending(str(req.body?.token), 'verify');
  if (!p) return res.status(400).json({ error: 'This link is invalid, already used or expired. Sign in to request a new one.' });
  run('UPDATE users SET email_verified=1 WHERE id=?', p.user_id);
  res.json({ ok: true });
});

// Works signed in (Settings) and signed out (login screen, by email). Never reveals whether an email exists.
r.post('/resend-verification', limiter, async (req, res) => {
  const user = req.user || get('SELECT * FROM users WHERE email=?', str(req.body?.email).toLowerCase().trim());
  if (user && !user.email_verified && resendAllowed(user.id)) await sendVerification(user);
  res.json({ ok: true });
});

// ---------- login (+2FA) ----------
r.post('/login', limiter, async (req, res) => {
  const { email, password } = req.body || {};
  const lk = 'login:' + str(email).toLowerCase().trim();
  if (locked(lk, 10)) return res.status(429).json({ error: 'Too many attempts, try again later' });
  const user = get('SELECT * FROM users WHERE email=?', str(email).toLowerCase().trim());
  const okPw = verifyPassword(str(password), user ? user.pass_hash : DUMMY_HASH); // always hash: no timing oracle for unknown emails
  if (!user || !okPw) { failed(lk); return res.status(401).json({ error: 'Invalid email or password' }); }
  if (user.banned_at) return res.status(403).json({ error: 'This account has been suspended' });
  if (config.requireEmailVerify && !user.email_verified) return res.status(403).json({ error: 'Please verify your email first', code: 'email_unverified' });
  const methods = [];
  if (user.totp_enabled) methods.push('totp', 'recovery');
  if (user.sms_2fa && user.phone_verified) methods.push('sms');
  if (!methods.length) { setSession(res, user.id); return res.json({ user: publicUser(user) }); }
  const challenge = signToken({ k: '2fa', uid: user.id }, 600);
  res.json({ twoFactorRequired: true, methods, challenge });
});

r.post('/login/sms-code', limiter, async (req, res) => {
  const p = verifyToken(req.body?.challenge);
  const user = p && p.k === '2fa' && get('SELECT * FROM users WHERE id=?', p.uid);
  if (!user || !user.sms_2fa || !user.phone_verified) return res.status(400).json({ error: 'Invalid challenge' });
  const code = code6();
  if (locked('smssend:' + user.id, 5)) return res.status(429).json({ error: 'Too many codes requested' });
  failed('smssend:' + user.id);
  makePendingCode(user.id, code);
  await sendSms(user.phone, `Your Friday login code is ${code}`);
  res.json({ ok: true });
});
function makePendingCode(userId, code) {
  run("DELETE FROM pending WHERE kind='sms2fa' AND user_id=?", userId);
  run('INSERT INTO pending(token,kind,user_id,data,expires) VALUES(?,?,?,?,?)', sha256(userId + code), 'sms2fa', userId, '{}', now() + 5 * 60000);
}

r.post('/login/2fa', limiter, (req, res) => {
  const { challenge, code, recoveryCode } = req.body || {};
  const p = verifyToken(challenge);
  const user = p && p.k === '2fa' && get('SELECT * FROM users WHERE id=?', p.uid);
  if (!user) return res.status(400).json({ error: 'Challenge expired, log in again' });
  if (locked('2fa:' + user.id)) return res.status(429).json({ error: 'Too many wrong codes. Wait 10 minutes and log in again.' });
  let ok = false;
  if (recoveryCode) {
    const codes = json(user.recovery, []);
    const i = codes.indexOf(String(recoveryCode).trim().toLowerCase());
    if (i >= 0) { codes.splice(i, 1); run('UPDATE users SET recovery=? WHERE id=?', JSON.stringify(codes), user.id); ok = true; }
  } else if (code) {
    if (user.totp_enabled && verifyTotp(user.totp_secret, code)) ok = true;
    else if (takeSmsCode(user.id, String(code))) ok = true;
  }
  if (!ok) { failed('2fa:' + user.id); return res.status(401).json({ error: 'Invalid code' }); }
  failures.delete('2fa:' + user.id);
  setSession(res, user.id);
  res.json({ user: publicUser(user) });
});
function takeSmsCode(userId, code) {
  const row = get("SELECT * FROM pending WHERE token=? AND kind='sms2fa'", sha256(userId + code));
  if (!row || row.expires < now()) return false;
  run('DELETE FROM pending WHERE token=?', row.token);
  return true;
}

r.post('/logout', (req, res) => {
  // Leaving "view as" must not sign the maintainer out of their own account.
  if (req.readOnly) { res.setHeader('Set-Cookie', `${VIEWAS_COOKIE}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0`); return res.json({ ok: true }); }
  res.setHeader('Set-Cookie', `${COOKIE}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0`);
  res.json({ ok: true });
});

r.post('/logout-all', requireAuth, (req, res) => {
  revokeSessions(req.user.id);
  res.setHeader('Set-Cookie', `${COOKIE}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0`);
  res.json({ ok: true });
});

// ---------- password reset ----------
r.post('/forgot', limiter, async (req, res) => {
  const human = await checkCaptcha(req.body?.captcha, req.ip);
  if (human) return res.status(human.status).json({ error: human.error });
  const user = get('SELECT * FROM users WHERE email=?', String(req.body?.email || '').toLowerCase().trim());
  let tok;
  if (user) {
    tok = makePending('reset', user.id, {}, 1000 * 60 * 60);
    await sendMail({ to: user.email, subject: 'Reset your Friday password', html: `<p><a href="${config.baseUrl}/#/reset/${tok}" style="color:#a78bfa">Choose a new password</a> (valid for 1 hour).</p>` });
  }
  res.json({ ok: true, ...(process.env.NODE_ENV === 'test' && tok ? { _resetToken: tok } : {}) }); // never reveal whether the email exists
});
r.post('/reset', limiter, (req, res) => {
  const { token, password } = req.body || {};
  if (typeof password !== 'string' || password.length < 8 || password.length > 128) return res.status(400).json({ error: 'Password must be 8 to 128 characters' });
  const p = takePending(token, 'reset');
  if (!p) return res.status(400).json({ error: 'Invalid or expired token' });
  // Following an emailed reset link also proves inbox access.
  run('UPDATE users SET pass_hash=?, email_verified=1 WHERE id=?', hashPassword(password), p.user_id);
  revokeSessions(p.user_id);
  res.json({ ok: true });
});

// ---------- current user ----------
r.get('/me', (req, res) => {
  if (!req.user) return res.status(401).json({ error: 'Authentication required' });
  const workspaces = all('SELECT w.*, m.role FROM members m JOIN workspaces w ON w.id=m.workspace_id WHERE m.user_id=? ORDER BY m.joined_at', req.user.id).map(publicWorkspace);
  res.json({ user: publicUser(req.user), viewingAs: !!req.readOnly, workspaces, notificationPrefs: getNotifyPrefs(req.user) });
});

r.patch('/me', requireAuth, (req, res) => {
  const { name, avatar, prefs, phone, notifications } = req.body || {};
  const u = req.user;
  const merged = { ...json(u.prefs, {}), ...(prefs && typeof prefs === 'object' ? prefs : {}) };
  if (notifications && typeof notifications === 'object') merged.notifications = { ...(merged.notifications || {}), ...notifications };
  let phoneVerified = u.phone_verified;
  if (phone !== undefined && phone !== u.phone) phoneVerified = 0;
  run('UPDATE users SET name=?, avatar=?, prefs=?, phone=?, phone_verified=? WHERE id=?',
    name ? String(name).slice(0, 80) : u.name, avatar ?? u.avatar, JSON.stringify(merged), phone === undefined ? u.phone : (phone || null), phoneVerified, u.id);
  res.json({ user: publicUser(get('SELECT * FROM users WHERE id=?', u.id)) });
});

r.post('/password', requireAuth, (req, res) => {
  const { current, password } = req.body || {};
  if (!verifyPassword(String(current || ''), req.user.pass_hash)) return res.status(401).json({ error: 'Current password is incorrect' });
  if (typeof password !== 'string' || password.length < 8) return res.status(400).json({ error: 'Password must be at least 8 characters' });
  run('UPDATE users SET pass_hash=? WHERE id=?', hashPassword(password), req.user.id);
  revokeSessions(req.user.id); setSession(res, req.user.id); // sign out other devices, keep this one
  res.json({ ok: true });
});

// ---------- phone verification (SMS) ----------
r.post('/phone/send', limiter, requireAuth, async (req, res) => {
  if (!req.user.phone) return res.status(400).json({ error: 'Set a phone number first' });
  const code = code6();
  run("DELETE FROM pending WHERE kind='phone' AND user_id=?", req.user.id);
  run('INSERT INTO pending(token,kind,user_id,data,expires) VALUES(?,?,?,?,?)', sha256(req.user.id + code), 'phone', req.user.id, '{}', now() + 10 * 60000);
  await sendSms(req.user.phone, `Friday verification code: ${code}`);
  res.json({ ok: true });
});
r.post('/phone/verify', limiter, requireAuth, (req, res) => {
  const row = get("SELECT * FROM pending WHERE token=? AND kind='phone'", sha256(req.user.id + String(req.body?.code || '')));
  if (!row || row.expires < now()) return res.status(400).json({ error: 'Invalid or expired code' });
  run('DELETE FROM pending WHERE token=?', row.token);
  run('UPDATE users SET phone_verified=1 WHERE id=?', req.user.id);
  res.json({ ok: true });
});
r.post('/sms-2fa', requireAuth, (req, res) => {
  const on = !!req.body?.enabled;
  if (on && !req.user.phone_verified) return res.status(400).json({ error: 'Verify your phone first' });
  run('UPDATE users SET sms_2fa=? WHERE id=?', on ? 1 : 0, req.user.id);
  res.json({ ok: true });
});

// ---------- TOTP 2FA ----------
r.post('/2fa/setup', requireAuth, (req, res) => {
  if (req.user.totp_enabled) return res.status(400).json({ error: '2FA already enabled' });
  const secret = newTotpSecret();
  run('UPDATE users SET totp_secret=? WHERE id=?', secret, req.user.id);
  res.json({ secret, uri: totpUri(secret, req.user.email) });
});
r.post('/2fa/enable', requireAuth, (req, res) => {
  const u = get('SELECT * FROM users WHERE id=?', req.user.id);
  if (!u.totp_secret || !verifyTotp(u.totp_secret, req.body?.code)) return res.status(400).json({ error: 'Invalid code' });
  const codes = newRecoveryCodes();
  run('UPDATE users SET totp_enabled=1, recovery=? WHERE id=?', JSON.stringify(codes), u.id);
  res.json({ ok: true, recoveryCodes: codes });
});
r.post('/2fa/disable', requireAuth, (req, res) => {
  if (!verifyPassword(String(req.body?.password || ''), req.user.pass_hash)) return res.status(401).json({ error: 'Password incorrect' });
  run("UPDATE users SET totp_enabled=0, totp_secret=NULL, recovery='[]' WHERE id=?", req.user.id);
  revokeSessions(req.user.id); setSession(res, req.user.id);
  res.json({ ok: true });
});

// ---------- personal access tokens (MCP, plugins) ----------
r.get('/tokens', requireAuth, (req, res) => {
  res.json({ tokens: all('SELECT id,name,created_at,last_used FROM api_tokens WHERE user_id=? ORDER BY created_at DESC', req.user.id) });
});
r.post('/tokens', requireAuth, (req, res) => {
  if (req.viaToken) return res.status(403).json({ error: 'Tokens cannot create tokens' });
  const raw = 'fri_' + randomToken(32);
  const id = uid();
  run('INSERT INTO api_tokens(id,user_id,name,hash,created_at) VALUES(?,?,?,?,?)', id, req.user.id, String(req.body?.name || 'token').slice(0, 60), sha256(raw), now());
  res.status(201).json({ id, token: raw, note: 'Store this token now; it is never shown again.' });
});
r.delete('/tokens/:id', requireAuth, (req, res) => {
  run('DELETE FROM api_tokens WHERE id=? AND user_id=?', req.params.id, req.user.id);
  res.json({ ok: true });
});

// ---------- notifications ----------
r.get('/notifications', requireAuth, (req, res) => {
  res.json({
    notifications: all('SELECT * FROM notifications WHERE user_id=? ORDER BY created_at DESC LIMIT 100', req.user.id),
    unread: get('SELECT COUNT(*) c FROM notifications WHERE user_id=? AND read=0', req.user.id).c,
  });
});
r.post('/notifications/read', requireAuth, (req, res) => {
  const id = req.body?.id;
  if (id) run('UPDATE notifications SET read=1 WHERE id=? AND user_id=?', id, req.user.id);
  else run('UPDATE notifications SET read=1 WHERE user_id=?', req.user.id);
  res.json({ ok: true });
});

export default r;
