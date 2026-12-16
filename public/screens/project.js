import { h, mount, modal, field, select, toast, avatar, clear } from '../js/ui.js';
import { api, onWs } from '../js/api.js';
import { state, isGuest, memberName } from '../js/state.js';
import { repoPanel } from './repo.js';
import { openIssue, newIssueDialog, prioIcon, PRIORITIES } from './issue-detail.js';

const TABS = [['board', 'Board'], ['list', 'List'], ['calendar', 'Calendar'], ['timeline', 'Timeline'], ['cycles', 'Cycles'], ['roadmap', 'Roadmap'], ['assets', 'Assets'], ['builds', 'Builds'], ['automations', 'Automations'], ['repo', 'Repo / task.md'], ['settings', 'Settings']];

export async function render(root, { params, mode }) {
  let pid = params[0], tab = params[1] || 'board', openId = null;
  if (mode === 'issue') { openId = pid; const r = await api.get(`/api/issues/${pid}`); pid = r.issue.project_id; tab = 'board'; }
  else if (mode === 'key') { const r = await api.get(`/api/issues/by-key/${pid}`); openId = r.issue.id; pid = r.issue.project_id; tab = 'board'; }
  else if (mode === 'asset') { const a = await api.get(`/api/projects/${state.projects[0]?.id}/assets`).catch(() => null); tab = 'assets'; pid = state.projects.find((p) => true)?.id; void a; }
  const project = (await api.get(`/api/projects/${pid}`)).project;
  const holder = h('div');
  const view = { project, filter: { q: '', assignee: '', priority: '' }, issues: [] };
  const tabsEl = h('div', { class: 'tabs' }, TABS.map(([id, label]) => h('a', { class: 'tab' + (id === tab ? ' active' : ''), href: `#/project/${pid}/${id}` }, label)));
  const load = async () => {
    const qs = new URLSearchParams(Object.entries(view.filter).filter(([, v]) => v)).toString();
    view.issues = (await api.get(`/api/projects/${pid}/issues?${qs}`)).issues;
  };
  const rerender = async () => {
    const fn = VIEWS[tab] || VIEWS.board;
    if (['board', 'list', 'calendar', 'timeline'].includes(tab)) await load();
    mount(holder, await fn(view, rerender));
  };
  const filters = ['board', 'list', 'calendar', 'timeline'].includes(tab) ? h('div', { class: 'row wrap', style: { marginBottom: '12px' } },
    h('input', { placeholder: 'Filter…', style: { width: '200px' }, oninput: debounce((e) => { view.filter.q = e.target.value; rerender(); }, 250) }),
    select([['', 'Anyone'], ['none', 'Unassigned'], ...state.members.map((m) => [m.id, m.name])], '', { style: { width: '160px' }, onchange: (e) => { view.filter.assignee = e.target.value; rerender(); } }),
    select([['', 'Any priority'], ...PRIORITIES.map((p) => [p, p])], '', { style: { width: '140px' }, onchange: (e) => { view.filter.priority = e.target.value; rerender(); } }),
    h('div', { class: 'spacer' }), isGuest() ? null : h('button', { class: 'btn primary', onclick: () => newIssueDialog(project, {}, rerender) }, '＋ New task')) : null;
  if (filters) filters.insertBefore(await savedFilters(pid, view, filters, rerender), filters.querySelector('.spacer'));
  mount(root, h('div', { class: 'row' }, h('h1', { class: 'grow' }, project.name, ' ', h('span', { class: 'pill mono' }, project.key)), h('a', { class: 'btn', href: '#/chat' }, '💬 #' + project.key.toLowerCase())), project.description ? h('p', { class: 'muted' }, project.description) : null, tabsEl, filters, holder);
  await rerender();
  if (openId) openIssue(openId, { onChange: () => rerender() });
  const off = onWs((m) => { if (m.t === 'event' && m.projectId === pid && /^issue\./.test(m.type) && ['board', 'list', 'calendar', 'timeline'].includes(tab)) rerender(); });
  return off;
}

