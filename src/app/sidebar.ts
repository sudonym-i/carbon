/** Sidebar: file tree, outline, tabs and collapse. */
import { EditorView } from '@codemirror/view';
import { outline } from '../editor/livePreview';
import { icons } from '../icons';
import { $, h, icon } from './dom';
import { contextMenu, type MenuItem } from './menu';
import { createFolder, createNoteIn, deleteFolder, deleteNote, openNote } from './notes';
import { current, debounce, dirOf, displayName, editorState, files, folders, reading, vault, view } from './state';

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

/** `prefix` is the folder's path with a trailing slash (`''` at the top). */
function renderDir(dir: Dir, active: string | null, prefix = ''): HTMLElement[] {
  const out: HTMLElement[] = [];
  for (const [name, sub] of [...dir.dirs].sort(([a], [b]) => a.localeCompare(b))) {
    const path = prefix + name;
    out.push(
      h('div', { class: 'tree-folder', title: path, 'data-dir': path }, icon(icons.folder), h('span', { class: 'tree-label' }, name)),
      h('div', { class: 'tree-children', role: 'group', 'data-children': path }, ...renderDir(sub, active, path + '/')),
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

function renderFiles() {
  const panel = $('#panel-files');
  const typing = pending && document.activeElement === pending.input;
  rendering = true;
  panel.replaceChildren(...renderDir(buildTree(files.get(), folders.get()), current.get()));
  // Re-renders (e.g. from the folder watcher) keep a half-typed name.
  if (pending && !placeNameRow(pending.row, pending.dir, pending.kind)) pending = null;
  if (typing) pending?.input.focus();
  rendering = false;
}

/** Put the name row at the top of its folder's notes (or folders). False if the folder is gone. */
function placeNameRow(row: HTMLElement, dir: string, kind: 'note' | 'folder'): boolean {
  const panel = $('#panel-files');
  const folder = dir.slice(0, -1);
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
    if (kind === 'note') await createNoteIn(dir, name);
    else await createFolder(dir, name);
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

/** Right-click in the file tree: new note / folder in the folder clicked, or delete what was clicked. */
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

// Parsing the outline re-reads the whole note: while typing, do it once the burst pauses.
const scheduleOutline = debounce(refreshOutline, 200, 1000);

function renderOutline() {
  const panel = $('#panel-outline');
  const state = editorState.get();
  const items = state ? outline(state.doc) : [];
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
  current.subscribe(renderFiles);
  $('#panel-files').addEventListener('contextmenu', onFilesContextMenu);
  let outlined: string | null = null; // note the outline is for
  editorState.subscribe(() => {
    stale = true;
    // Another note (or none): show its outline right away rather than the last one's.
    if (current.get() !== outlined) ((outlined = current.get()), refreshOutline());
    else if (outlineVisible()) scheduleOutline();
  });
  mobile.addEventListener('change', () => {
    $('#app').classList.remove('sidebar-open');
    refreshOutline();
  });
}
