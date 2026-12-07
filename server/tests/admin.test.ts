import { AuditLog } from '../src/models';
import { client, closeDb, login, resetDb } from './helpers';

beforeAll(resetDb);
afterAll(closeDb);

describe('UC-03 manage users and roles', () => {
  it('admin creates a user with a role; the user lands on that dashboard; action is audited', async () => {
    const admin = await login('admin');
    const roles = (await admin.get('/api/admin/roles')).body.roles;
    const nurseRole = roles.find((r: any) => r.code === 'nurse');
    const r = await admin.post('/api/admin/users').send({ username: 'nurse.new', email: 'nurse.new@example.org', full_name: 'New Nurse', role_id: nurseRole.role_id, password: 'Nurse#2026a' });
    expect(r.status).toBe(201);
    const dup = await admin.post('/api/admin/users').send({ username: 'nurse.new', email: 'x@example.org', full_name: 'Dup', role_id: nurseRole.role_id, password: 'Nurse#2026a' });
    expect(dup.status).toBe(409);
    expect(await AuditLog.count({ where: { action: 'USER_CREATED' } })).toBe(1);
    const c = await client();
    const l = await c.post('/api/auth/login').send({ identifier: 'nurse.new', password: 'Nurse#2026a' });
    expect(l.body.user.dashboard).toBe('/nurse');
  });

  it('hospital admin cannot grant Super Admin; role change ends the user\'s sessions', async () => {
    const admin = await login('admin');
    const roles = (await admin.get('/api/admin/roles')).body.roles;
    const sa = roles.find((r: any) => r.code === 'super_admin');
    const doc = roles.find((r: any) => r.code === 'doctor');
    const users = (await admin.get('/api/admin/users?q=nurse.new')).body.rows;
    const id = users[0].user_id;
    expect((await admin.put(`/api/admin/users/${id}`).send({ role_id: sa.role_id })).status).toBe(403);
    const nurse = await login('nurse.new', 'Nurse#2026a');
    expect((await admin.put(`/api/admin/users/${id}`).send({ role_id: doc.role_id })).status).toBe(200);
    expect((await nurse.get('/api/auth/me')).status).toBe(401);
  });

  it('RBAC: non-admin roles cannot reach user management or audit logs', async () => {
    const doc = await login('dr.smith');
    expect((await doc.get('/api/admin/users')).status).toBe(403);
    expect((await doc.get('/api/admin/audit-logs')).status).toBe(403);
    expect((await doc.post('/api/admin/departments').send({ name: 'X Dept' })).status).toBe(403);
    const anon = await client();
    expect((await anon.get('/api/admin/users')).status).toBe(401);
  });

  it('departments and wards can be managed', async () => {
    const admin = await login('admin');
    const d = await admin.post('/api/admin/departments').send({ name: 'Cardiology' });
    expect(d.status).toBe(201);
    const w = await admin.post('/api/admin/wards').send({ department_id: d.body.department_id, name: 'Cardiac ICU', ward_type: 'ICU', bed_count: 12 });
    expect(w.status).toBe(201);
    const list = (await admin.get('/api/admin/departments')).body;
    expect(list.find((x: any) => x.name === 'Cardiology').Wards).toHaveLength(1);
  });

  it('F-077: audit log viewer filters and records its own use', async () => {
    const sa = await login('superadmin');
    const r = await sa.get('/api/admin/audit-logs?action=LOGIN_SUCCESS');
    expect(r.status).toBe(200);
    expect(r.body.rows.every((x: any) => x.action === 'LOGIN_SUCCESS')).toBe(true);
    expect(await AuditLog.count({ where: { action: 'AUDIT_LOG_VIEWED' } })).toBeGreaterThan(0);
  });

  it('settings are validated by type', async () => {
    const sa = await login('superadmin');
    expect((await sa.put('/api/admin/settings/security.ip_allowlist').send({ value: 'nope' })).status).toBe(400);
    expect((await sa.put('/api/admin/settings/facility.name').send({ value: 'Mercy General' })).status).toBe(200);
  });
});
