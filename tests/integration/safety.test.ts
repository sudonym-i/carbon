/**
 * Ways to lose or damage a note that a kinder disk than the real one hides:
 * names that differ only in case or accents, a full disk, text that is not
 * UTF-8, Windows line endings, and notes deleted while being edited.
 */
import { describe, expect, it } from 'vitest';
import { bootApp, until } from '../support/app';

const FULL = 'Could not write the note: No space left on device (os error 28)';
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const list = (fs: { files: Map<string, unknown> }) => [...fs.files.keys()].sort();

describe('names the disk cannot tell apart', () => {
  const files = { '/n/a.typ': '= A\n', '/n/b.typ': '= B\n', ['/n/Café.typ'.normalize('NFD')]: '= Café\n' };

  it.each([['B'], ['Café'.normalize('NFC')], ['CAFÉ']])('renaming to “%s” does not replace the note called that', async (name) => {
    const app = await bootApp({ folder: '/n', files });
    await app.notes.openNote('a.typ');
    expect(await app.notes.renameCurrent(name)).toBe('a');
    expect(app.toasts().join()).toMatch(/already exists/);
    expect(app.fake.fs.readText('/n/a.typ')).toBe('= A\n');
    expect(app.fake.fs.readText('/n/b.typ')).toBe('= B\n');
    expect(app.fake.fs.readText('/n/Café.typ')).toBe('= Café\n');
  });

  it('a note can still be renamed to its own name in another case', async () => {
    const app = await bootApp({ folder: '/n', files });
    await app.notes.openNote('a.typ');
    expect(await app.notes.renameCurrent('A')).toBe('A');
    expect(list(app.fake.fs)).toContain('/n/A.typ');
    expect(app.state.current.get()).toBe('A.typ');
    app.type('x');
    await app.notes.flushSave();
    expect(app.fake.fs.readText('/n/A.typ')).toBe('= A\nx');
  });

  it('where the disk can tell them apart, both names can be used', async () => {
    const app = await bootApp({ folder: '/n', files });
    app.fake.fs.caseSensitive = true;
    await app.notes.openNote('a.typ');
    expect(await app.notes.renameCurrent('B')).toBe('B');
    expect(app.fake.fs.readText('/n/b.typ')).toBe('= B\n');
    expect(app.fake.fs.readText('/n/B.typ')).toBe('= A\n');
  });

  it('a file that is not in the list is not replaced either', async () => {
    const app = await bootApp({ folder: '/n', files });
    app.fake.fs.watchDelayOverride = 1e6; // made by another program just now
    app.fake.fs.externalWrite('/n/new.typ', 'theirs');
    await app.notes.openNote('a.typ');
    expect(await app.notes.renameCurrent('new')).toBe('a');
    expect(app.fake.fs.readText('/n/new.typ')).toBe('theirs');
    await app.notes.createNote('new');
    expect(app.fake.fs.readText('/n/new.typ')).toBe('theirs');
  });

  it('⌘N next to “untitled” makes a new note', async () => {
    const app = await bootApp({ folder: '/n', files: { '/n/untitled.typ': 'mine' } });
    await app.notes.newNote();
    expect(app.fake.fs.readText('/n/untitled.typ')).toBe('mine');
    expect(app.state.current.get()).toBe('Untitled 1.typ');
  });

  it('creating a note that exists in another case opens that one, as itself', async () => {
    const app = await bootApp({ folder: '/n', files: { '/n/a.typ': '= A\n', '/n/Sub/Plan.typ': 'mine' } });
    expect(await app.notes.createNote('sub/plan')).toBe('Sub/Plan.typ');
    expect(app.fake.fs.readText('/n/Sub/Plan.typ')).toBe('mine');
    expect(app.state.current.get()).toBe('Sub/Plan.typ');
  });

  it('says so when a new note cannot be written', async () => {
    const app = await bootApp({ folder: '/n', files });
    app.fake.fail = (cmd) => cmd === 'write_note' && FULL;
    expect(await app.notes.createNote('new')).toBe('');
    await app.notes.newNote();
    expect(app.toasts().filter((t) => /Could not create note.*No space left/.test(t))).toHaveLength(1);
    expect(document.querySelector('.tab-rename')).toBeNull();
  });

  it.each(['.hidden', 'sub/.hidden', '../out', 'a//b', '/'])('does not create “%s”, which the file tree could not show', async (name) => {
    const app = await bootApp({ folder: '/n', files });
    const before = list(app.fake.fs);
    expect(await app.notes.createNote(name)).toBe('');
    expect(app.toasts().join()).toMatch(/Could not create note/);
    expect(list(app.fake.fs)).toEqual(before);
  });
});

