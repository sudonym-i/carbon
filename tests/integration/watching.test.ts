/** What the folder watcher costs, and that it still notices everything it should. */
import { describe, expect, it } from 'vitest';
import { bootApp, until, type App } from '../support/app';

const files = { '/n/a.typ': '= A\n', '/n/b.typ': '= B\n', '/n/sub/c.typ': '= C\n', '/n/.carbon/out/plot.svg': '<svg/>' };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Commands the app invokes while `act` runs and the watcher settles. */
async function callsDuring(app: App, act: () => unknown): Promise<string[]> {
  await sleep(250); // events from before
  const from = app.fake.calls.length;
  await act();
  await sleep(350);
  return app.fake.calls.slice(from).map((c) => c.cmd.replace('plugin:fs|', ''));
}

describe('folder watching', () => {
  it('an autosave does not list the folder again', async () => {
    const app = await bootApp({ folder: '/n', files });
    const calls = await callsDuring(app, async () => {
      app.type('more');
      await until(() => app.fake.fs.readText('/n/a.typ').includes('more'));
    });
    expect(calls).toContain('write_text_file');
    expect(calls).not.toContain('scan_folder');
    expect(calls.length).toBeLessThanOrEqual(3);
  });

  it('a burst of files in hidden folders lists nothing', async () => {
    const app = await bootApp({ folder: '/n', files });
    const calls = await callsDuring(app, () => {
      for (let i = 0; i < 200; i++) app.fake.fs.seed({ [`/n/.venv/lib/p${i}/.keep`]: '' });
      for (let i = 0; i < 200; i++) app.fake.fs.externalWrite(`/n/.venv/lib/p${i}/m.typ`, 'x');
    });
    expect(calls).toEqual([]);
  });

  it('a burst of new notes is listed in a few passes, not one per file', async () => {
    const app = await bootApp({ folder: '/n', files });
    const calls = await callsDuring(app, () => {
      for (let i = 0; i < 200; i++) app.fake.fs.externalWrite(`/n/sub/new${i}.typ`, 'x');
    });
    expect(app.state.files.get()).toHaveLength(203);
    expect(calls.filter((c) => c === 'scan_folder').length).toBeLessThanOrEqual(3);
  });

  it('an outside edit right after an autosave still shows up', async () => {
    const app = await bootApp({ folder: '/n', files });
    app.type('mine');
    await until(() => app.fake.fs.readText('/n/a.typ').includes('mine'));
    app.fake.fs.externalWrite('/n/a.typ', '= Theirs\n');
    await until(() => app.view().state.doc.toString() === '= Theirs\n', { message: 'outside edit' });
  });

  it('an open note renamed or deleted outside closes its tab', async () => {
    const app = await bootApp({ folder: '/n', files });
    await app.notes.openNote('a.typ');
    app.fake.fs.rename('/n/a.typ', '/n/z.typ');
    await until(() => !app.state.tabs.get().some((t) => t.path === 'a.typ'), { message: 'tab closed' });
    expect(app.state.files.get()).toEqual(['b.typ', 'sub/c.typ', 'z.typ']);
    await app.notes.openNote('b.typ');
    app.fake.fs.externalRemove('/n/b.typ');
    await until(() => !app.state.tabs.get().some((t) => t.path === 'b.typ'), { message: 'tab closed' });
    expect(app.toasts().join()).toMatch(/deleted or moved outside Carbon/);
  });

  it('a changed plot in .carbon/out is still reported to the renderer', async () => {
    const app = await bootApp({ folder: '/n', files });
    const { invalidateAsset } = await import('../../src/typst/render');
    app.fake.fs.externalWrite('/n/.carbon/out/plot.svg', '<svg></svg>');
    await until(() => (invalidateAsset as any).mock.calls.some(([p]: [string]) => p === '.carbon/out/plot.svg'), { message: 'asset invalidated' });
  });
});
