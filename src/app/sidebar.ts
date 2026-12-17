/** Sidebar: file tree, outline, tabs and collapse. */
import { EditorView } from '@codemirror/view';
import { invoke } from '@tauri-apps/api/core';
import { revealItemInDir } from '@tauri-apps/plugin-opener';
import { outline } from '../editor/livePreview';
import { icons } from '../icons';
import { HAS_FILE_MANAGER } from '../platform';
import { $, animate, fileManager, h, icon, withoutTransitions } from './dom';
import { contextMenu, type MenuItem } from './menu';
import { createFolder, createNoteIn, deleteFolder, deleteNote, moveItem, openNote } from './notes';
import { current, debounce, dirOf, displayName, editorState, files, folders, opening, reading, store, vault, vaultKey, view } from './state';
import { toast } from './ui';

const mobile = window.matchMedia('(max-width: 720px)');

export function toggleSidebar() {
  const app = $('#app');
  if (mobile.matches) app.classList.toggle('sidebar-open');
  else app.classList.toggle('sidebar-collapsed');
  refreshOutline();
}

function closeDrawer() {
  if (mobile.matches) $('#app').classList.remove('sidebar-open');
}

// ---------------------------------------------------------------- files

type Dir = { dirs: Map<string, Dir>; files: string[] };

function buildTree(paths: string[], dirs: string[]): Dir {
  const root: Dir = { dirs: new Map(), files: [] };
  const walk = (parts: string[]) => {
    let d = root;
    for (const part of parts) {
      if (!d.dirs.has(part)) d.dirs.set(part, { dirs: new Map(), files: [] });
      d = d.dirs.get(part)!;
    }
    return d;
  };
  for (const dir of dirs) walk(dir.split('/'));
  for (const p of paths) walk(p.split('/').slice(0, -1)).files.push(p);
  return root;
}

// ---------------------------------------------------------------- collapsing

/** Collapsed folders of the open vault, remembered per vault. */
let collapsed = new Set<string>();
let collapsedFor: string | null = null;

function loadCollapsed() {
  const key = vaultKey('collapsed');
  if (key === collapsedFor) return;
  collapsedFor = key;
  try {
    collapsed = new Set(JSON.parse(store.get(key) ?? '[]') as string[]);
  } catch {
    collapsed = new Set();
  }
}

const saveCollapsed = () => store.set(vaultKey('collapsed'), JSON.stringify([...collapsed]));

/** Folders opening or closing right now. */
const folding = new WeakMap<HTMLElement, Animation>();
/** Taller groups open and close at once: too many rows to lay out in every frame. */
const MAX_FOLD_HEIGHT = 6600;

/** Show or hide a folder's rows; asked again midway, it turns around from where it is. */
function fold(group: HTMLElement, open: boolean, slide: boolean) {
  const from = folding.has(group) || !open ? group.offsetHeight : 0;
  folding.get(group)?.cancel();
  folding.delete(group);
  group.classList.toggle('collapsed', !open);
  if (!slide) return group.classList.remove('folding');
  group.classList.add('folding');
  const full = group.offsetHeight;
  const a = full > MAX_FOLD_HEIGHT ? null : animate(group, [{ height: `${from}px` }, { height: `${open ? full : 0}px` }], open ? 180 : 140);
  if (!a) return group.classList.remove('folding');
  folding.set(group, a);
  a.onfinish = () => {
    if (folding.get(group) !== a) return;
    folding.delete(group);
    group.classList.remove('folding');
  };
}

/** Expand or collapse a folder (`sub` or `sub/deep`) in place, without re-rendering the tree. */
export function setFolderOpen(path: string, open: boolean, slide = false) {
  if (open === !collapsed.has(path)) return;
  fillTo(open ? `${path}/` : path);
  if (open) collapsed.delete(path);
  else collapsed.add(path);
  saveCollapsed();
  const panel = $('#panel-files');
  const sel = CSS.escape(path);
  panel.querySelector(`[data-dir="${sel}"]`)?.setAttribute('aria-expanded', String(open));
  const group = panel.querySelector<HTMLElement>(`[data-children="${sel}"]`);
  if (group) fold(group, open, slide);
}

