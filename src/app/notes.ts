/** Opening, creating, renaming and deleting notes; autosave; watching the folder. */
import { EditorState, type TransactionSpec } from '@codemirror/state';
import { Channel, invoke, Resource } from '@tauri-apps/api/core';
import type { WatchEvent } from '@tauri-apps/plugin-fs';
import { inCurrentStyle, measureStyle } from '../editor/livePreview';
import { editorExtensions } from '../editor/setup';
import { DELETED } from '../platform';
import { imagePaste } from './images';
import { milestonePainted } from './launch';
import { invalidateAsset, setAssetLoader, setNoteDir } from '../typst/render';
import { FileVault, inOrder, Listing, Vault } from '../vault';
import { activeTab, batch, current, dirOf, displayName, editorState, files, folders, opening, requireVault, SAVING, saveStatus, store, Tab, tabs, vault, vaultKey, view } from './state';
import { confirmDialog, toast } from './ui';

const states = new Map<string, EditorState>(); // keeps undo history & cursor per note
/** What Carbon last wrote to / read from each file, to tell our own writes from outside edits. */
const known = new Map<string, string>();
let saveTimer: number | undefined;
/** Unsaved edits, by note: its latest state, read out only when the save runs. An entry stays until it is on disk. */
const unsaved = new Map<string, EditorState>();
let applyingExternal = false;

function newState(doc: string) {
  return EditorState.create({ doc, extensions: [editorExtensions(onEditorChange), imagePaste] });
}

function onEditorChange(state: EditorState, docChanged: boolean) {
  const path = current.get();
  if (path) states.set(path, state);
  if (!docChanged || !path) return;
  editorState.set(state);
  if (applyingExternal) return; // the change came from disk; nothing to save
  unsaved.set(path, state);
  saveStatus.set(SAVING);
  saveIn(SAVE_DELAY);
}

/** How long typing must pause before it is saved. */
const SAVE_DELAY = 400;
/** After a save failed (a drive that went away, a full disk), when to try again. */
const RETRY_DELAY = 5000;

function saveIn(ms: number) {
  clearTimeout(saveTimer);
  saveTimer = window.setTimeout(flushSave, ms);
}

/**
 * Writes, renames and deletes run one after another. A save asked for while a
 * note is being renamed then finds its new path, instead of bringing the old
 * file back. A job must not wait for another one.
 *
 * The user can open another folder while any of this waits. So everything that
 * waits holds on to the folder it started in: the same path in the other
 * folder is another note.
 */
let lastJob: Promise<unknown> = Promise.resolve();
let jobs = 0;
function inTurn<T>(job: () => Promise<T>): Promise<T> {
  // With nothing to wait for, it starts right away: a web page being closed has no later.
  const run = jobs ? lastJob.then(job) : job();
  jobs++;
  const done = () => void jobs--;
  lastJob = run.then(done, done);
  return run;
}

/** Write a file as part of a job. */
async function writeNow(v: Vault, path: string, content: string) {
  if (vault.get() !== v) return v.write(path, content);
  const before = known.get(path);
  known.set(path, content);
  try {
    await v.write(path, content);
  } catch (e) {
    if (vault.get() !== v) throw e;
    if (before === undefined) known.delete(path);
    else known.set(path, before);
    throw e;
  }
}

/**
 * How the disk may see a name: on macOS and Windows, `B.typ` is the same file
 * as `b.typ`, and on macOS so is an accent stored as one character or as two.
 */
const folded = (path: string) => path.normalize('NFC').toLowerCase();

/**
 * A note other than `from` with unsaved edits is at `path` (or in it). It may be
 * gone from disk, but its next save brings it back.
 */
const isUnsaved = (path: string, from?: string) =>
  [...unsaved.keys()].some((p) => p !== from && `${folded(p)}/`.startsWith(`${folded(path)}/`));

/** Create a note with its name as the title. False if there is something at `path` already, which is left alone. */
const createFile = (v: Vault, path: string) =>
  inTurn(async () => {
    // Ask the disk, not the list: that one can be out of date, and does not know which names are the same.
    if (isUnsaved(path) || (await v.exists(path))) return false;
    const text = `= ${displayName(path)}\n\n`;
    await v.create(path, text);
    if (vault.get() === v) known.set(path, text);
    return true;
  });

/** Write a note's unsaved edits as part of a job. Typing that comes in meanwhile stays unsaved. */
async function saveNow(v: Vault, path: string, state: EditorState) {
  await writeNow(v, path, state.doc.toString());
  if (unsaved.get(path) === state) unsaved.delete(path);
}

