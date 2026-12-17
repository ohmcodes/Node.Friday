# Features

Legend: ✅ done & tested · 🧪 written, not runnable on the dev machine · 🗺️ planned (see docs/SUGGESTIONS.md)

## Accounts & security
- ✅ Register, email verification, login/logout, password reset
- ✅ 2FA: TOTP authenticator app, SMS codes, single-use recovery codes
- ✅ Roles: owner / admin / member / guest (read-only + comments)
- ✅ Personal access tokens (MCP, plugins), audit log, rate limiting
- ✅ Admin console 2FA: one-time QR setup on screen, move to another device, reset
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
- ✅ In-app Claude panel (each user adds their own API key)

## Apps & plugins
- ✅ Web app, Windows desktop app (Electron; tray, deep links `friday://`, native notifications)
- 🧪 Docker image/compose (Docker not installed on the dev machine)
- 🧪 Unity UPM package, Unreal 5 plugin (C++), Blender add-on (compiles), ✅ web SDK (tested)

## Public hosting
- ✅ Sign-up limits and modes, email verification, storage and workspace caps (docs/ADMIN.md)
- ✅ Maintainer console: deploy key + 2FA, view-as, ban, delete, admin log

## Repo, boards and Claude skills
- ✅ GitHub link or local folder → task.md preview, import, re-sync; prompt for other LLMs
- ✅ Boards: paste/drop images and text, notes, resize, 23 templates, images in SVG export
- ✅ Python board tool / MCP server (`plugins/python`), `friday-boards` and `friday-taskmd` skills

## Each workspace brings its own accounts
- ✅ Email (SMTP) and texts (Twilio) set by the owner; Claude key per user; Discord bot and webhook per workspace

## Import, Discord and apps
- ✅ Import tasks from Trello (JSON) and CSV from ClickUp, Jira, Asana, Linear, Monday, Notion, Plane; preview, no duplicates on re-import
- ✅ Miro CSV to sticky-note board; Slack export to channels
- 🧪 Discord bot per workspace (owner connects it): `/friday` commands and private DM notifications
- 🧪 Maintainer's admin bot: new sign-up alerts, `/friday-admin stats` and `user` (read-only)
- ✅ Discord: notifications that @mention you, and "Send to Discord" on tasks (channel webhook)
- 🧪 Desktop app can connect to a hosted server (tray > Server…)
- 🧪 Android APK (`npm run apk`), builds and signs; not yet run on a device

## Safety and boards
- ✅ Scheduled backups of database and uploads; optional CAPTCHA (Turnstile) and upload virus scan
- ✅ Share a board by read-only link (anyone with the link, or public), no account needed
- ✅ Board undo/redo, Shift+drag multi-select, move / duplicate / delete together

## Landing page
- ✅ `/` (app at `/portal`, console at `/admin`): about, features, security, live changelog, FAQ, privacy, terms; light/dark; works on phones
- ✅ Terms of Service and Privacy Policy pages; Discord, contact and GitHub feedback links on the site and in the app
- ✅ Contact form, mailed to `CONTACT_EMAIL` (rate limited, honeypot, optional CAPTCHA)

## Theming
- ✅ Light/dark/system, 8 accent presets + custom color, 8 named themes, saved to the account