/** Point out the row of something just created or moved; inside a closed folder, the folder's. */
function pointOut(path: string) {
  const panel = $('#panel-files');
  const parts = path.split('/');
  const folderAbove = parts.findIndex((_, i) => i < parts.length - 1 && collapsed.has(parts.slice(0, i + 1).join('/')));
  const sel = CSS.escape(folderAbove < 0 ? path : parts.slice(0, folderAbove + 1).join('/'));
  fillTo(path);
  const row = panel.querySelector<HTMLElement>(`[data-path="${sel}"], [data-dir="${sel}"]`);
  if (!row) return;
  row.scrollIntoView({ block: 'nearest' });
  row.classList.add('arrived');
  row.addEventListener('animationend', () => row.classList.remove('arrived'), { once: true });
}

/** Expand every folder above a path (`sub/deep/` or `sub/deep/a.typ`), so it can be seen. */
function revealIn(path: string) {
  const parts = path.split('/').slice(0, -1);
  parts.forEach((_, i) => setFolderOpen(parts.slice(0, i + 1).join('/'), true));
}

// ---------------------------------------------------------------- big folders

/**
 * A folder with more notes than this gets the rows of its subfolders when they
 * come near the view (or are needed), instead of thousands at launch. Until
 * then a subfolder's group is empty, and as tall as its rows will be.
 */
const MANY_ROWS = 400;
let lazyRows = false;
/** Folders whose rows are not made yet. */
const unfilled = new Map<string, { group: HTMLElement; rows: () => HTMLElement[] }>();
const nearView =
  typeof IntersectionObserver === 'undefined'
    ? null
    : new IntersectionObserver((seen) => seen.forEach((e) => e.isIntersecting && fill((e.target as HTMLElement).dataset.children!)), { rootMargin: '1000px' });

function fill(dir: string) {
  const of = unfilled.get(dir);
  if (!of) return;
  unfilled.delete(dir);
  nearView?.unobserve(of.group);
  of.group.classList.remove('unfilled');
  of.group.append(...of.rows());
}

/** Make the rows of every folder above a path, so its own row exists (`sub/` includes the rows in `sub`). */
function fillTo(path: string) {
  if (!unfilled.size) return;
  const parts = path.split('/').slice(0, -1);
  parts.forEach((_, i) => fill(parts.slice(0, i + 1).join('/')));
}

/** Make the rows in view right now, rather than a frame later. */
function fillView() {
  if (!unfilled.size) return;
  const view = $('#panel-files').getBoundingClientRect();
  for (const [dir, { group }] of unfilled) {
    if (!group.offsetParent) continue; // in a closed folder
    const r = group.getBoundingClientRect();
    // Folders inside come later in the map, so this loop reaches them too.
    if (r.bottom >= view.top && r.top <= view.bottom) fill(dir);
  }
}

/** Rows a folder shows, with those of the open folders in it. */
function countRows(dir: Dir, prefix: string): number {
  let n = dir.files.length + dir.dirs.size;
  for (const [name, sub] of dir.dirs) if (!collapsed.has(prefix + name)) n += countRows(sub, `${prefix}${name}/`);
  return n;
}

/** Compares names by the user's locale; `localeCompare` would look the rules up for every pair. */
const byName = new Intl.Collator().compare;

/** `prefix` is the folder's path with a trailing slash (`''` at the top). */
function renderDir(dir: Dir, active: string | null, prefix = ''): HTMLElement[] {
  const out: HTMLElement[] = [];
  for (const [name, sub] of [...dir.dirs].sort(([a], [b]) => byName(a, b))) {
    const path = prefix + name;
    const open = !collapsed.has(path);
    const group = h('div', { class: 'tree-children' + (open ? '' : ' collapsed'), role: 'group', 'data-children': path });
    if (lazyRows) {
      group.classList.add('unfilled');
      group.style.setProperty('--rows', String(countRows(sub, `${path}/`)));
      unfilled.set(path, { group, rows: () => renderDir(sub, shownActive, `${path}/`) });
      nearView!.observe(group);
    } else group.append(...renderDir(sub, active, `${path}/`));
    out.push(
      h(
        'button',
        {
          class: 'tree-folder',
          title: path,
          'data-dir': path,
          'aria-expanded': String(open),
          onclick: () => setFolderOpen(path, collapsed.has(path), true),
          onkeydown: (e: KeyboardEvent) => {
            if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
            e.preventDefault();
            setFolderOpen(path, e.key === 'ArrowRight', true);
          },
        },
        icon(icons.chevron, 'ic tree-chevron'),
        icon(icons.folder),
        h('span', { class: 'tree-label' }, name),
      ),
      group,
    );
  }
  for (const path of dir.files) {
    const isActive = path === active;
    out.push(
      h(
        'button',
        { class: 'tree-item' + (isActive ? ' active' : ''), title: path, 'data-path': path, 'aria-current': isActive ? 'page' : undefined, onclick: () => (closeDrawer(), openNote(path)) },
        icon(icons.file),
        h('span', { class: 'tree-label' }, displayName(path)),
      ),
    );
  }
  return out;
}

