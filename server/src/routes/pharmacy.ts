import { Router } from 'express';
import { Op } from 'sequelize';
import { z } from 'zod';
import { sequelize } from '../db';
import { Dispense, InventoryBatch, MedicalRecord, Medicine, Notification, Patient, PatientAllergy, PharmacyInventory, Prescription, PrescriptionItem, Role, User, Visit } from '../models';
import { authenticate, requirePermission } from '../middleware/auth';
import { audit } from '../services/audit';
import { checkPrescription } from '../services/clinical-safety';
import { emitToRole, emitToUser } from '../services/realtime';
import { getSetting } from '../services/settings';
import { asyncHandler, HttpError, parse } from '../utils/http';

/** Pharmacy: inventory with batches, low-stock and expiry alerts (UC-15, F-061–F-063), dispensing with interaction checks (UC-16, F-064), margins (F-074). */
export const pharmacyRouter = Router();
pharmacyRouter.use(authenticate);

const opt = <T extends z.ZodTypeAny>(s: T) => s.optional().nullable().or(z.literal('').transform(() => null));
const dateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD');
const today = () => new Date().toISOString().slice(0, 10);
const addDays = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

/** Stock summary for one medicine: usable (unexpired) quantity, expiring soon, expired. */
function summarize(m: any, warnDays: number) {
  const batches = (m.PharmacyInventory?.batches ?? []).filter((b: any) => b.quantity > 0);
  const t = today(), soon = addDays(warnDays);
  const usable = batches.filter((b: any) => b.expiry_date >= t).reduce((s: number, b: any) => s + b.quantity, 0);
  const expired = batches.filter((b: any) => b.expiry_date < t).reduce((s: number, b: any) => s + b.quantity, 0);
  const expiring = batches.filter((b: any) => b.expiry_date >= t && b.expiry_date <= soon);
  const reorder = m.PharmacyInventory?.reorder_level ?? 0;
  return { usable, expired, expiring_quantity: expiring.reduce((s: number, b: any) => s + b.quantity, 0), next_expiry: batches.filter((b: any) => b.expiry_date >= t).map((b: any) => b.expiry_date).sort()[0] ?? null,
    reorder_level: reorder, low_stock: usable <= reorder, on_hand: m.PharmacyInventory?.quantity_on_hand ?? 0 };
}
const MED_INCLUDE = () => [{ model: PharmacyInventory, include: [{ model: InventoryBatch, as: 'batches' }] }];

/* ---------- Inventory (UC-15) ---------- */
pharmacyRouter.get('/inventory', requirePermission('pharmacy.inventory', 'pharmacy.dispense'), asyncHandler(async (req, res) => {
  const q = String(req.query.q ?? '').trim(); const filter = String(req.query.filter ?? 'all');
  const where: any = {};
  if (q) where[Op.or] = [{ generic_name: { [Op.iLike]: `%${q}%` } }, { brand_name: { [Op.iLike]: `%${q}%` } }, { barcode: q }, { rxnorm_code: q }];
  const warn = await getSetting<number>('pharmacy.expiry_warning_days');
  const meds: any[] = await Medicine.findAll({ where, include: MED_INCLUDE(), order: [['generic_name', 'ASC']] });
  let rows = meds.map((m) => ({ ...m.toJSON(), stock: summarize(m, warn) }));
  if (filter === 'low') rows = rows.filter((r) => r.status === 'active' && r.stock.low_stock);
  if (filter === 'expiring') rows = rows.filter((r) => r.stock.expiring_quantity > 0);
  if (filter === 'expired') rows = rows.filter((r) => r.stock.expired > 0);
  res.json(rows);
}));

pharmacyRouter.get('/alerts', requirePermission('pharmacy.inventory', 'pharmacy.dispense'), asyncHandler(async (_req, res) => {
  const warn = await getSetting<number>('pharmacy.expiry_warning_days');
  const meds: any[] = await Medicine.findAll({ where: { status: 'active' }, include: MED_INCLUDE() });
  const rows = meds.map((m) => ({ medicine_id: m.medicine_id, name: `${m.generic_name} ${m.strength ?? ''}`.trim(), stock: summarize(m, warn) }));
  res.json({ warn_days: warn, low_stock: rows.filter((r) => r.stock.low_stock), expiring: rows.filter((r) => r.stock.expiring_quantity > 0), expired: rows.filter((r) => r.stock.expired > 0) });
}));

