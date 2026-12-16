import { h, mount, modal, md, ago, avatar, field, select, toast } from '../js/ui.js';
import { api } from '../js/api.js';
import { state, memberName, isGuest } from '../js/state.js';
import { commentsPanel, enhanceInput, mdForAttachment } from '../js/comments.js';
import { sendToDiscord } from './discord.js';

export const PRIORITIES = ['none', 'low', 'medium', 'high', 'urgent'];
export const DIFFICULTIES = ['', 'XS', 'S', 'M', 'L', 'XL'];
export const prioIcon = { urgent: '🔴', high: '🟠', medium: '🔵', low: '⚪', none: '' };

const memberOptions = () => [['', 'Unassigned'], ...state.members.map((m) => [m.id, m.name])];

/** Create-issue dialog. onCreated(issue) is called after success. */
export function newIssueDialog(project, defaults = {}, onCreated) {
  modal((box, close) => {
    const title = h('input', { placeholder: 'What needs to be done?' });
    const desc = h('textarea', { placeholder: 'Description (markdown). Paste screenshots after creating.', rows: 4 });
    const status = select(project.statuses.map((s) => [s.id, s.name]), defaults.status || project.statuses.find((s) => s.category === 'todo')?.id || project.statuses[0].id);
    const prio = select(PRIORITIES, 'none'), diff = select(DIFFICULTIES.map((d) => [d, d || '—']), ''), assignee = select(memberOptions(), '');
    const points = h('input', { type: 'number', min: 0, placeholder: 'pts' }), due = h('input', { type: 'date' }), kind = select(['task', 'bug', 'story', 'epic'], defaults.kind || 'task');
    const err = h('div', { class: 'err' });
    mount(box, h('h2', null, `New task in ${project.name}`), h('div', { class: 'col' }, title, desc,
      h('div', { class: 'grid3', style: { gridTemplateColumns: 'repeat(3,1fr)' } }, field('Status', status), field('Priority', prio), field('Difficulty', diff), field('Assignee', assignee), field('Points', points), field('Due', due), field('Type', kind)), err,
      h('div', { class: 'row' }, h('div', { class: 'spacer' }), h('button', { class: 'btn', onclick: close }, 'Cancel'), h('button', { class: 'btn primary', onclick: async () => {
        try {
          const r = await api.post(`/api/projects/${project.id}/issues`, { title: title.value, description: desc.value, status: status.value, priority: prio.value, difficulty: diff.value || null, assignee_id: assignee.value || null, points: points.value ? Number(points.value) : null, due_date: due.value || null, kind: kind.value, ...(defaults.cycle_id ? { cycle_id: defaults.cycle_id } : {}) });
          close(); toast(`Created ${r.issue.key}`); onCreated?.(r.issue);
        } catch (e) { err.textContent = e.message; }
      } }, 'Create'))));
    title.focus();
  });
}

