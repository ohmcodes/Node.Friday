import { get } from '../libs/db.js';
import { getMembership } from './access.js';

/** Resolve the workspace + project that own a polymorphic entity (for comments, attachments, reactions). */
export function resolveEntity(type, id) {
  switch (type) {
    case 'issue': {
      const i = get('SELECT i.id,i.title,i.seq,i.assignee_id,i.created_by,p.id pid,p.workspace_id wid,p.key FROM issues i JOIN projects p ON p.id=i.project_id WHERE i.id=?', id);
      return i && { workspaceId: i.wid, projectId: i.pid, title: `${i.key}-${i.seq} ${i.title}`, owners: [i.assignee_id, i.created_by], url: `/#/issue/${id}` };
    }
    case 'doc': {
      const d = get('SELECT * FROM docs WHERE id=?', id);
      return d && { workspaceId: d.workspace_id, projectId: d.project_id, title: d.title, owners: [d.created_by], url: `/#/doc/${id}` };
    }
    case 'board': {
      const b = get('SELECT * FROM boards WHERE id=?', id);
      return b && { workspaceId: b.workspace_id, projectId: b.project_id, title: b.name, owners: [b.created_by], url: `/#/board/${id}` };
    }
    case 'board_item': {
      const it = get('SELECT i.id,b.* FROM board_items i JOIN boards b ON b.id=i.board_id WHERE i.id=?', id);
      return it && { workspaceId: it.workspace_id, projectId: it.project_id, title: it.name, owners: [it.created_by], url: `/#/board/${it.id}` };
    }
    case 'message': {
      const m = get('SELECT m.id,c.workspace_id,c.project_id,c.id cid,c.kind ckind FROM messages m JOIN channels c ON c.id=m.channel_id WHERE m.id=?', id);
      return m && { workspaceId: m.workspace_id, projectId: m.project_id, title: 'message', owners: [], channelId: m.cid, channelKind: m.ckind, url: `/#/chat/${m.cid}` };
    }
    case 'asset': {
      const a = get('SELECT a.*,p.workspace_id wid FROM assets a JOIN projects p ON p.id=a.project_id WHERE a.id=?', id);
      return a && { workspaceId: a.wid, projectId: a.project_id, title: a.name, owners: [a.owner_id], url: `/#/assets/${id}` };
    }
    default: return null;
  }
}

/** Entity visible to user? Returns resolved entity or null. */
export function accessEntity(user, type, id) {
  const e = resolveEntity(type, id);
  if (!e || !getMembership(user.id, e.workspaceId)) return null;
  // private channels and DMs: only channel members may touch their messages (comments, reactions, attachments)
  if (e.channelId && e.channelKind !== 'public' && !get('SELECT 1 FROM channel_members WHERE channel_id=? AND user_id=?', e.channelId, user.id)) return null;
  return e;
}
