/**
 * The Typst compiler itself (typst.ts, the compiler compiled to WebAssembly).
 * Runs in a Web Worker (engine.worker.ts) so compiling never blocks the UI;
 * render.ts talks to it and falls back to running it in-process (Node tests,
 * or a webview that cannot start the worker).
 *
 * Everything here works on plain data that can cross `postMessage`: sources
 * and file bytes in, SVG text / PDF bytes / error messages out.
 */
import { $typst, TypstSnippet } from '@myriaddreamin/typst.ts/contrib/snippet';
import compilerWasm from '@myriaddreamin/typst-ts-web-compiler/pkg/typst_ts_web_compiler_bg.wasm?url';
import rendererWasm from '@myriaddreamin/typst-ts-renderer/pkg/typst_ts_renderer_bg.wasm?url';
import { fontUrls } from './fonts';
import fontInfo from './fonts/info.json';
import { packageHint, prefetchPackages } from './packages';
import { packageProviders } from './packageProviders';
import { requestSync } from './requestSync';

// ---------------------------------------------------------------- fonts

/**
 * Fonts are registered from precomputed metadata (fonts/info.json, made by
 * scripts/font-info.mjs) instead of being downloaded and parsed before the
 * first render. The compiler reads a font's file the first time a document
 * uses it, synchronously (in the worker that blocks nothing). The fonts
 * nearly every render needs are fetched up front instead.
 */
const CORE_FONTS = ['NewCMMath-Book.otf', 'LibertinusSerif-Regular.otf'];
const fontBytes = new Map<string, Uint8Array>();

async function fetchFont(url: string): Promise<void> {
  if (fontBytes.has(url)) return;
  try {
    const res = await fetch(url);
    if (res.ok) fontBytes.set(url, new Uint8Array(await res.arrayBuffer()));
  } catch {
    /* read synchronously when the compiler asks for it */
  }
}

let coreFonts: Promise<unknown> | undefined;
/** Fetch the core fonts (once). */
const fetchCoreFonts = () => (coreFonts ??= Promise.all(CORE_FONTS.map((f) => fetchFont(fontUrls[f]))));

/** Called by the compiler mid-compilation, so it has to be synchronous. */
function fontSync(url: string): Uint8Array {
  const known = fontBytes.get(url);
  if (known) return known;
  const bytes = requestSync(url);
  if (bytes) fontBytes.set(url, bytes);
  // Without it, Typst falls back to another font.
  return bytes ?? new Uint8Array();
}

type FontBuilder = { add_lazy_font(font: unknown, blob: () => Uint8Array): Promise<void> | void };

/** typst.ts plugin: register every bundled font lazily. */
function lazyFonts() {
  const fonts = Object.entries(fontInfo as Record<string, object>).filter(([file]) => fontUrls[file]);
  const load = async (_: unknown, { builder }: { builder: FontBuilder }) => {
    await fetchCoreFonts();
    for (const [file, info] of fonts) {
      const url = fontUrls[file];
      await builder.add_lazy_font(info, () => fontSync(url));
    }
  };
  return { key: 'access-model', forRoles: ['compiler'], provides: [load] } as unknown as ReturnType<typeof TypstSnippet.disableDefaultFontAssets>;
}

/**
 * In the app, the compiler comes from the native side, which has it unpacked by
 * now (src-tauri/src/compiler.rs). It is not among the app's own files there.
 */
