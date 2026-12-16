#!/usr/bin/env node
// Friday MCP server (stdio). Lets Claude Desktop / Claude Code operate Friday.
//   FRIDAY_URL   (default http://localhost:3023)
//   FRIDAY_TOKEN personal access token from Friday > Settings > API tokens
// Newline-delimited JSON-RPC 2.0 (MCP stdio transport). No dependencies on purpose.
import readline from 'node:readline';
import { toolList, callTool } from './tools.js';

const BASE = (process.env.FRIDAY_URL || 'http://localhost:3023').replace(/\/$/, '');
const TOKEN = process.env.FRIDAY_TOKEN || '';
const PROTOCOL = '2025-06-18';

export async function api(method, path, body) {
  const res = await fetch(BASE + path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(TOKEN ? { Authorization: `Bearer ${TOKEN}` } : {}) },
    body: body === undefined || method === 'GET' ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let data; try { data = JSON.parse(text); } catch { data = text; }
  if (!res.ok) throw new Error(`${res.status} ${data?.error || text.slice(0, 200)}`);
  return data;
}

export async function handle(msg, apiFn = api) {
  const { id, method, params } = msg;
  const ok = (result) => ({ jsonrpc: '2.0', id, result });
  const err = (code, message) => ({ jsonrpc: '2.0', id, error: { code, message } });
  switch (method) {
    case 'initialize':
      return ok({ protocolVersion: params?.protocolVersion || PROTOCOL, capabilities: { tools: {} }, serverInfo: { name: 'friday', version: '0.1.0' }, instructions: 'Friday is a studio task/board/chat tool. Call friday_whoami first to get workspace ids. Prefer friday_open_in_app after creating things.' });
    case 'ping': return ok({});
    case 'tools/list': return ok({ tools: toolList() });
    case 'tools/call': {
      if (!TOKEN && apiFn === api) return ok({ content: [{ type: 'text', text: 'FRIDAY_TOKEN is not set. Create a token in Friday (Settings > API tokens) and add it to the MCP server env.' }], isError: true });
      const r = await callTool(params?.name, params?.arguments, apiFn);
      return ok({ content: [{ type: 'text', text: r.text }], isError: r.isError });
    }
    case 'resources/list': return ok({ resources: [] });
    case 'prompts/list': return ok({ prompts: [] });
    default:
      if (!method?.startsWith('notifications/')) return err(-32601, `Method not found: ${method}`);
      return null;
  }
}

if (import.meta.url === `file://${process.argv[1].replace(/\\/g, '/')}` || process.argv[1]?.endsWith('mcp/index.js') || process.argv[1]?.endsWith('mcp\\index.js')) {
  const rl = readline.createInterface({ input: process.stdin });
  rl.on('line', async (line) => {
    if (!line.trim()) return;
    let msg; try { msg = JSON.parse(line); } catch { return; }
    try {
      const out = await handle(msg);
      if (out && msg.id !== undefined) process.stdout.write(JSON.stringify(out) + '\n');
    } catch (e) {
      if (msg.id !== undefined) process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id, error: { code: -32603, message: e.message } }) + '\n');
    }
  });
}
