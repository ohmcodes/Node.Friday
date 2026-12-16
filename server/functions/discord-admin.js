// The maintainer's own bot: server-wide counts, account lookup and new sign-up alerts. Deliberately read-only:
// banning and deleting stay in the admin console behind the deploy key and 2FA.
import { get, all } from '../libs/db.js';
import { config } from '../libs/config.js';
import { sendDm, privateReply as reply } from '../libs/discord-api.js';

export const adminBotConfigured = () => !!(config.discordAppId && config.discordPublicKey && config.discordBotToken && config.discordAdminIds.length);
const count = (sql, ...p) => get(sql, ...p).c;
const day = (t) => (t ? new Date(t).toISOString().slice(0, 10) : 'never');

const COMMANDS = {
  stats() {
    const since = Date.now() - 24 * 3600 * 1000;
    return [`Accounts: ${count('SELECT COUNT(*) c FROM users')} (${count('SELECT COUNT(*) c FROM users WHERE created_at>?', since)} new today, ${count('SELECT COUNT(*) c FROM users WHERE banned_at IS NOT NULL')} banned)`,
      `Workspaces: ${count('SELECT COUNT(*) c FROM workspaces')}`, `Files: ${count('SELECT COUNT(*) c FROM attachments')} (${(get('SELECT COALESCE(SUM(size),0) s FROM attachments').s / 1048576).toFixed(1)} MB)`].join('\n');
  },
  user(o) {
    const q = `%${String(o.email || '').toLowerCase().replace(/[\\%_]/g, '\\$&')}%`;
    const rows = all("SELECT id,name,email,created_at,last_seen,banned_at FROM users WHERE email LIKE ? ESCAPE '\\' ORDER BY created_at DESC LIMIT 8", q);
    return rows.length ? rows.map((u) => `${u.name} · ${u.email} · joined ${day(u.created_at)} · seen ${day(u.last_seen)}${u.banned_at ? ' · BANNED' : ''}`).join('\n') : 'No account matches.';
  },
};

export function handleAdminInteraction(body) {
  if (body.type === 1) return { type: 1 };
  const discordId = body.member?.user?.id || body.user?.id;
  if (!config.discordAdminIds.includes(discordId)) return reply('Only the server maintainer can use this.');
  const sub = body.data?.options?.[0];
  if (body.type !== 2 || !sub || !Object.hasOwn(COMMANDS, sub.name)) return reply('Unknown command.');
  return reply(COMMANDS[sub.name](Object.fromEntries((sub.options || []).map((x) => [x.name, x.value]))));
}

export function alertMaintainer(text) {
  if (!adminBotConfigured()) return;
  for (const id of config.discordAdminIds) sendDm(config.discordBotToken, id, { content: text.slice(0, 1900) }).catch(() => {});
}

export const ADMIN_COMMANDS = [{
  name: 'friday-admin', description: 'Friyay server administration', default_member_permissions: '0', options: [
    { type: 1, name: 'stats', description: 'Accounts, workspaces and storage' },
    { type: 1, name: 'user', description: 'Look up accounts', options: [{ type: 3, name: 'email', description: 'Email or part of it', required: true }] },
  ],
}];
