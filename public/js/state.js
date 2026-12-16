import { api } from './api.js';

export const state = { user: null, workspaces: [], ws: null, projects: [], members: [], notificationPrefs: {} };

export async function loadSession() {
  try {
    const me = await api.get('/api/auth/me');
    state.user = me.user; state.viewingAs = me.viewingAs; state.workspaces = me.workspaces; state.notificationPrefs = me.notificationPrefs;
    const saved = localStorage.getItem('friday.ws');
    state.ws = me.workspaces.find((w) => w.id === saved) || me.workspaces[0] || null;
    if (state.ws) await loadWorkspaceData();
  } catch { state.user = null; }
}
export async function loadWorkspaceData() {
  const [p, m] = await Promise.all([api.get(`/api/workspaces/${state.ws.id}/projects`), api.get(`/api/workspaces/${state.ws.id}/members`)]);
  state.projects = p.projects; state.members = m.members;
}
export async function refreshProjects() { state.projects = (await api.get(`/api/workspaces/${state.ws.id}/projects`)).projects; }
export async function setWorkspace(id) { state.ws = state.workspaces.find((w) => w.id === id); try { localStorage.setItem('friday.ws', id); } catch { /* ignore */ } await loadWorkspaceData(); }
export const memberName = (id) => state.members.find((m) => m.id === id)?.name || '';
export const project = (id) => state.projects.find((p) => p.id === id);
export const isGuest = () => state.ws?.role === 'guest';
