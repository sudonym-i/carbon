/**
 * Launch time of the real release app (macOS). Starts the built binary several
 * times with `CARBON_LAUNCH_LOG` set and records its milestones, in ms since
 * the process started. Results → perf/results/app.json.
 *
 *   pnpm perf:app [file or folder] [runs]
 *
 * `pnpm perf:app` builds a separate "Carbon Perf" app first. It has its own
 * identifier, so the launches leave your recent files and tabs alone.
 *
 * By default it opens a generated folder: 300 notes in 60 subfolders and a
 * math note. The first run is reported on its own: it pays for disk caches.
 * "page" is when the webview starts loading Carbon; what comes before is
 * process and webview startup, which Carbon has little say in.
 *
 * Also records the app's size (on disk, and zipped as for a download) and the
 * memory it holds a few seconds after launch, with its webview processes.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const bin = process.env.CARBON_BIN ?? join(root, 'src-tauri/target/release/bundle/macos/Carbon Perf.app/Contents/MacOS/carbon');
const bundle = bin.replace(/\/Contents\/MacOS\/.*$/, '');
const made = process.argv[2] ? null : mkdtempSync(join(tmpdir(), 'carbon-launch-'));
if (made) {
  const math = Array.from({ length: 30 }, (_, i) => `== Part ${i}\n\nWe know $a_${i} = b^2 + c$ holds.\n\n$ integral_0^${i} f(x) dif x = sum_(j=1)^${i + 2} j^2 $\n`).join('\n');
  writeFileSync(join(made, 'a.typ'), `#set math.equation(numbering: "(1)")\n\n${math}`);
  for (let d = 0; d < 60; d++) {
    mkdirSync(join(made, `dir${d}`));
    for (let i = 0; i < 5; i++) writeFileSync(join(made, `dir${d}`, `note${i}.typ`), `= Note ${i}\n`);
  }
}
const target = realpathSync(resolve(process.argv[2] ?? made));
const runs = Number(process.argv[3] ?? 10);
if (!existsSync(bin)) {
  console.error(`${bin} not found: run \`pnpm perf:app\``);
  process.exit(1);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Processes matching `pattern` (the webview's are not children of the app, so they are told apart by when they started). */
const pids = (pattern) => spawnSync('pgrep', ['-f', pattern], { encoding: 'utf8' }).stdout.split('\n').filter(Boolean);
const WEBKIT = 'com\\.apple\\.WebKit\\.(WebContent|GPU|Networking)';
const MEMORY_RUNS = 3;

/** Memory footprint of processes in MB, as Activity Monitor shows it. */
function footprint(of) {
  const { stdout } = spawnSync('top', ['-l', '1', '-stats', 'pid,mem', ...of.flatMap((p) => ['-pid', p])], { encoding: 'utf8' });
  const unit = { B: 1 / 1048576, K: 1 / 1024, M: 1, G: 1024 };
  let mb = 0;
  for (const p of of) {
    const m = new RegExp(`^${p}\\s+(\\d+)([BKMG])`, 'm').exec(stdout);
    if (m) mb += m[1] * unit[m[2]];
  }
  return mb;
}

/** The first run is handed the folder, as Finder would; the others reopen it as the last one used. */
async function launch(i) {
  const log = join(tmpdir(), `carbon-launch-${process.pid}-${i}.json`);
  rmSync(log, { force: true });
  const before = new Set(pids(WEBKIT));
  // Through LaunchServices, which brings the window to the front: WebKit
  // suspends a covered one, and it never paints.
  execFileSync('open', ['-n', '--env', `CARBON_LAUNCH_LOG=${log}`, bundle, ...(i ? [] : ['--args', target])]);
  try {
    for (let waited = 0; waited < 10_000; waited += 50) {
      await sleep(50);
      if (!existsSync(log)) continue;
      // The first run stays open long enough to keep its renders for the next (src/typst/saved.ts).
      await sleep(i ? 20 : 6000);
      const at = JSON.parse(readFileSync(log, 'utf8'));
      if (i && i <= MEMORY_RUNS) {
        await sleep(5000);
        at.memory = footprint([...pids(bin), ...pids(WEBKIT).filter((p) => !before.has(p))]);
      }
      return at;
    }
    return null;
  } finally {
    spawnSync('pkill', ['-f', bin]); // only this build: matched by its full path
    rmSync(log, { force: true });
    await sleep(300);
  }
}

const samples = [];
for (let i = 0, failed = 0; i <= runs; ) {
  const s = await launch(i);
  if (s) samples[i++] = s;
  else if (++failed > 5) throw new Error('the app keeps reporting no milestones: is the screen locked, or its window covered?');
}
if (made) rmSync(made, { recursive: true, force: true });
const [first, ...warm] = samples;
const metric = (xs, unit = 'ms') => {
  const s = [...xs].sort((a, b) => a - b);
  const q = (p) => s[Math.min(s.length - 1, Math.ceil(p * s.length) - 1)];
  const r = (x) => Number(x.toPrecision(4));
  return { median: r(q(0.5)), p95: r(q(0.95)), min: r(s[0]), max: r(s[s.length - 1]), n: s.length, unit };
};
const names = { page: 'launch to page', shell: 'launch to shell', note: 'launch to note', equation: 'launch to first equation', typst: 'launch to typst ready' };
const out = {};
for (const [k, name] of Object.entries(names)) {
  const xs = warm.map((s) => s[k]).filter((x) => x !== undefined);
  if (xs.length) out[name] = metric(xs);
  if (first[k] !== undefined) out[`${name} (first run)`] = metric([first[k]]);
  // Carbon's own share, without the process and webview startup before it.
  if (xs.length && k !== 'page') out[name.replace('launch', 'page')] = metric(warm.filter((s) => s[k] !== undefined).map((s) => s[k] - s.page));
}
const memory = warm.map((s) => s.memory).filter(Boolean);
if (memory.length) out['memory after launch'] = metric(memory, 'MB');
const sizeOf = (p) => (statSync(p).isDirectory() ? readdirSync(p).reduce((n, f) => n + sizeOf(join(p, f)), 0) : statSync(p).size);
const zip = join(tmpdir(), `carbon-size-${process.pid}.zip`);
execFileSync('ditto', ['-c', '-k', '--keepParent', bundle, zip]);
out['app size'] = metric([sizeOf(bundle) / 1048576], 'MB');
out['app size zipped'] = metric([statSync(zip).size / 1048576], 'MB');
rmSync(zip);
const dir = join(root, 'perf/results');
mkdirSync(dir, { recursive: true });
writeFileSync(join(dir, 'app.json'), JSON.stringify(out, null, 2) + '\n');
console.table(Object.fromEntries(Object.entries(out).map(([k, m]) => [k, `${m.median} ${m.unit} (p95 ${m.p95}, n ${m.n})`])));
