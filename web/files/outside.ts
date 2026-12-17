/**
 * Paths outside the notes, for app code that expects a whole disk: a picked or
 * dropped file can be read from `/picked/…`, and what is written to
 * `/downloads/…` is downloaded.
 */
import { download } from './transfer';

const PICKED = '/picked/';
const DOWNLOADS = '/downloads/';

const picked = new Map<string, File>();
let count = 0;

/** A path the file can be read from. */
export function pathFor(file: File): string {
  const path = `${PICKED}${++count}/${file.name}`;
  picked.set(path, file);
  return path;
}

/** The bytes of a picked file; null for any other path. A picked file is read once. */
export async function readPicked(path: string): Promise<Uint8Array<ArrayBuffer> | null> {
  const file = picked.get(path);
  if (!file) return null;
  picked.delete(path);
  return new Uint8Array(await file.arrayBuffer());
}

export const downloadPath = (name: string) => DOWNLOADS + name;

/** False when the path is not one to download. */
export function writeDownload(path: string, bytes: Uint8Array<ArrayBuffer>): boolean {
  if (!path.startsWith(DOWNLOADS)) return false;
  const name = path.slice(DOWNLOADS.length);
  download(name, bytes, name.endsWith('.pdf') ? 'application/pdf' : 'application/octet-stream');
  return true;
}
