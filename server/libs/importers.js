// Turn other tools' export files into one plain shape. Pure: no database, no network.
// Task shape: { ref, title, description, status, priority, assignee, labels[], due, subtasks[{title,done}], comments[{author,text}] }

export function parseCsv(input) {
  const text = String(input).replace(/^﻿/, '');
  const first = text.slice(0, text.indexOf('\n') + 1 || text.length);
  const sep = (first.match(/;/g)?.length || 0) > (first.match(/,/g)?.length || 0) ? ';' : first.includes('\t') && !first.includes(',') ? '\t' : ',';
  const rows = []; let row = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') q = false; else cell += c; }
    else if (c === '"' && !cell) q = true; else if (c === sep) { row.push(cell); cell = ''; }
    else if (c === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; } else if (c !== '\r') cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((x) => x.trim()));
}

// Column names as ClickUp, Jira, Asana, Linear, Trello, Monday, Notion and Plane write them.
const COLUMNS = {
  ref: ['issue key', 'task id', 'card id', 'id', 'item id', 'issue id'],
  title: ['title', 'name', 'task name', 'summary', 'card name', 'item', 'item name', 'task'],
  description: ['description', 'details', 'body', 'task content', 'notes', 'card description', 'content'],
  status: ['status', 'state', 'list name', 'list', 'section/column', 'column', 'section', 'group'],
  priority: ['priority'],
  assignee: ['assignee_email', 'assignee email', 'assignee', 'assignees', 'person', 'owner', 'assign', 'members'],
  labels: ['labels', 'tags', 'label'],
  due: ['due_date', 'due date', 'due', 'deadline', 'duedate'],
};

const unwrap = (v) => String(v || '').trim().replace(/^\[([\s\S]*)\]$/, '$1'); // ClickUp writes [a,b]
const PRIORITY = { urgent: 'urgent', highest: 'urgent', critical: 'urgent', blocker: 'urgent', 1: 'urgent', high: 'high', 2: 'high', medium: 'medium', normal: 'medium', 3: 'medium', low: 'low', lowest: 'low', 4: 'low', none: 'none', 'no priority': 'none' };
export const priorityOf = (v) => PRIORITY[String(v || '').trim().toLowerCase()];

export function dateOf(v) {
  const s = String(v || '').trim();
  if (!s) return undefined;
  const iso = s.match(/^(\d{4}-\d{2}-\d{2})/);
  if (iso) return iso[1];
  const d = new Date(/^\d{12,13}$/.test(s) ? Number(s) : s.replace(/(\d+)(st|nd|rd|th)\b/g, '$1'));
  if (Number.isNaN(d.getTime())) return undefined;
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function fromCsv(text) {
  const rows = parseCsv(text);
  if (rows.length < 2) throw new Error('The CSV needs a header row and at least one task');
  const head = rows[0].map((h) => h.trim().toLowerCase());
  const find = (names) => { for (const n of names) { const i = head.indexOf(n); if (i >= 0) return i; } return -1; };
  const at = Object.fromEntries(Object.entries(COLUMNS).map(([k, names]) => [k, find(names)]));
  if (at.title < 0) throw new Error('No title column found (expected Name, Title, Summary, Task Name or Card Name)');
  const labelCols = head.map((h, i) => (COLUMNS.labels.includes(h) ? i : -1)).filter((i) => i >= 0); // Jira repeats "Labels"
  const tasks = rows.slice(1).map((r) => {
    const v = (k) => (at[k] >= 0 ? String(r[at[k]] || '').trim() : '');
    return {
      ref: v('ref'), title: v('title'), description: v('description'), status: v('status'), priority: priorityOf(v('priority')),
      assignee: unwrap(v('assignee')).split(/[,;]/)[0].trim(),
      labels: [...new Set(labelCols.flatMap((i) => unwrap(r[i]).split(/[,;|]/)).map((x) => x.trim()).filter(Boolean))],
      due: dateOf(v('due')), subtasks: [], comments: [],
    };
  }).filter((t) => t.title);
  return { source: 'csv', tasks };
}

export function fromTrello(board) {
  const lists = new Map(board.lists.map((l) => [l.id, l.name]));
  const members = new Map((board.members || []).map((m) => [m.id, m.fullName || m.username]));
  const checks = new Map();
  for (const c of board.checklists || []) checks.set(c.idCard, [...(checks.get(c.idCard) || []), ...c.checkItems.map((i) => ({ title: i.name, done: i.state === 'complete' }))]);
  const comments = new Map();
  for (const a of [...(board.actions || [])].reverse()) if (a.type === 'commentCard' && a.data?.card) comments.set(a.data.card.id, [...(comments.get(a.data.card.id) || []), { author: a.memberCreator?.fullName || 'Someone', text: a.data.text }]);
  const tasks = board.cards.filter((c) => !c.closed && c.name).map((c) => ({
    ref: c.id, title: c.name, description: c.desc || '', status: c.dueComplete ? 'Done' : lists.get(c.idList) || '', priority: undefined,
    assignee: members.get(c.idMembers?.[0]) || '', labels: (c.labels || []).map((l) => l.name || l.color).filter(Boolean),
    due: dateOf(c.due), subtasks: checks.get(c.id) || [], comments: comments.get(c.id) || [],
  }));
  return { source: 'trello', tasks };
}

/** A Trello board export (.json) or a CSV from any tool. */
export function parseTasks(content) {
  const s = String(content).replace(/^﻿/, '').trim();
  if (!s.startsWith('{')) return fromCsv(s);
  let data; try { data = JSON.parse(s); } catch { throw new Error('That JSON file could not be read'); }
  if (Array.isArray(data.cards) && Array.isArray(data.lists)) return fromTrello(data);
  throw new Error('Only Trello board JSON is supported. For other tools, export CSV.');
}

/** Miro (or anything else) to sticky notes: a CSV export or plain text, one note per non-empty cell or line. */
export function parseNotes(content) {
  const s = String(content).replace(/^﻿/, '');
  const cells = s.includes(',') || s.includes('"') ? parseCsv(s).flat() : s.split(/\r?\n/);
  return cells.map((c) => c.replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '').trim()).filter(Boolean).slice(0, 500);
}

/** Slack message markup to plain text. `names` maps Slack user ids to display names. */
export function slackText(text, names = {}) {
  return String(text || '')
    .replace(/<@(\w+)(\|[^>]*)?>/g, (_, id) => `@${names[id] || 'someone'}`)
    .replace(/<#\w+\|([^>]*)>/g, '#$1')
    .replace(/<!(channel|here|everyone)>/g, '@$1')
    .replace(/<(https?:[^|>]+)\|([^>]+)>/g, '[$2]($1)')
    .replace(/<(https?:[^>]+)>/g, '$1')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
}