/** The user was told that saving fails; not again until it works. */
let toldFailing = false;

/** Write what was typed last, without waiting for the pause. False when something could not be saved: it is tried again. */
export function flushSave(): Promise<boolean> {
  clearTimeout(saveTimer);
  return inTurn(async () => {
    const v = vault.get();
    if (!v) return true;
    let error: unknown;
    let failed = false;
    for (const [path, state] of [...unsaved]) {
      if (vault.get() !== v) return true; // left without them, after being told
      try {
        await saveNow(v, path, state);
      } catch (e) {
        failed = true;
        error = e;
      }
    }
    if (failed) {
      saveStatus.set('Save failed');
      if (!toldFailing) toast(String((error as Error)?.message ?? error), { kind: 'error', title: 'Could not save note' });
      toldFailing = true;
      saveIn(RETRY_DELAY);
      return false;
    }
    toldFailing = false;
    if (!unsaved.size && saveStatus.get() !== '') saveStatus.set('Saved');
    return true;
  });
}

/** What the user was told cannot be saved, when quitting or opening another folder was put off for it. */
const told = { quit: new Map<string, EditorState>(), switch: new Map<string, EditorState>() };

/**
 * Save before the open notes are let go. False when that would lose edits. Asked
 * again, only those the user knew of (`toldOf`) are left behind: not what was typed since.
 */
async function saveBeforeLeaving(how: keyof typeof told, toldOf = told[how]): Promise<boolean> {
  // Again for what is typed while saving.
  while (unsaved.size) {
    if (await flushSave()) continue;
    if ([...unsaved].every(([path, state]) => toldOf.get(path) === state)) return true;
    told[how] = new Map(unsaved);
    return false;
  }
  return true;
}

/** Save before Carbon quits. False to stay open: something is not saved, and the user has not been told yet. */
export async function saveBeforeQuit(): Promise<boolean> {
  if (await saveBeforeLeaving('quit')) return true;
  toast('Your last edits could not be saved. Quit again to close Carbon without them.', { kind: 'error', title: 'Not saved' });
  return false;
}

// Leaving Carbon, or a page of the web version: don't wait for the pause.
for (const event of ['blur', 'beforeunload']) window.addEventListener(event, () => unsaved.size && void flushSave());

const sameList = (a: string[], b: string[]) => a.length === b.length && a.every((x, i) => x === b[i]);

const listVault = async (v: Vault | null): Promise<Listing> => (v ? v.scan() : { files: [], folders: [] });

async function refreshFiles() {
  const v = vault.get();
  const scan = await listVault(v);
  if (vault.get() !== v) return;
  // Most passes find nothing new: leave the file tree alone then.
  batch(() => {
    if (!sameList(files.get(), scan.files)) files.set(scan.files);
    if (!sameList(folders.get(), scan.folders)) folders.set(scan.folders);
  });
}

/** Notes can only be created, renamed or deleted in a folder. */
function needsFolder(action: string): boolean {
  if (!(vault.get() instanceof FileVault)) return false;
  toast(`Open a folder to ${action}.`, { title: 'Single file open' });
  return true;
}

/** Start renaming the current note in its tab (set by tabs.ts). */
export let startRename = () => {};
export function setStartRename(fn: () => void) {
  startRename = fn;
}

/** Re-render Typst output after a vault file changed (set by reading.ts). */
let refreshAssets = () => {};
export function setRefreshAssets(fn: () => void) {
  refreshAssets = fn;
}

/**
 * Read a vault's Typst settings; what it returns applies them (set by
 * settings.ts). Split in two so they are in place before the first note shows:
 * its equations would otherwise compile with the wrong rules, and then again.
 */
let readSettings: (v: Vault | null, stored?: string | null) => Promise<() => void> = async () => () => {};
export function setReadSettings(fn: typeof readSettings) {
  readSettings = fn;
}

/** Focus the editor unless the reading view is showing (set by reading.ts). */
export let focusEditor = () => view().focus();
export function setFocusEditor(fn: () => void) {
  focusEditor = fn;
}

/** Editor state of an open note (the live one for the current note). */
export function noteState(path: string): EditorState | null {
  return path === current.get() ? view().state : (states.get(path) ?? null);
}

/**
 * Apply a transaction to an open note, whether or not it is the one showing
 * (used by Python cells finishing in the background). Returns false when the
 * note is no longer open.
 */
