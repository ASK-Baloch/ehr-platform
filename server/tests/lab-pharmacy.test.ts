import { InventoryBatch, LabTest, Medicine, Notification, PharmacyInventory, User } from '../src/models';
import { runInventoryAlerts } from '../src/routes/pharmacy';
import { client, closeDb, login, PASSWORD, resetDb } from './helpers';

let patientId: number, mrn: string, visitId: number, doctorId: number;
const testId = async (name: string) => Number(((await LabTest.findOne({ where: { test_name: name } })) as any).lab_test_id);
const med = async (name: string) => Number(((await Medicine.findOne({ where: { generic_name: name } })) as any).medicine_id);
const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

beforeAll(async () => {
  await resetDb();
  doctorId = Number(((await User.findOne({ where: { username: 'dr.smith' } })) as any).user_id);
  const fd = await login('frontdesk');
  const r = await fd.post('/api/patients').send({ full_name: 'Mia Chen', date_of_birth: '1975-02-02', gender: 'female', phone: '5553334444' });
  patientId = r.body.patient_id; mrn = r.body.mrn;
  const doc = await login('dr.smith');
  visitId = (await doc.post('/api/clinical/visits').send({ patient_id: patientId, chief_complaint: 'Fatigue' })).body.visit_id;
});
afterAll(closeDb);

describe('UC-12 lab orders', () => {
  it('orders tests, warns on duplicates, rejects unknown tests', async () => {
    const doc = await login('dr.smith');
    const k = await testId('Potassium'), hb = await testId('Hemoglobin');
    const r = await doc.post(`/api/lab/visits/${visitId}/orders`).send({ lab_test_ids: [k, hb], priority: 'stat', instructions: 'Fasting not required' });
    expect(r.status).toBe(201);
    expect(r.body).toHaveLength(2);
    const dup = await doc.post(`/api/lab/visits/${visitId}/orders`).send({ lab_test_ids: [k] });
    expect(dup.status).toBe(409);
    expect(dup.body.details.duplicates[0].test_name).toBe('Potassium');
    expect((await doc.post(`/api/lab/visits/${visitId}/orders`).send({ lab_test_ids: [k], confirm_duplicate: true })).status).toBe(201);
    expect((await doc.post(`/api/lab/visits/${visitId}/orders`).send({ lab_test_ids: [999999] })).status).toBe(400);
    expect((await doc.post(`/api/lab/visits/${visitId}/orders`).send({ lab_test_ids: [] })).status).toBe(400);
    // STAT orders notify lab technicians
    const tech: any = await User.findOne({ where: { username: 'labtech' } });
    expect(await Notification.count({ where: { user_id: tech.user_id, type: 'lab_stat' } })).toBe(1);
  });

  it('nurses and front desk cannot order labs', async () => {
    expect((await (await login('nurse.kim')).post(`/api/lab/visits/${visitId}/orders`).send({ lab_test_ids: [await testId('Glucose')] })).status).toBe(403);
    expect((await (await login('frontdesk')).post(`/api/lab/visits/${visitId}/orders`).send({ lab_test_ids: [await testId('Glucose')] })).status).toBe(403);
  });

  it('lab work list shows STAT first; requisition prints', async () => {
    const lab = await login('labtech');
    const r = await lab.get('/api/lab/orders');
    expect(r.status).toBe(200);
    expect(r.body[0].priority).toBe('stat');
    const pdf = await lab.get(`/api/lab/orders/${r.body[0].lab_order_id}/requisition.pdf`);
    expect(pdf.status).toBe(200);
    expect(pdf.headers['content-type']).toMatch(/pdf/);
  });
});

