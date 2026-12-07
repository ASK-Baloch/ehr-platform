import fs from 'fs/promises';
import path from 'path';
import crypto from 'crypto';
import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { encrypt, decrypt } from '../utils/crypto';

/**
 * File storage for photos, scans and reports (spec 2.5.3 Cloud Storage API).
 * Two drivers with the same interface, chosen by STORAGE_DRIVER:
 *  - local (default): files under UPLOAD_DIR.
 *  - s3: any S3-compatible bucket (AWS S3, Azure via S3 gateway, Cloudflare R2, MinIO), set with S3_BUCKET, S3_REGION,
 *    and optionally S3_ENDPOINT, S3_PREFIX, S3_FORCE_PATH_STYLE. Credentials come from the standard AWS variables or role.
 * Either way, files are encrypted by the app before they leave it (F-076) and are only served through authenticated,
 * audited routes. The bucket never holds readable patient data, and objects are written with server-side encryption too.
 */
const ROOT = process.env.UPLOAD_DIR ?? path.resolve(process.cwd(), 'uploads');
const ALLOWED: Record<string, string> = {
  'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'application/pdf': 'pdf', 'application/dicom': 'dcm',
};
export const MAX_UPLOAD_BYTES = 15 * 1024 * 1024;

interface Driver { name: string; put(key: string, body: string): Promise<void>; get(key: string): Promise<string>; remove(key: string): Promise<void> }

const localDriver: Driver = {
  name: 'local',
  async put(key, body) { const full = path.join(ROOT, key); await fs.mkdir(path.dirname(full), { recursive: true }); await fs.writeFile(full, body, { mode: 0o600 }); },
  async get(key) { return fs.readFile(path.join(ROOT, key), 'utf8'); },
  async remove(key) { await fs.rm(path.join(ROOT, key), { force: true }); },
};

function s3Driver(): Driver {
  const bucket = process.env.S3_BUCKET;
  if (!bucket) throw new Error('STORAGE_DRIVER=s3 needs S3_BUCKET');
  const prefix = (process.env.S3_PREFIX ?? '').replace(/^\/+|\/+$/g, '');
  const k = (key: string) => (prefix ? `${prefix}/${key}` : key);
  const client = new S3Client({
    region: process.env.S3_REGION ?? 'us-east-1',
    endpoint: process.env.S3_ENDPOINT || undefined,
    forcePathStyle: process.env.S3_FORCE_PATH_STYLE === 'true',
  });
  const sse = process.env.S3_SERVER_SIDE_ENCRYPTION === 'none' ? undefined : (process.env.S3_SERVER_SIDE_ENCRYPTION ?? 'AES256') as any;
  return {
    name: 's3',
    async put(key, body) {
      await client.send(new PutObjectCommand({ Bucket: bucket, Key: k(key), Body: body, ContentType: 'application/octet-stream', ServerSideEncryption: sse }));
    },
    async get(key) {
      const r = await client.send(new GetObjectCommand({ Bucket: bucket, Key: k(key) }));
      return (r.Body as any).transformToString('utf8');
    },
    async remove(key) { await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: k(key) })); },
  };
}

let driver: Driver | null = null;
export function storageDriver(): Driver {
  if (!driver) driver = (process.env.STORAGE_DRIVER ?? 'local') === 's3' ? s3Driver() : localDriver;
  return driver;
}
/** For tests: re-read STORAGE_DRIVER and friends. */
export function resetStorageDriver() { driver = null; }

export function parseDataUrl(dataUrl: string): { mime: string; buf: Buffer } {
  const m = /^data:([\w/+.-]+);base64,(.+)$/s.exec(dataUrl);
  if (!m) throw new Error('Invalid file data');
  return { mime: m[1], buf: Buffer.from(m[2], 'base64') };
}

const checkKey = (key: string) => { if (key.includes('..') || key.startsWith('/')) throw new Error('Invalid key'); };

export async function saveFile(folder: string, mime: string, buf: Buffer): Promise<string> {
  if (!ALLOWED[mime]) throw new Error(`File type ${mime} is not allowed`);
  if (buf.length > MAX_UPLOAD_BYTES) throw new Error('File is too large (15 MB max)');
  const key = `${folder}/${crypto.randomUUID()}.${ALLOWED[mime]}`;
  await storageDriver().put(key, encrypt(JSON.stringify({ mime, data: buf.toString('base64') })));
  return key;
}

export async function readFile(key: string): Promise<{ mime: string; buf: Buffer }> {
  checkKey(key);
  const { mime, data } = JSON.parse(decrypt(await storageDriver().get(key)));
  return { mime, buf: Buffer.from(data, 'base64') };
}

export async function deleteFile(key: string): Promise<void> {
  checkKey(key);
  await storageDriver().remove(key);
}
