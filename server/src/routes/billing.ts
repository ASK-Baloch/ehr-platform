import { Router, Request } from 'express';
import { Op } from 'sequelize';
import { z } from 'zod';
import { sequelize } from '../db';
import {
  Dispense, InsuranceClaim, Invoice, InvoiceItem, LabOrder, LabTest, MedicalRecord, Medicine, Notification, Patient, PatientInsurance, Payment,
  PrescriptionItem, Prescription, Refund, User, Visit, ProblemListItem, Ward,
} from '../models';
import { authenticate, requirePermission } from '../middleware/auth';
import { audit } from '../services/audit';
import { getSetting } from '../services/settings';
import { isSelfPatient } from '../services/patient-access';
import { chargeCard, refundCard } from '../services/payments';
import { sendEmail } from '../services/mailer';
import { sendSms } from '../services/sms';
import { emitToUser } from '../services/realtime';
import { invoicePdf, receiptPdf, thermalReceiptPdf, claimPdf } from '../services/billing-pdf';
import { DEFAULT_FEES, FeeItem } from '../data/fees';
import { asyncHandler, HttpError, parse } from '../utils/http';

/** Billing: itemized invoices with tax/discounts (UC-17), payments, claims, refunds, due tracking (UC-18), patient history (F-069). */
export const billingRouter = Router();
billingRouter.use(authenticate);

const opt = <T extends z.ZodTypeAny>(s: T) => s.optional().nullable().or(z.literal('').transform(() => null));
const cents = (x: number) => Math.round(x * 100) / 100;
const num = (x: any) => (x == null ? 0 : Number(x));
const today = () => new Date().toISOString().slice(0, 10);
const addDays = (d: string, n: number) => new Date(new Date(d + 'T00:00:00Z').getTime() + n * 86_400_000).toISOString().slice(0, 10);
const BILLING = 'billing.manage';

export async function feeSchedule(): Promise<FeeItem[]> {
  const custom = await getSetting<FeeItem[]>('billing.fee_schedule');
  return Array.isArray(custom) && custom.length ? custom : DEFAULT_FEES;
}

/* ---------- Calculation (F-066) ---------- */
export interface LineIn { item_type: string; description: string; quantity: number; unit_price: number; discount_percent?: number | null; tax_percent?: number | null; cpt_code?: string | null; medicine_id?: number | null; source_type?: string | null; source_id?: number | null }
export function calcLines(lines: LineIn[], invoiceDiscountPercent = 0) {
  let subtotal = 0, discount_total = 0, tax_total = 0;
  const out = lines.map((l) => {
    const gross = cents(l.quantity * l.unit_price);
    const dp = Math.min(100, num(l.discount_percent) + invoiceDiscountPercent);
    const discount_amount = cents((gross * dp) / 100);
    const tax_amount = cents(((gross - discount_amount) * num(l.tax_percent)) / 100);
    subtotal += gross; discount_total += discount_amount; tax_total += tax_amount;
    return { ...l, discount_percent: dp, tax_percent: num(l.tax_percent), discount_amount, tax_amount, line_total: cents(gross - discount_amount + tax_amount) };
  });
  return { lines: out, subtotal: cents(subtotal), discount_total: cents(discount_total), tax_total: cents(tax_total), total: cents(subtotal - discount_total + tax_total) };
}

/** Paid, refunded and balance for an invoice row loaded with Payments → Refunds. */
export function balanceOf(inv: any) {
  const pays = inv.Payments ?? [];
  const paid = cents(pays.reduce((s: number, p: any) => s + num(p.amount), 0));
  const refunded = cents(pays.reduce((s: number, p: any) => s + (p.Refunds ?? []).reduce((r: number, x: any) => r + num(x.amount), 0), 0));
  const net = cents(paid - refunded);
  return { paid, refunded, net_paid: net, balance: cents(num(inv.total) - net) };
}
function statusFor(inv: any) {
  if (['draft', 'void'].includes(inv.status)) return inv.status;
  const b = balanceOf(inv);
  if (b.balance <= 0 && num(inv.total) > 0) return 'paid';
  if (num(inv.total) === 0) return 'paid';
  return b.net_paid > 0 ? 'partially_paid' : 'issued';
}
const INV_INCLUDE = () => [
  { model: InvoiceItem, as: 'items' }, { model: Patient, attributes: ['patient_id', 'mrn', 'full_name', 'date_of_birth', 'phone', 'email', 'address_line1', 'city', 'state', 'zip', 'user_id'] },
  { model: Payment, include: [Refund, { model: User, as: 'receiver', attributes: ['full_name'] }] },
  { model: InsuranceClaim, include: [PatientInsurance] }, { model: User, as: 'creator', attributes: ['full_name'] },
  { model: Visit, attributes: ['visit_id', 'visit_type', 'created_at', 'doctor_user_id'], include: [{ model: User, as: 'doctor', attributes: ['full_name', 'npi'] }] },
];
async function invoiceOr404(id: string | number) {
  const inv: any = await Invoice.findByPk(id, { include: INV_INCLUDE() });
  if (!inv) throw new HttpError(404, 'Invoice not found');
  return inv;
}
function canSeeInvoice(req: Request, inv: any) {
  return req.user!.permissions.has(BILLING) || req.user!.permissions.has('finance.view') || isSelfPatient(req, inv.patient_id);
}
const invJson = (inv: any) => ({ ...inv.toJSON(), ...balanceOf(inv), overdue: ['issued', 'partially_paid'].includes(inv.status) && !!inv.due_date && inv.due_date < today() });
async function refreshStatus(inv: any, t?: any) {
  const fresh: any = await Invoice.findByPk(inv.invoice_id, { include: [{ model: Payment, include: [Refund] }], transaction: t });
  const s = statusFor(fresh);
  if (s !== fresh.status) await fresh.update({ status: s }, { transaction: t });
  return s;
}

