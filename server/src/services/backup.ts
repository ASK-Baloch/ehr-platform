import { spawn } from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { Transform, pipeline } from 'stream';
import { promisify } from 'util';
import zlib from 'zlib';
import { Op } from 'sequelize';
import { config } from '../config';
import { BackupRecord } from '../models';
import { getSetting } from './settings';
import { notifySecurityEvent } from './security-alerts';
import { utcToLocal } from '../utils/time';

const pipe = promisify(pipeline);
const MAGIC = Buffer.from('EHRBK1');
export const backupDir = () => process.env.BACKUP_DIR || path.resolve(process.cwd(), 'backups');

function backupKey(): Buffer {
  // A separate key can be supplied so backups can be restored by operators who don't hold the field key.
  const b64 = process.env.BACKUP_ENCRYPTION_KEY || config.dataEncryptionKey;
  const k = Buffer.from(b64, 'base64');
  if (k.length !== 32) throw new Error('BACKUP_ENCRYPTION_KEY must be 32 bytes, base64 encoded');
  return k;
}

/** AES-256-GCM stream: MAGIC | iv(12) | ciphertext | tag(16). */
function encryptStream() {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', backupKey(), iv);
  let started = false;
  return new Transform({
    transform(chunk, _enc, cb) {
      if (!started) { this.push(Buffer.concat([MAGIC, iv])); started = true; }
      cb(null, cipher.update(chunk));
    },
    flush(cb) {
      if (!started) this.push(Buffer.concat([MAGIC, iv]));
      this.push(cipher.final()); this.push(cipher.getAuthTag()); cb();
    },
  });
}

/** Decrypts a backup file into a plain SQL stream (used by `npm run db:restore`). */
export function decryptBackup(file: string): NodeJS.ReadableStream {
  const buf = fs.readFileSync(file);
  if (!buf.subarray(0, MAGIC.length).equals(MAGIC)) throw new Error('Not an EHR backup file');
  const iv = buf.subarray(MAGIC.length, MAGIC.length + 12);
  const tag = buf.subarray(buf.length - 16);
  const decipher = crypto.createDecipheriv('aes-256-gcm', backupKey(), iv);
  decipher.setAuthTag(tag);
  const plain = Buffer.concat([decipher.update(buf.subarray(MAGIC.length + 12, buf.length - 16)), decipher.final()]);
  return zlib.createGunzip().end(plain) as unknown as NodeJS.ReadableStream;
}

/** F-079 / N-012: pg_dump → gzip → AES-256-GCM file in BACKUP_DIR, then prune by retention. */
export async function runBackup(kind: 'scheduled' | 'manual' = 'scheduled', requestedBy: number | null = null) {
  const dir = backupDir();
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..+/, '').replace('T', '-');
  const fileName = `ehr-${stamp}-${crypto.randomBytes(3).toString('hex')}.sql.gz.enc`;
  const file = path.join(dir, fileName);
  const rec: any = await BackupRecord.create({ file_name: fileName, kind, status: 'running', started_at: new Date(), requested_by: requestedBy });
  try {
    const dump = spawn(process.env.PG_DUMP_PATH || 'pg_dump', ['--no-owner', '--no-privileges', `--dbname=${config.databaseUrl}`], { stdio: ['ignore', 'pipe', 'pipe'] });
    let stderr = '';
    dump.stderr.on('data', (d) => { stderr += d; });
    const exited = new Promise<number>((resolve, reject) => { dump.on('error', reject); dump.on('close', (c) => resolve(c ?? 1)); });
    // A spawn failure (e.g. pg_dump not installed) rejects while the pipeline below is still running; mark the rejection
    // handled now so it can't crash the process as an unhandled rejection. `await exited` further down still throws it.
    exited.catch(() => {});
    const hash = crypto.createHash('sha256');
    const tee = new Transform({ transform(chunk, _e, cb) { hash.update(chunk); cb(null, chunk); } });
    await pipe(dump.stdout, zlib.createGzip(), encryptStream(), tee, fs.createWriteStream(file, { mode: 0o600 }));
    const code = await exited;
    if (code !== 0) throw new Error(`pg_dump exited with ${code}: ${stderr.slice(0, 500)}`);
    await rec.update({ status: 'success', finished_at: new Date(), size_bytes: fs.statSync(file).size, sha256: hash.digest('hex') });
  } catch (e: any) {
    fs.rmSync(file, { force: true });
    await rec.update({ status: 'failed', finished_at: new Date(), error: String(e?.message ?? e).slice(0, 2000) });
    await notifySecurityEvent(`Database backup failed: ${String(e?.message ?? e).slice(0, 200)}`, '/admin/compliance?tab=backups');
  }
  const pruned = await pruneBackups();
  return { backup: rec.toJSON(), pruned };
}

/** Deletes backup files older than retention.backup_days (spec 2.4.2: 30 days). */
export async function pruneBackups(now = new Date()) {
  const days = await getSetting<number>('retention.backup_days');
  const old: any[] = await BackupRecord.findAll({ where: { deleted_at: null, started_at: { [Op.lt]: new Date(now.getTime() - days * 86_400_000) } } });
  for (const b of old) {
    fs.rmSync(path.join(backupDir(), b.file_name), { force: true });
    await b.update({ deleted_at: now });
  }
  return old.length;
}

/** Hourly check: run the daily backup once the configured hour has passed and no backup succeeded today. */
export async function maybeRunScheduledBackup(now = new Date()) {
  if (!(await getSetting<boolean>('backup.enabled'))) return { skipped: 'disabled' };
  const tz = await getSetting<string>('facility.timezone');
  const hour = await getSetting<number>('backup.hour');
  const { time } = utcToLocal(now, tz);
  if (Number(time.slice(0, 2)) < hour) return { skipped: 'before backup hour' };
  const last: any = await BackupRecord.findOne({ where: { status: 'success' }, order: [['started_at', 'DESC']] });
  if (last && now.getTime() - new Date(last.started_at).getTime() < 20 * 3_600_000) return { skipped: 'already backed up' };
  const r = await runBackup('scheduled');
  return { status: r.backup.status, file: r.backup.file_name, pruned: r.pruned };
}