/** The inline name input, while a new note or folder is being named. */
let rendering = false;
let pending: { dir: string; kind: 'note' | 'folder'; row: HTMLElement; input: HTMLInputElement } | null = null;

/** The note to highlight: the one clicked, even while it is still being read. */
const activeNote = () => opening.get() ?? current.get();

/** The note the tree last showed as active, to reveal it when another note opens. */
let shownActive: string | null = null;

function renderFiles() {
  const panel = $('#panel-files');
  loadCollapsed();
  // Opening a note inside a collapsed folder expands the folders above it.
  const active = activeNote();
  if (active && active !== shownActive) {
    const parts = active.split('/').slice(0, -1);
    const above = parts.map((_, i) => parts.slice(0, i + 1).join('/')).filter((d) => collapsed.has(d));
    if (above.length) (above.forEach((d) => collapsed.delete(d)), saveCollapsed());
  }
  shownActive = active;
  const typing = pending && document.activeElement === pending.input;
  rendering = true;
  lazyRows = nearView !== null && files.get().length + folders.get().length > MANY_ROWS;
  unfilled.clear();
  nearView?.disconnect();
  panel.replaceChildren(...renderDir(buildTree(files.get(), folders.get()), active));
  if (active) fillTo(active);
  fillView();
  // Re-renders (e.g. from the folder watcher) keep a half-typed name.
  if (pending && !placeNameRow(pending.row, pending.dir, pending.kind)) pending = null;
  if (typing) pending?.input.focus();
  rendering = false;
}

/** Another note is showing: move the highlight to it without rebuilding the tree. */
function markActive() {
  const path = activeNote();
  if (path === shownActive) return;
  const panel = $('#panel-files');
  if (path !== null) fillTo(path);
  const row = path === null ? null : panel.querySelector<HTMLElement>(`[data-path="${CSS.escape(path)}"]`);
  if (path !== null && !row) return renderFiles(); // not listed yet
  panel.querySelectorAll('.tree-item.active').forEach((el) => {
    el.classList.remove('active');
    el.removeAttribute('aria-current');
  });
  shownActive = path;
  if (!path || !row) return;
  revealIn(path);
  row.classList.add('active');
  row.setAttribute('aria-current', 'page');
  row.scrollIntoView({ block: 'nearest' });
}

/** Put the name row at the top of its folder's notes (or folders). False if the folder is gone. */
function placeNameRow(row: HTMLElement, dir: string, kind: 'note' | 'folder'): boolean {
  const panel = $('#panel-files');
  const folder = dir.slice(0, -1);
  fillTo(dir);
  let parent = dir ? panel.querySelector<HTMLElement>(`[data-children="${CSS.escape(folder)}"]`) : panel;
  if (!parent) {
    const folderRow = panel.querySelector(`[data-dir="${CSS.escape(folder)}"]`);
    if (!folderRow) return false;
    parent = h('div', { class: 'tree-children', role: 'group', 'data-children': folder });
    folderRow.after(parent);
  }
  const before = kind === 'folder' ? parent.firstElementChild : [...parent.children].find((c) => c.matches('button.tree-item'));
  parent.insertBefore(row, before ?? null);
  return true;
}

