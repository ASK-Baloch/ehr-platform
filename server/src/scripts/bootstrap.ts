import { Department, Permission, Role, RolePermission, SystemSetting, User } from '../models';
import { sequelize } from '../db';
import { PERMISSIONS, ROLES, permissionsForRole } from '../rbac';
import { DEFAULT_SETTINGS } from '../services/settings';
import { hashPassword } from '../utils/password';

/** Creates tables and reference data (roles, permissions, settings). Safe to run repeatedly. */
export async function syncSchema(opts: { force?: boolean } = {}) {
  await sequelize.sync({ force: !!opts.force });
}

export async function seedReferenceData() {
  for (const [code, description] of Object.entries(PERMISSIONS)) await Permission.findOrCreate({ where: { code }, defaults: { code, description } });
  const perms: any[] = await Permission.findAll();
  const permId = new Map(perms.map((p) => [p.code, p.permission_id]));
  for (const [code, r] of Object.entries(ROLES)) {
    const [role]: any = await Role.findOrCreate({ where: { code }, defaults: { code, name: r.name, description: r.description } });
    const existing = await RolePermission.count({ where: { role_id: role.role_id } });
    // Only seed permissions for new roles; admins may have customized existing ones. Super Admin always gets all.
    if (existing === 0 || code === 'super_admin') {
      await RolePermission.destroy({ where: { role_id: role.role_id } });
      await RolePermission.bulkCreate(permissionsForRole(code).map((c) => ({ role_id: role.role_id, permission_id: permId.get(c) })));
    }
  }
  for (const [key, meta] of Object.entries(DEFAULT_SETTINGS)) await SystemSetting.findOrCreate({ where: { key }, defaults: { key, value: meta.value, description: meta.description } });
}

export async function seedDemoData(password: string) {
  const depts = ['Administration', 'Internal Medicine', 'Pediatrics', 'Emergency', 'Surgery', 'Radiology', 'Laboratory', 'Pharmacy', 'Nursing', 'Front Desk', 'Billing'];
  const deptIds: Record<string, number> = {};
  for (const name of depts) { const [d]: any = await Department.findOrCreate({ where: { name }, defaults: { name } }); deptIds[name] = d.department_id; }
  const roles: any[] = await Role.findAll();
  const roleId = new Map(roles.map((r) => [r.code, r.role_id]));
  const hash = await hashPassword(password);
  const users = [
    ['superadmin', 'Sam Super', 'super_admin', 'Administration', null, null],
    ['admin', 'Alex Admin', 'hospital_admin', 'Administration', null, null],
    ['dr.smith', 'Dr. Jordan Smith', 'doctor', 'Internal Medicine', '1234567893', 'Internal Medicine'],
    ['dr.lee', 'Dr. Casey Lee', 'doctor', 'Pediatrics', '1245319599', 'Pediatrics'],
    ['nurse.kim', 'Taylor Kim, RN', 'nurse', 'Nursing', null, null],
    ['frontdesk', 'Morgan Diaz', 'receptionist', 'Front Desk', null, null],
    ['pharmacist', 'Riley Patel, PharmD', 'pharmacist', 'Pharmacy', null, null],
    ['labtech', 'Jamie Chen', 'lab_technician', 'Laboratory', null, null],
  ] as const;
  for (const [username, full_name, role, dept, npi, specialty] of users) {
    await User.findOrCreate({ where: { username }, defaults: {
      username, full_name, email: `${username.replace('.', '_')}@example.org`, password_hash: hash, role_id: roleId.get(role), department_id: deptIds[dept],
      npi, specialty, status: 'active', password_changed_at: new Date(),
    } });
  }
}