/* ---------- Reference ---------- */
billingRouter.get('/config', asyncHandler(async (_req, res) => {
  res.json({
    card_processor: process.env.STRIPE_SECRET_KEY ? 'stripe' : 'simulator', stripe_publishable_key: process.env.STRIPE_PUBLISHABLE_KEY ?? null,
    currency: await getSetting<string>('billing.currency'), tax_label: await getSetting<string>('billing.tax_label'), tax_registration_number: await getSetting<string>('billing.tax_registration_number'),
  });
}));
billingRouter.get('/services', requirePermission(BILLING), asyncHandler(async (_req, res) => {
  res.json({ services: await feeSchedule(), default_tax_percent: await getSetting<number>('billing.default_tax_percent') });
}));

/** UC-17 step 1: billable items for a patient's visit that are not on any non-void invoice yet. */
billingRouter.get('/billable', requirePermission(BILLING), asyncHandler(async (req, res) => {
  const visitId = req.query.visitId ? String(req.query.visitId) : null;
  const patientId = String(req.query.patientId ?? '');
  const p: any = await Patient.findByPk(patientId, { include: [MedicalRecord] });
  if (!p) throw new HttpError(404, 'Patient not found');
  const taxPct = await getSetting<number>('billing.default_tax_percent');
  const visits: any[] = await Visit.findAll({ where: { record_id: p.MedicalRecord.record_id, ...(visitId ? { visit_id: visitId } : {}) }, order: [['created_at', 'DESC']], limit: visitId ? 1 : 20,
    include: [{ model: User, as: 'doctor', attributes: ['full_name'] }, { model: Ward, attributes: ['name'] }, { model: LabOrder, where: { status: { [Op.ne]: 'cancelled' } }, required: false, include: [LabTest] },
      { model: Prescription, required: false, include: [{ model: PrescriptionItem, as: 'items', include: [Medicine, { model: Dispense, as: 'dispenses' }] }] }] });
  const billed: any[] = await InvoiceItem.findAll({ attributes: ['source_type', 'source_id'], where: { source_type: { [Op.ne]: null } },
    include: [{ model: Invoice, attributes: [], where: { patient_id: p.patient_id, status: { [Op.ne]: 'void' } } }] });
  const done = new Set(billed.map((b) => `${b.source_type}:${b.source_id}`));
  const fees = await feeSchedule();
  const items: any[] = [];
  for (const v of visits) {
    const when = new Date(v.created_at).toLocaleDateString('en-US');
    if (!done.has(`visit:${v.visit_id}`)) {
      const code = v.visit_type === 'Emergency' ? '99284' : v.visit_type === 'IPD' ? '99222' : '99213';
      const f = fees.find((x) => x.code === code) ?? fees[0];
      items.push({ item_type: 'consultation', description: `${f.description} (${when}${v.doctor ? ', ' + v.doctor.full_name : ''})`, quantity: 1, unit_price: f.price, cpt_code: f.cpt ?? null, tax_percent: 0, source_type: 'visit', source_id: v.visit_id, visit_id: v.visit_id });
    }
    if (v.visit_type === 'IPD' && v.admitted_at && !done.has(`room:${v.visit_id}`)) {
      const days = Math.max(1, Math.ceil(((v.discharged_at ? new Date(v.discharged_at) : new Date()).getTime() - new Date(v.admitted_at).getTime()) / 86_400_000));
      const f = fees.find((x) => x.code === 'ROOM-GEN');
      if (f) items.push({ item_type: 'room', description: `${f.description}${v.Ward ? ' · ' + v.Ward.name : ''}`, quantity: days, unit_price: f.price, cpt_code: null, tax_percent: 0, source_type: 'room', source_id: v.visit_id, visit_id: v.visit_id });
    }
    for (const o of v.LabOrders ?? []) if (!done.has(`lab:${o.lab_order_id}`))
      items.push({ item_type: 'lab', description: `${o.LabTest.test_name}${o.LabTest.loinc_code ? ` (LOINC ${o.LabTest.loinc_code})` : ''}`, quantity: 1, unit_price: num(o.LabTest.price), cpt_code: null, tax_percent: 0, source_type: 'lab', source_id: o.lab_order_id, visit_id: v.visit_id });
    for (const rx of v.Prescriptions ?? []) for (const it of rx.items) for (const d of it.dispenses ?? []) if (!done.has(`dispense:${d.dispense_id}`))
      items.push({ item_type: 'medicine', description: `${it.Medicine.generic_name} ${it.Medicine.strength ?? ''}`.trim(), quantity: d.quantity, unit_price: num(it.Medicine.unit_price), medicine_id: it.medicine_id,
        tax_percent: it.Medicine.is_taxable ? taxPct : 0, cpt_code: null, source_type: 'dispense', source_id: d.dispense_id, visit_id: v.visit_id });
  }
  res.json(items);
}));

