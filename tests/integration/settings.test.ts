import { describe, expect, it } from 'vitest';
import { bootApp, until, type App } from '../support/app';
import { sections, toPreamble, type Field } from '../../src/typst/settings';

const $ = <T extends HTMLElement>(sel: string) => document.querySelector<T>(`.settings-dialog ${sel}`)!;
const $$ = <T extends HTMLElement>(sel: string) => [...document.querySelectorAll<T>(`.settings-dialog ${sel}`)];

async function openDialog(app: App, pane?: 'python' | 'packages') {
  const { openSettings } = await import('../../src/app/settings');
  openSettings(pane);
  await until(() => $('.set-body'), { message: 'the settings dialog' });
  return app;
}

function enter(input: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement, value: string) {
  input.value = value;
  input.dispatchEvent(new Event(input.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }));
}

const button = (label: string) => $$<HTMLButtonElement>('button').find((b) => b.textContent!.trim() === label)!;
const pane = (label: string) => $$<HTMLButtonElement>('.set-nav-item').find((b) => b.querySelector('.set-nav-label')!.textContent === label)!;

/** Some value this kind of field takes. */
const EXAMPLES: Record<string, string> = { color: '#aabbcc', int: '3', length: '7pt', font: 'Libertinus Serif' };
const example = (f: Field) => f.options?.at(-1)![0] ?? EXAMPLES[f.type] ?? '1';

