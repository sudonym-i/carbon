/** View header (breadcrumb, title, actions) and status bar. */
import { $, h } from './dom';
import { renameCurrent } from './notes';
import { current, dirOf, displayName, editorState, reading, saveStatus, typstStatus, view } from './state';
import { icons } from '../icons';

function renderBreadcrumb(path: string | null) {
  const parts = path ? dirOf(path).split('/').filter(Boolean) : [];
  $('#breadcrumb').replaceChildren(...parts.flatMap((p) => [h('span', { class: 'crumb' }, p), h('span', { class: 'crumb-sep', 'aria-hidden': 'true' }, '›')]));
}

export function initHeader() {
  const title = $<HTMLInputElement>('#title');
  current.subscribe((path) => {
    title.value = path ? displayName(path) : '';
    renderBreadcrumb(path);
  });
  title.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      view().focus();
    } else if (e.key === 'Escape') {
      const path = current.get();
      title.value = path ? displayName(path) : '';
      view().focus();
    }
  });
  title.addEventListener('blur', async () => {
    title.value = await renameCurrent(title.value);
  });

  const readBtn = $('[data-action="reading"]');
  reading.subscribe((on) => {
    readBtn.innerHTML = on ? icons.pencil : icons.book;
    readBtn.title = on ? 'Back to editing (⌘E)' : 'Reading view (⌘E)';
    readBtn.setAttribute('aria-pressed', String(on));
  });

  // Hairline under the header only once content has scrolled beneath it.
  const header = $('#view-header');
  const onScroll = (e: Event) => header.classList.toggle('scrolled', (e.target as HTMLElement).scrollTop > 4);
  view().scrollDOM.addEventListener('scroll', onScroll, { passive: true });
  $('#reading').addEventListener('scroll', onScroll, { passive: true });
  reading.subscribe((on) => header.classList.toggle('scrolled', (on ? $('#reading') : view().scrollDOM).scrollTop > 4));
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
    if (!state) return (words.textContent = '');
    const text = state.doc.toString();
    const n = text.match(/[\p{L}\p{N}]+/gu)?.length ?? 0;
    words.textContent = `${n.toLocaleString()} words · ${text.length.toLocaleString()} characters`;
  });

  const typst = $('#status-typst');
  const labels = { loading: 'Typst loading…', ready: 'Typst ready', failed: 'Typst failed to load' };
  const apply = (s: keyof typeof labels) => {
    typst.dataset.state = s;
    typst.title = labels[s];
    typst.querySelector('.status-typst-label')!.textContent = s === 'ready' ? 'Typst' : labels[s];
  };
  typstStatus.subscribe(apply);
  apply(typstStatus.get());
}
