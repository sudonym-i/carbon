/** Per-note controls (reading view, export, empty-tab state) and status bar. */
import { getCurrentWindow } from '@tauri-apps/api/window';
import { $ } from './dom';
import { current, debounce, displayName, editorState, reading, SAVING, saveStatus, typstStatus, vault } from './state';
import { icons } from '../icons';

export function initHeader() {
  const applyNote = (path: string | null) => {
    $('[data-action="reading"]').toggleAttribute('disabled', !path);
    $('[data-action="export"]').toggleAttribute('disabled', !path);
    $('.view-content').classList.toggle('empty', !path);
  };
  current.subscribe(applyNote);

  // Window title: "Note — Folder", or just "Carbon" on the start screen.
  const applyTitle = () => {
    const v = vault.get();
    const note = current.get();
    const title = !v ? 'Carbon' : note && v.kind === 'folder' ? `${displayName(note)} — ${v.name}` : v.name;
    document.title = title;
    getCurrentWindow().setTitle(title).catch(() => {});
  };
  vault.subscribe(applyTitle);
  current.subscribe(applyTitle);
  // Also apply the starting state: restoring into an empty tab keeps `current` null.
  applyNote(current.get());

  const readBtn = $('[data-action="reading"]');
  reading.subscribe((on) => {
    readBtn.innerHTML = on ? icons.pencil : icons.book;
    readBtn.title = on ? 'Back to editing (⌘E)' : 'Preview (⌘E)';
    readBtn.setAttribute('aria-pressed', String(on));
  });
}

export function initStatusBar() {
  const save = $('#status-save');
  let fade: number | undefined;
  // Saves are quick, so "Saving…" after every few letters would only flicker:
  // it shows when one is late.
  const late = debounce(() => {
    clearTimeout(fade);
    save.textContent = saveStatus.get();
    save.classList.remove('faded');
  }, 1000);
  saveStatus.subscribe((msg) => {
    if (msg === SAVING) return late();
    late.cancel();
    clearTimeout(fade);
    save.textContent = msg;
    save.classList.remove('faded');
    if (msg === 'Saved') fade = window.setTimeout(() => save.classList.add('faded'), 1500);
  });

  // Counting re-reads the whole note, so while typing it runs once the burst pauses
  // (or every second); opening another note counts right away.
  const words = $('#status-words');
  let counted: string | null = null; // note the count is for
  const count = debounce(() => {
    const state = editorState.get();
    if (!state) return;
    const text = state.doc.toString();
    const n = text.match(/[\p{L}\p{N}]+/gu)?.length ?? 0;
    words.textContent = `${n.toLocaleString()} ${n === 1 ? 'word' : 'words'}`;
    words.title = `${text.length.toLocaleString()} characters`;
  }, 150, 1000);
  editorState.subscribe((state) => {
    if (saveStatus.get() === SAVING) late(); // saving waits for a pause in typing
    if (!state) {
      count.cancel();
      counted = null;
      words.textContent = words.title = '';
      return;
    }
    count();
    if (current.get() !== counted) ((counted = current.get()), count.flush());
  });

  const typst = $('#status-typst');
  const labels = { loading: 'Typst loading…', ready: 'Typst ready', failed: 'Typst failed to load' };
  const apply = (s: keyof typeof labels) => {
    typst.dataset.state = s;
    typst.title = labels[s];
    typst.querySelector('.status-typst-label')!.textContent = labels[s];
  };
  typstStatus.subscribe(apply);
  apply(typstStatus.get());
}
