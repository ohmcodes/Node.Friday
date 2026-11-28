import crypto from 'node:crypto';
import { get, all, run, json } from '../libs/db.js';
import { bus } from '../libs/events.js';
import { updateIssue, logActivity } from './issues.js';
import { assertPublicUrl } from '../libs/netguard.js';

/**
 * Automation rules: { trigger: 'issue.created'|'issue.updated'|'status_changed',
 *   conditions: { status, priority, assignee_id, label, to_status, from_status },
 *   actions: [{type:'set', field, value} | {type:'assign', userId} | {type:'comment', body} | {type:'notify', userId, title} ] }
 * Rules run on bus events; `automation` flag in events prevents infinite loops.
 */
export function matches(rule, evt) {
  const c = json(rule.conditions, {});
  const i = evt.data;
  if (rule.trigger === 'status_changed' && !evt.changes?.status) return false;
  if (rule.trigger === 'issue.created' && evt.type !== 'issue.created') return false;
  if (rule.trigger === 'issue.updated' && evt.type !== 'issue.updated') return false;
  if (c.status && i.status !== c.status) return false;
  if (c.to_status && evt.changes?.status?.to !== c.to_status) return false;
  if (c.from_status && evt.changes?.status?.from !== c.from_status) return false;
  if (c.priority && i.priority !== c.priority) return false;
  if (c.assignee_id && i.assignee_id !== c.assignee_id) return false;
  if (c.label && !(i.labels || []).includes(c.label)) return false;
  return true;
}

async function runActions(rule, evt) {
  const project = get('SELECT * FROM projects WHERE id=?', evt.projectId);
  let issue = get('SELECT * FROM issues WHERE id=?', evt.data.id);
  if (!project || !issue) return;
  for (const a of json(rule.actions, [])) {
    try {
      if (a.type === 'set' && a.field) issue = get('SELECT * FROM issues WHERE id=?', updateIssue(project, issue, evt.userId, { [a.field]: a.value }).id);
      else if (a.type === 'assign') issue = get('SELECT * FROM issues WHERE id=?', updateIssue(project, issue, evt.userId, { assignee_id: a.userId }).id);
      else if (a.type === 'comment' && a.body) {
        const { uid, now } = await import('../libs/db.js');
        run('INSERT INTO comments(id,entity_type,entity_id,user_id,body,created_at) VALUES(?,?,?,?,?,?)', uid(), 'issue', issue.id, evt.userId, `[automation: ${rule.name}] ${a.body}`, now());
      } else if (a.type === 'notify' && a.userId) {
        const { notify } = await import('./notify.js');
        await notify(a.userId, { type: 'status_changed', title: a.title || `Automation: ${rule.name}`, body: issue.title, url: `/#/issue/${issue.id}`, workspaceId: project.workspace_id });
      }
    } catch (e) { console.error('[automation]', rule.name, e.message); }
  }
  logActivity({ workspaceId: project.workspace_id, projectId: project.id, entityType: 'issue', entityId: issue.id, userId: evt.userId, action: 'automation', detail: { rule: rule.name } });
}

let wired = false;
const busy = new Set(); // issue ids whose automations are running (loop guard)
export function wireAutomations() {
  if (wired) return; wired = true;
  const handler = (evt) => {
    if (evt.automation || !evt.projectId || busy.has(evt.data?.id)) return;
    for (const rule of all('SELECT * FROM automations WHERE project_id=? AND active=1', evt.projectId))
      if (matches(rule, evt)) {
        busy.add(evt.data.id);
        runActions(rule, { ...evt, automation: true }).finally(() => busy.delete(evt.data.id));
      }
  };
  bus.on('issue.created', handler);
  bus.on('issue.updated', handler);
}

// ---------- outbound webhooks (HMAC signed) ----------
export function wireWebhooks() {
  bus.on('event', async (evt) => {
    if (!evt.workspaceId || evt.type.startsWith('presence') || evt.type === 'notification.created' || evt.noWs) return;
    for (const h of all('SELECT * FROM webhooks WHERE workspace_id=? AND active=1', evt.workspaceId)) {
      const evs = String(h.events || '*').split(',').map((s) => s.trim());
      if (!evs.includes('*') && !evs.includes(evt.type) && !evs.some((e) => e.endsWith('.*') && evt.type.startsWith(e.slice(0, -1)))) continue;
      const body = JSON.stringify({ type: evt.type, at: evt.at, workspaceId: evt.workspaceId, projectId: evt.projectId, data: evt.data });
      const sig = crypto.createHmac('sha256', h.secret || '').update(body).digest('hex');
      assertPublicUrl(h.url)
        .then(() => fetch(h.url, { method: 'POST', redirect: 'manual', headers: { 'Content-Type': 'application/json', 'X-Friday-Event': evt.type, 'X-Friday-Signature': `sha256=${sig}` }, body, signal: AbortSignal.timeout(5000) }))
        .catch((e) => console.error('[webhook]', h.url, e.message));
    }
  });
}
