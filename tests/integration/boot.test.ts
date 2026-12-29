import { describe, expect, it } from 'vitest';
import { bootApp } from '../support/app';

describe('boot', () => {
  it('shows the start screen without a last folder', async () => {
    const app = await bootApp();
    expect(app.state.vault.get()).toBeNull();
    expect(app.fake.unknown).toEqual([]);
  });

  it('reopens the last folder and its first note', async () => {
    const app = await bootApp({ folder: '/notes', files: { '/notes/b.typ': '= B', '/notes/a.typ': '= A\n\nHello' } });
    expect(app.state.files.get()).toEqual(['a.typ', 'b.typ']);
    expect(app.state.current.get()).toBe('a.typ');
    expect(app.view().state.doc.toString()).toBe('= A\n\nHello');
    expect(app.fake.unknown).toEqual([]);
  });

  const files = { '/notes/a.typ': '= A', '/notes/b.typ': '= B', '/other/c.typ': '= C' };
  const reads = (app: Awaited<ReturnType<typeof bootApp>>) => app.fake.calls.filter((c) => /read_file|read_text_file|scan_folder|exists|stat$/.test(c.cmd)).map((c) => c.cmd);

  it('gets everything for the last note in one call', async () => {
    const app = await bootApp({ folder: '/notes', files, store: { 'tabs:/notes': JSON.stringify({ paths: ['a.typ', 'b.typ'], active: 1 }) } });
    expect(app.view().state.doc.toString()).toBe('= B');
    expect(reads(app)).toEqual([]);
  });

  it('does not show what it read at launch for a note opened later', async () => {
    const app = await bootApp({ folder: '/notes', files, store: { 'tabs:/notes': JSON.stringify({ paths: [null], active: 0 }), 'last:/notes': 'a.typ' } });
    expect(app.state.current.get()).toBeNull();
    app.fake.fs.write('/notes/a.typ', '= A, edited since');
    await app.notes.openNote('a.typ');
    expect(app.view().state.doc.toString()).toBe('= A, edited since');
  });

  it('a file the OS starts it with wins over the last folder', async () => {
    const app = await bootApp({ folder: '/notes', files, opened: ['/other/c.typ'] });
    expect(app.state.vault.get()?.kind).toBe('file');
    expect(app.view().state.doc.toString()).toBe('= C');
  });

  it('a folder the OS starts it with opens', async () => {
    const app = await bootApp({ files, opened: ['/other'] });
    expect(app.state.files.get()).toEqual(['c.typ']);
  });

  it('shows the start screen when the last folder is gone', async () => {
    const app = await bootApp({ files, store: { 'last-vault': JSON.stringify({ kind: 'folder', path: '/gone' }) } });
    expect(app.state.vault.get()).toBeNull();
    expect(app.toasts()).toEqual([]);
  });
});
