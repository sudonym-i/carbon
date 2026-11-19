/** Global keyboard shortcuts and `data-action` button wiring. */
import { icons } from '../icons';
import { newNote } from './notes';
import { openPalette } from './palette';
import { doExport, toggleReading } from './reading';
import { toggleSidebar } from './sidebar';
import { theme, toggleTheme } from './theme';
import { openFolder } from './vaults';

const actions: Record<string, () => void> = {
  'toggle-sidebar': toggleSidebar,
  switcher: () => openPalette('files'),
  palette: () => openPalette('commands'),
  'open-folder': openFolder,
  theme: toggleTheme,
  'new-note': newNote,
  reading: toggleReading,
  export: doExport,
};

const actionIcons: Record<string, string> = {
  'toggle-sidebar': icons.sidebar,
  switcher: icons.search,
  palette: icons.command,
  'open-folder': icons.folderOpen,
  'new-note': icons.compose,
  reading: icons.book,
  export: icons.download,
};

export function initShortcuts() {
  document.querySelectorAll<HTMLElement>('[data-action]').forEach((btn) => {
    const a = btn.dataset.action!;
    // Buttons with a text label keep it; the icon goes first.
    if (actionIcons[a]) btn.insertAdjacentHTML('afterbegin', actionIcons[a]);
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
      const mod = e.metaKey || e.ctrlKey;
      if (!mod || e.altKey) return;
      const k = e.key.toLowerCase();
      if (k === 'o') openPalette('files');
      else if (k === 'p') openPalette('commands');
      else if (k === 'e' && !e.shiftKey) toggleReading();
      else if (k === 'n' && !e.shiftKey) newNote();
      else return;
      e.preventDefault();
      e.stopPropagation();
    },
    true,
  );
}
