/**
 * The web version's side of src/app/vaults.ts. There is one folder, kept in
 * the browser: files are imported into it and downloaded from it.
 */
import { FolderVault } from '../../src/vault';
import { loadVault, openNote, flushSave } from '../../src/app/notes';
import type { Item } from '../../src/app/palette';
import { toast } from '../../src/app/ui';
import { icons } from '../../src/icons';
import * as store from '../files/store';
import { download, pickFiles } from '../files/transfer';
import { zip } from '../files/zip';
import welcome from './welcome.typ?raw';

const ROOT = '/Notes';
/** What a note can use besides other notes. */
const IMPORTABLE = ['typ', 'png', 'jpg', 'jpeg', 'gif', 'svg', 'webp', 'bib', 'csv', 'json', 'yaml', 'yml', 'toml', 'xml', 'txt'];

const failed = (title: string) => (e: unknown) => void toast(String((e as Error)?.message ?? e), { kind: 'error', title });

/** `name`, or `name 2`, … if that is taken in the notes' top folder, or by another file about to go there. */
async function freeName(name: string, others: string[] = []): Promise<string> {
  const dot = name.lastIndexOf('.');
  const [stem, ext] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ''];
  for (let n = 1; ; n++) {
    const free = n === 1 ? name : `${stem} ${n}${ext}`;
    if (!others.includes(free) && !(await store.exists(`${ROOT}/${free}`))) return free;
  }
}

/** Copy files in, at paths relative to the notes; then show the first note among them. */
async function bringIn(files: { path: string; file: File }[]) {
  for (const { path, file } of files) await store.write(`${ROOT}/${path}`, new Uint8Array(await file.arrayBuffer()));
  const first = files.find((f) => f.path.endsWith('.typ'));
  if (first) await openNote(first.path);
  toast(files.length === 1 ? files[0].path : `${files.length} files`, { kind: 'success', title: 'Imported' });
}

async function importFiles() {
  const files: { path: string; file: File }[] = [];
  for (const file of await pickFiles({ multiple: true, extensions: IMPORTABLE })) files.push({ path: await freeName(file.name, files.map((f) => f.path)), file });
  if (files.length) await bringIn(files);
}

async function importFolder() {
  const picked = (await pickFiles({ folder: true })).filter((f) => !store.isHidden(f.webkitRelativePath));
  if (!picked.length) return;
  const name = picked[0].webkitRelativePath.split('/')[0];
  const free = await freeName(name);
  await bringIn(picked.map((file) => ({ path: free + file.webkitRelativePath.slice(name.length), file })));
}

async function downloadAll() {
  await flushSave();
  const date = new Date().toLocaleDateString('sv'); // 2026-01-31
  download(`Carbon notes ${date}.zip`, await zip(await store.readAll(ROOT)), 'application/zip');
}

export const openFile = () => importFiles().catch(failed('Could not import'));
export const openFolder = () => importFolder().catch(failed('Could not import'));

export const folderCommands = (): Item[] => [
  { group: 'Files', label: 'Import files…', icon: icons.file, run: openFile },
  { group: 'Files', label: 'Import folder…', icon: icons.folderOpen, keys: '⌘⇧O', run: openFolder },
  { group: 'Files', label: 'Download all notes (.zip)', icon: icons.download, run: () => downloadAll().catch(failed('Could not download')) },
];

export async function initVaults() {
  try {
    if (!(await store.exists(ROOT))) await store.write(`${ROOT}/Welcome.typ`, new TextEncoder().encode(welcome));
    await loadVault(new FolderVault(ROOT));
  } catch (e) {
    failed('Could not open your notes')(e);
  }
}
