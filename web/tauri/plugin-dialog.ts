/** `@tauri-apps/plugin-dialog` in the browser: its file picker, and downloads for saving. */
import type { OpenDialogOptions, SaveDialogOptions } from '@tauri-apps/plugin-dialog';
import { downloadPath, pathFor } from '../files/outside';
import { pickFiles } from '../files/transfer';

export async function open(options: OpenDialogOptions = {}): Promise<string[] | null> {
  const files = await pickFiles({ multiple: options.multiple, extensions: options.filters?.flatMap((f) => f.extensions) });
  return files.length ? files.map(pathFor) : null;
}

/** The browser decides where downloads go, so there is nothing to ask. */
export async function save({ defaultPath = 'Untitled' }: SaveDialogOptions = {}): Promise<string | null> {
  return downloadPath(defaultPath.slice(defaultPath.lastIndexOf('/') + 1));
}