/** Save the current filter bar under a name and bring it back later. */
async function savedFilters(pid, view, bar, rerender) {
  const box = h('span', { class: 'row' });
  const paint = async () => {
    const { filters } = await api.get(`/api/projects/${pid}/filters`);
    const apply = (f) => {
      view.filter = { q: '', assignee: '', priority: '', ...f };
      const [text] = bar.querySelectorAll('input'), [who, prio] = bar.querySelectorAll('select');
      text.value = view.filter.q; who.value = view.filter.assignee; prio.value = view.filter.priority;
      rerender();
    };
    mount(box, filters.length ? select([['', 'Saved filters…'], ...filters.map((f) => [f.id, f.name])], '', { style: { width: '160px' }, onchange: (e) => { const f = filters.find((x) => x.id === e.target.value); if (f) apply(f.filter); box.dataset.current = e.target.value; } }) : null,
      h('button', { class: 'btn sm', title: 'Save the current filter', onclick: async () => { const name = prompt('Name this filter'); if (!name) return; try { await api.post(`/api/projects/${pid}/filters`, { name, filter: view.filter }); await paint(); } catch (e) { toast(e.message, 'error'); } } }, '★ Save'),
      filters.length ? h('button', { class: 'btn sm ghost', title: 'Delete the selected filter', onclick: async () => { if (!box.dataset.current) return toast('Pick a saved filter first'); await api.del(`/api/filters/${box.dataset.current}`); box.dataset.current = ''; await paint(); } }, '✕') : null);
  };
  await paint();
  return box;
}

const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
const pill = (t, cls = '') => h('span', { class: 'pill ' + cls }, t);

function card(issue, rerender) {
  const c = h('div', { class: 'icard', draggable: !isGuest(), onclick: () => openIssue(issue.id, { onChange: rerender }),
    ondragstart: (e) => { e.dataTransfer.setData('text/plain', issue.id); c.classList.add('drag'); }, ondragend: () => c.classList.remove('drag') },
    h('div', { class: 'key mono' }, issue.key, issue.kind === 'bug' ? ' 🐞' : ''), h('div', null, issue.title),
    h('div', { class: 'meta' }, issue.priority !== 'none' ? h('span', { class: 'prio-' + issue.priority, title: issue.priority }, prioIcon[issue.priority]) : null, issue.difficulty ? h('span', { class: 'diff' }, issue.difficulty) : null,
      issue.points ? h('span', { class: 'diff' }, issue.points + ' pt') : null, issue.due_date ? h('span', { class: 'small muted' }, '📅 ' + issue.due_date.slice(5)) : null, ...issue.labels.slice(0, 3).map((l) => pill(l)), h('div', { class: 'spacer' }), issue.assignee_id ? avatar(memberName(issue.assignee_id)) : null));
  return c;
}

