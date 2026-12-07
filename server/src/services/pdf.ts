import PDFDocument from 'pdfkit';
import { Writable } from 'stream';
import { getSetting } from './settings';

const age = (dob: string) => {
  const d = new Date(dob + 'T00:00:00'); const n = new Date();
  let a = n.getFullYear() - d.getFullYear();
  if (n.getMonth() < d.getMonth() || (n.getMonth() === d.getMonth() && n.getDate() < d.getDate())) a--;
  return a;
};
const usDate = (d?: string | Date | null) => (d ? new Date(typeof d === 'string' && d.length === 10 ? d + 'T00:00:00' : d).toLocaleDateString('en-US') : '—');

function finish(doc: PDFKit.PDFDocument, out: Writable) {
  return new Promise<void>((resolve, reject) => { out.on('finish', resolve); out.on('error', reject); doc.pipe(out); doc.end(); });
}

async function header(doc: PDFKit.PDFDocument, title: string) {
  const facility = await getSetting<string>('facility.name');
  const address = await getSetting<string>('facility.address');
  doc.fontSize(16).font('Helvetica-Bold').text(facility);
  if (address) doc.fontSize(9).font('Helvetica').fillColor('#555').text(address).fillColor('black');
  doc.moveDown(0.5).fontSize(13).font('Helvetica-Bold').text(title);
  doc.moveTo(doc.page.margins.left, doc.y + 4).lineTo(doc.page.width - doc.page.margins.right, doc.y + 4).stroke('#999');
  doc.moveDown();
}

function section(doc: PDFKit.PDFDocument, title: string) {
  doc.moveDown(0.6).fontSize(11).font('Helvetica-Bold').fillColor('#1d4ed8').text(title).fillColor('black').font('Helvetica').fontSize(10);
}

function kv(doc: PDFKit.PDFDocument, rows: [string, unknown][]) {
  for (const [k, v] of rows) doc.font('Helvetica-Bold').text(`${k}: `, { continued: true }).font('Helvetica').text(v == null || v === '' ? '—' : String(v));
}

/** F-019: patient record export. Extended in later phases with problems, medications, labs and notes. */
export async function patientSummaryPdf(p: any, out: Writable, extra?: (doc: PDFKit.PDFDocument) => void) {
  const doc = new PDFDocument({ size: 'LETTER', margin: 50, info: { Title: `Patient record ${p.mrn}` } });
  await header(doc, 'Patient Health Record');
  kv(doc, [['Name', p.full_name], ['MRN', p.mrn], ['Date of birth', `${usDate(p.date_of_birth)} (age ${age(p.date_of_birth)})`], ['Gender', p.gender],
    ['Blood group', p.blood_group], ['Category', p.category], ['Phone', p.phone], ['Email', p.email],
    ['Address', [p.address_line1, p.address_line2, [p.city, p.state, p.zip].filter(Boolean).join(' ')].filter(Boolean).join(', ')]]);
  const allergies = p.PatientAllergies ?? [];
  section(doc, 'Allergies');
  if (!allergies.length) doc.text('No known allergies');
  for (const a of allergies) doc.fillColor(a.is_critical ? '#b91c1c' : 'black').text(`${a.is_critical ? '[CRITICAL] ' : ''}${a.allergen}${a.reaction ? ' — ' + a.reaction : ''}${a.severity ? ` (${a.severity})` : ''}`).fillColor('black');
  section(doc, 'Emergency contacts');
  if (!(p.EmergencyContacts ?? []).length) doc.text('None recorded');
  for (const c of p.EmergencyContacts ?? []) doc.text(`${c.name} (${c.relationship}) — ${c.phone}`);
  section(doc, 'Insurance');
  if (!(p.PatientInsurances ?? []).length) doc.text('None recorded');
  for (const i of p.PatientInsurances ?? []) doc.text(`${i.is_primary ? 'Primary: ' : 'Secondary: '}${i.provider_name}, policy ${i.policy_number}${i.group_number ? ', group ' + i.group_number : ''}${i.valid_until ? ', valid until ' + usDate(i.valid_until) : ''}`);
  section(doc, 'Family medical history');
  if (!(p.FamilyMedicalHistories ?? []).length) doc.text('None recorded');
  for (const f of p.FamilyMedicalHistories ?? []) doc.text(`${f.relationship}: ${f.condition_name}${f.notes ? ' — ' + f.notes : ''}`);
  extra?.(doc);
  doc.moveDown(2).fontSize(8).fillColor('#666').text(`Generated ${new Date().toLocaleString('en-US')}. Contains protected health information (PHI). Handle according to HIPAA.`);
  await finish(doc, out);
}

/** F-021: wallet-size registration card (3.375" x 2.125"). */
export async function patientCardPdf(p: any, out: Writable) {
  const doc = new PDFDocument({ size: [243, 153], margin: 12 });
  const facility = await getSetting<string>('facility.name');
  doc.rect(0, 0, 243, 30).fill('#1d4ed8');
  doc.fillColor('white').font('Helvetica-Bold').fontSize(11).text(facility, 12, 10, { width: 219 });
  doc.fillColor('black').fontSize(12).text(p.full_name, 12, 40, { width: 219 });
  doc.font('Helvetica').fontSize(9).text(`MRN: ${p.mrn}`, 12, 60).text(`DOB: ${usDate(p.date_of_birth)}   Sex: ${p.gender}`, 12, 74)
    .text(`Blood group: ${p.blood_group ?? '—'}`, 12, 88).text(`Issued: ${usDate(new Date())}`, 12, 102);
  // Code 39-style barcode of the MRN for front-desk scanners
  drawCode39(doc, `*${p.mrn}*`, 12, 118, 219, 24);
  await finish(doc, out);
}

const CODE39: Record<string, string> = {
  '0': 'nnnwwnwnn', '1': 'wnnwnnnnw', '2': 'nnwwnnnnw', '3': 'wnwwnnnnn', '4': 'nnnwwnnnw', '5': 'wnnwwnnnn', '6': 'nnwwwnnnn',
  '7': 'nnnwnnwnw', '8': 'wnnwnnwnn', '9': 'nnwwnnwnn', '*': 'nwnnwnwnn',
};
function drawCode39(doc: PDFKit.PDFDocument, text: string, x: number, y: number, width: number, height: number) {
  const units = text.length * 16 - 1; // each char: 6 narrow(1) + 3 wide(3) = 15, + 1 gap
  const unit = width / units; let cx = x;
  for (const ch of text) {
    const pattern = CODE39[ch];
    for (let i = 0; i < 9; i++) {
      const w = (pattern[i] === 'w' ? 3 : 1) * unit;
      if (i % 2 === 0) doc.rect(cx, y, w, height).fill('black');
      cx += w;
    }
    cx += unit;
  }
}

export { header as pdfHeader, section as pdfSection, kv as pdfKv, finish as pdfFinish, usDate };
