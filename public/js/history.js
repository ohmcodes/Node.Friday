// Undo/redo for a board. Pure (no DOM), so it can be tested in Node.
// Only your own changes are recorded, and undoing an edit restores just the fields you changed,
// so it does not wipe what someone else typed into the same item meanwhile.
const META = ['id', 'board_id', 'kind', 'z', 'updated_at'];
const dataOf = (item) => Object.fromEntries(Object.entries(item).filter(([k, v]) => !META.includes(k) && v !== undefined));
const copy = (item) => (item ? structuredClone(item) : null);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

export function createHistory(items, send, limit = 100) {
  const undo = [], redo = [];
  let group = null;
  const push = (changes) => { if (!changes.length) return; undo.push(changes); if (undo.length > limit) undo.shift(); redo.length = 0; };

  /** Remember one change (before/after snapshots; null = did not exist). */
  function record(id, before, after) {
    const change = { id, before: copy(before), after: copy(after) };
    if (same(change.before, change.after)) return;
    if (group) group.push(change); else push([change]);
  }
  /** Everything recorded inside fn() is undone as one step. */
  function batch(fn) {
    if (group) return fn();
    group = [];
    try { return fn(); } finally { const done = group; group = null; push(done); }
  }

  function restore(id, from, to) {
    const current = items.get(id);
    if (!to) { if (current) { items.delete(id); send({ op: 'delete', id }); } return; }
    if (!current) {
      if (from) return; // someone else deleted it; do not bring it back for an edit
      items.set(id, copy(to)); send({ op: 'add', id, kind: to.kind, z: to.z, data: dataOf(to) }); return;
    }
    const data = {};
    for (const k of new Set([...Object.keys(dataOf(from)), ...Object.keys(dataOf(to))])) {
      if (same(from[k], to[k])) continue;
      if (to[k] === undefined) { delete current[k]; data[k] = null; } else current[k] = data[k] = structuredClone(to[k]);
    }
    const op = { op: 'update', id, data };
    if (from.z !== to.z) current.z = op.z = to.z;
    send(op);
  }
  function step(source, target, backwards) {
    const changes = source.pop();
    if (!changes) return false;
    for (const c of backwards ? [...changes].reverse() : changes) restore(c.id, backwards ? c.after : c.before, backwards ? c.before : c.after);
    target.push(changes);
    return true;
  }
  return { record, batch, undo: () => step(undo, redo, true), redo: () => step(redo, undo, false), canUndo: () => undo.length > 0, canRedo: () => redo.length > 0 };
}
