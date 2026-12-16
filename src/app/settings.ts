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
const KEY = 'typst-settings';

export const typstSettings = signal<TypstSettings>(emptySettings());

function parse(raw: string | null): TypstSettings {
  try {
    const v = JSON.parse(raw || 'null');
    if (v && typeof v === 'object') return { values: v.values ?? {}, custom: typeof v.custom === 'string' ? v.custom : '' };
  } catch {
    /* corrupt: start over */
  }
  return emptySettings();
}

/** `stored` is the folder's settings file, when it was read already. */
async function load(v: Vault | null, stored?: string | null): Promise<TypstSettings> {
  if (!v) return emptySettings();
  if (v instanceof FolderVault) return parse(stored !== undefined ? stored : await v.read(FILE).catch(() => null));
  return parse(store.get(KEY));
}

let saveTimer: number | undefined;
function save(s: TypstSettings) {
  clearTimeout(saveTimer);
  const v = vault.get();
  if (!v) return;
  saveTimer = window.setTimeout(async () => {
    const json = JSON.stringify(s, null, 2);
    try {
      if (v instanceof FolderVault) await v.write(FILE, json + '\n');
      else store.set(KEY, json);
    } catch (e) {
      toast(String((e as Error)?.message ?? e), { kind: 'error', title: 'Could not save Typst settings' });
    }
  }, 300);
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
  setReadSettings(async (v, stored) => {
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
