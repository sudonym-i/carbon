/** What the user sees while things happen: switching notes, tabs, the palette, status, the trash. */
import { describe, expect, it } from 'vitest';
import { bootApp, until } from '../support/app';

const files = { '/n/a.typ': '= A\n', '/n/b.typ': '= B\n', '/n/c.typ': '= C\n' };

/** Hold back reads of the given paths until released. */
function slowReads(...paths: string[]) {
  const internals = (window as any).__TAURI_INTERNALS__;
  const invoke = internals.invoke;
  const waiting = new Map<string, () => void>();
  internals.invoke = async (cmd: string, args: any, options: any) => {
    if (cmd === 'plugin:fs|read_text_file' && paths.includes(args.path)) await new Promise<void>((r) => waiting.set(args.path, r));
    return invoke(cmd, args, options);
  };
  return async (path: string) => (await until(() => waiting.get(path)))();
}
const highlighted = () => [...document.querySelectorAll<HTMLElement>('#panel-files .tree-item.active')].map((e) => e.dataset.path);
const tabEl = (name: string) => [...document.querySelectorAll<HTMLElement>('.tab')].find((t) => t.textContent === name)!;
const press = (el: HTMLElement) => el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0 }));
const settle = () => new Promise((r) => setTimeout(r, 20));

describe('switching notes', () => {
  it('the last note asked for wins, whichever is read first', async () => {
    const app = await bootApp({ folder: '/n', files });
    const release = slowReads('/n/b.typ', '/n/c.typ');
    const b = app.notes.openNote('b.typ');
    const c = app.notes.openNote('c.typ');
    await release('/n/c.typ');
    await c;
    await release('/n/b.typ');
    await b;
    expect(app.state.current.get()).toBe('c.typ');
    expect(app.view().state.doc.toString()).toBe('= C\n');
    expect(app.state.tabs.get().map((t) => t.path)).toEqual(['c.typ']);
  });

  it('highlights the note at once, before it is read', async () => {
    const app = await bootApp({ folder: '/n', files });
    const release = slowReads('/n/b.typ');
    const b = app.notes.openNote('b.typ');
    expect(highlighted()).toEqual(['b.typ']);
    expect(app.state.current.get()).toBe('a.typ');
    await release('/n/b.typ');
    await b;
    expect(highlighted()).toEqual(['b.typ']);
  });

  it('a note that cannot be read leaves tab, highlight and editor on the old one', async () => {
    const app = await bootApp({ folder: '/n', files });
    app.fake.fs.files.delete('/n/b.typ');
    await app.notes.openNote('b.typ');
    expect(app.toasts().join()).toMatch(/Could not open “b”/);
    expect(app.state.tabs.get().map((t) => t.path)).toEqual(['a.typ']);
    expect(highlighted()).toEqual(['a.typ']);
    expect(app.view().state.doc.toString()).toBe('= A\n');
  });
});

describe('tab strip', () => {
  it('keeps the elements of tabs that stay', async () => {
    const app = await bootApp({ folder: '/n', files });
    const a = tabEl('a');
    await app.notes.newTab();
    await app.notes.openNote('b.typ');
    const b = tabEl('b');
    await app.notes.openNote('a.typ');
    expect(tabEl('a')).toBe(a);
    expect(a.classList.contains('active')).toBe(true);
    await app.notes.closeTab();
    expect([...document.querySelectorAll('.tab')]).toEqual([b]);
  });

  it('switches on press, and the click that follows does nothing more', async () => {
    const app = await bootApp({ folder: '/n', files });
    await app.notes.newTab();
    await app.notes.openNote('b.typ');
    press(tabEl('a'));
    expect(tabEl('a').classList.contains('active')).toBe(true);
    await until(() => app.state.current.get() === 'a.typ');
    tabEl('a').click();
    await settle();
    expect(app.state.current.get()).toBe('a.typ');
  });

  it('a name being typed survives updates of the strip', async () => {
    const app = await bootApp({ folder: '/n', files });
    app.notes.startRename();
    const input = document.querySelector<HTMLInputElement>('.tab-rename')!;
    input.value = 'half';
    app.state.tabs.set([...app.state.tabs.get()]);
    expect(document.querySelector('.tab-rename')).toBe(input);
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await until(() => tabEl('a'));
    expect(app.fake.fs.exists('/n/a.typ')).toBe(true);
  });

  it('switching tabs mid-rename renames the note that was being named', async () => {
    const app = await bootApp({ folder: '/n', files });
    await app.notes.newTab();
    await app.notes.openNote('b.typ');
    app.notes.startRename();
    document.querySelector<HTMLInputElement>('.tab-rename')!.value = 'Renamed';
    press(tabEl('a'));
    await until(() => app.state.current.get() === 'a.typ' && app.fake.fs.exists('/n/Renamed.typ'));
    await settle();
    expect(app.fake.fs.readText('/n/Renamed.typ')).toBe('= B\n');
    expect(app.fake.fs.readText('/n/a.typ')).toBe('= A\n');
    expect(app.state.tabs.get().map((t) => t.path)).toEqual(['a.typ', 'Renamed.typ']);
    expect(app.view().state.doc.toString()).toBe('= A\n');
  });
});

