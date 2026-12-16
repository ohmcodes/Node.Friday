import { Router } from 'express';
import { get, all, run, uid, now, json } from '../libs/db.js';
import { randomToken } from '../libs/security.js';
import { workspaceMail, hasOwnSmtp } from '../functions/senders.js';
import { config } from '../libs/config.js';
import { requireAuth } from '../middleware/auth.js';
import { requireWorkspace, requireProject } from '../functions/access.js';
import { createWorkspace, addMember, audit } from '../functions/workspaces.js';
import { notify, esc } from '../functions/notify.js';
import { publish } from '../libs/events.js';
import { STATUS_PRESETS, CATEGORIES } from '../functions/presets.js';
import { publicWorkspace, PROTECTED_SETTINGS } from '../functions/workspaces.js';

const r = Router();
r.use(requireAuth);

// ---- workspaces ----
r.get('/workspaces', (req, res) => {
  res.json({ workspaces: all('SELECT w.*, m.role FROM members m JOIN workspaces w ON w.id=m.workspace_id WHERE m.user_id=? ORDER BY m.joined_at', req.user.id).map(publicWorkspace) });
});
r.post('/workspaces', (req, res) => {
  const name = String(req.body?.name || '').trim();
  if (!name) return res.status(400).json({ error: 'Name required' });
  if (config.maxWorkspacesPerUser && get('SELECT COUNT(*) c FROM workspaces WHERE owner_id=?', req.user.id).c >= config.maxWorkspacesPerUser)
    return res.status(403).json({ error: `Limit of ${config.maxWorkspacesPerUser} workspaces reached` });
  res.status(201).json({ workspace: createWorkspace(req.user.id, name.slice(0, 80)) });
});
r.get('/workspaces/:wid', requireWorkspace(), (req, res) => {
  const w = get('SELECT * FROM workspaces WHERE id=?', req.workspaceId);
  res.json({ workspace: { ...w, settings: json(publicWorkspace(w).settings, {}), role: req.role } });
});
r.patch('/workspaces/:wid', requireWorkspace('admin'), (req, res) => {
  const w = get('SELECT * FROM workspaces WHERE id=?', req.workspaceId);
  const asked = { ...(req.body?.settings || {}) };
  for (const k of PROTECTED_SETTINGS) delete asked[k];
  const settings = { ...json(w.settings, {}), ...asked };
  run('UPDATE workspaces SET name=?, settings=? WHERE id=?', req.body?.name ? String(req.body.name).slice(0, 80) : w.name, JSON.stringify(settings), w.id);
  audit(w.id, req.user.id, 'workspace.update', {}, req.ip);
  res.json({ workspace: publicWorkspace(get('SELECT * FROM workspaces WHERE id=?', w.id)) });
});

// Whether boards here may be shared with people outside. Owner's call, off by default.
// Turning it off deletes the existing links, so turning it on again does not quietly revive them.
r.put('/workspaces/:wid/external-sharing', requireWorkspace('owner'), (req, res) => {
  if (req.viaToken) return res.status(403).json({ error: 'Sign in to change sharing' });
  const enabled = req.body?.enabled === true;
  const settings = json(get('SELECT settings FROM workspaces WHERE id=?', req.workspaceId).settings, {});
  settings.external_sharing = enabled;
  run('UPDATE workspaces SET settings=? WHERE id=?', JSON.stringify(settings), req.workspaceId);
  const revoked = enabled ? 0 : run('UPDATE boards SET share_token=NULL, share_mode=NULL WHERE workspace_id=? AND share_token IS NOT NULL', req.workspaceId).changes;
  audit(req.workspaceId, req.user.id, 'workspace.external_sharing', { enabled, revoked }, req.ip);
  res.json({ enabled, revoked: Number(revoked) });
});

