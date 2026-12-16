import { Router } from 'express';
import crypto from 'node:crypto';
import { get, all, run, uid, now, json } from '../libs/db.js';
import { publish } from '../libs/events.js';
import { requireAuth } from '../middleware/auth.js';
import { requireWorkspace, requireProject, getMembership } from '../functions/access.js';
import { createIssue, categoryOf, listIssues } from '../functions/issues.js';
import { notify } from '../functions/notify.js';
import { assertPublicUrl } from '../libs/netguard.js';

import { scanUpload } from '../functions/scan.js';

const r = Router();
r.use(requireAuth);
const noGuest = (req, res, next) => (req.role === 'guest' ? res.status(403).json({ error: 'Guests are read-only' }) : next());

// ---------- asset pipeline (concept -> model -> rig -> anim -> engine import -> QA -> approved) ----------
export const ASSET_STAGES = ['concept', 'modeling', 'texturing', 'rigging', 'animation', 'engine_import', 'qa', 'approved'];
export const ASSET_KINDS = ['character', 'environment', 'prop', 'vfx', 'ui', 'audio', 'animation', 'texture', 'other'];
const ser = (a) => ({ ...a, meta: json(a.meta, {}) });

r.get('/projects/:pid/assets', requireProject(), (req, res) => {
  const { stage, kind } = req.query;
  let sql = 'SELECT * FROM assets WHERE project_id=?'; const args = [req.project.id];
  if (stage) { sql += ' AND stage=?'; args.push(stage); } if (kind) { sql += ' AND kind=?'; args.push(kind); }
  res.json({ assets: all(sql + ' ORDER BY updated_at DESC', ...args).map(ser), stages: ASSET_STAGES, kinds: ASSET_KINDS });
});
r.post('/projects/:pid/assets', requireProject(), noGuest, (req, res) => {
  const { name, kind = 'prop', stage = 'concept', owner_id = null, path = '', meta = {} } = req.body || {};
  if (!name) return res.status(400).json({ error: 'Name required' });
  if (!ASSET_KINDS.includes(kind) || !ASSET_STAGES.includes(stage)) return res.status(400).json({ error: 'Invalid kind or stage' });
  if (owner_id && !getMembership(owner_id, req.workspaceId)) return res.status(400).json({ error: 'Owner is not a workspace member' });
  const id = uid(), t = now();
  run('INSERT INTO assets(id,project_id,name,kind,stage,owner_id,path,meta,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?)', id, req.project.id, name, kind, stage, owner_id, path, JSON.stringify(meta), t, t);
  publish({ type: 'asset.created', workspaceId: req.workspaceId, projectId: req.project.id, userId: req.user.id, data: { id, name, stage } });
  res.status(201).json({ asset: ser(get('SELECT * FROM assets WHERE id=?', id)) });
});
r.patch('/assets/:id', (req, res) => {
  const a = get('SELECT * FROM assets WHERE id=?', req.params.id);
  const p = a && get('SELECT * FROM projects WHERE id=?', a.project_id);
  const m = p && getMembership(req.user.id, p.workspace_id);
  if (!m || m.role === 'guest') return res.status(a ? 403 : 404).json({ error: a ? 'Guests are read-only' : 'Asset not found' });
  const b = req.body || {};
  if (b.stage && !ASSET_STAGES.includes(b.stage)) return res.status(400).json({ error: 'Invalid stage' });
  if (b.owner_id && !getMembership(b.owner_id, p.workspace_id)) return res.status(400).json({ error: 'Owner is not a workspace member' });
  const meta = { ...json(a.meta, {}), ...(b.meta || {}) };
  run('UPDATE assets SET name=?,kind=?,stage=?,owner_id=?,path=?,meta=?,updated_at=? WHERE id=?', b.name ?? a.name, b.kind ?? a.kind, b.stage ?? a.stage, b.owner_id === undefined ? a.owner_id : b.owner_id, b.path ?? a.path, JSON.stringify(meta), now(), a.id);
  if (b.stage && b.stage !== a.stage) {
    publish({ type: 'asset.stage', workspaceId: p.workspace_id, projectId: p.id, userId: req.user.id, data: { id: a.id, name: a.name, from: a.stage, to: b.stage } });
    if (a.owner_id) notify(a.owner_id, { type: 'status_changed', title: `Asset "${a.name}" moved to ${b.stage}`, url: `/#/assets/${a.id}`, workspaceId: p.workspace_id, actorId: req.user.id });
  }
  res.json({ asset: ser(get('SELECT * FROM assets WHERE id=?', a.id)) });
});
r.delete('/assets/:id', (req, res) => {
  const a = get('SELECT * FROM assets WHERE id=?', req.params.id);
  const p = a && get('SELECT * FROM projects WHERE id=?', a.project_id);
  const m = p && getMembership(req.user.id, p.workspace_id);
  if (!m || !['admin', 'owner'].includes(m.role)) return res.status(m ? 403 : 404).json({ error: 'Not allowed' });
  run('DELETE FROM assets WHERE id=?', a.id); res.json({ ok: true });
});

