/**
 * Full EHR schema, following spec section 3.4 (Relational Models).
 * Table and column names match the spec; extra columns needed by the
 * functional requirements are marked "// +" with the requirement they serve.
 */
import { DataTypes as T, Model, ModelStatic } from 'sequelize';
import { sequelize } from '../db';

type M = ModelStatic<Model<any, any>>;
const id = () => ({ type: T.BIGINT, autoIncrement: true, primaryKey: true });
const fk = (allowNull = false) => ({ type: T.BIGINT, allowNull });
const str = (len: number, allowNull = true) => ({ type: T.STRING(len), allowNull });
const money = () => ({ type: T.DECIMAL(10, 2), allowNull: false });
const def = (name: string, attrs: Record<string, any>, opts: Record<string, any> = {}): M =>
  sequelize.define(name, attrs, { tableName: name.replace(/[A-Z]/g, (c, i) => (i ? '_' : '') + c.toLowerCase()), createdAt: 'created_at', updatedAt: 'updated_at', ...opts });

/* ---------- 3.4.1 Access control ---------- */
export const Role = def('Role', {
  role_id: id(),
  name: { ...str(80, false), unique: true },
  code: { ...str(40, false), unique: true }, // + stable code used by RBAC checks
  description: { type: T.TEXT },
});
export const Permission = def('Permission', {
  permission_id: id(),
  code: { ...str(80, false), unique: true },
  description: { type: T.TEXT },
});
export const RolePermission = def('RolePermission', {
  role_id: { type: T.BIGINT, primaryKey: true },
  permission_id: { type: T.BIGINT, primaryKey: true },
}, { timestamps: false });
export const Department = def('Department', {
  department_id: id(),
  name: { ...str(100, false), unique: true },
  description: { type: T.TEXT }, // +
  status: { ...str(20, false), defaultValue: 'active' },
});
export const Ward = def('Ward', { // + 1.5.3 Department & Ward Management
  ward_id: id(),
  department_id: fk(),
  name: str(100, false),
  ward_type: str(40), // general, ICU, pediatric, maternity, emergency
  bed_count: { type: T.INTEGER, allowNull: false, defaultValue: 0 },
  status: { ...str(20, false), defaultValue: 'active' },
});
export const User = def('User', {
  user_id: id(),
  role_id: fk(),
  department_id: fk(true),
  username: { ...str(80, false), unique: true },
  email: { ...str(120, false), unique: true },
  password_hash: str(255, false),
  status: { ...str(20, false), defaultValue: 'active' }, // active | inactive | locked
  full_name: str(150, false), // +
  phone: str(20), // +
  npi: str(10), // + US National Provider Identifier for prescribers/claims
  license_number: str(60), // +
  specialty: str(100), // +
  failed_login_attempts: { type: T.INTEGER, allowNull: false, defaultValue: 0 }, // + F-008
  locked_until: { type: T.DATE }, // + F-008
  mfa_enabled: { type: T.BOOLEAN, allowNull: false, defaultValue: false }, // + F-006
  mfa_secret_enc: { type: T.TEXT }, // + F-006, encrypted at rest
  last_login_at: { type: T.DATE }, // +
  password_changed_at: { type: T.DATE }, // +
  signature_text: { type: T.TEXT }, // + F-040 e-signature block
  preferred_language: { ...str(10, false), defaultValue: 'en' }, // + N-015
});
export const Session = def('Session', {
  session_id: id(),
  user_id: fk(),
  token_hash: str(255, false),
  expires_at: { type: T.DATE, allowNull: false },
  remember_me: { type: T.BOOLEAN, allowNull: false, defaultValue: false },
  last_activity_at: { type: T.DATE, allowNull: false }, // + F-005 idle timeout
  ip_address: str(45), // +
  user_agent: str(255), // +
  revoked_at: { type: T.DATE }, // +
});
export const PasswordResetToken = def('PasswordResetToken', {
  token_id: id(),
  user_id: fk(),
  token_hash: str(255, false),
  expires_at: { type: T.DATE, allowNull: false },
  is_used: { type: T.BOOLEAN, allowNull: false, defaultValue: false },
});
export const AuditLog = def('AuditLog', {
  audit_log_id: id(),
  user_id: fk(true), // spec: NOT NULL; nullable so failed logins for unknown accounts are still logged (F-007)
  action: str(120, false),
  entity_type: str(80, false),
  entity_id: str(80), // +
  patient_id: fk(true), // + lets compliance reports list every access to one patient
  ip_address: str(45),
  user_agent: str(255), // +
  success: { type: T.BOOLEAN, allowNull: false, defaultValue: true },
  details: { type: T.JSONB }, // +
}, { updatedAt: false });
export const SystemSetting = def('SystemSetting', { // spec 2.4.1 System group
  key: { type: T.STRING(100), primaryKey: true },
  value: { type: T.JSONB, allowNull: false },
  description: { type: T.TEXT },
});

