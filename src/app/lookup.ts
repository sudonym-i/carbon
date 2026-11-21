/**
 * Typst lookup drawer (⌘K): an offline reference of the whole language —
 * syntax, functions, types and methods, recipes, packages — with rendered
 * examples, plus a symbol picker.
 */
import { openUrl } from '@tauri-apps/plugin-opener';
import { readRenderStyle } from '../editor/livePreview';
import { icons } from '../icons';
import { cachedPackages } from '../typst/packages';
import { categories, docUrl, entryByName, RefEntry, reference, searchReference, searchSymbols, Sym, symbolGroups, symbols } from '../typst/reference';
import { renderBlock, RenderStyle } from '../typst/render';
import { $, h, icon } from './dom';
import { signal, view } from './state';
import { toast } from './ui';

export const lookupOpen = signal(false);

const mobile = window.matchMedia('(max-width: 720px)');

type Tab = 'reference' | 'symbols';
let tab: Tab = 'reference';

// ---------------------------------------------------------------- helpers

/** Preview style: the editor's color and size, laid out at the drawer's width. */
function previewStyle(): RenderStyle {
  const style = readRenderStyle(view());
  const w = $('#lookup').clientWidth - 64;
  return { ...style, size: Math.min(style.size, 16), width: Math.max(220, w) };
}

