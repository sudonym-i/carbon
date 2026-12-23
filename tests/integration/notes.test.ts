import { describe, expect, it } from 'vitest';
import { bootApp, until } from '../support/app';

const files = { '/n/a.typ': '= A\n', '/n/b.typ': '= B\n', '/n/sub/c.typ': '= C\n' };

describe('notes', () => {
  it('autosaves after typing (debounced) and reports status', async () => {
    const app = await bootApp({ folder: '/n', files });
    app.type('hello');
    expect(app.state.saveStatus.get()).toBe('Saving…');
    expect(app.fake.fs.readText('/n/a.typ')).toBe('= A\n');
    await until(() => app.fake.fs.readText('/n/a.typ') === '= A\nhello', { message: 'autosave' });
    expect(app.state.saveStatus.get()).toBe('Saved');
  });

  it('switching notes flushes a pending save immediately', async () => {
    const app = await bootApp({ folder: '/n', files });
    app.type('x');
    await app.notes.openNote('b.typ');
    expect(app.fake.fs.readText('/n/a.typ')).toBe('= A\nx');
  });

  it('keeps undo history per note across switches', async () => {
    const app = await bootApp({ folder: '/n', files });
    app.type('1');
    await app.notes.openNote('b.typ');
    await app.notes.openNote('a.typ');
    expect(app.view().state.doc.toString()).toBe('= A\n1');
    const { undo } = await import('@codemirror/commands');
    undo(app.view());
    expect(app.view().state.doc.toString()).toBe('= A\n');
  });

  it('tabs: open, new, close, restore after relaunch', async () => {
    const app = await bootApp({ folder: '/n', files });
    await app.notes.newTab();
    await app.notes.openNote('sub/c.typ');
    expect(app.state.tabs.get().map((t) => t.path)).toEqual(['a.typ', 'sub/c.typ']);
    // Opening an already open note switches to its tab.
    await app.notes.openNote('a.typ');
    expect(app.state.tabs.get()).toHaveLength(2);

    const saved = localStorage.getItem('carbon:tabs:/n')!;
    const relaunched = await bootApp({ folder: '/n', files, store: { 'tabs:/n': saved } });
    expect(relaunched.state.tabs.get().map((t) => t.path)).toEqual(['a.typ', 'sub/c.typ']);
    expect(relaunched.state.current.get()).toBe('a.typ');
  });

  it('closing the last tab leaves an empty tab', async () => {
    const app = await bootApp({ folder: '/n', files });
    await app.notes.closeTab();
    expect(app.state.tabs.get().map((t) => t.path)).toEqual([null]);
    expect(app.state.current.get()).toBeNull();
  });

  it('restored tabs drop notes that no longer exist', async () => {
    const app = await bootApp({ folder: '/n', files, store: { 'tabs:/n': JSON.stringify({ paths: ['gone.typ', 'b.typ', 'b.typ'], active: 1 }) } });
    expect(app.state.tabs.get().map((t) => t.path)).toEqual(['b.typ']);
  });

  it('an empty folder creates an Untitled note', async () => {
    const app = await bootApp({ folder: '/empty', files: { '/empty/.keep': '' } });
    await until(() => app.state.current.get());
    expect(app.state.current.get()).toBe('Untitled.typ');
    expect(app.fake.fs.readText('/empty/Untitled.typ')).toBe('= Untitled\n\n');
  });

  it('newNote picks a free Untitled name in a new tab', async () => {
    const app = await bootApp({ folder: '/n', files: { ...files, '/n/Untitled.typ': '' } });
    await app.notes.newNote();
    expect(app.state.current.get()).toBe('Untitled 1.typ');
    expect(app.state.tabs.get()).toHaveLength(2);
  });

  it('rename keeps the note in its folder, carries the template choice, rejects clashes', async () => {
    const app = await bootApp({ folder: '/n', files, store: { 'template:sub/c.typ:/n': 'book' } });
    await app.notes.openNote('sub/c.typ');
    expect(await app.notes.renameCurrent('Renamed')).toBe('Renamed');
    expect(app.fake.fs.exists('/n/sub/Renamed.typ')).toBe(true);
    expect(app.fake.fs.exists('/n/sub/c.typ')).toBe(false);
    expect(localStorage.getItem('carbon:template:sub/Renamed.typ:/n')).toBe('book');
    expect(app.state.tabs.get().some((t) => t.path === 'sub/Renamed.typ')).toBe(true);

    await app.notes.openNote('a.typ');
    expect(await app.notes.renameCurrent('b')).toBe('a');
    expect(app.toasts().join()).toMatch(/already exists/);
    expect(await app.notes.renameCurrent('bad/:name')).toBe('badname');
  });

  it('delete asks first and closes the tab', async () => {
    const app = await bootApp({ folder: '/n', files });
    const done = app.notes.deleteCurrent();
    const dlg = await until(() => document.querySelector('dialog'));
    expect(dlg.textContent).toMatch(/Delete “a”\?/);
    (dlg as HTMLDialogElement).close('ok');
    await done;
    expect(app.fake.fs.exists('/n/a.typ')).toBe(false);
    expect(app.state.files.get()).toEqual(['b.typ', 'sub/c.typ']);
    expect(app.state.tabs.get().some((t) => t.path === 'a.typ')).toBe(false);
  });

  it('cancelled delete keeps the note', async () => {
    const app = await bootApp({ folder: '/n', files });
    const done = app.notes.deleteCurrent();
    ((await until(() => document.querySelector('dialog'))) as HTMLDialogElement).close('cancel');
    await done;
    expect(app.fake.fs.exists('/n/a.typ')).toBe(true);
  });

  it('single-file mode refuses folder actions with a toast', async () => {
    const app = await bootApp({ file: '/n/a.typ', files });
    await app.notes.newNote();
    expect(app.toasts().join()).toMatch(/Open a folder to create notes/);
  });

  it('a failed save is reported', async () => {
    const app = await bootApp({ folder: '/n', files });
    const write = app.fake.fs.write.bind(app.fake.fs);
    app.fake.fs.write = () => {
      throw new Error('Permission denied (os error 13)');
    };
    app.type('x');
    await until(() => app.state.saveStatus.get() === 'Save failed');
    expect(app.toasts().join()).toMatch(/Could not save note.*Permission denied/);
    app.fake.fs.write = write;
  });

  it('a save that failed is made up for on the next switch', async () => {
    const app = await bootApp({ folder: '/n', files });
    const write = app.fake.fs.write.bind(app.fake.fs);
    app.fake.fs.write = () => {
      throw new Error('No space left on device');
    };
    app.type('x');
    await until(() => app.state.saveStatus.get() === 'Save failed');
    expect(await app.notes.saveBeforeQuit()).toBe(false);
    expect(await app.notes.saveBeforeQuit()).toBe(true); // told once: the user may leave
    app.fake.fs.write = write;
    await app.notes.openNote('b.typ');
    expect(app.fake.fs.readText('/n/a.typ')).toBe('= A\nx');
  });

  it('quitting and leaving the window save at once', async () => {
    const app = await bootApp({ folder: '/n', files });
    app.type('x');
    app.fake.emit('save-before-quit', null);
    await until(() => app.fake.quits.length);
    expect(app.fake.quits).toEqual([true]);
    expect(app.fake.fs.readText('/n/a.typ')).toBe('= A\nx');
    app.type('z');
    void app.notes.flushSave();
    expect(app.fake.calls.at(-1)!.cmd).toBe('write_note'); // started at once, as a closing page needs
    await app.notes.flushSave();
    app.type('y');
    window.dispatchEvent(new Event('blur'));
    await app.notes.flushSave();
    expect(app.fake.fs.readText('/n/a.typ')).toBe('= A\nxzy');
  });

  it.each(['rename', 'move'])('typing during a %s goes to the new path', async (how) => {
    const app = await bootApp({ folder: '/n', files });
    await app.notes.openNote('a.typ');
    const v = app.state.vault.get()!;
    const rename = v.rename.bind(v);
    const wait = () => new Promise((r) => setTimeout(r, 20));
    v.rename = async (from, to) => {
      await wait();
      await rename(from, to);
    };
    const done = how === 'rename' ? app.notes.renameCurrent('z') : app.notes.moveItem('a.typ', 'sub/');
    await new Promise((r) => setTimeout(r, 5));
    app.type('typed');
    const saved = app.notes.flushSave(); // asked for before the move is over
    await done;
    await saved;
    expect(app.fake.fs.exists('/n/a.typ')).toBe(false);
    expect(app.fake.fs.readText(how === 'rename' ? '/n/z.typ' : '/n/sub/a.typ')).toBe('= A\ntyped');
  });

  it('plain notes of different lengths can be edited in turn', async () => {
    const app = await bootApp({ folder: '/n', files: { '/n/a.typ': 'short', '/n/b.typ': 'just some plain prose\n'.repeat(5) } });
    await app.notes.openNote('b.typ');
    await app.notes.openNote('a.typ');
    app.type(' one');
    expect(app.view().state.doc.toString()).toBe('short one');
  });
});

