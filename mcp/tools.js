// Tool catalogue shared by the stdio MCP server (Claude Desktop / Claude Code) and the in-app Claude panel.
// Each tool: { name, description, inputSchema, run(args, api) } where api(method, path, body) -> parsed JSON (throws on HTTP error).

const obj = (properties = {}, required = []) => ({ type: 'object', properties, required, additionalProperties: false });
const S = (description) => ({ type: 'string', description });
const N = (description) => ({ type: 'number', description });

const qs = (o) => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(o || {})) if (v !== undefined && v !== null && v !== '') p.set(k, String(v));
  const s = p.toString();
  return s ? `?${s}` : '';
};

export const tools = [
  {
    name: 'friday_whoami', description: 'Who am I in Friyay, and which workspaces do I belong to.',
    inputSchema: obj(), run: (_a, api) => api('GET', '/api/auth/me'),
  },
  {
    name: 'friday_list_projects', description: 'List projects (games/web) in a workspace, including each project\'s statuses.',
    inputSchema: obj({ workspaceId: S('Workspace id') }, ['workspaceId']),
    run: (a, api) => api('GET', `/api/workspaces/${a.workspaceId}/projects`),
  },
  {
    name: 'friday_create_project', description: 'Create a project. type: game | web | art (sets sensible status columns).',
    inputSchema: obj({ workspaceId: S('Workspace id'), name: S('Project name'), type: S('game | web | art'), description: S('Description') }, ['workspaceId', 'name']),
    run: ({ workspaceId, ...b }, api) => api('POST', `/api/workspaces/${workspaceId}/projects`, b),
  },
  {
    name: 'friday_list_members', description: 'List workspace members (use ids for assignment, @handles for mentions).',
    inputSchema: obj({ workspaceId: S('Workspace id') }, ['workspaceId']),
    run: (a, api) => api('GET', `/api/workspaces/${a.workspaceId}/members`),
  },
  {
    name: 'friday_list_issues', description: 'List/filter tasks in a project. Filters: status, assignee (user id or "none"), priority, label, cycle, q (text), kind (task|bug|...).',
    inputSchema: obj({ projectId: S('Project id'), status: S('Status id(s), comma separated'), assignee: S('User id or none'), priority: S('none|low|medium|high|urgent'), label: S('Label'), cycle: S('Cycle id or none'), q: S('Text search'), kind: S('Kind'), limit: N('Max rows') }, ['projectId']),
    run: ({ projectId, ...f }, api) => api('GET', `/api/projects/${projectId}/issues${qs(f)}`),
  },
  {
    name: 'friday_get_issue', description: 'Get a task with comments, subtasks, activity and attachments. Accepts an id or a key like GAME-12.',
    inputSchema: obj({ id: S('Issue id or key (e.g. DRAGO-12)') }, ['id']),
    run: async (a, api) => {
      if (/^[A-Z][A-Z0-9]*-\d+$/.test(a.id)) { const r = await api('GET', `/api/issues/by-key/${a.id}`); return api('GET', `/api/issues/${r.issue.id}`); }
      return api('GET', `/api/issues/${a.id}`);
    },
  },
  {
    name: 'friday_create_issue', description: 'Create a task/bug. difficulty: XS|S|M|L|XL (or 1-5). priority: none|low|medium|high|urgent. Dates are YYYY-MM-DD.',
    inputSchema: obj({ projectId: S('Project id'), title: S('Title'), description: S('Markdown description; @handle mentions notify people'), status: S('Status id'), priority: S('Priority'), difficulty: S('Difficulty'), points: N('Story points'), estimate_h: N('Estimate hours'), assignee_id: S('User id'), cycle_id: S('Cycle id'), milestone_id: S('Milestone id'), parent_id: S('Parent issue id'), labels: { type: 'array', items: { type: 'string' } }, due_date: S('YYYY-MM-DD'), start_date: S('YYYY-MM-DD'), kind: S('task|bug|story|epic') }, ['projectId', 'title']),
    run: ({ projectId, ...b }, api) => api('POST', `/api/projects/${projectId}/issues`, b),
  },
  {
    name: 'friday_update_issue', description: 'Update fields of a task (status, assignee_id, priority, difficulty, points, dates, labels, cycle_id, title, description...).',
    inputSchema: obj({ id: S('Issue id'), fields: { type: 'object', description: 'Fields to change' } }, ['id', 'fields']),
    run: (a, api) => api('PATCH', `/api/issues/${a.id}`, a.fields),
  },
  {
    name: 'friday_comment', description: 'Comment on a task, doc or board. entityType: issue | doc | board.',
    inputSchema: obj({ entityType: S('issue | doc | board'), entityId: S('Entity id'), body: S('Markdown; supports @handle mentions') }, ['entityType', 'entityId', 'body']),
    run: (a, api) => api('POST', '/api/comments', a),
  },
  {
    name: 'friday_list_cycles', description: 'List sprints/cycles with stats.', inputSchema: obj({ projectId: S('Project id') }, ['projectId']),
    run: (a, api) => api('GET', `/api/projects/${a.projectId}/cycles`),
  },
  {
    name: 'friday_create_cycle', description: 'Create a sprint/cycle.', inputSchema: obj({ projectId: S('Project id'), name: S('Name'), goal: S('Goal'), start_date: S('YYYY-MM-DD'), end_date: S('YYYY-MM-DD') }, ['projectId', 'name']),
    run: ({ projectId, ...b }, api) => api('POST', `/api/projects/${projectId}/cycles`, b),
  },
  {
    name: 'friday_search', description: 'Search issues, docs, boards, projects and assets in a workspace.',
    inputSchema: obj({ workspaceId: S('Workspace id'), q: S('Query (min 2 chars)') }, ['workspaceId', 'q']),
    run: (a, api) => api('GET', `/api/workspaces/${a.workspaceId}/search${qs({ q: a.q })}`),
  },
  {
    name: 'friday_dashboard', description: 'Studio dashboard: per-project open work, bugs, overdue, last build, plus my issues.',
    inputSchema: obj({ workspaceId: S('Workspace id') }, ['workspaceId']), run: (a, api) => api('GET', `/api/workspaces/${a.workspaceId}/dashboard`),
  },
  {
    name: 'friday_list_boards', description: 'List whiteboards/flowcharts/storyboards.',
    inputSchema: obj({ workspaceId: S('Workspace id'), kind: S('whiteboard|flowchart|storyboard|mindmap|levelflow') }, ['workspaceId']),
    run: (a, api) => api('GET', `/api/workspaces/${a.workspaceId}/boards${qs({ kind: a.kind })}`),
  },
  {
    name: 'friday_create_board', description: 'Create a board. templates include: blank, brainstorm, retro-stickies, swot, priority-matrix, moodboard, user-journey, game-design-canvas, roadmap, core-loop, level-flow, state-machine, dialogue-tree, boss-fight, user-flow, sitemap, story-arc, cutscene-storyboard, trailer-storyboard, mind-map.',
    inputSchema: obj({ workspaceId: S('Workspace id'), name: S('Name'), kind: S('whiteboard|flowchart|storyboard|mindmap|levelflow'), template: S('Template'), projectId: S('Optional project id') }, ['workspaceId', 'name']),
    run: ({ workspaceId, ...b }, api) => api('POST', `/api/workspaces/${workspaceId}/boards`, b),
  },
  {
    name: 'friday_get_board', description: 'Get a board and all its items (nodes, connectors, frames, stickies).',
    inputSchema: obj({ id: S('Board id') }, ['id']), run: (a, api) => api('GET', `/api/boards/${a.id}`),
  },
  {
    name: 'friday_add_board_items', description: 'Add items to a board. item.kind: shape|sticky|text|frame|connector. Shapes: data {x,y,w,h,text,shape:rect|ellipse|diamond|round}. Connectors: data {from,to,label} using item ids (you may pass your own id to reference nodes). Frames (storyboard): data {index,title,shot,camera,dialogue,notes,duration,x,y,w,h}.',
    inputSchema: obj({ boardId: S('Board id'), items: { type: 'array', items: { type: 'object', properties: { id: { type: 'string' }, kind: { type: 'string' }, data: { type: 'object' } }, required: ['kind'] } } }, ['boardId', 'items']),
    run: async (a, api) => {
      const out = [];
      for (const it of a.items) out.push((await api('POST', `/api/boards/${a.boardId}/items`, it)).item);
      return { added: out.length, items: out };
    },
  },
  {
    name: 'friday_layout_board', description: 'Auto-arrange a flowchart (direction LR or TB).', inputSchema: obj({ boardId: S('Board id'), direction: S('LR | TB') }, ['boardId']),
    run: (a, api) => api('POST', `/api/boards/${a.boardId}/layout`, { direction: a.direction }),
  },
  {
    name: 'friday_board_to_tasks', description: 'Convert sticky notes / shapes / storyboard frames on a board into tasks.',
    inputSchema: obj({ boardId: S('Board id'), projectId: S('Target project id') }, ['boardId', 'projectId']),
    run: (a, api) => api('POST', `/api/boards/${a.boardId}/to-tasks`, { projectId: a.projectId }),
  },
  {
    name: 'friday_create_doc', description: 'Create a doc/wiki page. templates: blank, gdd, tech-spec, art-bible, level-design, retro, postmortem, meeting, release-checklist.',
    inputSchema: obj({ workspaceId: S('Workspace id'), title: S('Title'), template: S('Template'), body: S('Markdown body (overrides template)'), projectId: S('Optional project id') }, ['workspaceId']),
    run: ({ workspaceId, ...b }, api) => api('POST', `/api/workspaces/${workspaceId}/docs`, b),
  },
  {
    name: 'friday_get_doc', description: 'Read a doc.', inputSchema: obj({ id: S('Doc id') }, ['id']), run: (a, api) => api('GET', `/api/docs/${a.id}`),
  },
  {
    name: 'friday_update_doc', description: 'Update a doc title/body (markdown).', inputSchema: obj({ id: S('Doc id'), title: S('Title'), body: S('Markdown body') }, ['id']),
    run: ({ id, ...b }, api) => api('PATCH', `/api/docs/${id}`, b),
  },
  {
    name: 'friday_list_channels', description: 'List chat channels you can see.', inputSchema: obj({ workspaceId: S('Workspace id') }, ['workspaceId']),
    run: (a, api) => api('GET', `/api/workspaces/${a.workspaceId}/channels`),
  },
  {
    name: 'friday_read_messages', description: 'Read recent messages from a channel.', inputSchema: obj({ channelId: S('Channel id'), limit: N('Max messages') }, ['channelId']),
    run: (a, api) => api('GET', `/api/channels/${a.channelId}/messages${qs({ limit: a.limit })}`),
  },
  {
    name: 'friday_post_message', description: 'Post a chat message (supports @mentions and #KEY-12 task references).', inputSchema: obj({ channelId: S('Channel id'), body: S('Message'), threadId: S('Optional thread root id') }, ['channelId', 'body']),
    run: ({ channelId, ...b }, api) => api('POST', `/api/channels/${channelId}/messages`, b),
  },
  {
    name: 'friday_create_asset', description: 'Track a game asset in the pipeline (stages: concept, modeling, texturing, rigging, animation, engine_import, qa, approved).',
    inputSchema: obj({ projectId: S('Project id'), name: S('Name'), kind: S('character|environment|prop|vfx|ui|audio|animation|texture|other'), stage: S('Stage'), owner_id: S('Owner user id'), path: S('Path in repo/engine') }, ['projectId', 'name']),
    run: ({ projectId, ...b }, api) => api('POST', `/api/projects/${projectId}/assets`, b),
  },
  {
    name: 'friday_update_asset', description: 'Update an asset (e.g. move to next pipeline stage).', inputSchema: obj({ id: S('Asset id'), fields: { type: 'object' } }, ['id', 'fields']),
    run: (a, api) => api('PATCH', `/api/assets/${a.id}`, a.fields),
  },
  {
    name: 'friday_report_build', description: 'Record a build/playtest result. status: building|passed|failed|released.',
    inputSchema: obj({ projectId: S('Project id'), version: S('Version'), platform: S('Platform'), engine: S('unity|unreal|blender|web'), status: S('Status'), notes: S('Notes'), createIssue: { type: 'boolean' } }, ['projectId', 'version']),
    run: ({ projectId, ...b }, api) => api('POST', `/api/projects/${projectId}/builds`, b),
  },
  {
    name: 'friday_open_in_app', description: 'Navigate the Friyay desktop/web app the user has open to a page (e.g. "/#/issue/<id>", "/#/board/<id>", "/#/chat/<channelId>"). Use after creating something so the user sees it.',
    inputSchema: obj({ url: S('App route starting with /#/'), message: S('Optional toast text') }, ['url']),
    run: (a, api) => api('POST', '/api/ui/navigate', a),
  },
  {
    name: 'friday_notifications', description: 'Read my unread notifications.', inputSchema: obj(), run: (_a, api) => api('GET', '/api/auth/notifications'),
  },
];

export const toolByName = Object.fromEntries(tools.map((t) => [t.name, t]));
export const toolList = () => tools.map(({ name, description, inputSchema }) => ({ name, description, inputSchema }));

/** Execute a tool; returns { text, isError }. */
export async function callTool(name, args, api) {
  const t = toolByName[name];
  if (!t) return { text: `Unknown tool ${name}`, isError: true };
  try {
    const out = await t.run(args || {}, api);
    return { text: JSON.stringify(out, null, 2).slice(0, 60000), isError: false };
  } catch (e) {
    return { text: `Error: ${e.message}`, isError: true };
  }
}
