// Optional virus scan of uploads with whatever scanner the host has, e.g. UPLOAD_SCAN_CMD=clamdscan --no-summary {file}
// Exit code 0 means clean. Anything else (infected, scanner missing, timeout) rejects the upload.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { config } from '../libs/config.js';

/** Split a command line into program and arguments. No shell is involved. */
const words = (s) => [...s.matchAll(/"([^"]*)"|(\S+)/g)].map((m) => m[1] ?? m[2]);

export async function scanUpload(buf) {
  if (!config.uploadScanCmd) return true;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'friday-scan-'));
  const file = path.join(dir, 'upload.bin'); // our name, never the uploader's
  try {
    fs.writeFileSync(file, buf);
    const [cmd, ...args] = words(config.uploadScanCmd);
    const full = args.some((a) => a.includes('{file}')) ? args.map((a) => a.replaceAll('{file}', file)) : [...args, file];
    return await new Promise((done) => execFile(cmd, full, { timeout: 60000, windowsHide: true }, (err) => { if (err) console.error('[scan] upload rejected:', err.message.split('\n')[0]); done(!err); }));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
