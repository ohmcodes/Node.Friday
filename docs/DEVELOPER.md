# Developer guide

## Layout
```
server.js                 entry (3 lines)
server/app.js             express app factory + start()
server/routes/*.js        auth, workspaces(+projects), issues, collab, docs, boards, chat, studio, claude
server/functions/*.js     issues, notify, boards, board-templates, automations, access, entities, presets…
server/libs/*.js          db, config, security, mailer, sms, events, ws-hub
server/middleware/auth.js cookie / bearer-token resolution
public/                   web client (ES modules, no build) — js/ helpers, screens/ pages, css/
desktop/                  Electron main + preload
mcp/                      MCP stdio server + shared tool catalogue
plugins/                  unity, unreal, blender, web-sdk
test/                     node:test suites (real HTTP/WS, in-memory DB)
```

## Run / test
```powershell
npm start            # server on :3023 (reads .env)
npm run dev          # restart on change
npm test             # all suites (~76 tests)
npm run desktop      # Electron dev
npm run dist:dir     # unpacked Windows app in dist/win-unpacked
npm run dist         # NSIS installer
```

## Adding an API endpoint
1. Put reusable rules in `server/functions/…`; keep the route thin.
2. Add a file in `server/routes/` (auto-mounted under `/api`). Use `requireAuth`, then `requireWorkspace(min)` / `requireProject(min)` from `functions/access.js`. Roles: guest < member < admin < owner.
3. Publish a domain event with `publish()` if other clients should see it live.
4. If Claude should be able to use it, add a tool in `mcp/tools.js`.
5. Add a test in `test/` using `boot()` and `newUser()`.

## Adding a screen
Create `public/screens/<name>.js` exporting `async render(root, { params, mode, path })` (return a cleanup function if you subscribe to anything) and register the route in `public/js/app.js`.

## Config (.env)
See `.env.example`. Without `SMTP_HOST` mail goes to `data/outbox/*.json`; without Twilio, texts go to `data/outbox/sms.log`.

## Database
Schema is created idempotently in `server/libs/db.js`. For a new column on an existing table add an `ALTER TABLE … ADD COLUMN` guarded by a `PRAGMA table_info` check (no migration framework yet — see SUGGESTIONS.md).

## Desktop
`desktop/main.js` picks a free port, points the server at `%APPDATA%/friday` (DB, uploads, outbox, secret key, optional `.env`), then opens a window on it. Tray menu has “Copy Claude Desktop config”. Deep links: `friday://issue/<id>`.

## Android and desktop builds
`npm run apk` builds `dist/Friday.apk` with the Android SDK and Android Studio's JDK (no Gradle). It is debug signed; for a
release set `APK_KEYSTORE` and `APK_KEYSTORE_PASS`, and raise `versionCode` in `android/app/AndroidManifest.xml`.
`npm run dist` builds the Windows installer.

## Landing page
`public/welcome.html`, `public/css/landing.css` and `public/js/landing.js`; endpoints in `server/routes/_site.js` (`GET /api/changelog`, `POST /api/contact`); tests in `test/site.test.js`. The privacy and terms text is in `public/privacy.html` and `public/terms.html`, with a short version in `welcome.html`: update them when what the server stores or sends changes. In-app links are in `public/js/links.js`; the feedback form is `.github/ISSUE_TEMPLATE/feedback.yml`.
