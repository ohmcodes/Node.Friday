// Starter templates. Each returns an array of { kind, data } items. Coordinates in board units (px at zoom 1).
const node = (id, text, x, y, shape = 'rect', fill = '#2a2f3f') => ({ id, kind: 'shape', data: { x, y, w: 160, h: 70, shape, text, fill } });
const edge = (id, from, to, label = '') => ({ id, kind: 'connector', data: { from, to, label } });

const COLORS = ['#fde68a', '#fca5a5', '#a7f3d0', '#bfdbfe', '#ddd6fe', '#fbcfe8'];
const sticky = (id, text, x, y, color = 0, w = 160, h = 120) => ({ id, kind: 'sticky', data: { x, y, w, h, text, color: COLORS[color % COLORS.length] } });
const heading = (id, text, x, y) => ({ id, kind: 'text', data: { x, y, text, size: 22, w: 260 } });
const columns = (titles, hint) => titles.flatMap((t, i) => [heading(`h${i}`, t, i * 260, 0), sticky(`a${i}`, hint, i * 260, 50, i), sticky(`b${i}`, hint, i * 260, 190, i)]);
const grid = (titles) => titles.flatMap((t, i) => [heading(`h${i}`, t, (i % 2) * 420, Math.floor(i / 2) * 320), sticky(`s${i}`, 'Add a note', (i % 2) * 420, Math.floor(i / 2) * 320 + 50, i, 200, 140)]);

