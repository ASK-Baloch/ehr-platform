import { Router } from 'express';
import { Op, WhereOptions } from 'sequelize';
import { z } from 'zod';
import { AuditLog, Department, Permission, Role, RolePermission, Session, User, Ward } from '../models';
import { authenticate, requirePermission } from '../middleware/auth';
import { audit } from '../services/audit';
import { DEFAULT_SETTINGS, getSetting, setSetting } from '../services/settings';
import { asyncHandler, HttpError, pageParams, parse } from '../utils/http';
import { hashPassword, passwordProblems } from '../utils/password';
import { PERMISSIONS } from '../rbac';
import { sequelize } from '../db';

export const adminRouter = Router();
adminRouter.use(authenticate);

const PUBLIC_USER_ATTRS = ['user_id', 'username', 'email', 'full_name', 'phone', 'status', 'role_id', 'department_id', 'npi', 'license_number',
  'specialty', 'mfa_enabled', 'last_login_at', 'locked_until', 'failed_login_attempts', 'created_at'];

/* ---------------- Users & roles (UC-03) ---------------- */
adminRouter.get('/roles', asyncHandler(async (_req, res) => {
  const roles = await Role.findAll({ include: [{ model: Permission, through: { attributes: [] } }], order: [['role_id', 'ASC']] });
  res.json({ roles, permissions: Object.entries(PERMISSIONS).map(([code, description]) => ({ code, description })) });
}));

adminRouter.put('/roles/:id/permissions', requirePermission('roles.manage'), asyncHandler(async (req, res) => {
  const { permissions } = parse(z.object({ permissions: z.array(z.string()) }), req.body);
  const role: any = await Role.findByPk(req.params.id as string);
  if (!role) throw new HttpError(404, 'Role not found');
  if (role.code === 'super_admin') throw new HttpError(400, 'Super Admin always has every permission');
  const perms: any[] = await Permission.findAll({ where: { code: { [Op.in]: permissions } } });
  await sequelize.transaction(async (t) => {
    await RolePermission.destroy({ where: { role_id: role.role_id }, transaction: t });
    await RolePermission.bulkCreate(perms.map((p) => ({ role_id: role.role_id, permission_id: p.permission_id })), { transaction: t });
  });
  await audit(req, { action: 'ROLE_PERMISSIONS_UPDATED', entityType: 'Role', entityId: role.role_id, details: { permissions } });
  res.json({ ok: true });
}));

adminRouter.get('/users', requirePermission('users.manage'), asyncHandler(async (req, res) => {
  const { limit, offset, page, pageSize } = pageParams(req.query);
  const where: WhereOptions = {};
  const q = String(req.query.q ?? '').trim();
  if (q) Object.assign(where, { [Op.or]: [{ full_name: { [Op.iLike]: `%${q}%` } }, { email: { [Op.iLike]: `%${q}%` } }, { username: { [Op.iLike]: `%${q}%` } }] });
  if (req.query.status) Object.assign(where, { status: String(req.query.status) });
  const roleWhere = req.query.role ? { code: String(req.query.role) } : undefined;
  const { rows, count } = await User.findAndCountAll({
    where, attributes: PUBLIC_USER_ATTRS, limit, offset, order: [['full_name', 'ASC']],
    include: [{ model: Role, where: roleWhere, attributes: ['role_id', 'code', 'name'] }, { model: Department, attributes: ['department_id', 'name'] }],
  });
  res.json({ rows, total: count, page, pageSize });
}));

const userBody = z.object({
  username: z.string().trim().toLowerCase().regex(/^[a-z0-9._-]{3,80}$/, 'Use 3-80 letters, numbers, dots, dashes or underscores'),
  email: z.string().trim().toLowerCase().email(),
  full_name: z.string().trim().min(2).max(150),
  phone: z.string().trim().max(20).optional().nullable(),
  role_id: z.coerce.number().int(),
  department_id: z.coerce.number().int().optional().nullable(),
  npi: z.string().regex(/^\d{10}$/, 'NPI must be 10 digits').optional().nullable().or(z.literal('')),
  license_number: z.string().max(60).optional().nullable(),
  specialty: z.string().max(100).optional().nullable(),
  password: z.string().optional(),
  status: z.enum(['active', 'inactive']).optional(),
});

/** Only a Super Admin may create or promote Super Admins (UC-03 alt 2: unauthorized role assignment). */
async function assertRoleAssignable(req: any, roleId: number) {
  const role: any = await Role.findByPk(roleId);
  if (!role) throw new HttpError(400, 'Unknown role');
  if (role.code === 'super_admin' && req.user.role !== 'super_admin') throw new HttpError(403, 'Only a Super Admin can assign the Super Admin role');
  return role;
}

