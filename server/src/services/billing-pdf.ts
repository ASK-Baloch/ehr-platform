import PDFDocument from 'pdfkit';
import { Writable } from 'stream';
import { pdfFinish, pdfHeader, pdfKv, pdfSection, usDate } from './pdf';

import { getSetting } from './settings';


let currency = 'USD'; let taxLabel = 'Sales tax'; let taxReg = '';
/** Loads currency and tax wording (US sales tax or Pakistan GST) before each document is drawn. */
async function loadMoneySettings() {
  currency = (await getSetting<string>('billing.currency')) || 'USD';
  taxLabel = (await getSetting<string>('billing.tax_label')) || 'Sales tax';
  taxReg = (await getSetting<string>('billing.tax_registration_number')) || '';
}
const usd = (x: any) => (currency === 'USD' ? '$' + Number(x ?? 0).toFixed(2) : currency + ' ' + Number(x ?? 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
const footer = (doc: PDFKit.PDFDocument, text = 'Questions about this bill? Contact our billing office. Thank you.') =>
  doc.moveDown(2).fontSize(8).fillColor('#666').text(text).fillColor('black');

function addressBlock(doc: PDFKit.PDFDocument, p: any) {
  doc.font('Helvetica-Bold').text('Bill to').font('Helvetica').text(p.full_name).text(`MRN ${p.mrn}`);
  const addr = [p.address_line1, [p.city, p.state, p.zip].filter(Boolean).join(' ')].filter(Boolean).join(', ');
  if (addr) doc.text(addr);
}

/** F-065 itemized bill, F-068 unique invoice number. */
export async function invoicePdf(inv: any, out: Writable) {
  await loadMoneySettings();
  const doc = new PDFDocument({ size: 'LETTER', margin: 50, info: { Title: inv.invoice_number } });
  await pdfHeader(doc, inv.status === 'draft' ? 'DRAFT INVOICE' : 'Invoice');
  pdfKv(doc, [...(taxReg ? [['Tax registration no.', taxReg] as [string, string]] : []), ['Invoice #', inv.invoice_number], ['Date', usDate(inv.issued_at)], ['Due', usDate(inv.due_date)], ['Status', inv.status.replace('_', ' ')]]);
  doc.moveDown(0.5); addressBlock(doc, inv.Patient);
  pdfSection(doc, 'Items');
  const x = doc.page.margins.left; const cols = [x, x + 250, x + 290, x + 350, x + 400, x + 450];
  const row = (cells: string[], bold = false) => { const y = doc.y; doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(9);
    cells.forEach((c, i) => doc.text(c, cols[i], y, { width: i === 0 ? 245 : 55, align: i === 0 ? 'left' : 'right' })); doc.moveDown(0.3); doc.x = x; };
  row(['Description', 'Qty', 'Price', 'Disc.', 'Tax', 'Amount'], true);
  for (const it of inv.items) row([`${it.description}${it.cpt_code ? ` [CPT ${it.cpt_code}]` : ''}`, String(it.quantity), usd(it.unit_price), it.discount_amount > 0 ? `-${usd(it.discount_amount)}` : '', it.tax_amount > 0 ? usd(it.tax_amount) : '', usd(it.line_total)]);
  doc.moveDown(0.5).fontSize(10);
  const tot = (k: string, v: string, b = false) => { doc.font(b ? 'Helvetica-Bold' : 'Helvetica').text(`${k}: ${v}`, { align: 'right' }); };
  tot('Subtotal', usd(inv.subtotal)); if (Number(inv.discount_total)) tot('Discounts', `-${usd(inv.discount_total)}`); tot(taxLabel, usd(inv.tax_total)); tot('Total', usd(inv.total), true);
  tot('Paid', usd(inv.net_paid)); tot('Balance due', usd(inv.balance), true);
  if ((inv.Payments ?? []).length) {
    pdfSection(doc, 'Payments');
    for (const p of inv.Payments) {
      doc.text(`${usDate(p.paid_at)} · ${p.receipt_number} · ${p.payment_method} · ${usd(p.amount)}`);
      for (const r of p.Refunds ?? []) doc.text(`   Refund ${usDate(r.refunded_at)} · -${usd(r.amount)} · ${r.reason ?? ''}`);
    }
  }
  if (inv.notes) { pdfSection(doc, 'Notes'); doc.text(inv.notes); }
  footer(doc);
  await pdfFinish(doc, out);
}

/** F-068 payment receipt. */
export async function receiptPdf(pay: any, inv: any, out: Writable) {
  await loadMoneySettings();
  const doc = new PDFDocument({ size: 'LETTER', margin: 50, info: { Title: pay.receipt_number } });
  await pdfHeader(doc, 'Payment Receipt');
  pdfKv(doc, [['Receipt #', pay.receipt_number], ['Date', new Date(pay.paid_at).toLocaleString('en-US')], ['Invoice #', inv.invoice_number], ['Patient', `${inv.Patient.full_name} (MRN ${inv.Patient.mrn})`],
    ['Amount paid', usd(pay.amount)], ['Method', pay.payment_method], ['Reference', pay.reference ?? pay.processor_ref], ['Received by', pay.receiver?.full_name]]);
  for (const r of pay.Refunds ?? []) pdfKv(doc, [['Refunded', `${usd(r.amount)} on ${usDate(r.refunded_at)}`]]);
  pdfSection(doc, 'Invoice balance');
  pdfKv(doc, [['Invoice total', usd(inv.total)], ['Total paid', usd(inv.net_paid)], ['Balance due', usd(inv.balance)]]);
  footer(doc, 'Keep this receipt for your records.');
  await pdfFinish(doc, out);
}

/**
 * Spec 2.5.2 thermal printer: the same receipt laid out for 80 mm roll printers (72 mm printable).
 * The page is exactly as long as its content, so the printer cuts right after the last line.
 */
export async function thermalReceiptPdf(pay: any, inv: any, out: Writable) {
  await loadMoneySettings();
  const facility = await getSetting<string>('facility.name');
  const address = await getSetting<string>('facility.address');
  const W = 204; const M = 6; // 72 mm printable width in points, small side margins
  const rows: [string, string][] = [
    ['Receipt', pay.receipt_number], ['Date', new Date(pay.paid_at).toLocaleString('en-US', { dateStyle: 'short', timeStyle: 'short' })],
    ['Invoice', inv.invoice_number], ['Patient', inv.Patient.full_name], ['MRN', inv.Patient.mrn], ['Method', String(pay.payment_method)],
  ];
  if (pay.reference ?? pay.processor_ref) rows.push(['Ref', String(pay.reference ?? pay.processor_ref)]);
  const items = (inv.items ?? []) as any[];
  const totals: [string, string][] = [['Invoice total', usd(inv.total)], ...(Number(inv.tax_total) ? [[taxLabel, usd(inv.tax_total)] as [string, string]] : []),
    ['PAID NOW', usd(pay.amount)], ['Total paid', usd(inv.net_paid)], ['Balance due', usd(inv.balance)]];
  for (const r of pay.Refunds ?? []) totals.push(['Refunded', usd(r.amount)]);

  const draw = (doc: PDFKit.PDFDocument) => {
    const line = () => { doc.moveDown(0.3); doc.moveTo(M, doc.y).lineTo(M + W, doc.y).dash(2, { space: 2 }).stroke('#000').undash(); doc.moveDown(0.3); };
    const pair = (k: string, v: string, bold = false) => {
      const y = doc.y; doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(bold ? 9 : 8);
      doc.text(k, M, y, { width: W * 0.45 }); const h1 = doc.y;
      doc.text(v, M + W * 0.45, y, { width: W * 0.55, align: 'right' }); doc.y = Math.max(h1, doc.y); doc.x = M;
    };
    doc.font('Helvetica-Bold').fontSize(11).text(facility, M, M, { width: W, align: 'center' });
    if (address) doc.font('Helvetica').fontSize(7).text(address, { width: W, align: 'center' });
    if (taxReg) doc.font('Helvetica').fontSize(7).text(`Tax reg. no. ${taxReg}`, { width: W, align: 'center' });
    doc.moveDown(0.3).font('Helvetica-Bold').fontSize(9).text('PAYMENT RECEIPT', { width: W, align: 'center' });
    line();
    for (const [k, v] of rows) pair(k, v);
    if (items.length) { line(); for (const it of items) pair(`${it.description} x${it.quantity}`, usd(it.line_total)); }
    line();
    for (const [k, v] of totals) pair(k, v, k === 'PAID NOW' || k === 'Balance due');
    line();
    doc.font('Helvetica').fontSize(7).text('Keep this receipt for your records. Thank you.', M, doc.y, { width: W, align: 'center' });
    return doc.y + M;
  };
  // Measure on a throwaway page, then draw for real on a page cut to that height.
  const probe = new PDFDocument({ size: [W + 2 * M, 5000], margin: M, autoFirstPage: true });
  const height = Math.ceil(draw(probe)) + 4;
  probe.end();
  const doc = new PDFDocument({ size: [W + 2 * M, height], margin: M, info: { Title: pay.receipt_number } });
  draw(doc);
  await pdfFinish(doc, out);
}

/** F-070 claim summary in CMS-1500 field order (for payer portals / clearinghouse entry). */
export async function claimPdf(c: any, inv: any, p: any, facility: { npi: string; taxId: string }, out: Writable) {
  await loadMoneySettings();
  const ins = c.PatientInsurance;
  const doc = new PDFDocument({ size: 'LETTER', margin: 50, info: { Title: `Claim ${c.claim_number ?? c.claim_id}` } });
  await pdfHeader(doc, 'Health Insurance Claim Summary (CMS-1500 data)');
  pdfKv(doc, [['Claim #', c.claim_number ?? '(not submitted)'], ['Status', c.status], ['Invoice #', inv.invoice_number]]);
  pdfSection(doc, 'Insured / patient (items 1–11)');
  pdfKv(doc, [['Payer', ins?.provider_name], ['Payer ID', ins?.payer_id], ['Member ID (1a)', ins?.policy_number], ['Group # (11)', ins?.group_number],
    ['Patient (2)', p.full_name], ['Birth date (3)', usDate(p.date_of_birth)], ['Sex (3)', p.gender], ['Subscriber (4)', ins?.subscriber_name ?? p.full_name], ['Relationship (6)', ins?.subscriber_relationship ?? 'self'],
    ['Address (5)', [p.address_line1, p.city, p.state, p.zip].filter(Boolean).join(', ')]]);
  pdfSection(doc, 'Diagnosis codes (item 21, ICD-10-CM)');
  doc.text((c.diagnosis_codes ?? []).map((d: string, i: number) => `${String.fromCharCode(65 + i)}. ${d}`).join('    ') || '—');
  pdfSection(doc, 'Services (item 24)');
  for (const it of inv.items) doc.text(`${usDate(inv.issued_at)}  CPT ${it.cpt_code ?? '—'}  ${it.description}  ×${it.quantity}  ${usd(it.line_total)}`);
  pdfSection(doc, 'Provider (items 24J, 25, 33)');
  pdfKv(doc, [['Rendering provider', inv.Visit?.doctor?.full_name], ['Rendering NPI', inv.Visit?.doctor?.npi], ['Billing NPI', facility.npi], ['Federal tax ID (EIN)', facility.taxId]]);
  pdfSection(doc, 'Amounts (items 28–29)');
  pdfKv(doc, [['Total charge', usd(inv.total)], ['Claimed', usd(c.claim_amount)], ['Approved', c.approved_amount != null ? usd(c.approved_amount) : '—'], ['Denial reason', c.denial_reason]]);
  footer(doc, 'Contains protected health information (PHI). Handle according to HIPAA.');
  await pdfFinish(doc, out);
}