/** An inline input in the tree for naming a new note or folder in `dir` (`''` or `sub/`). */
function showNameInput(dir: string, kind: 'note' | 'folder') {
  pending?.row.remove();
  const input = h('input', {
    class: 'tree-input',
    spellcheck: 'false',
    placeholder: kind === 'note' ? 'Note name' : 'Folder name',
    'aria-label': kind === 'note' ? 'New note name' : 'New folder name',
  });
  revealIn(dir);
  const row = h('div', { class: 'tree-item tree-new' }, icon(kind === 'note' ? icons.file : icons.folder), input);
  if (!placeNameRow(row, dir, kind)) return;
  const self = { dir, kind, row, input };
  pending = self;
  const finish = async (commit: boolean) => {
    if (pending !== self) return;
    pending = null;
    row.remove();
    const name = input.value;
    if (!commit || !name.trim()) return;
    const made = kind === 'note' ? await createNoteIn(dir, name) : await createFolder(dir, name);
    if (made) pointOut(made);
  };
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') finish(true);
    else if (e.key === 'Escape') finish(false);
    else return;
    e.preventDefault();
    e.stopPropagation();
  });
  // Clicking away keeps what was typed, as in most file trees; a blur from a re-render doesn't count.
  input.addEventListener('blur', () => {
    if (row.isConnected && !rendering) finish(true);
  });
  input.focus();
}

const failed = (title: string) => (e: unknown) => toast(String((e as Error)?.message ?? e), { kind: 'error', title });
/** Show a file selected in its folder. */
const reveal = (abs: string) => revealItemInDir(abs).catch(failed('Could not reveal'));
/** Open a folder itself in the file manager. */
const openFolder = (abs: string) => invoke('open_folder', { path: abs }).catch(failed('Could not open folder'));

async function copyText(text: string, what: string) {
  try {
    await navigator.clipboard.writeText(text);
    toast(what, { kind: 'success', duration: 1800 });
  } catch {
    toast('Clipboard access was blocked.', { kind: 'error', title: 'Could not copy' });
  }
}

/** Right-click in the file tree: new note / folder in the folder clicked; reveal, copy the path of or delete what was clicked. */
function onFilesContextMenu(e: MouseEvent) {
  e.preventDefault();
  if (!vault.get()) return;
  const target = (e.target as HTMLElement).closest<HTMLElement>('[data-path], [data-dir]');
  const note = target?.dataset.path ?? null;
  const folder = target?.dataset.dir ?? null;
  const dir = folder !== null ? `${folder}/` : note ? dirOf(note) : '';
  const items: (MenuItem | null)[] = [
    { label: 'New note', icon: icons.compose, run: () => showNameInput(dir, 'note') },
    { label: 'New folder', icon: icons.folder, run: () => showNameInput(dir, 'folder') },
  ];
  const v = vault.get()!;
  const rel = note ?? folder ?? '';
  const abs = rel ? v.abs(rel) : v.root;
  // A single open file: its folder isn't Carbon's to open.
  if (HAS_FILE_MANAGER && (v.kind === 'folder' || note)) items.push(
    null,
    note
      ? { label: `Reveal in ${fileManager}`, icon: icons.folderOpen, run: () => reveal(abs) }
      : { label: `Open in ${fileManager}`, icon: icons.folderOpen, run: () => openFolder(abs) },
    { label: 'Copy path', icon: icons.copy, run: () => copyText(abs, 'Path copied') },
  );
  if (rel && !HAS_FILE_MANAGER) items.push(null);
  if (rel) items.push({ label: 'Copy relative path', icon: icons.copy, run: () => copyText(rel, 'Relative path copied') });
  if (note) items.push(null, { label: 'Delete note', icon: icons.trash, danger: true, run: () => deleteNote(note) });
  if (folder) items.push(null, { label: 'Delete folder', icon: icons.trash, danger: true, run: () => deleteFolder(folder) });
  // Opened from the keyboard (Shift+F10 / Menu key): no pointer position.
  let { clientX: x, clientY: y } = e;
  const fromKeyboard = !x && !y;
  if (fromKeyboard) {
    const r = (target ?? e.currentTarget as HTMLElement).getBoundingClientRect();
    x = r.left + 16;
    y = r.bottom;
  }
  contextMenu(x, y, items, fromKeyboard);
}

// ---------------------------------------------------------------- moving

/** A note or folder being dragged to another folder (it becomes a drag once the pointer has moved a little). */
let drag: { path: string; isDir: boolean; x: number; y: number; ghost: HTMLElement | null; dest: string | null } | null = null;

