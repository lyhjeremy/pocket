// Builds the app for production and copies it into a local clone of the hub site under pocket/.
// It never commits or pushes: the hub owner reviews the screenshots first, then commits by hand.
// Usage: node scripts/publish-hub.mjs <path to hub clone> --approved
import { execSync } from 'node:child_process';
import { cpSync, existsSync, rmSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const hub = process.argv[2];
if (!hub || !process.argv.includes('--approved')) {
  console.error('Usage: node scripts/publish-hub.mjs <hub clone> --approved\nRun it only after the screenshots are approved.');
  process.exit(1);
}
if (!existsSync(join(hub, 'CNAME'))) {
  console.error(`${hub} does not look like the hub clone (no CNAME).`);
  process.exit(1);
}

const API = 'https://pocket-api.lyh-copilot.workers.dev';
const sh = (cmd, env = {}) => execSync(cmd, { stdio: 'inherit', env: { ...process.env, ...env } });

if (!existsSync('app/public/fonts/chillax-500.woff2')) sh('node scripts/fetch-fonts.mjs');
const build = execSync('git rev-parse --short HEAD').toString().trim();
sh('npm -w app run build', { VITE_API: API });

// The built page must not reach any host but its own and the API.
const html = readFileSync('app/dist/index.html', 'utf8');
if (/https?:\/\/(?!lyhjeremy\.com)/.test(html.replace(/http:\/\/www\.w3\.org\/2000\/svg/g, ''))) {
  console.error('index.html references another host; stopping.');
  process.exit(1);
}

const dest = join(hub, 'pocket');
rmSync(dest, { recursive: true, force: true });
cpSync('app/dist', dest, { recursive: true });
console.log(`Copied build ${build} to ${dest}.`);
console.log(`Next, in ${hub}: git add pocket && git commit -m "Pocket ${build}" && git push`);
