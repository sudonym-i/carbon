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

/** An icon wrapped in a span, for composing into other elements. */
export const icon = (svg: string, cls = 'ic') => h('span', { class: cls, html: svg, 'aria-hidden': 'true' });

/** Make a change that shows at once, skipping the CSS transitions it would start. */
export function withoutTransitions(change: () => void) {
  const root = document.documentElement;
  root.classList.add('no-transitions');
  change();
  void root.offsetWidth; // apply the new styles while transitions are off
  root.classList.remove('no-transitions');
}
