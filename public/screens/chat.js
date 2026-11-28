import { h, mount, md, ago, avatar, modal, field, select, toast } from '../js/ui.js';
import { api, onWs, subscribe, sendWs } from '../js/api.js';
import { state } from '../js/state.js';
import { enhanceInput, mdForAttachment } from '../js/comments.js';
import { refreshBadges } from '../js/app.js';

export async function render(root, { params }) {
  let { channels } = await api.get(`/api/workspaces/${state.ws.id}/channels`);
  let current = channels.find((c) => c.id === params[0]) || channels.find((c) => c.name === 'general') || channels[0];
  const list = h('div', { class: 'chan-list' }), msgs = h('div', { class: 'msgs' }), typing = h('div', { class: 'small muted', style: { height: '16px', padding: '0 16px' } });
  const head = h('div', { class: 'row', style: { padding: '10px 16px', borderBottom: '1px solid var(--border)' } });
  const threadPane = h('div', { class: 'drawer', style: { display: 'none', width: '340px', top: '48px' } });
  let unsub = null, pending = [], threadId = null;

  const nameOf = (c) => (c.kind === 'dm' ? `@ ${c.display}` : `${c.kind === 'private' ? '🔒' : '#'} ${c.name}`);
  const paintList = () => mount(list, h('div', { class: 'row' }, h('b', { class: 'grow' }, 'Channels'), h('button', { class: 'btn ghost sm', onclick: newChannel }, '＋')),
    channels.filter((c) => c.kind !== 'dm').map((c) => chan(c)), h('div', { class: 'row', style: { marginTop: '10px' } }, h('b', { class: 'grow' }, 'Direct messages'), h('button', { class: 'btn ghost sm', onclick: newDm }, '＋')), channels.filter((c) => c.kind === 'dm').map((c) => chan(c)));
  const chan = (c) => h('div', { class: 'chan' + (current?.id === c.id ? ' active' : ''), onclick: () => switchTo(c) }, h('span', { class: 'grow' }, c.unread ? h('b', null, nameOf(c)) : nameOf(c)), c.unread ? h('span', { class: 'badge' }, c.unread) : null);

  function newChannel() {
    modal((box, close) => { const n = h('input', { placeholder: 'e.g. art-feedback' }), k = select([['public', 'Public'], ['private', 'Private']], 'public');
      mount(box, h('h2', null, 'New channel'), field('Name', n), field('Visibility', k), h('div', { class: 'row', style: { marginTop: '8px' } }, h('div', { class: 'spacer' }), h('button', { class: 'btn primary', onclick: async () => { try { const r = await api.post(`/api/workspaces/${state.ws.id}/channels`, { name: n.value, kind: k.value }); close(); await reload(r.channel.id); } catch (e) { toast(e.message, 'error'); } } }, 'Create'))); n.focus(); });
  }
  function newDm() {
    modal((box, close) => mount(box, h('h2', null, 'Message someone'), state.members.filter((m) => m.id !== state.user.id).map((m) => h('div', { class: 'chan', onclick: async () => { const r = await api.post(`/api/workspaces/${state.ws.id}/dm`, { userId: m.id }); close(); await reload(r.channel.id); } }, avatar(m.name), m.name))));
  }
  async function reload(id) { channels = (await api.get(`/api/workspaces/${state.ws.id}/channels`)).channels; current = channels.find((c) => c.id === id) || current; paintList(); await switchTo(current); }

  const msgEl = (m, inThread) => {
    if (m.deleted) return h('div', { class: 'msg muted small' }, '(message deleted)');
    return h('div', { class: 'msg', 'data-id': m.id }, avatar(m.author_name), h('div', { class: 'grow' },
      h('div', { class: 'small' }, h('b', null, m.author_name), ' ', h('span', { class: 'muted' }, ago(m.created_at), m.edited_at ? ' (edited)' : '')), md(m.body),
      m.refs?.map((r) => h('a', { href: `#/issue/${r.id}`, class: 'card', style: { display: 'block', padding: '6px 10px', margin: '4px 0', maxWidth: '380px', color: 'inherit' } }, h('span', { class: 'mono muted' }, r.key), ' ', r.title, ' ', h('span', { class: 'pill' }, r.status))),
      h('div', { class: 'row small' }, ['👍', '🎉', '❤️', '👀'].map((e) => { const n = (m.reactions || []).filter((x) => x.emoji === e).length; return h('button', { class: 'btn ghost sm', onclick: async () => { await api.post('/api/reactions', { entityType: 'message', entityId: m.id, emoji: e }); refreshMsgs(); } }, e + (n ? ` ${n}` : '')); }),
        inThread ? null : h('button', { class: 'btn ghost sm', onclick: () => openThread(m) }, m.replies ? `💬 ${m.replies} replies` : '💬 Reply'),
        m.user_id === state.user.id ? h('button', { class: 'btn ghost sm', onclick: async () => { const b = prompt('Edit message', m.body); if (b) { await api.patch(`/api/messages/${m.id}`, { body: b }); refreshMsgs(); } } }, 'Edit') : null,
        m.user_id === state.user.id ? h('button', { class: 'btn ghost sm danger', onclick: async () => { await api.del(`/api/messages/${m.id}`); refreshMsgs(); } }, 'Delete') : null)));
  };
  async function refreshMsgs(scroll = false) {
    const r = await api.get(`/api/channels/${current.id}/messages?limit=100`);
    const atBottom = msgs.scrollHeight - msgs.scrollTop - msgs.clientHeight < 80;
    mount(msgs, r.messages.length ? r.messages.map((m) => msgEl(m)) : h('div', { class: 'muted' }, 'No messages yet. Say hi 👋'));
    if (scroll || atBottom) msgs.scrollTop = msgs.scrollHeight;
  }
  async function openThread(root_) {
    threadId = root_.id; threadPane.style.display = '';
    const r = await api.get(`/api/channels/${current.id}/messages?thread=${root_.id}`);
    const body = h('div', { class: 'body' }, msgEl(root_, true), h('hr'), r.messages.map((m) => msgEl(m, true)));
    const ta = h('textarea', { rows: 2, placeholder: 'Reply in thread…' }); enhanceInput(ta, async (f) => { pending.push(f); return { kind: 'file', filename: f.name || 'pasted', url: '#pending' }; });
    ta.addEventListener('keydown', async (e) => { if (e.key === 'Enter' && !e.shiftKey && ta.value.trim()) { e.preventDefault(); await api.post(`/api/channels/${current.id}/messages`, { body: ta.value, threadId: root_.id }); ta.value = ''; openThread(root_); } });
    mount(threadPane, h('header', null, h('span', { class: 'grow' }, 'Thread'), h('button', { class: 'btn ghost sm', onclick: () => { threadPane.style.display = 'none'; threadId = null; } }, '✕')), body, h('div', { style: { padding: '10px' } }, ta));
  }
  async function switchTo(c) {
    current = c; unsub?.(); unsub = subscribe(`channel:${c.id}`); threadPane.style.display = 'none';
    try { if (c.kind === 'public' && !c.joined) await api.post(`/api/channels/${c.id}/join`); } catch { /* ignore */ }
    mount(head, h('b', null, nameOf(c)), c.topic ? h('span', { class: 'muted small' }, c.topic) : null, h('div', { class: 'spacer' }), c.kind === 'dm' ? null : h('button', { class: 'btn sm', onclick: invite }, '＋ Add people'));
    await refreshMsgs(true); await api.post(`/api/channels/${c.id}/read`); c.unread = 0; paintList(); refreshBadges();
  }
  function invite() {
    modal((box, close) => mount(box, h('h2', null, 'Add to channel'), state.members.map((m) => h('div', { class: 'chan', onclick: async () => { try { await api.post(`/api/channels/${current.id}/members`, { userId: m.id }); toast(`Added ${m.name}`); close(); } catch (e) { toast(e.message, 'error'); } } }, avatar(m.name), m.name))));
  }

  // composer: Enter sends, Shift+Enter newline, paste/drop uploads (attached after the message exists)
  const ta = h('textarea', { rows: 2, placeholder: 'Message… (@mention, #KEY-12 to link a task, paste screenshots)', style: { minHeight: '44px' } });
  enhanceInput(ta, async (f) => { pending.push(f); return { kind: f.type.startsWith('image/') ? 'image' : f.type.startsWith('video/') ? 'video' : 'file', filename: f.name || 'pasted-image.png', url: `#pending-${pending.length}` }; });
  let lastTyping = 0;
  ta.addEventListener('input', () => { if (Date.now() - lastTyping > 2000) { lastTyping = Date.now(); sendWs({ t: 'typing', room: `channel:${current.id}` }); } });
  const send = async () => {
    let body = ta.value.trim(); if (!body && !pending.length) return;
    try {
      const files = pending; pending = [];
      body = body.replace(/!?\[[^\]]*\]\(#pending-\d+\)\n?/g, '').trim();
      const r = await api.post(`/api/channels/${current.id}/messages`, { body: body || '(attachment)' });
      if (files.length) {
        let extra = '';
        for (const f of files) { const a = (await api.upload('message', r.message.id, f)).attachment; extra += '\n' + mdForAttachment(a); }
        await api.patch(`/api/messages/${r.message.id}`, { body: (body + extra).trim() });
      }
      ta.value = ''; await refreshMsgs(true);
    } catch (e) { toast(e.message, 'error'); }
  };
  ta.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } });

  mount(root, h('div', { class: 'chat', style: { height: '100%' } }, list, h('div', { class: 'col grow', style: { gap: 0, minWidth: 0 } }, head, msgs, typing, h('div', { class: 'composer' }, ta, h('button', { class: 'btn primary', onclick: send }, 'Send'))), threadPane));
  root.classList.add('flush'); paintList(); if (current) await switchTo(current);

  let typeTimer;
  const off = onWs((m) => {
    if (m.t === 'typing' && m.room === `channel:${current?.id}`) { typing.textContent = `${m.user.name} is typing…`; clearTimeout(typeTimer); typeTimer = setTimeout(() => { typing.textContent = ''; }, 2500); }
    if (m.t === 'event' && ['message.created', 'message.updated', 'message.deleted', 'reaction.changed'].includes(m.type)) {
      if (m.type === 'message.created' && m.data.channel_id !== current?.id) { const c = channels.find((x) => x.id === m.data.channel_id); if (c && m.userId !== state.user.id) { c.unread = (c.unread || 0) + 1; paintList(); } return; }
      refreshMsgs(); if (threadId && m.data?.thread_id === threadId) { /* thread open: refresh via re-open */ api.get(`/api/channels/${current.id}/messages?limit=1`).then(() => {}); }
    }
  });
  return () => { off(); unsub?.(); root.classList.remove('flush'); };
}
