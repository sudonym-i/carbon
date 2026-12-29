/** Global keyboard shortcuts and `data-action` button wiring. */
import { icons } from '../icons';
import { insertImage } from './images';
import { toggleLookup } from './lookup';
import { closeTab, newNote, newTab } from './notes';
import { openPalette } from './palette';
import { openExportDialog, showPages, toggleReading } from './reading';
import { openSettings } from './settings';
import { toggleSidebar } from './sidebar';
import { vault } from './state';
import { resetZoom, zoomIn, zoomOut } from './textSize';
import { theme, toggleTheme } from './theme';
import { openFile, openFolder } from './vaults';

const actions: Record<string, () => void> = {
  'toggle-sidebar': toggleSidebar,
  switcher: () => openPalette('files'),
  palette: () => openPalette('commands'),
  'open-folder': openFolder,
  'open-file': openFile,
  theme: toggleTheme,
  'new-note': newNote,
  'new-tab': newTab,
  'close-tab': () => closeTab(),
  reading: toggleReading,
  export: openExportDialog,
  lookup: () => toggleLookup(),
  settings: openSettings,
  'insert-image': insertImage,
};

const actionIcons: Record<string, string> = {
  'toggle-sidebar': icons.sidebar,
  switcher: icons.search,
  palette: icons.command,
  'open-folder': icons.folderOpen,
  'open-file': icons.file,
  'new-note': icons.compose,
  'new-tab': icons.plus,
  reading: icons.book,
  export: icons.download,
  lookup: icons.lookup,
  settings: icons.sliders,
  'insert-image': icons.image,
};

/** Control with a letter edits text on macOS: end of line, delete to its end… */
const isMac = /Mac/.test(navigator.platform);

export function initShortcuts() {
  document.querySelectorAll<HTMLElement>('[data-action]').forEach((btn) => {
    const a = btn.dataset.action!;
    // Buttons with a text label keep it; the icon goes first.
    if (actionIcons[a] && btn.matches('button')) btn.insertAdjacentHTML('afterbegin', actionIcons[a]);
    if (!btn.getAttribute('aria-label') && btn.title) btn.setAttribute('aria-label', btn.title.replace(/\s*\(.*\)$/, ''));
    btn.addEventListener('click', () => actions[a]?.());
  });

  const themeBtn = document.querySelector<HTMLElement>('[data-action="theme"]')!;
  const paintTheme = (t: string) => (themeBtn.innerHTML = t === 'dark' ? icons.sun : icons.moon);
  theme.subscribe(paintTheme);
  paintTheme(theme.get());

  window.addEventListener(
    'keydown',
    (e) => {
      const mod = isMac ? e.metaKey && !e.ctrlKey : e.ctrlKey || e.metaKey;
      if (!mod || e.altKey) return;
      const k = e.key.toLowerCase();
      // Text size: one zoom for the editor and the page preview.
      // e.code catches layouts where + / - / 0 need other modifiers.
      if (k === '=' || k === '+' || e.code === 'Equal' || e.code === 'NumpadAdd') zoomIn();
      else if (k === '-' || k === '_' || e.code === 'Minus' || e.code === 'NumpadSubtract') zoomOut();
      else if ((k === '0' || e.code === 'Digit0' || e.code === 'Numpad0') && !e.shiftKey) resetZoom();
      else if (document.querySelector('dialog[open]')) {
        // Nothing changes behind a dialog, and the browser's own shortcuts stay out of it too.
        if (!'opensk,'.includes(k)) return;
      } else if (k === 'o' && e.shiftKey) openFolder();
      else if (!vault.get()) {
        // Start screen: only opening things and the palette make sense.
        if (k === 'o') openFile();
        else if (k === 'p') openPalette('commands');
        else return;
      } else if (k === 'o') openPalette('files');
      else if (k === 'p') openPalette('commands');
      else if (k === 'e' && !e.shiftKey) toggleReading();
      else if (k === 'e' && e.shiftKey) showPages();
      else if (k === 'n' && !e.shiftKey) newNote();
      else if (k === 's' && !e.shiftKey) toggleSidebar();
      else if (k === 'k' && !e.shiftKey) toggleLookup();
      else if (k === 'i' && e.shiftKey) insertImage();
      else if (k === ',') openSettings();
      else return;
      e.preventDefault();
      e.stopPropagation();
    },
    true,
  );
}
