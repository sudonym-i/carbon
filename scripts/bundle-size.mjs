/**
 * Size of the built web UI (run after `pnpm build`). Results →
 * perf/results/bundle.json. The Typst wasm is reported separately.
 */
import { gzipSync } from 'node:zlib';
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync, existsSync } from 'node:fs';
import { join, extname } from 'node:path';

const dist = new URL('../dist/', import.meta.url).pathname;
if (!existsSync(dist)) {
  console.error('dist/ not found: run `pnpm build` first');
  process.exit(1);
}
const walk = (d) => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)]));
const totals = { js: [0, 0], css: [0, 0], wasm: [0, 0], fonts: [0, 0] };
for (const f of walk(dist)) {
  const ext = extname(f);
  const kind = ext === '.js' ? 'js' : ext === '.css' ? 'css' : ext === '.wasm' ? 'wasm' : ['.woff2', '.otf', '.ttf'].includes(ext) ? 'fonts' : null;
  if (!kind) continue;
  const buf = readFileSync(f);
  totals[kind][0] += buf.length;
  totals[kind][1] += gzipSync(buf).length;
}
const kb = (n) => Number((n / 1024).toPrecision(4));
const metric = (v) => ({ median: kb(v), p95: kb(v), min: kb(v), max: kb(v), n: 1, unit: 'KB' });
const out = {};
for (const [k, [raw, gz]] of Object.entries(totals)) {
  out[`${k} raw`] = metric(raw);
  out[`${k} gzip`] = metric(gz);
}
const dir = new URL('../perf/results/', import.meta.url).pathname;
mkdirSync(dir, { recursive: true });
writeFileSync(join(dir, 'bundle.json'), JSON.stringify(out, null, 2) + '\n');
console.table(Object.fromEntries(Object.entries(out).map(([k, v]) => [k, `${v.median} KB`])));
