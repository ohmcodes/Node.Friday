# Plugin / integration API

All plugins use the normal REST API with a **personal access token** (`Authorization: Bearer fri_…`). Create one in Friyay → Settings → Claude & API. A token acts as its owner, so use a dedicated account/role for shared build machines. JSON in, JSON out; errors are `{ "error": "message" }`.

| Need | Call |
|---|---|
| Who am I / workspaces | `GET /api/auth/me` |
| Projects | `GET /api/workspaces/:wid/projects` |
| List tasks | `GET /api/projects/:pid/issues?status=&assignee=&q=&limit=` |
| Create task | `POST /api/projects/:pid/issues` `{title, description?, status?, priority?, difficulty?, points?, assignee_id?, labels?}` |
| Find by key | `GET /api/issues/by-key/GAME-12` |
| **Bug report** | `POST /api/projects/:pid/bug-report` `{title, description?, severity: low\|medium\|high\|critical, engine?, platform?, buildVersion?, scene?, log?, screenshotBase64?}` → 201 `{issue, attachment}` |
| Upload file to task | `POST /api/attachments?entityType=issue&entityId=<id>&filename=x.png` raw body, `Content-Type: image/png` (also video/mp4, webm, pdf, zip, glb…) |
| Build result | `POST /api/projects/:pid/builds` `{version, platform, engine, status: building\|passed\|failed\|released, notes?, createIssue?}` |
| Assets | `GET/POST /api/projects/:pid/assets`, `PATCH /api/assets/:id` `{stage, kind, meta, path}` |
| Chat message | `POST /api/channels/:id/messages` `{body}` |
| Live events | WebSocket `/ws?token=fri_…` then `{"t":"sub","room":"board:<id>"}` |
| Webhooks (outbound) | `POST /api/workspaces/:wid/webhooks` — deliveries are signed `X-Friday-Signature: sha256=<hmac of body>` |

## Severity → priority
`critical → urgent`, `high → high`, `medium → medium`, `low → low`. Issues get labels `bug` + engine name and `kind: "bug"`.

## Unity (`plugins/unity`)
Install via *Package Manager → Add package from disk → plugins/unity/package.json* (or a git URL with `?path=/plugins/unity`).
1. `Assets → Create → Friyay → Settings` (URL, token, project id). **Do not commit the token**; add the asset to `.gitignore`.
2. `Window → Friyay`: list/create tasks, report a bug with a screenshot.
3. Add `FridayBugReporter` to a bootstrap object for in-game reports (F8 by default; log + screenshot + scene + platform attached).
4. `FridayBuildHook` posts every build result automatically; failed builds notify admins and open a bug.

## Unreal Engine 5 (`plugins/unreal`)
Copy `plugins/unreal` to `<Project>/Plugins/Friday`, regenerate project files, build. Project Settings → Plugins → Friyay: URL, token, project id.
- Blueprint: *Get Game Instance Subsystem → Friyay Subsystem → Report Bug / Create Task / Report Build*.
- Console: `Friyay.Bug "Title" "details"`, `Friyay.Task "Title"`, `Friyay.Build passed "notes"`.
- Needs `Token` kept out of source control (use `Config/DefaultGame.ini` overrides per machine or CI secrets).
- **Status:** written against UE 5 APIs but not compiled in this repo's CI (no Unreal install). Expect to fix small API drift on first build; the HTTP contract is covered by tests.

## Blender (`plugins/blender/friday_blender`)
Zip the `friday_blender` folder → *Edit → Preferences → Add-ons → Install*. Set URL/token/project id in the add-on preferences. In the 3D viewport press `N` → *Friyay* tab:
- **Push asset status:** creates/updates an asset (by object name) with stage, kind, polycount, file path.
- **Link task:** stores `friday_task` on the object. **Upload viewport render** attaches a preview to the task.
- **Report bug.**

## Web SDK (`plugins/web-sdk/friday-bug-reporter.js`)
```html
<script src="friday-bug-reporter.js"></script>
<script>FridayReporter.init({ url: 'https://friday.example.com', token: 'fri_…', projectId: '…', buildVersion: '1.4.0' });</script>
```
Shows a “Report bug” button; captures console + uncaught errors; screenshot if `html2canvas` is loaded. For public sites route through your own proxy rather than shipping a token to browsers.