/** F-063: barcode lookup (scanner input or camera). */
pharmacyRouter.get('/scan/:code', requirePermission('pharmacy.inventory', 'pharmacy.dispense'), asyncHandler(async (req, res) => {
  const code = String(req.params.code).trim();
  const m: any = await Medicine.findOne({ where: { [Op.or]: [{ barcode: code }, { rxnorm_code: code }] }, include: MED_INCLUDE() });
  if (m) return res.json({ kind: 'medicine', medicine: { ...m.toJSON(), stock: summarize(m, await getSetting<number>('pharmacy.expiry_warning_days')) } });
  const b: any = await InventoryBatch.findOne({ where: { batch_code: code }, include: [{ model: PharmacyInventory, include: [Medicine] }] });
  if (b) return res.json({ kind: 'batch', batch: b });
  throw new HttpError(404, 'No medicine or batch with this barcode');
}));

const medBody = z.object({
  generic_name: z.string().trim().min(2).max(120), brand_name: opt(z.string().max(120)), strength: opt(z.string().max(50)), dosage_form: opt(z.string().max(50)),
  barcode: opt(z.string().trim().regex(/^[0-9A-Za-z-]{6,60}$/, 'Barcode should be 6–60 letters/digits')), rxnorm_code: opt(z.string().max(20)), drug_class: opt(z.string().max(60)),
  default_dosage: opt(z.string().max(80)), default_frequency: opt(z.string().max(80)), max_daily_dose: opt(z.string().max(80)),
  unit_cost: opt(z.coerce.number().min(0)), unit_price: opt(z.coerce.number().min(0)), is_taxable: z.boolean().optional(), is_controlled: z.boolean().optional(),
  pediatric_caution: z.boolean().optional(), geriatric_caution: z.boolean().optional(), status: z.enum(['active', 'inactive']).optional(), reorder_level: opt(z.coerce.number().int().min(0)),
});
async function barcodeFree(code: string | null | undefined, exceptId?: number) {
  if (!code) return;
  const other: any = await Medicine.findOne({ where: { barcode: code } });
  if (other && Number(other.medicine_id) !== exceptId) throw new HttpError(409, `Barcode already used by ${other.generic_name}`); // UC-15 alt 1
}
pharmacyRouter.post('/medicines', requirePermission('pharmacy.inventory'), asyncHandler(async (req, res) => {
  const { reorder_level, ...b } = parse(medBody, req.body);
  await barcodeFree(b.barcode);
  const m: any = await sequelize.transaction(async (t) => {
    const med: any = await Medicine.create({ ...b, status: b.status ?? 'active' }, { transaction: t });
    await PharmacyInventory.create({ medicine_id: med.medicine_id, quantity_on_hand: 0, reorder_level: reorder_level ?? 0 }, { transaction: t });
    return med;
  });
  await audit(req, { action: 'MEDICINE_CREATED', entityType: 'Medicine', entityId: m.medicine_id });
  res.status(201).json(m);
}));
pharmacyRouter.put('/medicines/:id', requirePermission('pharmacy.inventory'), asyncHandler(async (req, res) => {
  const m: any = await Medicine.findByPk(req.params.id as string, { include: [PharmacyInventory] });
  if (!m) throw new HttpError(404, 'Medicine not found');
  const { reorder_level, ...b } = parse(medBody.partial(), req.body);
  await barcodeFree(b.barcode, Number(m.medicine_id));
  await m.update(b);
  if (reorder_level != null) {
    if (m.PharmacyInventory) await m.PharmacyInventory.update({ reorder_level }); else await PharmacyInventory.create({ medicine_id: m.medicine_id, reorder_level, quantity_on_hand: 0 });
  }
  await audit(req, { action: 'MEDICINE_UPDATED', entityType: 'Medicine', entityId: m.medicine_id, details: { ...b, reorder_level } });
  res.json(m);
}));

