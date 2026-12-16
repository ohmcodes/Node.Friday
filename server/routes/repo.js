// Repository link + task.md import for a project.
import { Router } from 'express';
import { run, json } from '../libs/db.js';
import { requireAuth } from '../middleware/auth.js';
import { requireProject } from '../functions/access.js';
import { rateLimit } from '../libs/security.js';
import { parseRepo, fetchTaskFile, previewImport, applyImport } from '../functions/repo-sync.js';
import { TASK_MD_PROMPT } from '../functions/task-prompt.js';

const r = Router();
r.use(requireAuth);
const limiter = rateLimit({ windowMs: 60000, max: 10 });
const handle = (fn) => async (req, res) => {
  try { await fn(req, res); } catch (e) { if (!e.status) console.error(e); res.status(e.status || 500).json({ error: e.status ? e.message : 'Internal error' }); }
};

r.get('/task-prompt', (_req, res) => res.json({ prompt: TASK_MD_PROMPT }));
r.get('/projects/:pid/repo', requireProject(), (req, res) => res.json({ repo: json(req.project.repo, null) }));

r.put('/projects/:pid/repo', requireProject('member'), handle((req, res) => {
  const url = String(req.body?.url || '').trim();
  let repo = null;
  if (url) { const p = parseRepo(url); repo = { url: `https://github.com/${p.owner}/${p.repo}${p.branch ? `/tree/${p.branch}` : ''}`, path: String(req.body?.path || '').trim().slice(0, 200) || null }; }
  run('UPDATE projects SET repo=? WHERE id=?', repo && JSON.stringify(repo), req.project.id);
  res.json({ repo });
}));

/** Body { content, file } for a file picked in the browser; otherwise the linked repository is read ({ token } if private). */
async function source(req) {
  if (typeof req.body?.content === 'string') return { content: req.body.content, file: String(req.body.file || 'task.md').slice(0, 200) };
  const linked = json(req.project.repo, null);
  if (!linked) throw Object.assign(new Error('Link a repository or choose a task file first'), { status: 400 });
  const got = await fetchTaskFile(parseRepo(linked.url), { path: linked.path, token: String(req.body?.token || '').trim() });
  return { content: got.content, file: got.path };
}

r.post('/projects/:pid/tasksmd/preview', limiter, requireProject('member'), handle(async (req, res) => {
  const { content, file } = await source(req);
  res.json({ file, content, ...previewImport(req.project, content) });
}));
r.post('/projects/:pid/tasksmd/import', limiter, requireProject('member'), handle(async (req, res) => {
  const { content, file } = await source(req);
  res.status(201).json(applyImport(req.project, req.user.id, content, file));
}));

export default r;
