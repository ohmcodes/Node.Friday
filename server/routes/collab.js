import { Router } from 'express';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { get, all, run, uid, now, json } from '../libs/db.js';
import { config } from '../libs/config.js';
import { publish } from '../libs/events.js';
import { requireAuth } from '../middleware/auth.js';
import { getMembership } from '../functions/access.js';
import { accessEntity } from '../functions/entities.js';
import { notify, resolveMentions } from '../functions/notify.js';
import { logActivity } from '../functions/issues.js';

const r = Router();
r.use(requireAuth);
const TYPES = ['issue', 'doc', 'board', 'board_item', 'message', 'asset'];

// ---------- comments (threaded, with @mentions) ----------
r.get('/comments', (req, res) => {
  const { entityType, entityId } = req.query;
  if (!TYPES.includes(entityType) || !accessEntity(req.user, entityType, entityId)) return res.status(404).json({ error: 'Not found' });
  const rows = all('SELECT c.*, u.name author_name FROM comments c JOIN users u ON u.id=c.user_id WHERE entity_type=? AND entity_id=? ORDER BY created_at', entityType, entityId);
  const reacts = all('SELECT entity_id,user_id,emoji FROM reactions WHERE entity_type=? AND entity_id IN (SELECT id FROM comments WHERE entity_type=? AND entity_id=?)', 'comment', entityType, entityId);
  res.json({ comments: rows.map((c) => ({ ...c, reactions: reacts.filter((x) => x.entity_id === c.id) })) });
});
r.post('/comments', (req, res) => {
  const { entityType, entityId, body, parentId } = req.body || {};
  const ent = TYPES.includes(entityType) && accessEntity(req.user, entityType, entityId);
  if (!ent) return res.status(404).json({ error: 'Not found' });
  if (!body || !String(body).trim()) return res.status(400).json({ error: 'Body required' });
  if (parentId) {
    const par = get('SELECT * FROM comments WHERE id=? AND entity_type=? AND entity_id=?', parentId, entityType, entityId);
    if (!par) return res.status(400).json({ error: 'Invalid parent comment' });
  }
  const id = uid(), t = now();
  run('INSERT INTO comments(id,entity_type,entity_id,parent_id,user_id,body,created_at) VALUES(?,?,?,?,?,?,?)', id, entityType, entityId, parentId || null, req.user.id, String(body), t);
  const mentioned = resolveMentions(body, ent.workspaceId);
  for (const m of mentioned) notify(m, { type: 'mentioned', title: `${req.user.name} mentioned you in ${ent.title}`, body: String(body).slice(0, 200), url: ent.url, workspaceId: ent.workspaceId, actorId: req.user.id });
  for (const o of new Set(ent.owners.filter((x) => x && !mentioned.includes(x))))
    notify(o, { type: 'comment', title: `${req.user.name} commented on ${ent.title}`, body: String(body).slice(0, 200), url: ent.url, workspaceId: ent.workspaceId, actorId: req.user.id });
  if (entityType === 'issue') logActivity({ workspaceId: ent.workspaceId, projectId: ent.projectId, entityType, entityId, userId: req.user.id, action: 'commented', detail: { comment: id } });
  const comment = { ...get('SELECT * FROM comments WHERE id=?', id), author_name: req.user.name };
  publish({ type: 'comment.created', workspaceId: ent.workspaceId, projectId: ent.projectId, userId: req.user.id, ...(ent.channelId ? { room: `channel:${ent.channelId}` } : {}), data: comment });
  res.status(201).json({ comment });
});
function ownComment(req, res) {
  const c = get('SELECT * FROM comments WHERE id=?', req.params.id);
  const ent = c && accessEntity(req.user, c.entity_type, c.entity_id);
  if (!ent) { res.status(404).json({ error: 'Not found' }); return null; }
  return { c, ent };
}
r.patch('/comments/:id', (req, res) => {
  const x = ownComment(req, res); if (!x) return;
  if (req.body?.resolved !== undefined) {
    if (getMembership(req.user.id, x.ent.workspaceId).role === 'guest') return res.status(403).json({ error: 'Guests cannot resolve comments' });
    run('UPDATE comments SET resolved=? WHERE id=?', req.body.resolved ? 1 : 0, x.c.id); }
  if (req.body?.body !== undefined) {
    if (x.c.user_id !== req.user.id) return res.status(403).json({ error: 'Only the author can edit' });
    run('UPDATE comments SET body=?, edited_at=? WHERE id=?', String(req.body.body), now(), x.c.id);
  }
  res.json({ comment: get('SELECT * FROM comments WHERE id=?', x.c.id) });
});
r.delete('/comments/:id', (req, res) => {
  const x = ownComment(req, res); if (!x) return;
  const role = getMembership(req.user.id, x.ent.workspaceId).role;
  if (x.c.user_id !== req.user.id && !['admin', 'owner'].includes(role)) return res.status(403).json({ error: 'Not allowed' });
  run('DELETE FROM comments WHERE id=? OR parent_id=?', x.c.id, x.c.id);
  res.json({ ok: true });
});

