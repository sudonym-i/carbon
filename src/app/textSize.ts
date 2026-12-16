/**
 * One text size for the editor and the page preview.
 *
 * - The folder's document text size (Typst `text.size`) sets the editor's base
 *   size too, relative to Typst's 11pt default, so a bigger document reads
 *   bigger while editing.
 * - Zoom (⌘+ / ⌘- / ⌘0) scales the editor text and the preview pages by the
 *   same factor. It is a view setting only; the PDF does not change.
 */
import { refreshStyle } from './reading';
import { signal, store } from './state';
import { flashStatus } from './ui';

/** Editor size at Typst's default document size (11pt). */
const BASE_PX = 18;
const DEFAULT_PT = 11;
const ZOOM_STEPS = [0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3];

const savedZoom = Number(store.get('zoom'));
export const zoom = signal<number>(ZOOM_STEPS.includes(savedZoom) ? savedZoom : 1);

let docPt = DEFAULT_PT;

/** Typst length (`12pt`, `16px`, `4.5mm`, `1.2em`) to points; null if not a plain absolute length. */
function toPt(v: unknown): number | null {
  const m = /^\s*(\d*\.?\d+)\s*(pt|px|mm|cm|in|em)\s*$/i.exec(String(v ?? ''));
  if (!m) return null;
  const n = parseFloat(m[1]);
  const per: Record<string, number> = { pt: 1, px: 0.75, mm: 72 / 25.4, cm: 72 / 2.54, in: 72, em: DEFAULT_PT };
  const pt = n * per[m[2].toLowerCase()];
  return pt > 0 ? pt : null;
}

function paint() {
  const root = document.documentElement.style;
  const px = Math.round(BASE_PX * (docPt / DEFAULT_PT) * zoom.get() * 10) / 10;
  root.setProperty('--editor-font-size', `${px}px`);
  root.setProperty('--doc-zoom', String(zoom.get()));
}

/** Follow the folder's document text size (call before re-rendering). */
export function setDocSize(value: unknown) {
  docPt = toPt(value) ?? DEFAULT_PT;
  paint();
}

let refreshTimer: number | undefined;
function setZoom(z: number) {
  zoom.set(z);
  store.set('zoom', String(z));
  paint();
  // Several presses in a row re-render once.
  clearTimeout(refreshTimer);
  refreshTimer = window.setTimeout(refreshStyle, 120);
}

/** Said at the limits too, where nothing else shows that the key was heard. */
const sayZoom = () => flashStatus(`Zoom ${Math.round(zoom.get() * 100)}%`);

export function zoomIn() {
  const z = ZOOM_STEPS.find((s) => s > zoom.get() + 1e-6);
  if (z) setZoom(z);
  sayZoom();
}

export function zoomOut() {
  const z = [...ZOOM_STEPS].reverse().find((s) => s < zoom.get() - 1e-6);
  if (z) setZoom(z);
  sayZoom();
}

export function resetZoom() {
  setZoom(1);
  sayZoom();
}

paint();
