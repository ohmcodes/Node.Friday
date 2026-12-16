import { Router } from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../libs/config.js';
import { get, all, run, uid, now, json } from '../libs/db.js';
import { requireAuth } from '../middleware/auth.js';
import { requireWorkspace, requireProject, getMembership } from '../functions/access.js';
import { accessEntity } from '../functions/entities.js';
import { BOARD_KINDS, applyBoardOp, serializeItem, autoLayout } from '../functions/boards.js';
import { BOARD_TEMPLATES, TEMPLATES_BY_KIND, renderSvg, storyboardHtml } from '../functions/board-templates.js';
import { createIssue } from '../functions/issues.js';
import { publish } from '../libs/events.js';
import { externalSharingOn } from '../functions/share.js';

const r = Router();
r.use(requireAuth);

const loadBoard = (req, res, next) => {
  const ent = accessEntity(req.user, 'board', req.params.id);
  if (!ent) return res.status(404).json({ error: 'Board not found' });
  req.board = get('SELECT * FROM boards WHERE id=?', req.params.id);
  req.workspaceId = ent.workspaceId;
  req.role = getMembership(req.user.id, ent.workspaceId).role;
  next();
};
const itemsOf = (id) => all('SELECT * FROM board_items WHERE board_id=? ORDER BY z, updated_at', id).map(serializeItem);
/** Board images live behind the login, so an exported SVG carries them inline. Only this workspace's files. */
function inlineImage(url, workspaceId) {
  const id = String(url || '').match(/^\/api\/attachments\/([\w-]+)$/)?.[1];
  const a = id && get('SELECT * FROM attachments WHERE id=? AND workspace_id=?', id, workspaceId);
  if (!a || !/^image\/(png|jpe?g|gif|webp)$/.test(a.mime) || a.size > 8 * 1024 * 1024) return null;
  try { return `data:${a.mime};base64,${fs.readFileSync(path.resolve(config.uploadDir, a.path)).toString('base64')}`; } catch { return null; }
}
// The share token is a secret: it is only returned by the /share route below.
const ser = ({ share_token, ...b }) => ({ ...b, meta: json(b.meta, {}) });

r.get('/boards/templates', (_req, res) => res.json({ templates: Object.keys(BOARD_TEMPLATES), kinds: BOARD_KINDS, byKind: TEMPLATES_BY_KIND }));

r.get('/workspaces/:wid/boards', requireWorkspace(), (req, res) => {
  const { projectId, kind } = req.query;
  let sql = 'SELECT * FROM boards WHERE workspace_id=?'; const args = [req.workspaceId];
  if (projectId) { sql += ' AND project_id=?'; args.push(projectId); }
  if (kind) { sql += ' AND kind=?'; args.push(kind); }
  res.json({ boards: all(sql + ' ORDER BY updated_at DESC', ...args).map(ser) });
});

r.post('/workspaces/:wid/boards', requireWorkspace('member'), (req, res) => {
  const { name, kind = 'whiteboard', projectId = null, template = 'blank' } = req.body || {};
  if (!name || !String(name).trim()) return res.status(400).json({ error: 'Name required' });
  if (!BOARD_KINDS.includes(kind)) return res.status(400).json({ error: 'Invalid kind' });
  if (!BOARD_TEMPLATES[template]) return res.status(400).json({ error: 'Unknown template' });
  if (projectId && !get('SELECT 1 FROM projects WHERE id=? AND workspace_id=?', projectId, req.workspaceId)) return res.status(400).json({ error: 'Invalid project' });
  const id = uid(), t = now();
  run('INSERT INTO boards(id,workspace_id,project_id,kind,name,created_by,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)', id, req.workspaceId, projectId, kind, String(name).trim().slice(0, 120), req.user.id, t, t);
  BOARD_TEMPLATES[template]().forEach((it, n) => run('INSERT INTO board_items(id,board_id,kind,data,z,updated_at,updated_by) VALUES(?,?,?,?,?,?,?)', `${id.slice(0, 8)}-${it.id}`, id, it.kind, JSON.stringify(remap(it.data, id)), n, t, req.user.id));
  publish({ type: 'board.created', workspaceId: req.workspaceId, projectId, userId: req.user.id, data: { id, name, kind } });
  res.status(201).json({ board: ser(get('SELECT * FROM boards WHERE id=?', id)), items: itemsOf(id) });
});
// connectors in templates reference template-local ids; prefix them like the nodes
function remap(data, boardId) {
  const p = (x) => (x ? `${boardId.slice(0, 8)}-${x}` : x);
  return data.from !== undefined || data.to !== undefined ? { ...data, from: p(data.from), to: p(data.to) } : data;
}

