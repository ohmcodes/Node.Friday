// Maintainer actions: ban, and delete a user together with what they own.
import fs from 'node:fs';
import path from 'node:path';
import { get, all, run, openDb, now } from '../libs/db.js';
import { config } from '../libs/config.js';
import { publish } from '../libs/events.js';

const disconnect = (userId) => publish({ type: 'member.removed', userId, noWs: true });

export function banUser(userId, reason = '') {
  run('UPDATE users SET banned_at=?, ban_reason=?, sv=COALESCE(sv,0)+1 WHERE id=?', now(), String(reason).slice(0, 300), userId);
  run('DELETE FROM api_tokens WHERE user_id=?', userId);
  disconnect(userId);
}
export const unbanUser = (userId) => run('UPDATE users SET banned_at=NULL, ban_reason=NULL WHERE id=?', userId);

export function removeFile(att) {
  const abs = path.resolve(config.uploadDir, att.path);
  if (abs.startsWith(path.resolve(config.uploadDir) + path.sep)) fs.rmSync(abs, { force: true });
  run('DELETE FROM attachments WHERE id=?', att.id);
}

const inList = (ids) => ids.map(() => '?').join(',') || "''";
const idsOf = (sql, ...p) => all(sql, ...p).map((r) => r.id);

function deleteWorkspace(wid) {
  for (const a of all('SELECT * FROM attachments WHERE workspace_id=?', wid)) removeFile(a);
  const projects = idsOf('SELECT id FROM projects WHERE workspace_id=?', wid);
  const issues = idsOf(`SELECT id FROM issues WHERE project_id IN (${inList(projects)})`, ...projects);
  const boards = idsOf('SELECT id FROM boards WHERE workspace_id=?', wid);
  const channels = idsOf('SELECT id FROM channels WHERE workspace_id=?', wid);
  const docs = idsOf('SELECT id FROM docs WHERE workspace_id=?', wid);
  const assets = idsOf(`SELECT id FROM assets WHERE project_id IN (${inList(projects)})`, ...projects);
  const items = idsOf(`SELECT id FROM board_items WHERE board_id IN (${inList(boards)})`, ...boards);
  const messages = idsOf(`SELECT id FROM messages WHERE channel_id IN (${inList(channels)})`, ...channels);
  const drop = (table, column, ids) => { for (const id of ids) run(`DELETE FROM ${table} WHERE ${column}=?`, id); };

  const entities = [...issues, ...docs, ...boards, ...items, ...assets, ...messages];
  const comments = entities.flatMap((id) => idsOf('SELECT id FROM comments WHERE entity_id=?', id));
  drop('reactions', 'entity_id', [...entities, ...comments]);
  drop('comments', 'entity_id', entities);
  drop('links', 'from_id', issues); drop('time_entries', 'issue_id', issues);
  drop('messages', 'channel_id', channels); drop('channel_members', 'channel_id', channels);
  drop('board_items', 'board_id', boards);
  for (const t of ['issues', 'cycles', 'milestones', 'labels', 'saved_filters', 'automations', 'assets', 'builds']) drop(t, 'project_id', projects);
  for (const t of ['projects', 'boards', 'docs', 'channels', 'webhooks', 'activity', 'audit', 'invites', 'notifications', 'members']) drop(t, 'workspace_id', [wid]);
  run('DELETE FROM workspaces WHERE id=?', wid);
}

/**
 * Remove an account. Workspaces only they are in are deleted; shared ones pass to another member so other people keep
 * their work. `purge` also removes everything they posted or uploaded in those shared workspaces.
 */
export function deleteUser(userId, { purge = true } = {}) {
  disconnect(userId);
  const db = openDb();
  const summary = { workspacesDeleted: 0, workspacesTransferred: 0 };
  db.exec('BEGIN');
  try {
    for (const w of all('SELECT id FROM workspaces WHERE owner_id=?', userId)) {
      const heir = get("SELECT user_id FROM members WHERE workspace_id=? AND user_id<>? AND role<>'guest' ORDER BY CASE role WHEN 'admin' THEN 0 ELSE 1 END, joined_at LIMIT 1", w.id, userId);
      if (!heir) { deleteWorkspace(w.id); summary.workspacesDeleted++; continue; }
      run("UPDATE members SET role='owner' WHERE workspace_id=? AND user_id=?", w.id, heir.user_id);
      run('UPDATE workspaces SET owner_id=? WHERE id=?', heir.user_id, w.id);
      summary.workspacesTransferred++;
    }
    if (purge) {
      for (const a of all('SELECT * FROM attachments WHERE user_id=?', userId)) removeFile(a);
      run('DELETE FROM comments WHERE user_id=?', userId);
      run('DELETE FROM messages WHERE user_id=?', userId);
    }
    run('UPDATE issues SET assignee_id=NULL WHERE assignee_id=?', userId);
    for (const t of ['members', 'channel_members', 'api_tokens', 'pending', 'notifications', 'saved_filters', 'reactions']) run(`DELETE FROM ${t} WHERE user_id=?`, userId);
    run('DELETE FROM users WHERE id=?', userId);
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
  return summary;
}