/* ---------- Invoices (UC-17) ---------- */
const lineSchema = z.object({
  item_type: z.enum(['consultation', 'procedure', 'lab', 'medicine', 'room', 'service', 'other']), description: z.string().trim().min(2).max(500),
  quantity: z.coerce.number().int().min(1, 'Quantity must be at least 1').max(10000), unit_price: z.coerce.number().min(0, 'Price cannot be negative').max(1_000_000),
  discount_percent: opt(z.coerce.number().min(0).max(100)), tax_percent: opt(z.coerce.number().min(0).max(25)),
  cpt_code: opt(z.string().regex(/^\d{4}[0-9A-Z]$/, 'CPT codes are 5 characters')), medicine_id: opt(z.coerce.number().int()),
  source_type: opt(z.enum(['visit', 'room', 'lab', 'dispense'])), source_id: opt(z.coerce.number().int()),
});
const invoiceBody = z.object({
  patient_id: z.coerce.number().int(), visit_id: opt(z.coerce.number().int()), items: z.array(lineSchema).min(1, 'Add at least one item').max(200),
  invoice_discount_percent: z.coerce.number().min(0).max(100).default(0), notes: opt(z.string().max(2000)), issue: z.boolean().default(true), due_days: opt(z.coerce.number().int().min(0).max(365)),
});

async function nextNumber(prefix: string, t: any) {
  const year = new Date().getFullYear();
  await sequelize.query(`SELECT pg_advisory_xact_lock(hashtext('${prefix}-number'))`, { transaction: t });
  const [rows]: any = await sequelize.query(prefix === 'INV'
    ? `SELECT invoice_number AS n FROM invoice WHERE invoice_number LIKE 'INV-${year}-%' ORDER BY invoice_number DESC LIMIT 1`
    : `SELECT receipt_number AS n FROM payment WHERE receipt_number LIKE 'RCPT-${year}-%' ORDER BY receipt_number DESC LIMIT 1`, { transaction: t });
  const last = rows[0]?.n ? Number(String(rows[0].n).split('-')[2]) : 0;
  return `${prefix}-${year}-${String(last + 1).padStart(6, '0')}`;
}

async function validateSources(patientId: number, items: LineIn[], exceptInvoiceId?: number) {
  const src = items.filter((i) => i.source_type && i.source_id);
  if (!src.length) return;
  const dup: any[] = await InvoiceItem.findAll({ where: { [Op.or]: src.map((i) => ({ source_type: i.source_type, source_id: i.source_id })) },
    include: [{ model: Invoice, attributes: ['invoice_number'], where: { patient_id: patientId, status: { [Op.ne]: 'void' }, ...(exceptInvoiceId ? { invoice_id: { [Op.ne]: exceptInvoiceId } } : {}) } }] });
  if (dup.length) throw new HttpError(409, `Already billed on ${dup[0].Invoice.invoice_number}: ${dup[0].description}`);
}

billingRouter.post('/invoices', requirePermission(BILLING), asyncHandler(async (req, res) => {
  const b = parse(invoiceBody, req.body);
  const p: any = await Patient.findByPk(b.patient_id);
  if (!p) throw new HttpError(404, 'Patient not found');
  const taxPct = await getSetting<number>('billing.default_tax_percent');
  if (typeof taxPct !== 'number' || taxPct < 0 || taxPct > 25) throw new HttpError(422, 'The default tax rate in Settings is invalid. Fix it before invoicing.'); // UC-17 alt 2
  await validateSources(p.patient_id, b.items);
  const calc = calcLines(b.items, b.invoice_discount_percent);
  const terms = b.due_days ?? (await getSetting<number>('billing.payment_terms_days'));
  const inv: any = await sequelize.transaction(async (t) => {
    const number = b.issue ? await nextNumber('INV', t) : `DRAFT-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`.toUpperCase();
    const row: any = await Invoice.create({ patient_id: p.patient_id, visit_id: b.visit_id ?? null, invoice_number: number, status: b.issue ? 'issued' : 'draft', subtotal: calc.subtotal, discount_total: calc.discount_total,
      tax_total: calc.tax_total, total: calc.total, due_date: b.issue ? addDays(today(), terms) : null, created_by: req.user!.user_id, notes: b.notes ?? null, issued_at: new Date() }, { transaction: t });
    await InvoiceItem.bulkCreate(calc.lines.map((l) => ({ ...l, invoice_id: row.invoice_id })), { transaction: t });
    if (b.issue && calc.total === 0) await row.update({ status: 'paid' }, { transaction: t });
    return row;
  });
  await audit(req, { action: b.issue ? 'INVOICE_ISSUED' : 'INVOICE_DRAFTED', entityType: 'Invoice', entityId: inv.invoice_id, patientId: p.patient_id, details: { total: calc.total, number: inv.invoice_number } });
  res.status(201).json(invJson(await invoiceOr404(inv.invoice_id)));
}));

