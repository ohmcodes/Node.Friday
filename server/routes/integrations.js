import { Router } from 'express';
import express from 'express';
import crypto from 'node:crypto';
import { get, all, run, uid, now, json } from '../libs/db.js';
import { requireAuth } from '../middleware/auth.js';
import { requireWorkspace } from '../functions/access.js';
import { createIssue, updateIssue, listIssues, categoryOf } from '../functions/issues.js';

const r = Router();

r.use(requireAuth);

r.post('/workspaces/:wid/integrations/github', requireWorkspace('admin'), (req, res) => {
  const ws = get('SELECT * FROM workspaces WHERE id=?', req.workspaceId);
  const settings = json(ws.settings, {});
  settings.github_secret = crypto.randomBytes(20).toString('hex');
  run('UPDATE workspaces SET settings=? WHERE id=?', JSON.stringify(settings), ws.id);
  res.status(201).json({ secret: settings.github_secret, payloadUrl: `/api/integrations/github/${ws.id}` });
});

// ---------- import ----------
function parseCsv(text) {
  const rows = []; let row = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') q = false; else cell += c; }
    else if (c === '"') q = true; else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; } else if (c !== '\r') cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows;
}
/** CSV import (columns: title, description, status, priority, difficulty, points, assignee_email, labels, due_date). Also accepts Plane/ClickUp-style exports with "name"/"state"/"assignee" columns. */
r.post('/projects/:pid/import/csv', express.text({ type: '*/*', limit: '5mb' }), (req, res) => {
  const project = get('SELECT * FROM projects WHERE id=?', req.params.pid);
  const m = project && get('SELECT role FROM members WHERE workspace_id=? AND user_id=?', project.workspace_id, req.user.id);
  if (!m || m.role === 'guest') return res.status(project ? 403 : 404).json({ error: 'Not allowed' });
  const rows = parseCsv(String(req.body || '')); if (rows.length < 2) return res.status(400).json({ error: 'CSV needs a header and at least one row' });
  const head = rows[0].map((x) => x.trim().toLowerCase());
  const col = (...names) => head.findIndex((h) => names.includes(h));
  const idx = { title: col('title', 'name', 'task name', 'summary'), desc: col('description', 'details', 'body'), status: col('status', 'state'), prio: col('priority'), diff: col('difficulty'), pts: col('points', 'story points', 'estimate'), who: col('assignee_email', 'assignee', 'assignee email'), labels: col('labels', 'tags'), due: col('due_date', 'due date', 'due') };
  if (idx.title < 0) return res.status(400).json({ error: 'A title/name column is required' });
  const statuses = json(project.statuses, []);
  const byName = (v) => statuses.find((s) => s.id === v || s.name.toLowerCase() === String(v).toLowerCase());
  const members = all('SELECT u.id,u.email FROM members mm JOIN users u ON u.id=mm.user_id WHERE mm.workspace_id=?', project.workspace_id);
  let created = 0; const errors = [];
  rows.slice(1).forEach((rw, i) => {
    if (!rw[idx.title]?.trim()) return;
    try {
      const get_ = (k) => (idx[k] >= 0 ? rw[idx[k]]?.trim() : '');
      const st = get_('status') && byName(get_('status'));
      const pr = ['none', 'low', 'medium', 'high', 'urgent'].includes(get_('prio')?.toLowerCase()) ? get_('prio').toLowerCase() : undefined;
      createIssue(project, req.user.id, { title: rw[idx.title].trim(), description: get_('desc') || '', status: st?.id, priority: pr, difficulty: ['XS', 'S', 'M', 'L', 'XL'].includes(get_('diff')?.toUpperCase()) ? get_('diff').toUpperCase() : undefined,
        points: get_('pts') ? Number(get_('pts')) || undefined : undefined, assignee_id: members.find((x) => x.email === get_('who')?.toLowerCase())?.id, labels: get_('labels') ? get_('labels').split(/[;|]/).map((x) => x.trim()).filter(Boolean) : [], due_date: /^\d{4}-\d{2}-\d{2}$/.test(get_('due')) ? get_('due') : undefined });
      created++;
    } catch (e) { errors.push(`row ${i + 2}: ${e.message}`); }
  });
  res.status(201).json({ created, errors });
});

// ---------- export / backup ----------
r.get('/workspaces/:wid/export', requireWorkspace('admin'), (req, res) => {
  const wid = req.workspaceId;
  const projects = all('SELECT * FROM projects WHERE workspace_id=?', wid);
  const pids = projects.map((p) => p.id); const inP = pids.map(() => '?').join(',') || "''";
  res.setHeader('Content-Disposition', 'attachment; filename="friday-export.json"');
  res.json({
    exportedAt: new Date().toISOString(), workspace: get('SELECT id,name,slug,settings,created_at FROM workspaces WHERE id=?', wid),
    members: all('SELECT u.id,u.name,u.email,m.role FROM members m JOIN users u ON u.id=m.user_id WHERE m.workspace_id=?', wid), projects,
    issues: all(`SELECT * FROM issues WHERE project_id IN (${inP})`, ...pids), cycles: all(`SELECT * FROM cycles WHERE project_id IN (${inP})`, ...pids), milestones: all(`SELECT * FROM milestones WHERE project_id IN (${inP})`, ...pids),
    docs: all('SELECT * FROM docs WHERE workspace_id=?', wid), boards: all('SELECT * FROM boards WHERE workspace_id=?', wid), boardItems: all('SELECT bi.* FROM board_items bi JOIN boards b ON b.id=bi.board_id WHERE b.workspace_id=?', wid),
    assets: all(`SELECT * FROM assets WHERE project_id IN (${inP})`, ...pids), builds: all(`SELECT * FROM builds WHERE project_id IN (${inP})`, ...pids),
    comments: all('SELECT c.* FROM comments c WHERE c.entity_type=? AND c.entity_id IN (SELECT i.id FROM issues i WHERE i.project_id IN (' + inP + '))', 'issue', ...pids),
  });
});

void listIssues; void categoryOf;
export default r;