/** The folder a drop at (x, y) would move into (`''` for the top), or null outside the file tree. */
function dropDir(x: number, y: number): string | null {
  const panel = $('#panel-files');
  const el = document.elementFromPoint(x, y);
  if (!el || !panel.contains(el)) return null;
  const row = el.closest<HTMLElement>('[data-dir], [data-path], [data-children]');
  if (!row) return '';
  if (row.dataset.dir !== undefined) return `${row.dataset.dir}/`;
  if (row.dataset.children !== undefined) return `${row.dataset.children}/`;
  return dirOf(row.dataset.path!);
}

/** Moving `path` into `dir` would change something (and not put a folder inside itself). */
const canDrop = (path: string, isDir: boolean, dir: string) => dir !== dirOf(path) && !(isDir && dir.startsWith(`${path}/`));

function highlightDrop(dir: string | null) {
  const panel = $('#panel-files');
  panel.querySelectorAll('.drop-target').forEach((e) => e.classList.remove('drop-target'));
  panel.classList.toggle('drop-target', dir === '');
  if (!dir) return;
  const folder = CSS.escape(dir.slice(0, -1));
  panel.querySelectorAll(`[data-dir="${folder}"], [data-children="${folder}"]`).forEach((e) => e.classList.add('drop-target'));
}

/** The folder a drag is hovering over, which opens if it stays there. */
let springDir: string | null = null;
let springTimer: number | undefined;
/** Scrolls the tree while the pointer stays near its top or bottom edge. */
let scrollFrame = 0;

/** Let go of the ghost: it fades where it was dropped, or goes back to its row. */
function releaseGhost(ghost: HTMLElement, back: HTMLElement | null) {
  const at = ghost.style.transform;
  const r = back?.offsetParent ? back.getBoundingClientRect() : null;
  const a = animate(ghost, [{ transform: at, opacity: 1 }, { transform: r ? `translate(${r.left}px, ${r.top}px)` : `${at} scale(0.96)`, opacity: 0 }], r ? 200 : 120);
  if (!a) return ghost.remove();
  ghost.style.opacity = '0'; // once it has played
  a.finished.then(() => ghost.remove(), () => ghost.remove());
}

function endDrag(dropped = false) {
  if (!drag) return;
  clearTimeout(springTimer);
  cancelAnimationFrame(scrollFrame);
  scrollFrame = 0;
  springDir = null;
  if (drag.ghost) releaseGhost(drag.ghost, dropped ? null : $('#panel-files').querySelector<HTMLElement>('button.dragging'));
  highlightDrop(null);
  $('#panel-files').querySelectorAll('.dragging').forEach((e) => e.classList.remove('dragging'));
  document.body.classList.remove('tree-dragging', 'tree-no-drop');
  window.removeEventListener('pointermove', onDragMove);
  window.removeEventListener('pointerup', onDragEnd);
  window.removeEventListener('pointercancel', cancelDrag);
  window.removeEventListener('keydown', onDragKey, true);
  window.removeEventListener('blur', cancelDrag);
  drag = null;
}

const cancelDrag = () => endDrag();

function onDragKey(e: KeyboardEvent) {
  if (e.key !== 'Escape' || !drag?.ghost) return;
  e.preventDefault();
  e.stopPropagation();
  endDrag();
}

function onDragStart(e: PointerEvent) {
  if (e.button !== 0 || drag || vault.get()?.kind !== 'folder') return;
  const target = e.target as HTMLElement;
  if (target.closest('.tree-input')) return;
  const row = target.closest<HTMLElement>('[data-path], [data-dir]');
  if (!row) return;
  const isDir = row.dataset.dir !== undefined;
  drag = { path: (isDir ? row.dataset.dir : row.dataset.path)!, isDir, x: e.clientX, y: e.clientY, ghost: null, dest: null };
  window.addEventListener('pointermove', onDragMove);
  window.addEventListener('pointerup', onDragEnd);
  window.addEventListener('pointercancel', cancelDrag);
  window.addEventListener('keydown', onDragKey, true);
  window.addEventListener('blur', cancelDrag);
}

