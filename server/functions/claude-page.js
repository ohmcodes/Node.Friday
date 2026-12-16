// The link a user hands to Claude: GET /claude.md returns both Friyay skills with this server's address filled in,
// and /claude/friday_boards.py the tool they use. Public on purpose, so nothing here may contain a secret.
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, config } from '../libs/config.js';

const body = (name) => fs.readFileSync(path.join(ROOT, '.claude', 'skills', name, 'SKILL.md'), 'utf8').replace(/\r\n/g, '\n').replace(/^---\n[\s\S]*?\n---\n/, '').trim();

export function claudePage() {
  const base = config.baseUrl.replace(/\/$/, '');
  return `# Friyay for Claude

You are helping someone use their Friyay workspace at ${base}. This page has two skills: boards and task.md.
Do only what the person asks you for.

## Get the board tool

Download ${base}/claude/friday_boards.py (Python 3.9+, standard library only) into a tools or temporary folder, not
into the user's repository. Set FRIDAY_URL=${base}. The user creates FRIDAY_TOKEN in Friyay under
Settings > Claude & API and sets it as an environment variable; never ask them to paste it into chat, never print it.

To keep these instructions as a permanent skill, offer to save this page as ~/.claude/skills/friday/SKILL.md (with a
name and description at the top). Save it only if they agree.

${body('friday-boards').replaceAll('plugins/python/friday_boards.py', 'friday_boards.py').replaceAll('"plugins/python"', '"<folder you downloaded it to>"').replace(/Drive the running[\s\S]*?command line\.\n/, 'If `boards_*` or `friday_*` MCP tools are already connected, use those instead of the script.\n')}

---

${body('friday-taskmd')}
`;
}

export function claudeRoutes(app) {
  app.get('/claude.md', (_req, res) => res.type('text/markdown; charset=utf-8').send(claudePage()));
  app.get('/claude/friday_boards.py', (_req, res) => res.type('text/x-python; charset=utf-8').send(fs.readFileSync(path.join(ROOT, 'plugins', 'python', 'friday_boards.py'), 'utf8')));
}
