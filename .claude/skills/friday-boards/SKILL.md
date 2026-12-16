---
name: friday-boards
description: Create and edit boards in the Friyay app - whiteboard, flowchart, storyboard, mind map, level flow - with sticky notes, shapes, shot frames, images and connectors, and turn them into tasks. Use when the user asks to put something on a Friyay board, draw a flow or storyboard in Friyay, brainstorm onto sticky notes, or add an image or note to a board.
---

# Friyay boards

Drive the running Friyay server with `friday_boards.py` (Python standard library only). It ships next to this file
when installed globally; inside the Friyay repo it is `plugins/python/friday_boards.py`.

If `boards_*` or `friday_*` MCP tools are already connected, use those instead of the command line.

## Setup check

- `FRIDAY_URL` defaults to `http://localhost:3023`.
- `FRIDAY_TOKEN` must be set. If it is missing, ask the user to create one in Friyay under Settings > Claude & API
  and set it as an environment variable themselves. Never print it or write it into a file in a repository.
- Do not start a second server. If Friyay is unreachable, tell the user.

## Use

```bash
python plugins/python/friday_boards.py --list                      # every command and its arguments
python plugins/python/friday_boards.py list_workspaces
python plugins/python/friday_boards.py list_templates
python plugins/python/friday_boards.py create_board '{"workspaceId":"W","name":"Boss fight","kind":"flowchart"}'
```

For anything beyond a few items, write a short script and use `build_board`, which also sidesteps shell quoting:

```python
import sys; sys.path.insert(0, "plugins/python")
from friday_boards import Friyay
f = Friyay()
ws = f.list_workspaces()[0]["id"]
board = f.create_board(ws, "Onboarding flow", kind="flowchart")["board"]
f.build_board(board["id"],
    nodes=[{"key": "a", "kind": "shape", "text": "Open app", "shape": "ellipse"},
           {"key": "b", "kind": "shape", "text": "Signed in?", "shape": "diamond"}],
    edges=[{"from": "a", "to": "b"}], layout="LR")
f.open_in_app(board["id"])
```

## Choosing

| Want | kind | items |
|---|---|---|
| Brainstorm, mood board, notes | whiteboard | sticky, text, image |
| Process, state machine, dialogue | flowchart | shape + connectors, then auto-layout |
| Cutscene, trailer | storyboard | frame (index order, shot, camera, seconds) |
| Ideas around a centre | mindmap | shape + connectors |
| Level beats | levelflow | shape + connectors |

Prefer a template (`list_templates`) when one fits, then edit its items (`get_board`, `update_item`).
Space sticky notes about 180 units apart and shapes about 220 so nothing overlaps.

## Rules

- Ask which workspace when there is more than one and the request does not say.
- Ask before deleting items or a board the user did not ask you to remove.
- Finish with `open_in_app` and tell the user the board name.
