/**
 * Typst rendering for the app: small snippets (equations, tables, figures…) to
 * SVG for inline display, and whole documents to pages (preview) or PDF.
 *
 * The compiler (engine.ts) runs in a Web Worker, so compiling never blocks the
 * UI. This side keeps the render cache, reads vault files for the compiler and
 * decides what compiles next: one job at a time, editor snippets before
 * whole-document jobs, and a queued page preview replaced by a newer one.
 */
import type { CompileRequest, CompileResult } from './engine';
import type { EngineCall, EngineReply, EngineRequest } from './engine.worker';
import type { OpenDocument, PageSvgs, PagesRequest } from './pages';
import { Lru } from './lru';
import { openSaved, savedSvg, saveSvg } from './saved';

export { bundledFonts } from './fonts';

export interface RenderStyle {
  /** Text color as a CSS hex string, e.g. `#dadada`. */
  color: string;
  /** Font size in px; maps 1:1 to pt in the produced SVG. */
  size: number;
  /** Available width in px, for block content. */
  width: number;
}

export type RenderResult = { svg: string } | { error: string };

/**
 * Vault-wide `#set` rules from the settings dialog. They come before a note's
 * own rules, so the note can still override them. `preview` leaves out page
 * setup and text size / color so inline output keeps following the editor.
 */
let defaults = { preview: '', export: '' };
let defaultsVersion = 0;
export function setDefaults(d: { preview: string; export: string }) {
  if (d.preview !== defaults.preview) defaultsVersion++;
  defaults = d;
}
/** Changes whenever the defaults affecting in-editor rendering change. */
export const defaultsKey = () => defaultsVersion;

// ---------------------------------------------------------------- vault files

/**
 * The compiler has no disk access. Images a note refers to are read from the
 * vault through `assetLoader` and mapped into the compiler's virtual
 * filesystem under `/vault`, the project root, so `image("../a.png")` and
 * `image("/assets/a.png")` resolve like they do with the Typst CLI.
 */
const ASSET_RE = /"((?:[^"\\\n]|\\.)+\.(?:png|jpe?g|gif|svg|webp))"/gi;
let assetLoader: ((path: string) => Promise<Uint8Array>) | null = null;
/** Vault files that renders used; each engine has its own copies. */
const assets = new Set<string>();
/** Folder of the open note, relative to the vault root (`''` or `sub/`). */
let noteDir = '';
let assetsVersion = 0;

export function setAssetLoader(load: ((path: string) => Promise<Uint8Array>) | null) {
  assetLoader = load;
  resetAssets();
}
export function setNoteDir(dir: string) {
  noteDir = dir;
}
/** Folder of the open note; relative image paths in a render depend on it. */
export const currentNoteDir = () => noteDir;

function forget(path: string) {
  if (current?.files.delete(path)) current.unmap(path).catch(() => undefined);
}

/** Forget every loaded file (vault switched). */
function resetAssets() {
  for (const p of assets) forget(p);
  assets.clear();
  lastDocument = null;
  cache.clear();
  pending.clear();
  assetsVersion++;
}

/** A file changed on disk: reload it next time and re-render what used it. */
export function invalidateAsset(path: string): boolean {
  if (!assets.delete(path)) return false;
  forget(path);
  cache.clear();
  pending.clear();
  assetsVersion++;
  return true;
}

/** `a/../b.png` relative to `dir` → vault path, or null when it leaves the vault. */
function resolveAsset(ref: string, dir: string): string | null {
  const parts: string[] = [];
  for (const seg of (ref.startsWith('/') ? ref : dir + ref).split('/')) {
    if (seg === '' || seg === '.') continue;
    if (seg === '..') {
      if (!parts.length) return null;
      parts.pop();
    } else parts.push(seg);
  }
  return parts.length ? parts.join('/') : null;
}

/** Map every image file named in `src` into the compiler (each loaded once). */
async function loadAssets(engine: Engine, src: string, dir: string) {
  const load = assetLoader;
  if (!load) return;
  const jobs: Promise<void>[] = [];
  for (const m of src.matchAll(ASSET_RE)) {
    const path = resolveAsset(m[1].replace(/\\(.)/g, '$1'), dir);
    if (!path) continue;
    assets.add(path);
    let job = engine.files.get(path);
    if (!job) {
      job = load(path).then(
        (bytes) => engine.map(path, bytes),
        // Missing: Typst reports "file not found"; try again on the next render.
        () => void (engine.files.delete(path), assets.delete(path)),
      );
      engine.files.set(path, job);
    }
    jobs.push(job);
  }
  await Promise.all(jobs);
}