export const BOARD_TEMPLATES = {
  blank: () => [],
  'core-loop': () => [
    node('n1', 'Player goal', 0, 0, 'ellipse'), node('n2', 'Core action', 240, 0), node('n3', 'Feedback / reward', 480, 0),
    node('n4', 'Progression', 720, 0), node('n5', 'New challenge', 480, 140), node('n6', 'Retention hook', 720, 140, 'diamond'),
    edge('e1', 'n1', 'n2'), edge('e2', 'n2', 'n3'), edge('e3', 'n3', 'n4'), edge('e4', 'n4', 'n5'), edge('e5', 'n5', 'n2', 'loop'), edge('e6', 'n4', 'n6'),
  ],
  'level-flow': () => [
    node('s', 'Start', 0, 0, 'ellipse'), node('a', 'Tutorial room', 220, 0), node('b', 'Combat arena', 440, 0), node('c', 'Puzzle gate', 440, 130, 'diamond'),
    node('d', 'Boss', 660, 0), node('e', 'Checkpoint', 660, 130), node('f', 'Exit', 880, 0, 'ellipse'),
    edge('1', 's', 'a'), edge('2', 'a', 'b'), edge('3', 'b', 'c'), edge('4', 'c', 'd', 'solved'), edge('5', 'c', 'e', 'failed'), edge('6', 'd', 'f'), edge('7', 'e', 'b', 'retry'),
  ],
  'bug-triage': () => [
    node('r', 'Bug reported', 0, 0, 'ellipse'), node('q', 'Reproducible?', 220, 0, 'diamond'), node('i', 'Info needed', 220, 140),
    node('s', 'Severity?', 440, 0, 'diamond'), node('h', 'Hotfix', 660, -80), node('n', 'Next sprint', 660, 80), edge('1', 'r', 'q'),
    edge('2', 'q', 's', 'yes'), edge('3', 'q', 'i', 'no'), edge('4', 's', 'h', 'critical'), edge('5', 's', 'n', 'minor'),
  ],
  'story-arc': () => ['Setup', 'Inciting incident', 'Rising action', 'Midpoint', 'Crisis', 'Climax', 'Resolution'].map((t, i) => ({
    id: `f${i + 1}`, kind: 'frame', data: { x: i * 260, y: 0, w: 240, h: 160, index: i + 1, title: t, shot: 'Wide', notes: '', duration: 3 },
  })),
  'cutscene-storyboard': () => Array.from({ length: 6 }, (_, i) => ({
    id: `f${i + 1}`, kind: 'frame', data: { x: (i % 3) * 280, y: Math.floor(i / 3) * 220, w: 260, h: 200, index: i + 1, title: `Shot ${i + 1}`, shot: i === 0 ? 'Establishing' : 'Medium', camera: 'static', dialogue: '', notes: '', duration: 3 },
  })),
  'mind-map': () => [
    node('c', 'Game idea', 300, 200, 'ellipse', '#4c3a8a'), node('a', 'Mechanics', 60, 60), node('b', 'World', 540, 60), node('d', 'Art style', 60, 340), node('e', 'Audio', 540, 340),
    edge('1', 'c', 'a'), edge('2', 'c', 'b'), edge('3', 'c', 'd'), edge('4', 'c', 'e'),
  ],
  retro: () => ['Went well', 'To improve', 'Action items'].map((t, i) => ({ id: `col${i}`, kind: 'text', data: { x: i * 320, y: 0, text: t, size: 22 } })),
  brainstorm: () => [node('topic', 'Topic / question', 300, 200, 'ellipse', '#4c3a8a'), ...Array.from({ length: 8 }, (_, i) => sticky(`s${i}`, 'Idea', [0, 320, 640, 640, 640, 320, 0, 0][i], [0, 0, 0, 180, 380, 380, 380, 180][i], i))],
  'retro-stickies': () => columns(['Went well', 'To improve', 'Action items'], 'Add a note'),
  swot: () => grid(['Strengths', 'Weaknesses', 'Opportunities', 'Threats']),
  'priority-matrix': () => grid(['Do first (urgent + important)', 'Schedule (important)', 'Delegate (urgent)', 'Drop (neither)']),
  moodboard: () => [heading('t', 'Mood board: paste or drop reference images here', 0, -60), ...['Palette', 'Characters', 'Environment', 'UI / type'].map((t, i) => sticky(`s${i}`, t, i * 280, 0, i))],
  'user-journey': () => [...columns(['Discover', 'Start', 'First win', 'Habit', 'Share'], 'What they do'), ...['How they feel', 'Pain points'].flatMap((label, row) => [0, 1, 2, 3, 4].map((i) => sticky(`r${row}-${i}`, label, i * 260, 330 + row * 140, row + 1)))],
  'game-design-canvas': () => ['Player fantasy', 'Core mechanics', 'Dynamics', 'Aesthetics / feel', 'Audience', 'Platforms', 'Monetisation', 'Risks', 'Scope cuts'].map((t, i) => sticky(`s${i}`, `${t}:`, (i % 3) * 240, Math.floor(i / 3) * 180, i % 3, 220, 160)),
  roadmap: () => columns(['Now', 'Next', 'Later', 'Not doing'], 'Initiative'),
  'sprint-planning': () => columns(['Sprint goal', 'Committed', 'Stretch', 'Risks / blockers'], 'Item'),
  'state-machine': () => [node('i', 'Idle', 0, 100, 'round'), node('r', 'Run', 260, 0, 'round'), node('j', 'Jump', 520, 100, 'round'), node('a', 'Attack', 260, 220, 'round'),
    edge('1', 'i', 'r', 'move'), edge('2', 'r', 'j', 'jump'), edge('3', 'j', 'i', 'land'), edge('4', 'i', 'a', 'attack'), edge('5', 'a', 'i', 'done')],
  'dialogue-tree': () => [node('n', 'NPC greets player', 0, 160, 'round'), node('a', 'Ask about quest', 260, 40), node('b', 'Insult', 260, 280),
    node('q', 'Has the map?', 520, 40, 'diamond'), node('y', 'Reveal secret path', 780, 0), node('no', 'Send to library', 780, 120), node('f', 'Fight starts', 520, 280, 'ellipse'),
    edge('1', 'n', 'a', 'friendly'), edge('2', 'n', 'b', 'rude'), edge('3', 'a', 'q'), edge('4', 'q', 'y', 'yes'), edge('5', 'q', 'no', 'no'), edge('6', 'b', 'f')],
  'boss-fight': () => [node('s', 'Arena intro', 0, 0, 'ellipse'), node('p1', 'Phase 1: learn tells', 220, 0), node('q1', 'HP below 60%?', 440, 0, 'diamond'), node('p2', 'Phase 2: adds', 660, 0), node('q2', 'HP below 25%?', 880, 0, 'diamond'), node('p3', 'Phase 3: enrage', 1100, 0), node('w', 'Victory', 1320, 0, 'ellipse'), node('d', 'Death: retry', 660, 160),
    edge('1', 's', 'p1'), edge('2', 'p1', 'q1'), edge('3', 'q1', 'p2', 'yes'), edge('4', 'p2', 'q2'), edge('5', 'q2', 'p3', 'yes'), edge('6', 'p3', 'w'), edge('7', 'p2', 'd', 'player dies')],
  'user-flow': () => [node('l', 'Landing page', 0, 0, 'ellipse'), node('s', 'Sign up', 220, 0), node('v', 'Email verified?', 440, 0, 'diamond'), node('o', 'Onboarding', 660, 0), node('h', 'Dashboard', 880, 0, 'ellipse'), node('r', 'Resend link', 440, 150),
    edge('1', 'l', 's'), edge('2', 's', 'v'), edge('3', 'v', 'o', 'yes'), edge('4', 'v', 'r', 'no'), edge('5', 'r', 'v'), edge('6', 'o', 'h')],
  sitemap: () => [node('h', 'Home', 300, 0), node('a', 'Product', 0, 140), node('b', 'Pricing', 200, 140), node('c', 'Docs', 400, 140), node('d', 'Account', 600, 140), edge('1', 'h', 'a'), edge('2', 'h', 'b'), edge('3', 'h', 'c'), edge('4', 'h', 'd')],
  'trailer-storyboard': () => ['Hook', 'World', 'Core gameplay', 'Escalation', 'Payoff', 'Title + call to action'].map((t, i) => ({ id: `f${i + 1}`, kind: 'frame', data: { x: (i % 3) * 280, y: Math.floor(i / 3) * 220, w: 260, h: 200, index: i + 1, title: t, shot: i === 0 ? 'Close-up' : 'Wide', camera: 'static', dialogue: '', notes: '', duration: i === 0 ? 2 : 5 } })),
};

