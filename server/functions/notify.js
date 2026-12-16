import { get, all, run, uid, now, json } from '../libs/db.js';
import { workspaceMail, workspaceSms } from './senders.js';
import { publish } from '../libs/events.js';
import { config } from '../libs/config.js';
import { postToDiscord, discordIdOf, linkEmbed } from './discord.js';
import { dmMember, linkedDiscordId } from './discord-bot.js';

/** Event types a user can tune. Values are defaults: in-app / email / sms / discord. */
export const NOTIFY_TYPES = {
  assigned: { inapp: true, email: true, sms: false, discord: true },
  mentioned: { inapp: true, email: true, sms: false, discord: true },
  comment: { inapp: true, email: false, sms: false },
  status_changed: { inapp: true, email: false, sms: false },
  due_soon: { inapp: true, email: true, sms: false, discord: true },
  dm: { inapp: true, email: false, sms: false, discord: true },
  build_failed: { inapp: true, email: true, sms: false, discord: true },
  invite: { inapp: true, email: true, sms: false },
};

export function getNotifyPrefs(user) {
  const stored = json(user.prefs, {}).notifications || {};
  const out = {};
  for (const [k, d] of Object.entries(NOTIFY_TYPES)) out[k] = { ...d, ...(stored[k] || {}) };
  return out;
}

/**
 * Create an in-app notification and (per the user's preferences) an email / SMS.
 * Never notifies the actor about their own action.
 */
export async function notify(userId, { type, title, body = '', url = '', workspaceId = null, actorId = null }) {
  if (!userId || userId === actorId) return null;
  const user = get('SELECT * FROM users WHERE id=?', userId);
  if (!user) return null;
  const pref = getNotifyPrefs(user)[type] || { inapp: true, email: false, sms: false };
  let n = null;
  if (pref.inapp) {
    n = { id: uid(), user_id: userId, workspace_id: workspaceId, type, title, body, url, read: 0, created_at: now() };
    run('INSERT INTO notifications(id,user_id,workspace_id,type,title,body,url,read,created_at) VALUES(?,?,?,?,?,?,?,0,?)',
      n.id, userId, workspaceId, type, title, body, url, n.created_at);
    publish({ type: 'notification.created', userId, workspaceId, data: n });
  }
  const link = url ? `<p><a href="${config.baseUrl}${url}" style="color:#a78bfa">Open in Friday</a></p>` : '';
  // Through a workspace's own account, message text is left out: the owner runs that server and could read it.
  const secret = type === 'dm' || type === 'mentioned';
  if (pref.email && user.email) {
    const mail = (text) => ({ to: user.email, subject: title, html: `<p>${esc(text)}</p>${link}` });
    workspaceMail(workspaceId, mail(body), secret ? mail('Open Friday to read it.') : null).catch(() => {});
  }
  if (pref.sms && user.phone && user.phone_verified) {
    const full = `${title}${body ? ' - ' + body : ''}`.slice(0, 300);
    workspaceSms(workspaceId, user.phone, full, secret ? title.slice(0, 300) : full).catch(() => {});
  }
  if (pref.discord) toDiscord(user, { type, title, body, url, workspaceId }).catch(() => {});
  return n;
}

/** A private bot DM when the account is linked; otherwise a mention in the workspace channel. */
async function toDiscord(user, { type, title, body, url, workspaceId }) {
  if (!workspaceId) return;
  if (await dmMember(workspaceId, user.id, { embeds: [linkEmbed(title, url, body)] })) return;
  // The channel is shared: title and link only, never message text, and never direct messages.
  const id = type !== 'dm' ? linkedDiscordId(workspaceId, user.id) || discordIdOf(user) : null;
  if (id) await postToDiscord(workspaceId, { embed: linkEmbed(title, url), mentions: [id] });
}

export const esc = (s = '') => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

/** Extract @mentions (by name-slug or email local-part) from text, scoped to workspace members. */
export function resolveMentions(text, workspaceId) {
  const handles = [...String(text || '').matchAll(/@([\w.\-]+)/g)].map((m) => m[1].toLowerCase());
  if (!handles.length) return [];
  const members = all('SELECT u.id,u.name,u.email FROM members m JOIN users u ON u.id=m.user_id WHERE m.workspace_id=?', workspaceId);
  const out = new Set();
  for (const h of handles) {
    for (const u of members) {
      if (handleOf(u) === h || u.email.split('@')[0].toLowerCase() === h) out.add(u.id);
    }
  }
  return [...out];
}
export const handleOf = (u) => u.name.toLowerCase().replace(/[^a-z0-9]+/g, '.').replace(/^\.|\.$/g, '');