// ---- members & invites ----
r.get('/workspaces/:wid/members', requireWorkspace(), (req, res) => {
  res.json({ members: all('SELECT u.id,u.name,u.email,u.avatar,m.role FROM members m JOIN users u ON u.id=m.user_id WHERE m.workspace_id=? ORDER BY u.name', req.workspaceId) });
});
r.post('/workspaces/:wid/invites', requireWorkspace('admin'), async (req, res) => {
  const email = String(req.body?.email || '').toLowerCase().trim();
  const role = ['guest', 'member', 'admin'].includes(req.body?.role) ? req.body.role : 'member';
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return res.status(400).json({ error: 'Valid email required' });
  const w = get('SELECT * FROM workspaces WHERE id=?', req.workspaceId);
  const existing = get('SELECT id FROM users WHERE email=?', email);
  if (existing && get('SELECT 1 FROM members WHERE workspace_id=? AND user_id=?', w.id, existing.id)) return res.status(409).json({ error: 'Already a member' });
  if (config.invitesPerDay && get('SELECT COUNT(*) c FROM invites WHERE workspace_id=? AND created_at>?', w.id, now() - 24 * 3600 * 1000).c >= config.invitesPerDay)
    return res.status(429).json({ error: 'Daily invitation limit reached' });
  const token = randomToken(20);
  run('INSERT INTO invites(token,workspace_id,email,role,invited_by,created_at,shared) VALUES(?,?,?,?,?,?,?)', token, w.id, email, role, req.user.id, now(), req.body?.returnLink ? 1 : 0);
  const link = `${config.baseUrl}/#/invite/${token}`;
  // Whoever runs the mail server can read the link, so only our own server proves the recipient owns the inbox.
  if (hasOwnSmtp(w.id)) run('UPDATE invites SET shared=1 WHERE token=?', token);
  await workspaceMail(w.id, { to: email, subject: `${req.user.name} invited you to ${w.name} on Friyay`, html: `<p>${esc(req.user.name)} invited you to join <b>${esc(w.name)}</b> as ${role}.</p><p><a href="${link}" style="color:#a78bfa">Accept invitation</a></p>` });
  if (existing) notify(existing.id, { type: 'invite', title: `Invited to ${w.name}`, body: `${req.user.name} invited you`, url: `/#/invite/${token}`, workspaceId: w.id, actorId: req.user.id });
  audit(w.id, req.user.id, 'member.invite', { email, role }, req.ip);
  res.status(201).json({ invite: { token: process.env.NODE_ENV === 'test' || req.body?.returnLink ? token : undefined, email, role, link: req.body?.returnLink ? link : undefined } });
});
r.get('/workspaces/:wid/invites', requireWorkspace('admin'), (req, res) => {
  res.json({ invites: all('SELECT email,role,created_at,accepted FROM invites WHERE workspace_id=? ORDER BY created_at DESC', req.workspaceId) });
});
r.post('/invites/accept', (req, res) => {
  const inv = get('SELECT * FROM invites WHERE token=? AND accepted=0', req.body?.token);
  if (!inv) return res.status(400).json({ error: 'Invalid or used invitation' });
  if (inv.email.toLowerCase() !== req.user.email.toLowerCase()) return res.status(403).json({ error: 'This invitation was sent to a different email' });
  addMember(inv.workspace_id, req.user.id, inv.role);
  run('UPDATE invites SET accepted=1 WHERE token=?', inv.token);
  audit(inv.workspace_id, req.user.id, 'member.join', {}, req.ip);
  res.json({ workspace: publicWorkspace(get('SELECT * FROM workspaces WHERE id=?', inv.workspace_id)) });
});
r.patch('/workspaces/:wid/members/:uid', requireWorkspace('admin'), (req, res) => {
  const target = get('SELECT * FROM members WHERE workspace_id=? AND user_id=?', req.workspaceId, req.params.uid);
  if (!target) return res.status(404).json({ error: 'Member not found' });
  if (target.role === 'owner') return res.status(403).json({ error: 'Cannot change the owner' });
  const role = req.body?.role;
  if (!['guest', 'member', 'admin'].includes(role)) return res.status(400).json({ error: 'Invalid role' });
  if (role === 'admin' && req.role !== 'owner') return res.status(403).json({ error: 'Only the owner can create admins' });
  run('UPDATE members SET role=? WHERE workspace_id=? AND user_id=?', role, req.workspaceId, req.params.uid);
  audit(req.workspaceId, req.user.id, 'member.role', { user: req.params.uid, role }, req.ip);
  res.json({ ok: true });
});
r.delete('/workspaces/:wid/members/:uid', requireWorkspace('member'), (req, res) => {
  const self = req.params.uid === req.user.id;
  if (!self && !['admin', 'owner'].includes(req.role)) return res.status(403).json({ error: 'Requires admin role' });
  const target = get('SELECT * FROM members WHERE workspace_id=? AND user_id=?', req.workspaceId, req.params.uid);
  if (!target) return res.status(404).json({ error: 'Member not found' });
  if (target.role === 'owner') return res.status(403).json({ error: 'The owner cannot be removed' });
  run('DELETE FROM members WHERE workspace_id=? AND user_id=?', req.workspaceId, req.params.uid);
  run('DELETE FROM channel_members WHERE user_id=? AND channel_id IN (SELECT id FROM channels WHERE workspace_id=?)', req.params.uid, req.workspaceId);
  publish({ type: 'member.removed', userId: req.params.uid, workspaceId: req.workspaceId, noWs: true });
  audit(req.workspaceId, req.user.id, 'member.remove', { user: req.params.uid }, req.ip);
  res.json({ ok: true });
});
r.get('/workspaces/:wid/audit', requireWorkspace('admin'), (req, res) => {
  res.json({ audit: all('SELECT * FROM audit WHERE workspace_id=? ORDER BY created_at DESC LIMIT 200', req.workspaceId) });
});

