# Running Friyay in public: maintainer guide

## Maintainer console (`/admin`)

It is not a user role. It needs a **deploy key** and a **one-time code** from your authenticator app, so a stolen
user account cannot reach it. It stays off until both values are set.

1. `node deploy/admin-setup.js` prints `ADMIN_KEY` and `ADMIN_TOTP_SECRET`.
2. Put both lines in `.env` (never commit them) and add the secret to your authenticator app.
3. Restart Friyay and open `<BASE_URL>/admin`.

**QR code:** until your first successful admin sign-in, the server prints a QR code to its log at every start
(Docker: `docker compose logs friday`). Scan it with the authenticator app. Anyone who can read the log before then can
copy your second factor; if that may have happened, generate a new secret. `node deploy/admin-setup.js` shows a QR too.

Without the QR: in the authenticator app choose "enter a setup key", paste `ADMIN_TOTP_SECRET`, type
"time based". The secret must be base32 (A-Z and 2-7), so use the script; an `openssl rand` string will not work.
Each server reads its own `.env`, so set this on the server you are signing in to.

| You can | Notes |
|---|---|
| See users, last seen, IP, uploads, today's volume, flags | Flags are hints only; nothing is blocked automatically |
| Open a user: files, tasks activity, messages (including direct messages), comments, security events | |
| **View as** | Read-only, 15 minutes, no presence shown. Needs your admin session in the same browser |
| Delete a file | |
| **Ban / unban** | Signs them out everywhere and removes their API tokens |
| **Delete user** | Permanent. Sole workspaces and their files go; shared ones pass to another member |

Sessions last 30 minutes. Five wrong tries from one address locks it for 15 minutes; each code works once.
Every admin action is written to the admin log, which the console cannot clear.

**Tell your users.** The console can read private messages. Say so in your privacy policy and terms before opening
sign-up; many jurisdictions require it.

## Public sign-up checklist

```ini
BASE_URL=https://your.domain
APP_SECRET=<long random string>
TRUST_PROXY=1                 # exactly the number of proxies in front, or IP limits can be bypassed
REQUIRE_EMAIL_VERIFY=true     # only after SMTP works
SMTP_HOST=...  SMTP_PORT=587  SMTP_USER=...  SMTP_PASS=...  SMTP_FROM=Friyay <no-reply@your.domain>
```

(One setting per line in the real file.) Check mail with `node deploy/test-email.js you@example.com`. Set SPF, DKIM
and DMARC for the sending domain or verification mail lands in spam.

| Setting | Default | Meaning (0 = unlimited) |
|---|---|---|
| `REGISTRATION` | open | `open`, `invite`, `closed` |
| `SIGNUPS_PER_IP_HOUR` / `_DAY` | 3 / 10 | New accounts per network address |
| `SIGNUPS_PER_DAY` | 100 | New accounts for the whole server |
| `MAX_USERS` | 0 | Total accounts |
| `ALLOWED_EMAIL_DOMAINS` | (any) | Comma separated |
| `BLOCK_DISPOSABLE_EMAIL` | true | A short list of throwaway domains |
| `MAX_WORKSPACES_PER_USER` | 5 | |
| `INVITES_PER_DAY` | 30 | Per workspace; invitations send mail |
| `STORAGE_QUOTA_MB` | 1024 | Attachments per workspace |

Claude costs: there is no server API key. Each user adds their own (stored encrypted with `APP_SECRET`, so changing that secret means users re-enter it).

Not included: CAPTCHA, content scanning of uploads, automatic backups. Back up `data/` and `uploads/` yourself.

## Email and texts: yours and theirs
Your `.env` `SMTP_*` / `TWILIO_*` send verification, password reset, 2FA and phone codes, and digests, and these never go
through a workspace's account (phone verification therefore needs your Twilio). `NOTIFY_USE_SERVER_SMTP` (true) and
`NOTIFY_USE_SERVER_SMS` (false) decide whether workspaces without their own account use yours.

## Discord bots
**Workspace bots** belong to each workspace owner: they create an application, copy the bot token and paste it in
Settings > Discord. Nothing to do on the server except being reachable over `https`.

**Your admin bot** (optional) sends you a message for every new account and answers `/friday-admin stats` and `user`.
It cannot ban or delete; use the console for that.
1. https://discord.com/developers/applications > New Application; copy Application ID and Public Key; create a Bot token.
2. In `.env`: `DISCORD_APP_ID`, `DISCORD_PUBLIC_KEY`, `DISCORD_BOT_TOKEN`, `DISCORD_ADMIN_IDS` (your Discord user ID).
3. Deploy, restart, run `node deploy/discord-setup.js`, then paste the printed URL into the portal and open the invite link.

## Backups, CAPTCHA, upload scanning
- **Backups** run every `BACKUP_EVERY_HOURS` (24) into `BACKUP_DIR` (default `data/backups`), keeping `BACKUP_KEEP` (7).
  Run one now with `node deploy/backup.js`. Restore: stop Friyay, copy `friday.db` and `uploads/` back, remove any
  `friday.db-wal` / `-shm`, start. Copy the folder off the machine too: a backup on the same disk does not survive it.
  Deleted users' data stays in old snapshots until they rotate out.
- **CAPTCHA**: create a free Cloudflare Turnstile widget for your domain and set `TURNSTILE_SITE_KEY` and
  `TURNSTILE_SECRET_KEY`. It covers sign-up and password reset.
- **Scanning**: set `UPLOAD_SCAN_CMD` (for example `clamdscan --no-summary {file}`). If the scanner fails, uploads are refused.
