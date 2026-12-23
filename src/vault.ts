/**
 * Where notes live: real files on disk, through Tauri's fs plugin.
 *  - FolderVault: a folder of `.typ` files (subfolders included).
 *  - FileVault: a single `.typ` file opened on its own.
 * Paths handed to and from a vault are relative to `root`, with `/` separators.
 */
import { invoke } from '@tauri-apps/api/core';
import { exists, mkdir, readFile, readTextFile, rename, writeFile } from '@tauri-apps/plugin-fs';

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
  read(path: string): Promise<string>;
  write(path: string, content: string): Promise<void>;
  /** Any file in the vault's folder (images and other attachments). */
  readBytes(path: string): Promise<Uint8Array>;
  writeBytes(path: string, content: Uint8Array): Promise<void>;
  exists(path: string): Promise<boolean>;
  /** Absolute path of a vault-relative one. */
  abs(path: string): string;
  /** Move a note to the system trash. */
  remove(path: string): Promise<void>;
  rename(from: string, to: string): Promise<void>;
  mkdir(path: string): Promise<void>;
  /** Move a folder and everything in it to the system trash. */
  removeDir(path: string): Promise<void>;
}

/** Replaces the file in one step, so a crash midway cannot leave half a note (src-tauri/src/save.rs). */
const writeText = (abs: string, text: string) => invoke<void>('write_note', new TextEncoder().encode(text), { headers: { path: encodeURIComponent(abs) } });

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
  read(path: string) {
    return readTextFile(this.abs(path));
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
    return this.writing(path, () => writeText(this.abs(path), content));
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
    await this.ensureParent(to);
    await rename(this.abs(from), this.abs(to));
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
    return readTextFile(this.path);
  }
  async write(path: string, content: string) {
    this.check(path);
    await writeText(this.path, content);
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
