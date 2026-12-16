import { Router } from 'express';
import { get, all, run, uid, now, json } from '../libs/db.js';
import { requireAuth } from '../middleware/auth.js';
import { requireProject, getMembership, ROLE_RANK } from '../functions/access.js';
import { createIssue, updateIssue, listIssues, serializeIssue, logActivity, cycleStats, categoryOf } from '../functions/issues.js';
import { publish } from '../libs/events.js';

const r = Router();
r.use(requireAuth);

/** Issue by id, with project + membership check. Sets req.issue, req.project. */
function loadIssue(req, res, next) {
  const row = get('SELECT * FROM issues WHERE id=?', req.params.id);
  const project = row && get('SELECT * FROM projects WHERE id=?', row.project_id);
  const m = project && getMembership(req.user.id, project.workspace_id);
  if (!m) return res.status(404).json({ error: 'Issue not found' });
  req.issue = row; req.project = project; req.role = m.role; req.workspaceId = project.workspace_id;
  next();
}
const wrap = (fn) => (req, res) => {
  try { fn(req, res); } catch (e) { if (e.status) return res.status(e.status).json({ error: e.message }); throw e; }
};
const guestBlock = (req, res, next) => (req.role === 'guest' ? res.status(403).json({ error: 'Guests are read-only' }) : next());

// ---- issues ----
r.get('/projects/:pid/issues', requireProject(), (req, res) => res.json({ issues: listIssues(req.project, req.query) }));
r.post('/projects/:pid/issues', requireProject(), guestBlock, wrap((req, res) => {
  res.status(201).json({ issue: createIssue(req.project, req.user.id, req.body || {}) });
}));
r.get('/issues/:id', loadIssue, (req, res) => {
  const i = serializeIssue(req.issue, req.project);
  res.json({
    issue: i,
    subtasks: all('SELECT * FROM issues WHERE parent_id=? ORDER BY sort', i.id).map((s) => serializeIssue(s, req.project)),
    comments: all('SELECT * FROM comments WHERE entity_type=? AND entity_id=? ORDER BY created_at', 'issue', i.id),
    activity: all('SELECT * FROM activity WHERE entity_type=? AND entity_id=? ORDER BY created_at DESC LIMIT 100', 'issue', i.id).map((a) => ({ ...a, detail: json(a.detail, {}) })),
    attachments: all('SELECT id,filename,mime,size,user_id,created_at FROM attachments WHERE entity_type=? AND entity_id=?', 'issue', i.id),
    links: all('SELECT * FROM links WHERE (from_type=? AND from_id=?) OR (to_type=? AND to_id=?)', 'issue', i.id, 'issue', i.id).map((l) => {
      const otherId = l.from_id === i.id ? l.to_id : l.from_id;
      const o = get('SELECT i.title, i.seq, p.key FROM issues i JOIN projects p ON p.id=i.project_id WHERE i.id=?', otherId);
      return o && { ...l, other: { id: otherId, key: `${o.key}-${o.seq}`, title: o.title }, incoming: l.to_id === i.id };
    }).filter(Boolean),
    timeEntries: all('SELECT * FROM time_entries WHERE issue_id=? ORDER BY created_at DESC', i.id),
  });
});
r.patch('/issues/:id', loadIssue, guestBlock, wrap((req, res) => {
  res.json({ issue: updateIssue(req.project, req.issue, req.user.id, req.body || {}) });
}));
r.delete('/issues/:id', loadIssue, (req, res) => {
  const canDelete = ROLE_RANK[req.role] >= ROLE_RANK.admin || req.issue.created_by === req.user.id;
  if (!canDelete) return res.status(403).json({ error: 'Only admins or the creator can delete' });
  run('UPDATE issues SET parent_id=NULL WHERE parent_id=?', req.issue.id);
  run('DELETE FROM issues WHERE id=?', req.issue.id);
  run("DELETE FROM comments WHERE entity_type='issue' AND entity_id=?", req.issue.id);
  logActivity({ workspaceId: req.workspaceId, projectId: req.project.id, entityType: 'issue', entityId: req.issue.id, userId: req.user.id, action: 'deleted', detail: { title: req.issue.title } });
  publish({ type: 'issue.deleted', workspaceId: req.workspaceId, projectId: req.project.id, userId: req.user.id, data: { id: req.issue.id } });
  res.json({ ok: true });
});
/** Look up by human key, e.g. GET /api/issues/by-key/DRAGO-12 */
r.get('/issues/by-key/:key', (req, res) => {
  const [k, n] = String(req.params.key).split(/-(?=\d+$)/);
  const rows = all('SELECT p.*, m.role FROM projects p JOIN members m ON m.workspace_id=p.workspace_id WHERE m.user_id=? AND p.key=?', req.user.id, k);
  for (const p of rows) {
    const i = get('SELECT * FROM issues WHERE project_id=? AND seq=?', p.id, Number(n));
    if (i) return res.json({ issue: serializeIssue(i, p) });
  }
  res.status(404).json({ error: 'Issue not found' });
});

