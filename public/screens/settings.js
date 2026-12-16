import { h, mount, field, select, toast, modal, avatar, ago } from '../js/ui.js';
import { api } from '../js/api.js';
import { state, loadSession } from '../js/state.js';
import { sendersPanel } from './senders.js';
import { importPanel } from './import.js';
import { discordPanel } from './discord.js';
import { ACCENTS, THEMES, MODES, getTheme, applyTheme } from '../js/theme.js';

const TABS = [['profile', 'Profile'], ['appearance', 'Appearance'], ['security', 'Security & 2FA'], ['notifications', 'Notifications'], ['integrations', 'Claude & API'], ['senders', 'Email & SMS'], ['discord', 'Discord'], ['import', 'Import'], ['team', 'Team'], ['webhooks', 'Webhooks'], ['audit', 'Audit log']];
const NOTIFY_LABELS = { assigned: 'Assigned to me', mentioned: 'Mentioned', comment: 'Comments on my items', status_changed: 'Status changes', due_soon: 'Due soon', dm: 'Direct messages', build_failed: 'Build failed', invite: 'Workspace invites' };

export async function render(root, { params }) {
  const tab = params[0] || 'profile';
  const body = h('div', { style: { maxWidth: '760px' } });
  mount(root, h('h1', null, 'Settings'), h('div', { class: 'tabs' }, TABS.map(([id, l]) => h('a', { class: 'tab' + (id === tab ? ' active' : ''), href: `#/settings/${id}` }, l))), body);
  const fn = PANELS[tab] || PANELS.profile;
  mount(body, await fn());
}

const saveTheme = async (patch) => { const t = applyTheme(patch); try { await api.patch('/api/auth/me', { prefs: { theme: t } }); } catch { /* local only */ } return t; };

