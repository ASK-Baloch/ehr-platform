import { totp } from '../src/utils/totp';
import { AuditLog, Session, User } from '../src/models';
import { sentMail } from '../src/services/mailer';
import { setSetting } from '../src/services/settings';
import { client, closeDb, login, PASSWORD, resetDb } from './helpers';

beforeAll(resetDb);
afterAll(closeDb);

describe('UC-01 login', () => {
  it('F-001/F-002: logs in by username or email and returns the role dashboard', async () => {
    const c = await client();
    const r = await c.post('/api/auth/login').send({ identifier: 'dr.smith', password: PASSWORD });
    expect(r.status).toBe(200);
    expect(r.body.user.role).toBe('doctor');
    expect(r.body.user.dashboard).toBe('/doctor');
    expect(r.body.user.permissions).toContain('prescriptions.write');
    const c2 = await client();
    const r2 = await c2.post('/api/auth/login').send({ identifier: 'FRONTDESK@example.org', password: PASSWORD });
    expect(r2.body.user.dashboard).toBe('/reception');
    expect((await c2.get('/api/auth/me')).body.user.username).toBe('frontdesk');
  });

  it('N-008: rejects state-changing requests without a CSRF token', async () => {
    const c = await client();
    const r = await c.agent.post('/api/auth/login').send({ identifier: 'admin', password: PASSWORD });
    expect(r.status).toBe(403);
  });

  it('F-007/F-008: logs failures and locks after 3 bad passwords', async () => {
    const c = await client();
    for (let i = 0; i < 2; i++) expect((await c.post('/api/auth/login').send({ identifier: 'labtech', password: 'wrong' })).status).toBe(401);
    expect((await c.post('/api/auth/login').send({ identifier: 'labtech', password: 'wrong' })).status).toBe(423);
    expect((await c.post('/api/auth/login').send({ identifier: 'labtech', password: PASSWORD })).status).toBe(423);
    const fails = await AuditLog.count({ where: { action: 'LOGIN_FAILED', success: false } });
    expect(fails).toBeGreaterThanOrEqual(3);
    expect(await AuditLog.count({ where: { action: 'ACCOUNT_LOCKED' } })).toBe(1);
    // admin unlocks (UC-03)
    const admin = await login('admin');
    const u: any = await User.findOne({ where: { username: 'labtech' } });
    expect((await admin.post(`/api/admin/users/${u.user_id}/unlock`)).status).toBe(200);
    expect((await c.post('/api/auth/login').send({ identifier: 'labtech', password: PASSWORD })).status).toBe(200);
  });

  it('logs unknown-account attempts without revealing the account does not exist', async () => {
    const c = await client();
    const r = await c.post('/api/auth/login').send({ identifier: 'nobody', password: 'x' });
    expect(r.status).toBe(401);
    expect(r.body.error).toBe('Invalid username/email or password');
  });

  it('F-005: session times out after 15 minutes of inactivity', async () => {
    const c = await login('nurse.kim');
    expect((await c.get('/api/auth/me')).status).toBe(200);
    const u: any = await User.findOne({ where: { username: 'nurse.kim' } });
    await Session.update({ last_activity_at: new Date(Date.now() - 16 * 60_000) }, { where: { user_id: u.user_id } });
    const r = await c.get('/api/auth/me');
    expect(r.status).toBe(401);
    expect(r.body.error).toMatch(/timed out/);
  });

  it('F-009: Remember Me sets a persistent cookie', async () => {
    const c = await client();
    const r = await c.post('/api/auth/login').send({ identifier: 'pharmacist', password: PASSWORD, rememberMe: true });
    expect((r.headers['set-cookie'] as unknown as string[]).find((h) => h.startsWith('ehr_session'))).toMatch(/Max-Age=604800/);
  });

  it('logout revokes the session', async () => {
    const c = await login('dr.lee');
    await c.post('/api/auth/logout');
    expect((await c.get('/api/auth/me')).status).toBe(401);
  });
});

describe('UC-02 password reset', () => {
  it('F-003/F-004: emails a one-time link and enforces complexity', async () => {
    const c = await client();
    const neutral = await c.post('/api/auth/forgot-password').send({ email: 'unknown@example.org' });
    expect(neutral.body.message).toMatch(/If that email is registered/);
    await c.post('/api/auth/forgot-password').send({ email: 'dr_lee@example.org' });
    const mail = sentMail.find((m) => m.to === 'dr_lee@example.org')!;
    const token = decodeURIComponent(/token=([^\s]+)/.exec(mail.text)![1]);
    expect((await c.post('/api/auth/reset-password').send({ token, password: 'short' })).status).toBe(400);
    expect((await c.post('/api/auth/reset-password').send({ token, password: 'NoSpecial123' })).status).toBe(400);
    expect((await c.post('/api/auth/reset-password').send({ token, password: 'New#Pass2026' })).status).toBe(200);
    expect((await c.post('/api/auth/reset-password').send({ token, password: 'Other#Pass2026' })).status).toBe(400); // token reused
    expect((await c.post('/api/auth/login').send({ identifier: 'dr.lee', password: 'New#Pass2026' })).status).toBe(200);
  });

  it('F-010: stores bcrypt hashes with cost 12', async () => {
    const u: any = await User.findOne({ where: { username: 'dr.lee' } });
    expect(u.password_hash).toMatch(/^\$2[aby]\$12\$/);
  });
});

describe('F-006 two-factor authentication', () => {
  it('sets up TOTP, then requires the code at login', async () => {
    const c = await login('frontdesk');
    const setup = await c.post('/api/auth/mfa/setup');
    expect(setup.body.qrDataUrl).toMatch(/^data:image\/png/);
    const secret = setup.body.secret;
    expect((await c.post('/api/auth/mfa/enable').send({ code: '000000' })).status).toBe(400);
    expect((await c.post('/api/auth/mfa/enable').send({ code: totp(secret) })).status).toBe(200);
    const c2 = await client();
    const step1 = await c2.post('/api/auth/login').send({ identifier: 'frontdesk', password: PASSWORD });
    expect(step1.body.mfaRequired).toBe(true);
    expect((await c2.get('/api/auth/me')).status).toBe(401);
    const step2 = await c2.post('/api/auth/login/mfa').send({ mfaToken: step1.body.mfaToken, code: totp(secret) });
    expect(step2.status).toBe(200);
    expect((await c2.get('/api/auth/me')).body.user.mfa_enabled).toBe(true);
  });
});

describe('F-081 IP restrictions', () => {
  it('blocks staff sign-in from outside the allowlist', async () => {
    await setSetting('security.ip_allowlist', ['10.1.0.0/16']);
    const c = await client();
    const r = await c.post('/api/auth/login').set('X-Forwarded-For', '203.0.113.9').send({ identifier: 'admin', password: PASSWORD });
    expect(r.status).toBe(403);
    const ok = await c.post('/api/auth/login').set('X-Forwarded-For', '10.1.4.20').send({ identifier: 'admin', password: PASSWORD });
    expect(ok.status).toBe(200);
    await setSetting('security.ip_allowlist', []);
  });
});
