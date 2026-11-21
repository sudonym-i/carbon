/**
 * Where notes live: real files on disk, through Tauri's fs plugin.
 *  - FolderVault: a folder of `.typ` files (subfolders included).
 *  - FileVault: a single `.typ` file opened on its own.
 * Paths handed to and from a vault are relative to `root`, with `/` separators.
 */
import { exists, mkdir, readDir, readFile, readTextFile, remove, rename, writeFile, writeTextFile } from '@tauri-apps/plugin-fs';

export interface Vault {
  readonly kind: 'folder' | 'file';
  /** Absolute folder the vault's relative paths resolve against. */
  readonly root: string;
  readonly name: string;
  list(): Promise<string[]>;
  read(path: string): Promise<string>;
  write(path: string, content: string): Promise<void>;
  /** Any file in the vault's folder (images and other attachments). */
  readBytes(path: string): Promise<Uint8Array>;
  writeBytes(path: string, content: Uint8Array): Promise<void>;
  exists(path: string): Promise<boolean>;
  /** Absolute path of a vault-relative one. */
  abs(path: string): string;
  remove(path: string): Promise<void>;
  rename(from: string, to: string): Promise<void>;
}

const sep = (p: string) => (p.includes('\\') && !p.includes('/') ? '\\' : '/');
const trimEnd = (p: string) => (p.length > 1 ? p.replace(/[\\/]+$/, '') : p);
export const baseName = (p: string) => trimEnd(p).split(/[\\/]/).pop()!;
export const parentDir = (p: string) => {
  p = trimEnd(p);
  const i = Math.max(p.lastIndexOf('/'), p.lastIndexOf('\\'));
  return i <= 0 ? p.slice(0, i + 1) || p : p.slice(0, i);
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
    const s = sep(this.root);
    return this.root + s + path.split('/').join(s);
  }

  async list() {
    const out: string[] = [];
    const walk = async (rel: string) => {
      const entries = await readDir(rel ? this.abs(rel) : this.root);
      await Promise.all(
        entries.map(async (e) => {
          if (e.name.startsWith('.') || e.name === 'node_modules') return;
          if (e.isDirectory) await walk(`${rel}${e.name}/`);
          else if (e.isFile && e.name.endsWith('.typ')) out.push(rel + e.name);
        }),
      );
    };
    await walk('');
    return out.sort((a, b) => a.localeCompare(b));
  }
  read(path: string) {
    return readTextFile(this.abs(path));
  }
  async write(path: string, content: string) {
    if (path.includes('/')) await mkdir(parentDir(this.abs(path)), { recursive: true });
    await writeTextFile(this.abs(path), content);
  }
  readBytes(path: string) {
    return readFile(this.abs(path));
  }
  async writeBytes(path: string, content: Uint8Array) {
    if (path.includes('/')) await mkdir(parentDir(this.abs(path)), { recursive: true });
    await writeFile(this.abs(path), content);
  }
  exists(path: string) {
    return exists(this.abs(path));
  }
  remove(path: string) {
    return remove(this.abs(path));
  }
  async rename(from: string, to: string) {
    if (to.includes('/')) await mkdir(parentDir(this.abs(to)), { recursive: true });
    await rename(this.abs(from), this.abs(to));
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
  async read(path: string) {
    this.check(path);
    return readTextFile(this.path);
  }
  async write(path: string, content: string) {
    this.check(path);
    await writeTextFile(this.path, content);
  }
  abs(path: string) {
    const s = sep(this.root);
    return this.root + s + path.split('/').join(s);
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
    await remove(this.path);
  }
  async rename(): Promise<void> {
    throw new Error('Open the folder to rename notes.');
  }
}

/** What `recent` / `last-vault` remember. */
export interface VaultRef {
  kind: 'folder' | 'file';
  path: string;
}

export const vaultRef = (v: Vault): VaultRef => ({ kind: v.kind, path: v instanceof FileVault ? v.path : v.root });
export const fromRef = (r: VaultRef): Vault => (r.kind === 'file' ? new FileVault(r.path) : new FolderVault(r.path));