async function inventoryFor(medicineId: number | string, t?: any) {
  const [inv]: any = await PharmacyInventory.findOrCreate({ where: { medicine_id: medicineId }, defaults: { medicine_id: medicineId, quantity_on_hand: 0, reorder_level: 0 }, transaction: t });
  return inv;
}
async function recount(inventoryId: number, t?: any) {
  const total = (await InventoryBatch.sum('quantity', { where: { inventory_id: inventoryId }, transaction: t })) ?? 0;
  await PharmacyInventory.update({ quantity_on_hand: total }, { where: { inventory_id: inventoryId }, transaction: t });
  return total;
}

/** Receive stock (new batch). */
pharmacyRouter.post('/medicines/:id/batches', requirePermission('pharmacy.inventory'), asyncHandler(async (req, res) => {
  const m: any = await Medicine.findByPk(req.params.id as string);
  if (!m) throw new HttpError(404, 'Medicine not found');
  const b = parse(z.object({ batch_code: z.string().trim().min(2).max(60), quantity: z.coerce.number().int().min(1).max(1_000_000), expiry_date: dateStr,
    unit_cost: opt(z.coerce.number().min(0)), supplier: opt(z.string().max(120)) }), req.body);
  if (b.expiry_date < today()) throw new HttpError(400, 'This batch is already expired');
  const batch: any = await sequelize.transaction(async (t) => {
    const inv = await inventoryFor(m.medicine_id, t);
    if (await InventoryBatch.count({ where: { inventory_id: inv.inventory_id, batch_code: b.batch_code }, transaction: t })) throw new HttpError(409, 'This batch code is already recorded for this medicine'); // UC-15 alt 1
    const row: any = await InventoryBatch.create({ ...b, unit_cost: b.unit_cost ?? m.unit_cost, inventory_id: inv.inventory_id, received_at: new Date() }, { transaction: t });
    await recount(inv.inventory_id, t);
    return row;
  });
  await audit(req, { action: 'STOCK_RECEIVED', entityType: 'InventoryBatch', entityId: batch.batch_id, details: { medicine_id: m.medicine_id, quantity: b.quantity, batch: b.batch_code } });
  res.status(201).json(batch);
}));

/** Stock adjustment: count corrections, damage, expired write-off. */
pharmacyRouter.post('/batches/:id/adjust', requirePermission('pharmacy.inventory'), asyncHandler(async (req, res) => {
  const b = parse(z.object({ delta: z.coerce.number().int().refine((x) => x !== 0, 'Change cannot be zero'), reason: z.enum(['count_correction', 'damaged', 'expired_writeoff', 'returned_to_supplier', 'other']), notes: opt(z.string().max(500)) }), req.body);
  const batch: any = await sequelize.transaction(async (t) => {
    const row: any = await InventoryBatch.findByPk(req.params.id as string, { transaction: t, lock: t.LOCK.UPDATE });
    if (!row) throw new HttpError(404, 'Batch not found');
    if (row.quantity + b.delta < 0) throw new HttpError(400, `Only ${row.quantity} units in this batch`);
    await row.update({ quantity: row.quantity + b.delta }, { transaction: t });
    await recount(row.inventory_id, t);
    return row;
  });
  await audit(req, { action: 'STOCK_ADJUSTED', entityType: 'InventoryBatch', entityId: batch.batch_id, details: b });
  res.json(batch);
}));

/* ---------- Dispensing (UC-16) ---------- */
const RX_INCLUDE = () => [
  { model: PrescriptionItem, as: 'items', include: [{ model: Medicine, include: MED_INCLUDE() }, { model: Dispense, as: 'dispenses', include: [{ model: InventoryBatch, attributes: ['batch_code', 'expiry_date'] }, { model: User, as: 'pharmacist', attributes: ['full_name'] }] }] },
  { model: User, as: 'doctor', attributes: ['user_id', 'full_name', 'npi'] },
  { model: Visit, attributes: ['visit_id', 'visit_type'], include: [{ model: MedicalRecord, attributes: ['patient_id'], include: [{ model: Patient, attributes: ['patient_id', 'mrn', 'full_name', 'date_of_birth', 'gender', 'phone'], include: [PatientAllergy] }] }] },
];