/** Changes whenever loaded vault files change, so widgets re-render. */
export const assetsKey = () => assetsVersion;

// ---------------------------------------------------------------- engine

interface Engine {
  /** Settles when the compiler has loaded (or failed to). */
  loaded: Promise<unknown>;
  compile(req: CompileRequest): Promise<CompileResult>;
  preview(req: PagesRequest): Promise<OpenDocument | { error: string }>;
  pages(doc: number, pages: number[]): Promise<PageSvgs | null>;
  thumb(req: PagesRequest): Promise<RenderResult>;
  map(path: string, bytes: Uint8Array): Promise<void>;
  unmap(path: string): Promise<void>;
  /** Vault files mapped into it (each loaded once). */
  files: Map<string, Promise<void>>;
  /** Bytes the compiler holds, as of its last answer. */
  memory: number;
  /** Replace the engine when it holds more than this. */
  limit: number;
  /** Stop it; jobs still running in it are run again elsewhere. */
  stop(): void;
}

/** The worker stopped (failed to load or crashed); the job is run again. */
class EngineLost extends Error {
  /** `crashedOn`: it stopped in this very job, which may well crash the next one too. */
  constructor(message = '', readonly crashedOn = false) {
    super(message);
  }
}

/** The engine in use; created by the first render. */
let current: Engine | null = null;
/** Set once a worker failed before ever answering: run in-process from then on. */
let noWorker = typeof Worker === 'undefined' || typeof window === 'undefined';

function inProcessEngine(): Engine {
  const engine = Promise.all([import('./engine'), import('./pages')]).then(([e, p]) => ({ ...e, ...p }));
  type All = Awaited<typeof engine>;
  // typst.ts keeps one shared compiler: one call at a time, in order.
  let chain: Promise<unknown> = engine;
  const serial = <T>(fn: (e: All) => T | Promise<T>): Promise<T> => {
    const run = chain.then(() => engine.then(fn));
    chain = run.catch(() => undefined);
    return run;
  };
  return {
    loaded: engine.then((e) => e.ready()).catch(() => undefined),
    compile: (req) => serial((e) => e.compile(req)),
    preview: (req) => serial((e) => e.openDocument(req)),
    pages: (doc, pages) => serial((e) => e.renderPages(doc, pages)),
    thumb: (req) => serial((e) => e.firstPage(req)),
    map: (path, bytes) => serial((e) => (e.documentOutdated(), e.mapFile(path, bytes))),
    unmap: (path) => serial((e) => (e.documentOutdated(), e.unmapFile(path))),
    files: new Map(),
    memory: 0,
    limit: Infinity,
    stop: () => undefined,
  };
}

function workerEngine(): Engine {
  const worker = new Worker(new URL('./engine.worker.ts', import.meta.url), { type: 'module' });
  const calls = new Map<number, { resolve: (v: any) => void; reject: (e: unknown) => void }>();
  let next = 0;
  let answered = false;
  const api: Engine = {
    // Load the compiler right away; if it cannot load in a worker (a webview
    // without module workers or wasm there), compile on this thread instead.
    loaded: call({ op: 'init' }).catch((e) => {
      if (!(e instanceof EngineLost)) lost(String(e));
    }),
    compile: (req) => call({ op: 'compile', req }),
    preview: (req) => call({ op: 'preview', req }),
    pages: (doc, pages) => call({ op: 'pages', doc, pages }),
    thumb: (req) => call({ op: 'thumb', req }),
    map: (path, bytes) => call({ op: 'map', path, bytes }),
    unmap: (path) => call({ op: 'unmap', path }),
    files: new Map(),
    memory: 0,
    limit: MEMORY_LIMIT,
    stop,
  };
  function call<T>(msg: EngineRequest): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const id = next++;
      calls.set(id, { resolve, reject });
      worker.postMessage({ ...msg, id } as EngineCall);
    });
  }
  worker.onmessage = (e: MessageEvent<EngineReply>) => {
    const c = calls.get(e.data.id);
    if (!c) return;
    calls.delete(e.data.id);
    api.memory = e.data.memory ?? 0;
    if (e.data.crashed) {
      c.reject(new EngineLost(e.data.error, true));
      lost(e.data.error ?? '');
    } else if (e.data.error !== undefined) c.reject(new Error(e.data.error));
    else (answered = true), c.resolve(e.data.result);
  };
  /** The worker cannot run the compiler: stop it, and run the job again elsewhere. */
  const lost = (why: string) => {
    console.warn('Typst worker stopped:', why);
    if (!answered && current === api) noWorker = true;
    stop();
  };
  function stop() {
    worker.terminate();
    api.memory = 0;
    if (current === api) current = null;
    for (const c of calls.values()) c.reject(new EngineLost());
    calls.clear();
  }
  worker.onerror = (e) => {
    e.preventDefault();
    lost(e.message);
  };
  return api;
}

