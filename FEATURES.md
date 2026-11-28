# Features

Legend: ✅ done & tested · 🧪 written, not runnable on the dev machine · 🗺️ planned (see docs/SUGGESTIONS.md)

## Accounts & security
- ✅ Register, email verification, login/logout, password reset
- ✅ 2FA: TOTP authenticator app, SMS codes, single-use recovery codes
- ✅ Roles: owner / admin / member / guest (read-only + comments)
- ✅ Personal access tokens (MCP, plugins), audit log, rate limiting
- ✅ Multiple workspaces per user, invites by email (and during registration)

## Work management
- ✅ Tasks with custom statuses per project (game / web / art presets), priority, **difficulty XS–XL**, story points, estimates, time spent, labels, assignee, dates
- ✅ Subtasks, blocks/relates/duplicates links, comments (threaded, reactions, resolve), activity log
- ✅ Views: Kanban (drag & drop), List, Calendar, Timeline, Roadmap
- ✅ Cycles/sprints (start, complete with rollover), velocity, workload, milestones
- ✅ Saved filters, global search, Ctrl+K command palette
- ✅ Automations (status change → assign / comment / set field), outbound signed webhooks

## Game-studio layer
- ✅ Asset pipeline (concept → modeling → texturing → rigging → animation → engine import → QA → approved)
- ✅ Build log with failure alerts (+ auto bug), dashboard (open/bugs/overdue/last build)
- ✅ Bug intake from Unity / Unreal / Blender / web with screenshot + log + scene + platform
- ✅ Doc templates: GDD, tech spec, art bible, level design, retro, post-mortem, release checklist, meeting notes

## Boards
- ✅ Whiteboard, flowchart, storyboard, mind map, level flow; templates (core loop, level flow, bug triage, story arc, cutscene storyboard)
- ✅ Realtime sync + presence + cursors, pan/zoom, draw, stickies, shapes, connectors, paste images
- ✅ Flowchart auto-layout, SVG export, storyboard print + **animatic playback**, board → tasks

## Chat & notifications
- ✅ Channels (public/private), DMs, threads, reactions, mentions, `#KEY-12` unfurl, search, unread counts, typing
- ✅ Paste screenshots / drop video & files anywhere (comments, chat, docs, boards)
- ✅ Per-event notification preferences over in-app / email / text

## Claude
- ✅ MCP stdio server with 30+ tools; works with Claude Desktop and Claude Code
- ✅ Live UI: Claude actions stream to the open app and can navigate it (`friday_open_in_app`)
- ✅ In-app Claude panel (needs `ANTHROPIC_API_KEY`)

## Apps & plugins
- ✅ Web app, Windows desktop app (Electron; tray, deep links `friday://`, native notifications)
- 🧪 Docker image/compose (Docker not installed on the dev machine)
- 🧪 Unity UPM package, Unreal 5 plugin (C++), Blender add-on (compiles), ✅ web SDK (tested)

## Theming
- ✅ Light/dark/system, 8 accent presets + custom color, 8 named themes, saved to the account
