import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { parseTasks, parseNotes, slackText, dateOf } from '../server/libs/importers.js';

let ctx, helper, config, a, project, fake;
const posts = [];

before(async () => {
  fake = http.createServer((req, res) => {
    let d = ''; req.on('data', (c) => (d += c));
    req.on('end', () => { posts.push({ url: req.url, body: JSON.parse(d) }); res.statusCode = 204; res.end(); });
  });
  await new Promise((r) => fake.listen(0, r));
  helper = await import('./helper.js');
  ctx = await helper.boot();
  ({ config } = await import('../server/libs/config.js'));
  config.discordApiBase = `http://127.0.0.1:${fake.address().port}`;
  a = await helper.newUser(ctx, 'Importer');
  project = (await a.c.post(`/api/workspaces/${a.workspace.id}/projects`, { name: 'Imported' })).data.project;
});
after(async () => { config.discordApiBase = ''; await ctx.close(); fake.close(); });

const clickup = 'Task ID,Task Name,Task Content,Status,Priority,Assignees,Due Date,Tags\nc1,"Fix, the jump",Too floaty,in progress,1,[Importer],1767268800000,"[physics,feel]"\nc2,Ship demo,,complete,3,[Nobody Here],,\n';
const trello = JSON.stringify({
  lists: [{ id: 'l1', name: 'Doing' }], members: [],
  cards: [{ id: 'k1', name: 'Boss fight', desc: 'phase 2', idList: 'l1', labels: [{ name: 'art' }] }, { id: 'k2', name: 'gone', closed: true, idList: 'l1' }],
  checklists: [{ idCard: 'k1', checkItems: [{ name: 'model', state: 'complete' }, { name: 'rig', state: 'incomplete' }] }],
  actions: [{ type: 'commentCard', data: { card: { id: 'k1' }, text: 'looks good' }, memberCreator: { fullName: 'Sam' } }],
});

test('parsers read ClickUp, Jira, Trello, Miro and Slack text', () => {
  const [one] = parseTasks(clickup).tasks;
  assert.deepEqual([one.title, one.priority, one.assignee, one.labels], ['Fix, the jump', 'urgent', 'Importer', ['physics', 'feel']]);
  const jira = parseTasks('Summary,Issue key,Status,Labels,Labels\nCrash,GAME-1,To Do,ui,audio\n').tasks[0];
  assert.deepEqual([jira.ref, jira.labels], ['GAME-1', ['ui', 'audio']]);
  assert.equal(dateOf('January 5th, 2026'), '2026-01-05');
  assert.equal(parseTasks(trello).tasks.length, 1);
  assert.deepEqual(parseNotes('First idea\n\nSecond <br> line'), ['First idea', 'Second \n line']);
  assert.equal(slackText('<@U1> see <https://x.test|this> &amp; <!here>', { U1: 'Ana' }), '@Ana see [this](https://x.test) & @here');
  assert.throws(() => parseTasks('just,columns\n1,2\n'), /title column/);
});

test('import previews, creates tasks with subtasks, and skips repeats', async () => {
  const content = clickup.replace('[Importer]', `[${a.user.name}]`);
  const preview = (await a.c.post(`/api/projects/${project.id}/import/preview`, { content })).data;
  assert.deepEqual([preview.new, preview.unknownPeople], [2, ['Nobody Here']]);
  const done = await a.c.post(`/api/projects/${project.id}/import/tasks`, { content });
  assert.equal(done.data.created, 2, JSON.stringify(done.data));
  assert.equal((await a.c.post(`/api/projects/${project.id}/import/tasks`, { content })).data.skipped, 2);
  const t = (await a.c.post(`/api/projects/${project.id}/import/tasks`, { content: trello })).data;
  assert.deepEqual([t.created, t.subtasks], [1, 2]);
  const issues = (await a.c.get(`/api/projects/${project.id}/issues?q=Fix`)).data.issues;
  assert.equal(issues[0].assignee_id, a.user.id);
});

test('Miro notes become a board; Slack history becomes a channel once', async () => {
  const notes = (await a.c.post(`/api/workspaces/${a.workspace.id}/import/notes`, { name: 'Retro', content: 'one\ntwo' })).data;
  assert.equal(notes.notes, 2);
  assert.equal((await a.c.get(`/api/boards/${notes.boardId}`)).data.items.length, 2);
  const body = { channel: 'General', users: [{ id: 'U1', real_name: 'Ana' }], messages: [{ type: 'message', ts: '1700000000.0001', user: 'U1', text: 'hello' }] };
  assert.equal((await a.c.post(`/api/workspaces/${a.workspace.id}/import/slack`, body)).data.created, 1);
  assert.equal((await a.c.post(`/api/workspaces/${a.workspace.id}/import/slack`, body)).data.created, 0);
});

test('Discord: only real webhooks, only linked members are pinged, never @everyone', async () => {
  const base = `/api/workspaces/${a.workspace.id}/discord`;
  assert.equal((await a.c.put(base, { webhook: 'http://169.254.169.254/latest' })).status, 400);
  assert.equal((await a.c.post(`${base}/send`, { message: 'x' })).status, 409);
  assert.equal((await a.c.put(base, { webhook: 'https://discord.com/api/webhooks/123/abc-DEF' })).status, 200);
  assert.equal((await a.c.put('/api/discord/me', { discordId: 'abc' })).status, 400);
  await a.c.put('/api/discord/me', { discordId: '123456789012345678' });
  const info = (await a.c.get(base)).data;
  assert.deepEqual([info.connected, info.linked.length, JSON.stringify(info).includes('abc-DEF')], [true, 1, false]);
  const sent = await a.c.post(`${base}/send`, { message: '@everyone look', userIds: [a.user.id] });
  assert.equal(sent.data.mentioned, 1, JSON.stringify(sent.data));
  assert.equal(posts.at(-1).url, '/api/webhooks/123/abc-DEF');
  assert.deepEqual(posts.at(-1).body.allowed_mentions, { users: ['123456789012345678'] });
  assert.match(posts.at(-1).body.content, /^<@123456789012345678> /);
});
