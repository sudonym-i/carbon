/** Tab strip above the editor: one tab per open note, plus empty "New tab"s. */
import { icons } from '../icons';
import { $, h } from './dom';
import { activateTab, closeTab, focusEditor, renameCurrent, setStartRename } from './notes';
import { activeTab, displayName, tabs } from './state';

function render() {
  const active = activeTab.get();
  $('#tabs').replaceChildren(
    ...tabs.get().map((t) => {
      const on = t.id === active;
      const name = t.path ? displayName(t.path) : 'New tab';
      return h(
        'div',
        {
          class: 'tab' + (on ? ' active' : ''),
          role: 'tab',
          'aria-selected': String(on),
          tabindex: on ? '0' : '-1',
          title: t.path ? `${t.path} — double-click to rename` : 'New tab',
          onclick: () => activateTab(t.id),
          // Middle click closes, as in browsers and Obsidian.
          onauxclick: (e: MouseEvent) => e.button === 1 && (e.preventDefault(), closeTab(t.id)),
          onkeydown: (e: KeyboardEvent) => {
            if (e.key === 'Enter' || e.key === ' ') (e.preventDefault(), activateTab(t.id));
          },
        },
        h('span', { class: 'tab-title', ondblclick: () => on && t.path && startRename() }, name),
        h('button', {
          type: 'button',
          class: 'icon-btn tiny tab-close',
          title: 'Close tab',
          'aria-label': `Close ${name}`,
          html: icons.x,
          onclick: (e: MouseEvent) => (e.stopPropagation(), closeTab(t.id)),
        }),
      );
    }),
  );
}

/** Swap the active tab's title for an input; Enter / blur renames, Esc cancels. */
function startRename() {
  const span = document.querySelector<HTMLElement>('.tab.active .tab-title');
  const tab = tabs.get().find((t) => t.id === activeTab.get());
  if (!span || !tab?.path) return;
  const input = h('input', { class: 'tab-rename', spellcheck: 'false', 'aria-label': 'Note name' });
  input.value = displayName(tab.path);
  let done = false;
  const finish = async (commit: boolean) => {
    if (done) return;
    done = true;
    if (commit) await renameCurrent(input.value);
    render();
    focusEditor();
  };
  input.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Enter') (e.preventDefault(), finish(true));
    else if (e.key === 'Escape') (e.preventDefault(), finish(false));
  });
  input.addEventListener('blur', () => finish(true));
  input.addEventListener('click', (e) => e.stopPropagation());
  span.replaceWith(input);
  input.focus();
  input.select();
}

export function initTabs() {
  setStartRename(startRename);
  tabs.subscribe(render);
  activeTab.subscribe(render);
  render();
}