// ---------- builds / playtests ----------
const BUILD_STATUS = ['building', 'passed', 'failed', 'released'];
r.get('/projects/:pid/builds', requireProject(), (req, res) => {
  res.json({ builds: all('SELECT * FROM builds WHERE project_id=? ORDER BY created_at DESC LIMIT 200', req.project.id).map((b) => ({ ...b, report: json(b.report, {}) })) });
});
r.post('/projects/:pid/builds', requireProject(), noGuest, (req, res) => {
  const { version, platform = 'windows', engine = 'unity', status = 'passed', notes = '', report = {} } = req.body || {};
  if (!version) return res.status(400).json({ error: 'version required' });
  if (!BUILD_STATUS.includes(status)) return res.status(400).json({ error: 'Invalid status' });
  const id = uid();
  run('INSERT INTO builds(id,project_id,version,platform,engine,status,notes,report,created_by,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)', id, req.project.id, version, platform, engine, status, notes, JSON.stringify(report), req.user.id, now());
  const b = get('SELECT * FROM builds WHERE id=?', id);
  publish({ type: 'build.created', workspaceId: req.workspaceId, projectId: req.project.id, userId: req.user.id, data: { ...b, report } });
  let issue = null;
  if (status === 'failed') {
    for (const m of all("SELECT user_id FROM members WHERE workspace_id=? AND role IN ('owner','admin')", req.workspaceId))
      notify(m.user_id, { type: 'build_failed', title: `Build ${version} (${platform}) failed`, body: notes.slice(0, 200), url: `/#/builds/${id}`, workspaceId: req.workspaceId, actorId: req.user.id });
    if (req.body.createIssue) issue = createIssue(req.project, req.user.id, { title: `Build ${version} failed on ${platform}`, description: notes, priority: 'high', kind: 'bug', labels: ['build'] });
  }
  res.status(201).json({ build: { ...b, report }, issue });
});
r.patch('/builds/:id', (req, res) => {
  const b = get('SELECT * FROM builds WHERE id=?', req.params.id);
  const p = b && get('SELECT * FROM projects WHERE id=?', b.project_id);
  const m = p && getMembership(req.user.id, p.workspace_id);
  if (!m || m.role === 'guest') return res.status(b ? 403 : 404).json({ error: 'Not allowed' });
  if (req.body?.status && !BUILD_STATUS.includes(req.body.status)) return res.status(400).json({ error: 'Invalid status' });
  run('UPDATE builds SET status=?, notes=? WHERE id=?', req.body?.status ?? b.status, req.body?.notes ?? b.notes, b.id);
  res.json({ build: get('SELECT * FROM builds WHERE id=?', b.id) });
});