billingRouter.put('/invoices/:id', requirePermission(BILLING), asyncHandler(async (req, res) => {
  const inv = await invoiceOr404(req.params.id as string);
  if (inv.status !== 'draft') throw new HttpError(409, 'Only draft invoices can be edited. Void and re-issue instead.');
  const b = parse(invoiceBody.omit({ patient_id: true }), req.body);
  await validateSources(inv.patient_id, b.items, inv.invoice_id);
  const calc = calcLines(b.items, b.invoice_discount_percent);
  await sequelize.transaction(async (t) => {
    await InvoiceItem.destroy({ where: { invoice_id: inv.invoice_id }, transaction: t });
    await InvoiceItem.bulkCreate(calc.lines.map((l) => ({ ...l, invoice_id: inv.invoice_id })), { transaction: t });
    await inv.update({ subtotal: calc.subtotal, discount_total: calc.discount_total, tax_total: calc.tax_total, total: calc.total, notes: b.notes ?? inv.notes, visit_id: b.visit_id ?? inv.visit_id }, { transaction: t });
  });
  await audit(req, { action: 'INVOICE_UPDATED', entityType: 'Invoice', entityId: inv.invoice_id, patientId: inv.patient_id });
  res.json(invJson(await invoiceOr404(inv.invoice_id)));
}));

billingRouter.post('/invoices/:id/issue', requirePermission(BILLING), asyncHandler(async (req, res) => {
  const inv = await invoiceOr404(req.params.id as string);
  if (inv.status !== 'draft') throw new HttpError(409, 'Invoice is already issued');
  const terms = await getSetting<number>('billing.payment_terms_days');
  await sequelize.transaction(async (t) => {
    await inv.update({ invoice_number: await nextNumber('INV', t), status: num(inv.total) === 0 ? 'paid' : 'issued', issued_at: new Date(), due_date: addDays(today(), terms) }, { transaction: t });
  });
  await audit(req, { action: 'INVOICE_ISSUED', entityType: 'Invoice', entityId: inv.invoice_id, patientId: inv.patient_id, details: { number: inv.invoice_number } });
  res.json(invJson(await invoiceOr404(inv.invoice_id)));
}));

billingRouter.post('/invoices/:id/void', requirePermission(BILLING), asyncHandler(async (req, res) => {
  const inv = await invoiceOr404(req.params.id as string);
  const { reason } = parse(z.object({ reason: z.string().trim().min(3).max(500) }), req.body);
  if (inv.status === 'void') throw new HttpError(409, 'Already void');
  if (balanceOf(inv).net_paid > 0) throw new HttpError(409, 'Refund the payments on this invoice before voiding it');
  await inv.update({ status: 'void', void_reason: reason });
  await audit(req, { action: 'INVOICE_VOIDED', entityType: 'Invoice', entityId: inv.invoice_id, patientId: inv.patient_id, details: { reason } });
  res.json(invJson(inv));
}));

billingRouter.get('/invoices', asyncHandler(async (req, res) => {
  const where: any = {};
  if (req.user!.role === 'patient') where.patient_id = req.user!.patient_id ?? -1;
  else if (!req.user!.permissions.has(BILLING) && !req.user!.permissions.has('finance.view')) throw new HttpError(403, 'Not allowed');
  else if (req.query.patientId) where.patient_id = String(req.query.patientId);
  const status = String(req.query.status ?? 'all');
  if (status === 'open') where.status = { [Op.in]: ['issued', 'partially_paid'] };
  else if (status === 'overdue') { where.status = { [Op.in]: ['issued', 'partially_paid'] }; where.due_date = { [Op.lt]: today() }; }
  else if (status !== 'all') where.status = status;
  if (req.user!.role === 'patient') where.status = { [Op.notIn]: ['draft', 'void'] };
  const q = String(req.query.q ?? '').trim();
  const include: any[] = [{ model: Patient, attributes: ['patient_id', 'mrn', 'full_name'], ...(q ? { where: { [Op.or]: [{ full_name: { [Op.iLike]: `%${q}%` } }, { mrn: q }] } } : {}) },
    { model: Payment, include: [Refund] }];
  const rows: any[] = await Invoice.findAll({ where: q && /^(INV|DRAFT)-/i.test(q) ? { ...where, invoice_number: q.toUpperCase() } : where, include: q && /^(INV|DRAFT)-/i.test(q) ? include.map((i, n) => (n === 0 ? { model: Patient, attributes: ['patient_id', 'mrn', 'full_name'] } : i)) : include, order: [['issued_at', 'DESC']], limit: 300 });
  res.json(rows.map(invJson));
}));

