/**
 * The app icon: Carbon's own (DEFAULT_ICON) or one of the others the user
 * picks. The native side keeps the choice and shows it from launch on
 * (src-tauri/src/app_icon.rs); this side remembers which one it was.
 */
import { invoke } from '@tauri-apps/api/core';
import { APP_ICONS, AppIconId, DEFAULT_ICON } from './appIcons';
import { lazy } from './lazy';
import { signal, store } from './state';
import { toast } from './ui';

const KEY = 'app-icon';

/** Each icon's picture (512 px), drawn by scripts/app-icons.mjs. */
export const iconUrl = import.meta.glob<string>('../app-icons/*.png', { eager: true, query: '?url', import: 'default' });
export const urlOf = (id: AppIconId) => iconUrl[`../app-icons/${id}.png`];

const known = (id: string | null): id is AppIconId => APP_ICONS.some((i) => i.id === id);
export const appIcon = signal<AppIconId>(known(store.get(KEY)) ? (store.get(KEY) as AppIconId) : DEFAULT_ICON);

export async function setAppIcon(id: AppIconId) {
  const before = appIcon.get();
  appIcon.set(id);
  try {
    // Nothing for the default: the native side then shows the app's own icon.
    const png = id === DEFAULT_ICON ? new Uint8Array() : new Uint8Array(await (await fetch(urlOf(id))).arrayBuffer());
    await invoke('set_app_icon', png);
    if (id === DEFAULT_ICON) store.remove(KEY);
    else store.set(KEY, id);
  } catch (e) {
    appIcon.set(before);
    toast(String((e as Error)?.message ?? e), { kind: 'error', title: 'Could not change the app icon' });
  }
}

const dialog = lazy(() => import('./appIconDialog'), 'the icon picker');

export function openAppIconPicker() {
  if (document.querySelector('.appicon-dialog[open]')) return;
  dialog.get().then((m) => m.openAppIconDialog(), () => undefined);
}
