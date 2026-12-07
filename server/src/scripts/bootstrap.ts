import { Department, DocumentationTemplate, DrugInteraction, InventoryBatch, LabTest, Medicine, PharmacyInventory, Permission, Role, RolePermission, SystemSetting, User } from '../models';
import { INTERACTIONS, MEDICINES } from '../data/medicines';
import { LAB_TESTS } from '../data/labtests';
import { sequelize } from '../db';
import { PERMISSIONS, ROLES, permissionsForRole } from '../rbac';
import { DEFAULT_SETTINGS } from '../services/settings';
import { hashPassword } from '../utils/password';

/** Creates tables and reference data (roles, permissions, settings). Safe to run repeatedly. */
export async function syncSchema(opts: { force?: boolean; alter?: boolean } = {}) {
  await sequelize.sync({ force: !!opts.force, alter: !!opts.alter && !opts.force });
}

/**
 * Runs on server start (unless DB_AUTO_MIGRATE=false): brings tables up to date with the models and adds new
 * reference data, so upgrades don't need a manual `db:sync`. An advisory lock stops replicas racing each other.
 */
export async function migrateOnStart() {
  // The lock lives in its own transaction (one pooled connection) for as long as the migration runs.
  await sequelize.transaction(async (t) => {
    await sequelize.query("SELECT pg_advisory_xact_lock(hashtext('ehr:migrate'))", { transaction: t });
    await syncSchema({ alter: true });
    await seedReferenceData();
  });
}

export async function seedReferenceData() {
  const added = new Set<string>();
  for (const [code, description] of Object.entries(PERMISSIONS)) {
    const [, created] = await Permission.findOrCreate({ where: { code }, defaults: { code, description } });
    if (created) added.add(code);
  }
  const perms: any[] = await Permission.findAll();
  const permId = new Map(perms.map((p) => [p.code, p.permission_id]));
  for (const [code, r] of Object.entries(ROLES)) {
    const [role]: any = await Role.findOrCreate({ where: { code }, defaults: { code, name: r.name, description: r.description } });
    const existing = await RolePermission.count({ where: { role_id: role.role_id } });
    // Only seed permissions for new roles; admins may have customized existing ones. Super Admin always gets all.
    if (existing === 0 || code === 'super_admin') {
      await RolePermission.destroy({ where: { role_id: role.role_id } });
      await RolePermission.bulkCreate(permissionsForRole(code).map((c) => ({ role_id: role.role_id, permission_id: permId.get(c) })));
    } else {
      // Permissions introduced by an upgrade go to the roles that have them by default.
      const fresh = permissionsForRole(code).filter((c) => added.has(c));
      if (fresh.length) await RolePermission.bulkCreate(fresh.map((c) => ({ role_id: role.role_id, permission_id: permId.get(c) })), { ignoreDuplicates: true });
    }
  }
  for (const [key, meta] of Object.entries(DEFAULT_SETTINGS)) await SystemSetting.findOrCreate({ where: { key }, defaults: { key, value: meta.value, description: meta.description } });
  await seedFormulary();
  await seedTemplates();
  await seedLabCatalog();
}

export async function seedLabCatalog() {
  if (await LabTest.count()) return;
  const u = (t: any) => (t.unit ? ' ' + t.unit : '');
  const range = (t: any) => t.reference_range ?? (t.ref_low != null && t.ref_high != null ? `${t.ref_low}–${t.ref_high}${u(t)}` : t.ref_high != null ? `≤ ${t.ref_high}${u(t)}` : t.ref_low != null ? `≥ ${t.ref_low}${u(t)}` : null);
  await LabTest.bulkCreate(LAB_TESTS.map((t) => ({ ...t, reference_range: range(t) })));
}