/** Which templates each board kind offers (the New board dialog and API clients read this). */
export const TEMPLATES_BY_KIND = {
  whiteboard: ['blank', 'brainstorm', 'retro-stickies', 'retro', 'swot', 'priority-matrix', 'moodboard', 'user-journey', 'game-design-canvas', 'roadmap', 'sprint-planning'],
  flowchart: ['blank', 'core-loop', 'bug-triage', 'state-machine', 'dialogue-tree', 'boss-fight', 'user-flow', 'sitemap', 'level-flow'],
  storyboard: ['blank', 'story-arc', 'cutscene-storyboard', 'trailer-storyboard'],
  mindmap: ['blank', 'mind-map', 'brainstorm', 'sitemap'],
  levelflow: ['blank', 'level-flow', 'boss-fight', 'dialogue-tree'],
};

const esc = (s = '') => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const wrap = (text, width, maxLines) => {
  const per = Math.max(4, Math.floor((width - 14) / 7.8));
  const out = String(text || '').split('\n').flatMap((para) => para.match(new RegExp(`.{1,${per}}(\\s|$)|.{1,${per}}`, 'g'))?.map((l) => l.trim()) || ['']);
  return out.slice(0, maxLines);
};
/** Coerce to a finite number so stored item fields can never inject markup into generated SVG. */
const num = (v, d = 0) => (Number.isFinite(Number(v)) && v !== null && v !== '' ? Number(v) : d);