describe('leaving a folder with edits that cannot be saved', () => {
  const files = { '/n/a.typ': '= A\n', '/m/x.typ': '= X\n' };

  it('stays, says so, and goes on when asked again', async () => {
    const app = await bootApp({ folder: '/n', files });
    app.fake.fail = (cmd) => cmd === 'write_note' && FULL;
    app.type('precious');
    app.fake.dialog.open.push('/m', '/m');
    await app.vaults.openFolder();
    expect(app.state.vault.get()?.root).toBe('/n');
    expect(app.view().state.doc.toString()).toBe('= A\nprecious');
    expect(app.toasts().join()).toMatch(/could not be saved/);
    await app.vaults.openFolder();
    expect(app.state.vault.get()?.root).toBe('/m');
    expect(app.fake.fs.readText('/m/x.typ')).toBe('= X\n');
  });

  it('nothing is lost when the disk has room again', async () => {
    const app = await bootApp({ folder: '/n', files });
    app.fake.fail = (cmd) => cmd === 'write_note' && FULL;
    app.type('precious');
    app.fake.dialog.open.push('/m', '/m');
    await app.vaults.openFolder();
    app.fake.fail = null;
    await app.vaults.openFolder();
    expect(app.state.vault.get()?.root).toBe('/m');
    expect(app.fake.fs.readText('/n/a.typ')).toBe('= A\nprecious');
  });

  it('leaves only what it told about: not what was typed since, nor for a switch asked for before that', async () => {
    const app = await bootApp({ folder: '/n', files: { '/n/a.typ': '= A\n', '/m/b.typ': '' } });
    const { FolderVault } = await import('../../src/vault');
    const leave = () => app.notes.loadVault(new FolderVault('/m')).catch(() => 'refused');
    app.fake.fail = (cmd) => cmd === 'write_note' && FULL;
    app.type('one');
    expect(await Promise.all([leave(), leave()])).toEqual(['refused', 'refused']);
    expect(await app.notes.saveBeforeQuit()).toBe(false);
    app.type('two');
    expect(await leave()).toBe('refused');
    expect(await app.notes.saveBeforeQuit()).toBe(false);
    expect(app.view().state.doc.toString()).toBe('= A\nonetwo');
    expect(await app.notes.saveBeforeQuit()).toBe(true);
    expect(await leave()).toBe(true);
  });

  it('closing the folder works the same way, and the next launch still opens it', async () => {
    const app = await bootApp({ folder: '/n', files });
    app.fake.fail = (cmd) => cmd === 'write_note' && FULL;
    app.type('precious');
    await app.vaults.closeVault();
    expect(app.state.vault.get()?.root).toBe('/n');
    expect(app.toasts().join()).toMatch(/could not be saved/);
    expect(localStorage.getItem('carbon:last-vault')).toContain('/n');
    await app.vaults.closeVault();
    expect(app.state.vault.get()).toBeNull();
  });
});

describe('text as it is on disk', () => {
  const bytes = (...b: number[]) => new Uint8Array(b);
  // “= Café” in Latin-1.
  const latin1 = bytes(0x3d, 0x20, 0x43, 0x61, 0x66, 0xe9);

  it.each(['folder', 'file'] as const)('a note that is not UTF-8 is not opened, and not touched (%s)', async (kind) => {
    const app = await bootApp({ [kind]: kind === 'folder' ? '/n' : '/n/a.typ', files: { '/n/a.typ': latin1 } });
    await until(() => app.toasts().some((t) => /not UTF-8/.test(t)), { message: 'toast' });
    expect(app.state.current.get()).toBeNull();
    await app.notes.flushSave();
    expect([...app.fake.fs.read('/n/a.typ')]).toEqual([...latin1]);
  });

  it.each([
    ['Windows line endings', '= A\r\n\r\ntext\r\n', '= A\n\ntext\n', '= A\r\n\r\ntext\r\nnew\r\nend'],
    ['a byte order mark', '\ufeff= A\n', '= A\n', '\ufeff= A\nnew\nend'],
    ['both', '\ufeff= A\r\n', '= A\n', '\ufeff= A\r\nnew\r\nend'],
    ['plain', '= A\n', '= A\n', '= A\nnew\nend'],
  ])('keeps %s', async (_what, disk, shown, saved) => {
    const raw = (app: Awaited<ReturnType<typeof bootApp>>, p: string) => new TextDecoder('utf-8', { ignoreBOM: true }).decode(app.fake.fs.read(p));
    // Read at launch, and read later.
    const app = await bootApp({ folder: '/n', files: { '/n/a.typ': disk, '/n/b.typ': disk } });
    for (const note of ['a.typ', 'b.typ']) {
      await app.notes.openNote(note);
      expect(app.view().state.doc.toString()).toBe(shown);
      app.type('new\nend');
      await app.notes.flushSave();
      expect(raw(app, `/n/${note}`)).toBe(saved);
    }
    // Also under a new name, and after our own write was reported back.
    await wait(20);
    await app.notes.renameCurrent('c');
    app.type('!');
    await app.notes.flushSave();
    expect(raw(app, '/n/c.typ')).toBe(`${saved}!`);
    expect(app.view().state.doc.toString()).toBe(`${shown}new\nend!`);
  });
});

describe('a note deleted outside while it is being edited', () => {
  it('stays open, and is saved again', async () => {
    const app = await bootApp({ folder: '/n', files: { '/n/a.typ': '= A\n', '/n/b.typ': '' } });
    let broken = true;
    app.fake.fail = (cmd) => broken && cmd === 'write_note' && FULL;
    app.type('precious');
    app.fake.fs.externalRemove('/n/b.typ'); // not open: makes Carbon list the folder again
    app.fake.fs.externalRemove('/n/a.typ');
    await until(() => !app.state.files.get().length, { message: 'the deletion to be noticed' });
    await wait(250); // events that come in during a pass wait for the next one
    expect(app.state.current.get()).toBe('a.typ');
    expect(app.view().state.doc.toString()).toBe('= A\nprecious');
    broken = false;
    expect(await app.notes.flushSave()).toBe(true);
    expect(app.fake.fs.readText('/n/a.typ')).toBe('= A\nprecious');
    await until(() => app.state.files.get().includes('a.typ'), { message: 'the note to be listed again' });
    expect(app.state.tabs.get().map((t) => t.path)).toEqual(['a.typ']);
  });
});
