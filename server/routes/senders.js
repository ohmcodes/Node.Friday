// Settings > Email & SMS: the workspace owner's own sending accounts.
import { Router } from 'express';
import { requireAuth } from '../middleware/auth.js';
import { requireWorkspace } from '../functions/access.js';
import { saveSmtp, saveSms, describeSenders, workspaceMail, workspaceSms, hasOwnSmtp } from '../functions/senders.js';
import { ValidationError } from '../functions/issues.js';
import { audit } from '../functions/workspaces.js';
import { rateLimit } from '../libs/security.js';

const r = Router();
r.use(requireAuth);
const limiter = rateLimit({ windowMs: 60000, max: 10 });
const owner = [requireWorkspace('owner'), (req, res, next) => (req.viaToken ? res.status(403).json({ error: 'Sign in to change this' }) : next())];
const handle = (fn) => async (req, res, next) => { try { await fn(req, res); } catch (e) { if (e instanceof ValidationError) return res.status(400).json({ error: e.message }); next(e); } };

r.get('/workspaces/:wid/senders', ...owner, (req, res) => res.json(describeSenders(req.workspaceId)));

for (const [kind, store] of [['email', saveSmtp], ['sms', saveSms]]) {
  r.put(`/workspaces/:wid/senders/${kind}`, limiter, ...owner, handle(async (req, res) => {
    await store(req.workspaceId, req.body || {});
    audit(req.workspaceId, req.user.id, `workspace.${kind}_sender_saved`, {}, req.ip);
    res.json(describeSenders(req.workspaceId));
  }));
  r.delete(`/workspaces/:wid/senders/${kind}`, ...owner, handle(async (req, res) => {
    await store(req.workspaceId, null);
    audit(req.workspaceId, req.user.id, `workspace.${kind}_sender_removed`, {}, req.ip);
    res.json(describeSenders(req.workspaceId));
  }));
}

// Test sends only ever go to the owner who asked.
r.post('/workspaces/:wid/senders/email/test', limiter, ...owner, handle(async (req, res) => {
  if (!hasOwnSmtp(req.workspaceId)) return res.status(409).json({ error: 'Save your email settings first' });
  const out = await workspaceMail(req.workspaceId, { to: req.user.email, subject: 'Friday test email', html: '<p>Your workspace email settings work.</p>' });
  if (!out.delivered) return res.status(502).json({ error: 'The mail server refused it. Check the host, port, user, password and From address.' });
  res.json({ ok: true, to: req.user.email });
}));
r.post('/workspaces/:wid/senders/sms/test', limiter, ...owner, handle(async (req, res) => {
  if (!describeSenders(req.workspaceId).sms) return res.status(409).json({ error: 'Save your Twilio settings first' });
  if (!req.user.phone || !req.user.phone_verified) return res.status(409).json({ error: 'Verify your own phone number first (Settings → Security)' });
  const out = await workspaceSms(req.workspaceId, req.user.phone, 'Friday test message');
  if (!out.delivered) return res.status(502).json({ error: 'Twilio refused it. Check the SID, token and From number.' });
  res.json({ ok: true });
}));

export default r;
