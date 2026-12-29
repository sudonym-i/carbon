/**
 * Preview (⌘E), PDF export, render-style refresh.
 *
 * The preview shows exactly what the PDF export will produce: the chosen
 * template, the folder settings and real page breaks.
 */
import { save } from '@tauri-apps/plugin-dialog';
import { revealItemInDir } from '@tauri-apps/plugin-opener';
import { writeFile } from '@tauri-apps/plugin-fs';
import { catchUpStyle, readRenderStyle, refreshRender } from '../editor/livePreview';
import { icons } from '../icons';
import type { OpenDocument, PageSvgs } from '../typst/pages';
import { documentKey, exportPdf, openPages, renderFirstPage, renderPages, type RenderResult } from '../typst/render';
import { Template, templateById, templatePreamble, templates } from '../typst/templates';
import { baseName, FolderVault, parentDir } from '../vault';
import { HAS_FILE_MANAGER } from '../platform';
import { $, animate, fileManager, h, icon, leave } from './dom';
import { setFocusEditor, setRefreshAssets } from './notes';
import { current, displayName, reading, saveStatus, signal, store, vault, vaultKey, view } from './state';
import { dismissDialog, toast } from './ui';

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

/** Parsed as HTML like `innerHTML` does, outside the document. */
function parseSvg(svgText: string): SVGSVGElement {
  const tpl = document.createElement('template');
  tpl.innerHTML = svgText;
  return tpl.content.querySelector('svg')!;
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
  // Focusable, so that the keyboard can scroll it.
  body = h('div', { class: 'reading-body', tabindex: '0', role: 'region', 'aria-label': 'Pages' });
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
/** Key of what `body` shows right now ('' when empty). */
let shownKey = '';
/** Settles when the preview in flight (if any) is on screen; thumbnails wait for it. */
let previewDone: Promise<void> = Promise.resolve();

/** A page in the preview: a sheet of paper, which gets its SVG when it comes near the viewport. */
interface Sheet {
  el: HTMLElement;
  /** `width x height` in pt. */
  size: string;
  svg: SVGSVGElement | null;
  /** Document version `svg` is of. */
  doc: number;
}
let sheets: Sheet[] = [];
let stack: HTMLElement | null = null;
/** The document version the sheets are for. */
let shownDoc = -1;
/** Sheets near the viewport, and what keeps track of them. */
const near = new Set<Element>();
let pageObserver: IntersectionObserver | null = null;

/**
 * Glyphs and clip paths that pages refer to, in one hidden SVG (ids are global
 * to the document). The compiler sends each of them once, so they are kept
 * while the preview is closed, and taken even from a render nobody waits for.
 */
let defs: SVGSVGElement | null = null;

function addDefs(markup: string, fresh = false) {
  if (fresh || !defs) {
    const old = defs;
    defs = parseSvg('<svg class="typst-doc paper-defs" aria-hidden="true"><defs></defs></svg>');
    if (old?.isConnected) old.replaceWith(defs);
  }
  if (markup) defs.firstElementChild!.append(...parseSvg(`<svg>${markup}</svg>`).childNodes);
}

/** Empty the preview and let go of its DOM (hidden, or showing another note). */
function clearReading() {
  renderSeq++; // a compile in flight no longer gets shown
  clearSheets();
  shownKey = '';
  body.classList.remove('busy');
  body.replaceChildren();
  pageCount.textContent = '';
}

function clearSheets() {
  pageObserver?.disconnect();
  pageObserver = null;
  near.clear();
  sheets = [];
  stack = null;
  shownDoc = -1;
}

function renderReading(): Promise<void> {
  const done = renderReadingNow();
  previewDone = done.catch(() => undefined);
  return done;
}

/** Pages to render together with the document: the ones in view, or the first when nothing is. */
function wanted(): number[] {
  const inView = sheets.flatMap((s, i) => (near.has(s.el) ? [i] : []));
  return inView.length ? inView : [0, 1, 2];
}

/** Compile the note and show its pages; what is on screen stays until they are ready. */
async function renderReadingNow() {
  const seq = ++renderSeq;
  const src = view().state.doc.toString();
  const preamble = preambleFor(noteTemplate.get());
  const key = documentKey(src, preamble);
  if (key !== shownKey) {
    body.classList.add('busy');
    // Nothing on the desk yet: say why, if it takes a moment.
    const slow = sheets.length ? undefined : setTimeout(() => seq === renderSeq && (pageCount.textContent = 'Rendering…'), 150);
    const res = await openPages(src, preamble, wanted()).finally(() => clearTimeout(slow));
    if (!('error' in res)) takeDefs(res);
    if (seq !== renderSeq) return; // a newer render superseded this one
    if ('error' in res) showError(res.error);
    else showPagesOf(res);
    shownKey = key;
  }
  body.classList.remove('busy');
}

/** Add a result's definitions; once, as a replaced render resolves with the same result as the newer one. */
function takeDefs(res: PageSvgs & { fresh?: boolean }) {
  if (res.fresh || res.defs) addDefs(res.defs, res.fresh);
  res.defs = '';
  res.fresh = false;
}

function showError(message: string) {
  clearSheets();
  pageCount.textContent = '';
  body.replaceChildren(h('div', { class: 'reading-page' }, errorCallout(message)));
}

function showPagesOf(doc: OpenDocument) {
  if (!stack) {
    stack = h('div', { class: 'paper-stack' });
    pageObserver = new IntersectionObserver(
      (entries) => {
        for (const e of entries) e.isIntersecting ? near.add(e.target) : near.delete(e.target);
        void fillSheets();
      },
      { root: body, rootMargin: '150% 0px' },
    );
    if (!defs) addDefs('');
    body.replaceChildren(defs as unknown as Node, stack);
  }
  shownDoc = doc.id;
  const n = doc.sizes.length;
  pageCount.textContent = `${n} ${n === 1 ? 'page' : 'pages'}`;
  for (const s of sheets.splice(n)) {
    pageObserver!.unobserve(s.el);
    near.delete(s.el);
    s.el.remove();
  }
  doc.sizes.forEach(({ width, height }, i) => {
    const sheet = (sheets[i] ??= newSheet(i));
    const size = `${width}x${height}`;
    if (sheet.size !== size) {
      sheet.size = size;
      // 1pt = 4/3 CSS px: pages show at their real size, scaled down to fit,
      // then by the ⌘+/⌘- zoom shared with the editor.
      sheet.el.style.cssText = `width: calc(min(100%, ${Math.round((width * 4) / 3)}px) * var(--doc-zoom, 1)); aspect-ratio: ${width} / ${height}`;
    }
    if (doc.svgs[i]) place(sheet, doc.svgs[i], doc.id);
    // Out of view: rendered again when it comes back, rather than shown out of date.
    else if (sheet.doc !== doc.id) (sheet.svg?.remove(), (sheet.svg = null));
  });
  void fillSheets();
}

function newSheet(i: number): Sheet {
  const el = h('div', { class: 'paper', 'aria-label': `Page ${i + 1}` }, h('span', { class: 'paper-num' }, String(i + 1)));
  stack!.append(el);
  pageObserver!.observe(el);
  return { el, size: '', svg: null, doc: -1 };
}

function place(sheet: Sheet, markup: string, doc: number) {
  const svg = parseSvg(markup);
  if (sheet.svg) sheet.svg.replaceWith(svg);
  else sheet.el.prepend(svg);
  sheet.svg = svg;
  sheet.doc = doc;
}

/** Pages asked for and not here yet. */
const asked = new Set<Sheet>();

/** Render the pages near the viewport that are missing. */
async function fillSheets() {
  const doc = shownDoc;
  const missing = sheets.flatMap((s, i) => (near.has(s.el) && s.doc !== doc && !asked.has(s) ? [i] : []));
  if (!missing.length) return;
  const waiting = missing.map((i) => sheets[i]);
  waiting.forEach((s) => asked.add(s));
  const res = await renderPages(doc, missing);
  waiting.forEach((s) => asked.delete(s));
  if (res) takeDefs(res);
  if (doc !== shownDoc) return void (stack && fillSheets()); // asked for pages of the version before
  if (res) return missing.forEach((i) => res.svgs[i] && place(sheets[i], res.svgs[i], doc));
  // The compiler no longer has this document (its worker was restarted): open it again.
  if (!body.classList.contains('busy')) {
    shownKey = '';
    void renderReading();
  }
}

// ---------------------------------------------------------------- picker

/**
 * First-page thumbnails per template, for the current note text: page 1's
 * SVG markup, or null when the note does not compile with that template.
 */
const thumbs = new Map<string, Promise<string | null>>();
/** The ones that are ready, to show without a frame of placeholder. */
const readyThumbs = new Map<string, string | null>();
let thumbsFor = '';
/** Thumbnails compile one at a time, so editor equations can go in between. */
let thumbQueue: Promise<unknown> = Promise.resolve();

const svgOf = (res: RenderResult) => ('svg' in res ? res.svg : null);

/** Forget the thumbnails when they are of another text. */
function checkThumbs(src: string) {
  const base = `${current.get()}|${documentKey(src, '')}`;
  if (base === thumbsFor) return;
  thumbs.clear();
  readyThumbs.clear();
  thumbsFor = base;
}

function thumbnail(t: Template): Promise<string | null> {
  const src = view().state.doc.toString();
  checkThumbs(src);
  let p = thumbs.get(t.id);
  if (p) return p;
  const preamble = preambleFor(t);
  // Behind the page preview, so the preview the user is waiting for comes first.
  p = thumbQueue.then(() => previewDone).then(() => renderFirstPage(src, preamble)).then(svgOf, () => null);
  thumbQueue = p;
  thumbs.set(t.id, p);
  void p.then((markup) => thumbs.get(t.id) === p && readyThumbs.set(t.id, markup));
  return p;
}

/** Cards whose thumbnail is rendered once they scroll into view (one observer per grid). */
const thumbObservers = new WeakMap<HTMLElement, IntersectionObserver>();

function showThumb(thumb: HTMLElement, markup: string | null) {
  thumb.classList.remove('loading');
  thumb.append(markup ? (parseSvg(markup) as unknown as Node) : h('span', { class: 'tpl-thumb-error' }, 'Does not compile'));
}

function lazyThumbs(grid: HTMLElement) {
  checkThumbs(view().state.doc.toString());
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
    const ready = readyThumbs.get(t.id);
    if (ready !== undefined) return showThumb(thumb, ready);
    load.set(card, () => thumbnail(t).then((markup) => showThumb(thumb, markup)));
    observer.observe(card);
  });
}

