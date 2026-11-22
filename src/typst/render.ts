/**
 * Thin wrapper around typst.ts (the Typst compiler compiled to WebAssembly).
 * Compiles small snippets (equations, tables, figures…) to SVG for inline
 * display, and whole documents to SVG (page preview) / PDF.
 */
import { $typst, TypstSnippet } from '@myriaddreamin/typst.ts/contrib/snippet';
import compilerWasm from '@myriaddreamin/typst-ts-web-compiler/pkg/typst_ts_web_compiler_bg.wasm?url';
import rendererWasm from '@myriaddreamin/typst-ts-renderer/pkg/typst_ts_renderer_bg.wasm?url';
import { packageHint, packageProviders, prefetchPackages } from './packages';

/**
 * The compiler's fonts (Libertinus Serif, New Computer Modern + Math, DejaVu
 * Sans Mono) ship with the app, so nothing is downloaded at first launch.
 * Licenses: ./fonts/NOTICE.
 */
export const bundledFonts: string[] = Object.values(import.meta.glob<string>('./fonts/*.{otf,ttf}', { query: '?url', import: 'default', eager: true }));

// $typst is a process-wide singleton; on hot reload it is already set up.
try {
  $typst.setCompilerInitOptions({ getModule: () => compilerWasm });
  $typst.setRendererInitOptions({ getModule: () => rendererWasm });
  $typst.use(TypstSnippet.disableDefaultFontAssets(), TypstSnippet.preloadFonts(bundledFonts), ...packageProviders());
} catch {
  /* already initialized */
}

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
const ROOT = '/vault';
const ASSET_RE = /"((?:[^"\\\n]|\\.)+\.(?:png|jpe?g|gif|svg|webp))"/gi;
let assetLoader: ((path: string) => Promise<Uint8Array>) | null = null;
const assets = new Map<string, Promise<void>>();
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

/** Forget every loaded file (vault switched). */
function resetAssets() {
  for (const p of assets.keys()) $typst.unmapShadow(`${ROOT}/${p}`).catch(() => undefined);
  assets.clear();
  cache.clear();
  assetsVersion++;
}

/** A file changed on disk: reload it next time and re-render what used it. */
export function invalidateAsset(path: string): boolean {
  if (!assets.delete(path)) return false;
  $typst.unmapShadow(`${ROOT}/${path}`).catch(() => undefined);
  cache.clear();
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
async function loadAssets(src: string, dir: string) {
  const load = assetLoader;
  if (!load) return;
  const jobs: Promise<void>[] = [];
  for (const m of src.matchAll(ASSET_RE)) {
    const path = resolveAsset(m[1].replace(/\\(.)/g, '$1'), dir);
    if (!path) continue;
    let job = assets.get(path);
    if (!job) {
      job = load(path).then(
        (bytes) => $typst.mapShadow(`${ROOT}/${path}`, bytes),
        // Missing: Typst reports "file not found"; try again on the next render.
        () => void assets.delete(path),
      );
      assets.set(path, job);
    }
    jobs.push(job);
  }
  await Promise.all(jobs);
}

let mainSeq = 0;
/** Compile `mainContent` as if it were a file in the note's folder. */
async function compileWith<T>(mainContent: string, dir: string, run: (opts: { mainFilePath: string; root: string }) => Promise<T>): Promise<T> {
  await Promise.all([loadAssets(mainContent, dir), prefetchPackages(mainContent)]);
  const mainFilePath = `${ROOT}/${dir}.carbon-main-${mainSeq++}.typ`;
  await $typst.addSource(mainFilePath, mainContent);
  try {
    return await run({ mainFilePath, root: ROOT });
  } finally {
    await $typst.unmapShadow(mainFilePath).catch(() => undefined);
  }
}

/** Changes whenever loaded vault files change, so widgets re-render. */
export const assetsKey = () => assetsVersion;

// typst.ts keeps one shared compiler; run compilations strictly one at a time.
let queue: Promise<unknown> = Promise.resolve();
function enqueue<T>(job: () => Promise<T>): Promise<T> {
  const run = queue.then(job, job);
  queue = run.catch(() => undefined);
  return run;
}

const cache = new Map<string, Promise<RenderResult>>();
const MAX_CACHE = 500;

function errorMessage(e: unknown): string {
  const raw = e instanceof Error ? e.message : String(e);
  // Diagnostics come back as a debug-printed Rust struct; pull out the messages.
  const msgs = [...raw.matchAll(/message: "((?:[^"\\]|\\.)*)"/g)].map((m) => m[1].replace(/\\"/g, '"'));
  const text = msgs.length ? msgs.join('\n') : raw.slice(0, 300);
  const hint = packageHint(text);
  return hint ? `${text}\n${hint}` : text;
}