const VIEWS = {
  repo: ({ project }) => repoPanel(project),
  async board({ project, issues }, rerender) {
    const cols = project.statuses.map((s) => {
      const items = issues.filter((i) => i.status === s.id);
      const body = h('div', { class: 'cards' }, items.map((i) => card(i, rerender)));
      const col = h('div', { class: 'kcol',
        ondragover: (e) => { e.preventDefault(); col.classList.add('over'); }, ondragleave: () => col.classList.remove('over'),
        ondrop: async (e) => { e.preventDefault(); col.classList.remove('over'); const id = e.dataTransfer.getData('text/plain'); if (!id) return; try { await api.patch(`/api/issues/${id}`, { status: s.id }); } catch (er) { toast(er.message, 'error'); } rerender(); } },
        h('header', null, h('span', { class: 'dot', style: { background: s.color } }), h('span', { class: 'grow' }, s.name), h('span', { class: 'muted small' }, items.length + (s.wip ? `/${s.wip}` : '')), isGuest() ? null : h('button', { class: 'btn ghost sm', onclick: () => newIssueDialog(project, { status: s.id }, rerender) }, '＋')), body);
      return col;
    });
    return h('div', { class: 'kanban' }, cols);
  },
  async list({ project, issues }, rerender) {
    const st = (id) => project.statuses.find((s) => s.id === id);
    return h('div', { class: 'card', style: { padding: 0, overflow: 'auto' } }, h('table', null,
      h('thead', null, h('tr', null, ['Key', 'Title', 'Status', 'Priority', 'Difficulty', 'Pts', 'Assignee', 'Due'].map((t) => h('th', null, t)))),
      h('tbody', null, issues.map((i) => h('tr', { class: 'click', onclick: () => openIssue(i.id, { onChange: rerender }) }, h('td', { class: 'mono muted' }, i.key), h('td', null, i.title), h('td', null, pill(st(i.status)?.name || i.status)), h('td', { class: 'prio-' + i.priority }, i.priority), h('td', null, i.difficulty || ''), h('td', null, i.points ?? ''), h('td', null, memberName(i.assignee_id)), h('td', null, i.due_date || ''))))));
  },
  async calendar({ issues }, rerender) {
    const d = new Date(); const y = d.getFullYear(), m = d.getMonth();
    const first = new Date(y, m, 1), start = new Date(first); start.setDate(1 - first.getDay());
    const cells = [];
    for (let k = 0; k < 42; k++) {
      const day = new Date(start); day.setDate(start.getDate() + k); const iso = day.toISOString().slice(0, 10);
      cells.push(h('div', { class: 'd' + (day.getMonth() !== m ? ' dim' : '') }, h('div', { class: 'muted' }, day.getDate()), ...issues.filter((i) => i.due_date === iso).slice(0, 4).map((i) => h('div', { class: 'e', onclick: () => openIssue(i.id, { onChange: rerender }) }, i.title))));
    }
    return h('div', null, h('h3', null, first.toLocaleString(undefined, { month: 'long', year: 'numeric' }), h('span', { class: 'muted small' }, '  · by due date')), h('div', { class: 'cal' }, ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((n) => h('div', { class: 'd muted', style: { minHeight: 0 } }, n)), cells));
  },
  async timeline({ issues }, rerender) { return gantt(issues.filter((i) => i.start_date || i.due_date).map((i) => ({ id: i.id, label: `${i.key} ${i.title}`, start: i.start_date || i.due_date, end: i.due_date || i.start_date })), (id) => openIssue(id, { onChange: rerender })); },
  async roadmap({ project }) {
    const r = await api.get(`/api/projects/${project.id}/roadmap`);
    const rows = [...r.cycles.filter((c) => c.start_date && c.end_date).map((c) => ({ id: c.id, label: `🔁 ${c.name}`, start: c.start_date, end: c.end_date })), ...r.milestones.filter((m) => m.due_date).map((m) => ({ id: m.id, label: `🏁 ${m.name}`, start: m.due_date, end: m.due_date })), ...r.issues.map((i) => ({ id: i.id, label: `${i.key} ${i.title}`, start: i.start || i.end, end: i.end || i.start }))];
    const add = h('div', { class: 'row', style: { marginBottom: '10px' } }, h('input', { id: 'ms-name', placeholder: 'New milestone (e.g. Vertical Slice)', style: { width: '260px' } }), h('input', { id: 'ms-date', type: 'date', style: { width: '160px' } }), h('button', { class: 'btn', onclick: async () => { const n = document.getElementById('ms-name').value; if (!n) return; await api.post(`/api/projects/${project.id}/milestones`, { name: n, due_date: document.getElementById('ms-date').value || null }); toast('Milestone added'); location.reload(); } }, '＋ Milestone'));
    const { milestones } = await api.get(`/api/projects/${project.id}/milestones`);
    const progress = h('div', { class: 'grid3', style: { marginBottom: '10px' } }, milestones.map((m) => h('div', { class: 'card' }, h('b', null, m.name), h('div', { class: 'small muted' }, `${m.done}/${m.total} done${m.due_date ? ` · due ${m.due_date}` : ''}`),
      h('div', { style: { height: '6px', background: 'var(--surface2)', borderRadius: '9px' } }, h('div', { style: { height: '100%', width: `${m.total ? (m.done / m.total) * 100 : 0}%`, background: 'var(--accent)', borderRadius: '9px' } })))));
    return h('div', null, add, progress, gantt(rows, (id) => { if (r.issues.find((i) => i.id === id)) openIssue(id); }));
  },
  async cycles({ project }, rerender) {
    const { cycles } = await api.get(`/api/projects/${project.id}/cycles`);
    const vel = (await api.get(`/api/projects/${project.id}/velocity`)).velocity;
    const load = (await api.get(`/api/projects/${project.id}/workload`)).workload;
    const name = h('input', { placeholder: 'Sprint name' }), s = h('input', { type: 'date' }), e = h('input', { type: 'date' }), goal = h('input', { placeholder: 'Goal' });
    return h('div', { class: 'col' }, isGuest() ? null : h('div', { class: 'card row wrap' }, name, goal, s, e, h('button', { class: 'btn primary', onclick: async () => { try { await api.post(`/api/projects/${project.id}/cycles`, { name: name.value, goal: goal.value, start_date: s.value || null, end_date: e.value || null }); rerender(); } catch (er) { toast(er.message, 'error'); } } }, 'Create cycle')),
      h('div', { class: 'grid3' }, cycles.map((c) => h('div', { class: 'card col' }, h('div', { class: 'row' }, h('b', { class: 'grow' }, c.name), pill(c.status)), h('div', { class: 'small muted' }, `${c.start_date || '?'} → ${c.end_date || '?'}`), c.goal ? h('div', null, c.goal) : null,
        h('div', { class: 'small' }, `${c.stats.done}/${c.stats.total} done · ${c.stats.pointsDone}/${c.stats.points} pts · ${c.stats.estimate}h est`),
        h('div', { style: { height: '6px', background: 'var(--surface2)', borderRadius: '9px' } }, h('div', { style: { height: '100%', width: `${c.stats.total ? (c.stats.done / c.stats.total) * 100 : 0}%`, background: 'var(--accent)', borderRadius: '9px' } })),
        isGuest() ? null : h('div', { class: 'row' }, c.status === 'planned' ? h('button', { class: 'btn sm', onclick: async () => { await api.patch(`/api/cycles/${c.id}`, { status: 'active' }); rerender(); } }, 'Start') : null, c.status !== 'completed' ? h('button', { class: 'btn sm', onclick: async () => { await api.patch(`/api/cycles/${c.id}`, { status: 'completed' }); toast('Completed. Unfinished tasks rolled forward.'); rerender(); } }, 'Complete') : null, h('button', { class: 'btn sm', onclick: () => newIssueDialog(project, { cycle_id: c.id }, rerender) }, '＋ Task'))))),
      load.length ? h('div', { class: 'card', style: { padding: 0 } }, h('table', null, h('thead', null, h('tr', null, ['Workload (open tasks)', 'Tasks', 'Points', 'Estimate'].map((t) => h('th', null, t)))),
        h('tbody', null, load.map((w) => h('tr', null, h('td', null, w.assignee_id ? memberName(w.assignee_id) : 'Unassigned'), h('td', null, w.count), h('td', null, w.points), h('td', null, `${w.estimate_h}h`)))))) : null,
      vel.length ? h('div', { class: 'card' }, h('h3', null, 'Velocity (points done per completed cycle)'), h('div', { class: 'row', style: { alignItems: 'flex-end', height: '90px' } }, vel.map((v) => h('div', { title: `${v.cycle}: ${v.pointsDone}`, style: { width: '36px', background: 'var(--accent)', height: `${Math.max(4, (v.pointsDone / Math.max(...vel.map((x) => x.pointsDone), 1)) * 80)}px`, borderRadius: '4px 4px 0 0' } })))) : null);
  },
  async assets({ project }, rerender) {
    const { assets, stages, kinds } = await api.get(`/api/projects/${project.id}/assets`);
    const name = h('input', { placeholder: 'Asset name (e.g. Hero_Knight)' }), kind = select(kinds, 'prop');
    const col = (stage) => h('div', { class: 'kcol', style: { width: '210px' }, ondragover: (e) => e.preventDefault(), ondrop: async (e) => { e.preventDefault(); const id = e.dataTransfer.getData('text/plain'); if (id) { await api.patch(`/api/assets/${id}`, { stage }); rerender(); } } },
      h('header', null, h('span', { class: 'grow' }, stage.replace('_', ' ')), h('span', { class: 'muted small' }, assets.filter((a) => a.stage === stage).length)),
      h('div', { class: 'cards' }, assets.filter((a) => a.stage === stage).map((a) => h('div', { class: 'icard', draggable: true, ondragstart: (e) => e.dataTransfer.setData('text/plain', a.id) }, h('div', null, a.name), h('div', { class: 'meta' }, pill(a.kind), a.owner_id ? avatar(memberName(a.owner_id)) : null)))));
    return h('div', { class: 'col' }, h('p', { class: 'muted small' }, 'Asset pipeline: drag assets between stages. Owners are notified on stage changes.'), isGuest() ? null : h('div', { class: 'row' }, name, kind, h('button', { class: 'btn primary', onclick: async () => { if (!name.value) return; await api.post(`/api/projects/${project.id}/assets`, { name: name.value, kind: kind.value }); rerender(); } }, 'Add asset')), h('div', { class: 'kanban' }, stages.map(col)));
  },
  async builds({ project }, rerender) {
    const { builds } = await api.get(`/api/projects/${project.id}/builds`);
    const v = h('input', { placeholder: 'Version 0.1.0' }), pf = select(['windows', 'mac', 'linux', 'android', 'ios', 'switch', 'ps5', 'xbox', 'webgl', 'web'], 'windows'), en = select(['unity', 'unreal', 'godot', 'web', 'blender'], 'unity'), stt = select(['passed', 'failed', 'building', 'released'], 'passed'), notes = h('input', { placeholder: 'Notes' });
    return h('div', { class: 'col' }, isGuest() ? null : h('div', { class: 'card row wrap' }, v, pf, en, stt, notes, h('button', { class: 'btn primary', onclick: async () => { try { await api.post(`/api/projects/${project.id}/builds`, { version: v.value, platform: pf.value, engine: en.value, status: stt.value, notes: notes.value, createIssue: stt.value === 'failed' }); rerender(); } catch (e) { toast(e.message, 'error'); } } }, 'Log build')),
      h('div', { class: 'card', style: { padding: 0 } }, h('table', null, h('thead', null, h('tr', null, ['Version', 'Platform', 'Engine', 'Status', 'Notes', 'When'].map((t) => h('th', null, t)))), h('tbody', null, builds.map((b) => h('tr', null, h('td', { class: 'mono' }, b.version), h('td', null, b.platform), h('td', null, b.engine), h('td', null, pill(b.status, b.status === 'failed' ? 'prio-urgent' : b.status === 'passed' ? 'ok' : '')), h('td', null, b.notes), h('td', { class: 'muted small' }, new Date(b.created_at).toLocaleString())))))));
  },
  async automations({ project }, rerender) {
    const { automations } = await api.get(`/api/projects/${project.id}/automations`);
    const name = h('input', { placeholder: 'Rule name' }), trig = select([['status_changed', 'When status changes'], ['issue.created', 'When a task is created'], ['issue.updated', 'When a task is updated']], 'status_changed');
    const to = select([['', 'any status'], ...project.statuses.map((s) => [s.id, s.name])], ''), act = select([['assign', 'Assign to…'], ['comment', 'Add comment…'], ['set_priority', 'Set priority…']], 'assign');
    const arg = h('input', { placeholder: 'user (select) / text' }), user = select(state.members.map((m) => [m.id, m.name]), state.members[0]?.id), pr = select(PRIORITIES, 'high');
    return h('div', { class: 'col' }, h('p', { class: 'muted small' }, 'Automations react to events instantly (admins only).'), h('div', { class: 'card row wrap' }, name, trig, to, act, user, pr, arg, h('button', { class: 'btn primary', onclick: async () => {
      const action = act.value === 'assign' ? { type: 'assign', userId: user.value } : act.value === 'comment' ? { type: 'comment', body: arg.value || 'Automated' } : { type: 'set', field: 'priority', value: pr.value };
      try { await api.post(`/api/projects/${project.id}/automations`, { name: name.value || 'Rule', trigger: trig.value, conditions: to.value ? { to_status: to.value } : {}, actions: [action] }); rerender(); } catch (e) { toast(e.message, 'error'); }
    } }, 'Add rule')), automations.map((a) => h('div', { class: 'card row' }, h('b', { class: 'grow' }, a.name), pill(a.trigger), pill(JSON.stringify(a.conditions)), pill(a.actions.map((x) => x.type).join(',')), h('button', { class: 'btn sm danger', onclick: async () => { await api.del(`/api/automations/${a.id}`); rerender(); } }, 'Delete'))));
  },
  async settings({ project }) {
    const name = h('input', { value: project.name }), desc = h('textarea', null, project.description || '');
    const rows = h('div', { class: 'col' }, project.statuses.map((s) => h('div', { class: 'row small' }, h('span', { class: 'dot', style: { background: s.color } }), s.name, pill(s.category))));
    return h('div', { class: 'col', style: { maxWidth: '640px' } }, field('Project name', name), field('Description', desc), h('div', null, h('button', { class: 'btn primary', onclick: async () => { try { await api.patch(`/api/projects/${project.id}`, { name: name.value, description: desc.value }); toast('Saved'); } catch (e) { toast(e.message, 'error'); } } }, 'Save')), h('h3', null, 'Statuses'), rows,
      h('h3', null, 'Import tasks from CSV'), h('p', { class: 'small muted' }, 'Columns: title/name, description, status/state, priority, difficulty, points, assignee (email), labels, due date. Works with Plane / ClickUp / Trello CSV exports.'), h('input', { type: 'file', accept: '.csv,text/csv', onchange: async (e) => { const f = e.target.files[0]; if (!f) return; try { const r = await fetch(`/api/projects/${project.id}/import/csv`, { method: 'POST', headers: { 'Content-Type': 'text/csv' }, body: await f.text(), credentials: 'same-origin' }); const d = await r.json(); if (!r.ok) throw new Error(d.error); toast(`Imported ${d.created} tasks${d.errors.length ? ', ' + d.errors.length + ' errors' : ''}`); } catch (er) { toast(er.message, 'error'); } } }),
      h('h3', null, 'Archive'), h('button', { class: 'btn danger', onclick: async () => { if (confirm('Archive this project?')) { await api.patch(`/api/projects/${project.id}`, { archived: true }); location.hash = '#/'; location.reload(); } } }, 'Archive project'));
  },
};

