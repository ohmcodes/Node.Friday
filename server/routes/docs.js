import { Router } from 'express';
import { get, all, run, uid, now } from '../libs/db.js';
import { publish } from '../libs/events.js';
import { requireAuth } from '../middleware/auth.js';
import { requireWorkspace, getMembership } from '../functions/access.js';
import { accessEntity } from '../functions/entities.js';
import { DOC_TEMPLATES } from '../functions/doc-templates.js';
import { notify, resolveMentions } from '../functions/notify.js';

const r = Router();
r.use(requireAuth);

r.get('/docs/templates', (_req, res) => res.json({ templates: Object.entries(DOC_TEMPLATES).map(([id, t]) => ({ id, title: t.title })) }));

r.get('/workspaces/:wid/docs', requireWorkspace(), (req, res) => {
  const { projectId, q } = req.query;
  let sql = 'SELECT id,workspace_id,project_id,parent_id,title,template,created_by,created_at,updated_at FROM docs WHERE workspace_id=?'; const args = [req.workspaceId];
  if (projectId) { sql += ' AND project_id=?'; args.push(projectId); }
  if (q) { sql += ' AND (title LIKE ? OR body LIKE ?)'; args.push(`%${q}%`, `%${q}%`); }
  res.json({ docs: all(sql + ' ORDER BY updated_at DESC LIMIT 500', ...args) });
});

r.post('/workspaces/:wid/docs', requireWorkspace('member'), (req, res) => {
  const { template = 'blank', projectId = null, parentId = null } = req.body || {};
  const tpl = DOC_TEMPLATES[template];
  if (!tpl) return res.status(400).json({ error: 'Unknown template' });
  if (projectId && !get('SELECT 1 FROM projects WHERE id=? AND workspace_id=?', projectId, req.workspaceId)) return res.status(400).json({ error: 'Invalid project' });
  if (parentId && !get('SELECT 1 FROM docs WHERE id=? AND workspace_id=?', parentId, req.workspaceId)) return res.status(400).json({ error: 'Invalid parent' });
  const id = uid(), t = now();
  run('INSERT INTO docs(id,workspace_id,project_id,parent_id,title,body,template,created_by,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?)',
    id, req.workspaceId, projectId, parentId, String(req.body?.title || tpl.title).slice(0, 200), req.body?.body ?? tpl.body, template, req.user.id, t, t);
  res.status(201).json({ doc: get('SELECT * FROM docs WHERE id=?', id) });
});

function loadDoc(req, res, next) {
  const ent = accessEntity(req.user, 'doc', req.params.id);
  if (!ent) return res.status(404).json({ error: 'Doc not found' });
  req.doc = get('SELECT * FROM docs WHERE id=?', req.params.id);
  req.role = getMembership(req.user.id, ent.workspaceId).role;
  next();
}
r.get('/docs/:id', loadDoc, (req, res) => res.json({ doc: req.doc, children: all('SELECT id,title FROM docs WHERE parent_id=?', req.doc.id) }));
r.patch('/docs/:id', loadDoc, (req, res) => {
  if (req.role === 'guest') return res.status(403).json({ error: 'Guests are read-only' });
  const b = req.body || {};
  // optimistic concurrency: client may send the updated_at it loaded; reject stale overwrites
  if (b.baseUpdatedAt && Number(b.baseUpdatedAt) !== req.doc.updated_at) return res.status(409).json({ error: 'Doc changed since you opened it', current: req.doc });
  const t = now();
  run('UPDATE docs SET title=?, body=?, parent_id=?, updated_at=? WHERE id=?', b.title ?? req.doc.title, b.body ?? req.doc.body, b.parentId === undefined ? req.doc.parent_id : b.parentId, t, req.doc.id);
  if (b.body !== undefined) for (const m of resolveMentions(b.body, req.doc.workspace_id).filter((x) => !resolveMentions(req.doc.body, req.doc.workspace_id).includes(x)))
    notify(m, { type: 'mentioned', title: `${req.user.name} mentioned you in "${req.doc.title}"`, url: `/#/doc/${req.doc.id}`, workspaceId: req.doc.workspace_id, actorId: req.user.id });
  const doc = get('SELECT * FROM docs WHERE id=?', req.doc.id);
  publish({ type: 'doc.updated', workspaceId: doc.workspace_id, projectId: doc.project_id, userId: req.user.id, data: { id: doc.id, title: doc.title, updated_at: doc.updated_at } });
  res.json({ doc });
});
r.delete('/docs/:id', loadDoc, (req, res) => {
  if (req.doc.created_by !== req.user.id && !['admin', 'owner'].includes(req.role)) return res.status(403).json({ error: 'Not allowed' });
  run('UPDATE docs SET parent_id=NULL WHERE parent_id=?', req.doc.id);
  run('DELETE FROM docs WHERE id=?', req.doc.id);
  res.json({ ok: true });
});

export default r;
