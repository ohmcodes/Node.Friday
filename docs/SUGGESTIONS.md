# Suggestions: things you didn't ask for (and what happened to each)

Legend: ✅ implemented · 🧪 written but not verifiable here · 🗺️ not yet — recommended next

## Added beyond your brief
| # | Idea | Status |
|---|---|---|
| 1 | **Bug intake from engines/web** (screenshot + log + scene + platform → task) — the highest-value studio feature | ✅ API + Unity 🧪 Unreal 🧪 Blender ✅ web SDK |
| 2 | **Asset pipeline tracker** (concept → … → approved) with owner notifications, driven from Blender | ✅ |
| 3 | **Build/playtest log** with failure alerts and auto-bug; Unity build hook | ✅ / 🧪 |
| 4 | **GitHub integration**: commits/PRs mentioning `GAME-12` comment on the task; merged "fixes GAME-12" PR closes it | ✅ |
| 5 | **Due-soon alerts** and **daily/weekly email digests** (scheduler) | ✅ |
| 6 | **CSV import** (Plane/ClickUp/Trello exports) and **full workspace JSON export/backup** | ✅ |
| 7 | **Storyboard animatic** playback + print sheet; flowchart auto-layout + SVG export; board → tasks | ✅ |
| 8 | **Command palette (Ctrl+K)**, global search, saved filters | ✅ |
| 9 | **Signed outbound webhooks** (Discord/Slack relays, CI) | ✅ |
| 10 | **Audit log**, rate-limited auth, hashed API tokens, upload sandboxing | ✅ |
| 11 | **Desktop extras**: tray, native toasts for notifications, `friday://` deep links, "Copy Claude Desktop config" | ✅ |
| 12 | **Claude can navigate the live UI** (`friday_open_in_app`) | ✅ |
| 13 | **Doc templates** (GDD, tech spec, art bible, level design, post-mortem, release checklist) | ✅ |
| 14 | CLAUDE.md template so Claude Code in game repos uses Friyay | ✅ `docs/templates/CLAUDE.md.template` |

## Recommended next (not built)
1. **Perforce / Plastic SCM / Git LFS** integration (many studios don't use GitHub): changelist descriptions → task comments, same as the GitHub hook. Plastic/Perforce triggers can call a small webhook.
2. **Godot plugin** (GDScript editor plugin) — the HTTP contract is already there (`docs/PLUGIN_API.md`).
3. **True collaborative text editing** (CRDT/Yjs) for docs and board text; today it is last-writer-wins per field with a conflict warning for docs.
4. **Playtest feedback forms** with video upload + tagging, survey results rolled into tasks.
5. **Design-pillar scoring** on tasks ("does this serve pillar 2?") and a pillar dashboard.
6. **Capacity planning** (vacation calendar, per-person velocity) building on `/workload` and `/velocity`.
7. **Asset previews**: glTF/FBX thumbnails in the pipeline (render server-side or from Blender), image diff for art review with pin-comments.
8. **Mobile PWA** (manifest + offline cache) — the UI is already responsive enough for a first pass.
9. **SSO** (Google/Microsoft/Okta SAML/OIDC) and per-project guest scoping (today guests are workspace-wide read-only).
10. **Real database option** (Postgres) behind `libs/db.js` for hosted multi-tenant installs; migrations framework.
11. **Code signing + auto-update** for the Windows installer (needs a certificate; `electron-updater` config) and a proper app icon.
12. **i18n scaffold** and an accessibility pass (focus rings, ARIA on the canvas toolbar, keyboard-only board editing).
13. **Slack/Discord bridge** (webhook → channel mirroring both ways).
14. **Time-based Claude routines**: nightly "what's blocked?" summary posted to #general using the MCP tools.

## Known limitations
- Docker files are untested (no Docker on the dev machine); the Dockerfile is simple and CI builds it.
- Unity/Unreal plugins are not compiled in this repo; Blender add-on only syntax-compiled. The server side of every call they make is tested.
- SMTP/Twilio/Anthropic are exercised only against local fakes/outboxes — real credentials were not available.
- The Windows installer is unsigned and uses the default Electron icon.
