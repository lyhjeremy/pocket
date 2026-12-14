import { readFileSync } from 'node:fs';
import { parseCsv, decodeBytes, findSubscriptions, compileDirectory, type ServiceEntry } from '../../shared/src';
const root = new URL('../../', import.meta.url);
const lookup = compileDirectory(JSON.parse(readFileSync(new URL('data/services.json', root), 'utf8')) as ServiceEntry[]);
const key = JSON.parse(readFileSync(new URL('eval/stageb/statements/key.json', root), 'utf8'));
let found = 0, planted = 0, fa = 0, flagOk = 0, flagN = 0;
for (const f of key.files) {
  const text = decodeBytes(readFileSync(new URL(`eval/stageb/statements/${f.file}`, root)));
  const p = parseCsv(text);
  const { subscriptions } = findSubscriptions(p.rows, { lookup });
  const used = new Set<number>();
  const lines: string[] = [];
  for (const pl of f.planted) {
    planted++;
    const re = new RegExp(pl.descriptor_regex, 'i');
    const amts = pl.amounts.map((a: number) => Math.round(a * 100));
    const idx = subscriptions.findIndex((s, i) => !used.has(i) && s.charges.some((c) => re.test(c.description.toUpperCase()) && amts.some((a: number) => Math.abs(a - c.amount_minor) <= a * 0.03)));
    if (idx < 0) { lines.push(`  MISS ${pl.id} ${pl.cadence} ${pl.charges}ch flags=${pl.flags}`); continue; }
    used.add(idx); found++;
    const s = subscriptions[idx];
    const got = s.flags.map((x) => x.kind).filter((k) => key.scored_flags.includes(k));
    const want = pl.flags;
    for (const w of want) { flagN++; if (got.includes(w)) flagOk++; }
    const extra = got.filter((g) => !want.includes(g));
    const missing = want.filter((w: string) => !got.includes(w));
    if (extra.length || missing.length || s.cadence !== pl.cadence) lines.push(`  DIFF ${pl.id}: cadence ${s.cadence}/${pl.cadence} flags got=${got} want=${want}`);
  }
  subscriptions.forEach((s, i) => { if (!used.has(i)) { fa++; lines.push(`  FALSE ${s.key} ${s.cadence} ${s.latest_minor} n=${s.charges.length} ${s.charges.slice(0,3).map(c=>c.date).join(',')}`); } });
  console.log(`${f.file} rows=${p.rows.length} unread=${p.unread.length} needsMapping=${p.needsMapping}`);
  if (lines.length) console.log(lines.join('\n'));
}
console.log({ planted, found, fa, flagOk, flagN });
