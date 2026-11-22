import { describe, expect, it } from 'vitest';
import { bootApp, until } from '../support/app';

const files = { '/n/a.typ': '= A\n', '/n/sub/c.typ': '= C\n', '/n/sub/deep/d.typ': '= D\n', '/n/empty/.keep': '' };

const panel = () => document.querySelector<HTMLElement>('#panel-files')!;
const row = (sel: string) => panel().querySelector<HTMLElement>(sel)!;

function rightClick(el: Element) {
  el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 20, clientY: 20 }));
}
const menuItems = () => [...document.querySelectorAll<HTMLElement>('.menu [role="menuitem"]')].map((b) => b.textContent);
function choose(label: string) {
  const item = [...document.querySelectorAll<HTMLElement>('.menu [role="menuitem"]')].find((b) => b.textContent === label);
  if (!item) throw new Error(`No menu item “${label}” in ${menuItems().join(', ')}`);
  item.click();
}
async function typeName(name: string, key = 'Enter') {
  const input = await until(() => panel().querySelector<HTMLInputElement>('.tree-input'));
  input.value = name;
  input.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
}
async function confirm(ok: boolean) {
  const dlg = (await until(() => document.querySelector('dialog'))) as HTMLDialogElement;
  const text = dlg.textContent;
  dlg.close(ok ? 'ok' : 'cancel');
  return text;
}

