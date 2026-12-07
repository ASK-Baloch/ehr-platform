import { Router, Request } from 'express';
import { z } from 'zod';
import { sequelize } from '../db';
import { SavedReport } from '../models';
import { authenticate, requirePermission } from '../middleware/auth';
import { audit } from '../services/audit';
import { getSetting } from '../services/settings';
import { patientsWithdrawn } from '../services/consent';
import { ageBand, pseudonymizer, suppressSmallCells, zip3, SMALL_CELL } from '../services/anonymize';
import { ICD10 } from '../data/icd10';
import { addDays, dayBoundsUtc, todayLocal } from '../utils/time';
import { asyncHandler, HttpError, parse } from '../utils/http';
import { sendCsv } from '../utils/csv';

/**
 * Reporting & analytics (spec 1.5.5, UC-19): clinical performance dashboard, disease trends, operational
 * efficiency, a custom report builder with saved reports, and a de-identified research extract (F-078).
 */
export const reportsRouter = Router();
reportsRouter.use(authenticate, requirePermission('reports.view', 'finance.view'));

const Q = (sql: string, replacements: Record<string, unknown>) => sequelize.query(sql, { replacements, type: 'SELECT' as any }) as Promise<any[]>;
const n = (x: any) => (x == null ? 0 : Number(x));
const r1 = (x: any) => (x == null ? null : Math.round(Number(x) * 10) / 10);

async function range(q: any, defaultDays = 30) {
  const tz = await getSetting<string>('facility.timezone');
  const to = String(q.to || todayLocal(tz)); const from = String(q.from || addDays(to, -(defaultDays - 1)));
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to) || from > to) throw new HttpError(400, 'Choose a valid date range');
  if (addDays(from, 1100) < to) throw new HttpError(400, 'Choose a range of three years or less');
  const [start] = dayBoundsUtc(from, tz); const [, end] = dayBoundsUtc(to, tz);
  return { tz, from, to, start, end };
}
const ICD_NAME = new Map<string, string>();
for (const [code, desc] of ICD10) { const cat = code.replace('.', '').slice(0, 3); if (!ICD_NAME.has(cat)) ICD_NAME.set(cat, desc); ICD_NAME.set(code.replace('.', ''), desc); }
const icdName = (code: string) => ICD_NAME.get(code.replace('.', '')) ?? ICD_NAME.get(code.replace('.', '').slice(0, 3)) ?? code;

