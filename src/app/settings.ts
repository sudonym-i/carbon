/**
 * Folder-wide Typst settings: the core `#set` rules as a form. Stored in
 * `.carbon/typst.json` inside an open folder (in app storage when a single
 * file is open), and applied before every note's own rules.
 *
 * Applying them at boot stays here; the dialog lives in `settingsDialog.ts`,
 * loaded on first open (prefetched when idle) to keep it out of startup.
 */
import { emptySettings, toPreamble, TypstSettings } from '../typst/settings';
import { setDefaults } from '../typst/render';
import { FolderVault, Vault } from '../vault';
import { lazy } from './lazy';
import { setReadSettings } from './notes';
import { refreshStyle } from './reading';
import { signal, store, vault } from './state';
import { setDocSize } from './textSize';
import { toast } from './ui';

const FILE = '.carbon/typst.json';
const UNREADABLE = '.carbon/typst.unreadable.json';
const KEY = 'typst-settings';

export const typstSettings = signal<TypstSettings>(emptySettings());

function parse(raw: string | null): TypstSettings | null {
  try {
    const v = JSON.parse(raw || 'null');
    if (v && typeof v === 'object') return { values: v.values ?? {}, custom: typeof v.custom === 'string' ? v.custom : '' };
  } catch {
    /* corrupt: start over */
  }
  return null;
}

/** `stored` is the folder's settings file, when it was read already. */
async function load(v: Vault | null, stored?: string | null): Promise<TypstSettings> {
  if (!v) return emptySettings();
  if (!(v instanceof FolderVault)) return parse(store.get(KEY)) ?? emptySettings();
  const s = parse(stored !== undefined ? stored : await v.read(FILE).catch(() => null));
  if (s) understood.add(v);
  return s ?? emptySettings();
}

/** Folders whose settings file is one Carbon could read, or wrote. */
const understood = new WeakSet<Vault>();

async function write(v: Vault, s: TypstSettings) {
  const json = JSON.stringify(s, null, 2);
  try {
    if (!(v instanceof FolderVault)) return store.set(KEY, json);
    // Merge conflicts, say, or a typo: keep it for the user to repair.
    if (!understood.has(v) && (await v.exists(FILE))) {
      await v.rename(FILE, UNREADABLE);
      toast(`It could not be read. The old one is now ${UNREADABLE}.`, { title: 'New settings file' });
    }
    understood.add(v);
    await v.write(FILE, json + '\n');
  } catch (e) {
    toast(String((e as Error)?.message ?? e), { kind: 'error', title: 'Could not save Typst settings' });
  }
}

let saveTimer: number | undefined;
let waiting: (() => Promise<void>) | null = null;
/** Save a change now that still waits for more to come. */
export async function saveSettings() {
  clearTimeout(saveTimer);
  const job = waiting;
  waiting = null;
  await job?.();
}

function save(s: TypstSettings) {
  clearTimeout(saveTimer);
  const v = vault.get();
  if (!v) return;
  waiting = () => write(v, s);
  saveTimer = window.setTimeout(saveSettings, 300);
}

function apply(s: TypstSettings) {
  setDefaults({ preview: toPreamble(s, 'preview'), export: toPreamble(s, 'export') });
  setDocSize(s.values['text.size']);
  refreshStyle();
}

export function update(fn: (s: TypstSettings) => TypstSettings) {
  const next = fn(typstSettings.get());
  typstSettings.set(next);
  save(next);
}

export function initSettings() {
  typstSettings.subscribe(apply);
  window.addEventListener('beforeunload', () => void saveSettings());
  setReadSettings(async (v, stored) => {
    await saveSettings(); // of the folder that is about to close
    const s = await load(v, stored);
    return () => typstSettings.set(s);
  });
  dialog.prefetch();
}

const dialog = lazy(() => import('./settingsDialog'), 'settings');

/** `'packages'` opens the Python pane with the package field focused. */
export function openSettings(initial?: 'python' | 'packages') {
  if (!vault.get() || document.querySelector('.settings-dialog[open]')) return;
  const d = dialog.now();
  if (d) d.openSettingsDialog(initial);
  else dialog.get().then((m) => m.openSettingsDialog(initial), () => undefined);
}
