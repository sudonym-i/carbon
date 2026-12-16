/** A small context menu: shown at a point, closed by a choice, Esc or a click outside. */
import { h, icon, leave } from './dom';

export interface MenuItem {
  label: string;
  icon?: string;
  danger?: boolean;
  run: () => void;
}

let close: (() => void) | null = null;

export function closeMenu() {
  close?.();
}

/**
 * Open a menu at viewport coordinates; `null` entries become separators.
 * `fromKeyboard` focuses the first item; otherwise the menu itself takes focus
 * so arrow keys still work without a focus ring on an item the pointer isn't on.
 */
export function contextMenu(x: number, y: number, items: (MenuItem | null)[], fromKeyboard = false) {
  closeMenu();
  document.querySelectorAll('.menu.leaving').forEach((m) => m.remove()); // one at a time
  const restore = document.activeElement as HTMLElement | null;
  const buttons: HTMLButtonElement[] = [];
  const menu = h(
    'div',
    { class: 'menu', role: 'menu', tabindex: '-1' },
    ...items.map((item) => {
      if (!item) return h('div', { class: 'menu-sep', role: 'separator' });
      const b = h(
        'button',
        {
          class: 'menu-item' + (item.danger ? ' danger' : ''),
          role: 'menuitem',
          tabindex: '-1',
          onclick: () => {
            done(false);
            item.run();
          },
        },
        item.icon && icon(item.icon),
        h('span', {}, item.label),
      );
      buttons.push(b);
      return b;
    }),
  );

  const onDown = (e: Event) => {
    if (!menu.contains(e.target as Node)) done(false);
  };
  const onKey = (e: KeyboardEvent) => {
    const i = buttons.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === 'Escape') done(true);
    else if (e.key === 'ArrowDown') buttons[(i + 1) % buttons.length].focus();
    else if (e.key === 'ArrowUp') buttons[(i <= 0 ? buttons.length : i) - 1].focus();
    else if (e.key === 'Home') buttons[0].focus();
    else if (e.key === 'End') buttons[buttons.length - 1].focus();
    else if (e.key === 'Tab') done(false);
    else return;
    e.preventDefault();
  };
  const onBlur = () => done(false);
  function done(refocus: boolean) {
    if (close !== thisClose) return;
    close = null;
    leave(menu, () => menu.remove());
    document.removeEventListener('mousedown', onDown, true);
    document.removeEventListener('keydown', onKey, true);
    window.removeEventListener('blur', onBlur);
    window.removeEventListener('resize', onBlur);
    if (refocus) restore?.focus();
  }
  const thisClose = () => done(false);
  close = thisClose;

  document.body.append(menu);
  // Keep the whole menu on screen.
  const { offsetWidth: w, offsetHeight: ht } = menu; // unlike its rect, not scaled by the animation
  const left = Math.max(4, Math.min(x, window.innerWidth - w - 4));
  const top = Math.max(4, Math.min(y, window.innerHeight - ht - 4));
  menu.style.left = `${left}px`;
  menu.style.top = `${top}px`;
  menu.style.transformOrigin = `${x - left}px ${y - top}px`; // grows from the pointer
  document.addEventListener('mousedown', onDown, true);
  document.addEventListener('keydown', onKey, true);
  window.addEventListener('blur', onBlur);
  window.addEventListener('resize', onBlur);
  (fromKeyboard ? buttons[0] : menu)?.focus();
}