/* ---------- Clinical performance dashboard ---------- */
reportsRouter.get('/clinical', requirePermission('reports.view'), asyncHandler(async (req, res) => {
  const { tz, from, to, start, end } = await range(req.query);
  const p = { start, end, tz };
  const [visits] = await Q(`SELECT COUNT(*)::int AS total, COUNT(DISTINCT mr.patient_id)::int AS patients,
      COUNT(*) FILTER (WHERE v.visit_type='OPD')::int AS opd, COUNT(*) FILTER (WHERE v.visit_type='IPD')::int AS ipd, COUNT(*) FILTER (WHERE v.visit_type='Emergency')::int AS emergency,
      COUNT(*) FILTER (WHERE v.status <> 'open')::int AS completed,
      AVG(EXTRACT(EPOCH FROM (v.discharged_at - v.admitted_at))/86400) FILTER (WHERE v.visit_type='IPD' AND v.discharged_at IS NOT NULL) AS avg_los_days
    FROM visit v JOIN medical_record mr ON mr.record_id = v.record_id WHERE v.created_at >= :start AND v.created_at < :end`, p);
  const [notes] = await Q(`SELECT COUNT(*)::int AS total, COUNT(*) FILTER (WHERE status='final')::int AS final FROM clinical_note WHERE created_at >= :start AND created_at < :end AND note_type='SOAP'`, p);
  const [rx] = await Q(`SELECT COUNT(*)::int AS total, COUNT(*) FILTER (WHERE status <> 'draft' AND status <> 'cancelled')::int AS signed FROM prescription WHERE prescribed_at >= :start AND prescribed_at < :end`, p);
  const [labs] = await Q(`SELECT COUNT(*)::int AS orders, COUNT(r.*)::int AS resulted, COUNT(*) FILTER (WHERE r.is_critical)::int AS critical, COUNT(*) FILTER (WHERE r.is_abnormal)::int AS abnormal,
      AVG(EXTRACT(EPOCH FROM (r.completed_at - o.ordered_at))/3600) AS avg_tat_hours
    FROM lab_order o LEFT JOIN lab_result r ON r.lab_order_id = o.lab_order_id WHERE o.ordered_at >= :start AND o.ordered_at < :end AND o.status <> 'cancelled'`, p);
  const [vit] = await Q(`SELECT COUNT(*)::int AS total, COUNT(*) FILTER (WHERE abnormal_flags IS NOT NULL AND abnormal_flags::text NOT IN ('{}','[]','null'))::int AS abnormal FROM vital_sign WHERE created_at >= :start AND created_at < :end`, p);
  const [readmit] = await Q(`SELECT COUNT(*)::int AS discharges, COUNT(*) FILTER (WHERE EXISTS (
      SELECT 1 FROM visit v2 WHERE v2.record_id = v.record_id AND v2.visit_type IN ('IPD','Emergency') AND v2.created_at > v.discharged_at AND v2.created_at <= v.discharged_at + interval '30 days'))::int AS readmitted
    FROM visit v WHERE v.visit_type='IPD' AND v.discharged_at >= :start AND v.discharged_at < :end`, p);
  const daily = await Q(`SELECT to_char(date_trunc('day', v.created_at AT TIME ZONE :tz), 'YYYY-MM-DD') AS day, COUNT(*)::int AS visits FROM visit v WHERE v.created_at >= :start AND v.created_at < :end GROUP BY 1 ORDER BY 1`, p);
  const byDay = new Map(daily.map((d) => [d.day, d.visits]));
  const series: { day: string; visits: number }[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) series.push({ day: d, visits: byDay.get(d) ?? 0 });
  const doctors = await Q(`SELECT u.full_name AS doctor, COUNT(DISTINCT v.visit_id)::int AS visits, COUNT(DISTINCT pr.prescription_id)::int AS prescriptions, COUNT(DISTINCT lo.lab_order_id)::int AS lab_orders,
      ROUND(100.0 * COUNT(DISTINCT cn.note_id) FILTER (WHERE cn.status='final') / NULLIF(COUNT(DISTINCT cn.note_id),0))::int AS notes_final_pct
    FROM visit v JOIN "user" u ON u.user_id = v.doctor_user_id LEFT JOIN prescription pr ON pr.visit_id = v.visit_id LEFT JOIN lab_order lo ON lo.visit_id = v.visit_id LEFT JOIN clinical_note cn ON cn.visit_id = v.visit_id
    WHERE v.created_at >= :start AND v.created_at < :end GROUP BY u.full_name ORDER BY visits DESC LIMIT 20`, p);
  const diagnoses = await Q(`SELECT left(replace(icd10_code,'.',''),3) AS code, COUNT(*)::int AS cases FROM problem_list_item WHERE created_at >= :start AND created_at < :end GROUP BY 1 ORDER BY cases DESC, code LIMIT 10`, p);
  await audit(req, { action: 'REPORT_VIEWED', entityType: 'Report', entityId: 'clinical', details: { from, to } });
  res.json({
    from, to,
    kpis: {
      visits: visits.total, patients: visits.patients, opd: visits.opd, ipd: visits.ipd, emergency: visits.emergency, completed_visits: visits.completed,
      avg_length_of_stay_days: r1(visits.avg_los_days),
      notes_finalized_pct: notes.total ? Math.round((100 * notes.final) / notes.total) : null,
      prescriptions: rx.total, prescriptions_signed: rx.signed,
      lab_orders: labs.orders, lab_resulted: labs.resulted, lab_critical: labs.critical, lab_abnormal: labs.abnormal, lab_avg_tat_hours: r1(labs.avg_tat_hours),
      vitals_recorded: vit.total, vitals_abnormal: vit.abnormal,
      discharges: readmit.discharges, readmissions_30d: readmit.readmitted, readmission_rate_pct: readmit.discharges ? r1((100 * readmit.readmitted) / readmit.discharges) : null,
    },
    series, doctors, top_diagnoses: diagnoses.map((d) => ({ ...d, name: icdName(d.code) })),
  });
}));

