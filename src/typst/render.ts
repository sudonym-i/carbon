/**
 * Thin wrapper around typst.ts (the Typst compiler compiled to WebAssembly).
 * Compiles small snippets (equations, tables, figures…) to SVG for inline
 * display, and whole documents to SVG / PDF.
 */
import { $typst, TypstSnippet } from '@myriaddreamin/typst.ts/contrib/snippet';
import compilerWasm from '@myriaddreamin/typst-ts-web-compiler/pkg/typst_ts_web_compiler_bg.wasm?url';
import rendererWasm from '@myriaddreamin/typst-ts-renderer/pkg/typst_ts_renderer_bg.wasm?url';

// $typst is a process-wide singleton; on hot reload it is already set up.
try {
  $typst.setCompilerInitOptions({ getModule: () => compilerWasm });
  $typst.setRendererInitOptions({ getModule: () => rendererWasm });
  $typst.use(TypstSnippet.fetchPackageRegistry());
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
  return msgs.length ? msgs.join('\n') : raw.slice(0, 300);
}

function themeRules(style: RenderStyle): string {
  return [
    `#set text(size: ${style.size}pt, fill: rgb("${style.color}"))`,
    // Default strokes are black; tie them to the theme's text color instead.
    `#set table(stroke: 0.5pt + rgb("${style.color}").transparentize(60%))`,
    `#set line(stroke: 0.5pt + rgb("${style.color}"))`,
  ].join('\n');
}

function header(style: RenderStyle, preamble: string, pageWidth: string): string {
  return [
    themeRules(style),
    preamble,
    `#set page(width: ${pageWidth}, height: auto, margin: 0pt, fill: none)`,
  ].join('\n');
}

function compileSvg(key: string, mainContent: string): Promise<RenderResult> {
  const hit = cache.get(key);
  if (hit) return hit;
  const p = enqueue(async (): Promise<RenderResult> => {
    try {
      const svg = await $typst.svg({ mainContent });
      return { svg };
    } catch (e) {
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

/** Render a block of Typst content (e.g. `#table(...)`), laid out at the editor width. */
export function renderBlock(src: string, style: RenderStyle, preamble: string): Promise<RenderResult> {
  const width = `${Math.max(100, Math.round(style.width))}pt`;
  const main = `${header(style, preamble, width)}\n${src}`;
  return compileSvg(`b|${style.color}|${style.size}|${width}|${main}`, main);
}

/** Render a whole document for the reading view. */
export function renderDocument(src: string, style: RenderStyle): Promise<RenderResult> {
  const main = [
    themeRules(style),
    `#set page(width: ${Math.round(style.width)}pt, height: auto, margin: (x: 0pt, y: 8pt), fill: none)`,
    src,
  ].join('\n');
  return enqueue(async () => {
    try {
      return { svg: await $typst.svg({ mainContent: main }) };
    } catch (e) {
      return { error: errorMessage(e) };
    }
  });
}

/** Compile the document as-is (the user's own page setup) to PDF. */
export function exportPdf(src: string): Promise<Uint8Array> {
  return enqueue(async () => {
    try {
      const pdf = await $typst.pdf({ mainContent: src });
      if (!pdf) throw new Error('Compilation produced no output');
      return pdf;
    } catch (e) {
      throw new Error(errorMessage(e));
    }
  });
}
