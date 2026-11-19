import './style.css';
import { EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { editorExtensions } from './editor/setup';
import { outline, readRenderStyle, refreshRender } from './editor/livePreview';
import { exportPdf, renderDocument, renderMath } from './typst/render';
import { BrowserVault, FolderVault, Vault } from './vault';
import { icons } from './icons';

const $ = <T extends HTMLElement = HTMLElement>(sel: string) => document.querySelector(sel) as T;

// ---------------------------------------------------------------- state

let vault: Vault = new BrowserVault();
let files: string[] = [];
let current: string | null = null;
let reading = false;
const states = new Map<string, EditorState>(); // keeps undo history & cursor per note
let saveTimer: number | undefined;

const store = {
  get(k: string) {
    try {
      return localStorage.getItem(`typemd:${k}`);
    } catch {
      return null;
    }
  },
  set(k: string, v: string) {
    try {
      localStorage.setItem(`typemd:${k}`, v);
    } catch {
      /* ignore */
    }
  },
};

// ---------------------------------------------------------------- editor

const view = new EditorView({ parent: $('#editor') });

function newState(doc: string) {
  return EditorState.create({ doc, extensions: editorExtensions(onEditorChange) });
}

function onEditorChange(state: EditorState, docChanged: boolean) {
  if (current) states.set(current, state);
  if (!docChanged || !current) return;
  updateStatus(state);
  renderOutline(state);
  const path = current;
  const content = state.doc.toString();
  $('#status-save').textContent = 'Saving…';
  clearTimeout(saveTimer);
  saveTimer = window.setTimeout(async () => {
    await vault.write(path, content);
    $('#status-save').textContent = 'Saved';
  }, 400);
}

function updateStatus(state: EditorState) {
  const text = state.doc.toString();
  const words = text.match(/[\p{L}\p{N}]+/gu)?.length ?? 0;
  $('#status-words').textContent = `${words} words · ${text.length} characters`;
}

function refreshStyle() {
  view.dispatch({ effects: refreshRender.of(readRenderStyle(view)) });
  if (reading) renderReading();
}

// ---------------------------------------------------------------- notes

const displayName = (path: string) => path.split('/').pop()!.replace(/\.typ$/, '');

async function openNote(path: string) {
  if (current && saveTimer) {
    clearTimeout(saveTimer);
    await vault.write(current, view.state.doc.toString());
  }
  current = path;
  store.set('last', path);
  let state = states.get(path);
  if (!state) {
    state = newState(await vault.read(path));
    states.set(path, state);
  }
  view.setState(state);
  refreshStyle();
  $<HTMLInputElement>('#title').value = displayName(path);
  const dir = path.includes('/') ? path.slice(0, path.lastIndexOf('/') + 1) : '';
  $('#breadcrumb').textContent = dir ? dir.replace(/\//g, ' / ') : '';
  $('#status-save').textContent = '';
  updateStatus(state);
  renderOutline(state);
  renderFiles();
  if (reading) renderReading();
  else view.focus();
}

async function newNote() {
  let n = 0;
  let path = 'Untitled.typ';
  while (files.includes(path)) path = `Untitled ${++n}.typ`;
  await vault.write(path, '= ' + displayName(path) + '\n\n');
  files = await vault.list();
  await openNote(path);
  const title = $<HTMLInputElement>('#title');
  title.focus();
  title.select();
}

async function renameCurrent(name: string) {
  if (!current) return;
  name = name.trim().replace(/[\\/:*?"<>|]/g, '');
  if (!name || name === displayName(current)) {
    $<HTMLInputElement>('#title').value = displayName(current);
    return;
  }
  const dir = current.includes('/') ? current.slice(0, current.lastIndexOf('/') + 1) : '';
  const to = `${dir}${name}.typ`;
  if (files.includes(to)) {
    alert(`A note named “${name}” already exists.`);
    $<HTMLInputElement>('#title').value = displayName(current);
    return;
  }
  await vault.write(current, view.state.doc.toString());
  await vault.rename(current, to);
  states.set(to, view.state);
  states.delete(current);
  current = to;
  store.set('last', to);
  files = await vault.list();
  renderFiles();
}

async function deleteCurrent() {
  if (!current || !confirm(`Delete “${displayName(current)}”? This cannot be undone.`)) return;
  await vault.remove(current);
  states.delete(current);
  current = null;
  files = await vault.list();
  if (files.length) await openNote(files[0]);
  else await newNote();
}

async function loadVault(v: Vault) {
  vault = v;
  states.clear();
  current = null;
  files = await vault.list();
  $('#vault-name').textContent = vault.name;
  const last = store.get('last');
  if (last && files.includes(last)) await openNote(last);
  else if (files.length) await openNote(files[0]);
  else await newNote();
}

// ---------------------------------------------------------------- sidebar

function renderFiles() {
  const panel = $('#panel-files');
  panel.innerHTML = '';
  // Group by folder for a simple tree.
  let lastDir = '';
  for (const path of files) {
    const dir = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '';
    if (dir && dir !== lastDir) {
      const d = document.createElement('div');
      d.className = 'tree-folder';
      d.innerHTML = icons.folder;
      d.append(dir);
      panel.append(d);
    }
    lastDir = dir;
    const el = document.createElement('div');
    el.className = 'tree-item' + (path === current ? ' active' : '') + (dir ? ' nested' : '');
    el.textContent = displayName(path);
    el.title = path;
    el.onclick = () => openNote(path);
    panel.append(el);
  }
}

function renderOutline(state: EditorState) {
  const panel = $('#panel-outline');
  panel.innerHTML = '';
  const items = outline(state.doc);
  if (!items.length) {
    panel.innerHTML = '<div class="empty">No headings yet</div>';
    return;
  }
  for (const h of items) {
    const el = document.createElement('div');
    el.className = 'tree-item outline-item';
    el.style.paddingLeft = `${12 + (h.level - 1) * 14}px`;
    el.textContent = h.title || '(untitled)';
    el.onclick = () => {
      if (reading) toggleReading();
      view.dispatch({ selection: { anchor: h.pos }, effects: EditorView.scrollIntoView(h.pos, { y: 'start', yMargin: 40 }) });
      view.focus();
    };
    panel.append(el);
  }
}

function showTab(tab: string) {
  document.querySelectorAll('.sidebar-tabs .tab').forEach((t) => t.classList.toggle('active', (t as HTMLElement).dataset.tab === tab));
  $('#panel-files').classList.toggle('hidden', tab !== 'files');
  $('#panel-outline').classList.toggle('hidden', tab !== 'outline');
}

// ---------------------------------------------------------------- reading view & export

async function renderReading() {
  const host = $('#reading');
  const style = readRenderStyle(view);
  style.width = Math.min(host.clientWidth - 64, 700);
  const res = await renderDocument(view.state.doc.toString(), style);
  if ('svg' in res) {
    host.innerHTML = `<div class="reading-page">${res.svg}</div>`;
  } else {
    host.innerHTML = `<div class="reading-page tm-error"><div class="tm-error-msg"></div></div>`;
    host.querySelector('.tm-error-msg')!.textContent = res.error;
  }
}

function toggleReading() {
  reading = !reading;
  $('#editor').classList.toggle('hidden', reading);
  $('#reading').classList.toggle('hidden', !reading);
  const btn = $('[data-action="reading"]');
  btn.innerHTML = reading ? icons.pencil : icons.book;
  btn.title = reading ? 'Back to editing (⌘E)' : 'Toggle reading view (⌘E)';
  if (reading) renderReading();
  else view.focus();
}

async function doExport() {
  if (!current) return;
  $('#status-save').textContent = 'Exporting PDF…';
  try {
    const pdf = await exportPdf(view.state.doc.toString());
    const url = URL.createObjectURL(new Blob([pdf as BlobPart], { type: 'application/pdf' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `${displayName(current)}.pdf`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
    $('#status-save').textContent = 'PDF exported';
  } catch (e) {
    $('#status-save').textContent = 'Export failed';
    alert(`Could not export PDF:\n\n${(e as Error).message}`);
  }
}

// ---------------------------------------------------------------- theme

function setTheme(theme: 'dark' | 'light') {
  document.documentElement.dataset.theme = theme;
  store.set('theme', theme);
  $('[data-action="theme"]').innerHTML = theme === 'dark' ? icons.sun : icons.moon;
  refreshStyle();
}

// ---------------------------------------------------------------- palette

type Item = { label: string; hint?: string; run: () => void };

const commands: Item[] = [
  { label: 'New note', run: newNote },
  { label: 'Toggle reading view', hint: '⌘E', run: toggleReading },
  { label: 'Export current note to PDF', run: doExport },
  { label: 'Delete current note', run: deleteCurrent },
  { label: 'Toggle light / dark theme', run: () => setTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark') },
  { label: 'Toggle sidebar', run: () => $('#app').classList.toggle('sidebar-collapsed') },
  { label: 'Show outline', run: () => showTab('outline') },
  { label: 'Open folder as vault', run: openFolder },
  { label: 'Use browser vault', run: () => loadVault(new BrowserVault()) },
];

let paletteItems: Item[] = [];
let paletteIndex = 0;
let paletteSource: () => Item[] = () => [];

function fuzzy(q: string, s: string) {
  q = q.toLowerCase();
  s = s.toLowerCase();
  let j = 0;
  for (let i = 0; i < s.length && j < q.length; i++) if (s[i] === q[j]) j++;
  return j === q.length;
}

function openPalette(mode: 'files' | 'commands') {
  const input = $<HTMLInputElement>('#palette-input');
  input.placeholder = mode === 'files' ? 'Find or create a note…' : 'Type a command…';
  paletteSource = () => {
    const q = input.value.trim();
    if (mode === 'commands') return commands.filter((c) => fuzzy(q, c.label));
    const list: Item[] = files.filter((f) => fuzzy(q, f)).map((f) => ({ label: displayName(f), hint: f.includes('/') ? f : undefined, run: () => openNote(f) }));
    if (q && !files.some((f) => displayName(f).toLowerCase() === q.toLowerCase())) {
      list.push({
        label: `Create “${q}”`,
        run: async () => {
          const path = `${q.replace(/[\\:*?"<>|]/g, '')}.typ`;
          await vault.write(path, `= ${displayName(path)}\n\n`);
          files = await vault.list();
          openNote(path);
        },
      });
    }
    return list;
  };
  input.value = '';
  $('#palette').classList.remove('hidden');
  input.focus();
  updatePalette();
}

function closePalette() {
  $('#palette').classList.add('hidden');
  if (!reading) view.focus();
}

function updatePalette() {
  paletteItems = paletteSource();
  paletteIndex = Math.min(paletteIndex, Math.max(0, paletteItems.length - 1));
  const list = $('#palette-list');
  list.innerHTML = '';
  paletteItems.forEach((item, i) => {
    const el = document.createElement('div');
    el.className = 'modal-item' + (i === paletteIndex ? ' selected' : '');
    el.textContent = item.label;
    if (item.hint) {
      const h = document.createElement('span');
      h.className = 'modal-hint';
      h.textContent = item.hint;
      el.append(h);
    }
    el.onmousedown = (e) => {
      e.preventDefault();
      closePalette();
      item.run();
    };
    list.append(el);
  });
  list.children[paletteIndex]?.scrollIntoView({ block: 'nearest' });
}

$('#palette-input').addEventListener('input', () => {
  paletteIndex = 0;
  updatePalette();
});
$('#palette-input').addEventListener('keydown', (e) => {
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    const n = paletteItems.length;
    if (n) paletteIndex = (paletteIndex + (e.key === 'ArrowDown' ? 1 : n - 1)) % n;
    updatePalette();
  } else if (e.key === 'Enter') {
    e.preventDefault();
    const item = paletteItems[paletteIndex];
    closePalette();
    item?.run();
  } else if (e.key === 'Escape') closePalette();
});
$('#palette').addEventListener('mousedown', (e) => {
  if (e.target === e.currentTarget) closePalette();
});

// ---------------------------------------------------------------- wiring

async function openFolder() {
  if (!FolderVault.supported()) {
    alert('Opening a folder needs the File System Access API (Chrome, Edge, Arc…). Notes are stored in this browser instead.');
    return;
  }
  try {
    await loadVault(await FolderVault.pick());
  } catch (e) {
    if ((e as Error).name !== 'AbortError') alert((e as Error).message);
  }
}

const actions: Record<string, () => void> = {
  'toggle-sidebar': () => $('#app').classList.toggle('sidebar-collapsed'),
  switcher: () => openPalette('files'),
  palette: () => openPalette('commands'),
  'open-folder': openFolder,
  theme: () => setTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark'),
  'new-note': newNote,
  reading: toggleReading,
  export: doExport,
};
const actionIcons: Record<string, string> = {
  'toggle-sidebar': icons.sidebar,
  switcher: icons.search,
  palette: icons.command,
  'open-folder': icons.folder,
  'new-note': icons.plus,
  reading: icons.book,
  export: icons.download,
};
document.querySelectorAll<HTMLElement>('[data-action]').forEach((btn) => {
  const a = btn.dataset.action!;
  if (actionIcons[a]) btn.innerHTML = actionIcons[a];
  btn.addEventListener('click', () => actions[a]?.());
});
document.querySelectorAll<HTMLElement>('.sidebar-tabs .tab').forEach((t) => {
  t.innerHTML = t.dataset.tab === 'files' ? icons.files : icons.outline;
  t.onclick = () => showTab(t.dataset.tab!);
});

const title = $<HTMLInputElement>('#title');
title.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    view.focus();
  } else if (e.key === 'Escape') {
    title.value = current ? displayName(current) : '';
    view.focus();
  }
});
title.addEventListener('blur', () => renameCurrent(title.value));

window.addEventListener('keydown', (e) => {
  const mod = e.metaKey || e.ctrlKey;
  if (!mod || e.altKey) return;
  const k = e.key.toLowerCase();
  if (k === 'o') openPalette('files');
  else if (k === 'p') openPalette('commands');
  else if (k === 'e' && !e.shiftKey) toggleReading();
  else if (k === 'n' && !e.shiftKey) newNote();
  else return;
  e.preventDefault();
  e.stopPropagation();
}, true);

let resizeTimer: number | undefined;
window.addEventListener('resize', () => {
  clearTimeout(resizeTimer);
  resizeTimer = window.setTimeout(refreshStyle, 250);
});

// Report when the Typst compiler is ready (first render triggers loading).
renderMath('$x$', readRenderStyle(view), '').then((r) => {
  $('#status-typst').textContent = 'svg' in r ? 'Typst ready' : 'Typst failed to load';
});

setTheme((store.get('theme') as 'dark' | 'light') || 'dark');
loadVault(vault);
