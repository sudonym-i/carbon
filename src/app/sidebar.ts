/** Sidebar: file tree, outline, tabs and collapse. */
import { EditorView } from '@codemirror/view';
import { outline } from '../editor/livePreview';
import { icons } from '../icons';
import { $, h, icon } from './dom';
import { openNote } from './notes';
import { current, displayName, editorState, files, reading, vault, view } from './state';

const mobile = window.matchMedia('(max-width: 720px)');

export function toggleSidebar() {
  const app = $('#app');
  if (mobile.matches) app.classList.toggle('sidebar-open');
  else app.classList.toggle('sidebar-collapsed');
}

function closeDrawer() {
  if (mobile.matches) $('#app').classList.remove('sidebar-open');
}

// ---------------------------------------------------------------- files

type Dir = { dirs: Map<string, Dir>; files: string[] };

function buildTree(paths: string[]): Dir {
  const root: Dir = { dirs: new Map(), files: [] };
  for (const p of paths) {
    const parts = p.split('/');
    parts.pop();
    let d = root;
    for (const part of parts) {
      if (!d.dirs.has(part)) d.dirs.set(part, { dirs: new Map(), files: [] });
      d = d.dirs.get(part)!;
    }
    d.files.push(p);
  }
  return root;
}

function renderDir(dir: Dir, active: string | null): HTMLElement[] {
  const out: HTMLElement[] = [];
  for (const [name, sub] of [...dir.dirs].sort(([a], [b]) => a.localeCompare(b))) {
    out.push(
      h('div', { class: 'tree-folder' }, icon(icons.folder), h('span', { class: 'tree-label' }, name)),
      h('div', { class: 'tree-children', role: 'group' }, ...renderDir(sub, active)),
    );
  }
  for (const path of dir.files) {
    const isActive = path === active;
    out.push(
      h(
        'button',
        { class: 'tree-item' + (isActive ? ' active' : ''), title: path, 'aria-current': isActive ? 'page' : undefined, onclick: () => (closeDrawer(), openNote(path)) },
        icon(icons.file),
        h('span', { class: 'tree-label' }, displayName(path)),
      ),
    );
  }
  return out;
}

function renderFiles() {
  $('#panel-files').replaceChildren(...renderDir(buildTree(files.get()), current.get()));
}

// ---------------------------------------------------------------- outline

function renderOutline() {
  const panel = $('#panel-outline');
  const state = editorState.get();
  const items = state ? outline(state.doc) : [];
  if (!items.length) {
    panel.replaceChildren(h('div', { class: 'empty' }, icon(icons.heading), h('span', {}, 'No headings yet')));
    return;
  }
  // Nest by heading level so indentation guides line up like the file tree.
  const root = h('div');
  const stack: { level: number; el: HTMLElement }[] = [{ level: 0, el: root }];
  for (const hd of items) {
    while (stack.length > 1 && stack[stack.length - 1].level >= hd.level) stack.pop();
    const parent = stack[stack.length - 1].el;
    const row = h(
      'button',
      {
        class: 'tree-item outline-item',
        onclick: () => {
          reading.set(false);
          closeDrawer();
          view().dispatch({ selection: { anchor: hd.pos }, effects: EditorView.scrollIntoView(hd.pos, { y: 'start', yMargin: 40 }) });
          view().focus();
        },
      },
      h('span', { class: 'tree-label' }, hd.title || '(untitled)'),
    );
    const children = h('div', { class: 'tree-children', role: 'group' });
    parent.append(row, children);
    stack.push({ level: hd.level, el: children });
  }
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
  current.subscribe(renderFiles);
  editorState.subscribe(renderOutline);
  vault.subscribe((v) => ($('#vault-name').textContent = v.name));
  $('#vault-name').textContent = vault.get().name;
  mobile.addEventListener('change', () => $('#app').classList.remove('sidebar-open'));
}
