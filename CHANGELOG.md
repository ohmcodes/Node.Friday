# Changelog

## Unreleased
- **Terms of Service** (`/terms`) and **Privacy Policy** (`/privacy`) pages, linked from the site, the app and the sign-up form
- **Discord, feedback and contact links** on the site, sign-in screens and app sidebar; feedback opens a GitHub issue form
- Fixed `deploy/admin-setup.js` failing with "Cannot find module" when no packages are installed
- `docker compose up -d` now rebuilds the image, so updates and new packages are picked up
- **Admin 2FA setup on screen:** `/admin` shows a QR code once after you enter the key; **Move 2FA** transfers it to another device; `deploy/admin-setup.js --reset` for a lost one
- **Friday is now Friyay!** with a new logo and icons; settings, data, tokens and tool names are unchanged
- **Link previews:** pasting the site address into Discord or social media shows a card with an image
- Screenshots on the landing page and in the README
- **Landing page** at `/`, the app at `/portal`, the maintainer console at `/admin`: about, features, security, changelog, FAQ, contact form, privacy and terms, light and dark; old `/#/…` links still work
- **Public sign-up:** rate and volume limits, honeypot, disposable-mail block, invite-only/closed modes, storage and workspace caps, `Secure` cookies on HTTPS
- **Email verification fixed:** `REQUIRE_EMAIL_VERIFY` is now enforced everywhere; "check your email" and resend screens; password reset also verifies; hand-copied invite links no longer count as verified
- **Maintainer console** at `/admin` (deploy key + 2FA): inspect users, read-only view-as, delete files, ban, delete
- **Repo / task.md:** link a GitHub repository or pick a folder, preview, import and re-sync; prompt for other LLMs
- **Boards:** paste/drop images at the cursor, paste text as notes, double-click to add a note, resize, attach notes, wrapped text, images in SVG export; 15 more templates
- **Claude panel uses each user's own API key** (encrypted); the server `ANTHROPIC_API_KEY` is no longer read
- **Claude link:** `/claude.md` gives any Claude the skills and the board tool
- **Claude:** `friday-boards` and `friday-taskmd` skills; Python board tool that is also an MCP server
- **UI for existing features:** cycle, milestone and task links on a task; saved filters; workload; milestone progress; new workspace; sign out everywhere; accept invites with an existing account
- Default port is 3023. Fixed a port find-and-replace that had altered the 2FA time step

## Security fixes
- Markdown/SVG XSS, DM and thread leaks, SSRF guard, guest read-only, session revocation, 2FA lockout, input validation

## 0.1.0 — first build
- Server: auth with TOTP/SMS 2FA, workspaces, roles, projects, tasks, cycles, milestones, comments, attachments, activity, notifications (in-app/email/SMS), automations, webhooks
- Studio layer: assets, builds, bug intake, dashboard, search, doc templates
- Boards: whiteboard/flowchart/storyboard with realtime sync, auto-layout, exports
- Chat: channels, DMs, threads, reactions, unfurls
- Claude: MCP server (30+ tools), in-app panel, live UI navigation
- Web UI with 8 themes + accent presets; Electron Windows app; Docker; CI
- Plugins: Unity, Unreal, Blender, web SDK

## Unreleased: import, Discord, apps, safety
- Workspace owners can use their own SMTP and Twilio accounts; server texts are no longer spent on workspaces by default
- Import from Trello, ClickUp, Jira, Asana, Linear, Monday, Notion, Plane, Miro (CSV) and Slack (Settings > Import)
- Discord bot per workspace (owner-managed) with `/friday` commands and private notifications; read-only admin bot for the maintainer
- Discord notifications, mentions and "Send to Discord"
- Android APK build and a desktop "Server…" chooser; phone menu (the sidebar was hidden with no way to open it)
- Backups, optional CAPTCHA and upload scanning
- Board undo/redo and multi-select
- Share a board with a read-only link for people without an account; the workspace owner must allow it first
- Fixed: workspace secrets (GitHub webhook secret) were sent to every member, including guests
- Fixed: the admin page had no styling
