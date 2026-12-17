/**
 * Typst Universe packages (`#import "@preview/name:1.0.0"`).
 *
 * The compiler asks for packages synchronously while it compiles. To keep that
 * from blocking on the network, every `@preview/…` import in a source is
 * fetched asynchronously before compiling and kept in memory; downloaded
 * archives are also stored in IndexedDB, so packages used once keep working
 * offline and load instantly on the next launch. Packages imported by other
 * packages are found by scanning the archives and fetched the same way.
 *
 * This runs next to the compiler (in the Typst worker, see engine.ts); the
 * lookup panel only reads the list of stored packages.
 */

import { requestSync } from './requestSync.ts';

const REGISTRY = 'https://packages.typst.org/preview/';
const IMPORT_RE = /@preview\/([a-z0-9][a-z0-9-]*):(\d+\.\d+\.\d+)/g;

/** `name-version` → gzipped package archive. */
const archives = new Map<string, Uint8Array>();
const pending = new Map<string, Promise<boolean>>();

const keyOf = (name: string, version: string) => `${name}-${version}`;

// ---------------------------------------------------------------- IndexedDB

const DB = 'carbon-typst-packages';
const STORE = 'archives';
let dbp: Promise<IDBDatabase | null> | null = null;

function db(): Promise<IDBDatabase | null> {
  return (dbp ??= new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(STORE);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  }));
}

async function idbGet(key: string): Promise<Uint8Array | undefined> {
  const d = await db();
  if (!d) return undefined;
  return new Promise((resolve) => {
    try {
      const req = d.transaction(STORE).objectStore(STORE).get(key);
      req.onsuccess = () => resolve(req.result instanceof Uint8Array ? req.result : undefined);
      req.onerror = () => resolve(undefined);
    } catch {
      resolve(undefined);
    }
  });
}

async function idbPut(key: string, data: Uint8Array) {
  const d = await db();
  if (!d) return;
  try {
    d.transaction(STORE, 'readwrite').objectStore(STORE).put(data, key);
  } catch {
    /* storage full or unavailable: the package still works this session */
  }
}

async function idbKeys(): Promise<string[]> {
  const d = await db();
  if (!d) return [];
  return new Promise((resolve) => {
    try {
      const req = d.transaction(STORE).objectStore(STORE).getAllKeys();
      req.onsuccess = () => resolve(req.result.map(String));
      req.onerror = () => resolve([]);
    } catch {
      resolve([]);
    }
  });
}

// ---------------------------------------------------------------- fetching

/** Imports of other packages inside a package archive (`.tar.gz`). */
async function dependencies(archive: Uint8Array): Promise<[string, string][]> {
  try {
    const stream = new Blob([archive as BlobPart]).stream().pipeThrough(new DecompressionStream('gzip'));
    const tar = new Uint8Array(await new Response(stream).arrayBuffer());
    const deps = new Map<string, [string, string]>();
    const utf8 = new TextDecoder();
    // POSIX tar: 512-byte header (name at 0, octal size at 124), then the padded file data.
    for (let off = 0; off + 512 <= tar.length; ) {
      const name = utf8.decode(tar.subarray(off, off + 100)).replace(/\0.*$/s, '');
      if (!name) break;
      const size = parseInt(utf8.decode(tar.subarray(off + 124, off + 136)).replace(/\0.*$/s, '').trim() || '0', 8);
      if (name.endsWith('.typ')) {
        const src = utf8.decode(tar.subarray(off + 512, off + 512 + size));
        for (const m of src.matchAll(IMPORT_RE)) deps.set(keyOf(m[1], m[2]), [m[1], m[2]]);
      }
      off += 512 + Math.ceil(size / 512) * 512;
    }
    return [...deps.values()];
  } catch {
    return [];
  }
}

/** Waits before trying again, in ms. Short, as the note's preview waits too. */
const RETRY_AFTER = [300, 1000];

/** Read an archive from the registry. One dropped connection or busy server must not make a package “not found”. */
async function fetchArchive(key: string): Promise<Uint8Array | undefined> {
  for (let attempt = 0; ; attempt++) {
    try {
      const res = await fetch(`${REGISTRY}${key}.tar.gz`);
      if (res.ok) return new Uint8Array(await res.arrayBuffer());
      if (res.status < 500 && res.status !== 429) return undefined; // no such package
    } catch {
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return undefined;
    }
    if (attempt === RETRY_AFTER.length) return undefined;
    await new Promise((r) => setTimeout(r, RETRY_AFTER[attempt]));
  }
}

async function download(key: string): Promise<Uint8Array | undefined> {
  const stored = await idbGet(key);
  if (stored) return stored;
  const data = await fetchArchive(key);
  if (data) idbPut(key, data);
  return data;
}

/** Make a package and everything it imports available in memory. */
function ensure(name: string, version: string): Promise<boolean> {
  const key = keyOf(name, version);
  if (archives.has(key)) return Promise.resolve(true);
  let job = pending.get(key);
  if (!job) {
    job = (async () => {
      const data = await download(key);
      if (!data) return false;
      archives.set(key, data);
      await Promise.all((await dependencies(data)).map(([n, v]) => ensure(n, v)));
      return true;
    })().finally(() => pending.delete(key));
    pending.set(key, job);
  }
  return job;
}

/** Fetch every package `src` imports before it is compiled. */
export async function prefetchPackages(src: string): Promise<void> {
  if (!src.includes('@preview/')) return;
  const jobs: Promise<boolean>[] = [];
  for (const m of src.matchAll(IMPORT_RE)) jobs.push(ensure(m[1], m[2]));
  await Promise.all(jobs);
}

/** Called by the compiler mid-compilation; misses only for imports built at runtime. */
export function pullSync(name: string, version: string): Uint8Array | undefined {
  const key = keyOf(name, version);
  const hit = archives.get(key);
  if (hit) return hit;
  const data = requestSync(`${REGISTRY}${key}.tar.gz`);
  if (!data) return undefined;
  archives.set(key, data);
  idbPut(key, data);
  return data;
}

/** Packages available offline (`name-version`), newest first. */
export async function cachedPackages(): Promise<string[]> {
  const keys = new Set([...(await idbKeys()), ...archives.keys()]);
  return [...keys].sort().reverse();
}

/** Extra help for package errors (offline, typo in the name, missing version). */
export function packageHint(message: string): string {
  if (/package not found|failed to download package|failed to load package/i.test(message)) {
    if (typeof navigator !== 'undefined' && !navigator.onLine) return 'You are offline. A package downloads once and works offline after that.';
    return 'Check the package name and version on typst.app/universe — imports need an exact version, like "@preview/cetz:0.4.2".';
  }
  if (/expected.*version|package specification/i.test(message)) return 'Package imports need the full form "@preview/name:1.2.3".';
  return '';
}
