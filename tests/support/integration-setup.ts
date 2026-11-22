/**
 * Integration tests boot the real app (src/main.ts) in happy-dom behind the
 * fake Tauri backend. The Typst renderer is replaced by a stub that returns
 * SVG immediately; the real compiler is covered by the `typst` project.
 */
import 'fake-indexeddb/auto';
import { vi } from 'vitest';

vi.mock('/src/typst/render.ts', async () => {
  const actual = await vi.importActual<Record<string, unknown>>('/src/typst/render.ts').catch(() => ({}));
  void actual;
  let defaultsVersion = 0;
  let assetsVersion = 0;
  let noteDir = '';
  const svg = (src: string) => ({ svg: `<svg xmlns="http://www.w3.org/2000/svg" data-src="${encodeURIComponent(src)}"></svg>` });
  return {
    setDefaults: vi.fn(() => defaultsVersion++),
    defaultsKey: () => defaultsVersion,
    setAssetLoader: vi.fn(() => assetsVersion++),
    setNoteDir: vi.fn((d: string) => (noteDir = d)),
    currentNoteDir: () => noteDir,
    invalidateAsset: vi.fn(() => false),
    assetsKey: () => assetsVersion,
    renderMath: vi.fn(async (src: string) => svg(src)),
    renderBlock: vi.fn(async (src: string) => svg(src)),
    renderPages: vi.fn(async (src: string) => svg(src)),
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