function onDragMove(e: PointerEvent) {
  if (!drag) return;
  if (!drag.ghost) {
    if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 4) return;
    const name = drag.isDir ? drag.path.split('/').pop()! : displayName(drag.path);
    drag.ghost = h('div', { class: 'tree-ghost', 'aria-hidden': 'true' }, icon(drag.isDir ? icons.folder : icons.file), h('span', {}, name));
    document.body.append(drag.ghost);
    document.body.classList.add('tree-dragging');
    const sel = drag.isDir ? `[data-dir="${CSS.escape(drag.path)}"], [data-children="${CSS.escape(drag.path)}"]` : `[data-path="${CSS.escape(drag.path)}"]`;
    $('#panel-files').querySelectorAll(sel).forEach((el) => el.classList.add('dragging'));
    getSelection()?.removeAllRanges();
  }
  e.preventDefault();
  drag.x = e.clientX;
  drag.y = e.clientY;
  drag.ghost.style.transform = `translate(${e.clientX + 12}px, ${e.clientY + 6}px)`;
  aimDrag();
  if (edgeScroll()) scrollFrame ||= requestAnimationFrame(scrollOn);
}

/** Work out where a drop would go now, and show it. */
function aimDrag() {
  if (!drag) return;
  const dir = dropDir(drag.x, drag.y);
  drag.dest = dir !== null && canDrop(drag.path, drag.isDir, dir) ? dir : null;
  highlightDrop(drag.dest);
  // Over its own folder a drop changes nothing, which needs no warning.
  document.body.classList.toggle('tree-no-drop', drag.dest === null && dir !== dirOf(drag.path));
  // Hovering over a collapsed folder for a moment opens it, to drop deeper inside.
  const hoverDir = drag.dest ? drag.dest.slice(0, -1) : null;
  if (hoverDir !== springDir) {
    clearTimeout(springTimer);
    springDir = hoverDir;
    if (hoverDir && collapsed.has(hoverDir)) springTimer = window.setTimeout(() => setFolderOpen(hoverDir, true, true), 600);
  }
}

/** How far to scroll the tree per frame: faster closer to the edge, 0 away from it. */
function edgeScroll(): number {
  if (!drag) return 0;
  const r = $('#panel-files').getBoundingClientRect();
  if (drag.x < r.left || drag.x > r.right) return 0;
  const speed = (inside: number) => Math.min(12, Math.ceil((28 - inside) / 3));
  if (drag.y < r.top + 28) return -speed(drag.y - r.top);
  if (drag.y > r.bottom - 28) return speed(r.bottom - drag.y);
  return 0;
}

function scrollOn() {
  scrollFrame = 0;
  const by = edgeScroll();
  if (!by) return;
  const panel = $('#panel-files');
  const before = panel.scrollTop;
  panel.scrollTop += by;
  if (panel.scrollTop === before) return; // at the end
  aimDrag(); // other rows are under the pointer now
  scrollFrame = requestAnimationFrame(scrollOn);
}

function onDragEnd() {
  const d = drag;
  endDrag(d?.dest !== null);
  if (!d?.ghost) return;
  // The click that ends a drag shouldn't also open the note under the pointer.
  const swallow = (e: Event) => (e.stopPropagation(), e.preventDefault());
  window.addEventListener('click', swallow, { capture: true, once: true });
  setTimeout(() => window.removeEventListener('click', swallow, { capture: true }), 0);
  if (d.dest !== null) void moveItem(d.path, d.dest).then((to) => to && pointOut(to));
}

// ---------------------------------------------------------------- outline

/** Heading levels and titles the outline shows, and where each heading starts now. */
let shown: string | null = null;
let positions: number[] = [];
/** The outline is out of date with the editor (it is only kept current while visible). */
let stale = true;

function outlineVisible(): boolean {
  if ($('#panel-outline').classList.contains('hidden')) return false;
  const app = $('#app');
  return mobile.matches ? app.classList.contains('sidebar-open') : !app.classList.contains('sidebar-collapsed');
}

/** Bring the outline up to date if anyone can see it; otherwise just remember it's stale. */
function refreshOutline() {
  if (!stale || !outlineVisible()) return;
  stale = false;
  scheduleOutline.cancel();
  renderOutline();
}