/* ---------- Disease trend analysis (new diagnoses by ICD-10 category over time) ---------- */
reportsRouter.get('/disease-trends', requirePermission('reports.view'), asyncHandler(async (req, res) => {
  const { tz, from, to, start, end } = await range(req.query, 180);
  const interval = req.query.interval === 'week' ? 'week' : 'month';
  const top = Math.min(Math.max(Number(req.query.top) || 5, 1), 8);
  const prefix = String(req.query.prefix ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 3);
  const p = { start, end, tz, prefix: `${prefix}%` };
  const leaders = await Q(`SELECT left(replace(icd10_code,'.',''),3) AS code, COUNT(*)::int AS cases, COUNT(DISTINCT patient_id)::int AS patients FROM problem_list_item
    WHERE created_at >= :start AND created_at < :end AND replace(icd10_code,'.','') LIKE :prefix GROUP BY 1 ORDER BY cases DESC, code LIMIT ${top}`, p);
  const codes = leaders.map((l) => l.code);
  const rows = codes.length ? await Q(`SELECT to_char(date_trunc('${interval}', created_at AT TIME ZONE :tz), 'YYYY-MM-DD') AS period, left(replace(icd10_code,'.',''),3) AS code, COUNT(*)::int AS cases
    FROM problem_list_item WHERE created_at >= :start AND created_at < :end AND left(replace(icd10_code,'.',''),3) IN (:codes) GROUP BY 1, 2 ORDER BY 1`, { ...p, codes }) : [];
  // every period in range, so lines don't skip empty months/weeks
  const periods: string[] = [];
  const first = new Date(from + 'T00:00:00Z');
  if (interval === 'month') { for (let d = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth(), 1)); d.toISOString().slice(0, 10) <= to; d.setUTCMonth(d.getUTCMonth() + 1)) periods.push(d.toISOString().slice(0, 10)); }
  else { const dow = (first.getUTCDay() + 6) % 7; for (let d = addDays(from, -dow); d <= to; d = addDays(d, 7)) periods.push(d); }
  const byAge = codes.length ? await Q(`SELECT left(replace(pl.icd10_code,'.',''),3) AS code, p.gender,
      CASE WHEN date_part('year', age(p.date_of_birth)) < 18 THEN '0-17' WHEN date_part('year', age(p.date_of_birth)) < 40 THEN '18-39' WHEN date_part('year', age(p.date_of_birth)) < 65 THEN '40-64' ELSE '65+' END AS age_group,
      COUNT(DISTINCT pl.patient_id)::int AS patients
    FROM problem_list_item pl JOIN patient p ON p.patient_id = pl.patient_id WHERE pl.created_at >= :start AND pl.created_at < :end AND left(replace(pl.icd10_code,'.',''),3) IN (:codes) GROUP BY 1,2,3 ORDER BY 1,3,2`, { ...p, codes }) : [];
  await audit(req, { action: 'REPORT_VIEWED', entityType: 'Report', entityId: 'disease-trends', details: { from, to, interval, prefix } });
  // Demographic breakdowns are analytical output about patients: small cells are suppressed (F-078).
  const demo = suppressSmallCells(byAge, ['patients']);
  res.json({
    from, to, interval, periods,
    series: leaders.map((l) => ({ code: l.code, name: icdName(l.code), total: l.cases, patients: l.patients, points: periods.map((pd) => rows.find((r) => r.code === l.code && r.period === pd)?.cases ?? 0) })),
    demographics: demo.rows, suppressed_cells: demo.suppressed, small_cell_threshold: SMALL_CELL,
  });
}));

