import { Router } from 'express';
import crypto from 'node:crypto';
import { get, run, uid, now, json } from '../libs/db.js';
import { updateIssue } from '../functions/issues.js';

// Public (unauthenticated, signature-verified) endpoints. File name starts with _ so it is mounted BEFORE
// routers that apply requireAuth to everything under /api.
const r = Router();

// ---------- GitHub: commits / PRs mention GAME-12 -> comment on the task, merged PR -> done ----------
// Configure in GitHub: Payload URL  <base>/api/integrations/github/<workspaceId>   content type: application/json   secret: workspace "github_secret".
r.post('/integrations/github/:wid', (req, res) => {
  const raw = req.rawBody; // captured by express.json verify() in app.js (needed for the HMAC)
  if (!raw) return res.status(400).json({ error: 'JSON body required' });
  const ws = get('SELECT * FROM workspaces WHERE id=?', req.params.wid);
  const secret = ws && json(ws.settings, {}).github_secret;
  if (!ws || !secret) return res.status(404).json({ error: 'Not configured' });
  const sig = String(req.headers['x-hub-signature-256'] || '');
  const calc = 'sha256=' + crypto.createHmac('sha256', secret).update(raw).digest('hex');
  if (sig.length !== calc.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(calc))) return res.status(401).json({ error: 'Bad signature' });
  const ev = req.body || {};
  const kind = req.headers['x-github-event'];
  const actor = get('SELECT owner_id FROM workspaces WHERE id=?', ws.id).owner_id;
  const texts = [];
  if (kind === 'push') for (const c of ev.commits || []) texts.push({ text: c.message, url: c.url, label: `Commit ${String(c.id).slice(0, 7)} by ${c.author?.name || 'unknown'}` });
  if (kind === 'pull_request') texts.push({ text: `${ev.pull_request?.title || ''} ${ev.pull_request?.body || ''}`, url: ev.pull_request?.html_url, label: `PR #${ev.pull_request?.number} ${ev.action}${ev.pull_request?.merged ? ' (merged)' : ''}`, merged: ev.action === 'closed' && ev.pull_request?.merged });
  let linked = 0;
  for (const t of texts) {
    const seen = new Set();
    for (const m of String(t.text).matchAll(/\b([A-Z][A-Z0-9]{0,5})-(\d+)\b/g)) {
      const k = `${m[1]}-${m[2]}`; if (seen.has(k)) continue; seen.add(k);
      const p = get('SELECT * FROM projects WHERE workspace_id=? AND key=?', ws.id, m[1]);
      const issue = p && get('SELECT * FROM issues WHERE project_id=? AND seq=?', p.id, Number(m[2]));
      if (!issue) continue;
      run('INSERT INTO comments(id,entity_type,entity_id,user_id,body,created_at) VALUES(?,?,?,?,?,?)', uid(), 'issue', issue.id, actor, `🔗 ${t.label}${t.url ? ` — ${t.url}` : ''}`, now());
      if (t.merged && /\b(fix(es|ed)?|close[sd]?|resolve[sd]?)\b/i.test(t.text)) {
        const done = json(p.statuses, []).find((s) => s.category === 'done');
        if (done && issue.status !== done.id) updateIssue(p, issue, actor, { status: done.id });
      }
      linked++;
    }
  }
  res.json({ ok: true, linked });
});

export default r;