export function updateNote(path: string, spec: (state: EditorState) => TransactionSpec | null): boolean {
  if (path === current.get()) {
    const s = spec(view().state);
    if (s) view().dispatch(s);
    return true;
  }
  const state = states.get(path);
  if (!state) return false;
  const s = spec(state);
  if (!s) return true;
  const tr = state.update(s);
  states.set(path, tr.state);
  if (tr.docChanged) {
    unsaved.set(path, tr.state);
    void flushSave();
  }
  return true;
}

// ---------------------------------------------------------------- tabs

let nextTabId = 1;
const makeTab = (path: string | null): Tab => ({ id: nextTabId++, path });

function saveTabs() {
  const list = tabs.get();
  store.set(vaultKey('tabs'), JSON.stringify({ paths: list.map((t) => t.path), active: list.findIndex((t) => t.id === activeTab.get()) }));
}

/** The note the launch already read. Only for the first thing shown: it can be out of date later. */
let preread: { path: string; text: string } | null = null;

let showSeq = 0;

/**
 * Show a note (or nothing, for an empty tab) in the editor. False when another
 * one was asked for meanwhile: the last one asked for wins, whichever file is
 * read first.
 */
async function show(path: string | null): Promise<boolean> {
  const seq = ++showSeq;
  opening.set(path);
  try {
    return await showNow(path, () => seq !== showSeq);
  } catch (e) {
    if (seq === showSeq) throw e;
    return false;
  } finally {
    if (seq === showSeq) opening.set(null);
  }
}

async function showNow(path: string | null, superseded: () => boolean): Promise<boolean> {
  if (unsaved.size) await flushSave();
  if (superseded()) return false;
  saveStatus.set('');
  const ready = preread;
  preread = null;
  if (path === null) {
    current.set(null);
    editorState.set(null);
    return true;
  }
  let state = states.get(path);
  let text: string | undefined;
  if (!state) {
    const v = requireVault();
    text = ready?.path === path ? v.adopt(path, ready.text) : await v.read(path);
    if (superseded()) return false;
    known.set(path, text);
  }
  measureStyle(view());
  state = state ? inCurrentStyle(state) : newState(text!);
  states.set(path, state);
  store.set(vaultKey('last'), path);
  // Before setState: widgets render right away and resolve images against it.
  setNoteDir(dirOf(path));
  view().setState(state);
  current.set(path);
  editorState.set(state);
  milestonePainted('note');
  return true;
}

/** A note could not be shown: say so, and put the tabs back to what the editor still shows. */
function couldNotShow(path: string, e: unknown) {
  toast(String((e as Error)?.message ?? e), { kind: 'error', title: `Could not open “${displayName(path)}”` });
  const still = current.get();
  const failed = tabs.get().find((t) => t.path === path);
  if (!failed || still === path) return;
  const back = still === null ? undefined : tabs.get().find((t) => t.path === still);
  if (back) activeTab.set(back.id);
  else tabs.set(tabs.get().map((t) => (t === failed ? { ...t, path: still } : t)));
  saveTabs();
}

/** Open a note in the active tab, or switch to the tab that already shows it. */
export async function openNote(path: string) {
  const list = tabs.get();
  const existing = list.find((t) => t.path === path);
  if (existing) activeTab.set(existing.id);
  else if (!list.some((t) => t.id === activeTab.get())) {
    const t = makeTab(path);
    tabs.set([...list, t]);
    activeTab.set(t.id);
  } else tabs.set(list.map((t) => (t.id === activeTab.get() ? { ...t, path } : t)));
  saveTabs();
  try {
    if (await show(path)) focusEditor();
  } catch (e) {
    couldNotShow(path, e);
  }
}

export async function activateTab(id: number) {
  const tab = tabs.get().find((t) => t.id === id);
  if (!tab) return;
  activeTab.set(id);
  saveTabs();
  try {
    if ((await show(tab.path)) && tab.path) focusEditor();
  } catch (e) {
    couldNotShow(tab.path!, e);
  }
}

/** Open an empty tab next to the active one. */
export async function newTab() {
  if (!vault.get()) return;
  const list = tabs.get();
  const i = list.findIndex((t) => t.id === activeTab.get());
  const t = makeTab(null);
  tabs.set([...list.slice(0, i + 1), t, ...list.slice(i + 1)]);
  await activateTab(t.id);
}