/* ---------- Operational efficiency ---------- */
reportsRouter.get('/operations', requirePermission('reports.view'), asyncHandler(async (req, res) => {
  const { tz, from, to, start, end } = await range(req.query);
  const p = { start, end, tz };
  const [ap] = await Q(`SELECT COUNT(*)::int AS total, COUNT(*) FILTER (WHERE status='completed')::int AS completed, COUNT(*) FILTER (WHERE status='no_show')::int AS no_show,
      COUNT(*) FILTER (WHERE status='cancelled')::int AS cancelled, COUNT(*) FILTER (WHERE is_walk_in)::int AS walk_ins FROM appointment WHERE appointment_at >= :start AND appointment_at < :end`, p);
  const [wait] = await Q(`SELECT AVG(EXTRACT(EPOCH FROM (v.created_at - a.checked_in_at))/60) AS avg_wait_min, percentile_cont(0.9) WITHIN GROUP (ORDER BY EXTRACT(EPOCH FROM (v.created_at - a.checked_in_at))/60) AS p90_wait_min
    FROM visit v JOIN appointment a ON a.appointment_id = v.appointment_id WHERE a.checked_in_at IS NOT NULL AND v.created_at >= :start AND v.created_at < :end AND v.created_at >= a.checked_in_at`, p);
  const utilization = await Q(`WITH avail AS (
      SELECT doctor_user_id, SUM(EXTRACT(EPOCH FROM (end_time - start_time))/60) AS minutes FROM doctor_availability
      WHERE available_date BETWEEN :from AND :to AND status = 'available' GROUP BY doctor_user_id),
    booked AS (SELECT doctor_user_id, SUM(duration_minutes) AS minutes, COUNT(*) AS appts FROM appointment WHERE appointment_at >= :start AND appointment_at < :end AND status NOT IN ('cancelled') GROUP BY doctor_user_id)
    SELECT u.full_name AS doctor, COALESCE(a.minutes,0)::int AS available_minutes, COALESCE(b.minutes,0)::int AS booked_minutes, COALESCE(b.appts,0)::int AS appointments,
      CASE WHEN a.minutes > 0 THEN ROUND(100 * COALESCE(b.minutes,0) / a.minutes)::int END AS utilization_pct
    FROM "user" u JOIN role r ON r.role_id = u.role_id LEFT JOIN avail a ON a.doctor_user_id = u.user_id LEFT JOIN booked b ON b.doctor_user_id = u.user_id
    WHERE r.code = 'doctor' AND u.status = 'active' ORDER BY u.full_name`, { ...p, from, to });
  const beds = await Q(`SELECT w.name AS ward, w.ward_type, w.bed_count::int AS beds, COUNT(v.visit_id)::int AS occupied,
      CASE WHEN w.bed_count > 0 THEN ROUND(100.0 * COUNT(v.visit_id) / w.bed_count)::int END AS occupancy_pct
    FROM ward w LEFT JOIN visit v ON v.ward_id = w.ward_id AND v.visit_type = 'IPD' AND v.discharged_at IS NULL AND v.status = 'open'
    WHERE w.status = 'active' GROUP BY w.ward_id ORDER BY w.name`, p);
  const lab = await Q(`SELECT o.priority, COUNT(*)::int AS orders, COUNT(r.*)::int AS resulted, ROUND(AVG(EXTRACT(EPOCH FROM (r.completed_at - o.ordered_at))/3600)::numeric, 1)::float AS avg_tat_hours
    FROM lab_order o LEFT JOIN lab_result r ON r.lab_order_id = o.lab_order_id WHERE o.ordered_at >= :start AND o.ordered_at < :end AND o.status <> 'cancelled' GROUP BY o.priority ORDER BY o.priority`, p);
  const [pharm] = await Q(`SELECT COUNT(*)::int AS dispenses, COALESCE(SUM(quantity),0)::int AS units FROM dispense WHERE created_at >= :start AND created_at < :end`, p);
  const [stock] = await Q(`SELECT COUNT(*) FILTER (WHERE quantity_on_hand <= reorder_level)::int AS low_stock FROM pharmacy_inventory`, p).catch(() => [{ low_stock: null }]);
  const byHour = await Q(`SELECT EXTRACT(HOUR FROM checked_in_at AT TIME ZONE :tz)::int AS hour, COUNT(*)::int AS arrivals FROM appointment WHERE checked_in_at >= :start AND checked_in_at < :end GROUP BY 1 ORDER BY 1`, p);
  let finance: any = null;
  if (req.user!.permissions.has('finance.view')) {
    const [f] = await Q(`SELECT COUNT(*)::int AS invoices, COALESCE(SUM(total),0)::float AS billed FROM invoice WHERE status NOT IN ('draft','void') AND issued_at >= :start AND issued_at < :end`, p);
    const [c] = await Q(`SELECT COALESCE(SUM(amount),0)::float AS collected FROM payment WHERE paid_at >= :start AND paid_at < :end`, p);
    finance = { ...f, ...c, collection_rate_pct: f.billed ? r1((100 * c.collected) / f.billed) : null };
  }
  await audit(req, { action: 'REPORT_VIEWED', entityType: 'Report', entityId: 'operations', details: { from, to } });
  res.json({
    from, to,
    appointments: { ...ap, no_show_rate_pct: ap.total ? r1((100 * ap.no_show) / ap.total) : null, cancellation_rate_pct: ap.total ? r1((100 * ap.cancelled) / ap.total) : null, avg_wait_minutes: r1(wait.avg_wait_min), p90_wait_minutes: r1(wait.p90_wait_min) },
    arrivals_by_hour: Array.from({ length: 24 }, (_, h) => ({ hour: h, arrivals: byHour.find((b) => b.hour === h)?.arrivals ?? 0 })),
    utilization, beds, lab, pharmacy: { ...pharm, low_stock_items: stock?.low_stock ?? null }, finance,
  });
}));

