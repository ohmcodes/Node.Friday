// A workspace's own bot and its /friday commands. A command acts as the member who proved they own that
// Discord account, only inside that workspace, and every reply is visible only to the person who typed it.
import { get, all, run, json, now } from '../libs/db.js';
import { config } from '../libs/config.js';
import { sha256, randomToken, seal, unseal } from '../libs/security.js';
import { discordRest, sendDm, privateReply as reply } from '../libs/discord-api.js';
import { statusFor } from './importer.js';
import { createIssue, updateIssue, serializeIssue, ValidationError } from './issues.js';
import { accessEntity } from './entities.js';
import { getMembership } from './access.js';
import { addComment } from './comments.js';

const LINK_MINUTES = 10;

// ---------- the bot itself ----------
const settingsOf = (workspaceId) => json(get('SELECT settings FROM workspaces WHERE id=?', workspaceId)?.settings, {});
export function botOf(workspaceId) {
  const bot = settingsOf(workspaceId).discord_bot;
  const token = bot && unseal(bot.token);
  return token ? { appId: bot.appId, publicKey: bot.publicKey, token } : null;
}
export const endpointOf = (workspaceId) => `${config.baseUrl}/api/discord/interactions/${workspaceId}`;

function saveBot(workspaceId, bot) {
  const settings = settingsOf(workspaceId);
  if (bot) settings.discord_bot = bot; else delete settings.discord_bot;
  run('UPDATE workspaces SET settings=? WHERE id=?', JSON.stringify(settings), workspaceId);
  run('DELETE FROM discord_accounts WHERE workspace_id=?', workspaceId); // links belonged to the previous bot
  run('DELETE FROM discord_links WHERE workspace_id=?', workspaceId);
}
export const removeBot = (workspaceId) => saveBot(workspaceId, null);

/** The owner only pastes the token. The signing key comes from Discord itself, so nobody can supply their own and forge commands. */
export async function connectBot(workspaceId, token) {
  let app;
  try { app = await discordRest(token, 'GET', '/applications/@me'); } catch { throw new ValidationError('Discord did not accept that bot token'); }
  if (!/^\d{5,25}$/.test(app?.id || '') || !/^[0-9a-f]{64}$/i.test(app.verify_key || '')) throw new ValidationError('Discord returned an unexpected answer');
  saveBot(workspaceId, { appId: app.id, publicKey: app.verify_key, token: seal(token) });
  await discordRest(token, 'PUT', `/applications/${app.id}/commands`, SLASH_COMMANDS);
  // Discord pings the address before accepting it, so this only works when Friday is publicly reachable over https.
  let endpointSet = false;
  if (config.baseUrl.startsWith('https://')) {
    try { await discordRest(token, 'PATCH', '/applications/@me', { interactions_endpoint_url: endpointOf(workspaceId) }); endpointSet = true; } catch (e) { console.error('[discord]', e.message); }
  }
  return { appId: app.id, endpointSet };
}

// ---------- linking ----------
export const linkedDiscordId = (workspaceId, userId) => get('SELECT discord_id FROM discord_accounts WHERE workspace_id=? AND user_id=?', workspaceId, userId)?.discord_id || null;
export const unlinkAccount = (workspaceId, userId) => run('DELETE FROM discord_accounts WHERE workspace_id=? AND user_id=?', workspaceId, userId);

/** DM a linked member through their workspace's bot. */
export async function dmMember(workspaceId, userId, message) {
  const discordId = linkedDiscordId(workspaceId, userId), bot = discordId && getMembership(userId, workspaceId) && botOf(workspaceId);
  return bot ? sendDm(bot.token, discordId, message) : false;
}

/** One-time code shown in Friday and typed into Discord. Only its hash is stored. */
export function newLinkCode(workspaceId, userId) {
  const code = randomToken(9).replace(/[^a-zA-Z0-9]/g, '').slice(0, 10);
  run('DELETE FROM discord_links WHERE (workspace_id=? AND user_id=?) OR expires<?', workspaceId, userId, now());
  run('INSERT INTO discord_links(code_hash,workspace_id,user_id,expires) VALUES(?,?,?,?)', sha256(code), workspaceId, userId, now() + LINK_MINUTES * 60000);
  return code;
}

