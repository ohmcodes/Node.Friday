// A workspace's own SMTP and Twilio accounts, set by its owner, for that workspace's notifications and invitations.
// The server's .env accounts stay for account mail (verification, password reset, 2FA codes, digests).
import dns from 'node:dns/promises';
import net from 'node:net';
import { get, run, json } from '../libs/db.js';
import { config } from '../libs/config.js';
import { seal, unseal } from '../libs/security.js';
import { isPrivateAddress } from '../libs/netguard.js';
import { sendMail } from '../libs/mailer.js';
import { sendSms } from '../libs/sms.js';
import { ValidationError } from './issues.js';

const SMTP_PORTS = [25, 465, 587, 2525];
const testing = () => process.env.NODE_ENV === 'test';
const settingsOf = (workspaceId) => json(get('SELECT settings FROM workspaces WHERE id=?', workspaceId)?.settings, {});
function save(workspaceId, key, value) {
  const settings = settingsOf(workspaceId);
  if (value) settings[key] = value; else delete settings[key];
  run('UPDATE workspaces SET settings=? WHERE id=?', JSON.stringify(settings), workspaceId);
}

/** The owner names the host, so it must not point back into our network. Returns the address to connect to. */
async function publicAddress(host) {
  if (testing()) return host;
  const addrs = net.isIP(host) ? [{ address: host }] : await dns.lookup(host, { all: true }).catch(() => []);
  if (!addrs.length || addrs.some((a) => isPrivateAddress(a.address))) throw new ValidationError('The SMTP host must be a public mail server');
  return addrs[0].address;
}

export async function saveSmtp(workspaceId, input) {
  if (!input) return save(workspaceId, 'smtp', null);
  const old = settingsOf(workspaceId).smtp;
  const host = String(input.host || '').trim().toLowerCase(), port = Number(input.port || 587);
  const user = String(input.user || '').trim().slice(0, 200), from = String(input.from || '').trim().slice(0, 200);
  if (!/^[a-z0-9.-]{1,200}$/.test(host)) throw new ValidationError('Enter the SMTP host name');
  if (!SMTP_PORTS.includes(port) && !testing()) throw new ValidationError(`Port must be one of ${SMTP_PORTS.join(', ')}`);
  if (!/^[^<>\r\n]*<?[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+>?$/.test(from)) throw new ValidationError('Enter a From address, like Studio <no-reply@studio.com>');
  await publicAddress(host);
  // A blank password keeps the saved one, but never carries it over to a different server or login.
  const pass = input.pass ? seal(String(input.pass)) : old && old.host === host && old.user === user ? old.pass : null;
  if (user && !pass) throw new ValidationError('Enter the SMTP password');
  save(workspaceId, 'smtp', { host, port, user, from, pass });
}

export function saveSms(workspaceId, input) {
  if (!input) return save(workspaceId, 'twilio', null);
  const old = settingsOf(workspaceId).twilio;
  const sid = String(input.sid || '').trim(), from = String(input.from || '').trim();
  if (!/^AC[0-9a-fA-F]{32}$/.test(sid)) throw new ValidationError('The Account SID starts with AC and has 34 characters');
  if (!/^(\+\d{7,15}|MG[0-9a-fA-F]{32})$/.test(from)) throw new ValidationError('From must be a number like +15551234567 or a Messaging Service SID');
  const token = input.token ? seal(String(input.token).trim()) : old?.sid === sid ? old.token : null;
  if (!token) throw new ValidationError('Enter the Auth Token');
  save(workspaceId, 'twilio', { sid, from, token });
}

/** What the owner may see again: everything except the secrets. */
export function describeSenders(workspaceId) {
  const { smtp, twilio } = settingsOf(workspaceId);
  return { email: smtp ? { host: smtp.host, port: smtp.port, user: smtp.user, from: smtp.from } : null, sms: twilio ? { sid: twilio.sid, from: twilio.from } : null };
}

export const hasOwnSmtp = (workspaceId) => !!(workspaceId && settingsOf(workspaceId).smtp);

async function smtpOf(workspaceId) {
  const s = workspaceId && settingsOf(workspaceId).smtp;
  if (!s) return null;
  return { host: await publicAddress(s.host), servername: s.host, port: s.port, user: s.user, pass: s.pass ? unseal(s.pass) : '', from: s.from, requireTLS: !testing() };
}
const twilioOf = (workspaceId) => {
  const t = workspaceId && settingsOf(workspaceId).twilio;
  return t ? { sid: t.sid, token: unseal(t.token), from: t.from } : null;
};

/** Mail on behalf of a workspace: its own server if it has one, else ours (unless the maintainer turned that off). */
export async function workspaceMail(workspaceId, message, privateMessage) {
  if (hasOwnSmtp(workspaceId)) {
    try { return await sendMail({ ...(privateMessage || message), via: await smtpOf(workspaceId) }); } catch (e) { console.error('[mail] workspace:', e.message); return { delivered: false }; }
  }
  return config.notifyUseServerSmtp ? sendMail(message) : { delivered: false };
}

export async function workspaceSms(workspaceId, to, body, privateBody = body) {
  const own = twilioOf(workspaceId);
  if (own) return sendSms(to, privateBody, own);
  // Texts cost money, so the server's Twilio is only used for workspaces if the maintainer says so.
  return config.notifyUseServerSms || !config.twilio.sid ? sendSms(to, body) : { delivered: false };
}
