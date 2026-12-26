/**
 * In-memory POSIX filesystem behind the fake `plugin:fs|*` commands.
 * Paths are absolute (`/vault/note.typ`). Writes notify watchers like the real
 * notify-based watcher does, including writes the app makes itself.
 *
 * Like a Mac's disk, it keeps names as they were given but finds them whatever
 * their case or accent encoding: writing `B.typ` replaces `b.typ`.
 */

export interface DirEntry {
  name: string;
  isDirectory: boolean;
  isFile: boolean;
  isSymlink: boolean;
}

interface Watcher {
  paths: string[];
  recursive: boolean;
  delayMs: number;
  notify: (event: { type: unknown; paths: string[]; attrs: Record<string, unknown> }) => void;
}

const enc = new TextEncoder();
const dec = new TextDecoder();

export function norm(p: string): string {
  if (!p.startsWith('/')) throw new Error(`fake fs: path must be absolute: ${p}`);
  const out: string[] = [];
  for (const part of p.split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') out.pop();
    else out.push(part);
  }
  return '/' + out.join('/');
}
const parentOf = (p: string) => (p === '/' ? '/' : p.slice(0, p.lastIndexOf('/')) || '/');
const under = (dir: string, p: string) => (dir === '/' ? '' : dir) + p.slice(p.lastIndexOf('/'));
const fold = (p: string) => p.normalize('NFC').toLowerCase();

export class FakeFs {
  readonly files = new Map<string, Uint8Array>();
  readonly dirs = new Set<string>(['/']);
  private watchers = new Map<number, Watcher>();
  private nextRid = 1;
  /** Tell names apart by case and accent encoding, as Linux does. */
  caseSensitive = false;

  /** The path as the disk has it, or would have it if nothing is there. */
  private at(p: string): string {
    p = norm(p);
    if (this.caseSensitive || this.files.has(p) || this.dirs.has(p)) return p;
    const want = fold(p);
    for (const name of [...this.files.keys(), ...this.dirs]) if (fold(name) === want) return name;
    return under(this.at(parentOf(p)), p);
  }

  /** Create files (and their folders) from a `{ path: text | bytes }` map. */
  seed(tree: Record<string, string | Uint8Array>) {
    for (const [p, c] of Object.entries(tree)) this.writeRaw(norm(p), typeof c === 'string' ? enc.encode(c) : c, true);
  }

