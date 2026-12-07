import { Invoice, SystemSetting, User } from '../src/models';
import { runPaymentReminders, calcLines } from '../src/routes/billing';
import { sentMail } from '../src/services/mailer';
import { clearSettingsCache } from '../src/services/settings';
import { client, closeDb, login, PASSWORD, resetDb } from './helpers';

let patientId: number, mrn: string, visitId: number, insId: number;

beforeAll(async () => {
  await resetDb();
  const fd = await login('frontdesk');
  const r = await fd.post('/api/patients').send({ full_name: 'Noah Brooks', date_of_birth: '1980-06-06', gender: 'male', phone: '5557778888', email: 'noah@example.com',
    insurance: [{ provider_name: 'Aetna', policy_number: 'W123456789', payer_id: '60054', group_number: 'G100', is_primary: true }] });
  expect(r.status).toBe(201);
  patientId = r.body.patient_id; mrn = r.body.mrn;
  insId = (await fd.get(`/api/patients/${patientId}`)).body.PatientInsurances[0].patient_insurance_id;
  const doc = await login('dr.smith');
  visitId = (await doc.post('/api/clinical/visits').send({ patient_id: patientId, chief_complaint: 'Cough' })).body.visit_id;
  await doc.post(`/api/clinical/patients/${patientId}/problems`).send({ icd10_code: 'J06.9', description: 'Acute upper respiratory infection' });
  const lab = await doc.post(`/api/lab/visits/${visitId}/orders`).send({ lab_test_ids: [1] });
  expect(lab.status).toBe(201);
});
afterAll(closeDb);

describe('F-066 calculation', () => {
  it('applies line and invoice discounts, then tax on the discounted amount', () => {
    const c = calcLines([{ item_type: 'medicine', description: 'x', quantity: 2, unit_price: 10, discount_percent: 10, tax_percent: 8.25 }, { item_type: 'service', description: 'y', quantity: 1, unit_price: 100 }], 5);
    expect(c.subtotal).toBe(120);
    expect(c.discount_total).toBe(8); // 15% of 20 = 3, 5% of 100 = 5
    expect(c.tax_total).toBe(1.4); // 8.25% of 17 = 1.4025
    expect(c.total).toBe(113.4);
  });
});

