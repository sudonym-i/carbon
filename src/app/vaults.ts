import { FolderVault } from '../vault';
import { loadVault } from './notes';
import { toast } from './ui';

export async function openFolder() {
  if (!FolderVault.supported()) {
    toast('Opening a folder needs the File System Access API (Chrome, Edge, Arc…). Notes are stored in this browser instead.', {
      kind: 'error',
      title: 'Folders are not supported here',
    });
    return;
  }
  try {
    await loadVault(await FolderVault.pick());
  } catch (e) {
    if ((e as Error).name !== 'AbortError') toast((e as Error).message, { kind: 'error', title: 'Could not open folder' });
  }
}
