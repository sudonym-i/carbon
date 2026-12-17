/** Entry point of the web version: the app itself, plus what only a browser needs. */
import '../src/main';
import './web.css'; // after the app's own styles
import { flushSave, newNote } from '../src/app/notes';
import { keepUnfinished } from './files/store';

// Closing the tab right after typing must not lose the last words.
addEventListener('pagehide', () => {
  void flushSave();
  keepUnfinished();
});
document.addEventListener('visibilitychange', () => document.hidden && void flushSave());

// Browsers keep ⌘N for a new window.
addEventListener(
  'keydown',
  (e) => {
    // AltGr also reports Ctrl and Alt, and types letters on some keyboards.
    if (e.code !== 'KeyN' || !e.altKey || !(e.metaKey || e.ctrlKey) || e.getModifierState('AltGraph')) return;
    e.preventDefault();
    e.stopPropagation();
    void newNote();
  },
  true,
);

// Ask the browser not to clear the notes when it runs low on space. Some
// browsers ask the user, so wait until there is something to keep.
addEventListener('keydown', () => void navigator.storage?.persist?.().catch(() => undefined), { once: true });
