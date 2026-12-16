// Read-only board links for people without an account. The token in the URL is the only key: turning sharing
// off or making a new link kills the old one. 'link' asks search engines to stay away, 'public' does not.
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../libs/config.js';
import { get, all, json } from '../libs/db.js';
import { serializeItem } from './boards.js';
import { renderSvg } from './board-templates.js';
import { rateLimit } from '../libs/security.js';

const TOKEN = /^[\w-]{32}$/;
export const externalSharingOn = (workspaceId) => json(get('SELECT settings FROM workspaces WHERE id=?', workspaceId)?.settings, {}).external_sharing === true;
export function sharedBoard(token) {
  if (!TOKEN.test(token || '')) return undefined;
  const b = get(`SELECT b.* FROM boards b LEFT JOIN users u ON u.id=b.created_by
    WHERE b.share_token=? AND b.share_mode IN ('link','public') AND u.banned_at IS NULL`, token);
  return b && externalSharingOn(b.workspace_id) ? b : undefined;
}

/** Only pictures uploaded to a board of the same workspace, so a link can never expose a chat or task attachment. */
function boardImage(url, workspaceId) {
  const id = String(url || '').match(/^\/api\/attachments\/([\w-]+)$/)?.[1];
  const a = id && get("SELECT * FROM attachments WHERE id=? AND workspace_id=? AND entity_type='board'", id, workspaceId);
  if (!a || !/^image\/(png|jpe?g|gif|webp)$/.test(a.mime) || a.size > 8 * 1024 * 1024) return null;
  try { return `data:${a.mime};base64,${fs.readFileSync(path.resolve(config.uploadDir, a.path)).toString('base64')}`; } catch { return null; }
}

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

export function shareRoutes(app) {
  const limiter = rateLimit({ windowMs: 60000, max: 120 });
  const load = (req, res, next) => {
    req.board = sharedBoard(req.params.token);
    res.setHeader('Cache-Control', 'no-store'); // so switching sharing off takes effect at once
    res.setHeader('Referrer-Policy', 'no-referrer'); // the address is the secret
    if (!req.board) return res.status(404).type('text').send('This link is not available. It may have been switched off.');
    if (req.board.share_mode !== 'public') res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    next();
  };
  app.get('/share/:token/board.svg', limiter, load, (req, res) => {
    const items = all('SELECT * FROM board_items WHERE board_id=? ORDER BY z, updated_at', req.board.id).map(serializeItem);
    res.setHeader('Content-Type', 'image/svg+xml');
    res.setHeader('Content-Security-Policy', "default-src 'none'; img-src data:; style-src 'unsafe-inline'; sandbox");
    res.send(renderSvg(items, { title: req.board.name, image: (url) => boardImage(url, req.board.workspace_id) }));
  });
  app.get('/share/:token', limiter, load, (req, res) => {
    res.setHeader('Content-Security-Policy', "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; script-src 'self'");
    res.type('html').send(`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
${req.board.share_mode === 'public' ? '' : '<meta name="robots" content="noindex, nofollow">'}
<title>${esc(req.board.name)} - Friyay</title>
<style>html,body{margin:0;height:100%;background:#0f1117;color:#e6e8ef;font:14px system-ui,sans-serif}
header{height:44px;display:flex;align-items:center;gap:10px;padding:0 12px;border-bottom:1px solid #2a2f3f}header b{flex:1;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
button,header a{background:#2a2f3f;color:inherit;border:0;border-radius:6px;padding:6px 10px;text-decoration:none;cursor:pointer;font:inherit}
main{height:calc(100% - 45px);overflow:auto}img{display:block;margin:0 auto}</style></head>
<body><header><b>${esc(req.board.name)}</b><button id="out" aria-label="Zoom out">-</button><button id="fit">Fit</button><button id="in" aria-label="Zoom in">+</button><a href="/share/${req.params.token}/board.svg" download="board.svg">Download</a></header>
<main><img id="board" src="/share/${req.params.token}/board.svg" alt="${esc(req.board.name)}"></main><script src="/js/share.js"></script></body></html>`);
  });
}
