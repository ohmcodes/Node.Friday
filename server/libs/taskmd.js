// Parse a repository's task markdown (task.md, TODO.md, ROADMAP.md ...) into tasks. Pure: no database, no network.
// The format is deliberately forgiving so existing files load as they are; server/functions/task-prompt.js
// describes the richer form we ask other LLMs to write.

const MAX_TASKS = 500;

/** Heading or checkbox word → status category. */
const STATUS_WORDS = [
  [/^(backlog|later|ideas?|icebox|someday|future)$/, 'backlog'],
  [/^(to ?do|todo|next|planned|upcoming|ready|open|pending)$/, 'todo'],
  [/^(in[ -]?progress|doing|wip|current|now|started|active|blocked)$/, 'started'],
  [/^(in[ -]?review|review|polish)$/, 'review'],
  [/^(qa|testing|test|verify|verification)$/, 'qa'],
  [/^(done|complete|completed|shipped|finished|closed|released)$/, 'done'],
  [/^(cancelled|canceled|won'?t do|wontfix|dropped)$/, 'cancelled'],
];
const statusOf = (text) => {
  const t = text.toLowerCase().replace(/[^a-z' -]/g, ' ').replace(/\s+/g, ' ').trim();
  return STATUS_WORDS.find(([re]) => re.test(t))?.[1] || null;
};
const GENERIC = /^(tasks?|task list|to[ -]?do list|roadmap|milestones?|plan|overview|checklist|features?)$/i;
const PRIORITY = { p0: 'urgent', p1: 'high', p2: 'medium', p3: 'low', urgent: 'urgent', critical: 'urgent', high: 'high', medium: 'medium', med: 'medium', low: 'low' };
const BOX = { ' ': 'todo', '': 'todo', x: 'done', X: 'done', '~': 'started', '/': 'started', '-': 'cancelled' };

/** Pull inline markers off a title. */
function metadata(raw) {
  const out = { labels: [] };
  let t = raw;
  const take = (re, fn) => { t = t.replace(re, (...m) => (fn(...m) === false ? m[0] : ' ')); };
  take(/(?:^|\s)!(urgent|critical|high|medium|med|low)\b/gi, (_m, p) => { out.priority = PRIORITY[p.toLowerCase()]; });
  take(/[[(](?:priority:\s*)?(P[0-3]|urgent|critical|high|medium|low)[\])]/gi, (_m, p) => { out.priority = PRIORITY[p.toLowerCase()]; });
  take(/(?:^|\s)size:(XS|S|M|L|XL)\b/gi, (_m, s) => { out.difficulty = s.toUpperCase(); });
  take(/(?:^|\s)points?:(\d+(?:\.\d+)?)\b/gi, (_m, n) => { out.points = Number(n); });
  take(/(?:^|\s)est(?:imate)?:(\d+(?:\.\d+)?)h?\b/gi, (_m, n) => { out.estimate_h = Number(n); });
  take(/(?:^|\s)due:(\d{4}-\d{2}-\d{2})\b/gi, (_m, d) => { out.due_date = d; });
  take(/(?:^|\s)(?:type|kind):(bug|story|epic|task)\b/gi, (_m, k) => { out.kind = k.toLowerCase(); });
  take(/(?:^|\s)@([\w.+-]+(?:@[\w-]+\.[\w.]+)?)/g, (_m, who) => { out.assignee = who.toLowerCase(); });
  take(/(?:^|\s)#([A-Za-z][\w-]{0,30})(?![\w-])/g, (_m, l) => { if (/^[A-Z][A-Z0-9]*-\d+$/.test(l)) return false; out.labels.push(l); });
  out.title = t.replace(/\*\*|__/g, '').replace(/~~/g, '').replace(/\s+/g, ' ').trim();
  return out;
}

const keyOf = (parent, title) => `${parent ? parent + ' > ' : ''}${title.toLowerCase().replace(/\s+/g, ' ')}`.slice(0, 400);

export function parseTaskMd(source) {
  const lines = String(source || '').replace(/^﻿/, '').replace(/\r\n?/g, '\n').split('\n');
  const hasBoxes = lines.some((l) => /^\s*(?:[-*+]|\d+[.)])\s+\[[ xX~/-]?\]\s+\S/.test(l));
  const tasks = [], milestones = [], seen = new Map();
  let fence = false, status = null, milestone = null, section = null, stack = [], truncated = false;

  for (const line of lines) {
    if (/^\s*(```|~~~)/.test(line)) { fence = !fence; continue; }
    if (fence) continue;

    const heading = line.match(/^(#{1,6})\s+(.*?)\s*#*$/);
    if (heading) {
      stack = [];
      const level = heading[1].length;
      const due = heading[2].match(/\bdue:\s*(\d{4}-\d{2}-\d{2})|\((\d{4}-\d{2}-\d{2})\)/i);
      const text = heading[2].replace(/\bdue:\s*\d{4}-\d{2}-\d{2}|\(\d{4}-\d{2}-\d{2}\)/i, '').replace(/[*_`]/g, '').trim();
      if (level === 1) { status = milestone = section = null; continue; } // the file's own title
      const st = statusOf(text);
      if (level === 2) { status = st; section = null; milestone = null; } else if (st) { status = st; continue; }
      if (st || GENERIC.test(text)) continue;
      const name = text.replace(/^milestone\s*[:\-–—]\s*/i, '').slice(0, 80);
      if (!name) continue;
      if (level === 2) {
        milestone = name;
        if (!milestones.some((m) => m.name === name)) milestones.push({ name, due_date: due ? due[1] || due[2] : null });
      } else section = name;
      continue;
    }

    const item = line.match(/^(\s*)(?:[-*+]|\d+[.)])\s+(?:\[([ xX~/-]?)\](?:\s+|$))?(.*)$/);
    const indent = (item ? item[1] : line.match(/^\s*/)[0]).replace(/\t/g, '    ').length;
    while (stack.length && stack[stack.length - 1].indent >= indent) stack.pop();
    const parent = stack[stack.length - 1]?.task;

    const isTask = item && item[3].trim() && (hasBoxes ? item[2] !== undefined : true);
    if (!isTask) {
      // Indented prose and plain bullets under a task are its description.
      if (parent && line.trim()) parent.description += (parent.description ? '\n' : '') + line.trim();
      continue;
    }
    if (tasks.length >= MAX_TASKS) { truncated = true; break; }
    const meta = metadata(item[3]);
    if (!meta.title) continue;
    const boxed = item[2] !== undefined ? BOX[item[2]] : null;
    let key = keyOf(parent?.key, meta.title);
    seen.set(key, (seen.get(key) || 0) + 1);
    if (seen.get(key) > 1) key += ` #${seen.get(key)}`;
    const task = {
      ...meta, key, parentKey: parent?.key || null, description: '', milestone,
      // A ticked box wins; an empty box takes its section's status ("## In Progress" + "- [ ] x").
      category: boxed && boxed !== 'todo' ? boxed : status || boxed || 'todo',
    };
    if (section && !task.labels.includes(section)) task.labels.push(section);
    tasks.push(task);
    stack.push({ indent, task });
  }
  return { tasks, milestones: milestones.filter((m) => tasks.some((t) => t.milestone === m.name)), truncated };
}
