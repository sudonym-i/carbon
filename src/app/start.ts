/** Start screen, shown when no folder or file is open. */
import { icons } from '../icons';
import { baseName, parentDir } from '../vault';
import { $, h, icon } from './dom';
import { lookupOpen } from './lookup';
import { vault } from './state';
import { busyWhile } from './ui';
import { forgetRecent, openFile, openFolder, openRecent, recent } from './vaults';

const home = (p: string) => p.replace(/^\/Users\/[^/]+(?=\/|$)/, '~').replace(/^\/home\/[^/]+(?=\/|$)/, '~');

function render() {
  const list = recent.get();
  $('#start').replaceChildren(
    h(
      'div',
      { class: 'start-card' },
      h('h1', { class: 'start-title' }, 'Carbon'),
      h('p', { class: 'start-sub' }, 'Open a folder of Typst notes, or a single .typ file.'),
      h(
        'div',
        { class: 'start-actions' },
        h('button', { type: 'button', class: 'btn btn-primary', onclick: openFolder }, icon(icons.folderOpen), 'Open folder…'),
        h('button', { type: 'button', class: 'btn', onclick: openFile }, icon(icons.file), 'Open file…'),
      ),
      list.length
        ? h(
            'section',
            { class: 'start-recent', 'aria-label': 'Recent' },
            h('h2', {}, 'Recent'),
            h(
              'ul',
              {},
              ...list.map((r) =>
                h(
                  'li',
                  {},
                  h(
                    'button',
                    { type: 'button', class: 'start-item', title: r.path, onclick: (e: MouseEvent) => void busyWhile(e.currentTarget as HTMLElement, openRecent(r)) },
                    icon(r.kind === 'folder' ? icons.folder : icons.file),
                    h('span', { class: 'start-name' }, baseName(r.path).replace(/\.typ$/, '')),
                    h('span', { class: 'start-path' }, home(parentDir(r.path))),
                  ),
                  h('button', { type: 'button', class: 'icon-btn tiny', title: 'Remove from list', 'aria-label': `Remove ${baseName(r.path)} from recent`, html: icons.x, onclick: () => forgetRecent(r) }),
                ),
              ),
            ),
          )
        : null,
    ),
  );
}

export function initStart() {
  const apply = () => {
    const none = !vault.get();
    $('#app').classList.toggle('no-vault', none);
    $('#start').hidden = !none;
    if (none) {
      lookupOpen.set(false);
      render();
    }
  };
  vault.subscribe(apply);
  recent.subscribe(() => !vault.get() && render());
  apply();
}