// ---------- bug reports from in-game / in-app plugins (Unity, Unreal, Blender, web SDK) ----------
r.post('/projects/:pid/bug-report', requireProject(), noGuest, async (req, res) => {
  const { title, description = '', platform, engine, buildVersion, scene, log, severity = 'medium', screenshotBase64, extra } = req.body || {};
  if (!title) return res.status(400).json({ error: 'title required' });
  const prio = { critical: 'urgent', high: 'high', medium: 'medium', low: 'low' }[severity] || 'medium';
  const ctx = [platform && `**Platform:** ${platform}`, engine && `**Engine/Source:** ${engine}`, buildVersion && `**Build:** ${buildVersion}`, scene && `**Scene/Level:** ${scene}`].filter(Boolean).join('  \n');
  const body = `${description}\n\n${ctx}${log ? `\n\n<details><summary>Log</summary>\n\n\`\`\`\n${String(log).slice(-8000)}\n\`\`\`\n</details>` : ''}${extra ? `\n\n\`\`\`json\n${JSON.stringify(extra).slice(0, 4000)}\n\`\`\`` : ''}`;
  const labels = ['bug', ...(engine ? [String(engine).toLowerCase()] : [])];
  const issue = createIssue(req.project, req.user.id, { title: String(title).slice(0, 200), description: body, priority: prio, kind: 'bug', labels, custom: { platform, engine, buildVersion, scene } });
  let attachment = null;
  if (screenshotBase64) {
    const fs = await import('node:fs'); const path = await import('node:path'); const { config } = await import('../libs/config.js');
    const buf = Buffer.from(String(screenshotBase64).replace(/^data:image\/\w+;base64,/, ''), 'base64');
    if (buf.length && buf.length < 15 * 1024 * 1024 && buf.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47])) && await scanUpload(buf)) {
      const id = uid(), rel = path.join(req.workspaceId, id + '.png');
      fs.mkdirSync(path.dirname(path.join(config.uploadDir, rel)), { recursive: true });
      fs.writeFileSync(path.join(config.uploadDir, rel), buf);
      run('INSERT INTO attachments(id,workspace_id,entity_type,entity_id,user_id,filename,mime,size,path,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)', id, req.workspaceId, 'issue', issue.id, req.user.id, 'screenshot.png', 'image/png', buf.length, rel, now());
      attachment = { id, url: `/api/attachments/${id}` };
    }
  }
  res.status(201).json({ issue, attachment });
});

// ---------- dashboard ----------
r.get('/workspaces/:wid/dashboard', requireWorkspace(), (req, res) => {
  const projects = all('SELECT * FROM projects WHERE workspace_id=? AND archived=0', req.workspaceId);
  const today = new Date().toISOString().slice(0, 10);
  const out = projects.map((p) => {
    const issues = listIssues(p, { limit: 2000 });
    const open = issues.filter((i) => !['done', 'cancelled'].includes(categoryOf(p, i.status)));
    const bugs = open.filter((i) => i.kind === 'bug');
    const lastBuild = get('SELECT version,platform,status,created_at FROM builds WHERE project_id=? ORDER BY created_at DESC LIMIT 1', p.id);
    const cycle = get("SELECT * FROM cycles WHERE project_id=? AND status='active' ORDER BY start_date DESC LIMIT 1", p.id);
    return {
      id: p.id, name: p.name, key: p.key, type: p.type, total: issues.length, open: open.length,
      done: issues.filter((i) => categoryOf(p, i.status) === 'done').length, bugs: bugs.length,
      urgent: open.filter((i) => i.priority === 'urgent').length, overdue: open.filter((i) => i.due_date && i.due_date < today).length,
      lastBuild, activeCycle: cycle && { id: cycle.id, name: cycle.name, end_date: cycle.end_date },
      assetsByStage: Object.fromEntries(all('SELECT stage, COUNT(*) c FROM assets WHERE project_id=? GROUP BY stage', p.id).map((x) => [x.stage, x.c])),
    };
  });
  const mine = all(`SELECT i.id,i.title,i.status,i.priority,i.due_date,p.key,i.seq FROM issues i JOIN projects p ON p.id=i.project_id WHERE p.workspace_id=? AND i.assignee_id=? ORDER BY i.updated_at DESC LIMIT 100`, req.workspaceId, req.user.id)
    .filter((i) => { const p = projects.find((x) => x.key === i.key); return p && !['done', 'cancelled'].includes(categoryOf(p, i.status)); })
    .map((i) => ({ ...i, key: `${i.key}-${i.seq}` }));
  res.json({ projects: out, myIssues: mine });
});

// ---------- global search ----------
r.get('/workspaces/:wid/search', requireWorkspace(), (req, res) => {
  const q = String(req.query.q || '').trim();
  if (q.length < 2) return res.json({ results: [] });
  const like = `%${q.replace(/[%_]/g, '')}%`;
  const results = [];
  for (const i of all('SELECT i.id,i.title,i.seq,p.key FROM issues i JOIN projects p ON p.id=i.project_id WHERE p.workspace_id=? AND (i.title LIKE ? OR i.description LIKE ?) ORDER BY i.updated_at DESC LIMIT 15', req.workspaceId, like, like))
    results.push({ type: 'issue', id: i.id, title: `${i.key}-${i.seq} ${i.title}`, url: `/#/issue/${i.id}` });
  for (const d of all('SELECT id,title FROM docs WHERE workspace_id=? AND (title LIKE ? OR body LIKE ?) LIMIT 10', req.workspaceId, like, like)) results.push({ type: 'doc', id: d.id, title: d.title, url: `/#/doc/${d.id}` });
  for (const b of all('SELECT id,name,kind FROM boards WHERE workspace_id=? AND name LIKE ? LIMIT 10', req.workspaceId, like)) results.push({ type: b.kind, id: b.id, title: b.name, url: `/#/board/${b.id}` });
  for (const p of all('SELECT id,name FROM projects WHERE workspace_id=? AND name LIKE ? LIMIT 5', req.workspaceId, like)) results.push({ type: 'project', id: p.id, title: p.name, url: `/#/project/${p.id}` });
  for (const a of all('SELECT a.id,a.name FROM assets a JOIN projects p ON p.id=a.project_id WHERE p.workspace_id=? AND a.name LIKE ? LIMIT 5', req.workspaceId, like)) results.push({ type: 'asset', id: a.id, title: a.name, url: `/#/assets/${a.id}` });
  res.json({ results });
});