const failed = new Map(); // wrong codes per Discord user
function link(workspaceId, discordId, code) {
  const recent = (failed.get(discordId) || []).filter((t) => now() - t < LINK_MINUTES * 60000);
  if (recent.length >= 5) return 'Too many wrong codes. Wait ten minutes.';
  const row = get('SELECT * FROM discord_links WHERE code_hash=? AND workspace_id=? AND expires>?', sha256(String(code || '')), workspaceId, now());
  if (!row) { failed.set(discordId, [...recent, now()]); return 'That code is wrong or expired. Get a new one in Friday under Settings → Discord.'; }
  run('DELETE FROM discord_links WHERE code_hash=?', row.code_hash);
  run('INSERT OR REPLACE INTO discord_accounts(workspace_id,user_id,discord_id) VALUES(?,?,?)', workspaceId, row.user_id, discordId);
  return `Linked to ${get('SELECT name FROM users WHERE id=?', row.user_id).name}. Try /friday tasks.`;
}

const projectsOf = (ctx) => all('SELECT p.*, m.role FROM projects p JOIN members m ON m.workspace_id=p.workspace_id AND m.user_id=? WHERE p.workspace_id=? AND p.archived=0', ctx.user.id, ctx.workspaceId);
const url = (i) => `${config.baseUrl}/#/issue/${i.id}`;
const statusName = (project, id) => json(project.statuses, []).find((s) => s.id === id)?.name || id;
const line = (project, i) => `[${project.key}-${i.seq}](${url(i)}) ${i.title} — ${statusName(project, i.status)}`;
class Reply extends Error {}

function findProject(ctx, key) {
  const projects = projectsOf(ctx);
  const hit = projects.find((p) => p.key.toLowerCase() === String(key).trim().toLowerCase());
  if (!hit) throw new Reply(`No project with key ${key}. Your keys: ${projects.map((p) => p.key).join(', ') || 'none'}`);
  return hit;
}
function findTask(ctx, ref) {
  const m = /^\s*([a-z0-9]+)-(\d+)\s*$/i.exec(ref || '');
  if (!m) throw new Reply('Write the task like GAME-12.');
  const project = findProject(ctx, m[1]);
  const row = get('SELECT * FROM issues WHERE project_id=? AND seq=?', project.id, Number(m[2]));
  if (!row) throw new Reply(`No task ${ref.trim().toUpperCase()}.`);
  return { project, row };
}
const writable = (project) => { if (project.role === 'guest') throw new Reply('Guests can read and comment, not change tasks.'); };
function member(ctx, discordId) {
  const u = get('SELECT a.user_id id FROM discord_accounts a JOIN members m ON m.user_id=a.user_id AND m.workspace_id=a.workspace_id WHERE a.discord_id=? AND a.workspace_id=?', discordId, ctx.workspaceId);
  if (!u) throw new Reply('That person has not linked Discord, or is not in this workspace.');
  return u.id;
}