// ---------- reactions (toggle) ----------
r.post('/reactions', (req, res) => {
  const { entityType, entityId, emoji } = req.body || {};
  const ok = ['comment', ...TYPES].includes(entityType) && (entityType === 'comment'
    ? (() => { const c = get('SELECT * FROM comments WHERE id=?', entityId); return c && accessEntity(req.user, c.entity_type, c.entity_id); })()
    : accessEntity(req.user, entityType, entityId));
  if (!ok || !emoji || String(emoji).length > 16) return res.status(400).json({ error: 'Invalid reaction' });
  const had = get('SELECT 1 FROM reactions WHERE entity_type=? AND entity_id=? AND user_id=? AND emoji=?', entityType, entityId, req.user.id, emoji);
  if (had) run('DELETE FROM reactions WHERE entity_type=? AND entity_id=? AND user_id=? AND emoji=?', entityType, entityId, req.user.id, emoji);
  else run('INSERT INTO reactions(entity_type,entity_id,user_id,emoji) VALUES(?,?,?,?)', entityType, entityId, req.user.id, emoji);
  const wid = ok.workspaceId;
  publish({ type: 'reaction.changed', workspaceId: wid, userId: req.user.id, data: { entityType, entityId, emoji, on: !had } });
  res.json({ on: !had, reactions: all('SELECT user_id,emoji FROM reactions WHERE entity_type=? AND entity_id=?', entityType, entityId) });
});

// ---------- attachments: paste / drag-drop screenshots, video, files ----------
const ALLOWED = /^(image\/(png|jpe?g|gif|webp|avif|bmp|svg\+xml)|video\/(mp4|webm|quicktime|x-matroska)|audio\/(mpeg|wav|ogg|webm|mp4)|application\/(pdf|zip|json|x-zip-compressed|octet-stream)|text\/(plain|markdown|csv)|model\/(gltf-binary|gltf\+json))$/;
const INLINE_SAFE = /^(image\/(png|jpe?g|gif|webp|avif|bmp)|video\/|audio\/)/;
const extFor = (name, mime) => {
  const e = path.extname(name || '').toLowerCase().replace(/[^a-z0-9.]/g, '').slice(0, 8);
  if (e) return e;
  return { 'image/png': '.png', 'image/jpeg': '.jpg', 'video/mp4': '.mp4', 'video/webm': '.webm', 'image/gif': '.gif', 'image/webp': '.webp' }[mime] || '.bin';
};