function engine(): Engine {
  if (!current) {
    try {
      current = noWorker ? inProcessEngine() : workerEngine();
    } catch {
      noWorker = true;
      current = inProcessEngine();
    }
  }
  return current;
}

/** Start loading the compiler and what earlier launches rendered, so they are ready for the first render. */
export function warmUp() {
  void openSaved();
  engine();
}

/** Load the files `mainContent` uses, then run a job on it (again on a fresh engine if the worker stopped). */
async function onEngine<T>({ mainContent, dir }: { mainContent: string; dir?: string }, run: (e: Engine) => Promise<T>): Promise<T | { error: string }> {
  for (let crashes = 0; ; ) {
    const e = engine();
    try {
      if (dir !== undefined) await loadAssets(e, mainContent, dir);
      return await run(e);
    } catch (err) {
      // Crashed by this job: once may be for lack of memory, twice is the job itself.
      if (!(err instanceof EngineLost) || (err.crashedOn && ++crashes > 1)) return { error: err instanceof Error ? err.message : String(err) };
    }
  }
}

// ---------------------------------------------------------------- memory

/**
 * The compiler remembers everything it compiled and never lets go: megabytes
 * per edit of a long document, until it is slow and then out of memory. Only
 * a new worker starts over. So when one holds too much and nothing compiles,
 * another loads next to it, compiles the last document so the next preview is
 * as quick as before, and takes over.
 */
const MEMORY_LIMIT = 512e6;
/** A compiler cannot grow past 4 GB; a huge document may need a good part of that at once. */
const MEMORY_LIMIT_MAX = 2.5e9;
const IDLE_MS = 2000;

let lastDocument: PagesRequest | null = null;
let idleTimer: ReturnType<typeof setTimeout> | undefined;
interface Successor {
  engine: Engine;
  ready: boolean;
  /** Version of the vault files it loaded. */
  assetsVersion: number;
}
/** The next engine, while it gets ready and until the current one is idle. */
let successor: Successor | null = null;

const isIdle = () => !running && !queues.interactive.length && !queues.document.length;

/** Nothing compiles (any more): replace the engine if it is time to. */
function onIdle(): void {
  if (successor) return takeOver();
  clearTimeout(idleTimer);
  if (current && current.memory > current.limit) idleTimer = setTimeout(() => isIdle() && void prepareSuccessor(), IDLE_MS);
}

async function prepareSuccessor() {
  if (successor || !current || current.memory <= current.limit) return;
  const old = current;
  const next = workerEngine();
  const mine: Successor = { engine: next, ready: false, assetsVersion };
  successor = mine;
  const doc = lastDocument;
  try {
    await next.loaded;
    if (doc) {
      await loadAssets(next, doc.mainContent, doc.dir);
      await next.thumb(doc);
    }
  } catch {
    /* it stopped: below */
  }
  if (!next.memory) {
    // It does not load (no memory left?): keep what works.
    old.limit = Infinity;
    successor = null;
    return next.stop();
  }
  next.limit = Math.min(MEMORY_LIMIT_MAX, Math.max(MEMORY_LIMIT, 2 * next.memory));
  mine.ready = true;
  if (isIdle()) takeOver();
}

function takeOver(): void {
  if (!successor?.ready) return;
  const next = successor;
  const old = current;
  successor = null;
  // A file changed meanwhile, and it may have the old one: try again later.
  if (next.assetsVersion !== assetsVersion) {
    next.engine.stop();
    return onIdle();
  }
  current = next.engine;
  old?.stop();
}

const compileWith = (req: CompileRequest): Promise<CompileResult> => onEngine(req, (e) => e.compile(req));

// ---------------------------------------------------------------- scheduling

/**
 * The compiler does one thing at a time. Snippets the editor is waiting for
 * go first; whole documents (page preview, template thumbnails, PDF) after.
 * Snippets are sent as soon as they are asked for (the engine runs them in
 * order), so the worker never waits for this thread to collect a result
 * before starting the next one. A document is only sent when nothing else
 * is running, so snippets asked for meanwhile go first and a newer render
 * can still replace it.
 */
