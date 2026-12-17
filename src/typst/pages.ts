/**
 * The exported document as pages of SVG, for the page preview. Runs next to
 * the compiler (engine.ts), in its worker.
 *
 * A long document is megabytes of SVG, and an edit changes little of it. So
 * the compiler and renderer keep the open document and only work out what
 * changed, and pages are rendered one by one, when the preview shows them.
 *
 * typst.ts renders what is inside a window, as a difference from what it
 * rendered before. Moving the window off the document in between makes every
 * page come out whole, exactly as in the SVG of the full document. What pages
 * share (glyph outlines, clip paths) comes out only once: `defs`, which the
 * caller has to keep for as long as `fresh` stays false.
 */
import type { RenderSession as Session } from '@myriaddreamin/typst.ts';
import { $typst } from '@myriaddreamin/typst.ts/contrib/snippet';
import { cleanSvg, errorMessage, ROOT } from './engine';
import { prefetchPackages } from './packages';

export interface PagesRequest {
  mainContent: string;
  /** Folder of the note in the vault (`''` or `sub/`). */
  dir: string;
  /** Pages to render right away (from 0). */
  want: number[];
}

export interface PageSvgs {
  /** New shared definitions, to add to the earlier ones. */
  defs: string;
  /** By page number. */
  svgs: Record<number, string>;
}

export interface OpenDocument extends PageSvgs {
  /** Names this version of the document, for `renderPages`. */
  id: number;
  /** Earlier `defs` are no longer needed: these are all there are. */
  fresh: boolean;
  /** Size of each page in pt. */
  sizes: { width: number; height: number }[];
}

type Compiler = Awaited<ReturnType<typeof $typst.getCompiler>>;
type Server = Parameters<Parameters<Compiler['withIncrementalServer']>[0]>[0];

interface Open {
  dir: string;
  server: Server;
  session: Session;
  close(): void;
  /** What it was last compiled from; null when a file changed since. */
  source: string | null;
  id: number;
  versions: number;
  /** The caller was told this is a fresh start. */
  told: boolean;
  sizes: OpenDocument['sizes'];
  /** Middle of each page, from the top of the document. */
  middles: number[];
  sent: Set<string>;
}

let open: Open | null = null;
/** Never the same in two workers: the page preview may still ask for pages of a replaced one's document. */
let ids = Date.now();
/** Versions kept on top of each other before starting over, which lets go of what only old ones used. */
const MAX_VERSIONS = 200;

/** The same path each time, so the compiler recognizes what it compiled before. */
const mainPath = (dir: string) => `${ROOT}/${dir}.carbon-pages.typ`;

/** typst.ts frees a server or session when a callback ends: keep it running until `until` settles. */
const held = <T, R>(run: (f: (x: T) => Promise<R>) => Promise<unknown>, until: Promise<R>) =>
  new Promise<T>((resolve, reject) => run((x) => (resolve(x), until)).catch(reject));

async function start(dir: string): Promise<Open> {
  const compiler = await $typst.getCompiler();
  const renderer = await $typst.getRenderer();
  let close!: () => void;
  const closed = new Promise<void>((r) => (close = r));
  const server = await held<Server, void>((f) => compiler.withIncrementalServer(f), closed);
  const session = await held<Session, void>((f) => renderer.runWithSession(f), closed);
  return { dir, server, session, close, source: null, id: -1, versions: 0, told: false, sizes: [], middles: [], sent: new Set() };
}

const DEFS_RE = /<defs class="[^"]*">([\s\S]*?)<\/defs>/g;

/** Definitions in `svg` that were not sent before. */
function newDefs(svg: string, sent: Set<string>): string {
  let out = '';
  for (const [, content] of svg.matchAll(DEFS_RE)) {
    if (!content || sent.has(content)) continue;
    sent.add(content);
    out += content;
  }
  return out;
}

/** Render a window from one spot down to `bottom`: every page it touches comes out whole. */
const renderAt = (session: Session, x: number, y: number, bottom = y) =>
  // `data-reuse-from` only marks differences for typst.ts's own viewer.
  cleanSvg(session.renderSvgDiff({ window: { lo: { x, y }, hi: { x: x + 1, y: bottom + 1 } } })).replace(/ data-reuse-from="[^"]*"/g, '');

const OFF = -1000;
const PAGE_RE = /<g class="typst-page"([^>]*)>/g;

/** Where each page starts in a rendered window. */
const pageStarts = (svg: string) => [...svg.matchAll(PAGE_RE)].map((m) => m.index);