/**
 * Paragraph spacing matching the editor's 1.65 line height. Typst measures
 * `leading` from one line's baseline to the next line's cap height, so with a
 * ~0.7em cap height a 0.97em leading gives 1.65em baseline to baseline; the
 * paragraph gap mirrors the blank line between paragraphs in the editor.
 * Comes before vault defaults and the note's own rules, so both can override it.
 */
const SPACING_RULES = '#set par(leading: 0.97em, spacing: 1.9em)';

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
 * Make typst.ts SVG safe to put in the app's DOM:
 *  - Drop the text-selection layer (`<foreignObject><div class="tsel">`).
 *    Its stylesheet gives those divs `position: fixed; width/height: 100%`,
 *    and WebKit lays fixed content inside foreignObject out against the
 *    window, so invisible boxes float over the app: they swallow clicks on
 *    the toolbar and break scrolling (worst with large slide text).
 *  - Scope its global `svg { fill: none }` rule to Typst output, so it does
 *    not leak into the app's own icons.
 */
function cleanSvg(svg: string): string {
  return svg.replace(/<foreignObject\b[^>]*>[\s\S]*?<\/foreignObject>/g, '').replace(/(^|\n)svg \{/g, '$1.typst-doc {');
}

/** Compile to SVG, cleaned for the DOM. */
const toSvg = (mainContent: string, dir: string) => compileWith(mainContent, dir, (o) => $typst.svg(o)).then(cleanSvg);

function compileSvg(key: string, mainContent: string): Promise<RenderResult> {
  const dir = noteDir;
  key = `${dir}|${key}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const p = enqueue(async (): Promise<RenderResult> => {
    try {
      const svg = await toSvg(mainContent, dir);
      return { svg };
    } catch (e) {
      // Not cached: the error may be a file that appears later.
      if (cache.get(key) === p) cache.delete(key);
      return { error: errorMessage(e) };
    }
  });
  if (cache.size > MAX_CACHE) cache.delete(cache.keys().next().value!);
  cache.set(key, p);
  return p;
}

/** Render a math snippet, given its source including the `$` delimiters. */
export function renderMath(src: string, style: RenderStyle, preamble: string): Promise<RenderResult> {
  const main = `${header(style, preamble, 'auto')}\n${src}`;
  return compileSvg(`m|${style.color}|${style.size}|${main}`, main);
}

/** Compile arbitrary Typst once (no caching) to check that it is valid. */
export function checkTypst(mainContent: string): Promise<RenderResult> {
  return enqueue(async () => {
    try {
      await prefetchPackages(mainContent);
      return { svg: await $typst.svg({ mainContent }) };
    } catch (e) {
      return { error: errorMessage(e) };
    }
  });
}

/** Render a block of Typst content (e.g. `#table(...)`), laid out at the editor width. */
export function renderBlock(src: string, style: RenderStyle, preamble: string): Promise<RenderResult> {
  const width = `${Math.max(100, Math.round(style.width))}pt`;
  const main = `${header(style, preamble, width)}\n${src}`;
  return compileSvg(`b|${style.color}|${style.size}|${width}|${main}`, main);
}

/**
 * The document exactly as it will be exported: template, then vault defaults,
 * then the note's own setup. Later rules win, so the folder settings and the
 * note can still override the template.
 */
function exportSource(src: string, templateCode: string): string {
  return [SPACING_RULES, templateCode, defaults.export, src].filter(Boolean).join('\n');
}

/** Render the exported document's pages as SVG, for the page preview. */
export function renderPages(src: string, templateCode: string): Promise<RenderResult> {
  const main = exportSource(src, templateCode);
  const dir = noteDir;
  return enqueue(async () => {
    try {
      return { svg: await toSvg(main, dir) };
    } catch (e) {
      return { error: errorMessage(e) };
    }
  });
}

/** Compile the document to PDF with the given template preamble. */
export function exportPdf(src: string, templateCode = ''): Promise<Uint8Array> {
  const main = exportSource(src, templateCode);
  const dir = noteDir;
  return enqueue(async () => {
    try {
      const pdf = await compileWith(main, dir, (o) => $typst.pdf(o));
      if (!pdf) throw new Error('Compilation produced no output');
      return pdf;
    } catch (e) {
      throw new Error(errorMessage(e));
    }
  });
}
