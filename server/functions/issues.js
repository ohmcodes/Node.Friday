import { get, all, run, uid, now, json } from '../libs/db.js';
import { publish } from '../libs/events.js';
import { notify, resolveMentions } from './notify.js';
import { CATEGORIES, DIFFICULTIES, PRIORITIES } from './presets.js';

const EDITABLE = ['title', 'description', 'status', 'priority', 'difficulty', 'points', 'estimate_h', 'assignee_id', 'cycle_id', 'milestone_id',
  'parent_id', 'labels', 'start_date', 'due_date', 'custom', 'kind', 'sort'];

export const serializeIssue = (i, project) => i && ({
  ...i, labels: json(i.labels, []), custom: json(i.custom, {}), key: project ? `${project.key}-${i.seq}` : undefined,
});

export function logActivity({ workspaceId, projectId = null, entityType, entityId, userId, action, detail = {} }) {
  run('INSERT INTO activity(id,workspace_id,project_id,entity_type,entity_id,user_id,action,detail,created_at) VALUES(?,?,?,?,?,?,?,?,?)',
    uid(), workspaceId, projectId, entityType, entityId, userId, action, JSON.stringify(detail), now());
}

export class ValidationError extends Error { constructor(m) { super(m); this.status = 400; } }

function validate(project, f, partial = false) {
  const statuses = json(project.statuses, []);
  if (f.status !== undefined && !statuses.find((s) => s.id === f.status)) throw new ValidationError(`Unknown status "${f.status}"`);
  if (f.priority !== undefined && !PRIORITIES.includes(f.priority)) throw new ValidationError('Invalid priority');
  if (f.difficulty !== undefined && f.difficulty !== null && !DIFFICULTIES.includes(f.difficulty) && !(Number.isInteger(+f.difficulty) && +f.difficulty >= 1 && +f.difficulty <= 5))
    throw new ValidationError('Invalid difficulty (XS..XL or 1..5)');
  if (!partial && (!f.title || !String(f.title).trim())) throw new ValidationError('Title required');
  if (f.assignee_id) {
    const m = get('SELECT 1 FROM members WHERE workspace_id=? AND user_id=?', project.workspace_id, f.assignee_id);
    if (!m) throw new ValidationError('Assignee is not a workspace member');
  }
  if (f.cycle_id && !get('SELECT 1 FROM cycles WHERE id=? AND project_id=?', f.cycle_id, project.id)) throw new ValidationError('Invalid cycle');
  if (f.milestone_id && !get('SELECT 1 FROM milestones WHERE id=? AND project_id=?', f.milestone_id, project.id)) throw new ValidationError('Invalid milestone');
  if (f.parent_id) {
    const par = get('SELECT project_id FROM issues WHERE id=?', f.parent_id);
    if (!par || par.project_id !== project.id) throw new ValidationError('Invalid parent');
  }
}

