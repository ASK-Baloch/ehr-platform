import { randomBytes } from 'node:crypto';
import { hashPassword } from '../utils/password';
import { addDays } from '../utils/time';
import { Role, Department, Medicine, PharmacyInventory, InventoryBatch, Prescription, PrescriptionItem,
  Dispense, AuditLog, SecurityAlert } from '../models';
import { Appointment, Invoice, InvoiceItem, MedicalRecord, Patient, Payment, User, Visit, Ward, sequelize } from '../models';
import { getSetting } from '../services/settings';
import { dayBoundsUtc, todayLocal } from '../utils/time';

// Companion to ohio-preview.ts. Never change existing bookings or balances.
async function populate() {
  if (process.env.NODE_ENV !== 'demo' || process.argv[2] !== '--ohio-demo') throw Error('Requires explicit Ohio demo mode');
  const zone = await getSetting<string>('facility.timezone');
  const day = todayLocal(zone);
  const [start] = dayBoundsUtc(day, zone);
  const elapsed = Date.now() - start.getTime();
  if (elapsed < 3600000) throw Error('Wait until at least 1 am facility time');
  const at = (minutes: number) => new Date(start.getTime() + Math.min(9 * 3600000, elapsed - 3600000) + minutes * 60000);
  await sequelize.transaction(async transaction => {
    const opts = { transaction };
    const doctors = await User.findAll({ where: { username: ['demo.doctor0', 'demo.doctor1'] }, ...opts });
    const patients = await Patient.findAll({ where: { mrn: Array.from({length: 7}, (_, i) => String(90710001 + i)) },
      order: [['mrn', 'ASC']], ...opts });
    if (doctors.length !== 2 || patients.length !== 7 || patients.some(p => !String(p.get('email')).endsWith('@example.org')))
      throw Error('Expected Ohio preview fixtures');
    const ward = await Ward.create({ name: 'Scioto Hall (Demo)', department_id: doctors[0].get('department_id'),
      ward_type: 'general', bed_count: 8 }, opts);
    const visits = [];
    for (const [i, patient] of patients.entries()) {
      const patient_id = patient.get('patient_id');
      const doctor_user_id = doctors[i % 2].get('user_id');
      const record = await MedicalRecord.findOne({ where: { patient_id }, rejectOnEmpty: true, ...opts });
      const inpatient = i >= 5;
      const time = at(Math.floor(i / 2) * 15);
      const booking = inpatient ? null : await Appointment.create({
        patient_id, doctor_user_id, appointment_at: time, duration_minutes: 15, reason: 'Demo follow-up',
        status: i === 4 ? 'no_show' : 'completed', is_walk_in: i < 2, checked_in_at: i === 4 ? null : time,
      }, opts);
      if (i === 4) continue;
      const visit = await Visit.create({ record_id: record.get('record_id'), doctor_user_id,
        appointment_id: booking?.get('appointment_id'), admitted_at: time, created_at: time,
        ...(inpatient ? { visit_type: 'IPD', status: 'open', ward_id: ward.get('ward_id'), bed_number: String(i - 4) }
          : { visit_type: 'OPD', status: 'completed', discharged_at: at(15 + Math.floor(i / 2) * 15) }) }, opts);
      if (inpatient) continue;
      visits.push(visit);
      const amount = [125, 150, 175, 135][i];
      const invoice = await Invoice.create({ patient_id, visit_id: visit.get('visit_id'), issued_at: at(32 + i),
        invoice_number: 'OH-DEMO-' + i, subtotal: amount, total: amount, status: i === 3 ? 'issued' : 'paid' }, opts);
      const invoice_id = invoice.get('invoice_id');
      await InvoiceItem.create({ invoice_id, item_type: 'consultation', description: 'Office visit (demo)',
        unit_price: amount, line_total: amount }, opts);
      if (i < 3) await Payment.create({ invoice_id, amount, payment_method: 'card',
        receipt_number: 'OH-DEMO-' + i, paid_at: at(40 + i), reference: 'Simulated payment' }, opts);
    }
    const role = await Role.findOne({ where: { code: 'pharmacist' }, rejectOnEmpty: true, ...opts });
    const pharmacy = await Department.create({ name: 'Pharmacy (Demo)' }, opts);
    const pharmacist = await User.create({ username: 'demo.pharmacy', email: 'demo.pharmacy@example.org',
      full_name: 'Lauren Ellis', password_hash: await hashPassword(randomBytes(32).toString('hex')),
      role_id: role.get('role_id'), department_id: pharmacy.get('department_id') }, opts);
    const medicines = await Medicine.findAll({ order: [['medicine_id', 'ASC']], limit: 2, ...opts });
    if (medicines.length !== 2) throw Error('Missing medicine catalog');
    for (const [i, medicine] of medicines.entries()) {
      const medicine_id = medicine.get('medicine_id');
      const quantity = 6 + i;
      const stock = await PharmacyInventory.create({ medicine_id, quantity_on_hand: quantity, reorder_level: 12 }, opts);
      const batch = await InventoryBatch.create({ inventory_id: stock.get('inventory_id'), quantity,
        expiry_date: addDays(day, 180), batch_code: 'OH-DEMO-' + i, received_at: start }, opts);
      const rx = await Prescription.create({ visit_id: visits[i].get('visit_id'), doctor_user_id: visits[i].get('doctor_user_id'),
        prescribed_at: at(12), signed_at: at(13), status: 'dispensed' }, opts);
      const item = await PrescriptionItem.create({ prescription_id: rx.get('prescription_id'), medicine_id,
        dosage: 'Simulation only', frequency: 'Demo', quantity: 1, dispensed_quantity: 1 }, opts);
      await Dispense.create({ prescription_item_id: item.get('prescription_item_id'), batch_id: batch.get('batch_id'),
        pharmacist_user_id: pharmacist.get('user_id'), quantity: 1, dispensed_at: at(48 + i), created_at: at(48 + i) }, opts);
    }
    await AuditLog.bulkCreate(['DEMO_LOGIN_DENIED', 'DEMO_EXPORT_DENIED'].map(action => ({
      action, entity_type: 'Simulation', success: false, details: { simulated: true },
    })), opts);
    await SecurityAlert.create({ rule: 'demo', severity: 'low', dedupe_key: 'ohio-preview-simulation',
      summary: '[DEMO] Simulated access denials for staff training', details: { simulated: true } }, opts);
  });
}

populate().catch(e => { console.error(e.message); process.exitCode = 1; }).finally(() => sequelize.close());
