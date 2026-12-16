// Maintainer console helper.
//   node deploy/admin-setup.js            print a new ADMIN_KEY for .env (the authenticator is set up on /admin)
//   node deploy/admin-setup.js --reset    lost the authenticator: forget it, so /admin shows a new QR code
import { randomToken } from '../server/libs/security.js';
import { openDb } from '../server/libs/db.js';
import { resetSecret } from '../server/functions/admin-totp.js';

if (process.argv.includes('--reset')) {
  openDb();
  resetSecret();
  console.log('Authenticator removed. Open /admin, enter ADMIN_KEY and scan the new QR code now.');
} else {
  console.log(`
Add to .env (keep private, never commit):

ADMIN_KEY=${randomToken(36)}

Then restart Friyay, open <BASE_URL>/admin, enter the key and scan the QR code it shows.
Do this right away: until then, the key alone is enough to set up the authenticator.
`);
}