type Priority = 'interactive' | 'document';
interface Job {
  run: () => Promise<unknown>;
  resolve: (v: any) => void;
  reject: (e: unknown) => void;
  /** A queued job with the same key is replaced by this one. */
  key?: string;
}
const queues: Record<Priority, Job[]> = { interactive: [], document: [] };
let running = 0;

function schedule<T>(priority: Priority, run: () => Promise<T>, key?: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const q = queues[priority];
    const job: Job = { run, resolve, reject, key };
    const i = key === undefined ? -1 : q.findIndex((j) => j.key === key);
    if (i < 0) q.push(job);
    else {
      // Not started yet and out of date: render the newer source in its
      // place, and give whoever waits for the old one the newer result.
      const old = q[i];
      job.resolve = (v) => (resolve(v), old.resolve(v));
      job.reject = (e) => (reject(e), old.reject(e));
      q[i] = job;
    }
    pump();
  });
}

function pump() {
  for (;;) {
    const job = queues.interactive.shift() ?? (running ? undefined : queues.document.shift());
    if (!job) return;
    running++;
    job
      .run()
      .then(job.resolve, job.reject)
      .finally(() => {
        running--;
        pump();
        if (isIdle()) onIdle();
      });
  }
}

/** Snippets that compile now or wait to. */
const pending = new Map<string, Promise<RenderResult>>();
/** Rendered snippets, up to this many characters of SVG and source. */
const cache = new Lru<RenderResult>(32e6);

const asRender = (r: CompileResult): RenderResult => ('error' in r ? r : 'svg' in r ? r : { error: 'Unexpected PDF output' });

/**
 * Paragraph spacing matching the editor's 1.65 line height. Typst measures
 * `leading` from one line's baseline to the next line's cap height, so with a
 * ~0.7em cap height a 0.97em leading gives 1.65em baseline to baseline; the
 * paragraph gap mirrors the blank line between paragraphs in the editor.
 * Comes before vault defaults and the note's own rules, so both can override it.
 *
 * An inline equation broken into rows with `\` (as `$a \ b$`, without the
 * spaces that make it a block) reserves too little room above its first
 * row, which then rises out of its line and over a heading just above it,
 * the more so the larger the leading. Each row is set as an equation of its
 * own on its own line of the paragraph instead, spaced like the text. Rows
 * lined up with `&` must stay one equation, and still rise. (A `set par` on
 * inline equations, to tighten their rows, breaks the paragraph around them.)
 */
const SPACING_RULES = `#set par(leading: 0.97em, spacing: 1.9em)
#show math.equation.where(block: false): it => {
  let b = it.body
  if b.func() != [].func() or linebreak() not in b.children or b.children.any(c => c.func() == $&$.body.func()) { return it }
  b.children.split(linebreak()).filter(r => not r.all(c => c == [ ])).map(r => math.equation(block: false, r.join())).join(linebreak())
}`;

/** Containers whose `fill` paints a background behind their text. */
const FILLED = ['block', 'box', 'rect', 'square', 'circle', 'ellipse', 'highlight'];

function themeRules(style: RenderStyle): string {
  const theme = `rgb("${style.color}")`;
  return [
    `#set text(size: ${style.size}pt, fill: ${theme})`,
    // Default strokes are black; tie them to the theme's text color instead.
    `#set table(stroke: 0.5pt + ${theme}.transparentize(60%))`,
    `#set line(stroke: 0.5pt + ${theme})`,
    // On a light background (a callout, a highlight) the theme's text color can
    // be unreadable in dark mode. There, text that still has the theme color
    // goes back to black, as in the PDF; colors the note sets itself are kept.
    `#let carbon-on-fill(it) = context { let f = it.at("fill", default: none); if type(f) == color and luma(f).components().first() > 55% and text.fill == ${theme} { set text(fill: black); it } else { it } }`,
    ...FILLED.map((el) => `#show ${el}: carbon-on-fill`),
  ].join('\n');
}

function header(style: RenderStyle, preamble: string, pageWidth: string): string {
  return [
    themeRules(style),
    SPACING_RULES,
    defaults.preview,
    preamble,
    `#set page(width: ${pageWidth}, height: auto, margin: 0pt, fill: none)`,
  ].join('\n');
}

