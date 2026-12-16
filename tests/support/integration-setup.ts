/**
 * Integration tests boot the real app (src/main.ts) in happy-dom behind the
 * fake Tauri backend. The Typst renderer is replaced by a stub that returns
 * SVG immediately; the real compiler is covered by the `typst` project.
 */
import 'fake-indexeddb/auto';
import { afterAll, vi } from 'vitest';

vi.mock('/src/typst/render.ts', async () => {
  const actual = await vi.importActual<Record<string, unknown>>('/src/typst/render.ts').catch(() => ({}));
  void actual;
  let defaultsVersion = 0;
  let assetsVersion = 0;
  let noteDir = '';
  const svg = (src: string) => ({ svg: `<svg xmlns="http://www.w3.org/2000/svg" data-src="${encodeURIComponent(src)}"></svg>` });
  return {
    warmUp: vi.fn(),
    setDefaults: vi.fn(() => defaultsVersion++),
    defaultsKey: () => defaultsVersion,
    setAssetLoader: vi.fn(() => assetsVersion++),
    setNoteDir: vi.fn((d: string) => (noteDir = d)),
    currentNoteDir: () => noteDir,
    invalidateAsset: vi.fn(() => false),
    assetsKey: () => assetsVersion,
    renderedBefore: () => undefined,
    renderMath: vi.fn(async (src: string) => svg(src)),
    renderBlock: vi.fn(async (src: string) => svg(src)),
    documentKey: (src: string, template: string) => `${defaultsVersion}|${assetsVersion}|${noteDir}|${template}|${src}`,
    openPages: vi.fn(async (src: string, _template: string, want: number[]) => ({ id: 1, fresh: true, defs: '', sizes: [{ width: 595, height: 842 }], svgs: want.includes(0) ? { 0: svg(src).svg } : {} })),
    renderPages: vi.fn(async () => ({ defs: '', svgs: {} })),
    renderFirstPage: vi.fn(async (src: string) => svg(src)),
    compilerWorks: vi.fn(async () => true),
    checkTypst: vi.fn(async () => ({ svg: '' })),
    exportPdf: vi.fn(async () => new TextEncoder().encode('%PDF-1.7 fake')),
  };
});

// happy-dom fires `selectionchange` synchronously inside Selection.collapse,
// which re-enters CodeMirror mid-update; deferring it instead makes CodeMirror
// re-sync the selection forever. Tests set selections through transactions, so
// the event is not needed: drop it.
{
  const dispatch = document.dispatchEvent.bind(document);
  document.dispatchEvent = (e: Event) => (e.type === 'selectionchange' ? true : dispatch(e));
}

// happy-dom has animations but no layout or frames to play them in. Without
// them the app changes at once, as under reduced motion; e2e/animations.spec.ts
// covers the real thing.
if (typeof Element !== 'undefined') {
  const proto = Element.prototype as unknown as Record<string, unknown>;
  proto.animate = undefined;
  proto.getAnimations = undefined;
}

// The app leaves timers running (autosave debounces, the 1.5 s idle prefetch in
// src/app/lazy.ts). One that outlives the file fires after happy-dom is torn
// down, throws "window is not defined", and fails the run as an unhandled
// error. Cancel whatever is still pending when the file ends.
{
  const pending = new Set<ReturnType<typeof setTimeout>>();
  const realSetTimeout = globalThis.setTimeout;
  const tracked = ((fn: (...args: unknown[]) => void, ms?: number, ...args: unknown[]) => {
    const id = realSetTimeout(() => {
      pending.delete(id);
      fn(...args);
    }, ms);
    pending.add(id);
    return id;
  }) as unknown as typeof setTimeout;
  globalThis.setTimeout = tracked;
  if (typeof window !== 'undefined') window.setTimeout = tracked;
  afterAll(() => {
    for (const id of pending) clearTimeout(id);
    pending.clear();
  });
}
