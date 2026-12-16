// The small part of Discord's API the bots need. No library, no always-on connection.
import crypto from 'node:crypto';
import { config } from './config.js';

/** Discord signs every interaction with Ed25519. Rejects anything unsigned, altered or older than 5 minutes. */
export function verifySignature(publicKey, rawBody, signature, timestamp) {
  if (!rawBody || !/^[0-9a-f]{128}$/i.test(signature || '') || !/^\d{1,12}$/.test(timestamp || '') || !/^[0-9a-f]{64}$/i.test(publicKey || '')) return false;
  if (Math.abs(Date.now() / 1000 - Number(timestamp)) > 300) return false;
  const key = crypto.createPublicKey({ key: Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), Buffer.from(publicKey, 'hex')]), format: 'der', type: 'spki' });
  return crypto.verify(null, Buffer.concat([Buffer.from(timestamp), rawBody]), key, Buffer.from(signature, 'hex'));
}

export async function discordRest(token, method, route, body) {
  const res = await fetch(`${config.discordApiBase || 'https://discord.com'}/api/v10${route}`, {
    method, headers: { authorization: `Bot ${token}`, 'content-type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined, redirect: 'error', signal: AbortSignal.timeout(10000),
  });
  if (!res.ok) throw new Error(`Discord ${method} ${route} answered ${res.status}`);
  return res.status === 204 ? null : res.json();
}

/** Private message. Returns false if the person shares no server with the bot or blocks DMs. */
export async function sendDm(token, discordUserId, message) {
  if (!token) return false;
  try {
    const channel = await discordRest(token, 'POST', '/users/@me/channels', { recipient_id: discordUserId });
    await discordRest(token, 'POST', `/channels/${channel.id}/messages`, { ...message, allowed_mentions: { parse: [] } });
    return true;
  } catch (e) {
    console.error('[discord]', e.message);
    return false;
  }
}

export const inviteUrl = (appId) => `https://discord.com/oauth2/authorize?client_id=${appId}&scope=bot+applications.commands&permissions=0`;
export const privateReply = (content) => ({ type: 4, data: { content: content.slice(0, 1900), flags: 64 | 4, allowed_mentions: { parse: [] } } }); // only you, no previews
