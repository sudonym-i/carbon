/** Entry point: loads the styles, creates the editor and starts every app module. */

// macOS app window: transparent with vibrancy behind the cards (see shell.css).
if ('__TAURI_INTERNALS__' in window && /Mac/.test(navigator.platform)) document.documentElement.classList.add('vibrancy');

import './styles/fonts.css';
import './styles/tokens.css';
import './styles/base.css';
import './styles/shell.css';
import './styles/palette.css';
import './styles/editor.css';
import './styles/lookup.css';
import './styles/settings.css';
import { EditorView } from '@codemirror/view';
import { compilerWorks, warmUp } from './typst/render';
import { $ } from './app/dom';
import { initHeader, initStatusBar } from './app/header';
import { initImages } from './app/images';
import { milestone, milestonePainted, reportLaunch } from './app/launch';
import { initLinks } from './app/links';
import { initLookup, lookupOpen } from './app/lookup';
import { initPalette } from './app/palette';
import { initReading, refreshStyle } from './app/reading';
import { initSettings } from './app/settings';
import { HAS_PYTHON } from './platform';
import { initPython } from './python/run';
import { initShortcuts } from './app/shortcuts';
import { initSidebar } from './app/sidebar';
import { initTabs } from './app/tabs';
import { setView, typstStatus } from './app/state';
import { initSpellcheck } from './app/spellcheck';
import { initStart } from './app/start';
import { initTheme } from './app/theme';
import { initVaults } from './app/vaults';

// The compiler loads in a worker, next to everything below: start it first.
warmUp();

const view = new EditorView({ parent: $('#editor') });
setView(view);

initSpellcheck();
initReading();
initLinks();
initTheme();
initSidebar();
initTabs();
initHeader();
initStatusBar();
initPalette();
initShortcuts();
initSettings();
if (HAS_PYTHON) initPython();
initLookup();
initStart();
initImages();
// Docking the lookup drawer narrows the editor; re-render at the new width.
lookupOpen.subscribe(() => setTimeout(refreshStyle, 220));

let resizeTimer: number | undefined;
window.addEventListener('resize', () => {
  clearTimeout(resizeTimer);
  resizeTimer = window.setTimeout(refreshStyle, 250);
});

initVaults();
milestonePainted('shell');

// Report when the Typst compiler is ready.
requestAnimationFrame(() =>
  setTimeout(() => compilerWorks().then((ok) => {
    typstStatus.set(ok ? 'ready' : 'failed');
    milestone('typst');
    setTimeout(reportLaunch, 1000);
  })),
);