/** Insert code at the cursor; block-level code goes on its own lines. */
export function insertSnippet(code: string) {
  const v = view();
  const { from, to } = v.state.selection.main;
  const line = v.state.doc.lineAt(from);
  const block = code.includes('\n') || /^(#(set|show|let|import|table|figure|grid|columns|align|block|outline|page|pagebreak|bibliography)\b|\$ |[=+\-/] )/.test(code);
  let insert = code;
  if (block) {
    const before = v.state.sliceDoc(line.from, from).trim() ? '\n\n' : '';
    const after = v.state.sliceDoc(to, v.state.doc.lineAt(to).to).trim() ? '\n\n' : '\n';
    insert = before + code + after;
  }
  v.dispatch({ changes: { from, to, insert }, selection: { anchor: from + insert.length }, scrollIntoView: true });
  if (mobile.matches) closeLookup();
  v.focus();
}

/** Is the cursor between `$` delimiters? (Counts unescaped dollars before it.) */
function cursorInMath(): boolean {
  const v = view();
  const before = v.state.sliceDoc(0, v.state.selection.main.from);
  let n = 0;
  for (let i = 0; i < before.length; i++) {
    if (before[i] === '\\') i++;
    else if (before[i] === '$') n++;
  }
  return n % 2 === 1;
}

/** Insert a symbol: its name inside math, `#sym.name` in markup. */
function insertSymbol(s: Sym) {
  const v = view();
  const { from, to } = v.state.selection.main;
  let insert: string;
  if (cursorInMath()) {
    // Keep the name from merging with neighbouring letters.
    const prev = v.state.sliceDoc(Math.max(0, from - 1), from);
    const next = v.state.sliceDoc(to, to + 1);
    insert = (/[\p{L}\p{N}]/u.test(prev) ? ' ' : '') + s.name + (/[\p{L}\p{N}]/u.test(next) ? ' ' : '');
  } else {
    insert = `#sym.${s.name}`;
    if (/^[\p{L}\p{N}.]/u.test(v.state.sliceDoc(to, to + 1))) insert += ';';
  }
  v.dispatch({ changes: { from, to, insert }, selection: { anchor: from + insert.length }, scrollIntoView: true });
  if (mobile.matches) closeLookup();
  v.focus();
}

async function copy(textToCopy: string, what = 'Copied to the clipboard') {
  try {
    await navigator.clipboard.writeText(textToCopy);
    toast(what, { kind: 'success', duration: 1800 });
  } catch {
    toast('The browser blocked clipboard access.', { kind: 'error', title: 'Could not copy' });
  }
}

async function openExternal(url: string) {
  if ('__TAURI_INTERNALS__' in window) await openUrl(url).catch(() => toast('Could not open the link.', { kind: 'error' }));
  else window.open(url, '_blank', 'noopener');
}

/** Light inline formatting: `code` spans, **strong**; everything else is text. */
function inline(text: string): (string | HTMLElement)[] {
  const out: (string | HTMLElement)[] = [];
  const re = /``\s?(.+?)\s?``|`([^`]+)`|\*\*([^*]+)\*\*/g;
  let last = 0;
  for (let m: RegExpExecArray | null; (m = re.exec(text)); ) {
    if (m.index > last) out.push(text.slice(last, m.index));
    out.push(m[3] !== undefined ? h('strong', {}, m[3]) : h('code', {}, m[1] ?? m[2]));
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

function preview(code: string): HTMLElement {
  const el = h('div', { class: 'lk-preview tm-loading', 'aria-label': 'Rendered example' });
  renderBlock(code, previewStyle(), '').then((res) => {
    el.classList.remove('tm-loading');
    if ('svg' in res) el.innerHTML = res.svg;
    else el.replaceChildren(h('div', { class: 'lk-error' }, res.error));
  });
  return el;
}

/** Packages present in the offline cache, by name (`cetz`), refreshed on open. */
let offline = new Set<string>();
function refreshOffline() {
  cachedPackages()
    .then((keys) => {
      offline = new Set(keys.map((k) => k.replace(/-\d+\.\d+\.\d+$/, '')));
    })
    .catch(() => undefined);
}

// ---------------------------------------------------------------- reference

let query = '';
let category: string | null = null;
let openEntry: RefEntry | null = null;
let results: RefEntry[] = reference;
let cursor = 0;

const kindLabel: Record<RefEntry['kind'], string> = { markup: 'syntax', math: 'math', code: 'syntax', function: 'function', type: 'type', recipe: 'how-to', package: 'package' };

function section(title: string, ...children: (HTMLElement | null)[]) {
  return h('div', { class: 'lk-section' }, h('div', { class: 'lk-section-title' }, title), ...children);
}

function itemList(items: string[], cls: string) {
  return h(
    'ul',
    { class: `lk-params ${cls}` },
    ...items.map((p) => {
      // `name: type — note` (params) or `name(args) — note` (methods); split
      // at the first `: ` or ` — ` outside brackets.
      let depth = 0;
      let at = -1;
      for (let i = 0; i < p.length && at < 0; i++) {
        const c = p[i];
        if ('([{'.includes(c)) depth++;
        else if (')]}'.includes(c)) depth--;
        else if (!depth && (p.startsWith(': ', i) || p.startsWith(' — ', i))) at = i;
      }
      if (at < 0) return h('li', {}, h('code', {}, p));
      const colon = p[at] === ':';
      return h('li', {}, h('code', {}, p.slice(0, at)), colon ? ': ' : ' — ', ...inline(p.slice(at + (colon ? 2 : 3))));
    }),
  );
}

function jumpTo(name: string) {
  const e = entryByName(name);
  if (!e) return;
  query = '';
  category = e.category;
  openEntry = e;
  const input = $<HTMLInputElement>('#lk-search');
  if (input) input.value = '';
  renderChips();
  renderResults();
}

function entryDetail(e: RefEntry): HTMLElement {
  const url = docUrl(e);
  const pkgName = e.kind === 'package' && e.name.startsWith('@preview/') ? e.name.slice(9) : null;
  return h(
    'div',
    { class: 'lk-detail' },
    e.sig ? h('code', { class: 'lk-sig' }, e.sig) : null,
    pkgName && offline.has(pkgName) ? h('div', { class: 'lk-badge' }, icon(icons.check), 'Downloaded — works offline') : null,
    h('p', { class: 'lk-desc' }, ...inline(e.desc)),
    e.params?.length ? section('Parameters', itemList(e.params, 'lk-param-list')) : null,
    e.methods?.length ? section(e.kind === 'type' ? 'Methods & fields' : 'Functions', itemList(e.methods, 'lk-method-list')) : null,
    e.notes?.length ? h('ul', { class: 'lk-notes' }, ...e.notes.map((n) => h('li', {}, ...inline(n)))) : null,
    e.preview === false ? h('div', { class: 'lk-nopreview' }, 'Sets up whole pages — try it in a note and open the page preview.') : preview(e.example),
    h('pre', { class: 'lk-code' + (e.preview === false ? ' standalone' : '') }, e.example),
    h(
      'div',
      { class: 'lk-actions' },
      h('button', { type: 'button', class: 'btn btn-sm btn-primary', onclick: () => insertSnippet(e.example) }, icon(icons.insert), 'Insert'),
      h('button', { type: 'button', class: 'btn btn-sm', onclick: () => copy(e.example) }, icon(icons.copy), 'Copy'),
      url ? h('button', { type: 'button', class: 'btn btn-sm btn-ghost', title: url, onclick: () => openExternal(url) }, icon(icons.external), e.kind === 'package' ? 'Universe' : 'Docs') : null,
    ),
    e.see?.length
      ? h(
          'div',
          { class: 'lk-see' },
          h('span', { class: 'lk-see-label' }, 'See also'),
          ...e.see.filter((n) => entryByName(n)).map((n) => h('button', { type: 'button', class: 'lk-chip lk-see-chip', onclick: () => jumpTo(n) }, n)),
        )
      : null,
  );
}

function symbolStrip(list: Sym[]): HTMLElement {
  return h(
    'div',
    { class: 'lk-symstrip' },
    h('div', { class: 'lk-group' }, 'Symbols'),
    h('div', { class: 'lk-symgrid compact' }, ...list.map(symbolTile)),
  );
}

function renderResults() {
  const list = $('#lk-results');
  if (!list) return;
  const searched = query.trim() ? searchReference(query) : reference;
  results = category ? searched.filter((e) => e.category === category) : searched;
  cursor = Math.min(cursor, Math.max(0, results.length - 1));
  const rows: HTMLElement[] = [];
  const syms = query.trim() && !category ? searchSymbols(query, 12) : [];
  if (syms.length) rows.push(symbolStrip(syms));
  if (!results.length) {
    rows.push(
      h(
        'div',
        { class: 'lk-empty' },
        h('p', {}, `Nothing in ${category ?? 'the reference'} matches “${query}”.`),
        category ? h('button', { type: 'button', class: 'btn btn-sm', onclick: () => setCategory(null) }, 'Search everything') : null,
      ),
    );
    list.replaceChildren(...rows);
    return;
  }
  if (category && !query.trim()) {
    const blurb = categories.find((c) => c.id === category)?.blurb;
    if (blurb) rows.push(h('p', { class: 'lk-blurb' }, blurb));
  }
  let group = '';
  results.forEach((e, i) => {
    if (!query.trim() && !category && e.category !== group) {
      group = e.category;
      rows.push(h('div', { class: 'lk-group', role: 'presentation' }, group));
    }
    const isOpen = openEntry === e;
    const row = h(
      'button',
      {
        type: 'button',
        class: 'lk-item' + (i === cursor ? ' selected' : '') + (isOpen ? ' open' : ''),
        id: `lk-item-${i}`,
        'aria-expanded': String(isOpen),
        onclick: () => {
          cursor = i;
          openEntry = isOpen ? null : e;
          renderResults();
        },
      },
      h('span', { class: 'lk-name' + (e.kind === 'recipe' ? ' prose' : '') }, e.name),
      h('span', { class: 'lk-cat' }, query.trim() ? (category ? kindLabel[e.kind] : e.category) : kindLabel[e.kind]),
      icon(icons.chevron, 'ic lk-chev'),
    );
    rows.push(h('div', { class: 'lk-entry' }, row, isOpen ? entryDetail(e) : null));
  });
  list.replaceChildren(...rows);
  const sel = list.querySelector(`#lk-item-${cursor}`);
  if (openEntry && sel) sel.scrollIntoView({ block: 'start' });
  else sel?.scrollIntoView({ block: 'nearest' });
}

