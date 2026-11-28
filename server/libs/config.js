import path from 'node:path';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

// Minimal .env loader (no dependency). Real environment variables win.
const envFile = path.join(ROOT, '.env');
if (fs.existsSync(envFile)) {
  for (const line of fs.readFileSync(envFile, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/i);
    if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}

const e = process.env;
if (e.NODE_ENV === 'production' && !e.APP_SECRET) throw new Error('APP_SECRET must be set in production (long random string)');
export const config = {
  port: Number(e.PORT || 3000),
  baseUrl: e.BASE_URL || `http://localhost:${e.PORT || 3000}`,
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
  twilio: { sid: e.TWILIO_SID || '', token: e.TWILIO_TOKEN || '', from: e.TWILIO_FROM || '' },
  anthropicKey: e.ANTHROPIC_API_KEY || '',
  anthropicBaseUrl: (e.ANTHROPIC_BASE_URL || 'https://api.anthropic.com').replace(/\/$/, ''),
  anthropicModel: e.ANTHROPIC_MODEL || 'claude-sonnet-5-5',
  outboxDir: e.OUTBOX_DIR || path.join(ROOT, 'data', 'outbox'),
  requireEmailVerify: (e.REQUIRE_EMAIL_VERIFY || 'false') === 'true',
};
