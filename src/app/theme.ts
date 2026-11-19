/** Light / dark theme. Follows the system until the user picks one. */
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
    document.documentElement.dataset.theme = t;
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', getComputedStyle(document.body).backgroundColor);
    refreshStyle();
  };
  theme.subscribe(apply);
  media.addEventListener('change', () => {
    if (!store.get('theme')) theme.set(systemTheme());
  });
  apply(theme.get());
}
