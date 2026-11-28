// Infinite-canvas editor for whiteboards, flowcharts and storyboards. SVG-based, realtime over WebSocket.
import { h, mount, toast, select, field, modal } from '../js/ui.js';
import { api, onWs, sendWs, subscribe } from '../js/api.js';
import { state, isGuest } from '../js/state.js';
import { commentsPanel } from '../js/comments.js';

const NS = 'http://www.w3.org/2000/svg';
const S = (tag, attrs = {}, ...kids) => { const el = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs)) if (v != null) el.setAttribute(k, v); kids.flat().forEach((k) => k != null && el.append(k instanceof Node ? k : document.createTextNode(k))); return el; };
const uid = () => 'i' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
const COLORS = ['#fde68a', '#fca5a5', '#a7f3d0', '#bfdbfe', '#ddd6fe', '#fbcfe8'];

export async function render(root, { params }) {
  const boardId = params[0];
  const { board, items: initial, role } = await api.get(`/api/boards/${boardId}`);
  const canEdit = role !== 'guest';
  const items = new Map(initial.map((i) => [i.id, i]));
  const cursors = new Map();
  const view = { x: 0, y: 0, k: 1 };
  let tool = 'select', selected = null, linkFrom = null, drawing = null, presence = [];

  const svg = S('svg'); const world = S('g'); const grid = S('g'); svg.append(world);
  const wrap = h('div', { class: 'boardwrap' }, svg);
  const inspector = h('div', { class: 'inspector', style: { display: 'none' } });
  const presenceEl = h('div', { class: 'presence' });
  const tools = [['select', '🖱 Select'], ['sticky', '🗒 Sticky'], ['shape', '▭ Box'], ['ellipse', '⬭ Ellipse'], ['diamond', '◇ Decision'], ['text', 'T Text'], ['connect', '↗ Connect'], ['draw', '✏️ Draw']];
  if (board.kind === 'storyboard') tools.splice(1, 0, ['frame', '🎞 Frame']);
  const toolBtns = new Map();
  const toolbar = h('div', { class: 'toolbar' }, canEdit ? tools.map(([id, label]) => { const b = h('button', { class: 'btn' + (id === tool ? ' on' : ''), onclick: () => { tool = id; linkFrom = null; toolBtns.forEach((x, k) => x.classList.toggle('on', k === tool)); } }, label); toolBtns.set(id, b); return b; }) : h('span', { class: 'small muted', style: { padding: '4px 8px' } }, 'Read-only'),
    h('span', { style: { borderLeft: '1px solid var(--border)', margin: '0 4px' } }),
    board.kind === 'flowchart' || board.kind === 'levelflow' ? h('button', { class: 'btn', onclick: async () => { await api.post(`/api/boards/${boardId}/layout`, { direction: 'LR' }); toast('Auto-arranged'); } }, '⚡ Auto-layout') : null,
    board.kind === 'storyboard' ? h('button', { class: 'btn', onclick: () => animatic() }, '▶ Play animatic') : null,
    h('button', { class: 'btn', onclick: () => window.open(`/api/boards/${boardId}/export.svg`, '_blank') }, '⬇ SVG'),
    board.kind === 'storyboard' ? h('button', { class: 'btn', onclick: () => window.open(`/api/boards/${boardId}/export.html`, '_blank') }, '🖨 Print') : null,
    canEdit ? h('button', { class: 'btn', onclick: toTasks }, '✅ To tasks') : null,
    h('button', { class: 'btn', onclick: fit }, '⤢ Fit'), h('button', { class: 'btn', onclick: comments }, '💬'));

  function toTasks() {
    modal((box, close) => {
      const p = select(state.projects.map((x) => [x.id, x.name]), state.projects[0]?.id);
      mount(box, h('h2', null, 'Convert notes to tasks'), h('p', { class: 'muted' }, 'Creates one task per sticky/box/frame that has text and is not yet linked.'), field('Project', p), h('div', { class: 'row' }, h('div', { class: 'spacer' }), h('button', { class: 'btn primary', onclick: async () => { try { const r = await api.post(`/api/boards/${boardId}/to-tasks`, { projectId: p.value }); toast(`Created ${r.created.length} tasks`); close(); } catch (e) { toast(e.message, 'error'); } } }, 'Create tasks')));
    });
  }
  function comments() { modal((box) => { const c = commentsPanel('board', boardId); mount(box, h('h2', null, board.name), c.el); }); }

  // ----- rendering -----
  const bbox = (d) => ({ x: d.x || 0, y: d.y || 0, w: d.w || (d.kind === 'text' ? 120 : 160), h: d.h || (d.kind === 'sticky' ? 120 : 70) });
  const applyView = () => { world.setAttribute('transform', `translate(${view.x} ${view.y}) scale(${view.k})`); wrap.style.backgroundPosition = `${view.x}px ${view.y}px`; wrap.style.backgroundSize = `${24 * view.k}px ${24 * view.k}px`; };
  function nodeEl(it) {
    const b = bbox(it); const g = S('g', { 'data-id': it.id, transform: `translate(${b.x} ${b.y})`, style: 'cursor:move' });
    const stroke = it.id === selected ? 'var(--accent)' : 'var(--border)';
    const label = (text, size = 14, fill = 'var(--text)') => { const lines = String(text || '').split('\n').slice(0, 6); return S('text', { x: b.w / 2, y: b.h / 2 - ((lines.length - 1) * size) / 2 + 5, 'text-anchor': 'middle', fill, 'font-size': size, 'font-family': 'inherit', 'pointer-events': 'none' }, ...lines.map((l, i) => S('tspan', { x: b.w / 2, dy: i ? size * 1.25 : 0 }, l.slice(0, 40)))); };
    if (it.kind === 'sticky') g.append(S('rect', { width: b.w, height: b.h, rx: 4, fill: it.color || COLORS[0], stroke, 'stroke-width': it.id === selected ? 3 : 1, filter: 'drop-shadow(0 2px 4px rgba(0,0,0,.3))' }), label(it.text, 14, '#222'));
    else if (it.kind === 'shape') {
      const fill = it.fill || '#2a2f3f', sw = it.id === selected ? 3 : 1.5, st = it.id === selected ? 'var(--accent)' : '#a78bfa';
      if (it.shape === 'ellipse') g.append(S('ellipse', { cx: b.w / 2, cy: b.h / 2, rx: b.w / 2, ry: b.h / 2, fill, stroke: st, 'stroke-width': sw }));
      else if (it.shape === 'diamond') g.append(S('polygon', { points: `${b.w / 2},0 ${b.w},${b.h / 2} ${b.w / 2},${b.h} 0,${b.h / 2}`, fill, stroke: st, 'stroke-width': sw }));
      else g.append(S('rect', { width: b.w, height: b.h, rx: it.shape === 'round' ? 20 : 8, fill, stroke: st, 'stroke-width': sw }));
      g.append(label(it.text, 14, '#e6e8ef'));
      if (it.taskKey) g.append(S('text', { x: 6, y: 14, 'font-size': 10, fill: '#a78bfa', 'pointer-events': 'none' }, it.taskKey));
    } else if (it.kind === 'frame') {
      g.append(S('rect', { width: b.w, height: b.h, rx: 6, fill: 'var(--surface)', stroke, 'stroke-width': it.id === selected ? 3 : 1.5 }),
        S('rect', { x: 8, y: 28, width: b.w - 16, height: b.h - 62, rx: 4, fill: 'var(--bg)', stroke: 'var(--border)' }),
        S('text', { x: 8, y: 18, fill: 'var(--accent)', 'font-size': 13, 'font-weight': 700, 'pointer-events': 'none' }, `${it.index || ''}. ${it.title || ''}`.slice(0, 32)),
        S('text', { x: 8, y: b.h - 28, fill: 'var(--muted)', 'font-size': 11, 'pointer-events': 'none' }, [it.shot, it.camera, it.duration ? it.duration + 's' : ''].filter(Boolean).join(' · ')),
        S('text', { x: 8, y: b.h - 12, fill: 'var(--text)', 'font-size': 11, 'pointer-events': 'none' }, (it.dialogue || it.notes || '').slice(0, 40)));
      if (it.imageUrl) g.append(S('image', { href: it.imageUrl, x: 8, y: 28, width: b.w - 16, height: b.h - 62, preserveAspectRatio: 'xMidYMid slice', 'pointer-events': 'none' }));
    } else if (it.kind === 'text') g.append(S('text', { x: 0, y: it.size || 16, fill: 'var(--text)', 'font-size': it.size || 16, 'font-family': 'inherit' }, it.text || 'Text'), S('rect', { width: b.w, height: (it.size || 16) + 8, fill: 'transparent', stroke: it.id === selected ? 'var(--accent)' : 'none' }));
    else if (it.kind === 'draw') return S('polyline', { fill: 'none', stroke: it.color || 'var(--text)', 'stroke-width': it.width || 3, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', points: (it.points || []).map((p) => p.join(',')).join(' '), 'data-id': it.id, style: 'cursor:pointer' });
    else if (it.kind === 'image') g.append(S('image', { href: it.url, width: b.w, height: b.h, preserveAspectRatio: 'xMidYMid meet' }), S('rect', { width: b.w, height: b.h, fill: 'transparent', stroke }));
    return g;
  }
  function edgeEl(it) {
    const a = items.get(it.from), c = items.get(it.to); if (!a || !c) return null;
    const A = bbox(a), B = bbox(c); const ax = A.x + A.w / 2, ay = A.y + A.h / 2, bx = B.x + B.w / 2, by = B.y + B.h / 2;
    const edge = (x, y, w, hh, tx, ty) => { const dx = tx - x, dy = ty - y; const sx = Math.abs(dx) / (w / 2 || 1), sy = Math.abs(dy) / (hh / 2 || 1); const s = Math.max(sx, sy) || 1; return [x + dx / s, y + dy / s]; };
    const [x1, y1] = edge(ax, ay, A.w, A.h, bx, by), [x2, y2] = edge(bx, by, B.w, B.h, ax, ay);
    const g = S('g', { 'data-id': it.id, style: 'cursor:pointer' });
    g.append(S('line', { x1, y1, x2, y2, stroke: it.id === selected ? 'var(--accent)' : 'var(--muted)', 'stroke-width': 2, 'marker-end': 'url(#arrow)' }), S('line', { x1, y1, x2, y2, stroke: 'transparent', 'stroke-width': 14 }));
    if (it.label) g.append(S('text', { x: (x1 + x2) / 2, y: (y1 + y2) / 2 - 6, 'text-anchor': 'middle', fill: 'var(--muted)', 'font-size': 12 }, it.label));
    return g;
  }
  function paint() {
    while (world.firstChild) world.removeChild(world.firstChild);
    world.append(S('defs', {}, S('marker', { id: 'arrow', viewBox: '0 0 10 10', refX: 9, refY: 5, markerWidth: 7, markerHeight: 7, orient: 'auto' }, S('path', { d: 'M0,0 L10,5 L0,10 z', fill: 'var(--muted)' }))));
    const list = [...items.values()];
    list.filter((i) => i.kind === 'connector').forEach((i) => { const e = edgeEl(i); if (e) world.append(e); });
    list.filter((i) => i.kind !== 'connector').sort((a, b) => (a.z || 0) - (b.z || 0)).forEach((i) => world.append(nodeEl(i)));
    for (const c of cursors.values()) world.append(S('g', { transform: `translate(${c.x} ${c.y})`, 'pointer-events': 'none' }, S('path', { d: 'M0,0 L0,16 L5,12 L9,20 L12,18 L8,11 L14,11 z', fill: 'var(--accent)' }), S('text', { x: 14, y: 26, fill: 'var(--accent)', 'font-size': 11 }, c.name)));
    applyView(); inspect();
    mount(presenceEl, presence.map((u) => h('span', { class: 'avatar', title: u.name }, u.name.slice(0, 1).toUpperCase())));
  }

  // ----- ops (optimistic local + server broadcast) -----
  const op = (o) => sendWs({ t: 'board.op', boardId, ref: uid(), op: o });
  function addItem(kind, data, extra = {}) { const id = uid(); const it = { id, kind, ...data, ...extra }; items.set(id, it); op({ op: 'add', id, kind, data }); paint(); return id; }
  function patchItem(id, data) { const it = items.get(id); if (!it) return; Object.assign(it, data); op({ op: 'update', id, data }); }
  function removeItem(id) { items.delete(id); for (const [k, v] of items) if (v.kind === 'connector' && (v.from === id || v.to === id)) items.delete(k); op({ op: 'delete', id }); selected = null; paint(); }

  // ----- interactions -----
  const pt = (e) => { const r = svg.getBoundingClientRect(); return [(e.clientX - r.left - view.x) / view.k, (e.clientY - r.top - view.y) / view.k]; };
  let drag = null, lastCursor = 0;
  svg.addEventListener('pointerdown', (e) => {
    svg.setPointerCapture(e.pointerId);
    const [x, y] = pt(e); const target = e.target.closest('[data-id]'); const id = target?.getAttribute('data-id');
    if (e.button === 1 || (tool === 'select' && !id && e.button === 0) || e.altKey) { drag = { type: 'pan', sx: e.clientX, sy: e.clientY, vx: view.x, vy: view.y }; selected = null; paint(); return; }
    if (!canEdit) return;
    if (tool === 'draw') { drawing = { id: uid(), points: [[Math.round(x), Math.round(y)]] }; items.set(drawing.id, { id: drawing.id, kind: 'draw', points: drawing.points, color: '#a78bfa', width: 3 }); return; }
    if (tool === 'connect') {
      if (id && items.get(id) && items.get(id).kind !== 'connector') { if (!linkFrom) { linkFrom = id; selected = id; paint(); } else if (linkFrom !== id) { addItem('connector', { from: linkFrom, to: id, label: '' }); linkFrom = null; selected = null; paint(); } }
      return;
    }
    if (['sticky', 'shape', 'ellipse', 'diamond', 'text', 'frame'].includes(tool) && !id) {
      const base = { x: Math.round(x - 80), y: Math.round(y - 35) };
      let nid;
      if (tool === 'sticky') nid = addItem('sticky', { ...base, w: 160, h: 120, text: 'Note', color: COLORS[Math.floor(Math.random() * COLORS.length)] });
      else if (tool === 'text') nid = addItem('text', { ...base, text: 'Text', size: 18, w: 120 });
      else if (tool === 'frame') { const n = [...items.values()].filter((i) => i.kind === 'frame').length + 1; nid = addItem('frame', { ...base, w: 260, h: 200, index: n, title: `Shot ${n}`, shot: 'Medium', camera: 'static', dialogue: '', notes: '', duration: 3 }); }
      else nid = addItem('shape', { ...base, w: 160, h: 70, shape: tool === 'shape' ? 'rect' : tool, text: tool === 'diamond' ? 'Decision?' : 'Step', fill: '#2a2f3f' });
      selected = nid; tool = 'select'; toolBtns.forEach((b, k) => b.classList.toggle('on', k === 'select')); paint(); edit(nid); return;
    }
    if (id && items.has(id)) { selected = id; const it = items.get(id); if (it.kind !== 'connector' && it.kind !== 'draw') drag = { type: 'move', id, ox: x - (it.x || 0), oy: y - (it.y || 0) }; paint(); }
  });
  svg.addEventListener('pointermove', (e) => {
    const [x, y] = pt(e);
    if (Date.now() - lastCursor > 60) { lastCursor = Date.now(); sendWs({ t: 'cursor', room: `board:${boardId}`, x: Math.round(x), y: Math.round(y) }); }
    if (drawing) { drawing.points.push([Math.round(x), Math.round(y)]); items.get(drawing.id).points = drawing.points; paint(); return; }
    if (!drag) return;
    if (drag.type === 'pan') { view.x = drag.vx + e.clientX - drag.sx; view.y = drag.vy + e.clientY - drag.sy; applyView(); }
    else if (drag.type === 'move') { const it = items.get(drag.id); it.x = Math.round(x - drag.ox); it.y = Math.round(y - drag.oy); drag.moved = true; paint(); }
  });
  svg.addEventListener('pointerup', () => {
    if (drawing) { const d = items.get(drawing.id); op({ op: 'add', id: d.id, kind: 'draw', data: { points: d.points, color: d.color, width: d.width } }); drawing = null; }
    if (drag?.type === 'move' && drag.moved) { const it = items.get(drag.id); patchItem(drag.id, { x: it.x, y: it.y }); }
    drag = null;
  });
  svg.addEventListener('dblclick', (e) => { const id = e.target.closest('[data-id]')?.getAttribute('data-id'); if (id && canEdit) edit(id); });
  svg.addEventListener('wheel', (e) => {
    e.preventDefault(); const r = svg.getBoundingClientRect(); const mx = e.clientX - r.left, my = e.clientY - r.top;
    const k = Math.min(3, Math.max(0.15, view.k * (e.deltaY < 0 ? 1.1 : 0.9)));
    view.x = mx - ((mx - view.x) / view.k) * k; view.y = my - ((my - view.y) / view.k) * k; view.k = k; applyView();
  }, { passive: false });
  const onKey = (e) => {
    if (['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)) return;
    if ((e.key === 'Delete' || e.key === 'Backspace') && selected && canEdit) removeItem(selected);
    if (e.key === 'Escape') { selected = null; linkFrom = null; paint(); }
    if (e.key === 'd' && (e.ctrlKey || e.metaKey) && selected && canEdit) { e.preventDefault(); const it = items.get(selected); if (it.kind !== 'connector') { const { id, ...rest } = it; selected = addItem(it.kind, { ...rest, x: (it.x || 0) + 24, y: (it.y || 0) + 24, taskId: undefined, taskKey: undefined }); paint(); } }
  };
  document.addEventListener('keydown', onKey);
  // paste images straight onto the canvas
  const onPaste = async (e) => {
    if (!canEdit || ['INPUT', 'TEXTAREA'].includes(document.activeElement?.tagName)) return;
    const f = [...(e.clipboardData?.files || [])].find((x) => x.type.startsWith('image/')); if (!f) return;
    try { const r = await api.upload('board', boardId, f); addItem('image', { x: 40, y: 40, w: 320, h: 220, url: r.attachment.url }); } catch (er) { toast(er.message, 'error'); }
  };
  document.addEventListener('paste', onPaste);

  function fit() {
    const list = [...items.values()].filter((i) => i.kind !== 'connector' && i.kind !== 'draw'); if (!list.length) { Object.assign(view, { x: 40, y: 40, k: 1 }); return applyView(); }
    const xs = list.map((i) => bbox(i)); const minX = Math.min(...xs.map((b) => b.x)), minY = Math.min(...xs.map((b) => b.y)), maxX = Math.max(...xs.map((b) => b.x + b.w)), maxY = Math.max(...xs.map((b) => b.y + b.h));
    const r = svg.getBoundingClientRect(); const k = Math.min(1.5, Math.max(0.2, Math.min((r.width - 120) / (maxX - minX || 1), (r.height - 120) / (maxY - minY || 1))));
    view.k = k; view.x = (r.width - (maxX - minX) * k) / 2 - minX * k; view.y = (r.height - (maxY - minY) * k) / 2 - minY * k; applyView();
  }

  // ----- inspector / text editing -----
  function edit(id) {
    const it = items.get(id); if (!it || it.kind === 'draw') return;
    modal((box, close) => {
      const done = (data) => { patchItem(id, data); paint(); close(); };
      if (it.kind === 'connector') { const l = h('input', { value: it.label || '' }); mount(box, h('h3', null, 'Connector label'), l, h('div', { class: 'row', style: { marginTop: '8px' } }, h('div', { class: 'spacer' }), h('button', { class: 'btn primary', onclick: () => done({ label: l.value }) }, 'Save'))); l.focus(); return; }
      if (it.kind === 'frame') {
        const f = { title: h('input', { value: it.title || '' }), shot: select(['Establishing', 'Wide', 'Medium', 'Close-up', 'Over-the-shoulder', 'POV', 'Insert'], it.shot), camera: select(['static', 'pan', 'tilt', 'dolly', 'zoom', 'handheld', 'crane'], it.camera), duration: h('input', { type: 'number', value: it.duration || 3, min: 0.5, step: 0.5 }), dialogue: h('textarea', null, it.dialogue || ''), notes: h('textarea', null, it.notes || ''), index: h('input', { type: 'number', value: it.index || 1 }) };
        f.dialogue.value = it.dialogue || ''; f.notes.value = it.notes || '';
        const file = h('input', { type: 'file', accept: 'image/*' });
        mount(box, h('h2', null, `Storyboard frame ${it.index || ''}`), h('div', { class: 'col' }, field('Title', f.title), h('div', { class: 'row' }, field('Order', f.index), field('Shot', f.shot), field('Camera', f.camera), field('Seconds', f.duration)), field('Dialogue / VO', f.dialogue), field('Notes (action, audio, VFX)', f.notes), field('Sketch / reference image', file),
          h('div', { class: 'row' }, h('button', { class: 'btn danger', onclick: () => { close(); removeItem(id); } }, 'Delete'), h('div', { class: 'spacer' }), h('button', { class: 'btn primary', onclick: async () => {
            const data = { title: f.title.value, shot: f.shot.value, camera: f.camera.value, duration: Number(f.duration.value), dialogue: f.dialogue.value, notes: f.notes.value, index: Number(f.index.value) };
            if (file.files[0]) { try { data.imageUrl = (await api.upload('board', boardId, file.files[0])).attachment.url; } catch (e) { toast(e.message, 'error'); } }
            done(data); } }, 'Save'))));
        return;
      }
      const t = h('textarea', { rows: 4 }); t.value = it.text || '';
      const extras = it.kind === 'sticky' ? h('div', { class: 'row' }, COLORS.map((c) => h('span', { class: 'swatch', style: { background: c }, onclick: () => done({ text: t.value, color: c }) }))) : it.kind === 'shape' ? h('div', { class: 'row' }, field('Fill', h('input', { type: 'color', value: it.fill || '#2a2f3f', onchange: (e) => { it.fill = e.target.value; } })), field('Shape', select(['rect', 'round', 'ellipse', 'diamond'], it.shape || 'rect', { onchange: (e) => { it.shape = e.target.value; } }))) : null;
      mount(box, h('h3', null, 'Edit'), t, extras, h('div', { class: 'row', style: { marginTop: '8px' } }, h('button', { class: 'btn danger', onclick: () => { close(); removeItem(id); } }, 'Delete'), h('div', { class: 'spacer' }), h('button', { class: 'btn primary', onclick: () => done({ text: t.value, ...(it.fill ? { fill: it.fill } : {}), ...(it.shape ? { shape: it.shape } : {}) }) }, 'Save'))); t.focus(); t.select();
    });
  }
  function inspect() {
    const it = selected && items.get(selected);
    if (!it || it.kind === 'connector' || it.kind === 'draw' || !canEdit) { inspector.style.display = 'none'; return; }
    inspector.style.display = '';
    mount(inspector, h('b', null, it.kind), h('div', { class: 'small muted' }, `${Math.round(it.x || 0)}, ${Math.round(it.y || 0)}`), it.taskKey ? h('div', { class: 'pill' }, `🔗 ${it.taskKey}`) : null,
      h('div', { class: 'row', style: { marginTop: '6px' } }, h('button', { class: 'btn sm', onclick: () => edit(it.id) }, 'Edit'), h('button', { class: 'btn sm', onclick: () => patchItem(it.id, { w: (it.w || 160) + 40 }) || paint() }, 'Wider'), h('button', { class: 'btn sm danger', onclick: () => removeItem(it.id) }, 'Delete')));
  }

  function animatic() {
    const frames = [...items.values()].filter((i) => i.kind === 'frame').sort((a, b) => (a.index || 0) - (b.index || 0));
    if (!frames.length) return toast('Add storyboard frames first');
    modal((box, close) => {
      let i = 0, timer; const stage = h('div', { style: { aspectRatio: '16/9', background: '#000', borderRadius: '8px', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#fff', textAlign: 'center', padding: '16px', backgroundSize: 'cover', backgroundPosition: 'center' } });
      const cap = h('div', { class: 'small muted', style: { marginTop: '8px' } }), bar = h('div', { style: { height: '4px', background: 'var(--accent)', width: '0%', transition: 'width .2s' } });
      const show = () => { const f = frames[i]; stage.style.backgroundImage = f.imageUrl ? `url(${f.imageUrl})` : ''; mount(stage, h('div', { style: { background: 'rgba(0,0,0,.55)', padding: '8px 12px', borderRadius: '6px' } }, h('b', null, f.title), f.dialogue ? h('div', null, `“${f.dialogue}”`) : null)); mount(cap, `${f.index}. ${f.shot || ''} · ${f.camera || ''} · ${f.duration || 3}s — ${f.notes || ''}`); bar.style.width = `${((i + 1) / frames.length) * 100}%`; timer = setTimeout(() => { i++; if (i < frames.length) show(); }, (f.duration || 3) * 1000); };
      mount(box, h('h2', null, `▶ ${board.name}`), stage, bar, cap, h('div', { class: 'row', style: { marginTop: '10px' } }, h('div', { class: 'spacer' }), h('button', { class: 'btn', onclick: () => { clearTimeout(timer); close(); } }, 'Close')));
      show();
    }, { wide: true });
  }

  // ----- realtime -----
  const unsub = subscribe(`board:${boardId}`);
  const off = onWs((m) => {
    if (m.t === 'presence' && m.room === `board:${boardId}`) { presence = m.users; mount(presenceEl, presence.map((u) => h('span', { class: 'avatar', title: u.name }, u.name.slice(0, 1).toUpperCase()))); }
    else if (m.t === 'subscribed' && m.room === `board:${boardId}`) { presence = m.users; paint(); }
    else if (m.t === 'cursor' && m.room === `board:${boardId}`) { cursors.set(m.user.id, { x: m.x, y: m.y, name: m.user.name }); paint(); }
    else if (m.t === 'event' && ['board.item.added', 'board.item.updated'].includes(m.type) && m.data.board_id === boardId) { if (m.userId !== state.user.id || !items.has(m.data.id)) items.set(m.data.id, m.data); paint(); }
    else if (m.t === 'event' && m.type === 'board.item.deleted') { items.delete(m.data.id); paint(); }
    else if (m.t === 'error' && m.error) toast(`Board: ${m.error}`, 'error');
  });

  mount(root, h('div', { class: 'row', style: { padding: '8px 14px', borderBottom: '1px solid var(--border)' } }, h('a', { href: '#/boards' }, '← Boards'), h('b', null, board.name), h('span', { class: 'pill' }, board.kind), h('div', { class: 'spacer' }), h('span', { class: 'small muted' }, canEdit ? 'Double-click to edit · Alt/middle-drag or empty-drag to pan · wheel to zoom · Ctrl+V pastes images' : 'View only')), wrap);
  wrap.append(toolbar, inspector, presenceEl); root.classList.add('flush');
  paint(); setTimeout(fit, 50);
  return () => { off(); unsub(); document.removeEventListener('keydown', onKey); document.removeEventListener('paste', onPaste); root.classList.remove('flush'); };
}
