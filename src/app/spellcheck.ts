/** Whether the editor checks spelling: on until the user turns it off. */
import { setSpellcheck, spellcheckOn } from '../editor/spellcheck';
import { store, view } from './state';
import { flashStatus } from './ui';

export function toggleSpellcheck() {
  const on = !spellcheckOn();
  store.set('spellcheck', on ? 'on' : 'off');
  setSpellcheck(on, view());
  flashStatus(`Spellcheck ${on ? 'on' : 'off'}`);
}

export function initSpellcheck() {
  setSpellcheck(store.get('spellcheck') !== 'off');
}
