// Settings > Discord, and the "send to Discord" dialog used on tasks.
import { h, mount, toast, field, modal } from '../js/ui.js';
import { api } from '../js/api.js';
import { state } from '../js/state.js';

const fail = (e) => toast(e.message, 'error');

export async function discordPanel() {
  const box = h('div', { class: 'col' });
  const paint = async () => {
    const d = await api.get(`/api/workspaces/${state.ws.id}/discord`);
    const hook = h('input', { type: 'password', autocomplete: 'off', placeholder: 'https://discord.com/api/webhooks/…' });
    const mine = h('input', { value: d.myId || '', placeholder: '17-20 digit number', inputmode: 'numeric' });
    const save = async (url) => { try { await api.put(`/api/workspaces/${state.ws.id}/discord`, { webhook: url }); toast(url ? 'Discord connected' : 'Discord disconnected'); await paint(); } catch (e) { fail(e); } };
    const code = h('div', { class: 'col' }), wid = state.ws.id;
    const token = h('input', { type: 'password', autocomplete: 'off', placeholder: 'Bot token' });
    const connect = async (e) => {
      e.target.disabled = true;
      try {
        const r = await api.put(`/api/workspaces/${wid}/discord/bot`, { token: token.value });
        toast(r.endpointSet ? 'Bot connected' : 'Bot connected. Set the Interactions Endpoint URL shown below.');
        await paint();
      } catch (er) { fail(er); e.target.disabled = false; }
    };
    const getCode = async () => { try { const r = await api.post(`/api/workspaces/${wid}/discord/link-code`); mount(code, h('p', { class: 'small' }, 'In Discord, within 10 minutes, type this. Do not share it:'), h('code', { class: 'card mono' }, `/friday link code:${r.code}`), h('button', { class: 'btn sm', onclick: paint }, 'I have done it')); } catch (e) { fail(e); } };
    const botCard = h('div', { class: 'card col' },
      h('b', null, 'This workspace’s bot: ', d.bot ? h('span', { class: 'ok' }, 'connected') : h('span', { class: 'muted' }, 'not set up')),
      d.bot ? h('div', { class: 'col' },
        h('p', { class: 'small muted' }, 'Private notifications and /friday commands. ', h('a', { href: d.bot.invite, target: '_blank', rel: 'noopener' }, 'Add the bot to your Discord server'), ', then link your account.'),
        h('div', { class: 'row' }, d.bot.linked ? h('button', { class: 'btn', onclick: async () => { await api.del(`/api/workspaces/${wid}/discord/link`); await paint(); } }, 'Unlink my account') : h('button', { class: 'btn primary', onclick: getCode }, 'Get my link code'),
          d.owner ? h('button', { class: 'btn danger', onclick: async () => { if (!confirm('Remove the bot? Everyone’s Discord link for this workspace is removed too.')) return; await api.del(`/api/workspaces/${wid}/discord/bot`); await paint(); } }, 'Remove bot') : null),
        code,
        d.owner ? h('p', { class: 'small muted' }, 'If commands do not respond, set this as the Interactions Endpoint URL in the Developer Portal: ', h('code', null, d.bot.endpoint)) : null)
        : d.owner ? h('div', { class: 'col' }, h('p', { class: 'small muted' }, 'Create an application at discord.com/developers/applications, open Bot, copy its token and paste it here. It is stored encrypted and never shown again. Friday must be reachable over https for commands.'),
          h('div', { class: 'row' }, token, h('button', { class: 'btn primary', onclick: connect }, 'Connect bot')))
          : h('p', { class: 'small muted' }, 'The workspace owner can add one.'));
    mount(box,
      botCard,
      h('div', { class: 'card col' }, h('b', null, 'Workspace channel: ', d.connected ? h('span', { class: 'ok' }, 'connected') : h('span', { class: 'muted' }, 'not connected')),
        h('p', { class: 'small muted' }, 'In Discord: channel settings → Integrations → Webhooks → New webhook → Copy URL. Admins only. Friday posts task titles there, never message text or direct messages.'),
        h('div', { class: 'row' }, hook, h('button', { class: 'btn primary', onclick: () => hook.value && save(hook.value) }, 'Connect'), d.connected ? h('button', { class: 'btn danger', onclick: () => save('') }, 'Disconnect') : null)),
      h('div', { class: 'card col' }, h('b', null, 'Your Discord ID'), h('p', { class: 'small muted' }, 'So Friday can @mention you. In Discord: Settings → Advanced → Developer Mode, then right-click your name → Copy User ID.'),
        h('div', { class: 'row' }, field('User ID', mine), h('button', { class: 'btn primary', onclick: async () => { try { await api.put('/api/discord/me', { discordId: mine.value }); toast('Saved'); await paint(); } catch (e) { fail(e); } } }, 'Save'))),
      h('p', { class: 'small muted' }, `Linked members: ${d.linked.map((m) => m.name).join(', ') || 'none yet'}. Choose which events ping you under Notifications.`));
  };
  await paint();
  return box;
}

export async function sendToDiscord(issue) {
  let d;
  try { d = await api.get(`/api/workspaces/${state.ws.id}/discord`); } catch (e) { return fail(e); }
  if (!d.connected) return toast('Discord is not connected. An admin can add it in Settings → Discord.', 'error');
  modal((box, close) => {
    const text = h('textarea', { rows: 3, placeholder: 'Message' });
    const picks = d.linked.map((m) => ({ id: m.id, input: h('input', { type: 'checkbox' }), name: m.name }));
    mount(box, h('h2', null, 'Send to Discord'), issue ? h('p', { class: 'muted small' }, `Includes a link to ${issue.key}`) : null, text,
      h('div', { class: 'col' }, h('b', { class: 'small' }, 'Mention'), picks.length ? picks.map((p) => h('label', { class: 'row' }, p.input, p.name)) : h('span', { class: 'muted small' }, 'Nobody has added a Discord ID yet.')),
      h('div', { class: 'row' }, h('div', { class: 'spacer' }), h('button', { class: 'btn primary', onclick: async () => { try { await api.post(`/api/workspaces/${state.ws.id}/discord/send`, { message: text.value, issueId: issue?.id, userIds: picks.filter((p) => p.input.checked).map((p) => p.id) }); toast('Sent to Discord'); close(); } catch (e) { fail(e); } } }, 'Send')));
    text.focus();
  });
}
