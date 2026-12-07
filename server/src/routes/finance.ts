import { Router, Response } from 'express';
import { Op } from 'sequelize';
import { z } from 'zod';
import { Budget, Department, Expense, Invoice, InvoiceItem, Payment, Refund, User } from '../models';
import { authenticate, requirePermission } from '../middleware/auth';
import { audit } from '../services/audit';
import { getSetting } from '../services/settings';
import { dayBoundsUtc, todayLocal, addDays, utcToLocal } from '../utils/time';
import { asyncHandler, HttpError, parse } from '../utils/http';

/** Finance: daily/weekly reports (F-071), sales tax report (F-075, US adaptation of GST), expenses and budgets (1.5.4). */
export const financeRouter = Router();
financeRouter.use(authenticate);

const opt = <T extends z.ZodTypeAny>(s: T) => s.optional().nullable().or(z.literal('').transform(() => null));
const dateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD');
const cents = (x: number) => Math.round(x * 100) / 100;
const num = (x: any) => (x == null ? 0 : Number(x));
const tz = () => getSetting<string>('facility.timezone');

function sendCsv(res: Response, name: string, rows: Record<string, unknown>[]) {
  const cols = Object.keys(rows[0] ?? {});
  const esc = (v: unknown) => (v == null ? '' : /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
  res.type('text/csv').setHeader('Content-Disposition', `attachment; filename="${name}.csv"`);
  res.send([cols.join(','), ...rows.map((r) => cols.map((c) => esc(r[c])).join(','))].join('\n'));
}
async function range(q: any) {
  const zone = await tz();
  const to = String(q.to ?? todayLocal(zone)); const from = String(q.from ?? addDays(to, -29));
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to) || from > to) throw new HttpError(400, 'Choose a valid date range');
  return { zone, from, to, start: dayBoundsUtc(from, zone)[0], end: dayBoundsUtc(to, zone)[1] };
}
/** Monday-based ISO-ish week key for a local date. */
const weekOf = (d: string) => { const dt = new Date(d + 'T00:00:00Z'); const dow = (dt.getUTCDay() + 6) % 7; return addDays(d, -dow); };

/** F-071: invoiced, collected (by method), refunds, net — per day or per week. */
financeRouter.get('/reports/financial', requirePermission('finance.view'), asyncHandler(async (req, res) => {
  const { zone, from, to, start, end } = await range(req.query);
  const period = req.query.period === 'weekly' ? 'weekly' : 'daily';
  const [invoices, payments, refunds]: any[] = await Promise.all([
    Invoice.findAll({ where: { status: { [Op.notIn]: ['draft', 'void'] }, issued_at: { [Op.gte]: start, [Op.lt]: end } } }),
    Payment.findAll({ where: { paid_at: { [Op.gte]: start, [Op.lt]: end } } }),
    Refund.findAll({ where: { refunded_at: { [Op.gte]: start, [Op.lt]: end } } }),
  ]);
  const key = (d: Date) => { const local = utcToLocal(d, zone).date; return period === 'weekly' ? weekOf(local) : local; };
  const buckets = new Map<string, any>();
  for (let d = period === 'weekly' ? weekOf(from) : from; d <= to; d = addDays(d, period === 'weekly' ? 7 : 1))
    buckets.set(d, { period: d, invoices: 0, billed: 0, discounts: 0, tax: 0, collected: 0, cash: 0, card: 0, check: 0, online: 0, insurance: 0, hsa: 0, refunds: 0, net: 0 });
  for (const i of invoices) { const b = buckets.get(key(i.issued_at)); if (!b) continue; b.invoices++; b.billed += num(i.total); b.discounts += num(i.discount_total); b.tax += num(i.tax_total); }
  for (const p of payments) { const b = buckets.get(key(p.paid_at)); if (!b) continue; b.collected += num(p.amount); b[p.payment_method] = (b[p.payment_method] ?? 0) + num(p.amount); }
  for (const r of refunds) { const b = buckets.get(key(r.refunded_at)); if (!b) continue; b.refunds += num(r.amount); }
  const rows = [...buckets.values()].map((b) => Object.fromEntries(Object.entries({ ...b, net: b.collected - b.refunds }).map(([k, v]) => [k, typeof v === 'number' && k !== 'invoices' ? cents(v) : v])));
  const totals = rows.reduce((t: any, r: any) => { for (const k of Object.keys(r)) if (k !== 'period') t[k] = cents((t[k] ?? 0) + r[k]); return t; }, {});
  const outstanding: any[] = await Invoice.findAll({ where: { status: { [Op.in]: ['issued', 'partially_paid'] } }, include: [{ model: Payment, include: [Refund] }] });
  const ar = cents(outstanding.reduce((s, i) => s + num(i.total) - (i.Payments ?? []).reduce((p: number, x: any) => p + num(x.amount) - (x.Refunds ?? []).reduce((q: number, r: any) => q + num(r.amount), 0), 0), 0));
  await audit(req, { action: 'REPORT_FINANCIAL', entityType: 'Report', details: { from, to, period } });
  if (req.query.format === 'csv') return sendCsv(res, `financial-${period}-${from}-to-${to}`, rows);
  res.json({ from, to, period, rows, totals, accounts_receivable: ar, overdue_count: outstanding.filter((i) => i.due_date && i.due_date < todayLocal(zone)).length });
}));

