/** `@tauri-apps/api/core` in the browser: the native commands the web version has. */
import * as store from '../files/store';

type Handler<T> = (message: T) => void;

export class Channel<T = unknown> {
  onmessage: Handler<T>;
  constructor(onmessage: Handler<T> = () => undefined) {
    this.onmessage = onmessage;
  }
}

/** The only resources here are watchers. */
export class Resource {
  constructor(readonly rid: number) {}
  async close() {
    store.unwatch(this.rid);
  }
}

/** The app icon the user picked (src/app/appIcon.ts) is the tab's icon here, kept for the next visit. */
const ICON_KEY = 'carbon:web-app-icon';
const favicon = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
const standardIcon = favicon?.href;
function showIcon(dataUrl: string | null) {
  if (favicon && standardIcon) favicon.href = dataUrl ?? standardIcon;
}
showIcon(localStorage.getItem(ICON_KEY));

async function setAppIcon(png: Uint8Array<ArrayBuffer>) {
  if (!png.length) {
    localStorage.removeItem(ICON_KEY);
    return showIcon(null);
  }
  const url: string = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(new Blob([png], { type: 'image/png' }));
  });
  localStorage.setItem(ICON_KEY, url);
  showIcon(url);
}

interface Options {
  headers: Record<string, string>;
}

const commands: Record<string, (args: any, options?: Options) => unknown> = {
  scan_folder: ({ path }) => store.scan(path),
  // No trash here: platform.ts has the app say so before it asks for this.
  trash_path: ({ path }) => store.remove(path),
  write_note: (bytes, options) => store.write(decodeURIComponent(options!.headers.path), bytes, 'new' in options!.headers),
  rename_item: ({ from, to }) => store.rename(from, to),
  watch_path: ({ path, onChange }) => store.watch(path, (events) => onChange.onmessage(events)),
  launch_milestones: () => undefined,
  set_app_icon: setAppIcon,
};

export async function invoke<T>(command: string, args: Record<string, unknown> | Uint8Array = {}, options?: Options): Promise<T> {
  const run = commands[command];
  if (!run) throw new Error(`Not available in the web version (${command})`);
  return (await run(args, options)) as T;
}
