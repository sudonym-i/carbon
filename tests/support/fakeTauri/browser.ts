/**
 * Browser entry of the fake Tauri backend, bundled to one script by
 * e2e/global-setup.ts and injected with `page.addInitScript` before the app.
 *
 * Seed: `window.__carbonSeed = { files: { path: string | { b64 } }, platform? }`.
 * The fake disk survives reloads (sessionStorage), like a real disk would.
 * Tests drive it through `window.__carbonTest` (the FakeTauri object).
 */
import { createFakeTauri } from './index';

type Seed = { files?: Record<string, string | { b64: string }>; platform?: string };
const w = window as any;
const KEY = '__carbonFakeFs';

const toBytes = (b64: string) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
const toB64 = (bytes: Uint8Array) => {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
};

const seed: Seed = w.__carbonSeed ?? {};
if (seed.platform) Object.defineProperty(navigator, 'platform', { get: () => seed.platform });

const fake = createFakeTauri(w);
const saved = sessionStorage.getItem(KEY);
if (saved) {
  const { files, dirs } = JSON.parse(saved) as { files: Record<string, string>; dirs: string[] };
  for (const d of dirs) fake.fs.dirs.add(d);
  for (const [p, b64] of Object.entries(files)) fake.fs.files.set(p, toBytes(b64));
} else {
  fake.fs.seed(Object.fromEntries(Object.entries(seed.files ?? {}).map(([p, c]) => [p, typeof c === 'string' ? c : toBytes(c.b64)])));
}
addEventListener('pagehide', () => {
  const files = Object.fromEntries([...fake.fs.files].map(([p, b]) => [p, toB64(b)]));
  sessionStorage.setItem(KEY, JSON.stringify({ files, dirs: [...fake.fs.dirs] }));
});

w.__carbonTest = Object.assign(fake, {
  readText: (p: string) => fake.fs.readText(p),
  exists: (p: string) => fake.fs.exists(p),
  list: () => [...fake.fs.files.keys()].sort(),
});
