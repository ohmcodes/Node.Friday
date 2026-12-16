// Discord through a channel webhook: no bot to host. Posts go to a shared channel, so never put private text in one.
import { get, json } from '../libs/db.js';
import { config } from '../libs/config.js';
import { unseal } from '../libs/security.js';

export const WEBHOOK = /^https:\/\/(?:(?:ptb|canary)\.)?discord(?:app)?\.com\/api\/webhooks\/\d+\/[\w-]+$/;
export const DISCORD_ID = /^\d{17,20}$/;

export function webhookOf(workspaceId) {
  const ws = get('SELECT settings FROM workspaces WHERE id=?', workspaceId);
  const sealed = json(ws?.settings, {}).discord_webhook;
  return sealed ? unseal(sealed) : null;
}

export const discordIdOf = (user) => { const id = json(user?.prefs, {}).discordId; return DISCORD_ID.test(id || '') ? id : null; };

/** Post a message. Only the listed user ids can be pinged, so text containing @everyone does nothing. */
export async function postToDiscord(workspaceId, { content = '', embed = null, mentions = [] }) {
  const url = webhookOf(workspaceId);
  if (!url || !WEBHOOK.test(url)) return false;
  const ids = mentions.filter((m) => DISCORD_ID.test(m));
  const body = { content: [...ids.map((i) => `<@${i}>`), content].join(' ').slice(0, 1900), allowed_mentions: { users: ids }, ...(embed ? { embeds: [embed] } : {}) };
  const target = config.discordApiBase ? url.replace(/^https:\/\/[^/]+/, config.discordApiBase) : url;
  try {
    const res = await fetch(target, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), redirect: 'error', signal: AbortSignal.timeout(10000) });
    if (!res.ok) console.error('[discord] webhook answered', res.status);
    return res.ok;
  } catch (e) {
    console.error('[discord]', e.message);
    return false;
  }
}

export const linkEmbed = (title, path, description) => ({ title: title.slice(0, 250), url: `${config.baseUrl}${path}`, color: 0x8b5cf6, ...(description ? { description: description.slice(0, 1000) } : {}) });
