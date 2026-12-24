/**
 * The web version's disk: files and folders by absolute path, in IndexedDB.
 * It behaves like the real one as far as the app can tell, including telling
 * watchers what changed, so that other browser tabs follow along.
 */
import type { WatchEvent } from '@tauri-apps/plugin-fs';

const DB = 'carbon-files';
const STORE = 'entries';

/** A file's bytes, or null for a folder. */
type Entry = Uint8Array | null;

const parentOf = (path: string) => path.slice(0, path.lastIndexOf('/'));
/** Everything inside a folder: `0` is the character after `/`. */
const inside = (dir: string) => IDBKeyRange.bound(`${dir}/`, `${dir}0`, true, true);
const taken = (path: string) => new Error(`Something is already at ${path}`);
const missing = (path: string) => new Error(`No such file or folder: ${path}`);
const full = () => new Error('This browser’s storage is full. Free some space on this device, or delete notes you no longer need.');

let opened: Promise<IDBDatabase> | null = null;
let db: IDBDatabase | null = null;

function open(): Promise<IDBDatabase> {
  return (opened ??= new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => {
      db = req.result;
      restoreUnfinished(db);
      // The browser can drop the connection: open a new one next time.
      db.onclose = () => (opened = db = null);
      resolve(db);
    };
    req.onerror = () => reject(req.error);
  }).catch((e) => {
    opened = null;
    throw e;
  }));
}

/** Run `work` in one transaction: all of it happens, or none. */
async function transact<T>(mode: IDBTransactionMode, work: (entries: IDBObjectStore) => IDBRequest<T> | void): Promise<T> {
  // With the database open, this gets to `work` without waiting: a page being closed has no later.
  const tx = (db ?? (await open())).transaction(STORE, mode);
  return new Promise<T>((resolve, reject) => {
    let req: IDBRequest<T> | void;
    tx.oncomplete = () => resolve(req ? req.result : (undefined as T));
    tx.onabort = () => reject(tx.error?.name === 'QuotaExceededError' ? full() : (tx.error ?? new Error('The browser could not store this.')));
    req = work(tx.objectStore(STORE));
  });
}

/** Record the folders above `path`, leaving those that exist alone. */
function addParents(entries: IDBObjectStore, path: string) {
  for (let dir = parentOf(path); dir; dir = parentOf(dir)) {
    entries.add(null, dir).onerror = (e) => {
      e.preventDefault(); // already there
      e.stopPropagation();
    };
  }
}

// ---------------------------------------------------------------- closing the page

/**
 * A page being closed takes its unfinished transactions with it. The notes
 * still being written then are put in local storage, which does not wait, and
 * go to the database the next time it is opened.
 */
const UNFINISHED = 'carbon:unfinished:';
const writing = new Map<string, Uint8Array>();

/** Call when the page closes, after starting the last writes. */
export function keepUnfinished() {
  for (const [path, bytes] of writing) {
    if (!path.endsWith('.typ')) continue; // images are large, and can be added again
    try {
      localStorage.setItem(UNFINISHED + path, new TextDecoder().decode(bytes));
    } catch {
      /* full or blocked */
    }
  }
}

/** This or another tab has written the note since: what was kept is out of date. */
function finished(path: string, bytes: Uint8Array) {
  if (writing.get(path) === bytes) writing.delete(path);
  if (typeof localStorage !== 'undefined') localStorage.removeItem(UNFINISHED + path);
}

/** Runs before any other transaction of this page. */
function restoreUnfinished(db: IDBDatabase) {
  if (typeof localStorage === 'undefined') return;
  const keys = Object.keys(localStorage).filter((k) => k.startsWith(UNFINISHED));
  if (!keys.length) return;
  const tx = db.transaction(STORE, 'readwrite');
  for (const key of keys) {
    const path = key.slice(UNFINISHED.length);
    addParents(tx.objectStore(STORE), path);
    tx.objectStore(STORE).put(new TextEncoder().encode(localStorage.getItem(key)!), path);
  }
  tx.oncomplete = () => keys.forEach((k) => localStorage.removeItem(k));
}

// ---------------------------------------------------------------- reading

export async function read(path: string): Promise<Uint8Array<ArrayBuffer>> {
  const entry = await transact<Entry | undefined>('readonly', (s) => s.get(path));
  if (!entry) throw missing(path);
  return entry as Uint8Array<ArrayBuffer>;
}

export const exists = async (path: string) => (await transact('readonly', (s) => s.count(path))) > 0;

