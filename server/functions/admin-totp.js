// The admin console's second factor. The secret is enrolled once on the /admin screen (QR code), kept encrypted in the
// database, and can be moved to another device from there. ADMIN_TOTP_SECRET in .env is only a starting value.
import { createRequire } from 'node:module';
import { get, run, now } from '../libs/db.js';
import { config } from '../libs/config.js';
import { seal, unseal, sha256, newTotpSecret, totpAt, totpUri } from '../libs/security.js';

const require = createRequire(import.meta.url);

const row = () => get('SELECT * FROM admin_totp WHERE id=1');
const store = (secret, pending) => run('INSERT OR REPLACE INTO admin_totp(id,secret,pending) VALUES(1,?,?)', secret, pending);
const envSecret = () => (/^[A-Z2-7]{16,}=*$/i.test(config.adminTotpSecret) ? config.adminTotpSecret : null);

/** The secret in use, or null when nothing is enrolled yet. Throws rather than reopen setup if it cannot be read. */
export function currentSecret() {
  const r = row();
  if (r?.secret) {
    const secret = unseal(r.secret);
    if (!secret) throw new Error('The authenticator secret cannot be read (did APP_SECRET change?). Run: node deploy/admin-setup.js --reset');
    return secret;
  }
  // Installs that already signed in with the .env secret keep using it.
  return !r && envSecret() && get("SELECT 1 FROM scheduled_flags WHERE key='admin_totp'") ? envSecret() : null;
}

/** The secret waiting to be confirmed by a first code. */
export const pendingSecret = () => (row()?.pending ? unseal(row().pending) : null);
export function startSetup() {
  // After a reset (a row exists) the .env value is not reused: the old device must stop working.
  const secret = pendingSecret() || (!row() && envSecret()) || newTotpSecret();
  store(row()?.secret ?? null, seal(secret));
  return secret;
}
export function startMove() {
  const secret = newTotpSecret();
  store(seal(currentSecret()), seal(secret));
  return secret;
}
export const saveSecret = (secret) => store(seal(secret), null);
/** After a sign-in: enrol it if this was the first, and leave a move in progress alone. */
export const enrolOnce = (secret) => { if (!row()?.secret) saveSecret(secret); };
export const resetSecret = () => store(null, null);

/** A code is accepted once: replaying a shoulder-surfed code fails. */
export function takeCode(secret, code) {
  if (!secret) return false;
  const key = `admin_totp_step:${sha256(secret).slice(0, 16)}`;
  const last = get('SELECT at FROM scheduled_flags WHERE key=?', key)?.at || 0;
  const step = Math.floor(now() / 30000);
  for (const s of [step - 1, step, step + 1]) {
    if (s > last && totpAt(secret, s * 30000) === String(code || '').replace(/\s/g, '')) {
      run('INSERT OR REPLACE INTO scheduled_flags(key,at) VALUES(?,?)', key, s);
      run("INSERT OR REPLACE INTO scheduled_flags(key,at) VALUES('admin_totp',?)", s); // "the console has been used"
      return true;
    }
  }
  return false;
}

/** What the screen needs to show: the QR code as rows of 0/1, and the key to type by hand. */
export function enrolment(secret) {
  // The QR encoder bundled with qrcode-terminal (the browser draws the matrix). Loaded here, not at the top, so that
  // deploy/admin-setup.js also runs where no packages are installed, such as a one-off `docker run node` step.
  const QRCode = require('qrcode-terminal/vendor/QRCode');
  const ECL = require('qrcode-terminal/vendor/QRCode/QRErrorCorrectLevel');
  const qr = new QRCode(-1, ECL.L);
  qr.addData(totpUri(secret, 'maintainer', 'Friyay Admin'));
  qr.make();
  return { secret, qr: qr.modules.map((line) => line.map((dark) => (dark ? '1' : '0')).join('')) };
}
