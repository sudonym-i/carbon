/** Links in rendered Typst output, which are SVG: neither the web view nor Tauri's opener follows those. */
import { openUrl } from '@tauri-apps/plugin-opener';

export function initLinks() {
  document.addEventListener('click', (e) => {
    const link = (e.target as Element).closest?.('.typst-doc a');
    if (!link) return;
    e.preventDefault();
    const url = link.getAttribute('xlink:href');
    // In a note a click is for editing; as in its text, opening a link takes ⌘ or Ctrl.
    if (!url || (link.closest('.cm-editor') && !e.metaKey && !e.ctrlKey)) return;
    openUrl(url).catch((err) => console.warn('Could not open link', err));
  });
}