/* ---------- 3.4.2 Patient management ---------- */
export const Patient = def('Patient', {
  patient_id: id(),
  user_id: { ...fk(true), unique: true },
  mrn: { ...str(20, false), unique: true },
  full_name: str(150, false),
  date_of_birth: { type: T.DATEONLY, allowNull: false },
  gender: str(20, false),
  blood_group: str(10),
  phone: str(20), // + F-013
  email: str(120), // + F-013
  address_line1: str(150), address_line2: str(150), city: str(80), state: str(2), zip: str(10), // + F-013 (US address)
  ssn_enc: { type: T.TEXT }, // + optional SSN, encrypted at rest
  ssn_last4: str(4), // +
  photo_url: { type: T.TEXT }, // + F-016
  category: { ...str(20, false), defaultValue: 'OPD' }, // + F-023 OPD | IPD | Emergency
  preferred_language: str(10), // +
  status: { ...str(20, false), defaultValue: 'active' }, // +
  deceased_at: { type: T.DATE }, // +
}, { indexes: [{ fields: ['full_name'] }, { fields: ['phone'] }] });
export const EmergencyContact = def('EmergencyContact', {
  contact_id: id(), patient_id: fk(),
  name: str(120, false), relationship: str(50, false), phone: str(20, false),
  email: str(120), // +
});
export const PrivacyConsent = def('PrivacyConsent', {
  consent_id: id(), patient_id: fk(),
  consent_type: str(80, false),
  is_granted: { type: T.BOOLEAN, allowNull: false },
  recorded_at: { type: T.DATE, allowNull: false },
  recorded_by: fk(true), // +
  expires_at: { type: T.DATE }, // +
  notes: { type: T.TEXT }, // +
});
export const PatientInsurance = def('PatientInsurance', {
  patient_insurance_id: id(), patient_id: fk(),
  provider_name: str(120, false),
  policy_number: str(80, false),
  valid_until: { type: T.DATEONLY },
  payer_id: str(40), group_number: str(60), subscriber_name: str(150), subscriber_relationship: str(30), // + US claims
  is_primary: { type: T.BOOLEAN, allowNull: false, defaultValue: true }, // +
});
export const PatientAllergy = def('PatientAllergy', {
  patient_allergy_id: id(), patient_id: fk(),
  allergen: str(120, false), reaction: str(120), severity: str(20),
  is_critical: { type: T.BOOLEAN, allowNull: false, defaultValue: false },
  medicine_id: fk(true), // + links a drug allergy to the formulary for F-031
});
export const FamilyMedicalHistory = def('FamilyMedicalHistory', {
  family_history_id: id(), patient_id: fk(),
  relationship: str(50, false), condition_name: str(120, false), notes: { type: T.TEXT },
});
export const MedicalRecord = def('MedicalRecord', {
  record_id: id(),
  patient_id: { ...fk(), unique: true },
  summary: { type: T.TEXT },
});
export const Immunization = def('Immunization', { // + F-053
  immunization_id: id(), patient_id: fk(),
  vaccine_name: str(120, false), cvx_code: str(10), dose_number: { type: T.INTEGER },
  administered_at: { type: T.DATEONLY, allowNull: false }, administered_by: fk(true), lot_number: str(40), notes: { type: T.TEXT },
});
export const SurgicalHistory = def('SurgicalHistory', { // + F-054
  surgery_id: id(), patient_id: fk(),
  procedure_name: str(150, false), cpt_code: str(10), performed_on: { type: T.DATEONLY }, facility: str(150), notes: { type: T.TEXT },
});
export const ProblemListItem = def('ProblemListItem', { // + F-056
  problem_id: id(), patient_id: fk(),
  icd10_code: str(10, false), description: str(255, false),
  status: { ...str(20, false), defaultValue: 'active' }, onset_date: { type: T.DATEONLY }, resolved_date: { type: T.DATEONLY }, recorded_by: fk(true),
});
export const PatientMedication = def('PatientMedication', { // + F-055 active medication list
  patient_medication_id: id(), patient_id: fk(), medicine_id: fk(true),
  name: str(150, false), dosage: str(80), frequency: str(80),
  start_date: { type: T.DATEONLY }, end_date: { type: T.DATEONLY },
  status: { ...str(20, false), defaultValue: 'active' }, source_prescription_item_id: fk(true),
});

