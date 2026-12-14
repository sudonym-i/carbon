/**
 * Preview (⌘E), PDF export, render-style refresh.
 *
 * The preview shows exactly what the PDF export will produce: the chosen
 * template, the folder settings and real page breaks.
 */
import { save } from '@tauri-apps/plugin-dialog';
import { writeFile } from '@tauri-apps/plugin-fs';
import { catchUpStyle, readRenderStyle, refreshRender } from '../editor/livePreview';
import { icons } from '../icons';
import { assetsKey, currentNoteDir, defaultsKey, exportPdf, renderPages, type RenderResult } from '../typst/render';
import { Template, templateById, templatePreamble, templates } from '../typst/templates';
import { baseName, FolderVault, parentDir } from '../vault';
import { $, h, icon } from './dom';
import { setFocusEditor, setRefreshAssets } from './notes';
import { current, displayName, reading, saveStatus, signal, store, vault, vaultKey, view } from './state';
import { toast } from './ui';

// ---------------------------------------------------------------- templates

/** Template of the open note: its own choice, else the folder's last pick. */
const noteTemplate = signal<Template>(templates[0]);

function loadTemplate(path: string | null) {
  const id = (path && store.get(vaultKey(`template:${path}`))) || store.get(vaultKey('template')) || 'plain';
  noteTemplate.set(templateById(id));
}

function setTemplate(t: Template) {
  const path = current.get();
  if (path) store.set(vaultKey(`template:${path}`), t.id);
  store.set(vaultKey('template'), t.id);
  noteTemplate.set(t);
}

const preambleFor = (t: Template) => templatePreamble(t, displayName(current.get() ?? 'Untitled'));

// ---------------------------------------------------------------- page layout

interface Paged {
  /** Shared `<style>` / `<defs>` the pages refer to (glyphs, clip paths). */
  defs: SVGSVGElement;
  pages: { el: SVGSVGElement; width: number; height: number }[];
}

/**
 * typst.ts output is not well-formed XML (its inline script has a bare `&&`),
 * so parse it as HTML like `innerHTML` does. Scripts in a template never run.
 */
function parseSvg(svgText: string): SVGSVGElement {
  const tpl = document.createElement('template');
  tpl.innerHTML = svgText;
  return tpl.content.querySelector('svg')!;
}

/**
 * typst.ts returns one SVG with every page stacked edge to edge and no page
 * background. Split it into one SVG per page so each can be drawn as a sheet
 * of paper; the glyph definitions stay in one hidden SVG (ids are global to
 * the document, so `<use href="#g…">` in the pages still resolves).
 */
function splitPages(svgText: string): Paged {
  const root = parseSvg(svgText);
  const ns = 'http://www.w3.org/2000/svg';
  const pages: Paged['pages'] = [];
  for (const g of [...root.children].filter((c) => c.classList.contains('typst-page'))) {
    const width = Number(g.getAttribute('data-page-width')) || 595;
    const height = Number(g.getAttribute('data-page-height')) || 842;
    g.removeAttribute('transform');
    const el = document.createElementNS(ns, 'svg');
    el.setAttribute('viewBox', `0 0 ${width} ${height}`);
    el.setAttribute('class', 'typst-doc');
    el.append(g);
    pages.push({ el, width, height });
  }
  root.querySelectorAll('script').forEach((s) => s.remove());
  for (const a of ['viewBox', 'width', 'height', 'style', 'data-width', 'data-height']) root.removeAttribute(a);
  root.setAttribute('class', 'typst-doc paper-defs');
  root.setAttribute('aria-hidden', 'true');
  return { defs: root, pages };
}

