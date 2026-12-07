import { Response } from 'express';

/** CSV cell: quotes when needed and neutralizes spreadsheet formulas (CSV injection, N-007). */
export const csvCell = (v: unknown) => {
  if (v == null) return '';
  let s = String(v);
  if (/^[=+\-@\t\r]/.test(s) && isNaN(Number(s))) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export function toCsv(rows: Record<string, unknown>[], columns?: string[]) {
  const cols = columns ?? Object.keys(rows[0] ?? {});
  return [cols.map(csvCell).join(','), ...rows.map((r) => cols.map((c) => csvCell(r[c])).join(','))].join('\n');
}

export function sendCsv(res: Response, name: string, rows: Record<string, unknown>[], columns?: string[]) {
  res.type('text/csv').setHeader('Content-Disposition', `attachment; filename="${name.replace(/[^\w.-]/g, '_')}.csv"`);
  res.send(toCsv(rows, columns));
}
