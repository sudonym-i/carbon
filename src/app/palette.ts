/** Quick switcher (⌘O) and command palette (⌘P). */
import { icons } from '../icons';
import { BrowserVault } from '../vault';
import { $, h, icon } from './dom';
import { createNote, deleteCurrent, focusEditor, loadVault, newNote, openNote } from './notes';
import { doExport, toggleReading } from './reading';
import { showTab, toggleSidebar } from './sidebar';
import { displayName, files } from './state';
import { toggleTheme } from './theme';
import { openFolder } from './vaults';

type Item = { label: string; icon: string; group?: string; hint?: string; keys?: string; create?: boolean; run: () => void };

const commands: Item[] = [
  { group: 'Note', label: 'New note', icon: icons.compose, keys: '⌘N', run: newNote },
  { group: 'Note', label: 'Export current note to PDF', icon: icons.download, run: doExport },
  { group: 'Note', label: 'Delete current note', icon: icons.trash, run: deleteCurrent },
  { group: 'View', label: 'Toggle reading view', icon: icons.book, keys: '⌘E', run: toggleReading },
  { group: 'View', label: 'Toggle light / dark theme', icon: icons.contrast, run: toggleTheme },
  { group: 'View', label: 'Toggle sidebar', icon: icons.sidebar, run: toggleSidebar },
  { group: 'View', label: 'Show outline', icon: icons.outline, run: () => showTab('outline') },
  { group: 'Vault', label: 'Open folder as vault', icon: icons.folderOpen, run: openFolder },
  { group: 'Vault', label: 'Use browser vault', icon: icons.database, run: () => loadVault(new BrowserVault()) },
];

/** Subsequence match; returns the matched character indices, or null. */
export function fuzzy(q: string, s: string): number[] | null {
  q = q.toLowerCase();
  s = s.toLowerCase();
  const hits: number[] = [];
  for (let i = 0, j = 0; i < s.length && j < q.length; i++) if (s[i] === q[j]) hits.push(i), j++;
  return hits.length === q.length ? hits : null;
}

function highlight(label: string, q: string): (string | HTMLElement)[] {
  const hits = q ? fuzzy(q, label) : null;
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

let mode: 'files' | 'commands' = 'files';
let items: Item[] = [];
let index = 0;

const input = () => $<HTMLInputElement>('#palette-input');

function source(q: string): Item[] {
  if (mode === 'commands') return commands.filter((c) => fuzzy(q, c.label));
  const list: Item[] = files
    .get()
    .filter((f) => fuzzy(q, f))
    .map((f) => ({ label: displayName(f), icon: icons.file, hint: f.includes('/') ? f : undefined, run: () => openNote(f) }));
  if (q && !files.get().some((f) => displayName(f).toLowerCase() === q.toLowerCase())) {
    list.push({ label: `Create “${q}”`, icon: icons.plus, create: true, run: () => createNote(q) });
  }
  return list;
}

function select(i: number) {
  const list = $('#palette-list');
  list.querySelector('.selected')?.classList.remove('selected');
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
    if (item.group && item.group !== group) {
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
  $('#palette').classList.remove('hidden');
  el.focus();
  render();
}

function close(refocus = true) {
  $('#palette').classList.add('hidden');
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
