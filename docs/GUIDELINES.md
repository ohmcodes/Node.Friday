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
