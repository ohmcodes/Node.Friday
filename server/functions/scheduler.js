import { all, get, run, now, json } from '../libs/db.js';
import { sendMail } from '../libs/mailer.js';
import { notify, esc } from './notify.js';
import { config } from '../libs/config.js';
import { categoryOf } from './issues.js';
import { backupIfDue } from './backup.js';

const flagged = (key) => !!get('SELECT 1 FROM scheduled_flags WHERE key=?', key);
const flag = (key) => run('INSERT OR IGNORE INTO scheduled_flags(key,at) VALUES(?,?)', key, now());
const ymd = (d) => d.toISOString().slice(0, 10);

/** Notify assignees about open tasks due today/tomorrow (once per task+due date). Returns count. */
export async function runDueSoon(at = new Date()) {
  const today = ymd(at), tomorrow = ymd(new Date(at.getTime() + 86400000));
  let n = 0;
  const rows = all(`SELECT i.id,i.title,i.seq,i.status,i.assignee_id,i.due_date,p.key,p.statuses,p.workspace_id FROM issues i JOIN projects p ON p.id=i.project_id
    WHERE i.assignee_id IS NOT NULL AND i.due_date IS NOT NULL AND i.due_date<=?`, tomorrow);
  for (const r of rows) {
    if (r.due_date < today && !flagged(`overdue:${r.id}:${r.due_date}`)) { /* overdue handled below */ }
    const cat = categoryOf({ statuses: r.statuses }, r.status);
    if (['done', 'cancelled'].includes(cat)) continue;
    const k = `due:${r.id}:${r.due_date}`;
    if (flagged(k)) continue;
    flag(k);
    const when = r.due_date < today ? 'is overdue' : r.due_date === today ? 'is due today' : 'is due tomorrow';
    await notify(r.assignee_id, { type: 'due_soon', title: `${r.key}-${r.seq} ${when}`, body: r.title, url: `/#/issue/${r.id}`, workspaceId: r.workspace_id });
    n++;
  }
  return n;
}

/** Daily/weekly email digest for users who opted in (prefs.digest = 'daily' | 'weekly'). Returns count sent. */
export async function runDigests(at = new Date()) {
  let sent = 0;
  const isMonday = at.getUTCDay() === 1;
  for (const u of all('SELECT * FROM users')) {
    const mode = json(u.prefs, {}).digest;
    if (mode !== 'daily' && !(mode === 'weekly' && isMonday)) continue;
    const key = `digest:${u.id}:${ymd(at)}`;
    if (flagged(key)) continue;
    flag(key);
    const issues = all(`SELECT i.id,i.title,i.seq,i.status,i.priority,i.due_date,p.key,p.statuses FROM issues i JOIN projects p ON p.id=i.project_id
      JOIN members m ON m.workspace_id=p.workspace_id AND m.user_id=? WHERE i.assignee_id=? ORDER BY i.due_date IS NULL, i.due_date LIMIT 50`, u.id, u.id)
      .filter((i) => !['done', 'cancelled'].includes(categoryOf({ statuses: i.statuses }, i.status)));
    const unread = get('SELECT COUNT(*) c FROM notifications WHERE user_id=? AND read=0', u.id).c;
    if (!issues.length && !unread) continue;
    const list = issues.slice(0, 15).map((i) => `<li><b>${esc(i.key)}-${i.seq}</b> ${esc(i.title)}${i.due_date ? ` <i>(due ${i.due_date})</i>` : ''}</li>`).join('');
    await sendMail({ to: u.email, subject: `Your Friyay ${mode} digest`, html: `<p>${unread} unread notification(s). You have ${issues.length} open task(s):</p><ul>${list}</ul><p><a href="${config.baseUrl}" style="color:#a78bfa">Open Friyay</a></p>` });
    sent++;
  }
  return sent;
}

export function startScheduler(everyMs = 10 * 60 * 1000) {
  const tick = () => { runDueSoon().catch((e) => console.error('[scheduler] due', e.message)); runDigests().catch((e) => console.error('[scheduler] digest', e.message)); try { backupIfDue(); } catch (e) { console.error('[scheduler] backup', e.message); } };
  setTimeout(tick, 15000).unref();
  return setInterval(tick, everyMs).unref();
}
