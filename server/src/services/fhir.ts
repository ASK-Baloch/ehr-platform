import crypto from 'crypto';
import {
  ClinicalNote, EmergencyContact, FamilyMedicalHistory, Immunization, LabOrder, LabResult, LabTest, MedicalRecord, Medicine, Patient,
  PatientAllergy, PatientInsurance, PatientMedication, Prescription, PrescriptionItem, ProblemListItem, SurgicalHistory, User, Visit, VitalSign,
} from '../models';
import { config } from '../config';

/**
 * F-080 / UC-19: exports one patient's record as an HL7 FHIR R4 Bundle (type "collection").
 * Resources: Patient, RelatedPerson, Coverage, AllergyIntolerance, Condition, FamilyMemberHistory, Immunization,
 * Procedure, MedicationStatement, MedicationRequest, Encounter, Observation (vital signs + laboratory), DocumentReference.
 * Codes: ICD-10-CM, LOINC, RxNorm, CVX, CPT where the record holds them; otherwise text only.
 * The bundle passes the structural checks in validateBundle(); it is not certified against a US Core profile.
 */
const SYS = {
  icd10: 'http://hl7.org/fhir/sid/icd-10-cm', loinc: 'http://loinc.org', rxnorm: 'http://www.nlm.nih.gov/research/umls/rxnorm',
  cvx: 'http://hl7.org/fhir/sid/cvx', cpt: 'http://www.ama-assn.org/go/cpt', ucum: 'http://unitsofmeasure.org',
  actCode: 'http://terminology.hl7.org/CodeSystem/v3-ActCode', obsCat: 'http://terminology.hl7.org/CodeSystem/observation-category',
  interp: 'http://terminology.hl7.org/CodeSystem/v3-ObservationInterpretation', npi: 'http://hl7.org/fhir/sid/us-npi',
};
const uuid = (kind: string, id: unknown) => {
  const h = crypto.createHash('sha1').update(`ehr:${kind}:${id}`).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-${((parseInt(h[16], 16) & 3) | 8).toString(16)}${h.slice(17, 20)}-${h.slice(20, 32)}`;
};
const ref = (kind: string, id: unknown) => ({ reference: `urn:uuid:${uuid(kind, id)}` });
const iso = (d: any) => (d ? new Date(d).toISOString() : undefined);
const day = (d: any) => (d ? String(d).slice(0, 10) : undefined);
const clean = <T>(o: T): T => JSON.parse(JSON.stringify(o));

const VITALS: { field: string; code: string; display: string; unit: string; ucum: string }[] = [
  { field: 'temperature_c', code: '8310-5', display: 'Body temperature', unit: 'Cel', ucum: 'Cel' },
  { field: 'pulse_bpm', code: '8867-4', display: 'Heart rate', unit: '/min', ucum: '/min' },
  { field: 'spo2_percent', code: '59408-5', display: 'Oxygen saturation in Arterial blood by Pulse oximetry', unit: '%', ucum: '%' },
  { field: 'respiratory_rate', code: '9279-1', display: 'Respiratory rate', unit: '/min', ucum: '/min' },
  { field: 'weight_kg', code: '29463-7', display: 'Body weight', unit: 'kg', ucum: 'kg' },
  { field: 'height_cm', code: '8302-2', display: 'Body height', unit: 'cm', ucum: 'cm' },
  { field: 'bmi', code: '39156-5', display: 'Body mass index (BMI) [Ratio]', unit: 'kg/m2', ucum: 'kg/m2' },
  { field: 'head_circumference_cm', code: '9843-4', display: 'Head Occipital-frontal circumference', unit: 'cm', ucum: 'cm' },
];
const vitalCat = [{ coding: [{ system: SYS.obsCat, code: 'vital-signs', display: 'Vital Signs' }] }];
const GENDER: Record<string, string> = { male: 'male', female: 'female', other: 'other' };
const ENC_CLASS: Record<string, [string, string]> = { OPD: ['AMB', 'ambulatory'], IPD: ['IMP', 'inpatient encounter'], Emergency: ['EMER', 'emergency'] };
const RX_STATUS: Record<string, string> = { draft: 'draft', signed: 'active', partially_dispensed: 'active', dispensed: 'completed', cancelled: 'cancelled' };

export async function buildPatientBundle(patientId: number | string) {
  const p: any = await Patient.findByPk(patientId);
  if (!p) throw new Error('Patient not found');
  const pid = p.patient_id;
  const subject = ref('Patient', pid);
  const entries: any[] = [];
  const add = (kind: string, id: unknown, resource: any) => entries.push({ fullUrl: `urn:uuid:${uuid(kind, id)}`, resource: clean({ resourceType: kind, id: uuid(kind, id), ...resource }) });

  add('Patient', pid, {
    identifier: [{ use: 'usual', type: { coding: [{ system: 'http://terminology.hl7.org/CodeSystem/v2-0203', code: 'MR', display: 'Medical record number' }] }, system: `${config.appUrl}/identifiers/mrn`, value: p.mrn }],
    active: p.status === 'active',
    name: [{ use: 'official', text: p.full_name, family: p.full_name.split(' ').slice(-1)[0], given: p.full_name.split(' ').slice(0, -1) }],
    telecom: [p.phone && { system: 'phone', value: p.phone }, p.email && { system: 'email', value: p.email }].filter(Boolean),
    gender: GENDER[String(p.gender).toLowerCase()] ?? 'unknown',
    birthDate: day(p.date_of_birth),
    deceasedDateTime: iso(p.deceased_at),
    address: p.address_line1 ? [{ use: 'home', line: [p.address_line1, p.address_line2].filter(Boolean), city: p.city, state: p.state, postalCode: p.zip, country: 'US' }] : undefined,
    communication: p.preferred_language ? [{ language: { coding: [{ system: 'urn:ietf:bcp:47', code: p.preferred_language }] }, preferred: true }] : undefined,
  });

  for (const c of await EmergencyContact.findAll({ where: { patient_id: pid } }) as any[]) {
    add('RelatedPerson', `ec${c.contact_id}`, { patient: subject, relationship: [{ text: c.relationship }], name: [{ text: c.name }], telecom: [{ system: 'phone', value: c.phone }, c.email && { system: 'email', value: c.email }].filter(Boolean) });
  }
  for (const i of await PatientInsurance.findAll({ where: { patient_id: pid } }) as any[]) {
    add('Coverage', i.patient_insurance_id, {
      status: !i.valid_until || new Date(i.valid_until) >= new Date() ? 'active' : 'cancelled',
      subscriberId: i.policy_number, beneficiary: subject, relationship: i.subscriber_relationship ? { text: i.subscriber_relationship } : undefined,
      period: i.valid_until ? { end: day(i.valid_until) } : undefined, payor: [{ display: i.provider_name, identifier: i.payer_id ? { value: i.payer_id } : undefined }],
      class: i.group_number ? [{ type: { coding: [{ system: 'http://terminology.hl7.org/CodeSystem/coverage-class', code: 'group' }] }, value: i.group_number }] : undefined,
      order: i.is_primary ? 1 : 2,
    });
  }
  for (const a of await PatientAllergy.findAll({ where: { patient_id: pid }, include: [Medicine] }) as any[]) {
    add('AllergyIntolerance', a.patient_allergy_id, {
      clinicalStatus: { coding: [{ system: 'http://terminology.hl7.org/CodeSystem/allergyintolerance-clinical', code: 'active' }] },
      verificationStatus: { coding: [{ system: 'http://terminology.hl7.org/CodeSystem/allergyintolerance-verification', code: 'confirmed' }] },
      category: a.medicine_id ? ['medication'] : undefined,
      criticality: a.is_critical ? 'high' : 'low',
      code: { text: a.allergen, coding: a.Medicine?.rxnorm_code ? [{ system: SYS.rxnorm, code: a.Medicine.rxnorm_code, display: a.Medicine.generic_name }] : undefined },
      patient: subject,
      reaction: a.reaction ? [{ manifestation: [{ text: a.reaction }], severity: ['mild', 'moderate', 'severe'].includes(String(a.severity).toLowerCase()) ? String(a.severity).toLowerCase() : undefined }] : undefined,
    });
  }
  for (const c of await ProblemListItem.findAll({ where: { patient_id: pid } }) as any[]) {
    add('Condition', c.problem_id, {
      clinicalStatus: { coding: [{ system: 'http://terminology.hl7.org/CodeSystem/condition-clinical', code: c.status === 'resolved' ? 'resolved' : c.status === 'inactive' ? 'inactive' : 'active' }] },
      category: [{ coding: [{ system: 'http://terminology.hl7.org/CodeSystem/condition-category', code: 'problem-list-item' }] }],
      code: { coding: [{ system: SYS.icd10, code: c.icd10_code, display: c.description }], text: c.description },
      subject, onsetDateTime: day(c.onset_date), abatementDateTime: day(c.resolved_date), recordedDate: iso(c.created_at),
    });
  }
  for (const f of await FamilyMedicalHistory.findAll({ where: { patient_id: pid } }) as any[]) {
    add('FamilyMemberHistory', f.family_history_id, { status: 'completed', patient: subject, relationship: { text: f.relationship }, condition: [{ code: { text: f.condition_name }, note: f.notes ? [{ text: f.notes }] : undefined }] });
  }
  for (const im of await Immunization.findAll({ where: { patient_id: pid } }) as any[]) {
    add('Immunization', im.immunization_id, {
      status: 'completed', vaccineCode: { text: im.vaccine_name, coding: im.cvx_code ? [{ system: SYS.cvx, code: im.cvx_code }] : undefined },
      patient: subject, occurrenceDateTime: day(im.administered_at), lotNumber: im.lot_number ?? undefined,
      protocolApplied: im.dose_number ? [{ doseNumberPositiveInt: im.dose_number }] : undefined, note: im.notes ? [{ text: im.notes }] : undefined,
    });
  }
  for (const s of await SurgicalHistory.findAll({ where: { patient_id: pid } }) as any[]) {
    add('Procedure', s.surgery_id, { status: 'completed', subject, code: { text: s.procedure_name, coding: s.cpt_code ? [{ system: SYS.cpt, code: s.cpt_code }] : undefined }, performedDateTime: day(s.performed_on), location: s.facility ? { display: s.facility } : undefined });
  }
  for (const m of await PatientMedication.findAll({ where: { patient_id: pid }, include: [Medicine] }) as any[]) {
    add('MedicationStatement', m.patient_medication_id, {
      status: m.status === 'active' ? 'active' : m.status === 'stopped' ? 'stopped' : 'completed', subject,
      medicationCodeableConcept: { text: m.name, coding: m.Medicine?.rxnorm_code ? [{ system: SYS.rxnorm, code: m.Medicine.rxnorm_code }] : undefined },
      effectivePeriod: m.start_date || m.end_date ? { start: day(m.start_date), end: day(m.end_date) } : undefined,
      dosage: [{ text: [m.dosage, m.frequency].filter(Boolean).join(' ') || undefined }],
    });
  }

  const record: any = await MedicalRecord.findOne({ where: { patient_id: pid } });
  const visits: any[] = record ? await Visit.findAll({ where: { record_id: record.record_id }, include: [{ model: User, as: 'doctor', attributes: ['full_name', 'npi'] }], order: [['created_at', 'ASC']] }) : [];
  for (const v of visits) {
    const [code, display] = ENC_CLASS[v.visit_type] ?? ['AMB', 'ambulatory'];
    add('Encounter', v.visit_id, {
      status: v.status === 'open' ? 'in-progress' : 'finished', class: { system: SYS.actCode, code, display }, subject,
      participant: v.doctor ? [{ individual: { display: v.doctor.full_name, identifier: v.doctor.npi ? { system: SYS.npi, value: v.doctor.npi } : undefined } }] : undefined,
      period: { start: iso(v.admitted_at ?? v.created_at), end: iso(v.discharged_at ?? (v.status !== 'open' ? v.updated_at : undefined)) },
      reasonCode: v.chief_complaint ? [{ text: v.chief_complaint }] : undefined,
    });
    const encounter = ref('Encounter', v.visit_id);
    for (const vs of await VitalSign.findAll({ where: { visit_id: v.visit_id } }) as any[]) {
      const when = iso(vs.created_at);
      const bp = /^(\d{2,3})\/(\d{2,3})$/.exec(String(vs.blood_pressure ?? ''));
      if (bp) {
        add('Observation', `bp${vs.vital_id}`, {
          status: 'final', category: vitalCat, code: { coding: [{ system: SYS.loinc, code: '85354-9', display: 'Blood pressure panel with all children optional' }] }, subject, encounter, effectiveDateTime: when,
          component: [['8480-6', 'Systolic blood pressure', bp[1]], ['8462-4', 'Diastolic blood pressure', bp[2]]].map(([c, d, val]) => ({ code: { coding: [{ system: SYS.loinc, code: c, display: d }] }, valueQuantity: { value: Number(val), unit: 'mm[Hg]', system: SYS.ucum, code: 'mm[Hg]' } })),
        });
      }
      for (const def of VITALS) {
        if (vs[def.field] == null) continue;
        add('Observation', `${def.field}${vs.vital_id}`, { status: 'final', category: vitalCat, code: { coding: [{ system: SYS.loinc, code: def.code, display: def.display }] }, subject, encounter, effectiveDateTime: when, valueQuantity: { value: Number(vs[def.field]), unit: def.unit, system: SYS.ucum, code: def.ucum } });
      }
    }
    for (const o of await LabOrder.findAll({ where: { visit_id: v.visit_id, status: 'completed' }, include: [LabTest, LabResult] }) as any[]) {
      const r = o.LabResult; if (!r) continue;
      const n = Number(r.result_value);
      add('Observation', `lab${r.lab_result_id}`, {
        status: 'final', category: [{ coding: [{ system: SYS.obsCat, code: 'laboratory', display: 'Laboratory' }] }],
        code: { text: o.LabTest.test_name, coding: o.LabTest.loinc_code ? [{ system: SYS.loinc, code: o.LabTest.loinc_code, display: o.LabTest.test_name }] : undefined },
        subject, encounter, effectiveDateTime: iso(o.collected_at ?? o.ordered_at), issued: iso(r.completed_at),
        ...(r.result_value != null && r.result_value !== '' && !isNaN(n) ? { valueQuantity: { value: n, unit: o.LabTest.unit ?? undefined } } : { valueString: r.result_value ?? r.result_text ?? '' }),
        interpretation: r.is_critical ? [{ coding: [{ system: SYS.interp, code: 'AA', display: 'Critical abnormal' }] }] : r.is_abnormal ? [{ coding: [{ system: SYS.interp, code: 'A', display: 'Abnormal' }] }] : undefined,
        referenceRange: o.LabTest.reference_range ? [{ text: o.LabTest.reference_range }] : undefined,
        note: r.result_text && r.result_value ? [{ text: r.result_text }] : undefined,
      });
    }
    for (const rx of await Prescription.findAll({ where: { visit_id: v.visit_id }, include: [{ model: PrescriptionItem, as: 'items', include: [Medicine] }, { model: User, as: 'doctor', attributes: ['full_name', 'npi'] }] }) as any[]) {
      for (const it of rx.items) {
        add('MedicationRequest', it.prescription_item_id, {
          status: RX_STATUS[rx.status] ?? 'unknown', intent: 'order', subject, encounter, authoredOn: iso(rx.signed_at ?? rx.prescribed_at),
          requester: { display: rx.doctor?.full_name, identifier: rx.doctor?.npi ? { system: SYS.npi, value: rx.doctor.npi } : undefined },
          medicationCodeableConcept: { text: [it.Medicine.generic_name, it.Medicine.strength, it.Medicine.dosage_form].filter(Boolean).join(' '), coding: it.Medicine.rxnorm_code ? [{ system: SYS.rxnorm, code: it.Medicine.rxnorm_code }] : undefined },
          dosageInstruction: [{ text: [it.dosage, it.frequency, it.duration && `for ${it.duration}`, it.instructions].filter(Boolean).join(', ') }],
          dispenseRequest: it.quantity ? { quantity: { value: it.quantity } } : undefined,
        });
      }
    }
    for (const n of await ClinicalNote.findAll({ where: { visit_id: v.visit_id, status: 'final' }, include: [{ model: User, as: 'author', attributes: ['full_name'] }] }) as any[]) {
      const text = ['Subjective', n.subjective, 'Objective', n.objective, 'Assessment', n.assessment, 'Plan', n.plan].reduce((acc: string[], x, i, arr) => (i % 2 === 0 && arr[i + 1] ? [...acc, `${x}: ${arr[i + 1]}`] : acc), []).join('\n\n');
      add('DocumentReference', n.note_id, {
        status: 'current', docStatus: 'final', type: { coding: [{ system: SYS.loinc, code: '11506-3', display: 'Progress note' }], text: `${n.note_type} note` },
        subject, date: iso(n.finalized_at ?? n.updated_at), author: n.author ? [{ display: n.author.full_name }] : undefined,
        content: [{ attachment: { contentType: 'text/plain', data: Buffer.from(text, 'utf8').toString('base64') } }], context: { encounter: [encounter] },
      });
    }
  }

  const bundle = { resourceType: 'Bundle', id: crypto.randomUUID(), meta: { lastUpdated: new Date().toISOString() }, type: 'collection', timestamp: new Date().toISOString(), entry: entries };
  const problems = validateBundle(bundle);
  if (problems.length) throw Object.assign(new Error('FHIR export failed validation'), { problems });
  return bundle;
}

/** Structural checks against the FHIR R4 rules each resource type requires (cardinality 1..1 fields, reference targets). */
export function validateBundle(bundle: any): string[] {
  const problems: string[] = [];
  const REQUIRED: Record<string, string[]> = {
    Observation: ['status', 'code'], Condition: ['subject'], AllergyIntolerance: ['patient'], Immunization: ['status', 'vaccineCode', 'patient'],
    Procedure: ['status', 'subject'], MedicationStatement: ['status', 'subject'], MedicationRequest: ['status', 'intent', 'subject'],
    Encounter: ['status', 'class'], Coverage: ['status', 'beneficiary', 'payor'], FamilyMemberHistory: ['status', 'patient', 'relationship'],
    RelatedPerson: ['patient'], DocumentReference: ['status', 'content'],
  };
  if (bundle.resourceType !== 'Bundle' || !Array.isArray(bundle.entry)) return ['Not a Bundle'];
  const urls = new Set(bundle.entry.map((e: any) => e.fullUrl));
  if (urls.size !== bundle.entry.length) problems.push('Duplicate fullUrl in bundle');
  for (const e of bundle.entry) {
    const r = e.resource;
    if (!r?.resourceType || !r.id) { problems.push(`Entry ${e.fullUrl} has no resourceType/id`); continue; }
    for (const f of REQUIRED[r.resourceType] ?? []) if (r[f] == null) problems.push(`${r.resourceType}/${r.id} is missing ${f}`);
    if (r.resourceType === 'Observation' && !r.valueQuantity && r.valueString == null && !r.component) problems.push(`Observation/${r.id} has no value`);
    JSON.stringify(r, (_k, v) => { if (v && typeof v.reference === 'string' && v.reference.startsWith('urn:uuid:') && !urls.has(v.reference)) problems.push(`${r.resourceType}/${r.id} references a resource not in the bundle`); return v; });
  }
  return problems;
}