function setCategory(c: string | null) {
  category = c;
  cursor = 0;
  openEntry = null;
  renderChips();
  renderResults();
  $('#lk-results')?.scrollTo({ top: 0 });
}

function renderChips() {
  const bar = $('#lk-chips');
  if (!bar) return;
  const counts = new Map<string, number>();
  for (const e of reference) counts.set(e.category, (counts.get(e.category) ?? 0) + 1);
  const chip = (id: string | null, label: string) =>
    h('button', { type: 'button', class: 'lk-chip' + (category === id ? ' active' : ''), 'aria-pressed': String(category === id), title: id ? categories.find((c) => c.id === id)?.blurb : undefined, onclick: () => setCategory(category === id ? null : id) }, label);
  bar.replaceChildren(chip(null, `All ${reference.length}`), ...categories.filter((c) => counts.has(c.id)).map((c) => chip(c.id, c.id)));
  bar.querySelector('.active')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}

function searchBox(id: string, placeholder: string, label: string, onInput: (v: string) => void, onKey?: (e: KeyboardEvent) => void, value = '') {
  const input = h('input', { id, type: 'search', class: 'lk-search-input', placeholder, spellcheck: 'false', autocomplete: 'off', 'aria-label': label }) as HTMLInputElement;
  input.value = value;
  input.addEventListener('input', () => onInput(input.value));
  if (onKey) input.addEventListener('keydown', onKey);
  return h('label', { class: 'lk-search' }, icon(icons.search), input);
}

