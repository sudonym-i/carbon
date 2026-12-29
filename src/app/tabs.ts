/** Tab strip above the editor: one tab per open note, plus empty "New tab"s. */
import { icons } from '../icons';
import { $, h, leave } from './dom';
import { activateTab, closeTab, focusEditor, renameCurrent, setStartRename } from './notes';
import { activeTab, current, displayName, tabs, type Tab } from './state';

interface TabEl {
  el: HTMLElement;
  title: HTMLElement;
}

/** The elements of the open tabs, by tab id: kept while the tab is open, so changes can animate. */
const shown = new Map<number, TabEl>();
let shownActive: number | null = null;

const pathOf = (id: number) => tabs.get().find((t) => t.id === id)?.path ?? null;

/** Switch to a tab, after a rename that the click ended. */
async function pick(id: number) {
  if (renaming) await renaming;
  if (id === activeTab.get()) focusEditor();
  else await activateTab(id);
}

function build(id: number): TabEl {
  const title = h('span', { class: 'tab-title', ondblclick: () => id === activeTab.get() && pathOf(id) && startRename() });
  // For the mouse only: a tab cannot hold a button, screen readers would take it for part of the name.
  const close = h('span', {
    class: 'icon-btn tiny tab-close',
    title: 'Close tab',
    'aria-hidden': 'true',
    html: icons.x,
    onclick: (e: MouseEvent) => (e.stopPropagation(), closeTab(id)),
  });
  const el = h(
    'div',
    {
      class: 'tab',
      role: 'tab',
      'aria-keyshortcuts': 'Delete',
      // On press, as in browsers. Not for the close button or a name being typed.
      onmousedown: (e: MouseEvent) => {
        if (e.button !== 0 || (e.target as HTMLElement).closest('.tab-close, .tab-rename')) return;
        e.preventDefault(); // the editor gets the focus, not the tab
        (document.activeElement as HTMLElement | null)?.blur?.(); // ends a rename
        void pick(id);
      },
      // Clicks without a press: assistive technology.
      onclick: () => id !== activeTab.get() && !renaming && void pick(id),
      // Middle click closes, as in browsers and Obsidian.
      onauxclick: (e: MouseEvent) => e.button === 1 && (e.preventDefault(), closeTab(id)),
      onkeydown: (e: KeyboardEvent) => {
        if (e.target !== el) return;
        const step = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
        if (step) {
          const list = tabs.get();
          shown.get(list[(list.findIndex((t) => t.id === id) + step + list.length) % list.length].id)?.el.focus();
        } else if (e.key === 'Enter' || e.key === ' ') void pick(id);
        else if (e.key === 'Delete' || e.key === 'Backspace') closeTab(id);
        else return;
        e.preventDefault();
      },
    },
    title,
    close,
  );
  return { el, title };
}

function update({ el, title }: TabEl, t: Tab, on: boolean) {
  const name = t.path ? displayName(t.path) : 'New tab';
  el.classList.toggle('active', on);
  el.setAttribute('aria-selected', String(on));
  el.tabIndex = on ? 0 : -1;
  el.title = t.path ? `${t.path} — double-click to rename` : 'New tab';
  if (title.textContent !== name) title.textContent = name;
}

function render() {
  const strip = $('#tabs');
  const list = tabs.get();
  const active = activeTab.get();
  // Only tabs that come and go next to others animate, not a whole folder's.
  const animate = list.some((t) => shown.has(t.id));
  for (const [id, { el }] of shown) {
    if (list.some((t) => t.id === id)) continue;
    shown.delete(id);
    el.classList.remove('active', 'entering');
    if (animate) leave(el, () => el.remove());
    else el.remove();
  }
  let next = strip.firstElementChild;
  for (const t of list) {
    let tab = shown.get(t.id);
    if (!tab) {
      shown.set(t.id, (tab = build(t.id)));
      if (animate) {
        const { el } = tab;
        el.classList.add('entering');
        el.addEventListener('animationend', (e) => e.target === el && (el.classList.remove('entering'), keepInView()));
      }
    }
    update(tab, t, t.id === active);
    while (next?.classList.contains('leaving')) next = next.nextElementSibling;
    if (next === tab.el) next = next.nextElementSibling;
    else strip.insertBefore(tab.el, next);
  }
  if (active !== shownActive) {
    shownActive = active;
    commitRename?.(); // while its note is still the current one
    keepInView();
  }
}

/** Scroll a crowded strip so the active tab shows. */
function keepInView() {
  const tab = shown.get(activeTab.get());
  if (!tab) return;
  const strip = $('#tabs');
  const s = strip.getBoundingClientRect();
  const r = tab.el.getBoundingClientRect();
  if (r.left < s.left) strip.scrollLeft -= s.left - r.left;
  else if (r.right > s.right) strip.scrollLeft += r.right - s.right;
}

/** A finished rename being written to disk. */
let renaming: Promise<unknown> | null = null;
/** Ends the rename being typed, keeping the name. */
let commitRename: (() => void) | null = null;

/** Swap the active tab's title for an input; Enter / blur renames, Esc cancels. */
function startRename() {
  const id = activeTab.get();
  const tab = shown.get(id);
  const path = pathOf(id);
  if (!tab || !path || !tab.title.isConnected) return;
  const input = h('input', { class: 'tab-rename', spellcheck: 'false', 'aria-label': 'Note name' });
  input.value = displayName(path);
  let done = false;
  const finish = async (commit: boolean) => {
    if (done) return;
    done = true;
    commitRename = null;
    if (commit && current.get() === path) {
      const job = renameCurrent(input.value);
      renaming = job;
      await job.finally(() => renaming === job && (renaming = null));
    }
    if (input.isConnected) input.replaceWith(tab.title);
    if (activeTab.get() === id) focusEditor();
  };
  input.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Enter') (e.preventDefault(), finish(true));
    else if (e.key === 'Escape') (e.preventDefault(), finish(false));
  });
  input.addEventListener('blur', () => finish(true));
  commitRename = () => void finish(true);
  input.addEventListener('click', (e) => e.stopPropagation());
  tab.title.replaceWith(input);
  input.focus();
  input.select();
}

export function initTabs() {
  setStartRename(startRename);
  tabs.subscribe(render);
  activeTab.subscribe(render);
  render();
}
