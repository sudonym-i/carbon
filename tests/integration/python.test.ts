import { describe, expect, it } from 'vitest';
import { bootApp, until, type App } from '../support/app';
import { findCells } from '../../src/python/cells';

const cell = (code: string) => '```python\n' + code + '\n```';
const output = (app: App, i = 0) => findCells(app.view().state.doc.toString())[i]?.output;

async function runAt(app: App, code: string) {
  const doc = app.view().state.doc.toString();
  const pos = doc.indexOf(code);
  expect(pos, `cell ${JSON.stringify(code)} in the note`).toBeGreaterThanOrEqual(0);
  app.view().dispatch({ selection: { anchor: pos } });
  expect(app.status.runCellCommand(app.view())).toBe(true);
}

describe('python cells', () => {
  it('runs a cell and writes its output region into the note and to disk', async () => {
    const app = await bootApp({ folder: '/n', files: { '/n/a.typ': `= A\n\n${cell('print("hi")')}\n\nend` } });
    await runAt(app, 'print');
    const out = await until(() => output(app), { message: 'output region' });
    expect(out.count).toBe(1);
    expect(out.inner).toContain('raw("hi", block: true)');
    const cmds = app.fake.kernel.log.map((l) => l.cmd).filter((c) => c !== 'kernel_shutdown_all');
    expect(cmds).toEqual(['kernel_start', 'kernel_exec']);
    expect(app.fake.kernel.log.find((l) => l.cmd === 'kernel_start')!.args).toMatchObject({ id: '/n/a.typ', cwd: '/n', root: '/n', python: '' });
    await until(() => app.fake.fs.readText('/n/a.typ').includes('// carbon:end'), { message: 'saved output' });
  });

  it('re-running replaces the output and bumps the count; variables persist in one kernel', async () => {
    const app = await bootApp({ folder: '/n', files: { '/n/a.typ': cell('print("x")') + '\n' } });
    await runAt(app, 'print');
    await until(() => output(app)?.count === 1);
    await runAt(app, 'print');
    await until(() => output(app)?.count === 2);
    expect(app.view().state.doc.toString().match(/carbon:output/g)).toHaveLength(1);
    expect(app.fake.kernel.kernels.size).toBe(1);
  });

  it('errors are shown in red', async () => {
    const app = await bootApp({ folder: '/n', files: { '/n/a.typ': cell('raise ValueError("bad")') + '\n' } });
    await runAt(app, 'raise');
    const out = await until(() => output(app));
    expect(out.inner).toContain('rgb("#d4553f")');
    expect(out.inner).toContain('ValueError');
  });

  it('run-all stops at the first error', async () => {
    const doc = [cell('raise ValueError("bad")'), cell('print("never")')].join('\n\n') + '\n';
    const app = await bootApp({ folder: '/n', files: { '/n/a.typ': doc } });
    expect(app.status.runAllCommand(app.view())).toBe(true);
    await until(() => output(app, 0));
    await new Promise((r) => setTimeout(r, 50));
    expect(app.fake.kernel.log.filter((l) => l.cmd === 'kernel_exec')).toHaveLength(1);
    expect(output(app, 1)).toBeNull();
    // Nothing is left queued or running.
    expect(app.view().state.field(app.status.runs)).toEqual([]);
  });

  it('run-all runs every cell in order when none fails', async () => {
    const doc = [cell('print("1")'), cell('print("2")'), cell('print("3")')].join('\n\n') + '\n';
    const app = await bootApp({ folder: '/n', files: { '/n/a.typ': doc } });
    app.status.runAllCommand(app.view());
    await until(() => output(app, 2));
    expect(app.fake.kernel.log.filter((l) => l.cmd === 'kernel_exec').map((l: any) => l.args.code)).toEqual(['print("1")', 'print("2")', 'print("3")']);
  });

  it('plots are saved under .carbon/out and referenced relatively', async () => {
    const app = await bootApp({ folder: '/n', files: { '/n/sub/a.typ': cell('#svg') + '\n' } });
    await runAt(app, '#svg');
    const out = await until(() => output(app));
    const m = /image\("(\.carbon\/out\/a\/[0-9a-f]{8}-[0-9a-f]{8}\.svg)"/.exec(out.inner);
    expect(m).not.toBeNull();
    expect(app.fake.fs.exists(`/n/sub/${m![1]}`)).toBe(true);
    expect(out.inner).toContain('calc.min(s.width, 120pt)');
  });

  it('single-file mode embeds SVG and explains PNG', async () => {
    const app = await bootApp({ file: '/n/a.typ', files: { '/n/a.typ': cell('#svg\n#png') + '\n' } });
    await runAt(app, '#svg');
    const out = await until(() => output(app));
    expect(out.inner).toContain('bytes(');
    expect(out.inner).toContain('image not saved');
  });

  it('input() prompts and replies', async () => {
    const app = await bootApp({ folder: '/n', files: { '/n/a.typ': cell('name = input("Name?")') + '\n' } });
    await runAt(app, 'name');
    const { runs } = app.status;
    const run = await until(() => app.view().state.field(runs).find((r) => r.prompt), { message: 'prompt' });
    expect(run.prompt).toEqual({ text: 'Name?', password: false });
    app.status.cellRunner()!.reply(run.id, 'Ada');
    const out = await until(() => output(app));
    expect(out.inner).toContain('you said Ada');
  });

  it('interrupt stops a long cell with KeyboardInterrupt', async () => {
    const app = await bootApp({ folder: '/n', files: { '/n/a.typ': cell('sleep(10000)') + '\n' } });
    await runAt(app, 'sleep');
    await until(() => app.fake.kernel.log.some((l) => l.cmd === 'kernel_exec'));
    app.python.interrupt();
    const out = await until(() => output(app));
    expect(out.inner).toContain('KeyboardInterrupt');
  });

  it('streamed output appears while running', async () => {
    const app = await bootApp({ folder: '/n', files: { '/n/a.typ': cell('print("a")\nsleep(10000)') + '\n' } });
    await runAt(app, 'print');
    // The cell keeps running until interrupted, so a slow poll cannot miss its stream.
    await until(() => app.view().state.field(app.status.runs).some((r) => r.stream.includes('a\n')), { message: 'stream' });
    expect(output(app)).toBeNull();
    app.python.interrupt();
    await until(() => output(app), { message: 'output after interrupt' });
  });

  it('Stop shows at once, even while Python is still starting', async () => {
    const app = await bootApp({ folder: '/n', files: { '/n/a.typ': '```python\nprint(1)\n```\n' } });
    const internals = (window as any).__TAURI_INTERNALS__;
    const invoke = internals.invoke;
    let start = () => {};
    internals.invoke = async (cmd: string, args: unknown, options: unknown) => {
      if (cmd === 'kernel_start') await new Promise<void>((r) => (start = r));
      return invoke(cmd, args, options);
    };
    document.querySelector<HTMLElement>('.cb-cell-run')!.click();
    await until(() => app.view().state.field(app.status.runs)[0]?.state === 'running');
    app.python.interrupt();
    expect(app.view().state.field(app.status.runs)[0].state).toBe('stopping');
    expect(document.querySelector('.cb-cell-info')!.textContent).toBe('stopping…');
    start();
    await until(() => !app.view().state.field(app.status.runs).length);
    expect(app.fake.calls.some((c) => c.cmd === 'kernel_exec')).toBe(false);
  });

  it('a kernel that fails to start shows a toast', async () => {
    const app = await bootApp({ folder: '/n', files: { '/n/a.typ': cell('print(1)') + '\n' } });
    app.fake.kernel.startError = 'No Python 3 found';
    await runAt(app, 'print');
    await until(() => app.toasts().join().includes('No Python 3 found'));
  });

  it('clear outputs removes regions and the plot folder; closing the tab stops the kernel', async () => {
    const app = await bootApp({ folder: '/n', files: { '/n/a.typ': cell('#svg') + '\n', '/n/b.typ': '' } });
    await runAt(app, '#svg');
    await until(() => output(app));
    await app.python.clearOutputs(app.view());
    expect(output(app)).toBeNull();
    expect(app.fake.fs.exists('/n/.carbon/out/a')).toBe(false);

    await app.notes.openNote('b.typ'); // replaces the tab → a.typ no longer open
    await until(() => app.fake.kernel.kernels.size === 0, { message: 'kernel shutdown' });
  });

  it('renaming or moving a note keeps its kernel, also while a cell runs', async () => {
    const app = await bootApp({ folder: '/n', files: { '/n/a.typ': cell('print("x")') + '\n\n' + cell('sleep(60)') + '\n', '/n/s/other.typ': 'x' } });
    await app.notes.openNote('a.typ');
    await runAt(app, 'print');
    await until(() => output(app, 0)?.count === 1);
    await runAt(app, 'sleep');
    await until(() => app.view().state.field(app.status.runs)[0]?.state === 'running');
    expect(await app.notes.renameCurrent('b')).toBe('b');
    expect(await app.notes.moveItem('b.typ', 's/')).toBe('s/b.typ');
    await until(() => !app.view().state.field(app.status.runs).length, { message: 'cell to finish' });
    await runAt(app, 'print');
    await until(() => output(app, 0)?.count === 3, { message: 'the same kernel to count on' });
    expect(app.fake.kernel.log.map((l) => l.cmd)).not.toContain('kernel_shutdown');
    expect([...app.fake.kernel.kernels.keys()]).toEqual(['/n/a.typ']);
  });

  it('a new note under a renamed one\'s old name gets a kernel of its own', async () => {
    const app = await bootApp({ folder: '/n', files: { '/n/a.typ': cell('print("x")') + '\n' } });
    await runAt(app, 'print');
    await until(() => output(app)?.count === 1);
    await app.notes.renameCurrent('b');
    await app.notes.createNoteIn('', 'a');
    app.type(cell('print("new")') + '\n');
    await runAt(app, 'print');
    await until(() => output(app)?.count === 1);
    expect(app.fake.kernel.kernels.size).toBe(2);
  });
});