/* ---------- 3.4.3 Appointment & clinical ---------- */
export const DoctorAvailability = def('DoctorAvailability', {
  availability_id: id(), doctor_user_id: fk(),
  available_date: { type: T.DATEONLY, allowNull: false },
  start_time: { type: T.TIME, allowNull: false },
  end_time: { type: T.TIME, allowNull: false },
  slot_minutes: { type: T.INTEGER, allowNull: false, defaultValue: 15 }, // +
  status: { ...str(20, false), defaultValue: 'available' },
});
export const Appointment = def('Appointment', {
  appointment_id: id(), patient_id: fk(), doctor_user_id: fk(),
  appointment_at: { type: T.DATE, allowNull: false },
  duration_minutes: { type: T.INTEGER, allowNull: false, defaultValue: 15 }, // +
  status: str(20, false), // scheduled | checked_in | in_progress | completed | cancelled | no_show
  is_walk_in: { type: T.BOOLEAN, allowNull: false, defaultValue: false },
  triage_priority: { ...str(20, false), defaultValue: 'routine' }, // + F-045 queue triage: routine | urgent | emergency
  queue_number: { type: T.INTEGER },
  reason: { type: T.TEXT }, // +
  recurrence_group_id: str(40), // + F-049
  checked_in_at: { type: T.DATE }, // + F-045/F-050
  cancelled_reason: { type: T.TEXT }, // +
  reminder_sent_at: { type: T.DATE }, // + F-043
  created_by: fk(true), // +
});
export const Visit = def('Visit', {
  visit_id: id(), record_id: fk(),
  appointment_id: fk(true), // +
  doctor_user_id: fk(true), // +
  ward_id: fk(true), bed_number: str(20), // + IPD
  visit_type: str(20, false), // OPD | IPD | Emergency
  admitted_at: { type: T.DATE }, discharged_at: { type: T.DATE },
  chief_complaint: { type: T.TEXT }, // +
  status: str(20, false), // open | completed | discharged
});
export const VitalSign = def('VitalSign', {
  vital_id: id(), visit_id: fk(), recorded_by: fk(),
  blood_pressure: str(20),
  temperature_c: { type: T.DECIMAL(4, 1) },
  pulse_bpm: { type: T.INTEGER },
  spo2_percent: { type: T.INTEGER },
  respiratory_rate: { type: T.INTEGER }, // +
  weight_kg: { type: T.DECIMAL(5, 2) }, // + F-051
  height_cm: { type: T.DECIMAL(5, 1) }, // + F-037
  bmi: { type: T.DECIMAL(4, 1) }, // + F-037
  head_circumference_cm: { type: T.DECIMAL(4, 1) }, // + F-058
  abnormal_flags: { type: T.JSONB }, // + F-052
});
export const DocumentationTemplate = def('DocumentationTemplate', { // + F-060
  template_id: id(), name: str(120, false), specialty: str(100), created_by: fk(true),
  subjective: { type: T.TEXT }, objective: { type: T.TEXT }, assessment: { type: T.TEXT }, plan: { type: T.TEXT },
  is_shared: { type: T.BOOLEAN, allowNull: false, defaultValue: true },
});
export const ClinicalNote = def('ClinicalNote', {
  note_id: id(), visit_id: fk(), author_user_id: fk(),
  subjective: { type: T.TEXT }, objective: { type: T.TEXT }, assessment: { type: T.TEXT }, plan: { type: T.TEXT },
  note_type: { ...str(30, false), defaultValue: 'SOAP' }, // + SOAP | progress | nursing | addendum
  addendum_of: fk(true), // + corrections to finalized notes are addenda
  template_id: fk(true), // + F-060
  status: { ...str(20, false), defaultValue: 'draft' }, // + draft | final (finalized notes are locked)
  finalized_at: { type: T.DATE }, // +
  follow_up_at: { type: T.DATE }, // + F-036
  follow_up_reminded_at: { type: T.DATE }, // + 1.5.6 patient follow-up communication
});
export const Medicine = def('Medicine', {
  medicine_id: id(),
  generic_name: str(120, false), brand_name: str(120), strength: str(50), dosage_form: str(50),
  barcode: { ...str(60), unique: true },
  rxnorm_code: str(20), // +
  drug_class: str(60), // + used for allergy cross-checks and class interactions (F-031, F-064)
  pediatric_caution: { type: T.BOOLEAN, allowNull: false, defaultValue: false }, // + F-039
  geriatric_caution: { type: T.BOOLEAN, allowNull: false, defaultValue: false }, // + F-039 (Beers criteria)
  status: { ...str(20, false), defaultValue: 'active' }, // +
  default_dosage: str(80), default_frequency: str(80), max_daily_dose: str(80), // + F-030
  unit_cost: { type: T.DECIMAL(10, 2) }, unit_price: { type: T.DECIMAL(10, 2) }, // + F-074
  is_taxable: { type: T.BOOLEAN, allowNull: false, defaultValue: false }, // + F-066
  is_controlled: { type: T.BOOLEAN, allowNull: false, defaultValue: false }, // + DEA schedule flag
});
export const Prescription = def('Prescription', {
  prescription_id: id(), visit_id: fk(), doctor_user_id: fk(),
  prescribed_at: { type: T.DATE, allowNull: false, defaultValue: T.NOW },
  status: str(20, false), // draft | signed | dispensed | partially_dispensed | cancelled
  e_signature: { type: T.TEXT },
  signed_at: { type: T.DATE }, // +
  override_reason: { type: T.TEXT }, // + safety warning override
});
export const PrescriptionItem = def('PrescriptionItem', {
  prescription_item_id: id(), prescription_id: fk(), medicine_id: fk(),
  dosage: str(80, false), frequency: str(80, false), duration: str(50), instructions: { type: T.TEXT },
  quantity: { type: T.INTEGER }, // +
  dispensed_quantity: { type: T.INTEGER, allowNull: false, defaultValue: 0 }, // +
});
export const LabTest = def('LabTest', {
  lab_test_id: id(), test_name: str(120, false), unit: str(30), reference_range: str(120),
  loinc_code: str(20), // +
  ref_low: { type: T.DECIMAL(10, 3) }, ref_high: { type: T.DECIMAL(10, 3) }, // + numeric flags
  critical_low: { type: T.DECIMAL(10, 3) }, critical_high: { type: T.DECIMAL(10, 3) }, // +
  price: { type: T.DECIMAL(10, 2) }, // +
  category: str(40), // + lab | radiology
});
export const LabOrder = def('LabOrder', {
  lab_order_id: id(), visit_id: fk(), doctor_user_id: fk(), lab_test_id: fk(),
  ordered_at: { type: T.DATE, allowNull: false, defaultValue: T.NOW },
  status: str(20, false), // ordered | collected | in_progress | completed | cancelled
  priority: { ...str(20, false), defaultValue: 'routine' }, // + routine | urgent | stat
  instructions: { type: T.TEXT }, // +
  collected_at: { type: T.DATE }, // + specimen collection time
  cancel_reason: { type: T.TEXT }, // +
});
export const LabResult = def('LabResult', {
  lab_result_id: id(),
  lab_order_id: { ...fk(), unique: true },
  technician_user_id: fk(),
  result_value: str(120), result_text: { type: T.TEXT },
  is_critical: { type: T.BOOLEAN, allowNull: false, defaultValue: false },
  is_abnormal: { type: T.BOOLEAN, allowNull: false, defaultValue: false }, // +
  report_file_url: { type: T.TEXT }, // +
  completed_at: { type: T.DATE },
});
export const MedicalImage = def('MedicalImage', {
  image_id: id(), visit_id: fk(), uploaded_by: fk(),
  image_type: str(60, false), file_url: { type: T.TEXT, allowNull: false },
  description: { type: T.TEXT }, // +
});
export const Referral = def('Referral', {
  referral_id: id(), visit_id: fk(), referred_by: fk(),
  referred_to: str(120, false), reason: { type: T.TEXT, allowNull: false },
  referred_to_user_id: fk(true), specialty: str(100), // +
  follow_up_at: { type: T.DATE },
  status: { ...str(20, false), defaultValue: 'sent' }, // +
});
export const DischargeSummary = def('DischargeSummary', {
  discharge_summary_id: id(),
  visit_id: { ...fk(), unique: true },
  doctor_user_id: fk(),
  summary_text: { type: T.TEXT, allowNull: false },
  diagnosis: { type: T.TEXT }, discharge_medications: { type: T.TEXT }, follow_up_instructions: { type: T.TEXT }, // +
}, { updatedAt: false });
export const CarePlan = def('CarePlan', { // + Nurse "updates care plans" (1.6)
  care_plan_id: id(), visit_id: fk(), author_user_id: fk(),
  goal: { type: T.TEXT, allowNull: false }, interventions: { type: T.TEXT }, status: { ...str(20, false), defaultValue: 'active' },
});
export const MedicationAdministration = def('MedicationAdministration', { // + Nurse "administers medications" (1.6)
  administration_id: id(), visit_id: fk(), prescription_item_id: fk(true), administered_by: fk(),
  medicine_name: str(150, false), dose_given: str(80, false), route: str(40),
  administered_at: { type: T.DATE, allowNull: false }, notes: { type: T.TEXT },
});