/**
 * The rules from typst.ts's per-SVG stylesheet that its output still needs
 * (cleanSvg in engine.ts strips that stylesheet from every snippet), once for
 * the whole app. `.typst-doc` is the root of all Typst output, so the rules do
 * not reach the app's own icons.
 */
const TYPST_CSS = `.typst-doc { fill: none; }
.typst-doc .typst-text { pointer-events: bounding-box; }
.typst-doc .pseudo-link { fill: transparent; cursor: pointer; pointer-events: all; }`;
if (typeof document !== 'undefined' && !document.getElementById('carbon-typst-css')) {
  const style = document.createElement('style');
  style.id = 'carbon-typst-css';
  style.textContent = TYPST_CSS;
  document.head.append(style);
}

function compileSvg(rules: string, src: string): Promise<RenderResult> {
  const dir = noteDir;
  const mainContent = `${rules}\n${src}`;
  const key = `${dir}|${mainContent}`;
  const hit = cache.get(key);
  if (hit) return Promise.resolve(hit);
  const same = pending.get(key);
  if (same) return same;
  const version = assetsVersion;
  const p = schedule('interactive', async (): Promise<RenderResult> => {
    // At launch, look at what is kept before compiling, but only for as long
    // as the compiler needs to load anyway.
    await Promise.race([openSaved(), engine().loaded]);
    const saved = savedSvg(rules, src);
    if (saved !== undefined) return { svg: saved };
    const r = asRender(await compileWith({ format: 'svg', mainContent, dir }));
    // Errors are not cached: the error may be a file that appears later.
    if ('svg' in r) {
      saveSvg(rules, src, r.svg);
      // Nor is what may show a file as it was before it changed.
      if (version === assetsVersion) cache.set(key, r, r.svg.length);
    }
    return r;
  });
  pending.set(key, p);
  const settled = () => void (pending.get(key) === p && pending.delete(key));
  p.then(settled, settled);
  return p;
}

const mathRules = (style: RenderStyle, preamble: string) => header(style, preamble, 'auto');
const blockRules = (style: RenderStyle, preamble: string) => header(style, preamble, `${Math.max(100, Math.round(style.width))}pt`);

/** Render a math snippet, given its source including the `$` delimiters. */
export const renderMath = (src: string, style: RenderStyle, preamble: string): Promise<RenderResult> => compileSvg(mathRules(style, preamble), src);

/** What `renderMath` / `renderBlock` would give, when an earlier launch rendered it. */
export function renderedBefore(kind: 'math' | 'block', src: string, style: RenderStyle, preamble: string): RenderResult | undefined {
  const svg = savedSvg((kind === 'math' ? mathRules : blockRules)(style, preamble), src);
  return svg === undefined ? undefined : { svg };
}

/** Compile arbitrary Typst once (no caching) to check that it is valid. */
export function checkTypst(mainContent: string): Promise<RenderResult> {
  return schedule('interactive', async () => asRender(await compileWith({ format: 'svg', mainContent })));
}

/**
 * Whether the compiler works, once it has loaded: with a real compile, as
 * renders may come from an earlier launch. After the snippets a note waits for.
 */
export const compilerWorks = (): Promise<boolean> => schedule('document', async () => 'svg' in (await compileWith({ format: 'svg', mainContent: '$x$' })));

/** Render a block of Typst content (e.g. `#table(...)`), laid out at the editor width. */
export const renderBlock = (src: string, style: RenderStyle, preamble: string): Promise<RenderResult> => compileSvg(blockRules(style, preamble), src);

/**
 * Keeps images without a size of their own to 40% of the page height. The
 * editor inserts bare `#image("…")` lines, and at its natural size a
 * screenshot or photo fills a whole page, leaving the rest of the previous
 * page empty. An image given a width or height, here or by a `set image` rule,
 * keeps it. The limit is the page's, not the space left on it (which is what
 * `layout` measures), so an image low on a page is not shrunk to fit. Pages of
 * unlimited height (none in exports) are left alone.
 */
export const IMAGE_RULES = `#show image: it => layout(size => {
  let sized = it.at("width", default: auto) != auto or it.at("height", default: auto) != auto
  if sized or type(page.height) != length { return it }
  let limit = page.height * 40%
  if measure(it, width: size.width).height <= limit { it } else { block(height: limit, breakable: false, it) }
})`;

