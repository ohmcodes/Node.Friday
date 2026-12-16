// The admin console's authenticator enrolment: a QR code in the server log, shown only until it has been used.
// Whoever can read that log can copy the second factor, so it stops after the first successful admin sign-in.
import qrcode from 'qrcode-terminal';
import { get, run, now } from '../libs/db.js';
import { config } from '../libs/config.js';
import { sha256, totpUri } from '../libs/security.js';

// Authenticator apps only take base32. Anything else (e.g. an openssl base64 string) could never be added to one.
export const isBase32Secret = (s) => /^[A-Z2-7]{16,}=*$/i.test(s);

/** Per secret, so a new ADMIN_TOTP_SECRET shows a new QR code. */
const usedKey = () => `admin_totp_used:${sha256(config.adminTotpSecret).slice(0, 16)}`;
export const markEnrolled = () => run('INSERT OR REPLACE INTO scheduled_flags(key,at) VALUES(?,?)', usedKey(), now());

export const qrText = (uri) => { let out = ''; qrcode.generate(uri, { small: true }, (q) => { out = q; }); return out; };

/** Text to log at startup, or '' when there is nothing to say. */
export function adminSetupNotice() {
  const { adminKey, adminTotpSecret: secret } = config;
  if (!adminKey && !secret) return '';
  if (adminKey.length < 24 || !isBase32Secret(secret)) {
    return '[admin] Console is off: ADMIN_KEY needs 24+ characters and ADMIN_TOTP_SECRET must be base32 (A-Z, 2-7). Generate both with: node deploy/admin-setup.js';
  }
  if (get('SELECT 1 FROM scheduled_flags WHERE key=?', usedKey())) return '';
  return `[admin] Scan with your authenticator app, then sign in at ${config.baseUrl}/admin\n\n${qrText(totpUri(secret, 'maintainer', 'Friyay Admin'))}\n[admin] This code stops printing after your first admin sign-in. Keep these logs private until then.`;
}