pharmacyRouter.get('/prescriptions', requirePermission('pharmacy.dispense'), asyncHandler(async (req, res) => {
  const status = String(req.query.status ?? 'open');
  const where: any = status === 'open' ? { status: { [Op.in]: ['signed', 'partially_dispensed'] } } : status === 'all' ? { status: { [Op.ne]: 'draft' } } : { status };
  const rows: any[] = await Prescription.findAll({ where, order: [['signed_at', status === 'open' ? 'ASC' : 'DESC']], limit: 200, include: [
    { model: PrescriptionItem, as: 'items', include: [{ model: Medicine, attributes: ['generic_name', 'strength'] }] }, { model: User, as: 'doctor', attributes: ['full_name'] },
    { model: Visit, attributes: ['visit_id'], include: [{ model: MedicalRecord, attributes: ['patient_id'], include: [{ model: Patient, attributes: ['patient_id', 'mrn', 'full_name'] }] }] }] });
  if (req.query.q) { const q = String(req.query.q).toLowerCase(); return res.json(rows.filter((r) => { const p = r.Visit.MedicalRecord.Patient; return p.full_name.toLowerCase().includes(q) || p.mrn === q || String(r.prescription_id) === q; })); }
  res.json(rows);
}));

/** Prescribed items with stock, FEFO batches and safety warnings (UC-16 steps 1–2). */
async function dispenseView(id: string) {
  // items in the order they were prescribed, so the pharmacist's list and API clients see a stable order
  const rx: any = await Prescription.findByPk(id, { include: RX_INCLUDE(), order: [[{ model: PrescriptionItem, as: 'items' }, 'prescription_item_id', 'ASC']] });
  if (!rx) throw new HttpError(404, 'Prescription not found');
  const warn = await getSetting<number>('pharmacy.expiry_warning_days');
  const pid = rx.Visit.MedicalRecord.patient_id;
  const all = await checkPrescription(pid, rx.items.map((i: any) => Number(i.medicine_id)));
  // the prescription's own items are on the active list once signed: drop "already on the list" noise
  const warnings = all.filter((w) => !(w.type === 'duplicate_therapy' && w.severity === 'info'));
  const items = rx.items.map((it: any) => {
    const m = it.Medicine; const stock = summarize(m, warn); const t = today();
    const batches = (m.PharmacyInventory?.batches ?? []).filter((b: any) => b.quantity > 0).sort((a: any, b: any) => a.expiry_date.localeCompare(b.expiry_date))
      .map((b: any) => ({ batch_id: b.batch_id, batch_code: b.batch_code, quantity: b.quantity, expiry_date: b.expiry_date, expired: b.expiry_date < t }));
    const remaining = it.quantity != null ? Math.max(0, it.quantity - it.dispensed_quantity) : null;
    const json = it.toJSON(); delete json.Medicine.PharmacyInventory;
    return { ...json, stock, batches, remaining };
  });
  return { rx, items, warnings };
}
pharmacyRouter.get('/prescriptions/:id', requirePermission('pharmacy.dispense'), asyncHandler(async (req, res) => {
  const v = await dispenseView(req.params.id as string);
  await audit(req, { action: 'PRESCRIPTION_VIEWED', entityType: 'Prescription', entityId: v.rx.prescription_id, patientId: v.rx.Visit.MedicalRecord.patient_id });
  const rx = v.rx.toJSON(); delete rx.items;
  res.json({ prescription: rx, items: v.items, warnings: v.warnings });
}));