describe('file tree', () => {
  it('shows folders without notes', async () => {
    const app = await bootApp({ folder: '/n', files });
    expect(app.state.folders.get()).toEqual(['empty', 'sub', 'sub/deep']);
    expect(row('[data-dir="empty"]').textContent).toBe('empty');
  });

  it('right-click offers new note / folder, plus delete for what was clicked', async () => {
    await bootApp({ folder: '/n', files });
    rightClick(panel());
    expect(menuItems()).toEqual(['New note', 'New folder']);
    rightClick(row('[data-path="a.typ"]'));
    expect(menuItems()).toEqual(['New note', 'New folder', 'Delete note']);
    rightClick(row('[data-dir="sub"]'));
    expect(menuItems()).toEqual(['New note', 'New folder', 'Delete folder']);
    expect(document.querySelectorAll('.menu')).toHaveLength(1);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(document.querySelector('.menu')).toBeNull();
  });

  it('creates a note in the folder that was right-clicked and opens it in a new tab', async () => {
    const app = await bootApp({ folder: '/n', files });
    rightClick(row('[data-dir="sub"]'));
    choose('New note');
    await typeName('Fresh.typ');
    await until(() => app.state.current.get() === 'sub/Fresh.typ', { message: 'new note to open' });
    expect(app.fake.fs.readText('/n/sub/Fresh.typ')).toBe('= Fresh\n\n');
    expect(app.state.tabs.get().map((t) => t.path)).toEqual(['a.typ', 'sub/Fresh.typ']);
    expect(row('[data-path="sub/Fresh.typ"]').classList.contains('active')).toBe(true);
  });

  it('right-clicking a note creates the new note next to it', async () => {
    const app = await bootApp({ folder: '/n', files });
    rightClick(row('[data-path="sub/deep/d.typ"]'));
    choose('New note');
    await typeName('Sibling');
    await until(() => app.state.current.get() === 'sub/deep/Sibling.typ');
  });

  it('creates folders, including in an empty folder; they show up right away', async () => {
    const app = await bootApp({ folder: '/n', files });
    rightClick(row('[data-dir="empty"]'));
    choose('New folder');
    await typeName('inner');
    await until(() => app.state.folders.get().includes('empty/inner'));
    expect(app.fake.fs.isDir('/n/empty/inner')).toBe(true);
    expect(row('[data-dir="empty/inner"]')).toBeTruthy();

    rightClick(panel());
    choose('New folder');
    await typeName('top');
    await until(() => app.fake.fs.isDir('/n/top'));
  });

  it('Escape or an empty name creates nothing; clashes and bad names are refused', async () => {
    const app = await bootApp({ folder: '/n', files });
    rightClick(panel());
    choose('New note');
    await typeName('Nope', 'Escape');
    expect(app.fake.fs.exists('/n/Nope.typ')).toBe(false);
    expect(panel().querySelector('.tree-input')).toBeNull();

    rightClick(panel());
    choose('New note');
    await typeName('   ');
    expect(app.state.files.get()).toEqual(['a.typ', 'sub/c.typ', 'sub/deep/d.typ']);

    expect(await app.notes.createNoteIn('', 'a')).toBe('');
    expect(app.toasts().join()).toMatch(/“a\.typ” already exists/);
    expect(await app.notes.createFolder('', 'sub')).toBe('');
    expect(app.toasts().join()).toMatch(/“sub” already exists/);
    expect(await app.notes.createFolder('', '.hidden')).toBe('');
    expect(app.fake.fs.exists('/n/.hidden')).toBe(false);
    expect(await app.notes.createFolder('', 'a/b')).toBe('ab');
  });

  it('a re-render while typing keeps the half-typed name', async () => {
    const app = await bootApp({ folder: '/n', files });
    rightClick(row('[data-dir="sub"]'));
    choose('New folder');
    const input = await until(() => panel().querySelector<HTMLInputElement>('.tree-input'));
    input.value = 'half';
    app.fake.fs.externalWrite('/n/other.typ', '= Other\n');
    await until(() => app.state.files.get().includes('other.typ'));
    expect(panel().querySelector<HTMLInputElement>('.tree-input')?.value).toBe('half');
  });

  it('deletes a note from the menu after asking', async () => {
    const app = await bootApp({ folder: '/n', files });
    await app.notes.openNote('sub/c.typ');
    rightClick(row('[data-path="sub/c.typ"]'));
    choose('Delete note');
    expect(await confirm(true)).toMatch(/Delete “c”\?/);
    await until(() => !app.fake.fs.exists('/n/sub/c.typ'));
    await until(() => !app.state.tabs.get().some((t) => t.path === 'sub/c.typ'));
    expect(app.fake.fs.exists('/n/a.typ')).toBe(true);
  });

  it('deleting a folder removes everything in it and closes its notes', async () => {
    const app = await bootApp({ folder: '/n', files });
    await app.notes.newTab();
    await app.notes.openNote('sub/deep/d.typ');
    app.type('unsaved');
    rightClick(row('[data-dir="sub"]'));
    choose('Delete folder');
    expect(await confirm(true)).toMatch(/Delete “sub”\?.*the 2 notes in it/);
    await until(() => !app.fake.fs.exists('/n/sub'), { message: 'folder deleted' });
    await until(() => app.state.tabs.get().every((t) => !t.path?.startsWith('sub/')));
    expect(app.state.folders.get()).toEqual(['empty']);
    expect(app.state.files.get()).toEqual(['a.typ']);
    // The pending autosave must not bring the note back.
    await new Promise((r) => setTimeout(r, 600));
    expect(app.fake.fs.exists('/n/sub/deep/d.typ')).toBe(false);
    expect(app.toasts().join()).not.toMatch(/deleted or moved outside Carbon/);
  });

  it('a cancelled folder delete keeps it', async () => {
    const app = await bootApp({ folder: '/n', files });
    rightClick(row('[data-dir="empty"]'));
    choose('Delete folder');
    expect(await confirm(false)).toMatch(/This folder and everything in it/);
    await new Promise((r) => setTimeout(r, 20));
    expect(app.fake.fs.isDir('/n/empty')).toBe(true);
  });

  it('single-file mode refuses with a toast', async () => {
    const app = await bootApp({ file: '/n/a.typ', files });
    rightClick(panel());
    choose('New folder');
    await typeName('x');
    await until(() => app.toasts().join().includes('Open a folder to create folders'));
    expect(app.fake.fs.exists('/n/x')).toBe(false);
  });
});