r.get('/boards/:id', loadBoard, (req, res) => res.json({ board: ser(req.board), items: itemsOf(req.board.id), role: req.role }));
r.patch('/boards/:id', loadBoard, (req, res) => {
  if (req.role === 'guest') return res.status(403).json({ error: 'Guests are read-only' });
  const meta = { ...json(req.board.meta, {}), ...(req.body?.meta || {}) };
  run('UPDATE boards SET name=?, meta=?, updated_at=? WHERE id=?', req.body?.name ?? req.board.name, JSON.stringify(meta), now(), req.board.id);
  res.json({ board: ser(get('SELECT * FROM boards WHERE id=?', req.board.id)) });
});
r.delete('/boards/:id', loadBoard, (req, res) => {
  if (req.board.created_by !== req.user.id && !['admin', 'owner'].includes(req.role)) return res.status(403).json({ error: 'Not allowed' });
  run('DELETE FROM board_items WHERE board_id=?', req.board.id);
  run('DELETE FROM boards WHERE id=?', req.board.id);
  res.json({ ok: true });
});
r.post('/boards/:id/duplicate', loadBoard, (req, res) => {
  if (req.role === 'guest') return res.status(403).json({ error: 'Guests are read-only' });
  const id = uid(), t = now();
  run('INSERT INTO boards(id,workspace_id,project_id,kind,name,meta,created_by,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?)', id, req.board.workspace_id, req.board.project_id, req.board.kind, `${req.board.name} (copy)`, req.board.meta, req.user.id, t, t);
  const map = new Map(); const src = all('SELECT * FROM board_items WHERE board_id=?', req.board.id);
  src.forEach((i) => map.set(i.id, uid()));
  for (const i of src) {
    const d = json(i.data, {});
    if (d.from) d.from = map.get(d.from) || d.from; if (d.to) d.to = map.get(d.to) || d.to; delete d.taskId;
    run('INSERT INTO board_items(id,board_id,kind,data,z,updated_at,updated_by) VALUES(?,?,?,?,?,?,?)', map.get(i.id), id, i.kind, JSON.stringify(d), i.z, t, req.user.id);
  }
  res.status(201).json({ board: ser(get('SELECT * FROM boards WHERE id=?', id)) });
});

// ---- public read-only link (creator or workspace admin) ----
const canShare = (req, res, next) => {
  if (req.role === 'guest' || (req.board.created_by !== req.user.id && !['admin', 'owner'].includes(req.role))) return res.status(403).json({ error: 'Only the board creator or an admin can share it' });
  next();
};
const shareState = (b, workspaceId) => ({ allowed: externalSharingOn(workspaceId), mode: b.share_mode || 'off', path: b.share_token ? `/share/${b.share_token}` : null });
r.get('/boards/:id/share', loadBoard, canShare, (req, res) => res.json(shareState(req.board, req.workspaceId)));
r.post('/boards/:id/share', loadBoard, canShare, (req, res) => {
  const { mode, newLink } = req.body || {};
  if (!['off', 'link', 'public'].includes(mode)) return res.status(400).json({ error: "mode must be 'off', 'link' or 'public'" });
  if (mode !== 'off' && !externalSharingOn(req.workspaceId)) return res.status(403).json({ error: 'External sharing is turned off for this workspace. The owner can turn it on in Settings → Team.' });
  const token = mode === 'off' ? null : (!newLink && req.board.share_token) || crypto.randomBytes(24).toString('base64url');
  run('UPDATE boards SET share_token=?, share_mode=? WHERE id=?', token, mode === 'off' ? null : mode, req.board.id);
  res.json(shareState({ share_token: token, share_mode: mode === 'off' ? null : mode }, req.workspaceId));
});