function compilerUrl(): string {
  const page = globalThis.location?.href ?? '';
  if (page.startsWith('tauri://localhost/')) return 'compiler://localhost/';
  if (/^https?:\/\/tauri\.localhost\//.test(page)) return 'http://compiler.localhost/'; // Windows
  return compilerWasm;
}

// $typst is a process-wide singleton; on hot reload it is already set up.
try {
  $typst.setCompilerInitOptions({ getModule: compilerUrl });
  $typst.setRendererInitOptions({ getModule: () => rendererWasm });
  $typst.use(TypstSnippet.disableDefaultFontAssets(), lazyFonts(), ...packageProviders());
} catch {
  /* already initialized */
}

// ---------------------------------------------------------------- output

/**
 * Make typst.ts SVG small and safe to put in the app's DOM:
 *  - Drop the text-selection layer (`<foreignObject><div class="tsel">`).
 *    Its stylesheet gives those divs `position: fixed; width/height: 100%`,
 *    and WebKit lays fixed content inside foreignObject out against the
 *    window, so invisible boxes float over the app: they swallow clicks on
 *    the toolbar and break scrolling (worst with large slide text).
 *  - Drop the inline `<script>` (~11 KB per snippet; it drives that selection
 *    layer and never runs from innerHTML anyway) and the per-snippet
 *    `<style>`: the few rules still needed are in one shared stylesheet,
 *    `TYPST_CSS` in render.ts.
 *  - Keep only links to the web and mail addresses: a note can come from anyone,
 *    and `javascript:` would run in the app. Links within the document call a
 *    script of typst.ts's own viewer.
 *  - Drop `data-tid` node ids (only typst.ts's incremental renderer uses
 *    them), empty clip-path defs and `.000` decimals.
 */
export function cleanSvg(svg: string): string {
  return svg
    .replace(/<foreignObject\b[^>]*>[\s\S]*?<\/foreignObject>/g, '')
    .replace(/<g transform="scale\([^")]*\)"><\/g>/g, '')
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/g, '')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/g, '')
    .replace(/(<a\b[^>]*?) onclick="[^"]*"/g, '$1')
    .replace(/(<a\b[^>]*?) xlink:href="(?!(?:https?|mailto):)[^"]*"/gi, '$1')
    .replace(/<defs class="clip-path"><\/defs>/g, '')
    .replace(/ data-tid="[^"]*"/g, '')
    .replace(/(\d)\.000(?=[^\d])/g, '$1');
}

export function errorMessage(e: unknown): string {
  // The compiler itself crashed (out of memory, or a bug), and may not work from here on.
  if (e instanceof WebAssembly.RuntimeError) throw e;
  const raw = e instanceof Error ? e.message : String(e);
  // Diagnostics come back as a debug-printed Rust struct; pull out the messages.
  const msgs = [...raw.matchAll(/message: "((?:[^"\\]|\\.)*)"/g)].map((m) => m[1].replace(/\\"/g, '"'));
  const text = msgs.length ? msgs.join('\n') : raw.slice(0, 300);
  const hint = packageHint(text);
  return hint ? `${text}\n${hint}` : text;
}

// ---------------------------------------------------------------- API

export interface CompileRequest {
  format: 'svg' | 'pdf';
  mainContent: string;
  /**
   * Compile as a file in this folder of the vault (`''` or `sub/`), with the
   * vault as project root so images resolve. Without it the source compiles
   * standalone (settings checks).
   */
  dir?: string;
}

export type CompileResult = { svg: string } | { pdf: Uint8Array } | { error: string };

/** Where vault files are in the compiler's file system. */
export const ROOT = '/vault';
let memory: WebAssembly.Memory | undefined;

/** Start the compiler and renderer; rejects when they cannot load. */
export async function ready(): Promise<void> {
  // typst.ts asks for the fonts only once the compiler runs: start now, next to loading it.
  void fetchCoreFonts();
  await Promise.all([$typst.getCompiler(), $typst.getRenderer()]);
  // Already started: this only gives the running instance.
  const { initSync } = await import('@myriaddreamin/typst-ts-web-compiler');
  memory = initSync(undefined as never).memory;
}

/** Bytes the compiler holds. It remembers all it compiled, and never gives memory back. */
export const memoryUsed = (): number => memory?.buffer.byteLength ?? 0;

export async function compile(req: CompileRequest): Promise<CompileResult> {
  try {
    await prefetchPackages(req.mainContent);
    let out: CompileResult;
    if (req.dir === undefined) {
      out = { svg: cleanSvg(await $typst.svg({ mainContent: req.mainContent })) };
    } else {
      // The same path each time: the compiler recognizes what it compiled before, and
      // it never forgets a path (and stops working after 65,535 of them).
      const mainFilePath = `${ROOT}/${req.dir}.carbon-main.typ`;
      await $typst.addSource(mainFilePath, req.mainContent);
      try {
        const opts = { mainFilePath, root: ROOT };
        if (req.format === 'pdf') {
          const pdf = await $typst.pdf(opts);
          if (!pdf) throw new Error('Compilation produced no output');
          out = { pdf };
        } else out = { svg: cleanSvg(await $typst.svg(opts)) };
      } finally {
        await $typst.unmapShadow(mainFilePath).catch(() => undefined);
      }
    }
    return out;
  } catch (e) {
    return { error: errorMessage(e) };
  }
}

/** Put a vault file (`path` relative to the vault) into the compiler's file system. */
export async function mapFile(path: string, bytes: Uint8Array): Promise<void> {
  await $typst.mapShadow(`${ROOT}/${path}`, bytes);
}

export async function unmapFile(path: string): Promise<void> {
  await $typst.unmapShadow(`${ROOT}/${path}`).catch(() => undefined);
}
