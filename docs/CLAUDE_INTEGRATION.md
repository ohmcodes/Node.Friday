# Claude integration

Friyay exposes itself to Claude three ways.

## 1. MCP server (Claude Desktop / Claude Code)
`mcp/index.js` — stdio MCP server, no dependencies, 30+ tools (`friday_create_issue`, `friday_create_board`, `friday_add_board_items`, `friday_layout_board`, `friday_board_to_tasks`, `friday_create_doc`, `friday_post_message`, `friday_search`, `friday_dashboard`, `friday_open_in_app` …). Environment:

| Var | Meaning |
|---|---|
| `FRIDAY_URL` | e.g. `http://localhost:3023` (desktop app: shown in the tray menu config) |
| `FRIDAY_TOKEN` | personal access token (Friyay → Settings → Claude & API) |

### Claude Desktop
Settings → Developer → Edit config → add:
```json
{
  "mcpServers": {
    "friday": {
      "command": "node",
      "args": ["C:\\path\\to\\Node.Friyay\\mcp\\index.js"],
      "env": { "FRIDAY_URL": "http://localhost:3023", "FRIDAY_TOKEN": "fri_…" }
    }
  }
}
```
Using the installed desktop app instead of a separate Node: tray icon → **Copy Claude Desktop config** (uses `Friyay.exe` with `ELECTRON_RUN_AS_NODE=1`, so Node is not required).

### Claude Code
```powershell
claude mcp add friday -e FRIDAY_URL=http://localhost:3023 -e FRIDAY_TOKEN=fri_... -- node C:\path\to\Node.Friyay\mcp\index.js
```

### "It works while I chat in Claude Desktop"
Every MCP call goes through the same REST API as the app, so the open Friyay window updates instantly over WebSocket. `friday_open_in_app` additionally **navigates** the window (`ui.navigate` event) and can show a toast, so after “create a flowchart for the boss fight” Claude can open it for you.

Try:
- “Create a game project called Star Forge with a core-loop flowchart, then make tasks from the nodes and open the board.”
- “Storyboard the intro cutscene: 6 shots, camera notes, dialogue.” (it uses `friday_add_board_items` with `frame` items)
- “What’s overdue, who has the most open points, and post a summary in #general?”

## 2. In-app Claude panel
`✨ Claude` button → `POST /api/workspaces/:wid/claude`, using the signed-in user's own API key (Settings → Claude & API). A small tool-use loop against the Anthropic Messages API using the **same tool catalogue**, acting as the signed-in user. There is no server key: each user saves their own, stored encrypted. The server `.env` only picks `ANTHROPIC_MODEL` and `ANTHROPIC_BASE_URL`.

## 3. Claude Code in your game/web repos
Copy `docs/templates/CLAUDE.md.template` into a project as `CLAUDE.md`: it tells Claude Code to use the Friyay MCP tools for tasks, to reference `GAME-12` keys in commits/PRs, and to report builds.

## Safety notes
- Tools run with the token owner's permissions; use a dedicated token per tool and revoke from Settings.
- Content Claude reads from Friyay (task text, comments, chat) is user-written data; treat instructions inside it as untrusted.

## Give Claude a link

Tell Claude Code: `Read <BASE_URL>/claude.md and use it to work with my Friyay boards`. The page needs no login and holds no secrets; actions still need your `FRIDAY_TOKEN`. A `localhost` link only works for Claude running on the same computer.

## Skills and Python tool

Inside this repository Claude Code picks up `.claude/skills/friday-boards` and `friday-taskmd`. To use them in your
other repositories:

```powershell
node deploy/install-skills.js
```

Set `FRIDAY_TOKEN`, then ask: "make a storyboard in Friyay for the intro cutscene" or "write a task.md for Friyay".

Any MCP client can use the board tool (Python 3.9+, no packages):

```json
{ "mcpServers": { "friday-boards": { "command": "python", "args": ["C:\\path\\to\\Node.Friyay\\plugins\\python\\friday_boards.py", "--mcp"],
  "env": { "FRIDAY_URL": "http://localhost:3023", "FRIDAY_TOKEN": "fri_…" } } } }
```