/** Render a board to a standalone SVG (flowchart / whiteboard / storyboard). */
export function renderSvg(items, { title = '', image = () => null } = {}) {
  const box = (d) => ({ x: num(d.x), y: num(d.y), w: num(d.w, 160) || 160, h: num(d.h, 70) || 70 });
  const byId = new Map(items.map((i) => [i.id, i]));
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const i of items) {
    if (i.kind === 'connector') continue;
    const b = box(i);
    minX = Math.min(minX, b.x); minY = Math.min(minY, b.y); maxX = Math.max(maxX, b.x + b.w); maxY = Math.max(maxY, b.y + b.h);
  }
  if (!isFinite(minX)) { minX = minY = 0; maxX = maxY = 200; }
  const pad = 40, W = maxX - minX + pad * 2, H = maxY - minY + pad * 2;
  const ox = pad - minX, oy = pad - minY;
  const parts = [];
  for (const i of items) {
    if (i.kind !== 'connector') continue;
    const a = byId.get(i.from), b = byId.get(i.to); if (!a || !b) continue;
    const A = box(a), B = box(b);
    const x1 = A.x + A.w / 2 + ox, y1 = A.y + A.h / 2 + oy, x2 = B.x + B.w / 2 + ox, y2 = B.y + B.h / 2 + oy;
    parts.push(`<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="#8b90a5" stroke-width="2" marker-end="url(#arr)"/>`);
    if (i.label) parts.push(`<text x="${(x1 + x2) / 2}" y="${(y1 + y2) / 2 - 6}" fill="#8b90a5" font-size="12" text-anchor="middle">${esc(i.label)}</text>`);
  }
  for (const i of items) {
    if (i.kind === 'connector') continue;
    const b = box(i); const x = b.x + ox, y = b.y + oy;
    const txt = (t, size = 14, fill = '#e6e8ef') => `<text x="${x + b.w / 2}" y="${y + b.h / 2 + 5}" fill="${fill}" font-size="${size}" text-anchor="middle" font-family="Segoe UI,Arial">${esc(t)}</text>`;
    if (i.kind === 'shape') {
      const fill = i.fill || '#2a2f3f';
      if (i.shape === 'ellipse') parts.push(`<ellipse cx="${x + b.w / 2}" cy="${y + b.h / 2}" rx="${b.w / 2}" ry="${b.h / 2}" fill="${esc(fill)}" stroke="#a78bfa"/>`);
      else if (i.shape === 'diamond') parts.push(`<polygon points="${x + b.w / 2},${y} ${x + b.w},${y + b.h / 2} ${x + b.w / 2},${y + b.h} ${x},${y + b.h / 2}" fill="${esc(fill)}" stroke="#a78bfa"/>`);
      else parts.push(`<rect x="${x}" y="${y}" width="${b.w}" height="${b.h}" rx="${i.shape === 'round' ? 20 : 8}" fill="${esc(fill)}" stroke="#a78bfa"/>`);
      parts.push(txt(i.text || ''));
    } else if (i.kind === 'sticky') {
      const lines = wrap(i.text, b.w, Math.max(1, Math.floor((b.h - 12) / 18)));
      parts.push(`<rect x="${x}" y="${y}" width="${b.w}" height="${b.h}" fill="${esc(i.color || '#fde68a')}" rx="4"/>`,
        `<text fill="#222" font-size="14" text-anchor="middle" font-family="Segoe UI,Arial">${lines.map((l, n) => `<tspan x="${x + b.w / 2}" y="${y + b.h / 2 + 5 + (n - (lines.length - 1) / 2) * 18}">${esc(l)}</tspan>`).join('')}</text>`);
    } else if (i.kind === 'frame') {
      parts.push(`<rect x="${x}" y="${y}" width="${b.w}" height="${b.h}" fill="#1b1e29" stroke="#8b90a5" stroke-dasharray="4"/>`,
        `<text x="${x + 8}" y="${y + 18}" fill="#a78bfa" font-size="13" font-weight="700">${esc(`${i.index || ''}. ${i.title || ''}`)}</text>`,
        `<text x="${x + 8}" y="${y + b.h - 10}" fill="#8b90a5" font-size="11">${esc([i.shot, i.camera, i.duration ? i.duration + 's' : ''].filter(Boolean).join(' · '))}</text>`);
    } else if (i.kind === 'image') {
      const data = image(i.url);
      if (data) parts.push(`<image href="${esc(data)}" x="${x}" y="${y}" width="${b.w}" height="${b.h}" preserveAspectRatio="xMidYMid meet"/>`);
      if (i.text) parts.push(`<text x="${x + b.w / 2}" y="${y + b.h + 16}" fill="#e6e8ef" font-size="13" text-anchor="middle" font-family="Segoe UI,Arial">${esc(i.text)}</text>`);
    } else if (i.kind === 'text') {
      parts.push(`<text x="${x}" y="${y + num(i.size, 16)}" fill="#e6e8ef" font-size="${num(i.size, 16)}" font-family="Segoe UI,Arial">${esc(i.text || '')}</text>`);
    } else if (i.kind === 'draw' && Array.isArray(i.points)) {
      parts.push(`<polyline fill="none" stroke="${esc(i.color || '#fff')}" stroke-width="${Number(i.width) || 3}" points="${i.points.slice(0, 5000).map((p) => `${num(p?.[0]) + ox},${num(p?.[1]) + oy}`).join(' ')}"/>`);
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}"><title>${esc(title)}</title><defs><marker id="arr" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0,0 L10,5 L0,10 z" fill="#8b90a5"/></marker></defs><rect width="100%" height="100%" fill="#12141c"/>${parts.join('')}</svg>`;
}

export function storyboardHtml(board, items) {
  const frames = items.filter((i) => i.kind === 'frame').sort((a, b) => (a.index || 0) - (b.index || 0));
  const cards = frames.map((f) => `<div class="f"><div class="img">${f.imageUrl ? `<img src="${esc(f.imageUrl)}">` : ''}</div><h3>${esc(f.index)}. ${esc(f.title)}</h3><p class="m">${esc([f.shot, f.camera, f.duration ? f.duration + 's' : ''].filter(Boolean).join(' · '))}</p>${f.dialogue ? `<p><b>Dialogue:</b> ${esc(f.dialogue)}</p>` : ''}${f.notes ? `<p>${esc(f.notes)}</p>` : ''}</div>`).join('');
  return `<!doctype html><meta charset="utf-8"><title>${esc(board.name)}</title><style>body{font-family:Segoe UI,Arial;margin:24px}h1{margin:0 0 16px}.g{display:grid;grid-template-columns:repeat(3,1fr);gap:16px}.f{border:1px solid #ccc;border-radius:8px;padding:10px;break-inside:avoid}.img{aspect-ratio:16/9;background:#eee;border-radius:4px;overflow:hidden}.img img{width:100%;height:100%;object-fit:cover}h3{margin:8px 0 2px}.m{color:#666;font-size:12px;margin:0 0 6px}</style><h1>${esc(board.name)}</h1><div class="g">${cards}</div>`;
}