/** F-075: sales tax report — taxable vs non-taxable sales and tax collected by rate. */
financeRouter.get('/reports/tax', requirePermission('finance.view'), asyncHandler(async (req, res) => {
  const { from, to, start, end } = await range(req.query);
  const items: any[] = await InvoiceItem.findAll({ include: [{ model: Invoice, attributes: ['invoice_number', 'issued_at'], where: { status: { [Op.notIn]: ['draft', 'void'] }, issued_at: { [Op.gte]: start, [Op.lt]: end } } }] });
  const byRate = new Map<number, { tax_rate_percent: number; lines: number; taxable_sales: number; tax_collected: number }>();
  let nonTaxable = 0, gross = 0;
  for (const it of items) {
    const net = num(it.quantity) * num(it.unit_price) - num(it.discount_amount); gross += net;
    const rate = num(it.tax_percent);
    if (!rate) { nonTaxable += net; continue; }
    const b = byRate.get(rate) ?? { tax_rate_percent: rate, lines: 0, taxable_sales: 0, tax_collected: 0 };
    b.lines++; b.taxable_sales += net; b.tax_collected += num(it.tax_amount); byRate.set(rate, b);
  }
  const rows = [...byRate.values()].map((r) => ({ ...r, taxable_sales: cents(r.taxable_sales), tax_collected: cents(r.tax_collected) }));
  const summary = { gross_sales: cents(gross), non_taxable_sales: cents(nonTaxable), taxable_sales: cents(rows.reduce((s, r) => s + r.taxable_sales, 0)), tax_collected: cents(rows.reduce((s, r) => s + r.tax_collected, 0)) };
  await audit(req, { action: 'REPORT_TAX', entityType: 'Report', details: { from, to } });
  if (req.query.format === 'csv') return sendCsv(res, `sales-tax-${from}-to-${to}`, [...rows.map((r) => ({ ...r })), { tax_rate_percent: 'TOTAL', lines: rows.reduce((s, r) => s + r.lines, 0), taxable_sales: summary.taxable_sales, tax_collected: summary.tax_collected }, { tax_rate_percent: 'NON-TAXABLE', lines: '', taxable_sales: summary.non_taxable_sales, tax_collected: 0 }]);
  res.json({ from, to, rows, summary });
}));