billingRouter.get('/invoices/:id', asyncHandler(async (req, res) => {
  const inv = await invoiceOr404(req.params.id as string);
  if (!canSeeInvoice(req, inv) || (isSelfPatient(req, inv.patient_id) && ['draft', 'void'].includes(inv.status))) throw new HttpError(403, 'Not allowed');
  await audit(req, { action: 'INVOICE_VIEWED', entityType: 'Invoice', entityId: inv.invoice_id, patientId: inv.patient_id });
  res.json(invJson(inv));
}));

billingRouter.get('/invoices/:id/pdf', asyncHandler(async (req, res) => { // F-065, F-068
  const inv = await invoiceOr404(req.params.id as string);
  if (!canSeeInvoice(req, inv) || inv.status === 'draft' && !req.user!.permissions.has(BILLING)) throw new HttpError(403, 'Not allowed');
  await audit(req, { action: 'INVOICE_PRINTED', entityType: 'Invoice', entityId: inv.invoice_id, patientId: inv.patient_id });
  res.type('application/pdf').setHeader('Content-Disposition', `inline; filename="${inv.invoice_number}.pdf"`);
  await invoicePdf(invJson(inv), res);
}));

/* ---------- Payments (F-067) ---------- */
const payBody = z.object({ amount: z.coerce.number().positive('Amount must be more than zero'), method: z.enum(['cash', 'card', 'check', 'online', 'insurance', 'hsa']),
  reference: opt(z.string().max(120)), card_token: opt(z.string().max(200)) });

async function takePayment(req: Request, inv: any, b: z.infer<typeof payBody>, claimId?: number) {
  if (['draft', 'void'].includes(inv.status)) throw new HttpError(409, `Cannot take payment on a ${inv.status} invoice`);
  const { balance } = balanceOf(inv);
  if (b.amount > balance + 0.001) throw new HttpError(400, `Amount is more than the balance of $${balance.toFixed(2)}`);
  if (b.method === 'check' && !b.reference) throw new HttpError(400, 'Enter the check number');
  let processor: string | null = null, processor_ref: string | null = null;
  if (b.method === 'card' || b.method === 'online' || b.method === 'hsa') {
    if (!b.card_token) throw new HttpError(400, 'Card details are missing');
    const r = await chargeCard(Math.round(b.amount * 100), b.card_token, `${inv.invoice_number}`);
    if (!r.ok) { // UC-18 alt 1: payment failure leaves the invoice unpaid
      await audit(req, { action: 'PAYMENT_FAILED', entityType: 'Invoice', entityId: inv.invoice_id, patientId: inv.patient_id, success: false, details: { error: r.error, amount: b.amount } });
      throw new HttpError(402, `Payment failed: ${r.error}`);
    }
    processor = r.processor; processor_ref = r.ref ?? null;
  }
  const pay: any = await sequelize.transaction(async (t) => {
    const row: any = await Payment.create({ invoice_id: inv.invoice_id, amount: cents(b.amount), payment_method: b.method, reference: b.reference ?? (claimId ? `claim ${claimId}` : null), processor, processor_ref,
      receipt_number: await nextNumber('RCPT', t), received_by: req.user!.user_id, paid_at: new Date() }, { transaction: t });
    await refreshStatus(inv, t);
    return row;
  });
  await audit(req, { action: 'PAYMENT_RECEIVED', entityType: 'Payment', entityId: pay.payment_id, patientId: inv.patient_id, details: { amount: b.amount, method: b.method, invoice: inv.invoice_number } });
  return pay;
}

billingRouter.post('/invoices/:id/payments', asyncHandler(async (req, res) => {
  const inv = await invoiceOr404(req.params.id as string);
  const self = isSelfPatient(req, inv.patient_id);
  if (!req.user!.permissions.has(BILLING) && !self) throw new HttpError(403, 'Not allowed');
  const b = parse(payBody, req.body);
  if (self && b.method !== 'online') throw new HttpError(400, 'Online card payment only');
  const pay = await takePayment(req, inv, b);
  res.status(201).json({ payment: pay, invoice: invJson(await invoiceOr404(inv.invoice_id)) });
}));

billingRouter.get('/payments/:id/receipt.pdf', asyncHandler(async (req, res) => { // F-068
  const pay: any = await Payment.findByPk(req.params.id as string, { include: [Refund, { model: User, as: 'receiver', attributes: ['full_name'] }] });
  if (!pay) throw new HttpError(404, 'Payment not found');
  const inv = await invoiceOr404(pay.invoice_id);
  if (!canSeeInvoice(req, inv)) throw new HttpError(403, 'Not allowed');
  res.type('application/pdf');
  if (req.query.format === 'thermal') await thermalReceiptPdf(pay, invJson(inv), res); // spec 2.5.2 80 mm printers
  else await receiptPdf(pay, invJson(inv), res);
}));