/** Generic horizontal timeline (days) used by Timeline + Roadmap. */
function gantt(rows, onClick) {
  rows = rows.filter((r) => r.start && r.end);
  if (!rows.length) return h('div', { class: 'card muted' }, 'Nothing scheduled yet. Give tasks start/due dates, or add cycles and milestones.');
  const day = 86400000, t0 = Math.min(...rows.map((r) => +new Date(r.start))) - 2 * day, t1 = Math.max(...rows.map((r) => +new Date(r.end))) + 3 * day;
  const dw = 22, W = Math.ceil((t1 - t0) / day) * dw, left = 240;
  const el = h('div', { class: 'gantt', style: { height: `${rows.length * 28 + 34}px` } });
  const head = h('div', { style: { position: 'relative', height: '24px', width: `${W + left}px`, borderBottom: '1px solid var(--border)' } });
  for (let t = t0; t < t1; t += 7 * day) head.append(h('div', { class: 'small muted', style: { position: 'absolute', left: `${left + ((t - t0) / day) * dw}px`, top: '3px' } }, new Date(t).toISOString().slice(5, 10)));
  el.append(head);
  const todayX = left + ((Date.now() - t0) / day) * dw;
  el.append(h('div', { style: { position: 'absolute', left: `${todayX}px`, top: 0, bottom: 0, width: '2px', background: 'var(--bad)', opacity: 0.6 } }));
  rows.forEach((r, i) => {
    el.append(h('div', { class: 'small', style: { position: 'absolute', left: '8px', top: `${30 + i * 28}px`, width: `${left - 16}px`, overflow: 'hidden', whiteSpace: 'nowrap', textOverflow: 'ellipsis' } }, r.label));
    const x = left + ((+new Date(r.start) - t0) / day) * dw, w = Math.max(dw, ((+new Date(r.end) - +new Date(r.start)) / day + 1) * dw);
    el.append(h('div', { class: 'bar', title: `${r.label}  ${r.start} → ${r.end}`, style: { left: `${x}px`, top: `${30 + i * 28}px`, width: `${w}px` }, onclick: () => onClick?.(r.id) }, r.label));
  });
  return el;
}
