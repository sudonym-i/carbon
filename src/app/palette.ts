/** Quick switcher (⌘O) and command palette (⌘P). */
import { icons } from '../icons';
import { baseName, vaultRef } from '../vault';
import { $, h, icon, leave, stay } from './dom';
import { insertImage } from './images';
import { openLookup } from './lookup';
import { closeTab, createNote, deleteCurrent, focusEditor, newNote, newTab, openNote, startRename } from './notes';
import { openExportDialog, openTemplatePicker, toggleReading } from './reading';
import { openSettings } from './settings';
import { showTab, toggleSidebar } from './sidebar';
import { displayName, files, reading, vault, view } from './state';
import { toggleSpellcheck } from './spellcheck';
import { resetZoom, zoomIn, zoomOut } from './textSize';
import { toggleTheme } from './theme';
import { toast } from './ui';
import { clearOutputs, interrupt, restartKernel } from '../python/run';
import { runAllCommand, runCellCommand } from '../python/status';
import { fuzzy, rank } from './fuzzy';
import { closeVault, openFile, openFolder, openRecent, recent, revealInFinder } from './vaults';

type Item = { label: string; icon: string; group?: string; hint?: string; keys?: string; create?: boolean; run: () => void };

const staticCommands: Item[] = [
  { group: 'Note', label: 'New note', icon: icons.compose, keys: '⌘N', run: newNote },
  { group: 'Note', label: 'Insert image…', icon: icons.image, keys: '⌘⇧I', run: insertImage },
  { group: 'Note', label: 'Export current note to PDF…', icon: icons.download, run: openExportDialog },
  { group: 'Note', label: 'Choose PDF template…', icon: icons.file, run: openTemplatePicker },
  { group: 'Note', label: 'Rename current note', icon: icons.pencil, run: () => startRename() },
  { group: 'Note', label: 'Delete current note', icon: icons.trash, run: deleteCurrent },
  { group: 'Typst', label: 'Search Typst reference', icon: icons.lookup, keys: '⌘K', run: () => openLookup() },
  { group: 'Typst', label: 'Typst settings (page, text, numbering…)', icon: icons.sliders, keys: '⌘,', run: openSettings },
  { group: 'Python', label: 'Run cell', icon: icons.play, keys: '⇧↩', run: () => runCellCommand(view()) || toast('Put the cursor in a ```python block first.', { title: 'No cell here' }) },
  { group: 'Python', label: 'Run all cells', icon: icons.playAll, keys: '⌘⇧↩', run: () => runAllCommand(view()) || toast('This note has no ```python blocks.', { title: 'No cells' }) },
  { group: 'Python', label: 'Interrupt kernel', icon: icons.stop, run: interrupt },
  { group: 'Python', label: 'Restart kernel', icon: icons.refresh, run: restartKernel },
  { group: 'Python', label: 'Clear all outputs', icon: icons.trash, run: () => clearOutputs(view()) },
  { group: 'Python', label: 'Install Python packages…', icon: icons.download, run: () => openSettings('packages') },
  { group: 'Python', label: 'Python interpreter…', icon: icons.python, run: () => openSettings('python') },
  { group: 'View', label: 'New tab', icon: icons.plus, run: newTab },
  { group: 'View', label: 'Close tab', icon: icons.x, run: () => closeTab() },
  { group: 'View', label: 'Toggle preview (as exported to PDF)', icon: icons.book, keys: '⌘E', run: toggleReading },
  { group: 'View', label: 'Toggle light / dark theme', icon: icons.contrast, run: toggleTheme },
  { group: 'View', label: 'Toggle spellcheck', icon: icons.check, run: toggleSpellcheck },
  { group: 'View', label: 'Toggle sidebar', icon: icons.sidebar, keys: '⌘S', run: toggleSidebar },
  { group: 'View', label: 'Show outline', icon: icons.outline, run: () => showTab('outline') },
  { group: 'View', label: 'Zoom in', icon: icons.plus, keys: '⌘+', run: zoomIn },
  { group: 'View', label: 'Zoom out', icon: icons.search, keys: '⌘−', run: zoomOut },
  { group: 'View', label: 'Actual size', icon: icons.reset, keys: '⌘0', run: resetZoom },
  { group: 'Folder', label: 'Open folder…', icon: icons.folderOpen, keys: '⌘⇧O', run: openFolder },
  { group: 'Folder', label: 'Open file…', icon: icons.file, run: openFile },
  { group: 'Folder', label: 'Reveal in Finder', icon: icons.folder, run: revealInFinder },
  { group: 'Folder', label: 'Close folder', icon: icons.x, run: closeVault },
];