/** Starter drug database and interaction table (F-030, F-064). Class rules expand to every drug pair. */
export async function seedFormulary() {
  if (await Medicine.count()) return;
  const meds: any[] = await Medicine.bulkCreate(MEDICINES.map((m) => ({ ...m, status: 'active' })));
  const resolve = (ref: string) => ref.startsWith('class:') ? meds.filter((m) => m.drug_class === ref.slice(6)) : meds.filter((m) => m.generic_name === ref);
  const seen = new Set<string>(); const rows: any[] = [];
  for (const i of INTERACTIONS) {
    for (const a of resolve(i.a)) for (const b of resolve(i.b)) {
      if (a.medicine_id === b.medicine_id) continue;
      const [x, y] = [a.medicine_id, b.medicine_id].sort((p, q) => p - q);
      if (seen.has(`${x}-${y}`)) continue; seen.add(`${x}-${y}`);
      rows.push({ medicine_a_id: x, medicine_b_id: y, severity: i.severity, description: i.description });
    }
  }
  await DrugInteraction.bulkCreate(rows);
}

export async function seedTemplates() {
  if (await DocumentationTemplate.count()) return;
  await DocumentationTemplate.bulkCreate([
    { name: 'General follow-up', subjective: 'Chief complaint:\nHistory of present illness:\nReview of systems:', objective: 'General appearance:\nExam:', assessment: '', plan: 'Medications:\nFollow-up:' },
    { name: 'Upper respiratory infection', subjective: 'Cough/congestion/sore throat for __ days. Fever: \nSick contacts:', objective: 'Pharynx:\nTympanic membranes:\nLungs: clear to auscultation bilaterally', assessment: 'Acute upper respiratory infection (J06.9)', plan: 'Supportive care, fluids, return if worse or fever > 3 days.' },
    { name: 'Hypertension follow-up', subjective: 'Home BP readings:\nMedication adherence:\nSide effects:', objective: 'BP:\nHeart:\nEdema:', assessment: 'Essential hypertension (I10)', plan: 'Continue current regimen. Labs: BMP. Follow-up 3 months.' },
    { name: 'Diabetes follow-up', subjective: 'Glucose log:\nHypoglycemia episodes:\nDiet/exercise:', objective: 'Foot exam:\nWeight/BMI:', assessment: 'Type 2 diabetes mellitus (E11.9)', plan: 'HbA1c, lipid panel, urine microalbumin. Eye exam referral if due.' },
    { name: 'Well child visit', specialty: 'Pediatrics', subjective: 'Feeding:\nSleep:\nDevelopment milestones:', objective: 'Growth parameters plotted on growth chart.\nExam:', assessment: 'Routine child health exam (Z00.129)', plan: 'Immunizations per CDC schedule. Anticipatory guidance.' },
  ]);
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
  await seedDemoInventory();
}

/** Demo stock so dispensing works out of the box: two batches per medicine, one expiring soon for a few to show F-062 alerts. */
export async function seedDemoInventory() {
  if (await PharmacyInventory.count()) return;
  const meds: any[] = await Medicine.findAll({ order: [['medicine_id', 'ASC']] });
  const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
  for (const [i, m] of meds.entries()) {
    const low = i % 9 === 4;
    const inv: any = await PharmacyInventory.create({ medicine_id: m.medicine_id, quantity_on_hand: 0, reorder_level: 50 });
    const batches = [{ batch_code: `B${String(m.medicine_id).padStart(4, '0')}A`, quantity: low ? 20 : 300, expiry_date: day(i % 7 === 3 ? 45 : 540) },
      ...(low ? [] : [{ batch_code: `B${String(m.medicine_id).padStart(4, '0')}B`, quantity: 200, expiry_date: day(720) }])];
    await InventoryBatch.bulkCreate(batches.map((b) => ({ ...b, inventory_id: inv.inventory_id, unit_cost: m.unit_cost, supplier: 'McKesson (demo)', received_at: new Date() })));
    await inv.update({ quantity_on_hand: batches.reduce((s, b) => s + b.quantity, 0) });
  }
}