/* ---------- 3.4.4 Pharmacy, billing, communication ---------- */
export const PharmacyInventory = def('PharmacyInventory', {
  inventory_id: id(),
  medicine_id: { ...fk(), unique: true },
  quantity_on_hand: { type: T.INTEGER, allowNull: false, defaultValue: 0 },
  reorder_level: { type: T.INTEGER, allowNull: false, defaultValue: 0 },
});
export const InventoryBatch = def('InventoryBatch', {
  batch_id: id(), inventory_id: fk(),
  batch_code: str(60, false), quantity: { type: T.INTEGER, allowNull: false },
  expiry_date: { type: T.DATEONLY, allowNull: false },
  unit_cost: { type: T.DECIMAL(10, 2) }, supplier: str(120), received_at: { type: T.DATE }, // +
});
export const DrugInteraction = def('DrugInteraction', {
  interaction_id: id(), medicine_a_id: fk(), medicine_b_id: fk(),
  severity: str(20, false), description: { type: T.TEXT },
});
export const Dispense = def('Dispense', { // + UC-16 record of each fulfillment
  dispense_id: id(), prescription_item_id: fk(), batch_id: fk(true), pharmacist_user_id: fk(),
  quantity: { type: T.INTEGER, allowNull: false }, dispensed_at: { type: T.DATE, allowNull: false },
});
export const Invoice = def('Invoice', {
  invoice_id: id(), patient_id: fk(), visit_id: fk(true),
  invoice_number: { ...str(60, false), unique: true },
  issued_at: { type: T.DATE, allowNull: false, defaultValue: T.NOW },
  status: str(20, false), // draft | issued | partially_paid | paid | void
  subtotal: { type: T.DECIMAL(10, 2) }, discount_total: { type: T.DECIMAL(10, 2) }, tax_total: { type: T.DECIMAL(10, 2) }, total: { type: T.DECIMAL(10, 2) }, // +
  due_date: { type: T.DATEONLY }, // + F-072
  created_by: fk(true), // +
  notes: { type: T.TEXT }, last_reminder_at: { type: T.DATE }, void_reason: { type: T.TEXT }, // +
});
export const InvoiceItem = def('InvoiceItem', {
  invoice_item_id: id(), invoice_id: fk(),
  item_type: str(60, false), description: { type: T.TEXT, allowNull: false },
  quantity: { type: T.INTEGER, allowNull: false, defaultValue: 1 },
  unit_price: money(),
  cpt_code: str(10), // + US procedure code for claims
  discount_percent: { type: T.DECIMAL(5, 2), allowNull: false, defaultValue: 0 }, // + F-066
  tax_percent: { type: T.DECIMAL(5, 2), allowNull: false, defaultValue: 0 }, // + F-066
  medicine_id: fk(true), // + F-074
  source_type: str(30), source_id: { type: T.BIGINT }, // + links a line to the visit/lab order/dispense it bills, so nothing is billed twice
  line_total: { type: T.DECIMAL(10, 2) }, tax_amount: { type: T.DECIMAL(10, 2) }, discount_amount: { type: T.DECIMAL(10, 2) }, // +
});
export const Payment = def('Payment', {
  payment_id: id(), invoice_id: fk(),
  amount: money(), payment_method: str(40, false), // cash | card | check | insurance | online
  paid_at: { type: T.DATE, allowNull: false, defaultValue: T.NOW },
  receipt_number: { ...str(60), unique: true }, // + F-068
  reference: str(120), received_by: fk(true), // +
  processor: str(30), processor_ref: str(120), // + card gateway (Stripe) reference
});
export const InsuranceClaim = def('InsuranceClaim', {
  claim_id: id(), invoice_id: fk(), patient_insurance_id: fk(),
  claim_amount: money(),
  status: str(20, false), // draft | submitted | approved | partially_approved | denied | paid
  approved_amount: { type: T.DECIMAL(10, 2) }, claim_number: str(60), submitted_at: { type: T.DATE }, decided_at: { type: T.DATE }, denial_reason: { type: T.TEXT }, // +
  diagnosis_codes: { type: T.JSONB }, // + ICD-10-CM codes on the claim
});
export const Refund = def('Refund', {
  refund_id: id(), payment_id: fk(), amount: money(), reason: { type: T.TEXT },
  refunded_at: { type: T.DATE, allowNull: false, defaultValue: T.NOW },
  processed_by: fk(true), // +
  processor_ref: str(120), // +
});
export const Expense = def('Expense', { // + 1.5.4 Expense tracking
  expense_id: id(), department_id: fk(true), category: str(60, false), description: { type: T.TEXT },
  amount: money(), incurred_on: { type: T.DATEONLY, allowNull: false }, recorded_by: fk(true),
});
export const Budget = def('Budget', { // + 1.5.4 Budget management
  budget_id: id(), department_id: fk(true), category: str(60, false), period_start: { type: T.DATEONLY, allowNull: false },
  period_end: { type: T.DATEONLY, allowNull: false }, amount: money(),
});
export const Notification = def('Notification', {
  notification_id: id(), user_id: fk(),
  type: str(40, false), message: { type: T.TEXT, allowNull: false },
  is_read: { type: T.BOOLEAN, allowNull: false, defaultValue: false },
  link: str(255), priority: { ...str(20, false), defaultValue: 'normal' }, // +
}, { updatedAt: false });
export const Message = def('Message', { // + 1.5.6 Inter-department messaging
  message_id: id(), sender_user_id: fk(), recipient_user_id: fk(true), department_id: fk(true),
  patient_id: fk(true), subject: str(200), body: { type: T.TEXT, allowNull: false }, read_at: { type: T.DATE },
  priority: { ...str(20, false), defaultValue: 'normal' }, // + normal | urgent
  thread_id: str(40), // + groups department fan-out copies and replies
}, { updatedAt: false });
export const OutboundMessage = def('OutboundMessage', { // + log of SMS/email sent (F-043, F-072)
  outbound_id: id(), channel: str(10, false), recipient: str(150, false), subject: str(200), body: { type: T.TEXT, allowNull: false },
  status: str(20, false), related_type: str(40), related_id: str(40), error: { type: T.TEXT },
  attempts: { type: T.INTEGER, allowNull: false, defaultValue: 1 }, // + UC-22 alt 1: retry failed deliveries
  last_attempt_at: { type: T.DATE }, // +
}, { updatedAt: false });

