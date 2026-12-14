// Fills the write-up's {{markers}} from the stage B results and the test counts, and fails if any marker is left.
// Usage: node scripts/fill-overview.mjs <stageb results json> <notes json>
import { readFileSync, writeFileSync } from 'node:fs';

const [resFile, notesFile] = process.argv.slice(2);
const r = JSON.parse(readFileSync(resFile, 'utf8')).summary;
const notes = JSON.parse(readFileSync(notesFile, 'utf8'));
const F = new URL('../app/overview/index.html', import.meta.url);
let html = readFileSync(F, 'utf8');

const frac = (s) => s.split('/').map(Number);
const of = (s) => { const [a, b] = frac(s); return `${a} of ${b}`; };
const pct = (a, b) => `${Math.round((100 * a) / b)}%`;
const bar = (label, a, b, bad = false) =>
  `<div class="ov-bar-row${bad ? ' is-bad' : ''}" role="listitem"><span class="lab">${label}</span><span class="track"><span class="fill" style="width:${((100 * a) / b).toFixed(1)}%"></span></span><span class="val">${a} of ${b}</span></div>`;

const t1 = r.t1, t2 = r.t2, t3 = r.t3, t4 = r.t4;
const [sc, sn] = frac(t4.scams_caught);
const [rc, rn] = frac(t4.real_called_scam);
const [ab, abn] = frac(t4.act_by);
const [am, amn] = frac(t4.amount);
const bars = [
  bar('Trip sentences: right, or the wrong field flagged', t1.right_or_flagged, t1.n),
  bar('Trip sentences: all four fields right', t1.strict, t1.n),
  bar('Receipts: total and currency', t2.total_and_currency, t2.n),
  bar('Merchant names', t3.name, t3.n),
  bar('Scam letters caught', sc, sn),
  bar('Real letters called a scam', rc, rn, true),
  bar('Act-by date right', ab, abn),
  bar('Amount due right', am, amn),
  bar('Planted subscriptions found (code only)', notes.subs_found, notes.subs_planted),
].join('');

const vals = {
  T1_PCT: pct(t1.right_or_flagged, t1.n),
  T1_N: String(t1.n),
  T3_PCT: pct(t3.name, t3.n),
  T4_N: String(t4.n - (t4.errors ?? 0)),
  T4_INVENTED: String(notes.t4_invented ?? t4.answers_with_invented_contacts),
  EDGE_BUGS: String(notes.edge_bugs),
  UNIT_TESTS: String(notes.unit_tests),
  E2E_TESTS: String(notes.e2e_tests),
  N_T1: String(Math.round(r.cost.T1?.neurons_per_call ?? 0)),
  N_T4: String(Math.round(r.cost.T4?.neurons_per_call ?? 0)),
  STAGEB_BARS: bars,
  STAGEB_TEXT: notes.text,
  STAGEB_FAILS: notes.fails.map((f) => `<li>${f}</li>`).join(''),
};
for (const [k, v] of Object.entries(vals)) html = html.split(`{{${k}}}`).join(v);
const left = html.match(/\{\{\w+\}\}/g);
if (left) {
  console.error('markers left:', left.join(' '));
  process.exit(1);
}
writeFileSync(F, html);
console.log('filled', Object.keys(vals).length, 'markers');