/** Close a tab (the active one by default); closing the last leaves an empty tab. */
export async function closeTab(id = activeTab.get()) {
  const list = tabs.get();
  const i = list.findIndex((t) => t.id === id);
  if (i < 0) return;
  const rest = list.filter((t) => t.id !== id);
  if (!rest.length) rest.push(makeTab(null));
  tabs.set(rest);
  if (id === activeTab.get()) await activateTab(rest[Math.min(i, rest.length - 1)].id);
  else saveTabs();
}

const savedTabs = (key: string) => JSON.parse(store.get(key) ?? 'null') as { paths: (string | null)[]; active: number } | null;

/** The notes opening the vault at `root` would show, best first (some may be gone). */
export function lastShown(root: string): string[] {
  let active: string | null | undefined;
  try {
    const saved = savedTabs(`tabs:${root}`);
    active = saved?.paths?.[saved.active];
  } catch {
    /* corrupt: not restored either */
  }
  return [active, store.get(`last:${root}`)].filter((p): p is string => typeof p === 'string');
}

function restoreTabs(list: string[]): boolean {
  try {
    const saved = savedTabs(vaultKey('tabs'));
    if (!saved?.paths?.length) return false;
    const seen = new Set<string>();
    const restored: Tab[] = [];
    saved.paths.forEach((p, i) => {
      if (p !== null && (!list.includes(p) || seen.has(p))) return;
      if (p !== null) seen.add(p);
      const t = makeTab(p);
      restored.push(t);
      if (i === saved.active) activeTab.set(t.id);
    });
    if (!restored.length) return false;
    tabs.set(restored);
    if (!restored.some((t) => t.id === activeTab.get())) activeTab.set(restored[0].id);
    return true;
  } catch {
    return false;
  }
}

/** A path as the list has it: `Sub/new.typ` ends up in the folder `sub`, if there is one. */
const asListed = (path: string) => (isListed(path) ? path : (files.get().find((f) => folded(f) === folded(path)) ?? path));

/** Create a note (`name` can be in a subfolder: `sub/name`), or open the one that is already there. */
export async function createNote(name: string) {
  const v = vault.get();
  if (!v || needsFolder('create notes')) return '';
  const parts = name.split('/').map(cleanName);
  if (parts.includes(null)) {
    toast('Use a name that does not start with a dot.', { kind: 'error', title: 'Could not create note' });
    return '';
  }
  let path = `${parts.join('/')}.typ`;
  try {
    await createFile(v, path);
  } catch (e) {
    toast(String((e as Error)?.message ?? e), { kind: 'error', title: 'Could not create note' });
    return '';
  }
  await refreshFiles();
  if (vault.get() !== v) return '';
  path = asListed(path);
  await openNote(path);
  return path;
}

export async function newNote() {
  if (!vault.get() || needsFolder('create notes')) return;
  const v = requireVault();
  let n = 0;
  let name = 'Untitled';
  while (await v.exists(`${name}.typ`)) name = `Untitled ${++n}`;
  if (vault.get() !== v) return;
  // A new note gets its own tab, unless the current tab is empty.
  if (current.get()) await newTab();
  if (await createNote(name)) startRename();
}