function referencePane(): HTMLElement {
  const search = searchBox(
    'lk-search',
    'Search functions, syntax, how-tos, packages…',
    'Search the Typst reference',
    (v) => {
      query = v;
      cursor = 0;
      openEntry = null;
      renderResults();
    },
    (e) => {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        const n = results.length;
        if (!n) return;
        cursor = (cursor + (e.key === 'ArrowDown' ? 1 : n - 1)) % n;
        if (openEntry) openEntry = results[cursor];
        renderResults();
      } else if (e.key === 'Enter') {
        e.preventDefault();
        const entry = results[cursor];
        if (!entry) return;
        if (e.metaKey || e.ctrlKey) insertSnippet(entry.example);
        else {
          openEntry = openEntry === entry ? null : entry;
          renderResults();
        }
      }
    },
    query,
  );
  return h(
    'div',
    { class: 'lk-pane', id: 'lk-pane-reference' },
    search,
    h('div', { class: 'lk-chips', id: 'lk-chips', role: 'toolbar', 'aria-label': 'Categories' }),
    h('div', { class: 'lk-results', id: 'lk-results' }),
    h('div', { class: 'lk-foot', 'aria-hidden': 'true' }, h('span', {}, h('kbd', {}, '↑'), h('kbd', {}, '↓'), ' move'), h('span', {}, h('kbd', {}, '↵'), ' expand'), h('span', {}, h('kbd', {}, '⌘'), h('kbd', {}, '↵'), ' insert example')),
  );
}

// ---------------------------------------------------------------- symbols

let symQuery = '';
let symGroup: string | null = null;

function symbolTile(s: Sym): HTMLElement {
  const title = [s.name, s.latex && `LaTeX ${s.latex}`, s.short && `shorthand ${s.short}`].filter(Boolean).join(' · ');
  return h(
    'button',
    {
      type: 'button',
      class: 'lk-sym',
      title,
      'aria-label': `Insert ${s.name}`,
      onclick: () => insertSymbol(s),
      onmouseenter: () => showSymbolInfo(s),
      onfocus: () => showSymbolInfo(s),
    },
    h('span', { class: 'lk-sym-char' }, s.char),
    h('span', { class: 'lk-sym-name' }, s.name),
  );
}

function showSymbolInfo(s: Sym) {
  const bar = $('#lk-syminfo');
  if (!bar) return;
  bar.replaceChildren(
    h('span', { class: 'lk-syminfo-char' }, s.char),
    h(
      'div',
      { class: 'lk-syminfo-text' },
      h('div', {}, h('code', {}, s.name), s.short ? h('span', {}, ' or ', h('code', {}, s.short)) : null),
      h('div', { class: 'lk-syminfo-sub' }, `#sym.${s.name}`, s.latex ? ` · LaTeX ${s.latex}` : ''),
    ),
    h('button', { type: 'button', class: 'btn btn-sm btn-ghost', title: 'Copy the name', onclick: () => copy(s.name, `Copied “${s.name}”`) }, icon(icons.copy), 'Name'),
    h('button', { type: 'button', class: 'btn btn-sm btn-ghost', title: 'Copy the character', onclick: () => copy(s.char, `Copied “${s.char}”`) }, icon(icons.copy), s.char),
  );
}

function renderSymbols() {
  const grid = $('#lk-symbols');
  if (!grid) return;
  let list = symQuery.trim() ? searchSymbols(symQuery) : symbols;
  if (symGroup) list = list.filter((s) => s.group === symGroup);
  if (!list.length) {
    grid.replaceChildren(h('div', { class: 'lk-empty' }, h('p', {}, `No symbol matches “${symQuery}”.`)));
    return;
  }
  const out: HTMLElement[] = [];
  if (symQuery.trim()) out.push(h('div', { class: 'lk-symgrid' }, ...list.map(symbolTile)));
  else
    for (const g of symbolGroups) {
      const items = list.filter((s) => s.group === g);
      if (!items.length) continue;
      out.push(h('div', { class: 'lk-group' }, g), h('div', { class: 'lk-symgrid' }, ...items.map(symbolTile)));
    }
  grid.replaceChildren(...out);
}