/* ---------- Refunds (F-073) ---------- */
billingRouter.post('/payments/:id/refunds', requirePermission(BILLING), asyncHandler(async (req, res) => {
  const b = parse(z.object({ amount: z.coerce.number().positive(), reason: z.string().trim().min(3).max(500) }), req.body);
  const pay: any = await Payment.findByPk(req.params.id as string, { include: [Refund] });
  if (!pay) throw new HttpError(404, 'Payment not found');
  const already = pay.Refunds.reduce((s: number, r: any) => s + num(r.amount), 0);
  const max = cents(num(pay.amount) - already);
  if (b.amount > max + 0.001) throw new HttpError(400, `Refund cannot exceed $${max.toFixed(2)} (amount paid minus earlier refunds)`); // UC-18 alt 2
  let ref: string | null = null;
  if (pay.processor) { const r = await refundCard(pay.processor, pay.processor_ref, Math.round(b.amount * 100)); if (!r.ok) throw new HttpError(402, `Refund failed: ${r.error}`); ref = r.ref ?? null; }
  const inv = await invoiceOr404(pay.invoice_id);
  const refund: any = await sequelize.transaction(async (t) => {
    const row = await Refund.create({ payment_id: pay.payment_id, amount: cents(b.amount), reason: b.reason, processed_by: req.user!.user_id, processor_ref: ref, refunded_at: new Date() }, { transaction: t });
    await refreshStatus(inv, t);
    return row;
  });
  await audit(req, { action: 'REFUND_ISSUED', entityType: 'Refund', entityId: refund.refund_id, patientId: inv.patient_id, details: { amount: b.amount, reason: b.reason, payment: pay.receipt_number } });
  res.status(201).json({ refund, invoice: invJson(await invoiceOr404(inv.invoice_id)) });
}));

/* ---------- Insurance claims (F-070) ---------- */
const ICD = /^[A-TV-Z][0-9][0-9A-Z](\.?[0-9A-Z]{1,4})?$/i;
/** Problems that keep a claim from being submitted (UC-18 alt 3). */
async function claimProblems(claim: any, inv: any, ins: any) {
  const p: string[] = [];
  if (!ins) p.push('Choose the patient\'s insurance policy');
  else {
    if (!ins.payer_id) p.push('Insurance payer ID is missing');
    if (!ins.policy_number) p.push('Member ID is missing');
    if (ins.valid_until && ins.valid_until < today()) p.push(`Coverage ended on ${ins.valid_until}`);
  }
  const codes: string[] = claim.diagnosis_codes ?? [];
  if (!codes.length) p.push('Add at least one ICD-10-CM diagnosis code');
  for (const c of codes) if (!ICD.test(c)) p.push(`${c} is not a valid ICD-10-CM code`);
  const serviceLines = inv.items.filter((i: any) => ['consultation', 'procedure'].includes(i.item_type));
  if (!serviceLines.length) p.push('The invoice has no billable services');
  for (const l of serviceLines) if (!l.cpt_code) p.push(`"${l.description}" needs a CPT code`);
  if (!(await getSetting<string>('facility.npi'))) p.push('Facility NPI is not set (Settings)');
  if (!(await getSetting<string>('facility.tax_id'))) p.push('Facility tax ID (EIN) is not set (Settings)');
  if (inv.Visit?.doctor && !inv.Visit.doctor.npi) p.push('Rendering provider has no NPI');
  if (num(claim.claim_amount) <= 0) p.push('Claim amount must be more than zero');
  return p;
}
const claimJson = async (c: any) => {
  const inv = await invoiceOr404(c.invoice_id);
  return { ...c.toJSON(), invoice: { invoice_id: inv.invoice_id, invoice_number: inv.invoice_number, total: inv.total, patient: inv.Patient }, problems: ['draft', 'denied'].includes(c.status) ? await claimProblems(c, inv, c.PatientInsurance) : [] };
};