/** Page 1 alone, as a self-contained SVG (for template thumbnails). */
function firstPage(svgText: string): SVGSVGElement | null {
  const root = parseSvg(svgText);
  const pages = [...root.children].filter((c) => c.classList.contains('typst-page'));
  if (!pages.length) return null;
  pages.slice(1).forEach((p) => p.remove());
  root.querySelectorAll('script').forEach((s) => s.remove());
  const w = pages[0].getAttribute('data-page-width') ?? '595';
  const ht = pages[0].getAttribute('data-page-height') ?? '842';
  root.setAttribute('viewBox', `0 0 ${w} ${ht}`);
  for (const a of ['width', 'height', 'style']) root.removeAttribute(a);
  return root;
}

const errorCallout = (msg: string) =>
  h('div', { class: 'callout callout-error' }, h('div', { class: 'callout-title' }, 'This note does not compile'), h('pre', {}, msg));

// ---------------------------------------------------------------- toolbar

let body: HTMLElement;
let pageCount: HTMLElement;
let templateBtn: HTMLButtonElement;
let picker: HTMLElement | null = null;

function buildToolbar(host: HTMLElement) {
  templateBtn = h(
    'button',
    { class: 'btn btn-sm btn-ghost reading-template', title: 'Choose a template', 'aria-haspopup': 'dialog', onclick: () => togglePicker() },
    h('span', { class: 'reading-template-label' }),
    icon(icons.chevron, 'ic reading-template-chev'),
  );
  pageCount = h('span', { class: 'reading-count' });
  const bar = h(
    'div',
    { class: 'reading-bar' },
    templateBtn,
    pageCount,
    h('button', { class: 'btn btn-sm btn-ghost', title: 'Export PDF', html: `${icons.download}<span>Export</span>`, onclick: () => doExport() }),
  );
  body = h('div', { class: 'reading-body' });
  host.replaceChildren(bar, body);

  const paint = () => {
    templateBtn.querySelector('.reading-template-label')!.textContent = noteTemplate.get().name;
  };
  noteTemplate.subscribe(paint);
  paint();
}

/** Open the preview (stays open if it already is). */
export function showPages() {
  if (!current.get()) return;
  reading.set(true);
}

/** Page preview with the template picker open. */
export function openTemplatePicker() {
  if (!current.get()) return;
  showPages();
  if (!picker) togglePicker();
}

// ---------------------------------------------------------------- rendering

let renderSeq = 0;

/**
 * Everything a compiled document depends on besides the template: the note,
 * its folder (relative images), the loaded vault files and its text. Vault
 * settings changes go through `refreshStyle`, which drops the caches.
 */
const docKey = (src: string) => [current.get(), currentNoteDir(), defaultsKey(), assetsKey(), src].join('\u0000');

/**
 * The last compiled preview. Only the SVG text is kept (one string, not the
 * hundreds of thousands of nodes it parses into), so reopening an unchanged
 * preview skips the compile.
 */
let cached: { key: string; res: RenderResult } | null = null;
/** Key of what `body` shows right now ('' when empty). */
let shownKey = '';
/** Attaches page SVGs as their sheets near the viewport. */
let pageObserver: IntersectionObserver | null = null;
/** Settles when the preview in flight (if any) is on screen; thumbnails wait for it. */
let previewDone: Promise<void> = Promise.resolve();

/** Empty the preview and let go of its DOM (hidden, or showing another note). */
function clearReading() {
  renderSeq++; // a compile in flight no longer gets shown
  pageObserver?.disconnect();
  pageObserver = null;
  shownKey = '';
  body.classList.remove('busy');
  body.replaceChildren();
  pageCount.textContent = '';
}

function renderReading(): Promise<void> {
  const done = renderReadingNow();
  previewDone = done.catch(() => undefined);
  return done;
}

async function renderReadingNow() {
  const seq = ++renderSeq;
  const src = view().state.doc.toString();
  const preamble = preambleFor(noteTemplate.get());
  const key = `${preamble}\u0000${docKey(src)}`;
  let res: RenderResult | null = key === shownKey ? null : cached?.key === key ? cached.res : null;
  if (key !== shownKey && !res) {
    body.classList.add('busy');
    res = await renderPages(src, preamble);
    if (seq !== renderSeq) return; // a newer render superseded this one
    cached = { key, res };
  }
  body.classList.remove('busy');
  if (!res) return; // already on screen
  showResult(res);
  shownKey = key;
}