// ---- time tracking ----
r.post('/issues/:id/time', loadIssue, guestBlock, (req, res) => {
  const hours = Number(req.body?.hours);
  if (!(hours > 0 && hours <= 1000)) return res.status(400).json({ error: 'hours must be > 0' });
  run('INSERT INTO time_entries(id,issue_id,user_id,hours,note,created_at) VALUES(?,?,?,?,?,?)', uid(), req.issue.id, req.user.id, hours, req.body?.note || '', now());
  run('UPDATE issues SET spent_h=spent_h+?, updated_at=? WHERE id=?', hours, now(), req.issue.id);
  res.status(201).json({ issue: serializeIssue(get('SELECT * FROM issues WHERE id=?', req.issue.id), req.project) });
});

// ---- links (blocks / relates / duplicates) ----
r.post('/issues/:id/links', loadIssue, guestBlock, (req, res) => {
  const { toId, kind = 'relates' } = req.body || {};
  if (!['relates', 'blocks', 'duplicates'].includes(kind)) return res.status(400).json({ error: 'Invalid kind' });
  const other = get('SELECT i.id FROM issues i JOIN projects p ON p.id=i.project_id WHERE i.id=? AND p.workspace_id=?', toId, req.workspaceId);
  if (!other || toId === req.issue.id) return res.status(400).json({ error: 'Invalid target issue' });
  const id = uid();
  run('INSERT INTO links(id,from_type,from_id,to_type,to_id,kind,created_at) VALUES(?,?,?,?,?,?,?)', id, 'issue', req.issue.id, 'issue', toId, kind, now());
  res.status(201).json({ link: { id, from_id: req.issue.id, to_id: toId, kind } });
});
r.delete('/links/:id', (req, res) => {
  const l = get('SELECT * FROM links WHERE id=?', req.params.id);
  const i = l && get('SELECT p.workspace_id w FROM issues i JOIN projects p ON p.id=i.project_id WHERE i.id=?', l.from_id);
  const lm = i && getMembership(req.user.id, i.w);
  if (!lm) return res.status(404).json({ error: 'Not found' });
  if (lm.role === 'guest') return res.status(403).json({ error: 'Guests are read-only' });
  run('DELETE FROM links WHERE id=?', l.id);
  res.json({ ok: true });
});

// ---- cycles (sprints) ----
r.get('/projects/:pid/cycles', requireProject(), (req, res) => {
  res.json({ cycles: all('SELECT * FROM cycles WHERE project_id=? ORDER BY start_date', req.project.id).map((c) => ({ ...c, stats: cycleStats(req.project, c.id) })) });
});
r.post('/projects/:pid/cycles', requireProject(), guestBlock, (req, res) => {
  const { name, goal = '', start_date, end_date } = req.body || {};
  if (!name) return res.status(400).json({ error: 'Name required' });
  if (start_date && end_date && end_date < start_date) return res.status(400).json({ error: 'end_date before start_date' });
  const id = uid();
  run('INSERT INTO cycles(id,project_id,name,goal,start_date,end_date,created_at) VALUES(?,?,?,?,?,?,?)', id, req.project.id, name, goal, start_date || null, end_date || null, now());
  res.status(201).json({ cycle: get('SELECT * FROM cycles WHERE id=?', id) });
});
r.patch('/cycles/:id', (req, res) => {
  const c = get('SELECT * FROM cycles WHERE id=?', req.params.id);
  const p = c && get('SELECT * FROM projects WHERE id=?', c.project_id);
  const m = p && getMembership(req.user.id, p.workspace_id);
  if (!m || m.role === 'guest') return res.status(404).json({ error: 'Cycle not found' });
  const b = req.body || {};
  if (b.status && !['planned', 'active', 'completed'].includes(b.status)) return res.status(400).json({ error: 'Invalid status' });
  run('UPDATE cycles SET name=?,goal=?,start_date=?,end_date=?,status=? WHERE id=?', b.name ?? c.name, b.goal ?? c.goal, b.start_date ?? c.start_date, b.end_date ?? c.end_date, b.status ?? c.status, c.id);
  // completing a cycle rolls unfinished issues into the next planned cycle (or backlog)
  if (b.status === 'completed' && c.status !== 'completed') {
    const next = get("SELECT id FROM cycles WHERE project_id=? AND status='planned' AND id<>? ORDER BY start_date LIMIT 1", p.id, c.id);
    const doneIds = json(p.statuses, []).filter((s) => ['done', 'cancelled'].includes(s.category)).map((s) => s.id);
    const open = all('SELECT id,status FROM issues WHERE cycle_id=?', c.id).filter((i) => !doneIds.includes(i.status));
    for (const i of open) run('UPDATE issues SET cycle_id=? WHERE id=?', next?.id || null, i.id);
  }
  const out = get('SELECT * FROM cycles WHERE id=?', c.id);
  res.json({ cycle: { ...out, stats: cycleStats(p, c.id) } });
});
r.get('/cycles/:id/stats', (req, res) => {
  const c = get('SELECT * FROM cycles WHERE id=?', req.params.id);
  const p = c && get('SELECT * FROM projects WHERE id=?', c.project_id);
  if (!p || !getMembership(req.user.id, p.workspace_id)) return res.status(404).json({ error: 'Cycle not found' });
  res.json({ cycle: c, stats: cycleStats(p, c.id) });
});
/** Velocity: points completed per completed cycle. */
r.get('/projects/:pid/velocity', requireProject(), (req, res) => {
  const cycles = all("SELECT * FROM cycles WHERE project_id=? AND status='completed' ORDER BY end_date", req.project.id);
  res.json({ velocity: cycles.map((c) => ({ cycle: c.name, ...cycleStats(req.project, c.id) })) });
});

