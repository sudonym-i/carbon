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
    const app = await bootApp({ folder: '/n', files, store: { 'template:sub/c.typ:/n': 'article' } });
    await app.notes.openNote('sub/c.typ');
    expect(await app.notes.renameCurrent('Renamed')).toBe('Renamed');
    expect(app.fake.fs.exists('/n/sub/Renamed.typ')).toBe(true);
    expect(app.fake.fs.exists('/n/sub/c.typ')).toBe(false);
    expect(localStorage.getItem('carbon:template:sub/Renamed.typ:/n')).toBe('article');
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
