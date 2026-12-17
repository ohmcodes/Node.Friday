import { h, mount, toast, modal, $, avatar, ago, clear } from './ui.js';
import { api, connectWs, onWs, subscribe } from './api.js';
import { applyTheme } from './theme.js';
import { helpLinks } from './links.js';
import { state, loadSession, setWorkspace, refreshProjects } from './state.js';

const root = document.getElementById('app');
let cleanup = null;
let paletteOpen = false;

// ---------- routes ----------
const routes = [
  [/^\/?$/, () => import('../screens/dashboard.js')],
  [/^\/project\/([\w-]+)(?:\/(\w+))?$/, () => import('../screens/project.js')],
  [/^\/issue\/([\w-]+)$/, () => import('../screens/project.js'), 'issue'],
  [/^\/key\/([A-Z0-9-]+)$/, () => import('../screens/project.js'), 'key'],
  [/^\/boards$/, () => import('../screens/boards.js')],
  [/^\/board\/([\w-]+)$/, () => import('../screens/board-editor.js')],
  [/^\/docs(?:\/([\w-]+))?$/, () => import('../screens/docs.js')],
  [/^\/doc\/([\w-]+)$/, () => import('../screens/docs.js')],
  [/^\/chat(?:\/([\w-]+))?$/, () => import('../screens/chat.js')],
  [/^\/settings(?:\/(\w+))?$/, () => import('../screens/settings.js')],
  [/^\/assets\/([\w-]+)$/, () => import('../screens/project.js'), 'asset'],
];
const authRoutes = [/^\/(login|register|verify|reset|forgot|invite)(?:\/([\w-]+))?$/];

