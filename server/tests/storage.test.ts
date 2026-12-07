import fs from 'fs';
import os from 'os';
import path from 'path';
import { deleteFile, readFile, resetStorageDriver, saveFile, storageDriver } from '../src/services/storage';

/** Spec 2.5.3 cloud storage: same encrypted-file behaviour on the local disk and on an S3-compatible bucket. */
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
const saved = { ...process.env };
afterEach(() => { process.env = { ...saved }; resetStorageDriver(); });

async function roundTrip() {
  const key = await saveFile('images', 'image/png', png);
  const back = await readFile(key);
  expect(back.mime).toBe('image/png');
  expect(back.buf.equals(png)).toBe(true);
  return key;
}

it('local driver stores files encrypted and reads them back', async () => {
  process.env.UPLOAD_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'ehr-up-'));
  jest.resetModules();
  const s = await import('../src/services/storage');
  const key = await s.saveFile('images', 'image/png', png);
  const raw = fs.readFileSync(path.join(process.env.UPLOAD_DIR, key), 'utf8');
  expect(raw).not.toContain(png.toString('base64'));
  expect((await s.readFile(key)).buf.equals(png)).toBe(true);
  await expect(s.readFile('../etc/passwd')).rejects.toThrow('Invalid key');
  await expect(s.saveFile('images', 'text/html', Buffer.from('<script>'))).rejects.toThrow('not allowed');
});

const s3It = process.env.S3_TEST_ENDPOINT ? it : it.skip;
s3It('S3 driver stores encrypted objects in the bucket and reads them back', async () => {
  Object.assign(process.env, {
    STORAGE_DRIVER: 's3', S3_BUCKET: 'ehr-test', S3_ENDPOINT: process.env.S3_TEST_ENDPOINT, S3_FORCE_PATH_STYLE: 'true', S3_PREFIX: 'test',
    S3_SERVER_SIDE_ENCRYPTION: 'none', AWS_ACCESS_KEY_ID: 'test', AWS_SECRET_ACCESS_KEY: 'test', S3_REGION: 'us-east-1',
  });
  resetStorageDriver();
  expect(storageDriver().name).toBe('s3');
  const key = await roundTrip();
  const res = await fetch(`${process.env.S3_TEST_ENDPOINT}/ehr-test/test/${key}`);
  expect(res.status).toBe(200);
  expect(await res.text()).not.toContain(png.toString('base64'));
  await deleteFile(key);
  await expect(readFile(key)).rejects.toThrow();
});
