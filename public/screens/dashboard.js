import { h, mount, avatar } from '../js/ui.js';
import { api } from '../js/api.js';
import { state } from '../js/state.js';

export async function render(root) {
  const d = await api.get(`/api/workspaces/${state.ws.id}/dashboard`);
  const act = await api.get(`/api/workspaces/${state.ws.id}/activity`);
  const stat = (n, label, cls = '') => h('div', { class: 'card', style: { textAlign: 'center', padding: '10px' } }, h('div', { class: cls, style: { fontSize: '22px', fontWeight: 700 } }, n), h('div', { class: 'small muted' }, label));
  const pc = (p) => h('a', { href: `#/project/${p.id}`, class: 'card col', style: { color: 'inherit', textDecoration: 'none' } },
    h('div', { class: 'row' }, h('b', { class: 'grow' }, `${p.type === 'web' ? '🌐' : '🎮'} ${p.name}`), h('span', { class: 'pill mono' }, p.key)),
    h('div', { class: 'row wrap small' }, h('span', { class: 'pill' }, `${p.open} open`), p.bugs ? h('span', { class: 'pill prio-high' }, `🐞 ${p.bugs}`) : null, p.urgent ? h('span', { class: 'pill prio-urgent' }, `${p.urgent} urgent`) : null, p.overdue ? h('span', { class: 'pill prio-urgent' }, `${p.overdue} overdue`) : null),
    h('div', { style: { height: '6px', background: 'var(--surface2)', borderRadius: '99px', overflow: 'hidden' } }, h('div', { style: { width: `${p.total ? (p.done / p.total) * 100 : 0}%`, height: '100%', background: 'var(--accent)' } })),
    h('div', { class: 'small muted' }, `${p.done}/${p.total} done`, p.activeCycle ? ` · ${p.activeCycle.name}` : '', p.lastBuild ? ` · build ${p.lastBuild.version} ${p.lastBuild.status === 'failed' ? '❌' : p.lastBuild.status === 'passed' ? '✅' : ''}` : ''));
  const tot = d.projects.reduce((a, p) => ({ open: a.open + p.open, bugs: a.bugs + p.bugs, overdue: a.overdue + p.overdue }), { open: 0, bugs: 0, overdue: 0 });
  mount(root, h('h1', null, `Welcome back, ${state.user.name.split(' ')[0]}`),
    h('div', { class: 'row wrap', style: { marginBottom: '14px' } }, stat(tot.open, 'open tasks'), stat(tot.bugs, 'open bugs', 'prio-high'), stat(tot.overdue, 'overdue', 'prio-urgent'), stat(d.myIssues.length, 'assigned to me')),
    h('div', { class: 'row', style: { alignItems: 'flex-start', gap: '16px' } },
      h('div', { class: 'grow col' }, h('h2', null, 'Projects'), d.projects.length ? h('div', { class: 'grid3' }, d.projects.map(pc)) : h('div', { class: 'card muted' }, 'No projects yet — use “New project” in the sidebar.')),
      h('div', { style: { width: '340px', flex: 'none' }, class: 'col' }, h('h2', null, 'My work'),
        h('div', { class: 'card' }, d.myIssues.length ? d.myIssues.slice(0, 12).map((i) => h('a', { href: `#/issue/${i.id}`, style: { display: 'flex', gap: '8px', padding: '5px 0', color: 'inherit' } }, h('span', { class: 'muted mono small' }, i.key), h('span', { class: 'grow' }, i.title), i.due_date ? h('span', { class: 'small muted' }, i.due_date.slice(5)) : null)) : h('span', { class: 'muted' }, 'Nothing assigned 🎉')),
        h('h2', null, 'Recent activity'), h('div', { class: 'card' }, act.activity.slice(0, 10).map((a) => h('div', { class: 'small', style: { padding: '3px 0' } }, h('b', null, a.user_name || 'Someone'), ` ${a.action} `, a.detail?.title || a.entity_type))) )));
}
