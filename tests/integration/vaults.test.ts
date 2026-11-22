import { describe, expect, it } from 'vitest';
import { bootApp, until } from '../support/app';
import { FileVault, FolderVault } from '../../src/vault';

const NOTES = {
  '/notes/a.typ': '= A',
  '/notes/sub/deep/c.typ': '= C',
  '/notes/.hidden/x.typ': 'hidden',
  '/notes/node_modules/y.typ': 'dep',
  '/notes/readme.md': 'not typst',
  '/notes/assets/pic.png': new Uint8Array([1, 2, 3]),
};

describe('FolderVault on the fake disk', () => {
  it('lists .typ files recursively, skipping dotfolders and node_modules', async () => {
    const app = await bootApp({ folder: '/notes', files: NOTES });
    expect(app.state.files.get()).toEqual(['a.typ', 'sub/deep/c.typ']);
  });

  it('writes create parent folders; bytes round-trip; rename moves across folders', async () => {
    await bootApp({ files: NOTES });
    const v = new FolderVault('/notes');
    await v.write('new/dir/n.typ', 'x');
    expect(await v.read('new/dir/n.typ')).toBe('x');
    await v.writeBytes('assets/b.bin', new Uint8Array([9]));
    expect([...(await v.readBytes('assets/b.bin'))]).toEqual([9]);
    await v.rename('a.typ', 'moved/a.typ');
    expect(await v.exists('a.typ')).toBe(false);
    expect(await v.read('moved/a.typ')).toBe('= A');
  });

  it('FileVault only exposes its own file', async () => {
    await bootApp({ files: NOTES });
    const v = new FileVault('/notes/a.typ');
    expect(await v.list()).toEqual(['a.typ']);
    await expect(v.read('sub/deep/c.typ')).rejects.toThrow(/Only the opened file/);
    await expect(v.rename()).rejects.toThrow(/Open the folder/);
    await expect(v.writeBytes()).rejects.toThrow(/Open the folder/);
    expect(await v.exists('nope.png')).toBe(false);
  });
});

describe('opening folders and files', () => {
  it('open folder via dialog → recent list and last-vault', async () => {
    const app = await bootApp({ files: NOTES });
    app.fake.dialog.open.push('/notes');
    await app.vaults.openFolder();
    expect(app.state.vault.get()?.root).toBe('/notes');
    expect(app.vaults.recent.get()[0]).toEqual({ kind: 'folder', path: '/notes' });
    expect(JSON.parse(localStorage.getItem('carbon:last-vault')!)).toEqual({ kind: 'folder', path: '/notes' });
    expect(app.fake.dialog.asked[0]).toMatchObject({ kind: 'open', options: { directory: true } });
  });

  it('cancelled dialog changes nothing', async () => {
    const app = await bootApp({ files: NOTES });
    await app.vaults.openFolder();
    expect(app.state.vault.get()).toBeNull();
  });

  it('a single file opens in a FileVault', async () => {
    const app = await bootApp({ files: NOTES });
    app.fake.dialog.open.push('/notes/sub/deep/c.typ');
    await app.vaults.openFile();
    expect(app.state.vault.get()?.kind).toBe('file');
    expect(app.state.current.get()).toBe('c.typ');
  });

  it('a file inside the open folder opens as a note, not a new vault', async () => {
    const app = await bootApp({ folder: '/notes', files: NOTES });
    const before = app.state.vault.get();
    app.fake.dialog.open.push('/notes/sub/deep/c.typ');
    await app.vaults.openFile();
    expect(app.state.vault.get()).toBe(before);
    expect(app.state.current.get()).toBe('sub/deep/c.typ');
  });

  it('recent list dedupes and is capped at 8', async () => {
    const files: Record<string, string> = {};
    for (let i = 0; i < 10; i++) files[`/v${i}/n.typ`] = 'x';
    const app = await bootApp({ files });
    for (const i of [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 3]) {
      app.fake.dialog.open.push(`/v${i}`);
      await app.vaults.openFolder();
    }
    const paths = app.vaults.recent.get().map((r) => r.path);
    expect(paths).toHaveLength(8);
    expect(paths[0]).toBe('/v3');
    expect(new Set(paths).size).toBe(8);
  });

  it('a missing recent entry is forgotten with a toast', async () => {
    const app = await bootApp({ store: { recent: JSON.stringify([{ kind: 'folder', path: '/gone' }]) } });
    await app.vaults.openRecent({ kind: 'folder', path: '/gone' });
    expect(app.vaults.recent.get()).toEqual([]);
    expect(app.toasts().join()).toMatch(/No longer there/);
  });

  it('corrupt recent / last-vault storage falls back to the start screen', async () => {
    const app = await bootApp({ store: { recent: '{nope', 'last-vault': '{nope' } });
    expect(app.vaults.recent.get()).toEqual([]);
    expect(app.state.vault.get()).toBeNull();
  });

  it('paths handed over by the OS win over the last folder', async () => {
    // Boot once to learn the fake, then simulate an `open-paths` event.
    const app = await bootApp({ folder: '/notes', files: { ...NOTES, '/other/o.typ': '= O' } });
    app.fake.openedPaths.push('/other/o.typ');
    app.fake.emit('open-paths', null);
    await until(() => app.state.vault.get()?.kind === 'file', { message: 'file vault' });
    expect(app.state.current.get()).toBe('o.typ');
  });

  it('closeVault returns to the start screen and forgets last-vault', async () => {
    const app = await bootApp({ folder: '/notes', files: NOTES });
    await app.vaults.closeVault();
    expect(app.state.vault.get()).toBeNull();
    expect(localStorage.getItem('carbon:last-vault')).toBe('');
    expect(document.querySelector<HTMLElement>('#start')!.hidden).toBe(false);
  });
});