describe('palette', () => {
  it('selects one row at a time and caps how many it builds', async () => {
    const many = Object.fromEntries(Array.from({ length: 300 }, (_, i) => [`/n/note${i}.typ`, '']));
    await bootApp({ folder: '/n', files: many });
    document.querySelector<HTMLElement>('[data-action="switcher"]')!.click();
    expect(document.querySelectorAll('.palette-item')).toHaveLength(100);
    const input = document.querySelector<HTMLInputElement>('#palette-input')!;
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    expect([...document.querySelectorAll('.palette-item[aria-selected="true"]')].map((e) => e.id)).toEqual(['pal-1']);
    input.value = 'note299';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    expect(document.querySelector('.palette-item.selected')!.textContent).toBe('note299');
  });
});

describe('status and toasts', () => {
  it('does not say "Saving…" for a save that is quick', async () => {
    const app = await bootApp({ folder: '/n', files });
    const said = new Set<string>();
    const save = document.querySelector('#status-save')!;
    const seen = new MutationObserver(() => said.add(save.textContent!));
    seen.observe(save, { childList: true, characterData: true, subtree: true });
    app.type('x');
    await until(() => save.textContent === 'Saved');
    seen.disconnect();
    expect([...said]).toEqual(['Saved']);
  });

  it('the same message twice shows once', async () => {
    const app = await bootApp({ folder: '/n', files });
    const { toast } = await import('../../src/app/ui');
    toast('Same');
    toast('Same');
    toast('Other');
    expect(app.toasts()).toEqual(['Same', 'Other']);
  });

  it('says the zoom level, also at the limit', async () => {
    await bootApp({ folder: '/n', files, store: { zoom: '3' } });
    const { zoomIn } = await import('../../src/app/textSize');
    zoomIn();
    expect(document.querySelector('#status-note')!.textContent).toBe('Zoom 300%');
  });
});

describe('trash', () => {
  const confirm = async () => ((await until(() => document.querySelector('dialog'))) as HTMLDialogElement).close('ok');

  it('deleting moves the note there, with its last keystrokes', async () => {
    const app = await bootApp({ folder: '/n', files });
    app.type('last words');
    const done = app.notes.deleteCurrent();
    await confirm();
    await done;
    expect(app.fake.trashed).toEqual(['/n/a.typ']);
    const writes = app.fake.calls.findIndex((c) => c.cmd === 'plugin:fs|write_text_file');
    expect(writes).toBeGreaterThan(-1);
    expect(writes).toBeLessThan(app.fake.calls.findIndex((c) => c.cmd === 'trash_path'));
  });

  it('when it fails, the note stays, open and on disk', async () => {
    const app = await bootApp({ folder: '/n', files });
    app.fake.trashFails = true;
    const done = app.notes.deleteCurrent();
    await confirm();
    await done;
    expect(app.toasts().join()).toMatch(/Could not delete.*no trash here/);
    expect(app.fake.fs.exists('/n/a.typ')).toBe(true);
    expect(app.state.current.get()).toBe('a.typ');
    expect(app.fake.calls.some((c) => c.cmd === 'plugin:fs|remove')).toBe(false);
  });
});