describe('UC-17 invoices', () => {
  let invId: number;
  it('suggests billable items from the visit and blocks billing them twice', async () => {
    const fd = await login('frontdesk');
    const b = await fd.get(`/api/billing/billable?patientId=${patientId}&visitId=${visitId}`);
    expect(b.status).toBe(200);
    expect(b.body.some((i: any) => i.source_type === 'visit' && i.cpt_code === '99213')).toBe(true);
    expect(b.body.some((i: any) => i.source_type === 'lab')).toBe(true);
    const r = await fd.post('/api/billing/invoices').send({ patient_id: patientId, visit_id: visitId, items: b.body, invoice_discount_percent: 0 });
    expect(r.status).toBe(201);
    expect(r.body.invoice_number).toMatch(/^INV-\d{4}-000001$/);
    expect(r.body.status).toBe('issued');
    expect(r.body.balance).toBeCloseTo(Number(r.body.total));
    invId = r.body.invoice_id;
    expect((await fd.post('/api/billing/invoices').send({ patient_id: patientId, items: [b.body[0]] })).status).toBe(409);
    expect((await fd.get(`/api/billing/billable?patientId=${patientId}&visitId=${visitId}`)).body).toHaveLength(0);
  });

  it('rejects invalid items (UC-17 alt 1) and a broken tax setting (alt 2)', async () => {
    const fd = await login('frontdesk');
    expect((await fd.post('/api/billing/invoices').send({ patient_id: patientId, items: [{ item_type: 'service', description: 'Bad', quantity: 0, unit_price: 5 }] })).status).toBe(400);
    expect((await fd.post('/api/billing/invoices').send({ patient_id: patientId, items: [{ item_type: 'service', description: 'Bad', quantity: 1, unit_price: -5 }] })).status).toBe(400);
    expect((await fd.post('/api/billing/invoices').send({ patient_id: patientId, items: [] })).status).toBe(400);
    await SystemSetting.update({ value: -3 }, { where: { key: 'billing.default_tax_percent' } }); clearSettingsCache();
    expect((await fd.post('/api/billing/invoices').send({ patient_id: patientId, items: [{ item_type: 'service', description: 'Records copy', quantity: 1, unit_price: 25 }] })).status).toBe(422);
    await SystemSetting.update({ value: 0 }, { where: { key: 'billing.default_tax_percent' } }); clearSettingsCache();
  });

  it('drafts get a number only when issued; invoice PDF prints', async () => {
    const fd = await login('frontdesk');
    const d = await fd.post('/api/billing/invoices').send({ patient_id: patientId, issue: false, items: [{ item_type: 'medicine', description: 'Cough syrup', quantity: 1, unit_price: 12, tax_percent: 7 }] });
    expect(d.body.invoice_number).toMatch(/^DRAFT-/);
    const i = await fd.post(`/api/billing/invoices/${d.body.invoice_id}/issue`);
    expect(i.body.invoice_number).toMatch(/-000002$/);
    expect(Number(i.body.tax_total)).toBe(0.84);
    const pdf = await fd.get(`/api/billing/invoices/${invId}/pdf`);
    expect(pdf.status).toBe(200);
    expect(pdf.headers['content-type']).toMatch(/pdf/);
  });

  it('nurses cannot bill', async () => {
    expect((await (await login('nurse.kim')).post('/api/billing/invoices').send({ patient_id: patientId, items: [{ item_type: 'service', description: 'x', quantity: 1, unit_price: 1 }] })).status).toBe(403);
  });

  describe('UC-18 payments, claims and refunds', () => {
    it('F-067: multiple methods; overpayment and failed card leave the invoice unpaid', async () => {
      const fd = await login('frontdesk');
      const inv = (await fd.get(`/api/billing/invoices/${invId}`)).body;
      expect((await fd.post(`/api/billing/invoices/${invId}/payments`).send({ amount: inv.balance + 1, method: 'cash' })).status).toBe(400);
      const fail = await fd.post(`/api/billing/invoices/${invId}/payments`).send({ amount: 20, method: 'card', card_token: 'tok_fail_declined' });
      expect(fail.status).toBe(402);
      expect((await fd.get(`/api/billing/invoices/${invId}`)).body.status).toBe('issued');
      expect((await fd.post(`/api/billing/invoices/${invId}/payments`).send({ amount: 20, method: 'check' })).status).toBe(400);
      const cash = await fd.post(`/api/billing/invoices/${invId}/payments`).send({ amount: 20, method: 'cash' });
      expect(cash.status).toBe(201);
      expect(cash.body.payment.receipt_number).toMatch(/^RCPT-\d{4}-000001$/);
      expect(cash.body.invoice.status).toBe('partially_paid');
      const card = await fd.post(`/api/billing/invoices/${invId}/payments`).send({ amount: 10, method: 'card', card_token: 'pm_card_visa' });
      expect(card.status).toBe(201);
      expect((await fd.get(`/api/billing/payments/${cash.body.payment.payment_id}/receipt.pdf`)).status).toBe(200);
      // spec 2.5.2: 80 mm thermal receipt, 216 pt wide, cut to the content's height
      const th = await fd.get(`/api/billing/payments/${cash.body.payment.payment_id}/receipt.pdf?format=thermal`).buffer(true)
        .parse((res, cb) => { const c: Buffer[] = []; res.on('data', (d: Buffer) => c.push(d)); res.on('end', () => cb(null, Buffer.concat(c))); });
      expect(th.status).toBe(200);
      const box = /MediaBox \[0 0 ([\d.]+) ([\d.]+)\]/.exec((th.body as Buffer).toString('latin1'));
      expect(Number(box![1])).toBe(216);
      expect(Number(box![2])).toBeGreaterThan(150);
      expect(Number(box![2])).toBeLessThan(800);
    });

    it('F-070: incomplete claim stays draft with problems; complete claim submits, gets approved and paid', async () => {
      const fd = await login('frontdesk');
      const c = await fd.post(`/api/billing/invoices/${invId}/claims`).send({ patient_insurance_id: insId });
      expect(c.status).toBe(201);
      expect(c.body.diagnosis_codes).toEqual(['J06.9']);
      expect(c.body.problems.some((p: string) => /Facility NPI/.test(p))).toBe(true);
      const sub = await fd.post(`/api/billing/claims/${c.body.claim_id}/submit`);
      expect(sub.status).toBe(422);
      expect(sub.body.details.problems.length).toBeGreaterThan(0);
      await SystemSetting.update({ value: '1497758544' }, { where: { key: 'facility.npi' } });
      await SystemSetting.update({ value: '12-3456789' }, { where: { key: 'facility.tax_id' } }); clearSettingsCache();
      const ok = await fd.post(`/api/billing/claims/${c.body.claim_id}/submit`);
      expect(ok.status).toBe(200);
      expect(ok.body.status).toBe('submitted');
      expect((await fd.post(`/api/billing/claims/${c.body.claim_id}/decision`).send({ status: 'denied' })).status).toBe(400);
      const dec = await fd.post(`/api/billing/claims/${c.body.claim_id}/decision`).send({ status: 'partially_approved', approved_amount: 50 });
      expect(Number(dec.body.approved_amount)).toBe(50);
      const paid = await fd.post(`/api/billing/claims/${c.body.claim_id}/payment`).send({});
      expect(paid.status).toBe(201);
      expect(paid.body.claim.status).toBe('paid');
      expect((await fd.get(`/api/billing/claims/${c.body.claim_id}/pdf`)).status).toBe(200);
    });

    it('F-073: refunds are capped at what was paid', async () => {
      const fd = await login('frontdesk');
      const inv = (await fd.get(`/api/billing/invoices/${invId}`)).body;
      const cash = inv.Payments.find((p: any) => p.payment_method === 'cash');
      expect((await fd.post(`/api/billing/payments/${cash.payment_id}/refunds`).send({ amount: 25, reason: 'Overcharge' })).status).toBe(400);
      const r = await fd.post(`/api/billing/payments/${cash.payment_id}/refunds`).send({ amount: 5, reason: 'Courtesy discount' });
      expect(r.status).toBe(201);
      expect(r.body.invoice.refunded).toBe(5);
      expect((await fd.post(`/api/billing/payments/${cash.payment_id}/refunds`).send({ amount: 15.01, reason: 'Too much' })).status).toBe(400);
      expect((await fd.post(`/api/billing/invoices/${invId}/void`).send({ reason: 'test' })).status).toBe(409);
    });

    it('F-069/F-072: history, overdue reminders, and patient online payment', async () => {
      const fd = await login('frontdesk');
      const h = await fd.get(`/api/billing/patients/${patientId}/history`);
      expect(h.body.invoices).toHaveLength(2);
      expect(h.body.totals.balance).toBeGreaterThan(0);
      await Invoice.update({ due_date: '2020-01-01' }, { where: { patient_id: patientId } });
      sentMail.length = 0;
      expect(await runPaymentReminders()).toBe(2);
      expect(sentMail.some((m) => m.to === 'noah@example.com' && /Payment reminder/.test(m.subject))).toBe(true);
      expect(await runPaymentReminders()).toBe(0); // not again until the interval passes
      expect((await fd.get('/api/billing/invoices?status=overdue')).body).toHaveLength(2);
      // patient pays online through the portal
      const c = await client();
      await c.post('/api/portal/register').send({ email: 'noah.portal@example.com', password: 'Portal#2026', accept_terms: true, existing: { mrn, date_of_birth: '1980-06-06', last_name: 'Brooks' } });
      const p = await login('noah.portal@example.com', 'Portal#2026');
      const mine = (await p.get('/api/billing/invoices')).body;
      expect(mine).toHaveLength(2);
      const target = mine.find((i: any) => i.balance > 0 && i.balance < 20);
      expect((await p.post(`/api/billing/invoices/${target.invoice_id}/payments`).send({ amount: target.balance, method: 'cash' })).status).toBe(400);
      const paid = await p.post(`/api/billing/invoices/${target.invoice_id}/payments`).send({ amount: target.balance, method: 'online', card_token: 'pm_card_visa' });
      expect(paid.status).toBe(201);
      expect(paid.body.invoice.status).toBe('paid');
      expect((await p.post(`/api/billing/payments/${paid.body.payment.payment_id}/refunds`).send({ amount: 1, reason: 'me' })).status).toBe(403);
    });
  });
});

