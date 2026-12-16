// Limits for a public sign-up form. Counts live in the database so a restart does not reset them.
// req.ip is only the real client address when TRUST_PROXY matches the proxy in front of Friyay.
import { get, run, now } from '../libs/db.js';
import { config } from '../libs/config.js';
import { sha256 } from '../libs/security.js';

const HOUR = 3600 * 1000, DAY = 24 * HOUR;
const DISPOSABLE = new Set(['10minutemail.com', 'guerrillamail.com', 'mailinator.com', 'tempmail.com', 'temp-mail.org', 'yopmail.com', 'trashmail.com',
  'sharklasers.com', 'getnada.com', 'dispostable.com', 'maildrop.cc', 'throwawaymail.com', 'mintemail.com', 'fakeinbox.com']);
const ipKey = (ip) => sha256(`${config.secret}:${ip}`).slice(0, 32); // no raw addresses at rest
const count = (where, ...p) => get(`SELECT COUNT(*) c FROM signups WHERE ${where}`, ...p).c;
const no = (status, error) => ({ status, error });

/** Returns null when the sign-up may proceed, else { status, error }. An invitation skips the "who may join" rules, not the rate caps. */
export function checkSignup({ email, ip, invited = false }) {
  if (config.registration === 'closed') return no(403, 'Registration is closed');
  const domain = email.split('@')[1];
  if (!invited) {
    if (config.registration === 'invite') return no(403, 'Registration is by invitation only');
    if (config.allowedEmailDomains.length && !config.allowedEmailDomains.includes(domain)) return no(403, 'That email domain is not allowed here');
    if (config.blockDisposableEmail && DISPOSABLE.has(domain)) return no(400, 'Disposable email addresses are not accepted');
    if (config.maxUsers && get('SELECT COUNT(*) c FROM users').c >= config.maxUsers) return no(403, 'This server is full');
  }
  const t = now(), key = ipKey(ip);
  if (config.signupsPerIpHour && count('ip=? AND at>?', key, t - HOUR) >= config.signupsPerIpHour) return no(429, 'Too many new accounts from your network. Try again in an hour.');
  if (config.signupsPerIpDay && count('ip=? AND at>?', key, t - DAY) >= config.signupsPerIpDay) return no(429, 'Too many new accounts from your network today.');
  if (config.signupsPerDay && count('at>?', t - DAY) >= config.signupsPerDay) return no(429, 'Sign-ups are full for today. Please try again tomorrow.');
  return null;
}

export function recordSignup(ip) {
  run('DELETE FROM signups WHERE at<?', now() - DAY);
  run('INSERT INTO signups(ip,at) VALUES(?,?)', ipKey(ip), now());
}