/* ---------- Custom report builder ---------- */
type Dataset = { label: string; perm?: string; from: string; date: string; patient?: string; dims: Record<string, [string, string]>; metrics: Record<string, [string, string]>; countMetrics: string[] };
const PERIOD_DIMS = (col: string): Record<string, [string, string]> => ({
  day: ['Day', `to_char(date_trunc('day', ${col} AT TIME ZONE :tz), 'YYYY-MM-DD')`],
  week: ['Week starting', `to_char(date_trunc('week', ${col} AT TIME ZONE :tz), 'YYYY-MM-DD')`],
  month: ['Month', `to_char(date_trunc('month', ${col} AT TIME ZONE :tz), 'YYYY-MM')`],
});
const DEMO_DIMS: Record<string, [string, string]> = {
  gender: ['Gender', `p.gender`],
  age_group: ['Age group', `CASE WHEN date_part('year', age(p.date_of_birth)) < 18 THEN '0-17' WHEN date_part('year', age(p.date_of_birth)) < 40 THEN '18-39' WHEN date_part('year', age(p.date_of_birth)) < 65 THEN '40-64' ELSE '65+' END`],
  state: ['State', `p.state`],
};
export const DATASETS: Record<string, Dataset> = {
  visits: {
    label: 'Visits', from: `visit v JOIN medical_record mr ON mr.record_id = v.record_id JOIN patient p ON p.patient_id = mr.patient_id LEFT JOIN "user" d ON d.user_id = v.doctor_user_id LEFT JOIN department dep ON dep.department_id = d.department_id`,
    date: 'v.created_at', patient: 'p.patient_id',
    dims: { ...PERIOD_DIMS('v.created_at'), visit_type: ['Visit type', 'v.visit_type'], status: ['Status', 'v.status'], doctor: ['Doctor', 'd.full_name'], department: ['Department', 'dep.name'], ...DEMO_DIMS },
    metrics: { count: ['Visits', 'COUNT(*)::int'], patients: ['Patients', 'COUNT(DISTINCT p.patient_id)::int'] }, countMetrics: ['count', 'patients'],
  },
  appointments: {
    label: 'Appointments', from: `appointment a JOIN patient p ON p.patient_id = a.patient_id LEFT JOIN "user" d ON d.user_id = a.doctor_user_id`, date: 'a.appointment_at', patient: 'p.patient_id',
    dims: { ...PERIOD_DIMS('a.appointment_at'), status: ['Status', 'a.status'], doctor: ['Doctor', 'd.full_name'], walk_in: ['Walk-in', `CASE WHEN a.is_walk_in THEN 'Walk-in' ELSE 'Booked' END`], ...DEMO_DIMS },
    metrics: { count: ['Appointments', 'COUNT(*)::int'], patients: ['Patients', 'COUNT(DISTINCT p.patient_id)::int'] }, countMetrics: ['count', 'patients'],
  },
  diagnoses: {
    label: 'Diagnoses (problem list)', from: `problem_list_item pl JOIN patient p ON p.patient_id = pl.patient_id`, date: 'pl.created_at', patient: 'p.patient_id',
    dims: { ...PERIOD_DIMS('pl.created_at'), icd10_category: ['ICD-10 category', `left(replace(pl.icd10_code,'.',''),3)`], icd10_code: ['ICD-10 code', 'pl.icd10_code'], status: ['Status', 'pl.status'], ...DEMO_DIMS },
    metrics: { count: ['Diagnoses', 'COUNT(*)::int'], patients: ['Patients', 'COUNT(DISTINCT p.patient_id)::int'] }, countMetrics: ['count', 'patients'],
  },
  lab_orders: {
    label: 'Lab orders', from: `lab_order o JOIN lab_test t ON t.lab_test_id = o.lab_test_id LEFT JOIN lab_result r ON r.lab_order_id = o.lab_order_id JOIN visit v ON v.visit_id = o.visit_id JOIN medical_record mr ON mr.record_id = v.record_id JOIN patient p ON p.patient_id = mr.patient_id`,
    date: 'o.ordered_at', patient: 'p.patient_id',
    dims: { ...PERIOD_DIMS('o.ordered_at'), test: ['Test', 't.test_name'], priority: ['Priority', 'o.priority'], status: ['Status', 'o.status'], result_flag: ['Result flag', `CASE WHEN r.is_critical THEN 'Critical' WHEN r.is_abnormal THEN 'Abnormal' WHEN r.lab_result_id IS NOT NULL THEN 'Normal' ELSE 'Pending' END`], ...DEMO_DIMS },
    metrics: { count: ['Orders', 'COUNT(*)::int'], patients: ['Patients', 'COUNT(DISTINCT p.patient_id)::int'], avg_tat_hours: ['Avg turnaround (h)', `ROUND(AVG(EXTRACT(EPOCH FROM (r.completed_at - o.ordered_at))/3600)::numeric,1)::float`] }, countMetrics: ['count', 'patients'],
  },
  prescriptions: {
    label: 'Prescribed medicines', from: `prescription_item i JOIN prescription pr ON pr.prescription_id = i.prescription_id JOIN medicine m ON m.medicine_id = i.medicine_id LEFT JOIN "user" d ON d.user_id = pr.doctor_user_id JOIN visit v ON v.visit_id = pr.visit_id JOIN medical_record mr ON mr.record_id = v.record_id JOIN patient p ON p.patient_id = mr.patient_id`,
    date: 'pr.prescribed_at', patient: 'p.patient_id',
    dims: { ...PERIOD_DIMS('pr.prescribed_at'), medicine: ['Medicine', 'm.generic_name'], drug_class: ['Drug class', 'm.drug_class'], doctor: ['Doctor', 'd.full_name'], status: ['Status', 'pr.status'], ...DEMO_DIMS },
    metrics: { count: ['Items', 'COUNT(*)::int'], patients: ['Patients', 'COUNT(DISTINCT p.patient_id)::int'], quantity: ['Quantity', 'COALESCE(SUM(i.quantity),0)::int'] }, countMetrics: ['count', 'patients'],
  },
  invoices: {
    label: 'Invoices', perm: 'finance.view', from: `invoice inv JOIN patient p ON p.patient_id = inv.patient_id`, date: 'inv.issued_at', patient: 'p.patient_id',
    dims: { ...PERIOD_DIMS('inv.issued_at'), status: ['Status', 'inv.status'], ...DEMO_DIMS },
    metrics: { count: ['Invoices', 'COUNT(*)::int'], billed: ['Billed', 'COALESCE(SUM(inv.total),0)::float'], tax: ['Tax (sales tax / GST)', 'COALESCE(SUM(inv.tax_total),0)::float'] }, countMetrics: ['count'],
  },
};