adminRouter.post('/users', requirePermission('users.manage'), asyncHandler(async (req, res) => {
  const body = parse(userBody.extend({ password: z.string() }), req.body);
  const role = await assertRoleAssignable(req, body.role_id);
  const problems = passwordProblems(body.password);
  if (problems.length) throw new HttpError(400, 'Password does not meet the rules', { password: problems });
  const dup = await User.findOne({ where: { [Op.or]: [{ email: body.email }, { username: body.username }] } });
  if (dup) throw new HttpError(409, 'A user with this email or username already exists');
  const user: any = await User.create({ ...body, npi: body.npi || null, password_hash: await hashPassword(body.password), password_changed_at: new Date(), status: body.status ?? 'active' });
  await audit(req, { action: 'USER_CREATED', entityType: 'User', entityId: user.user_id, details: { role: role.code, username: body.username } });
  res.status(201).json(await User.findByPk(user.user_id, { attributes: PUBLIC_USER_ATTRS, include: [Role, Department] }));
}));

adminRouter.put('/users/:id', requirePermission('users.manage'), asyncHandler(async (req, res) => {
  const body = parse(userBody.partial(), req.body);
  const user: any = await User.findByPk(req.params.id as string, { include: [Role] });
  if (!user) throw new HttpError(404, 'User not found');
  if (user.Role.code === 'super_admin' && req.user!.role !== 'super_admin') throw new HttpError(403, 'Only a Super Admin can edit a Super Admin');
  if (body.role_id) await assertRoleAssignable(req, body.role_id);
  if (body.email || body.username) {
    const dup = await User.findOne({ where: { user_id: { [Op.ne]: user.user_id }, [Op.or]: [body.email ? { email: body.email } : {}, body.username ? { username: body.username } : {}].filter((o) => Object.keys(o).length) } });
    if (dup) throw new HttpError(409, 'A user with this email or username already exists');
  }
  const updates: any = { ...body };
  delete updates.password;
  if (updates.npi === '') updates.npi = null;
  if (body.password) {
    const problems = passwordProblems(body.password);
    if (problems.length) throw new HttpError(400, 'Password does not meet the rules', { password: problems });
    updates.password_hash = await hashPassword(body.password);
    updates.password_changed_at = new Date();
  }
  const before = { role_id: user.role_id, status: user.status, department_id: user.department_id };
  await user.update(updates);
  // Role or status changes take effect immediately: end existing sessions (UC-03 post-condition 2).
  if (updates.role_id || updates.status === 'inactive' || updates.password_hash) await Session.update({ revoked_at: new Date() }, { where: { user_id: user.user_id, revoked_at: null } });
  await audit(req, { action: 'USER_UPDATED', entityType: 'User', entityId: user.user_id, details: { before, changed: Object.keys(updates).filter((k) => k !== 'password_hash') } });
  res.json(await User.findByPk(user.user_id, { attributes: PUBLIC_USER_ATTRS, include: [Role, Department] }));
}));

adminRouter.post('/users/:id/unlock', requirePermission('users.manage'), asyncHandler(async (req, res) => {
  const user: any = await User.findByPk(req.params.id as string);
  if (!user) throw new HttpError(404, 'User not found');
  await user.update({ failed_login_attempts: 0, locked_until: null });
  await audit(req, { action: 'USER_UNLOCKED', entityType: 'User', entityId: user.user_id });
  res.json({ ok: true });
}));

adminRouter.post('/users/:id/reset-mfa', requirePermission('users.manage'), asyncHandler(async (req, res) => {
  const user: any = await User.findByPk(req.params.id as string);
  if (!user) throw new HttpError(404, 'User not found');
  await user.update({ mfa_enabled: false, mfa_secret_enc: null });
  await audit(req, { action: 'USER_MFA_RESET', entityType: 'User', entityId: user.user_id });
  res.json({ ok: true });
}));

adminRouter.get('/users/:id/sessions', requirePermission('users.manage'), asyncHandler(async (req, res) => {
  res.json(await Session.findAll({ where: { user_id: req.params.id as string }, attributes: { exclude: ['token_hash'] }, order: [['created_at', 'DESC']], limit: 50 }));
}));

/* ---------------- Departments & wards (1.5.3) ---------------- */
const deptBody = z.object({ name: z.string().trim().min(2).max(100), description: z.string().max(2000).optional().nullable(), status: z.enum(['active', 'inactive']).optional() });

