/** Opening folders and files, the recent list, and what to open at launch. */
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { open } from '@tauri-apps/plugin-dialog';
import { exists, stat } from '@tauri-apps/plugin-fs';
import { revealItemInDir } from '@tauri-apps/plugin-opener';
import { icons } from '../icons';
import { baseName, FileVault, FolderVault, fromRef, Vault, VaultRef, vaultRef } from '../vault';
import { lastShown, loadVault, openNote, saveBeforeQuit, type Preread } from './notes';
import type { Item } from './palette';
import { saveSettings } from './settings';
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

async function use(v: Vault, ready?: Preread) {
  try {
    if (!(await loadVault(v, ready))) return false;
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
async function openPath(path: string, kind?: 'folder' | 'file') {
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

/** The command palette's entries for folders, plus one “Open recent” per remembered folder / file. */
export function folderCommands(): Item[] {
  const open = vault.get();
  const recents: Item[] = recent
    .get()
    .filter((r) => !open || r.path !== vaultRef(open).path)
    .map((r) => ({ group: 'Open recent', label: baseName(r.path).replace(/\.typ$/, ''), hint: r.path, icon: r.kind === 'folder' ? icons.folder : icons.file, run: () => openRecent(r) }));
  return [
    { group: 'Folder', label: 'Open folder…', icon: icons.folderOpen, keys: '⌘⇧O', run: openFolder },
    { group: 'Folder', label: 'Open file…', icon: icons.file, run: openFile },
    { group: 'Folder', label: 'Reveal in Finder', icon: icons.folder, run: revealInFinder },
    { group: 'Folder', label: 'Close folder', icon: icons.x, run: closeVault },
    ...recents,
  ];
}

export async function closeVault() {
  try {
    await loadVault(null);
  } catch (e) {
    return toast(String((e as Error).message ?? e), { kind: 'error', title: 'Could not close the folder' });
  }
  store.set('last-vault', '');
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

/** The folder or file that was open last. */
function lastVault(): Vault | null {
  try {
    const last = JSON.parse(store.get('last-vault') || 'null') as VaultRef | null;
    return last && fromRef(last);
  } catch {
    return null; // corrupt entry
  }
}

/** Launch: OS-provided paths first, else the last folder, else the start screen. */
export async function initVaults() {
  // Carbon waits for this before it quits (src-tauri/src/quit.rs).
  void listen('save-before-quit', async () => {
    await saveSettings();
    await invoke('finish_quit', { quit: await saveBeforeQuit() });
  });
  const listening = listen('open-paths', () => drainOpened());
  await openAtLaunch();
  // Anything handed over before Carbon was listening.
  await listening;
  await drainOpened();
}

async function openAtLaunch() {
  const v = lastVault();
  const last = v && { ...vaultRef(v), notes: lastShown(v.root) };
  const boot = await invoke<{ opened: VaultRef[]; last: Preread | null }>('boot', { last }).catch(() => null);
  for (const { path, kind } of boot?.opened ?? []) await openPath(path, kind);
  if (boot?.opened.length) return;
  if (v && boot?.last && (await use(v, boot.last))) return;
  await loadVault(null);
}
