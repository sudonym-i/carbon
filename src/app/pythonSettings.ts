/**
 * Settings → Python: which interpreter runs cells, and the packages installed
 * in the opened folder's shared `.venv` (created on the first install).
 */
import { icons } from '../icons';
import { onPipOutput, Package, pipList, pipRun, PythonInfo, pythonCheck } from '../python/kernel';
import { pythonSetting, setPythonSetting } from '../python/run';
import { h, icon } from './dom';
import { requireVault } from './state';
import { toast } from './ui';

/** Packaging tools every environment has; not worth listing. */
const TOOLING = new Set(['pip', 'setuptools', 'wheel']);

/** pip at work. It goes on when the dialog is closed. */
let running: Promise<void> | null = null;

export function pythonPane(): HTMLElement[] {
  const v = requireVault();
  const root = v.root;

  // ---- interpreter
  const interp = h('input', { id: 'set-python', class: 'set-input mono', type: 'text', spellcheck: 'false', autocomplete: 'off', placeholder: 'Automatic' }) as HTMLInputElement;
  interp.value = pythonSetting();
  const status = h('div', { class: 'set-python-result', role: 'status', 'aria-live': 'polite' });

  // ---- packages
  const pkgInput = h('input', {
    id: 'set-pip',
    class: 'set-input mono',
    type: 'text',
    spellcheck: 'false',
    autocomplete: 'off',
    placeholder: 'numpy pandas scipy',
    'aria-label': 'Packages to install',
  }) as HTMLInputElement;
  const installBtn = h('button', { type: 'button', class: 'btn btn-primary' }, 'Install') as HTMLButtonElement;
  const reqBtn = h('button', { type: 'button', class: 'btn btn-sm set-req', hidden: true }, icon(icons.file), 'Install requirements.txt') as HTMLButtonElement;
  const log = h('pre', { class: 'set-pip-log', hidden: true, 'aria-live': 'polite' });
  const list = h('div', { class: 'set-pip-list' });
  const listTitle = h('h4', { class: 'set-card-title' }, 'Installed');

  let info: PythonInfo | null = null;
  let checks = 0;

  async function refresh() {
    const check = ++checks;
    status.className = 'set-python-result';
    status.replaceChildren(h('span', { class: 'set-checking' }, 'Checking…'));
    try {
      const found = await pythonCheck(interp.value, root);
      if (check !== checks) return; // about a path changed since
      info = found;
    } catch (e) {
      if (check !== checks) return;
      info = null;
      status.className = 'set-python-result bad';
      status.replaceChildren(icon(icons.alert), h('span', {}, String(e)));
      list.replaceChildren();
      return;
    }
    const where = info.shared
      ? `Shared .venv for “${v.name}”: every note in this folder uses it.`
      : info.env
        ? `Environment at ${info.env}.`
        : `Python installed on this computer. Installing a package first creates a shared .venv in “${v.name}”.`;
    status.className = 'set-python-result ok';
    status.replaceChildren(
      icon(icons.check),
      h(
        'span',
        {},
        `Python ${info.version}`,
        h('code', {}, info.path),
        h('span', { class: 'set-hint' }, where),
        info.matplotlib ? '' : h('span', { class: 'set-python-warn' }, 'matplotlib isn’t installed, so plots won’t render. Install it below.'),
      ),
    );
    await refreshList();
  }

  async function refreshList() {
    if (!info) return;
    // Only an environment's own packages are worth managing here.
    const listCard = listTitle.parentElement!;
    if (!info.env) {
      listCard.hidden = true;
      list.replaceChildren();
      return;
    }
    listCard.hidden = false;
    let pkgs: Package[];
    try {
      pkgs = (await pipList(interp.value, root)).filter((p) => !TOOLING.has(p.name.toLowerCase()));
    } catch (e) {
      list.replaceChildren(h('p', { class: 'set-empty' }, `Could not list packages: ${e}`));
      return;
    }
    list.replaceChildren(
      ...(pkgs.length
        ? pkgs.map((p) =>
            h(
              'div',
              { class: 'set-pip-row' },
              h('span', { class: 'set-pip-name' }, p.name),
              h('span', { class: 'set-pip-version' }, p.version),
              h('button', { type: 'button', class: 'icon-btn tiny', title: `Uninstall ${p.name}`, 'aria-label': `Uninstall ${p.name}`, html: icons.x, onclick: () => run([p.name], true) }),
            ),
          )
        : [h('p', { class: 'set-empty' }, 'No packages installed yet.')]),
    );
    if (running) setBusy(true);
    listTitle.replaceChildren('Installed', pkgs.length ? h('span', { class: 'set-card-count' }, String(pkgs.length)) : '');
  }

  function setBusy(b: boolean) {
    for (const el of [installBtn, reqBtn, pkgInput, interp]) el.disabled = b;
    list.querySelectorAll('button').forEach((x) => (x.disabled = b));
  }

  /** Show what pip says until it is done. */
  async function follow(work: () => Promise<void>) {
    setBusy(true);
    log.hidden = false;
    log.textContent = '';
    try {
      const stop = await onPipOutput((line) => {
        log.textContent += line + '\n';
        log.scrollTop = log.scrollHeight;
      });
      await work();
      stop();
    } finally {
      setBusy(false);
    }
  }

  function run(args: string[], uninstall = false) {
    if (running || !args.length) return;
    running = follow(() => pip(args, uninstall)).finally(() => (running = null));
  }

  async function pip(args: string[], uninstall: boolean) {
    const wasShared = info?.shared ?? false;
    try {
      await pipRun(interp.value, root, args, uninstall);
      if (!uninstall) pkgInput.value = '';
      await refresh();
      const what = uninstall ? `Removed ${args.join(' ')}.` : `Installed ${args.join(' ')}.`;
      const note = !wasShared && info?.shared ? ' Notes now use the shared .venv; their kernels restart on the next run.' : ' Already running cells can import it now.';
      toast(what + (uninstall ? '' : note), { kind: 'success', title: uninstall ? 'Package removed' : 'Packages installed' });
    } catch (e) {
      toast(String(e), { kind: 'error', title: uninstall ? 'Could not uninstall' : 'Could not install' });
    }
  }

  installBtn.addEventListener('click', () => run(pkgInput.value.trim().split(/\s+/).filter(Boolean)));
  pkgInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      installBtn.click();
    }
  });
  reqBtn.addEventListener('click', () => run(['-r', 'requirements.txt']));
  v.exists('requirements.txt').then((yes) => (reqBtn.hidden = !yes)).catch(() => undefined);

  let timer: number | undefined;
  interp.addEventListener('input', () => {
    setPythonSetting(interp.value);
    clearTimeout(timer);
    timer = window.setTimeout(refresh, 400);
  });
  refresh();
  const work = running;
  if (work) void follow(() => work).then(refresh);

  return [
    h(
      'div',
      { class: 'set-pane-head' },
      h(
        'div',
        { class: 'set-pane-titles' },
        h('h3', { class: 'set-title' }, 'Python'),
        h('p', { class: 'set-blurb' }, 'Runs ```python blocks when you press ▶ or ⇧↩, and writes their output under the block. Code never runs on its own when a note opens.'),
      ),
    ),
    h(
      'section',
      { class: 'set-card' },
      h('h4', { class: 'set-card-title' }, 'Interpreter'),
      h(
        'div',
        { class: 'set-card-body' },
        h(
          'div',
          { class: 'set-field' },
          h('label', { class: 'set-label', for: 'set-python' }, 'Python path'),
          interp,
          h('div', { class: 'set-hint', id: 'set-python-hint' }, `Leave empty to use “${v.name}/.venv”, shared by every note in the folder. Or enter a python executable or a virtualenv folder.`),
        ),
        status,
      ),
    ),
    h(
      'section',
      { class: 'set-card' },
      h('h4', { class: 'set-card-title' }, 'Install packages'),
      h(
        'div',
        { class: 'set-card-body set-card-pad' },
        h('div', { class: 'set-pip-install' }, pkgInput, installBtn),
        h('p', { class: 'set-hint' }, 'Installed with pip into the environment above. Separate names with spaces; versions work too, like pandas==2.2.'),
        reqBtn,
        log,
      ),
    ),
    h('section', { class: 'set-card', hidden: true }, listTitle, h('div', { class: 'set-card-body' }, list)),
  ];
}
