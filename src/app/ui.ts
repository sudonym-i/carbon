/** Toasts and the confirm dialog: replacements for alert() / confirm(). */
import { icons } from '../icons';
import { $, animate, h, icon, leave } from './dom';

type ToastKind = 'info' | 'success' | 'error';

interface ToastOptions {
  kind?: ToastKind;
  title?: string;
  duration?: number;
  /** A button for what one may want to do next. */
  action?: { label: string; run: () => void };
}

/** Toasts on screen: what they say, and how to show them afresh. */
const showing = new Map<string, () => void>();

export function toast(message: string, opts: ToastOptions = {}) {
  const kind = opts.kind ?? 'info';
  // Said already: point to it instead of piling up copies.
  const key = JSON.stringify([kind, opts.title, message]);
  const renew = !opts.action && showing.get(key);
  if (renew) return renew();
  const root = $('#toasts');
  let timer: number | undefined;
  const close = () => {
    clearTimeout(timer);
    if (showing.get(key) === again) showing.delete(key);
    leave(el, () => el.remove());
  };
  const glyph = kind === 'error' ? icons.alert : kind === 'success' ? icons.check : null;
  const el = h(
    'div',
    { class: `toast toast-${kind}`, role: kind === 'error' ? 'alert' : 'status' },
    glyph && icon(glyph, 'ic toast-icon'),
    h('div', { class: 'toast-body' }, opts.title && h('div', { class: 'toast-title' }, opts.title), h('div', { class: 'toast-msg' }, message)),
    opts.action && h('button', { type: 'button', class: 'text-btn small toast-action', onclick: () => (close(), opts.action!.run()) }, opts.action.label),
    h('button', { class: 'icon-btn tiny', 'aria-label': 'Dismiss', html: icons.x, onclick: close }),
  );
  root.append(el);
  // Errors stay until dismissed; everything else fades on its own (paused on hover).
  const duration = opts.duration ?? (kind === 'error' ? 0 : opts.action ? 8000 : 4000);
  const again = () => {
    animate(el, [{ transform: 'scale(1.02)' }, { transform: 'none' }], 180);
    clearTimeout(timer);
    if (duration) timer = window.setTimeout(close, duration);
  };
  showing.set(key, again);
  if (duration) {
    timer = window.setTimeout(close, duration);
    el.addEventListener('mouseenter', () => clearTimeout(timer));
    el.addEventListener('mouseleave', () => {
      if (!el.classList.contains('leaving')) timer = window.setTimeout(close, 1500);
    });
  }
}

let noteTimer: number | undefined;
/** Say something in passing, in the status bar. */
export function flashStatus(text: string) {
  const el = $('#status-note');
  el.textContent = text;
  el.classList.remove('faded');
  clearTimeout(noteTimer);
  noteTimer = window.setTimeout(() => el.classList.add('faded'), 1400);
}

const ticks = new WeakMap<HTMLElement, number>();
/** Turn a copy button's icon into a check for a moment, right where the user is looking. */
export function confirmCopied(btn: HTMLElement, what = 'Copied') {
  flashStatus(what);
  const ic = btn.querySelector<HTMLElement>('.ic');
  if (!ic) return;
  clearTimeout(ticks.get(btn));
  ic.innerHTML = icons.check;
  btn.classList.add('copied');
  animate(ic, [{ transform: 'scale(0.6)' }, { transform: 'none' }], 160);
  ticks.set(
    btn,
    window.setTimeout(() => {
      ic.innerHTML = icons.copy;
      btn.classList.remove('copied');
    }, 1400),
  );
}

/** Mark a button as working if what it started takes long enough to wonder about. */
export async function busyWhile(btn: HTMLElement, work: Promise<unknown>) {
  const timer = setTimeout(() => (btn.classList.add('busy'), btn.setAttribute('aria-busy', 'true')), 150);
  try {
    await work;
  } finally {
    clearTimeout(timer);
    btn.classList.remove('busy');
    btn.removeAttribute('aria-busy');
  }
}

/**
 * Take a closed `<dialog>` out of the page. It fades first, as a plain element:
 * the dialog is over, and what it led to is already happening underneath.
 */
export function dismissDialog(dlg: HTMLDialogElement) {
  leave(dlg, () => dlg.remove());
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
      dismissDialog(dlg);
    });
    dlg.addEventListener('mousedown', (e) => {
      if (e.target === dlg) dlg.close('cancel');
    });
    document.body.append(dlg);
    dlg.showModal();
    cancel.focus();
  });
}
