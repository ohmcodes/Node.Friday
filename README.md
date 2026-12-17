# <img src="public/img/logo.svg" alt="" width="40" align="top"> Friyay!

**One workspace for game studios and web teams** — tasks & sprints (Plane/ClickUp), infinite boards, flowcharts & storyboards (Miro), team chat (Slack) — with **Claude built in**: chat with Claude Desktop and it works inside Friyay, live.

Runs as a **web app**, a **Windows desktop app** (Electron), or in **Docker**. Plugins for **Unity**, **Unreal Engine 5**, **Blender** and **any website**.

![Friyay! task board for a game project](public/img/screen-tasks.png)

| Boards | Chat | Dashboard |
| --- | --- | --- |
| ![Boss fight flowchart](public/img/screen-board.png) | ![Team chat](public/img/screen-chat.png) | ![Dashboard](public/img/screen-dashboard.png) |

[Discord](https://discord.gg/EPaVUcANm2) · [Give feedback](https://github.com/ohmcodes/Node.Friyay/issues/new?template=feedback.yml)

## Highlights
- **Work management:** custom statuses (game presets: Concept → Greybox → Production → Polish → QA → Shipped), cycles/sprints, milestones, roadmap/timeline/calendar/kanban/list, difficulty (XS–XL) + story points + estimates, time tracking, blockers, subtasks, automations, webhooks.
- **Game-studio layer:** asset pipeline tracker, build/playtest log, bug intake from engines (screenshot + log + scene + platform), GDD/tech-spec/art-bible/level-design/release-checklist templates.
- **Visual tools:** whiteboard, **flowchart** (auto-layout, SVG export), **storyboard** (frames, shots, camera, dialogue, animatic playback, print), mind map, level flow; realtime cursors; board → tasks.
- **Chat:** channels, DMs, threads, reactions, `@mentions`, `#KEY-12` task unfurls, unread badges, typing, search.
- **Collaboration:** paste screenshots (Ctrl+V), drop videos/files, threaded comments, `@tagging`, notifications by in-app, **email** and **text (SMS)**.
- **Security:** registration + email verification, **2FA** (authenticator app, SMS, recovery codes), roles (owner/admin/member/guest), personal access tokens, audit log, rate limits.
- **Theming:** light/dark/system, 8 accent presets + custom color, 8 named themes (Nord, Dracula, Midnight, Solarized, Paper, Terminal, High-contrast…).
- **Claude:** MCP server with 30+ tools for Claude Desktop / Claude Code, in-app Claude panel, and live UI navigation when Claude acts.

## Quick start
Requires Node 22.13+ (24 recommended).

```powershell
npm install
copy .env.example .env      # set APP_SECRET at least
npm start                   # http://localhost:3023 (app: /portal)
```

Desktop app: `npm run desktop` (dev) · `npm run dist` (Windows installer in `dist/`).
Docker: `docker compose up -d --build` (set `APP_SECRET` in `.env`).
Tests: `npm test`.

Without SMTP/Twilio configured, emails and texts are written to `data/outbox/` so everything works offline.

## Landing page
`/` is the public page, `/portal` is the app and `/admin` is the maintainer console. Old `/#/…` links and the desktop and Android apps are passed on to `/portal`.

Pasting the address into Discord or social media shows a preview image. That needs `BASE_URL` set to your public https address. Set `CONTACT_EMAIL` in `.env` to choose where the contact form is delivered.

## Connect Claude Desktop
1. In Friyay: **Settings → Claude & API → Create token**.
2. Add the MCP server (see `docs/CLAUDE_INTEGRATION.md`).
3. Ask Claude: *“Create a flowchart for the boss fight, then turn each step into tasks and open it.”*

## Docs
[User guide](docs/USER_GUIDE.md) · [Developer guide](docs/DEVELOPER.md) · [Guidelines / decisions](docs/GUIDELINES.md) · [Plugin API](docs/PLUGIN_API.md) · [Claude integration](docs/CLAUDE_INTEGRATION.md) · [Features](FEATURES.md) · [Changelog](CHANGELOG.md) · [Suggestions & roadmap](docs/SUGGESTIONS.md) · [Progress / handoff](docs/PROGRESS.md)

## License
See [LICENSE](LICENSE).

## More
- [Public hosting and the maintainer console](docs/ADMIN.md)
- [Load tasks from a repository: prompt for any LLM](docs/TASK_MD_PROMPT.md)
- [Claude skills and the Python board tool](docs/CLAUDE_INTEGRATION.md)

## Apps and imports
`npm run apk` (Android), `npm run dist` (Windows). Import from Trello, ClickUp, Jira, Asana, Linear, Monday, Notion, Plane,
Miro and Slack in Settings > Import. Discord and backups: see [docs/USER_GUIDE.md](docs/USER_GUIDE.md) and [docs/ADMIN.md](docs/ADMIN.md).