/* ---------- Phase 6 additions: compliance, security monitoring, reporting ---------- */
export const SecurityAlert = def('SecurityAlert', { // + F-085, UC-21
  alert_id: id(), rule: str(40, false), severity: str(10, false), // low | medium | high
  user_id: fk(true), ip_address: str(45), summary: { type: T.TEXT, allowNull: false }, details: { type: T.JSONB },
  dedupe_key: { ...str(160, false), unique: true },
  status: { ...str(20, false), defaultValue: 'open' }, // open | acknowledged | resolved | false_positive
  reviewed_by: fk(true), reviewed_at: { type: T.DATE }, review_notes: { type: T.TEXT },
}, { indexes: [{ fields: ['status'] }] });
export const BackupRecord = def('BackupRecord', { // + F-079, N-012
  backup_id: id(), file_name: str(200, false), kind: { ...str(20, false), defaultValue: 'scheduled' }, // scheduled | manual
  status: str(20, false), size_bytes: { type: T.BIGINT }, sha256: str(64), started_at: { type: T.DATE, allowNull: false }, finished_at: { type: T.DATE },
  error: { type: T.TEXT }, requested_by: fk(true), deleted_at: { type: T.DATE },
}, { updatedAt: false });
export const SavedReport = def('SavedReport', { // + 1.5.5 Custom report generation
  report_id: id(), name: str(120, false), dataset: str(40, false), params: { type: T.JSONB, allowNull: false },
  owner_user_id: fk(), is_shared: { type: T.BOOLEAN, allowNull: false, defaultValue: false },
});
export const JobRun = def('JobRun', { // + last run of each background job (retention, backups, scans), for compliance reports
  job: { type: T.STRING(60), primaryKey: true }, last_run_at: { type: T.DATE }, last_status: str(20), last_result: { type: T.JSONB },
});

