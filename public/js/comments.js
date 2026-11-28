import { h, mount, md, ago, avatar, handleOf, toast } from './ui.js';
import { api } from './api.js';
import { state } from './state.js';

/** Insert text at the textarea caret. */
export function insertAt(ta, text) {
  const s = ta.selectionStart ?? ta.value.length, e = ta.selectionEnd ?? s;
  ta.value = ta.value.slice(0, s) + text + ta.value.slice(e);
  ta.selectionStart = ta.selectionEnd = s + text.length; ta.dispatchEvent(new Event('input'));
}
export const mdForAttachment = (a) => (a.kind === 'video' ? `![video:${a.filename}](${a.url})` : a.kind === 'image' ? `![${a.filename}](${a.url})` : `[${a.filename}](${a.url})`);

/**
 * Make a textarea accept pasted screenshots / dropped files and @mention autocomplete.
 * `upload(file)` must resolve to an attachment {kind, filename, url}. Returns nothing; mutates the textarea.
 */
export function enhanceInput(ta, upload) {
  const handle = async (files) => {
    for (const f of files) {
      try { toast(`Uploading ${f.name || 'image'}…`); const a = await upload(f); insertAt(ta, mdForAttachment(a) + '\n'); } catch (e) { toast(`Upload failed: ${e.message}`, 'error'); }
    }
  };
  ta.addEventListener('paste', (e) => {
    const files = [...(e.clipboardData?.files || [])];
    if (files.length) { e.preventDefault(); handle(files); }
  });
  ta.addEventListener('dragover', (e) => { e.preventDefault(); ta.classList.add('drop'); });
  ta.addEventListener('dragleave', () => ta.classList.remove('drop'));
  ta.addEventListener('drop', (e) => { e.preventDefault(); ta.classList.remove('drop'); if (e.dataTransfer?.files?.length) handle([...e.dataTransfer.files]); });
  // @mention autocomplete
  let pop = null;
  const close = () => { pop?.remove(); pop = null; };
  ta.addEventListener('input', () => {
    const before = ta.value.slice(0, ta.selectionStart);
    const m = /(^|\s)@([\w.\-]*)$/.exec(before);
    if (!m) return close();
    const q = m[2].toLowerCase();
    const opts = [...state.members.map((u) => ({ label: u.name, handle: handleOf(u.name) })), { label: 'channel (everyone)', handle: 'channel' }].filter((o) => o.handle.includes(q)).slice(0, 6);
    if (!opts.length) return close();
    close();
    pop = h('div', { class: 'card', style: { position: 'absolute', zIndex: 60, padding: '4px', minWidth: '180px' } }, opts.map((o) => h('div', { class: 'item', style: { padding: '5px 8px', cursor: 'pointer', borderRadius: '6px' }, onmousedown: (ev) => {
      ev.preventDefault();
      const start = ta.selectionStart - m[2].length - 1; ta.value = ta.value.slice(0, start) + `@${o.handle} ` + ta.value.slice(ta.selectionStart);
      ta.selectionStart = ta.selectionEnd = start + o.handle.length + 2; close(); ta.focus();
    } }, `@${o.handle} `, h('span', { class: 'muted small' }, o.label))));
    const r = ta.getBoundingClientRect(); pop.style.left = `${r.left + window.scrollX}px`; pop.style.top = `${r.bottom + window.scrollY + 2}px`;
    document.body.append(pop);
  });
  ta.addEventListener('blur', () => setTimeout(close, 150));
}

/** Threaded comments with composer for any entity (issue | doc | board). */
export function commentsPanel(entityType, entityId, { readOnly = false } = {}) {
  const box = h('div', { class: 'col' });
  const list = h('div');
  let replyTo = null;
  const ta = h('textarea', { placeholder: 'Write a comment… paste a screenshot, drop a video, or @mention someone', rows: 3 });
  enhanceInput(ta, (f) => api.upload(entityType, entityId, f).then((r) => r.attachment));
  const replyNote = h('div', { class: 'small muted' });
  async function load() {
    const { comments } = await api.get(`/api/comments?entityType=${entityType}&entityId=${entityId}`);
    const top = comments.filter((c) => !c.parent_id);
    const item = (c, reply) => h('div', { class: 'comment' + (reply ? ' reply' : '') + (c.resolved ? ' muted' : '') }, avatar(c.author_name),
      h('div', { class: 'grow' }, h('div', { class: 'small' }, h('b', null, c.author_name), ' · ', h('span', { class: 'muted' }, ago(c.created_at), c.edited_at ? ' (edited)' : ''), c.resolved ? ' · ✅ resolved' : ''),
        md(c.body),
        h('div', { class: 'row small' },
          ...['👍', '🎉', '❤️', '👀'].map((emo) => { const n = c.reactions.filter((r) => r.emoji === emo).length; return h('button', { class: 'btn ghost sm', onclick: async () => { await api.post('/api/reactions', { entityType: 'comment', entityId: c.id, emoji: emo }); load(); } }, emo + (n ? ` ${n}` : '')); }),
          reply ? null : h('button', { class: 'btn ghost sm', onclick: () => { replyTo = c; replyNote.textContent = `Replying to ${c.author_name}`; ta.focus(); } }, 'Reply'),
          h('button', { class: 'btn ghost sm', onclick: async () => { await api.patch(`/api/comments/${c.id}`, { resolved: !c.resolved }); load(); } }, c.resolved ? 'Reopen' : 'Resolve'),
          c.user_id === state.user.id ? h('button', { class: 'btn ghost sm danger', onclick: async () => { await api.del(`/api/comments/${c.id}`); load(); } }, 'Delete') : null)));
    mount(list, top.length ? top.map((c) => [item(c, false), comments.filter((r) => r.parent_id === c.id).map((r) => item(r, true))]) : h('div', { class: 'muted small' }, 'No comments yet.'));
  }
  const send = async () => {
    if (!ta.value.trim()) return;
    try { await api.post('/api/comments', { entityType, entityId, body: ta.value, parentId: replyTo?.id }); ta.value = ''; replyTo = null; replyNote.textContent = ''; await load(); } catch (e) { toast(e.message, 'error'); }
  };
  ta.addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) send(); });
  box.append(h('h3', null, 'Comments'), list, readOnly ? null : h('div', { class: 'col' }, ta, replyNote, h('div', { class: 'row' }, h('span', { class: 'small muted' }, 'Ctrl+Enter to send'), h('div', { class: 'spacer' }), h('button', { class: 'btn primary', onclick: send }, 'Comment'))));
  load();
  return { el: box, reload: load };
}
