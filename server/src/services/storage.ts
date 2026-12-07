import fs from 'fs/promises';
import path from 'path';
import crypto from 'crypto';
import { encrypt, decrypt } from '../utils/crypto';

/**
 * File storage for photos, scans and reports (spec 2.5.3 Cloud Storage API).
 * Local driver writes encrypted files under UPLOAD_DIR; an S3 driver can replace it with the same interface.
 * Files are encrypted at rest (F-076) and only served through authenticated, audited routes.
 */
const ROOT = process.env.UPLOAD_DIR ?? path.resolve(process.cwd(), 'uploads');
const ALLOWED: Record<string, string> = {
  'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'application/pdf': 'pdf', 'application/dicom': 'dcm',
};
export const MAX_UPLOAD_BYTES = 15 * 1024 * 1024;

export function parseDataUrl(dataUrl: string): { mime: string; buf: Buffer } {
  const m = /^data:([\w/+.-]+);base64,(.+)$/s.exec(dataUrl);
  if (!m) throw new Error('Invalid file data');
  return { mime: m[1], buf: Buffer.from(m[2], 'base64') };
}

export async function saveFile(folder: string, mime: string, buf: Buffer): Promise<string> {
  if (!ALLOWED[mime]) throw new Error(`File type ${mime} is not allowed`);
  if (buf.length > MAX_UPLOAD_BYTES) throw new Error('File is too large (15 MB max)');
  const key = `${folder}/${crypto.randomUUID()}.${ALLOWED[mime]}`;
  const full = path.join(ROOT, key);
  await fs.mkdir(path.dirname(full), { recursive: true });
  await fs.writeFile(full, encrypt(JSON.stringify({ mime, data: buf.toString('base64') })));
  return key;
}

export async function readFile(key: string): Promise<{ mime: string; buf: Buffer }> {
  if (key.includes('..')) throw new Error('Invalid key');
  const raw = await fs.readFile(path.join(ROOT, key), 'utf8');
  const { mime, data } = JSON.parse(decrypt(raw));
  return { mime, buf: Buffer.from(data, 'base64') };
}
