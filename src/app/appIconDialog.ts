/** Choosing the app icon (appIcon.ts). Loaded on first use. */
import { APP_ICON_SHOWN } from '../platform';
import { appIcon, setAppIcon, urlOf } from './appIcon';
import { APP_ICONS, DEFAULT_ICON } from './appIcons';
import { h } from './dom';
import { dismissDialog } from './ui';

export function openAppIconDialog() {
  const radios = APP_ICONS.map(({ id }) => {
    const input = h('input', { type: 'radio', name: 'app-icon', value: id, class: 'appicon-radio' }) as HTMLInputElement;
    input.checked = appIcon.get() === id;
    input.addEventListener('change', () => input.checked && void setAppIcon(id));
    return input;
  });
  const options = APP_ICONS.map(({ id, name }, i) =>
    h(
      'label',
      { class: 'appicon-opt' },
      radios[i],
      h('img', { src: urlOf(id), alt: '', width: '72', height: '72', loading: 'lazy', decoding: 'async' }),
      h('span', { class: 'appicon-name' }, name, id === DEFAULT_ICON ? h('span', { class: 'appicon-default' }, 'Default') : null),
    ),
  );
  // A failed change puts the old icon back: keep the picker in step.
  const stop = appIcon.subscribe((id) => radios.forEach((r) => (r.checked = r.value === id)));

  const done = h('button', { class: 'btn btn-primary', value: 'done', type: 'submit' }, 'Done');
  const dlg = h(
    'dialog',
    { class: 'dialog appicon-dialog', 'aria-labelledby': 'appicon-title' },
    h(
      'form',
      { method: 'dialog' },
      h('h2', { class: 'dialog-title', id: 'appicon-title' }, 'App icon'),
      h('p', { class: 'dialog-body' }, `Your choice shows ${APP_ICON_SHOWN}`),
      h('div', { class: 'appicon-grid', role: 'radiogroup', 'aria-labelledby': 'appicon-title' }, ...options),
      h('div', { class: 'dialog-actions' }, done),
    ),
  );
  dlg.addEventListener('close', () => {
    stop();
    dismissDialog(dlg);
  });
  dlg.addEventListener('mousedown', (e) => {
    if (e.target === dlg) dlg.close();
  });
  document.body.append(dlg);
  dlg.showModal();
  (radios.find((r) => r.checked) ?? done).focus();
}
