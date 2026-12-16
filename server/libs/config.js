import path from 'node:path';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

// Minimal .env loader (no dependency). Real environment variables win.
const envFile = path.join(ROOT, '.env');
// Tests never read .env: a developer's real SMTP or API settings would send real mail and change results.
if (process.env.NODE_ENV !== 'test' && fs.existsSync(envFile)) {
  for (const line of fs.readFileSync(envFile, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/i);
    if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}

const e = process.env;
if (e.NODE_ENV === 'production' && !e.APP_SECRET) throw new Error('APP_SECRET must be set in production (long random string)');
const limit = (v, dflt) => (v === undefined || v === '' ? (e.NODE_ENV === 'test' ? 0 : dflt) : Math.max(0, Number(v) || 0));
const list = (v) => String(v || '').toLowerCase().split(',').map((x) => x.trim()).filter(Boolean);
export const config = {
  port: Number(e.PORT || 3023),
  baseUrl: e.BASE_URL || `http://localhost:${e.PORT || 3023}`,
  secret: e.APP_SECRET || 'dev-secret-change-me',
  dbPath: e.DB_PATH || path.join(ROOT, 'data', 'friday.db'),
  uploadDir: e.UPLOAD_DIR || path.join(ROOT, 'uploads'),
  maxUploadMb: Number(e.MAX_UPLOAD_MB || 200),
  smtp: {
    host: e.SMTP_HOST || '',
    port: Number(e.SMTP_PORT || 587),
    user: e.SMTP_USER || '',
    pass: e.SMTP_PASS || '',
    from: e.SMTP_FROM || 'Friday <no-reply@friday.local>',
  },
  // Where the landing page's contact form is delivered. Never sent to the browser.
  contactEmail: e.CONTACT_EMAIL || (String(e.SMTP_USER || '').includes('@') ? e.SMTP_USER : ''),
  twilioApiBase: e.TWILIO_API_BASE || 'https://api.twilio.com',
  // Workspaces without their own account: send their notifications through ours?
  notifyUseServerSmtp: (e.NOTIFY_USE_SERVER_SMTP || 'true') === 'true',
  notifyUseServerSms: (e.NOTIFY_USE_SERVER_SMS || 'false') === 'true',
  twilio: { sid: e.TWILIO_SID || '', token: e.TWILIO_TOKEN || '', from: e.TWILIO_FROM || '' },
  anthropicBaseUrl: (e.ANTHROPIC_BASE_URL || 'https://api.anthropic.com').replace(/\/$/, ''),
  anthropicModel: e.ANTHROPIC_MODEL || 'claude-sonnet-5-5',
  outboxDir: e.OUTBOX_DIR || path.join(ROOT, 'data', 'outbox'),
  requireEmailVerify: (e.REQUIRE_EMAIL_VERIFY || 'false') === 'true',
  // ---- public-sign-up limits (0 = unlimited). Off under tests unless a test turns them on. ----
  registration: ['open', 'invite', 'closed'].includes(e.REGISTRATION) ? e.REGISTRATION : 'open',
  signupsPerIpHour: limit(e.SIGNUPS_PER_IP_HOUR, 3),
  signupsPerIpDay: limit(e.SIGNUPS_PER_IP_DAY, 10),
  signupsPerDay: limit(e.SIGNUPS_PER_DAY, 100),
  maxUsers: limit(e.MAX_USERS, 0),
  allowedEmailDomains: list(e.ALLOWED_EMAIL_DOMAINS),
  blockDisposableEmail: (e.BLOCK_DISPOSABLE_EMAIL || 'true') === 'true',
  maxWorkspacesPerUser: limit(e.MAX_WORKSPACES_PER_USER, 5),
  invitesPerDay: limit(e.INVITES_PER_DAY, 30),
  storageQuotaMb: limit(e.STORAGE_QUOTA_MB, 1024),
  adminKey: e.ADMIN_KEY || '',
  adminTotpSecret: (e.ADMIN_TOTP_SECRET || '').replace(/\s/g, ''),
  // ---- backups (0 hours = off), CAPTCHA and upload scanning (off until set) ----
  backupDir: e.BACKUP_DIR || path.join(path.dirname(e.DB_PATH || path.join(ROOT, 'data', 'friday.db')), 'backups'),
  backupEveryHours: limit(e.BACKUP_EVERY_HOURS, 24),
  backupKeep: limit(e.BACKUP_KEEP, 7),
  turnstileSiteKey: e.TURNSTILE_SITE_KEY || '',
  turnstileSecret: e.TURNSTILE_SECRET_KEY || '',
  turnstileVerifyUrl: e.TURNSTILE_VERIFY_URL || 'https://challenges.cloudflare.com/turnstile/v0/siteverify',
  uploadScanCmd: e.UPLOAD_SCAN_CMD || '',
  // The maintainer's own admin bot (optional). Workspace bots are set up by each owner in the app.
  discordAppId: e.DISCORD_APP_ID || '',
  discordPublicKey: e.DISCORD_PUBLIC_KEY || '',
  discordBotToken: e.DISCORD_BOT_TOKEN || '',
  discordAdminIds: list(e.DISCORD_ADMIN_IDS),
  discordApiBase: e.DISCORD_API_BASE || '', // tests only: where Discord webhook calls go
  githubApiUrl: (e.GITHUB_API_URL || 'https://api.github.com').replace(/\/$/, ''),
};