describe('UC-13 lab results', () => {
  it('flags a critical potassium, notifies the doctor, and keeps incomplete results pending', async () => {
    const lab = await login('labtech');
    const orders = (await lab.get('/api/lab/orders')).body;
    const k = orders.find((o: any) => o.LabTest.test_name === 'Potassium' && o.priority === 'stat');
    const hb = orders.find((o: any) => o.LabTest.test_name === 'Hemoglobin');
    expect((await lab.post(`/api/lab/orders/${k.lab_order_id}/collect`)).status).toBe(200);
    expect((await lab.post(`/api/lab/orders/${k.lab_order_id}/result`).send({ complete: true })).status).toBe(400);
    expect((await lab.post(`/api/lab/orders/${k.lab_order_id}/result`).send({ result_value: 'high', complete: true })).status).toBe(400);
    const r = await lab.post(`/api/lab/orders/${k.lab_order_id}/result`).send({ result_value: '6.9', complete: true });
    expect(r.status).toBe(200);
    expect(r.body.status).toBe('completed');
    expect(r.body.LabResult.is_critical).toBe(true);
    expect(await Notification.count({ where: { user_id: doctorId, type: 'critical_lab' } })).toBe(1);
    // save without completing: stays in progress, patient cannot see it
    const h = await lab.post(`/api/lab/orders/${hb.lab_order_id}/result`).send({ result_value: '13.1', complete: false });
    expect(h.body.status).toBe('in_progress');
    expect(h.body.LabResult.is_abnormal).toBe(false);
    const pdfReport = 'data:application/pdf;base64,' + Buffer.from('%PDF-1.4\n%test\n').toString('base64');
    const done = await lab.post(`/api/lab/orders/${hb.lab_order_id}/result`).send({ report: pdfReport, complete: true });
    expect(done.status).toBe(200);
    expect((await lab.get(`/api/lab/orders/${hb.lab_order_id}/report`)).status).toBe(200);
  });

  it('doctor sees results with trend series; patient sees completed ones only', async () => {
    const doc = await login('dr.smith');
    const r = await doc.get(`/api/lab/patients/${patientId}/results`);
    expect(r.status).toBe(200);
    expect(r.body.trends.find((t: any) => t.test.test_name === 'Potassium').points[0].critical).toBe(true);
    const c = await client();
    await c.post('/api/portal/register').send({ email: 'mia@example.com', password: 'Portal#2026', accept_terms: true, existing: { mrn, date_of_birth: '1975-02-02', last_name: 'Chen' } });
    const p = await login('mia@example.com', 'Portal#2026');
    const mine = await p.get(`/api/lab/patients/${patientId}/results`);
    expect(mine.status).toBe(200);
    expect(mine.body.orders.every((o: any) => o.status === 'completed')).toBe(true);
    expect(mine.body.orders).toHaveLength(2);
    const pending = r.body.orders.find((o: any) => o.status !== 'completed');
    expect((await p.get(`/api/lab/orders/${pending.lab_order_id}`)).status).toBe(403);
    expect((await p.get('/api/lab/orders')).status).toBe(403);
  });

  it('doctors can cancel a pending order with a reason', async () => {
    const doc = await login('dr.smith');
    const pending = (await doc.get('/api/lab/orders')).body.find((o: any) => o.status === 'ordered');
    expect((await doc.post(`/api/lab/orders/${pending.lab_order_id}/cancel`).send({})).status).toBe(400);
    expect((await doc.post(`/api/lab/orders/${pending.lab_order_id}/cancel`).send({ reason: 'Ordered in error' })).status).toBe(200);
  });
});