r.post('/attachments', express.raw({ type: () => true, limit: `${config.maxUploadMb}mb` }), (req, res) => {
  const { entityType, entityId } = req.query;
  const ent = TYPES.includes(entityType) && accessEntity(req.user, entityType, entityId);
  if (!ent) return res.status(404).json({ error: 'Not found' });
  if (getMembership(req.user.id, ent.workspaceId).role === 'guest') return res.status(403).json({ error: 'Guests cannot upload files' });
  const buf = req.body;
  if (!Buffer.isBuffer(buf) || !buf.length) return res.status(400).json({ error: 'Empty upload' });
  const mime = String(req.headers['content-type'] || 'application/octet-stream').split(';')[0].trim().toLowerCase();
  if (!ALLOWED.test(mime)) return res.status(415).json({ error: `File type ${mime} not allowed` });
  if (mime === 'image/png' && !buf.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47]))) return res.status(400).json({ error: 'Corrupt PNG' });
  const id = uid();
  const filename = path.basename(String(req.query.filename || (mime.startsWith('image/') ? 'pasted-image' : 'file'))).slice(0, 120);
  const rel = path.join(ent.workspaceId, id + extFor(filename, mime));
  const abs = path.join(config.uploadDir, rel);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, buf);
  run('INSERT INTO attachments(id,workspace_id,entity_type,entity_id,user_id,filename,mime,size,path,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)',
    id, ent.workspaceId, entityType, entityId, req.user.id, filename, mime, buf.length, rel, now());
  const att = { id, filename, mime, size: buf.length, url: `/api/attachments/${id}`, kind: mime.startsWith('image/') ? 'image' : mime.startsWith('video/') ? 'video' : 'file' };
  publish({ type: 'attachment.created', workspaceId: ent.workspaceId, projectId: ent.projectId, userId: req.user.id, data: { ...att, entityType, entityId } });
  res.status(201).json({ attachment: att });
});
r.get('/attachments', (req, res) => {
  const { entityType, entityId } = req.query;
  if (!accessEntity(req.user, entityType, entityId)) return res.status(404).json({ error: 'Not found' });
  res.json({ attachments: all('SELECT id,filename,mime,size,user_id,created_at FROM attachments WHERE entity_type=? AND entity_id=? ORDER BY created_at', entityType, entityId).map((a) => ({ ...a, url: `/api/attachments/${a.id}` })) });
});
r.get('/attachments/:id', (req, res) => {
  const a = get('SELECT * FROM attachments WHERE id=?', req.params.id);
  if (!a || !getMembership(req.user.id, a.workspace_id)) return res.status(404).json({ error: 'Not found' });
  const abs = path.resolve(config.uploadDir, a.path);
  if (!abs.startsWith(path.resolve(config.uploadDir)) || !fs.existsSync(abs)) return res.status(404).json({ error: 'File missing' });
  res.setHeader('Content-Type', a.mime);
  res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; sandbox");
  res.setHeader('Content-Disposition', `${INLINE_SAFE.test(a.mime) ? 'inline' : 'attachment'}; filename="${a.filename.replace(/[^\w.\- ]/g, '_')}"`);
  res.sendFile(abs); // supports Range requests for video seeking
});
r.delete('/attachments/:id', (req, res) => {
  const a = get('SELECT * FROM attachments WHERE id=?', req.params.id);
  const m = a && getMembership(req.user.id, a.workspace_id);
  if (!m) return res.status(404).json({ error: 'Not found' });
  if (a.user_id !== req.user.id && !['admin', 'owner'].includes(m.role)) return res.status(403).json({ error: 'Not allowed' });
  try { fs.unlinkSync(path.join(config.uploadDir, a.path)); } catch { /* already gone */ }
  run('DELETE FROM attachments WHERE id=?', a.id);
  res.json({ ok: true });
});

// ---------- activity feed ----------
r.get('/workspaces/:wid/activity', (req, res) => {
  if (!getMembership(req.user.id, req.params.wid)) return res.status(404).json({ error: 'Not found' });
  const rows = all('SELECT a.*, u.name user_name FROM activity a LEFT JOIN users u ON u.id=a.user_id WHERE a.workspace_id=? ORDER BY a.created_at DESC LIMIT 100', req.params.wid);
  res.json({ activity: rows.map((a) => ({ ...a, detail: json(a.detail, {}) })) });
});

export default r;