// ---------- automations ----------
r.get('/projects/:pid/automations', requireProject(), (req, res) => {
  res.json({ automations: all('SELECT * FROM automations WHERE project_id=?', req.project.id).map((a) => ({ ...a, conditions: json(a.conditions, {}), actions: json(a.actions, []) })) });
});
r.post('/projects/:pid/automations', requireProject('admin'), (req, res) => {
  const { name, trigger, conditions = {}, actions = [] } = req.body || {};
  if (!name || !['issue.created', 'issue.updated', 'status_changed'].includes(trigger)) return res.status(400).json({ error: 'name and valid trigger required' });
  if (!Array.isArray(actions) || !actions.length || actions.some((a) => !['set', 'assign', 'comment', 'notify'].includes(a.type))) return res.status(400).json({ error: 'Valid actions required' });
  const id = uid();
  run('INSERT INTO automations(id,project_id,name,trigger,conditions,actions,created_at) VALUES(?,?,?,?,?,?,?)', id, req.project.id, name, trigger, JSON.stringify(conditions), JSON.stringify(actions), now());
  res.status(201).json({ id });
});
r.patch('/automations/:id', (req, res) => {
  const a = get('SELECT * FROM automations WHERE id=?', req.params.id);
  const p = a && get('SELECT * FROM projects WHERE id=?', a.project_id);
  const m = p && getMembership(req.user.id, p.workspace_id);
  if (!m || !['admin', 'owner'].includes(m.role)) return res.status(m ? 403 : 404).json({ error: 'Not allowed' });
  run('UPDATE automations SET active=? WHERE id=?', req.body?.active ? 1 : 0, a.id); res.json({ ok: true });
});
r.delete('/automations/:id', (req, res) => {
  const a = get('SELECT * FROM automations WHERE id=?', req.params.id);
  const p = a && get('SELECT * FROM projects WHERE id=?', a.project_id);
  const m = p && getMembership(req.user.id, p.workspace_id);
  if (!m || !['admin', 'owner'].includes(m.role)) return res.status(m ? 403 : 404).json({ error: 'Not allowed' });
  run('DELETE FROM automations WHERE id=?', a.id); res.json({ ok: true });
});

// ---------- webhooks ----------
r.get('/workspaces/:wid/webhooks', requireWorkspace('admin'), (req, res) => res.json({ webhooks: all('SELECT id,url,events,active,created_at FROM webhooks WHERE workspace_id=?', req.workspaceId) }));
r.post('/workspaces/:wid/webhooks', requireWorkspace('admin'), async (req, res) => {
  let u; try { u = await assertPublicUrl(req.body?.url); } catch (e) { return res.status(400).json({ error: e instanceof TypeError ? 'Valid url required' : e.message }); }
  const id = uid(), secret = crypto.randomBytes(20).toString('hex');
  run('INSERT INTO webhooks(id,workspace_id,url,events,secret,created_at) VALUES(?,?,?,?,?,?)', id, req.workspaceId, u.href, req.body?.events || '*', secret, now());
  res.status(201).json({ id, secret, note: 'Verify deliveries with HMAC-SHA256 of the raw body in X-Friday-Signature.' });
});
r.delete('/workspaces/:wid/webhooks/:id', requireWorkspace('admin'), (req, res) => { run('DELETE FROM webhooks WHERE id=? AND workspace_id=?', req.params.id, req.workspaceId); res.json({ ok: true }); });

export default r;
