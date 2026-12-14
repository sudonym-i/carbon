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
const fm = /Mac/i.test(navigator.platform) ? 'Finder' : /Win/i.test(navigator.platform) ? 'File Explorer' : 'File Manager';

/** Drag a tree row with the pointer and drop it on `onto` (a row, or the panel for the top folder). */
function dragTo(from: Element, onto: Element) {
  const orig = document.elementFromPoint;
  document.elementFromPoint = () => onto;
  try {
    from.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, clientX: 10, clientY: 10 }));
    window.dispatchEvent(new PointerEvent('pointermove', { clientX: 30, clientY: 40 }));
    window.dispatchEvent(new PointerEvent('pointerup', { clientX: 30, clientY: 40 }));
  } finally {
    document.elementFromPoint = orig;
  }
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
    expect(menuItems()).toEqual(['New note', 'New folder', `Open in ${fm}`, 'Copy path']);
    rightClick(row('[data-path="a.typ"]'));
    expect(menuItems()).toEqual(['New note', 'New folder', `Reveal in ${fm}`, 'Copy path', 'Copy relative path', 'Delete note']);
    rightClick(row('[data-dir="sub"]'));
    expect(menuItems()).toEqual(['New note', 'New folder', `Open in ${fm}`, 'Copy path', 'Copy relative path', 'Delete folder']);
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

  it('drags a note into a folder, keeping its tab open', async () => {
    const app = await bootApp({ folder: '/n', files });
    await app.notes.openNote('a.typ');
    app.type('typed ');
    dragTo(row('[data-path="a.typ"]'), row('[data-dir="sub/deep"]'));
    await until(() => app.fake.fs.exists('/n/sub/deep/a.typ'), { message: 'note moved' });
    expect(app.fake.fs.exists('/n/a.typ')).toBe(false);
    expect(app.fake.fs.readText('/n/sub/deep/a.typ')).toMatch(/typed /);
    await until(() => app.state.current.get() === 'sub/deep/a.typ');
    expect(app.state.tabs.get().map((t) => t.path)).toEqual(['sub/deep/a.typ']);
    expect(row('[data-path="sub/deep/a.typ"]').classList.contains('active')).toBe(true);
    await new Promise((r) => setTimeout(r, 600));
    expect(app.toasts().join()).not.toMatch(/moved outside Carbon/);
  });

  it('drags a folder with its notes; dropping on a note targets its folder, on blank space the top', async () => {
    const app = await bootApp({ folder: '/n', files });
    await app.notes.openNote('sub/deep/d.typ');
    dragTo(row('[data-dir="sub"]'), row('[data-dir="empty"]'));
    await until(() => app.state.folders.get().includes('empty/sub/deep'), { message: 'folder moved' });
    expect(app.state.files.get()).toEqual(['a.typ', 'empty/sub/c.typ', 'empty/sub/deep/d.typ']);
    expect(app.state.current.get()).toBe('empty/sub/deep/d.typ');

    dragTo(row('[data-path="a.typ"]'), row('[data-path="empty/sub/c.typ"]'));
    await until(() => app.fake.fs.exists('/n/empty/sub/a.typ'));

    dragTo(row('[data-dir="empty/sub/deep"]'), panel());
    await until(() => app.fake.fs.isDir('/n/deep'));
    expect(app.state.files.get()).toContain('deep/d.typ');
  });

  it('refuses to move a folder into itself or onto a name that is taken', async () => {
    const app = await bootApp({ folder: '/n', files: { ...files, '/n/sub/deep/a.typ': '= other\n' } });
    dragTo(row('[data-dir="sub"]'), row('[data-dir="sub/deep"]'));
    expect(await app.notes.moveItem('sub', 'sub/deep/')).toBe('');
    expect(app.toasts().join()).toMatch(/into itself/);
    expect(await app.notes.moveItem('a.typ', 'sub/deep/')).toBe('');
    expect(app.toasts().join()).toMatch(/“a\.typ” is already in “deep”/);
    expect(app.fake.fs.readText('/n/a.typ')).toBe('= A\n');
    expect(app.state.folders.get()).toEqual(['empty', 'sub', 'sub/deep']);
  });

  it('a plain click still opens the note, and Escape cancels a drag', async () => {
    const app = await bootApp({ folder: '/n', files });
    const r = row('[data-path="sub/c.typ"]');
    r.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, clientX: 10, clientY: 10 }));
    window.dispatchEvent(new PointerEvent('pointerup', { clientX: 10, clientY: 10 }));
    r.click();
    await until(() => app.state.current.get() === 'sub/c.typ');

    row('[data-path="sub/c.typ"]').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, clientX: 10, clientY: 10 }));
    window.dispatchEvent(new PointerEvent('pointermove', { clientX: 40, clientY: 40 }));
    expect(document.querySelector('.tree-ghost')).toBeTruthy();
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(document.querySelector('.tree-ghost')).toBeNull();
    window.dispatchEvent(new PointerEvent('pointerup', { clientX: 40, clientY: 40 }));
    await new Promise((r) => setTimeout(r, 20));
    expect(app.fake.fs.exists('/n/sub/c.typ')).toBe(true);
  });

  it('opens folders and reveals notes in the file manager, and copies paths', async () => {
    const app = await bootApp({ folder: '/n', files });
    rightClick(row('[data-dir="sub"]'));
    choose(`Open in ${fm}`);
    rightClick(row('[data-path="sub/c.typ"]'));
    choose(`Reveal in ${fm}`);
    rightClick(panel());
    choose(`Open in ${fm}`);
    await until(() => app.fake.opened.length === 3);
    expect(app.fake.opened.map((o) => [o.cmd, JSON.stringify(o.args)])).toEqual([
      ['open_folder', JSON.stringify({ path: '/n/sub' })],
      ['plugin:opener|reveal_item_in_dir', expect.stringContaining('/n/sub/c.typ')],
      ['open_folder', JSON.stringify({ path: '/n' })],
    ]);

    const copied: string[] = [];
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (t: string) => void copied.push(t) } });
    rightClick(row('[data-path="sub/c.typ"]'));
    choose('Copy path');
    rightClick(row('[data-dir="sub/deep"]'));
    choose('Copy relative path');
    await until(() => copied.length === 2);
    expect(copied).toEqual(['/n/sub/c.typ', 'sub/deep']);
  });

  it('folders collapse and expand on click, remembered for the vault', async () => {
    const app = await bootApp({ folder: '/n', files });
    const children = () => row('[data-children="sub"]');
    expect(row('[data-dir="sub"]').getAttribute('aria-expanded')).toBe('true');
    row('[data-dir="sub"]').click();
    expect(children().classList.contains('collapsed')).toBe(true);
    expect(row('[data-dir="sub"]').getAttribute('aria-expanded')).toBe('false');
    // Survives re-renders.
    app.fake.fs.externalWrite('/n/other.typ', '= Other\n');
    await until(() => app.state.files.get().includes('other.typ'));
    expect(children().classList.contains('collapsed')).toBe(true);
    // Arrow keys on a focused folder.
    row('[data-dir="sub"]').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    expect(children().classList.contains('collapsed')).toBe(false);
    row('[data-dir="sub/deep"]').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
    expect(JSON.parse(localStorage.getItem('carbon:collapsed:/n')!)).toEqual(['sub/deep']);
  });

  it('opening a note or naming a new one inside a collapsed folder expands it', async () => {
    const app = await bootApp({ folder: '/n', files });
    row('[data-dir="sub"]').click();
    row('[data-dir="sub/deep"]').click();
    await app.notes.openNote('sub/deep/d.typ');
    await until(() => !row('[data-children="sub"]').classList.contains('collapsed'));
    expect(row('[data-children="sub/deep"]').classList.contains('collapsed')).toBe(false);

    row('[data-dir="empty"]').click();
    rightClick(row('[data-dir="empty"]'));
    choose('New note');
    await until(() => panel().querySelector('.tree-input'));
    expect(row('[data-children="empty"]').classList.contains('collapsed')).toBe(false);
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

describe('file tree updates', () => {
  it('opening another note moves the highlight without rebuilding the rows', async () => {
    const app = await bootApp({ folder: '/n', files });
    const a = row('[data-path="a.typ"]');
    expect(a.classList.contains('active')).toBe(true);
    await app.notes.openNote('sub/deep/d.typ');
    expect(row('[data-path="a.typ"]')).toBe(a);
    expect(a.classList.contains('active')).toBe(false);
    expect(a.hasAttribute('aria-current')).toBe(false);
    expect(row('[data-path="sub/deep/d.typ"]').getAttribute('aria-current')).toBe('page');
    expect(panel().querySelectorAll('.tree-item.active')).toHaveLength(1);
  });

  it('opening a note inside a collapsed folder expands it', async () => {
    const app = await bootApp({ folder: '/n', files });
    row('[data-dir="sub"]').click();
    expect(row('[data-children="sub"]').classList.contains('collapsed')).toBe(true);
    await app.notes.openNote('sub/c.typ');
    expect(row('[data-children="sub"]').classList.contains('collapsed')).toBe(false);
    expect(row('[data-dir="sub"]').getAttribute('aria-expanded')).toBe('true');
  });
});
