// Project "Repo" tab: link a GitHub repository or pick a local folder, preview its task markdown, import it.
import { h, mount, field, toast } from '../js/ui.js';
import { api } from '../js/api.js';
import { isGuest } from '../js/state.js';

const TASK_FILE = /(^|\/)(tasks?|todo|roadmap)\.(md|markdown)$/i;

/** Pick the most likely task file from a folder selection, skipping dependencies. */
export function findTaskFile(files) {
  const depth = (f) => f.webkitRelativePath.split('/').length;
  const rank = (f) => ['task', 'tasks', 'todo', 'roadmap'].indexOf(f.name.split('.')[0].toLowerCase());
  return [...files].filter((f) => TASK_FILE.test(f.webkitRelativePath || f.name) && !/(^|\/)(node_modules|vendor|Library|Intermediate|dist)\//.test(f.webkitRelativePath))
    .sort((a, b) => depth(a) - depth(b) || rank(a) - rank(b))[0];
}

export async function repoPanel(project) {
  if (isGuest()) return h('div', { class: 'card muted' }, 'Guests cannot import tasks.');
  const [{ repo }, { prompt }] = await Promise.all([api.get(`/api/projects/${project.id}/repo`), api.get('/api/task-prompt')]);
  const url = h('input', { placeholder: 'https://github.com/owner/repo', value: repo?.url || '' });
  const path = h('input', { placeholder: 'found automatically', value: repo?.path || '' });
  const token = h('input', { type: 'password', autocomplete: 'off', placeholder: 'only for private repositories, not saved' });
  const out = h('div', { class: 'col' });
  const fail = (e) => mount(out, h('div', { class: 'card err' }, e.message));

  /** Show what an import would do, then apply it on confirmation. */
  const preview = async (body) => {
    mount(out, h('div', { class: 'muted' }, 'Reading…'));
    const p = await api.post(`/api/projects/${project.id}/tasksmd/preview`, body);
    const changes = p.tasks.filter((t) => t.action !== 'same');
    const name = (id) => project.statuses.find((s) => s.id === id)?.name || id;
    mount(out, h('div', { class: 'card col' },
      h('b', null, `${p.file}: ${p.tasks.filter((t) => t.action === 'new').length} new, ${p.tasks.filter((t) => t.action === 'update').length} changed, ${p.tasks.filter((t) => t.action === 'same').length} already imported`),
      p.truncated ? h('div', { class: 'err' }, 'Only the first 500 tasks are read.') : null,
      changes.length ? h('table', null, h('thead', null, h('tr', null, ['', 'Task', 'Status', 'Milestone', 'Priority'].map((c) => h('th', null, c)))),
        h('tbody', null, changes.map((t) => h('tr', null, h('td', null, h('span', { class: 'pill' }, t.action)), h('td', null, (t.parentKey ? '↳ ' : '') + t.title), h('td', null, name(t.status)), h('td', null, t.milestone || ''), h('td', null, t.priority || ''))))) : h('p', { class: 'muted' }, 'Everything is up to date.'),
      changes.length ? h('div', null, h('button', { class: 'btn primary', onclick: async (e) => {
        e.target.disabled = true;
        try {
          // Import exactly what was previewed, even if the repository has moved on since.
          const r = await api.post(`/api/projects/${project.id}/tasksmd/import`, { content: p.content, file: p.file });
          toast(`${r.created} tasks created, ${r.updated} updated`); location.hash = `#/project/${project.id}/board`;
        } catch (er) { fail(er); }
      } }, `Import ${changes.length} tasks`)) : null));
  };

  const sync = async () => {
    try {
      await putRepo(project.id, url.value, path.value);
      if (url.value.trim()) await preview({ token: token.value || undefined }); else toast('Repository unlinked');
    } catch (e) { fail(e); }
  };
  const readFile = async (file) => { try { await preview({ content: await file.text(), file: file.webkitRelativePath || file.name }); } catch (e) { fail(e); } };
  const folder = h('input', { type: 'file', webkitdirectory: true, style: { display: 'none' }, onchange: (e) => { const f = findTaskFile(e.target.files); e.target.value = ''; if (f) readFile(f); else fail(new Error('No task.md, tasks.md, TODO.md or ROADMAP.md in that folder.')); } });
  const single = h('input', { type: 'file', accept: '.md,.markdown,text/markdown', style: { display: 'none' }, onchange: (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) readFile(f); } });

  const el = h('div', { class: 'col', style: { maxWidth: '900px' } },
    h('div', { class: 'card col' }, h('h3', null, 'GitHub repository'), field('Repository URL', url), field('Task file', path), field('Access token', token),
      h('div', null, h('button', { class: 'btn primary', onclick: sync }, repo ? 'Save and check for changes' : 'Link and load tasks'))),
    h('div', { class: 'card col' }, h('h3', null, 'From your computer'), h('p', { class: 'small muted' }, 'Pick your project folder or one markdown file. It is read in your browser; only the task file is sent.'),
      h('div', { class: 'row' }, h('button', { class: 'btn', onclick: () => folder.click() }, '📁 Choose folder'), h('button', { class: 'btn', onclick: () => single.click() }, '📄 Choose file'), folder, single)),
    out,
    h('details', { class: 'card' }, h('summary', null, 'No task.md yet? Prompt for Claude, ChatGPT or another LLM'),
      h('p', { class: 'small muted' }, 'Run it where the model can read your repository, save the result as task.md, then load it above.'),
      h('button', { class: 'btn sm', onclick: () => navigator.clipboard.writeText(prompt).then(() => toast('Prompt copied'), () => toast('Select the text and copy it', 'error')) }, 'Copy prompt'),
      h('pre', { class: 'mono small', style: { whiteSpace: 'pre-wrap' } }, prompt)));

  // Arriving from "New project" with a repository already linked: load its tasks straight away.
  if (repo && sessionStorage.getItem('friday:preload') === project.id) { sessionStorage.removeItem('friday:preload'); preview({}).catch(fail); }
  return el;
}

export async function putRepo(projectId, url, path) {
  const res = await fetch(`/api/projects/${projectId}/repo`, { method: 'PUT', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url, path }) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || res.statusText);
  return data.repo;
}