pharmacyRouter.post('/prescriptions/:id/dispense', requirePermission('pharmacy.dispense'), asyncHandler(async (req, res) => {
  const b = parse(z.object({ items: z.array(z.object({ prescription_item_id: z.coerce.number().int(), quantity: z.coerce.number().int().min(1), batch_id: opt(z.coerce.number().int()) })).min(1),
    acknowledge_warnings: z.boolean().default(false), counseling_notes: opt(z.string().max(2000)) }), req.body);
  const view = await dispenseView(req.params.id as string);
  const rx = view.rx;
  if (!['signed', 'partially_dispensed'].includes(rx.status)) throw new HttpError(409, rx.status === 'draft' ? 'Prescription is not signed yet' : `Prescription is ${rx.status}`);
  const serious = view.warnings.filter((w) => ['critical', 'major'].includes(w.severity));
  if (serious.length && !b.acknowledge_warnings) throw new HttpError(409, 'Review the safety warnings before dispensing', { warnings: view.warnings }); // UC-16 alt 2
  const blockExpired = await getSetting<boolean>('pharmacy.block_expired_dispense');
  const pid = rx.Visit.MedicalRecord.patient_id;

  const dispensed = await sequelize.transaction(async (t) => {
    const out: any[] = [];
    for (const req1 of b.items) {
      const it: any = rx.items.find((x: any) => Number(x.prescription_item_id) === req1.prescription_item_id);
      if (!it) throw new HttpError(400, 'Item is not on this prescription');
      const remaining = it.quantity != null ? it.quantity - it.dispensed_quantity : null;
      if (remaining != null && req1.quantity > remaining) throw new HttpError(400, `${it.Medicine.generic_name}: only ${remaining} left to dispense on this prescription`);
      const inv = await inventoryFor(it.medicine_id, t);
      const batches: any[] = await InventoryBatch.findAll({ where: { inventory_id: inv.inventory_id, quantity: { [Op.gt]: 0 }, ...(req1.batch_id ? { batch_id: req1.batch_id } : {}) },
        order: [['expiry_date', 'ASC']], transaction: t, lock: t.LOCK.UPDATE });
      if (req1.batch_id && !batches.length) throw new HttpError(400, 'Batch not found or empty');
      const t0 = today();
      const expiredPicked = batches.filter((x) => x.expiry_date < t0);
      if (req1.batch_id && expiredPicked.length && blockExpired) throw new HttpError(409, `Batch ${expiredPicked[0].batch_code} expired on ${expiredPicked[0].expiry_date}. Choose another batch.`); // UC-15 alt 2
      const usable = blockExpired ? batches.filter((x) => x.expiry_date >= t0) : batches;
      const available = usable.reduce((s, x) => s + x.quantity, 0);
      if (available < req1.quantity) throw new HttpError(409, `Not enough stock for ${it.Medicine.generic_name}: ${available} available`, { prescription_item_id: it.prescription_item_id, available }); // UC-16 alt 1
      let need = req1.quantity;
      for (const batch of usable) { // FEFO
        if (!need) break;
        const take = Math.min(need, batch.quantity);
        await batch.update({ quantity: batch.quantity - take }, { transaction: t });
        out.push(await Dispense.create({ prescription_item_id: it.prescription_item_id, batch_id: batch.batch_id, pharmacist_user_id: req.user!.user_id, quantity: take, dispensed_at: new Date() }, { transaction: t }));
        need -= take;
      }
      await PrescriptionItem.update({ dispensed_quantity: it.dispensed_quantity + req1.quantity }, { where: { prescription_item_id: it.prescription_item_id }, transaction: t });
      it.dispensed_quantity += req1.quantity;
      const left = await recount(inv.inventory_id, t);
      if (left <= inv.reorder_level) emitToRole('pharmacist', 'pharmacy:low_stock', { medicine_id: it.medicine_id, name: it.Medicine.generic_name, on_hand: left });
    }
    const complete = rx.items.every((x: any) => (x.quantity != null ? x.dispensed_quantity >= x.quantity : x.dispensed_quantity > 0));
    await Prescription.update({ status: complete ? 'dispensed' : 'partially_dispensed' }, { where: { prescription_id: rx.prescription_id }, transaction: t });
    return out;
  });
  await audit(req, { action: 'PRESCRIPTION_DISPENSED', entityType: 'Prescription', entityId: rx.prescription_id, patientId: pid,
    details: { items: b.items, acknowledged_warnings: serious.map((w) => w.message), counseling_notes: b.counseling_notes ?? null } });
  const after = await dispenseView(req.params.id as string);
  const json = after.rx.toJSON(); delete json.items;
  res.json({ prescription: json, items: after.items, warnings: after.warnings, dispensed });
}));