export const nav = (path) => { location.hash = '#' + path; };
const currentPath = () => location.hash.replace(/^#/, '') || '/';

async function route() {
  if (cleanup) { try { cleanup(); } catch { /* ignore */ } cleanup = null; }
  const path = currentPath();
  const am = authRoutes[0].exec(path);
  if (am) { const mod = await import('../screens/auth.js'); return mod.render(root, { kind: am[1], token: am[2] }); }
  if (!state.user) return nav('/login');
  const invite = sessionStorage.getItem('friday:invite');
  if (invite) return nav(`/invite/${invite}`);
  if (!$('#shell')) buildShell();
  markActive(path);
  const content = $('#content'); content.className = 'content'; clear(content);
  for (const [re, loader, mode] of routes) {
    const m = re.exec(path);
    if (!m) continue;
    try {
      const mod = await loader();
      cleanup = (await mod.render(content, { params: m.slice(1), mode, path })) || null;
    } catch (e) {
      console.error(e); mount(content, h('div', { class: 'card' }, h('h2', null, 'Something went wrong'), h('p', { class: 'err' }, e.message)));
    }
    return;
  }
  mount(content, h('div', { class: 'card' }, 'Page not found'));
}

// ---------- shell ----------
function markActive(path) {
  document.querySelectorAll('.side .nav').forEach((a) => a.classList.toggle('active', a.dataset.path && (path === a.dataset.path || (a.dataset.path !== '/' && path.startsWith(a.dataset.path)))));
}
function navItem(icon, label, path, extra) {
  return h('a', { class: 'nav', href: '#' + path, 'data-path': path }, h('span', null, icon), h('span', { class: 'grow' }, label), extra);
}
export function buildShell() {
  const ws = state.ws;
  const wsSelect = h('select', { onchange: async (e) => {
    if (e.target.value === '+') {
      e.target.value = ws?.id; const name = prompt('New workspace name'); if (!name) return;
      try { const r = await api.post('/api/workspaces', { name }); await loadSession(); await setWorkspace(r.workspace.id); buildShell(); nav('/'); route(); } catch (er) { toast(er.message, 'error'); }
      return;
    }
    await setWorkspace(e.target.value); nav('/'); buildShell(); route(); }, style: { marginBottom: '6px' } },
    state.workspaces.map((w) => h('option', { value: w.id, selected: w.id === ws?.id }, w.name)), h('option', { value: '+' }, '＋ New workspace…'));
  const projects = state.projects.map((p) => navItem(p.type === 'web' ? '🌐' : p.type === 'art' ? '🎨' : '🎮', p.name, `/project/${p.id}`));
  const unreadBadge = h('span', { class: 'badge', id: 'notif-badge', style: { display: 'none' } }, '0');
  const side = h('nav', { class: 'side' },
    h('div', { class: 'brand' }, h('img', { src: '/img/logo.svg', alt: '', width: 22, height: 22, style: { verticalAlign: 'middle', marginRight: '8px' } }), 'Friyay!'), wsSelect,
    navItem('🏠', 'Dashboard', '/'), navItem('💬', 'Chat', '/chat', h('span', { class: 'badge', id: 'chat-badge', style: { display: 'none' } })),
    navItem('🧭', 'Boards', '/boards'), navItem('📄', 'Docs', '/docs'),
    h('div', { class: 'sec' }, 'Projects'), ...projects,
    h('a', { class: 'nav', href: '#', onclick: (e) => { e.preventDefault(); newProject(); } }, h('span', null, '＋'), 'New project'),
    h('div', { class: 'spacer' }), navItem('⚙️', 'Settings', '/settings'), helpLinks());
  const topbar = h('div', { class: 'topbar' },
    h('button', { class: 'btn menu-btn', title: 'Menu', 'aria-label': 'Menu', onclick: () => side.classList.toggle('open') }, '☰'),
    h('button', { class: 'btn', onclick: openPalette, title: 'Ctrl+K' }, '🔍 Search…  ', h('span', { class: 'muted small' }, 'Ctrl+K')),
    h('div', { class: 'spacer' }),
    h('button', { class: 'btn', onclick: () => import('../screens/claude-panel.js').then((m) => m.toggle()), title: 'Ask Claude' }, '✨ Claude'),
    h('button', { class: 'btn', onclick: openNotifications, title: 'Notifications' }, '🔔 ', unreadBadge),
    h('span', null, avatar(state.user.name)), h('span', { class: 'small muted' }, state.user.name));
  mount(root, h('div', { id: 'shell', style: { display: 'flex', height: '100%', width: '100%' } }, side, h('div', { class: 'main' }, topbar, h('div', { id: 'content', class: 'content' }))));
  if (state.viewingAs) $('.main').prepend(h('div', { class: 'card row', style: { background: 'var(--bad)', color: '#fff', borderRadius: 0 } },
    h('b', { class: 'grow' }, `Maintainer view: ${state.user.email} (read-only)`),
    h('button', { class: 'btn', onclick: async () => { await api.post('/api/auth/logout'); location.href = '/admin'; } }, 'Exit')));
  refreshBadges();
}

function newProject() {
  modal((box, close) => {
    const name = h('input', { placeholder: 'e.g. Dragon Quest' });
    const type = h('select', null, [['game', 'Game (Concept → Greybox → Production → Polish → QA → Shipped)'], ['web', 'Web / app (Todo → In Progress → Review → QA → Done)'], ['art', 'Art pipeline']].map(([v, l]) => h('option', { value: v }, l)));
    const err = h('div', { class: 'err' });
    const repo = h('input', { placeholder: 'https://github.com/owner/repo (optional)' });
    mount(box, h('h2', null, 'New project'), h('div', { class: 'col' }, h('label', null, 'Name'), name, h('label', null, 'Type'), type, h('label', null, 'Repository: its task.md is loaded after creating'), repo, err,
      h('div', { class: 'row' }, h('div', { class: 'spacer' }), h('button', { class: 'btn', onclick: close }, 'Cancel'),
        h('button', { class: 'btn primary', onclick: async () => {
          try { const r = await api.post(`/api/workspaces/${state.ws.id}/projects`, { name: name.value, type: type.value }); await refreshProjects(); close(); buildShell();
            let tab = '';
            if (repo.value.trim()) {
              tab = '/repo';
              try { await (await import('../screens/repo.js')).putRepo(r.project.id, repo.value, ''); sessionStorage.setItem('friday:preload', r.project.id); } catch (e) { toast(e.message, 'error'); }
            }
            nav(`/project/${r.project.id}${tab}`); } catch (e) { err.textContent = e.message; }
        } }, 'Create'))));
    name.focus();
  });
}

// ---------- notifications ----------
export async function refreshBadges() {
  try {
    const n = await api.get('/api/auth/notifications');
    const b = $('#notif-badge'); if (b) { b.textContent = n.unread; b.style.display = n.unread ? '' : 'none'; }
    const chans = await api.get(`/api/workspaces/${state.ws.id}/channels`);
    const total = chans.channels.reduce((a, c) => a + (c.unread || 0), 0);
    const cb = $('#chat-badge'); if (cb) { cb.textContent = total; cb.style.display = total ? '' : 'none'; }
  } catch { /* offline */ }
}
async function openNotifications() {
  const data = await api.get('/api/auth/notifications');
  modal((box, close) => {
    mount(box, h('div', { class: 'row' }, h('h2', { class: 'grow' }, 'Notifications'), h('button', { class: 'btn sm', onclick: async () => { await api.post('/api/auth/notifications/read', {}); close(); refreshBadges(); } }, 'Mark all read')),
      data.notifications.length ? data.notifications.map((n) => h('a', { href: n.url || '#', onclick: async () => { await api.post('/api/auth/notifications/read', { id: n.id }); close(); refreshBadges(); }, style: { display: 'block', padding: '8px 0', borderBottom: '1px solid var(--border)', color: 'inherit', opacity: n.read ? 0.55 : 1 } },
        h('div', { style: { fontWeight: n.read ? 400 : 600 } }, n.title), h('div', { class: 'small muted' }, n.body, ' · ', ago(n.created_at)))) : h('p', { class: 'muted' }, 'You are all caught up.'));
  });
}

// ---------- command palette (Ctrl+K) ----------
function openPalette() {
  if (paletteOpen) return; paletteOpen = true;
  modal((box, close) => {
    box.classList.add('palette');
    const input = h('input', { placeholder: 'Search tasks, docs, boards, projects…  (type > for actions)' });
    const list = h('div', { style: { marginTop: '8px' } });
    let items = [], sel = 0, timer;
    const actions = [
      ['＋ New project', () => newProject()], ['🏠 Go to dashboard', () => nav('/')], ['💬 Open chat', () => nav('/chat')], ['🧭 Boards', () => nav('/boards')], ['📄 Docs', () => nav('/docs')],
      ['⚙️ Settings', () => nav('/settings')], ['🎨 Theme settings', () => nav('/settings/appearance')], ['✨ Ask Claude', () => import('../screens/claude-panel.js').then((m) => m.toggle())],
    ];
    const paint = () => mount(list, items.map((it, i) => h('div', { class: 'item' + (i === sel ? ' sel' : ''), onclick: () => { close(); it.go(); } }, h('span', { class: 'pill' }, it.type), h('span', null, it.title))));
    const setItems = (arr) => { items = arr; sel = 0; paint(); };
    const showActions = (q = '') => setItems(actions.filter(([l]) => l.toLowerCase().includes(q.toLowerCase())).map(([l, f]) => ({ type: 'action', title: l, go: f })));
    input.addEventListener('input', () => {
      clearTimeout(timer); const q = input.value.trim();
      if (!q || q.startsWith('>')) return showActions(q.slice(1).trim());
      timer = setTimeout(async () => { try { const r = await api.get(`/api/workspaces/${state.ws.id}/search?q=${encodeURIComponent(q)}`); setItems(r.results.map((x) => ({ type: x.type, title: x.title, go: () => { location.hash = x.url.replace(/^\/#/, '#'); } }))); } catch { /* ignore */ } }, 180);
    });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown') { sel = Math.min(items.length - 1, sel + 1); paint(); e.preventDefault(); } else if (e.key === 'ArrowUp') { sel = Math.max(0, sel - 1); paint(); e.preventDefault(); } else if (e.key === 'Enter' && items[sel]) { close(); items[sel].go(); }
    });
    mount(box, input, list); showActions(); input.focus();
  }, { onClose: () => { paletteOpen = false; } });
}
document.addEventListener('keydown', (e) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k' && state.user) { e.preventDefault(); openPalette(); } });

// In-app links are written as /#/…; follow them here instead of reloading through the landing page.
document.addEventListener('click', (e) => {
  const a = e.target.closest?.('a[href^="/#/"]');
  if (!a || a.target || e.defaultPrevented || e.button || e.ctrlKey || e.metaKey || e.shiftKey) return;
  e.preventDefault(); location.hash = a.getAttribute('href').slice(1);
});

// ---------- realtime: toasts, live navigation, badges ----------
function wireRealtime() {
  connectWs();
  onWs((m) => {
    if (m.t !== 'event') return;
    if (m.type === 'ui.navigate') { if (m.data.message) toast(m.data.message); location.hash = m.data.url.replace(/^\/#/, '#'); }
    else if (m.type === 'ui.toast') toast(m.data.message, m.data.level === 'error' ? 'error' : 'info');
    else if (m.type === 'notification.created') {
      toast(`🔔 ${m.data.title}`); refreshBadges();
      if (window.fridayDesktop && !document.hasFocus()) window.fridayDesktop.notify(m.data.title, m.data.body, m.data.url); // native OS toast in the desktop app
    }
    else if (m.type === 'message.created') refreshBadges();
    window.dispatchEvent(new CustomEvent('friday:event', { detail: m }));
  });
}

// ---------- boot ----------
window.addEventListener('hashchange', route);
window.addEventListener('hashchange', () => $('.side')?.classList.remove('open'));
(async function boot() {
  await loadSession();
  if (state.user) { applyTheme(state.user.prefs?.theme || {}); wireRealtime(); }
  if (!location.hash) location.hash = state.user ? '#/' : '#/login';
  route();
})();
export { route };