/** `quiet` creates without notifying anyone (bulk imports). */
export function createIssue(project, userId, input = {}, { quiet = false } = {}) {
  const f = { ...input };
  if (f.assignee === undefined && f.assignee_id === undefined) f.assignee_id = null;
  validate(project, f);
  const statuses = json(project.statuses, []);
  const status = f.status || (statuses.find((s) => s.category === 'todo') || statuses[0]).id;
  const seq = get('SELECT seq FROM projects WHERE id=?', project.id).seq + 1;
  run('UPDATE projects SET seq=? WHERE id=?', seq, project.id);
  const id = uid(), t = now();
  run(`INSERT INTO issues(id,project_id,seq,title,description,status,priority,difficulty,points,estimate_h,assignee_id,cycle_id,milestone_id,parent_id,labels,start_date,due_date,custom,kind,sort,created_by,created_at,updated_at)
       VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    id, project.id, seq, String(f.title).trim().slice(0, 300), f.description || '', status, f.priority || 'none',
    f.difficulty != null ? String(f.difficulty) : null, f.points ?? null, f.estimate_h ?? null, f.assignee_id || null, f.cycle_id || null,
    f.milestone_id || null, f.parent_id || null, JSON.stringify(f.labels || []), f.start_date || null, f.due_date || null,
    JSON.stringify(f.custom || {}), f.kind || 'task', f.sort ?? t, userId, t, t);
  const issue = serializeIssue(get('SELECT * FROM issues WHERE id=?', id), project);
  logActivity({ workspaceId: project.workspace_id, projectId: project.id, entityType: 'issue', entityId: id, userId, action: 'created', detail: { title: issue.title } });
  publish({ type: 'issue.created', workspaceId: project.workspace_id, projectId: project.id, userId, data: issue });
  if (quiet) return issue;
  if (issue.assignee_id) notify(issue.assignee_id, { type: 'assigned', title: `${issue.key}: assigned to you`, body: issue.title, url: `/#/issue/${id}`, workspaceId: project.workspace_id, actorId: userId });
  for (const uidm of resolveMentions(issue.description, project.workspace_id))
    notify(uidm, { type: 'mentioned', title: `${issue.key}: you were mentioned`, body: issue.title, url: `/#/issue/${id}`, workspaceId: project.workspace_id, actorId: userId });
  return issue;
}

export function updateIssue(project, issueRow, userId, patch = {}) {
  const f = {};
  for (const k of EDITABLE) if (patch[k] !== undefined) f[k] = patch[k];
  // friendly aliases
  if (patch.assignee !== undefined) f.assignee_id = patch.assignee;
  if (patch.estimate !== undefined) f.estimate_h = patch.estimate;
  validate(project, f, true);
  if (f.parent_id === issueRow.id) throw new ValidationError('Issue cannot be its own parent');
  const changes = {};
  const sets = [], vals = [];
  for (const [k, v] of Object.entries(f)) {
    const stored = ['labels', 'custom'].includes(k) ? JSON.stringify(v) : (k === 'difficulty' && v != null ? String(v) : v);
    if (String(stored ?? '') !== String(issueRow[k] ?? '')) { changes[k] = { from: issueRow[k], to: stored }; sets.push(`${k}=?`); vals.push(stored ?? null); }
  }
  if (!sets.length) return serializeIssue(issueRow, project);
  sets.push('updated_at=?'); vals.push(now());
  run(`UPDATE issues SET ${sets.join(',')} WHERE id=?`, ...vals, issueRow.id);
  const issue = serializeIssue(get('SELECT * FROM issues WHERE id=?', issueRow.id), project);
  logActivity({ workspaceId: project.workspace_id, projectId: project.id, entityType: 'issue', entityId: issue.id, userId, action: 'updated', detail: changes });
  publish({ type: 'issue.updated', workspaceId: project.workspace_id, projectId: project.id, userId, data: issue, changes });
  const url = `/#/issue/${issue.id}`;
  if (changes.assignee_id && issue.assignee_id)
    notify(issue.assignee_id, { type: 'assigned', title: `${issue.key}: assigned to you`, body: issue.title, url, workspaceId: project.workspace_id, actorId: userId });
  if (changes.status) {
    const st = json(project.statuses, []).find((s) => s.id === issue.status);
    for (const target of new Set([issue.assignee_id, issue.created_by]))
      notify(target, { type: 'status_changed', title: `${issue.key} moved to ${st?.name || issue.status}`, body: issue.title, url, workspaceId: project.workspace_id, actorId: userId });
  }
  if (changes.description) for (const m of resolveMentions(issue.description, project.workspace_id))
    notify(m, { type: 'mentioned', title: `${issue.key}: you were mentioned`, body: issue.title, url, workspaceId: project.workspace_id, actorId: userId });
  return issue;
}

/** Filterable list. Supports status, assignee, cycle, milestone, priority, label, parent, q, kind, difficulty, due_before. */
export function listIssues(project, q = {}) {
  const where = ['project_id=?']; const args = [project.id];
  const eq = (col, val) => { where.push(`${col}=?`); args.push(val); };
  if (q.status) { const arr = String(q.status).split(','); where.push(`status IN (${arr.map(() => '?').join(',')})`); args.push(...arr); }
  if (q.category) {
    const ids = json(project.statuses, []).filter((s) => String(q.category).split(',').includes(s.category)).map((s) => s.id);
    where.push(`status IN (${ids.map(() => '?').join(',') || "''"})`); args.push(...ids);
  }
  if (q.assignee === 'none') where.push('assignee_id IS NULL'); else if (q.assignee) eq('assignee_id', q.assignee);
  if (q.cycle === 'none') where.push('cycle_id IS NULL'); else if (q.cycle) eq('cycle_id', q.cycle);
  if (q.milestone) eq('milestone_id', q.milestone);
  if (q.priority) eq('priority', q.priority);
  if (q.difficulty) eq('difficulty', q.difficulty);
  if (q.kind) eq('kind', q.kind);
  if (q.parent === 'none') where.push('parent_id IS NULL'); else if (q.parent) eq('parent_id', q.parent);
  if (q.due_before) { where.push('due_date IS NOT NULL AND due_date<=?'); args.push(q.due_before); }
  if (q.label) { where.push('labels LIKE ?'); args.push(`%"${String(q.label).replace(/["%_]/g, '')}"%`); }
  if (q.q) { where.push('(title LIKE ? OR description LIKE ?)'); args.push(`%${q.q}%`, `%${q.q}%`); }
  const sortCol = { created: 'created_at', updated: 'updated_at', priority: 'priority', due: 'due_date', manual: 'sort' }[q.sort] || 'sort';
  const rows = all(`SELECT * FROM issues WHERE ${where.join(' AND ')} ORDER BY ${sortCol} ${q.dir === 'desc' ? 'DESC' : 'ASC'} LIMIT ?`, ...args, Math.min(Number(q.limit) || 500, 2000));
  return rows.map((r) => serializeIssue(r, project));
}

export const categoryOf = (project, statusId) => json(project.statuses, []).find((s) => s.id === statusId)?.category;

/** Cycle summary used for burndown/velocity: counts + points by category. */
export function cycleStats(project, cycleId) {
  const issues = all('SELECT status, points, estimate_h FROM issues WHERE cycle_id=?', cycleId);
  const out = { total: issues.length, done: 0, points: 0, pointsDone: 0, estimate: 0, byCategory: {} };
  for (const i of issues) {
    const c = categoryOf(project, i.status) || 'todo';
    out.byCategory[c] = (out.byCategory[c] || 0) + 1;
    out.points += i.points || 0; out.estimate += i.estimate_h || 0;
    if (c === 'done') { out.done++; out.pointsDone += i.points || 0; }
  }
  return out;
}
export { CATEGORIES };
