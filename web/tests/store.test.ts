import 'fake-indexeddb/auto';
import { describe, expect, it, vi } from 'vitest';
import * as store from '../files/store';

const bytes = (s: string) => new TextEncoder().encode(s);
const text = async (path: string) => new TextDecoder().decode(await store.read(path));
const sorted = (l: { files: string[]; folders: string[] }) => ({ files: l.files.sort(), folders: l.folders.sort() });

describe('store', () => {
  it('reads back what was written, and fails on what is not there', async () => {
    await store.write('/a/note.typ', bytes('= A'));
    expect(await text('/a/note.typ')).toBe('= A');
    expect(await store.exists('/a')).toBe(true);
    await expect(store.read('/a/gone.typ')).rejects.toThrow('No such file');
    await expect(store.read('/a')).rejects.toThrow('No such file');
  });

  it('lists notes and folders but nothing hidden, like the desktop app', async () => {
    for (const f of ['top.typ', 'a/one.typ', 'a/deep/two.typ', 'a/pic.png', 'a/LICENSE', 'looks.typ/in.typ', '.hidden.typ', '.carbon/out/x.typ', 'node_modules/x/y.typ']) await store.write(`/scan/${f}`, bytes(''));
    await store.mkdir('/scan/empty');
    await store.mkdir('/scan/v1.2');
    await store.mkdir('/scan/empty.typ');
    await store.write('/scan2/other.typ', bytes(''));
    expect(sorted(await store.scan('/scan'))).toEqual({ files: ['a/deep/two.typ', 'a/one.typ', 'looks.typ/in.typ', 'top.typ'], folders: ['a', 'a/deep', 'empty', 'empty.typ', 'looks.typ', 'v1.2'] });
  });

  it('moves a folder with everything in it, and nothing else', async () => {
    await store.write('/mv/a/one.typ', bytes('1'));
    await store.write('/mv/a/b/two.typ', bytes('2'));
    await store.write('/mv/ab.typ', bytes('3'));
    await store.rename('/mv/a', '/mv/new/a');
    expect(sorted(await store.scan('/mv'))).toEqual({ files: ['ab.typ', 'new/a/b/two.typ', 'new/a/one.typ'], folders: ['new', 'new/a', 'new/a/b'] });
    expect(await text('/mv/new/a/b/two.typ')).toBe('2');
  });

  it('replaces nothing by renaming, or by making a new note', async () => {
    await store.write('/taken/a.typ', bytes('a'));
    await store.write('/taken/b.typ', bytes('b'));
    await store.mkdir('/taken/empty');
    await expect(store.rename('/taken/a.typ', '/taken/b.typ')).rejects.toThrow('already at /taken/b.typ');
    await expect(store.rename('/taken/a.typ', '/taken/empty')).rejects.toThrow('already at /taken/empty');
    await expect(store.write('/taken/b.typ', bytes('new'), true)).rejects.toThrow('already at /taken/b.typ');
    expect([await text('/taken/a.typ'), await text('/taken/b.typ')]).toEqual(['a', 'b']);
    await store.write('/taken/deep/c.typ', bytes('c'), true);
    expect(await text('/taken/deep/c.typ')).toBe('c');
  });

  it('removes a folder with everything in it, and nothing else', async () => {
    await store.write('/rm/a/b/two.typ', bytes('2'));
    await store.write('/rm/ab.typ', bytes('3'));
    await store.remove('/rm/a');
    expect(await store.scan('/rm')).toEqual({ files: ['ab.typ'], folders: [] });
    await expect(store.remove('/rm/a')).rejects.toThrow('No such file');
  });

  it('tells watchers of a folder about changes in it', async () => {
    const seen = vi.fn();
    await store.write('/w/one.typ', bytes('1'));
    await new Promise((r) => setTimeout(r, 5));
    const id = store.watch('/w', seen);
    await store.write('/w/one.typ', bytes('2'));
    await store.write('/other/one.typ', bytes('2'));
    await vi.waitFor(() => expect(seen).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 5));
    expect(seen.mock.calls.map(([events]) => events[0].paths)).toEqual([['/w/one.typ']]);
    store.unwatch(id);
    await store.remove('/w/one.typ');
    await new Promise((r) => setTimeout(r, 5));
    expect(seen).toHaveBeenCalledTimes(1);
  });
});
