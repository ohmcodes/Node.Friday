import { WebSocketServer } from 'ws';
import { bus, publish } from './events.js';
import { get, all } from './db.js';
import { resolveUser } from '../middleware/auth.js';
import { getMembership } from '../functions/access.js';
import { accessEntity } from '../functions/entities.js';
import { applyBoardOp } from '../functions/boards.js';

const clients = new Set(); // { ws, user, rooms:Set<string> }

function canJoin(user, room) {
  const [kind, id] = room.split(':');
  if (kind === 'ws') return !!getMembership(user.id, id);
  if (kind === 'board') return !!accessEntity(user, 'board', id);
  if (kind === 'channel') {
    const ch = get('SELECT * FROM channels WHERE id=?', id);
    if (!ch || !getMembership(user.id, ch.workspace_id)) return false;
    return ch.kind === 'public' || !!get('SELECT 1 FROM channel_members WHERE channel_id=? AND user_id=?', id, user.id);
  }
  return false;
}
const send = (c, msg) => { if (c.ws.readyState === 1) c.ws.send(JSON.stringify(msg)); };
export function broadcast(room, msg, exceptWs) {
  for (const c of clients) if (c.rooms.has(room) && c.ws !== exceptWs) send(c, msg);
}
export const roomUsers = (room) => {
  const m = new Map();
  for (const c of clients) if (c.rooms.has(room)) m.set(c.user.id, { id: c.user.id, name: c.user.name });
  return [...m.values()];
};
export const onlineUserIds = () => new Set([...clients].map((c) => c.user.id));

export function attachWs(server) {
  const wss = new WebSocketServer({ noServer: true });
  server.on('upgrade', (req, socket, head) => {
    if (!req.url.startsWith('/ws')) return socket.destroy();
    // Reject cross-origin browser upgrades (cookies would otherwise ride along). Non-browser clients send no Origin.
    try { if (req.headers.origin && new URL(req.headers.origin).host !== req.headers.host) { socket.write('HTTP/1.1 403 Forbidden\r\n\r\n'); return socket.destroy(); } } catch { return socket.destroy(); }
    const url = new URL(req.url, 'http://x');
    if (url.searchParams.get('token')) req.headers.authorization = `Bearer ${url.searchParams.get('token')}`;
    const user = resolveUser(req);
    if (!user) { socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n'); return socket.destroy(); }
    wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, user, !!req.readOnly));
  });

  wss.on('connection', (ws, user, readOnly) => {
    if (readOnly) return; // view-as: no presence, typing, cursors or edits under the user's name
    const c = { ws, user, rooms: new Set() };
    clients.add(c);
    // auto-join all workspaces (activity events) for this user
    for (const m of all('SELECT workspace_id FROM members WHERE user_id=?', user.id)) c.rooms.add(`ws:${m.workspace_id}`);
    send(c, { t: 'hello', user: { id: user.id, name: user.name } });
    publish({ type: 'presence.changed', userId: user.id, data: { online: true }, noWs: true });

    ws.on('message', (raw) => {
      let m; try { m = JSON.parse(raw); } catch { return; }
      try {
        if (m.t === 'sub' && typeof m.room === 'string') {
          if (!canJoin(user, m.room)) return send(c, { t: 'error', error: 'forbidden', room: m.room });
          c.rooms.add(m.room);
          send(c, { t: 'subscribed', room: m.room, users: roomUsers(m.room) });
          broadcast(m.room, { t: 'presence', room: m.room, users: roomUsers(m.room) });
        } else if (m.t === 'unsub') {
          c.rooms.delete(m.room);
          broadcast(m.room, { t: 'presence', room: m.room, users: roomUsers(m.room) });
        } else if (m.t === 'cursor' && c.rooms.has(m.room)) {
          broadcast(m.room, { t: 'cursor', room: m.room, user: { id: user.id, name: user.name }, x: m.x, y: m.y }, ws);
        } else if (m.t === 'typing' && c.rooms.has(m.room)) {
          broadcast(m.room, { t: 'typing', room: m.room, user: { id: user.id, name: user.name } }, ws);
        } else if (m.t === 'board.op' && c.rooms.has(`board:${m.boardId}`)) {
          const res = applyBoardOp(user, m.boardId, m.op);
          if (res.error) send(c, { t: 'error', error: res.error, ref: m.ref });
          else send(c, { t: 'ack', ref: m.ref });
        } else if (m.t === 'ping') send(c, { t: 'pong' });
      } catch (err) { send(c, { t: 'error', error: 'bad message' }); console.error('[ws]', err.message); }
    });
    ws.on('close', () => {
      clients.delete(c);
      for (const room of c.rooms) if (room.startsWith('board:') || room.startsWith('channel:')) broadcast(room, { t: 'presence', room, users: roomUsers(room) });
    });
  });

  // A removed member's open sockets are closed so they reconnect with only the rooms they may still join.
  bus.on('member.removed', (e) => { for (const c of clients) if (c.user.id === e.userId) c.ws.close(4001, 'membership changed'); });

  // Fan out domain events.
  bus.on('event', (e) => {
    if (e.noWs) return;
    const msg = { t: 'event', type: e.type, data: e.data, changes: e.changes, userId: e.userId, projectId: e.projectId, at: e.at };
    if (e.type === 'notification.created' || e.type.startsWith('ui.')) {
      for (const c of clients) if (c.user.id === e.userId) send(c, msg);
    } else if (e.room) broadcast(e.room, msg, e.exceptWs);
    else if (e.workspaceId) broadcast(`ws:${e.workspaceId}`, msg);
  });
  return wss;
}
