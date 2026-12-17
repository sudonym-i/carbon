/**
 * The web version's side of src/app/start.ts. The notes open by themselves, so
 * there is nothing to choose: the page only stays empty until they have.
 */
import { $ } from '../../src/app/dom';
import { vault } from '../../src/app/state';

export function initStart() {
  const apply = () => $('#app').classList.toggle('no-vault', !vault.get());
  vault.subscribe(apply);
  apply();
}