adminRouter.get('/departments', asyncHandler(async (_req, res) => {
  const rows = await Department.findAll({ include: [Ward], order: [['name', 'ASC'], [Ward, 'name', 'ASC']] });
  const counts: any[] = await User.findAll({ attributes: ['department_id', [sequelize.fn('COUNT', sequelize.col('user_id')), 'staff']], group: ['department_id'], raw: true });
  const byDept = new Map(counts.map((c) => [String(c.department_id), Number(c.staff)]));
  res.json(rows.map((d: any) => ({ ...d.toJSON(), staff_count: byDept.get(String(d.department_id)) ?? 0 })));
}));
adminRouter.post('/departments', requirePermission('departments.manage'), asyncHandler(async (req, res) => {
  const d: any = await Department.create(parse(deptBody, req.body));
  await audit(req, { action: 'DEPARTMENT_CREATED', entityType: 'Department', entityId: d.department_id });
  res.status(201).json(d);
}));
adminRouter.put('/departments/:id', requirePermission('departments.manage'), asyncHandler(async (req, res) => {
  const d: any = await Department.findByPk(req.params.id as string);
  if (!d) throw new HttpError(404, 'Department not found');
  await d.update(parse(deptBody.partial(), req.body));
  await audit(req, { action: 'DEPARTMENT_UPDATED', entityType: 'Department', entityId: d.department_id });
  res.json(d);
}));

const wardBody = z.object({ department_id: z.coerce.number().int(), name: z.string().trim().min(1).max(100), ward_type: z.string().max(40).optional().nullable(),
  bed_count: z.coerce.number().int().min(0).max(1000), status: z.enum(['active', 'inactive']).optional() });
adminRouter.post('/wards', requirePermission('departments.manage'), asyncHandler(async (req, res) => {
  const w: any = await Ward.create(parse(wardBody, req.body));
  await audit(req, { action: 'WARD_CREATED', entityType: 'Ward', entityId: w.ward_id });
  res.status(201).json(w);
}));
adminRouter.put('/wards/:id', requirePermission('departments.manage'), asyncHandler(async (req, res) => {
  const w: any = await Ward.findByPk(req.params.id as string);
  if (!w) throw new HttpError(404, 'Ward not found');
  await w.update(parse(wardBody.partial(), req.body));
  await audit(req, { action: 'WARD_UPDATED', entityType: 'Ward', entityId: w.ward_id });
  res.json(w);
}));

/* ---------------- System settings (admin configuration panel, 2.5.1) ---------------- */
adminRouter.get('/settings', requirePermission('settings.manage'), asyncHandler(async (_req, res) => {
  const out: any[] = [];
  for (const [key, meta] of Object.entries(DEFAULT_SETTINGS)) out.push({ key, description: meta.description, value: await getSetting(key) });
  res.json(out);
}));
adminRouter.put('/settings/:key', requirePermission('settings.manage'), asyncHandler(async (req, res) => {
  const key = req.params.key as string;
  if (!(key in DEFAULT_SETTINGS)) throw new HttpError(404, 'Unknown setting');
  const { value } = parse(z.object({ value: z.any() }), req.body);
  const expected = typeof DEFAULT_SETTINGS[key].value;
  if (Array.isArray(DEFAULT_SETTINGS[key].value) ? !Array.isArray(value) : typeof value !== expected) throw new HttpError(400, `Value must be of type ${Array.isArray(DEFAULT_SETTINGS[key].value) ? 'list' : expected}`);
  const before = await getSetting(key);
  await setSetting(key, value);
  await audit(req, { action: 'SETTING_UPDATED', entityType: 'SystemSetting', entityId: key, details: { before, after: value } });
  res.json({ key, value });
}));

/* ---------------- Audit log viewer (F-077, UC-21) ---------------- */
adminRouter.get('/audit-logs', requirePermission('audit.view'), asyncHandler(async (req, res) => {
  const { limit, offset, page, pageSize } = pageParams(req.query);
  const where: any = {};
  if (req.query.userId) where.user_id = String(req.query.userId);
  if (req.query.patientId) where.patient_id = String(req.query.patientId);
  if (req.query.action) where.action = { [Op.iLike]: `%${String(req.query.action)}%` };
  if (req.query.entityType) where.entity_type = String(req.query.entityType);
  if (req.query.success === 'false') where.success = false;
  if (req.query.from || req.query.to) {
    where.created_at = {};
    if (req.query.from) where.created_at[Op.gte] = new Date(String(req.query.from));
    if (req.query.to) where.created_at[Op.lte] = new Date(String(req.query.to));
  }
  const { rows, count } = await AuditLog.findAndCountAll({
    where, limit, offset, order: [['created_at', 'DESC']],
    include: [{ model: User, attributes: ['user_id', 'username', 'full_name'] }],
  });
  await audit(req, { action: 'AUDIT_LOG_VIEWED', entityType: 'AuditLog', details: { filters: req.query } });
  res.json({ rows, total: count, page, pageSize });
}));
