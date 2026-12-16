/**
 * Typst lookup drawer (⌘K): an offline reference of the whole language —
 * syntax, functions, types and methods, recipes, packages — with rendered
 * examples, plus a symbol picker.
 *
 * This is the drawer's shell and open state; the reference data and panes
 * live in `lookupDrawer.ts`, loaded on first open (prefetched when idle) so
 * they stay out of the startup bundle.
 */
import { icons } from '../icons';
import { $, h, icon, leave, stay } from './dom';
import { lazy } from './lazy';
import { signal, view } from './state';

export type Tab = 'reference' | 'symbols';

export const lookupOpen = signal(false);

const drawer = lazy(() => import('./lookupDrawer'), 'the Typst reference');

/** True between asking for the drawer and its first contents arriving. */
let opening = false;

export function openLookup() {
  const d = drawer.now();
  if (d) {
    d.prepareOpen();
    lookupOpen.set(true);
    d.showTab();
    return;
  }
  if (opening) return;
  opening = true;
  drawer
    .get()
    .then(() => {
      if (!opening) return; // closed while loading
      opening = false;
      openLookup();
    })
    .catch(() => (opening = false));
}

export function closeLookup() {
  opening = false;
  lookupOpen.set(false);
  view().focus();
}

export function toggleLookup() {
  if (lookupOpen.get()) closeLookup();
  else openLookup();
}

export function initLookup() {
  const tabBtn = (t: Tab, label: string) => h('button', { type: 'button', role: 'tab', class: 'lk-tab', 'data-tab': t, onclick: () => drawer.now()?.showTab(t) }, label);
  const root = h(
    'aside',
    { class: 'lookup', id: 'lookup', 'aria-label': 'Typst lookup', hidden: true },
    h(
      'div',
      { class: 'lk-head' },
      h('h2', { class: 'lk-title' }, icon(icons.lookup), 'Typst'),
      h('div', { class: 'lk-tabs', role: 'tablist' }, tabBtn('reference', 'Reference'), tabBtn('symbols', 'Symbols')),
      h('div', { class: 'spacer' }),
      h('button', { type: 'button', class: 'icon-btn', title: 'Close (Esc)', 'aria-label': 'Close lookup', html: icons.x, onclick: closeLookup }),
    ),
    h('div', { class: 'lk-body' }),
  );
  root.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      closeLookup();
    }
  });
  document.body.append(root);
  lookupOpen.subscribe((on) => {
    if (on) {
      stay(root);
      root.hidden = false;
    } else leave(root, () => (root.hidden = true));
    $('#app').classList.toggle('lookup-open', on);
    document.querySelector('[data-action="lookup"]')?.setAttribute('aria-pressed', String(on));
  });
  drawer.prefetch();
}
