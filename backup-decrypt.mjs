// Offline authenticated decryption of a private Gymlogg D1 backup.
// Does not connect to Cloudflare and never restores or modifies any database.
import { readFile, writeFile } from 'node:fs/promises';
import { basename } from 'node:path';
import { createDecipheriv } from 'node:crypto';

async function main() {
  const [, , input, output] = process.argv;
  if (!input || !output || !/^\d{4}-\d{2}-\d{2}\.sql\.aesgcm$/.test(basename(input))) {
    throw new Error('Usage: node backup-decrypt.mjs YYYY-MM-DD.sql.aesgcm output.sql');
  }
  const secret = (process.env.SYNC_ENCRYPTION_KEY || '').trim();
  if (!/^[A-Za-z0-9+/]{43}=$/.test(secret)) throw new Error('Missing or invalid SYNC_ENCRYPTION_KEY');
  const key = Buffer.from(secret, 'base64');
  if (key.length !== 32) throw new Error('Invalid key');
  const frame = await readFile(input);
  if (frame.length < 32 || !frame.subarray(0, 4).equals(Buffer.from('GLB1'))) throw new Error('Invalid backup format');
  const aad = Buffer.from(JSON.stringify(['gymlogg-backup', 1, 'gymlogg/' + basename(input)]));
  const decipher = createDecipheriv('aes-256-gcm', key, frame.subarray(4, 16));
  decipher.setAAD(aad);
  decipher.setAuthTag(frame.subarray(-16));
  const sql = Buffer.concat([decipher.update(frame.subarray(16, -16)), decipher.final()]);
  // Authenticate the entire file before writing; never overwrite existing files.
  await writeFile(output, sql, { flag: 'wx', mode: 0o600 });
  console.log('Backup authenticated and decrypted to the requested file.');
}
main().catch(() => { console.error('Decryption failed. Check filename, output path, and key. No database was changed.'); process.exitCode = 1; });
