// Scheduled snapshots of the database and uploads. A snapshot is a normal folder: friday.db + uploads/.
// Restore by stopping Friday and copying those two back.
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../libs/config.js';
import { openDb } from '../libs/db.js';

const NAME = /^\d{8}-\d{6}-\d{3}$/;
export const listBackups = (dir = config.backupDir) => (fs.existsSync(dir) ? fs.readdirSync(dir).filter((n) => NAME.test(n)).sort() : []);
const stamp = (d) => d.toISOString().replace(/[-:]/g, '').replace('T', '-').replace('.', '-').replace('Z', '');

/** Uploads never change once written, so a file already in the previous snapshot is hard-linked (no extra disk space). */
function copyUploads(from, to, previous) {
  if (!fs.existsSync(from)) return;
  for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
    const src = path.join(from, entry.name), dst = path.join(to, entry.name), old = previous && path.join(previous, entry.name);
    if (path.resolve(src) === path.resolve(config.backupDir)) continue; // never back up the backups
    if (entry.isDirectory()) { fs.mkdirSync(dst, { recursive: true }); copyUploads(src, dst, old); continue; }
    if (!entry.isFile()) continue;
    try {
      if (old && fs.existsSync(old)) { try { fs.linkSync(old, dst); continue; } catch { /* file system without hard links */ } }
      fs.copyFileSync(src, dst);
    } catch (e) { if (e.code !== 'ENOENT') throw e; } // deleted while we were copying
  }
}

export function runBackup(at = new Date()) {
  const dir = config.backupDir, older = listBackups(dir), name = stamp(at);
  const tmp = path.join(dir, `${name}.tmp`), done = path.join(dir, name);
  fs.rmSync(tmp, { recursive: true, force: true });
  fs.mkdirSync(path.join(tmp, 'uploads'), { recursive: true });
  openDb().prepare('VACUUM INTO ?').run(path.join(tmp, 'friday.db')); // consistent copy while the app is running
  copyUploads(config.uploadDir, path.join(tmp, 'uploads'), older.length ? path.join(dir, older.at(-1), 'uploads') : null);
  fs.renameSync(tmp, done); // a half-written snapshot never carries a finished name
  if (config.backupKeep) for (const n of listBackups(dir).slice(0, -config.backupKeep)) fs.rmSync(path.join(dir, n), { recursive: true, force: true });
  return done;
}

/** Back up when the newest snapshot is older than the interval, so restarts do not add extra copies. */
export function backupIfDue(at = new Date()) {
  if (!config.backupEveryHours) return null;
  const last = listBackups().at(-1);
  if (last && at.getTime() - fs.statSync(path.join(config.backupDir, last)).mtimeMs < config.backupEveryHours * 3600 * 1000) return null;
  return runBackup(at);
}
