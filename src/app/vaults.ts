/** Opening folders and files, the recent list, and what to open at launch. */
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { open } from '@tauri-apps/plugin-dialog';
import { exists, stat } from '@tauri-apps/plugin-fs';
import { revealItemInDir } from '@tauri-apps/plugin-opener';
import { FileVault, FolderVault, fromRef, Vault, VaultRef, vaultRef } from '../vault';
import { loadVault, openNote } from './notes';
import { current, signal, store, vault } from './state';
import { toast } from './ui';

const MAX_RECENT = 8;

function readRecent(): VaultRef[] {
  try {
    const v = JSON.parse(store.get('recent') ?? '[]');
    return Array.isArray(v) ? v.filter((r) => r && typeof r.path === 'string' && (r.kind === 'folder' || r.kind === 'file')) : [];
  } catch {
    return [];
  }
}

export const recent = signal<VaultRef[]>(readRecent());
recent.subscribe((list) => store.set('recent', JSON.stringify(list)));

const same = (a: VaultRef, b: VaultRef) => a.kind === b.kind && a.path === b.path;

export function forgetRecent(ref: VaultRef) {
  recent.set(recent.get().filter((r) => !same(r, ref)));
}

async function use(v: Vault) {
  try {
    await loadVault(v);
  } catch (e) {
    toast(String((e as Error).message ?? e), { kind: 'error', title: `Could not open “${v.name}”` });
    return false;
  }
  const ref = vaultRef(v);
  recent.set([ref, ...recent.get().filter((r) => !same(r, ref))].slice(0, MAX_RECENT));
  store.set('last-vault', JSON.stringify(ref));
  return true;
}

/** Open a path the OS or a dialog gave us: a folder, or a file (inside the open folder if it is one). */
export async function openPath(path: string, kind?: 'folder' | 'file') {
  if (!kind) {
    try {
      kind = (await stat(path)).isDirectory ? 'folder' : 'file';
    } catch {
      kind = path.endsWith('.typ') ? 'file' : 'folder';
    }
  }
  const v = vault.get();
  if (kind === 'file' && v instanceof FolderVault) {
    const root = v.root + (v.root.includes('\\') ? '\\' : '/');
    if (path.startsWith(root)) return openNote(path.slice(root.length).replace(/\\/g, '/'));
  }
  return use(kind === 'folder' ? new FolderVault(path) : new FileVault(path));
}

export async function openFolder() {
  // `recursive` grants access to everything inside the folder (persisted across launches).
  const picked = await open({ directory: true, recursive: true, title: 'Open folder' });
  if (typeof picked === 'string') await openPath(picked, 'folder');
}

export async function openFile() {
  const picked = await open({ title: 'Open file', filters: [{ name: 'Typst', extensions: ['typ'] }] });
  if (typeof picked === 'string') await openPath(picked, 'file');
}

export async function openRecent(ref: VaultRef) {
  let ok = false;
  try {
    ok = await exists(ref.path);
  } catch {
    /* outside the granted scope: treat as missing */
  }
  if (!ok) {
    forgetRecent(ref);
    toast(ref.path, { kind: 'error', title: 'No longer there' });
    return;
  }
  await use(fromRef(ref));
}

export async function closeVault() {
  store.set('last-vault', '');
  await loadVault(null);
}

export async function revealInFinder() {
  const v = vault.get();
  if (!v) return;
  const note = current.get();
  const target = v instanceof FileVault ? v.path : note ? v.root + '/' + note : v.root;
  await revealItemInDir(target).catch((e) => toast(String(e), { kind: 'error', title: 'Could not reveal' }));
}

/** Files and folders handed over by the OS (Finder, `open -a Carbon`, argv). */
async function drainOpened(): Promise<boolean> {
  const paths = await invoke<string[]>('take_opened_paths').catch(() => [] as string[]);
  // Several files at once: open the first; the rest go to tabs if they share its folder.
  for (const p of paths) await openPath(p);
  return paths.length > 0;
}

/** Launch: OS-provided paths first, else the last folder, else the start screen. */
export async function initVaults() {
  await listen('open-paths', () => drainOpened());
  if (await drainOpened()) return;
  try {
    const last = JSON.parse(store.get('last-vault') || 'null') as VaultRef | null;
    if (last && (await exists(last.path).catch(() => false))) {
      if (await use(fromRef(last))) return;
    }
  } catch {
    /* corrupt entry: fall through */
  }
  await loadVault(null);
}