billingRouter.post('/invoices/:id/claims', requirePermission(BILLING), asyncHandler(async (req, res) => {
  const inv = await invoiceOr404(req.params.id as string);
  if (['draft', 'void'].includes(inv.status)) throw new HttpError(409, 'Issue the invoice first');
  const b = parse(z.object({ patient_insurance_id: z.coerce.number().int(), claim_amount: opt(z.coerce.number().positive()), diagnosis_codes: z.array(z.string().trim().toUpperCase()).max(12).default([]) }), req.body);
  const ins: any = await PatientInsurance.findOne({ where: { patient_insurance_id: b.patient_insurance_id, patient_id: inv.patient_id } });
  if (!ins) throw new HttpError(400, 'That policy does not belong to this patient');
  let codes = b.diagnosis_codes;
  if (!codes.length) codes = (await ProblemListItem.findAll({ where: { patient_id: inv.patient_id, status: 'active' }, limit: 12 })).map((x: any) => x.icd10_code);
  const c: any = await InsuranceClaim.create({ invoice_id: inv.invoice_id, patient_insurance_id: ins.patient_insurance_id, claim_amount: b.claim_amount ?? balanceOf(inv).balance, status: 'draft', diagnosis_codes: codes });
  c.PatientInsurance = ins;
  await audit(req, { action: 'CLAIM_CREATED', entityType: 'InsuranceClaim', entityId: c.claim_id, patientId: inv.patient_id });
  res.status(201).json(await claimJson(c));
}));
billingRouter.put('/claims/:id', requirePermission(BILLING), asyncHandler(async (req, res) => {
  const c: any = await InsuranceClaim.findByPk(req.params.id as string, { include: [PatientInsurance] });
  if (!c) throw new HttpError(404, 'Claim not found');
  if (!['draft', 'denied'].includes(c.status)) throw new HttpError(409, `Claim is ${c.status}`);
  const b = parse(z.object({ claim_amount: opt(z.coerce.number().positive()), diagnosis_codes: z.array(z.string().trim().toUpperCase()).max(12).optional() }), req.body);
  await c.update({ ...(b.claim_amount ? { claim_amount: b.claim_amount } : {}), ...(b.diagnosis_codes ? { diagnosis_codes: b.diagnosis_codes } : {}), status: 'draft' });
  res.json(await claimJson(c));
}));
billingRouter.post('/claims/:id/submit', requirePermission(BILLING), asyncHandler(async (req, res) => {
  const c: any = await InsuranceClaim.findByPk(req.params.id as string, { include: [PatientInsurance] });
  if (!c) throw new HttpError(404, 'Claim not found');
  if (!['draft', 'denied'].includes(c.status)) throw new HttpError(409, `Claim is already ${c.status}`);
  const inv = await invoiceOr404(c.invoice_id);
  const problems = await claimProblems(c, inv, c.PatientInsurance);
  if (problems.length) throw new HttpError(422, 'The claim is incomplete', { problems }); // UC-18 alt 3: stays draft
  await c.update({ status: 'submitted', submitted_at: new Date(), claim_number: c.claim_number ?? `CLM-${new Date().getFullYear()}-${String(c.claim_id).padStart(6, '0')}`, denial_reason: null });
  await audit(req, { action: 'CLAIM_SUBMITTED', entityType: 'InsuranceClaim', entityId: c.claim_id, patientId: inv.patient_id });
  res.json(await claimJson(c));
}));
billingRouter.post('/claims/:id/decision', requirePermission(BILLING), asyncHandler(async (req, res) => {
  const b = parse(z.object({ status: z.enum(['approved', 'partially_approved', 'denied']), approved_amount: opt(z.coerce.number().min(0)), denial_reason: opt(z.string().max(1000)) }), req.body);
  const c: any = await InsuranceClaim.findByPk(req.params.id as string, { include: [PatientInsurance] });
  if (!c) throw new HttpError(404, 'Claim not found');
  if (c.status !== 'submitted') throw new HttpError(409, 'Only submitted claims get a payer decision');
  if (b.status === 'denied' && !b.denial_reason) throw new HttpError(400, 'Enter the denial reason from the payer');
  const approved = b.status === 'denied' ? 0 : b.approved_amount ?? num(c.claim_amount);
  if (approved > num(c.claim_amount)) throw new HttpError(400, 'Approved amount is more than the claim');
  await c.update({ status: b.status, approved_amount: approved, decided_at: new Date(), denial_reason: b.denial_reason ?? null });
  const inv = await invoiceOr404(c.invoice_id);
  await audit(req, { action: 'CLAIM_DECIDED', entityType: 'InsuranceClaim', entityId: c.claim_id, patientId: inv.patient_id, details: b });
  res.json(await claimJson(c));
}));
/** Payer remittance: records an insurance payment for the approved amount (or less). */
billingRouter.post('/claims/:id/payment', requirePermission(BILLING), asyncHandler(async (req, res) => {
  const b = parse(z.object({ amount: opt(z.coerce.number().positive()), reference: opt(z.string().max(120)) }), req.body);
  const c: any = await InsuranceClaim.findByPk(req.params.id as string, { include: [PatientInsurance] });
  if (!c) throw new HttpError(404, 'Claim not found');
  if (!['approved', 'partially_approved'].includes(c.status)) throw new HttpError(409, 'Only approved claims can be paid');
  const amount = b.amount ?? num(c.approved_amount);
  if (amount > num(c.approved_amount) + 0.001) throw new HttpError(400, 'Payment is more than the approved amount');
  const inv = await invoiceOr404(c.invoice_id);
  const pay = await takePayment(req, inv, { amount, method: 'insurance', reference: b.reference ?? `ERA ${c.claim_number}`, card_token: null }, c.claim_id);
  await c.update({ status: 'paid' });
  res.status(201).json({ payment: pay, claim: await claimJson(c) });
}));
billingRouter.get('/claims', requirePermission(BILLING, 'finance.view'), asyncHandler(async (req, res) => {
  const status = String(req.query.status ?? 'open');
  const where: any = status === 'open' ? { status: { [Op.in]: ['draft', 'submitted', 'approved', 'partially_approved', 'denied'] } } : status === 'all' ? {} : { status };
  const rows: any[] = await InsuranceClaim.findAll({ where, include: [PatientInsurance, { model: Invoice, attributes: ['invoice_id', 'invoice_number', 'total', 'patient_id'], include: [{ model: Patient, attributes: ['patient_id', 'mrn', 'full_name'] }] }], order: [['created_at', 'DESC']], limit: 300 });
  res.json(rows);
}));
billingRouter.get('/claims/:id', requirePermission(BILLING, 'finance.view'), asyncHandler(async (req, res) => {
  const c: any = await InsuranceClaim.findByPk(req.params.id as string, { include: [PatientInsurance] });
  if (!c) throw new HttpError(404, 'Claim not found');
  res.json(await claimJson(c));
}));
billingRouter.get('/claims/:id/pdf', requirePermission(BILLING), asyncHandler(async (req, res) => {
  const c: any = await InsuranceClaim.findByPk(req.params.id as string, { include: [PatientInsurance] });
  if (!c) throw new HttpError(404, 'Claim not found');
  const inv = await invoiceOr404(c.invoice_id);
  const patient: any = await Patient.findByPk(inv.patient_id);
  res.type('application/pdf');
  await claimPdf(c, invJson(inv), patient, { npi: await getSetting<string>('facility.npi'), taxId: await getSetting<string>('facility.tax_id') }, res);
}));

