// Bring work over from other tools.
import { Router } from 'express';
import { requireAuth } from '../middleware/auth.js';
import { requireProject, requireWorkspace } from '../functions/access.js';
import { previewTasks, importTasks, importNotes, importSlackChannel } from '../functions/importer.js';
import { ValidationError } from '../functions/issues.js';
import { rateLimit } from '../libs/security.js';

const r = Router();
r.use(requireAuth);
const limiter = rateLimit({ windowMs: 60000, max: 120 });
const handle = (fn) => (req, res, next) => { try { fn(req, res); } catch (e) { if (e instanceof ValidationError) return res.status(400).json({ error: e.message }); next(e); } };
const text = (req) => (typeof req.body?.content === 'string' ? req.body.content : '');

r.post('/projects/:pid/import/preview', limiter, requireProject('member'), handle((req, res) => res.json(previewTasks(req.project, text(req)))));
r.post('/projects/:pid/import/tasks', limiter, requireProject('member'), handle((req, res) => res.status(201).json(importTasks(req.project, req.user.id, text(req)))));
r.post('/workspaces/:wid/import/notes', limiter, requireWorkspace('member'), handle((req, res) => res.status(201).json(importNotes(req.workspaceId, req.user.id, req.body?.name, text(req)))));
// Creates public channels with history, so admins only.
r.post('/workspaces/:wid/import/slack', limiter, requireWorkspace('admin'), handle((req, res) => {
  const { channel, users, messages } = req.body || {};
  if (!Array.isArray(messages) || messages.length > 50000) return res.status(400).json({ error: 'messages must be a list of up to 50000' });
  res.status(201).json(importSlackChannel(req.workspaceId, req.user.id, { channel, users, messages }));
}));

export default r;