/* ---------- Expenses ---------- */
const expenseBody = z.object({ department_id: opt(z.coerce.number().int()), category: z.string().trim().min(2).max(60), description: opt(z.string().max(1000)), amount: z.coerce.number().positive().max(10_000_000), incurred_on: dateStr });
financeRouter.get('/expenses', requirePermission('finance.view'), asyncHandler(async (req, res) => {
  const { from, to } = await range(req.query);
  const where: any = { incurred_on: { [Op.between]: [from, to] } };
  if (req.query.departmentId) where.department_id = String(req.query.departmentId);
  res.json(await Expense.findAll({ where, include: [{ model: Department, attributes: ['name'] }, { model: User, as: 'recorder', attributes: ['full_name'] }], order: [['incurred_on', 'DESC']] }));
}));
financeRouter.post('/expenses', requirePermission('finance.manage'), asyncHandler(async (req, res) => {
  const e: any = await Expense.create({ ...parse(expenseBody, req.body), recorded_by: req.user!.user_id });
  await audit(req, { action: 'EXPENSE_RECORDED', entityType: 'Expense', entityId: e.expense_id, details: { amount: e.amount, category: e.category } });
  res.status(201).json(e);
}));
financeRouter.put('/expenses/:id', requirePermission('finance.manage'), asyncHandler(async (req, res) => {
  const e: any = await Expense.findByPk(req.params.id as string); if (!e) throw new HttpError(404, 'Expense not found');
  await e.update(parse(expenseBody.partial(), req.body)); await audit(req, { action: 'EXPENSE_UPDATED', entityType: 'Expense', entityId: e.expense_id }); res.json(e);
}));
financeRouter.delete('/expenses/:id', requirePermission('finance.manage'), asyncHandler(async (req, res) => {
  const e: any = await Expense.findByPk(req.params.id as string); if (!e) throw new HttpError(404, 'Expense not found');
  await e.destroy(); await audit(req, { action: 'EXPENSE_DELETED', entityType: 'Expense', entityId: req.params.id as string, details: { amount: e.amount, category: e.category } }); res.json({ ok: true });
}));

/* ---------- Budgets and budget vs actual ---------- */
const budgetBase = z.object({ department_id: opt(z.coerce.number().int()), category: z.string().trim().min(2).max(60), period_start: dateStr, period_end: dateStr, amount: z.coerce.number().positive().max(100_000_000) });
const budgetBody = budgetBase.refine((b) => b.period_start <= b.period_end, { message: 'Period end must be after the start', path: ['period_end'] });
financeRouter.get('/budgets', requirePermission('finance.view'), asyncHandler(async (_req, res) => {
  const budgets: any[] = await Budget.findAll({ include: [{ model: Department, attributes: ['name'] }], order: [['period_start', 'DESC']] });
  const out = [];
  for (const b of budgets) {
    const spent = num(await Expense.sum('amount', { where: { category: b.category, incurred_on: { [Op.between]: [b.period_start, b.period_end] }, ...(b.department_id ? { department_id: b.department_id } : {}) } }));
    out.push({ ...b.toJSON(), spent: cents(spent), remaining: cents(num(b.amount) - spent), used_percent: cents((spent / num(b.amount)) * 100), over_budget: spent > num(b.amount) });
  }
  res.json(out);
}));
financeRouter.post('/budgets', requirePermission('finance.manage'), asyncHandler(async (req, res) => {
  const b: any = await Budget.create(parse(budgetBody, req.body));
  await audit(req, { action: 'BUDGET_CREATED', entityType: 'Budget', entityId: b.budget_id }); res.status(201).json(b);
}));
financeRouter.put('/budgets/:id', requirePermission('finance.manage'), asyncHandler(async (req, res) => {
  const b: any = await Budget.findByPk(req.params.id as string); if (!b) throw new HttpError(404, 'Budget not found');
  const next = { ...b.toJSON(), ...req.body }; parse(budgetBody, next);
  await b.update(parse(budgetBase.partial(), req.body)); await audit(req, { action: 'BUDGET_UPDATED', entityType: 'Budget', entityId: b.budget_id }); res.json(b);
}));
financeRouter.delete('/budgets/:id', requirePermission('finance.manage'), asyncHandler(async (req, res) => {
  const b: any = await Budget.findByPk(req.params.id as string); if (!b) throw new HttpError(404, 'Budget not found');
  await b.destroy(); await audit(req, { action: 'BUDGET_DELETED', entityType: 'Budget', entityId: req.params.id as string }); res.json({ ok: true });
}));