/* ---------- Billing history (F-069) and due reminders (F-072) ---------- */
billingRouter.get('/patients/:pid/history', asyncHandler(async (req, res) => {
  const pid = Number(req.params.pid);
  if (!req.user!.permissions.has(BILLING) && !req.user!.permissions.has('finance.view') && !isSelfPatient(req, pid)) throw new HttpError(403, 'Not allowed');
  const where: any = { patient_id: pid };
  if (isSelfPatient(req, pid)) where.status = { [Op.notIn]: ['draft', 'void'] };
  const invoices: any[] = await Invoice.findAll({ where, include: [{ model: Payment, include: [Refund] }, { model: InsuranceClaim }], order: [['issued_at', 'DESC']] });
  const rows = invoices.map(invJson);
  res.json({ invoices: rows, totals: { billed: cents(rows.filter((r) => r.status !== 'void').reduce((s, r) => s + num(r.total), 0)), paid: cents(rows.reduce((s, r) => s + r.net_paid, 0)),
    balance: cents(rows.filter((r) => !['void', 'draft'].includes(r.status)).reduce((s, r) => s + Math.max(0, r.balance), 0)) } });
}));

export async function sendPaymentReminder(inv: any) {
  const p = inv.Patient; const { balance } = balanceOf(inv);
  const facility = await getSetting<string>('facility.name');
  const text = `${facility}: invoice ${inv.invoice_number} has a balance of $${balance.toFixed(2)}${inv.due_date ? `, due ${inv.due_date}` : ''}. Pay online in the patient portal or call our billing office.`;
  if (p.email) await sendEmail(p.email, `Payment reminder: ${inv.invoice_number}`, text, { type: 'invoice', id: inv.invoice_id });
  if (p.phone) await sendSms(p.phone, text, { type: 'invoice', id: inv.invoice_id });
  if (p.user_id) { const n: any = await Notification.create({ user_id: p.user_id, type: 'payment_due', message: text, link: '/portal' }); emitToUser(Number(p.user_id), 'notification', n.toJSON()); }
  await Invoice.update({ last_reminder_at: new Date() }, { where: { invoice_id: inv.invoice_id } });
}
billingRouter.post('/invoices/:id/remind', requirePermission(BILLING), asyncHandler(async (req, res) => {
  const inv = await invoiceOr404(req.params.id as string);
  if (!['issued', 'partially_paid'].includes(inv.status)) throw new HttpError(409, 'Nothing is due on this invoice');
  await sendPaymentReminder(inv);
  await audit(req, { action: 'PAYMENT_REMINDER_SENT', entityType: 'Invoice', entityId: inv.invoice_id, patientId: inv.patient_id });
  res.json({ ok: true });
}));
/** Daily job: reminders for overdue invoices, at most every billing.reminder_interval_days. */
export async function runPaymentReminders() {
  const every = await getSetting<number>('billing.reminder_interval_days');
  const rows: any[] = await Invoice.findAll({ where: { status: { [Op.in]: ['issued', 'partially_paid'] }, due_date: { [Op.lt]: today() },
    [Op.or]: [{ last_reminder_at: null }, { last_reminder_at: { [Op.lt]: new Date(Date.now() - every * 86_400_000) } }] }, include: INV_INCLUDE() });
  for (const inv of rows) await sendPaymentReminder(inv);
  return rows.length;
}