function showResult(res: RenderResult) {
  pageObserver?.disconnect();
  pageObserver = null;
  if ('error' in res) {
    pageCount.textContent = '';
    body.replaceChildren(h('div', { class: 'reading-page' }, errorCallout(res.error)));
    return;
  }
  const { defs, pages } = splitPages(res.svg);
  pageCount.textContent = `${pages.length} ${pages.length === 1 ? 'page' : 'pages'}`;
  // Sheets start empty, sized like their page; each page's SVG goes in when
  // it comes near the viewport, so a long document opens as fast as a short one.
  const pending = new Map<Element, SVGSVGElement>();
  const observer = (pageObserver = new IntersectionObserver(
    (entries) => {
      for (const e of entries) {
        if (!e.isIntersecting) continue;
        const el = pending.get(e.target);
        observer.unobserve(e.target);
        pending.delete(e.target);
        if (el) e.target.prepend(el);
      }
    },
    { root: body, rootMargin: '150% 0px' },
  ));
  const sheets = pages.map(({ el, width, height }, i) => {
    // 1pt = 4/3 CSS px: pages show at their real size, scaled down to fit,
    // then by the ⌘+/⌘- zoom shared with the editor.
    const sheet = h(
      'div',
      { class: 'paper', style: `width: calc(min(100%, ${Math.round((width * 4) / 3)}px) * var(--doc-zoom, 1)); aspect-ratio: ${width} / ${height}`, 'aria-label': `Page ${i + 1}` },
      h('span', { class: 'paper-num' }, String(i + 1)),
    );
    pending.set(sheet, el);
    return sheet;
  });
  body.replaceChildren(defs as unknown as Node, h('div', { class: 'paper-stack' }, ...sheets));
  sheets.forEach((s) => observer.observe(s));
}

// ---------------------------------------------------------------- picker

/**
 * First-page thumbnails per template, for the current note text: page 1's
 * SVG markup, or null when the note does not compile with that template.
 */
const thumbs = new Map<string, Promise<string | null>>();
let thumbsFor = '';
/** Thumbnails compile one at a time, so editor equations can go in between. */
let thumbQueue: Promise<unknown> = Promise.resolve();

const firstPageMarkup = (res: RenderResult) => ('svg' in res ? (firstPage(res.svg)?.outerHTML ?? null) : null);

function thumbnail(t: Template): Promise<string | null> {
  const src = view().state.doc.toString();
  const base = docKey(src);
  if (base !== thumbsFor) {
    thumbs.clear();
    thumbsFor = base;
  }
  let p = thumbs.get(t.id);
  if (p) return p;
  const preamble = preambleFor(t);
  // The open preview already compiled this exact document.
  if (cached?.key === `${preamble}\u0000${base}`) p = Promise.resolve(firstPageMarkup(cached.res));
  else {
    // Behind the page preview, so the preview the user is waiting for comes first.
    p = thumbQueue.then(() => previewDone).then(() => renderPages(src, preamble)).then(firstPageMarkup, () => null);
    thumbQueue = p;
  }
  thumbs.set(t.id, p);
  return p;
}

/** Cards whose thumbnail is rendered once they scroll into view (one observer per grid). */
const thumbObservers = new WeakMap<HTMLElement, IntersectionObserver>();

