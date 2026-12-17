# Friyay user guide

## Getting started
1. **Create your account** (name, email, password) — a workspace for your studio is created for you. Verify your email from the message we send.
2. **Turn on 2FA:** Settings → Security & 2FA → *Set up 2FA*. Scan/enter the key in an authenticator app, confirm the code, and **save the recovery codes**. You can also add SMS codes after verifying your phone number in Profile.
3. **Invite your team:** Settings → Team → email + role (member, admin, guest). Guests can read and comment but not edit.
4. **Create a project** (sidebar → New project): *Game*, *Web* or *Art* — each starts with sensible status columns you can change.

## Tasks
- **Board** (kanban): drag cards between statuses. **List**, **Calendar** (by due date), **Timeline** and **Roadmap** (cycles, milestones, dated tasks).
- Open a task to set status, priority, **difficulty (XS–XL)**, story points, estimate, dates, labels and assignee; log time; add subtasks; comment.
- **Paste a screenshot** straight into a description or comment (Ctrl+V). Drop videos/files onto the text box. `@name` tags a teammate; `#KEY-12` links a task.
- **Cycles** are sprints: Start, add tasks, Complete — unfinished tasks roll into the next planned cycle.
- **Automations** (admins): “when status becomes QA → assign to Alex and comment”.

## Load tasks from your repository
Project → **Repo / task.md**. Link a GitHub repository (add a token if private; it is not saved) or choose your project folder. Friyay looks for `task.md`, `tasks.md`, `TODO.md` or `ROADMAP.md`, shows what will change, and imports after you confirm. Run it again to sync: ticked boxes move tasks; a status you changed in Friyay stays unless the file changes too. No file yet? Copy the prompt on that tab into any LLM.

## Boards (whiteboard, flowchart, storyboard)
- **Like Miro:** paste (Ctrl+V) or drop images where you point; paste text to make a note; double-click empty space for a sticky; drag the corner to resize; select an item and press **📝 Note** to attach a note.
- Tools: Select, Sticky, Box/Ellipse/Decision, Text, **Connect** (click two shapes), Draw. Double-click anything to edit. Wheel zooms; drag empty space (or Alt-drag) pans.
- **Flowchart:** ⚡ *Auto-layout* arranges nodes left → right. Export SVG.
- **Storyboard:** use *Frame* for shots (shot size, camera move, dialogue, notes, seconds, sketch image). ▶ *Play animatic* plays frames for their durations; 🖨 *Print* makes a clean sheet.
- **✅ To tasks** turns stickies/boxes/frames into tasks (once), linked back to the board.
- Others see your cursor live.

## Chat
Channels (public/private), DMs, threads, reactions. Type `@name` to notify someone, `#GAME-12` to show a task card. Paste screenshots into the message box.

## Notifications
Settings → Notifications: per event, choose in-app, email and/or text. Text messages need a verified phone number.

## Look & feel
Settings → Appearance: light/dark/system, accent color presets or a custom color, and themes (Nord, Dracula, Midnight, Solarized, Paper, Terminal, High contrast). It follows your account.

## Claude
- **✨ Claude** button: ask in plain language (“make a flowchart for the boss fight and tasks for each step”). Needs the server to have an Anthropic API key.
- **Claude Desktop:** connect once (Settings → Claude & API); then chat in Claude Desktop and watch Friyay update live. See docs/CLAUDE_INTEGRATION.md.

## Shortcuts
`Ctrl+K` search/commands · `Delete` remove selected board item · `Ctrl+D` duplicate · `Esc` deselect · `Enter` send (chat) · `Ctrl+Enter` send (comments)

## Moving from another tool
Settings > **Import**. Trello: export the board as JSON. ClickUp, Jira, Asana, Linear, Monday, Notion, Plane: export CSV.
You get a preview first, and importing the same file again skips what is already there. Attachments are not copied.
Miro: export the board as CSV; each cell becomes a sticky note. Slack (admins): unzip the export and pick the folder.

## Discord
An admin pastes a channel webhook in Settings > **Discord**. Add your own Discord user ID there to be @mentioned, and
pick events under Notifications. **Send to Discord** on a task posts a message with the task link and mentions.

## Your own email and text accounts
Owner: Settings > **Email & SMS**. Notifications and invitations from the workspace then use your SMTP server and Twilio
number. Through your own accounts, direct-message and mention text is left out. **Send me a test** checks the settings.
People who register from an invitation sent by your server still verify their email.

## Sharing a board outside the workspace
Off by default. The workspace **owner** turns it on in Settings > **Team** > External sharing. Turning it off deletes
every existing link.

Open the board > **Share**. **Anyone with the link** or **Public** gives a view-only page with no sign-in; search engines
are asked to skip the first. Everything drawn on the board is visible, including its images and task numbers. Comments and
the tasks themselves are not. **New link** or **Workspace only** stops the old link. The creator or an admin can share.

### Friyay bot
The workspace **owner** connects a bot once (Settings > **Discord**, paste the bot token) and adds it to the Discord
server. Each member then clicks **Get my link code** and types the shown `/friday link` command. After that:
`/friday tasks`, `view`, `create`, `status`, `assign`, `comment`. Only you see the replies. Linked accounts get
notifications as private messages (choose which under Notifications).

## Boards: several things at once
Shift+click or Shift+drag to select, then drag, delete or Ctrl+D. Ctrl+A selects all. Ctrl+Z / Ctrl+Y undo and redo your
own changes (auto-layout is not undoable).

## Desktop and Android apps
Desktop: tray icon > **Server…** to use a hosted Friyay or this computer. Android: enter your server address on first
start; change it from the back button on the first screen. The Android app has no push notifications.

## Landing page and contact form
Open the site address to read about Friyay, see what changed, create an account or send a message with the contact form. The app itself is at `/portal`. The ◐ button switches light and dark, and the app uses the same choice.

## Help, feedback and legal
The app sidebar and sign-in screens link to **Contact us**, **[Discord](https://discord.gg/EPaVUcANm2)**, **Feedback** (a GitHub issue form, which is public), **Terms** (`/terms`) and **Privacy** (`/privacy`).