const customBody = z.object({
  dataset: z.string(), from: z.string().optional(), to: z.string().optional(),
  group_by: z.array(z.string()).max(3).default([]), metrics: z.array(z.string()).min(1).max(4).default(['count']),
  anonymize: z.boolean().default(true),
});
async function runCustom(req: Request, body: z.infer<typeof customBody>) {
  const ds = DATASETS[body.dataset];
  if (!ds) throw new HttpError(400, 'Unknown dataset');
  if (ds.perm && !req.user!.permissions.has(ds.perm as any)) throw new HttpError(403, 'You do not have access to this dataset');
  if (!req.user!.permissions.has('reports.view') && !ds.perm) throw new HttpError(403, 'You do not have access to this dataset');
  for (const g of body.group_by) if (!ds.dims[g]) throw new HttpError(400, `Can't group ${ds.label.toLowerCase()} by "${g}"`);
  for (const m of body.metrics) if (!ds.metrics[m]) throw new HttpError(400, `Unknown measure "${m}"`);
  const { tz, from, to, start, end } = await range(body, 30);
  const sel = [...body.group_by.map((g) => `${ds.dims[g][1]} AS "${g}"`), ...body.metrics.map((m) => `${ds.metrics[m][1]} AS "${m}"`)];
  let where = `${ds.date} >= :start AND ${ds.date} < :end`;
  const repl: Record<string, unknown> = { start, end, tz };
  if (body.anonymize && ds.patient) {
    const out = [...(await patientsWithdrawn('research'))];
    if (out.length) { where += ` AND ${ds.patient} NOT IN (:optedOut)`; repl.optedOut = out; }
  }
  const sql = `SELECT ${sel.join(', ')} FROM ${ds.from} WHERE ${where}${body.group_by.length ? ` GROUP BY ${body.group_by.map((_, i) => i + 1).join(', ')} ORDER BY ${body.group_by.map((_, i) => i + 1).join(', ')}` : ''} LIMIT 5000`;
  let rows = await Q(sql, repl);
  let suppressed = 0;
  if (body.anonymize) { const s = suppressSmallCells(rows, body.metrics.filter((m) => ds.countMetrics.includes(m))); rows = s.rows; suppressed = s.suppressed; }
  const columns = [...body.group_by.map((g) => ({ key: g, label: ds.dims[g][0] })), ...body.metrics.map((m) => ({ key: m, label: ds.metrics[m][0] }))];
  return { dataset: body.dataset, from, to, columns, rows, anonymized: body.anonymize, suppressed_cells: suppressed, small_cell_threshold: SMALL_CELL };
}

