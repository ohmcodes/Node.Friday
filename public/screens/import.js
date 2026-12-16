// Settings > Import: tasks (Trello, ClickUp, Jira, Asana, Linear, Monday, Notion, Plane), Miro notes, Slack history.
import { h, mount, toast, select, field } from '../js/ui.js';
import { api } from '../js/api.js';
import { state } from '../js/state.js';

const fileInput = (accept, onfile) => h('input', { type: 'file', accept, onchange: async (e) => { const f = e.target.files[0]; if (f) await onfile(f); e.target.value = ''; } });
const fail = (e) => toast(e.message, 'error');

export async function importPanel() {
  const out = h('div', { class: 'col' });

  // ----- tasks -----
  const project = select(state.projects.map((p) => [p.id, p.name]), state.projects[0]?.id);
  const tasksFile = fileInput('.csv,.tsv,.json', async (file) => {
    try {
      const content = await file.text(), pid = project.value;
      const p = await api.post(`/api/projects/${pid}/import/preview`, { content });
      mount(out, h('b', null, `${p.new} new task(s) from ${file.name}`, p.skipped ? `, ${p.skipped} already imported` : ''),
        p.unknownStatuses.length ? h('p', { class: 'small muted' }, `Statuses with no match become labels: ${p.unknownStatuses.join(', ')}`) : null,
        p.unknownPeople.length ? h('p', { class: 'small muted' }, `Not members of this workspace (noted in the description): ${p.unknownPeople.join(', ')}`) : null,
        h('ul', { class: 'small' }, p.sample.map((t) => h('li', null, t.title, t.status ? ` — ${t.status}` : '', t.subtasks ? ` (${t.subtasks} subtasks)` : ''))),
        p.new ? h('button', { class: 'btn primary', onclick: async (e) => { e.target.disabled = true; try { const r = await api.post(`/api/projects/${pid}/import/tasks`, { content }); mount(out, h('b', { class: 'ok' }, `Imported ${r.created} task(s) and ${r.subtasks} subtask(s).`), r.errors.map((x) => h('div', { class: 'err small' }, x))); } catch (er) { fail(er); e.target.disabled = false; } } }, 'Import') : null);
    } catch (e) { fail(e); }
  });

  // ----- Miro / text to sticky notes -----
  const notesFile = fileInput('.csv,.txt', async (file) => {
    try {
      const r = await api.post(`/api/workspaces/${state.ws.id}/import/notes`, { name: file.name.replace(/\.\w+$/, ''), content: await file.text() });
      location.hash = `#/board/${r.boardId}`;
    } catch (e) { fail(e); }
  });

  // ----- Slack (an unzipped export folder) -----
  const slack = h('input', { type: 'file', webkitdirectory: true, onchange: async (e) => {
    const files = [...e.target.files].filter((f) => f.name.endsWith('.json'));
    const usersFile = files.find((f) => f.name === 'users.json');
    const channels = new Map();
    for (const f of files) {
      const parts = f.webkitRelativePath.split('/');
      if (parts.length === 3 && /^\d{4}-\d{2}-\d{2}\.json$/.test(f.name)) channels.set(parts[1], [...(channels.get(parts[1]) || []), f]);
    }
    e.target.value = '';
    if (!channels.size) return toast('No channel folders found. Unzip the Slack export and choose that folder.', 'error');
    try {
      const users = usersFile ? JSON.parse(await usersFile.text()).map((u) => ({ id: u.id, name: u.name, real_name: u.real_name, profile: { display_name: u.profile?.display_name } })) : [];
      let total = 0;
      for (const [channel, days] of channels) {
        mount(out, h('div', null, `Importing #${channel}…`));
        let batch = [];
        const send = async () => { if (batch.length) total += (await api.post(`/api/workspaces/${state.ws.id}/import/slack`, { channel, users, messages: batch })).created; batch = []; };
        for (const day of days.sort((a, b) => a.name.localeCompare(b.name))) {
          for (const m of JSON.parse(await day.text())) {
            batch.push({ type: m.type, subtype: m.subtype, ts: m.ts, thread_ts: m.thread_ts, user: m.user, username: m.username, text: m.text });
            if (batch.length >= 2000) await send();
          }
        }
        await send();
      }
      mount(out, h('b', { class: 'ok' }, `Imported ${total} message(s) from ${channels.size} channel(s). They are in Chat, named slack-…`));
    } catch (er) { fail(er); }
  } });

  return h('div', { class: 'col' },
    h('div', { class: 'card col' }, h('b', null, 'Tasks'), h('p', { class: 'small muted' }, 'Trello: board menu → Print, export and share → Export as JSON. ClickUp, Jira, Asana, Linear, Monday, Notion, Plane: export as CSV.'),
      state.projects.length ? h('div', { class: 'col' }, field('Into project', project), tasksFile) : h('p', { class: 'muted' }, 'Create a project first.')),
    h('div', { class: 'card col' }, h('b', null, 'Miro board → sticky notes'), h('p', { class: 'small muted' }, 'In Miro: Export board → Save as spreadsheet (CSV). Each cell becomes a note; arrows and layout are not in that file.'), notesFile),
    h('div', { class: 'card col' }, h('b', null, 'Slack history'), h('p', { class: 'small muted' }, 'Workspace settings → Import/export data → Export, unzip it, then choose the folder (admins only). Files attached in Slack are not copied.'), slack),
    out);
}
