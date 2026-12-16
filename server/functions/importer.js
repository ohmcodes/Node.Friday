// Write parsed imports into Friyay. Importing the same file twice skips what is already there.
import { get, all, run, uid, now, json } from '../libs/db.js';
import { createIssue, ValidationError } from './issues.js';
import { parseTasks, parseNotes, slackText } from '../libs/importers.js';
import { sha256 } from '../libs/security.js';

const MAX_TASKS = 2000;
const WORDS = [
  ['done', /^(done|complete[d]?|closed|shipped|resolved|finished|released)$/], ['cancelled', /^(cancell?ed|won'?t (do|fix)|duplicate|archived)$/],
  ['qa', /(qa|test)/], ['review', /review/], ['started', /(progress|doing|active|started|wip|working)/], ['backlog', /(backlog|icebox|later|ideas?)/], ['todo', /(to ?do|open|new|next|planned|ready|not started)/],
];
const FALLBACK = { qa: ['review', 'started'], review: ['qa', 'started'], cancelled: ['done'], backlog: ['todo'], started: ['todo'] };

/** Their status name -> this project's status id: same name first, then the closest meaning. */
export function statusFor(statuses, name) {
  if (!name) return undefined;
  const n = name.trim().toLowerCase();
  const exact = statuses.find((s) => s.name.toLowerCase() === n || s.id === n);
  if (exact) return exact.id;
  const cat = WORDS.find(([, re]) => re.test(n))?.[0];
  for (const c of cat ? [cat, ...(FALLBACK[cat] || [])] : []) { const hit = statuses.find((s) => s.category === c); if (hit) return hit.id; }
  return undefined;
}

function plan(project, content) {
  let parsed;
  try { parsed = parseTasks(content); } catch (e) { throw new ValidationError(e.message); }
  if (parsed.tasks.length > MAX_TASKS) throw new ValidationError(`Too many tasks in one file (${parsed.tasks.length}). The limit is ${MAX_TASKS}.`);
  const statuses = json(project.statuses, []);
  const members = all('SELECT u.id,u.name,u.email FROM members m JOIN users u ON u.id=m.user_id WHERE m.workspace_id=?', project.workspace_id);
  const person = (v) => { const s = String(v || '').toLowerCase(); return s ? members.find((m) => m.email === s || m.name.toLowerCase() === s)?.id : undefined; };
  const have = new Set(all('SELECT custom FROM issues WHERE project_id=?', project.id).map((i) => json(i.custom, {}).src).filter(Boolean));
  const tasks = parsed.tasks.map((t) => {
    const src = `import:${parsed.source}:${t.ref || sha256(`${t.title}\n${t.description}`).slice(0, 24)}`;
    const status = statusFor(statuses, t.status);
    return { ...t, src, statusId: status, unmapped: t.status && !status ? t.status : null, assigneeId: person(t.assignee), exists: have.has(src) };
  });
  return { source: parsed.source, tasks };
}

export function previewTasks(project, content) {
  const { source, tasks } = plan(project, content);
  const fresh = tasks.filter((t) => !t.exists);
  return {
    source, total: tasks.length, new: fresh.length, skipped: tasks.length - fresh.length,
    unknownStatuses: [...new Set(fresh.map((t) => t.unmapped).filter(Boolean))],
    unknownPeople: [...new Set(fresh.filter((t) => t.assignee && !t.assigneeId).map((t) => t.assignee))],
    sample: fresh.slice(0, 20).map((t) => ({ title: t.title, status: t.status, subtasks: t.subtasks.length })),
  };
}

export function importTasks(project, userId, content) {
  const { source, tasks } = plan(project, content);
  let created = 0, subtasks = 0;
  const errors = [];
  for (const t of tasks.filter((x) => !x.exists)) {
    try {
      const unknown = t.assignee && !t.assigneeId ? `\n\n_Assigned to ${t.assignee} in the old tool._` : '';
      const issue = createIssue(project, userId, {
        title: t.title.slice(0, 200), description: (t.description || '').slice(0, 20000) + unknown, status: t.statusId, priority: t.priority,
        assignee_id: t.assigneeId, due_date: t.due, labels: [...t.labels, ...(t.unmapped ? [t.unmapped] : [])].slice(0, 20), custom: { src: t.src },
      }, { quiet: true });
      created++;
      for (const s of t.subtasks.slice(0, 100)) { createIssue(project, userId, { title: String(s.title).slice(0, 200), parent_id: issue.id, status: s.done ? statusFor(json(project.statuses, []), 'done') : undefined }, { quiet: true }); subtasks++; }
      for (const c of t.comments.slice(-100)) run('INSERT INTO comments(id,entity_type,entity_id,user_id,body,created_at) VALUES(?,?,?,?,?,?)', uid(), 'issue', issue.id, userId, `**${c.author}:** ${String(c.text).slice(0, 5000)}`, now());
    } catch (e) { errors.push(`${t.title.slice(0, 60)}: ${e.message}`); }
  }
  return { source, created, subtasks, skipped: tasks.filter((x) => x.exists).length, errors: errors.slice(0, 20) };
}

const COLORS = ['#fde68a', '#fca5a5', '#a7f3d0', '#bfdbfe', '#ddd6fe', '#fbcfe8'];
export function importNotes(workspaceId, userId, name, content) {
  const notes = parseNotes(content);
  if (!notes.length) throw new ValidationError('No text found to turn into notes');
  const id = uid(), t = now();
  run('INSERT INTO boards(id,workspace_id,project_id,kind,name,created_by,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)', id, workspaceId, null, 'whiteboard', String(name || 'Imported notes').slice(0, 120), userId, t, t);
  const per = Math.ceil(Math.sqrt(notes.length));
  notes.forEach((text, n) => run('INSERT INTO board_items(id,board_id,kind,data,z,updated_at,updated_by) VALUES(?,?,?,?,?,?,?)', uid(), id, 'sticky',
    JSON.stringify({ x: (n % per) * 180, y: Math.floor(n / per) * 140, w: 160, h: 120, text: text.slice(0, 2000), color: COLORS[n % COLORS.length] }), n, t, userId));
  return { boardId: id, notes: notes.length };
}

/** One Slack channel. Authors are kept as a name prefix, so nobody appears to have typed something in Friyay. */
export function importSlackChannel(workspaceId, userId, { channel, users = [], messages = [] }) {
  const name = String(channel || '').toLowerCase().replace(/[^a-z0-9_-]/g, '-').slice(0, 60);
  if (!name) throw new ValidationError('Channel name required');
  const names = Object.fromEntries((Array.isArray(users) ? users : []).map((u) => [u.id, u.profile?.display_name || u.real_name || u.name]));
  let row = get('SELECT * FROM channels WHERE workspace_id=? AND name=?', workspaceId, `slack-${name}`);
  if (!row) {
    const id = uid();
    run('INSERT INTO channels(id,workspace_id,name,kind,topic,created_by,created_at) VALUES(?,?,?,?,?,?,?)', id, workspaceId, `slack-${name}`, 'public', 'Imported from Slack', userId, now());
    row = get('SELECT * FROM channels WHERE id=?', id);
  }
  const threads = new Map();
  let created = 0;
  const list = messages.filter((m) => m && m.type === 'message' && m.text && !['channel_join', 'channel_leave'].includes(m.subtype)).sort((a, b) => Number(a.ts) - Number(b.ts));
  for (const m of list) {
    const id = `slack-${sha256(`${row.id}:${m.ts}:${m.user || m.username || ''}`).slice(0, 32)}`;
    const parent = m.thread_ts && m.thread_ts !== m.ts ? threads.get(m.thread_ts) || null : null;
    threads.set(m.ts, id);
    if (get('SELECT 1 FROM messages WHERE id=?', id)) continue;
    const who = names[m.user] || m.user_profile?.real_name || m.username || 'Slack user';
    run('INSERT INTO messages(id,channel_id,thread_id,user_id,body,created_at) VALUES(?,?,?,?,?,?)', id, row.id, parent, userId, `**${who}:** ${slackText(m.text, names).slice(0, 8000)}`, Math.round(Number(m.ts) * 1000) || now());
    created++;
  }
  return { channelId: row.id, channel: row.name, created };
}