const stopThumbs = (grid: Element | null | undefined) => grid && thumbObservers.get(grid as HTMLElement)?.disconnect();

function closePicker() {
  stopThumbs(picker?.querySelector('.tpl-grid'));
  const el = picker;
  if (el) leave(el, () => el.remove());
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

/** Arrow keys move between templates. */
function moveWithArrows(grid: HTMLElement, moved?: (id: string) => void) {
  grid.addEventListener('keydown', (e) => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    if (!step) return;
    e.preventDefault();
    const cards = [...grid.querySelectorAll<HTMLElement>('.tpl-card')];
    const next = cards[(cards.indexOf(document.activeElement as HTMLElement) + step + cards.length) % cards.length];
    next.focus();
    moved?.(next.dataset.id!);
  });
}

function togglePicker() {
  if (picker) return closePicker();
  const chosen = noteTemplate.get();
  const cards = templates.map((t) =>
    templateCard(t, t.id === chosen.id, {
      onclick: () => {
        closePicker();
        setTemplate(t);
        templateBtn.focus();
      },
    }),
  );
  picker = h(
    'div',
    { class: 'tpl-picker', role: 'dialog', 'aria-label': 'Templates' },
    h('div', { class: 'tpl-picker-head' }, 'Template', h('span', {}, 'Applies to the page preview and PDF export. Folder settings and the note’s own rules still win.')),
    h('div', { class: 'tpl-grid', role: 'listbox', 'aria-label': 'Template' }, ...cards),
  );
  $('#reading').append(picker);
  const grid = picker.querySelector<HTMLElement>('.tpl-grid')!;
  lazyThumbs(grid);
  moveWithArrows(grid);
  templateBtn.setAttribute('aria-expanded', 'true');
  (picker.querySelector('[aria-selected="true"]') as HTMLElement | null)?.focus();
}