function lazyThumbs(grid: HTMLElement) {
  const load = new Map<Element, () => void>();
  const observer = new IntersectionObserver(
    (entries) => {
      for (const e of entries) {
        if (!e.isIntersecting) continue;
        observer.unobserve(e.target);
        load.get(e.target)?.();
        load.delete(e.target);
      }
    },
    { rootMargin: '100px' },
  );
  thumbObservers.set(grid, observer);
  grid.querySelectorAll<HTMLElement>('.tpl-card').forEach((card) => {
    const thumb = card.querySelector<HTMLElement>('.tpl-thumb')!;
    const t = templateById(card.dataset.id!);
    load.set(card, () =>
      thumbnail(t).then((markup) => {
        thumb.classList.remove('loading');
        const svg = markup ? parseSvg(markup) : null;
        if (svg) thumb.append(svg as unknown as Node);
        else thumb.append(h('span', { class: 'tpl-thumb-error' }, 'Does not compile'));
      }),
    );
    observer.observe(card);
  });
}

const stopThumbs = (grid: Element | null | undefined) => grid && thumbObservers.get(grid as HTMLElement)?.disconnect();

function closePicker() {
  stopThumbs(picker?.querySelector('.tpl-grid'));
  picker?.remove();
  picker = null;
  templateBtn.setAttribute('aria-expanded', 'false');
}

/** A template option; its first-page thumbnail of the open note is filled in by `lazyThumbs`. */
function templateCard(t: Template, selected: boolean, props: Record<string, unknown>): HTMLButtonElement {
  const thumb = h('div', { class: 'tpl-thumb loading' });
  return h(
    'button',
    { class: 'tpl-card', type: 'button', role: 'option', 'aria-selected': String(selected), 'data-id': t.id, ...props },
    thumb,
    h('span', { class: 'tpl-name' }, t.name),
    h('span', { class: 'tpl-desc' }, t.desc),
  );
}

function togglePicker() {
  if (picker) return closePicker();
  const chosen = noteTemplate.get();
  const cards = templates.map((t) =>
    templateCard(t, t.id === chosen.id, {
      onclick: () => {
        closePicker();
        setTemplate(t);
      },
    }),
  );
  picker = h(
    'div',
    { class: 'tpl-picker', role: 'dialog', 'aria-label': 'Templates' },
    h('div', { class: 'tpl-picker-head' }, 'Template', h('span', {}, 'Applies to the page preview and PDF export. Folder settings and the note’s own rules still win.')),
    h('div', { class: 'tpl-grid', role: 'listbox' }, ...cards),
  );
  $('#reading').append(picker);
  lazyThumbs(picker.querySelector<HTMLElement>('.tpl-grid')!);
  templateBtn.setAttribute('aria-expanded', 'true');
  (picker.querySelector('[aria-selected="true"]') as HTMLElement | null)?.focus();
}

// ---------------------------------------------------------------- public

/** Re-render all Typst output (after a theme or size change). */
export function refreshStyle() {
  view().dispatch({ effects: refreshRender.of(readRenderStyle(view())) });
  // Vault settings may have changed the exported document: compile afresh.
  thumbs.clear();
  cached = null;
  shownKey = '';
  if (reading.get()) renderReading();
}

export function toggleReading() {
  if (!current.get()) return;
  reading.set(!reading.get());
}

/**
 * Export dialog: pick the template (with live thumbnails of this note), then
 * export, or open the page preview to look first. The choice is remembered as
 * the note's template.
 */
