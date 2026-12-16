// Public endpoints Discord calls for slash commands; the signature is the authentication.
// The underscore keeps them mounted before routers that require a login for everything under /api.
import { Router } from 'express';
import { config } from '../libs/config.js';
import { verifySignature } from '../libs/discord-api.js';
import { botOf, handleInteraction } from '../functions/discord-bot.js';
import { adminBotConfigured, handleAdminInteraction } from '../functions/discord-admin.js';

const r = Router();
const signedBy = (publicKey, req) => verifySignature(publicKey, req.rawBody, req.get('x-signature-ed25519'), req.get('x-signature-timestamp'));

// A workspace's own bot.
r.post('/discord/interactions/:wid', (req, res) => {
  const bot = botOf(req.params.wid);
  if (!bot) return res.status(404).json({ error: 'Not configured' });
  if (!signedBy(bot.publicKey, req)) return res.status(401).json({ error: 'Bad signature' });
  res.json(handleInteraction(req.params.wid, req.body));
});

// The maintainer's admin bot.
r.post('/discord/interactions', (req, res) => {
  if (!adminBotConfigured()) return res.status(404).json({ error: 'Not configured' });
  if (!signedBy(config.discordPublicKey, req)) return res.status(401).json({ error: 'Bad signature' });
  res.json(handleAdminInteraction(req.body));
});

export default r;
