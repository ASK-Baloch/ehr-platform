/**
 * US demo dataset: "Cedar Valley Medical Center", a multi-specialty hospital in Columbus, OH.
 *
 * Fills every module with connected records — staff and departments, ~90 patients with insurance, allergies,
 * problems and vitals, today's schedule and live triage queue, wards with admitted patients, lab work list,
 * pharmacy stock, prescriptions and dispensing, invoices / claims / payments in USD, expenses and budgets,
 * messages, notifications, security alerts and audit logs, plus ~6 weeks of history so the reports have trends.
 * Every appointment, visit, lab order, prescription and invoice points at the same patient and doctor.
 *
 * Contact details are fictional by construction: phone numbers use the reserved 555-01xx range and e-mail
 * addresses use the reserved example.com / example.org domains, so reminder jobs can never reach a real person.
 *
 * Dev / demo only. Refuses to run in production, and refuses to run twice (checks for the first demo MRN).
 * Restore the pre-seed backup to start over.   Run:  npm run db:seed:us
 */
import crypto from 'crypto';
import { QueryTypes } from 'sequelize';
import { isProd } from '../config';
import {
  sequelize, Appointment, AuditLog, Budget, CarePlan, ClinicalNote, Department, DischargeSummary, Dispense, DoctorAvailability, EmergencyContact,
  Expense, FamilyMedicalHistory, Immunization, InsuranceClaim, InventoryBatch, Invoice, InvoiceItem, LabOrder, LabResult, LabTest, MedicalRecord,
  Medicine, MedicationAdministration, Message, Notification, Patient, PatientAllergy, PatientInsurance, PatientMedication, Payment, PharmacyInventory,
  Prescription, PrescriptionItem, PrivacyConsent, ProblemListItem, Referral, Role, SecurityAlert, SurgicalHistory, User, VitalSign, Visit, Ward,
} from '../models';
import { calcBmi, evaluateVitals } from '../services/clinical-safety';
import { getSetting, setSetting } from '../services/settings';
import { hashPassword } from '../utils/password';
import { addDays, localToUtc, todayLocal, utcToLocal } from '../utils/time';
import { migrateOnStart } from './bootstrap';

