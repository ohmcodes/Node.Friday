# Developer guidelines (the "why" behind decisions)

Add to this file whenever a non-obvious decision is made. Newest at the bottom of each section.

## Structure
- `server.js` is 3 lines on purpose. Everything lives in `server/{routes,functions,libs,middleware}`:
  - **routes/** thin HTTP layer: parse, authorize, call functions, shape the response. Auto-mounted by `app.js` (every file default-exports a Router; add a file, get a route).
  - **functions/** business rules reused by several callers (REST, WebSocket, MCP, automations). If a rule must hold no matter who calls it (validation, notifications, activity), it belongs here, not in a route. Example: `createIssue/updateIssue`.
  - **libs/** infrastructure (db, mailer, sms, security, event bus, websocket hub).
- Frontend is vanilla ES modules, **no build step**. Trade-off: no JSX/typing, but zero toolchain, instant reload, trivial to bundle in Electron. Screens live in `public/screens`, shared helpers in `public/js`.

## Storage: `node:sqlite`
- Built into Node ≥ 22.5 (and Electron 45's Node 24), so **no native module** to rebuild for Electron/Docker/Windows. The cost: it is still "experimental" in Node; we pin `engines` and the API we use (`DatabaseSync`, `prepare().get/all/run`) is tiny, so swapping to `better-sqlite3` or Postgres is a change to `libs/db.js` only.
- JSON columns (`labels`, `custom`, `data`, `meta`) are used where the shape evolves (board items, plugin metadata). Anything we filter on frequently is a real column.

## Events
- `libs/events.js` is the single bus. Domain code calls `publish({type, workspaceId, projectId, userId, room?, data})`; subscribers (websocket hub, webhooks, automations) never import each other. Add a new reaction by subscribing, not by editing the publisher.
- Events with `room` go only to that room (board/channel). Events with `userId` + type `notification.created` or `ui.*` go only to that user's sockets. Everything else with a `workspaceId` goes to workspace members.

## Security decisions
- Sessions are HMAC-signed tokens in an `HttpOnly; SameSite=Lax` cookie. State-changing endpoints require JSON or raw bodies, which a cross-site form cannot send, so SameSite + content type is the CSRF defence. Don't add `application/x-www-form-urlencoded` endpoints without adding a CSRF token.
- Personal access tokens (`fri_…`) are stored hashed (SHA-256). A token cannot create tokens.
- 2FA: password step returns a short-lived signed **challenge**, never a session. Recovery codes are single use. SMS codes are hashed and expire in 5 minutes.
- Password reset/forgot never reveals whether an email exists.
- Uploaded files are served with `Content-Security-Policy: sandbox`, `nosniff`, and only images/video/audio are `inline`; everything else (including SVG) is a download. Don't loosen this: SVG/HTML uploads are an XSS vector.
- Markdown rendering (`public/js/ui.js: md`) escapes HTML **first** and then applies a safe subset; URLs are allow-listed. Keep escaping first when changing it.
- Guests are read-only everywhere except comments/chat in channels they were added to.

## Realtime boards
- Items are merged **field-wise** on update (`{x}` from one user and `{text}` from another both survive). Conflicts on the *same* field are last-writer-wins. If true simultaneous text editing is needed later, replace item text with a CRDT (Yjs) — the op boundary is `functions/boards.js: applyBoardOp`.
- The client applies ops optimistically, then the server broadcast reconciles. Deleting a node removes attached connectors server-side so boards never hold dangling edges.

## Notifications
- `functions/notify.js: notify()` is the only way to notify: it checks per-user per-event channel preferences (in-app/email/SMS) and never notifies the actor about their own action.
- Mail/SMS fall back to `data/outbox` when SMTP/Twilio are unconfigured so dev and tests never need credentials.

## Automations
- Rules are data, not code. A loop guard (`busy` set per issue) prevents a rule's own update from re-triggering rules on the same issue. If you add chained rules across issues, add a depth counter.

## MCP / Claude
- `mcp/tools.js` is the only tool catalogue. The stdio server and the in-app Claude panel both use it via an injected `api()` function, so a tool can never do something the user's own REST permissions would not allow.
- The MCP server has **no dependencies** (hand-rolled newline-delimited JSON-RPC). Simpler to ship inside the Electron app; revisit if we need resources/prompts/sampling.

## Testing
- `test/helper.js` boots the real app on a random port with an in-memory DB; tests use real HTTP + WebSocket. Prefer adding tests there over mocking.
- Unity/Unreal plugins can't run in CI here; `test/plugin-api.test.js` exercises the exact HTTP calls they make.

## Git
- Commit author `ohmcodes`; trailer `Co-Authored-By: Mark-Oasan`. Commit/push per green milestone. The repo has `credential.https://github.com.username=ohmcodes` so the credential manager does not prompt for an account.

## Security review round 1 (independent Opus review, all findings fixed + regression-tested in `test/security.test.js`)
- **Markdown XSS:** generated `<a>/<img>/<video>` HTML is stashed behind placeholders so later regex passes cannot re-parse attributes. Never run regex replacements over already-generated HTML.
- **SVG export:** all numeric item fields go through `num()`; the export is served with `Content-Security-Policy: sandbox`.
- **Entity access:** `accessEntity` (functions/entities.js) now enforces channel membership for private channels/DMs, so comments/reactions/attachments on messages cannot leak. Any new polymorphic entity must enforce its *own* visibility there, not just workspace membership.
- **Cross-project ids** (`cycle_id`, `milestone_id`, asset `owner_id`) are validated against the project/workspace. Do this for every new foreign-key-like field taken from a request.
- **Webhooks:** `libs/netguard.js` blocks private/loopback/link-local targets at creation and at every delivery (DNS rebinding), redirects are not followed. `ALLOW_PRIVATE_WEBHOOKS=true` opts out for trusted self-hosted setups.
- **Sessions** carry a version (`users.sv`) bumped on password change/reset, 2FA disable and `logout-all`.
- **Brute force:** per-account lockout on login (10/10min) and 2FA (5/10min) in addition to the per-IP limiter; `trust proxy` is off unless `TRUST_PROXY` is set. SMS codes use `crypto.randomInt`.
- **Known remaining:** registration still reveals whether an email exists (409). Fixing it requires an email-only "check your inbox" flow; deliberately deferred.

## Public-server decisions
- **Admin is not a role.** It has its own key, TOTP and cookie so that no bug in workspace roles can grant it. View-as sets a second cookie that only works beside the admin cookie, and writes are refused in one place (`app.js`, plus the WebSocket hub).
- **Admin TOTP is enrolled on the page**, trusting whoever holds `ADMIN_KEY` first, so deploying needs no secret copying. After that the sealed database value wins over `.env`, moving needs a current code, and an unreadable value fails closed instead of reopening setup.
- **Sign-up counters live in SQLite**, hashed by address, so restarts do not reset limits.
- **task.md sync is one way** and keyed by title path (`issues.custom.src`). Only a change in the file moves a task, so work done in Friyay is not overwritten.
- **Repository fetching talks to one host only** (`GITHUB_API_URL`): no user-supplied URL is ever requested. Local folders are read by the browser, never by the server.
- **Ports and timings are different things.** A project-wide replace of `3000` once changed the TOTP step (`30000`). Replace ports by key (`PORT`, `localhost:`), not by number.

## Who pays and who can read
- Account security mail and codes always use the server's accounts. A workspace's accounts only carry its notifications and
  invitations, without DM or mention text, and an invite sent that way does not verify the address.
- Owner-supplied SMTP hosts must resolve to public addresses (the resolved address is what we connect to), use a mail
  port and TLS. A saved password is never reused for a different host or user.

## Import, Discord, undo
- `libs/importers.js` is pure parsing; `functions/importer.js` writes. Imports are `quiet`: no notification per task.
  `custom.src` makes a re-import skip rows.
- The bot uses the HTTP interactions endpoint, so there is no gateway process. Each workspace's bot
  token is sealed in its settings, and the signing key is fetched from Discord (an owner-typed key would let them forge
  commands). Links live in `discord_accounts` per workspace, made only by the one-time code, so one owner's bot can
  never act in another workspace; the hand-typed ID in preferences is for channel mentions only.
- The channel path uses a webhook. The channel is shared, so only titles and links go there, never message text or DMs,
  and `allowed_mentions` limits pings to linked members. Only discord.com webhook URLs are accepted (SSRF).
- `public/js/history.js` records only your own changes, and undo restores only the fields you changed, so it does not
  overwrite a teammate's edit to the same item.
- External sharing is the owner's switch, checked both when creating a link and on every view. Protected workspace
  settings cannot be written through the general update, and secrets are stripped by `publicWorkspace`.
- Shared boards are rendered to an image on the server, so a visitor gets no API access and no app code. Only board
  uploads are inlined; `share_token` is stripped from every other board response.
- The Android app is a WebView on purpose: one code base. It has no push; that would need Firebase and a server sender.
- The product was renamed from Friday to Friyay! in what people see only. `FRIDAY_*` variables, `friday.db`, the Docker volume,
  cookies, `fri_` tokens, tool and skill names, plugin class names and `X-Friday-*` headers keep the old name, because
  renaming them would break existing installs, scripts and integrations.
- `/` is the landing page and `/portal` the app. Mailed and stored links stay in the `/#/…` form: the hash never reaches the
  server, so the landing page forwards it (and the desktop and Android apps, which open the root) to `/portal`. Installed apps
  and links already sent keep working. Inside the app a click handler follows such links without a reload.
- The contact form sends to `CONTACT_EMAIL` and never shows that address. Its mail subject is fixed text because the mail
  template inserts the subject into HTML unescaped.