/** Static commands plus one "Open recent" entry per remembered folder / file. */
function commands(): Item[] {
  const open = vault.get();
  const recents: Item[] = recent
    .get()
    .filter((r) => !open || r.path !== vaultRef(open).path)
    .map((r) => ({ group: 'Open recent', label: baseName(r.path).replace(/\.typ$/, ''), hint: r.path, icon: r.kind === 'folder' ? icons.folder : icons.file, run: () => openRecent(r) }));
  return [...staticCommands, ...recents];
}


function highlight(label: string, q: string): (string | HTMLElement)[] {
  const hits = q ? fuzzy(q, label)?.hits : null;
  if (!hits) return [label];
  const set = new Set(hits);
  const out: (string | HTMLElement)[] = [];
  let buf = '';
  let inHit = false;
  const flush = () => {
    if (buf) out.push(inHit ? h('mark', {}, buf) : buf);
    buf = '';
  };
  for (let i = 0; i < label.length; i++) {
    if (set.has(i) !== inHit) {
      flush();
      inHit = !inHit;
    }
    buf += label[i];
  }
  flush();
  return out;
}

/** Nobody reads further than this: they type another letter instead. */
const MAX_ROWS = 100;

let mode: 'files' | 'commands' = 'files';
let items: Item[] = [];
let index = 0;

const input = () => $<HTMLInputElement>('#palette-input');

function source(q: string): Item[] {
  if (mode === 'commands') return rank(commands(), q, (c) => [c.label]);
  const list: Item[] = rank(files.get(), q, (f) => [displayName(f), f])
    .slice(0, MAX_ROWS)
    .map((f) => ({ label: displayName(f), icon: icons.file, hint: f.includes('/') ? f : undefined, run: () => openNote(f) }));
  if (q && !files.get().some((f) => displayName(f).toLowerCase() === q.toLowerCase())) {
    list.push({ label: `Create “${q}”`, icon: icons.plus, create: true, run: () => createNote(q) });
  }
  return list;
}

function select(i: number) {
  const list = $('#palette-list');
  const old = list.querySelector('.selected');
  old?.classList.remove('selected');
  old?.setAttribute('aria-selected', 'false');
  index = i;
  const el = list.querySelector<HTMLElement>(`#pal-${i}`);
  if (!el) return input().removeAttribute('aria-activedescendant');
  el.classList.add('selected');
  el.setAttribute('aria-selected', 'true');
  input().setAttribute('aria-activedescendant', el.id);
  el.scrollIntoView({ block: 'nearest' });
}

function render() {
  const q = input().value.trim();
  items = source(q);
  index = Math.min(index, Math.max(0, items.length - 1));
  const list = $('#palette-list');
  const rows: HTMLElement[] = [];
  let group: string | undefined;
  items.forEach((item, i) => {
    // Best matches first means groups no longer sit together.
    if (!q && item.group && item.group !== group) {
      group = item.group;
      rows.push(h('div', { class: 'palette-group', role: 'presentation' }, group));
    }
    const meta = item.keys
      ? h('span', { class: 'palette-keys' }, ...[...item.keys].map((k) => h('kbd', {}, k)))
      : item.hint && h('span', { class: 'palette-hint' }, item.hint);
    rows.push(
      h(
        'div',
        {
          class: 'palette-item',
          id: `pal-${i}`,
          role: 'option',
          'aria-selected': 'false',
          onmousedown: (e: MouseEvent) => {
            e.preventDefault();
            run(item);
          },
          onmousemove: () => index !== i && select(i),
        },
        icon(item.icon),
        h('span', { class: 'palette-label' }, ...(item.create ? [item.label] : highlight(item.label, q))),
        meta,
      ),
    );
  });
  if (!items.length) {
    rows.push(h('div', { class: 'palette-empty' }, icon(icons.search), h('span', {}, mode === 'files' ? 'No matching notes' : 'No matching commands')));
  }
  list.replaceChildren(...rows);
  select(index);
}

function run(item: Item | undefined) {
  close();
  item?.run();
}

export function openPalette(m: 'files' | 'commands') {
  mode = m;
  index = 0;
  const el = input();
  el.placeholder = m === 'files' ? 'Find or create a note…' : 'Type a command…';
  el.value = '';
  stay($('#palette'));
  $('#palette').classList.remove('hidden');
  el.focus();
  render();
}

function close(refocus = true) {
  const el = $('#palette');
  leave(el, () => el.classList.add('hidden'));
  if (refocus) focusEditor();
}

export function initPalette() {
  const el = input();
  el.addEventListener('input', () => {
    index = 0;
    render();
  });
  el.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const n = items.length;
      if (n) select((index + (e.key === 'ArrowDown' ? 1 : n - 1)) % n);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      run(items[index]);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      close();
    }
  });
  $('#palette').addEventListener('mousedown', (e) => {
    if (e.target === e.currentTarget) close();
  });
}
