// Generate the maintainer console secrets:  node deploy/admin-setup.js
// Nothing is saved: paste the two lines into .env, add the secret to your authenticator app, restart Friyay.
import { randomToken, newTotpSecret, totpUri } from '../server/libs/security.js';
import { qrText } from '../server/functions/admin-qr.js';

const secret = newTotpSecret();
console.log(`
Add to .env (keep private, never commit):

ADMIN_KEY=${randomToken(36)}
ADMIN_TOTP_SECRET=${secret}

Authenticator app: scan this, or add a time-based account with the secret above.

${qrText(totpUri(secret, 'maintainer', 'Friyay Admin'))}

Then restart Friyay and open <BASE_URL>/admin
`);
