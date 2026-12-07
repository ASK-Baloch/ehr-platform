/**
 * Creates the first Super Admin on a new installation (demo data is never loaded in production).
 *
 *   ADMIN_PASSWORD='...' node dist/scripts/create-admin.js --username jdoe --email jdoe@hospital.org --name "Jane Doe"
 *   (in development: npm run create-admin -- --username ...)
 *
 * The password is read from ADMIN_PASSWORD so it never appears in shell history or the process list.
 * Turn on two-factor sign-in (F-006) from My account right after the first sign-in.
 */
import { sequelize } from '../db';
import { Department, Role, User } from '../models';
import { hashPassword, passwordProblems } from '../utils/password';
import { migrateOnStart } from './bootstrap';

const arg = (name: string) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : undefined; };

(async () => {
  const username = arg('username'), email = arg('email'), fullName = arg('name');
  const password = process.env.ADMIN_PASSWORD ?? '';
  if (!username || !email || !fullName) {
    console.error('Usage: ADMIN_PASSWORD=... create-admin --username <name> --email <email> --name "<full name>"');
    process.exit(2);
  }
  const problems = passwordProblems(password);
  if (problems.length) { console.error(`ADMIN_PASSWORD: ${problems.join('; ')}`); process.exit(2); }
  await migrateOnStart();
  const role: any = await Role.findOne({ where: { code: 'super_admin' } });
  const [dept]: any = await Department.findOrCreate({ where: { name: 'Administration' }, defaults: { name: 'Administration' } });
  if (await User.findOne({ where: { username } })) throw new Error(`User ${username} already exists`);
  await User.create({ username, email, full_name: fullName, password_hash: await hashPassword(password), role_id: role.role_id,
    department_id: dept.department_id, status: 'active', password_changed_at: new Date() });
  console.log(`Super Admin ${username} created. Sign in and turn on two-factor sign-in under My account.`);
  await sequelize.close();
})().catch(async (e) => { console.error(e.message ?? e); await sequelize.close().catch(() => {}); process.exit(1); });