/** Returns the name the note ended up with (unchanged if the rename was rejected). */
export async function renameCurrent(name: string): Promise<string> {
  const from = current.get();
  if (!from) return '';
  name = name.trim().replace(/[\\/:*?"<>|]/g, '');
  if (!name || name === displayName(from)) return displayName(from);
  if (needsFolder('rename notes')) return displayName(from);
  const to = `${dirOf(from)}${name}.typ`;
  const v = requireVault();
  try {
    const renamed = await inTurn(async () => {
      // Renamed, moved or deleted while this waited for its turn.
      if (vault.get() !== v || !states.has(from)) return false;
      // Renaming replaces what is there. Only in another case, what the disk finds there is the note itself.
      if (folded(to) === folded(from) ? files.get().includes(to) : isUnsaved(to, from) || (await v.exists(to))) throw new Error(`A note named “${name}” already exists.`);
      if (vault.get() !== v) return false;
      const edits = unsaved.get(from);
      if (edits) await saveNow(v, from, edits);
      await v.rename(from, to);
      if (vault.get() === v) remap((p) => (p === from ? to : null));
      return true;
    });
    if (!renamed) return displayName(from);
  } catch (e) {
    toast(String((e as Error).message ?? e), { kind: 'error', title: 'Could not rename' });
    return displayName(from);
  }
  await refreshFiles();
  return name;
}

/**
 * A name typed for a new note or folder, cleaned for the file system, or null
 * if nothing usable is left. Leading dots are refused: hidden entries are not
 * listed, so the new item would seem to vanish.
 */
function cleanName(name: string): string | null {
  name = name.trim().replace(/[\\/:*?"<>|]/g, '').trim();
  return name && !name.startsWith('.') ? name : null;
}

/** Create a note in `dir` (`''` or `sub/`) and open it. Returns its path, or '' if nothing was created. */
export async function createNoteIn(dir: string, name: string): Promise<string> {
  if (!vault.get() || needsFolder('create notes')) return '';
  const clean = cleanName(name.replace(/\.typ$/i, ''));
  if (!clean) {
    toast('Use a name that does not start with a dot.', { kind: 'error', title: 'Could not create note' });
    return '';
  }
  const path = `${dir}${clean}.typ`;
  const v = requireVault();
  try {
    if (!(await createFile(v, path))) throw new Error(`Something named “${clean}.typ” already exists here.`);
  } catch (e) {
    toast(String((e as Error)?.message ?? e), { kind: 'error', title: 'Could not create note' });
    return '';
  }
  await refreshFiles();
  if (vault.get() !== v) return '';
  // Like ⌘N: a new note gets its own tab, unless the current tab is empty.
  if (current.get()) await newTab();
  await openNote(path);
  return path;
}

/** Create a subfolder of `dir` (`''` or `sub/`). Returns its path (`sub/new`), or '' if nothing was created. */
export async function createFolder(dir: string, name: string): Promise<string> {
  if (!vault.get() || needsFolder('create folders')) return '';
  const clean = cleanName(name);
  if (!clean) {
    toast('Use a name that does not start with a dot.', { kind: 'error', title: 'Could not create folder' });
    return '';
  }
  const path = dir + clean;
  const v = requireVault();
  if (folders.get().includes(path) || (await v.exists(path))) {
    toast(`Something named “${clean}” already exists here.`, { kind: 'error', title: 'Could not create folder' });
    return '';
  }
  try {
    await v.mkdir(path);
  } catch (e) {
    toast(String((e as Error).message ?? e), { kind: 'error', title: 'Could not create folder' });
    return '';
  }
  await refreshFiles();
  return path;
}

/** Gives the new path of a note that moved, or null for one that did not. */
export type Moved = (path: string) => string | null;
/** Told when notes move, for what other modules keep per note (set by python/run.ts). */
let onMoved: (moved: Moved) => void = () => {};
export function setOnMoved(fn: typeof onMoved) {
  onMoved = fn;
}

/** Carry everything Carbon keeps per note over to its new path after a move. */
function remap(moved: Moved) {
  const showing = current.get();
  if (showing) states.set(showing, view().state);
  onMoved(moved);
  let before: string[] = [];
  for (const map of [known, states, unsaved] as Map<string, unknown>[]) {
    const entries = [...map].flatMap(([k, val]) => {
      const to = moved(k);
      return to ? [[k, to, val] as const] : [];
    });
    for (const [k] of entries) map.delete(k);
    for (const [, to, val] of entries) map.set(to, val);
  }
  // The disk is listed again later; what waits for its turn needs to know now.
  batch(() => {
    const names = (list: string[]) => list.map((p) => moved(p) ?? p);
    const list = inOrder({ files: names(files.get()), folders: names(folders.get()) });
    before = files.get();
    files.set(list.files);
    folders.set(list.folders);
  });
  for (const p of before) {
    const to = moved(p);
    const tpl = to && store.get(vaultKey(`template:${p}`));
    if (!to || !tpl) continue;
    store.set(vaultKey(`template:${to}`), tpl);
    store.remove(vaultKey(`template:${p}`));
  }
  const last = store.get(vaultKey('last'));
  const lastTo = last && moved(last);
  if (lastTo) store.set(vaultKey('last'), lastTo);
  tabs.set(tabs.get().map((t) => (t.path && moved(t.path) ? { ...t, path: moved(t.path) } : t)));
  saveTabs();
  const cur = current.get();
  const curTo = cur && moved(cur);
  if (curTo) {
    setNoteDir(dirOf(curTo));
    current.set(curTo);
  }
}

/**
 * Move a note or folder (`from`, vault-relative) into the folder `toDir`
 * (`''` for the top, or `sub/`). Returns the new path, or '' if nothing moved.
 */
export async function moveItem(from: string, toDir: string): Promise<string> {
  if (!vault.get() || needsFolder('move notes')) return '';
  const name = from.split('/').pop()!;
  const to = toDir + name;
  if (to === from) return '';
  if (toDir.startsWith(`${from}/`)) {
    toast('A folder can’t be moved into itself.', { kind: 'error', title: 'Could not move' });
    return '';
  }
  const v = requireVault();
  // Write unsaved typing first, so it lands in the note before it moves.
  if (unsaved.size) await flushSave();
  const prefix = `${from}/`;
  try {
    await inTurn(async () => {
      const isDir = folders.get().includes(from);
      if (vault.get() !== v || !(isDir || files.get().includes(from))) throw new Error(`“${name}” is no longer there.`);
      if (isUnsaved(to) || (await v.exists(to))) {
        const where = toDir ? `“${toDir.slice(0, -1).split('/').pop()}”` : 'the top folder';
        throw new Error(`Something named “${name}” is already in ${where}.`);
      }
      await v.rename(from, to);
      if (vault.get() === v) remap((p) => (p === from ? to : isDir && p.startsWith(prefix) ? to + p.slice(from.length) : null));
    });
  } catch (e) {
    toast(String((e as Error).message ?? e), { kind: 'error', title: 'Could not move' });
    return '';
  }
  await refreshFiles();
  return to;
}

/**
 * Forget the notes and folders that were just deleted (list, states, template
 * choices), before anything else gets its turn: that may well be a new note
 * under an old name. Returns their tabs, to close after the job.
 */
function forget(gone: (path: string) => boolean): Tab[] {
  for (const p of files.get()) if (gone(p)) store.remove(vaultKey(`template:${p}`));
  for (const map of [known, states, unsaved] as Map<string, unknown>[]) for (const p of [...map.keys()]) if (gone(p)) map.delete(p);
  batch(() => {
    files.set(files.get().filter((p) => !gone(p)));
    folders.set(folders.get().filter((p) => !gone(p)));
  });
  return tabs.get().filter((t) => t.path !== null && gone(t.path));
}

async function closeTabs(list: Tab[]) {
  for (const { id, path } of list) if (tabs.get().some((t) => t.id === id && t.path === path)) await closeTab(id);
}

export async function deleteNote(path: string) {
  const v = vault.get();
  if (!v || needsFolder('delete notes')) return;
  const ok = await confirmDialog({
    title: `Delete “${displayName(path)}”?`,
    body: `This note ${DELETED}`,
    confirmLabel: 'Delete note',
    danger: true,
  });
  if (!ok) return focusEditor();
  if (vault.get() !== v) return; // opened from Finder, say, while this asked
  // The last keystrokes go along: the note can come back from the trash.
  if (unsaved.has(path)) await flushSave();
  let open: Tab[] = [];
  try {
    await inTurn(async () => {
      if (vault.get() !== v || !(files.get().includes(path) || states.has(path))) throw new Error('It is no longer there.');
      await v.remove(path);
      if (vault.get() === v) open = forget((p) => p === path);
    });
  } catch (e) {
    toast(String((e as Error).message ?? e), { kind: 'error', title: 'Could not delete' });
    return;
  }
  await closeTabs(open);
  await refreshFiles();
}

export async function deleteCurrent() {
  const path = current.get();
  if (path) await deleteNote(path);
}

/** Delete a folder (`sub` or `sub/deeper`) with everything in it, after asking. */
export async function deleteFolder(dir: string) {
  const v = vault.get();
  if (!dir || !v || needsFolder('delete folders')) return;
  const prefix = `${dir}/`;
  const notes = files.get().filter((p) => p.startsWith(prefix));
  const name = dir.split('/').pop()!;
  const ok = await confirmDialog({
    title: `Delete “${name}”?`,
    body:
      (notes.length ? `This folder and the ${notes.length === 1 ? 'note' : `${notes.length} notes`} in it` : 'This folder and everything in it') +
      ` ${DELETED}`,
    confirmLabel: 'Delete folder',
    danger: true,
  });
  if (!ok) return focusEditor();
  if (vault.get() !== v) return;
  // Save now: later, it would recreate a note inside the folder.
  if ([...unsaved.keys()].some((p) => p.startsWith(prefix))) await flushSave();
  let open: Tab[] = [];
  try {
    await inTurn(async () => {
      if (vault.get() !== v || !folders.get().includes(dir)) throw new Error('It is no longer there.');
      await v.removeDir(dir);
      if (vault.get() === v) open = forget((p) => p === dir || p.startsWith(prefix));
    });
  } catch (e) {
    toast(String((e as Error).message ?? e), { kind: 'error', title: 'Could not delete' });
    return;
  }
  await closeTabs(open);
  await refreshFiles();
}

// ---------------------------------------------------------------- watching

let unwatch: (() => void) | null = null;

function toRel(v: Vault, abs: string): string | null {
  if (v instanceof FileVault) return abs === v.path ? v.file : null;
  const root = v.root.replace(/[\\/]+$/, '');
  if (!abs.startsWith(root) || !/[\\/]/.test(abs[root.length] ?? '')) return null;
  return abs.slice(root.length + 1).replace(/\\/g, '/');
}

/**
 * What an event says happened: `content` (written, or only looked at),
 * `created`, or `moved` for anything that can make an entry go away (removed,
 * renamed, or not known).
 */
function changeKind({ type }: WatchEvent): 'content' | 'created' | 'moved' {
  if (typeof type !== 'object') return 'moved';
  if ('access' in type) return 'content';
  if ('modify' in type) return type.modify.kind === 'rename' ? 'moved' : 'content';
  return 'create' in type ? 'created' : 'moved';
}

/** The notes in the folder, for a burst of events to look up. */
let listed = { list: files.get(), has: new Set<string>() };
function isListed(rel: string): boolean {
  const list = files.get();
  if (list !== listed.list) listed = { list, has: new Set(list) };
  return listed.has.has(rel);
}

/** Entries the file tree never shows: hidden ones (`.venv`, `.carbon`, …) and `node_modules`. */
const unlisted = (rel: string) => rel.split('/').some((part) => part.startsWith('.') || part === 'node_modules');

/**
 * Whether an event can change which notes and folders there are. Above all not
 * for a note that was only written to, which every autosave reports.
 */
function changesListing(v: Vault, abs: string, kind: ReturnType<typeof changeKind>): boolean {
  const rel = toRel(v, abs);
  if (rel === null) return kind !== 'content'; // the folder itself
  if (unlisted(rel)) return false;
  // Saving replaces the file, which looks like a move. An open note is read
  // again anyway, which tells if it is gone.
  if (isListed(rel)) return kind === 'moved' && !states.has(rel);
  return kind !== 'content' || rel.endsWith('.typ');
}

/** An open note is gone from disk: close its tabs. */
async function closeGone(rel: string) {
  states.delete(rel);
  known.delete(rel);
  for (const t of tabs.get().filter((t) => t.path === rel)) await closeTab(t.id);
  toast(`“${displayName(rel)}” was deleted or moved outside Carbon.`, { title: 'Note closed' });
}

/** The one stretch of text that differs between two versions, as a change to the first. */
function difference(a: string, b: string): { from: number; to: number; insert: string } {
  const max = Math.min(a.length, b.length);
  let start = 0;
  while (start < max && a[start] === b[start]) start++;
  let end = 0;
  while (end < max - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end++;
  // Not through the middle of an emoji or other surrogate pair.
  const splits = (s: string, at: number) => /^[\uD800-\uDBFF][\uDC00-\uDFFF]$/.test(s.slice(at - 1, at + 1));
  if (splits(a, start) || splits(b, start)) start--;
  if (splits(a, a.length - end) || splits(b, b.length - end)) end--;
  return { from: start, to: a.length - end, insert: b.slice(start, b.length - end) };
}

/** Bring Carbon in line with changes made on disk by something else. */
async function onDiskChange(v: Vault, paths: string[], listing: boolean) {
  if (vault.get() !== v) return;
  if (listing) await refreshFiles();
  if (vault.get() !== v) return;
  const changed = new Set(paths.map((p) => toRel(v, p)).filter((p): p is string => !!p));
  // An image a note shows changed: re-render it.
  if ([...changed].map(invalidateAsset).some(Boolean)) refreshAssets();
  for (const rel of changed) {
    if (!states.has(rel)) continue;
    // Unsaved typing wins; it will be written shortly, also when the note is gone.
    if (unsaved.has(rel)) continue;
    if (!isListed(rel)) {
      await closeGone(rel);
      continue;
    }
    let disk: string;
    try {
      disk = await v.read(rel);
    } catch {
      // Unreadable, or gone after all.
      if (!listing) await refreshFiles();
      if (vault.get() !== v) return;
      if (!isListed(rel) && states.has(rel) && !unsaved.has(rel)) await closeGone(rel);
      continue;
    }
    if (vault.get() !== v) return;
    if (unsaved.has(rel)) continue; // typed while it was read
    const state = states.get(rel);
    if (!state || disk === known.get(rel) || disk === state.doc.toString()) continue;
    known.set(rel, disk);
    if (rel === current.get()) {
      // Replace in place so undo can step back to the previous version, and
      // only what differs, so the cursor and the rest of the note stay put.
      applyingExternal = true;
      try {
        view().dispatch({ changes: difference(state.doc.toString(), state.toText(disk).toString()) });
      } finally {
        applyingExternal = false;
      }
    } else states.delete(rel); // re-read when next shown
  }
}

/** Shortest time between two passes over a burst of events (an unpacked archive, a package install). */
const WATCH_INTERVAL = 100;

/** The ones that come in during a pass are handled together in the next. */
function diskChanges(v: Vault, failed: (e: unknown) => void): (events: WatchEvent[]) => void {
  let paths = new Set<string>();
  let listing = false;
  let busy = false;
  const run = async () => {
    busy = true;
    while (paths.size && vault.get() === v) {
      const batch = [...paths];
      const scan = listing;
      paths = new Set();
      listing = false;
      await onDiskChange(v, batch, scan).catch(failed);
      await new Promise((r) => setTimeout(r, WATCH_INTERVAL));
    }
    busy = false;
  };
  return (events) => {
    for (const e of events) {
      const kind = changeKind(e);
      for (const p of e.paths) {
        paths.add(p);
        listing ||= changesListing(v, p, kind);
      }
    }
    if (!busy) void run();
  };
}

async function startWatching(v: Vault) {
  try {
    const path = v instanceof FileVault ? v.path : v.root;
    let warned = false;
    const onChange = new Channel<WatchEvent[]>();
    onChange.onmessage = diskChanges(v, (e) => {
      // Typically the folder itself was deleted or moved: say so once, keep the open notes.
      if (warned || vault.get() !== v) return;
      warned = true;
      toast(String((e as Error)?.message ?? e), { kind: 'error', title: `“${v.name}” is no longer available` });
    });
    const watching = new Resource(await invoke<number>('watch_path', { path, recursive: v.kind === 'folder', delayMs: 300, onChange }));
    const stop = () => void watching.close().catch(() => undefined);
    if (vault.get() === v) unwatch = stop;
    else stop();
  } catch (e) {
    console.warn('Could not watch for outside changes', e);
  }
}

// ---------------------------------------------------------------- vaults

/** What the launch already read of a vault (see src-tauri/src/boot.rs). */
export interface Preread {
  listing: Listing | null;
  settings: string | null;
  note: { path: string; text: string } | null;
}

let loadSeq = 0;

/**
 * Switch to another folder or file (or to none, which shows the start screen).
 * False when another one was asked for meanwhile: that one wins. When this
 * throws (the folder is gone, edits cannot be saved), things are as they were.
 */
export async function loadVault(v: Vault | null, ready?: Preread): Promise<boolean> {
  const seq = ++loadSeq;
  const toldBefore = told.switch; // not what another switch, still under way, will tell
  const save = async () => {
    if (!(await saveBeforeLeaving('switch', toldBefore))) throw new Error('Your last edits here could not be saved. Try again to go on without them.');
  };
  await save();
  const [scan, applySettings] = await Promise.all([ready?.listing ? inOrder(ready.listing) : listVault(v), readSettings(v, ready?.settings)]);
  await save(); // what was typed meanwhile
  if (seq !== loadSeq) return false;
  showSeq++; // a note of the old folder still being read no longer gets shown
  opening.set(null);
  unwatch?.();
  unwatch = null;
  states.clear();
  known.clear();
  unsaved.clear();
  toldFailing = false;
  current.set(null);
  editorState.set(null);
  tabs.set([]);
  preread = ready?.note ?? null;
  const list = scan.files;
  vault.set(v);
  setAssetLoader(v ? (p) => v.readBytes(p) : null);
  applySettings();
  batch(() => {
    files.set(list);
    folders.set(scan.folders);
  });
  if (!v) return true;
  startWatching(v);
  const last = store.get(vaultKey('last'));
  if (v instanceof FileVault) await openNote(v.file);
  else if (restoreTabs(list)) await activateTab(activeTab.get());
  else if (last && list.includes(last)) await openNote(last);
  else if (list.length) await openNote(list[0]);
  else await newNote();
  return true;
}