/** Every file under `dir`, with paths relative to it. */
export async function readAll(dir: string): Promise<{ path: string; bytes: Uint8Array<ArrayBuffer> }[]> {
  const found: { path: string; bytes: Uint8Array<ArrayBuffer> }[] = [];
  await transact('readonly', (s) => {
    const req = s.openCursor(inside(dir));
    req.onsuccess = () => {
      const at = req.result;
      if (!at) return;
      if (at.value) found.push({ path: String(at.key).slice(dir.length + 1), bytes: at.value });
      at.continue();
    };
  });
  return found;
}

/** Notes and folders under `root`, as the desktop app's `scan_folder` lists them (src-tauri/src/scan.rs). */
export async function scan(root: string): Promise<{ files: string[]; folders: string[] }> {
  const files: string[] = [];
  const folders: string[] = [];
  await transact('readonly', (s) => {
    const paths = s.getAllKeys(inside(root));
    paths.onsuccess = () => {
      for (const key of paths.result) {
        const rel = String(key).slice(root.length + 1);
        if (isHidden(rel)) continue;
        // The name does not tell: folders can be called `x.typ`, and files can have no extension.
        s.get(key).onsuccess = (e) => {
          if ((e.target as IDBRequest<Entry>).result === null) folders.push(rel);
          else if (rel.endsWith('.typ')) files.push(rel);
        };
      }
    };
  });
  return { files, folders };
}

/** What the app leaves out of the file tree. */
export const isHidden = (rel: string) => rel.split('/').some((part) => part.startsWith('.') || part === 'node_modules');

// ---------------------------------------------------------------- changing

/** With `isNew`, only if nothing is there. */
export async function write(path: string, bytes: Uint8Array, isNew = false): Promise<void> {
  // Not a new note: written at the next start instead, it could replace something.
  if (!isNew) writing.set(path, bytes);
  try {
    await transact('readwrite', (s) => {
      addParents(s, path);
      if (isNew) s.add(bytes, path);
      else s.put(bytes, path);
    }).catch((e) => {
      throw (e as DOMException)?.name === 'ConstraintError' ? taken(path) : e;
    });
    finished(path, bytes);
  } catch (e) {
    if (writing.get(path) === bytes) writing.delete(path);
    throw e;
  }
  changed({ modify: { kind: 'data', mode: 'any' } }, [path]);
}

export async function mkdir(path: string): Promise<void> {
  await transact('readwrite', (s) => addParents(s, `${path}/`));
  changed({ create: { kind: 'folder' } }, [path]);
}

/** Remove a file, or a folder with everything in it. */
export async function remove(path: string): Promise<void> {
  const gone = await within(path);
  await transact('readwrite', (s) => {
    s.delete(path);
    s.delete(inside(path));
  });
  changed({ remove: { kind: 'any' } }, gone);
}

/** Rename or move a file, or a folder with everything in it. Fails if something is at `to`. */
export async function rename(from: string, to: string): Promise<void> {
  if (from === to) return;
  const moved = await within(from);
  let isTaken = false;
  await transact('readwrite', (s) => {
    s.count(to).onsuccess = (e) => {
      isTaken = (e.target as IDBRequest<number>).result > 0;
      if (isTaken) return;
      addParents(s, to);
      for (const path of moved) {
        const req: IDBRequest<Entry> = s.get(path);
        req.onsuccess = () => {
          s.put(req.result, to + path.slice(from.length));
          s.delete(path);
        };
      }
    };
  });
  if (isTaken) throw taken(to);
  changed({ modify: { kind: 'rename', mode: 'any' } }, moved.flatMap((p) => [p, to + p.slice(from.length)]));
}

/** A path and all the paths below it. */
async function within(path: string): Promise<string[]> {
  if (!(await exists(path))) throw missing(path);
  return [path, ...(await transact('readonly', (s) => s.getAllKeys(inside(path)))).map(String)];
}

// ---------------------------------------------------------------- watching

type Watcher = { root: string; notify: (events: WatchEvent[]) => void };
const watchers = new Map<number, Watcher>();
let nextWatcher = 1;

/** Carries changes to Carbon's other tabs. */
const others = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel(DB);
if (others) others.onmessage = (e: MessageEvent<WatchEvent>) => tell(e.data);

function tell(event: WatchEvent) {
  for (const w of watchers.values()) {
    const paths = event.paths.filter((p) => p === w.root || p.startsWith(`${w.root}/`));
    if (paths.length) w.notify([{ ...event, paths }]);
  }
}

function changed(type: WatchEvent['type'], paths: string[]) {
  const event: WatchEvent = { type, paths, attrs: null };
  others?.postMessage(event);
  // Like a real disk, which also reports the app's own changes.
  setTimeout(() => tell(event));
}

export function watch(root: string, notify: Watcher['notify']): number {
  watchers.set(nextWatcher, { root, notify });
  return nextWatcher++;
}
export const unwatch = (id: number) => void watchers.delete(id);