describe('UC-15 inventory', () => {
  it('lists stock with low-stock and expiry flags; barcode lookup works', async () => {
    const ph = await login('pharmacist');
    const all = (await ph.get('/api/pharmacy/inventory')).body;
    expect(all.length).toBeGreaterThan(50);
    expect((await ph.get('/api/pharmacy/inventory?filter=low')).body.length).toBeGreaterThan(0);
    expect((await ph.get('/api/pharmacy/inventory?filter=expiring')).body.length).toBeGreaterThan(0);
    const withCode = all.find((m: any) => m.barcode);
    const s = await ph.get(`/api/pharmacy/scan/${withCode.barcode}`);
    expect(s.status).toBe(200);
    expect(s.body.medicine.medicine_id).toBe(withCode.medicine_id);
    expect((await ph.get('/api/pharmacy/scan/000000000000')).status).toBe(404);
  });

  it('adds a medicine, receives a batch, blocks duplicate barcode/batch and expired stock', async () => {
    const ph = await login('pharmacist');
    const m = await ph.post('/api/pharmacy/medicines').send({ generic_name: 'Testamycin', strength: '250 mg', dosage_form: 'capsule', barcode: '0300001112223', unit_cost: 0.5, unit_price: 1.25, reorder_level: 10 });
    expect(m.status).toBe(201);
    expect((await ph.post('/api/pharmacy/medicines').send({ generic_name: 'Other', barcode: '0300001112223' })).status).toBe(409);
    const id = m.body.medicine_id;
    expect((await ph.post(`/api/pharmacy/medicines/${id}/batches`).send({ batch_code: 'LOT1', quantity: 100, expiry_date: day(365) })).status).toBe(201);
    expect((await ph.post(`/api/pharmacy/medicines/${id}/batches`).send({ batch_code: 'LOT1', quantity: 5, expiry_date: day(300) })).status).toBe(409);
    expect((await ph.post(`/api/pharmacy/medicines/${id}/batches`).send({ batch_code: 'LOT2', quantity: 5, expiry_date: day(-1) })).status).toBe(400);
    const inv: any = await PharmacyInventory.findOne({ where: { medicine_id: id } });
    expect(inv.quantity_on_hand).toBe(100);
    const batch: any = await InventoryBatch.findOne({ where: { batch_code: 'LOT1' } });
    expect((await ph.post(`/api/pharmacy/batches/${batch.batch_id}/adjust`).send({ delta: -200, reason: 'damaged' })).status).toBe(400);
    expect((await ph.post(`/api/pharmacy/batches/${batch.batch_id}/adjust`).send({ delta: -5, reason: 'damaged' })).status).toBe(200);
    expect(((await PharmacyInventory.findOne({ where: { medicine_id: id } })) as any).quantity_on_hand).toBe(95);
  });

  it('nurses cannot change inventory', async () => {
    expect((await (await login('nurse.kim')).post('/api/pharmacy/medicines').send({ generic_name: 'X drug' })).status).toBe(403);
  });

  it('daily alert job notifies pharmacists once', async () => {
    expect(await runInventoryAlerts()).toBe(1);
    await runInventoryAlerts();
    const ph: any = await User.findOne({ where: { username: 'pharmacist' } });
    expect(await Notification.count({ where: { user_id: ph.user_id, type: 'inventory_alert' } })).toBe(1);
  });
});

