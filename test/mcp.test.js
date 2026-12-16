import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { WebSocket } from 'ws';

let ctx, helper, a, project, fake, fakeCalls = [], fakeScript = [];

before(async () => {
  fake = http.createServer((req, res) => {
    let d = ''; req.on('data', (c) => (d += c));
    req.on('end', () => { fakeCalls.push({ ...JSON.parse(d), apiKey: req.headers['x-api-key'] }); const next = fakeScript.shift(); res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(next || { stop_reason: 'end_turn', content: [{ type: 'text', text: 'done' }] })); });
  });
  await new Promise((r) => fake.listen(0, r));
  process.env.ANTHROPIC_API_KEY = 'sk-ant-server-key-that-must-never-be-used';
  process.env.ANTHROPIC_BASE_URL = `http://127.0.0.1:${fake.address().port}`;
  helper = await import('./helper.js');
  ctx = await helper.boot();
  process.env.FRIDAY_INTERNAL_URL = ctx.base;
  a = await helper.newUser(ctx, 'Claude User');
  project = (await a.c.post(`/api/workspaces/${a.workspace.id}/projects`, { name: 'MCP Game' })).data.project;
});
after(async () => { await ctx.close(); fake.close(); });

/** Drive the real stdio server process like Claude Desktop would. */
function mcpSession(token) {
  const child = spawn(process.execPath, [path.resolve('mcp/index.js')], { env: { ...process.env, FRIDAY_URL: ctx.base, FRIDAY_TOKEN: token }, stdio: ['pipe', 'pipe', 'inherit'] });
  const pending = new Map(); let buf = '';
  child.stdout.on('data', (d) => {
    buf += d; let i;
    while ((i = buf.indexOf('\n')) >= 0) { const line = buf.slice(0, i); buf = buf.slice(i + 1); if (!line.trim()) continue; const m = JSON.parse(line); pending.get(m.id)?.(m); }
  });
  let id = 0;
  const rpc = (method, params) => new Promise((resolve) => { const n = ++id; pending.set(n, resolve); child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: n, method, params }) + '\n'); });
  const call = async (name, args) => { const r = await rpc('tools/call', { name, arguments: args }); const text = r.result.content[0].text; return { isError: r.result.isError, text, json: () => JSON.parse(text) }; };
  return { rpc, call, close: () => child.kill() };
}

test('MCP stdio: initialize, list tools, drive Friyay end to end', async () => {
  const tok = (await a.c.post('/api/auth/tokens', { name: 'claude-desktop' })).data.token;
  const m = mcpSession(tok);
  const init = await m.rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } });
  assert.equal(init.result.serverInfo.name, 'friday');
  const list = await m.rpc('tools/list');
  assert.ok(list.result.tools.length >= 25);
  assert.ok(list.result.tools.every((t) => t.name && t.description && t.inputSchema.type === 'object'));
  assert.equal((await m.rpc('bogus/method')).error.code, -32601);

  const me = (await m.call('friday_whoami', {})).json();
  assert.equal(me.user.id, a.user.id);
  const wid = me.workspaces[0].id;
  const created = (await m.call('friday_create_issue', { projectId: project.id, title: 'Made by Claude', priority: 'high', difficulty: 'M', labels: ['ai'] })).json();
  assert.equal(created.issue.priority, 'high');
  const byKey = (await m.call('friday_get_issue', { id: created.issue.key })).json();
  assert.equal(byKey.issue.id, created.issue.id);
  await m.call('friday_update_issue', { id: created.issue.id, fields: { status: 'qa' } });
  assert.equal((await a.c.get(`/api/issues/${created.issue.id}`)).data.issue.status, 'qa');
  assert.ok((await m.call('friday_search', { workspaceId: wid, q: 'Made by' })).json().results.length >= 1);

  const board = (await m.call('friday_create_board', { workspaceId: wid, name: 'Claude flow', kind: 'flowchart' })).json().board;
  const added = (await m.call('friday_add_board_items', { boardId: board.id, items: [
    { id: 'login-node', kind: 'shape', data: { x: 0, y: 0, text: 'Login' } }, { id: 'home-node', kind: 'shape', data: { x: 0, y: 0, text: 'Home' } },
    { kind: 'connector', data: { from: 'login-node', to: 'home-node', label: 'ok' } }] })).json();
  assert.equal(added.added, 3);
  await m.call('friday_layout_board', { boardId: board.id });
  const gb = (await m.call('friday_get_board', { id: board.id })).json();
  assert.equal(gb.items.find((i) => i.id === 'home-node').x > gb.items.find((i) => i.id === 'login-node').x, true);

  const doc = (await m.call('friday_create_doc', { workspaceId: wid, template: 'gdd', title: 'Claude GDD' })).json();
  assert.equal(doc.doc.title, 'Claude GDD');
  const chans = (await m.call('friday_list_channels', { workspaceId: wid })).json().channels;
  const posted = (await m.call('friday_post_message', { channelId: chans[0].id, body: `Created #${created.issue.key}` })).json();
  assert.equal(posted.message.refs[0].key, created.issue.key);

  const bad = await m.call('friday_get_issue', { id: 'nope' });
  assert.equal(bad.isError, true);
  assert.equal((await m.call('no_such_tool', {})).isError, true);
  m.close();
});