describe('the settings dialog', () => {
  it('every field changes its setting, and resets it', async () => {
    const app = await openDialog(await bootApp({ folder: '/n', files: { '/n/a.typ': '' } }));
    const { typstSettings } = await import('../../src/app/settings');
    for (const sec of sections) {
      pane(sec.title).click();
      expect($$('.set-row'), sec.title).toHaveLength(sec.fields.length);
      for (const f of sec.fields) {
        const key = `${sec.id}.${f.key}`;
        const row = $(`.set-row[data-key="${key}"]`);
        const reset = row.querySelector<HTMLButtonElement>('.set-row-reset')!;
        expect(reset.disabled, key).toBe(true);
        if (f.type === 'bool') [...row.querySelectorAll('button')].find((b) => b.textContent === 'On')!.click();
        else enter(row.querySelector<HTMLInputElement>('input:not([type=color]),select')!, example(f));
        expect(typstSettings.get().values[key], key).toBe(f.type === 'bool' ? true : example(f));
        expect(toPreamble(typstSettings.get(), 'export'), key).toMatch(/^#/);
        reset.click();
        expect(typstSettings.get().values, key).toEqual({});
      }
    }
    expect(app.fake.unknown).toEqual([]);
  });

  it('search finds fields by name, and jumps to the other panes', async () => {
    await openDialog(await bootApp({ folder: '/n', files: { '/n/a.typ': '' } }));
    enter($<HTMLInputElement>('.set-search-input'), 'leading');
    expect($$('.set-row').map((r) => r.dataset.key)).toContain('par.leading');
    enter($<HTMLInputElement>('.set-search-input'), 'no such thing');
    expect($('.set-blurb').textContent).toContain('Nothing matches');
    enter($<HTMLInputElement>('.set-search-input'), 'pip');
    $<HTMLButtonElement>('.set-jump').click();
    expect($('.set-title').textContent).toBe('Python');
    expect($<HTMLInputElement>('.set-search-input').value).toBe('');
  });

  it('custom rules are saved, and part of the generated code', async () => {
    const app = await openDialog(await bootApp({ folder: '/n', files: { '/n/a.typ': '' } }));
    pane('Custom rules').click();
    enter($<HTMLTextAreaElement>('textarea'), '#show link: underline');
    pane('Generated code').click();
    expect($('pre').textContent).toContain('#show link: underline');
    await until(() => app.fake.fs.readText('/n/.carbon/typst.json').includes('underline'), { message: 'saved' });
  });

  it('closes when another folder opens: it shows the settings of the one before', async () => {
    const app = await openDialog(await bootApp({ folder: '/n', files: { '/n/a.typ': '', '/m/b.typ': '' } }));
    app.fake.openedPaths.push('/m');
    app.fake.emit('open-paths', null);
    await until(() => app.state.vault.get()?.root === '/m', { message: 'the other folder' });
    expect(document.querySelector('.settings-dialog[open]')).toBeNull();
  });
});

describe('Python settings', () => {
  const python = (path: string, env: string | null = null) => ({ path, version: '3.13.1', matplotlib: true, env, shared: !!env });

  /** Answer `python_check` and pip here: the fake kernel only knows one interpreter. */
  function answer(app: App, handlers: Record<string, (args: any) => unknown>) {
    const handle = app.fake.kernel.handle.bind(app.fake.kernel) as (cmd: string, args: any) => unknown;
    app.fake.kernel.handle = ((cmd: string, args: any) => (handlers[cmd] ? handlers[cmd](args) : handle(cmd, args))) as typeof app.fake.kernel.handle;
  }

  it('shows the interpreter and what is installed, without the packaging tools', async () => {
    const app = await bootApp({ folder: '/n', files: { '/n/a.typ': '' } });
    const all = [
      { name: 'numpy', version: '2.2' },
      { name: 'pip', version: '25' },
      { name: 'scipy', version: '1' },
    ];
    const uninstalled: string[] = [];
    answer(app, {
      python_check: () => python('/n/.venv/bin/python', '/n/.venv'),
      pip_list: () => all.filter((p) => !uninstalled.includes(p.name)),
      pip_run: ({ args, uninstall }) => void (uninstall && uninstalled.push(...args)),
    });
    await openDialog(app, 'python');
    await until(() => $$('.set-pip-row').length === 2, { message: 'the packages' });
    expect($('.set-python-result').textContent).toContain('Python 3.13.1');
    $<HTMLButtonElement>('[aria-label="Uninstall numpy"]').click();
    await until(() => $$('.set-pip-row').length === 1, { message: 'numpy to be gone' });
    expect($('.set-pip-name').textContent).toBe('scipy');
  });

  it('installs what is typed, shows what pip says, and can be used again after a failure', async () => {
    const app = await bootApp({ folder: '/n', files: { '/n/a.typ': '', '/n/requirements.txt': 'numpy' } });
    const asked: string[][] = [];
    answer(app, {
      python_check: () => python('/usr/bin/python3'),
      pip_run: ({ args }) => {
        asked.push(args);
        app.fake.emit('pip-output', { line: 'Collecting' });
        if (args[0] === 'nope') throw 'No matching distribution';
      },
    });
    await openDialog(app, 'packages');
    const install = button('Install');
    enter($<HTMLInputElement>('#set-pip'), ' nope ');
    install.click();
    await until(() => /No matching distribution/.test(app.toasts().join()), { message: 'the error' });
    await until(() => !install.disabled, { message: 'the button' });
    expect($<HTMLInputElement>('#set-pip').value).toBe(' nope ');
    enter($<HTMLInputElement>('#set-pip'), 'pandas==2.2  scipy');
    install.click();
    await until(() => /Installed pandas/.test(app.toasts().join()), { message: 'success' });
    expect($('.set-pip-log').textContent).toBe('Collecting\n');
    await until(() => !$('.set-req').hidden && !install.disabled);
    $('.set-req').click();
    await until(() => asked.length === 3);
    expect(asked).toEqual([['nope'], ['pandas==2.2', 'scipy'], ['-r', 'requirements.txt']]);
  });

  it('a slow answer about the interpreter before does not replace the one about this one', async () => {
    const app = await bootApp({ folder: '/n', files: { '/n/a.typ': '' } });
    answer(app, {
      python_check: async ({ python: typed }) => {
        if (!typed) await new Promise((r) => setTimeout(r, 700));
        return python(typed || '/slow/python');
      },
    });
    await openDialog(app, 'python');
    enter($<HTMLInputElement>('#set-python'), '/opt/python');
    await until(() => $('.set-python-result code')?.textContent === '/opt/python', { message: 'the new interpreter' });
    await new Promise((r) => setTimeout(r, 500));
    expect($('.set-python-result code').textContent).toBe('/opt/python');
  });

  it('an install goes on when the dialog is closed, and shows when it is opened again', async () => {
    const app = await bootApp({ folder: '/n', files: { '/n/a.typ': '' } });
    let finish = () => {};
    answer(app, { python_check: () => python('/usr/bin/python3'), pip_run: () => new Promise<void>((r) => (finish = r)) });
    await openDialog(app, 'packages');
    enter($<HTMLInputElement>('#set-pip'), 'numpy');
    button('Install').click();
    await until(() => app.fake.calls.some((c) => c.cmd === 'pip_run'));
    (document.querySelector('.settings-dialog') as HTMLDialogElement).close();
    await openDialog(app, 'packages');
    expect(button('Install').disabled).toBe(true);
    finish();
    await until(() => !button('Install').disabled, { message: 'the button of the new dialog' });
    expect(app.toasts().join()).toContain('Installed numpy');
  });
});