// ---------------------------------------------------------------- public

/** Re-render all Typst output (after a theme or size change). */
export function refreshStyle() {
  view().dispatch({ effects: refreshRender.of(readRenderStyle(view())) });
  // Vault settings may have changed the exported document.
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
  if (!current.get() || document.querySelector('.export-dialog[open]')) return;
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
  moveWithArrows(grid, (id) => select(templateById(id)));
  // Tab does not reach the buttons on every Mac.
  grid.addEventListener('keydown', (e) => {
    const card = (e.target as HTMLElement).closest<HTMLElement>('.tpl-card');
    if (e.key !== 'Enter' || !card) return;
    e.preventDefault();
    select(templateById(card.dataset.id!));
    dlg.close('export');
  });
  dlg.addEventListener('mousedown', (e) => {
    if (e.target === dlg) dlg.close('cancel');
  });
  dlg.addEventListener('close', () => {
    const action = dlg.returnValue;
    stopThumbs(grid);
    dismissDialog(dlg);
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
    toast(baseName(target), {
      kind: 'success',
      title: 'PDF exported',
      action: HAS_FILE_MANAGER ? {
        label: `Show in ${fileManager}`,
        run: () => void revealItemInDir(target).catch((e) => toast(String((e as Error)?.message ?? e), { kind: 'error', title: 'Could not reveal' })),
      } : undefined,
    });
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
    animate(on ? host : $('#editor'), [{ opacity: 0 }, { opacity: 1 }], 140);
    if (on) {
      renderReading();
      body.focus();
    } else {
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

  current.subscribe((path) => {
    closePicker();
    clearReading();
    loadTemplate(path);
    if (!path) reading.set(false);
    else if (reading.get()) renderReading();
  });
  vault.subscribe(() => loadTemplate(current.get()));
}
