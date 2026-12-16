// Check SMTP settings before going public:  node deploy/test-email.js you@example.com
import { config } from '../server/libs/config.js';
import { sendMail } from '../server/libs/mailer.js';

const to = process.argv[2];
if (!to) { console.error('Usage: node deploy/test-email.js <recipient>'); process.exit(1); }
if (!config.smtp.host) { console.error('SMTP_HOST is empty in .env, so Friyay only writes mail to data/outbox.'); process.exit(1); }
const r = await sendMail({ to, subject: 'Friyay SMTP test', text: `SMTP works. Verification links will point at ${config.baseUrl}` });
console.log(r.delivered ? `Sent to ${to}. Links in mail will use ${config.baseUrl}` : 'Sending failed, see the error above.');
process.exit(r.delivered ? 0 : 1);
