// Make the Friday skills available to Claude Code in every repository:  node deploy/install-skills.js
// Copies .claude/skills/friday-* (and the Python tool) into your user folder. Run again after updating Friday.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const target = path.join(os.homedir(), '.claude', 'skills');
for (const name of ['friday-boards', 'friday-taskmd']) {
  const to = path.join(target, name);
  fs.cpSync(path.join(root, '.claude', 'skills', name), to, { recursive: true });
  if (name === 'friday-boards') {
    fs.copyFileSync(path.join(root, 'plugins', 'python', 'friday_boards.py'), path.join(to, 'friday_boards.py'));
    // Outside this repository the script lives beside SKILL.md.
    const md = path.join(to, 'SKILL.md');
    const script = path.join(to, 'friday_boards.py').replace(/\\/g, '/');
    fs.writeFileSync(md, fs.readFileSync(md, 'utf8').replaceAll('plugins/python/friday_boards.py', `"${script}"`).replace('sys.path.insert(0, "plugins/python")', `sys.path.insert(0, "${path.dirname(script)}")`));
  }
  console.log(`Installed ${to}`);
}
console.log('Set FRIDAY_TOKEN (Friday > Settings > Claude & API), then ask Claude, for example: "put a boss fight flow on a Friday board".');
