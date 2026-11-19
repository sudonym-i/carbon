/** Opening, creating, renaming and deleting notes; autosave. */
import { EditorState } from '@codemirror/state';
import { editorExtensions } from '../editor/setup';
import { Vault } from '../vault';
import { current, dirOf, displayName, editorState, files, saveStatus, store, vault, view } from './state';
import { confirmDialog, toast } from './ui';

const states = new Map<string, EditorState>(); // keeps undo history & cursor per note
let saveTimer: number | undefined;
let pendingSave: { path: string; content: string } | null = null;

function newState(doc: string) {
  return EditorState.create({ doc, extensions: editorExtensions(onEditorChange) });
}

function onEditorChange(state: EditorState, docChanged: boolean) {
  const path = current.get();
  if (path) states.set(path, state);
  if (!docChanged || !path) return;
  editorState.set(state);
  pendingSave = { path, content: state.doc.toString() };
  saveStatus.set('Saving…');
  clearTimeout(saveTimer);
  saveTimer = window.setTimeout(flushSave, 400);
}

async function flushSave() {
  clearTimeout(saveTimer);
  const job = pendingSave;
  pendingSave = null;
  if (!job) return;
  try {
    await vault.get().write(job.path, job.content);
    saveStatus.set('Saved');
  } catch (e) {
    saveStatus.set('Save failed');
    toast((e as Error).message, { kind: 'error', title: 'Could not save note' });
  }
}

async function refreshFiles() {
  files.set(await vault.get().list());
}

/** Focus the editor unless the reading view is showing (set by reading.ts). */
export let focusEditor = () => view().focus();
export function setFocusEditor(fn: () => void) {
  focusEditor = fn;
}

export async function openNote(path: string) {
  if (pendingSave) await flushSave();
  let state = states.get(path);
  if (!state) {
    state = newState(await vault.get().read(path));
    states.set(path, state);
  }
  store.set('last', path);
  view().setState(state);
  saveStatus.set('');
  current.set(path);
  editorState.set(state);
  focusEditor();
}

export async function createNote(name: string) {
  const path = `${name.replace(/[\\:*?"<>|]/g, '')}.typ`;
  await vault.get().write(path, `= ${displayName(path)}\n\n`);
  await refreshFiles();
  await openNote(path);
  return path;
}

export async function newNote() {
  const list = files.get();
  let n = 0;
  let name = 'Untitled';
  while (list.includes(`${name}.typ`)) name = `Untitled ${++n}`;
  await createNote(name);
  const title = document.querySelector<HTMLInputElement>('#title')!;
  title.focus();
  title.select();
}

/** Returns the name the note ended up with (unchanged if the rename was rejected). */
export async function renameCurrent(name: string): Promise<string> {
  const from = current.get();
  if (!from) return '';
  name = name.trim().replace(/[\\/:*?"<>|]/g, '');
  if (!name || name === displayName(from)) return displayName(from);
  const to = `${dirOf(from)}${name}.typ`;
  if (files.get().includes(to)) {
    toast(`A note named “${name}” already exists.`, { kind: 'error', title: 'Could not rename' });
    return displayName(from);
  }
  const v = vault.get();
  pendingSave = null;
  clearTimeout(saveTimer);
  await v.write(from, view().state.doc.toString());
  await v.rename(from, to);
  states.set(to, view().state);
  states.delete(from);
  store.set('last', to);
  current.set(to);
  await refreshFiles();
  return name;
}

export async function deleteCurrent() {
  const path = current.get();
  if (!path) return;
  const ok = await confirmDialog({
    title: `Delete “${displayName(path)}”?`,
    body: 'This note will be removed from the vault. This cannot be undone.',
    confirmLabel: 'Delete note',
    danger: true,
  });
  if (!ok) return focusEditor();
  pendingSave = null;
  clearTimeout(saveTimer);
  await vault.get().remove(path);
  states.delete(path);
  current.set(null);
  await refreshFiles();
  const list = files.get();
  if (list.length) await openNote(list[0]);
  else await newNote();
}

export async function loadVault(v: Vault) {
  if (pendingSave) await flushSave();
  vault.set(v);
  states.clear();
  current.set(null);
  await refreshFiles();
  const list = files.get();
  const last = store.get('last');
  if (last && list.includes(last)) await openNote(last);
  else if (list.length) await openNote(list[0]);
  else await newNote();
}