export function openExportDialog() {
  if (!current.get() || document.querySelector('.export-dialog')) return;
  closePicker();
  let chosen = noteTemplate.get();
  const grid = h('div', { class: 'tpl-grid', role: 'listbox', 'aria-label': 'Template' });
  const select = (t: Template) => {
    chosen = t;
    grid.querySelectorAll<HTMLElement>('.tpl-card').forEach((c) => c.setAttribute('aria-selected', String(c.dataset.id === t.id)));
    desc.textContent = t.desc;
  };
  const desc = h('span', { class: 'export-chosen-desc' }, chosen.desc);
  grid.append(
    ...templates.map((t) =>
      templateCard(t, t.id === chosen.id, {
        onclick: () => select(t),
        ondblclick: () => dlg.close('export'),
      }),
    ),
  );
  const btn = (label: string, value: string, cls = 'btn') => h('button', { class: cls, type: 'submit', value }, label);
  const dlg = h(
    'dialog',
    { class: 'dialog export-dialog', 'aria-labelledby': 'export-title' },
    h(
      'form',
      { method: 'dialog' },
      h('h2', { class: 'dialog-title', id: 'export-title' }, 'Export PDF'),
      h('p', { class: 'dialog-body' }, `Choose a template for “${displayName(current.get()!)}”. Folder settings and the note’s own rules still apply on top.`),
      grid,
      h(
        'div',
        { class: 'dialog-actions' },
        desc,
        btn('Preview pages', 'preview', 'btn btn-ghost'),
        btn('Cancel', 'cancel'),
        btn('Export PDF', 'export', 'btn btn-primary'),
      ),
    ),
  );
  // Arrow keys move between templates.
  grid.addEventListener('keydown', (e) => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    if (!step) return;
    e.preventDefault();
    const i = (templates.findIndex((t) => t.id === chosen.id) + step + templates.length) % templates.length;
    select(templates[i]);
    grid.querySelector<HTMLElement>(`[data-id="${templates[i].id}"]`)?.focus();
  });
  dlg.addEventListener('mousedown', (e) => {
    if (e.target === dlg) dlg.close('cancel');
  });
  dlg.addEventListener('close', () => {
    const action = dlg.returnValue;
    stopThumbs(grid);
    dlg.remove();
    if (action === 'export' || action === 'preview') setTemplate(chosen);
    if (action === 'export') doExport();
    else if (action === 'preview') showPages();
    else if (!reading.get()) view().focus();
  });
  document.body.append(dlg);
  dlg.showModal();
  lazyThumbs(grid);
  grid.querySelector<HTMLElement>('[aria-selected="true"]')?.focus();
}

async function doExport() {
  const path = current.get();
  const v = vault.get();
  if (!path || !v) return;
  const name = `${displayName(path)}.pdf`;
  // Default next to the note.
  const dir = v instanceof FolderVault ? parentDir(v.abs(path)) : v.root;
  const target = await save({ title: 'Export PDF', defaultPath: `${dir}/${name}`, filters: [{ name: 'PDF', extensions: ['pdf'] }] });
  if (!target) return;
  saveStatus.set('Exporting PDF…');
  try {
    const pdf = await exportPdf(view().state.doc.toString(), preambleFor(noteTemplate.get()));
    await writeFile(target, pdf);
    saveStatus.set('');
    toast(baseName(target), { kind: 'success', title: 'PDF exported' });
  } catch (e) {
    saveStatus.set('');
    toast(String((e as Error)?.message ?? e), { kind: 'error', title: 'Could not export PDF' });
  }
}

export function initReading() {
  const host = $('#reading');
  buildToolbar(host);
  setRefreshAssets(refreshStyle);
  setFocusEditor(() => {
    if (!reading.get()) view().focus();
  });
  reading.subscribe((on) => {
    $('#editor').classList.toggle('hidden', on);
    host.classList.toggle('hidden', !on);
    if (on) renderReading();
    else {
      // Hidden pages would stay in the document while the user edits.
      clearReading();
      closePicker();
      catchUpStyle(view());
      view().focus();
    }
  });
  const rerender = () => reading.get() && renderReading();
  noteTemplate.subscribe(rerender);

  // Close the picker on outside click / Escape.
  document.addEventListener('mousedown', (e) => {
    if (picker && !picker.contains(e.target as Node) && !templateBtn.contains(e.target as Node)) closePicker();
  });
  document.addEventListener('keydown', (e) => {
    if (picker && e.key === 'Escape') {
      e.stopPropagation();
      closePicker();
      templateBtn.focus();
    }
  });

  // The compiled preview is kept: coming back to an unchanged note shows it at once.
  current.subscribe((path) => {
    closePicker();
    clearReading();
    loadTemplate(path);
    if (!path) reading.set(false);
    else if (reading.get()) renderReading();
  });
  vault.subscribe(() => loadTemplate(current.get()));
}
