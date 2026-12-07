import crypto from 'crypto';

/**
 * F-078: de-identification for analytical reports, following the HIPAA Safe Harbor method (45 CFR 164.514(b)(2)):
 * no names, contact details, MRNs or full dates; ages over 89 grouped as 90+; ZIP codes cut to 3 digits
 * (000 for the low-population prefixes the Census lists); dates reduced to the year.
 * Aggregates suppress small cells (1–10, CMS cell-size policy) so rare groups can't single anyone out.
 */
export const SMALL_CELL = 11;
const RESTRICTED_ZIP3 = new Set(['036', '059', '063', '102', '203', '556', '692', '790', '821', '823', '830', '831', '878', '879', '884', '890', '893']);

export function zip3(zip?: string | null) {
  const z = String(zip ?? '').replace(/\D/g, '').slice(0, 3);
  if (z.length < 3) return null;
  return RESTRICTED_ZIP3.has(z) ? '000' : z;
}

export function ageAt(dob: string | Date, at: Date = new Date()) {
  const b = new Date(dob);
  let age = at.getUTCFullYear() - b.getUTCFullYear();
  if (at.getUTCMonth() < b.getUTCMonth() || (at.getUTCMonth() === b.getUTCMonth() && at.getUTCDate() < b.getUTCDate())) age--;
  return age;
}

export function ageBand(dob: string | Date, at: Date = new Date()) {
  const a = ageAt(dob, at);
  if (a >= 90) return '90+';
  if (a < 1) return '<1';
  const lo = Math.floor(a / 5) * 5;
  return `${lo}-${lo + 4}`;
}

/** Per-export pseudonyms: random salt each time, so codes can't be linked across exports or traced back to a patient. */
export function pseudonymizer() {
  const salt = crypto.randomBytes(16);
  return (patientId: number | string) => 'P-' + crypto.createHmac('sha256', salt).update(String(patientId)).digest('hex').slice(0, 10).toUpperCase();
}

/** Replaces counts below the small-cell threshold with "<11" in the named numeric columns. */
export function suppressSmallCells<T extends Record<string, any>>(rows: T[], countColumns: string[]) {
  let suppressed = 0;
  const out = rows.map((r) => {
    const copy: any = { ...r };
    for (const c of countColumns) {
      const n = Number(copy[c]);
      if (n > 0 && n < SMALL_CELL) { copy[c] = `<${SMALL_CELL}`; suppressed++; }
    }
    return copy as T;
  });
  return { rows: out, suppressed };
}