const COMMANDS = {
  tasks(ctx) {
    const mine = projectsOf(ctx).flatMap((p) => all('SELECT * FROM issues WHERE project_id=? AND assignee_id=? ORDER BY updated_at DESC LIMIT 30', p.id, ctx.user.id)
      .filter((i) => !['done', 'cancelled'].includes(json(p.statuses, []).find((s) => s.id === i.status)?.category)).map((i) => line(p, i)));
    return mine.length ? mine.slice(0, 15).join('\n') : 'No open tasks assigned to you.';
  },
  view(ctx, o) {
    const { project, row } = findTask(ctx, o.task);
    const who = row.assignee_id ? get('SELECT name FROM users WHERE id=?', row.assignee_id)?.name : 'nobody';
    return `${line(project, row)}\nAssignee: ${who} · Priority: ${row.priority}${row.due_date ? ` · Due ${row.due_date}` : ''}\n${(row.description || '').slice(0, 800)}`;
  },
  create(ctx, o) {
    const project = findProject(ctx, o.project); writable(project);
    const i = createIssue(project, ctx.user.id, { title: String(o.title).slice(0, 200), priority: o.priority, assignee_id: o.assignee ? member(ctx, o.assignee) : undefined });
    return `Created ${line(project, i)}`;
  },
  status(ctx, o) {
    const { project, row } = findTask(ctx, o.task); writable(project);
    const statuses = json(project.statuses, []), id = statusFor(statuses, String(o.status));
    if (!id) throw new Reply(`Statuses here: ${statuses.map((s) => s.name).join(', ')}`);
    return `Updated ${line(project, updateIssue(project, row, ctx.user.id, { status: id }))}`;
  },
  assign(ctx, o) {
    const { project, row } = findTask(ctx, o.task); writable(project);
    const i = updateIssue(project, row, ctx.user.id, { assignee_id: member(ctx, o.user) });
    return `Assigned ${line(project, serializeIssue(i, project))}`;
  },
  comment(ctx, o) {
    const { project, row } = findTask(ctx, o.task);
    addComment(ctx.user, accessEntity(ctx.user, 'issue', row.id), { entityType: 'issue', entityId: row.id, body: String(o.text).slice(0, 4000) });
    return `Comment added to ${line(project, row)}`;
  },
};

export function handleInteraction(workspaceId, body) {
  if (body.type === 1) return { type: 1 }; // Discord's ping
  if (body.type !== 2) return reply('Unsupported.');
  const discordId = body.member?.user?.id || body.user?.id;
  const sub = body.data?.options?.[0];
  if (!discordId || !sub) return reply('Unsupported.');
  const o = Object.fromEntries((sub.options || []).map((x) => [x.name, x.value]));
  if (sub.name === 'link') return reply(link(workspaceId, discordId, o.code));
  // Membership is checked on every command, so a removed or banned member loses access at once.
  const user = get(`SELECT u.* FROM discord_accounts a JOIN users u ON u.id=a.user_id JOIN members m ON m.user_id=a.user_id AND m.workspace_id=a.workspace_id
    WHERE a.discord_id=? AND a.workspace_id=? AND u.banned_at IS NULL`, discordId, workspaceId);
  if (!user || (config.requireEmailVerify && !user.email_verified)) return reply('Link your account first: in Friday open Settings → Discord, then run /friday link.');
  if (sub.name === 'unlink') { unlinkAccount(workspaceId, user.id); return reply('Unlinked.'); }
  try {
    if (!Object.hasOwn(COMMANDS, sub.name)) return reply('Unknown command.');
    return reply(COMMANDS[sub.name]({ user, workspaceId }, o));
  } catch (e) {
    if (e instanceof Reply || e instanceof ValidationError) return reply(e.message);
    console.error('[discord bot]', e);
    return reply('Something went wrong.');
  }
}

const str = (name, description, required = true, extra = {}) => ({ type: 3, name, description, required, ...extra });
const userOpt = (name, description, required = true) => ({ type: 6, name, description, required });
const sub = (name, description, options = []) => ({ type: 1, name, description, options });
export const SLASH_COMMANDS = [{
  name: 'friday', description: 'Friday tasks', options: [
    sub('link', 'Connect your Friday account', [str('code', 'Code from Friday, Settings > Discord')]),
    sub('unlink', 'Disconnect your Friday account'),
    sub('tasks', 'Your open tasks'),
    sub('view', 'Show a task', [str('task', 'Like GAME-12')]),
    sub('create', 'Create a task', [str('project', 'Project key, like GAME'), str('title', 'What needs doing'), userOpt('assignee', 'Who', false), str('priority', 'Priority', false, { choices: ['low', 'medium', 'high', 'urgent'].map((p) => ({ name: p, value: p })) })]),
    sub('status', 'Move a task', [str('task', 'Like GAME-12'), str('status', 'For example: done')]),
    sub('assign', 'Assign a task', [str('task', 'Like GAME-12'), userOpt('user', 'Who')]),
    sub('comment', 'Comment on a task', [str('task', 'Like GAME-12'), str('text', 'Your comment')]),
  ],
}];
