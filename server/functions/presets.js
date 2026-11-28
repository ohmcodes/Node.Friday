// Status presets. A status = { id, name, category, color, wip? }.
// Categories: backlog | todo | started | review | qa | done | cancelled
const s = (id, name, category, color, wip) => ({ id, name, category, color, ...(wip ? { wip } : {}) });

export const STATUS_PRESETS = {
  game: [
    s('backlog', 'Backlog', 'backlog', '#7b8094'),
    s('concept', 'Concept', 'todo', '#60a5fa'),
    s('greybox', 'Greybox', 'started', '#38bdf8'),
    s('production', 'Production', 'started', '#a78bfa'),
    s('polish', 'Polish', 'review', '#f59e0b'),
    s('qa', 'QA', 'qa', '#fb7185'),
    s('shipped', 'Shipped', 'done', '#34d399'),
    s('cancelled', 'Cancelled', 'cancelled', '#475569'),
  ],
  web: [
    s('backlog', 'Backlog', 'backlog', '#7b8094'),
    s('todo', 'Todo', 'todo', '#60a5fa'),
    s('in_progress', 'In Progress', 'started', '#a78bfa'),
    s('review', 'In Review', 'review', '#f59e0b'),
    s('qa', 'QA', 'qa', '#fb7185'),
    s('done', 'Done', 'done', '#34d399'),
    s('cancelled', 'Cancelled', 'cancelled', '#475569'),
  ],
  art: [
    s('backlog', 'Backlog', 'backlog', '#7b8094'),
    s('concept', 'Concept', 'todo', '#60a5fa'),
    s('modeling', 'Modeling', 'started', '#a78bfa'),
    s('rigging', 'Rigging/Anim', 'started', '#818cf8'),
    s('engine', 'Engine Import', 'review', '#f59e0b'),
    s('approved', 'Approved', 'done', '#34d399'),
  ],
};

export const DIFFICULTIES = ['XS', 'S', 'M', 'L', 'XL'];
export const PRIORITIES = ['none', 'low', 'medium', 'high', 'urgent'];
export const CATEGORIES = ['backlog', 'todo', 'started', 'review', 'qa', 'done', 'cancelled'];