function symbolsPane(): HTMLElement {
  const chips = h(
    'div',
    { class: 'lk-chips', role: 'toolbar', 'aria-label': 'Symbol groups' },
    ...[null, ...symbolGroups].map((g) =>
      h(
        'button',
        {
          type: 'button',
          class: 'lk-chip' + (symGroup === g ? ' active' : ''),
          'data-group': g ?? '',
          onclick: () => {
            symGroup = symGroup === g ? null : g;
            for (const b of chips.querySelectorAll<HTMLElement>('.lk-chip')) b.classList.toggle('active', b.dataset.group === (symGroup ?? ''));
            renderSymbols();
          },
        },
        g ?? 'All',
      ),
    ),
  );
  return h(
    'div',
    { class: 'lk-pane', id: 'lk-pane-symbols' },
    searchBox('lk-symsearch', 'Name, glyph, LaTeX (\\leq) or shorthand (=>)…', 'Search symbols', (v) => {
      symQuery = v;
      renderSymbols();
    }, undefined, symQuery),
    chips,
    h('div', { class: 'lk-results', id: 'lk-symbols' }),
    h('div', { class: 'lk-syminfo', id: 'lk-syminfo' }, h('span', { class: 'lk-syminfo-hint' }, 'Click to insert — the name inside $…$, #sym.name in text.')),
  );
}

// ---------------------------------------------------------------- drawer

const selectedText = () => {
  const r = view().state.selection.main;
  return r.empty ? '' : view().state.sliceDoc(r.from, r.to).trim();
};

function showTab(t: Tab, focus = true) {
  tab = t;
  const root = $('#lookup');
  for (const b of root.querySelectorAll<HTMLElement>('.lk-tab')) {
    const on = b.dataset.tab === t;
    b.classList.toggle('active', on);
    b.setAttribute('aria-selected', String(on));
  }
  const body = root.querySelector('.lk-body')!;
  if (t === 'reference') {
    body.replaceChildren(referencePane());
    renderChips();
    renderResults();
    if (focus) root.querySelector<HTMLInputElement>('#lk-search')?.focus();
  } else {
    body.replaceChildren(symbolsPane());
    renderSymbols();
    if (focus) root.querySelector<HTMLInputElement>('#lk-symsearch')?.focus();
  }
}

/** Seed the search with the selection, the `#function` or the `@preview/package` under the cursor. */
function contextQuery(): string | null {
  const s = selectedText();
  if (s && s.length < 40 && !s.includes('\n')) return s;
  const { state } = view();
  const pos = state.selection.main.head;
  const line = state.doc.lineAt(pos);
  const col = pos - line.from;
  const at = (re: RegExp) => [...line.text.matchAll(re)].find((x) => x.index! <= col && col <= x.index! + x[0].length);
  const pkg = at(/@preview\/([a-z0-9-]+)/g);
  if (pkg) return entryByName(`@preview/${pkg[1]}`) ? `@preview/${pkg[1]}` : 'Using packages';
  const m = at(/#([\p{L}_][\p{L}\p{N}_.-]*)/gu);
  if (!m) return null;
  const name = `#${m[1].split('.')[0]}`;
  return reference.some((e) => e.name.toLowerCase().includes(name.toLowerCase())) ? name : null;
}

export function openLookup() {
  const ctx = contextQuery();
  if (ctx) {
    query = ctx;
    category = null;
    openEntry = entryByName(ctx) ?? searchReference(ctx, 1)[0] ?? null;
    cursor = 0;
    tab = 'reference';
  }
  refreshOffline();
  lookupOpen.set(true);
  showTab(tab);
}

export function closeLookup() {
  lookupOpen.set(false);
  view().focus();
}

export function toggleLookup() {
  if (lookupOpen.get()) closeLookup();
  else openLookup();
}

export function initLookup() {
  const tabBtn = (t: Tab, label: string) => h('button', { type: 'button', role: 'tab', class: 'lk-tab', 'data-tab': t, onclick: () => showTab(t) }, label);
  const root = h(
    'aside',
    { class: 'lookup', id: 'lookup', 'aria-label': 'Typst lookup', hidden: true },
    h(
      'div',
      { class: 'lk-head' },
      h('h2', { class: 'lk-title' }, icon(icons.lookup), 'Typst'),
      h('div', { class: 'lk-tabs', role: 'tablist' }, tabBtn('reference', 'Reference'), tabBtn('symbols', 'Symbols')),
      h('div', { class: 'spacer' }),
      h('button', { type: 'button', class: 'icon-btn', title: 'Close (Esc)', 'aria-label': 'Close lookup', html: icons.x, onclick: closeLookup }),
    ),
    h('div', { class: 'lk-body' }),
  );
  root.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      closeLookup();
    }
  });
  document.body.append(root);
  lookupOpen.subscribe((on) => {
    root.hidden = !on;
    $('#app').classList.toggle('lookup-open', on);
    document.querySelector('[data-action="lookup"]')?.setAttribute('aria-pressed', String(on));
  });
}
