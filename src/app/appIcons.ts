/**
 * The app icons the user can choose from, in the order the picker shows them.
 * scripts/app-icons.mjs draws each one into src/app-icons/<id>.png.
 */
export type AppIconId = (typeof APP_ICONS)[number]['id'];

export const DEFAULT_ICON = 'element-bare-dark';

export const APP_ICONS = [
  { id: 'element-bare-dark', name: 'Bare, black' },
  { id: 'element-dark', name: 'Black' },
  { id: 'element', name: 'Cream' },
  { id: 'element-paper', name: 'Chalk paper' },
  { id: 'element-name', name: 'Named' },
  { id: 'element-bare', name: 'Bare' },
  { id: 'element-fresco', name: 'Fresco' },
] as const;
