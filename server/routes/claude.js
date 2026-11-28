import { Router } from 'express';
import { get, all } from '../libs/db.js';
import { config } from '../libs/config.js';
import { publish } from '../libs/events.js';
import { requireAuth } from '../middleware/auth.js';
import { requireWorkspace } from '../functions/access.js';
import { tools, callTool } from '../../mcp/tools.js';

const r = Router();
r.use(requireAuth);

/** Claude (via MCP or the in-app panel) asks the user's open app windows to navigate/toast. */
r.post('/ui/navigate', (req, res) => {
  const url = String(req.body?.url || '');
  if (!/^\/#\/[\w\-/.?=&]*$/.test(url)) return res.status(400).json({ error: 'url must be an in-app route like /#/issue/<id>' });
  publish({ type: 'ui.navigate', userId: req.user.id, data: { url, message: req.body?.message ? String(req.body.message).slice(0, 200) : undefined } });
  res.json({ ok: true });
});
r.post('/ui/toast', (req, res) => {
  publish({ type: 'ui.toast', userId: req.user.id, data: { message: String(req.body?.message || '').slice(0, 300), level: req.body?.level || 'info' } });
  res.json({ ok: true });
});

r.get('/claude/status', (_req, res) => res.json({ enabled: !!config.anthropicKey, model: config.anthropicModel, tools: tools.length }));

/**
 * In-app Claude panel: a small tool-use loop against the Anthropic Messages API.
 * Tools run as the signed-in user by calling Friday's own REST API with the caller's credentials.
 */
r.post('/workspaces/:wid/claude', requireWorkspace('member'), async (req, res) => {
  if (!config.anthropicKey) return res.status(503).json({ error: 'Claude is not configured. Set ANTHROPIC_API_KEY on the server.' });
  const history = Array.isArray(req.body?.messages) ? req.body.messages.filter((m) => ['user', 'assistant'].includes(m.role) && typeof m.content === 'string').slice(-30) : [];
  if (!history.length || history.at(-1).role !== 'user') return res.status(400).json({ error: 'messages must end with a user message' });

  const base = `http://127.0.0.1:${config.port}`;
  const api = async (method, path, body) => {
    const r2 = await fetch(`${process.env.FRIDAY_INTERNAL_URL || base}${path}`, {
      method, headers: { 'Content-Type': 'application/json', ...(req.headers.cookie ? { cookie: req.headers.cookie } : {}), ...(req.headers.authorization ? { authorization: req.headers.authorization } : {}) },
      body: body === undefined || method === 'GET' ? undefined : JSON.stringify(body),
    });
    const text = await r2.text(); let data; try { data = JSON.parse(text); } catch { data = text; }
    if (!r2.ok) throw new Error(`${r2.status} ${data?.error || ''}`);
    return data;
  };
  const ws = get('SELECT * FROM workspaces WHERE id=?', req.workspaceId);
  const members = all('SELECT u.id,u.name FROM members m JOIN users u ON u.id=m.user_id WHERE m.workspace_id=?', req.workspaceId);
  const projects = all('SELECT id,name,key FROM projects WHERE workspace_id=? AND archived=0', req.workspaceId);
  const system = `You are Claude inside Friday, a work OS for game studios and web teams. You act on the user's behalf using tools. Be concise.\nWorkspace: ${ws.name} (id ${ws.id}). Current user: ${req.user.name} (id ${req.user.id}).\nMembers: ${members.map((m) => `${m.name}=${m.id}`).join(', ')}\nProjects: ${projects.map((p) => `${p.key}:${p.name}=${p.id}`).join(', ')}\nAfter creating something notable, call friday_open_in_app so the user sees it.`;
  const anthropicTools = tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.inputSchema }));
  const messages = history.map((m) => ({ role: m.role, content: m.content }));
  const toolCalls = [];
  try {
    for (let step = 0; step < 8; step++) {
      const resp = await fetch(`${config.anthropicBaseUrl}/v1/messages`, {
        method: 'POST',
        headers: { 'x-api-key': config.anthropicKey, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
        body: JSON.stringify({ model: config.anthropicModel, max_tokens: 2048, system, tools: anthropicTools, messages }),
      });
      if (!resp.ok) return res.status(502).json({ error: `Claude API error ${resp.status}`, detail: (await resp.text()).slice(0, 300) });
      const out = await resp.json();
      messages.push({ role: 'assistant', content: out.content });
      const uses = out.content.filter((c) => c.type === 'tool_use');
      if (out.stop_reason !== 'tool_use' || !uses.length) {
        return res.json({ reply: out.content.filter((c) => c.type === 'text').map((c) => c.text).join('\n'), toolCalls });
      }
      const results = [];
      for (const u of uses) {
        const rr = await callTool(u.name, u.input, api);
        toolCalls.push({ name: u.name, input: u.input, isError: rr.isError });
        results.push({ type: 'tool_result', tool_use_id: u.id, content: rr.text, is_error: rr.isError });
      }
      messages.push({ role: 'user', content: results });
    }
    res.json({ reply: 'I hit the step limit; ask me to continue.', toolCalls });
  } catch (e) {
    res.status(502).json({ error: `Claude request failed: ${e.message}` });
  }
});

export default r;