const PANELS = {
  senders: sendersPanel,
  import: importPanel,
  discord: discordPanel,
  async profile() {
    const name = h('input', { value: state.user.name }), phone = h('input', { value: state.user.phone || '', placeholder: '+15551234567' });
    return h('div', { class: 'col' }, h('div', { class: 'row' }, avatar(state.user.name), h('b', null, state.user.email), state.user.emailVerified ? h('span', { class: 'pill ok' }, 'verified') : h('button', { class: 'btn sm', onclick: async () => { await api.post('/api/auth/resend-verification', {}); toast('Verification link requested (one per minute). Check your inbox.'); } }, 'Verify email')),
      field('Display name', name), field('Mobile number (for text alerts & SMS 2FA)', phone),
      h('div', null, h('button', { class: 'btn primary', onclick: async () => { try { await api.patch('/api/auth/me', { name: name.value, phone: phone.value }); await loadSession(); toast('Saved'); } catch (e) { toast(e.message, 'error'); } } }, 'Save')),
      h('h3', null, 'Change password'), (() => { const cur = h('input', { type: 'password', placeholder: 'current' }), nw = h('input', { type: 'password', placeholder: 'new (min 8)' }); return h('div', { class: 'col' }, cur, nw, h('div', null, h('button', { class: 'btn', onclick: async () => { try { await api.post('/api/auth/password', { current: cur.value, password: nw.value }); toast('Password changed'); cur.value = nw.value = ''; } catch (e) { toast(e.message, 'error'); } } }, 'Change password'))); })(),
      h('div', null, h('button', { class: 'btn danger', onclick: async () => { await api.post('/api/auth/logout'); location.hash = '#/login'; location.reload(); } }, 'Sign out')));
  },

  async appearance() {
    let t = getTheme();
    const wrap = h('div', { class: 'col' });
    const paint = () => mount(wrap,
      h('h3', null, 'Mode'), h('div', { class: 'row' }, MODES.map(([id, l]) => h('button', { class: 'btn' + (t.mode === id ? ' primary' : ''), onclick: async () => { t = await saveTheme({ mode: id }); paint(); } }, l))),
      h('p', { class: 'small muted' }, 'Mode applies to the Default theme. Named themes below have their own fixed light/dark look.'),
      h('h3', null, 'Accent color'), h('div', { class: 'row wrap' }, Object.entries(ACCENTS).map(([id, c]) => h('span', { class: 'swatch' + (t.accent === id && !t.custom ? ' on' : ''), title: id, style: { background: c }, onclick: async () => { t = await saveTheme({ accent: id, custom: null }); paint(); } })),
        h('label', { class: 'row', style: { marginLeft: '8px' } }, 'Custom', h('input', { type: 'color', value: t.custom || ACCENTS[t.accent] || '#8b5cf6', onchange: async (e) => { t = await saveTheme({ custom: e.target.value }); paint(); } }))),
      h('h3', null, 'Theme'), h('div', { class: 'grid3' }, THEMES.map(([id, label, note]) => h('div', { class: 'themecard' + (t.name === id ? ' on' : ''), onclick: async () => { t = await saveTheme({ name: id }); paint(); } }, h('b', null, label), h('div', { class: 'small muted' }, note)))),
      h('p', { class: 'small muted' }, 'Your choice is saved to your account and follows you across devices.'));
    paint(); return wrap;
  },

  async security() {
    const me = state.user; const wrap = h('div', { class: 'col' });
    const paint = () => {
      const u = state.user;
      mount(wrap, h('h3', null, 'Authenticator app (TOTP)'), u.totpEnabled ? h('div', { class: 'row' }, h('span', { class: 'pill ok' }, 'enabled'), h('button', { class: 'btn danger sm', onclick: async () => { const p = prompt('Confirm your password to disable 2FA'); if (!p) return; try { await api.post('/api/auth/2fa/disable', { password: p }); await loadSession(); paint(); } catch (e) { toast(e.message, 'error'); } } }, 'Disable'))
        : h('button', { class: 'btn primary', onclick: setup }, 'Set up 2FA'),
        h('h3', null, 'Text message 2FA'), h('h3', null, 'Signed-in devices'), h('div', null, h('button', { class: 'btn', onclick: async () => { if (!confirm('Sign out on every device, including this one?')) return; await api.post('/api/auth/logout-all'); location.hash = '#/login'; location.reload(); } }, 'Sign out everywhere')),
        h('h3', null, 'Phone'), u.phone ? h('div', { class: 'row' }, h('span', null, u.phone), u.phoneVerified ? h('span', { class: 'pill ok' }, 'verified') : h('button', { class: 'btn sm', onclick: verifyPhone }, 'Send code'),
          u.phoneVerified ? h('label', { class: 'row' }, h('input', { type: 'checkbox', checked: u.sms2fa, onchange: async (e) => { try { await api.post('/api/auth/sms-2fa', { enabled: e.target.checked }); await loadSession(); } catch (er) { toast(er.message, 'error'); e.target.checked = false; } } }), 'Use SMS as a 2FA method') : null) : h('p', { class: 'muted' }, 'Add a mobile number in Profile first.'));
    };
    function setup() {
      api.post('/api/auth/2fa/setup').then((s) => modal((box, close) => {
        const code = h('input', { placeholder: '6-digit code', inputmode: 'numeric' });
        mount(box, h('h2', null, 'Set up authenticator'), h('p', null, 'Add this key to Google Authenticator, 1Password, Authy…'), h('div', { class: 'card mono', style: { wordBreak: 'break-all' } }, s.secret), h('div', { class: 'small muted' }, 'Or open: ', h('a', { href: s.uri }, 'otpauth link')), field('Enter the code it shows', code), h('div', { class: 'row', style: { marginTop: '8px' } }, h('div', { class: 'spacer' }), h('button', { class: 'btn primary', onclick: async () => { try { const r = await api.post('/api/auth/2fa/enable', { code: code.value }); await loadSession(); mount(box, h('h2', null, 'Save your recovery codes'), h('p', { class: 'muted' }, 'Each code works once if you lose your device.'), h('pre', { class: 'card mono' }, r.recoveryCodes.join('\n')), h('button', { class: 'btn primary', onclick: () => { close(); paint(); } }, 'Done')); } catch (e) { toast(e.message, 'error'); } } }, 'Enable')));
      })).catch((e) => toast(e.message, 'error'));
    }
    function verifyPhone() {
      api.post('/api/auth/phone/send').then(() => modal((box, close) => { const c = h('input', { placeholder: '6-digit code' }); mount(box, h('h2', null, 'Verify phone'), field('Code from the text message', c), h('div', { class: 'row', style: { marginTop: '8px' } }, h('div', { class: 'spacer' }), h('button', { class: 'btn primary', onclick: async () => { try { await api.post('/api/auth/phone/verify', { code: c.value }); await loadSession(); close(); paint(); } catch (e) { toast(e.message, 'error'); } } }, 'Verify'))); })).catch((e) => toast(e.message, 'error'));
    }
    void me; paint(); return wrap;
  },

  async notifications() {
    const prefs = (await api.get('/api/auth/me')).notificationPrefs;
    const rows = Object.entries(NOTIFY_LABELS).map(([k, l]) => h('tr', null, h('td', null, l), ['inapp', 'email', 'sms', 'discord'].map((ch) => h('td', null, h('input', { type: 'checkbox', checked: !!prefs[k][ch], onchange: async (e) => { try { await api.patch('/api/auth/me', { notifications: { [k]: { [ch]: e.target.checked } } }); } catch (er) { toast(er.message, 'error'); } } })))));
    const digest = select([['off', 'No email digest'], ['daily', 'Daily digest'], ['weekly', 'Weekly digest (Mondays)']], state.user.prefs?.digest || 'off', { style: { maxWidth: '260px' }, onchange: async (e) => { await api.patch('/api/auth/me', { prefs: { digest: e.target.value } }); toast('Saved'); } });
    return h('div', { class: 'col' }, field('Email digest of your open tasks', digest), h('p', { class: 'muted' }, 'Choose how you hear about things. Email goes to your account address; text messages need a verified phone number, and Discord needs your ID (Discord tab).'), h('div', { class: 'card', style: { padding: 0 } }, h('table', null, h('thead', null, h('tr', null, h('th', null, 'Event'), h('th', null, 'In-app'), h('th', null, 'Email'), h('th', null, 'Text'), h('th', null, 'Discord'))), h('tbody', null, rows))));
  },

  async integrations() {
    const tk = await api.get('/api/auth/tokens');
    const origin = location.origin; const wrap = h('div', { class: 'col' });
    const paint = async () => {
      const [{ tokens }, st] = await Promise.all([api.get('/api/auth/tokens'), api.get('/api/claude/status')]); const name = h('input', { placeholder: 'Token name (e.g. Claude Desktop, Unity)' });
      const keyInput = h('input', { type: 'password', autocomplete: 'off', placeholder: 'sk-ant-…' });
      mount(wrap, h('div', { class: 'card col' }, h('b', null, 'In-app Claude (✨ button): ', st.enabled ? h('span', { class: 'ok' }, `on, using your key ${st.hint}`) : h('span', { class: 'muted' }, 'off')),
          h('p', { class: 'small muted' }, 'Uses your own Anthropic API key from console.anthropic.com, billed to your account. It is stored encrypted and never shown again. A Claude Pro or Max login cannot be used here; to use that, connect your own Claude below, which needs no key.'),
          h('div', { class: 'row' }, keyInput, h('button', { class: 'btn primary', onclick: async () => { try { await api.post('/api/claude/key', { key: keyInput.value }); toast('Key saved'); await paint(); } catch (e) { toast(e.message, 'error'); } } }, 'Save key'),
            st.enabled ? h('button', { class: 'btn danger', onclick: async () => { await api.del('/api/claude/key'); toast('Key removed'); await paint(); } }, 'Remove') : null)),
        h('h3', null, 'Personal access tokens'), h('p', { class: 'muted small' }, 'Used by the Claude Desktop MCP server and the Unity / Unreal / Blender / web plugins.'),
        h('div', { class: 'row' }, name, h('button', { class: 'btn primary', onclick: async () => { const r = await api.post('/api/auth/tokens', { name: name.value || 'token' }); modal((box, close) => mount(box, h('h2', null, 'Copy your token'), h('p', { class: 'muted' }, 'It will not be shown again.'), h('pre', { class: 'card mono', style: { wordBreak: 'break-all', whiteSpace: 'pre-wrap' } }, r.token), h('button', { class: 'btn primary', onclick: () => { close(); paint(); } }, 'Done'))); } }, 'Create token')),
        h('div', { class: 'card', style: { padding: 0 } }, h('table', null, h('tbody', null, tokens.map((t) => h('tr', null, h('td', null, t.name), h('td', { class: 'muted small' }, `created ${ago(t.created_at)}`), h('td', { class: 'muted small' }, t.last_used ? `used ${ago(t.last_used)}` : 'never used'), h('td', null, h('button', { class: 'btn sm danger', onclick: async () => { await api.del(`/api/auth/tokens/${t.id}`); paint(); } }, 'Revoke'))))))),
        h('h3', null, 'GitHub & data'), h('div', { class: 'row wrap' }, h('button', { class: 'btn', onclick: async () => { try { const r = await api.post(`/api/workspaces/${state.ws.id}/integrations/github`); modal((box, close) => mount(box, h('h2', null, 'GitHub webhook'), h('p', { class: 'muted' }, 'In your repo: Settings → Webhooks → Add. Content type JSON, events: Pushes + Pull requests.'), h('pre', { class: 'card mono small', style: { whiteSpace: 'pre-wrap', wordBreak: 'break-all' } }, `Payload URL: ${location.origin}${r.payloadUrl}
Secret: ${r.secret}`), h('p', { class: 'small muted' }, 'Commits/PRs mentioning GAME-12 comment on the task; a merged PR saying “fixes GAME-12” moves it to done.'), h('button', { class: 'btn primary', onclick: close }, 'Done'))); } catch (e) { toast(e.message, 'error'); } } }, '🔗 Set up GitHub'), h('a', { class: 'btn', href: `/api/workspaces/${state.ws.id}/export`, download: 'friday-export.json' }, '⬇ Export workspace (JSON)')),
        h('h3', null, 'Give Claude the link'), h('p', { class: 'small muted' }, 'Create a token above, set it as FRIDAY_TOKEN on your computer, then tell Claude Code: '),
        h('div', { class: 'row' }, h('code', { class: 'card mono small grow' }, `Read ${origin}/claude.md and use it to work with my Friyay boards`), h('button', { class: 'btn sm', onclick: () => navigator.clipboard.writeText(`Read ${origin}/claude.md and use it to work with my Friyay boards`).then(() => toast('Copied')) }, 'Copy')),
        h('h3', null, 'Connect Claude Desktop / Claude Code'), h('p', { class: 'small muted' }, 'Add this to claude_desktop_config.json (Settings → Developer → Edit config), replacing the path and token:'),
        h('pre', { class: 'card mono small', style: { overflow: 'auto' } }, JSON.stringify({ mcpServers: { friday: { command: 'node', args: ['C:\\path\\to\\Node.Friyay\\mcp\\index.js'], env: { FRIDAY_URL: origin, FRIDAY_TOKEN: 'fri_…' } } } }, null, 2)),
        h('p', { class: 'small muted' }, 'Claude Code: ', h('span', { class: 'mono' }, `claude mcp add friday -e FRIDAY_URL=${origin} -e FRIDAY_TOKEN=fri_… -- node /path/to/Node.Friyay/mcp/index.js`)),
        h('p', { class: 'small' }, 'Once connected, anything you ask Claude in Desktop (“create a flowchart for the boss fight and make tasks from it”) happens inside this app, live.'));
    };
    void tk; await paint(); return wrap;
  },

  async team() {
    const wid = state.ws.id; const wrap = h('div', { class: 'col' });
    const paint = async () => {
      const { members } = await api.get(`/api/workspaces/${wid}/members`); const isAdmin = ['owner', 'admin'].includes(state.ws.role);
      const email = h('input', { type: 'email', placeholder: 'teammate@email.com' }), role = select(['member', 'admin', 'guest'], 'member');
      const sharing = state.ws.role === 'owner' ? (await api.get(`/api/workspaces/${wid}`)).workspace.settings.external_sharing === true : null;
      const sharingCard = sharing === null ? null : h('div', { class: 'card col' }, h('b', null, 'External sharing'), h('label', { class: 'row' }, h('input', { type: 'checkbox', checked: sharing, onchange: async (e) => {
        const on = e.target.checked;
        if (!on && !confirm('Turn off external sharing? Every existing public board link will be deleted.')) { e.target.checked = true; return; }
        try { const r = await api.put(`/api/workspaces/${wid}/external-sharing`, { enabled: on }); toast(on ? 'External sharing is on' : `External sharing is off. ${r.revoked} link(s) deleted.`); } catch (er) { toast(er.message, 'error'); e.target.checked = !on; }
      } }), 'Allow boards to be shared by link with people outside this workspace'));
      let invites = []; if (isAdmin) invites = (await api.get(`/api/workspaces/${wid}/invites`)).invites;
      mount(wrap, h('h3', null, `${state.ws.name} members`), h('div', { class: 'card', style: { padding: 0 } }, h('table', null, h('tbody', null, members.map((m) => h('tr', null, h('td', null, avatar(m.name)), h('td', null, m.name, h('div', { class: 'small muted' }, m.email)), h('td', null, m.role === 'owner' || !isAdmin ? h('span', { class: 'pill' }, m.role) : select(['member', 'admin', 'guest'], m.role, { onchange: async (e) => { try { await api.patch(`/api/workspaces/${wid}/members/${m.id}`, { role: e.target.value }); toast('Role updated'); } catch (er) { toast(er.message, 'error'); paint(); } } })), h('td', null, isAdmin && m.role !== 'owner' ? h('button', { class: 'btn sm danger', onclick: async () => { if (confirm(`Remove ${m.name}?`)) { await api.del(`/api/workspaces/${wid}/members/${m.id}`); paint(); } } }, 'Remove') : null)))))),
        isAdmin ? h('div', { class: 'col' }, h('h3', null, 'Invite by email'), h('div', { class: 'row' }, email, role, h('button', { class: 'btn primary', onclick: async () => { try { const r = await api.post(`/api/workspaces/${wid}/invites`, { email: email.value, role: role.value, returnLink: true }); toast('Invitation emailed'); if (r.invite.link) modal((box, close) => mount(box, h('h2', null, 'Invitation link'), h('p', { class: 'muted' }, 'Also emailed. Share it directly if mail is not configured:'), h('pre', { class: 'card mono small', style: { whiteSpace: 'pre-wrap', wordBreak: 'break-all' } }, r.invite.link), h('button', { class: 'btn primary', onclick: close }, 'Done'))); paint(); } catch (e) { toast(e.message, 'error'); } } }, 'Send invite')),
          invites.filter((i) => !i.accepted).length ? h('div', { class: 'small muted' }, 'Pending: ', invites.filter((i) => !i.accepted).map((i) => `${i.email} (${i.role})`).join(', ')) : null) : null,
        sharingCard,
        h('h3', null, 'Workspaces'), h('div', { class: 'row' }, h('button', { class: 'btn', onclick: async () => { const n = prompt('New workspace name'); if (n) { await api.post('/api/workspaces', { name: n }); await loadSession(); toast('Created. Switch from the sidebar.'); location.reload(); } } }, '＋ New workspace')));
    };
    await paint(); return wrap;
  },

  async webhooks() {
    const wid = state.ws.id; const wrap = h('div', { class: 'col' });
    const paint = async () => {
      let hooks = []; try { hooks = (await api.get(`/api/workspaces/${wid}/webhooks`)).webhooks; } catch { return mount(wrap, h('p', { class: 'muted' }, 'Admins only.')); }
      const url = h('input', { placeholder: 'https://example.com/hook' }), ev = h('input', { value: '*', placeholder: 'issue.*, build.created' });
      mount(wrap, h('p', { class: 'muted' }, 'POSTs signed JSON (X-Friday-Signature: sha256=HMAC) for events such as issue.created, issue.updated, build.created, message.created. Good for Discord/Slack relays and CI.'),
        h('div', { class: 'row' }, url, ev, h('button', { class: 'btn primary', onclick: async () => { try { const r = await api.post(`/api/workspaces/${wid}/webhooks`, { url: url.value, events: ev.value }); modal((box, close) => mount(box, h('h2', null, 'Signing secret'), h('pre', { class: 'card mono' }, r.secret), h('button', { class: 'btn primary', onclick: () => { close(); paint(); } }, 'Done'))); } catch (e) { toast(e.message, 'error'); } } }, 'Add')),
        hooks.map((x) => h('div', { class: 'card row' }, h('span', { class: 'grow mono small' }, x.url), h('span', { class: 'pill' }, x.events), h('button', { class: 'btn sm danger', onclick: async () => { await api.del(`/api/workspaces/${wid}/webhooks/${x.id}`); paint(); } }, 'Delete'))));
    };
    await paint(); return wrap;
  },

  async audit() {
    try { const { audit } = await api.get(`/api/workspaces/${state.ws.id}/audit`); return h('div', { class: 'card', style: { padding: 0 } }, h('table', null, h('thead', null, h('tr', null, ['When', 'Action', 'Detail'].map((x) => h('th', null, x)))), h('tbody', null, audit.map((a) => h('tr', null, h('td', { class: 'small muted' }, new Date(a.created_at).toLocaleString()), h('td', null, a.action), h('td', { class: 'mono small' }, a.detail)))))); } catch { return h('p', { class: 'muted' }, 'Admins only.'); }
  },
};
