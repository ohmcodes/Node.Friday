// Adding a comment, shared by the web API and the Discord bot.
import { get, run, uid, now } from '../libs/db.js';
import { publish } from '../libs/events.js';
import { notify, resolveMentions } from './notify.js';
import { logActivity } from './issues.js';

/** `ent` comes from accessEntity(), so the caller has already checked that this user may see the item. */
export function addComment(user, ent, { entityType, entityId, body, parentId = null }) {
  const id = uid(), t = now();
  run('INSERT INTO comments(id,entity_type,entity_id,parent_id,user_id,body,created_at) VALUES(?,?,?,?,?,?,?)', id, entityType, entityId, parentId, user.id, String(body), t);
  const mentioned = resolveMentions(body, ent.workspaceId);
  for (const m of mentioned) notify(m, { type: 'mentioned', title: `${user.name} mentioned you in ${ent.title}`, body: String(body).slice(0, 200), url: ent.url, workspaceId: ent.workspaceId, actorId: user.id });
  for (const o of new Set(ent.owners.filter((x) => x && !mentioned.includes(x))))
    notify(o, { type: 'comment', title: `${user.name} commented on ${ent.title}`, body: String(body).slice(0, 200), url: ent.url, workspaceId: ent.workspaceId, actorId: user.id });
  if (entityType === 'issue') logActivity({ workspaceId: ent.workspaceId, projectId: ent.projectId, entityType, entityId, userId: user.id, action: 'commented', detail: { comment: id } });
  const comment = { ...get('SELECT * FROM comments WHERE id=?', id), author_name: user.name };
  publish({ type: 'comment.created', workspaceId: ent.workspaceId, projectId: ent.projectId, userId: user.id, ...(ent.channelId ? { room: `channel:${ent.channelId}` } : {}), data: comment });
  return comment;
}