  exists(p: string) {
    p = this.at(p);
    return this.files.has(p) || this.dirs.has(p);
  }
  /** Two ways to write the path of one entry. */
  isSame(a: string, b: string) {
    return this.at(a) === this.at(b);
  }
  isDir(p: string) {
    return this.dirs.has(this.at(p));
  }
  read(p: string): Uint8Array {
    const f = this.files.get(this.at(p));
    if (!f) throw new Error(`No such file or directory (os error 2): ${p}`);
    return f;
  }
  readText(p: string) {
    return dec.decode(this.read(p));
  }
  write(p: string, data: Uint8Array | string) {
    this.writeRaw(this.at(p), typeof data === 'string' ? enc.encode(data) : data, false);
  }
  mkdir(p: string, recursive = false) {
    p = this.at(p);
    if (this.dirs.has(p)) {
      if (!recursive) throw new Error(`File exists (os error 17): ${p}`);
      return;
    }
    const parent = parentOf(p);
    if (!this.dirs.has(parent)) {
      if (!recursive) throw new Error(`No such file or directory (os error 2): ${parent}`);
      this.mkdir(parent, true);
    }
    this.dirs.add(p);
  }
  /** The file at `p`, or every file in the folder. */
  under(p: string): string[] {
    p = this.at(p);
    return [...this.files.keys()].filter((f) => f === p || f.startsWith(p + '/'));
  }
  readDir(p: string): DirEntry[] {
    p = this.at(p);
    if (!this.dirs.has(p)) throw new Error(`No such file or directory (os error 2): ${p}`);
    const prefix = p === '/' ? '/' : p + '/';
    const seen = new Map<string, DirEntry>();
    const add = (full: string, dir: boolean) => {
      if (!full.startsWith(prefix) || full === p) return;
      const rest = full.slice(prefix.length);
      if (rest.includes('/')) return;
      seen.set(rest, { name: rest, isDirectory: dir, isFile: !dir, isSymlink: false });
    };
    for (const d of this.dirs) add(d, true);
    for (const f of this.files.keys()) add(f, false);
    return [...seen.values()];
  }
  /** What the native `scan_folder` lists (src-tauri/src/scan.rs). */
  scan(root: string): { files: string[]; folders: string[] } {
    root = this.at(root);
    if (!this.dirs.has(root)) throw new Error(`Folder not found: ${root}`);
    const prefix = root === '/' ? '/' : root + '/';
    const listed = (p: string) => p.startsWith(prefix) && !/(^|\/)(\.|node_modules(\/|$))/.test(p.slice(prefix.length));
    const rel = (p: string) => p.slice(prefix.length);
    return {
      files: [...this.files.keys()].filter((p) => p.endsWith('.typ') && listed(p)).map(rel),
      folders: [...this.dirs].filter((p) => p !== root && listed(p)).map(rel),
    };
  }
  remove(p: string, recursive = false) {
    p = this.at(p);
    if (this.files.delete(p)) return this.changed([p], 'remove');
    if (!this.dirs.has(p)) throw new Error(`No such file or directory (os error 2): ${p}`);
    const prefix = p + '/';
    const inside = [...this.files.keys(), ...this.dirs].filter((x) => x.startsWith(prefix));
    if (inside.length && !recursive) throw new Error(`Directory not empty (os error 66): ${p}`);
    for (const x of inside) {
      this.files.delete(x);
      this.dirs.delete(x);
    }
    this.dirs.delete(p);
    this.changed([p, ...inside], 'remove');
  }
  rename(from: string, to: string) {
    from = this.at(from);
    const there = this.at(to);
    to = under(this.at(parentOf(norm(to))), norm(to));
    if (!this.dirs.has(parentOf(to))) throw new Error(`No such file or directory (os error 2): ${to}`);
    const f = this.files.get(from);
    if (there !== from && this.dirs.has(there)) throw new Error(f ? `Is a directory (os error 21): ${to}` : `Directory not empty (os error 66): ${to}`);
    if (f) {
      // What was there is replaced without a word.
      if (there !== from) this.files.delete(there);
      this.files.delete(from);
      this.files.set(to, f);
      return this.changed([from, to], 'rename');
    }
    if (!this.dirs.has(from)) throw new Error(`No such file or directory (os error 2): ${from}`);
    const prefix = from + '/';
    for (const d of [...this.dirs]) if (d === from || d.startsWith(prefix)) {
      this.dirs.delete(d);
      this.dirs.add(to + d.slice(from.length));
    }
    for (const [k, v] of [...this.files]) if (k.startsWith(prefix)) {
      this.files.delete(k);
      this.files.set(to + k.slice(from.length), v);
    }
    this.changed([from, to], 'rename');
  }
  stat(p: string) {
    p = this.at(p);
    const file = this.files.get(p);
    if (!file && !this.dirs.has(p)) throw new Error(`No such file or directory (os error 2): ${p}`);
    return {
      isFile: !!file,
      isDirectory: !file,
      isSymlink: false,
      size: file?.length ?? 0,
      mtime: Date.now(),
      atime: Date.now(),
      birthtime: Date.now(),
      readonly: false,
      fileAttributes: null,
      dev: 0, ino: 0, mode: 0o644, nlink: 1, uid: 0, gid: 0, rdev: 0, blksize: 4096, blocks: 0,
    };
  }

  /** A change made by another program: write and notify watchers. */
  externalWrite(p: string, data: string | Uint8Array) {
    this.write(p, data);
  }
  externalRemove(p: string) {
    this.remove(p, true);
  }

  // ------------------------------------------------------------ watching

  watch(paths: string[], recursive: boolean, delayMs: number, notify: Watcher['notify']): number {
    const rid = this.nextRid++;
    this.watchers.set(rid, { paths: paths.map((p) => this.at(p)), recursive, delayMs, notify });
    return rid;
  }
  unwatch(rid: number) {
    return this.watchers.delete(rid);
  }
  get watcherCount() {
    return this.watchers.size;
  }
  /** Delay applied to every watcher, overriding what the app asked for (tests want it fast). */
  watchDelayOverride: number | null = 0;

  private writeRaw(p: string, data: Uint8Array, quiet: boolean) {
    const parent = parentOf(p);
    if (!this.dirs.has(parent)) {
      if (!quiet) throw new Error(`No such file or directory (os error 2): ${parent}`);
      this.mkdir(parent, true);
    }
    if (this.dirs.has(p)) throw new Error(`Is a directory (os error 21): ${p}`);
    this.files.set(p, new Uint8Array(data));
    if (!quiet) this.changed([p], 'modify');
  }

  private changed(paths: string[], kind: string) {
    for (const w of this.watchers.values()) {
      const hit = paths.filter((p) =>
        w.paths.some((root) => p === root || (p.startsWith(root + '/') && (w.recursive || !p.slice(root.length + 1).includes('/')))),
      );
      if (!hit.length) continue;
      const delay = this.watchDelayOverride ?? w.delayMs;
      setTimeout(() => w.notify({ type: { [kind]: { kind: 'any' } }, paths: hit, attrs: {} }), delay);
    }
  }
}
