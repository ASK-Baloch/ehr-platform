import { Op } from 'sequelize';
import { DrugInteraction, Medicine, Patient, PatientAllergy, PatientMedication } from '../models';
import { ALLERGY_CLASS_MAP } from '../data/medicines';

export interface SafetyWarning {
  type: 'allergy' | 'interaction' | 'duplicate_therapy' | 'age_caution' | 'controlled' | 'dose';
  severity: 'critical' | 'major' | 'moderate' | 'info';
  message: string;
  medicine_ids: number[];
}

const ageYears = (dob: string) => { const d = new Date(dob + 'T00:00:00'), n = new Date(); let a = n.getFullYear() - d.getFullYear(); if (n < new Date(n.getFullYear(), d.getMonth(), d.getDate())) a--; return a; };
const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9 ]/g, ' ').trim();

/**
 * Prescription safety checks (F-031 allergy flags, F-039 clinical decision support, F-064 drug-drug interactions).
 * Checks each new medicine against the patient's allergies, against each other, and against the active medication list.
 */
export async function checkPrescription(patientId: number, medicineIds: number[], opts: { excludePatientMedicationIds?: number[] } = {}): Promise<SafetyWarning[]> {
  const warnings: SafetyWarning[] = [];
  const patient: any = await Patient.findByPk(patientId);
  const meds: any[] = await Medicine.findAll({ where: { medicine_id: { [Op.in]: medicineIds } } });
  const allergies: any[] = await PatientAllergy.findAll({ where: { patient_id: patientId } });
  const active: any[] = await PatientMedication.findAll({ where: { patient_id: patientId, status: 'active', medicine_id: { [Op.ne]: null },
    ...(opts.excludePatientMedicationIds?.length ? { patient_medication_id: { [Op.notIn]: opts.excludePatientMedicationIds } } : {}) }, include: [Medicine] });

  // Allergies: direct link, name match, or class match (e.g. "Penicillin" allergy vs amoxicillin).
  for (const m of meds) {
    for (const a of allergies) {
      const allergen = norm(a.allergen);
      const names = [m.generic_name, m.brand_name].filter(Boolean).map(norm);
      const classes = Object.entries(ALLERGY_CLASS_MAP).filter(([term]) => allergen.includes(term)).flatMap(([, c]) => c);
      const hit = (a.medicine_id && Number(a.medicine_id) === Number(m.medicine_id))
        || names.some((n) => n.includes(allergen) || allergen.includes(n.split(' ')[0]))
        || (m.drug_class && classes.includes(m.drug_class));
      if (hit) {
        const crossClass = m.drug_class === 'cephalosporin' && classes.includes('penicillin');
        warnings.push({ type: 'allergy', severity: a.is_critical || ['severe', 'life-threatening'].includes(a.severity) ? 'critical' : 'major', medicine_ids: [m.medicine_id],
          message: `${m.generic_name}: patient is allergic to ${a.allergen}${a.reaction ? ` (${a.reaction})` : ''}${crossClass ? ' — possible cross-reactivity' : ''}.` });
      }
    }
    // Penicillin allergy -> cephalosporin cross-reactivity (low but documented)
    if (m.drug_class === 'cephalosporin' && allergies.some((a) => norm(a.allergen).includes('penicillin') || norm(a.allergen).includes('amoxicillin'))
      && !warnings.some((w) => w.type === 'allergy' && w.medicine_ids.includes(m.medicine_id))) {
      warnings.push({ type: 'allergy', severity: 'moderate', medicine_ids: [m.medicine_id], message: `${m.generic_name}: penicillin allergy on file; cephalosporin cross-reactivity is possible.` });
    }
  }

  // Interactions among new + active medicines
  const pool = [...meds.map((m) => ({ id: Number(m.medicine_id), name: m.generic_name, src: 'new' })), ...active.map((a) => ({ id: Number(a.medicine_id), name: a.Medicine?.generic_name ?? a.name, src: 'active' }))];
  const ids = [...new Set(pool.map((p) => p.id))];
  if (ids.length > 1) {
    const rows: any[] = await DrugInteraction.findAll({ where: { medicine_a_id: { [Op.in]: ids }, medicine_b_id: { [Op.in]: ids } } });
    for (const r of rows) {
      const a = pool.find((p) => p.id === Number(r.medicine_a_id))!; const b = pool.find((p) => p.id === Number(r.medicine_b_id))!;
      if (a.src === 'active' && b.src === 'active') continue; // only flag combinations this prescription creates
      warnings.push({ type: 'interaction', severity: r.severity === 'contraindicated' ? 'critical' : r.severity === 'major' ? 'major' : 'moderate',
        medicine_ids: [a.id, b.id], message: `${a.name} + ${b.name}${a.src === 'active' || b.src === 'active' ? ' (current medication)' : ''}: ${r.severity}. ${r.description ?? ''}`.trim() });
    }
  }

  // Duplicate therapy (same class twice)
  for (const m of meds) {
    if (!m.drug_class) continue;
    const dupNew = meds.filter((x) => x.drug_class === m.drug_class && x.medicine_id !== m.medicine_id);
    const dupActive = active.filter((x) => x.Medicine?.drug_class === m.drug_class && Number(x.medicine_id) !== Number(m.medicine_id));
    if ((dupNew.length && m.medicine_id < dupNew[0].medicine_id) || dupActive.length) {
      const other = dupNew[0]?.generic_name ?? dupActive[0]?.Medicine?.generic_name;
      warnings.push({ type: 'duplicate_therapy', severity: 'moderate', medicine_ids: [m.medicine_id], message: `${m.generic_name} and ${other} are both ${m.drug_class.replace(/_/g, ' ')}s (duplicate therapy).` });
    }
    if (active.some((x) => Number(x.medicine_id) === Number(m.medicine_id))) warnings.push({ type: 'duplicate_therapy', severity: 'info', medicine_ids: [m.medicine_id], message: `${m.generic_name} is already on the active medication list.` });
  }

  // Age-based cautions
  const age = patient ? ageYears(patient.date_of_birth) : 30;
  for (const m of meds) {
    if (age < 18 && m.pediatric_caution) warnings.push({ type: 'age_caution', severity: 'major', medicine_ids: [m.medicine_id], message: `${m.generic_name}: use with caution in patients under 18 (age ${age}).` });
    if (age >= 65 && m.geriatric_caution) warnings.push({ type: 'age_caution', severity: 'moderate', medicine_ids: [m.medicine_id], message: `${m.generic_name}: potentially inappropriate in older adults (AGS Beers Criteria), age ${age}.` });
    if (m.is_controlled) warnings.push({ type: 'controlled', severity: 'info', medicine_ids: [m.medicine_id], message: `${m.generic_name} is a controlled substance. Check the state PDMP before prescribing.` });
  }
  return warnings;
}

