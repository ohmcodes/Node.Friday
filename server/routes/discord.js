// Discord setup (workspace webhook, each user's Discord ID) and "send to Discord".
import { Router } from 'express';
import { get, all, run, json } from '../libs/db.js';
import { requireAuth } from '../middleware/auth.js';
import { requireWorkspace } from '../functions/access.js';
import { seal, rateLimit } from '../libs/security.js';
import { WEBHOOK, DISCORD_ID, webhookOf, discordIdOf, postToDiscord, linkEmbed } from '../functions/discord.js';
import { inviteUrl } from '../libs/discord-api.js';
import { botOf, connectBot, removeBot, endpointOf, newLinkCode, linkedDiscordId, unlinkAccount } from '../functions/discord-bot.js';
import { ValidationError } from '../functions/issues.js';
import { audit } from '../functions/workspaces.js';

const r = Router();
r.use(requireAuth);

r.get('/workspaces/:wid/discord', requireWorkspace(), (req, res) => {
  const bot = botOf(req.workspaceId);
  const members = all('SELECT u.id,u.name,u.prefs FROM members m JOIN users u ON u.id=m.user_id WHERE m.workspace_id=?', req.workspaceId);
  res.json({
    connected: !!webhookOf(req.workspaceId), myId: discordIdOf(req.user), owner: req.role === 'owner',
    bot: bot ? { linked: !!linkedDiscordId(req.workspaceId, req.user.id), invite: inviteUrl(bot.appId), endpoint: req.role === 'owner' ? endpointOf(req.workspaceId) : null } : null,
    linked: members.filter((m) => linkedDiscordId(req.workspaceId, m.id) || discordIdOf(m)).map((m) => ({ id: m.id, name: m.name })),
  });
});
r.put('/workspaces/:wid/discord', requireWorkspace('admin'), (req, res) => {
  const url = String(req.body?.webhook || '').trim();
  if (url && !WEBHOOK.test(url)) return res.status(400).json({ error: 'That is not a Discord channel webhook URL' });
  const settings = json(get('SELECT settings FROM workspaces WHERE id=?', req.workspaceId).settings, {});
  if (url) settings.discord_webhook = seal(url); else delete settings.discord_webhook;
  run('UPDATE workspaces SET settings=? WHERE id=?', JSON.stringify(settings), req.workspaceId);
  res.json({ connected: !!url });
});
r.put('/discord/me', (req, res) => {
  const id = String(req.body?.discordId || '').trim();
  if (id && !DISCORD_ID.test(id)) return res.status(400).json({ error: 'A Discord user ID is a 17 to 20 digit number' });
  const prefs = json(req.user.prefs, {});
  if (id) prefs.discordId = id; else delete prefs.discordId;
  run('UPDATE users SET prefs=? WHERE id=?', JSON.stringify(prefs), req.user.id);
  res.json({ discordId: id || null });
});

const ownSession = (req, res, next) => (req.viaToken ? res.status(403).json({ error: 'Sign in to change this' }) : next());

// The workspace's own bot: the owner's to connect and remove.
r.put('/workspaces/:wid/discord/bot', rateLimit({ windowMs: 60000, max: 10 }), requireWorkspace('owner'), ownSession, async (req, res, next) => {
  const token = String(req.body?.token || '').trim();
  if (!/^[\w.-]{20,200}$/.test(token)) return res.status(400).json({ error: 'That does not look like a bot token' });
  try {
    const out = await connectBot(req.workspaceId, token);
    audit(req.workspaceId, req.user.id, 'discord.bot_connected', { appId: out.appId }, req.ip);
    res.json({ ...out, endpoint: endpointOf(req.workspaceId), invite: inviteUrl(out.appId) });
  } catch (e) {
    if (e instanceof ValidationError) return res.status(400).json({ error: e.message });
    console.error('[discord]', e.message);
    res.status(502).json({ error: 'The bot was saved, but Discord refused to register its commands. Connect it again in a moment.' });
  }
});
r.delete('/workspaces/:wid/discord/bot', requireWorkspace('owner'), ownSession, (req, res) => {
  removeBot(req.workspaceId);
  audit(req.workspaceId, req.user.id, 'discord.bot_removed', {}, req.ip);
  res.json({ ok: true });
});

r.post('/workspaces/:wid/discord/link-code', rateLimit({ windowMs: 60000, max: 10 }), requireWorkspace(), ownSession, (req, res) => {
  if (!botOf(req.workspaceId)) return res.status(409).json({ error: 'This workspace has no Discord bot yet' });
  res.json({ code: newLinkCode(req.workspaceId, req.user.id) });
});
r.delete('/workspaces/:wid/discord/link', requireWorkspace(), ownSession, (req, res) => {
  unlinkAccount(req.workspaceId, req.user.id);
  res.json({ ok: true });
});

r.post('/workspaces/:wid/discord/send', rateLimit({ windowMs: 60000, max: 20 }), requireWorkspace('member'), async (req, res) => {
  const message = String(req.body?.message || '').trim().slice(0, 1500);
  const userIds = Array.isArray(req.body?.userIds) ? req.body.userIds.slice(0, 20) : [];
  let embed = null;
  if (req.body?.issueId) {
    const i = get('SELECT i.id,i.title,i.seq,p.key FROM issues i JOIN projects p ON p.id=i.project_id WHERE i.id=? AND p.workspace_id=?', String(req.body.issueId), req.workspaceId);
    if (!i) return res.status(404).json({ error: 'Task not found' });
    embed = linkEmbed(`${i.key}-${i.seq} ${i.title}`, `/#/issue/${i.id}`);
  }
  if (!message && !embed) return res.status(400).json({ error: 'Write a message' });
  if (!webhookOf(req.workspaceId)) return res.status(409).json({ error: 'Discord is not connected. An admin can add it in Settings → Discord.' });
  const mentions = userIds.map((id) => { const u = get('SELECT u.id,u.prefs FROM members m JOIN users u ON u.id=m.user_id WHERE m.workspace_id=? AND u.id=?', req.workspaceId, String(id)); return u && (linkedDiscordId(req.workspaceId, u.id) || discordIdOf(u)); }).filter(Boolean);
  const sent = await postToDiscord(req.workspaceId, { content: `**${req.user.name}:** ${message}`, embed, mentions });
  if (!sent) return res.status(502).json({ error: 'Discord did not accept the message. Check the webhook.' });
  res.json({ ok: true, mentioned: mentions.length });
});

export default r;
