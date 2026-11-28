import { get } from '../libs/db.js';

export const ROLE_RANK = { guest: 0, member: 1, admin: 2, owner: 3 };

export const getMembership = (userId, workspaceId) =>
  get('SELECT * FROM members WHERE user_id=? AND workspace_id=?', userId, workspaceId);

export function hasRole(userId, workspaceId, min = 'member') {
  const m = getMembership(userId, workspaceId);
  return !!m && ROLE_RANK[m.role] >= ROLE_RANK[min];
}

/** Express middleware: :wid must be a workspace the user belongs to with at least `min` role. */
export function requireWorkspace(min = 'member') {
  return (req, res, next) => {
    const wid = req.params.wid || req.body?.workspaceId || req.query.workspaceId;
    const m = wid && getMembership(req.user.id, wid);
    if (!m) return res.status(404).json({ error: 'Workspace not found' });
    if (ROLE_RANK[m.role] < ROLE_RANK[min]) return res.status(403).json({ error: `Requires ${min} role` });
    req.workspaceId = wid; req.role = m.role;
    next();
  };
}

/** Load project by :pid and verify membership. Sets req.project/req.workspaceId/req.role. */
export function requireProject(min = 'member') {
  return (req, res, next) => {
    const p = get('SELECT * FROM projects WHERE id=?', req.params.pid);
    const m = p && getMembership(req.user.id, p.workspace_id);
    if (!m) return res.status(404).json({ error: 'Project not found' });
    if (ROLE_RANK[m.role] < ROLE_RANK[min]) return res.status(403).json({ error: `Requires ${min} role` });
    req.project = p; req.workspaceId = p.workspace_id; req.role = m.role;
    next();
  };
}