/* ---------- Associations ---------- */
const belongs = (child: M, parent: M, foreignKey: string, as?: string) => {
  child.belongsTo(parent, { foreignKey, as });
};
Role.belongsToMany(Permission, { through: RolePermission, foreignKey: 'role_id', otherKey: 'permission_id' });
Permission.belongsToMany(Role, { through: RolePermission, foreignKey: 'permission_id', otherKey: 'role_id' });
belongs(User, Role, 'role_id'); Role.hasMany(User, { foreignKey: 'role_id' });
belongs(User, Department, 'department_id'); Department.hasMany(User, { foreignKey: 'department_id' });
belongs(Ward, Department, 'department_id'); Department.hasMany(Ward, { foreignKey: 'department_id' });
belongs(Session, User, 'user_id');
belongs(PasswordResetToken, User, 'user_id');
belongs(AuditLog, User, 'user_id');

belongs(Patient, User, 'user_id');
for (const m of [EmergencyContact, PrivacyConsent, PatientInsurance, PatientAllergy, FamilyMedicalHistory, Immunization, SurgicalHistory, ProblemListItem, PatientMedication]) {
  belongs(m, Patient, 'patient_id');
  Patient.hasMany(m, { foreignKey: 'patient_id' });
}
Patient.hasOne(MedicalRecord, { foreignKey: 'patient_id' }); belongs(MedicalRecord, Patient, 'patient_id');
belongs(PatientAllergy, Medicine, 'medicine_id');

