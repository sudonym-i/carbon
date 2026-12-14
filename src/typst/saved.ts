/**
 * Rendered equations and blocks kept between launches, in IndexedDB, so a
 * note shows them at once instead of when the compiler has loaded.
 *
 * Only snippets that depend on nothing but their own source and the rules
 * before it are kept: no files, packages or dates. They belong to one build of
 * Carbon (`BUILD`), as another may bring another compiler, font or SVG cleanup.
 */

/**
 * The address of the chunk this ends up in: its name has a hash that changes
 * with the app's code and with every asset that refers to. Nothing is kept by
 * the dev server, where it stays the same.
 */
const BUILD = import.meta.env.DEV ? null : import.meta.url;

const DB = 'carbon-renders';
const STORE = 'renders';
const KEY = 'recent';
const MAX_CHARS = 1_500_000;
const MAX_ONE = 64_000;
/** Written this long after the last new render, when typing has paused. */
const WRITE_DELAY = 5000;

/** Anything that reads something besides the source; matching too much only costs a compile. */
const OUTSIDE_RE = /\b(?:import|include|read|image|plugin|json|csv|toml|yaml|xml|cbor|bibliography|datetime|eval)\b/;

/** rules → source → SVG, least recently used first (both levels). */
type Renders = Map<string, Map<string, string>>;
let renders: Renders = new Map();
let build: string | null = null;
let db: IDBDatabase | null = null;
let timer: ReturnType<typeof setTimeout> | undefined;
let loading: Promise<void> | null = null;

const request = <T>(req: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });

/** Load what earlier launches kept. Called first at launch; later calls wait for the same load. */
export const openSaved = (forBuild = BUILD): Promise<void> => (loading ??= load(forBuild).catch(() => undefined));

async function load(forBuild: string | null) {
  if (!forBuild || typeof indexedDB === 'undefined') return;
  const open = indexedDB.open(DB, 1);
  open.onupgradeneeded = () => open.result.createObjectStore(STORE);
  db = await request(open);
  build = forBuild;
  const kept = (await request(db.transaction(STORE).objectStore(STORE).get(KEY))) as { build: string; renders: Renders } | undefined;
  if (kept?.build !== build) return;
  // Newer ones rendered meanwhile go last.
  const now = renders;
  renders = kept.renders;
  for (const [rules, of] of now) for (const [src, svg] of of) put(rules, src, svg);
}

function put(rules: string, src: string, svg: string) {
  const of = renders.get(rules) ?? new Map<string, string>();
  renders.delete(rules);
  renders.set(rules, of);
  of.delete(src);
  of.set(src, svg);
}

/** The SVG of `src` after `rules`, if it was kept. */
export function savedSvg(rules: string, src: string): string | undefined {
  const svg = renders.get(rules)?.get(src);
  if (svg !== undefined) put(rules, src, svg);
  return svg;
}

export function saveSvg(rules: string, src: string, svg: string) {
  if (!build || svg.length > MAX_ONE || OUTSIDE_RE.test(src) || OUTSIDE_RE.test(rules)) return;
  put(rules, src, svg);
  clearTimeout(timer);
  timer = setTimeout(() => void flushSaved(), WRITE_DELAY);
}

/** Write them out now. */
export async function flushSaved(): Promise<void> {
  clearTimeout(timer);
  if (!db) return;
  trim();
  try {
    await request(db.transaction(STORE, 'readwrite').objectStore(STORE).put({ build, renders }, KEY));
  } catch {
    /* out of space: they compile again next time */
  }
}

function trim() {
  let size = 0;
  for (const [rules, of] of renders) {
    size += rules.length;
    for (const [src, svg] of of) size += src.length + svg.length;
  }
  for (const [rules, of] of renders) {
    for (const [src, svg] of of) {
      if (size <= MAX_CHARS) return;
      of.delete(src);
      size -= src.length + svg.length;
    }
    renders.delete(rules);
    size -= rules.length;
  }
}
