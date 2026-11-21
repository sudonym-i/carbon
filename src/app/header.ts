/** Per-note controls (reading view, export, empty-tab state) and status bar. */
import { getCurrentWindow } from '@tauri-apps/api/window';
import { $ } from './dom';
import { current, displayName, editorState, reading, saveStatus, typstStatus, vault } from './state';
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
  saveStatus.subscribe((msg) => {
    clearTimeout(fade);
    save.textContent = msg;
    save.classList.remove('faded');
    if (msg === 'Saved') fade = window.setTimeout(() => save.classList.add('faded'), 1500);
  });

  const words = $('#status-words');
  editorState.subscribe((state) => {
    if (!state) return ((words.textContent = ''), (words.title = ''));
    const text = state.doc.toString();
    const n = text.match(/[\p{L}\p{N}]+/gu)?.length ?? 0;
    words.textContent = `${n.toLocaleString()} ${n === 1 ? 'word' : 'words'}`;
    words.title = `${text.length.toLocaleString()} characters`;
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
