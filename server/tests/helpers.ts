import request from 'supertest';
import { createApp } from '../src/app';
import { sequelize } from '../src/db';
import { seedDemoData, seedReferenceData, syncSchema } from '../src/scripts/bootstrap';
import { clearSettingsCache } from '../src/services/settings';

export const PASSWORD = 'Demo@2026!';
export const app = createApp();

export async function resetDb() {
  await syncSchema({ force: true });
  await seedReferenceData();
  await seedDemoData(PASSWORD);
  clearSettingsCache();
}

/** A cookie-keeping client that echoes the CSRF cookie like the SPA does. */
export async function client() {
  const agent = request.agent(app);
  const r = await agent.get('/api/auth/password-rules');
  const csrf = /ehr_csrf=([^;]+)/.exec((r.headers['set-cookie'] as unknown as string[]).join(';'))![1];
  const wrap = (m: 'post' | 'put' | 'delete') => (url: string) => agent[m](url).set('X-CSRF-Token', csrf);
  return { agent, csrf, get: (u: string) => agent.get(u), post: wrap('post'), put: wrap('put'), del: wrap('delete') };
}

export async function login(username: string, password = PASSWORD) {
  const c = await client();
  const r = await c.post('/api/auth/login').send({ identifier: username, password });
  if (r.status !== 200) throw new Error(`login failed for ${username}: ${r.status} ${JSON.stringify(r.body)}`);
  return c;
}

export const closeDb = () => sequelize.close();