/* ---------- F-074 profit margins ---------- */
pharmacyRouter.get('/reports/margins', requirePermission('pharmacy.inventory', 'finance.view'), asyncHandler(async (req, res) => {
  const from = String(req.query.from ?? addDays(-30)); const to = String(req.query.to ?? today());
  const meds: any[] = await Medicine.findAll({ include: MED_INCLUDE(), order: [['generic_name', 'ASC']] });
  const disp: any[] = await Dispense.findAll({ where: { dispensed_at: { [Op.gte]: new Date(from + 'T00:00:00Z'), [Op.lt]: new Date(new Date(to + 'T00:00:00Z').getTime() + 86_400_000) } },
    include: [{ model: InventoryBatch, attributes: ['unit_cost'] }, { model: PrescriptionItem, attributes: ['medicine_id'] }] });
  const rows = meds.map((m) => {
    const price = m.unit_price != null ? Number(m.unit_price) : null;
    const batches = m.PharmacyInventory?.batches ?? [];
    const qty = batches.reduce((s: number, b: any) => s + b.quantity, 0);
    const avgCost = qty ? batches.reduce((s: number, b: any) => s + b.quantity * Number(b.unit_cost ?? m.unit_cost ?? 0), 0) / qty : m.unit_cost != null ? Number(m.unit_cost) : null;
    const mine = disp.filter((d) => Number(d.PrescriptionItem.medicine_id) === Number(m.medicine_id));
    const units = mine.reduce((s, d) => s + d.quantity, 0);
    const cogs = mine.reduce((s, d) => s + d.quantity * Number(d.InventoryBatch?.unit_cost ?? m.unit_cost ?? 0), 0);
    const revenue = price != null ? units * price : 0;
    const r2 = (x: number | null) => (x == null ? null : Math.round(x * 100) / 100);
    return { medicine_id: m.medicine_id, name: `${m.generic_name} ${m.strength ?? ''}`.trim(), unit_price: r2(price), avg_unit_cost: r2(avgCost),
      unit_margin: price != null && avgCost != null ? r2(price - avgCost) : null, margin_percent: price && avgCost != null ? r2(((price - avgCost) / price) * 100) : null,
      units_dispensed: units, revenue: r2(revenue), cost_of_goods: r2(cogs), gross_profit: r2(revenue - cogs) };
  });
  if (req.query.format === 'csv') {
    const cols = Object.keys(rows[0] ?? { name: '' });
    const esc = (v: unknown) => (v == null ? '' : /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
    res.type('text/csv').setHeader('Content-Disposition', `attachment; filename="medicine-margins-${from}-to-${to}.csv"`);
    return res.send([cols.join(','), ...rows.map((r: any) => cols.map((c) => esc(r[c])).join(','))].join('\n'));
  }
  res.json({ from, to, rows });
}));

/** Daily job: notify pharmacists about low stock and batches nearing expiry (F-061, F-062). */
export async function runInventoryAlerts() {
  const warn = await getSetting<number>('pharmacy.expiry_warning_days');
  const meds: any[] = await Medicine.findAll({ where: { status: 'active' }, include: MED_INCLUDE() });
  const low = meds.filter((m) => summarize(m, warn).low_stock).map((m) => m.generic_name);
  const exp = meds.filter((m) => summarize(m, warn).expiring_quantity > 0 || summarize(m, warn).expired > 0).map((m) => m.generic_name);
  if (!low.length && !exp.length) return 0;
  const role: any = await Role.findOne({ where: { code: 'pharmacist' } });
  const users: any[] = role ? await User.findAll({ where: { role_id: role.role_id, status: 'active' } }) : [];
  const since = new Date(Date.now() - 20 * 3_600_000);
  for (const u of users) {
    if (await Notification.count({ where: { user_id: u.user_id, type: 'inventory_alert', created_at: { [Op.gte]: since } } })) continue;
    const parts = [low.length ? `${low.length} low-stock medicine(s): ${low.slice(0, 5).join(', ')}${low.length > 5 ? '…' : ''}` : '', exp.length ? `${exp.length} with batches expiring or expired` : ''].filter(Boolean);
    const n: any = await Notification.create({ user_id: u.user_id, type: 'inventory_alert', priority: 'normal', link: '/pharmacy/inventory', message: parts.join('; ') });
    emitToUser(Number(u.user_id), 'notification', n.toJSON());
  }
  return users.length;
}
