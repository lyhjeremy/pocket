// Downloads the Chillax woff2 files into app/public/fonts so the site serves them itself.
// They are not kept in git: check the Fontshare (ITF Free Font License) terms before committing them anywhere public.
import { mkdirSync, writeFileSync } from 'node:fs';

const dir = new URL('../app/public/fonts/', import.meta.url);
mkdirSync(dir, { recursive: true });
const css = await (await fetch('https://api.fontshare.com/v2/css?f[]=chillax@500,600&display=swap', { headers: { 'user-agent': 'Mozilla/5.0 (pocket-build)' } })).text();
const blocks = css.split('@font-face').slice(1);
for (const b of blocks) {
  const weight = /font-weight:\s*(\d+)/.exec(b)?.[1];
  const url = /url\('?(\/\/[^')]+\.woff2)'?\)/.exec(b)?.[1];
  if (!weight || !url) continue;
  const buf = Buffer.from(await (await fetch('https:' + url)).arrayBuffer());
  writeFileSync(new URL(`chillax-${weight}.woff2`, dir), buf);
  console.log(`chillax-${weight}.woff2`, buf.length, 'bytes');
}