// The outline goes through the whole note: while typing, do it once the burst pauses.
const scheduleOutline = debounce(refreshOutline, 200, 1000);

function renderOutline() {
  const panel = $('#panel-outline');
  const state = editorState.get();
  const items = state ? outline(state) : [];
  // Typing usually only moves headings: keep the rows, update where they jump to.
  positions = items.map((hd) => hd.pos);
  const key = JSON.stringify(items.map((hd) => [hd.level, hd.title]));
  if (key === shown) return;
  shown = key;
  if (!items.length) {
    panel.replaceChildren(h('div', { class: 'empty' }, icon(icons.heading), h('span', {}, 'No headings yet')));
    return;
  }
  // Nest by heading level so indentation guides line up like the file tree.
  const root = h('div');
  const stack: { level: number; el: HTMLElement }[] = [{ level: 0, el: root }];
  items.forEach((hd, i) => {
    while (stack.length > 1 && stack[stack.length - 1].level >= hd.level) stack.pop();
    const parent = stack[stack.length - 1].el;
    const row = h(
      'button',
      {
        class: 'tree-item outline-item',
        onclick: () => {
          refreshOutline(); // edits since the last refresh may have moved it
          const pos = Math.min(positions[i] ?? 0, view().state.doc.length);
          reading.set(false);
          closeDrawer();
          view().dispatch({ selection: { anchor: pos }, effects: EditorView.scrollIntoView(pos, { y: 'start', yMargin: 40 }) });
          view().focus();
        },
      },
      h('span', { class: 'tree-label' }, hd.title || '(untitled)'),
    );
    const children = h('div', { class: 'tree-children', role: 'group' });
    parent.append(row, children);
    stack.push({ level: hd.level, el: children });
  });
  // Drop empty child groups so guides only draw where there is nesting.
  root.querySelectorAll('.tree-children:empty').forEach((e) => e.remove());
  panel.replaceChildren(...root.children);
}

// ---------------------------------------------------------------- tabs

export function showTab(tab: 'files' | 'outline') {
  $('.sidebar .segmented').style.setProperty('--i', tab === 'files' ? '0' : '1');
  document.querySelectorAll<HTMLElement>('.segmented [role="tab"]').forEach((t) => {
    const on = t.dataset.tab === tab;
    t.classList.toggle('active', on);
    t.setAttribute('aria-selected', String(on));
    t.tabIndex = on ? 0 : -1;
  });
  $('#panel-files').classList.toggle('hidden', tab !== 'files');
  $('#panel-outline').classList.toggle('hidden', tab !== 'outline');
  refreshOutline();
}

export function initSidebar() {
  const tabs = document.querySelectorAll<HTMLElement>('.segmented [role="tab"]');
  tabs.forEach((t) => {
    t.prepend(icon(t.dataset.tab === 'files' ? icons.files : icons.outline));
    t.onclick = () => showTab(t.dataset.tab as 'files' | 'outline');
    t.onkeydown = (e) => {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      const next = t.dataset.tab === 'files' ? 'outline' : 'files';
      showTab(next);
      document.querySelector<HTMLElement>(`[data-tab="${next}"]`)!.focus();
    };
  });
  files.subscribe(renderFiles);
  folders.subscribe(renderFiles);
  current.subscribe(markActive);
  opening.subscribe(markActive);
  $('#panel-files').addEventListener('contextmenu', onFilesContextMenu);
  $('#panel-files').addEventListener('pointerdown', onDragStart);
  let outlined: string | null = null; // note the outline is for
  editorState.subscribe(() => {
    stale = true;
    // Another note (or none): show its outline right away rather than the last one's.
    if (current.get() !== outlined) ((outlined = current.get()), refreshOutline());
    else if (outlineVisible()) scheduleOutline();
  });
  mobile.addEventListener('change', () => {
    // The sidebar turns into a drawer (or back) in place, without sliding over the document.
    withoutTransitions(() => $('#app').classList.remove('sidebar-open'));
    refreshOutline();
  });
  // Escape dismisses the overlay sidebar (after menus, renames, etc. have had their turn).
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || e.defaultPrevented || !mobile.matches) return;
    if (!$('#app').classList.contains('sidebar-open')) return;
    e.preventDefault();
    closeDrawer();
  });
}
