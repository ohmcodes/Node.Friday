import express from 'express';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { ROOT, config } from './libs/config.js';
import { openDb } from './libs/db.js';
import { attachUser } from './middleware/auth.js';
import authRoutes from './routes/auth.js';
import { claudeRoutes } from './functions/claude-page.js';
import { shareRoutes } from './functions/share.js';
import adminRoutes from './routes/admin.js';
import { adminSetupNotice } from './functions/admin-qr.js';
import { wireAutomations, wireWebhooks } from './functions/automations.js';
import { startScheduler } from './functions/scheduler.js';

/** Build the express app (exported separately so tests can run without listening). */
export async function createApp() {
  openDb();
  wireAutomations();
  wireWebhooks();
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', process.env.TRUST_PROXY ? (Number(process.env.TRUST_PROXY) || process.env.TRUST_PROXY) : false); // enable only behind a real reverse proxy
  app.use(express.json({ limit: '10mb', verify: (req, _res, buf) => { req.rawBody = buf; } }));
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'same-origin');
    next();
  });
  app.use(attachUser);

  app.get('/api/health', (_req, res) => res.json({ ok: true, name: 'friday', version: '0.1.0' }));
  app.use('/api/admin', adminRoutes); // own cookie, own checks; must stay ahead of the read-only guard
  app.use('/api', (req, res, next) => {
    if (!req.readOnly || ['GET', 'HEAD'].includes(req.method) || req.path === '/auth/logout') return next();
    res.status(403).json({ error: 'Viewing as another user is read-only' });
  });
  app.use('/api/auth', authRoutes);

  // Auto-mount every other router in server/routes (each default-exports an express Router).
  const dir = path.join(ROOT, 'server', 'routes');
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.js') && x !== 'auth.js' && x !== 'admin.js').sort()) {
    const mod = await import(pathToFileURL(path.join(dir, f)).href);
    app.use('/api', mod.default);
  }
  app.use('/api', (_req, res) => res.status(404).json({ error: 'Not found' }));

  claudeRoutes(app);
  shareRoutes(app);
  // "/" is the landing page and /portal the app (served by the catch-all below); /admin is public/admin.html.
  // Link previews (Discord, social media) need absolute addresses, so the two pages get BASE_URL filled in.
  const base = config.baseUrl.replace(/\/$/, '').replace(/[&"<>]/g, (c) => `&#${c.charCodeAt(0)};`);
  const page = (file) => (_req, res) => res.type('html').send(fs.readFileSync(path.join(ROOT, 'public', file), 'utf8').replaceAll('__BASE_URL__', base));
  app.get(['/', '/welcome.html'], page('welcome.html'));
  app.get('/welcome', (_req, res) => res.redirect('/'));
  app.get('/index.html', page('index.html'));
  app.use(express.static(path.join(ROOT, 'public'), { extensions: ['html'], index: false }));
  app.get(/^\/(?!api\/).*/, (_req, res) => page('index.html')(_req, res));

  // eslint-disable-next-line no-unused-vars
  app.use((err, _req, res, _next) => {
    if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Invalid JSON' });
    console.error(err);
    res.status(500).json({ error: 'Internal error' });
  });
  return app;
}

export async function start() {
  const app = await createApp();
  const server = http.createServer(app);
  try {
    const { attachWs } = await import('./libs/ws-hub.js');
    attachWs(server);
  } catch (e) {
    if (e.code !== 'ERR_MODULE_NOT_FOUND') throw e;
  }
  await new Promise((r) => server.listen(config.port, r));
  startScheduler();
  console.log(`Friyay running on ${config.baseUrl}`);
  const notice = adminSetupNotice();
  if (notice) console.log(notice);
  return server;
}
