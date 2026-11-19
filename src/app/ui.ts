/** Toasts and the confirm dialog: replacements for alert() / confirm(). */
import { icons } from '../icons';
import { $, h, icon } from './dom';

type ToastKind = 'info' | 'success' | 'error';

export function toast(message: string, opts: { kind?: ToastKind; title?: string; duration?: number } = {}) {
  const kind = opts.kind ?? 'info';
  const root = $('#toasts');
  const close = () => {
    el.classList.add('leaving');
    el.addEventListener('animationend', () => el.remove(), { once: true });
    // Reduced motion: no animation event fires.
    setTimeout(() => el.remove(), 300);
  };
  const glyph = kind === 'error' ? icons.alert : kind === 'success' ? icons.check : null;
  const el = h(
    'div',
    { class: `toast toast-${kind}`, role: kind === 'error' ? 'alert' : 'status' },
    glyph && icon(glyph, 'ic toast-icon'),
    h('div', { class: 'toast-body' }, opts.title && h('div', { class: 'toast-title' }, opts.title), h('div', { class: 'toast-msg' }, message)),
    h('button', { class: 'icon-btn tiny', 'aria-label': 'Dismiss', html: icons.x, onclick: close }),
  );
  root.append(el);
  // Errors stay until dismissed; everything else fades on its own (paused on hover).
  const duration = opts.duration ?? (kind === 'error' ? 0 : 4000);
  if (duration) {
    let timer = window.setTimeout(close, duration);
    el.addEventListener('mouseenter', () => clearTimeout(timer));
    el.addEventListener('mouseleave', () => (timer = window.setTimeout(close, 1500)));
  }
}

export function confirmDialog(opts: { title: string; body: string; confirmLabel: string; danger?: boolean }): Promise<boolean> {
  return new Promise((resolve) => {
    const cancel = h('button', { class: 'btn', value: 'cancel', type: 'submit' }, 'Cancel');
    const ok = h('button', { class: opts.danger ? 'btn btn-danger' : 'btn btn-primary', value: 'ok', type: 'submit' }, opts.confirmLabel);
    const dlg = h(
      'dialog',
      { class: 'dialog', 'aria-labelledby': 'dlg-title' },
      h(
        'form',
        { method: 'dialog' },
        h('h2', { class: 'dialog-title', id: 'dlg-title' }, opts.title),
        h('p', { class: 'dialog-body' }, opts.body),
        h('div', { class: 'dialog-actions' }, cancel, ok),
      ),
    );
    dlg.addEventListener('close', () => {
      resolve(dlg.returnValue === 'ok');
      dlg.remove();
    });
    dlg.addEventListener('mousedown', (e) => {
      if (e.target === dlg) dlg.close('cancel');
    });
    document.body.append(dlg);
    dlg.showModal();
    cancel.focus();
  });
}
