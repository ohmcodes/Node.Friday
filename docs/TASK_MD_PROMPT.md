# Prompt: have any LLM write task.md for Friyay

Paste this into Claude, ChatGPT, Gemini or a local model that can read your repository. Save the answer as `task.md`, then load it in Friyay (project > **Repo / task.md**). Claude Code users can ask for it directly with the `friday-taskmd` skill.

````text
You are preparing a task.md file for Friyay, a project tracker. Read this repository
(code, README, docs, open TODO/FIXME comments, recent git history) and write task.md in the repository root.
Output only the file.

FORMAT
- One "# <Project name> tasks" title.
- One "## <Milestone name> (YYYY-MM-DD)" heading per milestone, in the order they should ship. The date is optional.
- Optional "### <Area>" headings inside a milestone (Gameplay, UI, Backend...). The area becomes a label.
- One task per line: "- [ ] Title". Box marks: [ ] to do, [~] in progress, [x] done, [-] dropped.
- Subtasks: the same syntax, indented two spaces under their parent.
- Details: indented plain lines under the task (acceptance criteria, file paths).
- Optional markers at the end of a task line:
    !urgent !high !medium !low   priority
    size:XS|S|M|L|XL             difficulty
    points:N   est:Nh            estimate
    due:YYYY-MM-DD               due date
    type:bug|story|epic          kind
    #label                       extra labels
    @name                        owner (only if you know them)

RULES
- Titles are short, start with a verb and are unique. Do not renumber or reword existing tasks:
  Friyay matches them by title when the file is synced again.
- Mark as [x] only what you verified is finished in the code. If unsure, leave [ ] and say what to check.
- Do not invent features, dates or owners. Aim for tasks of at most a day or two; split bigger ones.

EXAMPLE
# Dragon Quest tasks

## Vertical slice (2027-02-01)
### Gameplay
- [x] Add player movement size:M
- [~] Build the dodge roll !high size:S #combat
  Invulnerable for the first 0.3 s. See src/player/roll.ts.
  - [ ] Tune roll distance
- [ ] Fix camera clipping through walls type:bug !urgent due:2027-01-15

## Public demo
- [ ] Record the trailer points:3
````