// ---- milestones & roadmap ----
r.get('/projects/:pid/milestones', requireProject(), (req, res) => {
  const ms = all('SELECT * FROM milestones WHERE project_id=? ORDER BY due_date', req.project.id).map((m) => {
    const is = all('SELECT status FROM issues WHERE milestone_id=?', m.id);
    return { ...m, total: is.length, done: is.filter((i) => categoryOf(req.project, i.status) === 'done').length };
  });
  res.json({ milestones: ms });
});
r.post('/projects/:pid/milestones', requireProject('member'), (req, res) => {
  if (!req.body?.name) return res.status(400).json({ error: 'Name required' });
  const id = uid();
  run('INSERT INTO milestones(id,project_id,name,due_date,description,created_at) VALUES(?,?,?,?,?,?)', id, req.project.id, req.body.name, req.body.due_date || null, req.body.description || '', now());
  res.status(201).json({ milestone: get('SELECT * FROM milestones WHERE id=?', id) });
});
r.get('/projects/:pid/roadmap', requireProject(), (req, res) => {
  res.json({
    milestones: all('SELECT * FROM milestones WHERE project_id=? ORDER BY due_date', req.project.id),
    cycles: all('SELECT * FROM cycles WHERE project_id=? ORDER BY start_date', req.project.id),
    issues: listIssues(req.project, { limit: 2000 }).filter((i) => i.start_date || i.due_date).map((i) => ({ id: i.id, key: i.key, title: i.title, status: i.status, start: i.start_date, end: i.due_date, assignee_id: i.assignee_id, milestone_id: i.milestone_id })),
  });
});

// ---- labels ----
r.get('/projects/:pid/labels', requireProject(), (req, res) => res.json({ labels: all('SELECT * FROM labels WHERE project_id=?', req.project.id) }));
r.post('/projects/:pid/labels', requireProject('member'), (req, res) => {
  const { name, color = '#7b8094' } = req.body || {};
  if (!name) return res.status(400).json({ error: 'Name required' });
  if (get('SELECT 1 FROM labels WHERE project_id=? AND name=?', req.project.id, name)) return res.status(409).json({ error: 'Label exists' });
  const id = uid(); run('INSERT INTO labels(id,project_id,name,color) VALUES(?,?,?,?)', id, req.project.id, name, color);
  res.status(201).json({ label: { id, name, color } });
});

// ---- saved filters ----
r.get('/projects/:pid/filters', requireProject(), (req, res) => {
  res.json({ filters: all('SELECT * FROM saved_filters WHERE project_id=? AND user_id=?', req.project.id, req.user.id).map((f) => ({ ...f, filter: json(f.filter, {}) })) });
});
r.post('/projects/:pid/filters', requireProject(), (req, res) => {
  if (!req.body?.name) return res.status(400).json({ error: 'Name required' });
  const id = uid(); run('INSERT INTO saved_filters(id,project_id,user_id,name,filter) VALUES(?,?,?,?,?)', id, req.project.id, req.user.id, req.body.name, JSON.stringify(req.body.filter || {}));
  res.status(201).json({ id });
});
r.delete('/filters/:id', (req, res) => { run('DELETE FROM saved_filters WHERE id=? AND user_id=?', req.params.id, req.user.id); res.json({ ok: true }); });

// ---- workload: per-assignee open points/estimate in a project ----
r.get('/projects/:pid/workload', requireProject(), (req, res) => {
  const open = listIssues(req.project, { limit: 2000 }).filter((i) => !['done', 'cancelled'].includes(categoryOf(req.project, i.status)));
  const by = {};
  for (const i of open) {
    const k = i.assignee_id || 'unassigned';
    by[k] = by[k] || { assignee_id: i.assignee_id, count: 0, points: 0, estimate_h: 0 };
    by[k].count++; by[k].points += i.points || 0; by[k].estimate_h += i.estimate_h || 0;
  }
  res.json({ workload: Object.values(by) });
});

export default r;
