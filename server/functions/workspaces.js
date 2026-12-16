import { get, run, uid, now } from '../libs/db.js';

export const slugify = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'workspace';

export function uniqueSlug(base) {
  let slug = slugify(base), n = 1;
  while (get('SELECT 1 FROM workspaces WHERE slug=?', slug)) slug = `${slugify(base)}-${++n}`;
  return slug;
}

/** Create a workspace, make `ownerId` its owner, and seed #general. */
export function createWorkspace(ownerId, name) {
  const id = uid(), t = now();
  run('INSERT INTO workspaces(id,name,slug,owner_id,created_at) VALUES(?,?,?,?,?)', id, name, uniqueSlug(name), ownerId, t);
  run('INSERT INTO members(workspace_id,user_id,role,joined_at) VALUES(?,?,?,?)', id, ownerId, 'owner', t);
  const ch = uid();
  run('INSERT INTO channels(id,workspace_id,name,kind,created_by,created_at) VALUES(?,?,?,?,?,?)', ch, id, 'general', 'public', ownerId, t);
  run('INSERT INTO channel_members(channel_id,user_id,last_read) VALUES(?,?,?)', ch, ownerId, t);
  return get('SELECT * FROM workspaces WHERE id=?', id);
}

export function addMember(workspaceId, userId, role = 'member') {
  const t = now();
  run('INSERT OR IGNORE INTO members(workspace_id,user_id,role,joined_at) VALUES(?,?,?,?)', workspaceId, userId, role, t);
  const gen = get("SELECT id FROM channels WHERE workspace_id=? AND name='general' AND kind='public'", workspaceId);
  if (gen) run('INSERT OR IGNORE INTO channel_members(channel_id,user_id,last_read) VALUES(?,?,?)', gen.id, userId, t);
}

export const audit = (workspaceId, userId, action, detail = {}, ip = '') =>
  run('INSERT INTO audit(id,workspace_id,user_id,action,detail,ip,created_at) VALUES(?,?,?,?,?,?,?)',
    uid(), workspaceId, userId, action, JSON.stringify(detail), ip, now());

// Settings the server keeps for itself. Secrets never go to a client, and none of these can be set through
// the general workspace update: each has its own route with its own permission.
export const PRIVATE_SETTINGS = ['github_secret', 'discord_webhook', 'discord_bot', 'smtp', 'twilio'];
export const PROTECTED_SETTINGS = [...PRIVATE_SETTINGS, 'external_sharing'];
export function publicWorkspace(w) {
  if (!w) return w;
  let settings = {};
  try { settings = JSON.parse(w.settings || '{}'); } catch { /* unreadable: send nothing */ }
  for (const k of PRIVATE_SETTINGS) delete settings[k];
  return { ...w, settings: JSON.stringify(settings) };
}
