import { describe, expect, it } from 'vitest';
import { bootApp, until } from '../support/app';

describe('images', () => {
  it('insert-image copies outside files into assets/ and inserts a relative path', async () => {
    const app = await bootApp({ folder: '/n', files: { '/n/sub/a.typ': 'text', '/n/assets/photo.png': new Uint8Array([1]), '/elsewhere/photo.png': new Uint8Array([2]) } });
    app.fake.dialog.open.push(['/elsewhere/photo.png', '/n/assets/photo.png']);
    const { insertImage } = await import('../../src/app/images');
    await insertImage();
    expect([...app.fake.fs.read('/n/assets/photo 2.png')]).toEqual([2]);
    expect(app.view().state.doc.toString()).toBe('text\n#image("../assets/photo 2.png")\n#image("../assets/photo.png")\n');
  });

  it('pasting an image saves it with a timestamped name', async () => {
    const app = await bootApp({ folder: '/n', files: { '/n/a.typ': '' } });
    const file = new File([new Uint8Array([137, 80, 78, 71])], 'image.png', { type: 'image/png' });
    const event = new Event('paste', { bubbles: true, cancelable: true }) as ClipboardEvent;
    Object.defineProperty(event, 'clipboardData', { value: { files: [file] } });
    app.view().contentDOM.dispatchEvent(event);
    const doc = await until(() => app.view().state.doc.toString().match(/#image\("assets\/pasted [\d-]+ [\d.]+\.png"\)/), { message: 'inserted' });
    const path = '/n/' + /"(.*)"/.exec(doc[0])![1];
    expect([...app.fake.fs.read(path)]).toEqual([137, 80, 78, 71]);
  });

  const paste = (app: Awaited<ReturnType<typeof bootApp>>, byte: number) => {
    const event = new Event('paste', { bubbles: true, cancelable: true }) as ClipboardEvent;
    Object.defineProperty(event, 'clipboardData', { value: { files: [new File([new Uint8Array([byte])], 'image.png', { type: 'image/png' })] } });
    app.view().contentDOM.dispatchEvent(event);
  };

  it('a slow image goes into the note it was pasted in, not the one open by then', async () => {
    const app = await bootApp({ folder: '/n', files: { '/n/a.typ': 'one', '/n/b.typ': 'two' } });
    app.fake.delay = (cmd) => (cmd === 'plugin:fs|write_file' ? new Promise((r) => setTimeout(r, 100)) : undefined);
    paste(app, 1);
    await app.notes.openNote('b.typ');
    await until(() => /^one\n#image\("assets\/pasted .*"\)\n$/.test(app.fake.fs.readText('/n/a.typ')), { message: 'the image in a.typ' });
    expect(app.view().state.doc.toString()).toBe('two');
  });

  it('says where the image is when its note was closed by then', async () => {
    const app = await bootApp({ folder: '/n', files: { '/n/a.typ': 'one', '/m/b.typ': 'two' } });
    app.fake.delay = (cmd) => (cmd === 'plugin:fs|write_file' ? new Promise((r) => setTimeout(r, 100)) : undefined);
    paste(app, 1);
    await new Promise((r) => setTimeout(r, 20));
    const { FolderVault } = await import('../../src/vault');
    await app.notes.loadVault(new FolderVault('/m'));
    await until(() => /assets\/pasted/.test(app.toasts().join()), { message: 'toast' });
    expect(app.view().state.doc.toString()).toBe('two');
    expect([...app.fake.fs.files.keys()].filter((f) => f.startsWith('/m/'))).toEqual(['/m/b.typ']);
  });

  it('two images pasted in the same second are both kept', async () => {
    const app = await bootApp({ folder: '/n', files: { '/n/a.typ': '' } });
    app.fake.delay = (cmd) => (cmd === 'plugin:fs|write_file' ? new Promise((r) => setTimeout(r, 20)) : undefined);
    paste(app, 1);
    paste(app, 2);
    await until(() => (app.view().state.doc.toString().match(/#image/g) ?? []).length === 2, { message: 'both images' });
    const saved = [...app.fake.fs.files].filter(([f]) => f.startsWith('/n/assets/')).map(([, bytes]) => bytes[0]);
    expect(saved.sort()).toEqual([1, 2]);
  });

  it('single-file mode refuses with a toast', async () => {
    const app = await bootApp({ file: '/n/a.typ', files: { '/n/a.typ': '' } });
    const { insertImage } = await import('../../src/app/images');
    await insertImage();
    expect(app.toasts().join()).toMatch(/Open the folder to add images/);
  });
});

describe('export', () => {
  it('asks for a path next to the note and writes the PDF', async () => {
    const app = await bootApp({ folder: '/n', files: { '/n/sub/Paper.typ': '= Paper' } });
    app.fake.dialog.save.push('/out/Paper.pdf');
    app.fake.fs.mkdir('/out');
    const { openExportDialog } = await import('../../src/app/reading');
    openExportDialog();
    const dlg = (await until(() => document.querySelector('.export-dialog'))) as HTMLDialogElement;
    dlg.close('export');
    await until(() => app.fake.fs.exists('/out/Paper.pdf'), { message: 'pdf' });
    expect(app.fake.fs.readText('/out/Paper.pdf')).toMatch(/^%PDF/);
    expect(app.fake.dialog.asked.at(-1)).toMatchObject({ kind: 'save', options: { defaultPath: '/n/sub/Paper.pdf' } });
    await until(() => app.toasts().join().includes('PDF exported'));
  });

  it('cancelling the save dialog writes nothing', async () => {
    const app = await bootApp({ folder: '/n', files: { '/n/a.typ': '' } });
    const { openExportDialog } = await import('../../src/app/reading');
    openExportDialog();
    ((await until(() => document.querySelector('.export-dialog'))) as HTMLDialogElement).close('export');
    await until(() => app.fake.dialog.asked.length === 1);
    expect([...app.fake.fs.files.keys()].filter((p) => p.endsWith('.pdf'))).toEqual([]);
  });
});

describe('page preview', () => {
  it('compiles once per version of the note, whatever else is refreshed', async () => {
    const app = await bootApp({ folder: '/n', files: { '/n/a.typ': '= A' } });
    const render = (await import('../../src/typst/render')) as any;
    const { refreshStyle, toggleReading } = await import('../../src/app/reading');
    toggleReading();
    await until(() => document.querySelector('.paper svg'), { message: 'page' });
    const sheet = document.querySelector('.paper');
    refreshStyle();
    await new Promise((r) => setTimeout(r, 20));
    expect(render.openPages).toHaveBeenCalledTimes(1);
    // An update keeps the sheets (and so the scroll position) in place.
    app.type('more');
    refreshStyle();
    await until(() => decodeURIComponent(document.querySelector('.paper svg')!.getAttribute('data-src')!).includes('more'), { message: 'update' });
    expect(document.querySelector('.paper')).toBe(sheet);
    expect(render.openPages).toHaveBeenCalledTimes(2);
  });
});

describe('folder Typst settings', () => {
  it('loads .carbon/typst.json and applies it to rendering', async () => {
    const settings = { values: { 'text.font': 'Libertinus Serif' }, custom: '#show heading: smallcaps' };
    await bootApp({ folder: '/n', files: { '/n/a.typ': '', '/n/.carbon/typst.json': JSON.stringify(settings) } });
    const render = await import('../../src/typst/render');
    await until(() => (render.setDefaults as any).mock.calls.some((c: any[]) => c[0].preview.includes('#show heading: smallcaps')), { message: 'defaults applied' });
  });

  it('applies them before the first note renders, so its equations compile once', async () => {
    const settings = { values: {}, custom: '#show math.equation: set text(red)' };
    const app = await bootApp({ folder: '/n', files: { '/n/a.typ': 'Text\n\nand $x^2$ here', '/n/.carbon/typst.json': JSON.stringify(settings) } });
    const render = (await import('../../src/typst/render')) as any;
    const note = () => render.renderMath.mock.calls.filter((c: any[]) => c[0] === '$x^2$');
    await until(() => note().length, { message: 'equation' });
    await new Promise((r) => setTimeout(r, 50));
    expect(note()).toHaveLength(1);
    const applied = render.setDefaults.mock.calls.findIndex((c: any[]) => c[0].preview.includes('set text(red)'));
    const first = render.renderMath.mock.calls.findIndex((c: any[]) => c[0] === '$x^2$');
    expect(render.setDefaults.mock.invocationCallOrder[applied]).toBeLessThan(render.renderMath.mock.invocationCallOrder[first]);
    expect(app.fake.unknown).toEqual([]);
  });

  const change = async (size: string) => {
    const { update } = await import('../../src/app/settings');
    update((s) => ({ ...s, values: { ...s.values, 'text.size': size } }));
  };

  it('a change is saved when Carbon quits or opens another folder right after', async () => {
    const app = await bootApp({ folder: '/n', files: { '/n/a.typ': '', '/m/b.typ': '' } });
    await change('13pt');
    app.fake.emit('save-before-quit', null);
    await until(() => app.fake.quits.length);
    expect(app.fake.fs.readText('/n/.carbon/typst.json')).toContain('13pt');
    await change('14pt');
    const { FolderVault } = await import('../../src/vault');
    await app.notes.loadVault(new FolderVault('/m'));
    await change('15pt');
    await until(() => app.fake.fs.exists('/m/.carbon/typst.json'), { message: 'the settings of the other folder' });
    expect(app.fake.fs.readText('/n/.carbon/typst.json')).toContain('14pt');
    expect(app.fake.fs.readText('/m/.carbon/typst.json')).toContain('15pt');
  });

  it.each([
    ['broken', '<<<<<<< HEAD\n{"values":{}}'],
    ['not UTF-8', new Uint8Array([0x7b, 0xe9, 0x7d])],
  ])('a settings file that is %s is kept when new settings replace it', async (_what, content) => {
    const app = await bootApp({ folder: '/n', files: { '/n/a.typ': '', '/n/.carbon/typst.json': content } });
    const before = [...app.fake.fs.read('/n/.carbon/typst.json')];
    await change('13pt');
    await change('14pt');
    await until(() => app.fake.fs.readText('/n/.carbon/typst.json').includes('14pt'), { message: 'saved' });
    expect([...app.fake.fs.read('/n/.carbon/typst.unreadable.json')]).toEqual(before);
    expect(app.toasts().join()).toMatch(/typst\.unreadable\.json/);
  });

  it('corrupt settings fall back to empty', async () => {
    const app = await bootApp({ folder: '/n', files: { '/n/a.typ': '', '/n/.carbon/typst.json': '{nope' } });
    expect(app.state.vault.get()).not.toBeNull();
    expect(app.toasts().filter((t) => /error/i.test(t))).toEqual([]);
  });
});
