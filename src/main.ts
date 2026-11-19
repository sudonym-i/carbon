import './styles/tokens.css';
import './styles/base.css';
import './styles/shell.css';
import './styles/palette.css';
import './styles/editor.css';
import { EditorView } from '@codemirror/view';
import { readRenderStyle } from './editor/livePreview';
import { renderMath } from './typst/render';
import { $ } from './app/dom';
import { initHeader, initStatusBar } from './app/header';
import { loadVault } from './app/notes';
import { initPalette } from './app/palette';
import { initReading, refreshStyle } from './app/reading';
import { initShortcuts } from './app/shortcuts';
import { initSidebar } from './app/sidebar';
import { setView, typstStatus, vault } from './app/state';
import { initTheme } from './app/theme';

const view = new EditorView({ parent: $('#editor') });
setView(view);

initReading();
initTheme();
initSidebar();
initHeader();
initStatusBar();
initPalette();
initShortcuts();

let resizeTimer: number | undefined;
window.addEventListener('resize', () => {
  clearTimeout(resizeTimer);
  resizeTimer = window.setTimeout(refreshStyle, 250);
});

// Report when the Typst compiler is ready (first render triggers loading).
renderMath('$x$', readRenderStyle(view), '').then((r) => typstStatus.set('svg' in r ? 'ready' : 'failed'));

loadVault(vault.get());