describe('F-071/F-075 finance reports, expenses and budgets', () => {
  it('daily and weekly reports, sales tax report, CSV', async () => {
    const admin = await login('admin');
    const d = await admin.get('/api/finance/reports/financial?period=daily');
    expect(d.status).toBe(200);
    expect(d.body.rows).toHaveLength(30);
    expect(d.body.totals.collected).toBeGreaterThan(0);
    expect(d.body.totals.refunds).toBe(5);
    const w = await admin.get('/api/finance/reports/financial?period=weekly');
    expect(w.body.rows.length).toBeGreaterThanOrEqual(5);
    const t = await admin.get('/api/finance/reports/tax');
    expect(t.body.summary.tax_collected).toBe(0.84);
    expect(t.body.rows[0].tax_rate_percent).toBe(7);
    const csv = await admin.get('/api/finance/reports/tax?format=csv');
    expect(csv.headers['content-type']).toMatch(/csv/);
    expect((await (await login('frontdesk')).get('/api/finance/reports/financial')).status).toBe(403);
  });

  it('expenses roll up into budget vs actual', async () => {
    const admin = await login('admin');
    const today = new Date().toISOString().slice(0, 10);
    const y = today.slice(0, 4);
    expect((await admin.post('/api/finance/budgets').send({ category: 'Supplies', period_start: `${y}-12-31`, period_end: `${y}-01-01`, amount: 1000 })).status).toBe(400);
    expect((await admin.post('/api/finance/budgets').send({ category: 'Supplies', period_start: `${y}-01-01`, period_end: `${y}-12-31`, amount: 1000 })).status).toBe(201);
    expect((await admin.post('/api/finance/expenses').send({ category: 'Supplies', amount: 1200.5, incurred_on: today, description: 'Gloves and masks' })).status).toBe(201);
    const b = (await admin.get('/api/finance/budgets')).body[0];
    expect(b.spent).toBe(1200.5);
    expect(b.over_budget).toBe(true);
    expect((await admin.get('/api/finance/expenses')).body).toHaveLength(1);
    const ph = await login('pharmacist');
    expect((await ph.post('/api/finance/expenses').send({ category: 'Supplies', amount: 1, incurred_on: today })).status).toBe(403);
  });
});

void User; void PASSWORD;