describe('outside changes', () => {
  it('an outside edit replaces the open note and can be undone', async () => {
    const app = await bootApp({ folder: '/n', files });
    app.fake.fs.externalWrite('/n/a.typ', '= A changed\n');
    await until(() => app.view().state.doc.toString() === '= A changed\n', { message: 'reload' });
    const { undo } = await import('@codemirror/commands');
    undo(app.view());
    expect(app.view().state.doc.toString()).toBe('= A\n');
  });

  it('an outside edit leaves the cursor where it was', async () => {
    const doc = 'line\n'.repeat(50);
    const app = await bootApp({ folder: '/n', files: { '/n/a.typ': doc } });
    app.view().dispatch({ selection: { anchor: 100 } });
    app.fake.fs.externalWrite('/n/a.typ', `new\n${doc}end 😀`);
    await until(() => app.view().state.doc.toString().endsWith('😀'));
    // Text before and after changed, so they are one stretch around the cursor; then only after it.
    app.view().dispatch({ selection: { anchor: 100 } });
    app.fake.fs.externalWrite('/n/a.typ', `new\n${doc}end 😁`);
    await until(() => app.view().state.doc.toString().endsWith('😁'));
    expect(app.view().state.selection.main.head).toBe(100);
  });

  it('our own writes do not bounce back', async () => {
    const app = await bootApp({ folder: '/n', files });
    app.type('mine');
    await until(() => app.fake.fs.readText('/n/a.typ').endsWith('mine'));
    await new Promise((r) => setTimeout(r, 50));
    expect(app.view().state.doc.toString()).toBe('= A\nmine');
  });

  it('unsaved typing wins over a concurrent outside edit', async () => {
    const app = await bootApp({ folder: '/n', files });
    app.type('typing');
    app.fake.fs.externalWrite('/n/a.typ', 'outside');
    await until(() => app.fake.fs.readText('/n/a.typ') === '= A\ntyping', { message: 'our save' });
    expect(app.view().state.doc.toString()).toBe('= A\ntyping');
  });

  it('a new file appears in the list; a deleted open note closes with a toast', async () => {
    const app = await bootApp({ folder: '/n', files });
    await app.notes.newTab();
    await app.notes.openNote('b.typ');
    app.fake.fs.externalWrite('/n/new.typ', '= New');
    await until(() => app.state.files.get().includes('new.typ'));
    app.fake.fs.externalRemove('/n/b.typ');
    await until(() => !app.state.tabs.get().some((t) => t.path === 'b.typ'), { message: 'tab closed' });
    expect(app.toasts().join()).toMatch(/was deleted or moved outside Carbon/);
  });

  it('deleting the open folder is reported once, without an unhandled error', async () => {
    const app = await bootApp({ folder: '/n', files });
    app.fake.fs.externalRemove('/n');
    await until(() => app.toasts().some((t) => t.includes('“n” is no longer available')), { message: 'toast' });
    await new Promise((r) => setTimeout(r, 50));
    expect(app.toasts().filter((t) => t.includes('no longer available'))).toHaveLength(1);
    expect(app.state.current.get()).toBe('a.typ'); // the open note stays open
  });

  it('switching vaults stops the old watcher', async () => {
    const app = await bootApp({ folder: '/n', files: { ...files, '/m/x.typ': '' } });
    await until(() => app.fake.fs.watcherCount === 1);
    app.fake.dialog.open.push('/m');
    await app.vaults.openFolder();
    await until(() => app.fake.fs.watcherCount === 1 && app.state.vault.get()?.root === '/m');
  });
});