// ---- projects ----
const validStatuses = (s) => Array.isArray(s) && s.length > 0 && s.length <= 30 && s.every((x) => x && /^[\w-]{1,32}$/.test(x.id) && typeof x.name === 'string' && x.name && CATEGORIES.includes(x.category)) && new Set(s.map((x) => x.id)).size === s.length;
const PROJECT_COLS = (p) => ({ ...p, statuses: json(p.statuses, []) });
r.get('/workspaces/:wid/projects', requireWorkspace(), (req, res) => {
  res.json({ projects: all('SELECT * FROM projects WHERE workspace_id=? AND archived=0 ORDER BY created_at', req.workspaceId).map(PROJECT_COLS) });
});
r.post('/workspaces/:wid/projects', requireWorkspace('member'), (req, res) => {
  const { name, type = 'game', description = '' } = req.body || {};
  if (!name || !String(name).trim()) return res.status(400).json({ error: 'Name required' });
  let key = String(req.body.key || name).toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 5) || 'PRJ';
  let k = key, n = 1;
  while (get('SELECT 1 FROM projects WHERE workspace_id=? AND key=?', req.workspaceId, k)) k = key.slice(0, 4) + ++n;
  const statuses = req.body.statuses || STATUS_PRESETS[type] || STATUS_PRESETS.web;
  if (!validStatuses(statuses)) return res.status(400).json({ error: 'statuses must be a non-empty list of {id,name,category}' });
  const id = uid();
  run('INSERT INTO projects(id,workspace_id,name,key,type,description,statuses,created_at) VALUES(?,?,?,?,?,?,?,?)',
    id, req.workspaceId, String(name).trim().slice(0, 80), k, type, description, JSON.stringify(statuses), now());
  const ch = uid();
  run('INSERT INTO channels(id,workspace_id,name,kind,project_id,created_by,created_at) VALUES(?,?,?,?,?,?,?)', ch, req.workspaceId, k.toLowerCase(), 'public', id, req.user.id, now());
  run('INSERT INTO channel_members(channel_id,user_id,last_read) VALUES(?,?,?)', ch, req.user.id, now());
  res.status(201).json({ project: PROJECT_COLS(get('SELECT * FROM projects WHERE id=?', id)) });
});
r.get('/projects/:pid', requireProject(), (req, res) => res.json({ project: PROJECT_COLS(req.project), role: req.role }));
r.patch('/projects/:pid', requireProject('admin'), (req, res) => {
  const p = req.project, b = req.body || {};
  if (b.statuses !== undefined && !validStatuses(b.statuses)) return res.status(400).json({ error: 'statuses must be a non-empty list of {id,name,category}' });
  run('UPDATE projects SET name=?, description=?, statuses=?, archived=? WHERE id=?',
    b.name ?? p.name, b.description ?? p.description, b.statuses ? JSON.stringify(b.statuses) : p.statuses, b.archived ? 1 : p.archived, p.id);
  res.json({ project: PROJECT_COLS(get('SELECT * FROM projects WHERE id=?', p.id)) });
});
r.get('/projects/:pid/statuses/presets', requireProject(), (_req, res) => res.json({ presets: STATUS_PRESETS }));

export default r;
