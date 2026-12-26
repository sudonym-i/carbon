/**
 * Where notes live: real files on disk, through Tauri's fs plugin.
 *  - FolderVault: a folder of `.typ` files (subfolders included).
 *  - FileVault: a single `.typ` file opened on its own.
 * Paths handed to and from a vault are relative to `root`, with `/` separators.
 */
import { invoke } from '@tauri-apps/api/core';
import { exists, mkdir, readFile, writeFile } from '@tauri-apps/plugin-fs';

export interface Listing {
  files: string[];
  folders: string[];
}

export interface Vault {
  readonly kind: 'folder' | 'file';
  /** Absolute folder the vault's relative paths resolve against. */
  readonly root: string;
  readonly name: string;
  list(): Promise<string[]>;
  /** Notes plus every visible subfolder (so empty folders can be shown too). */
  scan(): Promise<Listing>;
  /** A note's text, with `\n` line endings. Fails for a file that is not UTF-8. */
  read(path: string): Promise<string>;
  /** The same for a file whose text, as it is on disk, was read elsewhere (at launch). */
  adopt(path: string, raw: string): string;
  /** Save a note, with the line endings and byte order mark it was read with. */
  write(path: string, content: string): Promise<void>;
  /** Save a new note. Fails if something is there already. */
  create(path: string, content: string): Promise<void>;
  /** Any file in the vault's folder (images and other attachments). */
  readBytes(path: string): Promise<Uint8Array>;
  writeBytes(path: string, content: Uint8Array): Promise<void>;
  exists(path: string): Promise<boolean>;
  /** Absolute path of a vault-relative one. */
  abs(path: string): string;
  /** Move a note to the system trash. */
  remove(path: string): Promise<void>;
  /** Rename or move a note or folder, making the folders above `to`. Fails if something is there already. */
  rename(from: string, to: string): Promise<void>;
  mkdir(path: string): Promise<void>;
  /** Move a folder and everything in it to the system trash. */
  removeDir(path: string): Promise<void>;
}

/** Replaces the file in one step, so a crash midway cannot leave half a note (src-tauri/src/save.rs). */
const writeText = (abs: string, text: string, isNew = false) =>
  invoke<void>('write_note', new TextEncoder().encode(text), { headers: { path: encodeURIComponent(abs), ...(isNew && { new: '1' }) } });

/**
 * Not the plugin's `readTextFile`: that one puts `\uFFFD` for whatever is not
 * UTF-8, and the next save would replace the real text with it for good.
 */
async function readText(abs: string): Promise<string> {
  const bytes = await readFile(abs);
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    throw new Error(`“${baseName(abs)}” is not UTF-8 text, and saving it from Carbon would damage it. Convert it to UTF-8 first.`);
  }
}

const BOM = '\ufeff';
/** What the editor does not keep of a file's text, to write it back the way it was. */
class Formats {
  private byPath = new Map<string, { bom: boolean; eol: string }>();

  /** The text for the editor. */
  read(path: string, raw: string): string {
    const bom = raw.startsWith(BOM);
    const text = bom ? raw.slice(1) : raw;
    if (!text.includes('\r')) {
      if (bom) this.byPath.set(path, { bom, eol: '\n' });
      else this.byPath.delete(path);
      return text;
    }
    // Where a file mixes them, the most frequent one.
    const count = new Map<string, number>();
    for (const [eol] of text.matchAll(/\r\n?|\n/g)) count.set(eol, (count.get(eol) ?? 0) + 1);
    const [eol] = [...count].reduce((a, b) => (b[1] > a[1] ? b : a));
    this.byPath.set(path, { bom, eol });
    return text.replace(/\r\n?/g, '\n');
  }

  /** The text for the disk. */
  write(path: string, text: string): string {
    const f = this.byPath.get(path);
    if (!f) return text;
    return (f.bom ? BOM : '') + (f.eol === '\n' ? text : text.replace(/\n/g, f.eol));
  }

  /** A file, or a folder with everything in it, has a new path. */
  move(from: string, to: string) {
    for (const [path, f] of [...this.byPath]) {
      if (path !== from && !path.startsWith(`${from}/`)) continue;
      this.byPath.delete(path);
      this.byPath.set(to + path.slice(from.length), f);
    }
  }
}

const trash = (abs: string) => invoke<void>('trash_path', { path: abs });

/** Same order as `localeCompare`, without setting up a collator per comparison. */
const byName = new Intl.Collator().compare;

/** A listing from the native side, which sends it in no particular order. */
export const inOrder = ({ files, folders }: Listing): Listing => ({ files: files.sort(byName), folders: folders.sort(byName) });

