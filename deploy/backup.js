// Take a snapshot right now: node deploy/backup.js
import { runBackup } from '../server/functions/backup.js';

console.log(`Backup written to ${runBackup()}`);