belongs(DoctorAvailability, User, 'doctor_user_id', 'doctor');
belongs(Appointment, Patient, 'patient_id'); Patient.hasMany(Appointment, { foreignKey: 'patient_id' });
belongs(Appointment, User, 'doctor_user_id', 'doctor');
belongs(Visit, MedicalRecord, 'record_id'); MedicalRecord.hasMany(Visit, { foreignKey: 'record_id' });
belongs(Visit, User, 'doctor_user_id', 'doctor');
belongs(Visit, Appointment, 'appointment_id');
belongs(Visit, Ward, 'ward_id');
for (const m of [VitalSign, ClinicalNote, Prescription, LabOrder, MedicalImage, Referral, CarePlan, MedicationAdministration]) {
  belongs(m, Visit, 'visit_id');
  Visit.hasMany(m, { foreignKey: 'visit_id' });
}
Visit.hasOne(DischargeSummary, { foreignKey: 'visit_id' }); belongs(DischargeSummary, Visit, 'visit_id');
belongs(VitalSign, User, 'recorded_by', 'recorder');
belongs(MedicalImage, User, 'uploaded_by', 'uploader');
belongs(Referral, User, 'referred_by', 'referrer');
belongs(Referral, User, 'referred_to_user_id', 'referredToUser');
belongs(CarePlan, User, 'author_user_id', 'author');
belongs(MedicationAdministration, User, 'administered_by', 'nurse');
belongs(DischargeSummary, User, 'doctor_user_id', 'doctor');
belongs(ProblemListItem, User, 'recorded_by', 'recorder');
belongs(Immunization, User, 'administered_by', 'administrator');
belongs(PatientMedication, Medicine, 'medicine_id');
belongs(ClinicalNote, User, 'author_user_id', 'author');
belongs(Prescription, User, 'doctor_user_id', 'doctor');
Prescription.hasMany(PrescriptionItem, { foreignKey: 'prescription_id', as: 'items' }); belongs(PrescriptionItem, Prescription, 'prescription_id');
belongs(PrescriptionItem, Medicine, 'medicine_id');
belongs(LabOrder, LabTest, 'lab_test_id'); belongs(LabOrder, User, 'doctor_user_id', 'doctor');
LabOrder.hasOne(LabResult, { foreignKey: 'lab_order_id' }); belongs(LabResult, LabOrder, 'lab_order_id');
belongs(LabResult, User, 'technician_user_id', 'technician');

