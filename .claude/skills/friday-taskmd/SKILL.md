---
name: friday-taskmd
description: Write or update a repository's task.md so the Friday app can import it as tasks with milestones, subtasks, priority and status. Use when the user asks to create task.md for Friday, export their backlog or TODOs for Friday, or sync a project's progress into Friday.
---

# task.md for Friday

Read the repository (README, docs, TODO/FIXME comments, recent git history, existing task or roadmap files), then
write `task.md` in the repository root. If one exists, update it in place.

## Format

```markdown
# <Project> tasks

## <Milestone> (YYYY-MM-DD)
### <Area>
- [ ] Verb-first title !high size:M #label type:bug due:YYYY-MM-DD
  Indented plain lines are the description.
  - [ ] Subtask
```

- Boxes: `[ ]` to do, `[~]` in progress, `[x]` done, `[-]` dropped.
- Markers (all optional): `!urgent !high !medium !low`, `size:XS..XL`, `points:N`, `est:Nh`, `due:`, `type:bug|story|epic`, `#label`, `@name`.
- A `##` heading that is a status word (Backlog, Todo, In Progress, Review, QA, Done) sets status instead of a milestone.

## Rules

- Friday matches tasks by title on each sync: keep existing titles exactly, change only boxes and details.
- Mark `[x]` only for work you verified in the code. Do not invent features, dates or owners.
- Then tell the user: in Friday open the project, tab **Repo / task.md**, and choose the folder, or link the GitHub
  repository (commit and push first if they want the GitHub route; do not push without being asked).
