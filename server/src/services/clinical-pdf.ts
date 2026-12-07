import PDFDocument from 'pdfkit';
import { Writable } from 'stream';
import { pdfFinish, pdfHeader, pdfKv, pdfSection, usDate } from './pdf';

const footer = (doc: PDFKit.PDFDocument) =>
  doc.moveDown(2).fontSize(8).fillColor('#666').text(`Generated ${new Date().toLocaleString('en-US')}. Contains protected health information (PHI). Handle according to HIPAA.`).fillColor('black');

function patientBlock(doc: PDFKit.PDFDocument, p: any) {
  pdfKv(doc, [['Patient', p.full_name], ['MRN', p.mrn], ['Date of birth', usDate(p.date_of_birth)], ['Gender', p.gender]]);
  const allergies = p.PatientAllergies ?? [];
  doc.font('Helvetica-Bold').text('Allergies: ', { continued: true }).font('Helvetica')
    .fillColor(allergies.some((a: any) => a.is_critical) ? '#b91c1c' : 'black')
    .text(allergies.length ? allergies.map((a: any) => `${a.allergen}${a.is_critical ? ' (critical)' : ''}`).join(', ') : 'NKDA').fillColor('black');
}

const medName = (m: any) => (m ? `${m.generic_name}${m.brand_name ? ` (${m.brand_name})` : ''}${m.strength ? ' ' + m.strength : ''}${m.dosage_form ? ' ' + m.dosage_form : ''}` : 'Unknown medicine');

/** F-032: printable / electronic prescription. */
export async function prescriptionPdf(rx: any, out: Writable) {
  const doc = new PDFDocument({ size: 'LETTER', margin: 50, info: { Title: `Prescription ${rx.prescription_id}` } });
  await pdfHeader(doc, 'Prescription');
  const p = rx.Visit.MedicalRecord.Patient;
  patientBlock(doc, p);
  pdfKv(doc, [['Prescription #', rx.prescription_id], ['Date', usDate(rx.signed_at ?? rx.prescribed_at)], ['Status', rx.status]]);
  pdfSection(doc, 'Rx');
  rx.items.forEach((it: any, i: number) => {
    doc.font('Helvetica-Bold').text(`${i + 1}. ${medName(it.Medicine)}`).font('Helvetica')
      .text(`   Sig: ${it.dosage}, ${it.frequency}${it.duration ? ' for ' + it.duration : ''}`);
    if (it.quantity != null) doc.text(`   Dispense: ${it.quantity}`);
    if (it.instructions) doc.text(`   Instructions: ${it.instructions}`);
    doc.moveDown(0.3);
  });
  pdfSection(doc, 'Prescriber');
  const d = rx.doctor ?? {};
  pdfKv(doc, [['Name', d.full_name], ['NPI', d.npi], ['License', d.license_number], ['Specialty', d.specialty]]);
  if (rx.e_signature) {
    pdfSection(doc, 'Electronic signature');
    doc.fontSize(9).font('Courier').text(rx.e_signature).font('Helvetica').fontSize(10);
  }
  footer(doc);
  await pdfFinish(doc, out);
}

/** 1.5.2 / F-038: referral letter with active problems and medications. */
export async function referralLetterPdf(r: any, problems: any[], meds: any[], out: Writable) {
  const doc = new PDFDocument({ size: 'LETTER', margin: 50, info: { Title: `Referral ${r.referral_id}` } });
  await pdfHeader(doc, 'Referral Letter');
  doc.text(usDate(r.created_at)).moveDown(0.5);
  doc.text(`To: ${r.referred_to}${r.specialty ? ` (${r.specialty})` : ''}`).moveDown(0.5);
  patientBlock(doc, r.Visit.MedicalRecord.Patient);
  pdfSection(doc, 'Reason for referral');
  doc.text(r.reason);
  if (r.follow_up_at) doc.moveDown(0.3).text(`Requested follow-up by ${usDate(r.follow_up_at)}`);
  pdfSection(doc, 'Active problems');
  if (!problems.length) doc.text('None recorded');
  for (const pr of problems) doc.text(`${pr.icd10_code} — ${pr.description}`);
  pdfSection(doc, 'Current medications');
  if (!meds.length) doc.text('None recorded');
  for (const m of meds) doc.text(`${m.name}${m.dosage ? ', ' + m.dosage : ''}${m.frequency ? ', ' + m.frequency : ''}`);
  pdfSection(doc, 'Referring physician');
  pdfKv(doc, [['Name', r.referrer?.full_name], ['NPI', r.referrer?.npi], ['Phone', r.referrer?.phone], ['Email', r.referrer?.email]]);
  footer(doc);
  await pdfFinish(doc, out);
}

/** F-057 / UC-14: discharge summary. */
export async function dischargeSummaryPdf(v: any, out: Writable) {
  const ds = v.DischargeSummary;
  const doc = new PDFDocument({ size: 'LETTER', margin: 50, info: { Title: `Discharge summary ${v.visit_id}` } });
  await pdfHeader(doc, 'Discharge Summary');
  patientBlock(doc, v.MedicalRecord.Patient);
  pdfKv(doc, [['Visit type', v.visit_type], ['Ward / bed', v.Ward ? `${v.Ward.name}${v.bed_number ? ', bed ' + v.bed_number : ''}` : null],
    ['Admitted', usDate(v.admitted_at ?? v.created_at)], ['Discharged', usDate(v.discharged_at ?? ds.created_at)]]);
  pdfSection(doc, 'Diagnosis'); doc.text(ds.diagnosis || '—');
  pdfSection(doc, 'Hospital course / summary'); doc.text(ds.summary_text);
  pdfSection(doc, 'Discharge medications'); doc.text(ds.discharge_medications || '—');
  pdfSection(doc, 'Follow-up instructions'); doc.text(ds.follow_up_instructions || '—');
  pdfSection(doc, 'Attending physician');
  pdfKv(doc, [['Name', ds.doctor?.full_name], ['NPI', ds.doctor?.npi]]);
  footer(doc);
  await pdfFinish(doc, out);
}