Medicine.hasOne(PharmacyInventory, { foreignKey: 'medicine_id' }); belongs(PharmacyInventory, Medicine, 'medicine_id');
PharmacyInventory.hasMany(InventoryBatch, { foreignKey: 'inventory_id', as: 'batches' }); belongs(InventoryBatch, PharmacyInventory, 'inventory_id');
belongs(DrugInteraction, Medicine, 'medicine_a_id', 'medicineA'); belongs(DrugInteraction, Medicine, 'medicine_b_id', 'medicineB');
belongs(Dispense, PrescriptionItem, 'prescription_item_id'); belongs(Dispense, InventoryBatch, 'batch_id');
PrescriptionItem.hasMany(Dispense, { foreignKey: 'prescription_item_id', as: 'dispenses' }); belongs(Dispense, User, 'pharmacist_user_id', 'pharmacist');

belongs(Invoice, Patient, 'patient_id'); Patient.hasMany(Invoice, { foreignKey: 'patient_id' });
belongs(Invoice, Visit, 'visit_id');
Invoice.hasMany(InvoiceItem, { foreignKey: 'invoice_id', as: 'items' }); belongs(InvoiceItem, Invoice, 'invoice_id');
Invoice.hasMany(Payment, { foreignKey: 'invoice_id' }); belongs(Payment, Invoice, 'invoice_id');
Invoice.hasMany(InsuranceClaim, { foreignKey: 'invoice_id' }); belongs(InsuranceClaim, Invoice, 'invoice_id');
belongs(InsuranceClaim, PatientInsurance, 'patient_insurance_id');
belongs(Invoice, User, 'created_by', 'creator'); belongs(Payment, User, 'received_by', 'receiver'); belongs(Refund, User, 'processed_by', 'processor');
belongs(InvoiceItem, Medicine, 'medicine_id'); belongs(Expense, User, 'recorded_by', 'recorder');
Payment.hasMany(Refund, { foreignKey: 'payment_id' }); belongs(Refund, Payment, 'payment_id');
belongs(Expense, Department, 'department_id'); belongs(Budget, Department, 'department_id');
belongs(Notification, User, 'user_id');
belongs(SecurityAlert, User, 'user_id'); belongs(SecurityAlert, User, 'reviewed_by', 'reviewer');
belongs(BackupRecord, User, 'requested_by', 'requester');
belongs(SavedReport, User, 'owner_user_id', 'owner');
belongs(PrivacyConsent, User, 'recorded_by', 'recorder');
belongs(Message, User, 'sender_user_id', 'sender'); belongs(Message, User, 'recipient_user_id', 'recipient');
belongs(Message, Department, 'department_id'); belongs(Message, Patient, 'patient_id');

export { sequelize };
