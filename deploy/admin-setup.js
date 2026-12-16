// Generate the maintainer console secrets:  node deploy/admin-setup.js
// Nothing is saved: paste the two lines into .env, add the secret to your authenticator app, restart Friday.
import { randomToken, newTotpSecret, totpUri } from '../server/libs/security.js';

const secret = newTotpSecret();
console.log(`
Add to .env (keep private, never commit):

ADMIN_KEY=${randomToken(36)}
ADMIN_TOTP_SECRET=${secret}

Authenticator app: add a time-based account with the secret above, or use this URI:
${totpUri(secret, 'maintainer', 'Friday Admin')}

Then restart Friday and open <BASE_URL>/admin
`);
