/** Reading view (whole note compiled by Typst), PDF export, render-style refresh. */
import { readRenderStyle, refreshRender } from '../editor/livePreview';
import { exportPdf, renderDocument } from '../typst/render';
import { $, h } from './dom';
import { setFocusEditor } from './notes';
import { current, displayName, reading, saveStatus, view } from './state';
import { toast } from './ui';

let renderSeq = 0;

async function renderReading() {
  const host = $('#reading');
  const style = readRenderStyle(view());
  style.width = Math.min(host.clientWidth - 64, 700);
  const seq = ++renderSeq;
  const res = await renderDocument(view().state.doc.toString(), style);
  if (seq !== renderSeq) return; // a newer render superseded this one
  const page = h('div', { class: 'reading-page' });
  if ('svg' in res) page.innerHTML = res.svg;
  else page.append(h('div', { class: 'callout callout-error' }, h('div', { class: 'callout-title' }, 'This note does not compile'), h('pre', {}, res.error)));
  host.replaceChildren(page);
}

/** Re-render all Typst output (after a theme or size change). */
export function refreshStyle() {
  view().dispatch({ effects: refreshRender.of(readRenderStyle(view())) });
  if (reading.get()) renderReading();
}

export function toggleReading() {
  reading.set(!reading.get());
}

export async function doExport() {
  const path = current.get();
  if (!path) return;
  saveStatus.set('Exporting PDF…');
  try {
    const pdf = await exportPdf(view().state.doc.toString());
    const url = URL.createObjectURL(new Blob([pdf as BlobPart], { type: 'application/pdf' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `${displayName(path)}.pdf`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
    saveStatus.set('');
    toast(`${displayName(path)}.pdf`, { kind: 'success', title: 'PDF exported' });
  } catch (e) {
    saveStatus.set('');
    toast((e as Error).message, { kind: 'error', title: 'Could not export PDF' });
  }
}

export function initReading() {
  setFocusEditor(() => {
    if (!reading.get()) view().focus();
  });
  reading.subscribe((on) => {
    $('#editor').classList.toggle('hidden', on);
    $('#reading').classList.toggle('hidden', !on);
    if (on) renderReading();
    else view().focus();
  });
  // Cached editor states may hold widgets rendered with an older style.
  current.subscribe(refreshStyle);
}