/** Full issue modal with live editing, comments, attachments, subtasks, time tracking. */
export async function openIssue(id, { onChange } = {}) {
  const data = await api.get(`/api/issues/${id}`);
  let proj = state.projects.find((p) => p.id === data.issue.project_id);
  if (!proj) proj = (await api.get(`/api/projects/${data.issue.project_id}`)).project;
  const guest = isGuest();
  const [{ cycles }, { milestones }] = await Promise.all([api.get(`/api/projects/${proj.id}/cycles`), api.get(`/api/projects/${proj.id}/milestones`)]);
  modal((box, close) => {
    const i = data.issue;
    const save = async (patch) => { try { await api.patch(`/api/issues/${i.id}`, patch); onChange?.(); } catch (e) { toast(e.message, 'error'); } };
    const title = h('input', { value: i.title, style: { fontSize: '18px', fontWeight: 600 }, disabled: guest, onchange: (e) => save({ title: e.target.value }) });
    const desc = h('textarea', { rows: 6, disabled: guest, onchange: (e) => save({ description: e.target.value }) }, i.description);
    desc.value = i.description;
    enhanceInput(desc, (f) => api.upload('issue', i.id, f).then((r) => r.attachment));
    const sel = (label, opts, val, key) => field(label, select(opts, val ?? '', { disabled: guest, onchange: (e) => save({ [key]: e.target.value === '' ? null : e.target.value }) }));
    const num = (label, val, key) => field(label, h('input', { type: 'number', value: val ?? '', min: 0, step: 0.5, disabled: guest, onchange: (e) => save({ [key]: e.target.value === '' ? null : Number(e.target.value) }) }));
    const date = (label, val, key) => field(label, h('input', { type: 'date', value: val || '', disabled: guest, onchange: (e) => save({ [key]: e.target.value || null }) }));
    const labels = h('input', { value: i.labels.join(', '), placeholder: 'comma, separated', disabled: guest, onchange: (e) => save({ labels: e.target.value.split(',').map((x) => x.trim()).filter(Boolean) }) });
    const comments = commentsPanel('issue', i.id, { readOnly: false });
    const files = h('div', { class: 'attach' });
    const renderFiles = (list) => mount(files, list.map((a) => h('div', { class: 'a' }, a.mime.startsWith('image/') ? h('a', { href: `/api/attachments/${a.id}`, target: '_blank' }, h('img', { src: `/api/attachments/${a.id}` })) : a.mime.startsWith('video/') ? h('video', { src: `/api/attachments/${a.id}`, controls: true, preload: 'metadata' }) : h('a', { href: `/api/attachments/${a.id}`, target: '_blank' }, '📎'), h('div', { class: 'small' }, a.filename))));
    renderFiles(data.attachments);
    const picker = h('input', { type: 'file', multiple: true, style: { display: 'none' }, onchange: async (e) => {
      for (const f of e.target.files) { try { await api.upload('issue', i.id, f); } catch (er) { toast(er.message, 'error'); } }
      renderFiles((await api.get(`/api/attachments?entityType=issue&entityId=${i.id}`)).attachments.map((a) => ({ ...a, mime: a.mime })));
    } });
    const subs = h('div', null, data.subtasks.map((s) => h('div', { class: 'row small', style: { padding: '2px 0' } }, h('span', { class: 'mono muted' }, s.key), h('a', { href: `#/issue/${s.id}`, onclick: close }, s.title), h('span', { class: 'pill' }, proj.statuses.find((x) => x.id === s.status)?.name))));
    const subInput = h('input', { placeholder: 'Add subtask and press Enter', onkeydown: async (e) => { if (e.key === 'Enter' && e.target.value.trim()) { await api.post(`/api/projects/${proj.id}/issues`, { title: e.target.value, parent_id: i.id }); close(); openIssue(i.id, { onChange }); onChange?.(); } } });
    const timeH = h('input', { type: 'number', step: 0.25, min: 0, placeholder: 'hours', style: { width: '90px' } });
    const act = h('div', { class: 'small muted' }, data.activity.slice(0, 8).map((a) => h('div', null, `${ago(a.created_at)} · ${a.action}${a.action === 'updated' ? ' ' + Object.keys(a.detail || {}).join(', ') : ''}`)));
    const reopen = () => { close(); openIssue(i.id, { onChange }); };
    const linkName = (l) => ({ blocks: l.incoming ? 'blocked by' : 'blocks', duplicates: l.incoming ? 'duplicated by' : 'duplicates', relates: 'relates to' }[l.kind]);
    const links = h('div', null, data.links.map((l) => h('div', { class: 'row small', style: { padding: '2px 0' } }, h('span', { class: 'pill' }, linkName(l)), h('span', { class: 'mono muted' }, l.other.key), h('a', { class: 'grow', href: `#/issue/${l.other.id}`, onclick: close }, l.other.title),
      guest ? null : h('button', { class: 'btn sm ghost', title: 'Remove link', onclick: async () => { try { await api.del(`/api/links/${l.id}`); reopen(); } catch (e) { toast(e.message, 'error'); } } }, '✕'))));
    const linkKind = select([['blocks', 'blocks'], ['relates', 'relates to'], ['duplicates', 'duplicates']], 'blocks', { style: { width: '130px' } });
    const linkKey = h('input', { placeholder: `Task key, e.g. ${proj.key}-1, then Enter`, onkeydown: async (e) => {
      if (e.key !== 'Enter' || !e.target.value.trim()) return;
      try { const other = (await api.get(`/api/issues/by-key/${encodeURIComponent(e.target.value.trim().toUpperCase())}`)).issue; await api.post(`/api/issues/${i.id}/links`, { toId: other.id, kind: linkKind.value }); reopen(); } catch (er) { toast(er.message, 'error'); }
    } });
    mount(box, h('div', { class: 'row' }, h('span', { class: 'pill mono' }, i.key), h('span', { class: 'pill' }, i.kind), h('div', { class: 'spacer' }),
      h('button', { class: 'btn sm', onclick: () => { navigator.clipboard?.writeText(`${location.origin}/#/issue/${i.id}`); toast('Link copied'); } }, '🔗 Copy link'),
      guest ? null : h('button', { class: 'btn sm', onclick: () => sendToDiscord(i) }, 'Send to Discord'),
      guest ? null : h('button', { class: 'btn sm danger', onclick: async () => { if (confirm('Delete this task?')) { try { await api.del(`/api/issues/${i.id}`); close(); onChange?.(); } catch (e) { toast(e.message, 'error'); } } } }, 'Delete'),
      h('button', { class: 'btn sm', onclick: close }, '✕')),
      title,
      h('div', { class: 'row', style: { alignItems: 'flex-start', gap: '18px', marginTop: '10px' } },
        h('div', { class: 'grow col' }, h('h3', null, 'Description'), desc, h('div', { class: 'small muted' }, 'Markdown · paste screenshots / drop videos · @mention teammates · #KEY-12 links'),
          h('h3', null, 'Preview'), md(i.description || '_No description_'),
          h('div', { class: 'row' }, h('h3', { class: 'grow' }, 'Attachments'), h('button', { class: 'btn sm', onclick: () => picker.click() }, '＋ Add file'), picker), files,
          h('h3', null, 'Subtasks'), subs, guest ? null : subInput,
          h('h3', null, 'Linked tasks'), links, guest ? null : h('div', { class: 'row' }, linkKind, linkKey), comments.el),
        h('div', { style: { width: '230px', flex: 'none' }, class: 'col' },
          sel('Status', proj.statuses.map((s) => [s.id, s.name]), i.status, 'status'), sel('Priority', PRIORITIES, i.priority, 'priority'), sel('Assignee', memberOptions(), i.assignee_id, 'assignee_id'),
          sel('Cycle', [['', '—'], ...cycles.map((c) => [c.id, c.name])], i.cycle_id, 'cycle_id'), sel('Milestone', [['', '—'], ...milestones.map((m) => [m.id, m.name])], i.milestone_id, 'milestone_id'),
          sel('Difficulty', DIFFICULTIES.map((d) => [d, d || '—']), i.difficulty, 'difficulty'), num('Story points', i.points, 'points'), num('Estimate (h)', i.estimate_h, 'estimate_h'),
          date('Start', i.start_date, 'start_date'), date('Due', i.due_date, 'due_date'), field('Labels', labels),
          field(`Time spent: ${i.spent_h || 0}h`, h('div', { class: 'row' }, timeH, h('button', { class: 'btn sm', onclick: async () => { if (!timeH.value) return; try { await api.post(`/api/issues/${i.id}/time`, { hours: Number(timeH.value) }); toast('Time logged'); close(); openIssue(i.id, { onChange }); } catch (e) { toast(e.message, 'error'); } } }, 'Log'))),
          h('div', { class: 'small muted' }, `Created by ${memberName(i.created_by) || '—'} · ${ago(i.created_at)}`), h('h3', null, 'Activity'), act)));
  }, { wide: true, onClose: () => { if (location.hash.startsWith('#/issue/') || location.hash.startsWith('#/key/')) location.hash = `#/project/${proj.id}`; } });
}
