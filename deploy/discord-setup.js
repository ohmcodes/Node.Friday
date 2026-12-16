// Set up the maintainer's admin bot: node deploy/discord-setup.js
// Workspace bots need no script; each owner connects theirs in Settings > Discord.
import { config } from '../server/libs/config.js';
import { discordRest, inviteUrl } from '../server/libs/discord-api.js';
import { ADMIN_COMMANDS, adminBotConfigured } from '../server/functions/discord-admin.js';

if (!adminBotConfigured()) {
  console.error('Set DISCORD_APP_ID, DISCORD_PUBLIC_KEY, DISCORD_BOT_TOKEN and DISCORD_ADMIN_IDS (your own Discord user ID) in .env first.');
  process.exit(1);
}
await discordRest(config.discordBotToken, 'PUT', `/applications/${config.discordAppId}/commands`, ADMIN_COMMANDS);
console.log('Admin commands registered. New global commands can take a while to appear.\n');
console.log(`1. Developer Portal > General Information > Interactions Endpoint URL:\n   ${config.baseUrl}/api/discord/interactions`);
if (!config.baseUrl.startsWith('https://')) console.log('   Discord needs a public https address: set BASE_URL, deploy, and restart Friyay before saving it.');
console.log(`2. Add the bot to your own server:\n   ${inviteUrl(config.discordAppId)}`);
