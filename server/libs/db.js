import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { config } from './config.js';

let db;
export const uid = () => crypto.randomUUID();
export const now = () => Date.now();

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users(
  id TEXT PRIMARY KEY, email TEXT UNIQUE NOT NULL, name TEXT NOT NULL, pass_hash TEXT NOT NULL,
  email_verified INTEGER DEFAULT 0, totp_secret TEXT, totp_enabled INTEGER DEFAULT 0, recovery TEXT DEFAULT '[]',
  phone TEXT, phone_verified INTEGER DEFAULT 0, sms_2fa INTEGER DEFAULT 0, avatar TEXT, sv INTEGER DEFAULT 0,
  prefs TEXT DEFAULT '{}', created_at INTEGER);
CREATE TABLE IF NOT EXISTS pending(token TEXT PRIMARY KEY, kind TEXT, user_id TEXT, data TEXT, expires INTEGER);
CREATE TABLE IF NOT EXISTS api_tokens(id TEXT PRIMARY KEY, user_id TEXT, name TEXT, hash TEXT UNIQUE, created_at INTEGER, last_used INTEGER);
CREATE TABLE IF NOT EXISTS workspaces(id TEXT PRIMARY KEY, name TEXT, slug TEXT UNIQUE, owner_id TEXT, settings TEXT DEFAULT '{}', created_at INTEGER);
CREATE TABLE IF NOT EXISTS members(workspace_id TEXT, user_id TEXT, role TEXT DEFAULT 'member', joined_at INTEGER, PRIMARY KEY(workspace_id,user_id));
CREATE TABLE IF NOT EXISTS invites(token TEXT PRIMARY KEY, workspace_id TEXT, email TEXT, role TEXT, invited_by TEXT, created_at INTEGER, accepted INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS projects(
  id TEXT PRIMARY KEY, workspace_id TEXT, name TEXT, key TEXT, type TEXT DEFAULT 'game', description TEXT DEFAULT '',
  statuses TEXT, seq INTEGER DEFAULT 0, archived INTEGER DEFAULT 0, created_at INTEGER, UNIQUE(workspace_id,key));
CREATE TABLE IF NOT EXISTS issues(
  id TEXT PRIMARY KEY, project_id TEXT, seq INTEGER, title TEXT, description TEXT DEFAULT '', status TEXT, priority TEXT DEFAULT 'none',
  difficulty TEXT, points REAL, estimate_h REAL, spent_h REAL DEFAULT 0, assignee_id TEXT, cycle_id TEXT, milestone_id TEXT, parent_id TEXT,
  labels TEXT DEFAULT '[]', start_date TEXT, due_date TEXT, custom TEXT DEFAULT '{}', kind TEXT DEFAULT 'task', sort REAL DEFAULT 0,
  created_by TEXT, created_at INTEGER, updated_at INTEGER, UNIQUE(project_id,seq));
CREATE INDEX IF NOT EXISTS idx_issues_project ON issues(project_id,status);
CREATE TABLE IF NOT EXISTS cycles(id TEXT PRIMARY KEY, project_id TEXT, name TEXT, goal TEXT DEFAULT '', start_date TEXT, end_date TEXT, status TEXT DEFAULT 'planned', created_at INTEGER);
CREATE TABLE IF NOT EXISTS milestones(id TEXT PRIMARY KEY, project_id TEXT, name TEXT, due_date TEXT, description TEXT DEFAULT '', created_at INTEGER);
CREATE TABLE IF NOT EXISTS labels(id TEXT PRIMARY KEY, project_id TEXT, name TEXT, color TEXT);
CREATE TABLE IF NOT EXISTS links(id TEXT PRIMARY KEY, from_type TEXT, from_id TEXT, to_type TEXT, to_id TEXT, kind TEXT DEFAULT 'relates', created_at INTEGER);
CREATE TABLE IF NOT EXISTS comments(id TEXT PRIMARY KEY, entity_type TEXT, entity_id TEXT, parent_id TEXT, user_id TEXT, body TEXT, resolved INTEGER DEFAULT 0, created_at INTEGER, edited_at INTEGER);
CREATE INDEX IF NOT EXISTS idx_comments_entity ON comments(entity_type,entity_id);
CREATE TABLE IF NOT EXISTS reactions(entity_type TEXT, entity_id TEXT, user_id TEXT, emoji TEXT, PRIMARY KEY(entity_type,entity_id,user_id,emoji));
CREATE TABLE IF NOT EXISTS attachments(id TEXT PRIMARY KEY, workspace_id TEXT, entity_type TEXT, entity_id TEXT, user_id TEXT, filename TEXT, mime TEXT, size INTEGER, path TEXT, created_at INTEGER);
CREATE TABLE IF NOT EXISTS activity(id TEXT PRIMARY KEY, workspace_id TEXT, project_id TEXT, entity_type TEXT, entity_id TEXT, user_id TEXT, action TEXT, detail TEXT, created_at INTEGER);
CREATE INDEX IF NOT EXISTS idx_activity_entity ON activity(entity_type,entity_id);
CREATE TABLE IF NOT EXISTS notifications(id TEXT PRIMARY KEY, user_id TEXT, workspace_id TEXT, type TEXT, title TEXT, body TEXT, url TEXT, read INTEGER DEFAULT 0, created_at INTEGER);
CREATE TABLE IF NOT EXISTS time_entries(id TEXT PRIMARY KEY, issue_id TEXT, user_id TEXT, hours REAL, note TEXT, created_at INTEGER);
CREATE TABLE IF NOT EXISTS saved_filters(id TEXT PRIMARY KEY, project_id TEXT, user_id TEXT, name TEXT, filter TEXT);
CREATE TABLE IF NOT EXISTS docs(id TEXT PRIMARY KEY, workspace_id TEXT, project_id TEXT, parent_id TEXT, title TEXT, body TEXT DEFAULT '', template TEXT, created_by TEXT, created_at INTEGER, updated_at INTEGER);
CREATE TABLE IF NOT EXISTS boards(id TEXT PRIMARY KEY, workspace_id TEXT, project_id TEXT, kind TEXT, name TEXT, meta TEXT DEFAULT '{}', created_by TEXT, created_at INTEGER, updated_at INTEGER);
CREATE TABLE IF NOT EXISTS board_items(id TEXT PRIMARY KEY, board_id TEXT, kind TEXT, data TEXT, z REAL DEFAULT 0, updated_at INTEGER, updated_by TEXT);
CREATE INDEX IF NOT EXISTS idx_items_board ON board_items(board_id);
CREATE TABLE IF NOT EXISTS channels(id TEXT PRIMARY KEY, workspace_id TEXT, name TEXT, kind TEXT DEFAULT 'public', project_id TEXT, topic TEXT DEFAULT '', created_by TEXT, created_at INTEGER);
CREATE TABLE IF NOT EXISTS channel_members(channel_id TEXT, user_id TEXT, last_read INTEGER DEFAULT 0, PRIMARY KEY(channel_id,user_id));
CREATE TABLE IF NOT EXISTS messages(id TEXT PRIMARY KEY, channel_id TEXT, thread_id TEXT, user_id TEXT, body TEXT, created_at INTEGER, edited_at INTEGER, deleted INTEGER DEFAULT 0);
CREATE INDEX IF NOT EXISTS idx_msg_channel ON messages(channel_id,created_at);
CREATE TABLE IF NOT EXISTS webhooks(id TEXT PRIMARY KEY, workspace_id TEXT, url TEXT, events TEXT DEFAULT '*', secret TEXT, active INTEGER DEFAULT 1, created_at INTEGER);
CREATE TABLE IF NOT EXISTS automations(id TEXT PRIMARY KEY, project_id TEXT, name TEXT, trigger TEXT, conditions TEXT DEFAULT '{}', actions TEXT DEFAULT '[]', active INTEGER DEFAULT 1, created_at INTEGER);
CREATE TABLE IF NOT EXISTS assets(id TEXT PRIMARY KEY, project_id TEXT, name TEXT, kind TEXT, stage TEXT, owner_id TEXT, path TEXT, meta TEXT DEFAULT '{}', created_at INTEGER, updated_at INTEGER);
CREATE TABLE IF NOT EXISTS builds(id TEXT PRIMARY KEY, project_id TEXT, version TEXT, platform TEXT, engine TEXT, status TEXT, notes TEXT DEFAULT '', report TEXT DEFAULT '{}', created_by TEXT, created_at INTEGER);
CREATE TABLE IF NOT EXISTS scheduled_flags(key TEXT PRIMARY KEY, at INTEGER);
CREATE TABLE IF NOT EXISTS admin_totp(id INTEGER PRIMARY KEY, secret TEXT, pending TEXT);
CREATE TABLE IF NOT EXISTS audit(id TEXT PRIMARY KEY, workspace_id TEXT, user_id TEXT, action TEXT, detail TEXT, ip TEXT, created_at INTEGER);
CREATE TABLE IF NOT EXISTS admin_log(id TEXT PRIMARY KEY, action TEXT, target TEXT, detail TEXT, ip TEXT, created_at INTEGER);
CREATE TABLE IF NOT EXISTS signups(ip TEXT, at INTEGER);
CREATE INDEX IF NOT EXISTS idx_signups ON signups(at);
`;

export function openDb(file = config.dbPath) {
  if (db) return db;
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;');
  db.exec(SCHEMA);
  // lightweight migrations for databases created before a column existed
  const have = (t, c) => db.prepare(`PRAGMA table_info(${t})`).all().some((x) => x.name === c);
  if (!have('users', 'sv')) db.exec('ALTER TABLE users ADD COLUMN sv INTEGER DEFAULT 0');
  for (const [c, type] of [['last_seen', 'INTEGER'], ['last_ip', 'TEXT'], ['banned_at', 'INTEGER'], ['ban_reason', 'TEXT'], ['claude_key', 'TEXT']])
    if (!have('users', c)) db.exec(`ALTER TABLE users ADD COLUMN ${c} ${type}`);
  if (!have('invites', 'shared')) db.exec('ALTER TABLE invites ADD COLUMN shared INTEGER DEFAULT 0');
  if (!have('projects', 'repo')) db.exec('ALTER TABLE projects ADD COLUMN repo TEXT');
  for (const c of ['share_token', 'share_mode']) if (!have('boards', c)) db.exec(`ALTER TABLE boards ADD COLUMN ${c} TEXT`);
  // Discord links belong to one workspace and its bot, and are made only by /friday link.
  db.exec('CREATE TABLE IF NOT EXISTS discord_accounts(workspace_id TEXT, user_id TEXT, discord_id TEXT, PRIMARY KEY(workspace_id,user_id), UNIQUE(workspace_id,discord_id))');
  db.exec('CREATE TABLE IF NOT EXISTS discord_links(code_hash TEXT PRIMARY KEY, workspace_id TEXT, user_id TEXT, expires INTEGER)');
  return db;
}
export function closeDb() {
  if (db) { db.close(); db = null; }
}
export const get = (sql, ...p) => openDb().prepare(sql).get(...p);
export const all = (sql, ...p) => openDb().prepare(sql).all(...p);
export const run = (sql, ...p) => openDb().prepare(sql).run(...p);
export const json = (s, d = null) => {
  try { return s == null ? d : JSON.parse(s); } catch { return d; }
};