/** Page `n` of a rendered window as an SVG of its own. */
function pageSvg(svg: string, starts: number[], n: number, { width, height }: OpenDocument['sizes'][number]): string {
  const page = svg.slice(starts[n], starts[n + 1] ?? svg.lastIndexOf('</svg>'));
  return `<svg class="typst-doc" viewBox="0 0 ${width} ${height}">${page.replace(/ transform="[^"]*"/, '')}</svg>`;
}

/** The sizes the pages are drawn with, from a render of the document. */
const pageSizes = (svg: string) =>
  [...svg.matchAll(PAGE_RE)].map(([, attrs]) => ({
    width: Number(/data-page-width="([^"]*)"/.exec(attrs)?.[1]) || 595,
    height: Number(/data-page-height="([^"]*)"/.exec(attrs)?.[1]) || 842,
  }));

function pageMiddles(session: Session): number[] {
  let top = 0;
  return session.retrievePagesInfo().map(({ height }) => ((top += height), top - height / 2));
}

function render(doc: Open, pages: number[], first = ''): PageSvgs {
  let defs = first;
  const svgs: Record<number, string> = {};
  const left = pages.filter((n) => n in doc.sizes).sort((a, b) => a - b);
  while (left.length) {
    // Pages that follow each other come out of one window.
    let count = 1;
    while (left[count] === left[0] + count) count++;
    const group = left.splice(0, count);
    const x = Math.min(...group.map((n) => doc.sizes[n].width)) / 2;
    const svg = renderAt(doc.session, x, doc.middles[group[0]], doc.middles[group[count - 1]]);
    defs += newDefs(svg, doc.sent);
    const starts = pageStarts(svg);
    for (const n of group) svgs[n] = pageSvg(svg, starts, n, doc.sizes[n]);
    defs += newDefs(renderAt(doc.session, OFF, OFF), doc.sent);
  }
  return { defs, svgs };
}

/** Compile a document and keep it open for `renderPages`. */
export async function openDocument({ mainContent, dir, want }: PagesRequest): Promise<OpenDocument | { error: string }> {
  try {
    await prefetchPackages(mainContent);
    if (!open || open.dir !== dir || open.versions >= MAX_VERSIONS) {
      closeDocument();
      open = await start(dir);
    }
    const doc = open;
    let defs = '';
    if (doc.source !== mainContent) {
      const mainFilePath = mainPath(dir);
      const compiler = await $typst.getCompiler();
      compiler.addSource(mainFilePath, mainContent);
      doc.source = null;
      const { result } = await compiler.compile({ mainFilePath, root: ROOT, diagnostics: 'none', incrementalServer: doc.server });
      if (!result) throw new Error('Compilation produced no output');
      doc.session.manipulateData({ action: doc.versions++ ? 'merge' : 'reset', data: result });
      const svg = renderAt(doc.session, OFF, OFF);
      defs = newDefs(svg, doc.sent);
      doc.sizes = pageSizes(svg);
      doc.middles = pageMiddles(doc.session);
      doc.source = mainContent;
      doc.id = ids++;
    }
    const fresh = !doc.told;
    doc.told = true;
    return { id: doc.id, fresh, sizes: doc.sizes, ...render(doc, want, defs) };
  } catch (e) {
    return { error: errorMessage(e) };
  }
}

/** More pages of an open document; null when it was replaced or closed. */
export function renderPages(id: number, pages: number[]): PageSvgs | null {
  return open?.id === id && open.source !== null ? render(open, pages) : null;
}

/** A vault file changed: the open document may look different now. */
export function documentOutdated() {
  if (open) open.source = null;
}

export function closeDocument() {
  open?.close();
  open = null;
}

/** Page 1 of a document on its own, with everything it refers to (template thumbnails). */
export async function firstPage({ mainContent, dir }: PagesRequest): Promise<{ svg: string } | { error: string }> {
  try {
    await prefetchPackages(mainContent);
    const compiler = await $typst.getCompiler();
    const renderer = await $typst.getRenderer();
    const mainFilePath = mainPath(dir);
    compiler.addSource(mainFilePath, mainContent);
    const { result } = await compiler.compile({ mainFilePath, root: ROOT, diagnostics: 'none' });
    if (!result) throw new Error('Compilation produced no output');
    return await renderer.runWithSession(async (session) => {
      session.manipulateData({ action: 'reset', data: result });
      const sent = new Set<string>();
      const blank = renderAt(session, OFF, OFF);
      const [size] = pageSizes(blank);
      if (!size) throw new Error('Compilation produced no pages');
      const svg = renderAt(session, size.width / 2, pageMiddles(session)[0]);
      const defs = newDefs(blank, sent) + newDefs(svg, sent);
      return { svg: pageSvg(svg, pageStarts(svg), 0, size).replace('>', () => `><defs>${defs}</defs>`) };
    });
  } catch (e) {
    return { error: errorMessage(e) };
  }
}
