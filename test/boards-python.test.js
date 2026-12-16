// The Python board tool, driven over the MCP stdio protocol against a real server. Skipped without Python.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import { boot, newUser } from './helper.js';

const script = fileURLToPath(new URL('../plugins/python/friday_boards.py', import.meta.url));
const python = ['python', 'python3'].find((p) => spawnSync(p, ['--version']).status === 0);
let ctx;
before(async () => { ctx = await boot(); });
after(async () => { await ctx.close(); });

test('python MCP: create a board, notes, image, connectors and export', { skip: !python }, async () => {
  const u = await newUser(ctx);
  const { token } = (await u.c.post('/api/auth/tokens', { name: 'py' })).data;
  const child = spawn(python, [script, '--mcp'], { env: { ...process.env, FRIDAY_URL: ctx.base, FRIDAY_TOKEN: token } });
  const lines = readline.createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  let id = 0;
  const rpc = async (method, params) => {
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }) + '\n');
    return JSON.parse((await lines.next()).value).result;
  };
  const tool = async (name, args) => {
    const r = await rpc('tools/call', { name: `boards_${name}`, arguments: args });
    return { error: !!r.isError, out: r.isError ? r.content[0].text : JSON.parse(r.content[0].text) };
  };
  try {
    assert.equal((await rpc('initialize', {})).serverInfo.name, 'friday-boards');
    assert.ok((await rpc('tools/list', {})).tools.some((t) => t.name === 'boards_build_board'));
    const made = (await tool('create_board', { workspaceId: u.workspace.id, name: 'Py', kind: 'mindmap', template: 'brainstorm' })).out;
    const boardId = made.board.id;
    const built = await tool('build_board', { boardId, nodes: [{ key: 'a', text: 'Note A' }, { key: 'b', kind: 'shape', text: 'B' }], edges: [{ from: 'a', to: 'b' }] });
    assert.equal(built.error, false, built.out);
    const png = path.join(os.tmpdir(), `friday-test-${process.pid}.png`);
    fs.writeFileSync(png, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhWpiZwAAAABJRU5ErkJggg==', 'base64'));
    const img = await tool('add_image', { boardId, path: png, caption: 'ref' });
    fs.rmSync(png);
    assert.equal(img.error, false, img.out);
    assert.equal((await tool('add_image', { boardId, path: script })).error, true, 'non-images are refused');
    const svg = await u.c.get(`/api/boards/${boardId}/export.svg`);
    assert.match(svg.data, /data:image\/png;base64,/);
    assert.match(svg.data, /Note A/);
  } finally { child.kill(); }
});
