import { Router } from 'express';
import { get, all, run, uid, now } from '../libs/db.js';
import { publish } from '../libs/events.js';
import { requireAuth } from '../middleware/auth.js';
import { requireWorkspace, getMembership } from '../functions/access.js';
import { notify, resolveMentions } from '../functions/notify.js';

const r = Router();
r.use(requireAuth);

/** Can the user see this channel? Public → any workspace member; private/dm → channel member. */
function loadChannel(req, res, next) {
  const ch = get('SELECT * FROM channels WHERE id=?', req.params.id);
  const m = ch && getMembership(req.user.id, ch.workspace_id);
  if (!m) return res.status(404).json({ error: 'Channel not found' });
  const isMember = !!get('SELECT 1 FROM channel_members WHERE channel_id=? AND user_id=?', ch.id, req.user.id);
  if (ch.kind !== 'public' && !isMember) return res.status(404).json({ error: 'Channel not found' });
  req.channel = ch; req.isChannelMember = isMember; req.role = m.role;
  next();
}

/** Resolve #KEY-12 references in a message into small issue cards (task unfurl). */
function refsFor(body, workspaceId) {
  const out = [];
  for (const m of String(body).matchAll(/#([A-Z][A-Z0-9]{0,5})-(\d+)/g)) {
    const row = get('SELECT i.id,i.title,i.status,i.seq,p.key FROM issues i JOIN projects p ON p.id=i.project_id WHERE p.workspace_id=? AND p.key=? AND i.seq=?', workspaceId, m[1], Number(m[2]));
    if (row) out.push({ id: row.id, key: `${row.key}-${row.seq}`, title: row.title, status: row.status });
  }
  return out;
}
const ser = (m, ws) => ({ ...m, refs: m.deleted ? [] : refsFor(m.body, ws), reactions: all('SELECT user_id,emoji FROM reactions WHERE entity_type=? AND entity_id=?', 'message', m.id) });

r.get('/workspaces/:wid/channels', requireWorkspace(), (req, res) => {
  const rows = all(`SELECT c.*, cm.last_read,
      (SELECT COUNT(*) FROM messages m WHERE m.channel_id=c.id AND m.created_at>COALESCE(cm.last_read,0) AND m.user_id<>? AND m.deleted=0) unread,
      CASE WHEN cm.user_id IS NULL THEN 0 ELSE 1 END joined
    FROM channels c LEFT JOIN channel_members cm ON cm.channel_id=c.id AND cm.user_id=?
    WHERE c.workspace_id=? AND (c.kind='public' OR cm.user_id IS NOT NULL) ORDER BY c.kind, c.name`, req.user.id, req.user.id, req.workspaceId);
  for (const c of rows) if (c.kind === 'dm') {
    const other = get('SELECT u.id,u.name FROM channel_members cm JOIN users u ON u.id=cm.user_id WHERE cm.channel_id=? AND cm.user_id<>?', c.id, req.user.id);
    c.dm_user = other || null; c.display = other?.name || 'Just you';
  }
  res.json({ channels: rows });
});

r.post('/workspaces/:wid/channels', requireWorkspace('member'), (req, res) => {
  const name = String(req.body?.name || '').toLowerCase().trim().replace(/[^a-z0-9_-]+/g, '-').replace(/^-|-$/g, '').slice(0, 40);
  const kind = req.body?.kind === 'private' ? 'private' : 'public';
  if (!name) return res.status(400).json({ error: 'Name required' });
  if (get('SELECT 1 FROM channels WHERE workspace_id=? AND name=? AND kind<>?', req.workspaceId, name, 'dm')) return res.status(409).json({ error: 'Channel name taken' });
  const id = uid(), t = now();
  run('INSERT INTO channels(id,workspace_id,name,kind,topic,created_by,created_at) VALUES(?,?,?,?,?,?,?)', id, req.workspaceId, name, kind, req.body?.topic || '', req.user.id, t);
  run('INSERT INTO channel_members(channel_id,user_id,last_read) VALUES(?,?,?)', id, req.user.id, t);
  for (const uidm of req.body?.members || []) if (getMembership(uidm, req.workspaceId)) run('INSERT OR IGNORE INTO channel_members(channel_id,user_id,last_read) VALUES(?,?,?)', id, uidm, t);
  res.status(201).json({ channel: get('SELECT * FROM channels WHERE id=?', id) });
});

/** Open (or create) a 1:1 direct message channel. */
r.post('/workspaces/:wid/dm', requireWorkspace(), (req, res) => {
  const other = req.body?.userId;
  if (!other || !getMembership(other, req.workspaceId)) return res.status(400).json({ error: 'User is not in this workspace' });
  const key = `dm:${[req.user.id, other].sort().join(':')}`;
  let ch = get('SELECT * FROM channels WHERE workspace_id=? AND name=?', req.workspaceId, key);
  if (!ch) {
    const id = uid(), t = now();
    run('INSERT INTO channels(id,workspace_id,name,kind,created_by,created_at) VALUES(?,?,?,?,?,?)', id, req.workspaceId, key, 'dm', req.user.id, t);
    run('INSERT OR IGNORE INTO channel_members(channel_id,user_id,last_read) VALUES(?,?,?)', id, req.user.id, t);
    run('INSERT OR IGNORE INTO channel_members(channel_id,user_id,last_read) VALUES(?,?,?)', id, other, 0);
    ch = get('SELECT * FROM channels WHERE id=?', id);
  }
  res.json({ channel: ch });
});

r.post('/channels/:id/join', loadChannel, (req, res) => {
  if (req.channel.kind !== 'public') return res.status(403).json({ error: 'Private channel' });
  if (req.role === 'guest') return res.status(403).json({ error: 'Guests must be added to channels' });
  run('INSERT OR IGNORE INTO channel_members(channel_id,user_id,last_read) VALUES(?,?,?)', req.channel.id, req.user.id, now());
  res.json({ ok: true });
});
r.post('/channels/:id/leave', loadChannel, (req, res) => {
  run('DELETE FROM channel_members WHERE channel_id=? AND user_id=?', req.channel.id, req.user.id);
  res.json({ ok: true });
});
r.post('/channels/:id/members', loadChannel, (req, res) => {
  if (req.channel.kind === 'dm' || !req.isChannelMember) return res.status(403).json({ error: 'Not allowed' });
  const u = req.body?.userId;
  if (!u || !getMembership(u, req.channel.workspace_id)) return res.status(400).json({ error: 'User is not in this workspace' });
  run('INSERT OR IGNORE INTO channel_members(channel_id,user_id,last_read) VALUES(?,?,?)', req.channel.id, u, 0);
  res.json({ ok: true });
});

r.get('/channels/:id/messages', loadChannel, (req, res) => {
  const limit = Math.min(Number(req.query.limit) || 50, 200);
  const before = Number(req.query.before) || Date.now() + 1;
  const thread = req.query.thread;
  const rows = thread
    ? all('SELECT m.*, u.name author_name FROM messages m JOIN users u ON u.id=m.user_id WHERE m.thread_id=? AND m.channel_id=? AND m.created_at<? ORDER BY m.created_at DESC LIMIT ?', thread, req.channel.id, before, limit)
    : all('SELECT m.*, u.name author_name, (SELECT COUNT(*) FROM messages t WHERE t.thread_id=m.id AND t.deleted=0) replies FROM messages m JOIN users u ON u.id=m.user_id WHERE m.channel_id=? AND m.thread_id IS NULL AND m.created_at<? ORDER BY m.created_at DESC LIMIT ?', req.channel.id, before, limit);
  res.json({ messages: rows.reverse().map((m) => ser(m, req.channel.workspace_id)), channel: req.channel });
});

r.post('/channels/:id/messages', loadChannel, (req, res) => {
  const body = String(req.body?.body ?? '').trim();
  if (!body) return res.status(400).json({ error: 'Message is empty' });
  if (body.length > 20000) return res.status(400).json({ error: 'Message too long' });
  if (req.channel.kind !== 'public' && !req.isChannelMember) return res.status(403).json({ error: 'Join the channel first' });
  if (req.role === 'guest' && req.channel.kind === 'public' && !req.isChannelMember) return res.status(403).json({ error: 'Guests must be added to channels' });
  const threadId = req.body?.threadId || null;
  if (threadId && !get('SELECT 1 FROM messages WHERE id=? AND channel_id=?', threadId, req.channel.id)) return res.status(400).json({ error: 'Invalid thread' });
  const id = uid(), t = now();
  run('INSERT INTO messages(id,channel_id,thread_id,user_id,body,created_at) VALUES(?,?,?,?,?,?)', id, req.channel.id, threadId, req.user.id, body, t);
  run('INSERT OR IGNORE INTO channel_members(channel_id,user_id,last_read) VALUES(?,?,?)', req.channel.id, req.user.id, t);
  run('UPDATE channel_members SET last_read=? WHERE channel_id=? AND user_id=?', t, req.channel.id, req.user.id);
  const msg = ser({ ...get('SELECT * FROM messages WHERE id=?', id), author_name: req.user.name }, req.channel.workspace_id);
  publish({ type: 'message.created', workspaceId: req.channel.workspace_id, userId: req.user.id, room: `channel:${req.channel.id}`, data: msg });
  const ws = req.channel.workspace_id, url = `/#/chat/${req.channel.id}`;
  const mentioned = new Set(resolveMentions(body, ws));
  if (/@(channel|here|everyone)\b/.test(body) && req.channel.kind !== 'dm')
    for (const m of all('SELECT user_id FROM channel_members WHERE channel_id=?', req.channel.id)) mentioned.add(m.user_id);
  for (const m of mentioned) notify(m, { type: 'mentioned', title: `${req.user.name} mentioned you in #${req.channel.name}`, body: body.slice(0, 200), url, workspaceId: ws, actorId: req.user.id });
  if (req.channel.kind === 'dm') for (const m of all('SELECT user_id FROM channel_members WHERE channel_id=?', req.channel.id)) if (!mentioned.has(m.user_id))
    notify(m.user_id, { type: 'dm', title: `New message from ${req.user.name}`, body: body.slice(0, 200), url, workspaceId: ws, actorId: req.user.id });
  res.status(201).json({ message: msg });
});

function ownMessage(req, res) {
  const m = get('SELECT * FROM messages WHERE id=?', req.params.id);
  const ch = m && get('SELECT * FROM channels WHERE id=?', m.channel_id);
  const mem = ch && getMembership(req.user.id, ch.workspace_id);
  if (!mem) { res.status(404).json({ error: 'Not found' }); return null; }
  if (ch.kind !== 'public' && !get('SELECT 1 FROM channel_members WHERE channel_id=? AND user_id=?', ch.id, req.user.id)) { res.status(404).json({ error: 'Not found' }); return null; }
  return { m, ch, mem };
}
r.patch('/messages/:id', (req, res) => {
  const x = ownMessage(req, res); if (!x) return;
  if (x.m.user_id !== req.user.id) return res.status(403).json({ error: 'Only the author can edit' });
  const body = String(req.body?.body ?? '').trim(); if (!body) return res.status(400).json({ error: 'Message is empty' });
  run('UPDATE messages SET body=?, edited_at=? WHERE id=?', body, now(), x.m.id);
  const msg = ser(get('SELECT * FROM messages WHERE id=?', x.m.id), x.ch.workspace_id);
  publish({ type: 'message.updated', workspaceId: x.ch.workspace_id, room: `channel:${x.ch.id}`, data: msg });
  res.json({ message: msg });
});
r.delete('/messages/:id', (req, res) => {
  const x = ownMessage(req, res); if (!x) return;
  if (x.m.user_id !== req.user.id && !['admin', 'owner'].includes(x.mem.role)) return res.status(403).json({ error: 'Not allowed' });
  run("UPDATE messages SET deleted=1, body='' WHERE id=?", x.m.id);
  publish({ type: 'message.deleted', workspaceId: x.ch.workspace_id, room: `channel:${x.ch.id}`, data: { id: x.m.id } });
  res.json({ ok: true });
});

r.post('/channels/:id/read', loadChannel, (req, res) => {
  if (req.role !== 'guest' || req.isChannelMember) run('INSERT OR IGNORE INTO channel_members(channel_id,user_id,last_read) VALUES(?,?,0)', req.channel.id, req.user.id);
  run('UPDATE channel_members SET last_read=? WHERE channel_id=? AND user_id=?', now(), req.channel.id, req.user.id);
  res.json({ ok: true });
});

r.get('/workspaces/:wid/messages/search', requireWorkspace(), (req, res) => {
  const q = String(req.query.q || '').trim();
  if (q.length < 2) return res.json({ messages: [] });
  const rows = all(`SELECT m.*, u.name author_name, c.name channel_name FROM messages m JOIN channels c ON c.id=m.channel_id JOIN users u ON u.id=m.user_id
    LEFT JOIN channel_members cm ON cm.channel_id=c.id AND cm.user_id=?
    WHERE c.workspace_id=? AND m.deleted=0 AND m.body LIKE ? AND (c.kind='public' OR cm.user_id IS NOT NULL) ORDER BY m.created_at DESC LIMIT 50`, req.user.id, req.workspaceId, `%${q.replace(/[%_]/g, '')}%`);
  res.json({ messages: rows });
});

export default r;
