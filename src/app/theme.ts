/** Light / dark theme. Follows the system until the user picks one. */
import { getCurrentWindow } from '@tauri-apps/api/window';
import { withoutTransitions } from './dom';
import { refreshStyle } from './reading';
import { signal, store } from './state';

type Theme = 'dark' | 'light';
const media = window.matchMedia('(prefers-color-scheme: dark)');
const systemTheme = (): Theme => (media.matches ? 'dark' : 'light');

export const theme = signal<Theme>((store.get('theme') as Theme | null) ?? systemTheme());

export function toggleTheme() {
  const next = theme.get() === 'dark' ? 'light' : 'dark';
  store.set('theme', next);
  theme.set(next);
}

export function initTheme() {
  const apply = (t: Theme) => {
    // All at once: fading only the elements that have transitions leaves their text behind.
    withoutTransitions(() => (document.documentElement.dataset.theme = t));
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', getComputedStyle(document.body).backgroundColor);
    refreshStyle();
    // The window's vibrancy material follows the native appearance; keep it in step.
    if (document.documentElement.classList.contains('vibrancy')) getCurrentWindow().setTheme(t).catch(() => {});
  };
  theme.subscribe(apply);
  media.addEventListener('change', () => {
    if (!store.get('theme')) theme.set(systemTheme());
  });
  apply(theme.get());
}
