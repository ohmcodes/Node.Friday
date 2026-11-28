import { h, mount, modal, field, select, toast } from '../js/ui.js';
import { api } from '../js/api.js';
import { state, isGuest } from '../js/state.js';

const KIND_LABEL = { whiteboard: '🧠 Whiteboard', flowchart: '🔀 Flowchart', storyboard: '🎞️ Storyboard', mindmap: '🕸️ Mind map', levelflow: '🗺️ Level flow' };
const TEMPLATES = { whiteboard: ['blank', 'retro'], flowchart: ['blank', 'core-loop', 'level-flow', 'bug-triage'], storyboard: ['blank', 'story-arc', 'cutscene-storyboard'], mindmap: ['blank', 'mind-map'], levelflow: ['blank', 'level-flow'] };

export async function render(root) {
  const { boards } = await api.get(`/api/workspaces/${state.ws.id}/boards`);
  const create = () => modal((box, close) => {
    const name = h('input', { placeholder: 'Board name' }), kind = select(Object.entries(KIND_LABEL), 'flowchart'), tpl = select(TEMPLATES.flowchart, 'blank');
    kind.addEventListener('change', () => { mount(tpl, TEMPLATES[kind.value].map((t) => h('option', { value: t }, t))); });
    const proj = select([['', 'No project'], ...state.projects.map((p) => [p.id, p.name])], '');
    mount(box, h('h2', null, 'New board'), h('div', { class: 'col' }, field('Name', name), field('Type', kind), field('Template', tpl), field('Project', proj),
      h('div', { class: 'row' }, h('div', { class: 'spacer' }), h('button', { class: 'btn', onclick: close }, 'Cancel'), h('button', { class: 'btn primary', onclick: async () => {
        try { const r = await api.post(`/api/workspaces/${state.ws.id}/boards`, { name: name.value, kind: kind.value, template: tpl.value, projectId: proj.value || null }); close(); location.hash = `#/board/${r.board.id}`; } catch (e) { toast(e.message, 'error'); }
      } }, 'Create'))));
    name.focus();
  });
  mount(root, h('div', { class: 'row' }, h('h1', { class: 'grow' }, 'Boards'), isGuest() ? null : h('button', { class: 'btn primary', onclick: create }, '＋ New board')),
    h('p', { class: 'muted' }, 'Whiteboards, flowcharts, storyboards, mind maps and level flows — all realtime and linked to tasks.'),
    boards.length ? h('div', { class: 'grid3' }, boards.map((b) => h('a', { class: 'card col', href: `#/board/${b.id}`, style: { color: 'inherit', textDecoration: 'none' } }, h('b', null, b.name), h('div', { class: 'row small muted' }, KIND_LABEL[b.kind] || b.kind, h('div', { class: 'spacer' }), new Date(b.updated_at).toLocaleDateString())))) : h('div', { class: 'card muted' }, 'No boards yet. Create a flowchart from the “core-loop” template to start.'));
}
