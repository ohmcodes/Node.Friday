import { h, mount, md, toast } from '../js/ui.js';
import { api } from '../js/api.js';
import { state } from '../js/state.js';

let drawer = null; const history = [];

export function toggle() {
  if (drawer) { drawer.remove(); drawer = null; return; }
  const log = h('div', { class: 'body' }), ta = h('textarea', { rows: 3, placeholder: 'Ask Claude to do things in Friyay… e.g. “Make a flowchart for the boss fight and create tasks for each step”' });
  const paint = () => { mount(log, history.length ? history.map((m) => h('div', { class: 'card', style: { marginBottom: '8px', borderColor: m.role === 'user' ? 'var(--accent)' : undefined } }, h('b', { class: 'small muted' }, m.role === 'user' ? 'You' : '✨ Claude'), md(m.content), m.tools?.length ? h('div', { class: 'small muted' }, 'Used: ', m.tools.map((t) => t.name.replace('friday_', '')).join(', ')) : null)) : h('div', { class: 'muted small' }, 'I can create and update tasks, boards, docs and chat messages, search, and open things for you. Tip: connect Claude Desktop (Settings → Claude & API) to drive Friyay from there too.')); log.scrollTop = log.scrollHeight; };
  const send = async () => {
    const text = ta.value.trim(); if (!text) return; ta.value = ''; history.push({ role: 'user', content: text }); paint();
    const wait = { role: 'assistant', content: '…thinking' }; history.push(wait); paint();
    try { const r = await api.post(`/api/workspaces/${state.ws.id}/claude`, { messages: history.filter((m) => m !== wait).map(({ role, content }) => ({ role, content })) }); wait.content = r.reply || '(no reply)'; wait.tools = r.toolCalls; } catch (e) { wait.content = e.status === 503 ? 'This panel uses your own Claude API key: add it in Settings → Claude & API. No key? Your own Claude app (with your normal Claude login) can work with Friyay instead; the same page shows how.' : `Error: ${e.message}`; }
    paint();
  };
  ta.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } });
  drawer = h('div', { class: 'drawer' }, h('header', null, h('span', { class: 'grow' }, '✨ Claude'), h('button', { class: 'btn ghost sm', onclick: () => { history.length = 0; paint(); } }, 'Clear'), h('button', { class: 'btn ghost sm', onclick: toggle }, '✕')), log, h('div', { style: { padding: '10px', borderTop: '1px solid var(--border)' } }, ta, h('div', { class: 'row', style: { marginTop: '6px' } }, h('span', { class: 'small muted' }, 'Enter to send'), h('div', { class: 'spacer' }), h('button', { class: 'btn primary', onclick: send }, 'Send'))));
  document.body.append(drawer); paint(); ta.focus(); void toast;
}