// ---- items via REST (same engine as the WebSocket 'board.op') ----
const errStatus = (e) => (/read-only/.test(e) ? 403 : /not found/i.test(e) ? 404 : 400);
r.post('/boards/:id/items', loadBoard, (req, res) => {
  const out = applyBoardOp(req.user, req.board.id, { op: 'add', ...req.body });
  res.status(out.error ? errStatus(out.error) : 201).json(out);
});
r.patch('/boards/:id/items/:itemId', loadBoard, (req, res) => {
  const out = applyBoardOp(req.user, req.board.id, { op: 'update', id: req.params.itemId, ...req.body });
  res.status(out.error ? errStatus(out.error) : 200).json(out);
});
r.delete('/boards/:id/items/:itemId', loadBoard, (req, res) => {
  const out = applyBoardOp(req.user, req.board.id, { op: 'delete', id: req.params.itemId });
  res.status(out.error ? errStatus(out.error) : 200).json(out);
});

// ---- flowchart helpers ----
r.post('/boards/:id/layout', loadBoard, (req, res) => {
  if (req.role === 'guest') return res.status(403).json({ error: 'Guests are read-only' });
  const positions = autoLayout(itemsOf(req.board.id), { direction: req.body?.direction === 'TB' ? 'TB' : 'LR' });
  for (const p of positions) applyBoardOp(req.user, req.board.id, { op: 'update', id: p.id, data: { x: p.x, y: p.y } });
  res.json({ moved: positions.length });
});

// ---- export ----
r.get('/boards/:id/export.svg', loadBoard, (req, res) => {
  res.setHeader('Content-Type', 'image/svg+xml'); res.setHeader('Content-Security-Policy', "default-src 'none'; img-src data:; style-src 'unsafe-inline'; sandbox"); res.send(renderSvg(itemsOf(req.board.id), { title: req.board.name, image: (url) => inlineImage(url, req.workspaceId) }));
});
r.get('/boards/:id/export.json', loadBoard, (req, res) => res.json({ board: ser(req.board), items: itemsOf(req.board.id) }));
r.get('/boards/:id/export.html', loadBoard, (req, res) => {
  res.setHeader('Content-Type', 'text/html; charset=utf-8'); res.setHeader('Content-Security-Policy', "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'");
  res.send(storyboardHtml(req.board, itemsOf(req.board.id)));
});

// ---- board -> tasks ----
r.post('/boards/:id/to-tasks', loadBoard, (req, res) => {
  const { projectId, itemIds } = req.body || {};
  const project = get('SELECT * FROM projects WHERE id=? AND workspace_id=?', projectId, req.workspaceId);
  if (!project) return res.status(400).json({ error: 'Valid projectId required' });
  if (req.role === 'guest') return res.status(403).json({ error: 'Guests are read-only' });
  const pick = itemsOf(req.board.id).filter((i) => ['sticky', 'shape', 'frame'].includes(i.kind) && (i.text || i.title) && !i.taskId && (!itemIds || itemIds.includes(i.id)));
  const created = [];
  for (const i of pick) {
    const issue = createIssue(project, req.user.id, { title: String(i.text || i.title).slice(0, 200), description: `From board "${req.board.name}"` + (i.notes ? `\n\n${i.notes}` : '') });
    applyBoardOp(req.user, req.board.id, { op: 'update', id: i.id, data: { taskId: issue.id, taskKey: issue.key } });
    created.push(issue);
  }
  res.status(201).json({ created });
});

export default r;
