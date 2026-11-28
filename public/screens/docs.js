import { h, mount, md, modal, field, select, toast, ago } from '../js/ui.js';
import { api } from '../js/api.js';
import { state, isGuest } from '../js/state.js';
import { commentsPanel, enhanceInput } from '../js/comments.js';

export async function render(root, { params, path }) {
  const openId = params[0];
  const { docs } = await api.get(`/api/workspaces/${state.ws.id}/docs`);
  const tpls = (await api.get('/api/docs/templates')).templates;
  const list = h('div', { class: 'col', style: { width: '260px', flex: 'none' } });
  const pane = h('div', { class: 'grow' });
  const paintList = (q = '') => mount(list, docs.filter((d) => d.title.toLowerCase().includes(q.toLowerCase())).map((d) => h('a', { href: `#/doc/${d.id}`, class: 'card', style: { padding: '8px 10px', color: 'inherit', borderColor: d.id === openId ? 'var(--accent)' : undefined } }, h('div', null, d.title), h('div', { class: 'small muted' }, `${d.template && d.template !== 'blank' ? d.template + ' · ' : ''}${ago(d.updated_at)}`))));
  const create = () => modal((box, close) => {
    const t = select(tpls.map((x) => [x.id, x.title]), 'gdd'), title = h('input', { placeholder: 'Title (optional)' }), proj = select([['', 'No project'], ...state.projects.map((p) => [p.id, p.name])], '');
    mount(box, h('h2', null, 'New doc'), h('div', { class: 'col' }, field('Template', t), field('Title', title), field('Project', proj), h('div', { class: 'row' }, h('div', { class: 'spacer' }), h('button', { class: 'btn primary', onclick: async () => {
      try { const r = await api.post(`/api/workspaces/${state.ws.id}/docs`, { template: t.value, title: title.value || undefined, projectId: proj.value || null }); close(); location.hash = `#/doc/${r.doc.id}`; } catch (e) { toast(e.message, 'error'); }
    } }, 'Create'))));
  });

  async function open(id) {
    const { doc } = await api.get(`/api/docs/${id}`);
    let baseUpdatedAt = doc.updated_at, editing = false;
    const view = h('div'); const status = h('span', { class: 'small muted' });
    const paintView = () => {
      if (!editing) {
        mount(view, md(doc.body || '_Empty doc. Click Edit to start writing._'));
        return;
      }
      const ta = h('textarea', { style: { minHeight: '420px', fontFamily: 'var(--mono)' } }); ta.value = doc.body;
      enhanceInput(ta, (f) => api.upload('doc', doc.id, f).then((r) => r.attachment));
      mount(view, ta, h('div', { class: 'row', style: { marginTop: '8px' } }, h('span', { class: 'small muted' }, 'Markdown · paste screenshots · @mention'), h('div', { class: 'spacer' }), h('button', { class: 'btn', onclick: () => { editing = false; paintView(); } }, 'Cancel'), h('button', { class: 'btn primary', onclick: async () => {
        try { const r = await api.patch(`/api/docs/${doc.id}`, { body: ta.value, baseUpdatedAt }); doc.body = r.doc.body; baseUpdatedAt = r.doc.updated_at; editing = false; paintView(); status.textContent = 'Saved'; } catch (e) { if (e.status === 409) toast('Someone else edited this doc. Reload to see their changes.', 'error'); else toast(e.message, 'error'); }
      } }, 'Save')));
    };
    const cm = commentsPanel('doc', doc.id);
    mount(pane, h('div', { class: 'row' }, h('input', { value: doc.title, disabled: isGuest(), style: { fontSize: '20px', fontWeight: 700, border: 'none', background: 'transparent' }, onchange: async (e) => { await api.patch(`/api/docs/${doc.id}`, { title: e.target.value }); toast('Renamed'); } }), status, h('div', { class: 'spacer' }), isGuest() ? null : h('button', { class: 'btn', onclick: () => { editing = !editing; paintView(); } }, '✏️ Edit'), isGuest() ? null : h('button', { class: 'btn danger', onclick: async () => { if (confirm('Delete doc?')) { try { await api.del(`/api/docs/${doc.id}`); location.hash = '#/docs'; } catch (e) { toast(e.message, 'error'); } } } }, 'Delete')), h('div', { class: 'card', style: { marginBottom: '14px' } }, view), cm.el);
    paintView();
  }
  mount(root, h('div', { class: 'row' }, h('h1', { class: 'grow' }, 'Docs & wiki'), isGuest() ? null : h('button', { class: 'btn primary', onclick: create }, '＋ New doc')),
    h('div', { class: 'row', style: { alignItems: 'flex-start', gap: '16px' } }, h('div', { class: 'col', style: { width: '260px', flex: 'none' } }, h('input', { placeholder: 'Search docs…', oninput: (e) => paintList(e.target.value) }), list), pane));
  paintList();
  const id = path.startsWith('/doc/') ? openId : openId;
  if (id) await open(id); else mount(pane, h('div', { class: 'card muted' }, 'Pick a doc, or create one from a template: GDD, tech spec, art bible, level design, retro, post-mortem, release checklist…'));
}
