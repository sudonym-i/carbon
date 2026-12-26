/**
 * Does the built macOS app start and work? Opens it on a folder and waits for
 * the note, its equation and the Typst compiler to be there, as the app itself
 * reports them (src/app/launch.ts). macOS offers no way to drive an app's web
 * view, so this is less than what scripts/app-e2e.mjs does elsewhere.
 *
 *   node scripts/app-launch.mjs <Carbon.dmg or Carbon.app>
 *
 * Also checks the signature: with a broken one, macOS calls a downloaded app damaged.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

if (/CGSSessionScreenIsLocked"?\s*=\s*Yes/.test(spawnSync('ioreg', ['-n', 'Root', '-d1'], { encoding: 'utf8' }).stdout)) {
  console.error('The screen is locked: windows are not painted then.');
  process.exit(1);
}
const given = resolve(process.argv[2] ?? '');
if (!process.argv[2] || !existsSync(given)) throw new Error(`no app at ${given}`);
const work = realpathSync(mkdtempSync(join(tmpdir(), 'carbon-launch-')));
const run = (cmd, ...args) => execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const appIn = (dir) => join(dir, readdirSync(dir).find((f) => f.endsWith('.app')));

let app = given;
if (given.endsWith('.dmg')) {
  const disk = join(work, 'disk');
  run('hdiutil', 'attach', '-nobrowse', '-readonly', '-mountpoint', disk, given);
  app = join(work, 'Carbon.app');
  try {
    cpSync(appIn(disk), app, { recursive: true, verbatimSymlinks: true });
  } finally {
    run('hdiutil', 'detach', '-force', disk);
  }
}
const bin = join(app, 'Contents/MacOS/carbon');

const notes = join(work, 'My notés');
mkdirSync(notes);
writeFileSync(join(notes, 'a.typ'), '= A\n\nWe know $a^2 = b$.\n\n$ integral_0^1 x dif x $\n');
const log = join(work, 'launch.json');
try {
  run('codesign', '--verify', '--deep', '--strict', app);
  console.log(`ok    signature (${run('lipo', '-archs', bin).trim()})`);
  run('open', '-n', '--env', `CARBON_LAUNCH_LOG=${log}`, '-a', app, notes); // as Finder opens a folder
  const end = Date.now() + 60_000;
  while (!existsSync(log) && Date.now() < end) await new Promise((r) => setTimeout(r, 100));
  if (!existsSync(log)) throw new Error('nothing was reported in 60 s');
  await new Promise((r) => setTimeout(r, 100));
  const at = JSON.parse(readFileSync(log, 'utf8'));
  const missing = ['page', 'shell', 'note', 'equation', 'typst'].filter((m) => !(at[m] > 0));
  if (missing.length) throw new Error(`never got to: ${missing.join(', ')} (${JSON.stringify(at)})`);
  console.log(`ok    ${Object.entries(at).map(([k, ms]) => `${k} ${Math.round(ms)} ms`).join(', ')}`);
} catch (e) {
  console.error(`FAIL  ${e.stderr || e.message}`);
  process.exitCode = 1;
} finally {
  spawnSync('pkill', ['-f', bin]); // only this copy: matched by its full path
  await new Promise((r) => setTimeout(r, 500));
  rmSync(work, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
}
