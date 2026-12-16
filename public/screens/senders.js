// Settings > Email & SMS (workspace owner).
import { h, mount, toast, field } from '../js/ui.js';
import { api } from '../js/api.js';
import { state } from '../js/state.js';

const fail = (e) => toast(e.message, 'error');

export async function sendersPanel() {
  if (state.ws.role !== 'owner') return h('p', { class: 'muted' }, 'The workspace owner manages the email and text message accounts.');
  const box = h('div', { class: 'col' }), base = `/api/workspaces/${state.ws.id}/senders`;
  const paint = async () => {
    const s = await api.get(base);
    const input = (value = '', props = {}) => h('input', { value, autocomplete: 'off', ...props });
    const card = (kind, title, help, saved, fields, values) => h('div', { class: 'card col' },
      h('b', null, `${title}: `, saved ? h('span', { class: 'ok' }, 'using your account') : h('span', { class: 'muted' }, 'not set')),
      h('p', { class: 'small muted' }, help), fields,
      h('div', { class: 'row' },
        h('button', { class: 'btn primary', onclick: async () => { try { await api.put(`${base}/${kind}`, values()); toast('Saved'); await paint(); } catch (e) { fail(e); } } }, 'Save'),
        saved ? h('button', { class: 'btn', onclick: async () => { try { await api.post(`${base}/${kind}/test`); toast('Test sent to you'); } catch (e) { fail(e); } } }, 'Send me a test') : null,
        saved ? h('button', { class: 'btn danger', onclick: async () => { await api.del(`${base}/${kind}`); await paint(); } }, 'Remove') : null));

    const e = s.email || {}, t = s.sms || {};
    const host = input(e.host, { placeholder: 'smtp.resend.com' }), port = input(e.port || 587, { type: 'number' }), user = input(e.user), from = input(e.from, { placeholder: 'Studio <no-reply@studio.com>' });
    const pass = input('', { type: 'password', autocomplete: 'new-password', placeholder: s.email ? 'saved (leave blank to keep)' : '' });
    const sid = input(t.sid, { placeholder: 'AC…' }), num = input(t.from, { placeholder: '+15551234567' });
    const token = input('', { type: 'password', autocomplete: 'new-password', placeholder: s.sms ? 'saved (leave blank to keep)' : '' });
    mount(box,
      h('p', { class: 'muted' }, 'Notifications and invitations from this workspace go through these accounts, at your cost. Passwords are stored encrypted and never shown again.'),
      card('email', 'Email (SMTP)', 'Any SMTP provider. Ports 25, 465, 587 or 2525 with TLS.', s.email,
        h('div', { class: 'col' }, field('Host', host), field('Port', port), field('User', user), field('Password', pass), field('From', from)),
        () => ({ host: host.value, port: port.value, user: user.value, pass: pass.value, from: from.value })),
      card('sms', 'Text messages (Twilio)', 'From the Twilio console. Members need a verified phone number and must turn on text alerts.', s.sms,
        h('div', { class: 'col' }, field('Account SID', sid), field('Auth Token', token), field('From number', num)),
        () => ({ sid: sid.value, token: token.value, from: num.value })));
  };
  await paint();
  return box;
}