/* ---------------- deterministic randomness + small helpers ---------------- */
let seedState = 20261208;
const rnd = () => { seedState = (seedState + 0x6d2b79f5) | 0; let t = Math.imul(seedState ^ (seedState >>> 15), 1 | seedState); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const int = (a: number, b: number) => a + Math.floor(rnd() * (b - a + 1));
const pick = <T,>(a: readonly T[]): T => a[Math.floor(rnd() * a.length)];
const chance = (p: number) => rnd() < p;
const r2 = (n: number) => Math.round(n * 100) / 100;
const pad = (n: number, w = 2) => String(n).padStart(w, '0');
const shuffle = <T,>(a: T[]) => { const b = [...a]; for (let i = b.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [b[i], b[j]] = [b[j], b[i]]; } return b; };
const num = (v: any) => Number(v ?? 0);

let TZ = 'America/New_York'; let TODAY = ''; const NOW = new Date(); let BASE = new Date();
const day = (offset: number) => addDays(TODAY, offset);
const at = (date: string, hhmm: string) => localToUtc(date, hhmm, TZ);
const plus = (d: Date, minutes: number) => new Date(d.getTime() + minutes * 60_000);
const rel = (minutes: number) => plus(BASE, minutes); // minutes relative to "now" (clamped into today's clinic hours)
const isWeekday = (date: string) => { const w = new Date(date + 'T12:00:00Z').getUTCDay(); return w > 0 && w < 6; };
const ageOn = (dob: string, date = TODAY) => { const [y, m, d] = dob.split('-').map(Number); const [ty, tm, td] = date.split('-').map(Number); return ty - y - (tm < m || (tm === m && td < d) ? 1 : 0); };
const localDate = (d: Date) => utcToLocal(d, TZ).date;

/** Create with explicit timestamps (reports bucket on created_at), so history lands on the right day. */
async function mk(M: any, values: any, when?: Date): Promise<any> {
  if (!when) return M.create(values);
  const attrs = M.getAttributes();
  return M.create({ ...values, ...(attrs.created_at ? { created_at: when } : {}), ...(attrs.updated_at ? { updated_at: when } : {}) }, { silent: true });
}

function npi(base9: string) { // Luhn check digit over the 80840 prefix, as CMS issues them
  const digits = ('80840' + base9).split('').map(Number); let sum = 0;
  for (let i = digits.length - 1, dbl = true; i >= 0; i--, dbl = !dbl) { let d = digits[i]; if (dbl) { d *= 2; if (d > 9) d -= 9; } sum += d; }
  return base9 + ((10 - (sum % 10)) % 10);
}

/* ---------------- reference: places, names, payers ---------------- */
const CITIES: [string, string][] = [['Columbus', '43215'], ['Columbus', '43206'], ['Columbus', '43214'], ['Columbus', '43229'], ['Dublin', '43017'], ['Westerville', '43081'], ['Hilliard', '43026'],
  ['Grove City', '43123'], ['Gahanna', '43230'], ['Upper Arlington', '43221'], ['Reynoldsburg', '43068'], ['Worthington', '43085'], ['Delaware', '43015'], ['Pickerington', '43147']];
const STREETS = ['Maple Ave', 'Oak Street', 'N High Street', 'Riverside Dr', 'E Broad Street', 'Cleveland Ave', 'Sawmill Rd', 'Livingston Ave', 'Kenny Rd', 'Morse Rd', 'Hamilton Rd', 'Bethel Rd',
  'Elm Street', 'Lakeview Dr', 'Summit St', 'Park Place', 'Schrock Rd', 'Karl Rd', 'Tremont Rd', 'Indianola Ave'];
const AREA = ['614', '380', '740', '937'];
const usedPhones = new Set<string>();
function phone() { for (let i = 0; i < 2000; i++) { const p = `+1 (${pick(AREA)}) 555-01${pad(int(0, 99))}`; if (!usedPhones.has(p)) { usedPhones.add(p); return p; } } return `+1 (614) 555-01${pad(int(0, 99))}`; }
const emailFor = (name: string) => `${name.toLowerCase().replace(/[^a-z ]/g, '').trim().replace(/\s+/g, '.')}${int(1, 98)}@${pick(['example.com', 'example.org', 'example.net'])}`;

const M_FIRST = ['John', 'Michael', 'David', 'Richard', 'Joseph', 'Thomas', 'Charles', 'Matthew', 'Mark', 'Donald', 'Paul', 'Andrew', 'Joshua', 'Kenneth', 'Brian', 'George', 'Timothy', 'Ronald', 'Edward',
  'Jason', 'Jeffrey', 'Ryan', 'Jacob', 'Gary', 'Nicholas', 'Eric', 'Jonathan', 'Larry', 'Justin', 'Brandon', 'Benjamin', 'Samuel', 'Gregory', 'Frank', 'Raymond', 'Patrick', 'Dennis', 'Jerry', 'Tyler',
  'Aaron', 'Jose', 'Henry', 'Douglas', 'Peter', 'Walter', 'Carlos', 'Luis', 'Terrence', 'Darnell', 'Hiroshi', 'Wei', 'Raj', 'Omar', 'Malik'];
const F_FIRST = ['Mary', 'Patricia', 'Elizabeth', 'Susan', 'Jessica', 'Karen', 'Nancy', 'Lisa', 'Betty', 'Margaret', 'Sandra', 'Ashley', 'Kimberly', 'Donna', 'Michelle', 'Carol', 'Amanda', 'Dorothy',
  'Melissa', 'Deborah', 'Stephanie', 'Rebecca', 'Laura', 'Sharon', 'Cynthia', 'Kathleen', 'Amy', 'Shirley', 'Angela', 'Helen', 'Anna', 'Brenda', 'Pamela', 'Nicole', 'Samantha', 'Katherine',
  'Christine', 'Debra', 'Carolyn', 'Janet', 'Rosa', 'Keisha', 'Latoya', 'Mei', 'Aisha', 'Fatima', 'Lucia', 'Ingrid'];
const KID_M = ['Liam', 'Noah', 'Oliver', 'Elijah', 'Lucas', 'Mason', 'Logan', 'Aiden', 'Caleb', 'Jayden', 'Mateo', 'Isaiah', 'Ezra', 'Leo'];
const KID_F = ['Emma', 'Olivia', 'Isabella', 'Mia', 'Harper', 'Amelia', 'Evelyn', 'Abigail', 'Chloe', 'Zoe', 'Aaliyah', 'Lily', 'Nora', 'Hazel'];
const LAST = ['Smith', 'Johnson', 'Williams', 'Jones', 'Miller', 'Rodriguez', 'Taylor', 'Thomas', 'Hernandez', 'Jackson', 'Martin', 'White', 'Lopez', 'Harris', 'Sanchez', 'Ramirez', 'Young',
  'Allen', 'King', 'Torres', 'Hill', 'Flores', 'Green', 'Adams', 'Nelson', 'Baker', 'Hall', 'Rivera', 'Campbell', 'Roberts', 'Phillips', 'Turner', 'Parker', 'Collins', 'Edwards', 'Stewart', 'Morris',
  'Murphy', 'Cook', 'Rogers', 'Morgan', 'Peterson', 'Reed', 'Bailey', 'Bell', 'Kelly', 'Howard', 'Ward', 'Cox', 'Richardson', 'Wood', 'Watson', 'Bennett', 'Gray', 'James', 'Price', 'Sanders', 'Patel',
  'Myers', 'Long', 'Ross', 'Foster', 'Powell', 'Perry', 'Russell', 'Sullivan', 'Fisher', 'Henderson', 'Coleman', 'Simmons', 'Patterson', 'Jordan', 'Reynolds', 'Hamilton', 'Graham', 'Wallace',
  'Kowalski', "O'Brien", 'Schmidt', 'Novak', 'Yamamoto', 'Haddad', 'Mendoza', 'Ortiz', 'Castillo', 'Vasquez', 'Washington', 'Freeman', 'Hayes', 'Bryant', 'Gibson'];

type PayerKey = 'medicare' | 'humana' | 'bcbs' | 'aetna' | 'uhc' | 'cigna' | 'medicaid';
const PAYERS: Record<PayerKey, { name: string; payer_id: string; policy: () => string; group?: () => string; copay: number; specialistCopay: number; approve: [number, number] }> = {
  medicare: { name: 'Medicare Part A & B', payer_id: '15202', copay: 0, specialistCopay: 0, approve: [0.78, 0.8],
    policy: () => `${int(1, 9)}${pick('ACDEFGHJKMNPQRTUVWXY'.split(''))}${pick('ACDEFGHJKMNPQRTUVWXY0123456789'.split(''))}${int(0, 9)}-${pick('ACDEFGHJKMNPQRTUVWXY'.split(''))}${pick('ACDEFGHJKMNPQRTUVWXY0123456789'.split(''))}${int(0, 9)}-${pick('ACDEFGHJKMNPQRTUVWXY'.split(''))}${pick('ACDEFGHJKMNPQRTUVWXY'.split(''))}${int(10, 99)}` },
  humana: { name: 'Humana Medicare Advantage', payer_id: '61101', copay: 10, specialistCopay: 35, approve: [0.8, 0.9], policy: () => `H${int(10000000, 99999999)}`, group: () => `HMA-${int(1000, 9999)}` },
  bcbs: { name: 'BlueCross BlueShield', payer_id: '00834', copay: 30, specialistCopay: 50, approve: [0.75, 0.88], policy: () => `XOF${int(100000000, 999999999)}`, group: () => `${int(100000, 999999)}` },
  aetna: { name: 'Aetna', payer_id: '60054', copay: 25, specialistCopay: 45, approve: [0.75, 0.86], policy: () => `W${int(100000000, 999999999)}`, group: () => `${int(10000000, 99999999)}` },
  uhc: { name: 'UnitedHealthcare', payer_id: '87726', copay: 30, specialistCopay: 60, approve: [0.72, 0.85], policy: () => `${int(800000000, 999999999)}`, group: () => `${int(700000, 799999)}` },
  cigna: { name: 'Cigna', payer_id: '62308', copay: 35, specialistCopay: 55, approve: [0.74, 0.86], policy: () => `U${int(10000000, 99999999)}01`, group: () => `${int(3000000, 3999999)}` },
  medicaid: { name: 'Ohio Medicaid (CareSource)', payer_id: '31114', copay: 0, specialistCopay: 0, approve: [0.55, 0.65], policy: () => `${int(100000000000, 999999999999)}` },
};
const payerFor = (age: number): PayerKey | null => age >= 65 ? (chance(0.7) ? 'medicare' : 'humana') : age < 18 ? pick(['medicaid', 'bcbs', 'aetna', 'medicaid'] as PayerKey[]) : chance(0.08) ? null : pick(['bcbs', 'aetna', 'uhc', 'cigna', 'bcbs', 'medicaid'] as PayerKey[]);

/* ---------------- staff ---------------- */
// [username before this script ran (or null), username, full name, role, department, title / specialty]
const STAFF: [string | null, string, string, string, string, string][] = [
  ['superadmin', 'superadmin', 'Talha', 'super_admin', 'Administration', 'System Administrator'],
  ['admin', 'admin', 'Linda Harper', 'hospital_admin', 'Administration', 'Hospital Administrator'],
  [null, 'dr.jenkins', 'Dr. Sarah Jenkins, MD', 'doctor', 'Emergency Medicine', 'Emergency Medicine · Chief Medical Officer'],
  [null, 'dr.vance', 'Dr. Marcus Vance, MD', 'doctor', 'Cardiology', 'Cardiology'],
  ['dr.smith', 'dr.chen', 'Dr. Emily Chen, MD', 'doctor', 'Internal Medicine', 'Internal Medicine'],
  ['dr.lee', 'dr.martinez', 'Dr. Olivia Martinez, MD', 'doctor', 'Pediatrics', 'Pediatrics'],
  [null, 'dr.okafor', 'Dr. Daniel Okafor, MD', 'doctor', 'Orthopedics', 'Orthopedic Surgery'],
  [null, 'dr.whitaker', 'Dr. Rebecca Whitaker, MD', 'doctor', 'General Surgery', 'General Surgery'],
  [null, 'dr.nair', 'Dr. Priya Nair, MD', 'doctor', 'Neurology', 'Neurology'],
  ['nurse.kim', 'nurse.miller', 'David Miller, RN, NP', 'nurse', 'Emergency Medicine', 'Nurse Practitioner'],
  [null, 'nurse.cooper', 'Ashley Cooper, RN', 'nurse', 'Internal Medicine', 'ICU Charge Nurse'],
  ['pharmacist', 'pharm.green', 'Rachel Green, PharmD', 'pharmacist', 'Outpatient Pharmacy', 'Lead Pharmacist'],
  ['labtech', 'lab.brooks', 'Kevin Brooks, MLS(ASCP)', 'lab_technician', 'Pathology & Lab', 'Medical Laboratory Scientist'],
  [null, 'rad.hughes', 'Brian Hughes, RT(R)', 'lab_technician', 'Radiology', 'Radiologic Technologist'],
  ['frontdesk', 'billing.taylor', 'Jessica Taylor, CPC', 'receptionist', 'Administration', 'Billing Specialist'],
  [null, 'frontdesk.lopez', 'Maria Lopez', 'receptionist', 'Administration', 'Patient Access Representative'],
];
// [current name(s) this department may have, name, description]
const DEPARTMENTS: [string[], string, string][] = [
  [['Administration'], 'Administration', 'Executive office, health information management, revenue cycle and compliance'],
  [['Emergency'], 'Emergency Medicine', '24/7 adult and pediatric emergency department, 28 treatment bays'],
  [['Nursing'], 'Cardiology', 'Cardiac clinic, echocardiography, stress testing and cath lab consults'],
  [['Internal Medicine'], 'Internal Medicine', 'Primary care, hospitalist service and the medical ICU'],
  [['Pediatrics'], 'Pediatrics', 'Well-child care, pediatric clinic and inpatient pediatric ward'],
  [['Front Desk'], 'Orthopedics', 'Sports medicine, fracture care and joint replacement'],
  [['Radiology'], 'Radiology', 'X-ray, CT, MRI and ultrasound'],
  [['Laboratory'], 'Pathology & Lab', 'CLIA-certified core laboratory: chemistry, hematology, microbiology'],
  [['Pharmacy'], 'Outpatient Pharmacy', 'Retail and discharge prescriptions, inpatient medication supply'],
  [['Surgery'], 'General Surgery', 'Laparoscopic and open general surgery, surgical recovery unit'],
  [['Billing'], 'Neurology', 'Headache, epilepsy, stroke follow-up and neurodiagnostics'],
];

/* ---------------- clinical vocab ---------------- */
type Dx = [string, string];
const DX: Record<string, Dx[]> = {
  chen: [['I10', 'Essential (primary) hypertension'], ['E11.9', 'Type 2 diabetes mellitus without complications'], ['E78.5', 'Hyperlipidemia, unspecified'], ['J06.9', 'Acute upper respiratory infection, unspecified'],
    ['E03.9', 'Hypothyroidism, unspecified'], ['K21.9', 'Gastro-esophageal reflux disease without esophagitis'], ['M54.50', 'Low back pain, unspecified'], ['Z00.00', 'Encounter for general adult medical examination']],
  martinez: [['Z00.129', 'Encounter for routine child health examination'], ['J06.9', 'Acute upper respiratory infection, unspecified'], ['H66.90', 'Otitis media, unspecified'], ['J45.909', 'Unspecified asthma, uncomplicated'],
    ['R50.9', 'Fever, unspecified'], ['L20.9', 'Atopic dermatitis, unspecified'], ['J02.9', 'Acute pharyngitis, unspecified']],
  jenkins: [['R07.9', 'Chest pain, unspecified'], ['S93.401A', 'Sprain of unspecified ligament of right ankle, initial encounter'], ['N39.0', 'Urinary tract infection, site not specified'],
    ['S61.411A', 'Laceration without foreign body of right hand, initial encounter'], ['R10.9', 'Unspecified abdominal pain'], ['J02.9', 'Acute pharyngitis, unspecified'], ['R51.9', 'Headache, unspecified']],
  vance: [['I10', 'Essential (primary) hypertension'], ['I48.91', 'Unspecified atrial fibrillation'], ['I25.10', 'Atherosclerotic heart disease of native coronary artery without angina pectoris'],
    ['R00.2', 'Palpitations'], ['I50.9', 'Heart failure, unspecified'], ['E78.5', 'Hyperlipidemia, unspecified']],
  okafor: [['M17.11', 'Unilateral primary osteoarthritis, right knee'], ['M54.50', 'Low back pain, unspecified'], ['M75.101', 'Rotator cuff tear or rupture of right shoulder, not specified as traumatic'],
    ['M25.561', 'Pain in right knee'], ['S93.401A', 'Sprain of unspecified ligament of right ankle, initial encounter']],
  whitaker: [['K40.90', 'Unilateral inguinal hernia, without obstruction or gangrene'], ['K80.20', 'Calculus of gallbladder without cholecystitis without obstruction'], ['Z09', 'Follow-up examination after completed treatment'], ['L72.3', 'Sebaceous cyst']],
  nair: [['G43.909', 'Migraine, unspecified, not intractable, without status migrainosus'], ['G40.909', 'Epilepsy, unspecified, not intractable, without status epilepticus'], ['G47.00', 'Insomnia, unspecified'],
    ['R51.9', 'Headache, unspecified'], ['G62.9', 'Polyneuropathy, unspecified']],
};
const CHRONIC = new Set(['I10', 'E11.9', 'E78.5', 'E03.9', 'K21.9', 'J45.909', 'I48.91', 'I25.10', 'I50.9', 'M17.11', 'G43.909', 'G40.909', 'G62.9']);
const MEDS: Record<string, [string, string, string, string, number][]> = { // generic, dose, frequency, duration, quantity
  chen: [['Lisinopril', '10 mg', 'once daily', '90 days', 90], ['Metformin', '500 mg', 'twice daily with meals', '90 days', 180], ['Atorvastatin', '20 mg', 'once daily at bedtime', '90 days', 90],
    ['Omeprazole', '20 mg', 'once daily before breakfast', '30 days', 30], ['Levothyroxine', '50 mcg', 'once daily on an empty stomach', '90 days', 90], ['Amlodipine', '5 mg', 'once daily', '90 days', 90]],
  martinez: [['Amoxicillin', '45 mg/kg/day divided', 'every 12 hours', '10 days', 20], ['Cetirizine', '5 mg', 'once daily', '30 days', 30], ['Albuterol', '2 puffs', 'every 4-6 hours as needed', '30 days', 1],
    ['Acetaminophen', '15 mg/kg', 'every 6 hours as needed for fever', '5 days', 20], ['Montelukast', '5 mg', 'once daily at bedtime', '30 days', 30]],
  jenkins: [['Ibuprofen', '400 mg', 'every 8 hours with food', '7 days', 21], ['Cephalexin', '500 mg', 'every 6 hours', '7 days', 28], ['Ondansetron', '4 mg', 'every 8 hours as needed for nausea', '3 days', 9],
    ['Acetaminophen', '1000 mg', 'every 6 hours as needed', '5 days', 20], ['Azithromycin', '500 mg day 1, then 250 mg', 'once daily', '5 days', 6]],
  vance: [['Metoprolol succinate', '50 mg', 'once daily', '90 days', 90], ['Atorvastatin', '20 mg', 'once daily at bedtime', '90 days', 90], ['Apixaban', '5 mg', 'twice daily', '30 days', 60],
    ['Amlodipine', '5 mg', 'once daily', '90 days', 90], ['Furosemide', '40 mg', 'once daily in the morning', '30 days', 30]],
  okafor: [['Naproxen', '500 mg', 'twice daily with food', '14 days', 28], ['Ibuprofen', '400 mg', 'every 8 hours with food', '10 days', 30], ['Acetaminophen', '1000 mg', 'every 8 hours as needed', '10 days', 30], ['Gabapentin', '300 mg', 'at bedtime', '30 days', 30]],
  whitaker: [['Cephalexin', '500 mg', 'every 6 hours', '5 days', 20], ['Acetaminophen', '1000 mg', 'every 6 hours as needed', '5 days', 20], ['Ibuprofen', '400 mg', 'every 8 hours with food', '5 days', 15]],
  nair: [['Sumatriptan', '50 mg', 'at migraine onset, may repeat once after 2 hours', '30 days', 9], ['Gabapentin', '300 mg', 'three times daily', '30 days', 90], ['Sertraline', '50 mg', 'once daily', '30 days', 30], ['Escitalopram', '10 mg', 'once daily', '30 days', 30]],
};
const LABS: Record<string, string[]> = {
  chen: ['Hemoglobin A1c', 'Lipid panel', 'Comprehensive metabolic panel', 'TSH', 'CBC panel'], martinez: ['CBC panel', 'Urinalysis'],
  jenkins: ['CBC panel', 'Basic metabolic panel', 'Troponin I', 'Urinalysis', 'hCG, urine (pregnancy test)'], vance: ['Lipid panel', 'Troponin I', 'Basic metabolic panel', 'INR (prothrombin time)'],
  okafor: ['CBC panel', 'Vitamin D, 25-hydroxy'], whitaker: ['CBC panel', 'Comprehensive metabolic panel'], nair: ['CBC panel', 'Comprehensive metabolic panel', 'Vitamin D, 25-hydroxy', 'TSH'],
};
const EM_NEW: Record<string, [string, string, number]> = { low: ['99203', 'Office visit, new patient, low complexity', 165], mod: ['99204', 'Office visit, new patient, moderate complexity', 250] };
const EM_EST: Record<string, [string, string, number]> = { low: ['99213', 'Office visit, established patient, low complexity', 130], mod: ['99214', 'Office visit, established patient, moderate complexity', 190] };
const SPECIALISTS = new Set(['vance', 'okafor', 'whitaker', 'nair']);

/* ---------------- state shared across sections ---------------- */
const U: Record<string, any> = {};           // staff by username
const DOC: Record<string, any> = {};         // doctors by short key (chen, vance, …)
const MED: Record<string, any> = {};         // medicines by generic name
const BATCH: Record<number, any> = {};       // first usable batch per medicine_id
const TEST: Record<string, any> = {};        // lab tests by name
const P: Record<string, any> = {};           // featured patients by key
const firstVisitSeen = new Set<number>();
let mrnSeq = 1042; let tmpInv = 0; let tmpRcpt = 0;
const usedNames = new Set<string>();

/* ---------------- patients ---------------- */
interface PSpec {
  name: string; dob: string; g: 'male' | 'female'; blood?: string; ins?: PayerKey | null; ht: number; wt: number; cat?: string; home?: string; lang?: string;
  allergies?: [string, string, string, boolean, string?][]; problems?: [string, string, string, string?][]; family?: [string, string][];
  meds?: [string, string, string][]; surg?: [string, string, string, string][]; imm?: [string, string, string][]; ec?: [string, string]; summary?: string; createdDaysAgo?: number;
}
const ALLERGY_CLASS: Record<string, string> = { Penicillin: 'penicillin', 'Sulfa drugs': 'sulfonamide', Lisinopril: 'ace_inhibitor', Codeine: 'opioid', Aspirin: 'antiplatelet' };

async function addPatient(s: PSpec) {
  usedNames.add(s.name);
  const created = at(day(-(s.createdDaysAgo ?? int(60, 900))), `${pad(int(8, 16))}:${pad(int(0, 59))}`);
  const [city, zip] = pick(CITIES);
  const age = ageOn(s.dob);
  const last = s.name.split(' ').slice(-1)[0];
  const p: any = await mk(Patient, {
    mrn: `2026${pad(mrnSeq++, 4)}`, full_name: s.name, date_of_birth: s.dob, gender: s.g, blood_group: s.blood ?? pick(['O+', 'O+', 'A+', 'A+', 'B+', 'O-', 'A-', 'AB+']),
    phone: phone(), email: age < 13 ? null : emailFor(s.name), address_line1: `${int(100, 9899)} ${pick(STREETS)}`, address_line2: chance(0.18) ? `Apt ${int(1, 40)}${pick(['A', 'B', 'C'])}` : null,
    city, state: 'OH', zip, category: s.cat ?? 'OPD', preferred_language: s.lang ?? 'en', status: 'active',
  }, created);
  const rec: any = await mk(MedicalRecord, { patient_id: p.patient_id, summary: s.summary ?? null }, created);
  const [ecName, ecRel] = s.ec ?? (age < 18 ? [`${pick(age < 18 ? [...F_FIRST.slice(0, 20), ...M_FIRST.slice(0, 10)] : F_FIRST)} ${last}`, 'Parent'] : [`${pick(s.g === 'male' ? F_FIRST : M_FIRST)} ${last}`, pick(['Spouse', 'Spouse', 'Sibling', 'Son', 'Daughter'])]);
  await mk(EmergencyContact, { patient_id: p.patient_id, name: ecName, relationship: ecRel, phone: phone(), email: emailFor(ecName) }, created);
  let ins: any = null;
  const key = s.ins === undefined ? payerFor(age) : s.ins;
  if (key) {
    const py = PAYERS[key];
    ins = await mk(PatientInsurance, { patient_id: p.patient_id, provider_name: py.name, policy_number: py.policy(), payer_id: py.payer_id, group_number: py.group?.() ?? null,
      subscriber_name: age < 18 ? ecName : s.name, subscriber_relationship: age < 18 ? 'child' : 'self', valid_until: `${2027 + int(0, 1)}-12-31`, is_primary: true }, created);
  }
  const allergyClasses = new Set<string>();
  for (const [allergen, reaction, severity, critical, medName] of s.allergies ?? []) {
    if (ALLERGY_CLASS[allergen]) allergyClasses.add(ALLERGY_CLASS[allergen]);
    await mk(PatientAllergy, { patient_id: p.patient_id, allergen, reaction, severity, is_critical: critical, medicine_id: medName ? MED[medName]?.medicine_id ?? null : null }, created);
  }
  for (const [icd, desc, onset, status] of s.problems ?? []) {
    await mk(ProblemListItem, { patient_id: p.patient_id, icd10_code: icd, description: desc, status: status ?? 'active', onset_date: onset, resolved_date: status === 'resolved' ? onset : null, recorded_by: U['dr.chen'].user_id },
      onset >= day(-60) ? at(onset, '10:00') : created);
  }
  for (const [relationship, condition] of s.family ?? []) await mk(FamilyMedicalHistory, { patient_id: p.patient_id, relationship, condition_name: condition }, created);
  for (const [generic, dosage, frequency] of s.meds ?? []) {
    const m = MED[generic];
    await mk(PatientMedication, { patient_id: p.patient_id, medicine_id: m?.medicine_id ?? null, name: m ? `${m.generic_name} ${m.strength}` : generic, dosage, frequency, start_date: addDays(localDate(created), int(0, 30)), status: 'active' }, created);
  }
  for (const [proc, cpt, on, facility] of s.surg ?? []) await mk(SurgicalHistory, { patient_id: p.patient_id, procedure_name: proc, cpt_code: cpt, performed_on: on, facility }, created);
  for (const [vaccine, cvx, on] of s.imm ?? []) await mk(Immunization, { patient_id: p.patient_id, vaccine_name: vaccine, cvx_code: cvx, dose_number: 1, administered_at: on, administered_by: U['nurse.miller'].user_id, lot_number: `${pick(['FL', 'UJ', 'EK', 'TD'])}${int(1000, 9999)}` }, created);
  for (const [type, granted] of [['treatment', true], ['hipaa_npp', true], ['sms_communication', true], ['email_communication', age >= 18], ['hie_sharing', chance(0.6)]] as [string, boolean][])
    await mk(PrivacyConsent, { patient_id: p.patient_id, consent_type: type, is_granted: granted, recorded_at: created, recorded_by: U['frontdesk.lopez'].user_id }, created);
  return { ...p.toJSON(), record_id: rec.record_id, ins, payer: key, age, allergyClasses, spec: s, home: s.home };
}

function randomPerson(o: { minAge: number; maxAge: number; g?: 'male' | 'female' }) {
  const g = o.g ?? (chance(0.5) ? 'male' : 'female');
  const age = int(o.minAge, o.maxAge);
  let name = '';
  for (let i = 0; i < 50; i++) { name = `${pick(age < 18 ? (g === 'male' ? KID_M : KID_F) : g === 'male' ? M_FIRST : F_FIRST)} ${pick(LAST)}`; if (!usedNames.has(name)) break; }
  const dob = addDays(day(-age * 365 - int(10, 350)), 0);
  const ht = age < 18 ? Math.round(Math.min(175, 50 + age * 6.4 + int(-4, 4))) : g === 'male' ? int(168, 190) : int(155, 173);
  const wt = age < 18 ? Math.round(Math.max(4, age < 2 ? 4 + age * 5 : 2.2 * age + 8 + int(-2, 6))) : g === 'male' ? int(68, 118) : int(52, 102);
  return { name, g, dob, ht, wt, age };
}

/* ---------------- clinical building blocks ---------------- */
function vitalsFor(pt: any, over: Partial<{ bp: string; hr: number; t: number; spo2: number; rr: number; wt: number }> = {}) {
  const kid = pt.age < 18;
  return { bp: over.bp ?? (kid ? `${int(96, 112)}/${int(56, 70)}` : `${int(114, 138)}/${int(70, 86)}`), hr: over.hr ?? (kid ? int(80, 110) : int(62, 88)),
    t: over.t ?? r2(36.4 + rnd() * 0.8), spo2: over.spo2 ?? int(96, 99), rr: over.rr ?? (kid ? int(18, 24) : int(13, 18)), wt: over.wt ?? pt.spec.wt };
}
async function addVitals(visit: any, pt: any, by: number, when: Date, v: ReturnType<typeof vitalsFor>) {
  const ht = pt.spec.ht; const bmi = calcBmi(v.wt, ht);
  const data = { blood_pressure: v.bp, temperature_c: Math.round(v.t * 10) / 10, pulse_bpm: v.hr, spo2_percent: v.spo2, respiratory_rate: v.rr, weight_kg: v.wt, height_cm: ht, bmi };
  return mk(VitalSign, { ...data, visit_id: visit.visit_id, recorded_by: by, abnormal_flags: evaluateVitals(data, pt.age) }, when);
}
async function addVisit(o: { pt: any; doctor: any; type: 'OPD' | 'IPD' | 'Emergency'; when: Date; appt?: any; ward?: any; bed?: string; complaint: string; status: string; discharged?: Date | null }) {
  return mk(Visit, { record_id: o.pt.record_id, appointment_id: o.appt?.appointment_id ?? null, doctor_user_id: o.doctor.user_id, ward_id: o.ward?.ward_id ?? null, bed_number: o.bed ?? null,
    visit_type: o.type, admitted_at: o.type === 'IPD' ? o.when : null, discharged_at: o.discharged ?? null, chief_complaint: o.complaint, status: o.status }, o.when);
}
async function addNote(visit: any, author: any, when: Date, soap: [string, string, string, string], final = true, followUpDays?: number) {
  return mk(ClinicalNote, { visit_id: visit.visit_id, author_user_id: author.user_id, subjective: soap[0], objective: soap[1], assessment: soap[2], plan: soap[3], note_type: 'SOAP',
    status: final ? 'final' : 'draft', finalized_at: final ? plus(when, 20) : null, follow_up_at: followUpDays ? at(addDays(localDate(when), followUpDays), '10:00') : null }, when);
}
async function addAppt(o: { pt: any; doctor: any; when: Date; status: string; walkIn?: boolean; reason: string; triage?: string; checkedIn?: Date | null; queue?: number | null; duration?: number; cancelled?: string; updated?: Date }) {
  const a: any = await mk(Appointment, { patient_id: o.pt.patient_id, doctor_user_id: o.doctor.user_id, appointment_at: o.when, duration_minutes: o.duration ?? (o.walkIn ? 15 : pick([15, 20, 30])),
    status: o.status, is_walk_in: !!o.walkIn, triage_priority: o.triage ?? 'routine', queue_number: o.queue ?? null, reason: o.reason, checked_in_at: o.checkedIn ?? null, cancelled_reason: o.cancelled ?? null,
    created_by: U['frontdesk.lopez'].user_id }, o.walkIn ? (o.checkedIn ?? o.when) : plus(o.when, -int(2, 20) * 1440));
  if (o.updated) await sequelize.query('UPDATE appointment SET updated_at = :u WHERE appointment_id = :id', { replacements: { u: o.updated, id: a.appointment_id } });
  return a;
}

async function addRx(visit: any, doctor: any, when: Date, items: [string, string, string, string, number, string?][], o: { status: 'signed' | 'dispensed' | 'partially_dispensed'; dispensedAt?: Date }) {
  const rx: any = await mk(Prescription, { visit_id: visit.visit_id, doctor_user_id: doctor.user_id, prescribed_at: when, status: o.status, signed_at: when,
    e_signature: `Electronically signed by ${doctor.full_name}, NPI ${doctor.npi}` }, when);
  const out: any[] = [];
  for (const [generic, dosage, frequency, duration, qty, instructions] of items) {
    const m = MED[generic]; if (!m) throw new Error(`Unknown medicine ${generic}`);
    const disp = o.status === 'dispensed' ? qty : o.status === 'partially_dispensed' ? Math.ceil(qty / 2) : 0;
    const item: any = await mk(PrescriptionItem, { prescription_id: rx.prescription_id, medicine_id: m.medicine_id, dosage, frequency, duration, quantity: qty, dispensed_quantity: disp, instructions: instructions ?? null }, when);
    if (disp && o.dispensedAt) await mk(Dispense, { prescription_item_id: item.prescription_item_id, batch_id: BATCH[m.medicine_id]?.batch_id ?? null, pharmacist_user_id: U['pharm.green'].user_id, quantity: disp, dispensed_at: o.dispensedAt }, o.dispensedAt);
    out.push({ item, med: m, qty: disp || qty, dispensed: disp });
  }
  return { rx, items: out };
}

/* lab results: numeric tests use the catalog limits; panels get a component report */
const fmt = (v: number, hi: number | null) => (hi != null && hi <= 2.5 ? v.toFixed(2) : hi != null && hi < 30 ? v.toFixed(1) : Math.round(v).toString());
function numericResult(t: any, mode: 'normal' | 'abnormal' | 'critical', forced?: number) {
  const lo = t.ref_low != null ? num(t.ref_low) : null, hi = t.ref_high != null ? num(t.ref_high) : null;
  let v = forced ?? (mode === 'normal' ? (lo != null && hi != null ? lo + (hi - lo) * (0.2 + rnd() * 0.6) : hi != null ? hi * (0.55 + rnd() * 0.35) : (lo ?? 1) * (1.1 + rnd() * 0.5))
    : mode === 'abnormal' ? (hi != null ? hi * (1.08 + rnd() * 0.3) : (lo ?? 1) * (0.7 + rnd() * 0.2)) : num(t.critical_high ?? (hi ?? 1) * 3) * (1.02 + rnd() * 0.1));
  if (t.test_name === 'Troponin I' && mode === 'normal') v = 0.01;
  const value = fmt(v, hi);
  const flag = mode === 'critical' ? ' (CRITICAL)' : mode === 'abnormal' ? (hi != null && v > hi ? ' (H)' : ' (L)') : '';
  return { result_value: `${value} ${t.unit ?? ''}`.trim(), result_text: `${t.test_name}: ${value} ${t.unit ?? ''} — reference ${t.reference_range}${flag}`, is_abnormal: mode !== 'normal', is_critical: mode === 'critical' };
}
function panelResult(name: string, mode: 'normal' | 'abnormal' | 'critical') {
  const ab = mode !== 'normal';
  const lines: Record<string, string[]> = {
    'CBC panel': [`WBC ${ab ? '13.8 x10^3/uL (H)' : `${(5 + rnd() * 4).toFixed(1)} x10^3/uL`}  [4.5–11.0]`, `Hemoglobin ${(12.8 + rnd() * 2.6).toFixed(1)} g/dL  [12.0–17.5]`, `Hematocrit ${(38 + rnd() * 8).toFixed(1)} %  [36–50]`, `Platelets ${int(180, 360)} x10^3/uL  [150–400]`],
    'Basic metabolic panel': [`Glucose ${ab ? '186 mg/dL (H)' : `${int(78, 98)} mg/dL`}  [70–99]`, `BUN ${int(9, 19)} mg/dL  [7–20]`, `Creatinine ${(0.7 + rnd() * 0.45).toFixed(2)} mg/dL  [0.60–1.30]`, `Sodium ${int(137, 143)} mmol/L  [135–145]`, `Potassium ${(3.7 + rnd() * 1).toFixed(1)} mmol/L  [3.5–5.1]`, `Chloride ${int(99, 106)} mmol/L  [98–107]`, `CO2 ${int(23, 28)} mmol/L  [22–29]`],
    'Comprehensive metabolic panel': [`Glucose ${ab ? '214 mg/dL (H)' : `${int(78, 98)} mg/dL`}  [70–99]`, `BUN ${int(9, 19)} mg/dL  [7–20]`, `Creatinine ${(0.7 + rnd() * 0.45).toFixed(2)} mg/dL  [0.60–1.30]`, `Sodium ${int(137, 143)} mmol/L  [135–145]`, `Potassium ${(3.7 + rnd() * 1).toFixed(1)} mmol/L  [3.5–5.1]`, `Calcium ${(8.9 + rnd() * 1.2).toFixed(1)} mg/dL  [8.5–10.5]`, `Albumin ${(3.8 + rnd() * 0.9).toFixed(1)} g/dL  [3.5–5.0]`, `ALT ${int(14, 42)} U/L  [7–56]`, `AST ${int(15, 35)} U/L  [10–40]`, `Total bilirubin ${(0.3 + rnd() * 0.7).toFixed(1)} mg/dL  [0.1–1.2]`],
    'Lipid panel': ab ? ['Total cholesterol 248 mg/dL (H)  [<200]', 'LDL cholesterol 168 mg/dL (H)  [<100]', 'HDL cholesterol 38 mg/dL (L)  [>=40]', 'Triglycerides 212 mg/dL (H)  [<150]'] : [`Total cholesterol ${int(150, 195)} mg/dL  [<200]`, `LDL cholesterol ${int(70, 98)} mg/dL  [<100]`, `HDL cholesterol ${int(45, 68)} mg/dL  [>=40]`, `Triglycerides ${int(80, 145)} mg/dL  [<150]`],
    Urinalysis: ab ? ['Appearance: cloudy', 'Leukocyte esterase: 2+ (A)', 'Nitrite: positive (A)', 'WBC: 25–50 /hpf (H)', 'RBC: 3–5 /hpf', 'Bacteria: many (A)'] : ['Appearance: clear, yellow', 'Specific gravity 1.018', 'Leukocyte esterase: negative', 'Nitrite: negative', 'Protein: negative', 'Glucose: negative'],
    'Urine culture': ab ? ['>100,000 CFU/mL Escherichia coli', 'Susceptible: nitrofurantoin, ceftriaxone, ciprofloxacin', 'Resistant: ampicillin, TMP-SMX'] : ['No growth at 48 hours'],
    'Blood culture': ab ? ['Gram-positive cocci in clusters, 1 of 2 bottles — identification to follow'] : ['No growth at 5 days'],
    'Chest X-ray, 2 views': ab ? ['FINDINGS: Patchy right lower lobe airspace opacity. No pleural effusion or pneumothorax. Heart size normal.', 'IMPRESSION: Right lower lobe pneumonia.'] : ['FINDINGS: Lungs clear. No effusion or pneumothorax. Cardiomediastinal silhouette within normal limits.', 'IMPRESSION: No acute cardiopulmonary process.'],
    'hCG, urine (pregnancy test)': ['hCG, urine: negative'], 'SARS-CoV-2 RNA (PCR)': ['SARS-CoV-2 RNA: not detected'],
  };
  const text = (lines[name] ?? ['See scanned report']).join('\n');
  return { result_value: ab ? 'Abnormal — see report' : name.includes('culture') ? 'No growth' : name.startsWith('hCG') ? 'Negative' : name.startsWith('SARS') ? 'Not detected' : 'Within normal limits', result_text: text, is_abnormal: ab, is_critical: mode === 'critical' };
}
async function addLab(visit: any, doctor: any, testName: string, ordered: Date, status: 'ordered' | 'collected' | 'in_progress' | 'completed',
  o: { priority?: string; mode?: 'normal' | 'abnormal' | 'critical'; forced?: number; custom?: { value: string; text: string; abnormal: boolean; critical: boolean }; tech?: any; tatMin?: number; instructions?: string } = {}) {
  const t = TEST[testName]; if (!t) throw new Error(`Unknown lab test ${testName}`);
  const collected = status === 'ordered' ? null : plus(ordered, int(8, 25));
  const order: any = await mk(LabOrder, { visit_id: visit.visit_id, doctor_user_id: doctor.user_id, lab_test_id: t.lab_test_id, ordered_at: ordered, status, priority: o.priority ?? 'routine', instructions: o.instructions ?? null, collected_at: collected }, ordered);
  if (status === 'completed') {
    const done = plus(ordered, o.tatMin ?? (o.priority === 'stat' ? int(35, 70) : o.priority === 'urgent' ? int(90, 180) : int(240, 1440)));
    const r = o.custom ? { result_value: o.custom.value, result_text: o.custom.text, is_abnormal: o.custom.abnormal, is_critical: o.custom.critical }
      : t.ref_low != null || t.ref_high != null ? numericResult(t, o.mode ?? 'normal', o.forced) : panelResult(testName, o.mode ?? 'normal');
    const tech = o.tech ?? (t.category === 'radiology' ? U['rad.hughes'] : U['lab.brooks']);
    await mk(LabResult, { lab_order_id: order.lab_order_id, technician_user_id: tech.user_id, ...r, completed_at: done }, done);
    order.result = r; order.completedAt = done;
  }
  order.test = t;
  return order;
}

/* invoices: lines, copay, claim, payments; status is derived at the end from what was paid */
type Line = { type: string; desc: string; price: number; qty?: number; cpt?: string; med?: any; src?: [string, number]; discount?: number };
const claimsToPay: any[] = [];
async function addInvoice(pt: any, visit: any | null, issued: Date, lines: Line[], o: {
  copay?: number; copayMethod?: string; selfPay?: { method: string; when: Date } | null; claim?: { status: 'submitted' | 'approved' | 'paid' | 'denied'; codes: string[]; decided?: Date; paid?: Date; patientPaysRest?: Date | null; leaveForToday?: boolean };
  notes?: string;
} = {}) {
  let subtotal = 0, discountTotal = 0;
  const rows = lines.map((l) => { const qty = l.qty ?? 1; const gross = r2(qty * l.price); const disc = r2(gross * (l.discount ?? 0) / 100); subtotal += gross; discountTotal += disc;
    return { item_type: l.type, description: l.desc, quantity: qty, unit_price: l.price, cpt_code: l.cpt ?? null, medicine_id: l.med?.medicine_id ?? null, discount_percent: l.discount ?? 0, tax_percent: 0,
      source_type: l.src?.[0] ?? null, source_id: l.src?.[1] ?? null, line_total: r2(gross - disc), tax_amount: 0, discount_amount: disc }; });
  const total = r2(subtotal - discountTotal);
  const inv: any = await mk(Invoice, { patient_id: pt.patient_id, visit_id: visit?.visit_id ?? null, invoice_number: `TMP-${++tmpInv}`, issued_at: issued, status: 'issued', subtotal: r2(subtotal),
    discount_total: r2(discountTotal), tax_total: 0, total, due_date: addDays(localDate(issued), 30), created_by: U['billing.taylor'].user_id, notes: o.notes ?? null }, issued);
  for (const r of rows) await mk(InvoiceItem, { ...r, invoice_id: inv.invoice_id }, issued);
  const pay = (amount: number, method: string, when: Date, reference?: string) => mk(Payment, { invoice_id: inv.invoice_id, amount: r2(amount), payment_method: method, paid_at: when,
    receipt_number: `TMPR-${++tmpRcpt}`, reference: reference ?? (method === 'card' ? `${pick(['Visa', 'Mastercard', 'Amex', 'Discover'])} ending ${int(1000, 9999)}` : method === 'check' ? `Check #${int(1000, 9999)}` : null),
    received_by: U['billing.taylor'].user_id }, when);
  if (o.selfPay) { await pay(total, o.selfPay.method, o.selfPay.when); return inv; }
  const copay = Math.min(o.copay ?? 0, total);
  if (copay > 0) await pay(copay, o.copayMethod ?? 'card', plus(issued, int(1, 10)));
  if (o.claim && pt.ins) {
    const py = PAYERS[pt.payer as PayerKey];
    const claimAmt = r2(total - copay);
    const approved = r2(claimAmt * (py.approve[0] + rnd() * (py.approve[1] - py.approve[0])));
    const c = o.claim;
    const claim: any = await mk(InsuranceClaim, { invoice_id: inv.invoice_id, patient_insurance_id: pt.ins.patient_insurance_id, claim_amount: claimAmt, status: c.status === 'paid' ? 'paid' : c.status === 'approved' ? 'approved' : c.status,
      approved_amount: ['approved', 'paid'].includes(c.status) ? approved : c.status === 'denied' ? 0 : null, claim_number: `CLM-${localDate(issued).replace(/-/g, '')}-${int(10000, 99999)}`,
      submitted_at: plus(issued, int(60, 600)), decided_at: c.decided ?? null, denial_reason: c.status === 'denied' ? pick(['CO-197: Precertification/authorization absent', 'CO-50: Not deemed a medical necessity by the payer', 'CO-16: Claim lacks information needed for adjudication']) : null,
      diagnosis_codes: c.codes }, plus(issued, int(60, 600)));
    if (c.status === 'paid' && c.paid) {
      await pay(approved, 'insurance', c.paid, `ERA/EFT ${py.payer_id}-${int(100000, 999999)}`);
      if (c.patientPaysRest) await pay(claimAmt - approved, pick(['card', 'online', 'check']), c.patientPaysRest);
    }
    if (c.status === 'approved' && c.leaveForToday) claimsToPay.push({ claim, inv, approved, py });
  }
  return inv;
}

/* ================================================================== */
(async () => {
  if (isProd) throw new Error('Demo data must never be loaded in production');
  await migrateOnStart(); // makes sure new columns (appointment.triage_priority) and reference data exist
  if (await Patient.count({ where: { mrn: '20261042' } })) { console.log('US demo data is already loaded (MRN 20261042 exists). Restore the pre-seed backup to load it again.'); return; }
  if (await Dispense.count()) throw new Error('Dispense records already exist; refusing to rebuild pharmacy stock over real activity.');

  TZ = await getSetting<string>('facility.timezone'); TODAY = todayLocal(TZ);
  const open = at(TODAY, '11:45'), close = at(TODAY, '17:30');
  BASE = NOW < open ? open : NOW > close ? close : NOW;
  console.log(`Facility day ${TODAY} (${TZ}); schedule anchored at ${utcToLocal(BASE, TZ).time}`);

  /* ---------- facility settings ---------- */
  await setSetting('facility.name', 'Cedar Valley Medical Center');
  await setSetting('facility.address', '1450 Riverside Drive, Columbus, OH 43215 · +1 (614) 555-0100');
  await setSetting('facility.npi', npi('184720631'));
  await setSetting('facility.tax_id', '31-4827195');

  /* ---------- departments ---------- */
  const dept: Record<string, any> = {};
  for (const [olds, name, description] of DEPARTMENTS) {
    let d: any = await Department.findOne({ where: { name } });
    if (!d) d = await Department.findOne({ where: { name: olds } });
    if (d) await d.update({ name, description, status: 'active' }); else d = await Department.create({ name, description, status: 'active' });
    dept[name] = d;
  }

  /* ---------- staff ---------- */
  const roles: any[] = await Role.findAll(); const roleId = new Map(roles.map((r) => [r.code, r.role_id]));
  const demoHash = await hashPassword(process.env.DEMO_PASSWORD ?? 'Demo@2026!');
  let npiSeq = 0;
  for (const [old, username, full_name, role, deptName, specialty] of STAFF) {
    let u: any = await User.findOne({ where: { username } });
    if (!u && old) u = await User.findOne({ where: { username: old } });
    const first = full_name.replace(/^Dr\. /, '').split(/[ ,]/)[0].toLowerCase(); const last = full_name.replace(/,.*$/, '').split(' ').slice(-1)[0].toLowerCase();
    const values: any = { username, full_name, role_id: roleId.get(role), department_id: dept[deptName].department_id, specialty, status: 'active', phone: `+1 (614) 555-01${pad(10 + npiSeq)}`,
      npi: role === 'doctor' ? npi(String(152038470 + npiSeq * 7919)) : null, license_number: role === 'doctor' ? `35.${int(100000, 199999)}` : role === 'nurse' ? `RN.${int(400000, 499999)}` : role === 'pharmacist' ? `03-3-${int(10000, 39999)}` : null,
      signature_text: role === 'doctor' ? `${full_name}\n${specialty}\nCedar Valley Medical Center` : null };
    npiSeq++;
    if (username !== 'superadmin') values.email = `${first}.${last}@cvmc.example.org`;
    if (u) await u.update(values); else u = await User.create({ ...values, email: values.email, password_hash: demoHash, password_changed_at: new Date() });
    U[username] = u;
  }
  for (const k of ['chen', 'martinez', 'jenkins', 'vance', 'okafor', 'whitaker', 'nair']) DOC[k] = U[`dr.${k}`];

  /* ---------- formulary lookups + pharmacy stock ---------- */
  for (const m of (await Medicine.findAll()) as any[]) MED[m.generic_name] = m;
  for (const t of (await LabTest.findAll()) as any[]) TEST[t.test_name] = t;
  const LOW: Record<string, [number, number]> = { 'Insulin glargine': [8, 20], Albuterol: [14, 30], Azithromycin: [42, 120], Ceftriaxone: [12, 40], Ondansetron: [55, 150], Nitroglycerin: [18, 40] };
  const EXPIRING: Record<string, [number, number]> = { Amoxicillin: [120, 38], Enoxaparin: [30, 52], Prednisone: [90, 75] }; // qty, days to expiry
  const SUPPLIERS = ['McKesson Medical-Surgical', 'Cardinal Health', 'Cencora (AmerisourceBergen)'];
  await InventoryBatch.destroy({ where: {} });
  for (const inv of (await PharmacyInventory.findAll({ include: [Medicine] })) as any[]) {
    const m = inv.Medicine; const form = String(m.dosage_form);
    const unitish = ['injection', 'inhaler', 'solution', 'pen', 'vial'].some((f) => form.includes(f)) || ['insulin', 'beta2_agonist', 'ics_laba', 'iv_fluid'].includes(m.drug_class);
    let reorder = unitish ? 30 : 120; const batches: { qty: number; exp: string }[] = [];
    if (LOW[m.generic_name]) { const [q, r] = LOW[m.generic_name]; reorder = r; batches.push({ qty: q, exp: day(int(200, 500)) }); }
    else {
      batches.push({ qty: unitish ? int(40, 120) : int(300, 900), exp: day(int(240, 720)) });
      if (chance(0.6)) batches.push({ qty: unitish ? int(20, 80) : int(150, 500), exp: day(int(400, 800)) });
      if (EXPIRING[m.generic_name]) batches.unshift({ qty: EXPIRING[m.generic_name][0], exp: day(EXPIRING[m.generic_name][1]) });
      if (m.generic_name === 'Cetirizine') batches.unshift({ qty: 24, exp: day(-8) });
    }
    let first: any = null;
    for (const b of batches) {
      const row: any = await InventoryBatch.create({ inventory_id: inv.inventory_id, batch_code: `${pick(['LT', 'AB', 'KX', 'MF', 'RC', 'NP'])}${int(1000, 9999)}${pick('ABCDEFGH'.split(''))}`, quantity: b.qty, expiry_date: b.exp,
        unit_cost: m.unit_cost, supplier: pick(SUPPLIERS), received_at: at(day(-int(10, 120)), '09:30') });
      if (!first && b.exp >= TODAY) first = row;
    }
    BATCH[m.medicine_id] = first;
    await inv.update({ reorder_level: reorder, quantity_on_hand: batches.reduce((s, b) => s + b.qty, 0) });
  }

  /* ---------- wards ---------- */
  const WARDS: [string, string, string, number, string, number][] = [
    ['Intensive Care Unit', 'ICU', 'Internal Medicine', 10, 'ICU', 8], ['General Medical Ward', 'general', 'Internal Medicine', 24, 'GMW', 18],
    ['Surgical Recovery Unit', 'surgical', 'General Surgery', 16, 'SRU', 11], ['Pediatric Ward', 'pediatric', 'Pediatrics', 12, 'PED', 7]];
  const ward: Record<string, any> = {}; const freeBeds: Record<string, string[]> = {};
  for (const [name, type, d, beds, code] of WARDS) {
    const [w]: any = await Ward.findOrCreate({ where: { name }, defaults: { name, ward_type: type, department_id: dept[d].department_id, bed_count: beds, status: 'active' } });
    await w.update({ ward_type: type, department_id: dept[d].department_id, bed_count: beds, status: 'active' });
    ward[code] = w; freeBeds[code] = shuffle(Array.from({ length: beds }, (_, i) => `${code}-${pad(i + 1)}`));
  }
  const takeBed = (code: string, bed?: string) => { const list = freeBeds[code]; const b = bed && list.includes(bed) ? bed : list[0]; list.splice(list.indexOf(b), 1); return b; };

  /* ---------- doctor availability: weekdays, six weeks back and two weeks ahead ---------- */
  for (let off = -45; off <= 14; off++) {
    const d = day(off); if (!isWeekday(d)) continue;
    for (const k of Object.keys(DOC)) {
      if (await DoctorAvailability.count({ where: { doctor_user_id: DOC[k].user_id, available_date: d } })) continue;
      await DoctorAvailability.create({ doctor_user_id: DOC[k].user_id, available_date: d, start_time: k === 'jenkins' ? '07:00' : '08:00', end_time: k === 'jenkins' ? '19:00' : '17:00', slot_minutes: k === 'okafor' || k === 'vance' ? 20 : 15, status: 'available' });
    }
  }

  /* ================= featured patients ================= */
  const Y = (n: number) => day(-Math.round(n * 365));
  const F: Record<string, PSpec> = {
    whitfield: { name: 'James Whitfield', dob: '1958-03-14', g: 'male', blood: 'O+', ins: 'medicare', ht: 178, wt: 92, cat: 'IPD', home: 'vance', ec: ['Margaret Whitfield', 'Spouse'],
      allergies: [['Penicillin', 'Hives and facial swelling', 'severe', true, 'Amoxicillin']],
      problems: [['I10', 'Essential (primary) hypertension', '2011-05-02'], ['E78.5', 'Hyperlipidemia, unspecified', '2012-09-18'], ['I25.10', 'Atherosclerotic heart disease of native coronary artery without angina pectoris', '2019-02-11'], ['I21.4', 'Non-ST elevation (NSTEMI) myocardial infarction', TODAY]],
      family: [['Father', 'Myocardial infarction at age 62'], ['Mother', 'Type 2 diabetes mellitus']], meds: [['Lisinopril', '10 mg', 'once daily'], ['Atorvastatin', '20 mg', 'once daily at bedtime'], ['Aspirin', '81 mg', 'once daily'], ['Nitroglycerin', '0.4 mg SL', 'every 5 min as needed for chest pain, max 3 doses']],
      surg: [['Percutaneous coronary intervention with drug-eluting stent, LAD', '92928', '2019-02-12', 'Cedar Valley Medical Center']], imm: [['Influenza, high-dose', '197', day(-62)], ['Pneumococcal conjugate (PCV20)', '216', '2024-10-03']],
      summary: 'CAD s/p LAD stent (2019), HTN, HLD. Penicillin anaphylactoid reaction. Admitted to ICU today with NSTEMI.' },
    gonzalez: { name: 'Maria Gonzalez', dob: '1971-07-22', g: 'female', blood: 'A+', ins: 'bcbs', ht: 160, wt: 84, home: 'chen', lang: 'es', ec: ['Luis Gonzalez', 'Spouse'],
      allergies: [['Sulfa drugs', 'Diffuse maculopapular rash', 'moderate', false, 'Sulfamethoxazole/Trimethoprim']],
      problems: [['E11.65', 'Type 2 diabetes mellitus with hyperglycemia', '2016-03-09'], ['I10', 'Essential (primary) hypertension', '2018-11-20'], ['E66.9', 'Obesity, unspecified', '2016-03-09']],
      family: [['Mother', 'Type 2 diabetes mellitus'], ['Brother', 'Hypertension']], meds: [['Metformin', '1000 mg', 'twice daily with meals'], ['Lisinopril', '10 mg', 'once daily'], ['Insulin glargine', '24 units', 'once daily at bedtime']],
      imm: [['Influenza, seasonal, injectable', '141', day(-48)]] },
    johnson: { name: 'Robert Johnson', dob: '1965-11-03', g: 'male', blood: 'B+', ins: 'aetna', ht: 183, wt: 104, home: 'chen',
      problems: [['E78.5', 'Hyperlipidemia, unspecified', '2017-06-14'], ['E66.9', 'Obesity, unspecified', '2017-06-14'], ['R73.03', 'Prediabetes', '2022-01-19']],
      family: [['Father', 'Coronary artery disease, CABG at 58']], meds: [['Atorvastatin', '20 mg', 'once daily at bedtime']] },
    carter: { name: 'Emily Carter', dob: '1990-05-18', g: 'female', blood: 'O-', ins: 'uhc', ht: 165, wt: 61, home: 'chen',
      allergies: [['Peanuts', 'Anaphylaxis — carries epinephrine auto-injector', 'severe', true], ['Latex', 'Contact dermatitis', 'mild', false]],
      problems: [['J45.40', 'Moderate persistent asthma, uncomplicated', '2009-04-01'], ['J30.9', 'Allergic rhinitis, unspecified', '2009-04-01']],
      meds: [['Fluticasone/Salmeterol', '250/50 mcg, 1 inhalation', 'twice daily'], ['Albuterol', '2 puffs', 'every 4-6 hours as needed'], ['Montelukast', '10 mg', 'once daily at bedtime']] },
    thompson: { name: 'Michael Thompson', dob: '1982-09-09', g: 'male', blood: 'A-', ins: 'cigna', ht: 188, wt: 91, home: 'okafor', problems: [['M54.50', 'Low back pain, unspecified', '2023-08-02']] },
    davis: { name: 'Linda Davis', dob: '1949-02-27', g: 'female', blood: 'AB+', ins: 'medicare', ht: 157, wt: 74, cat: 'IPD', home: 'vance', ec: ['Karen Davis-Hall', 'Daughter'],
      allergies: [['Codeine', 'Nausea and vomiting', 'mild', false], ['Iodinated contrast', 'Urticaria', 'moderate', false]],
      problems: [['I48.91', 'Unspecified atrial fibrillation', '2015-09-30'], ['I50.32', 'Chronic diastolic (congestive) heart failure', '2019-01-15'], ['I10', 'Essential (primary) hypertension', '2004-06-01']],
      meds: [['Apixaban', '5 mg', 'twice daily'], ['Metoprolol succinate', '50 mg', 'once daily'], ['Furosemide', '40 mg', 'once daily in the morning']], imm: [['Influenza, high-dose', '197', day(-55)]] },
    walker: { name: 'Ethan Walker', dob: '2018-04-12', g: 'male', blood: 'O+', ins: 'medicaid', ht: 128, wt: 26, cat: 'IPD', home: 'martinez', ec: ['Tasha Walker', 'Mother'],
      problems: [['J45.909', 'Unspecified asthma, uncomplicated', '2022-02-10']], imm: [['DTaP-IPV', '130', '2022-05-02'], ['MMR-Varicella', '94', '2022-05-02']] },
    nguyen: { name: 'Sophia Nguyen', dob: '2021-08-30', g: 'female', blood: 'A+', ins: 'aetna', ht: 108, wt: 18, home: 'martinez', ec: ['Linh Nguyen', 'Mother'],
      allergies: [['Eggs', 'Hives around the mouth', 'mild', false]], imm: [['Influenza, seasonal, injectable', '141', day(-40)]] },
    kim: { name: 'David Kim', dob: '1976-12-01', g: 'male', blood: 'B-', ins: 'bcbs', ht: 175, wt: 78, home: 'nair',
      problems: [['G43.909', 'Migraine, unspecified, not intractable, without status migrainosus', '2014-07-21'], ['F41.1', 'Generalized anxiety disorder', '2020-03-05']], meds: [['Sertraline', '50 mg', 'once daily']] },
    wilson: { name: 'Patricia Wilson', dob: '1960-06-15', g: 'female', blood: 'O+', ins: 'humana', ht: 162, wt: 70, home: 'chen',
      allergies: [['Latex', 'Contact dermatitis', 'mild', false]], problems: [['E03.9', 'Hypothyroidism, unspecified', '2012-02-28'], ['M81.0', 'Age-related osteoporosis without current pathological fracture', '2021-10-11'], ['I10', 'Essential (primary) hypertension', '2015-04-19']],
      meds: [['Levothyroxine', '50 mcg', 'once daily on an empty stomach'], ['Amlodipine', '5 mg', 'once daily']] },
    evans: { name: 'Christopher Evans', dob: '1988-01-25', g: 'male', blood: 'A+', ins: 'uhc', ht: 180, wt: 82, home: 'whitaker', problems: [['K35.80', 'Unspecified acute appendicitis', day(-2), 'resolved']],
      surg: [['Laparoscopic appendectomy', '44970', day(-2), 'Cedar Valley Medical Center']] },
    brown: { name: 'Jennifer Brown', dob: '1985-10-10', g: 'female', blood: 'O+', ins: 'cigna', ht: 168, wt: 66, home: 'chen',
      allergies: [['Penicillin', 'Generalized rash', 'moderate', false, 'Amoxicillin']], problems: [['F41.1', 'Generalized anxiety disorder', '2019-08-13']], meds: [['Escitalopram', '10 mg', 'once daily']] },
    anderson: { name: 'William Anderson', dob: '1953-08-19', g: 'male', blood: 'A+', ins: 'medicare', ht: 173, wt: 81, cat: 'IPD', home: 'chen', ec: ['Ruth Anderson', 'Spouse'],
      allergies: [['Lisinopril', 'Angioedema', 'severe', true, 'Lisinopril']],
      problems: [['J44.1', 'Chronic obstructive pulmonary disease with (acute) exacerbation', day(-2)], ['J96.01', 'Acute respiratory failure with hypoxia', day(-2)], ['E11.9', 'Type 2 diabetes mellitus without complications', '2010-01-12'], ['N18.30', 'Chronic kidney disease, stage 3 unspecified', '2020-05-27']],
      meds: [['Fluticasone/Salmeterol', '250/50 mcg, 1 inhalation', 'twice daily'], ['Metformin', '500 mg', 'twice daily with meals'], ['Losartan', '50 mg', 'once daily']] },
    robinson: { name: 'Ava Robinson', dob: '2012-03-03', g: 'female', blood: 'B+', ins: 'bcbs', ht: 160, wt: 49, home: 'martinez', ec: ['Denise Robinson', 'Mother'],
      problems: [['E10.9', 'Type 1 diabetes mellitus without complications', '2020-09-14']], meds: [['Insulin glargine', '16 units', 'once daily at bedtime'], ['Insulin lispro', 'per carb ratio 1:12', 'with meals']] },
    garcia: { name: 'Daniel Garcia', dob: '1995-07-07', g: 'male', blood: 'O+', ins: null, ht: 177, wt: 76, home: 'okafor' },
    moore: { name: 'Barbara Moore', dob: '1944-11-21', g: 'female', blood: 'A-', ins: 'medicare', ht: 160, wt: 63, cat: 'IPD', home: 'nair', ec: ['Steven Moore', 'Son'],
      allergies: [['Shellfish', 'Hives', 'mild', false]], problems: [['G45.9', 'Transient cerebral ischemic attack, unspecified', day(-3)], ['I10', 'Essential (primary) hypertension', '2001-03-15'], ['E78.5', 'Hyperlipidemia, unspecified', '2006-08-09']],
      meds: [['Clopidogrel', '75 mg', 'once daily'], ['Atorvastatin', '20 mg', 'once daily at bedtime'], ['Amlodipine', '5 mg', 'once daily']] },
    clark: { name: 'Anthony Clark', dob: '1970-04-09', g: 'male', blood: 'B+', ins: 'aetna', ht: 180, wt: 97, home: 'vance',
      problems: [['I10', 'Essential (primary) hypertension', '2016-10-02'], ['M10.9', 'Gout, unspecified', '2021-06-18']], meds: [['Amlodipine', '5 mg', 'once daily'], ['Hydrochlorothiazide', '25 mg', 'once daily']] },
    lewis: { name: 'Megan Lewis', dob: '1993-12-12', g: 'female', blood: 'AB-', ins: 'uhc', ht: 163, wt: 58, home: 'jenkins', allergies: [['Sulfa drugs', 'Hives', 'moderate', false, 'Sulfamethoxazole/Trimethoprim']] },
    wright: { name: 'Steven Wright', dob: '1962-02-02', g: 'male', blood: 'O+', ins: 'bcbs', ht: 176, wt: 99, home: 'jenkins',
      problems: [['I10', 'Essential (primary) hypertension', '2012-07-07'], ['Z87.891', 'Personal history of nicotine dependence', '2018-01-01']], meds: [['Losartan', '50 mg', 'once daily']] },
    mitchell: { name: 'Grace Mitchell', dob: '1999-09-19', g: 'female', blood: 'A+', ins: 'aetna', ht: 170, wt: 60, home: 'nair', problems: [['G43.909', 'Migraine, unspecified, not intractable, without status migrainosus', '2023-03-02']], meds: [['Sumatriptan', '50 mg', 'at migraine onset']] },
    scott: { name: 'Nathan Scott', dob: '1979-05-27', g: 'male', blood: 'O-', ins: 'cigna', ht: 185, wt: 95, home: 'vance', createdDaysAgo: 6, problems: [['I10', 'Essential (primary) hypertension', day(-6)]] },
  };
  for (const [k, s] of Object.entries(F)) P[k] = await addPatient(s);

  /* ---------- extra outpatients (history + schedule) ---------- */
  const homes = ['chen', 'chen', 'chen', 'vance', 'vance', 'okafor', 'okafor', 'nair', 'nair', 'jenkins', 'whitaker'];
  const outpatients: any[] = [];
  for (let i = 0; i < 30; i++) {
    const kid = i < 7; const r = randomPerson(kid ? { minAge: 1, maxAge: 16 } : { minAge: 19, maxAge: 84 });
    const home = kid ? 'martinez' : pick(homes);
    const [icd, desc] = pick(DX[home].filter((d) => CHRONIC.has(d[0])).concat(DX[home].slice(0, 1)));
    const allergies: PSpec['allergies'] = chance(0.25) ? [pick([['Penicillin', 'Rash', 'moderate', false, 'Amoxicillin'], ['Sulfa drugs', 'Hives', 'mild', false, 'Sulfamethoxazole/Trimethoprim'], ['Peanuts', 'Anaphylaxis', 'severe', true], ['Codeine', 'Nausea', 'mild', false], ['Latex', 'Contact dermatitis', 'mild', false]] as any)] : [];
    outpatients.push(await addPatient({ name: r.name, dob: r.dob, g: r.g as any, ht: r.ht, wt: r.wt, home, allergies, problems: CHRONIC.has(icd) ? [[icd, desc, addDays(day(-int(400, 3000)), 0)]] : [] }));
  }
  const adultPool = [...outpatients.filter((p) => p.age >= 18), ...['gonzalez', 'johnson', 'carter', 'thompson', 'kim', 'wilson', 'brown', 'clark', 'lewis', 'wright', 'mitchell', 'garcia'].map((k) => P[k])];
  const kidPool = [...outpatients.filter((p) => p.age < 18), P.nguyen, P.robinson];

  /* ================= history: six weeks of clinic visits ================= */
  console.log('Writing six weeks of clinic history…');
  for (let off = -42; off <= -1; off++) {
    const d = day(off); if (!isWeekday(d)) continue;
    const n = int(6, 10);
    for (let i = 0; i < n; i++) {
      const pt = chance(0.17) ? pick(kidPool) : pick(adultPool);
      const k = pt.age < 18 ? 'martinez' : chance(0.75) ? pt.home : pick(['chen', 'jenkins', 'vance', 'okafor', 'nair', 'whitaker']);
      const doc = DOC[k];
      const slot = at(d, `${pad(int(8, 16))}:${pick(['00', '15', '30', '45'])}`);
      const checkIn = plus(slot, -int(3, 15)); const started = plus(checkIn, int(6, 32));
      const known = (pt.spec.problems ?? []).filter((p: any) => DX[k].some((x) => x[0] === p[0]));
      const [icd, desc] = known.length && chance(0.6) ? [known[0][0], known[0][1]] : pick(DX[k]);
      const appt = await addAppt({ pt, doctor: doc, when: slot, status: 'completed', reason: CHRONIC.has(icd) ? `${desc} — follow-up` : desc, checkedIn: checkIn, queue: i + 1, walkIn: k === 'jenkins' && chance(0.6) });
      const visit = await addVisit({ pt, doctor: doc, type: k === 'jenkins' ? 'Emergency' : 'OPD', when: started, appt, complaint: CHRONIC.has(icd) ? `Follow-up: ${desc.toLowerCase()}` : desc, status: 'completed' });
      await addVitals(visit, pt, U['nurse.miller'].user_id, plus(started, 3), vitalsFor(pt, icd === 'I10' ? { bp: `${int(138, 158)}/${int(86, 96)}` } : icd === 'R50.9' || icd === 'J06.9' ? { t: 38.1 + rnd() * 0.8 } : {}));
      await addNote(visit, doc, plus(started, 12), [`Presents for ${desc.toLowerCase()}.`, 'Vitals reviewed. Exam as documented.', `${desc} (${icd})`, CHRONIC.has(icd) ? 'Continue current therapy. Labs as ordered. Return in 3 months.' : 'Supportive care, return precautions reviewed.'], true, CHRONIC.has(icd) ? 90 : undefined);
      if (!CHRONIC.has(icd) || !(pt.spec.problems ?? []).some((p: any) => p[0] === icd))
        await mk(ProblemListItem, { patient_id: pt.patient_id, icd10_code: icd, description: desc, status: CHRONIC.has(icd) ? 'active' : 'resolved', onset_date: d, resolved_date: CHRONIC.has(icd) ? null : addDays(d, int(5, 14)), recorded_by: doc.user_id }, plus(started, 14));
      const lines: Line[] = [];
      const isNew = !firstVisitSeen.has(pt.patient_id); firstVisitSeen.add(pt.patient_id);
      const tier = chance(0.55) ? 'mod' : 'low';
      const em = k === 'jenkins' ? (chance(0.5) ? ['99283', 'Emergency department visit, moderate', 350] as const : ['99284', 'Emergency department visit, moderate-high', 550] as const) : isNew && chance(0.25) ? EM_NEW[tier] : EM_EST[tier];
      lines.push({ type: 'consultation', desc: em[1], price: em[2], cpt: em[0], src: ['visit', visit.visit_id] });
      if (chance(0.45)) {
        const tests = shuffle(LABS[k]).slice(0, chance(0.4) ? 2 : 1);
        for (const tn of tests) {
          const o = await addLab(visit, doc, tn, plus(started, 15), 'completed', { mode: chance(0.3) ? 'abnormal' : 'normal' });
          lines.push({ type: 'lab', desc: tn, price: num(o.test.price), src: ['lab_order', o.lab_order_id] });
        }
        lines.push({ type: 'procedure', desc: 'Routine venipuncture (blood draw)', price: 15, cpt: '36415' });
      }
      if (chance(0.55)) {
        const options = MEDS[k].filter(([g]) => !pt.allergyClasses.has(MED[g]?.drug_class));
        const chosen = shuffle(options).slice(0, chance(0.3) ? 2 : 1);
        if (chosen.length) {
          const dispensedAt = plus(started, int(40, 180));
          const { items } = await addRx(visit, doc, plus(started, 18), chosen.map(([g, dose, f, dur, q]) => [g, dose, f, dur, q] as any), { status: 'dispensed', dispensedAt });
          for (const it of items) lines.push({ type: 'pharmacy', desc: `${it.med.generic_name} ${it.med.strength}`, price: num(it.med.unit_price), qty: it.qty, med: it.med, src: ['dispense', it.item.prescription_item_id] });
        }
      }
      const issued = plus(started, 35);
      const ageDays = -off;
      if (!pt.ins) {
        await addInvoice(pt, visit, issued, lines.map((l) => (l.type === 'consultation' ? { ...l, discount: 15 } : l)), chance(0.8) ? { selfPay: { method: pick(['card', 'card', 'cash']), when: plus(issued, 5) } } : { notes: 'Self-pay — statement mailed' });
        continue;
      }
      const py = PAYERS[pt.payer as PayerKey];
      const copay = k === 'jenkins' ? (py.copay ? 75 : 0) : SPECIALISTS.has(k) ? py.specialistCopay : py.copay;
      const codes = [icd];
      let claim: any;
      if (ageDays >= 21) {
        const roll = rnd();
        const decided = at(addDays(d, int(9, 16)), '06:00');
        if (roll < 0.08) claim = { status: 'denied', codes, decided };
        else if (roll < 0.22) claim = { status: 'approved', codes, decided, leaveForToday: true };
        else claim = { status: 'paid', codes, decided, paid: at(addDays(d, int(12, Math.min(ageDays - 1, 20))), '07:30'), patientPaysRest: chance(0.7) ? at(addDays(d, int(Math.min(ageDays - 1, 21), ageDays - 1)), '12:00') : null };
      } else if (ageDays >= 8) {
        claim = chance(0.5) ? { status: 'approved', codes, decided: at(addDays(d, int(5, ageDays - 1)), '06:00'), leaveForToday: true } : { status: 'submitted', codes };
      } else claim = { status: 'submitted', codes };
      await addInvoice(pt, visit, issued, lines, { copay, claim });
    }
  }

  /* ---------- past inpatient stays (discharged), for LOS, readmission and big claims ---------- */
  const pastStays: [string, string, string, string, string, number, string, [string, string, number]?][] = [
    ['GMW', 'chen', 'J18.9', 'Pneumonia, unspecified organism', 'Fever, productive cough, dyspnea', 4, 'Completed 5 days of ceftriaxone and azithromycin; afebrile 48 h on room air.'],
    ['SRU', 'whitaker', 'K80.20', 'Calculus of gallbladder without cholecystitis without obstruction', 'Recurrent RUQ pain after meals', 2, 'Uncomplicated laparoscopic cholecystectomy.', ['47562', 'Laparoscopic cholecystectomy', 6200]],
    ['SRU', 'okafor', 'M17.11', 'Unilateral primary osteoarthritis, right knee', 'Elective right total knee arthroplasty', 3, 'Right TKA; ambulating 150 ft with walker; discharged home with PT.', ['27447', 'Total knee arthroplasty', 9800]],
    ['GMW', 'vance', 'I50.33', 'Acute on chronic diastolic heart failure', 'Worsening dyspnea and leg swelling', 5, 'Diuresed 4.2 L with IV furosemide; transitioned to oral regimen.'],
    ['GMW', 'chen', 'N10', 'Acute pyelonephritis', 'Fever, flank pain, dysuria', 3, 'E. coli pyelonephritis treated with ceftriaxone, stepped down to oral cephalexin.'],
    ['SRU', 'whitaker', 'K40.90', 'Unilateral inguinal hernia, without obstruction or gangrene', 'Painful right inguinal bulge', 1, 'Open right inguinal hernia repair with mesh.', ['49505', 'Repair initial inguinal hernia, age 5 years or older', 3400]],
  ];
  let stayIdx = 0;
  for (const [code, k, icd, desc, complaint, los, course, proc] of pastStays) {
    const r = randomPerson({ minAge: 45, maxAge: 82 });
    const pt = await addPatient({ name: r.name, dob: r.dob, g: r.g as any, ht: r.ht, wt: r.wt, home: k, ins: r.age >= 65 ? 'medicare' : pick(['bcbs', 'aetna', 'uhc'] as PayerKey[]), problems: [[icd, desc, day(-(6 + stayIdx * 5) - los), 'resolved']] });
    const admit = at(day(-(6 + stayIdx * 5) - los), `${pad(int(1, 22))}:${pad(int(0, 59))}`); const dis = at(day(-(6 + stayIdx * 5)), '11:30');
    const v = await addVisit({ pt, doctor: DOC[k], type: 'IPD', when: admit, ward: ward[code], bed: `${code}-${pad(int(1, ward[code].bed_count))}`, complaint, status: 'discharged', discharged: dis });
    await addVitals(v, pt, U['nurse.cooper'].user_id, plus(admit, 30), vitalsFor(pt, { t: 38.2, hr: 102 }));
    await addVitals(v, pt, U['nurse.cooper'].user_id, plus(dis, -180), vitalsFor(pt));
    await addNote(v, DOC[k], plus(admit, 60), [complaint, 'See admission H&P.', `${desc} (${icd})`, 'Admit. Treatment per orders.']);
    await mk(DischargeSummary, { visit_id: v.visit_id, doctor_user_id: DOC[k].user_id, summary_text: course, diagnosis: `${desc} (${icd})`, discharge_medications: 'See discharge medication reconciliation.', follow_up_instructions: `Follow up with ${DOC[k].full_name} in 1–2 weeks.` }, dis);
    const lines: Line[] = [{ type: 'consultation', desc: 'Initial hospital inpatient care, moderate', price: 300, cpt: '99222' }, { type: 'consultation', desc: 'Subsequent hospital inpatient care, moderate', price: 150, cpt: '99232', qty: Math.max(1, los - 1) },
      { type: 'consultation', desc: 'Hospital discharge day management', price: 160, cpt: '99238' }, { type: 'room', desc: 'Inpatient room and board, general ward (per day)', price: 1200, qty: los },
      { type: 'lab', desc: 'CBC panel', price: 25 }, { type: 'lab', desc: 'Comprehensive metabolic panel', price: 45 }];
    if (proc) lines.push({ type: 'procedure', desc: proc[1], price: proc[2], cpt: proc[0] }, { type: 'procedure', desc: 'Anesthesia services', price: Math.round(proc[2] * 0.22), cpt: '01402' });
    const denied = stayIdx === 4;
    await addInvoice(pt, v, plus(dis, 120), lines, { copay: 0, claim: denied ? { status: 'denied', codes: [icd], decided: at(day(-(stayIdx * 5) + 0 - 2), '06:00') } : stayIdx === 1 ? { status: 'paid', codes: [icd], decided: at(day(-8), '06:00'), paid: at(day(-6), '07:30'), patientPaysRest: null } : { status: 'approved', codes: [icd], decided: at(day(-int(1, 3)), '06:00'), leaveForToday: true } });
    stayIdx++;
  }

  /* ================= current inpatients (wards) ================= */
  console.log('Admitting inpatients…');
  const IP_DX: Record<string, [string, string, string, string][]> = { // icd, description, complaint, attending
    ICU: [['A41.9', 'Sepsis, unspecified organism', 'Fever, hypotension and confusion', 'chen'], ['J96.01', 'Acute respiratory failure with hypoxia', 'Severe shortness of breath', 'chen'], ['K92.2', 'Gastrointestinal hemorrhage, unspecified', 'Melena and lightheadedness', 'chen'],
      ['E10.10', 'Type 1 diabetes mellitus with ketoacidosis without coma', 'Vomiting, abdominal pain, glucose 540 mg/dL', 'chen'], ['I63.9', 'Cerebral infarction, unspecified', 'Sudden left-sided weakness and slurred speech', 'nair'], ['I50.21', 'Acute systolic (congestive) heart failure', 'Orthopnea and leg swelling', 'vance']],
    GMW: [['J18.9', 'Pneumonia, unspecified organism', 'Fever and productive cough', 'chen'], ['L03.115', 'Cellulitis of right lower limb', 'Red, swollen, painful right leg', 'chen'], ['J44.1', 'Chronic obstructive pulmonary disease with (acute) exacerbation', 'Worsening dyspnea and wheeze', 'chen'],
      ['N10', 'Acute pyelonephritis', 'Fever, flank pain and dysuria', 'chen'], ['N17.9', 'Acute kidney failure, unspecified', 'Decreased urine output, creatinine 3.1', 'chen'], ['I82.401', 'Acute embolism and thrombosis of unspecified deep veins of right lower extremity', 'Right calf swelling', 'vance'],
      ['I48.91', 'Unspecified atrial fibrillation', 'Palpitations, heart rate 142', 'vance'], ['K85.90', 'Acute pancreatitis without necrosis or infection, unspecified', 'Severe epigastric pain radiating to the back', 'chen'], ['G45.9', 'Transient cerebral ischemic attack, unspecified', 'Transient right arm numbness', 'nair']],
    SRU: [['K80.20', 'Calculus of gallbladder without cholecystitis without obstruction', 'POD 1 laparoscopic cholecystectomy', 'whitaker'], ['K35.80', 'Unspecified acute appendicitis', 'POD 1 laparoscopic appendectomy', 'whitaker'],
      ['M17.11', 'Unilateral primary osteoarthritis, right knee', 'POD 2 right total knee arthroplasty', 'okafor'], ['S72.001A', 'Fracture of unspecified part of neck of right femur, initial encounter', 'POD 1 right hip hemiarthroplasty after fall', 'okafor'],
      ['K57.32', 'Diverticulitis of large intestine without perforation or abscess without bleeding', 'POD 3 sigmoid colectomy', 'whitaker'], ['K56.609', 'Unspecified intestinal obstruction', 'Small bowel obstruction, NG decompression', 'whitaker']],
    PED: [['J21.9', 'Acute bronchiolitis, unspecified', 'Wheezing and poor feeding', 'martinez'], ['J45.901', 'Unspecified asthma with (acute) exacerbation', 'Wheeze, retractions, SpO2 91%', 'martinez'], ['A08.4', 'Viral intestinal infection, unspecified', 'Vomiting and diarrhea with dehydration', 'martinez'],
      ['J18.9', 'Pneumonia, unspecified organism', 'Fever and fast breathing', 'martinez'], ['N10', 'Acute pyelonephritis', 'High fever and flank pain', 'martinez']],
  };
  const inpatients: { pt: any; visit: any; code: string }[] = [];
  const admitPatient = async (pt: any, code: string, dx: [string, string, string, string], admitted: Date, bed?: string) => {
    const doc = DOC[dx[3]];
    const visit = await addVisit({ pt, doctor: doc, type: 'IPD', when: admitted, ward: ward[code], bed: takeBed(code, bed), complaint: dx[2], status: 'open' });
    await addVitals(visit, pt, U['nurse.cooper'].user_id, plus(admitted, 25), vitalsFor(pt, code === 'ICU' ? { hr: int(104, 122), spo2: int(89, 93), rr: int(22, 28), bp: `${int(92, 104)}/${int(56, 64)}` } : { t: 38.1 + rnd() * 0.7, hr: int(96, 110) }));
    await addVitals(visit, pt, U['nurse.cooper'].user_id, at(TODAY, `0${int(6, 8)}:${pad(int(0, 59))}`), vitalsFor(pt, code === 'ICU' ? { spo2: int(93, 96), hr: int(88, 100) } : {}));
    await addNote(visit, doc, plus(admitted, 70), [dx[2], 'Admission H&P documented. Labs and imaging reviewed.', `${dx[1]} (${dx[0]})`, code === 'SRU' ? 'Post-op pathway: early mobilization, multimodal analgesia, advance diet as tolerated.' : 'Admit. IV therapy per orders, telemetry, daily labs.']);
    await mk(CarePlan, { visit_id: visit.visit_id, author_user_id: (code === 'ICU' ? U['nurse.cooper'] : U['nurse.miller']).user_id, goal: code === 'SRU' ? 'Pain ≤ 4/10, ambulate 3× daily, no surgical-site infection' : code === 'PED' ? 'Adequate hydration and SpO2 ≥ 94% on room air' : 'Hemodynamic stability and oxygen saturation ≥ 92%',
      interventions: 'Vitals q4h, strict intake/output, fall precautions, reassess pain each shift, patient/family education.', status: 'active' }, plus(admitted, 90));
    if (!(pt.spec.problems ?? []).some((p: any) => p[0] === dx[0])) await mk(ProblemListItem, { patient_id: pt.patient_id, icd10_code: dx[0], description: dx[1], status: 'active', onset_date: localDate(admitted), recorded_by: doc.user_id }, admitted);
    await sequelize.query(`UPDATE patient SET category = 'IPD' WHERE patient_id = :id`, { replacements: { id: pt.patient_id } });
    inpatients.push({ pt, visit, code });
    return visit;
  };

  // featured inpatients
  const andersonVisit = await admitPatient(P.anderson, 'ICU', ['J44.1', 'Chronic obstructive pulmonary disease with (acute) exacerbation', 'Worsening dyspnea, SpO2 84% on arrival', 'chen'], at(day(-2), '04:40'), 'ICU-02');
  const davisVisit = await admitPatient(P.davis, 'GMW', ['I50.33', 'Acute on chronic diastolic (congestive) heart failure', 'Dyspnea on exertion, 3 kg weight gain, bilateral leg edema', 'vance'], at(day(-3), '19:15'), 'GMW-07');
  const mooreVisit = await admitPatient(P.moore, 'GMW', ['G45.9', 'Transient cerebral ischemic attack, unspecified', 'Transient right-sided weakness and word-finding difficulty', 'nair'], at(day(-1), '21:05'), 'GMW-12');
  const walkerVisit = await admitPatient(P.walker, 'PED', ['J18.9', 'Pneumonia, unspecified organism', 'Fever 102.6°F, cough and fast breathing', 'martinez'], at(day(-1), '16:20'), 'PED-04');
  // generated inpatients to reach realistic occupancy
  const target: Record<string, number> = { ICU: 8, GMW: 18, SRU: 11, PED: 7 };
  const featuredIn: Record<string, number> = { ICU: 2, GMW: 2, SRU: 0, PED: 1 }; // Whitfield (ICU) is admitted with today's ED visit below
  for (const code of Object.keys(target)) {
    for (let i = 0; i < target[code] - featuredIn[code]; i++) {
      const r = randomPerson(code === 'PED' ? { minAge: 0, maxAge: 15 } : { minAge: code === 'SRU' ? 28 : 40, maxAge: 90 });
      const dx = pick(IP_DX[code].filter((x) => code !== 'PED' || x[0] !== 'J21.9' || r.age <= 2));
      const pt = await addPatient({ name: r.name, dob: r.dob, g: r.g as any, ht: r.ht, wt: r.wt, cat: 'IPD', home: dx[3] });
      const v = await admitPatient(pt, code, dx, at(day(-int(code === 'SRU' ? 1 : 1, code === 'GMW' ? 7 : 4)), `${pad(int(0, 23))}:${pad(int(0, 59))}`));
      if (chance(0.6)) await addLab(v, DOC[dx[3]], pick(['CBC panel', 'Basic metabolic panel']), at(TODAY, '05:30'), chance(0.7) ? 'completed' : 'in_progress', { priority: 'routine', mode: chance(0.35) ? 'abnormal' : 'normal', tatMin: int(90, 200) });
    }
  }

  /* ================= TODAY ================= */
  console.log('Building today’s schedule, queue and work lists…');
  const q: Record<number, number> = {}; const qn = (doc: any) => (q[doc.user_id] = (q[doc.user_id] ?? 0) + 1);
  const notifs: [string, string, string, string, string, Date, boolean][] = []; // user, type, message, link, priority, when, read

  // 1) James Whitfield — ED chest pain → NSTEMI → ICU (Dr. Jenkins, then Dr. Vance)
  const wfArr = rel(-330);
  const wfAppt = await addAppt({ pt: P.whitfield, doctor: DOC.jenkins, when: wfArr, status: 'completed', walkIn: true, triage: 'emergency', checkedIn: wfArr, queue: qn(DOC.jenkins), reason: 'Substernal chest pressure radiating to left arm × 2 h, diaphoresis' });
  const wfEd = await addVisit({ pt: P.whitfield, doctor: DOC.jenkins, type: 'Emergency', when: plus(wfArr, 4), appt: wfAppt, complaint: 'Substernal chest pressure radiating to the left arm, diaphoresis', status: 'completed' });
  await addVitals(wfEd, P.whitfield, U['nurse.miller'].user_id, plus(wfArr, 6), { bp: '158/94', hr: 104, t: 36.9, spo2: 94, rr: 22, wt: 92 });
  const trop = await addLab(wfEd, DOC.jenkins, 'Troponin I', plus(wfArr, 10), 'completed', { priority: 'stat', tatMin: 48, custom: { value: '2.84 ng/mL', text: 'Troponin I: 2.84 ng/mL — reference ≤ 0.04 ng/mL (CRITICAL). Called to Dr. Jenkins, read-back verified.', abnormal: true, critical: true } });
  const wfCmp = await addLab(wfEd, DOC.jenkins, 'Comprehensive metabolic panel', plus(wfArr, 10), 'completed', { priority: 'stat', mode: 'normal', tatMin: 62 });
  const wfCbc = await addLab(wfEd, DOC.jenkins, 'CBC panel', plus(wfArr, 10), 'completed', { priority: 'stat', mode: 'normal', tatMin: 41 });
  const wfCxr = await addLab(wfEd, DOC.jenkins, 'Chest X-ray, 2 views', plus(wfArr, 12), 'completed', { priority: 'stat', tatMin: 38, custom: { value: 'No acute process', text: 'FINDINGS: Lungs clear. Mild cardiomegaly. No pulmonary edema, effusion or pneumothorax.\nIMPRESSION: No acute cardiopulmonary process.', abnormal: false, critical: false } });
  await mk(MedicationAdministration, { visit_id: wfEd.visit_id, administered_by: U['nurse.miller'].user_id, medicine_name: 'Aspirin 81 mg', dose_given: '324 mg chewed', route: 'PO', administered_at: plus(wfArr, 9), notes: 'Per ACS protocol' }, plus(wfArr, 9));
  await mk(MedicationAdministration, { visit_id: wfEd.visit_id, administered_by: U['nurse.miller'].user_id, medicine_name: 'Nitroglycerin 0.4 mg', dose_given: '0.4 mg', route: 'SL', administered_at: plus(wfArr, 11), notes: 'Pain 7/10 → 3/10' }, plus(wfArr, 11));
  await addNote(wfEd, DOC.jenkins, plus(wfArr, 75), ['68M with CAD s/p LAD stent (2019) presenting with 2 h substernal pressure radiating to L arm with diaphoresis. Penicillin allergy.', 'BP 158/94, HR 104, SpO2 94% RA. ECG: 1.5 mm ST depression V4–V6. Troponin I 2.84 ng/mL (critical).', 'Non-ST elevation myocardial infarction (I21.4)', 'Aspirin 324 mg given, enoxaparin 1 mg/kg SC, atorvastatin 80 mg. Cardiology (Dr. Vance) consulted. Admit to ICU, cath lab in AM.']);
  const ref1 = await mk(Referral, { visit_id: wfEd.visit_id, referred_by: DOC.jenkins.user_id, referred_to: DOC.vance.full_name, referred_to_user_id: DOC.vance.user_id, specialty: 'Cardiology', reason: 'NSTEMI — troponin I 2.84 ng/mL, lateral ST depression. Requesting cardiology evaluation and cath lab scheduling.', status: 'sent' }, plus(wfArr, 70));
  const wfIcu = await addVisit({ pt: P.whitfield, doctor: DOC.vance, type: 'IPD', when: plus(wfArr, 150), ward: ward.ICU, bed: takeBed('ICU', 'ICU-03'), complaint: 'NSTEMI — admitted from ED for monitoring and heparin/enoxaparin', status: 'open' });
  inpatients.push({ pt: P.whitfield, visit: wfIcu, code: 'ICU' });
  await addVitals(wfIcu, P.whitfield, U['nurse.cooper'].user_id, rel(-60), { bp: '132/82', hr: 86, t: 36.8, spo2: 97, rr: 16, wt: 92 });
  const wfRx = await addRx(wfIcu, DOC.vance, plus(wfArr, 165), [['Aspirin', '81 mg', 'once daily', 'ongoing', 30], ['Atorvastatin', '80 mg (4 × 20 mg tablets)', 'once daily at bedtime', 'ongoing', 120], ['Metoprolol succinate', '25 mg (½ tablet)', 'once daily', 'ongoing', 15], ['Enoxaparin', '90 mg (1 mg/kg) SC', 'every 12 hours', '48 hours', 4, 'Hold 12 h before cath']], { status: 'signed' });
  await mk(MedicationAdministration, { visit_id: wfIcu.visit_id, prescription_item_id: wfRx.items[3].item.prescription_item_id, administered_by: U['nurse.cooper'].user_id, medicine_name: 'Enoxaparin 40 mg/0.4 mL', dose_given: '90 mg', route: 'SC', administered_at: rel(-120) }, rel(-120));
  await mk(CarePlan, { visit_id: wfIcu.visit_id, author_user_id: U['nurse.cooper'].user_id, goal: 'Chest-pain free, hemodynamically stable, NPO after midnight for cardiac catheterization', interventions: 'Continuous telemetry, serial troponin q6h, vitals q1h, bleeding precautions on enoxaparin.', status: 'active' }, rel(-110));
  await addLab(wfIcu, DOC.vance, 'Troponin I', rel(-45), 'collected', { priority: 'stat', instructions: 'Serial troponin, 6 h after first' });
  await addLab(wfIcu, DOC.vance, 'Lipid panel', rel(-90), 'in_progress', { priority: 'routine' });
  await addInvoice(P.whitfield, wfEd, plus(wfArr, 160), [
    { type: 'consultation', desc: 'Emergency department visit, high', price: 800, cpt: '99285', src: ['visit', wfEd.visit_id] }, { type: 'procedure', desc: 'Electrocardiogram (ECG) with interpretation', price: 75, cpt: '93000' },
    { type: 'lab', desc: 'Troponin I', price: num(trop.test.price), src: ['lab_order', trop.lab_order_id] }, { type: 'lab', desc: 'Comprehensive metabolic panel', price: num(wfCmp.test.price), src: ['lab_order', wfCmp.lab_order_id] },
    { type: 'lab', desc: 'CBC panel', price: num(wfCbc.test.price), src: ['lab_order', wfCbc.lab_order_id] }, { type: 'lab', desc: 'Chest X-ray, 2 views', price: num(wfCxr.test.price), cpt: '71046', src: ['lab_order', wfCxr.lab_order_id] },
    { type: 'procedure', desc: 'Routine venipuncture (blood draw)', price: 15, cpt: '36415' }], { copay: 0, claim: { status: 'submitted', codes: ['I21.4', 'I25.10', 'I10'] } });
  notifs.push(['dr.jenkins', 'critical_lab', `CRITICAL result for James Whitfield: Troponin I 2.84 ng/mL (ref ≤ 0.04)`, `/visits/${wfEd.visit_id}`, 'high', trop.completedAt, true]);
  notifs.push(['dr.vance', 'referral', 'New referral from Dr. Sarah Jenkins: James Whitfield — NSTEMI, cardiology evaluation requested', `/visits/${wfEd.visit_id}`, 'high', ref1.created_at, false]);

  // 2) William Anderson — ICU, critical potassium this afternoon
  const kOrder = await addLab(andersonVisit, DOC.chen, 'Potassium', rel(-150), 'completed', { priority: 'stat', tatMin: 44, forced: 6.7, mode: 'critical' });
  await addLab(andersonVisit, DOC.chen, 'Basic metabolic panel', at(TODAY, '05:15'), 'completed', { priority: 'routine', mode: 'abnormal', tatMin: 110 });
  await addLab(andersonVisit, DOC.chen, 'Blood culture', at(day(-2), '05:10'), 'in_progress', { priority: 'urgent', instructions: 'Two sets, peripheral' });
  await addRx(andersonVisit, DOC.chen, at(day(-2), '06:30'), [['Prednisone', '40 mg', 'once daily', '5 days', 5], ['Azithromycin', '500 mg day 1, then 250 mg', 'once daily', '5 days', 6], ['Albuterol', '2.5 mg nebulized', 'every 4 hours', '5 days', 1]], { status: 'dispensed', dispensedAt: at(day(-2), '08:10') });
  await mk(MedicationAdministration, { visit_id: andersonVisit.visit_id, administered_by: U['nurse.cooper'].user_id, medicine_name: 'Prednisone 20 mg', dose_given: '40 mg', route: 'PO', administered_at: at(TODAY, '08:00') }, at(TODAY, '08:00'));
  notifs.push(['dr.chen', 'critical_lab', 'CRITICAL result for William Anderson: Potassium 6.7 mmol/L (ref 3.5–5.1)', `/visits/${andersonVisit.visit_id}`, 'high', kOrder.completedAt, false]);

  // 3) Christopher Evans — appendectomy, discharged from Surgical Recovery today
  const evAdmit = at(day(-2), '03:10');
  const evVisit = await addVisit({ pt: P.evans, doctor: DOC.whitaker, type: 'IPD', when: evAdmit, ward: ward.SRU, bed: 'SRU-05', complaint: 'RLQ abdominal pain, fever, anorexia — CT: acute appendicitis', status: 'discharged', discharged: rel(-240) });
  await addVitals(evVisit, P.evans, U['nurse.miller'].user_id, plus(evAdmit, 15), { bp: '132/84', hr: 108, t: 38.4, spo2: 98, rr: 18, wt: 82 });
  await addVitals(evVisit, P.evans, U['nurse.cooper'].user_id, at(TODAY, '07:10'), { bp: '122/76', hr: 74, t: 36.8, spo2: 99, rr: 14, wt: 82 });
  const evCbc = await addLab(evVisit, DOC.whitaker, 'CBC panel', plus(evAdmit, 20), 'completed', { priority: 'stat', mode: 'abnormal', tatMin: 45 });
  const evCmp = await addLab(evVisit, DOC.whitaker, 'Comprehensive metabolic panel', plus(evAdmit, 20), 'completed', { priority: 'stat', mode: 'normal', tatMin: 52 });
  await addNote(evVisit, DOC.whitaker, plus(evAdmit, 300), ['36M with 18 h periumbilical pain migrating to RLQ, anorexia, fever.', 'T 38.4 °C, RLQ tenderness with rebound. WBC 13.8. CT: dilated appendix 11 mm with periappendiceal stranding.', 'Acute appendicitis (K35.80)', 'Laparoscopic appendectomy performed — uncomplicated, non-perforated. Cefazolin perioperative.']);
  await mk(DischargeSummary, { visit_id: evVisit.visit_id, doctor_user_id: DOC.whitaker.user_id, summary_text: 'Uncomplicated laparoscopic appendectomy on hospital day 1. Tolerating regular diet, pain controlled on oral analgesics, ambulating independently.', diagnosis: 'Acute appendicitis, non-perforated (K35.80)',
    discharge_medications: 'Acetaminophen 1000 mg every 6 h as needed; ibuprofen 400 mg every 8 h with food; ondansetron 4 mg every 8 h as needed.', follow_up_instructions: 'Post-op visit with Dr. Whitaker in 2 weeks. No lifting > 10 lb for 4 weeks. Return for fever > 101°F or wound redness.' }, rel(-240));
  const evRx = await addRx(evVisit, DOC.whitaker, rel(-250), [['Acetaminophen', '1000 mg', 'every 6 hours as needed', '5 days', 20], ['Ibuprofen', '400 mg', 'every 8 hours with food', '5 days', 15], ['Ondansetron', '4 mg', 'every 8 hours as needed for nausea', '3 days', 9]], { status: 'dispensed', dispensedAt: rel(-225) });
  await addInvoice(P.evans, evVisit, rel(-235), [
    { type: 'procedure', desc: 'Laparoscopic appendectomy', price: 6850, cpt: '44970' }, { type: 'procedure', desc: 'Anesthesia for intraperitoneal procedures, lower abdomen', price: 1450, cpt: '00840' },
    { type: 'consultation', desc: 'Initial hospital inpatient care, moderate', price: 300, cpt: '99222' }, { type: 'consultation', desc: 'Subsequent hospital inpatient care, moderate', price: 150, cpt: '99232' },
    { type: 'consultation', desc: 'Hospital discharge day management', price: 160, cpt: '99238', src: ['visit', evVisit.visit_id] }, { type: 'room', desc: 'Inpatient room and board, surgical recovery (per day)', price: 1200, qty: 2 },
    { type: 'lab', desc: 'CBC panel', price: num(evCbc.test.price), src: ['lab_order', evCbc.lab_order_id] }, { type: 'lab', desc: 'Comprehensive metabolic panel', price: num(evCmp.test.price), src: ['lab_order', evCmp.lab_order_id] },
    ...evRx.items.map((it: any) => ({ type: 'pharmacy', desc: `${it.med.generic_name} ${it.med.strength}`, price: num(it.med.unit_price), qty: it.qty, med: it.med, src: ['dispense', it.item.prescription_item_id] as [string, number] })),
  ], { copay: 250, claim: { status: 'submitted', codes: ['K35.80'] } });
  await mk(Appointment, { patient_id: P.evans.patient_id, doctor_user_id: DOC.whitaker.user_id, appointment_at: at(day(14 + (isWeekday(day(14)) ? 0 : 1)), '10:30'), duration_minutes: 20, status: 'scheduled', reason: 'Post-op check after laparoscopic appendectomy', triage_priority: 'routine', created_by: U['billing.taylor'].user_id });

  // 4) Maria Gonzalez — diabetes follow-up with Dr. Chen (completed)
  const mgAt = rel(-300); const mgAppt = await addAppt({ pt: P.gonzalez, doctor: DOC.chen, when: mgAt, status: 'completed', checkedIn: plus(mgAt, -12), queue: qn(DOC.chen), reason: 'Diabetes and blood pressure follow-up', duration: 20 });
  const mgVisit = await addVisit({ pt: P.gonzalez, doctor: DOC.chen, type: 'OPD', when: plus(mgAt, 4), appt: mgAppt, complaint: 'Diabetes follow-up; fasting sugars 160–210', status: 'completed' });
  await addVitals(mgVisit, P.gonzalez, U['nurse.miller'].user_id, plus(mgAt, 6), { bp: '142/88', hr: 78, t: 36.8, spo2: 98, rr: 16, wt: 84 });
  const mgA1c = await addLab(mgVisit, DOC.chen, 'Hemoglobin A1c', plus(mgAt, 18), 'completed', { tatMin: 95, forced: 8.4, mode: 'abnormal' });
  const mgCmp = await addLab(mgVisit, DOC.chen, 'Comprehensive metabolic panel', plus(mgAt, 18), 'in_progress');
  await addNote(mgVisit, DOC.chen, plus(mgAt, 25), ['55F T2DM, HTN. Fasting glucose 160–210. Taking metformin consistently; missed insulin doses on night shifts. Spanish-speaking, interpreter used.', 'BP 142/88, BMI 32.8. Monofilament intact bilaterally. HbA1c 8.4% (prior 7.6%).', 'Type 2 diabetes mellitus with hyperglycemia (E11.65); essential hypertension (I10)', 'Insulin glargine 24 units nightly (clarified with pharmacy), metformin 1000 mg BID. Diabetes education referral. Recheck HbA1c in 3 months.'], true, 90);
  const mgRx = await addRx(mgVisit, DOC.chen, plus(mgAt, 28), [['Metformin', '1000 mg (2 × 500 mg)', 'twice daily with meals', '90 days', 360], ['Insulin glargine', '24 units', 'once daily at bedtime', '30 days', 3, 'Corrected from 40 units BID after pharmacist clarification']], { status: 'dispensed', dispensedAt: rel(-150) });
  await addInvoice(P.gonzalez, mgVisit, plus(mgAt, 40), [
    { type: 'consultation', desc: EM_EST.mod[1], price: EM_EST.mod[2], cpt: EM_EST.mod[0], src: ['visit', mgVisit.visit_id] }, { type: 'lab', desc: 'Hemoglobin A1c', price: num(mgA1c.test.price), cpt: '83036', src: ['lab_order', mgA1c.lab_order_id] },
    { type: 'lab', desc: 'Comprehensive metabolic panel', price: num(mgCmp.test.price), cpt: '80053', src: ['lab_order', mgCmp.lab_order_id] }, { type: 'procedure', desc: 'Routine venipuncture (blood draw)', price: 15, cpt: '36415' },
    ...mgRx.items.map((it: any) => ({ type: 'pharmacy', desc: `${it.med.generic_name} ${it.med.strength}`, price: num(it.med.unit_price), qty: it.qty, med: it.med, src: ['dispense', it.item.prescription_item_id] as [string, number] })),
  ], { copay: 30, claim: { status: 'submitted', codes: ['E11.65', 'I10'] } });
  notifs.push(['dr.chen', 'lab_result', 'Result ready for Maria Gonzalez: Hemoglobin A1c 8.4 % (H)', `/visits/${mgVisit.visit_id}`, 'normal', mgA1c.completedAt, true]);

  // 5) David Kim — migraine follow-up with Dr. Nair (completed; sumatriptan awaiting pickup)
  const dkAt = rel(-270); const dkAppt = await addAppt({ pt: P.kim, doctor: DOC.nair, when: dkAt, status: 'completed', checkedIn: plus(dkAt, -9), queue: qn(DOC.nair), reason: 'Migraine follow-up — increased frequency', duration: 30 });
  const dkVisit = await addVisit({ pt: P.kim, doctor: DOC.nair, type: 'OPD', when: plus(dkAt, 6), appt: dkAppt, complaint: 'Migraines 6–8 days/month despite lifestyle changes', status: 'completed' });
  await addVitals(dkVisit, P.kim, U['nurse.miller'].user_id, plus(dkAt, 8), vitalsFor(P.kim));
  await addNote(dkVisit, DOC.nair, plus(dkAt, 30), ['50M, migraine without aura, now 6–8 headache days/month. No red-flag features. Anxiety stable on sertraline.', 'Neuro exam non-focal. Fundi normal.', 'Migraine without aura, not intractable (G43.909)', 'Sumatriptan 50 mg abortive. Headache diary. Discuss preventive therapy at follow-up in 8 weeks.'], true, 56);
  const dkRx = await addRx(dkVisit, DOC.nair, plus(dkAt, 32), [['Sumatriptan', '50 mg', 'at migraine onset, may repeat once after 2 hours', '30 days', 9, 'Max 200 mg/day']], { status: 'signed' });
  await addInvoice(P.kim, dkVisit, plus(dkAt, 45), [{ type: 'consultation', desc: EM_EST.mod[1], price: EM_EST.mod[2], cpt: EM_EST.mod[0], src: ['visit', dkVisit.visit_id] }], { copay: 50, claim: { status: 'submitted', codes: ['G43.909'] } });

  // 6) Daniel Garcia — walk-in ankle sprain, Dr. Okafor, self-pay (completed, paid)
  const dgAt = rel(-240); const dgAppt = await addAppt({ pt: P.garcia, doctor: DOC.okafor, when: dgAt, status: 'completed', walkIn: true, triage: 'urgent', checkedIn: dgAt, queue: qn(DOC.okafor), reason: 'Rolled right ankle playing soccer — swelling, painful to bear weight' });
  const dgVisit = await addVisit({ pt: P.garcia, doctor: DOC.okafor, type: 'OPD', when: plus(dgAt, 14), appt: dgAppt, complaint: 'Right ankle inversion injury', status: 'completed' });
  await addVitals(dgVisit, P.garcia, U['nurse.miller'].user_id, plus(dgAt, 16), vitalsFor(P.garcia));
  await addNote(dgVisit, DOC.okafor, plus(dgAt, 40), ['31M inverted R ankle playing soccer this morning. Able to take 4 steps.', 'Lateral malleolus swelling and ATFL tenderness; no bony tenderness at posterior malleoli. X-ray: no fracture.', 'Sprain of right ankle, initial encounter (S93.401A)', 'RICE, lace-up ankle brace, ibuprofen 400 mg TID with food. PT exercises. Return if not improving in 2 weeks.']);
  const dgRx = await addRx(dgVisit, DOC.okafor, plus(dgAt, 42), [['Ibuprofen', '400 mg', 'every 8 hours with food', '10 days', 30]], { status: 'dispensed', dispensedAt: plus(dgAt, 70) });
  await mk(ProblemListItem, { patient_id: P.garcia.patient_id, icd10_code: 'S93.401A', description: 'Sprain of unspecified ligament of right ankle, initial encounter', status: 'active', onset_date: TODAY, recorded_by: DOC.okafor.user_id }, plus(dgAt, 40));
  await addInvoice(P.garcia, dgVisit, plus(dgAt, 60), [
    { type: 'consultation', desc: EM_NEW.low[1], price: EM_NEW.low[2], cpt: EM_NEW.low[0], src: ['visit', dgVisit.visit_id], discount: 15 }, { type: 'procedure', desc: 'X-ray ankle, complete, minimum 3 views', price: 95, cpt: '73610' },
    { type: 'service', desc: 'Lace-up ankle brace (DME)', price: 45, cpt: 'L1906' }, ...dgRx.items.map((it: any) => ({ type: 'pharmacy', desc: `${it.med.generic_name} ${it.med.strength}`, price: num(it.med.unit_price), qty: it.qty, med: it.med, src: ['dispense', it.item.prescription_item_id] as [string, number] })),
  ], { selfPay: { method: 'card', when: plus(dgAt, 72) }, notes: 'Self-pay — 15% prompt-pay discount on visit fee' });

  // 7) Megan Lewis — UTI, ED fast-track with Dr. Jenkins (completed)
  const mlAt = rel(-200); const mlAppt = await addAppt({ pt: P.lewis, doctor: DOC.jenkins, when: mlAt, status: 'completed', walkIn: true, triage: 'urgent', checkedIn: mlAt, queue: qn(DOC.jenkins), reason: 'Dysuria, frequency and suprapubic pain × 3 days' });
  const mlVisit = await addVisit({ pt: P.lewis, doctor: DOC.jenkins, type: 'Emergency', when: plus(mlAt, 18), appt: mlAppt, complaint: 'Dysuria and urinary frequency', status: 'completed' });
  await addVitals(mlVisit, P.lewis, U['nurse.miller'].user_id, plus(mlAt, 20), { bp: '118/74', hr: 92, t: 37.6, spo2: 99, rr: 16, wt: 58 });
  const mlUa = await addLab(mlVisit, DOC.jenkins, 'Urinalysis', plus(mlAt, 25), 'completed', { priority: 'urgent', mode: 'abnormal', tatMin: 40 });
  const mlHcg = await addLab(mlVisit, DOC.jenkins, 'hCG, urine (pregnancy test)', plus(mlAt, 25), 'completed', { priority: 'urgent', tatMin: 30 });
  const mlCx = await addLab(mlVisit, DOC.jenkins, 'Urine culture', plus(mlAt, 25), 'in_progress', { priority: 'routine' });
  await addNote(mlVisit, DOC.jenkins, plus(mlAt, 55), ['33F, 3 days dysuria, frequency, suprapubic pain. No flank pain or vomiting. Sulfa allergy (hives).', 'T 37.6 °C, no CVA tenderness. UA: LE 2+, nitrite +, WBC 25–50/hpf. Urine hCG negative.', 'Acute cystitis / UTI (N39.0)', 'Nitrofurantoin 100 mg BID × 5 days (avoid TMP-SMX — sulfa allergy). Culture pending; will call if resistant.']);
  const mlRx = await addRx(mlVisit, DOC.jenkins, plus(mlAt, 58), [['Nitrofurantoin', '100 mg', 'every 12 hours with food', '5 days', 10]], { status: 'dispensed', dispensedAt: plus(mlAt, 85) });
  await addInvoice(P.lewis, mlVisit, plus(mlAt, 80), [
    { type: 'consultation', desc: 'Emergency department visit, moderate', price: 350, cpt: '99283', src: ['visit', mlVisit.visit_id] }, { type: 'lab', desc: 'Urinalysis', price: num(mlUa.test.price), cpt: '81001', src: ['lab_order', mlUa.lab_order_id] },
    { type: 'lab', desc: 'hCG, urine (pregnancy test)', price: num(mlHcg.test.price), cpt: '81025', src: ['lab_order', mlHcg.lab_order_id] }, { type: 'lab', desc: 'Urine culture', price: num(mlCx.test.price), cpt: '87086', src: ['lab_order', mlCx.lab_order_id] },
    ...mlRx.items.map((it: any) => ({ type: 'pharmacy', desc: `${it.med.generic_name} ${it.med.strength}`, price: num(it.med.unit_price), qty: it.qty, med: it.med, src: ['dispense', it.item.prescription_item_id] as [string, number] })),
  ], { copay: 75, claim: { status: 'submitted', codes: ['N39.0'] } });

  // 8) In consultation now
  const ecAt = rel(-35); const ecAppt = await addAppt({ pt: P.carter, doctor: DOC.chen, when: ecAt, status: 'in_progress', checkedIn: rel(-52), queue: qn(DOC.chen), reason: 'Asthma flare — wheeze and night cough × 4 days', triage: 'urgent', updated: rel(-12) });
  const ecVisit = await addVisit({ pt: P.carter, doctor: DOC.chen, type: 'OPD', when: rel(-12), appt: ecAppt, complaint: 'Wheeze, chest tightness, night cough; using albuterol every 3 hours', status: 'open' });
  await addVitals(ecVisit, P.carter, U['nurse.miller'].user_id, rel(-10), { bp: '124/78', hr: 104, t: 37.1, spo2: 93, rr: 22, wt: 61 });
  await addNote(ecVisit, DOC.chen, rel(-5), ['36F moderate persistent asthma, 4 days of wheeze after viral URI, albuterol q3h. Peanut anaphylaxis history.', 'SpO2 93%, RR 22, diffuse expiratory wheeze, speaking full sentences. Peak flow 62% of personal best.', 'Moderate persistent asthma with acute exacerbation (J45.41)', 'Nebulized albuterol in clinic, prednisone 40 mg × 5 days, recheck peak flow before discharge.'], false);
  await addLab(ecVisit, DOC.chen, 'CBC panel', rel(-4), 'ordered', { priority: 'urgent' });
  const rjAt = rel(-25); const rjAppt = await addAppt({ pt: P.johnson, doctor: DOC.vance, when: rjAt, status: 'in_progress', checkedIn: rel(-40), queue: qn(DOC.vance), reason: 'Lipid follow-up; exertional chest tightness climbing stairs', duration: 20, updated: rel(-8) });
  const rjVisit = await addVisit({ pt: P.johnson, doctor: DOC.vance, type: 'OPD', when: rel(-8), appt: rjAppt, complaint: 'Exertional chest tightness for 3 weeks', status: 'open' });
  await addVitals(rjVisit, P.johnson, U['nurse.miller'].user_id, rel(-7), { bp: '146/92', hr: 82, t: 36.7, spo2: 97, rr: 16, wt: 104 });
  // last week's lipid panel ordered by Dr. Chen (abnormal) on an earlier visit
  const rjPrior = await addVisit({ pt: P.johnson, doctor: DOC.chen, type: 'OPD', when: at(day(-6), '09:20'), complaint: 'Annual physical', status: 'completed' });
  await addLab(rjPrior, DOC.chen, 'Lipid panel', at(day(-6), '09:45'), 'completed', { mode: 'abnormal', tatMin: 420 });
  await mk(Referral, { visit_id: rjPrior.visit_id, referred_by: DOC.chen.user_id, referred_to: DOC.vance.full_name, referred_to_user_id: DOC.vance.user_id, specialty: 'Cardiology', reason: 'LDL 168 on statin, family history of premature CAD, new exertional chest tightness — please evaluate for stress testing.', status: 'accepted' }, at(day(-6), '10:05'));
  await mk(Referral, { visit_id: rjPrior.visit_id, referred_by: DOC.chen.user_id, referred_to: DOC.okafor.full_name, referred_to_user_id: DOC.okafor.user_id, specialty: 'Orthopedic Surgery', reason: 'Chronic right knee pain, failed 3 months of NSAIDs and physical therapy.', status: 'sent' }, at(day(-6), '10:08'));

  // 9) Waiting room (checked in, triaged)
  await addAppt({ pt: P.wright, doctor: DOC.jenkins, when: rel(-6), status: 'checked_in', walkIn: true, triage: 'emergency', checkedIn: rel(-6), queue: qn(DOC.jenkins), reason: 'Acute shortness of breath at rest, SpO2 89% at triage, bilateral leg swelling' });
  await addAppt({ pt: P.brown, doctor: DOC.jenkins, when: rel(-40), status: 'checked_in', walkIn: true, triage: 'routine', checkedIn: rel(-40), queue: qn(DOC.jenkins), reason: 'Laceration to right palm from kitchen knife, bleeding controlled; tetanus status unknown' });
  await addAppt({ pt: P.clark, doctor: DOC.vance, when: rel(-10), status: 'checked_in', triage: 'urgent', checkedIn: rel(-28), queue: qn(DOC.vance), reason: 'Palpitations and lightheadedness × 2 days', duration: 20 });
  await addAppt({ pt: P.thompson, doctor: DOC.okafor, when: rel(-22), status: 'checked_in', walkIn: true, triage: 'urgent', checkedIn: rel(-22), queue: qn(DOC.okafor), reason: 'Twisted right knee playing basketball — swelling, unable to bear weight' });
  await addAppt({ pt: P.nguyen, doctor: DOC.martinez, when: rel(5), status: 'checked_in', triage: 'routine', checkedIn: rel(-15), queue: qn(DOC.martinez), reason: 'Fever 101.8°F and right ear pain × 2 days' });
  await addAppt({ pt: P.wilson, doctor: DOC.chen, when: rel(-5), status: 'checked_in', triage: 'routine', checkedIn: rel(-18), queue: qn(DOC.chen), reason: 'Hypothyroidism follow-up — review TSH', duration: 20 });
  const pwPrior = await addVisit({ pt: P.wilson, doctor: DOC.chen, type: 'OPD', when: at(day(-5), '08:40'), complaint: 'Lab-only visit', status: 'completed' });
  await addLab(pwPrior, DOC.chen, 'TSH', at(day(-5), '08:45'), 'completed', { forced: 2.1, mode: 'normal', tatMin: 380 });

  // 10) Later today, plus a no-show and a cancellation
  await addAppt({ pt: P.robinson, doctor: DOC.martinez, when: rel(40), status: 'scheduled', reason: 'Type 1 diabetes — quarterly visit, CGM download', duration: 30 });
  await addAppt({ pt: P.mitchell, doctor: DOC.nair, when: rel(70), status: 'scheduled', reason: 'Migraine follow-up', duration: 20 });
  await addAppt({ pt: P.scott, doctor: DOC.vance, when: rel(95), status: 'scheduled', reason: 'New patient — elevated blood pressure readings at work', duration: 30 });
  const noShow = outpatients.filter((p) => p.home === 'chen' && p.age >= 18);
  await addAppt({ pt: noShow.length ? pick(noShow) : outpatients[outpatients.length - 1], doctor: DOC.chen, when: rel(-180), status: 'no_show', reason: 'Hypertension follow-up' });
  await addAppt({ pt: kidPool[0], doctor: DOC.martinez, when: rel(20), status: 'cancelled', reason: 'Cough and congestion', cancelled: 'Parent called — child feeling better' });

  // 11) Peds and ward work list items
  await addLab(walkerVisit, DOC.martinez, 'CBC panel', rel(-45), 'ordered', { priority: 'urgent' });
  await addLab(walkerVisit, DOC.martinez, 'Blood culture', at(day(-1), '16:50'), 'in_progress', { priority: 'urgent' });
  await addLab(walkerVisit, DOC.martinez, 'Chest X-ray, 2 views', at(day(-1), '16:40'), 'completed', { priority: 'urgent', mode: 'abnormal', tatMin: 55 });
  await addLab(davisVisit, DOC.vance, 'Basic metabolic panel', rel(-75), 'collected', { priority: 'routine', instructions: 'On IV furosemide — check potassium and creatinine' });
  await addLab(mooreVisit, DOC.nair, 'Lipid panel', at(TODAY, '06:10'), 'in_progress', { priority: 'routine' });
  await addLab(mooreVisit, DOC.nair, 'Hemoglobin A1c', rel(-30), 'ordered', { priority: 'routine' });
  await addRx(davisVisit, DOC.vance, rel(-95), [['Furosemide', '40 mg', 'twice daily', '3 days', 6], ['Potassium chloride', '20 mEq', 'once daily', '3 days', 3]], { status: 'signed' });

  // 12) A second discharge today (pneumonia, General Medical Ward), sized so today's billing looks like a real hospital day
  const billedSoFar = async () => num((await sequelize.query(`SELECT COALESCE(SUM(total),0) AS s FROM invoice WHERE issued_at >= :a AND issued_at < :b`, { replacements: { a: at(TODAY, '00:00'), b: at(day(1), '00:00') }, type: QueryTypes.SELECT }) as any[])[0].s);
  {
    const r = randomPerson({ minAge: 66, maxAge: 84 });
    const pt = await addPatient({ name: r.name, dob: r.dob, g: r.g as any, ht: r.ht, wt: r.wt, ins: 'medicare', home: 'chen', problems: [['J18.9', 'Pneumonia, unspecified organism', day(-4), 'resolved']] });
    const v = await addVisit({ pt, doctor: DOC.chen, type: 'IPD', when: at(day(-4), '14:20'), ward: ward.GMW, bed: 'GMW-21', complaint: 'Fever, productive cough, hypoxia', status: 'discharged', discharged: rel(-200) });
    await addVitals(v, pt, U['nurse.cooper'].user_id, at(day(-4), '14:40'), vitalsFor(pt, { t: 38.9, hr: 108, spo2: 90, rr: 24 }));
    const cxr = await addLab(v, DOC.chen, 'Chest X-ray, 2 views', at(day(-4), '15:00'), 'completed', { priority: 'stat', mode: 'abnormal', tatMin: 50 });
    const bc = await addLab(v, DOC.chen, 'Blood culture', at(day(-4), '15:00'), 'completed', { priority: 'urgent', mode: 'normal', tatMin: 5 * 1440 - 200 });
    await mk(DischargeSummary, { visit_id: v.visit_id, doctor_user_id: DOC.chen.user_id, summary_text: 'Community-acquired RLL pneumonia treated with ceftriaxone and azithromycin; afebrile > 48 h, SpO2 95% on room air.', diagnosis: 'Pneumonia, unspecified organism (J18.9)', discharge_medications: 'Cefpodoxime 200 mg BID × 3 days.', follow_up_instructions: 'PCP visit in 1 week; repeat chest X-ray in 6 weeks.' }, rel(-200));
    const fixed: Line[] = [{ type: 'consultation', desc: 'Initial hospital inpatient care, moderate', price: 300, cpt: '99222' }, { type: 'consultation', desc: 'Subsequent hospital inpatient care, moderate', price: 150, cpt: '99232', qty: 2 },
      { type: 'consultation', desc: 'Hospital discharge day management', price: 160, cpt: '99238', src: ['visit', v.visit_id] }, { type: 'lab', desc: 'Chest X-ray, 2 views', price: num(cxr.test.price), cpt: '71046', src: ['lab_order', cxr.lab_order_id] },
      { type: 'lab', desc: 'Blood culture', price: num(bc.test.price), cpt: '87040', src: ['lab_order', bc.lab_order_id] }, { type: 'pharmacy', desc: `Ceftriaxone ${MED.Ceftriaxone.strength}`, price: num(MED.Ceftriaxone.unit_price), qty: 4, med: MED.Ceftriaxone }];
    const fixedSum = fixed.reduce((s, l) => s + l.price * (l.qty ?? 1), 0);
    const days = Math.max(2, Math.min(6, Math.round((18400 - (await billedSoFar()) - fixedSum) / 1200)));
    await addInvoice(pt, v, rel(-190), [...fixed, { type: 'room', desc: 'Inpatient room and board, general ward (per day)', price: 1200, qty: days }], { copay: 0, claim: { status: 'submitted', codes: ['J18.9'] } });
  }

  // 13) Today's insurance remittance (ERA batch) — pays approved claims until today's collections look like a busy day
  const collectedSoFar = async () => num((await sequelize.query(`SELECT COALESCE(SUM(amount),0) AS s FROM payment WHERE paid_at >= :a AND paid_at < :b`, { replacements: { a: at(TODAY, '00:00'), b: at(day(1), '00:00') }, type: QueryTypes.SELECT }) as any[])[0].s);
  let collected = await collectedSoFar(); const COLLECT_TARGET = 14850;
  let rcptN = 0;
  for (const c of claimsToPay.sort((a, b) => b.approved - a.approved)) {
    if (collected >= COLLECT_TARGET - 40) break;
    if (collected + c.approved > COLLECT_TARGET + 150) continue;
    const when = rel(-int(200, 320) + rcptN++);
    await mk(Payment, { invoice_id: c.inv.invoice_id, amount: c.approved, payment_method: 'insurance', paid_at: when, receipt_number: `TMPR-${++tmpRcpt}`, reference: `ERA/EFT ${c.py.payer_id}-${int(100000, 999999)}`, received_by: U['billing.taylor'].user_id }, when);
    await c.claim.update({ status: 'paid' });
    collected += c.approved;
  }

  /* ---------- future schedule (next two weeks) ---------- */
  for (let off = 1; off <= 12; off++) {
    const d = day(off); if (!isWeekday(d)) continue;
    for (let i = 0; i < int(4, 8); i++) {
      const pt = chance(0.18) ? pick(kidPool) : pick(adultPool);
      const k = pt.age < 18 ? 'martinez' : pt.home ?? 'chen';
      if (k === 'jenkins') continue;
      const [, desc] = pick(DX[k]);
      await addAppt({ pt, doctor: DOC[k], when: at(d, `${pad(int(8, 16))}:${pick(['00', '20', '40'])}`), status: 'scheduled', reason: desc });
    }
  }

  /* ================= numbering, statuses ================= */
  await sequelize.query(`WITH o AS (SELECT invoice_id, extract(year FROM issued_at AT TIME ZONE :tz)::int AS y, ROW_NUMBER() OVER (PARTITION BY extract(year FROM issued_at AT TIME ZONE :tz) ORDER BY issued_at, invoice_id) AS n FROM invoice WHERE invoice_number LIKE 'TMP-%')
    UPDATE invoice i SET invoice_number = 'INV-' || o.y || '-' || lpad((o.n + COALESCE((SELECT MAX(split_part(invoice_number,'-',3)::int) FROM invoice x WHERE x.invoice_number LIKE 'INV-' || o.y || '-%'), 0))::text, 6, '0') FROM o WHERE o.invoice_id = i.invoice_id`, { replacements: { tz: TZ } });
  await sequelize.query(`WITH o AS (SELECT payment_id, extract(year FROM paid_at AT TIME ZONE :tz)::int AS y, ROW_NUMBER() OVER (PARTITION BY extract(year FROM paid_at AT TIME ZONE :tz) ORDER BY paid_at, payment_id) AS n FROM payment WHERE receipt_number LIKE 'TMPR-%')
    UPDATE payment p SET receipt_number = 'RCPT-' || o.y || '-' || lpad((o.n + COALESCE((SELECT MAX(split_part(receipt_number,'-',3)::int) FROM payment x WHERE x.receipt_number LIKE 'RCPT-' || o.y || '-%'), 0))::text, 6, '0') FROM o WHERE o.payment_id = p.payment_id`, { replacements: { tz: TZ } });
  await sequelize.query(`UPDATE invoice i SET status = CASE WHEN s.paid >= i.total - 0.005 THEN 'paid' WHEN s.paid > 0 THEN 'partially_paid' ELSE 'issued' END
    FROM (SELECT inv.invoice_id, COALESCE(SUM(p.amount),0) AS paid FROM invoice inv LEFT JOIN payment p ON p.invoice_id = inv.invoice_id GROUP BY inv.invoice_id) s WHERE s.invoice_id = i.invoice_id AND i.status NOT IN ('draft','void')`);
  await sequelize.query(`UPDATE prescription SET status = 'dispensed' WHERE status = 'signed' AND prescription_id IN (SELECT prescription_id FROM prescription_item GROUP BY prescription_id HAVING bool_and(dispensed_quantity >= COALESCE(quantity,0)) AND SUM(dispensed_quantity) > 0)`);

  /* ================= finance: expenses and budgets ================= */
  const EXP: [string, string, string, number, number][] = [ // department, category, description, min, max
    ['Outpatient Pharmacy', 'Pharmaceuticals', 'Wholesale drug order — McKesson', 6800, 14800], ['Pathology & Lab', 'Laboratory reagents', 'Chemistry analyzer reagents and controls', 2200, 5400],
    ['Emergency Medicine', 'Medical supplies', 'IV start kits, gloves, gauze, suture kits', 1800, 4200], ['General Surgery', 'Medical supplies', 'Laparoscopic trocars and staplers', 3500, 8200],
    ['Radiology', 'Equipment maintenance', 'CT scanner service contract — monthly', 4100, 4100], ['Administration', 'Utilities', 'Electric and natural gas', 9200, 12800],
    ['Administration', 'IT & software', 'EHR hosting, backups and security monitoring', 3200, 3200], ['Internal Medicine', 'Staffing (agency)', 'ICU travel nurse coverage', 7600, 11200],
    ['Pediatrics', 'Medical supplies', 'Pediatric nebulizer kits and spacers', 600, 1500], ['Cardiology', 'Equipment maintenance', 'Echo machine probe replacement', 2400, 5200],
    ['Orthopedics', 'Medical supplies', 'Splints, braces and casting material', 900, 2100], ['Neurology', 'Equipment maintenance', 'EEG system calibration', 750, 1400],
  ];
  for (let w = 0; w < 7; w++) for (const [d, cat, desc, lo, hi] of EXP) {
    if (cat === 'Utilities' || cat === 'IT & software' || desc.includes('monthly')) { if (w % 4) continue; }
    else if (!chance(0.55)) continue;
    const on = day(-(w * 7 + int(0, 5)));
    await mk(Expense, { department_id: dept[d].department_id, category: cat, description: desc, amount: r2(lo + rnd() * (hi - lo)), incurred_on: on, recorded_by: U.admin.user_id }, at(on, '15:00'));
  }
  const monthStart = TODAY.slice(0, 8) + '01'; const [yy, mm] = TODAY.split('-').map(Number); const monthEnd = new Date(Date.UTC(yy, mm, 0)).toISOString().slice(0, 10);
  const BUD: [string, string, number][] = [['Outpatient Pharmacy', 'Pharmaceuticals', 52000], ['Pathology & Lab', 'Laboratory reagents', 16000], ['Emergency Medicine', 'Medical supplies', 14000], ['General Surgery', 'Medical supplies', 22000],
    ['Administration', 'Utilities', 26000], ['Administration', 'IT & software', 9000], ['Internal Medicine', 'Staffing (agency)', 38000], ['Radiology', 'Equipment maintenance', 9000], ['Cardiology', 'Equipment maintenance', 7000]];
  for (const [d, cat, amount] of BUD) if (!(await Budget.count({ where: { department_id: dept[d].department_id, category: cat, period_start: monthStart } })))
    await Budget.create({ department_id: dept[d].department_id, category: cat, period_start: monthStart, period_end: monthEnd, amount });

  /* ================= messages ================= */
  const thread = async (msgs: [string, string, string, string, Date, boolean, any?, string?][]) => { // from, to, subject, body, when, read, patient, priority
    const id = crypto.randomUUID();
    for (const [from, to, subject, body, when, read, pt, priority] of msgs)
      await mk(Message, { sender_user_id: U[from].user_id, recipient_user_id: U[to].user_id, patient_id: pt?.patient_id ?? null, subject, body, read_at: read ? plus(when, int(2, 15)) : null, priority: priority ?? 'normal', thread_id: id }, when);
  };
  await thread([
    ['lab.brooks', 'dr.jenkins', 'CRITICAL: Troponin I — James Whitfield', `Critical value: Troponin I 2.84 ng/mL (ref ≤ 0.04) on James Whitfield, MRN ${P.whitfield.mrn}, collected in ED bay 6. Called to you at ${utcToLocal(trop.completedAt, TZ).time}, read-back verified.`, plus(trop.completedAt, 1), true, P.whitfield, 'urgent'],
    ['dr.jenkins', 'lab.brooks', 'Re: CRITICAL: Troponin I — James Whitfield', 'Acknowledged, thanks Kevin. Treating as NSTEMI — cardiology consulted, patient going to ICU. Please run serial troponin at 6 h.', plus(trop.completedAt, 9), true, P.whitfield],
  ]);
  await thread([
    ['dr.jenkins', 'dr.vance', 'Cardiology consult — NSTEMI in ED', `Marcus — 68M, CAD s/p LAD stent 2019, troponin I 2.84, 1.5 mm ST depression V4–V6. ASA/NTG given, enoxaparin started. PCN allergy. Admitting to ICU bed 3. Can you see him this afternoon?`, plus(trop.completedAt, 20), true, P.whitfield, 'urgent'],
    ['dr.vance', 'dr.jenkins', 'Re: Cardiology consult — NSTEMI in ED', 'Seen and examined. Agree with NSTEMI. Continue enoxaparin, high-intensity statin, metoprolol 25. Cath lab tomorrow 07:30 — NPO after midnight, hold enoxaparin 12 h prior.', plus(wfIcu.created_at, 40), false, P.whitfield],
  ]);
  await thread([
    ['pharm.green', 'dr.chen', 'Rx clarification needed — insulin glargine', `Dr. Chen, the new order for Maria Gonzalez (MRN ${P.gonzalez.mrn}) reads insulin glargine 40 units twice daily. Her previous dose was 24 units once at bedtime and glargine is normally once daily. Please confirm the intended dose before I dispense.`, rel(-235), true, P.gonzalez, 'urgent'],
    ['dr.chen', 'pharm.green', 'Re: Rx clarification needed — insulin glargine', 'Good catch, thank you Rachel — that was entered in error. Correct dose is 24 units once daily at bedtime. I have corrected the order.', rel(-210), true, P.gonzalez],
    ['pharm.green', 'dr.chen', 'Re: Rx clarification needed — insulin glargine', 'Corrected order verified and dispensed (3 pens). Counseled patient in Spanish on timing and hypoglycemia signs.', rel(-150), false, P.gonzalez],
  ]);
  await thread([
    ['lab.brooks', 'dr.chen', 'CRITICAL: Potassium 6.7 — William Anderson (ICU-02)', `Critical potassium 6.7 mmol/L on William Anderson, MRN ${P.anderson.mrn}. Specimen not hemolyzed. Called to Ashley Cooper RN in ICU at ${utcToLocal(kOrder.completedAt, TZ).time}.`, plus(kOrder.completedAt, 2), false, P.anderson, 'urgent'],
  ]);
  await thread([
    ['nurse.cooper', 'dr.vance', 'Linda Davis — weight up overnight', 'Linda Davis (GMW-07): weight up 1.8 kg since yesterday, new bibasilar crackles, SpO2 93% on 2 L. Urine output 600 mL/12 h on PO furosemide. Would you like to switch to IV?', rel(-130), true, P.davis],
    ['dr.vance', 'nurse.cooper', 'Re: Linda Davis — weight up overnight', 'Yes — furosemide 40 mg IV BID, strict I/O, daily weights, BMP this afternoon. Page me if SpO2 < 90%.', rel(-100), true, P.davis],
  ]);
  await thread([['billing.taylor', 'dr.whitaker', 'Operative note needed — Christopher Evans claim', `Hi Dr. Whitaker, UnitedHealthcare requires the operative report for CPT 44970 before we can submit the claim for Christopher Evans (MRN ${P.evans.mrn}). Could you sign the op note when you have a moment?`, rel(-60), false, P.evans]]);
  await thread([['superadmin', 'admin', 'HIPAA — failed sign-in alert review', 'Linda, the security monitor flagged 9 failed sign-ins from 185.220.101.47 (outside the US, known Tor exit node) against admin and billing accounts. The IP is not on the allowlist and no attempt succeeded. Please confirm with Jessica that she did not try to sign in from home, and let\'s review the alert in Compliance today.', rel(-80), true, null, 'urgent'],
    ['admin', 'superadmin', 'Re: HIPAA — failed sign-in alert review', 'Confirmed with Jessica — she was at her desk on the hospital network all morning and did not attempt a remote sign-in. IT has blocked 185.220.101.47 at the firewall. I will close the alert once you have reviewed the audit entries, and we will remind staff about phishing at Thursday\'s huddle.', rel(-45), false, null, 'urgent']]);
  await thread([['dr.jenkins', 'superadmin', 'EHR access for two agency ED nurses', 'Talha, two travel nurses start in the ED on Monday (12/14) on 13-week contracts. Could you create Nurse accounts for them in Emergency Medicine with MFA required? Their onboarding packets are with Linda Harper.', rel(-140), false]]);
  await thread([['dr.martinez', 'nurse.cooper', 'Ethan Walker — overnight plan', 'Ethan (PED-04) is on IV ampicillin. Please keep SpO2 ≥ 92% with nasal cannula, encourage fluids, and call me if fever > 39.5 °C or increasing work of breathing. Mom will stay overnight.', rel(-160), true, P.walker]]);
  // department-wide announcement (fan-out copies share one thread, like the app does)
  {
    const id = crypto.randomUUID(); const when = at(TODAY, '07:05');
    const recips: any[] = await User.findAll({ where: { department_id: [dept['Emergency Medicine'].department_id, dept['Internal Medicine'].department_id], status: 'active' } });
    for (const r of recips) if (r.user_id !== U.admin.user_id)
      await mk(Message, { sender_user_id: U.admin.user_id, recipient_user_id: r.user_id, department_id: dept['Emergency Medicine'].department_id, subject: 'Winter surge plan in effect', body: 'Respiratory-virus volumes are up 22% week over week. Effective today: GMW beds 21–24 open as overflow, ED boarding huddle at 11:00 and 19:00, and masking required in all patient areas.', read_at: chance(0.5) ? plus(when, int(30, 200)) : null, priority: 'normal', thread_id: id }, when);
  }

  /* ================= notifications ================= */
  notifs.push(['pharm.green', 'inventory_alert', '6 medicines are at or below their reorder level (insulin glargine, albuterol, azithromycin, ceftriaxone, ondansetron, nitroglycerin)', '/pharmacy/inventory', 'high', at(TODAY, '06:00'), false]);
  notifs.push(['pharm.green', 'inventory_alert', '1 batch has expired (cetirizine 10 mg) and 3 batches expire within 90 days', '/pharmacy/inventory', 'normal', at(TODAY, '06:00'), true]);
  notifs.push(['superadmin', 'security', '9 failed sign-ins from 185.220.101.47 in 15 minutes, against 3 account(s).', '/admin/compliance?tab=alerts', 'high', rel(-90), false]);
  notifs.push(['admin', 'security', '9 failed sign-ins from 185.220.101.47 in 15 minutes, against 3 account(s).', '/admin/compliance?tab=alerts', 'high', rel(-90), false]);
  notifs.push(['billing.taylor', 'payment_due', 'Insurance remittance posted today — review ERA batch and patient balances', '/billing', 'normal', rel(-190), true]);
  notifs.push(['nurse.cooper', 'critical_lab', 'CRITICAL result for William Anderson (ICU-02): Potassium 6.7 mmol/L', `/visits/${andersonVisit.visit_id}`, 'high', kOrder.completedAt, true]);
  notifs.push(['dr.martinez', 'lab_result', 'Result ready for Ethan Walker: Chest X-ray, 2 views — right lower lobe pneumonia', `/visits/${walkerVisit.visit_id}`, 'normal', at(day(-1), '17:40'), true]);
  for (const [user, type, message, link, priority, when, read] of notifs) await mk(Notification, { user_id: U[user].user_id, type, message, link, priority, is_read: read }, when);

  /* ================= security alerts + audit trail ================= */
  const ua = (b: string) => `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) ${b} Safari/537.36`;
  const audits: any[] = [];
  const log = (user: string | null, action: string, entity: string, when: Date, o: { id?: any; pt?: any; ok?: boolean; ip?: string; details?: any } = {}) =>
    audits.push({ user_id: user ? U[user].user_id : null, action, entity_type: entity, entity_id: o.id != null ? String(o.id) : null, patient_id: o.pt?.patient_id ?? null, ip_address: o.ip ?? `10.20.${int(1, 9)}.${int(10, 250)}`,
      user_agent: ua(pick(['Chrome/131.0.0.0', 'Edg/131.0.0.0'])), success: o.ok ?? true, details: o.details ?? null, created_at: when });
  const shiftStart: Record<string, string> = { 'dr.jenkins': '06:52', 'nurse.miller': '06:45', 'nurse.cooper': '06:58', 'lab.brooks': '06:30', 'rad.hughes': '07:02', 'frontdesk.lopez': '07:15', 'billing.taylor': '08:05', 'pharm.green': '07:40',
    'dr.chen': '07:48', 'dr.vance': '07:55', 'dr.martinez': '08:10', 'dr.okafor': '08:02', 'dr.nair': '08:20', 'dr.whitaker': '07:20', admin: '08:30', superadmin: '08:41' };
  for (const [u, t] of Object.entries(shiftStart)) { const w = at(TODAY, t); log(u, 'LOGIN_SUCCESS', 'User', w, { id: U[u].user_id, details: { remember_me: false } }); await U[u].update({ last_login_at: w }); }
  const badIp = '185.220.101.47'; const attackStart = rel(-100);
  [['administrator', null], ['root', null], ['admin', 'admin'], ['sysadmin', null], ['admin', 'admin'], ['billing.taylor', 'billing.taylor'], ['test', null], ['billing.taylor', 'billing.taylor'], ['administrator', null]].forEach(([ident, user], i) =>
    log(user, 'LOGIN_FAILED', 'User', plus(attackStart, i), { id: user ? U[user as string].user_id : null, ok: false, ip: badIp, details: user ? { reason: 'bad_password', attempts: i < 5 ? 1 : 2 } : { reason: 'unknown_account', identifier: ident } }));
  await mk(SecurityAlert, { rule: 'failed_logins', severity: 'high', ip_address: badIp, summary: `9 failed sign-ins from ${badIp} in 15 minutes, against 3 account(s).`,
    details: { attempts: 9, accounts: 3, note: 'Source IP outside the facility allowlist (known Tor exit node). No successful sign-in followed.' }, dedupe_key: `failed_logins:${badIp}:${localDate(attackStart)}T${utcToLocal(attackStart, TZ).time.slice(0, 2)}`, status: 'open' }, plus(attackStart, 12));
  const yesterday = day(-1);
  for (const [i, t] of ['02:11', '02:14', '02:19', '02:26'].entries()) log('nurse.cooper', 'PATIENT_VIEWED', 'Patient', at(yesterday, t), { id: inpatients[i].pt.patient_id, pt: inpatients[i].pt });
  await mk(SecurityAlert, { rule: 'after_hours', severity: 'low', user_id: U['nurse.cooper'].user_id, summary: `nurse.cooper opened 4 patient record(s) outside business hours (06:00–22:00) on ${yesterday}.`,
    details: { date: yesterday, patients: inpatients.slice(0, 4).map((x) => x.pt.patient_id), first_time: '02:11' }, dedupe_key: `after_hours:${U['nurse.cooper'].user_id}:${yesterday}`, status: 'acknowledged',
    reviewed_by: U.admin.user_id, reviewed_at: at(TODAY, '08:52'), review_notes: 'Covering ICU night shift (schedule swap approved 12/7). Records accessed were her assigned ICU patients — appropriate access.' }, at(yesterday, '02:40'));
  log('admin', 'SECURITY_ALERT_REVIEWED', 'SecurityAlert', at(TODAY, '08:52'), { details: { status: 'acknowledged', rule: 'after_hours' } });
  // record access during the day
  for (const [u, k, m] of [['dr.jenkins', 'whitfield', -320], ['nurse.miller', 'whitfield', -318], ['dr.vance', 'whitfield', -140], ['dr.chen', 'gonzalez', -296], ['pharm.green', 'gonzalez', -236], ['dr.nair', 'kim', -266],
    ['dr.okafor', 'garcia', -226], ['dr.jenkins', 'lewis', -182], ['dr.chen', 'anderson', -105], ['nurse.cooper', 'anderson', -108], ['dr.chen', 'carter', -12], ['dr.vance', 'johnson', -8], ['dr.whitaker', 'evans', -255], ['billing.taylor', 'evans', -62]] as [string, string, number][])
    log(u, 'PATIENT_VIEWED', 'Patient', rel(m), { id: P[k].patient_id, pt: P[k] });
  log('lab.brooks', 'LAB_RESULT_COMPLETED', 'LabResult', trop.completedAt, { id: trop.lab_order_id, pt: P.whitfield, details: { critical: true } });
  log('lab.brooks', 'LAB_RESULT_COMPLETED', 'LabResult', kOrder.completedAt, { id: kOrder.lab_order_id, pt: P.anderson, details: { critical: true } });
  log('dr.chen', 'PRESCRIPTION_SIGNED', 'Prescription', plus(mgAt, 28), { id: mgRx.rx.prescription_id, pt: P.gonzalez });
  log('pharm.green', 'PRESCRIPTION_DISPENSED', 'Prescription', rel(-150), { id: mgRx.rx.prescription_id, pt: P.gonzalez });
  log('dr.nair', 'PRESCRIPTION_SIGNED', 'Prescription', plus(dkAt, 32), { id: dkRx.rx.prescription_id, pt: P.kim });
  log('dr.whitaker', 'PATIENT_UPDATED', 'Visit', rel(-240), { id: evVisit.visit_id, pt: P.evans, details: { discharged: true } });
  log('frontdesk.lopez', 'WALK_IN_REGISTERED', 'Appointment', rel(-6), { pt: P.wright, details: { triage_priority: 'emergency' } });
  log('billing.taylor', 'PAYMENT_RECEIVED', 'Payment', rel(-170), { pt: P.garcia, details: { method: 'card' } });
  log('admin', 'REPORT_FINANCIAL', 'Report', at(TODAY, '09:10'), { details: { from: day(-29), to: TODAY, period: 'daily' } });
  await AuditLog.bulkCreate(audits);

  /* ================= summary ================= */
  const [s]: any = await sequelize.query(`SELECT
      (SELECT COUNT(*) FROM patient)::int AS patients, (SELECT COUNT(*) FROM appointment WHERE appointment_at >= :a AND appointment_at < :b)::int AS appts_today,
      (SELECT COUNT(*) FROM appointment WHERE status='checked_in' AND checked_in_at >= :a)::int AS waiting,
      (SELECT COUNT(*) FROM visit WHERE visit_type='IPD' AND status='open')::int AS inpatients, (SELECT SUM(bed_count) FROM ward)::int AS beds,
      (SELECT COUNT(*) FROM lab_order WHERE status IN ('ordered','collected','in_progress'))::int AS labs_pending,
      (SELECT COUNT(*) FROM pharmacy_inventory WHERE quantity_on_hand <= reorder_level)::int AS low_stock, (SELECT COUNT(*) FROM dispense)::int AS dispenses,
      (SELECT COUNT(*) FROM invoice)::int AS invoices, (SELECT COALESCE(SUM(total),0) FROM invoice WHERE issued_at >= :a AND issued_at < :b)::float AS billed_today,
      (SELECT COALESCE(SUM(amount),0) FROM payment WHERE paid_at >= :a AND paid_at < :b)::float AS collected_today,
      (SELECT COUNT(*) FROM invoice WHERE status IN ('issued','partially_paid') AND due_date < :today)::int AS overdue,
      (SELECT COUNT(*) FROM message)::int AS messages, (SELECT COUNT(*) FROM security_alert WHERE status='open')::int AS open_alerts`,
    { replacements: { a: at(TODAY, '00:00'), b: at(day(1), '00:00'), today: TODAY }, type: QueryTypes.SELECT });
  console.log('US demo data loaded:', s);
  console.log(`Staff sign-in: existing accounts keep their password; new accounts use ${process.env.DEMO_PASSWORD ? 'DEMO_PASSWORD' : 'Demo@2026!'}`);
})().catch((e) => { console.error(e); process.exitCode = 1; }).finally(() => sequelize.close());
