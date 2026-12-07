/**
 * Restore an encrypted backup (F-079).
 *
 *   npm run db:restore -- <backup.sql.gz.enc> --out restore.sql        decrypt to a plain SQL file
 *   npm run db:restore -- <backup.sql.gz.enc> --into <postgres url>    load into an EMPTY database with psql
 *
 * Needs the same BACKUP_ENCRYPTION_KEY (or DATA_ENCRYPTION_KEY) that wrote the backup.
 * It never writes into DATABASE_URL by itself: the target must be named, so a live database is not overwritten by mistake.
 */
import { spawn } from 'child_process';
import fs from 'fs';
import { pipeline } from 'stream/promises';
import { decryptBackup } from '../services/backup';

(async () => {
  const args = process.argv.slice(2);
  const file = args.find((a) => !a.startsWith('--') && args[args.indexOf(a) - 1] !== '--out' && args[args.indexOf(a) - 1] !== '--into');
  const out = args.includes('--out') ? args[args.indexOf('--out') + 1] : undefined;
  const into = args.includes('--into') ? args[args.indexOf('--into') + 1] : undefined;
  if (!file || (!out && !into)) {
    console.error('Usage: npm run db:restore -- <backup file> (--out <file.sql> | --into <postgres url of an empty database>)');
    process.exit(2);
  }
  const sql = decryptBackup(file) as NodeJS.ReadableStream;
  if (out) {
    await pipeline(sql, fs.createWriteStream(out, { mode: 0o600 }));
    console.log(`Decrypted SQL written to ${out}`);
    return;
  }
  const psql = spawn(process.env.PSQL_PATH || 'psql', ['--set', 'ON_ERROR_STOP=1', '--quiet', `--dbname=${into}`], { stdio: ['pipe', 'inherit', 'inherit'] });
  const done = new Promise<number>((resolve, reject) => { psql.on('error', reject); psql.on('close', (c) => resolve(c ?? 1)); });
  await pipeline(sql, psql.stdin);
  const code = await done;
  if (code !== 0) throw new Error(`psql exited with code ${code}`);
  console.log('Restore complete.');
})().catch((e) => { console.error(e.message ?? e); process.exit(1); });
