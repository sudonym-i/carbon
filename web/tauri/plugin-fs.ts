/** `@tauri-apps/plugin-fs` in the browser, on the files in ../files/store.ts. */
import { readPicked, writeDownload } from '../files/outside';
import * as store from '../files/store';

export { exists, mkdir, remove, rename } from '../files/store';

export const readFile = async (path: string) => (await readPicked(path)) ?? store.read(path);
export const readTextFile = async (path: string) => new TextDecoder().decode(await readFile(path));

export async function writeFile(path: string, bytes: Uint8Array<ArrayBuffer>): Promise<void> {
  if (!writeDownload(path, bytes)) await store.write(path, bytes);
}
export const writeTextFile = (path: string, text: string) => store.write(path, new TextEncoder().encode(text));
