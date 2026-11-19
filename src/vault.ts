/**
 * Where notes live. Two backends:
 *  - BrowserVault: notes kept in localStorage (works everywhere, default).
 *  - FolderVault: a real folder on disk via the File System Access API
 *    (Chromium browsers), reading and writing `.typ` files.
 */
import welcome from './welcome.typ?raw';

export interface Vault {
  readonly name: string;
  list(): Promise<string[]>;
  read(path: string): Promise<string>;
  write(path: string, content: string): Promise<void>;
  remove(path: string): Promise<void>;
  rename(from: string, to: string): Promise<void>;
}

const KEY = 'typemd:vault';

export class BrowserVault implements Vault {
  readonly name = 'My vault';
  private files: Record<string, string>;

  constructor() {
    let stored: Record<string, string> | null = null;
    try {
      stored = JSON.parse(localStorage.getItem(KEY) || 'null');
    } catch {
      /* storage unavailable */
    }
    this.files = stored ?? { 'Welcome.typ': welcome };
  }
  private persist() {
    try {
      localStorage.setItem(KEY, JSON.stringify(this.files));
    } catch {
      /* storage unavailable or full */
    }
  }
  async list() {
    return Object.keys(this.files).sort((a, b) => a.localeCompare(b));
  }
  async read(path: string) {
    return this.files[path] ?? '';
  }
  async write(path: string, content: string) {
    this.files[path] = content;
    this.persist();
  }
  async remove(path: string) {
    delete this.files[path];
    this.persist();
  }
  async rename(from: string, to: string) {
    this.files[to] = this.files[from] ?? '';
    delete this.files[from];
    this.persist();
  }
}

type DirHandle = FileSystemDirectoryHandle & {
  values(): AsyncIterable<FileSystemDirectoryHandle | FileSystemFileHandle>;
};

export class FolderVault implements Vault {
  constructor(private root: DirHandle) {}
  get name() {
    return this.root.name;
  }

  static supported() {
    return 'showDirectoryPicker' in window;
  }
  static async pick(): Promise<FolderVault> {
    const handle = await (window as unknown as { showDirectoryPicker(o: object): Promise<DirHandle> }).showDirectoryPicker({ mode: 'readwrite' });
    return new FolderVault(handle);
  }

  private async dirFor(path: string, create = false): Promise<[DirHandle, string]> {
    const parts = path.split('/');
    const file = parts.pop()!;
    let dir = this.root;
    for (const p of parts) dir = (await dir.getDirectoryHandle(p, { create })) as DirHandle;
    return [dir, file];
  }

  async list() {
    const out: string[] = [];
    const walk = async (dir: DirHandle, prefix: string) => {
      for await (const entry of dir.values()) {
        if (entry.name.startsWith('.') || entry.name === 'node_modules') continue;
        if (entry.kind === 'directory') await walk(entry as DirHandle, `${prefix}${entry.name}/`);
        else if (entry.name.endsWith('.typ')) out.push(prefix + entry.name);
      }
    };
    await walk(this.root, '');
    return out.sort((a, b) => a.localeCompare(b));
  }
  async read(path: string) {
    const [dir, name] = await this.dirFor(path);
    const file = await (await dir.getFileHandle(name)).getFile();
    return file.text();
  }
  async write(path: string, content: string) {
    const [dir, name] = await this.dirFor(path, true);
    const handle = await dir.getFileHandle(name, { create: true });
    const w = await handle.createWritable();
    await w.write(content);
    await w.close();
  }
  async remove(path: string) {
    const [dir, name] = await this.dirFor(path);
    await dir.removeEntry(name);
  }
  async rename(from: string, to: string) {
    const content = await this.read(from);
    await this.write(to, content);
    await this.remove(from);
  }
}
