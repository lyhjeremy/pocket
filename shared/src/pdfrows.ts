// Transaction lines from the text of a PDF statement. Pure text work, so it lives here and is tested without pdf.js.
import type { StatementRow } from './recurring';

const LINE = /^(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\s+(.+?)\s+(\(?-?\$?\s?[\d,]+\.\d{2}\)?)(?:\s+[\d,]+\.\d{2})?$/;

/**
 * Transaction lines from a text PDF statement: "MM/DD description amount", with an optional year and running balance.
 * The year comes from the line, else from a closing date in the text, else the current year.
 */
export function statementRowsFromPdf(pages: string[], file: string, today = new Date()): StatementRow[] {
  const text = pages.join('\n');
  // The closing date: the second date of a range ("Opening/Closing Date 11/04/26 - 12/03/26"), else the first date after the label.
  const hint = /(?:closing|statement|period|through|to)\D{0,30}?(\d{1,2})\/\d{1,2}\/(\d{2,4})(?:\s*(?:-|to|through)\s*(\d{1,2})\/\d{1,2}\/(\d{2,4}))?/i.exec(text);
  const yearHint = hint ? (hint[4] ?? hint[2]) : undefined;
  const closeYear = yearHint ? (yearHint.length === 2 ? 2000 + Number(yearHint) : Number(yearHint)) : today.getFullYear();
  const closeMonth = Number(hint ? (hint[3] ?? hint[1]) : today.getMonth() + 1);
  const rows: StatementRow[] = [];
  for (const raw of text.split('\n')) {
    const line = raw.replace(/\s+/g, ' ').trim();
    const m = LINE.exec(line);
    if (!m) continue;
    const mo = Number(m[1]);
    const d = Number(m[2]);
    if (mo < 1 || mo > 12 || d < 1 || d > 31) continue;
    let y = m[3] ? (m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3])) : closeYear;
    if (!m[3] && mo > closeMonth) y -= 1; // a December line on a January statement
    const neg = /^\(|-/.test(m[5]);
    const v = Math.round(Number(m[5].replace(/[^\d.]/g, '')) * 100);
    if (!v) continue;
    rows.push({ date: `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`, description: m[4], amount_minor: neg ? -v : v, file });
  }
  // Card statements list charges as positive numbers; if most lines are positive, charges are the positive ones.
  const pos = rows.filter((r) => r.amount_minor > 0).length;
  if (pos > rows.length / 2) for (const r of rows) r.amount_minor = -r.amount_minor;
  return rows;
}