/**
 * Even spacing around headings in exports. They come after the template, so
 * they see its spacing, and before the folder settings and the note's own
 * rules, which can still override them.
 *
 * - The editor's paragraph spacing (SPACING_RULES) is wider than the space
 *   Typst leaves above a heading, which would sit a heading nearer the
 *   paragraph before it than paragraphs are to each other. A heading gets at
 *   least 1.4 times the paragraph spacing above it; a template asking for
 *   more keeps it.
 * - The editor's tall line spacing would spread a heading that wraps; a
 *   heading's lines are kept at Typst's usual 0.65em.
 * - Where two blocks meet, Typst keeps the larger of the space below the
 *   first and above the second, and blocks (quotes, code, tables, figures)
 *   have at least the paragraph spacing above them, quotes more. So a heading
 *   sat close to a paragraph after it but a full paragraph gap away from a
 *   quote or code block, and a quote before a heading pushed it down. Each of
 *   these blocks is wrapped in one with the paragraph spacing, and at least
 *   1em so it stands apart where paragraphs are set close together, and none
 *   above it right after a heading, which leaves the heading's own spacing.
 *   Its own spacing falls away at the edges of the wrapper. Wrapping, not a
 *   set rule, so blocks inside it keep theirs. Not every kind of block: Typst
 *   makes many of its own, and a rule on all of them made long notes a
 *   quarter slower to compile.
 */
export const HEADING_RULES = `#let carbon-after-heading = state("carbon-after-heading", false)
#show heading: it => context {
  let floor = par.spacing * 1.4
  let low = type(block.above) == length and block.above.to-absolute() < floor.to-absolute()
  set block(above: floor) if low
  set par(leading: 0.65em) if par.leading.to-absolute() > 0.65em.to-absolute()
  it
  carbon-after-heading.update(true)
}
#let carbon-done(it) = { carbon-after-heading.update(false); it }
#let carbon-space(it) = context {
  let after = carbon-after-heading.get()
  // Code is set at 0.8em, and lengths in em here are in its size: scale back to the text around it.
  let scale = if it.func() == raw { 1 / 0.8 } else { 1 }
  let space = calc.max(par.spacing.to-absolute(), 1em.to-absolute()) * scale
  carbon-after-heading.update(false)
  block(above: if after { 0pt } else { space }, below: space, it)
}
#show par: carbon-done
#show list: carbon-done
#show enum: carbon-done
#show terms: carbon-done
#show math.equation.where(block: true): carbon-done
#show quote.where(block: true): carbon-space
#show raw.where(block: true): carbon-space
#show table: carbon-space
#show figure: carbon-space
#show grid: carbon-space`;

/**
 * The document exactly as it will be exported: template, then vault defaults,
 * then the note's own setup. Later rules win, so the folder settings and the
 * note can still override the template.
 */
function exportSource(src: string, templateCode: string): string {
  return [SPACING_RULES, IMAGE_RULES, templateCode, HEADING_RULES, defaults.export, src].filter(Boolean).join('\n');
}

/** Everything the exported document depends on, as a key: two equal ones look the same. */
export const documentKey = (src: string, templateCode: string): string => `${noteDir}|${assetsVersion}|${exportSource(src, templateCode)}`;

/**
 * Compile the exported document for the page preview, and render the pages
 * in `want`. `renderPages` gives the others. A preview still waiting in the
 * queue is replaced by this one, and resolves with its result.
 */
export function openPages(src: string, templateCode: string, want: number[]): Promise<OpenDocument | { error: string }> {
  const req = { mainContent: exportSource(src, templateCode), dir: noteDir, want };
  lastDocument = req;
  return schedule('document', () => onEngine(req, (e) => e.preview(req)), 'preview');
}

/** More pages of a document opened before; null when it is no longer open. */
export const renderPages = (doc: number, pages: number[]): Promise<PageSvgs | null> => engine().pages(doc, pages).catch(() => null);

/** The exported document's first page as one SVG (template thumbnails). */
export function renderFirstPage(src: string, templateCode: string): Promise<RenderResult> {
  const req = { mainContent: exportSource(src, templateCode), dir: noteDir, want: [0] };
  return schedule('document', () => onEngine(req, (e) => e.thumb(req)));
}

/** Compile the document to PDF with the given template preamble. */
export function exportPdf(src: string, templateCode = ''): Promise<Uint8Array> {
  const main = exportSource(src, templateCode);
  const dir = noteDir;
  return schedule('document', async () => {
    const r = await compileWith({ format: 'pdf', mainContent: main, dir });
    if ('error' in r) throw new Error(r.error);
    if (!('pdf' in r)) throw new Error('Compilation produced no output');
    return r.pdf;
  });
}