reportsRouter.get('/datasets', asyncHandler(async (req, res) => {
  res.json(Object.entries(DATASETS).filter(([, d]) => (d.perm ? req.user!.permissions.has(d.perm as any) : req.user!.permissions.has('reports.view')))
    .map(([key, d]) => ({ key, label: d.label, dims: Object.entries(d.dims).map(([k, v]) => ({ key: k, label: v[0] })), metrics: Object.entries(d.metrics).map(([k, v]) => ({ key: k, label: v[0] })) })));
}));
reportsRouter.post('/custom', asyncHandler(async (req, res) => {
  const body = parse(customBody, req.body);
  const out = await runCustom(req, body);
  const csv = req.query.format === 'csv';
  await audit(req, { action: csv ? 'REPORT_EXPORTED' : 'REPORT_VIEWED', entityType: 'Report', entityId: `custom:${body.dataset}`, details: { ...body, rows: out.rows.length } });
  if (csv) return sendCsv(res, `${body.dataset}-${out.from}-to-${out.to}`, out.rows.map((r) => Object.fromEntries(out.columns.map((c) => [c.label, r[c.key]]))), out.columns.map((c) => c.label));
  res.json(out);
}));

const savedBody = z.object({ name: z.string().trim().min(2).max(120), is_shared: z.boolean().default(false), params: customBody });
reportsRouter.get('/saved', asyncHandler(async (req, res) => {
  const { Op } = await import('sequelize');
  res.json(await SavedReport.findAll({ where: { [Op.or]: [{ owner_user_id: req.user!.user_id }, { is_shared: true }] }, order: [['name', 'ASC']] }));
}));
reportsRouter.post('/saved', asyncHandler(async (req, res) => {
  const b = parse(savedBody, req.body);
  if (!DATASETS[b.params.dataset]) throw new HttpError(400, 'Unknown dataset');
  const r = await SavedReport.create({ name: b.name, is_shared: b.is_shared, dataset: b.params.dataset, params: b.params, owner_user_id: req.user!.user_id });
  res.status(201).json(r);
}));
reportsRouter.delete('/saved/:id', asyncHandler(async (req, res) => {
  const r: any = await SavedReport.findByPk(req.params.id as string);
  if (!r) throw new HttpError(404, 'Not found');
  if (Number(r.owner_user_id) !== req.user!.user_id && !req.user!.permissions.has('settings.manage')) throw new HttpError(403, 'Only the owner can delete this report');
  await r.destroy();
  res.json({ ok: true });
}));