const sep = (p: string) => (p.includes('\\') && !p.includes('/') ? '\\' : '/');
const trimEnd = (p: string) => (p.length > 1 ? p.replace(/[\\/]+$/, '') : p);
export const baseName = (p: string) => trimEnd(p).split(/[\\/]/).pop()!;
export const parentDir = (p: string) => {
  p = trimEnd(p);
  const i = Math.max(p.lastIndexOf('/'), p.lastIndexOf('\\'));
  return i <= 0 ? p.slice(0, i + 1) || p : p.slice(0, i);
};
/** Join a `/`-separated relative path onto `root`, using the root's own separator. */
const join = (root: string, path: string) => {
  const s = sep(root);
  return root + s + path.split('/').join(s);
};

export class FolderVault implements Vault {
  readonly kind = 'folder';
  readonly root: string;
  private formats = new Formats();
  constructor(root: string) {
    this.root = trimEnd(root);
  }
  get name() {
    return baseName(this.root);
  }
  abs(path: string) {
    return join(this.root, path);
  }

  async list() {
    return (await this.scan()).files;
  }
  async scan() {
    return inOrder(await invoke<Listing>('scan_folder', { path: this.root }));
  }
  async read(path: string) {
    return this.adopt(path, await readText(this.abs(path)));
  }
  adopt(path: string, raw: string) {
    return this.formats.read(path, raw);
  }
  /** Create the folders above `path` if it is in a subfolder. */
  private async ensureParent(path: string) {
    if (path.includes('/')) await mkdir(parentDir(this.abs(path)), { recursive: true });
  }
  /** Write, creating the folders above `path` only if that fails: they nearly always exist. */
  private async writing(path: string, write: () => Promise<void>) {
    try {
      await write();
    } catch (e) {
      if (!path.includes('/')) throw e;
      await this.ensureParent(path);
      await write();
    }
  }
  write(path: string, content: string) {
    return this.writing(path, () => writeText(this.abs(path), this.formats.write(path, content)));
  }
  async create(path: string, content: string) {
    await this.writing(path, () => writeText(this.abs(path), content, true));
    this.adopt(path, content); // an earlier note of this name may have had other line endings
  }
  readBytes(path: string) {
    return readFile(this.abs(path));
  }
  writeBytes(path: string, content: Uint8Array) {
    return this.writing(path, () => writeFile(this.abs(path), content));
  }
  exists(path: string) {
    return exists(this.abs(path));
  }
  remove(path: string) {
    return trash(this.abs(path));
  }
  async rename(from: string, to: string) {
    await invoke<void>('rename_item', { from: this.abs(from), to: this.abs(to) });
    this.formats.move(from, to);
  }
  mkdir(path: string) {
    return mkdir(this.abs(path), { recursive: true });
  }
  removeDir(path: string) {
    if (!path) throw new Error('Refusing to delete the whole folder');
    return trash(this.abs(path));
  }
}

/** One file opened on its own. Only that file is visible and writable. */
export class FileVault implements Vault {
  readonly kind = 'file';
  readonly root: string;
  readonly file: string;
  private formats = new Formats();
  constructor(readonly path: string) {
    this.root = parentDir(path);
    this.file = baseName(path);
  }
  get name() {
    return this.file.replace(/\.typ$/, '');
  }
  private check(path: string) {
    if (path !== this.file) throw new Error('Only the opened file is available. Open its folder to work with other notes.');
  }
  async list() {
    return [this.file];
  }
  async scan() {
    return { files: [this.file], folders: [] };
  }
  async read(path: string) {
    this.check(path);
    return this.adopt(path, await readText(this.path));
  }
  adopt(path: string, raw: string) {
    return this.formats.read(path, raw);
  }
  async write(path: string, content: string) {
    this.check(path);
    await writeText(this.path, this.formats.write(path, content));
  }
  abs(path: string) {
    return join(this.root, path);
  }
  /** Files next to the opened one are readable only if the OS granted them (e.g. dropped). */
  readBytes(path: string) {
    return readFile(this.abs(path));
  }
  async writeBytes(): Promise<void> {
    throw new Error('Open the folder to add images to it.');
  }
  exists(path: string) {
    return exists(this.abs(path)).catch(() => false);
  }
  async remove(path: string) {
    this.check(path);
    await trash(this.path);
  }
  async create(): Promise<void> {
    throw new Error('Open the folder to create notes.');
  }
  async rename(): Promise<void> {
    throw new Error('Open the folder to rename notes.');
  }
  async mkdir(): Promise<void> {
    throw new Error('Open the folder to add folders to it.');
  }
  async removeDir(): Promise<void> {
    throw new Error('Open the folder to delete folders.');
  }
}

/** What `recent` / `last-vault` remember. */
export interface VaultRef {
  kind: 'folder' | 'file';
  path: string;
}

export const vaultRef = (v: Vault): VaultRef => ({ kind: v.kind, path: v instanceof FileVault ? v.path : v.root });
export const fromRef = (r: VaultRef): Vault => (r.kind === 'file' ? new FileVault(r.path) : new FolderVault(r.path));
