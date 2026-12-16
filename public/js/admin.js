import { h, mount, field, modal, toast, ago } from './ui.js';

const root = document.getElementById('app');
async function call(method, url, body) {
  const res = await fetch('/api/admin' + url, { method, credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-Friday-Admin': '1' }, body: body ? JSON.stringify(body) : undefined });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) { if (res.status === 401 && url !== '/login') login(); throw new Error(data.error || res.statusText); }
  return data;
}
const run = async (fn) => { try { await fn(); } catch (e) { toast(e.message, 'error'); } };
const mb = (b) => `${(b / 1048576).toFixed(1)} MB`;
const when = (t) => (t ? ago(t) : 'never');
const table = (head, rows) => h('div', { class: 'card', style: { padding: 0, overflow: 'auto' } }, h('table', null, h('thead', null, h('tr', null, head.map((c) => h('th', null, c)))), h('tbody', null, rows.map((r) => h('tr', null, r.map((c) => h('td', null, c)))))));
const fileLink = (f) => h('a', { href: `/api/admin/attachments/${f.id}`, target: '_blank', rel: 'noopener' }, f.filename);

function login() {
  const key = h('input', { type: 'password', autocomplete: 'off' }), code = h('input', { inputmode: 'numeric', autocomplete: 'one-time-code', placeholder: '6-digit code' }), err = h('div', { class: 'err' });
  const submit = async () => { try { await call('POST', '/login', { key: key.value, code: code.value }); await home(); } catch (e) { err.textContent = e.message; } };
  code.addEventListener('keydown', (e) => e.key === 'Enter' && submit());
  mount(root, h('div', { class: 'card col', style: { maxWidth: '420px', margin: '10vh auto', gap: '12px' } }, h('h1', null, 'Friyay! admin'), field('Deploy key', key), field('Authenticator code', code), h('div', { class: 'small muted' }, 'The code comes from your authenticator app. To add the account there, scan the QR code in the server log, or enter ADMIN_TOTP_SECRET from .env as a time-based setup key.'), err, h('button', { class: 'btn primary', onclick: submit }, 'Sign in')));
  key.focus();
}

async function home(q = '') {
  const [o, { users }] = await Promise.all([call('GET', '/overview'), call('GET', `/users?q=${encodeURIComponent(q)}`)]);
  const search = h('input', { placeholder: 'Search name or email, then Enter', value: q, onkeydown: (e) => e.key === 'Enter' && run(() => home(e.target.value)) });
  mount(root,
    h('div', { class: 'row' }, h('h1', { class: 'grow' }, 'Friyay! admin'), h('button', { class: 'btn', onclick: () => run(async () => { await call('POST', '/logout'); login(); }) }, 'Sign out')),
    h('p', null, `${o.users} users (${o.signups24h} new today, ${o.banned} banned) · ${o.workspaces} workspaces · ${o.uploads} uploads, ${mb(o.uploadBytes)}`),
    search,
    table(['User', 'Joined', 'Last seen', 'Uploads', 'Today (files / messages / tasks)', 'Flags', ''], users.map((u) => [
      h('div', null, h('b', null, u.name), h('div', { class: 'small muted' }, u.email, u.email_verified ? '' : ' · unverified')),
      when(u.created_at), when(u.last_seen), `${u.uploads} · ${mb(u.upload_bytes)}`, `${u.uploads_24h} / ${u.messages_24h} / ${u.tasks_24h}`,
      h('span', { class: 'prio-urgent small' }, [u.banned_at ? 'banned' : null, ...u.flags].filter(Boolean).join(', ')),
      h('button', { class: 'btn sm', onclick: () => run(() => detail(u.id)) }, 'Open')])),
    h('h2', null, 'Latest uploads'), table(['File', 'By', 'Size', 'When'], o.recentUploads.map((f) => [fileLink(f), h('a', { href: '#', onclick: (e) => { e.preventDefault(); run(() => detail(f.user_id)); } }, f.email || 'deleted'), mb(f.size), when(f.created_at)])),
    h('h2', null, 'Admin log'), table(['Action', 'Target', 'IP', 'When'], o.log.map((l) => [l.action, l.target, l.ip, when(l.created_at)])));
}

async function detail(id) {
  const d = await call('GET', `/users/${id}`), u = d.user;
  const section = (title, head, rows) => [h('h2', null, `${title} (${rows.length})`), rows.length ? table(head, rows) : h('p', { class: 'muted small' }, 'Nothing.')];
  const ban = () => run(async () => {
    if (u.banned_at) await call('POST', `/users/${id}/unban`);
    else { const reason = prompt(`Ban ${u.email}? They are signed out and their API tokens removed. Reason:`); if (reason === null) return; await call('POST', `/users/${id}/ban`, { reason }); }
    await detail(id);
  });
  const remove = () => modal((box, close) => {
    const email = h('input', { placeholder: u.email }), purge = h('input', { type: 'checkbox', checked: true, style: { width: 'auto' } });
    mount(box, h('h2', null, 'Delete user'), h('p', null, 'This cannot be undone. Workspaces only they belong to are deleted with all files. Shared workspaces pass to another member.'),
      h('label', { class: 'row' }, purge, ' Also remove their messages, comments and uploads in shared workspaces'), field(`Type ${u.email} to confirm`, email),
      h('div', { class: 'row' }, h('div', { class: 'spacer' }), h('button', { class: 'btn', onclick: close }, 'Cancel'),
        h('button', { class: 'btn danger', onclick: () => run(async () => { await call('DELETE', `/users/${id}`, { confirmEmail: email.value, purge: purge.checked }); close(); toast('User deleted'); await home(); }) }, 'Delete for good')));
  });
  mount(root,
    h('div', { class: 'row' }, h('button', { class: 'btn', onclick: () => run(() => home()) }, '← Users'), h('h1', { class: 'grow' }, u.name, ' ', h('span', { class: 'muted small' }, u.email)),
      h('button', { class: 'btn', title: 'Read-only, 15 minutes, opens a new tab', onclick: () => run(async () => { await call('POST', `/users/${id}/view-as`); window.open('/portal#/', '_blank'); }) }, '👁 View as'),
      h('button', { class: 'btn', onclick: ban }, u.banned_at ? 'Unban' : 'Ban'), h('button', { class: 'btn danger', onclick: remove }, 'Delete')),
    h('p', { class: 'muted' }, `Joined ${when(u.created_at)} · last seen ${when(u.last_seen)} from ${u.last_ip || '?'} · ${u.email_verified ? 'verified' : 'unverified'}${u.banned_at ? ` · BANNED: ${u.ban_reason || 'no reason'}` : ''}`),
    ...section('Uploads', ['File', 'Type', 'Size', 'When', ''], d.uploads.map((f) => [fileLink(f), f.mime, mb(f.size), when(f.created_at), h('button', { class: 'btn sm danger', onclick: () => run(async () => { if (!confirm(`Delete ${f.filename} for good?`)) return; await call('DELETE', `/attachments/${f.id}`); await detail(id); }) }, 'Delete')])),
    ...section('Workspaces', ['Name', 'Role', 'Members'], d.workspaces.map((w) => [w.name, w.role, w.members])),
    ...section('Recent activity', ['Action', 'What', 'When'], d.activity.map((a) => [a.action, a.detail?.title || a.entity_type, when(a.created_at)])),
    ...section('Messages', ['Channel', 'Text', 'When'], d.messages.map((m) => [m.kind === 'dm' ? 'direct message' : m.channel, m.body.slice(0, 300), when(m.created_at)])),
    ...section('Comments', ['On', 'Text', 'When'], d.comments.map((c) => [c.entity_type, c.body.slice(0, 300), when(c.created_at)])),
    ...section('Security events', ['Action', 'IP', 'When'], d.security.map((a) => [a.action, a.ip, when(a.created_at)])));
}

home().catch((e) => { if (!/Sign in/.test(e.message)) mount(root, h('div', { class: 'card' }, h('p', { class: 'err' }, e.message))); });