/* ---------- De-identified research extract (F-078): one row per visit, Safe Harbor fields only ---------- */
reportsRouter.get('/deidentified', requirePermission('reports.view'), asyncHandler(async (req, res) => {
  const { from, to, start, end } = await range(req.query, 90);
  const optedOut = await patientsWithdrawn('research');
  const rows = await Q(`SELECT v.visit_id, mr.patient_id, p.date_of_birth, p.gender, p.zip, p.state, v.visit_type, v.created_at, v.discharged_at, v.admitted_at,
      (SELECT string_agg(DISTINCT pl.icd10_code, ' ' ORDER BY pl.icd10_code) FROM problem_list_item pl WHERE pl.patient_id = mr.patient_id AND pl.created_at <= COALESCE(v.discharged_at, v.updated_at) + interval '1 day') AS diagnoses,
      (SELECT COUNT(*) FROM lab_order o JOIN lab_result r ON r.lab_order_id = o.lab_order_id WHERE o.visit_id = v.visit_id)::int AS lab_results,
      (SELECT COUNT(*) FROM lab_order o JOIN lab_result r ON r.lab_order_id = o.lab_order_id WHERE o.visit_id = v.visit_id AND r.is_abnormal)::int AS abnormal_results,
      (SELECT COUNT(*) FROM prescription_item i JOIN prescription pr ON pr.prescription_id = i.prescription_id WHERE pr.visit_id = v.visit_id)::int AS medications
    FROM visit v JOIN medical_record mr ON mr.record_id = v.record_id JOIN patient p ON p.patient_id = mr.patient_id
    WHERE v.created_at >= :start AND v.created_at < :end ORDER BY v.created_at LIMIT 50000`, { start, end });
  const code = pseudonymizer();
  const out = rows.filter((r) => !optedOut.has(Number(r.patient_id))).map((r) => ({
    subject: code(r.patient_id), age_group: ageBand(r.date_of_birth, new Date(r.created_at)), gender: r.gender, zip3: zip3(r.zip), state: r.state ?? null,
    visit_year: new Date(r.created_at).getUTCFullYear(), visit_type: r.visit_type,
    length_of_stay_days: r.admitted_at && r.discharged_at ? Math.max(0, Math.round((+new Date(r.discharged_at) - +new Date(r.admitted_at)) / 86_400_000)) : null,
    diagnoses: r.diagnoses ?? '', lab_results: r.lab_results, abnormal_results: r.abnormal_results, medications: r.medications,
  }));
  const meta = { from, to, rows: out.length, excluded_opted_out: rows.length - out.length, method: 'HIPAA Safe Harbor (45 CFR 164.514(b)(2)); per-export pseudonyms' };
  await audit(req, { action: 'DEIDENTIFIED_EXTRACT_EXPORTED', entityType: 'Report', entityId: 'deidentified', details: meta });
  if (req.query.format === 'csv') return sendCsv(res, `deidentified-visits-${from}-to-${to}`, out, ['subject', 'age_group', 'gender', 'zip3', 'state', 'visit_year', 'visit_type', 'length_of_stay_days', 'diagnoses', 'lab_results', 'abnormal_results', 'medications']);
  res.json({ ...meta, preview: out.slice(0, 50) });
}));
