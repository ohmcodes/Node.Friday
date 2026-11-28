import { get, run, now } from '../libs/db.js';
import { verifyToken, sha256 } from '../libs/security.js';

export const COOKIE = 'friday_session';

export function parseCookies(header = '') {
  const out = {};
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

export const publicUser = (u) => u && ({
  id: u.id, email: u.email, name: u.name, avatar: u.avatar, emailVerified: !!u.email_verified,
  totpEnabled: !!u.totp_enabled, phone: u.phone, phoneVerified: !!u.phone_verified, sms2fa: !!u.sms_2fa,
  prefs: (() => { try { return JSON.parse(u.prefs || '{}'); } catch { return {}; } })(),
});

/** Resolve the caller from a session cookie or `Authorization: Bearer fri_...` personal access token. */
export function resolveUser(req) {
  const auth = req.headers.authorization || '';
  if (auth.startsWith('Bearer ')) {
    const raw = auth.slice(7).trim();
    const t = get('SELECT * FROM api_tokens WHERE hash=?', sha256(raw));
    if (t) {
      run('UPDATE api_tokens SET last_used=? WHERE id=?', now(), t.id);
      req.viaToken = true;
      return get('SELECT * FROM users WHERE id=?', t.user_id);
    }
    return null;
  }
  const tok = parseCookies(req.headers.cookie)[COOKIE];
  const p = verifyToken(tok);
  const u = p && p.k === 'session' ? get('SELECT * FROM users WHERE id=?', p.uid) : null;
  return u && (p.sv || 0) === (u.sv || 0) ? u : null; // session version is bumped on password change/reset, 2FA change, logout-all
}

export function attachUser(req, _res, next) {
  req.user = resolveUser(req) || null;
  next();
}

export function requireAuth(req, res, next) {
  if (!req.user) return res.status(401).json({ error: 'Authentication required' });
  if (!req.viaToken && !req.user.email_verified && process.env.FRIDAY_REQUIRE_VERIFY === 'true') {
    return res.status(403).json({ error: 'Email not verified' });
  }
  next();
}
