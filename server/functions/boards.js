import { get, all, run, uid, now, json } from '../libs/db.js';
import { publish } from '../libs/events.js';
import { accessEntity } from './entities.js';
import { getMembership } from './access.js';

export const BOARD_KINDS = ['whiteboard', 'flowchart', 'storyboard', 'mindmap', 'levelflow'];

export const serializeItem = (i) => ({ id: i.id, board_id: i.board_id, kind: i.kind, z: i.z, updated_at: i.updated_at, ...json(i.data, {}) });

/**
 * Board operations (also used by the WebSocket hub and the MCP server). Last-writer-wins per item;
 * `data` is merged field-wise on update, so two people moving/typing different fields don't clobber each other.
 * op = { op: 'add'|'update'|'delete'|'reorder', id?, kind?, data?, ids? }
 */
export function applyBoardOp(user, boardId, op = {}) {
  const ent = accessEntity(user, 'board', boardId);
  if (!ent) return { error: 'Board not found' };
  if (getMembership(user.id, ent.workspaceId).role === 'guest') return { error: 'Guests are read-only' };
  const t = now();
  const room = `board:${boardId}`;
  const emit = (type, data) => publish({ type, workspaceId: ent.workspaceId, projectId: ent.projectId, userId: user.id, room, data });
  if (op.op === 'add') {
    const id = op.id && /^[\w-]{6,64}$/.test(op.id) && !get('SELECT 1 FROM board_items WHERE id=?', op.id) ? op.id : uid();
    const kind = String(op.kind || 'sticky').slice(0, 24);
    const data = op.data && typeof op.data === 'object' ? op.data : {};
    if (JSON.stringify(data).length > 200_000) return { error: 'Item too large' };
    run('INSERT INTO board_items(id,board_id,kind,data,z,updated_at,updated_by) VALUES(?,?,?,?,?,?,?)', id, boardId, kind, JSON.stringify(data), op.z ?? t, t, user.id);
    run('UPDATE boards SET updated_at=? WHERE id=?', t, boardId);
    const item = serializeItem(get('SELECT * FROM board_items WHERE id=?', id));
    emit('board.item.added', item);
    return { item };
  }
  const row = get('SELECT * FROM board_items WHERE id=? AND board_id=?', op.id, boardId);
  if (!row) return { error: 'Item not found' };
  if (op.op === 'update') {
    const data = { ...json(row.data, {}), ...(op.data || {}) };
    for (const k of Object.keys(data)) if (data[k] === null) delete data[k];
    if (JSON.stringify(data).length > 200_000) return { error: 'Item too large' };
    run('UPDATE board_items SET data=?, z=?, kind=?, updated_at=?, updated_by=? WHERE id=?', JSON.stringify(data), op.z ?? row.z, op.kind || row.kind, t, user.id, row.id);
    run('UPDATE boards SET updated_at=? WHERE id=?', t, boardId);
    const item = serializeItem(get('SELECT * FROM board_items WHERE id=?', row.id));
    emit('board.item.updated', item);
    return { item };
  }
  if (op.op === 'delete') {
    run('DELETE FROM board_items WHERE id=?', row.id);
    // remove connectors attached to a deleted node so boards never hold dangling edges
    for (const e of all("SELECT * FROM board_items WHERE board_id=? AND kind='connector'", boardId)) {
      const d = json(e.data, {});
      if (d.from === row.id || d.to === row.id) { run('DELETE FROM board_items WHERE id=?', e.id); emit('board.item.deleted', { id: e.id }); }
    }
    run('UPDATE boards SET updated_at=? WHERE id=?', t, boardId);
    emit('board.item.deleted', { id: row.id });
    return { ok: true };
  }
  return { error: 'Unknown op' };
}

/** Simple layered auto-layout for flowcharts (longest-path layering, left→right or top→bottom). */
export function autoLayout(items, { direction = 'LR', gapX = 220, gapY = 120 } = {}) {
  const nodes = items.filter((i) => i.kind !== 'connector');
  const edges = items.filter((i) => i.kind === 'connector');
  const ids = new Set(nodes.map((n) => n.id));
  const out = new Map(nodes.map((n) => [n.id, []])), indeg = new Map(nodes.map((n) => [n.id, 0]));
  for (const e of edges) if (ids.has(e.from) && ids.has(e.to) && e.from !== e.to) { out.get(e.from).push(e.to); indeg.set(e.to, indeg.get(e.to) + 1); }
  const layer = new Map(); const queue = nodes.filter((n) => indeg.get(n.id) === 0).map((n) => n.id);
  queue.forEach((id) => layer.set(id, 0));
  const deg = new Map(indeg); let guard = 0;
  while (queue.length && guard++ < 100000) {
    const id = queue.shift();
    for (const nx of out.get(id)) {
      layer.set(nx, Math.max(layer.get(nx) ?? 0, layer.get(id) + 1));
      deg.set(nx, deg.get(nx) - 1);
      if (deg.get(nx) === 0) queue.push(nx);
    }
  }
  for (const n of nodes) if (!layer.has(n.id)) layer.set(n.id, 0); // cycles fall back to layer 0
  const perLayer = new Map();
  return nodes.map((n) => {
    const l = layer.get(n.id); const idx = perLayer.get(l) || 0; perLayer.set(l, idx + 1);
    return direction === 'LR' ? { id: n.id, x: l * gapX, y: idx * gapY } : { id: n.id, x: idx * gapX, y: l * gapY };
  });
}
