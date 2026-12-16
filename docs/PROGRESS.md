# Friyay progress (resume here)

Read this first after any interruption (usage limit, reboot). Everything below is committed to `origin/main`.

## Status: M1–M9 first pass complete — 76 automated tests passing (`npm test`)

| Milestone | State |
|---|---|
| M1 auth, 2FA (TOTP+SMS), workspaces, roles, invites, tokens | ✅ |
| M2 tasks, cycles, milestones, comments, attachments (paste/video), activity, notifications | ✅ |
| M3 studio layer: assets, builds, bug intake, docs templates, dashboard, search, automations, webhooks | ✅ |
| M4 boards: whiteboard / flowchart / storyboard, realtime, layout, exports | ✅ |
| M5 chat: channels, DMs, threads, unfurls, SMS/email notifications | ✅ |
| M6 Claude: MCP server (30+ tools), in-app panel, live UI navigation | ✅ |
| M7 plugins: Unity, Unreal, Blender, web SDK | ✅ written (engine builds not verifiable here) |
| M8 Electron app + installer, Docker, CI | ✅ app + `dist/Friday-Setup-0.1.0.exe` built locally; Docker untested |
| M9 extras: GitHub hook, CSV import, export, scheduler/digests, themes | ✅ — see docs/SUGGESTIONS.md |

## How to verify quickly
```powershell
npm install
npm test                          # 76 tests
npm start                         # http://localhost:3023  (register, then explore)
npm run desktop                   # Electron
npm run dist                      # installer in dist/ (unsigned)
```

## Environment notes
- Node 24; uses built-in `node:sqlite` (no native modules).
- Git push uses the Windows credential manager; this repo has `credential.https://github.com.username=ohmcodes` so it never asks which account.
- Commits: author `ohmcodes <ohmcodes@gmail.com>`, trailer `Co-Authored-By: Mark-Oasan <markoasan@gmail.com>`.

## If a usage limit interrupts work
Continue from "Next" below. Keep commits small and tests green.

## Next (ordered)
1. Run the app in a browser and dogfood: create a project, tasks, a flowchart, a storyboard; fix UI papercuts (the UI was smoke-tested in the browser pane, not exhaustively).
2. Replace the default Electron icon (add `build/icon.ico`) and set up code signing/auto-update.
3. Try Docker: `docker compose up --build` (needs `APP_SECRET` in `.env`).
4. Build the Unity/Unreal plugins in real projects and fix API drift.
5. Pick items from "Recommended next" in docs/SUGGESTIONS.md.
