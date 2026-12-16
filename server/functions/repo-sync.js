// Link a repository to a project and turn its task markdown into tasks. Syncing is one way (file → Friyay).
import { get, all, run, uid, now, json } from '../libs/db.js';
import { config } from '../libs/config.js';
import { createIssue, updateIssue, ValidationError } from './issues.js';
import { parseTaskMd } from '../libs/taskmd.js';

export const MAX_MD_BYTES = 500 * 1024;
const TASK_FILES = /^(tasks?|todo|roadmap)\.(md|markdown)$/i;
const DIRS = ['', 'docs', '.friday'];

/** Accepts https://github.com/owner/repo(.git)(/tree/branch), git@github.com:owner/repo or owner/repo. */
export function parseRepo(input) {
  const s = String(input || '').trim().replace(/\/+$/, '');
  const m = s.match(/^(?:(?:https?:\/\/)?(?:www\.)?github\.com\/|git@github\.com:)?([A-Za-z0-9](?:[A-Za-z0-9-]{0,38}))\/([A-Za-z0-9._-]{1,100}?)(?:\.git)?(?:\/tree\/([\w./-]{1,200}))?$/);
  if (!m || /^\.+$/.test(m[2])) throw new ValidationError('Enter a GitHub repository such as https://github.com/owner/repo');
  return { owner: m[1], repo: m[2], branch: m[3] || null };
}

// Only the configured GitHub API host is ever contacted, so a user cannot point the server at internal addresses.
// A token is used for this request only and never stored.
async function github(repo, filePath, token, raw) {
  const url = `${config.githubApiUrl}/repos/${repo.owner}/${repo.repo}/contents/${filePath.split('/').map(encodeURIComponent).join('/')}${repo.branch ? `?ref=${encodeURIComponent(repo.branch)}` : ''}`;
  const headers = { accept: raw ? 'application/vnd.github.raw+json' : 'application/vnd.github+json', 'user-agent': 'friday' };
  if (token) headers.authorization = `Bearer ${token}`;
  const res = await fetch(url, { headers, signal: AbortSignal.timeout(15000), redirect: 'follow' }).catch(() => { throw new ValidationError('Could not reach GitHub'); });
  if (res.status === 404) return null;
  if (res.status === 401 || res.status === 403) throw new ValidationError(token ? 'GitHub refused that token or the rate limit is reached' : 'GitHub rate limit reached, or the repository is private: add an access token');
  if (!res.ok) throw new ValidationError(`GitHub answered ${res.status}`);
  if (Number(res.headers.get('content-length') || 0) > MAX_MD_BYTES * 2) throw new ValidationError('Task file is too large');
  return raw ? res.text() : res.json();
}

/** Find and read the task file. Returns { path, content }. */
export async function fetchTaskFile(repo, { path, token } = {}) {
  if (path && !/\.(md|markdown)$/i.test(path)) throw new ValidationError('Choose a markdown file');
  if (path && path.split('/').some((p) => p === '..' || p === '.')) throw new ValidationError('Invalid path');
  let found = path;
  for (const dir of found ? [] : DIRS) {
    const listing = await github(repo, dir, token, false);
    if (!listing && !dir) throw new ValidationError('Repository not found. If it is private, add an access token.');
    const hit = Array.isArray(listing) && listing.filter((f) => f.type === 'file' && TASK_FILES.test(f.name)).sort((a, b) => rank(a.name) - rank(b.name))[0];
    if (hit) { found = hit.path; break; }
  }
  if (!found) throw new ValidationError('No task.md, tasks.md, TODO.md or ROADMAP.md found. Create one with the prompt on this page.');
  const content = await github(repo, found, token, true);
  if (content === null) throw new ValidationError(`${found} was not found`);
  return { path: found, content };
}
const rank = (name) => ['task', 'tasks', 'todo', 'roadmap'].indexOf(name.split('.')[0].toLowerCase());

const statusFor = (statuses, category) => {
  const fallback = { backlog: ['todo'], started: ['todo'], review: ['qa', 'started'], qa: ['review', 'started'], cancelled: ['done'] };
  for (const c of [category, ...(fallback[category] || [])]) { const s = statuses.find((x) => x.category === c); if (s) return s.id; }
  return statuses[0].id;
};
/** Tasks this project already got from a file, by source key. */
const imported = (project) => new Map(all('SELECT * FROM issues WHERE project_id=?', project.id).map((i) => [json(i.custom, {}).src?.key, i]).filter(([k]) => k));

export function previewImport(project, content) {
  if (Buffer.byteLength(String(content || '')) > MAX_MD_BYTES) throw new ValidationError('Task file is larger than 500 KB');
  const parsed = parseTaskMd(content);
  if (!parsed.tasks.length) throw new ValidationError('No tasks found. Tasks are list items such as "- [ ] Add jumping".');
  const have = imported(project), statuses = json(project.statuses, []);
  return {
    milestones: parsed.milestones, truncated: parsed.truncated,
    tasks: parsed.tasks.map((t) => {
      const issue = have.get(t.key);
      const src = issue && json(issue.custom, {}).src;
      return { ...t, status: statusFor(statuses, t.category), action: !issue ? 'new' : src.category !== t.category ? 'update' : 'same' };
    }),
  };
}

/**
 * Create new tasks and move the ones whose box changed in the file since the last sync. A status you changed inside
 * Friyay stays unless the file changes too.
 */
export function applyImport(project, userId, content, file = 'task.md') {
  const preview = previewImport(project, content);
  const have = imported(project), ids = new Map(), result = { created: 0, updated: 0, unchanged: 0, milestones: 0, file };
  const members = all('SELECT u.id,u.email,u.name FROM members m JOIN users u ON u.id=m.user_id WHERE m.workspace_id=?', project.workspace_id);
  const assignee = (who) => who && members.find((m) => [m.email, m.email.split('@')[0], m.name, m.name.split(' ')[0]].some((x) => x.toLowerCase() === who))?.id;
  const milestoneIds = new Map(all('SELECT id,name FROM milestones WHERE project_id=?', project.id).map((m) => [m.name, m.id]));
  for (const m of preview.milestones) {
    if (milestoneIds.has(m.name)) continue;
    const id = uid();
    run('INSERT INTO milestones(id,project_id,name,due_date,description,created_at) VALUES(?,?,?,?,?,?)', id, project.id, m.name, m.due_date, '', now());
    milestoneIds.set(m.name, id); result.milestones++;
  }
  for (const t of preview.tasks) {
    const existing = have.get(t.key);
    const src = { key: t.key, category: t.category, file };
    if (existing) {
      ids.set(t.key, existing.id);
      if (t.action !== 'update') { result.unchanged++; continue; }
      updateIssue(project, existing, userId, { status: t.status, custom: { ...json(existing.custom, {}), src } });
      result.updated++; continue;
    }
    const issue = createIssue(project, userId, {
      title: t.title, description: t.description, status: t.status, priority: t.priority, difficulty: t.difficulty, points: t.points,
      estimate_h: t.estimate_h, due_date: t.due_date, kind: t.kind, labels: t.labels, assignee_id: assignee(t.assignee) || null,
      milestone_id: milestoneIds.get(t.milestone) || null, parent_id: ids.get(t.parentKey) || null, custom: { src },
    });
    ids.set(t.key, issue.id); result.created++;
  }
  return result;
}