describe('UC-16 dispensing', () => {
  let rxId: number, warfItem: number, ibuItem: number;
  it('setup: doctor signs a prescription with an interaction', async () => {
    const doc = await login('dr.smith');
    const r = await doc.post(`/api/clinical/visits/${visitId}/prescriptions`).send({ signature_password: PASSWORD, items: [
      { medicine_id: await med('Warfarin'), dosage: '5 mg', frequency: 'once daily', quantity: 30 },
      { medicine_id: await med('Ibuprofen'), dosage: '400 mg', frequency: 'TID PRN', quantity: 20 }] });
    expect(r.status).toBe(201);
    rxId = r.body.prescription.prescription_id;
    warfItem = r.body.prescription.items.find((i: any) => Number(i.medicine_id) === Number(r.body.prescription.items[0].medicine_id)).prescription_item_id;
    ibuItem = r.body.prescription.items[1].prescription_item_id;
  });

  it('F-064: shows the interaction and requires acknowledgement', async () => {
    const ph = await login('pharmacist');
    expect((await ph.get('/api/pharmacy/prescriptions')).body.some((p: any) => p.prescription_id === rxId)).toBe(true);
    const v = await ph.get(`/api/pharmacy/prescriptions/${rxId}`);
    expect(v.body.warnings.some((w: any) => w.type === 'interaction')).toBe(true);
    expect(v.body.items[0].batches.length).toBeGreaterThan(0);
    const blocked = await ph.post(`/api/pharmacy/prescriptions/${rxId}/dispense`).send({ items: [{ prescription_item_id: warfItem, quantity: 30 }] });
    expect(blocked.status).toBe(409);
    expect(blocked.body.details.warnings.length).toBeGreaterThan(0);
  });

  it('partial then full dispense, FEFO, inventory reduced', async () => {
    const ph = await login('pharmacist');
    const before: any = await PharmacyInventory.findOne({ where: { medicine_id: await med('Warfarin') } });
    const r = await ph.post(`/api/pharmacy/prescriptions/${rxId}/dispense`).send({ acknowledge_warnings: true, items: [{ prescription_item_id: warfItem, quantity: 30 }] });
    expect(r.status).toBe(200);
    expect(r.body.prescription.status).toBe('partially_dispensed');
    const after: any = await PharmacyInventory.findOne({ where: { medicine_id: await med('Warfarin') } });
    expect(after.quantity_on_hand).toBe(before.quantity_on_hand - 30);
    // over-dispensing the prescription is refused
    expect((await ph.post(`/api/pharmacy/prescriptions/${rxId}/dispense`).send({ acknowledge_warnings: true, items: [{ prescription_item_id: warfItem, quantity: 1 }] })).status).toBe(400);
    const done = await ph.post(`/api/pharmacy/prescriptions/${rxId}/dispense`).send({ acknowledge_warnings: true, items: [{ prescription_item_id: ibuItem, quantity: 20 }] });
    expect(done.body.prescription.status).toBe('dispensed');
    expect((await ph.post(`/api/pharmacy/prescriptions/${rxId}/dispense`).send({ acknowledge_warnings: true, items: [{ prescription_item_id: ibuItem, quantity: 1 }] })).status).toBe(409);
  });

  it('insufficient stock and expired batches are refused', async () => {
    const doc = await login('dr.smith');
    const metf = await med('Metformin');
    const r = await doc.post(`/api/clinical/visits/${visitId}/prescriptions`).send({ signature_password: PASSWORD, items: [{ medicine_id: metf, dosage: '500 mg', frequency: 'BID', quantity: 5000 }] });
    const item = r.body.prescription.items[0].prescription_item_id;
    const ph = await login('pharmacist');
    const big = await ph.post(`/api/pharmacy/prescriptions/${r.body.prescription.prescription_id}/dispense`).send({ items: [{ prescription_item_id: item, quantity: 5000 }] });
    expect(big.status).toBe(409);
    expect(big.body.details.available).toBeGreaterThan(0);
    // make an expired batch and try to pick it explicitly
    const inv: any = await PharmacyInventory.findOne({ where: { medicine_id: metf } });
    const old: any = await InventoryBatch.create({ inventory_id: inv.inventory_id, batch_code: 'OLD1', quantity: 10, expiry_date: day(-10) });
    const ex = await ph.post(`/api/pharmacy/prescriptions/${r.body.prescription.prescription_id}/dispense`).send({ items: [{ prescription_item_id: item, quantity: 5, batch_id: old.batch_id }] });
    expect(ex.status).toBe(409);
    expect(ex.body.error).toMatch(/expired/);
    expect((await ph.get('/api/pharmacy/inventory?filter=expired')).body.some((m: any) => m.medicine_id === metf)).toBe(true);
  });

  it('F-074: margin report with CSV', async () => {
    const ph = await login('pharmacist');
    const r = await ph.get('/api/pharmacy/reports/margins');
    expect(r.status).toBe(200);
    const w = r.body.rows.find((x: any) => x.name.startsWith('Warfarin'));
    expect(w.units_dispensed).toBe(30);
    expect(w.margin_percent).not.toBeNull();
    const csv = await ph.get('/api/pharmacy/reports/margins?format=csv');
    expect(csv.headers['content-type']).toMatch(/csv/);
  });
});