test('MCP without token explains how to authenticate; bad token errors', async () => {
  const m = mcpSession('');
  const r = await m.call('friday_whoami', {});
  assert.equal(r.isError, true); assert.ok(r.text.includes('FRIDAY_TOKEN'));
  m.close();
  const m2 = mcpSession('fri_wrong');
  const r2 = await m2.call('friday_whoami', {});
  assert.equal(r2.isError, true); assert.ok(r2.text.includes('401'));
  m2.close();
});

test('Claude Desktop action appears live in the open app (ui.navigate over websocket)', async () => {
  const msgs = [];
  const ws = new WebSocket(ctx.base.replace('http', 'ws') + '/ws', { headers: { cookie: a.c.cookie } });
  ws.on('message', (d) => msgs.push(JSON.parse(d)));
  await new Promise((r) => ws.on('open', r));
  const tok = (await a.c.post('/api/auth/tokens', { name: 'nav' })).data.token;
  const m = mcpSession(tok);
  const issue = (await m.call('friday_create_issue', { projectId: project.id, title: 'Show me' })).json().issue;
  await m.call('friday_open_in_app', { url: `/#/issue/${issue.id}`, message: 'Claude created this' });
  for (let i = 0; i < 50 && !msgs.find((x) => x.type === 'ui.navigate'); i++) await new Promise((r) => setTimeout(r, 40));
  const nav = msgs.find((x) => x.type === 'ui.navigate');
  assert.equal(nav.data.url, `/#/issue/${issue.id}`);
  assert.ok(msgs.find((x) => x.type === 'issue.created'), 'issue also streamed live');
  assert.equal((await a.c.post('/api/ui/navigate', { url: 'https://evil.com' })).status, 400);
  m.close(); ws.close();
});

test('in-app Claude panel runs a tool-use loop via the Anthropic API', async () => {
  fakeCalls = []; fakeScript = [
    { stop_reason: 'tool_use', content: [{ type: 'text', text: 'Creating it' }, { type: 'tool_use', id: 'tu1', name: 'friday_create_issue', input: { projectId: project.id, title: 'From panel' } }] },
    { stop_reason: 'end_turn', content: [{ type: 'text', text: 'Created the task.' }] },
  ];
  // No key of their own: refused, even though the server environment has one.
  const ask = () => a.c.post(`/api/workspaces/${a.workspace.id}/claude`, { messages: [{ role: 'user', content: 'make a task' }] });
  assert.equal((await ask()).status, 503);
  assert.equal((await a.c.post('/api/claude/key', { key: 'nope' })).status, 400);
  assert.equal((await a.c.post('/api/claude/key', { key: 'sk-ant-users-own-key-1234' })).status, 200);
  const status = (await a.c.get('/api/claude/status')).data;
  assert.deepEqual([status.enabled, status.hint, JSON.stringify(status).includes('users-own')], [true, '…1234', false]);
  const r = await ask();
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.reply, 'Created the task.');
  assert.ok(fakeCalls.every((c) => c.apiKey === 'sk-ant-users-own-key-1234'), 'only the user key is sent');
  assert.equal(r.data.toolCalls[0].name, 'friday_create_issue');
  const issues = await a.c.get(`/api/projects/${project.id}/issues?q=From panel`);
  assert.equal(issues.data.issues.length, 1);
  assert.equal(fakeCalls[0].tools.length >= 25, true);
  assert.ok(fakeCalls[0].system.includes(project.id));
  assert.equal(fakeCalls[1].messages.at(-1).content[0].type, 'tool_result');
  assert.equal((await a.c.post(`/api/workspaces/${a.workspace.id}/claude`, { messages: [] })).status, 400);
  const outsider = await helper.newUser(ctx);
  assert.equal((await outsider.c.post(`/api/workspaces/${a.workspace.id}/claude`, { messages: [{ role: 'user', content: 'hi' }] })).status, 404);
});
