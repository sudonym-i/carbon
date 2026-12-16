/** DOM helpers: a typed `querySelector` shortcut and a small element builder. */
export const $ = <T extends HTMLElement = HTMLElement>(sel: string) => document.querySelector(sel) as T;

type Child = Node | string | null | undefined | false;
type Props = Record<string, unknown> & { class?: string; html?: string };

/**
 * Small element builder. `on*` props become listeners, `html` sets trusted
 * markup (icons only), everything else becomes an attribute.
 */
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Props = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') el.className = v as string;
    else if (k === 'html') el.innerHTML = v as string;
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v as EventListener);
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  for (const c of children) if (c !== null && c !== undefined && c !== false) el.append(c);
  return el;
}

/** Icons already parsed: copying one is much cheaper, and a big folder shows thousands. */
const parsedIcons = new Map<string, HTMLSpanElement>();

/** An icon wrapped in a span, for composing into other elements. */
export function icon(svg: string, cls = 'ic'): HTMLSpanElement {
  const key = `${cls}|${svg}`;
  let made = parsedIcons.get(key);
  if (!made) parsedIcons.set(key, (made = h('span', { class: cls, html: svg, 'aria-hidden': 'true' })));
  return made.cloneNode(true) as HTMLSpanElement;
}

/** Make a change that shows at once, skipping the CSS transitions it would start. */
export function withoutTransitions(change: () => void) {
  const root = document.documentElement;
  root.classList.add('no-transitions');
  change();
  void root.offsetWidth; // apply the new styles while transitions are off
  root.classList.remove('no-transitions');
}

/** The system's file manager, as its users call it. */
export const fileManager = /Mac/i.test(navigator.platform) ? 'Finder' : /Win/i.test(navigator.platform) ? 'File Explorer' : 'File Manager';

/** Where deleted notes go. */
export const trashName = /Win/i.test(navigator.platform) ? 'Recycle Bin' : 'Trash';

const still = window.matchMedia('(prefers-reduced-motion: reduce)');
const EASE_OUT = 'cubic-bezier(0.16, 1, 0.3, 1)'; // --ease-out

/** Animate between measured values, for what CSS cannot express. Null where nothing should move. */
export function animate(el: HTMLElement, frames: Keyframe[], duration: number): Animation | null {
  if (!el.animate || still.matches) return null;
  return el.animate(frames, { duration, easing: EASE_OUT });
}

const exits = new WeakMap<HTMLElement, () => void>();

/**
 * Play an element's exit animation (its `.leaving` style), then call `done` to
 * remove or hide it. Only for show: the element no longer takes input, and the
 * action that closed it must not wait. Where nothing animates (reduced motion,
 * tests without CSS) `done` runs at once.
 */
export function leave(el: HTMLElement, done: () => void) {
  stay(el);
  el.classList.add('leaving');
  el.inert = true;
  const playing = (el.getAnimations?.() ?? []).filter((a) => a.playState === 'running');
  const finish = () => {
    if (exits.get(el) !== cancel) return;
    stay(el);
    done();
  };
  // Animations stand still while the window is covered; the timer doesn't.
  const timer = setTimeout(finish, 400);
  const cancel = () => clearTimeout(timer);
  exits.set(el, cancel);
  if (!playing.length) finish();
  else Promise.all(playing.map((a) => a.finished)).then(finish, () => undefined);
}

/** Call off `leave`: the element is wanted again. */
export function stay(el: HTMLElement) {
  exits.get(el)?.();
  exits.delete(el);
  el.classList.remove('leaving');
  el.inert = false;
}