/* ---------------- Vital signs (F-051, F-052, F-037) ---------------- */
type Limits = { low: number; high: number; critLow: number; critHigh: number };
export const VITAL_LIMITS: Record<'systolic' | 'diastolic' | 'temperature_c' | 'pulse_bpm' | 'spo2_percent' | 'respiratory_rate' | 'bmi', Limits> = {
  systolic: { low: 90, high: 140, critLow: 80, critHigh: 180 },
  diastolic: { low: 60, high: 90, critLow: 50, critHigh: 120 },
  temperature_c: { low: 35.5, high: 38.0, critLow: 35.0, critHigh: 40.0 },
  pulse_bpm: { low: 50, high: 100, critLow: 40, critHigh: 130 },
  spo2_percent: { low: 94, high: 101, critLow: 90, critHigh: 101 },
  respiratory_rate: { low: 12, high: 20, critLow: 8, critHigh: 30 },
  bmi: { low: 18.5, high: 30, critLow: 15, critHigh: 45 },
};
const PEDIATRIC_PULSE: [number, number, number][] = [[1, 100, 160], [3, 90, 150], [6, 80, 140], [12, 70, 120], [18, 60, 100]];

export function evaluateVitals(v: Record<string, any>, ageYearsVal: number) {
  const flags: Record<string, 'low' | 'high' | 'critical_low' | 'critical_high'> = {};
  const check = (key: keyof typeof VITAL_LIMITS, raw: unknown, limits: Limits = VITAL_LIMITS[key]) => {
    if (raw == null || raw === '') return;
    const value = Number(raw);
    if (isNaN(value)) return;
    if (value <= limits.critLow) flags[key] = 'critical_low';
    else if (value >= limits.critHigh) flags[key] = 'critical_high';
    else if (value < limits.low) flags[key] = 'low';
    else if (value > limits.high) flags[key] = 'high';
  };
  if (v.blood_pressure) {
    const [s, d] = String(v.blood_pressure).split('/').map(Number);
    if (ageYearsVal >= 18) { check('systolic', s); check('diastolic', d); }
  }
  check('temperature_c', v.temperature_c != null ? Number(v.temperature_c) : null);
  if (ageYearsVal < 18 && v.pulse_bpm != null) {
    const [, lo, hi] = PEDIATRIC_PULSE.find(([maxAge]) => ageYearsVal < maxAge) ?? PEDIATRIC_PULSE[PEDIATRIC_PULSE.length - 1];
    check('pulse_bpm', Number(v.pulse_bpm), { low: lo, high: hi, critLow: lo - 20, critHigh: hi + 30 });
  } else check('pulse_bpm', v.pulse_bpm);
  check('spo2_percent', v.spo2_percent);
  if (ageYearsVal >= 18) check('respiratory_rate', v.respiratory_rate);
  if (ageYearsVal >= 20) check('bmi', v.bmi != null ? Number(v.bmi) : null);
  return flags;
}

export const calcBmi = (weightKg?: number | null, heightCm?: number | null) =>
  weightKg && heightCm ? Math.round((weightKg / Math.pow(heightCm / 100, 2)) * 10) / 10 : null; // F-037
export { ageYears };
